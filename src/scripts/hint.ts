// A small note in the browser that says someone is signed in. It saves loading Firebase for anonymous visitors.
export interface Hint {
  name: string;
  role: "viewer" | "editor" | "senior_editor" | "admin";
  approved: boolean;
}

const KEY = "kb-user";

export function getHint(): Hint | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Hint) : null;
  } catch {
    return null;
  }
}

export function setHint(hint: Hint) {
  try {
    localStorage.setItem(KEY, JSON.stringify(hint));
  } catch {
    // Storage may be blocked. Nothing else to do.
  }
}

export function clearHint() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Storage may be blocked. Nothing else to do.
  }
}
