import { norm } from "../lib/normalize";

export interface Option {
  id: string;
  label: string;
  meta?: string;
  count?: number;
  alt?: string;
  hay: string;
}

interface Config {
  options: () => Option[];
  onPick: (option: Option) => void;
  limit?: number;
  // When true the picked text stays in the box. Used for single value fields.
  keepText?: boolean;
  // When false nothing is highlighted until the person presses an arrow key, so Enter keeps the typed words.
  autoSelect?: boolean;
}

let counter = 0;

function score(option: Option, query: string, words: string[]): number {
  const label = norm(option.label);
  if (option.alt && norm(option.alt) === query) return 0;
  if (label === query) return 0;
  if (label.startsWith(query)) return 1;
  if (label.split(" ").some((w) => w.startsWith(query))) return 2;
  if (words.every((w) => option.hay.includes(w))) return 3;
  return -1;
}

// Shows a short list of matches while the person types. Long lists are never shown.
export function attachSuggest(input: HTMLInputElement, config: Config) {
  const limit = config.limit ?? 8;
  const listId = `suggest-list-${++counter}`;
  const list = document.createElement("ul");
  list.id = listId;
  list.className = "suggest-list";
  list.setAttribute("role", "listbox");
  list.hidden = true;
  input.insertAdjacentElement("afterend", list);
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", listId);
  input.setAttribute("aria-expanded", "false");
  input.autocomplete = "off";

  let shown: Option[] = [];
  let active = -1;

  function close() {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    active = -1;
  }

  function highlight(next: number) {
    active = next;
    [...list.children].forEach((li, i) => {
      li.setAttribute("aria-selected", String(i === active));
      if (i === active) input.setAttribute("aria-activedescendant", li.id);
    });
  }

  function pick(option: Option) {
    input.value = config.keepText ? option.label : "";
    config.onPick(option);
    close();
  }

  function render() {
    const query = norm(input.value);
    if (!query) return close();
    const words = query.split(" ");
    shown = config
      .options()
      .map((option) => ({ option, s: score(option, query, words) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => a.s - b.s || (b.option.count ?? 0) - (a.option.count ?? 0) || a.option.label.localeCompare(b.option.label))
      .slice(0, limit)
      .map((x) => x.option);

    list.replaceChildren();
    if (shown.length === 0) {
      const empty = document.createElement("li");
      empty.className = "suggest-empty";
      empty.textContent = "No suggestions. Press Enter to use the words as typed.";
      list.append(empty);
    }
    shown.forEach((option, i) => {
      const li = document.createElement("li");
      li.id = `${listId}-${i}`;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", "false");
      li.className = "suggest-option";
      const label = document.createElement("span");
      label.className = "suggest-label";
      label.textContent = option.label;
      li.append(label);
      if (option.meta) {
        const meta = document.createElement("span");
        meta.className = "suggest-meta";
        meta.textContent = option.meta;
        li.append(meta);
      }
      if (option.count !== undefined) {
        const count = document.createElement("span");
        count.className = "suggest-count";
        count.textContent = String(option.count);
        li.append(count);
      }
      li.addEventListener("mousedown", (e) => {
        e.preventDefault();
        pick(option);
      });
      list.append(li);
    });
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    highlight(shown.length && config.autoSelect !== false ? 0 : -1);
  }

  input.addEventListener("input", render);
  input.addEventListener("blur", close);
  input.addEventListener("keydown", (e) => {
    if (list.hidden) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      highlight(shown.length ? (active + 1) % shown.length : -1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      highlight(shown.length ? (active - 1 + shown.length) % shown.length : -1);
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      pick(shown[active]);
    } else if (e.key === "Escape") {
      close();
    }
  });
}
