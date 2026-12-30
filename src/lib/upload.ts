import { buildRecordSchema, getSection, sections, type FieldDef, type SectionDef } from "./schema.ts";
import { norm } from "./normalize.ts";
import { COUNTRIES } from "./countryList.ts";
import { describeIssue } from "./problems.ts";
import { upgradeRecord } from "./upgrade.ts";
import { toUrl } from "./links.ts";

// Reads and writes the simple file layout used for uploads. It knows nothing about Excel itself.

export type Cell = string | number | boolean | Date | null | undefined;
export type Lines = Cell[][];
export interface Tabs {
  records: Lines;
  preclinical: Lines;
  clinical: Lines;
  additional: Lines;
  references: Lines;
}
export interface Parsed {
  id: string | null;
  label: string;
  record: Record<string, any>;
  version?: string; // the version of the record that the file was downloaded from
}
export interface ParseResult {
  records: Parsed[];
  problems: string[];
  notes: string[];
}

export const TAB_NAMES = { howTo: "How to fill", records: "Records", preclinical: "Preclinical", clinical: "Clinical", additional: "Additional Info", references: "References" } as const;
export const MAX_UPLOAD_RECORDS = 200;

const basic = getSection("basic");
const preclinical = getSection("preclinical");
const clinical = getSection("clinical");
const additional = getSection("additional");
const references = getSection("references");

interface Column {
  header: string;
  section: SectionDef;
  field: FieldDef;
}

const entryColumns = (s: SectionDef): Column[] => s.fields.map((field) => ({ section: s, field, header: field.label }));
const recordColumns = entryColumns(basic);
const preclinicalColumns = entryColumns(preclinical);

// Files made before December 2026 use these column names. They are still read.
const OLD_HEADERS: Record<string, Record<string, string>> = {
  records: { "patient classification": "disease classification" },
  references: { doi: "url", authors: "notes" },
};

const HEAD = { id: "Id", name: "Name of the ATMP", aliases: "Other names", record: "Record", version: "Version (do not edit)" };
const asVersion = (v: unknown) => (typeof v === "string" && /^[0-9a-f]{40}$/.test(v.trim()) ? v.trim() : undefined);
export type TabKind = keyof Tabs;
const tabColumns: Record<TabKind, Column[]> = {
  records: recordColumns,
  preclinical: preclinicalColumns,
  clinical: entryColumns(clinical),
  additional: entryColumns(additional),
  references: entryColumns(references),
};

export function headerLine(kind: TabKind): string[] {
  const lead = kind === "records" ? [HEAD.id, HEAD.name, HEAD.aliases] : [HEAD.record];
  return [...lead, ...tabColumns[kind].map((c) => c.header), ...(kind === "records" ? [HEAD.version] : [])];
}

export function howToFill(): string[][] {
  return [
    ["How to fill this file"],
    [""],
    ["Use the Records tab for one record on each line. Leave Id empty for a new record. Write an Id to replace an existing record."],
    ["Other names, tags, and countries take several values separated by commas."],
    ["Countries can be two letter codes or country names."],
    ["Use the Preclinical, Clinical, Additional Info and References tabs for the other parts. Write the Id or the name of the record in the first column of each line."],
    ["Preclinical has one line for each record. Additional Info has one line for each item, with any label you like and its value."],
    ["Leave a cell empty if you have no value. Do not delete or rename the columns."],
    ["A downloaded record has a Version. Leave it as it is. It shows which changes by other people you have not seen."],
    ["Upload the file in the editor. You can check every field before you publish."],
  ];
}

export function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of text) {
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else current += ch;
  }
  parts.push(current);
  return parts.map((p) => p.replace(/[ \t]+/g, " ").trim()).filter(Boolean);
}

function cellText(c: Cell): string {
  if (c === null || c === undefined) return "";
  if (c instanceof Date) return c.toISOString().slice(0, 10);
  return String(c).trim();
}

const isBlank = (line: Cell[]) => line.every((c) => cellText(c) === "");

function toCountry(token: string): string | null {
  const t = token.trim();
  const byCode = COUNTRIES.find((c) => c.code === t.toUpperCase());
  if (byCode) return byCode.code;
  const byName = COUNTRIES.find((c) => norm(c.name) === norm(t));
  return byName ? byName.code : null;
}

// Returns a clean value, or undefined when the cell is empty. Problems are added to the list.
function readValue(field: FieldDef, cell: Cell, where: string, problems: string[]): any {
  const text = cellText(cell);
  if (!text) return undefined;
  if (field.kind === "tags") return splitTop(text);
  if (field.kind === "countries") {
    const parts = text
      .split(/[,;]/)
      .flatMap((p) => (/^[A-Za-z]{2}( +[A-Za-z]{2})+$/.test(p.trim()) ? p.trim().split(/ +/) : [p]))
      .map((p) => p.trim())
      .filter(Boolean);
    const codes: string[] = [];
    for (const p of parts) {
      const code = toCountry(p);
      if (!code) problems.push(`${where}. ${p} is not a known country for ${field.label}.`);
      else if (!codes.includes(code)) codes.push(code);
    }
    return codes.length ? codes : undefined;
  }
  if (field.kind === "year") {
    const n = typeof cell === "number" ? cell : /^\d{4}$/.test(text) ? Number(text) : NaN;
    if (!Number.isInteger(n) || n < 1900 || n > 2100) {
      problems.push(`${where}. ${field.label} must be a year such as 2024.`);
      return undefined;
    }
    return n;
  }
  // A bare DOI or domain gets https:// in front. Anything else is refused by the record check.
  if (field.kind === "url") return toUrl(text) ?? text;
  return text;
}

function indexHeaders(line: Cell[], columns: Column[], old: Record<string, string> = {}) {
  const wanted = new Map(columns.map((c) => [norm(c.header), c]));
  const found = new Map<number, Column>();
  const unknown: string[] = [];
  line.forEach((cell, i) => {
    const t = norm(cellText(cell));
    if (!t) return;
    const column = wanted.get(t) ?? wanted.get(old[t] ?? "");
    if (column) found.set(i, column);
    else unknown.push(cellText(cell));
  });
  return { found, unknown };
}

function special(line: Cell[], names: string[]): number {
  return line.findIndex((c) => names.includes(norm(cellText(c))));
}

function buildEntry(columns: Map<number, Column>, line: Cell[], where: string, problems: string[]): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [i, column] of columns) {
    const v = readValue(column.field, line[i], where, problems);
    if (v !== undefined) out[column.field.key] = v;
  }
  return out;
}

export function parseTabs(tabs: Partial<Tabs>): ParseResult {
  const problems: string[] = [];
  const notes: string[] = [];
  const lines = (tabs.records ?? []).filter((l) => l && l.length);
  if (lines.length < 2 || lines.slice(1).every(isBlank)) {
    return { records: [], problems: ["The Records tab has no filled lines."], notes };
  }

  const head = lines[0];
  const idCol = special(head, ["id"]);
  const nameCol = special(head, ["name of the atmp", "name", "title"]);
  const aliasCol = special(head, ["other names", "aliases"]);
  if (nameCol < 0) return { records: [], problems: ["The Records tab needs a column named Name of the ATMP."], notes };
  // Older files keep the preclinical columns and the GMP ID on the Records tab.
  const gmpCol = special(head, ["gmp id"]);
  const versionCol = special(head, [norm(HEAD.version), "version"]);
  const { found, unknown: unmatched } = indexHeaders(head, [...recordColumns, ...preclinicalColumns], OLD_HEADERS.records);
  const unknown = unmatched.filter((u) => !["gmp id", "version", norm(HEAD.version)].includes(norm(u)));
  const ignored = unknown.filter((u) => !["id", "name of the atmp", "name", "title", "other names", "aliases"].includes(norm(u)));
  if (ignored.length) notes.push(`These columns on the Records tab were ignored. ${ignored.join(", ")}.`);

  interface Draft extends Parsed {
    line: number;
    bad: boolean;
  }
  const built: Draft[] = [];
  const seen = new Set<string>();
  lines.slice(1).forEach((line, n) => {
    if (isBlank(line)) return;
    const lineNo = n + 2;
    const where = `Records, line ${lineNo}`;
    const before = problems.length;
    const id = idCol >= 0 ? cellText(line[idCol]).toUpperCase() : "";
    const title = cellText(line[nameCol]);
    if (id && !/^A\d{3,}$/.test(id)) problems.push(`${where}. The id ${id} should look like A127.`);
    if (id && seen.has(id)) problems.push(`${where}. The id ${id} appears twice in this file.`);
    seen.add(id);
    const record: Record<string, any> = { title };
    const aliases = aliasCol >= 0 ? splitTop(cellText(line[aliasCol])) : [];
    if (aliases.length) record.aliases = aliases;
    for (const [i, column] of found) {
      const v = readValue(column.field, line[i], where, problems);
      if (v !== undefined) (record[column.section.key] ??= {})[column.field.key] = v;
    }
    const gmp = gmpCol >= 0 ? cellText(line[gmpCol]) : "";
    if (gmp) record.additional = [{ label: "GMP ID", value: gmp }];
    built.push({ id: id || null, label: title || id || `line ${lineNo}`, record, version: versionCol >= 0 ? asVersion(cellText(line[versionCol])) : undefined, line: lineNo, bad: problems.length > before });
  });

  const owner = (key: string, where: string): Draft | null => {
    const k = key.trim();
    if (!k) {
      problems.push(`${where}. The first column must hold the Id or the name of a record.`);
      return null;
    }
    const matches = built.filter((b) => (b.id && b.id === k.toUpperCase()) || norm(b.record.title || "") === norm(k));
    if (matches.length === 0) problems.push(`${where}. No record on the Records tab has the Id or name ${k}.`);
    if (matches.length > 1) problems.push(`${where}. More than one record is called ${k}. Use the Id instead.`);
    return matches.length === 1 ? matches[0] : null;
  };

  const many = (lines: Lines | undefined, section: SectionDef, tab: string) => {
    const rows = (lines ?? []).filter((l) => l && l.length);
    if (rows.length < 2) return;
    const keyCol = special(rows[0], ["record", "id"]);
    if (keyCol < 0) {
      problems.push(`The ${tab} tab needs a first column named Record.`);
      return;
    }
    const { found: cols, unknown: extra } = indexHeaders(rows[0], entryColumns(section), OLD_HEADERS[section.key]);
    const ignored = extra.filter((u) => norm(u) !== "record" && norm(u) !== "id");
    if (ignored.length) notes.push(`These columns on the ${tab} tab were ignored. ${ignored.join(", ")}.`);
    rows.slice(1).forEach((line, n) => {
      if (isBlank(line)) return;
      const where = `${tab}, line ${n + 2}`;
      // A downloaded file of one record has the record name on each line. A line with only that name is empty.
      if (line.every((c, i) => i === keyCol || cellText(c) === "")) return;
      const target = owner(cellText(line[keyCol]), where);
      const before = problems.length;
      const entry = buildEntry(cols, line, where, problems);
      if (target && problems.length > before) target.bad = true;
      if (!target || Object.keys(entry).length === 0) return;
      if (section.shape === "single") Object.assign((target.record[section.key] ??= {}), entry);
      else (target.record[section.key] ??= []).push(entry);
    });
  };
  many(tabs.preclinical, preclinical, TAB_NAMES.preclinical);
  many(tabs.clinical, clinical, TAB_NAMES.clinical);
  many(tabs.additional, additional, TAB_NAMES.additional);
  many(tabs.references, references, TAB_NAMES.references);

  const validator = buildRecordSchema();
  const good: Parsed[] = [];
  for (const b of built) {
    if (b.bad) continue;
    const result = validator.safeParse({ ...b.record, id: b.id ?? "A000" });
    if (!result.success) {
      for (const issue of [...new Set(result.error.issues.map((i) => describeIssue(i.path as (string | number)[])))]) {
        problems.push(`Records, line ${b.line}. ${issue}`);
      }
      continue;
    }
    const { id: _id, ...rest } = result.data as Record<string, any>;
    void _id;
    good.push({ id: b.id, label: b.label, record: rest, version: b.version });
  }
  return { records: good, problems, notes };
}

function format(field: FieldDef, v: unknown): Cell {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return v.join(", ");
  if (field.kind === "year" && typeof v === "number") return v;
  return String(v);
}

// Turns records into the file layout. The same layout is read back by parseTabs.
export function toTabs(records: Record<string, any>[]): Tabs {
  const tabs: Tabs = {
    records: [headerLine("records")],
    preclinical: [headerLine("preclinical")],
    clinical: [headerLine("clinical")],
    additional: [headerLine("additional")],
    references: [headerLine("references")],
  };
  for (const r of records) {
    const key = r.id || r.title || "New record";
    const cells = (kind: TabKind, data: Record<string, any> | undefined) => tabColumns[kind].map((c) => format(c.field, data?.[c.field.key]));
    tabs.records.push([r.id ?? "", r.title ?? "", (r.aliases || []).join(", "), ...cells("records", r.basic), r._version ?? ""]);
    if (r.preclinical) tabs.preclinical.push([key, ...cells("preclinical", r.preclinical)]);
    for (const kind of ["clinical", "additional", "references"] as const) for (const e of r[kind] || []) tabs[kind].push([key, ...cells(kind, e)]);
  }
  return tabs;
}

const hint: Record<string, unknown> = {
  text: "text",
  longtext: "longer text",
  suggest: "text",
  tags: ["text"],
  countries: ["DE"],
  studyId: "2024-000001-01",
  year: 2024,
  url: "https://example.org/article",
  email: "name@example.org",
};

// An example record that shows every field. It is valid, so it can also be uploaded as it is.
export function jsonTemplate() {
  const record: Record<string, any> = { title: "Name of the ATMP", aliases: ["Other name"] };
  for (const s of sections) {
    if (s.shape === "system") continue;
    const entry: Record<string, unknown> = {};
    for (const f of s.fields) entry[f.key] = hint[f.kind];
    record[s.key] = s.shape === "multiple" ? [entry] : entry;
  }
  return {
    _help:
      "Put one record or many in the records list. Leave out id for a new record, or write an id such as A127 to replace an existing record. Remove every field you have no value for, because empty values are not allowed.",
    records: [record],
  };
}

export function parseJson(text: string): ParseResult {
  const problems: string[] = [];
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { records: [], problems: ["The file is not valid JSON."], notes: [] };
  }
  const list = Array.isArray(data) ? data : Array.isArray((data as any)?.records) ? (data as any).records : data && typeof data === "object" ? [data] : [];
  if (list.length === 0) return { records: [], problems: ["The file holds no records."], notes: [] };
  const validator = buildRecordSchema();
  const records: Parsed[] = [];
  const seen = new Set<string>();
  list.forEach((item: any, i: number) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return problems.push(`Record ${i + 1}. This is not a record.`);
    const copy: Record<string, any> = Object.fromEntries(Object.entries(item).filter(([k]) => !k.startsWith("_") && k !== "review"));
    const id = typeof copy.id === "string" && copy.id ? copy.id.toUpperCase() : null;
    if (id && seen.has(id)) return problems.push(`Record ${i + 1}. The id ${id} appears twice in this file.`);
    if (id) seen.add(id);
    const result = validator.safeParse(upgradeRecord({ ...copy, id: id ?? "A000" }));
    if (!result.success) {
      for (const issue of [...new Set(result.error.issues.map((x) => describeIssue(x.path as (string | number)[])))]) {
        problems.push(`Record ${i + 1}${copy.title ? `, ${copy.title}` : ""}. ${issue}`);
      }
      return;
    }
    const { id: _id, ...rest } = result.data as Record<string, any>;
    void _id;
    records.push({ id, label: String(copy.title || id || `record ${i + 1}`), record: rest, version: asVersion(item._version) });
  });
  return { records, problems, notes: [] };
}
