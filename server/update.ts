// Design updates. GitHub builds a package, and an admin chooses to install it here.
// The "render" folder (pages, styles, browser scripts) and server.mjs are replaced.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Env } from "./types.ts";
import { HttpError } from "./types.ts";
import { appFolder, buildStatus, installedVersion, requestInstall } from "./site.ts";

// The design repository is public. This server only reads from it, without any token,
// and GitHub holds no token for this server or for CodeTrunk.
interface Release {
  tag: string;
  at: string;
  message: string;
}

const releases = (env: Env) => `${env.DESIGN_SITE}/${env.DESIGN_REPO}/releases`;

async function download(url: string, maxBytes: number): Promise<Buffer | null> {
  const res = await fetch(url, { headers: { "User-Agent": "atmp-kb" }, signal: AbortSignal.timeout(120000) });
  if (res.status === 404) return null;
  if (!res.ok || !res.body) throw new HttpError(502, `GitHub did not answer as expected. (answer ${res.status})`);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    if ((size += chunk.length) > maxBytes) throw new HttpError(502, "That download is too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function latest(env: Env): Promise<Release | null> {
  const file = await download(`${releases(env)}/latest/download/release.json`, 10000);
  if (!file) return null;
  const r = JSON.parse(file.toString("utf8"));
  if (!/^app-\d+$/.test(r.tag)) throw new HttpError(502, "The release information is not right.");
  return { tag: r.tag, at: String(r.at), message: String(r.message || "").slice(0, 300) };
}

export async function updateInfo(env: Env) {
  if (!env.DESIGN_REPO) return { configured: false };
  const release = await latest(env);
  const status = buildStatus();
  return {
    configured: true,
    repo: env.DESIGN_REPO,
    installed: installedVersion(),
    latest: release,
    installing: status.installing,
    error: status.installError,
    restartNeeded: status.restartNeeded,
  };
}

let busy = false;

// The signature is made by the GitHub build with a key kept in its secrets.
async function checkSignature(env: Env, tag: string, file: Buffer) {
  const signature = await download(`${releases(env)}/download/${tag}/eu-app.sig`, 1000);
  if (!signature) throw new HttpError(502, "That release is not signed, so it was not installed.");
  let good = false;
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(env.DESIGN_PUBLIC_KEY, "base64"), format: "der", type: "spki" });
    good = crypto.verify(null, file, key, Buffer.from(signature.toString("utf8").trim(), "base64"));
  } catch {
    throw new HttpError(500, "DESIGN_PUBLIC_KEY in config.env is not a valid key.");
  }
  if (!good) throw new HttpError(502, "The signature does not match, so the package was not installed.");
}

export async function install(env: Env, tag: unknown) {
  if (!env.DESIGN_REPO) throw new HttpError(400, "Design updates are not set up yet.");
  if (busy || buildStatus().installing) throw new HttpError(409, "An install is already running.");
  busy = true;
  try {
    const release = await latest(env);
    // Install exactly what the admin was shown.
    if (!release || release.tag !== tag) throw new HttpError(409, "A newer version appeared. Reload the page and check it.");
    const file = await download(`${releases(env)}/download/${release.tag}/eu-app.tar.gz`, 40 * 1024 * 1024);
    if (!file) throw new HttpError(502, "That release has no package.");
    if (env.DESIGN_PUBLIC_KEY) await checkSignature(env, release.tag, file);
    const folder = path.join(appFolder(), ".update");
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(folder);
    const archive = path.join(folder, "package.tar.gz");
    fs.writeFileSync(archive, file);
    await promisify(execFile)("tar", ["-xzf", archive, "-C", folder]);
    const code = path.join(folder, "kb");
    if (!fs.existsSync(path.join(code, "render/server/entry.mjs")) || !fs.existsSync(path.join(code, "server.mjs"))) throw new HttpError(502, "That package is not complete.");
    // A signed package carries its own number, so an older one cannot be passed off as new.
    if (env.DESIGN_PUBLIC_KEY) {
      const inside = JSON.parse(fs.readFileSync(path.join(code, "render/release.json"), "utf8")).tag;
      if (inside !== release.tag) throw new HttpError(502, "That package belongs to another release, so it was not installed.");
    }
    requestInstall(code);
    return { ok: true };
  } finally {
    busy = false;
  }
}
