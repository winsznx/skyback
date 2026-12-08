/**
 * End-to-end proof run. The same script runs against the Surfpool fork of
 * mainnet (`--cluster mainnet-fork`), a Surfpool fork of devnet
 * (`--cluster localnet`) and public devnet (`--cluster devnet`). It writes
 * proof/<cluster>-run.json with every signature and measurement.
 *
 * Steps: campaign + market + seed + fund + activate; a covered checkout; an
 * ordinary return; a checkout that needs no cover (shortfall 0); a standard
 * checkout; a forced rollback on a campaign whose pool is too small; then the
 * weather evidence, attestation, resolution, claim and refunds.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAccount, getMint } from "@solana/spl-token";
import { ed25519 } from "@noble/curves/ed25519";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import * as sb from "@skyback/core";
import { buildEvidence, fetchObservations, type WeatherRule } from "@skyback/weather";
import { keypair, loadEnv } from "./env.js";

type ClusterArg = "mainnet-fork" | "localnet" | "devnet";
const cluster = (process.argv[process.argv.indexOf("--cluster") + 1] ?? "localnet") as ClusterArg;
const env = loadEnv();
const isFork = cluster !== "devnet";
const rpc = isFork ? env.FORK_RPC_URL ?? "http://127.0.0.1:8899" : env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
const connection = new Connection(rpc, "confirmed");
const mint = cluster === "mainnet-fork" ? sb.COLLATERAL_MINTS["mainnet-fork"] : sb.COLLATERAL_MINTS.devnet;
const ccy = sb.CURRENCY_LABEL[cluster === "mainnet-fork" ? "mainnet-fork" : "devnet"];

const merchant = keypair(env, "DEMO_MERCHANT");
const funder = keypair(env, "DEMO_FUNDER");
const rollbackMerchant = keypair(env, "ROLLBACK_MERCHANT");
const issuer = keypair(env, "ORDER_ISSUER");
const attestor = keypair(env, "ATTESTOR");
const keeper = keypair(env, "KEEPER_FEE_PAYER");

const record: Record<string, unknown> = {
  cluster: cluster === "devnet" ? "devnet" : `fork (${cluster === "mainnet-fork" ? "Surfpool fork of mainnet" : "Surfpool fork of devnet"})`,
  label: isFork ? "fork results: not mainnet transactions" : "devnet",
  startedAt: new Date().toISOString(),
  rpc: isFork ? "local Surfpool" : "devnet",
  programs: { skyback: sb.SKYBACK_PROGRAM_ID.toBase58(), pmAmm: sb.PM_AMM_PROGRAM_ID.toBase58() },
  collateralMint: mint.toBase58(),
  steps: [] as unknown[],
};
const steps = record.steps as Record<string, unknown>[];

function log(msg: string) {
  process.stdout.write(`${new Date().toISOString().slice(11, 19)} ${msg}\n`);
}

async function rpcCall<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const j = (await res.json()) as { result?: T; error?: { message: string } };
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result as T;
}

async function chainNow(): Promise<bigint> {
  const slot = await connection.getSlot("confirmed");
  const t = await connection.getBlockTime(slot).catch(() => null);
  if (t) return BigInt(t);
  const info = await connection.getAccountInfo(new PublicKey("SysvarC1ock11111111111111111111111111111111"));
  return info ? new DataView(info.data.buffer, info.data.byteOffset).getBigInt64(32, true) : BigInt(Math.floor(Date.now() / 1000));
}

async function clockUnix(): Promise<bigint> {
  const info = await connection.getAccountInfo(new PublicKey("SysvarC1ock11111111111111111111111111111111"));
  if (!info) throw new Error("no clock");
  return new DataView(info.data.buffer, info.data.byteOffset).getBigInt64(32, true);
}

async function travelTo(unix: bigint) {
  if (!isFork) throw new Error("time travel only on a fork");
  await rpcCall("surfnet_timeTravel", [{ absoluteTimestamp: Number(unix) * 1000 }]);
  for (let i = 0; i < 20; i++) {
    const now = await clockUnix();
    if (now >= unix) return now;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`clock did not reach ${unix}`);
}

async function giveTokens(owner: PublicKey, amount: bigint) {
  await rpcCall("surfnet_setTokenAccount", [owner.toBase58(), mint.toBase58(), { amount: Number(amount) }]);
}

async function tokenBalance(address: PublicKey): Promise<bigint> {
  try {
    return (await getAccount(connection, address, "confirmed")).amount;
  } catch {
    return 0n;
  }
}

async function step(name: string, ixs: Parameters<typeof sb.sendAndMeasure>[1], signers: Keypair[], opts: { skipPreflight?: boolean; expectFail?: boolean } = {}) {
  const res = await sb.sendAndMeasure(connection, ixs, signers, opts);
  const entry = {
    name,
    signature: res.signature,
    ok: res.ok,
    error: res.errorName ?? (res.err ? JSON.stringify(res.err) : null),
    slot: res.slot,
    computeUnits: res.computeUnits,
    perInstruction: res.perInstruction,
    sizeBytes: res.sizeBytes,
    instructions: res.instructionCount,
    signatures: res.signatureCount,
    fee: res.fee,
  };
  steps.push(entry);
  log(`${res.ok ? "ok  " : "FAIL"} ${name} ${res.signature.slice(0, 12)} cu=${res.computeUnits} size=${res.sizeBytes}${entry.error ? " err=" + entry.error : ""}`);
  if (!res.ok && !opts.expectFail) {
    for (const l of res.logs.slice(-25)) log(`     ${l}`);
    throw new Error(`${name} failed`);
  }
  return { res, entry };
}

function placeholderTerms(p: {
  merchantName: string;
  stationId: string;
  stationName: string;
  thresholdMilliC: bigint;
  obsStart: bigint;
  obsEnd: bigint;
  salesOpen: bigint;
  salesClose: bigint;
  cfg: Omit<sb.CampaignConfig, "termsHash" | "nonce" | "issuer" | "attestor">;
}): sb.CampaignTerms {
  return {
    version: "skyback/terms/v1",
    cluster: cluster === "devnet" ? "devnet" : "mainnet-fork",
    merchantName: p.merchantName,
    itemLabel: "Demo item",
    stationId: p.stationId,
    stationName: p.stationName,
    timezone: "America/Phoenix",
    metric: "air_temperature",
    comparator: "ANY_AT_OR_ABOVE",
    thresholdMilliC: p.thresholdMilliC.toString(),
    obsStart: p.obsStart.toString(),
    obsEnd: p.obsEnd.toString(),
    maxGapSecs: "5400",
    minReadings: "1",
    qcPolicy: "accept V,S,C,Z,G; reject others and nulls",
    refundBps: String(p.cfg.refundBps),
    salesOpen: p.salesOpen.toString(),
    salesClose: p.salesClose.toString(),
    reviewWindowSecs: p.cfg.reviewWindow.toString(),
    attestGraceSecs: p.cfg.attestGrace.toString(),
    challengeSecs: p.cfg.challengeSecs.toString(),
    collateralMint: mint.toBase58(),
    initialPriceBps: String(p.cfg.initialPriceBps),
    maxCostBps: String(p.cfg.maxCostBps),
    maxLiability: p.cfg.maxLiability.toString(),
    maxSpendTotal: p.cfg.maxSpendTotal.toString(),
    maxOrderLiability: p.cfg.maxOrderLiability.toString(),
    unresolvedRemedy: "RESOLVE_YES_AFTER_ATTEST_BY",
  };
}

const U = 1_000_000n;

async function setupCampaign(label: string, owner: Keypair, seed: bigint, fund: bigint, layout: { now: bigint; salesSecs: bigint; obsSecs: bigint }, thresholdMilliC = 35_000n) {
  const nonce = BigInt("0x" + randomBytes(16).toString("hex"));
  const addrs = sb.campaignAddresses(owner.publicKey, nonce, mint);
  const revenueAccount = sb.ata(mint, owner.publicKey);
  const salesOpen = layout.now - 60n;
  const salesClose = layout.now + layout.salesSecs;
  const obsStart = salesClose + 3600n;
  const obsEnd = obsStart + layout.obsSecs;
  const cfgBase = {
    refundBps: 10_000,
    initialPriceBps: 2000,
    maxCostBps: 4500,
    salesOpen,
    salesClose,
    obsStart,
    obsEnd,
    reviewWindow: 3600n,
    attestGrace: 7200n,
    challengeSecs: 120n,
    maxLiability: 10_000n * U,
    maxSpendTotal: 5_000n * U,
    maxOrderLiability: 500n * U,
  };
  const terms = placeholderTerms({
    merchantName: label,
    stationId: "KPHX",
    stationName: "Phoenix Sky Harbor International Airport",
    thresholdMilliC,
    obsStart,
    obsEnd,
    salesOpen,
    salesClose,
    cfg: cfgBase,
  });
  const config: sb.CampaignConfig = { ...cfgBase, nonce, termsHash: sb.termsHash(terms), issuer: issuer.publicKey, attestor: attestor.publicKey };

  await step(`${label}: init_campaign`, [
    createAssociatedTokenAccountIdempotentInstruction(owner.publicKey, revenueAccount, owner.publicKey, mint),
    sb.initCampaignIx({ merchant: owner.publicKey, addrs, collateralMint: mint, revenueAccount, config }),
  ], [owner]);

  await step(`${label}: create_market + deposit_liquidity`, [
    sb.computeLimitIx(1_400_000),
    sb.createMarketIx({ merchant: owner.publicKey, addrs, collateralMint: mint, name: `Skyback ${addrs.campaign.toBase58().slice(0, 8)}`, rentLamports: BigInt(0.06 * LAMPORTS_PER_SOL) }),
    sb.depositLiquidityIx({ funder: funder.publicKey, market: addrs.market, collateralMint: mint, vault: addrs.vault, amount: seed }),
  ], [owner, funder]);

  await step(`${label}: fund_treasury + activate`, [
    sb.computeLimitIx(1_400_000),
    sb.fundIx({ funder: funder.publicKey, funderAccount: sb.ata(mint, funder.publicKey), campaign: addrs.campaign, destination: addrs.treasuryCollateral, collateralMint: mint, amount: fund }),
    sb.activateIx({ merchant: owner.publicKey, addrs }),
  ], [owner, funder]);

  return { addrs, revenueAccount, config, terms, obsStart, obsEnd };
}

async function readMarket(market: PublicKey) {
  const info = await connection.getAccountInfo(market, "confirmed");
  if (!info) throw new Error("market missing");
  return sb.decodePmMarket(info.data);
}

async function readCampaign(campaign: PublicKey) {
  const info = await connection.getAccountInfo(campaign, "confirmed");
  if (!info) throw new Error("campaign missing");
  return sb.decodeCampaign(info.data);
}

async function buildCheckout(engine: sb.QuoteEngine, c: Awaited<ReturnType<typeof setupCampaign>>, customer: Keypair, paid: bigint, eligible: bigint) {
  const camp = await readCampaign(c.addrs.campaign);
  const market = await readMarket(c.addrs.market);
  const yes = await tokenBalance(c.addrs.treasuryYes);
  const liability = sb.liabilityOf(eligible, camp.refundBps);
  const shortfall = camp.liabilityOpen + liability > yes ? camp.liabilityOpen + liability - yes : 0n;
  const now = await clockUnix();
  const yesMint = await getMint(connection, c.addrs.yesMint, "confirmed");
  const noMint = await getMint(connection, c.addrs.noMint, "confirmed");
  const vault = await tokenBalance(c.addrs.vault);
  engine.setMarket(market, { yesSupply: yesMint.supply, noSupply: noMint.supply, vault });
  const input = shortfall === 0n ? 0n : engine.quoteInput(now, shortfall, 30n);
  const quoteInput = input ?? sb.parseAmount("1000000");
  const maxSpend = (eligible * BigInt(camp.maxCostBps)) / 10_000n;
  const orderHash = randomBytes(32);
  const expiry = now + 300n;
  const digest = sb.coveredDigest({ campaign: c.addrs.campaign, orderHash, payer: customer.publicKey, paid, eligible, termsHash: camp.termsHash, expiry, issuerGeneration: camp.issuerGeneration, maxSpend });
  const signature = ed25519.sign(digest, issuer.secretKey.slice(0, 32));
  const receipt = sb.receiptPda(c.addrs.campaign, orderHash);
  const ixs = [
    sb.computeLimitIx(1_400_000),
    sb.issuerVerifyIx(issuer.publicKey, digest, signature),
    sb.checkoutIx({ payer: customer.publicKey, addrs: c.addrs, collateralMint: mint, revenueAccount: c.revenueAccount, receipt, args: { orderHash, paid, eligible, input: quoteInput, expiry, maxSpend } }),
  ];
  return { ixs, receipt, shortfall, quoteInput: input, liability, orderHash, expectedCost: input === null ? null : engine.treasuryCost(input) };
}

async function fourNumbers(c: Awaited<ReturnType<typeof setupCampaign>>, customer: PublicKey) {
  const camp = await readCampaign(c.addrs.campaign);
  return {
    customer: (await tokenBalance(sb.ata(mint, customer))).toString(),
    shop: (await tokenBalance(c.revenueAccount)).toString(),
    cover: (await tokenBalance(c.addrs.treasuryYes)).toString(),
    receipts: camp.receipts.toString(),
  };
}

async function main() {
  log(`cluster ${cluster} rpc ${isFork ? "surfpool" : "devnet"}`);
  const wasm = await import("node:fs").then((fs) => fs.readFileSync(resolve(import.meta.dirname, "../../packages/core/wasm/skyback_quote.wasm")));
  const engine = await sb.QuoteEngine.load(wasm);

  const customer = Keypair.generate();
  if (isFork) {
    for (const k of [merchant, funder, rollbackMerchant, attestor, keeper, customer]) {
      await rpcCall("requestAirdrop", [k.publicKey.toBase58(), 20 * LAMPORTS_PER_SOL]);
    }
    await giveTokens(customer.publicKey, 500n * U);
    await giveTokens(funder.publicKey, 5_000n * U);
    await giveTokens(merchant.publicKey, 200n * U);
  } else {
    const judge = keypair(env, "JUDGE_POOL");
    const fundCustomer = await sb.sendAndMeasure(connection, [
      SystemProgram.transfer({ fromPubkey: judge.publicKey, toPubkey: customer.publicKey, lamports: 0.03 * LAMPORTS_PER_SOL }),
      createAssociatedTokenAccountIdempotentInstruction(judge.publicKey, sb.ata(mint, customer.publicKey), customer.publicKey, mint),
    ], [judge]);
    log(`customer funded with SOL ${fundCustomer.signature.slice(0, 12)}`);
    const { createTransferCheckedInstruction } = await import("@solana/spl-token");
    await sb.sendAndMeasure(connection, [createTransferCheckedInstruction(sb.ata(mint, judge.publicKey), mint, sb.ata(mint, customer.publicKey), judge.publicKey, 200n * U, 6)], [judge]);
  }
  record.customer = customer.publicKey.toBase58();
  record.internalWallets = [merchant, funder, rollbackMerchant, attestor, keeper, customer].map((k) => k.publicKey.toBase58());

  const now = await clockUnix();
  const salesSecs = isFork ? 900n : 1200n;
  const obsSecs = isFork ? 7200n : 3600n;

  // Forks cannot observe a future window, so the fork run uses a real past NWS
  // window at KPHX ("Historical replay, not a live campaign"). The fetched high
  // sets both replay thresholds before the campaigns exist: one just below it
  // (YES path) and one above it (NO path). This exercises both paths; it is not
  // a forecast and it is never counted as use.
  let evidenceYes: ReturnType<typeof buildEvidence> | null = null;
  let evidenceNo: ReturnType<typeof buildEvidence> | null = null;
  let thresholdYes = 35_000n;
  let thresholdNo = 35_000n;
  if (isFork) {
    const histEnd = Math.floor(Date.now() / 1000 / 3600) * 3600 - 6 * 3600;
    const histStart = histEnd - Number(obsSecs);
    const pages = await fetchObservations("KPHX", new Date(histStart * 1000).toISOString(), new Date(histEnd * 1000).toISOString(), { userAgent: env.WEATHER_USER_AGENT ?? "skyback/0.1" });
    const probe = buildEvidence({ stationId: "KPHX", comparator: "ANY_AT_OR_ABOVE", thresholdMilliC: 0n, obsStart: histStart, obsEnd: histEnd, maxGapSecs: 5400, minReadings: 1 }, pages, "historical-replay");
    const high = BigInt(probe.evaluation.extremeMilliC ?? "0");
    thresholdYes = (high / 1000n) * 1000n - 1000n;
    thresholdNo = (high / 1000n) * 1000n + 3000n;
    const rule = (t: bigint): WeatherRule => ({ stationId: "KPHX", comparator: "ANY_AT_OR_ABOVE", thresholdMilliC: t, obsStart: histStart, obsEnd: histEnd, maxGapSecs: 5400, minReadings: 1 });
    evidenceYes = buildEvidence(rule(thresholdYes), pages, "historical-replay");
    evidenceNo = buildEvidence(rule(thresholdNo), pages, "historical-replay");
    record.evidence = {
      label: "Historical replay, not a live campaign",
      window: [new Date(histStart * 1000).toISOString(), new Date(histEnd * 1000).toISOString()],
      station: "KPHX",
      acceptedReadings: probe.evaluation.acceptedCount,
      highestMilliC: probe.evaluation.extremeMilliC,
      yesCampaign: { thresholdMilliC: thresholdYes.toString(), side: evidenceYes.evaluation.side, evidenceHash: evidenceYes.evidenceHash },
      noCampaign: { thresholdMilliC: thresholdNo.toString(), side: evidenceNo.evaluation.side, evidenceHash: evidenceNo.evidenceHash },
    };
    mkdirSync(resolve(import.meta.dirname, "../evidence"), { recursive: true });
    writeFileSync(resolve(import.meta.dirname, "../evidence/fork-replay-yes.json"), JSON.stringify(evidenceYes, null, 2));
    writeFileSync(resolve(import.meta.dirname, "../evidence/fork-replay-no.json"), JSON.stringify(evidenceNo, null, 2));
    log(`replay window high ${high} milli-C; YES threshold ${thresholdYes}, NO threshold ${thresholdNo}`);
  }

  // --- main campaign
  const main = await setupCampaign("Main", merchant, 1_000n * U, 600n * U, { now, salesSecs, obsSecs }, thresholdYes);
  const opened = await readMarket(main.addrs.market);
  const openedPrice = engine.setMarket(opened).priceMicros(await clockUnix());
  record.mainCampaign = { campaign: main.addrs.campaign.toBase58(), market: main.addrs.market.toBase58(), authority: main.addrs.authority.toBase58(), marketAuthorityOnChain: opened.authority.toBase58(), openedPriceMicros: openedPrice?.toString() ?? null, termsHash: bytesToHex(main.config.termsHash) };
  if (!opened.authority.equals(main.addrs.authority)) throw new Error("market authority is not the campaign PDA");
  log(`market authority = campaign PDA ${opened.authority.toBase58()}`);

  // --- covered checkout
  const before1 = await fourNumbers(main, customer.publicKey);
  const co1 = await buildCheckout(engine, main, customer, 40n * U, 40n * U);
  const s1 = await step("Main: checkout (covered)", co1.ixs, [customer]);
  const after1 = await fourNumbers(main, customer.publicKey);
  const r1 = sb.decodeReceipt((await connection.getAccountInfo(co1.receipt, "confirmed"))!.data);
  record.checkout = { signature: s1.res.signature, before: before1, after: after1, shortfall: co1.shortfall.toString(), quotedInput: co1.quoteInput?.toString() ?? null, quotedCost: co1.expectedCost?.toString() ?? null, actualSpend: r1.spend.toString(), sharesAdded: r1.sharesAdded.toString(), receipt: co1.receipt.toBase58() };
  log(`quote cost ${co1.expectedCost} vs actual spend ${r1.spend}; shares ${r1.sharesAdded} for shortfall ${co1.shortfall}`);

  // --- ordinary return (frees surplus), then a sale that needs no cover
  const returnNonce = 1n;
  const returnRecord = sb.returnPda(co1.receipt, returnNonce);
  await step("Main: ordinary_return (half)", [
    sb.ordinaryReturnIx({ merchant: merchant.publicKey, merchantToken: main.revenueAccount, campaign: main.addrs.campaign, receipt: co1.receipt, payer: customer.publicKey, returnRecord, collateralMint: mint, nonce: returnNonce, amount: 20n * U, eligibleReduction: 20n * U }),
  ], [merchant]);
  await step("Main: ordinary_return replay (same nonce, must fail)", [
    sb.ordinaryReturnIx({ merchant: merchant.publicKey, merchantToken: main.revenueAccount, campaign: main.addrs.campaign, receipt: co1.receipt, payer: customer.publicKey, returnRecord, collateralMint: mint, nonce: returnNonce, amount: 1n * U, eligibleReduction: 0n }),
  ], [merchant], { skipPreflight: true, expectFail: true });

  const co2 = await buildCheckout(engine, main, customer, 20n * U, 20n * U);
  const before2 = await fourNumbers(main, customer.publicKey);
  const s2 = await step("Main: checkout (shortfall 0, no swap)", co2.ixs, [customer]);
  const after2 = await fourNumbers(main, customer.publicKey);
  record.zeroShortfall = { signature: s2.res.signature, shortfall: co2.shortfall.toString(), before: before2, after: after2 };

  // --- replay the same order: must fail (receipt PDA exists)
  const replay = await step("Main: replay same order (must fail)", co2.ixs, [customer], { skipPreflight: true, expectFail: true });
  record.replay = { signature: replay.res.signature, error: replay.entry.error };

  // --- third covered sale, kept open for refunds
  const co3 = await buildCheckout(engine, main, customer, 25n * U, 25n * U);
  await step("Main: checkout (covered, second)", co3.ixs, [customer]);

  // --- standard checkout
  {
    const camp = await readCampaign(main.addrs.campaign);
    const orderHash = randomBytes(32);
    const expiry = (await clockUnix()) + 300n;
    const digest = sb.standardDigest({ campaign: main.addrs.campaign, orderHash, payer: customer.publicKey, paid: 15n * U, termsHash: camp.termsHash, expiry, issuerGeneration: camp.issuerGeneration });
    const sig = ed25519.sign(digest, issuer.secretKey.slice(0, 32));
    const s = await step("Main: checkout_standard (no promise)", [
      sb.issuerVerifyIx(issuer.publicKey, digest, sig),
      sb.checkoutStandardIx({ payer: customer.publicKey, campaign: main.addrs.campaign, collateralMint: mint, revenueAccount: main.revenueAccount, receipt: sb.receiptPda(main.addrs.campaign, orderHash), orderHash, paid: 15n * U, expiry }),
    ], [customer]);
    record.standard = { signature: s.res.signature };
  }

  // --- tampered intent: the customer raises eligible, signature no longer matches
  {
    const t = await buildCheckout(engine, main, customer, 10n * U, 10n * U);
    const ix = t.ixs[2]!;
    const data = Buffer.from(ix.data);
    data.writeBigUInt64LE(10n * U * 9n, 8 + 32 + 8);
    ix.data = data;
    const s = await step("Main: tampered eligible amount (must fail)", t.ixs, [customer], { skipPreflight: true, expectFail: true });
    record.tampered = { signature: s.res.signature, error: s.entry.error };
  }

  // --- forced rollback on a tiny pool
  const rb = await setupCampaign("Rollback", rollbackMerchant, 5n * U, 100n * U, { now: await clockUnix(), salesSecs, obsSecs });
  const rbBefore = await fourNumbers(rb, customer.publicKey);
  const rbCo = await buildCheckout(engine, rb, customer, 40n * U, 40n * U);
  const rbs = await step("Rollback: checkout on a pool too small (forced failure)", rbCo.ixs, [customer], { skipPreflight: true, expectFail: true });
  const rbAfter = await fourNumbers(rb, customer.publicKey);
  record.rollback = { signature: rbs.res.signature, error: rbs.entry.error, before: rbBefore, after: rbAfter, quotedCost: rbCo.expectedCost?.toString() ?? null, unchanged: JSON.stringify(rbBefore) === JSON.stringify(rbAfter), campaign: rb.addrs.campaign.toBase58() };
  if (rbs.res.ok) throw new Error("rollback checkout unexpectedly succeeded");

  // --- NO-path campaign (fork only), one covered sale
  let noCamp: Awaited<ReturnType<typeof setupCampaign>> | null = null;
  let noReceipt: PublicKey | null = null;
  if (isFork) {
    noCamp = await setupCampaign("NoPath", merchant, 500n * U, 200n * U, { now: await clockUnix(), salesSecs, obsSecs }, thresholdNo);
    const c = await buildCheckout(engine, noCamp, customer, 30n * U, 30n * U);
    await step("NoPath: checkout (covered)", c.ixs, [customer]);
    noReceipt = c.receipt;
  }

  // --- pre-expiry resolve must fail
  await step("Main: resolve before end (must fail)", [sb.resolveIx("resolve", keeper.publicKey, main.addrs)], [keeper], { skipPreflight: true, expectFail: true });

  if (!isFork) {
    record.finishedAt = new Date().toISOString();
    record.note = "Devnet run stops after the checkout phase; the keeper resolves live campaigns after their real NWS window.";
    return;
  }

  const evidence = evidenceYes!;
  const side = evidence.evaluation.side;
  if (side !== "yes") throw new Error("replay evidence did not evaluate YES for the YES campaign");
  const camp = await readCampaign(main.addrs.campaign);
  await step("Main: close_sales (too early, must fail)", [sb.closeSalesIx(keeper.publicKey, main.addrs.campaign)], [keeper], { skipPreflight: true, expectFail: true });
  await travelTo(camp.salesClose + 1n);
  await step("Main: close_sales", [sb.closeSalesIx(keeper.publicKey, main.addrs.campaign)], [keeper]);
  await travelTo(camp.endTs + 5n);
  await step("Main: attest_outcome", [sb.attestIx({ attestor: attestor.publicKey, addrs: main.addrs, evidenceHash: hexToBytes(evidence.evidenceHash), side })], [attestor]);
  await step("Main: resolve inside challenge window (must fail)", [sb.resolveIx("resolve", keeper.publicKey, main.addrs)], [keeper], { skipPreflight: true, expectFail: true });
  await travelTo(camp.endTs + 5n + camp.challengeSecs + 5n);
  await step("Main: resolve (CPI resolve_market signed by PDA)", [sb.resolveIx("resolve", keeper.publicKey, main.addrs)], [keeper]);
  const resolved = await readMarket(main.addrs.market);
  record.resolution = { marketResolved: resolved.resolved, winningSide: resolved.winningSide };

  if (noCamp && evidenceNo) {
    const nc = await readCampaign(noCamp.addrs.campaign);
    const t = await clockUnix();
    if (t < nc.endTs + 5n) await travelTo(nc.endTs + 5n);
    await step("NoPath: attest_outcome (NO)", [sb.attestIx({ attestor: attestor.publicKey, addrs: noCamp.addrs, evidenceHash: hexToBytes(evidenceNo.evidenceHash), side: evidenceNo.evaluation.side ?? "no" })], [attestor]);
    await travelTo((await clockUnix()) + nc.challengeSecs + 5n);
    await step("NoPath: resolve (NO)", [sb.resolveIx("resolve", keeper.publicKey, noCamp.addrs)], [keeper]);
    await step("NoPath: pay_refund (must fail, RefundNotDue)", [sb.payRefundIx({ caller: keeper.publicKey, addrs: noCamp.addrs, receipt: noReceipt!, payer: customer.publicKey, collateralMint: mint })], [keeper], { skipPreflight: true, expectFail: true });
    await step("NoPath: reconcile_and_close", [sb.reconcileIx(merchant.publicKey, noCamp.addrs.campaign)], [merchant]);
    const after = await readCampaign(noCamp.addrs.campaign);
    record.noPath = { campaign: noCamp.addrs.campaign.toBase58(), outcome: after.outcome, state: after.state, refundsPaid: after.refundsPaidCount.toString() };
  }

  if (side === "yes") {
    const vaultBefore = await tokenBalance(main.addrs.refundVault);
    await step("Main: claim_proceeds (CPI claim_winnings signed by PDA)", [sb.computeLimitIx(400_000), sb.claimProceedsIx(keeper.publicKey, main.addrs, mint)], [keeper]);
    const vaultAfter = await tokenBalance(main.addrs.refundVault);
    record.claim = { refundVaultBefore: vaultBefore.toString(), refundVaultAfter: vaultAfter.toString() };
    const custBefore = await tokenBalance(sb.ata(mint, customer.publicKey));
    for (const [label, receipt] of [["first", co1.receipt], ["no-cover", co2.receipt], ["second", co3.receipt]] as const) {
      await step(`Main: pay_refund (${label})`, [sb.payRefundIx({ caller: keeper.publicKey, addrs: main.addrs, receipt, payer: customer.publicKey, collateralMint: mint })], [keeper]);
    }
    await step("Main: pay_refund again (must fail, AlreadyPaid)", [sb.payRefundIx({ caller: keeper.publicKey, addrs: main.addrs, receipt: co1.receipt, payer: customer.publicKey, collateralMint: mint })], [keeper], { skipPreflight: true, expectFail: true });
    const custAfter = await tokenBalance(sb.ata(mint, customer.publicKey));
    record.refunds = { customerBefore: custBefore.toString(), customerAfter: custAfter.toString(), refunded: (custAfter - custBefore).toString() };
  }
  await step("Main: reconcile_and_close", [sb.reconcileIx(merchant.publicKey, main.addrs.campaign)], [merchant]);
  const final = await readCampaign(main.addrs.campaign);
  const surplusT = await tokenBalance(main.addrs.treasuryCollateral);
  if (surplusT > 0n) {
    await step("Main: withdraw_surplus (treasury)", [sb.withdrawSurplusIx({ merchant: merchant.publicKey, addrs: main.addrs, revenueAccount: main.revenueAccount, collateralMint: mint, amount: surplusT, fromRefundVault: false })], [merchant]);
  }
  const surplusR = await tokenBalance(main.addrs.refundVault);
  if (surplusR > 0n) {
    await step("Main: withdraw_surplus (refund vault)", [sb.withdrawSurplusIx({ merchant: merchant.publicKey, addrs: main.addrs, revenueAccount: main.revenueAccount, collateralMint: mint, amount: surplusR, fromRefundVault: true })], [merchant]);
  }
  record.finalCampaign = { state: final.state, outcome: final.outcome, receipts: final.receipts.toString(), refundsPaid: final.refundsPaidCount.toString(), refundsPaidTotal: final.refundsPaidTotal.toString(), spendTotal: final.spendTotal.toString(), liabilityTotal: final.liabilityTotal.toString() };
  record.finishedAt = new Date().toISOString();
}

main()
  .catch((e: unknown) => {
    record.error = e instanceof Error ? e.message : String(e);
    process.exitCode = 1;
    log(`run failed: ${record.error}`);
  })
  .finally(() => {
    mkdirSync(resolve(import.meta.dirname, ".."), { recursive: true });
    const out = resolve(import.meta.dirname, `../${cluster === "devnet" ? "devnet" : cluster === "mainnet-fork" ? "fork" : "fork-devnet"}-run.json`);
    writeFileSync(out, JSON.stringify(record, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
    log(`wrote ${out}`);
  });
