import crypto from "node:crypto";
import type { Caller } from "./types.ts";
import { HttpError } from "./types.ts";
import { q } from "./db.ts";

const recordId = (v: unknown) => (typeof v === "string" && /^A\d{3,}$/.test(v) ? v : null);

// People can only add to and change their own visit notes.
export async function addVisit(caller: Caller, body: Record<string, unknown>) {
  if (!caller.verified) throw new HttpError(403, "Please confirm your email address first.");
  const id = crypto.randomBytes(12).toString("hex");
  const record = recordId(body.recordId);
  await q("insert into visits (id, uid, started_by, records) values ($1, $2, $3, $4)", [id, caller.uid, body.login ? "login" : "return", record ? [record] : []]);
  return { id };
}

export async function touchVisit(caller: Caller, body: Record<string, unknown>) {
  const record = recordId(body.recordId);
  await q(
    `update visits set last_seen_at = now(), pages = pages + $3,
     records = case when $4::text is null or $4 = any(records) or cardinality(records) >= 200 then records else array_append(records, $4) end
     where id = $1 and uid = $2`,
    [String(body.id), caller.uid, body.page === true ? 1 : 0, record]
  );
  return { ok: true };
}
