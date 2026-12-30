// The records live in a private repository on CodeTrunk (Forgejo).
import crypto from "node:crypto";
import type { Env } from "./types.ts";
import { HttpError } from "./types.ts";

export class NotFastForward extends Error {}

const isRecord = /^A\d{3,}\.json$/;

// CodeTrunk answers 429 when it gets too many requests at once. Wait as long as it asks, then try again.
const WAITS = [2, 5, 10, 20, 40];

async function call(env: Env, path: string, init: RequestInit = {}, timeout = 60000): Promise<Response> {
  if (!env.REPO_URL || !env.REPO || !env.REPO_TOKEN) throw new HttpError(500, "The repository connection is not set up yet.");
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${env.REPO_URL.replace(/\/+$/, "")}/api/v1/repos/${env.REPO}${path}`, {
      ...init,
      headers: { Authorization: `token ${env.REPO_TOKEN}`, Accept: "application/json", "Content-Type": "application/json" },
      signal: AbortSignal.timeout(timeout),
    }).catch(() => {
      throw new HttpError(502, "CodeTrunk could not be reached.");
    });
    const asked = Number(res.headers.get("retry-after")) || 0;
    // A very long wait is not worth holding the request open for. The build tries again later.
    if (res.status !== 429 || attempt >= WAITS.length || asked > 120) return res;
    await res.body?.cancel();
    await new Promise((done) => setTimeout(done, Math.max(asked, WAITS[attempt]) * 1000));
  }
}

async function get<T>(env: Env, path: string, message: string): Promise<T> {
  const res = await call(env, path);
  if (!res.ok) throw new HttpError(502, `${message} (answer ${res.status})`);
  return (await res.json()) as T;
}

export const repoInfo = (env: Env) =>
  get<{ html_url: string; private: boolean; full_name: string }>(env, "", "CodeTrunk could not open the repository.");

export async function getHead(env: Env): Promise<{ commit: string; tree: string }> {
  const branch = await get<{ commit: { id: string } }>(env, `/branches/${encodeURIComponent(env.REPO_BRANCH)}`, "CodeTrunk could not find the branch.");
  return { commit: branch.commit.id, tree: branch.commit.id };
}

interface TreeEntry {
  path: string;
  type: string;
  sha: string;
}

// The entries of one folder, given its version id. Long folders come in pages.
async function tree(env: Env, sha: string): Promise<TreeEntry[]> {
  const all: TreeEntry[] = [];
  for (let page = 1; ; page++) {
    const part = await get<{ tree?: TreeEntry[]; truncated?: boolean }>(env, `/git/trees/${sha}?per_page=1000&page=${page}`, "CodeTrunk could not read the file list.");
    all.push(...(part.tree ?? []));
    if (!part.truncated || !part.tree?.length) return all;
  }
}

// Returns each record file name with its current version id.
// It walks the folders one by one. Asking for data/records as "contents" takes many seconds with hundreds of files.
export async function listRecordFiles(env: Env, commit: string): Promise<Map<string, string>> {
  let entries = await tree(env, commit);
  for (const name of ["data", "records"]) {
    const next = entries.find((e) => e.type === "tree" && e.path === name);
    if (!next) return new Map();
    entries = await tree(env, next.sha);
  }
  return new Map(entries.filter((e) => e.type === "blob" && isRecord.test(e.path)).map((e) => [e.path, e.sha]));
}

// The whole repository in one request, so reading hundreds of records does not hit the request limit.
export async function downloadArchive(env: Env, commit: string): Promise<Buffer> {
  const res = await call(env, `/archive/${commit}.tar.gz`, {}, 300000);
  if (!res.ok) throw new HttpError(502, `CodeTrunk could not pack the repository. (answer ${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

export async function readBlob(env: Env, sha: string): Promise<string> {
  const blob = await get<{ content: string }>(env, `/git/blobs/${sha}`, "CodeTrunk could not read a file.");
  return Buffer.from(blob.content, "base64").toString("utf8");
}

export async function readBlobIfThere(env: Env, sha: string): Promise<string | null> {
  const res = await call(env, `/git/blobs/${sha}`);
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new HttpError(502, `CodeTrunk could not read the earlier version. (answer ${res.status})`);
  return Buffer.from(((await res.json()) as { content: string }).content, "base64").toString("utf8");
}

export async function readTexts(env: Env, commit: string, ids: string[]): Promise<Map<string, { text: string; oid: string }>> {
  const out = new Map<string, { text: string; oid: string }>();
  for (let i = 0; i < ids.length; i += 4) {
    await Promise.all(
      ids.slice(i, i + 4).map(async (id) => {
        if (!/^A\d{3,}$/.test(id)) throw new HttpError(400, "A record id looks wrong.");
        const res = await call(env, `/contents/data/records/${id}.json?ref=${commit}`);
        if (res.status === 404) return;
        if (!res.ok) throw new HttpError(502, "CodeTrunk could not read the records.");
        const file = (await res.json()) as { content: string; sha: string };
        out.set(id, { text: Buffer.from(file.content, "base64").toString("utf8"), oid: file.sha });
      })
    );
  }
  return out;
}

// One commit for all files. CodeTrunk refuses it if a file changed since it was read.
export async function commitFiles(
  env: Env,
  args: { files: { path: string; content: string; sha?: string }[]; message: string; author: { name: string; email: string } }
): Promise<string> {
  const res = await call(env, "/contents", {
    method: "POST",
    body: JSON.stringify({
      branch: env.REPO_BRANCH,
      message: args.message,
      author: args.author,
      committer: { name: "ATMP KB Publisher", email: env.MAIL_FROM },
      files: args.files.map((f) => ({
        operation: f.sha ? "update" : "create",
        path: f.path,
        content: Buffer.from(f.content).toString("base64"),
        ...(f.sha ? { sha: f.sha } : {}),
      })),
    }),
  });
  if (res.status === 409 || res.status === 422) {
    console.error("CodeTrunk refused the commit.", (await res.text()).slice(0, 300));
    throw new NotFastForward();
  }
  if (!res.ok) throw new HttpError(502, `CodeTrunk did not accept the change. (answer ${res.status})`);
  return ((await res.json()) as { commit: { sha: string } }).commit.sha;
}

// The same version id that Git gives a file.
export async function blobSha(content: string): Promise<string> {
  const body = Buffer.from(content);
  return crypto.createHash("sha1").update(`blob ${body.length}\0`).update(body).digest("hex");
}
