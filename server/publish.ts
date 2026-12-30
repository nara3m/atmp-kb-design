import type { Caller, Env } from "./types.ts";
import { HttpError, ROLE_RANK } from "./types.ts";
import { buildRecordSchema, sections } from "../src/lib/schema.ts";
import { upgradeRecord } from "../src/lib/upgrade.ts";
import { blobSha, commitFiles, getHead, listRecordFiles, NotFastForward, readBlobIfThere, readTexts } from "./repo.ts";

const MAX_EDITS = 200;
const MAX_EDITS_EDITOR = 50;
const MAX_CHECKS = 100;

interface EditIn {
  tempId?: string;
  id?: string | null;
  baseSha?: string | null;
  record?: unknown;
}
interface CheckIn {
  id?: string;
  baseSha?: string;
}
export interface PublishBody {
  records?: EditIn[];
  checks?: CheckIn[];
}

type Stamp = { by: string; at: string; uid?: string };

// Keeps keys in the same order in every file, so Git changes stay small and readable.
export function serialize(record: Record<string, any>): string {
  const out: Record<string, unknown> = {};
  for (const key of ["id", "title", "aliases"]) if (record[key] !== undefined) out[key] = record[key];
  for (const s of sections) if (record[s.key] !== undefined) out[s.key] = record[s.key];
  return JSON.stringify(out, null, 2) + "\n";
}

function sameEditor(stamp: Stamp | undefined, caller: Caller, name: string): boolean {
  if (!stamp) return false;
  // The name is compared too, because accounts made before the move have new ids now.
  return stamp.uid === caller.uid || stamp.by === name;
}

const isId = (v: unknown): v is string => typeof v === "string" && /^A\d{3,}$/.test(v);

export async function publish(env: Env, caller: Caller, body: PublishBody) {
  const edits = Array.isArray(body.records) ? body.records : [];
  const checks = Array.isArray(body.checks) ? body.checks : [];
  if (edits.length === 0 && checks.length === 0) throw new HttpError(400, "There is nothing to publish.");
  const senior = ROLE_RANK[caller.profile?.role ?? "viewer"] >= ROLE_RANK.senior_editor;
  if (!senior && edits.length > MAX_EDITS_EDITOR) {
    throw new HttpError(400, `Editors can publish up to ${MAX_EDITS_EDITOR} changed records at a time. Senior editors can publish up to ${MAX_EDITS}.`);
  }
  if (edits.length > MAX_EDITS) throw new HttpError(400, `Publish at most ${MAX_EDITS} edited records at a time.`);
  if (checks.length > MAX_CHECKS) throw new HttpError(400, `Publish at most ${MAX_CHECKS} checks at a time.`);

  const name = caller.profile?.name || caller.email;
  const stamp: Stamp = { by: name, at: new Date().toISOString().slice(0, 10), uid: caller.uid };
  const validator = buildRecordSchema();

  for (let attempt = 0; attempt < 3; attempt++) {
    const head = await getHead(env);
    const files = await listRecordFiles(env, head.tree);
    let highest = 0;
    for (const f of files.keys()) highest = Math.max(highest, parseInt(f.slice(1), 10));

    const result = {
      published: [] as { id: string; tempId?: string; sha: string }[],
      checked: [] as { id: string; sha: string }[],
      unchanged: [] as string[],
      conflicts: [] as { id: string; reason: string }[],
      refused: [] as { id: string; reason: string }[],
      invalid: [] as { id?: string; tempId?: string; problems: string[] }[],
    };
    const writes: { path: string; content: string; kind: "edit" | "check"; id: string; tempId?: string }[] = [];
    const editedIds = new Set<string>();

    for (const e of edits) {
      const label = { id: e?.id || undefined, tempId: e?.tempId };
      if (!e || typeof e.record !== "object" || e.record === null || Array.isArray(e.record)) {
        result.invalid.push({ ...label, problems: ["The record is missing."] });
        continue;
      }
      let id: string;
      const isNew = !e.id;
      if (isNew) {
        id = `A${String(highest + 1).padStart(3, "0")}`;
      } else {
        if (!isId(e.id)) {
          result.invalid.push({ ...label, problems: ["The record id looks wrong."] });
          continue;
        }
        id = e.id;
        const current = files.get(`${id}.json`);
        if (!current) {
          result.conflicts.push({ id, reason: "This record no longer exists." });
          continue;
        }
        if (e.baseSha !== current) {
          result.conflicts.push({ id, reason: "Someone else changed this record since you started. Open it to compare the two versions." });
          continue;
        }
      }
      if (editedIds.has(id)) {
        result.invalid.push({ ...label, problems: ["The same record was sent twice."] });
        continue;
      }
      // The review lines are always written by the server and never taken from the browser.
      const candidate: Record<string, any> = { ...upgradeRecord(e.record as Record<string, any>), id };
      candidate.review = { edited: stamp };
      const parsed = validator.safeParse(candidate);
      if (!parsed.success) {
        result.invalid.push({ ...label, problems: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "record"}. ${i.message}`) });
        continue;
      }
      if (isNew) highest += 1;
      editedIds.add(id);
      writes.push({ path: `data/records/${id}.json`, content: serialize(parsed.data), kind: "edit", id, tempId: e.tempId });
    }

    const checkIds = [...new Set(checks.map((c) => c?.id).filter(isId))];
    const toRead = checkIds.filter((id) => !editedIds.has(id) && files.has(`${id}.json`));
    const texts = await readTexts(env, head.commit, toRead);

    for (const c of checks) {
      if (!c || !isId(c.id)) {
        result.invalid.push({ problems: ["A check was sent with a wrong id."] });
        continue;
      }
      const id = c.id;
      if (editedIds.has(id)) {
        result.refused.push({ id, reason: "You edited this record in the same publish. Another person must check it." });
        continue;
      }
      const current = files.get(`${id}.json`);
      if (!current) {
        result.conflicts.push({ id, reason: "This record no longer exists." });
        continue;
      }
      if (c.baseSha !== current) {
        result.conflicts.push({ id, reason: "This record changed after you opened it. Open it again and check the new version." });
        continue;
      }
      const file = texts.get(id);
      if (!file) {
        result.conflicts.push({ id, reason: "This record could not be read. Try again." });
        continue;
      }
      let record: Record<string, any>;
      try {
        record = upgradeRecord(JSON.parse(file.text));
      } catch {
        result.conflicts.push({ id, reason: "This record file is damaged." });
        continue;
      }
      const review = record.review || {};
      if (review.checked) {
        result.unchanged.push(id);
        continue;
      }
      if (sameEditor(review.edited, caller, name)) {
        result.refused.push({ id, reason: "You made the last edit, so another person must check it." });
        continue;
      }
      record.review = { ...review, checked: stamp };
      writes.push({ path: `data/records/${id}.json`, content: serialize(record), kind: "check", id });
    }

    if (writes.length === 0) return { commit: null, ...result };

    const lines = [
      writes.some((w) => w.kind === "edit") ? `Edited ${writes.filter((w) => w.kind === "edit").map((w) => w.id).join(", ")}.` : "",
      writes.some((w) => w.kind === "check") ? `Checked ${writes.filter((w) => w.kind === "check").map((w) => w.id).join(", ")}.` : "",
    ].filter(Boolean);

    try {
      const commit = await commitFiles(env, {
        files: writes.map((w) => ({ path: w.path, content: w.content, sha: files.get(`${w.id}.json`) })),
        message: `Publish ${writes.length} ${writes.length === 1 ? "record" : "records"} by ${name}\n\n${lines.join("\n")}`,
        author: { name, email: caller.email },
      });
      for (const w of writes) {
        const sha = await blobSha(w.content);
        if (w.kind === "edit") result.published.push({ id: w.id, ...(w.tempId ? { tempId: w.tempId } : {}), sha });
        else result.checked.push({ id: w.id, sha });
      }
      return { commit, ...result };
    } catch (err) {
      if (!(err instanceof NotFastForward)) throw err;
    }
  }
  throw new HttpError(409, "Someone else published at the same moment. Please press Publish again.");
}

// An earlier version of a record, so the two sets of changes can be told apart. Null when it is gone.
export async function readVersion(env: Env, id: string, version: string) {
  if (!isId(id) || !/^[0-9a-f]{40}$/.test(version)) throw new HttpError(400, "That version looks wrong.");
  const text = await readBlobIfThere(env, version);
  try {
    const record = text === null ? null : upgradeRecord(JSON.parse(text));
    // Only versions of this record are handed out, never another file of the repository.
    return { record: record?.id === id ? record : null };
  } catch {
    return { record: null };
  }
}

// Opening a record needs one request only. The branch name gives the latest version.
export async function readRecord(env: Env, id: string) {
  if (!isId(id)) throw new HttpError(400, "A valid record id is needed.");
  const found = (await readTexts(env, encodeURIComponent(env.REPO_BRANCH), [id])).get(id);
  if (!found) throw new HttpError(404, "That record was not found.");
  return { record: upgradeRecord(JSON.parse(found.text)), sha: found.oid };
}
