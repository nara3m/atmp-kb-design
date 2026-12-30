import { z } from "zod";

export type FieldKind =
  | "text"
  | "longtext"
  | "suggest"
  | "tags"
  | "countries"
  | "studyId"
  | "year"
  | "url"
  | "email";

export interface FieldDef {
  key: string;
  label: string;
  kind: FieldKind;
  legacy?: string | null;
  required?: boolean;
}

export interface SectionDef {
  key: string;
  label: string;
  shape: "single" | "multiple" | "system";
  legacy: string | null;
  entryName?: string;
  fields: FieldDef[];
}

// RULES THAT MUST NOT CHANGE. These came from real deploy failures.
// Do not use a static import of the JSON file with an import attribute, because Wrangler cannot bundle it.
// Do not import node:fs at the top, because the Vite browser build fails on it.
// Do not use a plain static JSON import, because Node tests fail with a missing attribute error.
// Do not guess the environment, because Cloudflare reports a file system that has no files.
// The bundled import is tried first. Only Node tests fall back to reading the file from disk.
async function readSchema(): Promise<{ sections: SectionDef[] }> {
  try {
    return (await import("../../shared/schema.json")).default as unknown as { sections: SectionDef[] };
  } catch {
    const fs = (globalThis as any).process.getBuiltinModule("node:fs");
    return JSON.parse(fs.readFileSync(new URL("../../shared/schema.json", import.meta.url), "utf8"));
  }
}

const raw = await readSchema();

export const sections = raw.sections;

export function getSection(key: string): SectionDef {
  const found = sections.find((s) => s.key === key);
  if (!found) throw new Error(`Unknown section ${key}`);
  return found;
}

function fieldValidator(f: FieldDef): z.ZodTypeAny {
  switch (f.kind) {
    case "tags":
      return z.array(z.string().trim().min(1)).min(1);
    case "countries":
      return z.array(z.string().regex(/^[A-Z]{2}$/, "Use two capital letters")).min(1);
    case "year":
      return z.number().int().min(1900).max(2100);
    case "email":
      return z.string().trim().email();
    case "url":
      // Only web addresses, so that a link can never run script.
      return z.string().trim().regex(/^https?:\/\/[^\s]+$/i, "Give a web address that starts with https://");
    default:
      return z.string().trim().min(1);
  }
}

function objectFor(fields: FieldDef[]) {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const f of fields) shape[f.key] = f.required ? fieldValidator(f) : fieldValidator(f).optional();
  return z
    .object(shape)
    .strict()
    .refine((o) => Object.keys(o).length > 0, "Empty entries must be left out");
}

const stamp = z.object({
  by: z.string().trim().min(1),
  uid: z.string().min(1).optional(),
  at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the form YYYY-MM-DD"),
});

export function buildRecordSchema() {
  const shape: Record<string, z.ZodTypeAny> = {
    id: z.string().regex(/^A\d{3,}$/, "Ids look like A127"),
    title: z.string().trim().min(1),
    aliases: z.array(z.string().trim().min(1)).min(1).optional(),
  };
  for (const s of sections) {
    if (s.shape === "single") shape[s.key] = objectFor(s.fields).optional();
    if (s.shape === "multiple") shape[s.key] = z.array(objectFor(s.fields)).min(1).optional();
  }
  shape.review = z
    .object({ edited: stamp.optional(), checked: stamp.optional() })
    .strict()
    .optional();
  return z.object(shape).strict();
}

export interface KbRecord {
  id: string;
  title: string;
  aliases?: string[];
  review?: { edited?: { by: string; at: string; uid?: string }; checked?: { by: string; at: string; uid?: string } };
  [section: string]: any;
}
