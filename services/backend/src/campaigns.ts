import { randomBytes } from "node:crypto";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import { bytesToHex } from "@noble/hashes/utils";
import bs58 from "bs58";
import * as sb from "@skyback/core";
import { collateralMint, keys } from "./config.js";
import { connection } from "./chain.js";
import { q, q1 } from "./db.js";

export interface DraftInput {
  orgId: string | null;
  merchant: PublicKey;
  funder: PublicKey;
  merchantName: string;
  itemLabel: string;
  stationId: string;
  stationName: string;
  timezone: string;
  comparator: "ANY_AT_OR_ABOVE" | "ANY_AT_OR_BELOW";
  thresholdMilliC: bigint;
  obsStart: bigint;
  obsEnd: bigint;
  salesOpen: bigint;
  salesClose: bigint;
  reviewWindow: bigint;
  attestGrace: bigint;
  challengeSecs: bigint;
  refundBps: number;
  initialPriceBps: number;
  maxCostBps: number;
  maxLiability: bigint;
  maxSpendTotal: bigint;
  maxOrderLiability: bigint;
  paid: bigint;
  eligible: bigint;
  seedAmount: bigint;
  fundAmount: bigint;
  demoRole: string | null;
  maxGapSecs?: number;
  minReadings?: number;
}

export function buildTerms(d: DraftInput): sb.CampaignTerms {
  return {
    version: "skyback/terms/v1",
    cluster: "devnet",
    merchantName: d.merchantName,
    itemLabel: d.itemLabel,
    stationId: d.stationId,
    stationName: d.stationName,
    timezone: d.timezone,
    metric: "air_temperature",
    comparator: d.comparator,
    thresholdMilliC: d.thresholdMilliC.toString(),
    obsStart: d.obsStart.toString(),
    obsEnd: d.obsEnd.toString(),
    maxGapSecs: String(d.maxGapSecs ?? 5400),
    minReadings: String(d.minReadings ?? 2),
    qcPolicy: "accept V,S,C,Z,G; reject others and nulls",
    refundBps: String(d.refundBps),
    salesOpen: d.salesOpen.toString(),
    salesClose: d.salesClose.toString(),
    reviewWindowSecs: d.reviewWindow.toString(),
    attestGraceSecs: d.attestGrace.toString(),
    challengeSecs: d.challengeSecs.toString(),
    collateralMint: collateralMint.toBase58(),
    initialPriceBps: String(d.initialPriceBps),
    maxCostBps: String(d.maxCostBps),
    maxLiability: d.maxLiability.toString(),
    maxSpendTotal: d.maxSpendTotal.toString(),
    maxOrderLiability: d.maxOrderLiability.toString(),
    unresolvedRemedy: "RESOLVE_YES_AFTER_ATTEST_BY",
  };
}

/** Stores a draft with its canonical terms and a checkout link. Nothing on chain yet. */
export async function saveDraft(d: DraftInput): Promise<{ id: string; address: string; nonce: bigint; terms: sb.CampaignTerms; termsHash: string; linkId: string }> {
  const nonce = BigInt("0x" + randomBytes(16).toString("hex"));
  const addrs = sb.campaignAddresses(d.merchant, nonce, collateralMint);
  const terms = buildTerms(d);
  const termsHash = sb.termsHashHex(terms);
  const row = await q1<{ id: string }>(
    `insert into campaigns (org_id, cluster, nonce, address, merchant, terms, terms_hash, demo_role, checkout_paid, checkout_eligible, seed_amount, fund_amount, funder, state, market, authority)
     values ($1,'devnet',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'draft',$13,$14) returning id`,
    [d.orgId, nonce.toString(), addrs.campaign.toBase58(), d.merchant.toBase58(), terms, termsHash, d.demoRole, d.paid.toString(), d.eligible.toString(), d.seedAmount.toString(), d.fundAmount.toString(), d.funder.toBase58(), addrs.market.toBase58(), addrs.authority.toBase58()],
  );
  const linkId = bs58.encode(randomBytes(12));
  await q("insert into checkout_links (id, org_id, campaign_id, item_label, paid, eligible) values ($1,$2,$3,$4,$5,$6)", [linkId, d.orgId, row!.id, d.itemLabel, d.paid.toString(), d.eligible.toString()]);
  return { id: row!.id, address: addrs.campaign.toBase58(), nonce, terms, termsHash, linkId };
}

interface StoredCampaign {
  id: string;
  nonce: string;
  merchant: string;
  terms: sb.CampaignTerms;
  terms_hash: string;
  seed_amount: string;
  fund_amount: string;
  funder: string;
}

export async function loadStored(id: string): Promise<StoredCampaign> {
  const r = await q1<StoredCampaign>("select id, nonce, merchant, terms, terms_hash, seed_amount, fund_amount, funder from campaigns where id = $1", [id]);
  if (!r) throw new Error("campaign not found");
  return r;
}

export function configOf(s: StoredCampaign): sb.CampaignConfig {
  const t = s.terms;
  return {
    nonce: BigInt(s.nonce),
    termsHash: Buffer.from(s.terms_hash, "hex"),
    refundBps: Number(t.refundBps),
    initialPriceBps: Number(t.initialPriceBps),
    maxCostBps: Number(t.maxCostBps),
    salesOpen: BigInt(t.salesOpen),
    salesClose: BigInt(t.salesClose),
    obsStart: BigInt(t.obsStart),
    obsEnd: BigInt(t.obsEnd),
    reviewWindow: BigInt(t.reviewWindowSecs),
    attestGrace: BigInt(t.attestGraceSecs),
    challengeSecs: BigInt(t.challengeSecs),
    maxLiability: BigInt(t.maxLiability),
    maxSpendTotal: BigInt(t.maxSpendTotal),
    maxOrderLiability: BigInt(t.maxOrderLiability),
    issuer: keys.issuer.publicKey,
    attestor: keys.attestor.publicKey,
  };
}

/** Transaction 1: the merchant's revenue account (if missing) and init_campaign. */
export function initIxs(s: StoredCampaign): TransactionInstruction[] {
  const merchant = new PublicKey(s.merchant);
  const addrs = sb.campaignAddresses(merchant, BigInt(s.nonce), collateralMint);
  const revenueAccount = sb.ata(collateralMint, merchant);
  return [
    createAssociatedTokenAccountIdempotentInstruction(merchant, revenueAccount, merchant, collateralMint),
    sb.initCampaignIx({ merchant, addrs, collateralMint, revenueAccount, config: configOf(s) }),
  ];
}

/** Transaction 2: create_market (CPI, campaign PDA as authority) + the funder's pm-AMM deposit. */
export function createAndSeedIxs(s: StoredCampaign): TransactionInstruction[] {
  const merchant = new PublicKey(s.merchant);
  const funder = new PublicKey(s.funder);
  const addrs = sb.campaignAddresses(merchant, BigInt(s.nonce), collateralMint);
  return [
    sb.computeLimitIx(1_400_000),
    sb.createMarketIx({ merchant, addrs, collateralMint, name: `Skyback ${addrs.campaign.toBase58().slice(0, 8)}`, rentLamports: BigInt(0.06 * LAMPORTS_PER_SOL) }),
    sb.depositLiquidityIx({ funder, market: addrs.market, collateralMint, vault: addrs.vault, amount: BigInt(s.seed_amount) }),
  ];
}

/** Transaction 3 (within 120 s of transaction 2): fund the treasury and activate. */
export function fundAndActivateIxs(s: StoredCampaign): TransactionInstruction[] {
  const merchant = new PublicKey(s.merchant);
  const funder = new PublicKey(s.funder);
  const addrs = sb.campaignAddresses(merchant, BigInt(s.nonce), collateralMint);
  return [
    sb.computeLimitIx(1_000_000),
    sb.fundIx({ funder, funderAccount: sb.ata(collateralMint, funder), campaign: addrs.campaign, destination: addrs.treasuryCollateral, collateralMint, amount: BigInt(s.fund_amount) }),
    sb.activateIx({ merchant, addrs }),
  ];
}

export async function sendWithKeys(ixs: TransactionInstruction[], signers: Keypair[], skipPreflight = false): Promise<string> {
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: signers[0]!.publicKey, blockhash, lastValidBlockHeight }).add(...ixs);
  tx.sign(...signers);
  let sig: string;
  try {
    sig = await connection.sendRawTransaction(tx.serialize(), { skipPreflight, preflightCommitment: "confirmed", maxRetries: 5 });
  } catch (e) {
    const logs = (e as { logs?: string[] }).logs ?? [];
    const name = sb.parseSkybackError(null, logs);
    throw new Error(`${name ?? (e instanceof Error ? e.message.split("\n")[0] : String(e))} ${logs.slice(-4).join(" | ")}`);
  }
  const res = await sb.confirmSignature(connection, sig, lastValidBlockHeight);
  if (res.err) throw new Error(`transaction ${sig} failed: ${JSON.stringify(res.err)}`);
  return sig;
}

/** Runs both setup transactions with server keys (demo merchant and demo funder). */
export async function launchWithServerKeys(id: string, merchant: Keypair, funder: Keypair): Promise<{ init: string; create: string; activate: string }> {
  const s = await loadStored(id);
  const signers = merchant.publicKey.equals(funder.publicKey) ? [merchant] : [merchant, funder];
  const init = await sendWithKeys(initIxs(s), [merchant]);
  const create = await sendWithKeys(createAndSeedIxs(s), signers);
  await q("update campaigns set state = 'market_ready' where id = $1", [id]);
  const activate = await sendWithKeys(fundAndActivateIxs(s), signers);
  await q("update campaigns set state = 'active', activated_at = now() where id = $1", [id]);
  await q("insert into audit_events (actor, action, target, detail) values ('keeper', 'campaign_launched', $1, $2)", [id, { init, create, activate }]);
  return { init, create, activate };
}

export { bytesToHex };
