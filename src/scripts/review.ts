import { api } from "./api";
import { requireEditor } from "./guard";
import { addCheck, hasCheck, removeCheck } from "./drafts";
import { mountWorkbar } from "./workbar";
import { attachSuggest } from "./suggest";
import { norm, looseIncludes } from "../lib/normalize";
import { renderRecord } from "./readonly";
import { $, el, say } from "./ui";

interface Summary {
  id: string;
  title: string;
  aliases?: string[];
  disease?: string;
  review?: "checked" | "edited" | "none";
}

const stateText = { none: "Never checked", edited: "Edited, waiting for a check", checked: "Checked" } as const;

async function listMode() {
  $("list-view").hidden = false;
  const data = (await (await fetch("/aggregates.json")).json()) as { records: Summary[] };
  let show: "open" | "done" = "open";
  const input = $<HTMLInputElement>("review-filter");
  const out = $("review-list");

  const draw = () => {
    const q = norm(input.value);
    const rows = data.records
      .filter((r) => (show === "open" ? r.review !== "checked" : r.review === "checked"))
      .filter((r) => !q || looseIncludes(norm([r.id, r.title, ...(r.aliases || []), r.disease || ""].join(" ")), q));
    $("review-count").textContent = `${rows.length} ${rows.length === 1 ? "record" : "records"}`;
    out.replaceChildren(
      ...rows.slice(0, 50).map((r) => {
        const li = el("li", "card record-card");
        const a = el("a", "record-link");
        a.href = `/review?id=${r.id}`;
        a.append(el("span", "name", r.title), el("span", "meta", ` ${r.id}`));
        a.append(el("div", "meta", stateText[r.review || "none"]));
        li.append(a);
        return li;
      }),
      ...(rows.length > 50 ? [el("li", "empty", "Type in the box to narrow the list.")] : []),
      ...(rows.length === 0 ? [el("li", "empty", "No records match.")] : [])
    );
  };

  document.querySelectorAll<HTMLButtonElement>("[data-show]").forEach((b) =>
    b.addEventListener("click", () => {
      show = b.dataset.show as "open" | "done";
      document.querySelectorAll<HTMLButtonElement>("[data-show]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      draw();
    })
  );
  input.addEventListener("input", draw);
  draw();
  void attachSuggest;
}

async function singleMode(id: string, myUid: string, myName: string) {
  $("single-view").hidden = false;
  ($("back-link") as HTMLAnchorElement).href = "/review";
  let data: { record: Record<string, any>; sha: string };
  try {
    data = await api(`/api/record?id=${encodeURIComponent(id)}`);
  } catch (err) {
    say((err as Error).message, true);
    return;
  }
  const { record, sha } = data;
  const edited = record.review?.edited;
  const checked = record.review?.checked;
  const mine = edited ? (edited.uid ? edited.uid === myUid : edited.by === myName) : false;

  const lines = $("review-lines");
  lines.replaceChildren(
    el("p", undefined, edited ? `Edited by ${edited.by} on ${edited.at}.` : "No edit is recorded for this record."),
    el("p", undefined, checked ? `Checked by ${checked.by} on ${checked.at}.` : "Not checked yet.")
  );

  const actions = $("review-actions");
  const edit = el("a", "btn btn-secondary", "Change it in the editor");
  edit.href = `/edit?id=${id}`;
  const draw = () => {
    actions.replaceChildren();
    if (checked) {
      actions.append(el("p", "meta", "This version was already checked. Nothing more is needed."));
    } else if (mine) {
      actions.append(el("p", "meta", "You made the last edit, so another person must check this record."));
    } else if (hasCheck(id)) {
      const undo = el("button", "btn btn-secondary", "Take it off my list");
      undo.type = "button";
      undo.addEventListener("click", () => (removeCheck(id), draw()));
      actions.append(el("p", "meta", "This record is on your list. Press Publish all changes when you have checked all you planned."), undo);
    } else {
      const ok = el("button", "btn btn-primary", "Mark as checked");
      ok.type = "button";
      ok.addEventListener("click", () => {
        if (!addCheck({ id, baseSha: sha, title: record.title })) return say("Could not save in this browser.", true);
        say(`${id} was added to your list. Check more records, then publish them together.`);
        draw();
      });
      actions.append(ok);
    }
    actions.append(edit);
  };
  draw();

  $("review-record").replaceChildren(renderRecord(record));
}

async function main() {
  const me = await requireEditor();
  if (!me) return;
  mountWorkbar($("workbar"));
  const id = new URLSearchParams(location.search).get("id");
  if (id) await singleMode(id, me.uid, me.name);
  else await listMode();
}

main();
