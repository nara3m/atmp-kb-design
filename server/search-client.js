// Search in the browser. It offers the same calls that search.ts used with Pagefind.
import { words, shardOf } from "./tokens.js";

let meta;
const cache = new Map();
const load = (url) => {
  if (!cache.has(url)) cache.set(url, fetch(url).then((r) => { if (!r.ok) throw new Error("Search files are missing."); return r.json(); }));
  return cache.get(url);
};
const escape = (t) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export async function init() {
  meta = await load("/pagefind/meta.json");
}

async function matches(word) {
  const key = shardOf(word);
  const keys = meta.shards.filter((k) => (word.length > 1 ? k === key : k === key || k.startsWith(key + "-")));
  const found = new Map();
  for (const k of keys) {
    const shard = await load(`/pagefind/t/${k}.json?v=${meta.v}`);
    for (const [term, list] of Object.entries(shard)) {
      if (!term.startsWith(word)) continue;
      for (let i = 0; i < list.length; i += 2) {
        const score = list[i + 1] * (term === word ? 2 : 1);
        found.set(list[i], (found.get(list[i]) || 0) + score);
      }
    }
  }
  return found;
}

async function page(n, query) {
  const id = meta.docs[n];
  const sections = await load(`/pagefind/d/${id}.json?v=${meta.v}`);
  const hit = (w) => words(w).some((t) => query.some((q) => t.startsWith(q)));
  const url = `/atmp/${id}`;
  const sub = [];
  let excerpt = "";
  for (const [anchor, title, text] of sections) {
    const list = text.split(" ");
    const at = list.findIndex(hit);
    if (at < 0) continue;
    if (anchor) sub.push({ title, url: `${url}#${anchor}` });
    if (!excerpt) excerpt = list.slice(Math.max(0, at - 12), at + 18).map((w) => (hit(w) ? `<mark>${escape(w)}</mark>` : escape(w))).join(" ");
  }
  return { url, excerpt, sub_results: sub };
}

export async function search(text) {
  if (!meta) await init();
  const query = [...new Set(words(text))].slice(0, 8);
  let total = null;
  for (const word of query) {
    const found = await matches(word);
    if (!total) total = found;
    else for (const [n, score] of total) found.has(n) ? total.set(n, score + found.get(n)) : total.delete(n);
  }
  const order = [...(total || [])].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  return { results: order.map(([n]) => ({ data: () => page(n, query) })) };
}
