import { sections, type FieldDef, type SectionDef } from "../lib/schema";
import { studyLink, shortUrl } from "../lib/links";
import { countryName } from "../lib/countries";
import { el, icon } from "./ui";

type Entry = Record<string, any>;

function value(f: FieldDef, v: any): HTMLElement {
  if (f.kind === "tags" || f.kind === "countries") {
    const ul = el("ul", "chips");
    for (const x of v as string[]) {
      const li = el("li", "chip", x);
      if (f.kind === "countries") li.title = countryName(x);
      ul.append(li);
    }
    return ul;
  }
  const span = el("span", undefined, String(v));
  return span;
}

function fields(s: SectionDef, entry: Entry, skip: string[] = []) {
  const dl = el("dl", "fields");
  for (const f of s.fields) {
    if (skip.includes(f.key) || entry[f.key] === undefined) continue;
    const wrap = el("div", `field${f.kind === "longtext" ? " field-wide" : ""}`);
    const dd = el("dd");
    dd.append(value(f, entry[f.key]));
    wrap.append(el("dt", undefined, f.label), dd);
    dl.append(wrap);
  }
  return dl;
}

function card(title: string, body: HTMLElement[]) {
  const section = el("section", "card");
  const head = el("div", "card-head");
  head.append(el("h2", "section-title", title));
  section.append(head, ...body);
  return section;
}

// A read only view of one record. It shows only fields that have a value.
export function renderRecord(record: Entry): HTMLElement {
  const root = el("div", "stack");
  const hero = el("header", "hero");
  const top = el("div", "hero-top");
  top.append(el("span", "id-token", record.id), el("h1", undefined, record.title));
  hero.append(top);
  if (record.aliases) hero.append(el("p", "aliases", record.aliases.join(", ")));
  root.append(hero);

  for (const s of sections) {
    if (s.shape === "system") continue;
    const data = record[s.key];
    if (!data) continue;
    if (s.key === "additional") {
      const dl = el("dl", "fields card-body");
      for (const item of data as Entry[]) {
        const wrap = el("div", "field");
        wrap.append(el("dt", undefined, item.label), el("dd", "keep-lines", item.value));
        dl.append(wrap);
      }
      root.append(card(s.label, [dl]));
    } else if (s.shape === "single") {
      const body = el("div", "card-body");
      body.append(fields(s, data));
      root.append(card(s.label, [body]));
    } else if (s.key === "clinical") {
      const entries = (data as Entry[]).map((e, i) => {
        const art = el("article", "entry card-body");
        const head = el("div", "entry-head");
        const h3 = el("h3", "entry-title", `${s.entryName} ${i + 1} `);
        if (e.studyId) {
          const link = studyLink(e.studyId);
          if (link) {
            const a = el("a", "study-link");
            a.href = link;
            a.target = "_blank";
            a.rel = "noopener noreferrer";
            a.append(el("span", undefined, e.studyId), icon("external"));
            h3.append(a);
          } else h3.append(el("span", undefined, e.studyId));
        }
        const chips = el("ul", "chips");
        if (e.phase) chips.append(el("li", "chip chip-accent", e.phase));
        if (e.status) chips.append(el("li", "chip", e.status));
        head.append(h3, chips);
        art.append(head);
        if (e.title) art.append(el("p", "entry-text", e.title));
        art.append(fields(s, e, ["studyId", "title", "phase", "status"]));
        return art;
      });
      root.append(card(s.label, entries));
    } else {
      const ol = el("ol", "refs card-body");
      for (const r of data as Entry[]) {
        const li = el("li");
        const t = el("span", "ref-title", `${r.year ? `${r.year}. ` : ""}${r.title || ""}`);
        li.append(t);
        if (r.url) {
          const a = el("a", "study-link ref-url");
          a.href = r.url;
          a.title = r.url;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          a.append(el("span", undefined, shortUrl(r.url)), icon("external"));
          li.append(" ", a);
        }
        if (r.notes) li.append(el("div", "ref-notes", r.notes));
        ol.append(li);
      }
      root.append(card(s.label, [ol]));
    }
  }
  return root;
}
