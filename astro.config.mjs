import { defineConfig } from "astro/config";
import node from "@astrojs/node";

// Astro is compiled ahead of time. The server only renders pages from it.
export default defineConfig({
  output: "server",
  adapter: node({ mode: "middleware" }),
  trailingSlash: "never",
  build: { format: "file" },
  vite: { ssr: { noExternal: true } },
});
