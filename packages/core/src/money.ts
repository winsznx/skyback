import { DECIMALS } from "./constants.js";

const SCALE = 10n ** BigInt(DECIMALS);

/** "40.00" style display with two decimals, truncating extra base units. */
export function formatAmount(units: bigint, decimals = 2): string {
  const neg = units < 0n;
  const v = neg ? -units : units;
  const whole = v / SCALE;
  const frac = (v % SCALE).toString().padStart(DECIMALS, "0").slice(0, decimals);
  const wholeStr = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${wholeStr}${decimals > 0 ? "." + frac : ""}`;
}

/** Parses "40", "40.5", "40.123456" into base units. Rejects anything else. */
export function parseAmount(text: string): bigint {
  const t = text.trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,6})?$/.test(t)) throw new Error(`invalid amount: ${text}`);
  const [w, f = ""] = t.split(".");
  return BigInt(w!) * SCALE + BigInt(f.padEnd(DECIMALS, "0"));
}

export const liabilityOf = (eligible: bigint, refundBps: number) => (eligible * BigInt(refundBps)) / 10_000n;
