/**
 * Prints the README's measured table and the observed / not observed table
 * from proof/devnet-run.json, proof/fork-run.json and the golden files. Cells
 * without a run say "not run". Nothing is typed by hand.
 *
 *   pnpm proof:table            # prints Markdown
 *   pnpm proof:table -- --write # also rewrites the block between the README markers
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

interface Step {
  name: string;
  signature: string;
  ok: boolean;
  error: string | null;
  computeUnits: number | null;
  perInstruction: { index: number; program: string; units: number | null }[];
  sizeBytes: number;
  instructions: number;
  signatures: number;
}
interface Run {
  cluster: string;
  startedAt: string;
  steps: Step[];
  checkout?: { signature: string; before: Record<string, string>; after: Record<string, string>; quotedCost: string | null; actualSpend: string };
  rollback?: { signature: string; error: string; unchanged: boolean; before: Record<string, string>; after: Record<string, string> };
  zeroShortfall?: { signature: string; shortfall: string };
  evidence?: { label: string; window: string[] };
  v0?: { sizeBytes: number; lookupTable: string } | null;
}
interface Golden {
  summary: { samples: number; compared: number; exact: number; maxAbsDiff: string; cluster: string; ranAt: string };
}

const dir = resolve(import.meta.dirname, "..");
const read = <T>(f: string): T | null => (existsSync(resolve(dir, f)) ? (JSON.parse(readFileSync(resolve(dir, f), "utf8")) as T) : null);

const devnet = read<Run>("devnet-run.json");
const fork = read<Run>("fork-run.json");
const goldenFork = read<Golden>("golden-fork.json") ?? read<Golden>("golden-fork-devnet.json");
const goldenDevnet = read<Golden>("golden-devnet.json");
const hashes = read<{ predictBuild: { sha256: string; matchesDeployed: boolean; commit: string; tools: string } }>("build-hashes.json");

const explorer = (sig: string) => `[${sig.slice(0, 8)}…](https://explorer.solana.com/tx/${sig}?cluster=devnet)`;
const step = (r: Run | null, name: string) => r?.steps.find((s) => s.name === name) ?? null;
const checkoutStep = (r: Run | null) => step(r, "Main: checkout (covered)");
const NR = "not run";

function perIx(s: Step | null): string {
  if (!s) return NR;
  const label = (p: string) => (p.startsWith("Compute") ? "budget" : p.startsWith("Ed25519") ? "ed25519" : p.startsWith("EdTWA") ? "skyback.checkout" : p.slice(0, 6));
  return s.perInstruction.map((i) => `${label(i.program)} ${i.units ?? "native"}`).join(", ");
}

function sigCell(r: Run | null, sig: string | undefined, isFork: boolean): string {
  if (!r || !sig) return NR;
  return isFork ? `\`${sig.slice(0, 12)}…\` in \`proof/fork-run.json\`` : explorer(sig);
}

const co = { d: checkoutStep(devnet), f: checkoutStep(fork) };
const rows: [string, string, string][] = [
  ["Checkout transaction: instructions", co.d ? String(co.d.instructions) : NR, co.f ? String(co.f.instructions) : NR],
  ["Checkout transaction: serialized size, legacy / v0", co.d ? `${co.d.sizeBytes} B / ${devnet?.v0 ? devnet.v0.sizeBytes + " B" : NR}` : NR, co.f ? `${co.f.sizeBytes} B / ${fork?.v0 ? fork.v0.sizeBytes + " B" : NR}` : NR],
  ["Compute units: total", co.d?.computeUnits?.toLocaleString("en-US") ?? NR, co.f?.computeUnits?.toLocaleString("en-US") ?? NR],
  ["Compute units: per instruction", perIx(co.d), perIx(co.f)],
  ["Signatures on the checkout", co.d ? `${co.d.signatures} (customer)` : NR, co.f ? `${co.f.signatures} (customer)` : NR],
  ["Customer paid, shop received, cover bought, receipt written, in one signature", sigCell(devnet, devnet?.checkout?.signature, false), sigCell(fork, fork?.checkout?.signature, true)],
  ["Forced rollback: same four numbers, none moved", devnet?.rollback ? `${sigCell(devnet, devnet.rollback.signature, false)} \`${devnet.rollback.error}\`, unchanged: ${devnet.rollback.unchanged}` : NR, fork?.rollback ? `${sigCell(fork, fork.rollback.signature, true)} \`${fork.rollback.error}\`, unchanged: ${fork.rollback.unchanged}` : NR],
  ["Shortfall case: a sale that cost nothing in cover", sigCell(devnet, devnet?.zeroShortfall?.signature, false), sigCell(fork, fork?.zeroShortfall?.signature, true)],
  [
    "Resolve, claim, refund",
    devnet && step(devnet, "Main: pay_refund (first)") ? `${explorer(step(devnet, "Main: resolve (CPI resolve_market signed by PDA)")!.signature)}, ${explorer(step(devnet, "Main: claim_proceeds (CPI claim_winnings signed by PDA)")!.signature)}, ${explorer(step(devnet, "Main: pay_refund (first)")!.signature)}` : "see /stats and finished campaigns (live NWS windows, keeper)",
    fork && step(fork, "Main: pay_refund (first)") ? `signatures in \`proof/fork-run.json\` (${fork.evidence?.label ?? "historical replay"})` : NR,
  ],
  ["Quote engine equals program output exactly", goldenDevnet ? `${goldenDevnet.summary.exact} of ${goldenDevnet.summary.compared} compared states exact (max diff ${goldenDevnet.summary.maxAbsDiff})` : NR, goldenFork ? `${goldenFork.summary.exact} of ${goldenFork.summary.compared} compared states exact, ${goldenFork.summary.samples - goldenFork.summary.compared} not compared (max diff ${goldenFork.summary.maxAbsDiff}, ${goldenFork.summary.cluster})` : NR],
  ["PREDICT program build hash against the deployed hash", hashes ? (hashes.predictBuild.matchesDeployed ? `match: \`${hashes.predictBuild.sha256.slice(0, 16)}…\` from \`${hashes.predictBuild.commit.slice(0, 7)}\` (${hashes.predictBuild.tools})` : "not matched") : NR, hashes ? (hashes.predictBuild.matchesDeployed ? "match (same bytes on mainnet)" : "not matched") : NR],
];

const table = [
  "| Measured item | Devnet (public) | Fork of mainnet |",
  "|---|---|---|",
  ...rows.map((r) => `| ${r.join(" | ")} |`),
  "",
  "Fork results come from a Surfpool fork of mainnet. No mainnet transaction was sent.",
].join("\n");

const out = `<!-- proof:table:start -->\n${table}\n<!-- proof:table:end -->`;
process.stdout.write(out + "\n");

if (process.argv.includes("--write")) {
  const readme = resolve(dir, "../README.md");
  const text = readFileSync(readme, "utf8");
  const next = text.replace(/<!-- proof:table:start -->[\s\S]*<!-- proof:table:end -->/, out);
  writeFileSync(readme, next);
}
