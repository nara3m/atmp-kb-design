import { api } from "./api";
import { getDraft, newTempId, saveDraft } from "./drafts";
import { makeExcel, readExcel, saveBlob } from "./excel";
import { jsonTemplate, MAX_UPLOAD_RECORDS, parseJson, parseTabs, toTabs, type Parsed, type ParseResult } from "../lib/upload";
import { stable } from "../lib/stable";
import { $, el } from "./ui";

const CHANGED = "This record was changed after the file was downloaded. Open it in My work to compare before you publish.";

// Turns one parsed record into a local draft. It returns a short note, or nothing when all went well.
async function makeDraft(p: Parsed): Promise<{ made: boolean; note?: string }> {
  if (!p.id) {
    const t = newTempId();
    saveDraft({ key: t, id: null, tempId: t, baseSha: null, record: p.record, title: p.record.title || "Untitled", savedAt: Date.now() });
    return { made: true };
  }
  if (getDraft(p.id)) return { made: false, note: `${p.id}. You already have a changed version of this record. Publish or discard it first.` };
  try {
    const latest = await api<{ record: Record<string, any>; sha: string }>(`/api/record?id=${encodeURIComponent(p.id)}`);
    const { id: _id, review: _review, ...current } = latest.record;
    void _id;
    void _review;
    if (stable(current) === stable(p.record)) return { made: false, note: `${p.id}. The file matches the published record, so nothing was changed.` };
    // A downloaded file says which version it came from, so later changes by other people are not overwritten.
    const changed = p.version !== undefined && p.version !== latest.sha;
    saveDraft({ key: p.id, id: p.id, tempId: null, baseSha: p.version ?? latest.sha, record: p.record, title: p.record.title || p.id, savedAt: Date.now(), problem: changed ? CHANGED : undefined });
    return { made: true, note: changed ? `${p.id}. ${CHANGED}` : undefined };
  } catch (err) {
    return { made: false, note: `${p.id}. ${(err as Error).message}` };
  }
}

export async function importFiles(files: File[], out: HTMLElement, onDone: () => void) {
  out.replaceChildren(el("p", "meta", "Reading the files. Please wait."));
  let made = 0;
  let seen = 0;
  const notes: string[] = [];
  for (const file of files) {
    let result: ParseResult;
    try {
      result = file.name.toLowerCase().endsWith(".json") ? parseJson(await file.text()) : parseTabs(await readExcel(file));
    } catch {
      notes.push(`${file.name}. The file could not be read. Use an .xlsx file from the template or a .json file.`);
      continue;
    }
    for (const p of result.problems) notes.push(`${file.name}. ${p}`);
    for (const parsed of result.records) {
      if (seen >= MAX_UPLOAD_RECORDS) {
        notes.push(`Stopped at ${MAX_UPLOAD_RECORDS} records. Load the rest in a second round.`);
        break;
      }
      seen++;
      const r = await makeDraft(parsed);
      if (r.made) made++;
      if (r.note) notes.push(`${file.name}. ${r.note}`);
    }
  }
  out.replaceChildren(el("p", undefined, `${made} ${made === 1 ? "record was" : "records were"} added to your changed records. Check them in My work, then publish.`));
  if (notes.length) {
    const box = el("div", "notice notice-error");
    box.append(el("strong", undefined, `${notes.length} ${notes.length === 1 ? "thing needs" : "things need"} your attention.`), ...notes.slice(0, 40).map((n) => el("div", undefined, n)));
    if (notes.length > 40) box.append(el("div", undefined, "And more. Fix these and load the files again."));
    out.append(box);
  }
  onDone();
}

export function setupBulk(onDone: () => void) {
  $("bulk-card").hidden = false;
  $("bulk-excel").addEventListener("click", async () => saveBlob(await makeExcel(toTabs([])), "atmp-template.xlsx"));
  $("bulk-json").addEventListener("click", () =>
    saveBlob(new Blob([JSON.stringify(jsonTemplate(), null, 2)], { type: "application/json" }), "atmp-template.json")
  );
  const input = $<HTMLInputElement>("bulk-files");
  $("bulk-pick").addEventListener("click", () => input.click());
  input.addEventListener("change", async () => {
    const files = [...(input.files || [])];
    input.value = "";
    if (files.length) await importFiles(files, $("bulk-result"), onDone);
  });
}
