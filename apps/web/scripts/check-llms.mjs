// Build check: every docs page must appear in llms-full.txt. llms-full is generated from
// lib/docs.ts, so this verifies every DOCS entry has a title the generator emits and that no
// page under app/docs exists outside DOCS.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const src = readFileSync(resolve(import.meta.dirname, "../lib/docs.ts"), "utf8");
const slugs = [...src.matchAll(/slug: "([a-z0-9-]+)"/g)].map((m) => m[1]);
const titles = [...src.matchAll(/^\s{4}title: "([^"]+)"/gm)].map((m) => m[1]);
if (slugs.length === 0 || slugs.length !== titles.length) {
  console.error(`docs check: ${slugs.length} slugs vs ${titles.length} titles`);
  process.exit(1);
}
const gen = readFileSync(resolve(import.meta.dirname, "../lib/llms.ts"), "utf8");
if (!gen.includes("DOCS.map((d) => toMarkdown(")) {
  console.error("docs check: llms-full no longer renders every DOCS page");
  process.exit(1);
}
const docsDir = resolve(import.meta.dirname, "../app/docs");
const extra = existsSync(docsDir) ? readdirSync(docsDir).filter((f) => !f.startsWith("[") && !f.includes(".")) : [];
if (extra.length) {
  console.error(`docs check: pages outside lib/docs.ts would be missing from llms-full: ${extra.join(", ")}`);
  process.exit(1);
}
console.log(`docs check: ${slugs.length} pages present in llms-full`);
