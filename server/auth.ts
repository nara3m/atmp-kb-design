import crypto from "node:crypto";
import { promisify } from "node:util";
import type { Caller, Env, Role } from "./types.ts";
import { HttpError, ROLE_RANK } from "./types.ts";
import { q, toProfile } from "./db.ts";
import { sendMail } from "./mail.ts";
import { CONSENT_VERSION } from "../src/config.ts";

const scrypt = promisify(crypto.scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>;
const random = () => crypto.randomBytes(32).toString("base64url");
const digest = (v: string) => crypto.createHash("sha256").update(v).digest("hex");

async function hashPassword(password: string) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString("base64")}:${(await scrypt(password, salt, 32)).toString("base64")}`;
}

async function passwordMatches(password: string, stored: string) {
  const [salt, key] = stored.split(":");
  const found = await scrypt(password, Buffer.from(salt, "base64"), 32);
  return crypto.timingSafeEqual(found, Buffer.from(key, "base64"));
}

// Slows down password guessing and stops the free daily mail allowance being used up.
const tries = new Map<string, { n: number; until: number }>();
export function limit(key: string, max: number, minutes: number) {
  const now = Date.now();
  if (tries.size > 20000) {
    for (const [k, v] of tries) if (v.until < now) tries.delete(k);
    // Still full of made up keys: forget the oldest, so memory stays bounded.
    for (const k of tries.keys()) if (tries.size > 15000) tries.delete(k); else break;
  }
  const hit = tries.get(key);
  if (!hit || hit.until < now) return void tries.set(key, { n: 1, until: now + minutes * 60000 });
  if (++hit.n > max) throw new HttpError(429, "Too many tries. Please wait and try again.");
}

// Counts wrong passwords only, so people who type theirs correctly never use up the shared allowance.
const failures = (key: string) => {
  const hit = tries.get(key);
  return hit && hit.until > Date.now() ? hit.n : 0;
};

const clean = (v: unknown, max: number, what: string) => {
  // Line breaks and other control characters would end up in the change history.
  const text = typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim() : "";
  if (!text || text.length > max) throw new HttpError(400, `Please give your ${what}.`);
  return text;
};

const cleanEmail = (v: unknown) => {
  const email = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) throw new HttpError(400, "That email address does not look right.");
  return email;
};

const cleanPassword = (v: unknown) => {
  if (typeof v !== "string" || v.length < 8 || v.length > 200) throw new HttpError(400, "Use at least 8 characters for the password.");
  return v;
};

async function newLogin(uid: string) {
  const token = random();
  await q("delete from logins where expires < now()");
  await q("insert into logins values ($1, $2, now() + interval '30 days')", [digest(token), uid]);
  return { token };
}

async function mailLink(env: Env, uid: string, email: string, kind: "verify" | "reset") {
  const token = random();
  await q("delete from mail_tokens where (uid = $1 and kind = $2) or expires < now()", [uid, kind]);
  await q("insert into mail_tokens values ($1, $2, $3, now() + $4::interval)", [digest(token), uid, kind, kind === "reset" ? "1 hour" : "3 days"]);
  const link = `${env.PUBLIC_URL}/account?${kind}=${token}`;
  if (kind === "verify") {
    await sendMail(env, email, "Confirm your email address", `Open this link to confirm your email address for the ATMPs Knowledge Base:\n\n${link}\n\nIf you did not create an account, ignore this message.`);
  } else {
    await sendMail(env, email, "Set a new password", `Open this link within one hour to set a new password:\n\n${link}\n\nIf you did not ask for this, ignore this message.`);
  }
}

export async function signup(env: Env, body: Record<string, unknown>, from = "") {
  const name = clean(body.name, 120, "name");
  const affiliation = clean(body.affiliation, 200, "affiliation");
  const email = cleanEmail(body.email);
  const password = cleanPassword(body.password);
  limit(`signup ${from}`, 20, 60);
  limit("signup", 40, 60);
  limit("signup day", 80, 1440);
  const uid = crypto.randomBytes(14).toString("hex");
  const made = await q(
    "insert into users (uid, email, pass, name, affiliation, consent_version) values ($1,$2,$3,$4,$5,$6) on conflict (email) do nothing returning uid",
    [uid, email, await hashPassword(password), name, affiliation, CONSENT_VERSION]
  );
  if (!made.length) throw new HttpError(400, "An account with this email already exists. Try signing in.");
  // The account is kept if the message fails. The person can send it again from the Account page.
  await mailLink(env, uid, email, "verify").catch((err) => console.error(err.message));
  return newLogin(uid);
}

export async function signin(body: Record<string, unknown>, from = "") {
  const email = cleanEmail(body.email);
  // Per account and address, so a stranger elsewhere cannot lock the owner out.
  limit(`signin ${email} ${from}`, 10, 15);
  // Guessing one password on many accounts, or one account from many addresses.
  if (failures(`wrong ${from}`) >= 100 || failures(`wrong ${email}`) >= 100) throw new HttpError(429, "Too many tries. Please wait and try again.");
  const [user] = await q("select uid, pass from users where email = $1", [email]);
  const good = user && typeof body.password === "string" && (await passwordMatches(body.password, user.pass));
  if (!good) {
    limit(`wrong ${from}`, 1000, 15);
    limit(`wrong ${email}`, 1000, 60);
    throw new HttpError(400, "The email or password is not right.");
  }
  await makeFirstAdmin(user.uid);
  return newLogin(user.uid);
}

let adminEmail = "";
export function setAdminEmail(email: string) {
  adminEmail = email.trim().toLowerCase();
}

// The address in ADMIN_EMAIL becomes an approved admin once it is confirmed.
async function makeFirstAdmin(uid: string) {
  if (!adminEmail) return;
  await q("update users set role = 'admin', approved = true, declined = false where uid = $1 and email = $2 and verified and decided_at is null", [uid, adminEmail]);
}

export async function forgot(env: Env, body: Record<string, unknown>, from = "") {
  const email = cleanEmail(body.email);
  limit(`forgot ${from}`, 30, 60);
  limit(`mail ${email}`, 3, 60);
  const [user] = await q("select uid from users where email = $1", [email]);
  // Only messages that are really sent count, so made up addresses cannot block everyone's reset.
  if (user) {
    limit("mail", 100, 1440);
    await mailLink(env, user.uid, email, "reset").catch((err) => console.error(err.message));
  }
  return { ok: true };
}

export async function resend(env: Env, caller: Caller) {
  if (caller.verified) return { ok: true };
  limit(`mail ${caller.email}`, 3, 60);
  limit("mail", 100, 1440);
  await mailLink(env, caller.uid, caller.email, "verify");
  return { ok: true };
}

// Confirming needs both the link and a signed in session of the same account.
export async function verify(caller: Caller, body: Record<string, unknown>) {
  const [hit] = await q("delete from mail_tokens where token = $1 and uid = $2 and kind = 'verify' and expires > now() returning uid", [digest(String(body.token)), caller.uid]);
  if (!hit) throw new HttpError(400, "This link is not valid for this account or is too old. Send a new message from this page.");
  await q("update users set verified = true where uid = $1", [caller.uid]);
  await makeFirstAdmin(caller.uid);
  return { ok: true };
}

export async function reset(body: Record<string, unknown>) {
  const password = cleanPassword(body.password);
  const [hit] = await q("delete from mail_tokens where token = $1 and kind = 'reset' and expires > now() returning uid", [digest(String(body.token))]);
  if (!hit) throw new HttpError(400, "This link was already used or is too old. Ask for a new one.");
  await q("update users set pass = $2, verified = true where uid = $1", [hit.uid, await hashPassword(password)]);
  await q("delete from logins where uid = $1", [hit.uid]);
  await makeFirstAdmin(hit.uid);
  return { ok: true };
}

export async function updateOwnProfile(caller: Caller, body: Record<string, unknown>) {
  await q("update users set name = $2, affiliation = $3 where uid = $1", [caller.uid, clean(body.name, 120, "name"), clean(body.affiliation, 200, "affiliation")]);
  return { ok: true };
}

// Asked again before anything that changes the code of the site.
export async function confirmPassword(caller: Caller, password: unknown) {
  limit(`confirm ${caller.uid}`, 10, 15);
  const [user] = await q("select pass from users where uid = $1", [caller.uid]);
  if (typeof password !== "string" || !(await passwordMatches(password, user.pass))) throw new HttpError(400, "The password is not right.");
}

export async function deleteAccount(caller: Caller, body: Record<string, unknown>) {
  limit(`confirm ${caller.uid}`, 10, 15);
  const [user] = await q("select pass from users where uid = $1", [caller.uid]);
  if (typeof body.password !== "string" || !(await passwordMatches(body.password, user.pass))) throw new HttpError(400, "The password is not right.");
  await q("delete from users where uid = $1", [caller.uid]); // visits and logins go with it
  return { ok: true };
}

export async function signout(token: string) {
  await q("delete from logins where token = $1", [digest(token)]);
  return { ok: true };
}

export const bearer = (header: string | null) => /^Bearer (.+)$/.exec(header || "")?.[1] ?? "";

// Every private route starts here. The token is always checked on the server.
export async function identify(request: Request): Promise<Caller> {
  const token = bearer(request.headers.get("Authorization"));
  if (!token) throw new HttpError(401, "Please sign in first.");
  const [row] = await q("select u.* from logins l join users u on u.uid = l.uid where l.token = $1 and l.expires > now()", [digest(token)]);
  if (!row) throw new HttpError(401, "Please sign in again.");
  return { uid: row.uid, email: row.email, verified: row.verified, profile: toProfile(row) };
}

// Allows only verified, approved users who have at least the given role.
export function requireRole(caller: Caller, minimum: Role): void {
  if (!caller.verified) throw new HttpError(403, "Please confirm your email address first.");
  const p = caller.profile;
  if (!p.approved) throw new HttpError(403, "Your account is waiting for approval.");
  if (ROLE_RANK[p.role] < ROLE_RANK[minimum]) throw new HttpError(403, "You do not have permission to do this.");
}
