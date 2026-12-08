import {
  Transaction,
  type Connection,
  type Keypair,
  type PublicKey,
  type TransactionInstruction,
  type TransactionError,
} from "@solana/web3.js";
import { parseSkybackError, type SkybackErrorName } from "./errors.js";

export interface InstructionUsage {
  index: number;
  program: string;
  units: number | null;
}

export interface SendResult {
  signature: string;
  ok: boolean;
  err: TransactionError | null;
  errorName: SkybackErrorName | null;
  slot: number;
  computeUnits: number | null;
  perInstruction: InstructionUsage[];
  sizeBytes: number;
  instructionCount: number;
  signatureCount: number;
  logs: string[];
  fee: number;
}

/** Splits a transaction's logs into compute units per top-level instruction. */
export function computeByInstruction(logs: string[], programs: PublicKey[]): InstructionUsage[] {
  const out: InstructionUsage[] = programs.map((p, index) => ({ index, program: p.toBase58(), units: null }));
  // Precompiles (Ed25519, secp256k1) write no invoke line, so each top-level
  // invoke is matched to the next instruction with the same program id.
  let depth = 0;
  let cursor = 0;
  let current = -1;
  for (const line of logs) {
    const inv = line.match(/^Program (\w+) invoke \[(\d+)\]$/);
    if (inv) {
      depth = Number(inv[2]);
      if (depth === 1) {
        current = -1;
        for (let i = cursor; i < out.length; i++) {
          if (out[i]!.program === inv[1]) {
            current = i;
            cursor = i + 1;
            break;
          }
        }
      }
      continue;
    }
    const used = line.match(/^Program (\w+) consumed (\d+) of \d+ compute units$/);
    if (used && depth === 1 && current >= 0) out[current]!.units = Number(used[2]);
    if (/^Program \w+ (success|failed)/.test(line)) depth = Math.max(0, depth - 1);
  }
  return out;
}

/**
 * Confirms over HTTP instead of `signatureSubscribe`, which some RPC providers
 * (Alchemy devnet among them) do not serve over websockets.
 */
export async function confirmSignature(
  connection: Connection,
  signature: string,
  lastValidBlockHeight?: number,
): Promise<{ err: TransactionError | null }> {
  const deadline = Date.now() + 90_000;
  for (;;) {
    const { value } = await connection.getSignatureStatuses([signature]);
    const status = value[0];
    if (status?.err) return { err: status.err };
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return { err: null };
    const expired = lastValidBlockHeight !== undefined
      ? (await connection.getBlockHeight("confirmed")) > lastValidBlockHeight
      : Date.now() > deadline;
    if (expired) throw new Error(`transaction ${signature} expired before confirmation`);
    await new Promise((r) => setTimeout(r, 800));
  }
}

export async function sendAndMeasure(
  connection: Connection,
  instructions: TransactionInstruction[],
  signers: Keypair[],
  opts: { skipPreflight?: boolean; feePayer?: Keypair } = {},
): Promise<SendResult> {
  const feePayer = opts.feePayer ?? signers[0]!;
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: feePayer.publicKey, blockhash, lastValidBlockHeight }).add(...instructions);
  tx.sign(...signers);
  const raw = tx.serialize();
  let signature: string;
  try {
    signature = await connection.sendRawTransaction(raw, {
      skipPreflight: opts.skipPreflight ?? false,
      preflightCommitment: "confirmed",
      maxRetries: 5,
    });
  } catch (e) {
    const logs = (e as { logs?: string[] }).logs ?? [];
    throw new Error(`${e instanceof Error ? e.message.split("\n")[0] : String(e)}\n${logs.join("\n")}`);
  }
  await confirmSignature(connection, signature, lastValidBlockHeight);
  let meta = null;
  let slot = 0;
  for (let i = 0; i < 20 && !meta; i++) {
    const t = await connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (t) {
      meta = t.meta;
      slot = t.slot;
    } else await new Promise((r) => setTimeout(r, 500));
  }
  const logs = meta?.logMessages ?? [];
  const err = meta?.err ?? null;
  return {
    signature,
    ok: meta !== null && err === null,
    err,
    errorName: parseSkybackError(err, logs),
    slot,
    computeUnits: meta?.computeUnitsConsumed ?? null,
    perInstruction: computeByInstruction(logs, instructions.map((i) => i.programId)),
    sizeBytes: raw.length,
    instructionCount: instructions.length,
    signatureCount: tx.signatures.length,
    logs,
    fee: meta?.fee ?? 0,
  };
}
