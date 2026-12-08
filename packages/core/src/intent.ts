import { Ed25519Program, type PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { sha256 } from "@noble/hashes/sha256";
import { SKYBACK_PROGRAM_ID } from "./constants.js";
import { Writer } from "./borsh.js";

const enc = new TextEncoder();
export const ORDER_DOMAIN = "skyback/order/2026-12";
export const STANDARD_DOMAIN = "skyback/order-standard/2026-12";

export interface CoveredIntent {
  campaign: PublicKey;
  orderHash: Uint8Array;
  payer: PublicKey;
  paid: bigint;
  eligible: bigint;
  termsHash: Uint8Array;
  expiry: bigint;
  issuerGeneration: number;
  maxSpend: bigint;
}

export function coveredDigest(i: CoveredIntent): Uint8Array {
  const w = new Writer()
    .bytes(enc.encode(ORDER_DOMAIN))
    .pubkey(SKYBACK_PROGRAM_ID)
    .pubkey(i.campaign)
    .bytes(i.orderHash)
    .pubkey(i.payer)
    .u64(i.paid)
    .u64(i.eligible)
    .bytes(i.termsHash)
    .i64(i.expiry)
    .u32(i.issuerGeneration)
    .u64(i.maxSpend);
  return sha256(w.done());
}

export interface StandardIntent {
  campaign: PublicKey;
  orderHash: Uint8Array;
  payer: PublicKey;
  paid: bigint;
  termsHash: Uint8Array;
  expiry: bigint;
  issuerGeneration: number;
}

export function standardDigest(i: StandardIntent): Uint8Array {
  const w = new Writer()
    .bytes(enc.encode(STANDARD_DOMAIN))
    .pubkey(SKYBACK_PROGRAM_ID)
    .pubkey(i.campaign)
    .bytes(i.orderHash)
    .pubkey(i.payer)
    .u64(i.paid)
    .bytes(i.termsHash)
    .i64(i.expiry)
    .u32(i.issuerGeneration);
  return sha256(w.done());
}

/** Ed25519 verify instruction carrying only the 32 byte digest. */
export function issuerVerifyIx(issuer: PublicKey, digest: Uint8Array, signature: Uint8Array): TransactionInstruction {
  return Ed25519Program.createInstructionWithPublicKey({
    publicKey: issuer.toBytes(),
    message: digest,
    signature,
  });
}
