import { getToken, request, waitForUser } from "./session";
import { clearHint, setHint } from "./hint";
import { HEARTBEAT_MINUTES, MAX_HEARTBEATS } from "../config";

// Records one small session note for signed in people. Any problem here is ignored on purpose.
export async function startTracking(recordId?: string) {
  try {
    if (!getToken()) return clearHint();
    const key = "kb-session";
    let id = sessionStorage.getItem(key);
    if (!id) {
      const user = await waitForUser();
      if (!user) return clearHint();
      if (!user.verified) return;
      const made = await request<{ id: string }>("/api/visits", "POST", { recordId, login: Boolean(sessionStorage.getItem("kb-login")) });
      id = made.id;
      sessionStorage.setItem(key, id);
      sessionStorage.removeItem("kb-login");
      // Once per session the saved note about the person is refreshed.
      setHint({ name: user.name, role: user.role, approved: user.approved });
    } else {
      await request("/api/visits/touch", "POST", { id, recordId, page: true });
    }

    const visit = id;
    let beats = 0;
    window.setInterval(async () => {
      if (document.visibilityState !== "visible" || beats >= MAX_HEARTBEATS) return;
      beats++;
      try {
        await request("/api/visits/touch", "POST", { id: visit });
      } catch {
        // Ignored.
      }
    }, HEARTBEAT_MINUTES * 60 * 1000);
  } catch {
    // Tracking must never break the page.
  }
}
