import { firebaseReady, loadFirebase, waitForUser } from "./session";
import { api } from "./api";
import { $, el, say, plainButton, confirmButton, person } from "./ui";

type Role = "viewer" | "editor" | "senior_editor" | "admin";
interface Person {
  uid: string;
  name: string;
  affiliation: string;
  email: string;
  role: Role;
}

const roleName: Record<Role, string> = { viewer: "Reader", editor: "Editor", senior_editor: "Senior editor", admin: "Admin" };
let me = "";
let myRole: Role = "viewer";

async function act(path: string, body: unknown, done: string) {
  try {
    await api(path, "POST", body);
    say(done);
  } catch (err) {
    say((err as Error).message, true);
  }
  await load();
}

async function load() {
  const [pending, team] = await Promise.all([api<{ users: Person[] }>("/api/users/pending"), api<{ users: Person[] }>("/api/users/team")]);

  $("pending-count").textContent = String(pending.users.length);
  $("pending-list").replaceChildren(
    ...(pending.users.length
      ? pending.users.map((p) =>
          person(p, [
            plainButton("Approve as editor", () => act("/api/users/approve", { uid: p.uid, role: "editor" }, `${p.name} is now an editor.`), true),
            plainButton("Approve as Senior editor", () => act("/api/users/approve", { uid: p.uid, role: "senior_editor" }, `${p.name} is now a Senior editor.`)),
            confirmButton("Decline", () => act("/api/users/decline", { uid: p.uid }, `${p.name} was declined.`), true),
          ])
        )
      : [el("li", "empty", "No accounts are waiting.")])
  );

  $("team-list").replaceChildren(
    ...team.users.map((p) => {
      const controls: HTMLElement[] = [el("span", "chip chip-accent", roleName[p.role])];
      const mayManage = p.uid !== me && (p.role !== "admin" || myRole === "admin");
      if (mayManage) {
        controls.push(
          p.role === "editor"
            ? plainButton("Make Senior editor", () => act("/api/users/role", { uid: p.uid, role: "senior_editor" }, `${p.name} is now a Senior editor.`))
            : plainButton("Make editor", () => act("/api/users/role", { uid: p.uid, role: "editor" }, `${p.name} is now an editor.`)),
          confirmButton("Remove access", () => act("/api/users/revoke", { uid: p.uid }, `Access removed for ${p.name}.`), true)
        );
      }
      return person(p, controls);
    })
  );
}

async function main() {
  $("state-loading").hidden = true;
  if (!firebaseReady) return ($("state-unconfigured").hidden = false);
  await loadFirebase();
  const user = await waitForUser();
  if (!user) return ($("state-signin").hidden = false);
  me = user.uid;
  try {
    const profile = await api<{ role: Role; approved: boolean; verified: boolean }>("/api/me");
    myRole = profile.role;
    if (!profile.verified || !profile.approved || (profile.role !== "senior_editor" && profile.role !== "admin")) {
      return ($("state-denied").hidden = false);
    }
    $("state-team").hidden = false;
    await load();
  } catch (err) {
    $("state-team").hidden = true;
    $("state-denied").hidden = false;
    say((err as Error).message, true);
  }
}

main();
