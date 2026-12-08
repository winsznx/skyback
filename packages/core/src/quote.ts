import type { PmMarket } from "./accounts.js";

/** The fixed-point quote engine compiled to WebAssembly (crates/skyback-quote). */
interface QuoteExports {
  memory: WebAssembly.Memory;
  sq_set_market(endTs: bigint, l0Lo: bigint, l0Hi: bigint, xLo: bigint, xHi: bigint, yLo: bigint, yHi: bigint, lastAccrual: bigint, sLo: bigint, sHi: bigint, resolved: number): void;
  sq_set_solvency(enabled: number, yesSupply: bigint, noSupply: bigint, vault: bigint, exYes: bigint, exNo: bigint): void;
  sq_seed(deposit: bigint, priceBps: number, createdAt: bigint, depositedAt: bigint, endTs: bigint): number;
  sq_swap_output(now: bigint, amountIn: bigint): bigint;
  sq_quote_input(now: bigint, shortfall: bigint, driftSecs: bigint): bigint;
  sq_treasury_cost(amountIn: bigint): bigint;
  sq_capacity(now: bigint, ceilingBps: bigint, floor: bigint, upper: bigint): bigint;
  sq_price_micros(now: bigint): bigint;
}

const NONE = 0xffff_ffff_ffff_ffffn;
const MASK = (1n << 64n) - 1n;
const u = (v: bigint): bigint => BigInt.asUintN(64, v);
const lo = (v: bigint) => v & MASK;
const hi = (v: bigint) => v >> 64n;

export interface SolvencyInput {
  yesSupply: bigint;
  noSupply: bigint;
  vault: bigint;
}

export class QuoteEngine {
  private constructor(private x: QuoteExports) {}

  static async load(bytes: BufferSource): Promise<QuoteEngine> {
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new QuoteEngine(instance.exports as unknown as QuoteExports);
  }

  setMarket(m: PmMarket, solvency?: SolvencyInput): this {
    this.x.sq_set_market(m.endTs, lo(m.lZero), hi(m.lZero), lo(m.reserveYes), hi(m.reserveYes), lo(m.reserveNo), hi(m.reserveNo), m.lastAccrualTs, lo(m.totalLpShares), hi(m.totalLpShares), m.resolved ? 1 : 0);
    if (solvency) {
      this.x.sq_set_solvency(1, solvency.yesSupply, solvency.noSupply, solvency.vault, m.unclaimedExcessYes, m.unclaimedExcessNo);
    } else {
      this.x.sq_set_solvency(0, 0n, 0n, 0n, 0n, 0n);
    }
    return this;
  }

  /** A pool that does not exist yet: `deposit` at `priceBps`, seeded `depositedAt`. */
  seed(deposit: bigint, priceBps: number, createdAt: bigint, depositedAt: bigint, endTs: bigint): this {
    if (this.x.sq_seed(deposit, priceBps, createdAt, depositedAt, endTs) !== 0) throw new Error("invalid seed settings");
    return this;
  }

  private opt(v: bigint): bigint | null {
    const n = u(v);
    return n === NONE ? null : n;
  }

  swapOutput(now: bigint, amountIn: bigint): bigint | null {
    return this.opt(this.x.sq_swap_output(now, amountIn));
  }

  /** Padded input a checkout should send to buy `shortfall`, or null if no swap can. */
  quoteInput(now: bigint, shortfall: bigint, driftSecs = 30n): bigint | null {
    if (shortfall === 0n) return 0n;
    return this.opt(this.x.sq_quote_input(now, shortfall, driftSecs));
  }

  treasuryCost(amountIn: bigint): bigint {
    return u(this.x.sq_treasury_cost(amountIn));
  }

  /** Treasury cost of covering `shortfall` at `now`, or null. */
  coverCost(now: bigint, shortfall: bigint): bigint | null {
    const input = this.quoteInput(now, shortfall, 0n);
    return input === null ? null : this.treasuryCost(input);
  }

  capacity(now: bigint, ceilingBps: number, floor = 1_000_000n, upper = 100_000_000_000n): bigint {
    return u(this.x.sq_capacity(now, BigInt(ceilingBps), floor, upper));
  }

  priceMicros(now: bigint): bigint | null {
    return this.opt(this.x.sq_price_micros(now));
  }
}
