/**
 * Golden test: the WebAssembly quote engine against pm-AMM's actual swap output
 * on random market states. For each sample the fork's clock is moved to a
 * random point in the market's life, a random UsdcToYes swap is simulated by a
 * plain wallet (simulateTransaction returns the post-swap YES balance), and the
 * engine's prediction from the pre-swap account bytes is compared. A difference
 * above 0 base units is reported as a defect.
 *
 *   FORK_RPC_URL=http://127.0.0.1:8899 pnpm --filter @skyback/proof golden -- --samples 220
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAccount, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import * as sb from "@skyback/core";
import { keypair, loadEnv } from "./env.js";

const env = loadEnv();
const rpc = env.FORK_RPC_URL ?? "http://127.0.0.1:8899";
const connection = new Connection(rpc, "confirmed");
const samples = Number(process.argv[process.argv.indexOf("--samples") + 1] ?? 220) || 220;
const mintArg = process.argv.includes("--mainnet") ? sb.COLLATERAL_MINTS["mainnet-fork"] : sb.COLLATERAL_MINTS.devnet;
const U = 1_000_000n;

async function rpcCall<T>(method: string, params: unknown[]): Promise<T> {
  const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = (await r.json()) as { result?: T; error?: { message: string } };
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result as T;
}

async function clock(): Promise<bigint> {
  const i = await connection.getAccountInfo(new PublicKey("SysvarC1ock11111111111111111111111111111111"));
  return new DataView(i!.data.buffer, i!.data.byteOffset).getBigInt64(32, true);
}

function userSwapIx(p: { signer: PublicKey; market: sb.PmMarket; marketKey: PublicKey; creatorUsdc: PublicKey; amountIn: bigint }): TransactionInstruction {
  const data = Buffer.concat([Buffer.from([248, 198, 158, 145, 225, 117, 135, 200]), Buffer.from([0]), Buffer.alloc(16)]);
  data.writeBigUInt64LE(p.amountIn, 9);
  data.writeBigUInt64LE(0n, 17);
  const w = (k: PublicKey) => ({ pubkey: k, isSigner: false, isWritable: true });
  return new TransactionInstruction({
    programId: sb.PM_AMM_PROGRAM_ID,
    keys: [
      { pubkey: p.signer, isSigner: true, isWritable: true },
      w(p.marketKey),
      { pubkey: p.market.collateralMint, isSigner: false, isWritable: false },
      w(p.market.yesMint),
      w(p.market.noMint),
      w(p.market.vault),
      w(sb.ata(p.market.collateralMint, p.signer)),
      w(sb.ata(p.market.yesMint, p.signer)),
      w(sb.ata(p.market.noMint, p.signer)),
      w(sb.ata(p.market.collateralMint, sb.PROTOCOL_DAO)),
      w(p.creatorUsdc),
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data,
  });
}

async function send(ixs: TransactionInstruction[], signers: Keypair[]) {
  const tx = new Transaction().add(...ixs);
  const sig = await connection.sendTransaction(tx, signers, { preflightCommitment: "confirmed" });
  await connection.confirmTransaction(sig, "confirmed");
  return sig;
}

async function main() {
  const wasm = (await import("node:fs")).readFileSync(resolve(import.meta.dirname, "../../packages/core/wasm/skyback_quote.wasm"));
  const engine = await sb.QuoteEngine.load(wasm);
  const merchant = keypair(env, "DEMO_MERCHANT");
  const funder = keypair(env, "DEMO_FUNDER");
  const trader = Keypair.generate();
  for (const k of [merchant, funder, trader]) await rpcCall("requestAirdrop", [k.publicKey.toBase58(), 50 * LAMPORTS_PER_SOL]);
  await rpcCall("surfnet_setTokenAccount", [funder.publicKey.toBase58(), mintArg.toBase58(), { amount: Number(1_000_000n * U) }]);
  await rpcCall("surfnet_setTokenAccount", [trader.publicKey.toBase58(), mintArg.toBase58(), { amount: Number(1_000_000n * U) }]);

  // Markets with different seed prices and pool sizes, created by Skyback campaigns (PDA authority).
  const configs = [
    { price: 1000, seed: 200n * U },
    { price: 2000, seed: 1_000n * U },
    { price: 3500, seed: 5_000n * U },
    { price: 5000, seed: 800n * U },
    { price: 7500, seed: 3_000n * U },
    { price: 9000, seed: 400n * U },
  ];
  const now0 = await clock();
  const markets: { key: PublicKey; authorityUsdc: PublicKey; endTs: bigint; startTs: bigint }[] = [];
  for (const cfg of configs) {
    const nonce = BigInt("0x" + randomBytes(16).toString("hex"));
    const addrs = sb.campaignAddresses(merchant.publicKey, nonce, mintArg);
    const revenue = sb.ata(mintArg, merchant.publicKey);
    const salesClose = now0 + 86_400n;
    const config: sb.CampaignConfig = {
      nonce,
      termsHash: new Uint8Array(32),
      refundBps: 10_000,
      initialPriceBps: cfg.price,
      maxCostBps: 10_000,
      salesOpen: now0 - 60n,
      salesClose,
      obsStart: salesClose + 3600n,
      obsEnd: salesClose + 7200n,
      reviewWindow: 3600n,
      attestGrace: 7200n,
      challengeSecs: 60n,
      maxLiability: 1n << 50n,
      maxSpendTotal: 1n << 50n,
      maxOrderLiability: 1n << 50n,
      issuer: merchant.publicKey,
      attestor: merchant.publicKey,
    };
    await send([createAssociatedTokenAccountIdempotentInstruction(merchant.publicKey, revenue, merchant.publicKey, mintArg), sb.initCampaignIx({ merchant: merchant.publicKey, addrs, collateralMint: mintArg, revenueAccount: revenue, config })], [merchant]);
    await send(
      [
        sb.computeLimitIx(1_400_000),
        sb.createMarketIx({ merchant: merchant.publicKey, addrs, collateralMint: mintArg, name: `golden ${cfg.price}`, rentLamports: BigInt(0.06 * LAMPORTS_PER_SOL) }),
        sb.depositLiquidityIx({ funder: funder.publicKey, market: addrs.market, collateralMint: mintArg, vault: addrs.vault, amount: cfg.seed }),
      ],
      [merchant, funder],
    );
    const m = sb.decodePmMarket((await connection.getAccountInfo(addrs.market))!.data);
    await send(
      [
        createAssociatedTokenAccountIdempotentInstruction(trader.publicKey, sb.ata(m.yesMint, trader.publicKey), trader.publicKey, m.yesMint),
        createAssociatedTokenAccountIdempotentInstruction(trader.publicKey, sb.ata(m.noMint, trader.publicKey), trader.publicKey, m.noMint),
      ],
      [trader],
    );
    markets.push({ key: addrs.market, authorityUsdc: addrs.treasuryCollateral, endTs: m.endTs, startTs: m.startTs });
  }

  const results: { market: string; time: string; amountIn: string; predicted: string | null; actual: string | null; diff: string | null; simError: string | null }[] = [];
  let t = await clock();
  const horizon = markets.reduce((a, m) => (m.endTs < a ? m.endTs : a), markets[0]!.endTs) - 120n;
  for (let i = 0; i < samples; i++) {
    // advance the clock by a random step, never past the earliest market end
    const step = BigInt(Math.floor(Math.random() * Number((horizon - t) / BigInt(Math.max(1, samples - i)) * 2n)));
    t = t + step < horizon ? t + step : t;
    await rpcCall("surfnet_timeTravel", [{ absoluteTimestamp: Number(t) * 1000 }]);
    const now = await clock();
    const mk = markets[i % markets.length]!;
    const info = await connection.getAccountInfo(mk.key, "confirmed");
    const m = sb.decodePmMarket(info!.data);
    const amountIn = BigInt(1_000 + Math.floor(Math.random() * 400_000_000));
    const yesAta = sb.ata(m.yesMint, trader.publicKey);
    const before = (await getAccount(connection, yesAta, "confirmed")).amount;
    // The simulation runs at the bank's clock, which may tick after we read it; read it back from the simulation context.
    const msg = new TransactionMessage({
      payerKey: trader.publicKey,
      recentBlockhash: (await connection.getLatestBlockhash()).blockhash,
      instructions: [sb.computeLimitIx(1_400_000), userSwapIx({ signer: trader.publicKey, market: m, marketKey: mk.key, creatorUsdc: mk.authorityUsdc, amountIn })],
    }).compileToV0Message();
    const vtx = new VersionedTransaction(msg);
    const sim = await connection.simulateTransaction(vtx, {
      sigVerify: false,
      replaceRecentBlockhash: true,
      commitment: "confirmed",
      accounts: { encoding: "base64", addresses: [yesAta.toBase58(), "SysvarC1ock11111111111111111111111111111111"] },
    });
    let actual: bigint | null = null;
    let simNow = now;
    let simError: string | null = null;
    if (!sim.value.err && sim.value.accounts?.[0]) {
      const data = Buffer.from(sim.value.accounts[0].data[0] ?? "", "base64");
      actual = data.readBigUInt64LE(64) - before;
      const clk = sim.value.accounts[1];
      if (clk) simNow = Buffer.from(clk.data[0] ?? "", "base64").readBigInt64LE(32);
    } else {
      simError = `${JSON.stringify(sim.value.err)} ${(sim.value.logs ?? []).filter((l) => l.includes("Error") || l.includes("failed")).slice(-2).join(" | ")}`;
    }
    engine.setMarket(m);
    const predicted = engine.swapOutput(simNow, amountIn);
    results.push({
      market: mk.key.toBase58(),
      time: simNow.toString(),
      amountIn: amountIn.toString(),
      predicted: predicted?.toString() ?? null,
      actual: actual?.toString() ?? null,
      diff: predicted !== null && actual !== null ? (predicted - actual).toString() : null,
      simError,
    });
  }
  const compared = results.filter((r) => r.diff !== null);
  const exact = compared.filter((r) => r.diff === "0").length;
  const maxAbs = compared.reduce((a, r) => (BigInt(r.diff!) < 0n ? -BigInt(r.diff!) : BigInt(r.diff!)) > a ? (BigInt(r.diff!) < 0n ? -BigInt(r.diff!) : BigInt(r.diff!)) : a, 0n);
  const summary = { cluster: process.argv.includes("--mainnet") ? "fork of mainnet" : "fork of devnet", samples: results.length, compared: compared.length, exact, maxAbsDiff: maxAbs.toString(), notCompared: results.length - compared.length, ranAt: new Date().toISOString() };
  writeFileSync(resolve(import.meta.dirname, `../golden-${process.argv.includes("--mainnet") ? "fork" : "fork-devnet"}.json`), JSON.stringify({ summary, results }, null, 2));
  process.stdout.write(`${JSON.stringify(summary)}\n`);
  void SystemProgram;
}

main().catch((e: unknown) => {
  process.stderr.write(`${e instanceof Error ? e.stack : String(e)}\n`);
  process.exit(1);
});
