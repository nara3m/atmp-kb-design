// Small helpers shared by the team and admin pages.
export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function say(text: string, error = false) {
  const box = $("message");
  box.textContent = text;
  box.className = error ? "notice notice-error" : "notice";
  box.hidden = !text;
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const icons: Record<string, string> = {
  check: '<path d="M20 6L9 17l-5-5"/>',
  alert: '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 8h.01"/><path d="M11 12h1v5h1"/>',
  external: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
};

export function icon(name: keyof typeof icons): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "icon icon-sm");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = icons[name];
  return svg;
}

export function plainButton(label: string, action: () => Promise<void>, primary = false) {
  const button = el("button", `btn ${primary ? "btn-primary" : "btn-secondary"}`, label);
  button.type = "button";
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      await action();
    } finally {
      button.disabled = false;
    }
  });
  return button;
}

// A button that needs a second click to confirm.
export function confirmButton(label: string, action: () => Promise<void>, danger = false) {
  const button = el("button", `btn ${danger ? "btn-danger" : "btn-secondary"}`, label);
  button.type = "button";
  let armed = false;
  let timer: number | undefined;
  button.addEventListener("click", async () => {
    if (!armed) {
      armed = true;
      button.textContent = "Click again to confirm";
      timer = window.setTimeout(() => {
        armed = false;
        button.textContent = label;
      }, 4000);
      return;
    }
    window.clearTimeout(timer);
    armed = false;
    button.disabled = true;
    try {
      await action();
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  });
  return button;
}

export function person(p: { name: string; affiliation: string; email: string }, controls: HTMLElement[]) {
  const li = el("li", "person");
  const info = el("div");
  info.append(el("div", "person-name", p.name || "No name"), el("div", "meta", `${p.affiliation}. ${p.email}`));
  const actions = el("div", "person-actions");
  actions.append(...controls);
  li.append(info, actions);
  return li;
}
