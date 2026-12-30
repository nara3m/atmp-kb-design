// Keeps a local copy of the records in step with the repository.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Env } from "./types.ts";
import { blobSha, downloadArchive, getHead, listRecordFiles, readBlob } from "./repo.ts";

// With more changed files than this, one archive is downloaded instead of each file.
const MANY = 20;

// Writes the wanted files found in the archive and returns the ones still missing.
async function fromArchive(env: Env, commit: string, wanted: [string, string][], dir: string): Promise<[string, string][]> {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "kb-records-"));
  try {
    const file = path.join(temp, "repository.tar.gz");
    fs.writeFileSync(file, await downloadArchive(env, commit));
    await promisify(execFile)("tar", ["-xzf", file, "-C", temp]);
    // The archive holds one folder, named after the repository.
    const top = fs.readdirSync(temp, { withFileTypes: true }).find((e) => e.isDirectory());
    const missing: [string, string][] = [];
    for (const [name, sha] of wanted) {
      const source = path.join(temp, top?.name ?? "", "data/records", name);
      const text = top && fs.existsSync(source) && fs.lstatSync(source).isFile() ? fs.readFileSync(source, "utf8") : null;
      if (text !== null && (await blobSha(text)) === sha) fs.writeFileSync(path.join(dir, name), text);
      else missing.push([name, sha]);
    }
    return missing;
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

// Only files that changed are written.
export async function sync(env: Env) {
  const head = await getHead(env);
  const remote = await listRecordFiles(env, head.tree);
  if (remote.size === 0) throw new Error("No records were found in data/records in the repository.");
  const dir = "data/records";
  const local = new Set(fs.readdirSync(dir));
  let wanted: [string, string][] = [];
  for (const [name, sha] of remote) {
    if (local.has(name) && (await blobSha(fs.readFileSync(path.join(dir, name), "utf8"))) === sha) continue;
    wanted.push([name, sha]);
  }
  if (wanted.length > MANY) {
    try {
      wanted = await fromArchive(env, head.commit, wanted, dir);
    } catch (err) {
      console.error("The archive could not be used. Reading the files one by one.", (err as Error).message);
    }
  }
  // Files written so far stay, so a build that is stopped here carries on next time.
  for (let i = 0; i < wanted.length; i += 4) {
    await Promise.all(wanted.slice(i, i + 4).map(async ([name, sha]) => fs.writeFileSync(path.join(dir, name), await readBlob(env, sha))));
  }
  for (const name of local) if (!remote.has(name)) fs.rmSync(path.join(dir, name));
}

