import { requireEditor } from "./guard";
import { listChecks, listDrafts, newTempId, removeCheck, removeDraft } from "./drafts";
import { mountWorkbar } from "./workbar";
import { attachSuggest, type Option } from "./suggest";
import { norm } from "../lib/normalize";
import { setupBulk } from "./bulk";
import { $, el, confirmButton } from "./ui";

function when(ms: number) {
  return new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function drawDrafts() {
  const list = listDrafts();
  $("draft-count").textContent = String(list.length);
  $("draft-list").replaceChildren(
    ...(list.length
      ? list.map((d) => {
          const li = el("li", "person");
          const info = el("div");
          info.append(el("div", "person-name", `${d.title} ${d.id ? d.id : "New record"}`), el("div", "meta", `Saved ${when(d.savedAt)}. Not published yet.`));
          if (d.problem) info.append(el("div", "problem", d.problem));
          const actions = el("div", "person-actions");
          const open = el("a", "btn btn-secondary", "Continue");
          open.href = d.id ? `/edit?id=${d.id}` : `/edit?new=1&t=${d.tempId}`;
          actions.append(open, confirmButton("Discard", async () => (removeDraft(d.key), drawDrafts()), true));
          li.append(info, actions);
          return li;
        })
      : [el("li", "empty", "You have no changed records.")])
  );
}

function drawChecks() {
  const list = listChecks();
  $("check-count").textContent = String(list.length);
  $("check-list").replaceChildren(
    ...(list.length
      ? list.map((c) => {
          const li = el("li", "person");
          const info = el("div");
          info.append(el("div", "person-name", `${c.title} ${c.id}`), el("div", "meta", "Marked as checked. Not published yet."));
          if (c.problem) info.append(el("div", "problem", c.problem));
          const actions = el("div", "person-actions");
          const open = el("a", "btn btn-secondary", "Open");
          open.href = `/review?id=${c.id}`;
          actions.append(open, el("span"));
          actions.lastElementChild!.replaceWith(confirmButton("Take off the list", async () => (removeCheck(c.id), drawChecks()), true));
          li.append(info, actions);
          return li;
        })
      : [el("li", "empty", "You have not marked any record as checked.")])
  );
}

async function main() {
  const me = await requireEditor();
  if (!me) return;
  mountWorkbar($("workbar"));
  ($("new-record") as HTMLAnchorElement).href = `/edit?new=1&t=${newTempId()}`;
  drawDrafts();
  drawChecks();
  window.addEventListener("kb-pending", () => (drawDrafts(), drawChecks()));
  if (me.role === "senior_editor" || me.role === "admin") setupBulk(() => drawDrafts());

  try {
    const data = (await (await fetch("/aggregates.json")).json()) as { records: { id: string; title: string; aliases?: string[] }[] };
    const options: Option[] = data.records.map((r) => ({
      id: r.id,
      label: r.title,
      meta: r.id,
      hay: norm([r.id, r.title, ...(r.aliases || [])].join(" ")),
    }));
    attachSuggest($<HTMLInputElement>("open-record"), {
      options: () => options,
      onPick: (o) => (location.href = `/edit?id=${o.id}`),
    });
  } catch {
    $("open-record").setAttribute("disabled", "true");
  }
}

main();
