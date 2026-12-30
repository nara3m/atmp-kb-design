// Makes the folder "release" that is uploaded to alwaysdata. Run: npm install && npm run build
import fs from "node:fs";
import { execSync } from "node:child_process";
import * as esbuild from "esbuild";

fs.rmSync("release", { recursive: true, force: true });
execSync("npx astro build", { stdio: "inherit" });
const banner = { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" };
const common = { bundle: true, platform: "node", format: "esm", target: "node22", external: ["pg-native"], logLevel: "warning" };
await esbuild.build({ ...common, banner, entryPoints: ["server/main.ts"], outfile: "release/server.mjs" });
await esbuild.build({ ...common, platform: "browser", target: "es2022", entryPoints: ["server/search-client.js"], outfile: "release/render/pagefind.js" });
fs.cpSync("dist/client", "release/render/client", { recursive: true });
fs.cpSync("dist/server", "release/render/server", { recursive: true });
fs.copyFileSync("server/config.example.env", "release/config.example.env");
fs.writeFileSync("release/package.json", '{ "type": "module" }\n');
