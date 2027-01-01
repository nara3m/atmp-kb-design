import { request, setToken, waitForUser, type User } from "./session";
import { clearHint, setHint } from "./hint";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const show = (id: string, on: boolean) => ($(id).hidden = !on);

const friendly = (err: unknown) => (err as Error)?.message || "Something went wrong. Please try again.";

function say(text: string, error = false) {
  const box = $("message");
  box.textContent = text;
  box.className = error ? "notice notice-error" : "notice";
  box.hidden = !text;
}

function setMode(mode: string) {
  for (const m of ["signin", "signup", "reset", "newpass"]) show(`form-${m}`, m === mode);
  document.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
  });
  say("");
}

const value = (form: EventTarget, name: string) => String(new FormData(form as HTMLFormElement).get(name) ?? "").trim();
const password = (form: EventTarget) => String(new FormData(form as HTMLFormElement).get("password") ?? "");

function onSubmit(id: string, fn: (form: HTMLFormElement) => Promise<void>) {
  $<HTMLFormElement>(id).addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await fn(e.target as HTMLFormElement);
    } catch (err) {
      say(friendly(err), true);
    }
  });
}

async function refresh() {
  const user = await waitForUser();
  render(user);
  return user;
}

async function signedIn(token: string) {
  setToken(token);
  sessionStorage.setItem("kb-login", "1");
  await refresh();
}

async function main() {
  show("state-loading", false);
  const params = new URLSearchParams(location.search);
  const resetToken = params.get("reset");
  const verifyToken = params.get("verify");

  document.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((b) =>
    b.addEventListener("click", () => setMode(b.dataset.mode!))
  );
  setMode(resetToken ? "newpass" : location.hash === "#create" ? "signup" : "signin");

  onSubmit("form-signup", async (form) => {
    if (password(form).length < 8) return say("Use at least 8 characters for the password.", true);
    const done = await request<{ token: string }>("/api/auth/signup", "POST", {
      name: value(form, "name"), affiliation: value(form, "affiliation"), email: value(form, "email"), password: password(form),
    });
    say("");
    await signedIn(done.token);
  });

  onSubmit("form-signin", async (form) => {
    const done = await request<{ token: string }>("/api/auth/signin", "POST", { email: value(form, "email"), password: password(form) });
    say("");
    await signedIn(done.token);
    if (verifyToken) await confirmEmail();
  });

  onSubmit("form-reset", async (form) => {
    await request("/api/auth/forgot", "POST", { email: value(form, "email") });
    say("If an account exists for that email, a message with a reset link is on its way. Check your spam folder too.");
  });

  onSubmit("form-newpass", async (form) => {
    await request("/api/auth/reset", "POST", { token: resetToken, password: password(form) });
    setToken("");
    history.replaceState(null, "", "/account");
    setMode("signin");
    say("Your password was changed. Please sign in.");
  });

  $("sign-out").addEventListener("click", async () => {
    await request("/api/auth/signout", "POST", {}).catch(() => null);
    setToken("");
    clearHint();
    sessionStorage.removeItem("kb-session");
    setMode("signin");
    render(null);
  });

  $("resend").addEventListener("click", async () => {
    try {
      await request("/api/auth/resend", "POST", {});
      say("A new message was sent. Check your inbox and spam folder.");
    } catch (err) {
      say(friendly(err), true);
    }
  });

  $("recheck").addEventListener("click", () => void refresh().catch((err) => say(friendly(err), true)));

  onSubmit("form-profile", async (form) => {
    await request("/api/profile", "PATCH", { name: value(form, "name"), affiliation: value(form, "affiliation") });
    say("Your details were saved.");
    await refresh();
  });

  let deleteArmed = false;
  $("delete-start").addEventListener("click", () => {
    deleteArmed = true;
    show("delete-confirm", true);
    show("delete-start", false);
  });
  $("delete-cancel").addEventListener("click", () => {
    deleteArmed = false;
    show("delete-confirm", false);
    show("delete-start", true);
  });
  onSubmit("form-delete", async (form) => {
    if (!deleteArmed) return;
    await request("/api/account/delete", "POST", { password: password(form) });
    setToken("");
    clearHint();
    sessionStorage.clear();
    render(null);
    say("Your account and visit records were deleted.");
  });

  async function confirmEmail() {
    await request("/api/auth/verify", "POST", { token: verifyToken });
    history.replaceState(null, "", "/account");
    await refresh();
    say("Your email address is confirmed.");
  }

  const user = await refresh();
  if (verifyToken) {
    if (user) await confirmEmail().catch((err) => say(friendly(err), true));
    else say("Sign in once to confirm your email address.");
  }
}

function render(user: User | null) {
  show("state-out", !user);
  show("state-in", !!user);
  if (!user) return;

  const { role, approved } = user;
  setHint({ name: user.name, role, approved });
  $("who-name").textContent = user.name;
  $("who-email").textContent = user.email;
  $<HTMLInputElement>("profile-name").value = user.name;
  $<HTMLInputElement>("profile-affiliation").value = user.affiliation;

  show("verify-box", !user.verified);
  $("chip-verified").textContent = user.verified ? "Email confirmed" : "Email not confirmed";
    let access = "Reader";
    let text = "You can read every record.";
    if (!user.verified) {
      access = "Waiting for email";
      text = "Please confirm your email address first. After that, a Senior editor can approve your account.";
    } else if (!approved) {
      access = "Waiting for approval";
      text = "A Senior editor will look at your account soon. You can read every record in the meantime.";
    } else if (role === "editor") {
      access = "Editor";
      text = "You can edit and check records.";
    } else if (role === "admin") {
      access = "Admin";
      text = "You manage the site. You can edit and check records, manage the team, and open the Admin page.";
    } else if (role === "senior_editor") {
      access = "Senior editor";
      text = "You can edit and check records, approve new accounts, and manage the team.";
    }
    $("chip-access").textContent = access;
    $("access-text").textContent = text;
    const next = new URLSearchParams(location.search).get("next");
    // Only pages of this site. The browser reads addresses such as /\\other.site as another site.
    if (next && next.startsWith("/") && new URL(next, location.origin).origin === location.origin) {
      ($("link-continue") as HTMLAnchorElement).href = next;
      show("link-continue", true);
    }
    show("link-team", approved && (role === "senior_editor" || role === "admin") && user.verified);
    show("link-admin", approved && role === "admin" && user.verified);
}

main().catch((err) => say(friendly(err), true));
