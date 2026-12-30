import { firebaseReady, loadFirebase, waitForUser } from "./session";
import { installLeaveGuard, setUser } from "./drafts";
import { $, say } from "./ui";

export interface Me {
  uid: string;
  name: string;
  email: string;
  role: "viewer" | "editor" | "senior_editor" | "admin";
}

export function only(id: string) {
  for (const s of ["state-loading", "state-unconfigured", "state-signin", "state-denied", "state-ready"]) {
    const node = document.getElementById(s);
    if (node) node.hidden = s !== id;
  }
}

// Every editing page starts here. The server checks again on every request.
// A page that still has to fetch its content passes false and calls only("state-ready") when it is drawn.
export async function requireEditor(showWhenAllowed = true): Promise<Me | null> {
  try {
    if (import.meta.env.PUBLIC_KB_TEST === "1" && (window as any).__kbTest) {
      const me = (await (window as any).__kbTest.handler("/api/me", "GET")) as Me;
      setUser(me.uid);
      installLeaveGuard();
      if (showWhenAllowed) only("state-ready");
      return me;
    }
    if (!firebaseReady) return only("state-unconfigured"), null;
    await loadFirebase();
    const user = await waitForUser();
    if (!user) return only("state-signin"), null;
    const me = user; // already the answer of /api/me, so it is not asked twice
    if (!me.verified || !me.approved || me.role === "viewer") return only("state-denied"), null;
    setUser(me.uid);
    installLeaveGuard();
    if (showWhenAllowed) only("state-ready");
    return me;
  } catch (err) {
    only("state-denied");
    say((err as Error).message, true);
    return null;
  }
}
