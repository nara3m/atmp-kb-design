import fs from "node:fs";
import path from "node:path";
import { buildRecordSchema, type KbRecord } from "./schema";
import { upgradeRecord } from "./upgrade";

const dirs = [path.resolve(process.cwd(), "data/records")];
// Made up test records are only loaded when this switch is on.
if (process.env.KB_SYNTHETIC === "1") dirs.push(path.resolve(process.cwd(), "data/synthetic"));

// Finds the value that caused a problem, so the message can show it.
function valueAt(data: unknown, path: (string | number)[]): unknown {
  let node: any = data;
  for (const key of path) node = node?.[key];
  return node;
}

// Reads and checks every record. Any problem stops the build with a clear list.
// The render step runs once per build in its own process, so the records are read and checked only once.
export function loadRecords(): KbRecord[] {
  // Kept on globalThis so that the render step can free the memory after the pages that need every record.
  return ((globalThis as any).kbRecords ??= readRecords());
}

// One record, for its own page. It was already checked by loadRecords.
export function loadRecord(id: string): KbRecord | undefined {
  if (!/^A\d{3,}$/.test(id)) return undefined;
  const full = dirs.map((dir) => path.join(dir, `${id}.json`)).find((f) => fs.existsSync(f));
  return full ? (buildRecordSchema().parse(upgradeRecord(JSON.parse(fs.readFileSync(full, "utf8")))) as KbRecord) : undefined;
}

function readRecords(): KbRecord[] {
  const validator = buildRecordSchema();
  const problems: string[] = [];
  const records: KbRecord[] = [];

  const files = dirs.flatMap((dir) =>
    fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => path.join(dir, f))
  );
  for (const full of files.sort()) {
    const file = path.basename(full);
    let data: unknown;
    try {
      data = JSON.parse(fs.readFileSync(full, "utf8"));
    } catch (err) {
      problems.push(`${file}. The file is not valid JSON.`);
      continue;
    }
    if (data && typeof data === "object" && ("sections" in data || "source_filename" in data)) {
      problems.push(`${file}. This file uses the old format. Convert it to the new format first.`);
      continue;
    }
    data = upgradeRecord(data);
    const result = validator.safeParse(data);
    if (!result.success) {
      for (const issue of result.error.issues) {
        const found = valueAt(data, issue.path as (string | number)[]);
        const shown = ["string", "number", "boolean"].includes(typeof found) ? ` Found ${JSON.stringify(found).slice(0, 80)}.` : "";
        problems.push(`${file}. ${issue.path.join(".") || "record"}. ${issue.message}.${shown}`.replace("..", "."));
      }
      continue;
    }
    const record = result.data as KbRecord;
    if (file !== `${record.id}.json`) {
      problems.push(`${file}. The file name must match the id ${record.id}.`);
      continue;
    }
    records.push(record);
  }

  if (problems.length > 0) {
    throw new Error(`Record check failed.\n${problems.join("\n")}`);
  }
  return records.sort((a, b) => a.id.localeCompare(b.id));
}
