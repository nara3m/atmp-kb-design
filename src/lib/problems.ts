import { sections } from "./schema.ts";

// Turns a technical problem path into a sentence an editor can act on.
export function describeIssue(path: (string | number)[]): string {
  if (path[0] === "title") return "Add a title.";
  if (path[0] === "aliases") return "One of the alias names is not right.";
  if (path[0] === "id") return "The id is not right. It should look like A127.";
  const s = sections.find((x) => x.key === path[0]);
  if (!s) return "A value is not right.";
  if (s.shape === "multiple") {
    const f = s.fields.find((x) => x.key === path[2]);
    return `${s.label} ${(s.entryName || "entry").toLowerCase()} ${Number(path[1]) + 1}${f ? ` has a wrong value in ${f.label}` : " is not right"}.`;
  }
  const f = s.fields.find((x) => x.key === path[1]);
  return `${s.label} has a wrong value in ${f ? f.label : "a field"}.`;
}
