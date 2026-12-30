import { listChecks, listDrafts, publishAll } from "./drafts";
import { el, say } from "./ui";

// The bar that keeps reminding editors to batch their work. It shows a live count and the Publish button.
export function mountWorkbar(host: HTMLElement) {
  host.className = "workbar";
  const text = el("div", "workbar-text");
  const count = el("strong", "workbar-count");
  const note = el(
    "p",
    undefined,
    "Edit and check as many records as you can before you publish, because every publish starts a new build of the site. Your work is kept only in this browser until you press Publish, so publish before you close this tab or switch computers."
  );
  text.append(count, note);

  const button = el("button", "btn btn-primary", "Publish all changes");
  button.type = "button";
  host.append(text, button);

  function update() {
    const d = listDrafts().length;
    const c = listChecks().length;
    count.textContent = `${d} changed ${d === 1 ? "record" : "records"} and ${c} ${c === 1 ? "check" : "checks"} waiting`;
    button.disabled = d + c === 0;
  }

  button.addEventListener("click", async () => {
    button.disabled = true;
    say("Publishing. Please wait.");
    try {
      const result = await publishAll();
      say(result.lines.join(" "), result.attention > 0);
    } catch (err) {
      say((err as Error).message, true);
    }
    update();
  });

  window.addEventListener("kb-pending", update);
  window.addEventListener("storage", update);
  update();
}
