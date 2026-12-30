// Records written before December 2026 use older field names. They are read as the new format,
// so the site keeps working before and after the files themselves are converted.
import { toUrl } from "./links.ts";

const OLD_LABELS: Record<string, string> = { gmpId: "GMP ID" };
const isObject = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);

export function upgradeRecord<T = any>(input: T): T {
  if (!isObject(input)) return input;
  const record: Record<string, any> = { ...input };

  if (isObject(record.basic) && "patientClassification" in record.basic) {
    record.basic = Object.fromEntries(
      Object.entries(record.basic).map(([k, v]) => [k === "patientClassification" ? "diseaseClassification" : k, v])
    );
  }

  // Additional info was one object with fixed fields. It is now a list of label and value.
  if (isObject(record.additional)) {
    const list = Object.entries(record.additional).map(([k, v]) => ({ label: OLD_LABELS[k] ?? k, value: String(v) }));
    if (list.length) record.additional = list;
    else delete record.additional;
  }

  if (Array.isArray(record.references)) {
    record.references = record.references.map((ref: unknown) => {
      if (!isObject(ref) || (!("authors" in ref) && !("doi" in ref))) return ref;
      const { authors, doi, ...rest } = ref;
      if (authors !== undefined && rest.notes === undefined) rest.notes = authors;
      if (typeof doi === "string" && doi.trim() && rest.url === undefined) {
        const url = toUrl(doi);
        // Text that is not an address is kept in the notes, so nothing is lost.
        if (url) rest.url = url;
        else rest.notes = [rest.notes, `DOI: ${doi.trim()}`].filter(Boolean).join(". ");
      }
      return rest;
    });
  }
  return record as T;
}
