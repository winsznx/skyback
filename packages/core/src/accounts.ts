import type { PublicKey } from "@solana/web3.js";
import { CAMPAIGN_STATES, type CampaignStateName } from "./constants.js";
import { accountDiscriminator, Reader } from "./borsh.js";

const eq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

function header(data: Uint8Array, name: string) {
  if (!eq(data.slice(0, 8), accountDiscriminator(name))) throw new Error(`not a ${name} account`);
  return new Reader(data).skip(8);
}

export interface CampaignAccount {
  version: number;
  bump: number;
  authBump: number;
  refundBump: number;
  state: CampaignStateName;
  outcome: "none" | "yes" | "no";
  resolvedBy: "none" | "attestation" | "default";
  claimed: boolean;
  merchant: PublicKey;
  nonce: bigint;
  revenueAccount: PublicKey;
  issuer: PublicKey;
  issuerGeneration: number;
  attestor: PublicKey;
  collateralMint: PublicKey;
  collateralDecimals: number;
  market: PublicKey;
  marketId: bigint;
  yesMint: PublicKey;
  noMint: PublicKey;
  vault: PublicKey;
  treasuryCollateral: PublicKey;
  treasuryYes: PublicKey;
  treasuryNo: PublicKey;
  refundVault: PublicKey;
  termsHash: Uint8Array;
  refundBps: number;
  initialPriceBps: number;
  maxCostBps: number;
  salesOpen: bigint;
  salesClose: bigint;
  obsStart: bigint;
  obsEnd: bigint;
  reviewWindow: bigint;
  endTs: bigint;
  attestBy: bigint;
  challengeSecs: bigint;
  marketCreatedAt: bigint;
  activatedAt: bigint;
  maxLiability: bigint;
  maxSpendTotal: bigint;
  maxOrderLiability: bigint;
  liabilityOpen: bigint;
  liabilityTotal: bigint;
  spendTotal: bigint;
  sharesBought: bigint;
  fundedTotal: bigint;
  receipts: bigint;
  standardReceipts: bigint;
  openReceipts: bigint;
  paidTotal: bigint;
  returnedTotal: bigint;
  claimedCollateral: bigint;
  refundTopups: bigint;
  refundsPaidCount: bigint;
  refundsPaidTotal: bigint;
  withdrawnTotal: bigint;
}

const OUTCOMES = ["none", "yes", "no"] as const;
const RESOLVED_BY = ["none", "attestation", "default"] as const;

export function decodeCampaign(data: Uint8Array): CampaignAccount {
  const r = header(data, "Campaign");
  return {
    version: r.u8(),
    bump: r.u8(),
    authBump: r.u8(),
    refundBump: r.u8(),
    state: CAMPAIGN_STATES[r.u8()] ?? "draft",
    outcome: OUTCOMES[r.u8()] ?? "none",
    resolvedBy: RESOLVED_BY[r.u8()] ?? "none",
    claimed: r.bool(),
    merchant: r.pubkey(),
    nonce: r.u128(),
    revenueAccount: r.pubkey(),
    issuer: r.pubkey(),
    issuerGeneration: r.u32(),
    attestor: r.pubkey(),
    collateralMint: r.pubkey(),
    collateralDecimals: r.u8(),
    market: r.pubkey(),
    marketId: r.u64(),
    yesMint: r.pubkey(),
    noMint: r.pubkey(),
    vault: r.pubkey(),
    treasuryCollateral: r.pubkey(),
    treasuryYes: r.pubkey(),
    treasuryNo: r.pubkey(),
    refundVault: r.pubkey(),
    termsHash: r.bytes(32),
    refundBps: r.u16(),
    initialPriceBps: r.u16(),
    maxCostBps: r.u16(),
    salesOpen: r.i64(),
    salesClose: r.i64(),
    obsStart: r.i64(),
    obsEnd: r.i64(),
    reviewWindow: r.i64(),
    endTs: r.i64(),
    attestBy: r.i64(),
    challengeSecs: r.i64(),
    marketCreatedAt: r.i64(),
    activatedAt: r.i64(),
    maxLiability: r.u64(),
    maxSpendTotal: r.u64(),
    maxOrderLiability: r.u64(),
    liabilityOpen: r.u64(),
    liabilityTotal: r.u64(),
    spendTotal: r.u64(),
    sharesBought: r.u64(),
    fundedTotal: r.u64(),
    receipts: r.u64(),
    standardReceipts: r.u64(),
    openReceipts: r.u64(),
    paidTotal: r.u64(),
    returnedTotal: r.u64(),
    claimedCollateral: r.u64(),
    refundTopups: r.u64(),
    refundsPaidCount: r.u64(),
    refundsPaidTotal: r.u64(),
    withdrawnTotal: r.u64(),
  };
}

export interface ReceiptAccount {
  campaign: PublicKey;
  orderHash: Uint8Array;
  payer: PublicKey;
  kind: "covered" | "standard";
  bump: number;
  refunded: boolean;
  paid: bigint;
  eligible: bigint;
  liability: bigint;
  remainingEligible: bigint;
  remainingLiability: bigint;
  shortfall: bigint;
  spend: bigint;
  sharesAdded: bigint;
  ordinaryReturned: bigint;
  conditionalPaid: bigint;
  returnCount: number;
  createdAt: bigint;
  slot: bigint;
}

export function decodeReceipt(data: Uint8Array): ReceiptAccount {
  const r = header(data, "Receipt");
  return {
    campaign: r.pubkey(),
    orderHash: r.bytes(32),
    payer: r.pubkey(),
    kind: r.u8() === 1 ? "standard" : "covered",
    bump: r.u8(),
    refunded: r.bool(),
    paid: r.u64(),
    eligible: r.u64(),
    liability: r.u64(),
    remainingEligible: r.u64(),
    remainingLiability: r.u64(),
    shortfall: r.u64(),
    spend: r.u64(),
    sharesAdded: r.u64(),
    ordinaryReturned: r.u64(),
    conditionalPaid: r.u64(),
    returnCount: r.u16(),
    createdAt: r.i64(),
    slot: r.u64(),
  };
}

export interface ResolutionAccount {
  campaign: PublicKey;
  evidenceHash: Uint8Array;
  attestedSide: "none" | "yes" | "no";
  attestations: number;
  finalSide: "none" | "yes" | "no";
  resolvedBy: "none" | "attestation" | "default";
  bump: number;
  attestedAt: bigint;
  challengeEnd: bigint;
  resolvedAt: bigint;
  resolver: PublicKey;
}

export function decodeResolution(data: Uint8Array): ResolutionAccount {
  const r = header(data, "ResolutionRecord");
  return {
    campaign: r.pubkey(),
    evidenceHash: r.bytes(32),
    attestedSide: OUTCOMES[r.u8()] ?? "none",
    attestations: r.u8(),
    finalSide: OUTCOMES[r.u8()] ?? "none",
    resolvedBy: RESOLVED_BY[r.u8()] ?? "none",
    bump: r.u8(),
    attestedAt: r.i64(),
    challengeEnd: r.i64(),
    resolvedAt: r.i64(),
    resolver: r.pubkey(),
  };
}

export interface ReturnAccount {
  receipt: PublicKey;
  nonce: bigint;
  amount: bigint;
  eligibleReduction: bigint;
  liabilityBefore: bigint;
  liabilityAfter: bigint;
  executedAt: bigint;
}

export function decodeReturn(data: Uint8Array): ReturnAccount {
  const r = header(data, "ReturnRecord");
  return {
    receipt: r.pubkey(),
    nonce: r.u128(),
    amount: r.u64(),
    eligibleReduction: r.u64(),
    liabilityBefore: r.u64(),
    liabilityAfter: r.u64(),
    executedAt: r.i64(),
  };
}

/** pm-AMM `Market` fields at fixed offsets (443 byte account). */
export interface PmMarket {
  authority: PublicKey;
  marketId: bigint;
  collateralMint: PublicKey;
  yesMint: PublicKey;
  noMint: PublicKey;
  vault: PublicKey;
  startTs: bigint;
  endTs: bigint;
  lZero: bigint;
  reserveYes: bigint;
  reserveNo: bigint;
  lastAccrualTs: bigint;
  totalLpShares: bigint;
  resolved: boolean;
  winningSide: number;
  name: string;
  initialPriceBps: number;
  unclaimedExcessYes: bigint;
  unclaimedExcessNo: bigint;
}

export function decodePmMarket(data: Uint8Array): PmMarket {
  const r = header(data, "Market");
  const authority = r.pubkey();
  const marketId = r.u64();
  const collateralMint = r.pubkey();
  const yesMint = r.pubkey();
  const noMint = r.pubkey();
  const vault = r.pubkey();
  const startTs = r.i64();
  const endTs = r.i64();
  const lZero = r.u128();
  const reserveYes = r.u128();
  const reserveNo = r.u128();
  const lastAccrualTs = r.i64();
  r.skip(16 + 16 + 8 + 8);
  const totalLpShares = r.u128();
  const resolved = r.bool();
  const winningSide = r.u8();
  r.skip(1);
  const nameBytes = r.bytes(64);
  const end = nameBytes.indexOf(0);
  const name = new TextDecoder().decode(end >= 0 ? nameBytes.slice(0, end) : nameBytes);
  const initialPriceBps = r.u16();
  r.skip(32);
  return {
    authority,
    marketId,
    collateralMint,
    yesMint,
    noMint,
    vault,
    startTs,
    endTs,
    lZero,
    reserveYes,
    reserveNo,
    lastAccrualTs,
    totalLpShares,
    resolved,
    winningSide,
    name,
    initialPriceBps,
    unclaimedExcessYes: r.u64(),
    unclaimedExcessNo: r.u64(),
  };
}
