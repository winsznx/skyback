import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { env } from "./config.js";

export const receiptTokenHash = (token: string) => bytesToHex(sha256(new TextEncoder().encode(`${env.RECEIPT_TOKEN_PEPPER}:${token}`)));
export const secretHash = (token: string) => bytesToHex(sha256(new TextEncoder().encode(`${env.SESSION_SECRET}:${token}`)));
