/**
 * Tops up the builder's devnet wallets before `devnet:run`: SOL from the
 * upgrade authority, mUSDC from PREDICT's faucet (skipped with --no-faucet),
 * then moves the merchant and rollback wallets' mUSDC to the funder, which seeds
 * and funds the demo pools. Keys stay in memory.
 */
import { Connection, LAMPORTS_PER_SOL, SystemProgram, type PublicKey } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAccount } from "@solana/spl-token";
import * as sb from "@skyback/core";
import { keypair, loadEnv } from "./env.js";

const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";
const SOL_TARGETS: Record<string, number> = {
  DEMO_MERCHANT: 1.6,
  DEMO_FUNDER: 1.3,
  ROLLBACK_MERCHANT: 1.3,
  KEEPER_FEE_PAYER: 1.2,
  ATTESTOR: 1.1,
  JUDGE_POOL: 1.6,
};
const FAUCET_ROLES = ["DEMO_FUNDER", "DEMO_MERCHANT", "JUDGE_POOL", "ROLLBACK_MERCHANT"];
const CONSOLIDATE_TO_FUNDER = ["DEMO_MERCHANT", "ROLLBACK_MERCHANT"];
const MERCHANT_KEEP = 200_000_000n;

const env = loadEnv();
const connection = new Connection(env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com", "confirmed");
const mint = sb.COLLATERAL_MINTS.devnet;
const payer = keypair(env, "UPGRADE_AUTHORITY");

async function tokenBalance(owner: PublicKey): Promise<bigint> {
  try {
    return (await getAccount(connection, sb.ata(mint, owner), "confirmed")).amount;
  } catch {
    return 0n;
  }
}

async function topUpSol(): Promise<void> {
  for (const [role, target] of Object.entries(SOL_TARGETS)) {
    const who = keypair(env, role).publicKey;
    const have = await connection.getBalance(who, "confirmed");
    const want = Math.round(target * LAMPORTS_PER_SOL);
    if (have >= want) continue;
    const res = await sb.sendAndMeasure(connection, [SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: who, lamports: want - have })], [payer]);
    console.log(`sol ${role} -> ${target} ${res.ok ? res.signature.slice(0, 12) : "FAILED " + res.errorName}`);
  }
}

async function requestFaucet(): Promise<void> {
  for (const role of FAUCET_ROLES) {
    const who = keypair(env, role).publicKey;
    try {
      const res = await fetch(FAUCET_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: who.toBase58() }) });
      const body = (await res.json().catch(() => ({}))) as { signature?: string; error?: string };
      console.log(`faucet ${role} ${res.status} ${body.signature?.slice(0, 12) ?? body.error ?? ""}`);
    } catch (e) {
      console.log(`faucet ${role} unreachable: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

async function consolidate(): Promise<void> {
  const funder = keypair(env, "DEMO_FUNDER").publicKey;
  for (const role of CONSOLIDATE_TO_FUNDER) {
    const from = keypair(env, role);
    const bal = await tokenBalance(from.publicKey);
    const keep = role === "DEMO_MERCHANT" ? MERCHANT_KEEP : 0n;
    if (bal <= keep) continue;
    const res = await sb.sendAndMeasure(connection, [
      createAssociatedTokenAccountIdempotentInstruction(from.publicKey, sb.ata(mint, funder), funder, mint),
      createTransferCheckedInstruction(sb.ata(mint, from.publicKey), mint, sb.ata(mint, funder), from.publicKey, bal - keep, 6),
    ], [from]);
    console.log(`move ${role} -> funder ${res.ok ? res.signature.slice(0, 12) : "FAILED " + res.errorName}`);
  }
}

async function main(): Promise<void> {
  await topUpSol();
  if (!process.argv.includes("--no-faucet")) {
    await requestFaucet();
    await new Promise((r) => setTimeout(r, 15_000));
  }
  await consolidate();
  for (const role of Object.keys(SOL_TARGETS)) {
    const who = keypair(env, role).publicKey;
    const sol = (await connection.getBalance(who, "confirmed")) / LAMPORTS_PER_SOL;
    console.log(`${role.padEnd(18)} ${sol.toFixed(3)} SOL  ${(Number(await tokenBalance(who)) / 1e6).toFixed(2)} mUSDC`);
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
