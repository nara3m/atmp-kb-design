import { sections, type FieldDef, type SectionDef } from "./schema.ts";
import { norm } from "./normalize.ts";

// One place that decides which fields are filters. Search, the overview, and the record pages all use it.
export const FACET_SECTIONS = ["basic", "preclinical", "clinical"];
export const FACET_KINDS = ["suggest", "tags", "countries"];

export interface FacetField {
  id: string;
  section: SectionDef;
  field: FieldDef;
}

export function isFacet(sectionKey: string, field: FieldDef): boolean {
  return FACET_SECTIONS.includes(sectionKey) && FACET_KINDS.includes(field.kind);
}

export function facetId(sectionKey: string, field: FieldDef): string | null {
  return isFacet(sectionKey, field) ? `${sectionKey}.${field.key}` : null;
}

// Every filter field in schema order, so the lists follow the field list.
export function facetFields(): FacetField[] {
  return sections.flatMap((section) =>
    section.fields.filter((field) => isFacet(section.key, field)).map((field) => ({ id: `${section.key}.${field.key}`, section, field }))
  );
}

// The name shown in the filter box. Clinical and Preclinical names get a word in front so they are not mixed up with Basic.
export function facetLabel(section: SectionDef, field: FieldDef): string {
  if (section.key === "clinical") return `Study ${field.label.toLowerCase()}`;
  if (section.key === "preclinical") return `Preclinical ${field.label.toLowerCase()}`;
  return field.label;
}

// Spelling variants share one key. Country keys are the lower case code.
export function valueKey(field: FieldDef, value: string): string {
  return field.kind === "countries" ? value.toLowerCase() : norm(value);
}

export function searchLink(facet: string, key: string): string {
  return `/search?f=${encodeURIComponent(`${facet}~${key}`)}`;
}
