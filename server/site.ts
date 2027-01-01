// Keeps a local copy of the records, rebuilds the site after changes, and serves the files.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import type { ServerResponse, IncomingMessage } from "node:http";
import type { Env } from "./types.ts";

let env: Env;
let appDir = "";
let dataDir = "";
let running = false;
let again = false;
let staged = ""; // a new design that has been downloaded and is waiting to be tried

interface Status {
  builtAt?: string;
  pages?: number;
  seconds?: number;
  version?: string;
  error?: string;
  installError?: string;
  restartNeeded?: boolean;
}

const file = (name: string) => path.join(dataDir, name);
const readStatus = (): Status => {
  try {
    return JSON.parse(fs.readFileSync(file("status.json"), "utf8"));
  } catch {
    return {};
  }
};
export const buildStatus = () => ({ ...readStatus(), running, installing: Boolean(staged) || trying });
let trying = false;

export function installedVersion(): string {
  try {
    return JSON.parse(fs.readFileSync(path.join(appDir, "render/release.json"), "utf8")).tag;
  } catch {
    return "";
  }
}

export const appFolder = () => appDir;

// The new design replaces the old one only if every page can be built with it.
export function requestInstall(code: string) {
  staged = code;
  requestBuild();
}
const version = () => String(fs.statSync(path.join(appDir, "render/server/entry.mjs")).mtimeMs);

export function openSite(settings: Env, app: string, data: string) {
  env = settings;
  appDir = app;
  dataDir = data;
  fs.mkdirSync(file("data/records"), { recursive: true });
  const status = readStatus();
  // Starting up means any new server code is now the one running.
  if (status.restartNeeded) fs.writeFileSync(file("status.json"), JSON.stringify({ ...status, restartNeeded: false }));
  if (!fs.existsSync(file("site/index.html")) || fs.existsSync(file("dirty")) || status.version !== version()) requestBuild();
}

function runRender(out: string, code: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--max-old-space-size=96", "--max-semi-space-size=2", code === appDir ? process.argv[1] : path.join(code, "server.mjs"), "render", out, code], { cwd: dataDir, env: process.env });
    let output = "";
    child.stdout.on("data", (d) => (output = (output + d).slice(-4000)));
    child.stderr.on("data", (d) => (output = (output + d).slice(-4000)));
    const timer = setTimeout(() => child.kill("SIGKILL"), 15 * 60000);
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      const pages = /pages=(\d+)/.exec(output);
      if (code === 0 && pages) return resolve(Number(pages[1]));
      console.error(output);
      const found = /(Record check failed\.[^]{0,600}|No records were found[^\n]*|CodeTrunk (could|did)[^\n"]*)/.exec(output.replace(/^.*throw new HttpError.*$/gm, ""))?.[0]?.split("\n    at ")[0];
      reject(new Error(found || "The build stopped. See the site log in alwaysdata."));
    });
  });
}

export function requestBuild() {
  fs.writeFileSync(file("dirty"), "");
  again = true;
  if (!running) void buildLoop();
}

async function buildLoop() {
  running = true;
  while (again) {
    again = false;
    const started = Date.now();
    const code = staged;
    staged = "";
    trying = Boolean(code);
    try {
      const pages = await runRender(file("site.new"), code || appDir);
      let restartNeeded = readStatus().restartNeeded;
      if (code) {
        const previous = path.join(appDir, "render.previous");
        fs.rmSync(previous, { recursive: true, force: true });
        fs.renameSync(path.join(appDir, "render"), previous);
        fs.renameSync(path.join(code, "render"), path.join(appDir, "render"));
        const server = path.join(appDir, "server.mjs");
        fs.copyFileSync(server, path.join(appDir, "server.previous.mjs"));
        if (!fs.readFileSync(server).equals(fs.readFileSync(path.join(code, "server.mjs")))) {
          fs.copyFileSync(path.join(code, "server.mjs"), server);
          restartNeeded = true;
        }
      }
      fs.rmSync(file("site.old"), { recursive: true, force: true });
      if (fs.existsSync(file("site"))) fs.renameSync(file("site"), file("site.old"));
      fs.renameSync(file("site.new"), file("site"));
      fs.rmSync(file("site.old"), { recursive: true, force: true });
      const status: Status = { restartNeeded, installError: code ? undefined : readStatus().installError, builtAt: new Date().toISOString(), pages, seconds: Math.round((Date.now() - started) / 1000), version: version() };
      fs.writeFileSync(file("status.json"), JSON.stringify(status));
      if (!again) fs.rmSync(file("dirty"), { force: true });
      console.log(`Site built. ${pages} pages in ${status.seconds} seconds.`);
    } catch (err) {
      console.error("Build failed.", err);
      const message = (err as Error).message;
      const failed = code ? { installError: `The new design was not installed. ${message}` } : { error: `The last build failed. ${message}` };
      fs.writeFileSync(file("status.json"), JSON.stringify({ ...readStatus(), ...failed }));
      // Records may have changed meanwhile, so build once more with the old design.
      if (code) again = true;
      else setTimeout(() => !running && fs.existsSync(file("dirty")) && requestBuild(), 5 * 60000).unref();
    }
  }
  trying = false;
  running = false;
}

const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json",
};

// Sent with every answer. The browser then refuses framing, outside scripts and sending data to other sites.
export const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "Strict-Transport-Security": "max-age=31536000",
};

export function serve(req: IncomingMessage, res: ServerResponse) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
  if (req.method !== "GET" && req.method !== "HEAD") return void res.writeHead(405).end();
  let url: string;
  try {
    url = decodeURIComponent(new URL(req.url || "/", "http://x").pathname);
  } catch {
    return void res.writeHead(400).end();
  }
  // A zero byte in an address would stop the whole server.
  if (url.includes("\0")) return void res.writeHead(400).end();
  const root = file("site");
  let target = path.join(root, path.normalize(url));
  if (url === "/") target = path.join(root, "index.html");
  // Some browsers ask for this address without reading the page.
  else if (url === "/favicon.ico") target = path.join(root, "brand", "favicon.ico");
  else if (!path.extname(target)) target = target.replace(/\/$/, "") + ".html";
  if (!target.startsWith(root + path.sep) || target.endsWith(".gz")) return void res.writeHead(404).end();

  fs.stat(target, (err, stat) => {
    if (err || !stat.isFile()) {
      const waiting = !fs.existsSync(path.join(root, "index.html"));
      res.writeHead(waiting ? 503 : 404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end(waiting ? "The site is being built for the first time. Reload in a few minutes." : "Page not found.");
    }
    const etag = `"${stat.size.toString(36)}-${Math.round(stat.mtimeMs).toString(36)}"`;
    const headers: Record<string, string> = {
      "Content-Type": types[path.extname(target)] || "application/octet-stream",
      "Cache-Control": url.startsWith("/_astro/") ? "public, max-age=31536000, immutable" : "no-cache",
      ETag: etag,
      Vary: "Accept-Encoding",
    };
    if (req.headers["if-none-match"] === etag) return res.writeHead(304, headers).end();
    const zipped = /\bgzip\b/.test(String(req.headers["accept-encoding"])) && fs.existsSync(target + ".gz");
    if (zipped) headers["Content-Encoding"] = "gzip";
    res.writeHead(200, headers);
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(zipped ? target + ".gz" : target).on("error", () => res.destroy()).pipe(res);
  });
}
