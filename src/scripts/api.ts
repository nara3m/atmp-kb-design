import { getToken, request } from "./session";

// Calls the server with the signed in person's token. The server checks the token every time.
export async function api<T = any>(path: string, method = "GET", body?: unknown): Promise<T> {
  // Browser tests can stand in for the server. This branch is removed from real builds.
  if (import.meta.env.PUBLIC_KB_TEST === "1") {
    const hook = (window as any).__kbTest;
    if (hook) return hook.handler(path, method, body) as T;
  }
  if (!getToken()) throw new Error("Please sign in first.");
  return request<T>(path, method, body);
}
