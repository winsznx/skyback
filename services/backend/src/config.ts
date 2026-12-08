import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { Keypair, PublicKey } from "@solana/web3.js";
import { z } from "zod";
import { COLLATERAL_MINTS, PM_AMM_PROGRAM_ID, SKYBACK_PROGRAM_ID } from "@skyback/core";

function loadDotenv() {
  const path = process.env.SKYBACK_ENV_FILE ?? resolve(import.meta.dirname, "../../../.env");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!.replace(/^"(.*)"$/, "$1");
  }
}
loadDotenv();

const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

const schema = z.object({
  APP_URL: z.string().url().default("http://localhost:3000"),
  PORT: z.coerce.number().int().default(8790),
  SOLANA_CLUSTER: z.enum(["devnet", "localnet"]).default("devnet"),
  ALLOW_REAL_MONEY: z.enum(["false"]).default("false"),
  SOLANA_RPC_URL: z.string().url().default("https://api.devnet.solana.com"),
  SOLANA_RPC_FALLBACK_URL: z.string().url().optional(),
  // getProgramAccounts is not served by every provider tier (Alchemy free), so
  // full program scans can use a separate endpoint.
  SOLANA_SCAN_RPC_URL: z.string().url().default("https://api.devnet.solana.com"),
  DATABASE_URL: z.string().min(1),
  DATABASE_WORKER_URL: z.string().min(1).optional(),
  WEATHER_USER_AGENT: z.string().min(5),
  EVIDENCE_DIR: z.string().default(resolve(import.meta.dirname, "../../../.data/evidence")),
  RECEIPT_TOKEN_PEPPER: z.string().min(16),
  SESSION_SECRET: z.string().min(16),
  QUOTE_TTL_SECONDS: z.coerce.number().int().min(5).max(120).default(20),
  DEMO_ENABLED: z.enum(["true", "false"]).default("true"),
  WORKER_ENABLED: z.enum(["true", "false"]).default("true"),
  KEEPER_ENABLED: z.enum(["true", "false"]).default("true"),
  EMAIL_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().optional(),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  SUPPORT_CONTACT: z.string().optional(),
  OPERATOR_TOKEN: z.string().min(16).optional(),
  /** Comma-separated wallets used by the builder's own tests and recordings; counted as internal on /stats. */
  INTERNAL_TEST_WALLETS: z.string().optional(),
});

export const env = schema.parse(process.env);

function key(role: string): Keypair {
  const raw = process.env[`${role}_SECRET`];
  if (!raw) throw new Error(`${role}_SECRET is not set`);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw) as number[]));
}

export const keys = {
  issuer: key("ORDER_ISSUER"),
  attestor: key("ATTESTOR"),
  merchant: key("DEMO_MERCHANT"),
  funder: key("DEMO_FUNDER"),
  rollbackMerchant: key("ROLLBACK_MERCHANT"),
  keeper: key("KEEPER_FEE_PAYER"),
  judgePool: key("JUDGE_POOL"),
};

export const cluster = env.SOLANA_CLUSTER;
export const collateralMint: PublicKey = COLLATERAL_MINTS.devnet;
export const programId = SKYBACK_PROGRAM_ID;
export const pmAmmId = PM_AMM_PROGRAM_ID;
export const expectedGenesis = cluster === "devnet" ? DEVNET_GENESIS : null;

/**
 * Test wallets used by the builder and reviewers that hold no secret here:
 * the devnet proof run's customer and the 8 Dec 2026 review wallet.
 */
const INTERNAL_TEST_WALLETS = [
  "3ag1tjm6hmk8x9fYTZxtjNGms9ixNYXiMJVNbFAm3QaK",
  "BnQ4dVuZr93pYUwFc7XRgQC2zbo2qChWbz42djZ6Qw37",
];

/** Wallets the builder controls. Counted as internal on /stats. */
export const internalWallets = [
  ...Object.values(keys).map((k) => k.publicKey.toBase58()),
  ...INTERNAL_TEST_WALLETS,
  ...(env.INTERNAL_TEST_WALLETS ?? "").split(",").map((w) => w.trim()).filter((w) => w.length > 0),
];
