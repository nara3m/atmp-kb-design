// Turns text into a plain form so spelling differences do not create duplicates.
export function norm(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

// Counts single character edits between two words, and stops early above the limit.
export function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      best = Math.min(best, row[j]);
    }
    if (best > limit) return limit + 1;
    prev = row;
  }
  return prev[b.length];
}

// Checks a typed query against normalized text. Long words may contain a small typo.
export function looseIncludes(haystack: string, query: string): boolean {
  if (!query) return true;
  if (haystack.includes(query)) return true;
  const words = haystack.split(" ");
  return query.split(" ").every((w) => {
    if (words.some((h) => h.startsWith(w))) return true;
    if (w.length < 5) return false;
    const limit = w.length >= 8 ? 2 : 1;
    return words.some((h) => editDistance(w, h, limit) <= limit);
  });
}
