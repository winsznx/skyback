import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

// Measured numbers come only from the proof files written by `pnpm fork:run` and
// `pnpm devnet:run`. Anything without a file says "not run".

interface Step {
  name: string;
  signature: string;
  ok: boolean;
  error: string | null;
  computeUnits: number | null;
  sizeBytes: number;
  instructions: number;
  signatures: number;
  perInstruction: { index: number; program: string; units: number | null }[];
}

export interface ProofRun {
  file: string;
  cluster: string;
  label: string;
  startedAt: string;
  steps: Step[];
  checkout?: { signature: string; quotedCost: string | null; actualSpend: string; shortfall: string; sharesAdded: string };
  rollback?: { signature: string; error: string | null; unchanged: boolean };
  zeroShortfall?: { signature: string; shortfall: string };
}

function candidates(): string[] {
  const roots = [process.env.PROOF_DIR, resolve(process.cwd(), "../../proof"), resolve(process.cwd(), "proof"), resolve(process.cwd(), "public/proof")].filter(Boolean) as string[];
  return roots;
}

export function loadRun(name: "fork-run.json" | "devnet-run.json" | "fork-devnet-run.json"): ProofRun | null {
  for (const root of candidates()) {
    const p = resolve(root, name);
    if (existsSync(p)) {
      try {
        const d = JSON.parse(readFileSync(p, "utf8")) as Omit<ProofRun, "file">;
        if (!Array.isArray(d.steps)) return null;
        return { ...d, file: name };
      } catch {
        return null;
      }
    }
  }
  return null;
}

export interface MeasuredRow {
  label: string;
  devnet: string;
  fork: string;
}

function checkoutStep(run: ProofRun | null): Step | null {
  return run?.steps.find((s) => s.ok && /checkout \(covered\)$/.test(s.name)) ?? null;
}

export function measuredTable(): { rows: MeasuredRow[]; devnet: ProofRun | null; fork: ProofRun | null } {
  const devnet = loadRun("devnet-run.json");
  const fork = loadRun("fork-run.json");
  const cell = (run: ProofRun | null, f: (s: Step, r: ProofRun) => string) => {
    const s = checkoutStep(run);
    return run && s ? f(s, run) : "not run";
  };
  const rows: MeasuredRow[] = [
    { label: "Checkout instructions", devnet: cell(devnet, (s) => String(s.instructions)), fork: cell(fork, (s) => String(s.instructions)) },
    { label: "Checkout size (legacy)", devnet: cell(devnet, (s) => `${s.sizeBytes} bytes`), fork: cell(fork, (s) => `${s.sizeBytes} bytes`) },
    { label: "Compute units, total", devnet: cell(devnet, (s) => (s.computeUnits ?? 0).toLocaleString("en-US")), fork: cell(fork, (s) => (s.computeUnits ?? 0).toLocaleString("en-US")) },
    { label: "Signatures on the checkout", devnet: cell(devnet, (s) => String(s.signatures)), fork: cell(fork, (s) => String(s.signatures)) },
    { label: "Pay, cover, receipt in one signature", devnet: cell(devnet, (s) => s.signature), fork: cell(fork, (s) => s.signature) },
    { label: "Forced rollback", devnet: devnet?.rollback ? `${devnet.rollback.error ?? "failed"}: ${devnet.rollback.signature}` : "not run", fork: fork?.rollback ? `${fork.rollback.error ?? "failed"}: ${fork.rollback.signature}` : "not run" },
    { label: "Sale that cost nothing in cover", devnet: devnet?.zeroShortfall?.signature ?? "not run", fork: fork?.zeroShortfall?.signature ?? "not run" },
    { label: "Quote equals spend", devnet: devnet?.checkout ? `${devnet.checkout.quotedCost} vs ${devnet.checkout.actualSpend}` : "not run", fork: fork?.checkout ? `${fork.checkout.quotedCost} vs ${fork.checkout.actualSpend}` : "not run" },
  ];
  return { rows, devnet, fork };
}
