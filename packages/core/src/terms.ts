import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";

/**
 * Canonical campaign terms. Every value is a string; the hash is SHA-256 over
 * a length-prefixed encoding in this exact field order (docs: "Program
 * reference > Terms hash"). Changing order or adding a field changes the
 * version.
 */
export interface CampaignTerms {
  version: "skyback/terms/v1";
  cluster: string;
  merchantName: string;
  itemLabel: string;
  stationId: string;
  stationName: string;
  timezone: string;
  metric: "air_temperature";
  comparator: "ANY_AT_OR_ABOVE" | "ANY_AT_OR_BELOW";
  thresholdMilliC: string;
  obsStart: string;
  obsEnd: string;
  maxGapSecs: string;
  minReadings: string;
  qcPolicy: string;
  refundBps: string;
  salesOpen: string;
  salesClose: string;
  reviewWindowSecs: string;
  attestGraceSecs: string;
  challengeSecs: string;
  collateralMint: string;
  initialPriceBps: string;
  maxCostBps: string;
  maxLiability: string;
  maxSpendTotal: string;
  maxOrderLiability: string;
  unresolvedRemedy: "RESOLVE_YES_AFTER_ATTEST_BY";
}

export const TERMS_FIELDS: (keyof CampaignTerms)[] = [
  "version",
  "cluster",
  "merchantName",
  "itemLabel",
  "stationId",
  "stationName",
  "timezone",
  "metric",
  "comparator",
  "thresholdMilliC",
  "obsStart",
  "obsEnd",
  "maxGapSecs",
  "minReadings",
  "qcPolicy",
  "refundBps",
  "salesOpen",
  "salesClose",
  "reviewWindowSecs",
  "attestGraceSecs",
  "challengeSecs",
  "collateralMint",
  "initialPriceBps",
  "maxCostBps",
  "maxLiability",
  "maxSpendTotal",
  "maxOrderLiability",
  "unresolvedRemedy",
];

const enc = new TextEncoder();

export function canonicalTermsBytes(t: CampaignTerms): Uint8Array {
  const out: number[] = [];
  const push = (b: Uint8Array, lenBytes: 2 | 4) => {
    const len = b.length;
    if (lenBytes === 2) out.push(len & 0xff, (len >> 8) & 0xff);
    else out.push(len & 0xff, (len >> 8) & 0xff, (len >> 16) & 0xff, (len >>> 24) & 0xff);
    for (const x of b) out.push(x);
  };
  for (const k of TERMS_FIELDS) {
    const v = t[k];
    if (typeof v !== "string") throw new Error(`terms field ${k} must be a string`);
    push(enc.encode(k), 2);
    push(enc.encode(v.normalize("NFC")), 4);
  }
  return new Uint8Array(out);
}

export const termsHash = (t: CampaignTerms) => sha256(canonicalTermsBytes(t));
export const termsHashHex = (t: CampaignTerms) => bytesToHex(termsHash(t));

/** "Free if it hits 35°C." / "Free if it drops to 0°C." */
export function headlineFor(t: Pick<CampaignTerms, "comparator" | "thresholdMilliC">): string {
  const c = formatCelsius(BigInt(t.thresholdMilliC));
  return t.comparator === "ANY_AT_OR_ABOVE" ? `Free if it hits ${c}.` : `Free if it drops to ${c}.`;
}

export function formatCelsius(milli: bigint): string {
  const neg = milli < 0n;
  const v = neg ? -milli : milli;
  const whole = v / 1000n;
  const frac = v % 1000n;
  const fracStr = frac === 0n ? "" : "." + frac.toString().padStart(3, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${fracStr}°C`;
}
