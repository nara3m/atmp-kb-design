// The same word splitting is used when the search index is made and when it is searched.
export const words = (text) =>
  String(text).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
export const shardOf = (word) => [...word.slice(0, 2)].map((c) => c.codePointAt(0).toString(16)).join("-");
