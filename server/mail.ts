import type { Env } from "./types.ts";
import { HttpError } from "./types.ts";

// Lettermint sends every message. AhaSend is tried only for a message Lettermint did not accept:
// limit reached, service down, too slow or any other error. Nothing is remembered, so the next
// message goes to Lettermint first again.

async function post(url: string, headers: Record<string, string>, body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 300)}`);
  return text;
}

async function viaLettermint(env: Env, to: string, subject: string, text: string) {
  await post("https://api.lettermint.co/v1/send", { "x-lettermint-token": env.LETTERMINT_TOKEN },
    { from: `${env.MAIL_NAME} <${env.MAIL_FROM}>`, to: [to], subject, text });
}

async function viaAhaSend(env: Env, to: string, subject: string, text: string) {
  const answer = await post(`https://api.ahasend.com/v2/accounts/${encodeURIComponent(env.AHASEND_ACCOUNT_ID)}/messages`,
    { Authorization: `Bearer ${env.AHASEND_API_KEY}` },
    { from: { email: env.MAIL_FROM, name: env.MAIL_NAME }, recipients: [{ email: to }], subject, text_content: text });
  // AhaSend can accept the request and still refuse the recipient.
  const refused = JSON.parse(answer).data?.find((m: { status?: string }) => m.status === "error");
  if (refused) throw new Error(`refused: ${String(refused.error).slice(0, 300)}`);
}

export async function sendMail(env: Env, to: string, subject: string, text: string) {
  try {
    return await viaLettermint(env, to, subject, text);
  } catch (e) {
    console.error("Lettermint did not take the message. Trying AhaSend.", (e as Error).message);
  }
  try {
    await viaAhaSend(env, to, subject, text);
    console.log("Message sent through AhaSend.");
  } catch (e) {
    console.error("AhaSend did not take the message either.", (e as Error).message);
    throw new HttpError(502, "The message could not be sent. Please try again later.");
  }
}
