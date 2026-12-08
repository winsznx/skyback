import { describe, expect, it } from "vitest";
import { PublicKey } from "@solana/web3.js";
import { computeByInstruction } from "./send.js";

const BUDGET = new PublicKey("ComputeBudget111111111111111111111111111111");
const ED25519 = new PublicKey("Ed25519SigVerify111111111111111111111111111");
const SKYBACK = new PublicKey("EdTWA5e7CWoNJ7ZnrVeQJUjgbZTJZ9Z1DVynZEJGP1dW");
const AMM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");

describe("computeByInstruction", () => {
  it("attributes units to the right top-level instruction when a precompile writes no logs", () => {
    const logs = [
      `Program ${BUDGET.toBase58()} invoke [1]`,
      `Program ${BUDGET.toBase58()} success`,
      `Program ${SKYBACK.toBase58()} invoke [1]`,
      `Program ${AMM.toBase58()} invoke [2]`,
      `Program ${AMM.toBase58()} consumed 500000 of 1300000 compute units`,
      `Program ${AMM.toBase58()} success`,
      `Program ${SKYBACK.toBase58()} consumed 671828 of 1399850 compute units`,
      `Program ${SKYBACK.toBase58()} success`,
    ];
    const out = computeByInstruction(logs, [BUDGET, ED25519, SKYBACK]);
    expect(out.map((o) => o.units)).toEqual([null, null, 671828]);
  });
});
