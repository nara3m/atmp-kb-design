import { firebaseReady, loadFirebase, waitForUser } from "./session";
import { api } from "./api";
import { $, el, say, icon, plainButton, confirmButton } from "./ui";

interface Part {
  status: "ok" | "problem" | "not_set_up";
  message?: string;
}
interface Run {
  name: string;
  status: string;
  conclusion: string | null;
  at: string;
  url: string;
}
interface Health {
  repo: Part & { url?: string; repo?: string; records?: number; highestId?: number; warnings?: string[] };
  site: Part & { builtAt?: string; pages?: number; seconds?: number };
  database: Part & { users?: number; approved?: number; waiting?: number; sessions7?: number; sessions30?: number };
}

function status(part: Part) {
  const chip = el("span", "chip status");
  const names = { ok: "Working", problem: "Needs attention", not_set_up: "Not set up" } as const;
  chip.append(icon(part.status === "ok" ? "check" : part.status === "problem" ? "alert" : "info"), el("span", undefined, names[part.status]));
  return chip;
}

function facts(rows: [string, string | number | undefined][]) {
  const dl = el("dl", "fields");
  for (const [label, value] of rows) {
    if (value === undefined) continue;
    const wrap = el("div", "field");
    wrap.append(el("dt", undefined, label), el("dd", undefined, String(value)));
    dl.append(wrap);
  }
  return dl;
}

function card(title: string, text: string, part: Part, body: HTMLElement[], link: string, linkLabel: string) {
  const section = el("section", "card");
  const head = el("div", "card-head head-row");
  head.append(el("h2", "section-title", title), status(part));
  const content = el("div", "card-body stack");
  content.append(el("p", "meta", text));
  if (part.message) content.append(el("p", part.status === "ok" ? "meta" : "notice notice-error", part.message));
  content.append(...body);
  const a = el("a", "btn btn-secondary");
  a.href = link;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.append(el("span", undefined, linkLabel), icon("external"));
  content.append(a);
  section.append(head, content);
  return section;
}

function when(iso: string) {
  return new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

async function load() {
  const h = await api<Health>("/api/admin/health");
  const g = h.repo;
  const repoBody: HTMLElement[] = [facts([["Repository", g.repo], ["Records", g.records], ["Highest id", g.highestId ? `A${String(g.highestId).padStart(3, "0")}` : undefined]])];
  for (const w of g.warnings || []) repoBody.push(el("p", "notice notice-error", w));
  const s = h.site;
  const siteBody = [facts([["Last build", s.builtAt ? when(s.builtAt) : undefined], ["Pages", s.pages], ["Seconds it took", s.seconds]])];
  const d = h.database;
  const dbBody = [facts([["Accounts", d.users], ["Approved", d.approved], ["Waiting", d.waiting], ["Visits in 7 days", d.sessions7], ["Visits in 30 days", d.sessions30]])];

  $("health").replaceChildren(
    card("CodeTrunk", "Stores every record.", g, repoBody, g.url || "https://codetrunk.eu", "Open CodeTrunk"),
    card("Site build", "Turns the records into pages on alwaysdata.", s, siteBody, "https://admin.alwaysdata.com/", "Open alwaysdata"),
    card("Database", "Accounts, profiles, and visit notes.", d, dbBody, "https://admin.alwaysdata.com/", "Open alwaysdata")
  );
}

function setupUpdates() {
  const form = $<HTMLFormElement>("update-form");
  let tag = "";

  async function load() {
    const u = await api<any>("/api/admin/update");
    const text = $("update-text");
    if (!u.configured) return void (text.textContent = "Not set up. Add DESIGN_REPO to the settings file to use this.");
    const link = (label: string, href: string) => {
      const a = el("a", "btn btn-ghost", label);
      a.href = href;
      a.target = "_blank";
      a.rel = "noopener";
      return a;
    };
    $("update-links").replaceChildren(
      link("Edit the design", `https://github.dev/${u.repo}`),
      link("Preview with dummy data", `https://${u.repo.split("/")[0].toLowerCase()}.github.io/${u.repo.split("/")[1]}/`),
      link("See the builds", `https://github.com/${u.repo}/actions`)
    );
    tag = u.latest?.tag || "";
    const fresh = Boolean(tag) && tag !== u.installed;
    form.hidden = !fresh || u.installing;
    if (u.installing) {
      text.textContent = "Installing. The pages are being built with the new design. This takes a few minutes.";
      window.setTimeout(() => load().catch(() => null), 10000);
    } else if (!tag) text.textContent = "No build yet. Save a change in GitHub and wait for the build to finish.";
    else if (fresh) text.textContent = `New version ${tag}, built ${when(u.latest.at)}: ${u.latest.message || "no description"}`;
    else text.textContent = `Up to date. Version ${tag} is installed.${u.restartNeeded ? " Restart the site in alwaysdata to finish: the server code changed too." : ""}`;
    if (u.error && !u.installing) say(u.error, true);
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const password = String(new FormData(form).get("password") ?? "");
      form.hidden = true;
      await api("/api/admin/update", "POST", { tag, password });
      form.reset();
      await load();
    } catch (err) {
      form.hidden = false;
      say((err as Error).message, true);
    }
  });
  load().catch((err) => ($("update-text").textContent = (err as Error).message));
}

function setup() {
  const backupForm = $<HTMLFormElement>("backup-form");
  backupForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const password = String(new FormData(backupForm).get("password") ?? "");
      const data = await api("/api/admin/backup", "POST", { password });
      backupForm.reset();
      const link = el("a");
      link.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
      link.download = `kb-backup-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (err) {
      say((err as Error).message, true);
    }
  });
  $("rebuild-slot").replaceChildren(
    confirmButton("Rebuild the site", async () => {
      try {
        await api("/api/admin/rebuild", "POST");
        say("A build was started. It takes a few minutes. Refresh this page to see the result.");
      } catch (err) {
        say((err as Error).message, true);
      }
    })
  );

  $("convert-slot").replaceChildren(
    confirmButton("Convert records to the new format", async () => {
      try {
        const done = await api<{ converted: number; unchanged: number; skipped: string[] }>("/api/admin/convert", "POST");
        const skipped = done.skipped.length ? ` These could not be converted: ${done.skipped.join(", ")}.` : "";
        say(`${done.converted} records were converted. ${done.unchanged} needed no change.${skipped}`, done.skipped.length > 0);
      } catch (err) {
        say((err as Error).message, true);
      }
    })
  );

  const email = $<HTMLInputElement>("role-email");
  const give = (label: string, role: string, primary = false) =>
    plainButton(label, async () => {
      try {
        const done = await api<{ name: string }>("/api/admin/role", "POST", { email: email.value.trim(), role });
        say(`${done.name || "That person"} now has the role ${role.replace("_", " ")}.`);
        email.value = "";
      } catch (err) {
        say((err as Error).message, true);
      }
    }, primary);
  $("role-buttons").replaceChildren(give("Make editor", "editor", true), give("Make Senior editor", "senior_editor"), confirmButton("Make admin", async () => {
    try {
      const done = await api<{ name: string }>("/api/admin/role", "POST", { email: email.value.trim(), role: "admin" });
      say(`${done.name || "That person"} is now an admin.`);
      email.value = "";
    } catch (err) {
      say((err as Error).message, true);
    }
  }));
}

interface Usage {
  days: number;
  truncated: boolean;
  totals: { visits: number; visitors: number; pages: number; returning: number; averageMinutes: number; medianMinutes: number };
  daily: { date: string; visits: number; visitors: number }[];
  topRecords: { id: string; visits: number }[];
  affiliations: { name: string; people: number }[];
}

let lastUsage: Usage | null = null;

function csvCell(v: string | number) {
  const text = String(v);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function drawUsage(u: Usage) {
  lastUsage = u;
  $("usage").hidden = false;
  $("usage-hint").hidden = true;
  const stat = (label: string, value: string) => {
    const li = el("li", "card stat");
    li.append(el("span", "stat-value", value), el("span", "stat-label", label));
    return li;
  };
  const share = u.totals.visits ? Math.round((u.totals.returning / u.totals.visits) * 100) : 0;
  $("usage-stats").replaceChildren(
    stat("Visits", u.totals.visits.toLocaleString("en-GB")),
    stat("Different people", u.totals.visitors.toLocaleString("en-GB")),
    stat("Pages opened", u.totals.pages.toLocaleString("en-GB")),
    stat("Average minutes a visit", String(u.totals.averageMinutes)),
    stat("Visits by returning people", `${share} percent`)
  );

  const max = Math.max(1, ...u.daily.map((d) => d.visits));
  $("usage-days").replaceChildren(
    ...u.daily.map((d) => {
      const bar = el("span", "daybar");
      bar.title = `${d.date}, ${d.visits} ${d.visits === 1 ? "visit" : "visits"} by ${d.visitors} ${d.visitors === 1 ? "person" : "people"}`;
      const fill = el("span", "daybar-fill");
      fill.style.height = `${Math.max(d.visits ? 4 : 1, (d.visits / max) * 100)}%`;
      bar.append(fill);
      return bar;
    })
  );

  $("usage-records").replaceChildren(
    ...(u.topRecords.length
      ? u.topRecords.map((r) => {
          const li = el("li");
          const a = el("a", undefined, `${r.id}, ${r.visits} ${r.visits === 1 ? "visit" : "visits"}`);
          a.href = `/atmp/${r.id}`;
          li.append(a);
          return li;
        })
      : [el("li", "meta", "No visits in this period.")])
  );
  $("usage-affiliations").replaceChildren(
    ...(u.affiliations.length ? u.affiliations.map((a) => el("li", undefined, `${a.name}, ${a.people} ${a.people === 1 ? "person" : "people"}`)) : [el("li", "meta", "No affiliations to show.")])
  );
  $("usage-note").textContent = u.truncated
    ? "There were more visit notes than the report can read, so the numbers cover only the newest ones. Choose a shorter period for exact numbers."
    : "Time on a visit is the time between the first and the last sign of activity, so a visit of one page counts as zero minutes.";
}

function downloadCsv() {
  if (!lastUsage) return;
  const u = lastUsage;
  const lines = [
    `Period in days,${u.days}`,
    `Visits,${u.totals.visits}`,
    `Different people,${u.totals.visitors}`,
    `Pages opened,${u.totals.pages}`,
    `Average minutes a visit,${u.totals.averageMinutes}`,
    "",
    "Date,Visits,People",
    ...u.daily.map((d) => [d.date, d.visits, d.visitors].map(csvCell).join(",")),
    "",
    "Record,Visits",
    ...u.topRecords.map((r) => [r.id, r.visits].map(csvCell).join(",")),
    "",
    "Affiliation,People",
    ...u.affiliations.map((a) => [a.name, a.people].map(csvCell).join(",")),
  ];
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const link = el("a");
  link.href = URL.createObjectURL(blob);
  link.download = `visits-${u.days}-days.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

function setupUsage() {
  document.querySelectorAll<HTMLButtonElement>("[data-days]").forEach((button) =>
    button.addEventListener("click", async () => {
      document.querySelectorAll<HTMLButtonElement>("[data-days]").forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
      $("usage-hint").hidden = false;
      $("usage-hint").textContent = "Loading the report.";
      try {
        drawUsage(await api<Usage>(`/api/admin/usage?days=${button.dataset.days}`));
      } catch (err) {
        say((err as Error).message, true);
      }
    })
  );
  $("usage-csv").addEventListener("click", downloadCsv);
}

async function main() {
  $("state-loading").hidden = true;
  const testing = import.meta.env.PUBLIC_KB_TEST === "1" && Boolean((window as any).__kbTest);
  if (!testing) {
    if (!firebaseReady) return ($("state-unconfigured").hidden = false);
    await loadFirebase();
    const user = await waitForUser();
    if (!user) return ($("state-signin").hidden = false);
  }
  try {
    const me = await api<{ role: string; approved: boolean; verified: boolean }>("/api/me");
    if (!me.verified || !me.approved || me.role !== "admin") return ($("state-denied").hidden = false);
    $("state-admin").hidden = false;
    setup();
    setupUpdates();
    setupUsage();
    await load();
  } catch (err) {
    $("state-admin").hidden = true;
    $("state-denied").hidden = false;
    say((err as Error).message, true);
  }
}

main();
