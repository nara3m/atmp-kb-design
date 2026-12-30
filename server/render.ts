// Makes the whole site from the records. It runs in its own process, so its memory is freed afterwards.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { words, shardOf } from "./tokens.js";

const PAGES = ["", "search", "account", "admin", "team", "edit", "review", "work", "privacy", "overview"];

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const plain = (html: string) =>
  html
    .replace(/<svg[\s\S]*?<\/svg>|<script[\s\S]*?<\/script>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, e) =>
      e[0] === "#" ? String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : entities[e] ?? all
    )
    .replace(/\s+/g, " ")
    .trim();

function sectionsOf(html: string): [string, string, string][] {
  const article = /<article[^>]*>([\s\S]*?)<\/article>/.exec(html)?.[1] ?? "";
  const parts = article.split(/(?=<h2[^>]*\sid="[^"]+")/);
  return parts.map((part) => {
    const head = /^<h2[^>]*\sid="([^"]+)"[^>]*>([\s\S]*?)<\/h2>/.exec(part);
    return [head?.[1] ?? "", head ? plain(head[2]) : "", plain(part)];
  });
}

export async function render(appDir: string, out: string) {
  const { handler } = await import(pathToFileURL(path.join(appDir, "render/server/entry.mjs")).href);
  const socket = path.join(process.cwd(), "render.sock");
  fs.rmSync(socket, { force: true });
  const server = http.createServer((req, res) =>
    handler(req, res, () => {
      res.statusCode = 404;
      res.end();
    })
  );
  await new Promise<void>((done) => server.listen(socket, done));

  const get = (url: string) =>
    new Promise<string>((resolve, reject) => {
      http
        .get({ socketPath: socket, path: url }, (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => (res.statusCode === 200 ? resolve(Buffer.concat(chunks).toString("utf8")) : reject(new Error(`Page ${url} failed with ${res.statusCode}.`))));
        })
        .on("error", reject);
    });

  const write = (file: string, text: string) => {
    const full = path.join(out, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
    if (text.length > 1400) fs.writeFileSync(full + ".gz", zlib.gzipSync(text, { level: 6 }));
  };

  fs.rmSync(out, { recursive: true, force: true });
  fs.cpSync(path.join(appDir, "render/client"), out, { recursive: true });

  // The data files come first. They read and check every record, so a bad record stops the build here.
  write("aggregates.json", await get("/aggregates.json"));
  write("overview.json", await get("/overview.json"));
  for (const p of PAGES) write(`${p || "index"}.html`, await get(`/${p}`));

  delete (globalThis as any).kbRecords;

  const ids = fs.readdirSync("data/records").filter((f) => /^A\d{3,}\.json$/.test(f)).map((f) => f.slice(0, -5)).sort();
  const shards = new Map<string, Map<string, number[]>>();
  for (const [n, id] of ids.entries()) {
    const html = await get(`/atmp/${id}`);
    write(`atmp/${id}.html`, html);
    const sections = sectionsOf(html);
    write(`pagefind/d/${id}.json`, JSON.stringify(sections));
    const counts = new Map<string, number>();
    for (const [, , text] of sections) for (const w of words(text)) counts.set(w, (counts.get(w) ?? 0) + 1);
    const title = JSON.parse(fs.readFileSync(`data/records/${id}.json`, "utf8")).title;
    for (const w of words(title)) counts.set(w, (counts.get(w) ?? 0) + 20);
    for (const [w, count] of counts) {
      const key = shardOf(w);
      let shard = shards.get(key);
      if (!shard) shards.set(key, (shard = new Map()));
      let list = shard.get(w);
      if (!list) shard.set(w, (list = []));
      list.push(n, Math.min(count, 50));
    }
  }
  for (const [key, shard] of shards) write(`pagefind/t/${key}.json`, JSON.stringify(Object.fromEntries(shard)));
  write("pagefind/meta.json", JSON.stringify({ v: Date.now(), docs: ids, shards: [...shards.keys()] }));
  fs.copyFileSync(path.join(appDir, "render/pagefind.js"), path.join(out, "pagefind/pagefind.js"));
  server.close();
  fs.rmSync(socket, { force: true });
  console.log(`pages=${ids.length + PAGES.length}`);
}
