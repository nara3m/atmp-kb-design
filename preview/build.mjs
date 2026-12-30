// Makes a static copy of the site with made-up records, for GitHub Pages.
// Run after "npm run build". PAGES_BASE is the folder the site is served from, such as /my-repo.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const base = (process.env.PAGES_BASE || "").replace(/\/+$/, "");
const version = process.env.TAG || "local";
const out = path.resolve("preview-site");
const data = path.resolve("preview-data");
fs.rmSync(out, { recursive: true, force: true });
fs.rmSync(data, { recursive: true, force: true });
fs.mkdirSync(path.join(data, "data/records"), { recursive: true });

// Twelve records made from the three made-up ones in data/synthetic.
const samples = fs.readdirSync("data/synthetic").sort().map((f) => JSON.parse(fs.readFileSync(path.join("data/synthetic", f), "utf8")));
for (let i = 0; i < 12; i++) {
  const sample = samples[i % samples.length];
  const id = `A${String(i + 1).padStart(3, "0")}`;
  const record = { ...sample, id, title: i < samples.length ? sample.title : `${sample.title} (copy ${i})` };
  fs.writeFileSync(path.join(data, "data/records", `${id}.json`), JSON.stringify(record));
}
execFileSync(process.execPath, [path.resolve("release/server.mjs"), "preview", out], { cwd: data, stdio: "inherit" });
fs.cpSync(path.join(data, "data/records"), path.join(out, "preview-records"), { recursive: true });

// GitHub Pages serves a project from a sub-folder, so links that start at "/" are moved into it.
const paths = /(["'`(=])\/(?=(?:atmp|brand|search|account|admin|team|edit|review|work|privacy|overview|aggregates|pagefind|_astro|preview-records)(?![a-zA-Z0-9_-]))/g;
const shim = `<script src="${base}/preview.js" data-base="${base}" data-version="${version}"></script>`;
for (const name of fs.readdirSync(out, { recursive: true })) {
  const file = path.join(out, name);
  if (name.endsWith(".gz")) fs.rmSync(file);
  else if (/\.(html|js|css)$/.test(name)) {
    let text = fs.readFileSync(file, "utf8").replace(paths, `$1${base}/`);
    if (name.endsWith(".html")) text = text.replace(/href="\/(?=["#?])/g, `href="${base}/`).replace("<head>", `<head>${shim}`);
    text = text.replace(/location\.replace\((["'`])\/\1\)/g, `location.replace($1${base}/$1)`);
    // The build tool's script loader adds "/" in front of file names itself.
    text = text.replace(/function\((\w+)\)\{return"\/"\+\1\}/g, `function($1){return"${base}/"+$1}`);
    fs.writeFileSync(file, text);
  }
}
fs.copyFileSync("preview/shim.js", path.join(out, "preview.js"));
fs.writeFileSync(path.join(out, ".nojekyll"), "");
