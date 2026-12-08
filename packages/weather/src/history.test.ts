import { describe, expect, it } from "vitest";
import { oddsFromHighs, thresholdForOdds, toMilliC } from "./index.js";

const base = { station: "KPHX", ghcnId: "USW00023183", halfWindowDays: 7 };
const highs = [
  { date: "2020-12-16", tmaxMilliC: 27_000n },
  { date: "2020-12-10", tmaxMilliC: 20_000n },
  { date: "2020-11-01", tmaxMilliC: 35_000n }, // outside the window
  { date: "2021-12-20", tmaxMilliC: 26_000n },
  { date: "2021-12-31", tmaxMilliC: 15_000n }, // outside (15 days)
  { date: "2022-01-02", tmaxMilliC: 30_000n }, // 3 days from 30 Dec, across new year
];

describe("oddsFromHighs", () => {
  it("counts only days within the window of the target date", () => {
    const o = oddsFromHighs(highs, { ...base, targetDate: "2026-12-16", comparator: "ANY_AT_OR_ABOVE", thresholdMilliC: 26_000n });
    expect(o.days).toBe(3);
    expect(o.hits).toBe(2);
    expect(o.oddsBps).toBe(6667);
    expect(o.firstYear).toBe(2020);
    expect(o.lastYear).toBe(2021);
  });

  it("wraps the window across the new year", () => {
    const o = oddsFromHighs(highs, { ...base, targetDate: "2026-12-30", comparator: "ANY_AT_OR_ABOVE", thresholdMilliC: 29_000n });
    expect(o.days).toBe(2);
    expect(o.hits).toBe(1);
  });

  it("supports at-or-below rules", () => {
    const o = oddsFromHighs(highs, { ...base, targetDate: "2026-12-16", comparator: "ANY_AT_OR_BELOW", thresholdMilliC: 20_000n });
    expect(o.hits).toBe(1);
  });
});

describe("thresholdForOdds", () => {
  it("returns the lowest whole degree at or under the target odds", () => {
    const r = thresholdForOdds(highs, { ...base, targetDate: "2026-12-16" }, 3400);
    expect(r.thresholdMilliC).toBe(27_000n);
    expect(r.odds.hits).toBe(1);
  });
});

describe("toMilliC", () => {
  it("rounds float noise to milli-degrees", () => {
    expect(toMilliC(22.799999)).toBe(22_800n);
    expect(toMilliC(-0.0005)).toBe(-1n);
  });
});
