// Display helpers. Money arrives as decimal strings of 6-decimal base units; it is never
// converted to a float. `null` renders as the word "Unknown".

const SCALE = 1_000_000n;

export function money(units: string | bigint | null | undefined, decimals = 2): string {
  if (units === null || units === undefined || units === "") return "Unknown";
  let v: bigint;
  try {
    v = typeof units === "bigint" ? units : BigInt(units);
  } catch {
    return "Unknown";
  }
  const neg = v < 0n;
  const a = neg ? -v : v;
  const whole = (a / SCALE).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = (a % SCALE).toString().padStart(6, "0").slice(0, decimals);
  return `${neg ? "-" : ""}${whole}${decimals ? "." + frac : ""}`;
}

export function signedMoney(units: string | bigint | null | undefined): string {
  if (units === null || units === undefined) return "Unknown";
  const v = typeof units === "bigint" ? units : BigInt(units);
  return `${v > 0n ? "+" : v < 0n ? "-" : ""}${money(v < 0n ? -v : v)}`;
}

export function parseMoney(text: string): bigint | null {
  const t = text.trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,6})?$/.test(t)) return null;
  const [w, f = ""] = t.split(".");
  return BigInt(w!) * SCALE + BigInt(f.padEnd(6, "0"));
}

export function celsius(milli: string | bigint): string {
  const m = typeof milli === "bigint" ? milli : BigInt(milli);
  const neg = m < 0n;
  const v = neg ? -m : m;
  const frac = v % 1000n;
  const f = frac === 0n ? "" : "." + frac.toString().padStart(3, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${v / 1000n}${f}°C`;
}

/** Threshold for display: "26°C (79°F)". Fahrenheit is rounded to a whole degree; terms and chain values stay in milli-°C. */
export function thresholdText(milli: string | bigint): string {
  const m = typeof milli === "bigint" ? milli : BigInt(milli);
  const f = Math.round((Number(m) / 1000) * 9 / 5 + 32);
  return `${celsius(m)} (${f}°F)`;
}

export function headline(comparator: "ANY_AT_OR_ABOVE" | "ANY_AT_OR_BELOW", thresholdMilliC: string): string {
  const c = thresholdText(thresholdMilliC);
  return comparator === "ANY_AT_OR_ABOVE" ? `Free if it hits ${c}.` : `Free if it drops to ${c}.`;
}

/** "hits 35°C" / "drops to 0°C" for sentences. */
export function conditionPhrase(comparator: "ANY_AT_OR_ABOVE" | "ANY_AT_OR_BELOW", thresholdMilliC: string): string {
  const c = thresholdText(thresholdMilliC);
  return comparator === "ANY_AT_OR_ABOVE" ? `hits ${c}` : `drops to ${c}`;
}

export function shortAddr(a: string | null | undefined, n = 4): string {
  if (!a) return "Unknown";
  return a.length <= n * 2 + 1 ? a : `${a.slice(0, n)}…${a.slice(-n)}`;
}

export function bpsPercent(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return "Unknown";
  const whole = Math.floor(bps / 100);
  const frac = bps % 100;
  return frac === 0 ? `${whole}%` : `${whole}.${String(frac).padStart(2, "0").replace(/0$/, "")}%`;
}

export const explorerTx = (sig: string, cluster: "devnet" | "fork") =>
  cluster === "devnet" ? `https://explorer.solana.com/tx/${sig}?cluster=devnet` : null;
export const explorerAddr = (addr: string, cluster: "devnet" | "fork") =>
  cluster === "devnet" ? `https://explorer.solana.com/address/${addr}?cluster=devnet` : null;

export function currencyLabel(cluster: "devnet" | "fork"): string {
  return cluster === "devnet" ? "mUSDC" : "USDC";
}
