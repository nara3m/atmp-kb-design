import pg from "pg";
import type { Env, Profile } from "./types.ts";

let pool: pg.Pool;

export async function openDb(env: Env) {
  pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 3 });
  pool.on("error", (err) => console.error("Database connection lost.", err.message));
  await pool.query(`
    create table if not exists users (
      uid text primary key,
      email text not null unique,
      pass text not null,
      verified boolean not null default false,
      name text not null,
      affiliation text not null,
      role text not null default 'viewer',
      approved boolean not null default false,
      declined boolean not null default false,
      decided_by text,
      decided_at timestamptz,
      created_at timestamptz not null default now(),
      consent_at timestamptz not null default now(),
      consent_version text not null
    );
    create table if not exists logins (
      token text primary key,
      uid text not null references users(uid) on delete cascade,
      expires timestamptz not null
    );
    create table if not exists mail_tokens (
      token text primary key,
      uid text not null references users(uid) on delete cascade,
      kind text not null,
      expires timestamptz not null
    );
    create table if not exists visits (
      id text primary key,
      uid text not null references users(uid) on delete cascade,
      started_at timestamptz not null default now(),
      last_seen_at timestamptz not null default now(),
      started_by text not null,
      pages int not null default 1,
      records text[] not null default '{}'
    );
    create index if not exists visits_started on visits (started_at);
  `);
}

export async function q<T = any>(text: string, values: unknown[] = []): Promise<T[]> {
  return (await pool.query(text, values)).rows as T[];
}

export const toProfile = (r: any): Profile => ({
  uid: r.uid,
  name: r.name,
  affiliation: r.affiliation,
  email: r.email,
  role: r.role,
  approved: r.approved,
  declined: r.declined,
});

export async function getProfile(uid: string): Promise<Profile | null> {
  const [row] = await q("select * from users where uid = $1", [uid]);
  return row ? toProfile(row) : null;
}

export async function listProfiles(approved: boolean): Promise<Profile[]> {
  return (await q("select * from users where approved = $1 order by created_at limit 500", [approved])).map(toProfile);
}

export async function updateProfile(uid: string, c: { approved?: boolean; declined?: boolean; role?: string; decidedBy: string }) {
  const rows = await q(
    `update users set approved = coalesce($2, approved), declined = coalesce($3, declined), role = coalesce($4, role),
     decided_by = $5, decided_at = now() where uid = $1 returning uid`,
    [uid, c.approved ?? null, c.declined ?? null, c.role ?? null, c.decidedBy]
  );
  if (!rows.length) throw new Error("No such user.");
}
