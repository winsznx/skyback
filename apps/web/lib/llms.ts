import { DOCS, toMarkdown } from "./docs";
import { measuredTable } from "./proof";

export function llmsIndex(origin: string): string {
  return [
    "# Skyback",
    "",
    "> A shop says \"free if it hits 35°C\". The sale only goes through if the refund is covered in the same Solana payment. Devnet and fork only. Built on PREDICT's pm-AMM.",
    "",
    "## Docs",
    ...DOCS.map((d) => `- [${d.title}](${origin}/docs/${d.slug}): ${d.summary}`),
    "",
    `Full text: ${origin}/llms-full.txt`,
    "",
  ].join("\n");
}

export function llmsFull(): string {
  const m = measuredTable().rows;
  const measured = ["| Measured item | Devnet (public) | Fork of mainnet |", "|---|---|---|", ...m.map((r) => `| ${r.label} | ${r.devnet} | ${r.fork} |`), "", "Fork results come from a Surfpool fork of mainnet. No mainnet transaction was sent."].join("\n");
  return ["# Skyback documentation", "", ...DOCS.map((d) => toMarkdown(d, measured))].join("\n\n");
}
