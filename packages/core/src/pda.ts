import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { sha256 } from "@noble/hashes/sha256";
import { PM_AMM_PROGRAM_ID, SKYBACK_PROGRAM_ID, TOKEN_METADATA_PROGRAM_ID } from "./constants.js";

const enc = new TextEncoder();

function u128le(n: bigint): Uint8Array {
  const b = new Uint8Array(16);
  let v = n;
  for (let i = 0; i < 16; i++) {
    b[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return b;
}
function u64le(n: bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, true);
  return b;
}

const find = (seeds: Uint8Array[], program = SKYBACK_PROGRAM_ID) =>
  PublicKey.findProgramAddressSync(seeds, program)[0];

export const campaignPda = (merchant: PublicKey, nonce: bigint) =>
  find([enc.encode("campaign"), merchant.toBytes(), u128le(nonce)]);
export const authorityPda = (campaign: PublicKey) => find([enc.encode("auth"), campaign.toBytes()]);
export const refundAuthorityPda = (campaign: PublicKey) => find([enc.encode("refund"), campaign.toBytes()]);
export const receiptPda = (campaign: PublicKey, orderHash: Uint8Array) =>
  find([enc.encode("receipt"), campaign.toBytes(), orderHash]);
export const returnPda = (receipt: PublicKey, nonce: bigint) =>
  find([enc.encode("return"), receipt.toBytes(), u128le(nonce)]);
export const resolutionPda = (campaign: PublicKey) => find([enc.encode("resolution"), campaign.toBytes()]);

export function marketIdFor(campaign: PublicKey): bigint {
  const h = sha256(new Uint8Array([...enc.encode("skyback/market"), ...campaign.toBytes()]));
  return new DataView(h.buffer, h.byteOffset, 8).getBigUint64(0, true);
}

export const marketPda = (marketId: bigint) => find([enc.encode("market"), u64le(marketId)], PM_AMM_PROGRAM_ID);
export const yesMintPda = (market: PublicKey) => find([enc.encode("yes_mint"), market.toBytes()], PM_AMM_PROGRAM_ID);
export const noMintPda = (market: PublicKey) => find([enc.encode("no_mint"), market.toBytes()], PM_AMM_PROGRAM_ID);
export const vaultPda = (market: PublicKey) => find([enc.encode("vault"), market.toBytes()], PM_AMM_PROGRAM_ID);
export const lpPositionPda = (market: PublicKey, owner: PublicKey) =>
  find([enc.encode("lp"), market.toBytes(), owner.toBytes()], PM_AMM_PROGRAM_ID);
export const metadataPda = (mint: PublicKey) =>
  find([enc.encode("metadata"), TOKEN_METADATA_PROGRAM_ID.toBytes(), mint.toBytes()], TOKEN_METADATA_PROGRAM_ID);

export const ata = (mint: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true);

/** Every address a campaign uses, derived from its merchant, nonce and mint. */
export function campaignAddresses(merchant: PublicKey, nonce: bigint, collateralMint: PublicKey) {
  const campaign = campaignPda(merchant, nonce);
  const authority = authorityPda(campaign);
  const refundAuthority = refundAuthorityPda(campaign);
  const marketId = marketIdFor(campaign);
  const market = marketPda(marketId);
  const yesMint = yesMintPda(market);
  const noMint = noMintPda(market);
  return {
    campaign,
    authority,
    refundAuthority,
    resolution: resolutionPda(campaign),
    marketId,
    market,
    yesMint,
    noMint,
    vault: vaultPda(market),
    yesMetadata: metadataPda(yesMint),
    noMetadata: metadataPda(noMint),
    treasuryCollateral: ata(collateralMint, authority),
    treasuryYes: ata(yesMint, authority),
    treasuryNo: ata(noMint, authority),
    refundVault: ata(collateralMint, refundAuthority),
  };
}
export type CampaignAddresses = ReturnType<typeof campaignAddresses>;
