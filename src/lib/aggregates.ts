import { type FieldDef, type SectionDef, type KbRecord } from "./schema";
import { countryName } from "./countries";
import { facetFields, facetLabel, valueKey } from "./facets.ts";

function valuesOf(record: KbRecord, section: SectionDef, field: FieldDef): string[] {
  const source = record[section.key];
  const entries: Record<string, any>[] = section.shape === "multiple" ? source || [] : source ? [source] : [];
  const out: string[] = [];
  for (const entry of entries) {
    const v = entry[field.key];
    if (v === undefined) continue;
    if (Array.isArray(v)) out.push(...v.map(String));
    else out.push(String(v));
  }
  return out;
}

export interface FacetOption {
  key: string;
  label: string;
  count: number;
  alt: string;
}

interface Tally {
  records: Set<string>;
  labels: Map<string, number>;
}

export function buildAggregates(records: KbRecord[]) {
  const facetDefs = facetFields().map((f) => ({ id: f.id, label: facetLabel(f.section, f.field), section: f.section, field: f.field }));

  const tallies = new Map<string, Map<string, Tally>>();
  const summaries = records.map((record) => {
    const f: Record<string, string[]> = {};
    for (const def of facetDefs) {
      const keys = new Set<string>();
      for (const value of valuesOf(record, def.section, def.field)) {
        const isCountry = def.field.kind === "countries";
        const key = valueKey(def.field, value);
        if (!key) continue;
        keys.add(key);
        const label = isCountry ? countryName(value) : value;
        const byKey = tallies.get(def.id) ?? new Map<string, Tally>();
        tallies.set(def.id, byKey);
        const tally = byKey.get(key) ?? { records: new Set<string>(), labels: new Map<string, number>() };
        byKey.set(key, tally);
        tally.labels.set(label, (tally.labels.get(label) ?? 0) + 1);
        tally.records.add(record.id);
      }
      if (keys.size > 0) f[def.id] = [...keys].sort();
    }
    return {
      id: record.id,
      title: record.title,
      ...(record.aliases ? { aliases: record.aliases } : {}),
      ...(record.basic?.disease ? { disease: record.basic.disease } : {}),
      ...(record.basic?.atmpType ? { type: record.basic.atmpType } : {}),
      // Only the state is public. The names of editors stay out of this file.
      review: record.review?.checked ? "checked" : record.review?.edited ? "edited" : "none",
      f,
    };
  });

  const facets = facetDefs
    .filter((def) => tallies.has(def.id))
    .map((def) => {
      const options: FacetOption[] = [...tallies.get(def.id)!.entries()].map(([key, t]) => {
        // The most common spelling is shown to readers.
        const label = [...t.labels.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
        return { key, label, count: t.records.size, alt: def.field.kind === "countries" ? key.toUpperCase() : "" };
      });
      options.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
      return { id: def.id, label: def.label, options };
    });

  const highest = Math.max(0, ...records.map((r) => parseInt(r.id.slice(1), 10)));
  return { total: records.length, highestNumericId: highest, facets, records: summaries };
}
