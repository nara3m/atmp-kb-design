// Who is signed in. A random token from our own server is kept in this browser.
const KEY = "kb-token";

export const firebaseReady = true;
export const loadFirebase = () => Promise.resolve();

export function getToken(): string {
  try {
    return localStorage.getItem(KEY) || "";
  } catch {
    return "";
  }
}

export function setToken(token: string) {
  try {
    if (token) localStorage.setItem(KEY, token);
    else localStorage.removeItem(KEY);
  } catch {
    // Storage may be blocked. The person then stays signed out.
  }
}

export interface User {
  uid: string;
  email: string;
  verified: boolean;
  approved: boolean;
  role: "viewer" | "editor" | "senior_editor" | "admin";
  name: string;
  affiliation: string;
}

export async function request<T = any>(path: string, method = "GET", body?: unknown): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let data: any = {};
  try {
    data = await res.json();
  } catch {
    // The answer was not JSON.
  }
  if (!res.ok) {
    if (res.status === 401 && token) setToken("");
    throw Object.assign(new Error(data.error || "The request failed. Please try again."), { status: res.status });
  }
  return data as T;
}

export async function waitForUser(): Promise<User | null> {
  if (!getToken()) return null;
  try {
    return await request<User>("/api/me");
  } catch (err) {
    if ((err as { status?: number }).status === 401) return null;
    throw err;
  }
}
