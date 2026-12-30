import type { Caller, Env, Role } from "./types.ts";
import { HttpError } from "./types.ts";
import { q, getProfile, updateProfile, toProfile } from "./db.ts";
import { norm } from "../src/lib/normalize.ts";
import { blobSha, commitFiles, getHead, listRecordFiles, NotFastForward, readBlob, repoInfo } from "./repo.ts";
import { serialize } from "./publish.ts";
import { upgradeRecord } from "../src/lib/upgrade.ts";
import { buildRecordSchema } from "../src/lib/schema.ts";
import fs from "node:fs";
import { buildStatus, requestBuild } from "./site.ts";

async function part<T extends object>(fn: () => Promise<T>) {
  try {
    return { status: "ok" as const, ...(await fn()) };
  } catch (err) {
    const message = err instanceof HttpError ? err.message : "This check failed.";
    const notSetUp = err instanceof HttpError && /not set up/.test(message);
    return { status: notSetUp ? ("not_set_up" as const) : ("problem" as const), message };
  }
}

export async function health(env: Env) {
  const repo = await part(async () => {
    const info = await repoInfo(env);
    const head = await getHead(env);
    const files = await listRecordFiles(env, head.tree);
    let highest = 0;
    for (const f of files.keys()) highest = Math.max(highest, parseInt(f.slice(1), 10));
    const warnings = info.private ? [] : ["The repository is public. Make it private so editor emails stay hidden."];
    return { url: info.html_url, repo: info.full_name, records: files.size, highestId: highest, warnings };
  });

  const site = await part(async () => {
    const s = buildStatus();
    if (s.error) throw new HttpError(500, s.error);
    return { ...s, message: s.running ? "A build is running now." : undefined };
  });

  const database = await part(async () => {
    const [n] = await q(`select
      (select count(*) from users)::int as users,
      (select count(*) from users where approved)::int as approved,
      (select count(*) from visits where started_at >= now() - interval '7 days')::int as sessions7,
      (select count(*) from visits where started_at >= now() - interval '30 days')::int as sessions30`);
    return { ...n, waiting: n.users - n.approved };
  });

  return { repo, site, database };
}

export async function rebuild() {
  requestBuild();
  return { ok: true };
}

// Rewrites record files that still use the old field names. Safe to run again.
export async function convertRecords(env: Env, caller: Caller) {
  const head = await getHead(env);
  const files = await listRecordFiles(env, head.tree);
  const validator = buildRecordSchema();
  const writes: { path: string; content: string; sha: string }[] = [];
  const skipped: string[] = [];
  for (const [name, sha] of files) {
    // The copy kept for building the site is used when it is the same version.
    let text = "";
    try {
      text = fs.readFileSync(`data/records/${name}`, "utf8");
    } catch {
      // Not copied yet.
    }
    if (!text || (await blobSha(text)) !== sha) text = await readBlob(env, sha);
    try {
      const old = JSON.parse(text);
      const next = upgradeRecord(old);
      if (JSON.stringify(next) === JSON.stringify(old)) continue;
      const { review, ...rest } = validator.parse(next) as Record<string, any>;
      writes.push({ path: `data/records/${name}`, content: serialize(review ? { ...rest, review } : rest), sha });
    } catch {
      skipped.push(name);
    }
  }
  const name = caller.profile?.name || caller.email;
  let converted = 0;
  try {
    for (let i = 0; i < writes.length; i += 100) {
      const batch = writes.slice(i, i + 100);
      await commitFiles(env, { files: batch, message: `Convert ${batch.length} records to the new format`, author: { name, email: caller.email } });
      converted += batch.length;
    }
  } catch (err) {
    if (err instanceof NotFastForward) throw new HttpError(409, `${converted} records were converted, then the repository changed. Press the button again.`);
    throw err;
  }
  return { converted, unchanged: files.size - converted - skipped.length, skipped: skipped.slice(0, 20) };
}

// Everything that is only in the database. Passwords are stored scrambled and stay that way.
export async function backup() {
  return { at: new Date().toISOString(), users: await q("select * from users"), visits: await q("select * from visits") };
}

// Gives a role to an existing account by its confirmed email address.
export async function setRoleByEmail(caller: Caller, body: Record<string, unknown>) {
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const role = body.role as Role;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "That email address does not look right.");
  if (role !== "editor" && role !== "senior_editor" && role !== "admin") throw new HttpError(400, "The role must be editor, Senior editor, or admin.");

  const [account] = await q("select uid, verified from users where email = $1", [email]);
  if (!account) throw new HttpError(404, "No account uses that email address. Ask the person to create an account first.");
  if (!account.verified) throw new HttpError(400, "That person has not confirmed their email address yet.");
  if (account.uid === caller.uid) throw new HttpError(400, "You cannot change your own role.");
  const profile = (await getProfile(account.uid))!;

  await updateProfile(account.uid, { approved: true, declined: false, role, decidedBy: caller.uid });
  return { ok: true, name: profile.name };
}

const MAX_NOTES = 3000;

// Sums the visit notes of signed in people. No names are returned, only counts.
export async function usage(days: number) {
  if (![7, 30, 90].includes(days)) throw new HttpError(400, "Choose 7, 30, or 90 days.");
  const dayMs = 24 * 60 * 60 * 1000;
  const since = new Date(Date.now() - days * dayMs);
  const [notes, profiles] = await Promise.all([
    q("select * from visits where started_at >= $1 order by started_at desc limit $2", [since, MAX_NOTES]).then((rows) =>
      rows.map((v) => ({
        uid: v.uid as string,
        startedAt: (v.started_at as Date).toISOString(),
        lastSeenAt: (v.last_seen_at as Date).toISOString(),
        startedBy: v.started_by as string,
        pages: v.pages as number,
        records: v.records as string[],
      }))
    ),
    q("select * from users limit 5000").then((rows) => rows.map(toProfile)),
  ]);

  const visitors = new Set<string>();
  const perDay = new Map<string, { visits: number; people: Set<string> }>();
  for (let i = days - 1; i >= 0; i--) perDay.set(new Date(Date.now() - i * dayMs).toISOString().slice(0, 10), { visits: 0, people: new Set() });

  const recordCounts = new Map<string, number>();
  const minutes: number[] = [];
  let pages = 0;
  let returning = 0;
  for (const n of notes) {
    visitors.add(n.uid);
    pages += n.pages;
    if (n.startedBy === "return") returning++;
    const secs = Math.max(0, Math.min(6 * 3600, (Date.parse(n.lastSeenAt) - Date.parse(n.startedAt)) / 1000));
    minutes.push(secs / 60);
    const day = perDay.get(n.startedAt.slice(0, 10));
    if (day) {
      day.visits++;
      day.people.add(n.uid);
    }
    for (const id of new Set(n.records)) recordCounts.set(id, (recordCounts.get(id) ?? 0) + 1);
  }

  minutes.sort((a, b) => a - b);
  const average = minutes.length ? minutes.reduce((a, b) => a + b, 0) / minutes.length : 0;
  const median = minutes.length ? minutes[Math.floor(minutes.length / 2)] : 0;

  const byUid = new Map(profiles.map((p) => [p.uid, p.affiliation]));
  const groups = new Map<string, { people: Set<string>; labels: Map<string, number> }>();
  for (const uid of visitors) {
    const label = (byUid.get(uid) || "").trim();
    const key = norm(label);
    if (!key) continue;
    const g = groups.get(key) ?? { people: new Set(), labels: new Map() };
    g.people.add(uid);
    g.labels.set(label, (g.labels.get(label) ?? 0) + 1);
    groups.set(key, g);
  }

  return {
    days,
    truncated: notes.length >= MAX_NOTES,
    totals: {
      visits: notes.length,
      visitors: visitors.size,
      pages,
      returning,
      averageMinutes: Math.round(average * 10) / 10,
      medianMinutes: Math.round(median * 10) / 10,
    },
    daily: [...perDay.entries()].map(([date, d]) => ({ date, visits: d.visits, visitors: d.people.size })),
    topRecords: [...recordCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10).map(([id, visits]) => ({ id, visits })),
    affiliations: [...groups.values()]
      .map((g) => ({ name: [...g.labels.entries()].sort((a, b) => b[1] - a[1])[0][0], people: g.people.size }))
      .sort((a, b) => b.people - a.people || a.name.localeCompare(b.name))
      .slice(0, 10),
  };
}
