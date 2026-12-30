import { sections, buildRecordSchema, type FieldDef, type SectionDef } from "../lib/schema";
import { norm } from "../lib/normalize";
import { describeIssue } from "../lib/problems";
import { COUNTRIES } from "../lib/countryList";
import { attachSuggest, type Option } from "./suggest";
import { api } from "./api";
import { only, requireEditor } from "./guard";
import { allowLeave, getDraft, saveDraft, removeDraft, newTempId } from "./drafts";
import { importFiles } from "./bulk";
import { upgradeRecord } from "../lib/upgrade";
import { toUrl } from "../lib/links";
import { mountWorkbar } from "./workbar";
import { makeExcel, readExcel, saveBlob } from "./excel";
import { parseJson, parseTabs, toTabs } from "../lib/upload";
import { stable } from "../lib/stable";
import { merge, type Answers } from "../lib/merge";
import { $, el, say, confirmButton } from "./ui";

// The entry below the sections for loading and saving files.
const FILES = "files";

type Entry = Record<string, any>;
interface Work {
  title: string;
  aliases: string[];
  single: Record<string, Entry>;
  multi: Record<string, Entry[]>;
}
interface Facet {
  id: string;
  options: { key: string; label: string; count: number; alt: string }[];
}

const editable = sections.filter((s) => s.shape !== "system");
let work: Work;
let facets: Facet[] = [];
let active = editable[0].key;
let key = "";
let recordId: string | null = null;
let tempId: string | null = null;
let baseSha: string | null = null;
let original = "";
let counter = 0;
let timer: number | undefined;
let unsaved = false;
let canLoadMany = false;
let filesBody: HTMLElement | undefined;
let comparing = false;
let looking = false;

function emptyWork(): Work {
  const w: Work = { title: "", aliases: [], single: {}, multi: {} };
  for (const s of editable) (s.shape === "single" ? (w.single[s.key] = {}) : (w.multi[s.key] = []));
  return w;
}

function toWork(input: Record<string, any>): Work {
  // A draft saved before the field names changed is brought up to date.
  const record = upgradeRecord(input);
  const w = emptyWork();
  w.title = record.title || "";
  w.aliases = [...(record.aliases || [])];
  for (const s of editable) {
    if (s.shape === "single") w.single[s.key] = { ...(record[s.key] || {}) };
    else w.multi[s.key] = (record[s.key] || []).map((e: Entry) => ({ ...e }));
  }
  return w;
}

function cleanEntry(s: SectionDef, entry: Entry): Entry | undefined {
  const out: Entry = {};
  for (const f of s.fields) {
    const v = entry[f.key];
    if (f.kind === "tags" || f.kind === "countries") {
      const list = ((v as string[]) || []).map((x) => String(x).trim()).filter(Boolean);
      if (list.length) out[f.key] = f.kind === "countries" ? list.map((c) => c.toUpperCase()) : list;
    } else {
      const text = String(v ?? "").trim();
      if (!text) continue;
      out[f.key] = f.kind === "year" && /^\d+$/.test(text) ? Number(text) : f.kind === "url" ? toUrl(text) ?? text : text;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

// Builds the record that is saved. Empty values are always left out.
function clean(w: Work): Record<string, any> {
  const out: Record<string, any> = { title: w.title.trim() };
  const aliases = w.aliases.map((a) => a.trim()).filter(Boolean);
  if (aliases.length) out.aliases = aliases;
  for (const s of editable) {
    if (s.shape === "single") {
      const e = cleanEntry(s, w.single[s.key]);
      if (e) out[s.key] = e;
    } else {
      const list = w.multi[s.key].map((e) => cleanEntry(s, e)).filter(Boolean);
      if (list.length) out[s.key] = list;
    }
  }
  return out;
}

function showProblems() {
  const result = buildRecordSchema().safeParse({ ...clean(work), id: recordId || "A000" });
  const box = $("problems");
  if (result.success) {
    box.hidden = true;
    return;
  }
  const lines = [...new Set(result.error.issues.map((i) => describeIssue(i.path as (string | number)[])))];
  box.replaceChildren(el("strong", undefined, "Fix these before you publish."), ...lines.slice(0, 8).map((l) => el("div", undefined, l)));
  box.hidden = false;
}

function persist() {
  window.clearTimeout(timer);
  unsaved = false;
  const cleaned = clean(work);
  const status = $("save-status");
  if (stable(cleaned) === original) {
    removeDraft(key);
    status.textContent = "No changes yet";
    return;
  }
  const ok = saveDraft({ key, id: recordId, tempId, baseSha, record: cleaned, title: cleaned.title || "Untitled", savedAt: Date.now() });
  status.textContent = ok ? "Saved in this browser. Not published yet." : "Could not save in this browser. Publish soon or free some space.";
  showProblems();
}

function changed() {
  unsaved = true;
  window.clearTimeout(timer);
  timer = window.setTimeout(persist, 350);
  renderTabs();
}

// Suggestions come from the values already used in other records.
function suggestionsFor(s: SectionDef, f: FieldDef): Option[] {
  if (f.kind === "countries") {
    return COUNTRIES.map((c) => ({ id: c.code, label: c.name, alt: c.code, meta: c.code, hay: norm(`${c.name} ${c.code}`) }));
  }
  const facet = facets.find((x) => x.id === `${s.key}.${f.key}`);
  return (facet?.options || []).map((o) => ({ id: o.key, label: o.label, count: o.count, alt: o.alt, hay: norm(`${o.label} ${o.alt}`) }));
}

function fieldWrap(f: FieldDef, input: HTMLElement, id: string, wide = false) {
  const wrap = el("div", `fld${wide ? " fld-wide" : ""}`);
  const label = el("label", undefined, f.label);
  label.htmlFor = id;
  wrap.append(label, input);
  return wrap;
}

function chipList(values: string[], remove: (i: number) => void, text: (v: string) => string) {
  const list = el("ul", "chips");
  values.forEach((v, i) => {
    const li = el("li");
    const b = el("button", "chip chip-button");
    b.type = "button";
    b.setAttribute("aria-label", `Remove ${text(v)}`);
    b.append(el("span", undefined, text(v)));
    b.insertAdjacentHTML("beforeend", '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12"/><path d="M18 6L6 18"/></svg>');
    b.addEventListener("click", () => remove(i));
    li.append(b);
    list.append(li);
  });
  return list;
}

function control(s: SectionDef, f: FieldDef, entry: Entry): HTMLElement {
  const id = `f${++counter}`;

  if (f.kind === "tags" || f.kind === "countries") {
    const isCountry = f.kind === "countries";
    const box = el("div", "tagbox");
    const input = el("input", "input plain");
    input.id = id;
    input.type = "text";
    input.placeholder = isCountry ? "Type a country or a two letter code" : "Type a value and press Enter";
    const holder = el("div", "suggest-host");
    const chips = el("div");
    const message = el("p", "meta");
    message.hidden = true;
    const draw = () => {
      const list = (entry[f.key] as string[]) || [];
      chips.replaceChildren(
        chipList(
          list,
          (i) => {
            list.splice(i, 1);
            entry[f.key] = list;
            draw();
            changed();
          },
          (v) => (isCountry ? `${v} ${COUNTRIES.find((c) => c.code === v)?.name || ""}`.trim() : v)
        )
      );
    };
    const add = (value: string) => {
      const list: string[] = entry[f.key] || [];
      let v = value.trim();
      if (!v) return true;
      if (isCountry) {
        const found = COUNTRIES.find((c) => c.code === v.toUpperCase() || norm(c.name) === norm(v));
        if (!found) return false;
        v = found.code;
      }
      if (!list.some((x) => norm(x) === norm(v))) list.push(v);
      entry[f.key] = list;
      draw();
      changed();
      return true;
    };
    holder.append(input);
    box.append(chips, holder, message);
    draw();
    attachSuggest(input, { options: () => suggestionsFor(s, f), onPick: (o) => (add(isCountry ? o.id : o.label), (message.hidden = true)), autoSelect: false });
    const commit = () => {
      const ok = add(input.value);
      message.hidden = ok;
      message.textContent = ok ? "" : "Pick a country from the list.";
      if (ok) input.value = "";
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (input.value.trim()) commit();
      }
    });
    input.addEventListener("blur", () => input.value.trim() && commit());
    return fieldWrap(f, box, id, true);
  }

  if (f.kind === "longtext") {
    const area = el("textarea", "input plain");
    area.id = id;
    area.rows = 3;
    area.value = String(entry[f.key] ?? "");
    area.addEventListener("input", () => ((entry[f.key] = area.value), changed()));
    return fieldWrap(f, area, id, true);
  }

  const input = el("input", "input plain");
  input.id = id;
  input.type = f.kind === "email" ? "email" : f.kind === "url" ? "url" : "text";
  if (f.kind === "url") input.placeholder = "https://";
  if (f.kind === "year") input.inputMode = "numeric";
  input.value = String(entry[f.key] ?? "");
  input.addEventListener("input", () => ((entry[f.key] = input.value), changed()));
  const wrap = el("div", "suggest-host");
  wrap.append(input);
  if (f.kind === "suggest") {
    attachSuggest(input, {
      options: () => suggestionsFor(s, f),
      onPick: (o) => ((entry[f.key] = o.label), changed()),
      keepText: true,
      autoSelect: false,
    });
  }
  return fieldWrap(f, wrap, id);
}

function fieldGrid(s: SectionDef, entry: Entry) {
  const grid = el("div", "fld-grid");
  for (const f of s.fields) grid.append(control(s, f, entry));
  return grid;
}

function renderPanel() {
  const panel = $("panel");
  panel.replaceChildren();
  if (active === FILES) return renderFiles(panel);
  const s = editable.find((x) => x.key === active)!;
  const head = el("div", "card-head head-row");
  head.append(el("h2", "section-title", s.label));
  panel.append(head);
  const body = el("div", "card-body stack");

  if (s.shape === "single") {
    body.append(fieldGrid(s, work.single[s.key]));
  } else {
    const name = s.entryName || "Entry";
    const list = work.multi[s.key];
    if (list.length === 0) body.append(el("p", "meta", `No ${name.toLowerCase()} entries yet. Add the first one.`));
    list.forEach((entry, i) => {
      const card = el("div", "entry-card");
      const top = el("div", "entry-head");
      top.append(el("h3", "entry-title", `${name} ${i + 1}`));
      top.append(
        confirmButton("Remove", async () => {
          list.splice(i, 1);
          changed();
          renderPanel();
        }, true)
      );
      card.append(top, fieldGrid(s, entry));
      body.append(card);
    });
    const add = el("button", "btn btn-secondary", `Add ${name.toLowerCase()}`);
    add.type = "button";
    add.addEventListener("click", () => {
      list.push({});
      renderPanel();
      changed();
    });
    body.append(add);
  }
  panel.append(body);
}

function tab(key: string, label: string) {
  const b = el("button", "tab", label);
  b.type = "button";
  b.setAttribute("role", "tab");
  b.setAttribute("aria-selected", String(key === active));
  b.addEventListener("click", () => {
    active = key;
    renderTabs();
    renderPanel();
  });
  return b;
}

function renderTabs() {
  const nav = $("tabs");
  const files = tab(FILES, "Upload files");
  files.classList.add("tab-files");
  nav.replaceChildren(
    ...editable.map((s) => {
      const n = s.shape === "multiple" ? work.multi[s.key].filter((e) => cleanEntry(s, e)).length : 0;
      return tab(s.key, n ? `${s.label} (${n})` : s.label);
    }),
    files
  );
}

function renderNames() {
  const host = $("names");
  host.replaceChildren();
  const body = el("div", "card-body stack");
  const title = el("input", "input plain");
  title.id = "title-input";
  title.value = work.title;
  title.addEventListener("input", () => ((work.title = title.value), changed()));
  const titleWrap = el("div", "fld");
  const tl = el("label", undefined, "Name of the ATMP");
  tl.htmlFor = "title-input";
  titleWrap.append(tl, title);

  const aliasWrap = el("div", "fld");
  aliasWrap.append(el("label", undefined, "Other names"));
  const list = el("div", "alias-list");
  if (work.aliases.length === 0) work.aliases.push("");
  const draw = () => {
    list.replaceChildren(
      ...work.aliases.map((a, i) => {
        const row = el("div", "alias-row");
        const input = el("input", "input plain");
        input.value = a;
        input.setAttribute("aria-label", `Other name ${i + 1}`);
        input.addEventListener("input", () => ((work.aliases[i] = input.value), changed()));
        const remove = el("button", "btn btn-ghost", "Remove");
        remove.type = "button";
        remove.addEventListener("click", () => {
          work.aliases.splice(i, 1);
          if (work.aliases.length === 0) work.aliases.push("");
          draw();
          changed();
        });
        row.append(input, remove);
        return row;
      })
    );
  };
  draw();
  const add = el("button", "btn btn-secondary", "Add another name");
  add.type = "button";
  add.addEventListener("click", () => {
    work.aliases.push("");
    draw();
    (list.lastElementChild?.querySelector("input") as HTMLInputElement | null)?.focus();
  });
  aliasWrap.append(list, add);
  body.append(titleWrap, aliasWrap);
  const head = el("div", "card-head");
  head.append(el("h2", "section-title", "Names"));
  host.append(head, body);
}

function showUploadProblems(lines: string[]) {
  const box = filesBody!.querySelector<HTMLElement>("#upload-problems")!;
  box.replaceChildren(el("strong", undefined, "The file was not loaded."), ...lines.slice(0, 12).map((l) => el("div", undefined, l)));
  box.hidden = false;
}

// One record for this page fills the form. Anything else is loaded as changed records, like on My work.
async function loadFiles(files: File[]) {
  const problemsBox = filesBody!.querySelector<HTMLElement>("#upload-problems")!;
  const out = filesBody!.querySelector<HTMLElement>("#upload-result")!;
  problemsBox.hidden = true;
  out.replaceChildren();
  const first = files[0];
  if (files.length === 1) {
    let result;
    try {
      result = first.name.toLowerCase().endsWith(".json") ? parseJson(await first.text()) : parseTabs(await readExcel(first));
    } catch {
      return showUploadProblems(["The file could not be read. Use an .xlsx file made from the template or a .json file."]);
    }
    const found = result.records[0];
    if (result.records.length === 0) return showUploadProblems(result.problems);
    if (result.records.length === 1 && result.problems.length === 0 && (!found.id || found.id === recordId)) {
      if (recordId && found.version) baseSha = found.version;
      work = toWork(found.record);
      renderNames();
      renderTabs();
      changed();
      say(`The file was loaded into the form. Check every section before you publish.${result.notes.length ? ` ${result.notes.join(" ")}` : ""}`);
      persist();
      await compareIfChanged();
      return;
    }
  }
  if (!canLoadMany) return showUploadProblems(["Only senior editors and admins can load many records or another record. Upload a file that holds this record only."]);
  if (unsaved) persist();
  await importFiles(files, out, () => {
    // The file may also hold the record that is open here.
    const draft = getDraft(key);
    if (draft && stable(draft.record) !== stable(clean(work))) {
      baseSha = draft.baseSha;
      work = toWork(draft.record);
      renderNames();
      renderTabs();
      void compareIfChanged();
    }
  });
}

// The record as it is in the form, with the version it was started from.
function forDownload(): Record<string, any> {
  return { ...(recordId ? { id: recordId, _version: baseSha } : {}), ...clean(work) };
}

function buildFiles() {
  const body = el("div", "card-body stack");
  body.innerHTML = `
    <p class="meta">A file with this record fills the form. Nothing is published until you press Publish.</p>
    <div class="row-gap">
      <button type="button" class="btn btn-primary" id="excel-upload"></button>
      <button type="button" class="btn btn-secondary" id="excel-download">Download this record as Excel</button>
      <button type="button" class="btn btn-secondary" id="json-download">Download this record as JSON</button>
      <input type="file" id="excel-file" accept=".xlsx,.json" hidden />
    </div>
    <div id="upload-problems" class="notice notice-error" hidden></div>
    <div id="upload-result" class="stack"></div>`;
  const input = body.querySelector<HTMLInputElement>("#excel-file")!;
  const pick = body.querySelector<HTMLButtonElement>("#excel-upload")!;
  pick.textContent = canLoadMany ? "Choose files to load" : "Choose a file to load";
  input.multiple = canLoadMany;
  if (canLoadMany) body.querySelector("p")!.textContent += " A file with many records, or with another record, is added to your changed records in My work.";
  body.querySelector("#excel-download")!.addEventListener("click", async () => {
    saveBlob(await makeExcel(toTabs([forDownload()])), `${recordId || "new-record"}.xlsx`);
  });
  body.querySelector("#json-download")!.addEventListener("click", () =>
    saveBlob(new Blob([JSON.stringify({ records: [forDownload()] }, null, 2)], { type: "application/json" }), `${recordId || "new-record"}.json`)
  );
  pick.addEventListener("click", () => input.click());
  input.addEventListener("change", async () => {
    const files = [...(input.files || [])];
    input.value = "";
    if (files.length) await loadFiles(files);
  });
  return body;
}

// Built once, so the result of the last upload stays while the person looks at other sections.
function renderFiles(panel: HTMLElement) {
  const head = el("div", "card-head head-row");
  head.append(el("h2", "section-title", "Upload files"));
  panel.append(head, (filesBody ??= buildFiles()));
}

const formParts = () => [$("names"), document.querySelector<HTMLElement>(".editor-layout")!, $("save")];

function showForm(yes: boolean) {
  comparing = !yes;
  for (const part of formParts()) part.hidden = !yes;
  $("compare").hidden = yes;
}

// When the published record moved on since these changes were started, the two are joined.
// Publishing is refused by the server until this has been done.
async function compareIfChanged() {
  if (!recordId || comparing || looking || !baseSha) return;
  looking = true;
  const id = encodeURIComponent(recordId);
  try {
    const latest = await api<{ record: Record<string, any>; sha: string }>(`/api/record?id=${id}`);
    original = stable(clean(toWork(latest.record)));
    if (latest.sha === baseSha) return;
    const { record: base } = await api<{ record: Record<string, any> | null }>(`/api/record?id=${id}&version=${baseSha}`);
    const answers: Answers = {};
    const mine = clean(work);

    const finish = (result: ReturnType<typeof merge>) => {
      work = toWork(result.record);
      baseSha = latest.sha;
      showForm(true);
      $("draft-problem").hidden = true;
      renderNames();
      renderTabs();
      renderPanel();
      persist();
      showProblems();
      const by = latest.record.review?.edited;
      const who = by ? `${by.by} changed this record on ${by.at}.` : "This record was changed by someone else.";
      const kept = result.taken.length ? ` Their changes were kept in: ${result.taken.join("; ")}.` : "";
      say(getDraft(key) ? `${who} Both sets of changes are now joined.${kept} Check the record, then publish.` : `${who} It already has everything you changed, so there is nothing to publish.`);
    };

    const draw = () => {
      const result = merge(base, mine, latest.record, answers);
      if (!result.questions.length && !Object.keys(answers).length) return finish(result);
      showForm(false);
      $("message").hidden = true;
      renderCompare(result, answers, latest.record.review?.edited, !base, draw, () => finish(result));
    };
    draw();
  } catch (err) {
    say(`The two versions could not be compared. ${(err as Error).message}`, true);
  } finally {
    looking = false;
  }
}

// Only the places where both changed the same thing, or an entry is unclear, are asked.
function renderCompare(result: ReturnType<typeof merge>, answers: Answers, by: { by: string; at: string } | undefined, noBase: boolean, redraw: () => void, done: () => void) {
  const host = $("compare");
  const head = el("div", "card-head");
  head.append(el("h2", "section-title", "Compare changes"));
  const body = el("div", "card-body stack");
  body.append(el("p", undefined, `${by ? `${by.by} changed this record on ${by.at}` : "This record was changed by someone else"} while you were working on it. Choose what to keep. Changes made by only one of you are kept without asking.`));
  if (noBase) body.append(el("p", "meta", "The version you started from is no longer available, so every difference is shown."));

  // Answered questions stay visible, so a choice can be changed.
  asked.forEach((q) => result.questions.some((x) => x.id === q.id) || q.id in answers || asked.delete(q.id));
  for (const q of result.questions) asked.set(q.id, q);
  for (const q of asked.values()) {
    const card = el("fieldset", "entry-card question");
    card.append(el("legend", "entry-title", q.title));
    for (const c of q.choices) {
      const label = el("label", "choice");
      const input = el("input");
      input.type = "radio";
      input.name = q.id;
      input.checked = answers[q.id] === c.value;
      input.addEventListener("change", () => ((answers[q.id] = c.value), redraw()));
      const words = el("span");
      words.append(el("strong", undefined, c.label), el("span", "keep-lines", c.detail));
      label.append(input, words);
      card.append(label);
    }
    body.append(card);
  }

  const use = el("button", "btn btn-primary", "Use my choices");
  use.type = "button";
  use.disabled = result.questions.length > 0;
  use.addEventListener("click", () => (asked.clear(), done()));
  body.append(el("p", "meta", result.questions.length ? `${result.questions.length} still to choose.` : "Nothing is published until you press Publish."), use);
  host.replaceChildren(head, body);
}
const asked = new Map<string, ReturnType<typeof merge>["questions"][number]>();

// The buttons that stay in the lower right corner.
function setupActions() {
  const note = $("fab-note");
  let noteTimer: number | undefined;
  const tell = (text: string) => {
    note.textContent = text;
    note.hidden = false;
    window.clearTimeout(noteTimer);
    noteTimer = window.setTimeout(() => (note.hidden = true), 4000);
  };
  $("save").addEventListener("click", () => {
    persist();
    if (!getDraft(key)) return tell("There are no changes to save.");
    tell($("problems").hidden ? "Saved in this browser. Not published yet." : "Saved in this browser. Fix the problems at the top before you publish.");
  });
  let armed = 0;
  $("discard").addEventListener("click", () => {
    if (Date.now() - armed > 4000) {
      armed = Date.now();
      return tell("Press the bin again to discard your changes.");
    }
    window.clearTimeout(timer);
    unsaved = false;
    removeDraft(key);
    allowLeave();
    location.href = recordId ? `/atmp/${recordId}` : "/work";
  });
  // Leaving the page within a moment of typing must not lose the last words.
  window.addEventListener("pagehide", () => unsaved && persist());
}

async function main() {
  const params = new URLSearchParams(location.search);
  const id = params.get("id");
  // The record is asked for while the sign in is being checked. The server checks the sign in for both.
  const asked = id ? api<{ record: Record<string, any>; sha: string }>(`/api/record?id=${encodeURIComponent(id)}`) : null;
  asked?.catch(() => {}); // reported below, once it is known who is asking
  const me = await requireEditor(false);
  if (!me) return;
  canLoadMany = me.role === "senior_editor" || me.role === "admin";
  mountWorkbar($("workbar"));

  // Only the suggestion lists need this file, so the form does not wait for it.
  fetch("/aggregates.json")
    .then((res) => res.json())
    .then((data: { facets: Facet[] }) => (facets = data.facets))
    .catch(() => {});

  let record: Record<string, any> = {};
  let latest: { record: Record<string, any>; sha: string } | undefined;
  let existing = getDraft(id || params.get("t") || "");
  if (id) {
    recordId = id;
    key = id;
    if (existing) {
      baseSha = existing.baseSha;
      record = existing.record;
    }
    try {
      latest = await asked!;
      original = stable(clean(toWork(latest.record)));
      if (!existing) {
        baseSha = latest.sha;
        record = latest.record;
      }
    } catch (err) {
      only("state-ready");
      $("editor-body").hidden = true;
      say((err as Error).message, true);
      return;
    }
  } else {
    tempId = params.get("t") || newTempId();
    key = tempId;
    existing = getDraft(tempId);
    original = stable(clean(emptyWork()));
    if (existing) record = existing.record;
  }

  work = toWork(record);
  $("page-title").textContent = recordId ? `Edit ${recordId}` : "New record";
  $("record-link").hidden = !recordId;
  if (recordId) ($("record-link") as HTMLAnchorElement).href = `/atmp/${recordId}`;
  ($("back-link") as HTMLAnchorElement).href = recordId ? `/atmp/${recordId}` : "/work";
  if (existing) {
    $("save-status").textContent = "You are working on a saved draft. Not published yet.";
    if (existing.problem) {
      const note = $("draft-problem");
      note.replaceChildren(el("strong", undefined, "This draft was not accepted."), el("div", undefined, existing.problem));
      if (recordId) {
        note.append(
          confirmButton("Discard my draft and load the latest version", async () => {
            removeDraft(key);
            location.reload();
          }, true)
        );
      }
      note.hidden = false;
    }
  }

  renderNames();
  renderTabs();
  renderPanel();
  setupActions();
  if (existing) showProblems();
  only("state-ready");
  if (existing && latest && existing.baseSha !== latest.sha) await compareIfChanged();
  // A publish from this page that was refused leads straight to the comparison.
  window.addEventListener("kb-pending", () => {
    if (getDraft(key)?.problem) void compareIfChanged();
  });
}

main();
