import fs from "node:fs";
import path from "node:path";
import { type KbRecord } from "./schema.ts";
import { countryName } from "./countries.ts";
import { facetFields, searchLink, valueKey } from "./facets.ts";

export interface OverviewItem {
  key: string;
  label: string;
  count: number;
}

export interface OverviewGroup {
  id: string;
  facetId: string;
  sectionKey: string;
  sectionLabel: string;
  title: string;
  unit: "records" | "studies";
  distinct: number;
  items: OverviewItem[];
}

export interface Overview {
  demo: boolean;
  totals: { records: number; studies: number; studyCountries: number; originCountries: number };
  groups: OverviewGroup[];
}

type Tally = Map<string, { count: number; labels: Map<string, number> }>;

const ROMAN: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4 };

// Puts phases in their natural order, such as Phase I, Phase I/II, Phase II.
function phaseRank(label: string): number {
  const m = /phase\s*([ivx\d]+)(?:\s*\/\s*([ivx\d]+))?/i.exec(label);
  if (!m) return 99;
  const num = (s: string) => ROMAN[s.toLowerCase()] ?? Number(s);
  const a = num(m[1]);
  const b = m[2] ? num(m[2]) : 0;
  return a * 10 + (b ? 5 : 0) + (b ? b / 10 : 0);
}

function bump(tally: Tally, key: string, label: string, by = 1) {
  const t = tally.get(key) ?? { count: 0, labels: new Map<string, number>() };
  t.count += by;
  t.labels.set(label, (t.labels.get(label) ?? 0) + by);
  tally.set(key, t);
}

function items(tally: Tally, countries: boolean, phases: boolean): OverviewItem[] {
  const all = [...tally.entries()].map(([key, t]) => {
    const label = countries ? countryName(key.toUpperCase()) : [...t.labels.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    return { key, label, count: t.count };
  });
  return all.sort((a, b) => (phases ? phaseRank(a.label) - phaseRank(b.label) || b.count - a.count : b.count - a.count || a.label.localeCompare(b.label)));
}

// Every filter field in the Basic, Preclinical, and Clinical sections becomes one group.
// Groups follow the schema and the records, so nothing here is fixed. Fields with no values are left out.
function build(demo: boolean, records: number, studies: number, tallies: Map<string, Tally>): Overview {
  const groups: OverviewGroup[] = [];
  for (const f of facetFields()) {
    const tally = tallies.get(f.id);
    if (!tally || tally.size === 0) continue;
    const list = items(tally, f.field.kind === "countries", f.field.key === "phase");
    groups.push({
      id: f.id,
      facetId: f.id,
      sectionKey: f.section.key,
      sectionLabel: f.section.label,
      title: f.field.label,
      unit: f.section.shape === "multiple" ? "studies" : "records",
      distinct: list.length,
      items: list,
    });
  }
  const size = (id: string) => groups.find((g) => g.id === id)?.distinct ?? 0;
  return { demo, totals: { records, studies, studyCountries: size("clinical.countries"), originCountries: size("basic.originCountries") }, groups };
}

// Counts from the real records. Basic and Preclinical fields count records. Clinical fields count studies.
export function overviewFromRecords(records: KbRecord[]): Overview {
  const tallies = new Map<string, Tally>();
  let studies = 0;
  for (const r of records) studies += r.clinical?.length ?? 0;

  for (const f of facetFields()) {
    const tally: Tally = new Map();
    for (const r of records) {
      const parts: Record<string, any>[] = f.section.shape === "multiple" ? r[f.section.key] || [] : r[f.section.key] ? [r[f.section.key]] : [];
      for (const part of parts) {
        const raw = part[f.field.key];
        if (raw === undefined) continue;
        const values: string[] = Array.isArray(raw) ? raw.map(String) : [String(raw)];
        const seen = new Set<string>();
        for (const v of values) {
          const key = valueKey(f.field, v);
          if (!key || seen.has(key)) continue;
          seen.add(key);
          bump(tally, key, v);
        }
      }
    }
    tallies.set(f.id, tally);
  }
  return build(false, records.length, studies, tallies);
}

// Counts from the demo file. Menus are found by the old section and field names.
export function overviewFromDemo(file = path.resolve(process.cwd(), "data/demo/overview-demo.json")): Overview {
  const demo = JSON.parse(fs.readFileSync(file, "utf8")) as {
    total_records: number;
    total_studies: number;
    menus: Record<string, { value: string; count: number }[]>;
  };
  const tallies = new Map<string, Tally>();
  for (const f of facetFields()) {
    const tally: Tally = new Map();
    const menu = f.section.legacy && f.field.legacy ? demo.menus[`${f.section.legacy}.${f.field.legacy}`] : undefined;
    for (const item of menu || []) {
      const key = valueKey(f.field, item.value);
      if (key) bump(tally, key, item.value, item.count);
    }
    tallies.set(f.id, tally);
  }
  return build(true, demo.total_records, demo.total_studies, tallies);
}

export function filterLink(facetId: string, key: string): string {
  return searchLink(facetId, key);
}
