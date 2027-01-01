import type { Caller, Env, Profile, Role } from "./types.ts";
import { HttpError, ROLE_RANK } from "./types.ts";
import * as auth from "./auth.ts";
import { requireRole } from "./auth.ts";
import { getProfile, listProfiles, updateProfile } from "./db.ts";
import { publish, readRecord, readVersion, type PublishBody } from "./publish.ts";
import { backup, convertRecords, health, rebuild, setRoleByEmail, usage } from "./admin.ts";
import { requestBuild } from "./site.ts";
import { install, updateInfo } from "./update.ts";
import { addVisit, touchVisit } from "./visits.ts";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    if (body && typeof body === "object") return body as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new HttpError(400, "The request was not understood.");
}

function uidFrom(body: Record<string, unknown>): string {
  const uid = body.uid;
  if (typeof uid !== "string" || !/^[A-Za-z0-9]{1,128}$/.test(uid)) throw new HttpError(400, "A valid user is needed.");
  return uid;
}

function publicView(p: Profile) {
  return { uid: p.uid, name: p.name, affiliation: p.affiliation, email: p.email, role: p.role, approved: p.approved };
}

const myRank = (caller: Caller) => ROLE_RANK[caller.profile?.role ?? "viewer"];

// Only an admin may touch admin roles. Senior editors manage the rest.
function mayAssign(caller: Caller, current: Role, wanted: Role) {
  if ((current === "admin" || wanted === "admin") && myRank(caller) < ROLE_RANK.admin) {
    throw new HttpError(403, "Only an admin can change admin roles.");
  }
}

async function me(caller: Caller) {
  const p = caller.profile;
  return json({
    uid: caller.uid,
    email: caller.email,
    affiliation: p?.affiliation ?? "",
    verified: caller.verified,
    approved: p?.approved === true,
    role: p?.role ?? "viewer",
    name: p?.name ?? "",
  });
}

async function pending(caller: Caller) {
  requireRole(caller, "senior_editor");
  const list = (await listProfiles(false)).filter((p) => !p.declined);
  return json({ users: list.map(publicView) });
}

async function team(caller: Caller) {
  requireRole(caller, "senior_editor");
  const list = await listProfiles(true);
  return json({ users: list.map(publicView) });
}

async function approve(caller: Caller, request: Request) {
  requireRole(caller, "senior_editor");
  const body = await readBody(request);
  const uid = uidFrom(body);
  const role: Role = body.role === "admin" ? "admin" : body.role === "senior_editor" ? "senior_editor" : "editor";
  mayAssign(caller, "viewer", role);
  const target = await getProfile(uid);
  if (!target) throw new HttpError(404, "That user was not found.");
  // Approving is only for people who are not approved yet. Changing a role has its own checks.
  if (target.approved) throw new HttpError(400, "That user is already approved.");
  await updateProfile(uid, { approved: true, declined: false, role, decidedBy: caller.uid });
  return json({ ok: true });
}

async function decline(caller: Caller, request: Request) {
  requireRole(caller, "senior_editor");
  const uid = uidFrom(await readBody(request));
  if (uid === caller.uid) throw new HttpError(400, "You cannot decline your own account.");
  const target = await getProfile(uid);
  if (!target) throw new HttpError(404, "That user was not found.");
  if (target.approved) throw new HttpError(400, "That user is already approved. Use remove access instead.");
  await updateProfile(uid, { declined: true, decidedBy: caller.uid });
  return json({ ok: true });
}

async function changeRole(caller: Caller, request: Request) {
  requireRole(caller, "senior_editor");
  const body = await readBody(request);
  const uid = uidFrom(body);
  if (uid === caller.uid) throw new HttpError(400, "You cannot change your own role.");
  if (body.role !== "editor" && body.role !== "senior_editor" && body.role !== "admin") {
    throw new HttpError(400, "The role must be editor, Senior editor, or admin.");
  }
  const target = await getProfile(uid);
  if (!target || !target.approved) throw new HttpError(404, "That approved user was not found.");
  mayAssign(caller, target.role, body.role);
  await updateProfile(uid, { role: body.role, decidedBy: caller.uid });
  return json({ ok: true });
}

async function revoke(caller: Caller, request: Request) {
  requireRole(caller, "senior_editor");
  const uid = uidFrom(await readBody(request));
  if (uid === caller.uid) throw new HttpError(400, "You cannot remove your own access.");
  const target = await getProfile(uid);
  if (!target) throw new HttpError(404, "That user was not found.");
  mayAssign(caller, target.role, "viewer");
  await updateProfile(uid, { approved: false, declined: true, role: "viewer", decidedBy: caller.uid });
  return json({ ok: true });
}

// One publish at a time, so two people never get the same new record number.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => null);
  return next;
}

export async function handle(request: Request, env: Env): Promise<Response> {
  try {
    const url = new URL(request.url);
    const route = `${request.method} ${url.pathname.replace(/\/+$/, "")}`;

    const from = request.headers.get("x-client-address") || "";

    switch (route) {
      case "GET /api/health":
        return json({ ok: true });
      case "POST /api/auth/signup":
        return json(await auth.signup(env, await readBody(request), from));
      case "POST /api/auth/signin":
        return json(await auth.signin(await readBody(request), from));
      case "POST /api/auth/forgot":
        return json(await auth.forgot(env, await readBody(request), from));
      case "POST /api/auth/reset":
        return json(await auth.reset(await readBody(request)));
      case "POST /api/auth/signout":
        return json(await auth.signout(auth.bearer(request.headers.get("Authorization"))));
    }

    const caller = await auth.identify(request);
    switch (route) {
      case "GET /api/me":
        return await me(caller);
      case "POST /api/auth/resend":
        return json(await auth.resend(env, caller));
      case "POST /api/auth/verify":
        return json(await auth.verify(caller, await readBody(request)));
      case "PATCH /api/profile":
        return json(await auth.updateOwnProfile(caller, await readBody(request)));
      case "POST /api/account/delete":
        return json(await auth.deleteAccount(caller, await readBody(request)));
      case "POST /api/visits":
        return json(await addVisit(caller, await readBody(request)));
      case "POST /api/visits/touch":
        return json(await touchVisit(caller, await readBody(request)));
      case "GET /api/users/pending":
        return await pending(caller);
      case "GET /api/users/team":
        return await team(caller);
      case "POST /api/users/approve":
        return await approve(caller, request);
      case "POST /api/users/decline":
        return await decline(caller, request);
      case "POST /api/users/role":
        return await changeRole(caller, request);
      case "POST /api/users/revoke":
        return await revoke(caller, request);
      case "GET /api/record":
        requireRole(caller, "editor");
        const version = url.searchParams.get("version");
        const id = url.searchParams.get("id") || "";
        return json(await (version ? readVersion(env, id, version) : readRecord(env, id)));
      case "POST /api/publish": {
        requireRole(caller, "editor");
        const body = (await readBody(request)) as PublishBody;
        const result = await inTurn(() => publish(env, caller, body));
        if (result.commit) requestBuild();
        return json(result);
      }
      case "GET /api/admin/health":
        requireRole(caller, "admin");
        return json(await health(env));
      case "GET /api/admin/usage":
        requireRole(caller, "admin");
        return json(await usage(Number(url.searchParams.get("days") || "30")));
      case "POST /api/admin/backup":
        requireRole(caller, "admin");
        await auth.confirmPassword(caller, (await readBody(request)).password);
        return json(await backup());
      case "GET /api/admin/update":
        requireRole(caller, "admin");
        return json(await updateInfo(env));
      case "POST /api/admin/update": {
        requireRole(caller, "admin");
        const body = (await readBody(request)) as Record<string, unknown>;
        await auth.confirmPassword(caller, body.password);
        return json(await install(env, body.tag));
      }
      case "POST /api/admin/rebuild":
        requireRole(caller, "admin");
        return json(await rebuild());
      case "POST /api/admin/convert": {
        requireRole(caller, "admin");
        // Waits for its turn, so it cannot collide with a publish.
        const result = await inTurn(() => convertRecords(env, caller));
        if (result.converted) requestBuild();
        return json(result);
      }
      case "POST /api/admin/role":
        requireRole(caller, "admin");
        return json(await setRoleByEmail(caller, await readBody(request)));
      default:
        throw new HttpError(404, "That address does not exist.");
    }
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    console.error(err);
    return json({ error: "Something went wrong on the server." }, 500);
  }
}
