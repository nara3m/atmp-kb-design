// Joins two sets of changes to one record. "base" is the version the editor started from,
// "mine" holds the editor's changes and "theirs" is the version published now.
// What only one side changed is kept. The editor is asked only when both changed the same thing,
// or when it is not clear which entry an entry belongs to. Nothing is dropped without asking.
import { sections, type FieldDef, type SectionDef } from "./schema.ts";
import { norm } from "./normalize.ts";
import { toUrl } from "./links.ts";
import { stable } from "./stable.ts";

type Entry = Record<string, any>;

export interface Choice {
  value: string;
  label: string;
  detail: string;
}
export interface Question {
  id: string;
  title: string;
  choices: Choice[];
}
export interface Merged {
  record: Entry;
  questions: Question[];
  taken: string[]; // changes by the other person that were kept
}
export type Answers = Record<string, string>;

const edited = sections.filter((s) => s.shape !== "system");
// Which fields tell entries apart, in the order they are tried.
const KEYS: Record<string, string[]> = { clinical: ["studyId"], references: ["url", "title", "notes"], additional: ["label"] };
// Entries that agree in this field are the same one, even when both people added it.
const SAME: Record<string, string> = { clinical: "studyId", references: "url", additional: "label" };

const isSet = (f: FieldDef) => f.kind === "tags" || f.kind === "countries";
const text = (v: unknown) => String(v ?? "").replace(/\r\n?/g, "\n").trim();

function canonEntry(s: SectionDef, entry: Entry | undefined): Entry {
  const out: Entry = {};
  for (const f of s.fields) {
    const v = entry?.[f.key];
    if (isSet(f)) {
      const list = ((v as unknown[]) || []).map(text).filter(Boolean);
      if (list.length) out[f.key] = f.kind === "countries" ? list.map((c) => c.toUpperCase()) : list;
    } else if (text(v)) {
      const t = text(v);
      out[f.key] = f.kind === "year" && /^\d+$/.test(t) ? Number(t) : f.kind === "url" ? toUrl(t) ?? t : t;
    }
  }
  return out;
}

// The same record written the same way, without id and review lines and without empty values.
export function canon(record: Entry | null | undefined): Entry {
  const out: Entry = { title: text(record?.title) };
  const aliases = ((record?.aliases as unknown[]) || []).map(text).filter(Boolean);
  if (aliases.length) out.aliases = aliases;
  for (const s of edited) {
    if (s.shape === "single") {
      const e = canonEntry(s, record?.[s.key]);
      if (Object.keys(e).length) out[s.key] = e;
    } else {
      const list = ((record?.[s.key] as Entry[]) || []).map((e) => canonEntry(s, e)).filter((e) => Object.keys(e).length);
      if (list.length) out[s.key] = list;
    }
  }
  return out;
}

const same = (a: unknown, b: unknown) => stable(a ?? null) === stable(b ?? null);
const show = (v: unknown) => (Array.isArray(v) ? v.join(", ") : text(v)) || "(empty)";

// Lists of words or countries: additions and removals of both sides are applied. Nothing to ask.
function mergeSet(base: string[] = [], mine: string[] = [], theirs: string[] = []): string[] {
  const has = (list: string[], v: string) => list.some((x) => norm(x) === norm(v));
  const out = mine.filter((v) => !(has(base, v) && !has(theirs, v)));
  for (const v of theirs) if (!has(base, v) && !has(out, v)) out.push(v);
  return out;
}

interface Run {
  answers: Answers;
  questions: Question[];
  taken: string[];
}

function mergeValue(run: Run, id: string, title: string, base: unknown, mine: unknown, theirs: unknown): unknown {
  if (same(mine, theirs)) return mine;
  if (same(mine, base)) {
    run.taken.push(title);
    return theirs;
  }
  if (same(theirs, base)) return mine;
  const qid = `value:${id}:${stable([mine ?? null, theirs ?? null])}`;
  if (run.answers[qid] === "theirs") return theirs;
  if (run.answers[qid] !== "mine") {
    run.questions.push({
      id: qid,
      title,
      choices: [
        { value: "mine", label: "Keep mine", detail: show(mine) },
        { value: "theirs", label: "Keep theirs", detail: show(theirs) },
      ],
    });
  }
  return mine;
}

function mergeFields(run: Run, s: SectionDef, id: string, name: string, base: Entry = {}, mine: Entry = {}, theirs: Entry = {}): Entry {
  const out: Entry = {};
  for (const f of s.fields) {
    const v = isSet(f)
      ? mergeSet(base[f.key], mine[f.key], theirs[f.key])
      : mergeValue(run, `${id}.${f.key}`, `${name}, ${f.label}`, base[f.key], mine[f.key], theirs[f.key]);
    if (v !== undefined && !(Array.isArray(v) && v.length === 0)) out[f.key] = v;
    if (isSet(f) && !same(v, mine[f.key] ?? [])) run.taken.push(`${name}, ${f.label}`);
  }
  return out;
}

// A short description of one entry, so a person can recognise it.
export function describe(s: SectionDef, e: Entry): string {
  return s.fields
    .filter((f) => e[f.key] !== undefined)
    .slice(0, 5)
    .map((f) => `${f.label}: ${show(e[f.key]).slice(0, 120)}`)
    .join(". ");
}

// Pairs each entry of one side with the entry of the starting version it came from.
function pair(run: Run, s: SectionDef, side: "mine" | "theirs", base: Entry[], list: Entry[]) {
  const from = new Map<number, number>(); // position in list to position in base
  const used = new Set<number>();
  const join = (i: number, b: number) => (from.set(i, b), used.add(b));
  const freeList = () => list.map((_, i) => i).filter((i) => !from.has(i));
  const freeBase = () => base.map((_, b) => b).filter((b) => !used.has(b));

  for (const i of freeList()) {
    const b = freeBase().find((x) => same(base[x], list[i]));
    if (b !== undefined) join(i, b);
  }
  for (const key of KEYS[s.key] ?? []) {
    const value = (e: Entry) => norm(String(e[key] ?? ""));
    for (const i of freeList()) {
      const v = value(list[i]);
      if (!v || freeList().filter((x) => value(list[x]) === v).length !== 1) continue;
      const found = freeBase().filter((b) => value(base[b]) === v);
      if (found.length === 1) join(i, found[0]);
    }
  }

  // What is left could be an edit of a left over entry, or a new one. The person decides.
  let open = 0;
  const name = (s.entryName || "entry").toLowerCase();
  for (const i of freeList()) {
    const options = freeBase();
    if (!options.length) break;
    const qid = `pair:${s.key}:${side}:${i}:${stable(list[i])}`;
    const answer = run.answers[qid];
    if (answer === "new") continue;
    const chosen = options.find((b) => stable(base[b]) === answer);
    if (chosen !== undefined) {
      join(i, chosen);
      continue;
    }
    open++;
    run.questions.push({
      id: qid,
      title: `${side === "mine" ? "Your" : "Their"} ${name} "${describe(s, list[i])}". Is it an edit of an earlier one?`,
      choices: [
        ...[...new Map(options.map((b) => [stable(base[b]), b])).values()].map((b) => ({ value: stable(base[b]), label: "Yes, an edit of", detail: describe(s, base[b]) })),
        { value: "new", label: "No, it is a different one", detail: `Add it as a new ${name}` },
      ],
    });
  }
  return { from, open };
}

function mergeList(run: Run, s: SectionDef, base: Entry[] = [], mine: Entry[] = [], theirs: Entry[] = []): Entry[] {
  if (same(mine, theirs) || same(theirs, base)) return mine;
  if (same(mine, base)) {
    run.taken.push(s.label);
    return theirs;
  }

  const m = pair(run, s, "mine", base, mine);
  const t = pair(run, s, "theirs", base, theirs);
  if (m.open || t.open) return mine; // which entry is which must be known first

  const name = s.entryName || "Entry";
  const theirsAt = new Map([...t.from].map(([i, b]) => [b, i]));
  const out: Entry[] = [];

  // One side removed an entry that the other side changed.
  const removed = (entry: Entry, b: number, by: "mine" | "theirs") => {
    const qid = `removed:${s.key}:${by}:${b}:${stable(entry)}`;
    if (run.answers[qid] === "remove") return false;
    if (run.answers[qid] !== "keep") {
      run.questions.push({
        id: qid,
        title: by === "mine" ? `You removed this ${name.toLowerCase()}, but they changed it.` : `They removed this ${name.toLowerCase()}, but you changed it.`,
        choices: [
          { value: "keep", label: "Keep it", detail: describe(s, entry) },
          { value: "remove", label: "Remove it", detail: describe(s, base[b]) },
        ],
      });
    }
    return true;
  };

  const addedByThem = theirs.map((_, i) => i).filter((i) => !t.from.has(i));
  mine.forEach((entry, i) => {
    const b = m.from.get(i);
    if (b === undefined) {
      // Added by me. If they added the same one, the two are joined.
      const key = SAME[s.key];
      const value = key ? norm(String(entry[key] ?? "")) : "";
      const twin = addedByThem.findIndex((j) => same(theirs[j], entry) || (value !== "" && norm(String(theirs[j][key] ?? "")) === value));
      if (twin < 0) return void out.push(entry);
      const [j] = addedByThem.splice(twin, 1);
      out.push(mergeFields(run, s, `${s.key}.new.${i}.${value || stable(entry)}`, `${name} ${out.length + 1}`, {}, entry, theirs[j]));
      return;
    }
    const j = theirsAt.get(b);
    if (j === undefined) {
      if (same(entry, base[b])) run.taken.push(`A ${name.toLowerCase()} was removed`);
      else if (removed(entry, b, "theirs")) out.push(entry);
      return;
    }
    out.push(mergeFields(run, s, `${s.key}.${b}.${stable(base[b])}`, `${name} ${out.length + 1}`, base[b], entry, theirs[j]));
  });
  for (const [b, j] of theirsAt) {
    const kept = [...m.from.values()].includes(b);
    if (!kept && !same(theirs[j], base[b]) && removed(theirs[j], b, "mine")) out.push(theirs[j]);
  }
  for (const j of addedByThem) {
    run.taken.push(`A ${name.toLowerCase()} was added`);
    out.push(theirs[j]);
  }
  return out;
}

export function merge(base: Entry | null, mine: Entry, theirs: Entry, answers: Answers = {}): Merged {
  // Without the starting version every difference is asked, and every entry is kept.
  const [b, m, t] = [canon(base), canon(mine), canon(theirs)];
  const run: Run = { answers, questions: [], taken: [] };
  const record: Entry = { title: mergeValue(run, "title", "Name of the ATMP", base ? b.title : undefined, m.title, t.title) };
  const aliases = mergeSet(b.aliases, m.aliases, t.aliases);
  if (aliases.length) record.aliases = aliases;
  if (!same(aliases, m.aliases ?? [])) run.taken.push("Other names");
  for (const s of edited) {
    if (s.shape === "single") {
      const e = mergeFields(run, s, s.key, s.label, b[s.key], m[s.key], t[s.key]);
      if (Object.keys(e).length) record[s.key] = e;
    } else {
      const list = mergeList(run, s, b[s.key], m[s.key], t[s.key]);
      if (list.length) record[s.key] = list;
    }
  }
  return { record, questions: run.questions, taken: [...new Set(run.taken)] };
}
