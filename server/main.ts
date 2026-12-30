import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Env } from "./types.ts";

const appDir = path.dirname(fileURLToPath(import.meta.url));
const configFile = path.join(appDir, "config.env");
if (fs.existsSync(configFile)) {
  for (const line of fs.readFileSync(configFile, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && m[2]) process.env[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
}

const [command, argument, codeDir] = process.argv.slice(2);

// Goes back to the design that was in use before the last install.
if (command === "rollback") {
  const now = path.join(appDir, "render");
  const previous = path.join(appDir, "render.previous");
  if (!fs.existsSync(previous)) {
    console.error("There is no earlier design to go back to.");
    process.exit(1);
  }
  fs.renameSync(now, now + ".swap");
  fs.renameSync(previous, now);
  fs.renameSync(now + ".swap", previous);
  const oldServer = path.join(appDir, "server.previous.mjs");
  if (fs.existsSync(oldServer)) fs.copyFileSync(oldServer, path.join(appDir, "server.mjs"));
  console.log("The earlier design is back. Restart the site in alwaysdata.");
  process.exit(0);
}

// Used by the GitHub preview: pages from dummy records, with no database and no repository.
if (command === "preview") {
  const { render } = await import("./render.ts");
  await render(appDir, argument);
  process.exit(0);
}

const env: Env = {
  DATABASE_URL: process.env.DATABASE_URL || "",
  REPO_URL: process.env.REPO_URL || "",
  REPO: process.env.REPO || "",
  REPO_TOKEN: process.env.REPO_TOKEN || "",
  REPO_BRANCH: process.env.REPO_BRANCH || "main",
  LETTERMINT_TOKEN: process.env.LETTERMINT_TOKEN || "",
  AHASEND_ACCOUNT_ID: process.env.AHASEND_ACCOUNT_ID || "",
  AHASEND_API_KEY: process.env.AHASEND_API_KEY || "",
  MAIL_FROM: process.env.MAIL_FROM || "",
  MAIL_NAME: process.env.MAIL_NAME || "ATMPs Knowledge Base",
  PUBLIC_URL: (process.env.PUBLIC_URL || "").replace(/\/+$/, ""),
  ADMIN_EMAIL: process.env.ADMIN_EMAIL || "",
  DESIGN_REPO: process.env.DESIGN_REPO || "",
  DESIGN_SITE: process.env.DESIGN_SITE || "https://github.com",
};
const missing = (["DATABASE_URL", "REPO_URL", "REPO", "REPO_TOKEN", "LETTERMINT_TOKEN", "AHASEND_ACCOUNT_ID", "AHASEND_API_KEY", "MAIL_FROM", "PUBLIC_URL", "ADMIN_EMAIL"] as const).filter((k) => !env[k]);
if (missing.length) {
  console.error(`Please fill in ${missing.join(", ")} in config.env.`);
  process.exit(1);
}

// A short-lived process does the heavy work, so the server itself stays small.
if (command === "render") {
  const { sync } = await import("./sync.ts");
  await sync(env);
  const { render } = await import("./render.ts");
  await render(codeDir || appDir, argument);
  process.exit(0);
}

const db = await import("./db.ts");
await db.openDb(env);

if (command === "restore") {
  const data = JSON.parse(fs.readFileSync(argument, "utf8"));
  for (const [table, rows] of [["users", data.users], ["visits", data.visits]] as const) {
    for (const row of rows) {
      const keys = Object.keys(row).filter((k) => /^[a-z_]+$/.test(k));
      await db.q(`insert into ${table} (${keys.join(",")}) values (${keys.map((_, i) => `$${i + 1}`).join(",")}) on conflict do nothing`, keys.map((k) => row[k]));
    }
    console.log(`${table}: ${rows.length} rows read.`);
  }
  process.exit(0);
}

const { handle } = await import("./routes.ts");
const { setAdminEmail } = await import("./auth.ts");
const site = await import("./site.ts");
setAdminEmail(env.ADMIN_EMAIL);
site.openSite(env, appDir, path.resolve(appDir, process.env.DATA_DIR || "../kb-data"));

const MAX_BODY = 6 * 1024 * 1024;

async function api(req: http.IncomingMessage, res: http.ServerResponse) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) return void res.writeHead(413, { "Content-Type": "application/json" }).end('{"error":"That is too large. Publish fewer records at a time."}');
    chunks.push(chunk);
  }
  const headers = new Headers();
  if (req.headers.authorization) headers.set("Authorization", req.headers.authorization);
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const request = new Request(new URL(req.url!, "http://localhost"), { method: req.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined });
  const answer = await handle(request, env);
  res.writeHead(answer.status, Object.fromEntries(answer.headers)).end(Buffer.from(await answer.arrayBuffer()));
}

const server = http.createServer((req, res) => {
  if (!req.url?.startsWith("/api/")) return site.serve(req, res);
  api(req, res).catch((err) => {
    console.error(err);
    res.destroy();
  });
});
server.listen(Number(process.env.PORT || 8100), process.env.IP || process.env.HOST || "0.0.0.0", () => console.log("The server is running."));
