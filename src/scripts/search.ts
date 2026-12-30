import { attachSuggest, type Option } from "./suggest";
import { norm, looseIncludes } from "../lib/normalize";

interface FacetOption {
  key: string;
  label: string;
  count: number;
  alt: string;
}
interface Facet {
  id: string;
  label: string;
  options: FacetOption[];
}
interface Summary {
  id: string;
  title: string;
  aliases?: string[];
  disease?: string;
  type?: string;
  f: Record<string, string[]>;
}
interface Data {
  total: number;
  facets: Facet[];
  records: Summary[];
}
interface Hit {
  excerpt: string;
  subs: { title: string; url: string }[];
}

const closeIcon =
  '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12"/><path d="M18 6L6 18"/></svg>';

const textInput = document.getElementById("text-search") as HTMLInputElement;
const filterInput = document.getElementById("filter-search") as HTMLInputElement;
const activeBox = document.getElementById("active-filters") as HTMLElement;
const results = document.getElementById("results") as HTMLElement;
const count = document.getElementById("result-count") as HTMLElement;
const clearAll = document.getElementById("clear-all") as HTMLButtonElement;
const notice = document.getElementById("search-notice") as HTMLElement;

const selected = new Map<string, Map<string, string>>();
let data: Data;
let pagefind: any = null;
let pagefindTried = false;
let token = 0;

async function loadPagefind() {
  if (pagefindTried) return pagefind;
  pagefindTried = true;
  try {
    const url = "/pagefind/pagefind.js";
    pagefind = await import(/* @vite-ignore */ url);
    await pagefind.init();
  } catch {
    pagefind = null;
  }
  return pagefind;
}

function passesFilters(record: Summary): boolean {
  for (const [facetId, keys] of selected) {
    const has = record.f[facetId] || [];
    if (!has.some((k) => keys.has(k))) return false;
  }
  return true;
}

function nameText(record: Summary): string {
  return norm([record.title, ...(record.aliases || []), record.disease || ""].join(" "));
}

async function fullTextHits(query: string): Promise<Map<string, Hit>> {
  const hits = new Map<string, Hit>();
  const pf = await loadPagefind();
  if (!pf) return hits;
  const found = await pf.search(query);
  const pages = await Promise.all(found.results.slice(0, 60).map((r: any) => r.data()));
  for (const page of pages) {
    const id = /A\d+/.exec(page.url)?.[0];
    if (!id) continue;
    const subs = (page.sub_results || [])
      .filter((s: any) => s.url !== page.url)
      .slice(0, 3)
      .map((s: any) => ({ title: s.title, url: s.url }));
    hits.set(id, { excerpt: page.excerpt, subs });
  }
  return hits;
}

function card(record: Summary, hit?: Hit): HTMLElement {
  const li = document.createElement("li");
  li.className = "card record-card";
  const link = document.createElement("a");
  link.className = "record-link";
  link.href = `/atmp/${record.id}`;
  const name = document.createElement("span");
  name.className = "name";
  name.textContent = record.title;
  const id = document.createElement("span");
  id.className = "meta";
  id.textContent = ` ${record.id}`;
  link.append(name, id);
  for (const line of [record.aliases?.join(", "), record.disease]) {
    if (!line) continue;
    const div = document.createElement("div");
    div.className = "meta";
    div.textContent = line;
    link.append(div);
  }
  li.append(link);
  if (hit) {
    const body = document.createElement("div");
    body.className = "hit";
    const p = document.createElement("p");
    p.innerHTML = hit.excerpt;
    body.append(p);
    if (hit.subs.length) {
      const ul = document.createElement("ul");
      ul.className = "chips";
      for (const s of hit.subs) {
        const item = document.createElement("li");
        const a = document.createElement("a");
        a.className = "chip";
        a.href = s.url;
        a.textContent = s.title;
        item.append(a);
        ul.append(item);
      }
      body.append(ul);
    }
    li.append(body);
  }
  return li;
}

const PICKS = 5;

// The same five records for everyone on the same day. They change at midnight UTC.
function dailyPicks(records: Summary[]): Summary[] {
  const day = new Date().toISOString().slice(0, 10);
  let h = 2166136261;
  for (const ch of day) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  const random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const list = [...records].sort((x, y) => x.id.localeCompare(y.id));
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list.slice(0, PICKS);
}

// Keeps the address in step with the search, so Back, reload, and shared links all return to the same search.
// It replaces the current address and adds no history steps.
function syncAddress() {
  const params = new URLSearchParams();
  for (const [facetId, keys] of selected) for (const key of keys.keys()) params.append("f", `${facetId}~${key}`);
  const text = textInput.value.trim();
  if (text) params.set("q", text);
  const query = params.toString();
  history.replaceState(null, "", `${location.pathname}${query ? `?${query}` : ""}`);
}

async function render() {
  syncAddress();
  const mine = ++token;
  const query = norm(textInput.value);
  const candidates = data.records.filter(passesFilters);
  const idle = !query && selected.size === 0;
  let shown: { record: Summary; hit?: Hit }[];

  if (idle) {
    shown = dailyPicks(data.records).map((record) => ({ record }));
  } else if (!query) {
    shown = candidates.map((record) => ({ record }));
  } else {
    const hits = await fullTextHits(query);
    if (mine !== token) return;
    const first = candidates.filter((r) => hits.has(r.id)).map((record) => ({ record, hit: hits.get(record.id) }));
    const seen = new Set(first.map((x) => x.record.id));
    const names = candidates
      .filter((r) => !seen.has(r.id) && looseIncludes(nameText(r), query))
      .map((record) => ({ record }));
    shown = [...first, ...names];
    notice.hidden = pagefind !== null;
  }

  results.replaceChildren(...shown.map((x) => card(x.record, x.hit)));
  const n = shown.length;
  count.textContent = idle
    ? `Today's picks. Search or add a filter to see more of the ${data.total.toLocaleString("en-GB")} records.`
    : `${n} ${n === 1 ? "record" : "records"}`;
  if (n === 0) {
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = "No records match. Remove a filter or try other words.";
    results.append(empty);
  }
  clearAll.hidden = selected.size === 0 && !query;
}

function renderChips() {
  activeBox.replaceChildren();
  for (const [facetId, keys] of selected) {
    const facet = data.facets.find((f) => f.id === facetId)!;
    for (const [key, label] of keys) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "chip chip-button chip-accent";
      button.setAttribute("aria-label", `Remove filter ${facet.label} ${label}`);
      button.innerHTML = `<span></span>${closeIcon}`;
      button.firstElementChild!.textContent = `${facet.label} ${label}`;
      button.addEventListener("click", () => {
        keys.delete(key);
        if (keys.size === 0) selected.delete(facetId);
        renderChips();
        render();
      });
      activeBox.append(button);
    }
  }
}

function filterOptions(): Option[] {
  const out: Option[] = [];
  for (const facet of data.facets) {
    const chosen = selected.get(facet.id);
    for (const o of facet.options) {
      if (chosen?.has(o.key)) continue;
      out.push({
        id: `${facet.id}|${o.key}`,
        label: o.label,
        meta: facet.label,
        count: o.count,
        alt: o.alt,
        hay: norm(`${o.label} ${o.alt} ${facet.label}`),
      });
    }
  }
  return out;
}

async function start() {
  data = await (await fetch("/aggregates.json")).json();

  attachSuggest(filterInput, {
    options: filterOptions,
    onPick: (option) => {
      const [facetId, key] = option.id.split("|");
      const keys = selected.get(facetId) ?? new Map<string, string>();
      keys.set(key, option.label);
      selected.set(facetId, keys);
      renderChips();
      render();
    },
  });

  // Links from the overview page arrive as ?f=facet~value and may also hold ?q=words.
  const params = new URLSearchParams(location.search);
  for (const raw of params.getAll("f")) {
    const [facetId, key] = raw.split("~");
    const option = data.facets.find((f) => f.id === facetId)?.options.find((o) => o.key === key);
    if (!option) continue;
    const keys = selected.get(facetId) ?? new Map<string, string>();
    keys.set(key, option.label);
    selected.set(facetId, keys);
  }
  const q = params.get("q");
  if (q) textInput.value = q;
  renderChips();

  let timer: number | undefined;
  textInput.addEventListener("input", () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(render, 160);
  });
  clearAll.addEventListener("click", () => {
    selected.clear();
    textInput.value = "";
    renderChips();
    render();
  });
  render();
}

start();
