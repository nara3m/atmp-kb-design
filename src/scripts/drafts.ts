import { api } from "./api";

export interface Draft {
  key: string;
  id: string | null;
  tempId: string | null;
  baseSha: string | null;
  record: Record<string, any>;
  title: string;
  savedAt: number;
  problem?: string;
}

export interface PendingCheck {
  id: string;
  baseSha: string;
  title: string;
  problem?: string;
}

let uid = "";
export function setUser(value: string) {
  uid = value;
}

const draftKey = () => `kb-drafts:${uid}`;
const checkKey = () => `kb-checks:${uid}`;

function read<T>(key: string): Record<string, T> {
  try {
    return JSON.parse(localStorage.getItem(key) || "{}");
  } catch {
    return {};
  }
}

function write(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    announce();
    return true;
  } catch {
    return false;
  }
}

export const listDrafts = (): Draft[] => Object.values(read<Draft>(draftKey())).sort((a, b) => b.savedAt - a.savedAt);
export const getDraft = (key: string): Draft | undefined => read<Draft>(draftKey())[key];
export const listChecks = (): PendingCheck[] => Object.values(read<PendingCheck>(checkKey()));
export const hasCheck = (id: string) => Boolean(read<PendingCheck>(checkKey())[id]);

export function saveDraft(draft: Draft): boolean {
  const all = read<Draft>(draftKey());
  all[draft.key] = draft;
  return write(draftKey(), all);
}

export function removeDraft(key: string) {
  const all = read<Draft>(draftKey());
  delete all[key];
  write(draftKey(), all);
}

export function addCheck(check: PendingCheck): boolean {
  const all = read<PendingCheck>(checkKey());
  all[check.id] = check;
  return write(checkKey(), all);
}

export function removeCheck(id: string) {
  const all = read<PendingCheck>(checkKey());
  delete all[id];
  write(checkKey(), all);
}

export const pendingTotal = () => listDrafts().length + listChecks().length;

export function newTempId(): string {
  return `new-${Math.random().toString(36).slice(2, 10)}`;
}

// The number is kept in one place so other pages can show it without reading the whole store.
function announce() {
  try {
    localStorage.setItem("kb-pending", String(pendingTotal()));
  } catch {
    // Ignored.
  }
  window.dispatchEvent(new Event("kb-pending"));
}

interface PublishResult {
  commit: string | null;
  published: { id: string; tempId?: string; sha: string }[];
  checked: { id: string; sha: string }[];
  unchanged: string[];
  conflicts: { id: string; reason: string }[];
  refused: { id: string; reason: string }[];
  invalid: { id?: string; tempId?: string; problems: string[] }[];
}

function mark(key: string, problem: string) {
  const all = read<Draft>(draftKey());
  if (all[key]) {
    all[key].problem = problem;
    write(draftKey(), all);
    return true;
  }
  return false;
}

function markCheck(id: string, problem: string) {
  const all = read<PendingCheck>(checkKey());
  if (all[id]) {
    all[id].problem = problem;
    write(checkKey(), all);
  }
}

// Sends every draft and every check in one request, then tidies what was accepted.
export async function publishAll(): Promise<{ lines: string[]; attention: number }> {
  const drafts = listDrafts();
  const checks = listChecks();
  if (drafts.length === 0 && checks.length === 0) return { lines: ["There is nothing to publish."], attention: 0 };

  const res = await api<PublishResult>("/api/publish", "POST", {
    records: drafts.map((d) => ({ id: d.id, tempId: d.tempId ?? undefined, baseSha: d.baseSha, record: d.record })),
    checks: checks.map((c) => ({ id: c.id, baseSha: c.baseSha })),
  });

  const created: string[] = [];
  for (const p of res.published) {
    removeDraft(p.tempId || p.id);
    if (p.tempId) created.push(p.id);
  }
  for (const c of res.checked) removeCheck(c.id);
  for (const id of res.unchanged) removeCheck(id);

  let attention = 0;
  for (const c of res.conflicts) {
    attention++;
    if (!mark(c.id, c.reason)) markCheck(c.id, c.reason);
  }
  for (const r of res.refused) {
    attention++;
    markCheck(r.id, r.reason);
  }
  for (const bad of res.invalid) {
    attention++;
    mark(bad.id || bad.tempId || "", bad.problems.join(" "));
  }

  const lines: string[] = [];
  if (res.published.length) lines.push(`Published ${res.published.length} ${res.published.length === 1 ? "record" : "records"}.`);
  if (created.length) lines.push(`New ${created.length === 1 ? "record" : "records"} created, ${created.join(", ")}.`);
  if (res.checked.length) lines.push(`Checked ${res.checked.length} ${res.checked.length === 1 ? "record" : "records"}.`);
  if (attention) lines.push(`${attention} ${attention === 1 ? "item needs" : "items need"} your attention. Open My work to see why.`);
  if (res.commit) lines.push("The site updates in a few minutes.");
  if (lines.length === 0) lines.push("Nothing needed to be saved.");
  return { lines, attention };
}

// Warns before the tab closes while unpublished work exists. Moving inside the site does not warn.
let inside = false;
// Call before moving to another page of the site from code, so no warning is shown.
export const allowLeave = () => void (inside = true);

export function installLeaveGuard() {
  document.addEventListener("click", (e) => {
    const a = (e.target as HTMLElement).closest("a");
    if (a && a.origin === location.origin) inside = true;
  });
  window.addEventListener("pageshow", () => (inside = false));
  window.addEventListener("beforeunload", (e) => {
    if (!inside && pendingTotal() > 0) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
}
