import {
  ComputeBudgetProgram,
  PublicKey,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  TransactionInstruction,
  type AccountMeta,
} from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  PM_AMM_PROGRAM_ID,
  PROTOCOL_DAO,
  SKYBACK_PROGRAM_ID,
  TOKEN_METADATA_PROGRAM_ID,
} from "./constants.js";
import { ixDiscriminator, Writer } from "./borsh.js";
import { ata, lpPositionPda, type CampaignAddresses } from "./pda.js";

const w = (pubkey: PublicKey, isSigner = false): AccountMeta => ({ pubkey, isSigner, isWritable: true });
const r = (pubkey: PublicKey, isSigner = false): AccountMeta => ({ pubkey, isSigner, isWritable: false });

function ix(name: string, keys: AccountMeta[], args?: Writer): TransactionInstruction {
  const data = Buffer.concat([Buffer.from(ixDiscriminator(name)), args ? args.done() : Buffer.alloc(0)]);
  return new TransactionInstruction({ programId: SKYBACK_PROGRAM_ID, keys, data });
}

export interface CampaignConfig {
  nonce: bigint;
  termsHash: Uint8Array;
  refundBps: number;
  initialPriceBps: number;
  maxCostBps: number;
  salesOpen: bigint;
  salesClose: bigint;
  obsStart: bigint;
  obsEnd: bigint;
  reviewWindow: bigint;
  attestGrace: bigint;
  challengeSecs: bigint;
  maxLiability: bigint;
  maxSpendTotal: bigint;
  maxOrderLiability: bigint;
  issuer: PublicKey;
  attestor: PublicKey;
}

export function initCampaignIx(p: {
  merchant: PublicKey;
  addrs: CampaignAddresses;
  collateralMint: PublicKey;
  revenueAccount: PublicKey;
  config: CampaignConfig;
}) {
  const c = p.config;
  const args = new Writer()
    .u128(c.nonce)
    .bytes(c.termsHash)
    .u16(c.refundBps)
    .u16(c.initialPriceBps)
    .u16(c.maxCostBps)
    .i64(c.salesOpen)
    .i64(c.salesClose)
    .i64(c.obsStart)
    .i64(c.obsEnd)
    .i64(c.reviewWindow)
    .i64(c.attestGrace)
    .i64(c.challengeSecs)
    .u64(c.maxLiability)
    .u64(c.maxSpendTotal)
    .u64(c.maxOrderLiability)
    .pubkey(c.issuer)
    .pubkey(c.attestor);
  return ix(
    "init_campaign",
    [
      w(p.merchant, true),
      w(p.addrs.campaign),
      w(p.addrs.resolution),
      r(p.collateralMint),
      r(p.revenueAccount),
      r(SystemProgram.programId),
    ],
    args,
  );
}

export function createMarketIx(p: {
  merchant: PublicKey;
  addrs: CampaignAddresses;
  collateralMint: PublicKey;
  name: string;
  rentLamports: bigint;
}) {
  const a = p.addrs;
  return ix(
    "create_market",
    [
      w(p.merchant, true),
      w(a.campaign),
      w(a.authority),
      w(a.market),
      r(p.collateralMint),
      w(a.yesMint),
      w(a.noMint),
      w(a.vault),
      w(a.yesMetadata),
      w(a.noMetadata),
      w(a.treasuryCollateral),
      w(a.treasuryYes),
      w(a.treasuryNo),
      r(a.refundAuthority),
      w(a.refundVault),
      r(TOKEN_METADATA_PROGRAM_ID),
      r(PM_AMM_PROGRAM_ID),
      r(TOKEN_PROGRAM_ID),
      r(ASSOCIATED_TOKEN_PROGRAM_ID),
      r(SystemProgram.programId),
      r(SYSVAR_RENT_PUBKEY),
    ],
    new Writer().string(p.name).u64(p.rentLamports),
  );
}

/** pm-AMM `deposit_liquidity`, signed directly by the funder so the LP position is theirs. */
export function depositLiquidityIx(p: { funder: PublicKey; market: PublicKey; collateralMint: PublicKey; vault: PublicKey; amount: bigint }) {
  const data = new Writer().bytes(new Uint8Array([245, 99, 59, 25, 151, 71, 233, 249])).u64(p.amount).done();
  return new TransactionInstruction({
    programId: PM_AMM_PROGRAM_ID,
    keys: [
      w(p.funder, true),
      w(p.market),
      r(p.collateralMint),
      w(p.vault),
      w(ata(p.collateralMint, p.funder)),
      w(lpPositionPda(p.market, p.funder)),
      r(SystemProgram.programId),
      r(TOKEN_PROGRAM_ID),
    ],
    data,
  });
}

export function fundIx(p: {
  funder: PublicKey;
  funderAccount: PublicKey;
  campaign: PublicKey;
  destination: PublicKey;
  collateralMint: PublicKey;
  amount: bigint;
  refundVault?: boolean;
}) {
  return ix(
    p.refundVault ? "top_up_refunds" : "fund_treasury",
    [r(p.funder, true), w(p.funderAccount), w(p.campaign), w(p.destination), r(p.collateralMint), r(TOKEN_PROGRAM_ID)],
    new Writer().u64(p.amount),
  );
}

export function activateIx(p: { merchant: PublicKey; addrs: CampaignAddresses }) {
  return ix("activate", [r(p.merchant, true), w(p.addrs.campaign), r(p.addrs.market), r(p.addrs.treasuryCollateral)]);
}

export function merchantActionIx(name: "pause" | "resume", merchant: PublicKey, campaign: PublicKey) {
  return ix(name, [r(merchant, true), w(campaign)]);
}

export function setKeyIx(name: "set_issuer" | "set_attestor", merchant: PublicKey, campaign: PublicKey, key: PublicKey) {
  return ix(name, [r(merchant, true), w(campaign)], new Writer().pubkey(key));
}

export function setCapsIx(p: {
  merchant: PublicKey;
  campaign: PublicKey;
  maxLiability: bigint;
  maxSpendTotal: bigint;
  maxOrderLiability: bigint;
  maxCostBps: number;
}) {
  return ix(
    "set_caps",
    [r(p.merchant, true), w(p.campaign)],
    new Writer().u64(p.maxLiability).u64(p.maxSpendTotal).u64(p.maxOrderLiability).u16(p.maxCostBps),
  );
}

export function closeSalesIx(caller: PublicKey, campaign: PublicKey) {
  return ix("close_sales", [r(caller, true), w(campaign)]);
}

export interface CheckoutArgs {
  orderHash: Uint8Array;
  paid: bigint;
  eligible: bigint;
  input: bigint;
  expiry: bigint;
  maxSpend: bigint;
}

export function checkoutIx(p: {
  payer: PublicKey;
  addrs: CampaignAddresses;
  collateralMint: PublicKey;
  revenueAccount: PublicKey;
  receipt: PublicKey;
  args: CheckoutArgs;
  reference?: PublicKey;
}) {
  const a = p.addrs;
  const keys = [
    w(p.payer, true),
    w(ata(p.collateralMint, p.payer)),
    w(a.campaign),
    w(a.authority),
    w(p.receipt),
    w(p.revenueAccount),
    w(a.treasuryCollateral),
    w(a.treasuryYes),
    w(a.treasuryNo),
    w(a.market),
    r(p.collateralMint),
    w(a.yesMint),
    w(a.noMint),
    w(a.vault),
    w(ata(p.collateralMint, PROTOCOL_DAO)),
    r(PM_AMM_PROGRAM_ID),
    r(TOKEN_PROGRAM_ID),
    r(SystemProgram.programId),
    r(SYSVAR_INSTRUCTIONS_PUBKEY),
  ];
  if (p.reference) keys.push(r(p.reference));
  const args = new Writer()
    .bytes(p.args.orderHash)
    .u64(p.args.paid)
    .u64(p.args.eligible)
    .u64(p.args.input)
    .i64(p.args.expiry)
    .u64(p.args.maxSpend);
  return ix("checkout", keys, args);
}

export function checkoutStandardIx(p: {
  payer: PublicKey;
  campaign: PublicKey;
  collateralMint: PublicKey;
  revenueAccount: PublicKey;
  receipt: PublicKey;
  orderHash: Uint8Array;
  paid: bigint;
  expiry: bigint;
  reference?: PublicKey;
}) {
  const keys = [
    w(p.payer, true),
    w(ata(p.collateralMint, p.payer)),
    w(p.campaign),
    w(p.receipt),
    w(p.revenueAccount),
    r(p.collateralMint),
    r(TOKEN_PROGRAM_ID),
    r(SystemProgram.programId),
    r(SYSVAR_INSTRUCTIONS_PUBKEY),
  ];
  if (p.reference) keys.push(r(p.reference));
  return ix("checkout_standard", keys, new Writer().bytes(p.orderHash).u64(p.paid).i64(p.expiry));
}

export function ordinaryReturnIx(p: {
  merchant: PublicKey;
  merchantToken: PublicKey;
  campaign: PublicKey;
  receipt: PublicKey;
  payer: PublicKey;
  returnRecord: PublicKey;
  collateralMint: PublicKey;
  nonce: bigint;
  amount: bigint;
  eligibleReduction: bigint;
}) {
  return ix(
    "ordinary_return",
    [
      w(p.merchant, true),
      w(p.merchantToken),
      w(p.campaign),
      w(p.receipt),
      w(ata(p.collateralMint, p.payer)),
      w(p.returnRecord),
      r(p.collateralMint),
      r(TOKEN_PROGRAM_ID),
      r(SystemProgram.programId),
    ],
    new Writer().u128(p.nonce).u64(p.amount).u64(p.eligibleReduction),
  );
}

export function attestIx(p: { attestor: PublicKey; addrs: CampaignAddresses; evidenceHash: Uint8Array; side: "yes" | "no" }) {
  return ix(
    "attest_outcome",
    [r(p.attestor, true), r(p.addrs.campaign), w(p.addrs.resolution)],
    new Writer().bytes(p.evidenceHash).u8(p.side === "yes" ? 1 : 2),
  );
}

export function resolveIx(name: "resolve" | "resolve_default", caller: PublicKey, addrs: CampaignAddresses) {
  return ix(name, [
    r(caller, true),
    w(addrs.campaign),
    w(addrs.resolution),
    r(addrs.authority),
    w(addrs.market),
    r(PM_AMM_PROGRAM_ID),
  ]);
}

export function claimProceedsIx(caller: PublicKey, addrs: CampaignAddresses, collateralMint: PublicKey) {
  const a = addrs;
  return ix("claim_proceeds", [
    r(caller, true),
    w(a.campaign),
    w(a.authority),
    r(a.market),
    r(collateralMint),
    w(a.yesMint),
    w(a.noMint),
    w(a.vault),
    w(a.treasuryCollateral),
    w(a.treasuryYes),
    w(a.treasuryNo),
    w(a.refundVault),
    r(PM_AMM_PROGRAM_ID),
    r(TOKEN_PROGRAM_ID),
  ]);
}

export function payRefundIx(p: { caller: PublicKey; addrs: CampaignAddresses; receipt: PublicKey; payer: PublicKey; collateralMint: PublicKey }) {
  const a = p.addrs;
  return ix("pay_refund", [
    r(p.caller, true),
    w(a.campaign),
    w(p.receipt),
    r(a.refundAuthority),
    w(a.refundVault),
    w(ata(p.collateralMint, p.payer)),
    r(p.collateralMint),
    r(TOKEN_PROGRAM_ID),
  ]);
}

export function reconcileIx(merchant: PublicKey, campaign: PublicKey) {
  return ix("reconcile_and_close", [r(merchant, true), w(campaign)]);
}

export function withdrawSurplusIx(p: {
  merchant: PublicKey;
  addrs: CampaignAddresses;
  revenueAccount: PublicKey;
  collateralMint: PublicKey;
  amount: bigint;
  fromRefundVault: boolean;
}) {
  const a = p.addrs;
  return ix(
    "withdraw_surplus",
    [
      r(p.merchant, true),
      w(a.campaign),
      r(a.authority),
      r(a.refundAuthority),
      w(a.treasuryCollateral),
      w(a.refundVault),
      w(p.revenueAccount),
      r(p.collateralMint),
      r(TOKEN_PROGRAM_ID),
    ],
    new Writer().u64(p.amount).bool(p.fromRefundVault),
  );
}

export const computeLimitIx = (units: number) => ComputeBudgetProgram.setComputeUnitLimit({ units });
