import { getHint } from "./hint";
import { FREE_RECORDS } from "../config";

const hint = getHint();

// Header links.
const account = document.getElementById("nav-account") as HTMLAnchorElement | null;
const team = document.getElementById("nav-team") as HTMLAnchorElement | null;
const adminLink = document.getElementById("nav-admin") as HTMLAnchorElement | null;
if (hint && account) {
  account.textContent = hint.name ? hint.name : "Account";
}
if ((hint?.role === "senior_editor" || hint?.role === "admin") && team) team.hidden = false;
if (hint?.role === "admin" && adminLink) adminLink.hidden = false;

const isEditor = Boolean(hint && hint.approved && hint.role !== "viewer");
document.querySelectorAll<HTMLElement>("[data-editor-only]").forEach((node) => (node.hidden = !isEditor));
const work = document.getElementById("nav-work") as HTMLAnchorElement | null;
if (work && isEditor) {
  work.hidden = false;
  const pending = Number(localStorage.getItem("kb-pending") || "0");
  work.textContent = pending > 0 ? `My work ${pending}` : "My work";
}

// On a record page the back button does what the browser Back button does, when the visitor came from this site.
// If the page was opened from a bookmark or a new tab, it stays a link to the search page.
const back = document.getElementById("back-link") as HTMLAnchorElement | null;
if (back) {
  let cameFromHere = false;
  try {
    cameFromHere = document.referrer !== "" && new URL(document.referrer).origin === location.origin && history.length > 1;
  } catch {
    cameFromHere = false;
  }
  if (cameFromHere) {
    const label = document.getElementById("back-label");
    if (label) label.textContent = "Back";
    back.addEventListener("click", (e) => {
      e.preventDefault();
      history.back();
    });
  }
}

const recordId = document.body.dataset.record;

// Visitors without an account can read a limited number of different records.
// After that, the record is hidden and a sign in is needed. This is a strong nudge for people,
// and it cannot be a lock, because the files are public and browser storage can be cleared.
function gate() {
  if (!recordId || hint) return;
  const dialog = document.getElementById("gate") as HTMLDialogElement | null;
  if (!dialog) return;
  let viewed: string[] = [];
  try {
    viewed = JSON.parse(localStorage.getItem("kb-viewed") || "[]");
  } catch {
    viewed = [];
  }
  if (viewed.includes(recordId)) return;
  if (viewed.length < FREE_RECORDS) {
    try {
      localStorage.setItem("kb-viewed", JSON.stringify([...viewed, recordId]));
    } catch {
      // Storage may be blocked. The record is then shown without counting.
    }
    return;
  }

  // The record content is removed from the page, so it cannot be read by lifting the dialog.
  document.querySelector("article")?.replaceChildren();
  document.documentElement.classList.add("gated");
  const next = encodeURIComponent(location.pathname);
  (document.getElementById("gate-create") as HTMLAnchorElement).href = `/account?next=${next}#create`;
  (document.getElementById("gate-signin") as HTMLAnchorElement).href = `/account?next=${next}`;
  dialog.addEventListener("cancel", (e) => e.preventDefault());
  dialog.addEventListener("close", () => dialog.showModal());
  dialog.showModal();
}

gate();

if (hint) {
  import("./track").then((m) => m.startTracking(recordId));
}
