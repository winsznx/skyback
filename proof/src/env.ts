import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { Keypair } from "@solana/web3.js";

/** Loads ../.env without printing anything. Secrets stay in process memory. */
export function loadEnv(): Record<string, string> {
  const path = resolve(import.meta.dirname, "../../.env");
  const out: Record<string, string> = { ...process.env } as Record<string, string>;
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && out[m[1]!] === undefined) out[m[1]!] = m[2]!.replace(/^"(.*)"$/, "$1");
  }
  return out;
}

export function keypair(env: Record<string, string>, role: string): Keypair {
  const raw = env[`${role}_SECRET`];
  if (!raw) throw new Error(`${role}_SECRET missing from .env`);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw) as number[]));
}
