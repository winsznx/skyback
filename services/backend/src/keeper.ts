import { PublicKey, Transaction, type Keypair } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction } from "@solana/spl-token";
import { hexToBytes } from "@noble/hashes/utils";
import * as sb from "@skyback/core";
import { GHCN_IDS, fetchDailyHighs, forecastExtremes, oddsFromHighs, thresholdForOdds, type HistoricalOdds } from "@skyback/weather";
import { collateralMint, env, keys } from "./config.js";
import { clockUnix, connection, readCampaignChain, tokenBalance } from "./chain.js";
import { launchWithServerKeys, saveDraft, sendWithKeys, type DraftInput } from "./campaigns.js";
import { q, q1 } from "./db.js";
import { refreshEvidence } from "./evidence.js";
import { createSession, buildTransaction, submitSigned, loadOrder } from "./orders.js";
import { payRefund } from "./receipts.js";

const U = 1_000_000n;
const HOUR = 3600n;

const STATION = { id: "KPHX", name: "Phoenix Sky Harbor International Airport", timezone: "America/Phoenix", lat: 33.4278, lon: -112.0037 };

function log(event: string, detail: Record<string, unknown> = {}) {
  process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), component: "keeper", event, ...detail })}\n`);
}

interface ManagedRow {
  id: string;
  address: string;
  demo_role: string | null;
  state: string;
  terms: sb.CampaignTerms;
}

async function resolutionOf(addrs: sb.CampaignAddresses) {
  const info = await connection.getAccountInfo(addrs.resolution, "confirmed");
  return info ? sb.decodeResolution(info.data) : null;
}

/** Permissionless lifecycle steps for every campaign Skyback tracks on devnet. */
export async function settleAll(): Promise<void> {
  const rows = await q<ManagedRow>("select id, address, demo_role, state, terms from campaigns where cluster = 'devnet' and state in ('active','paused','sales_closed','resolved','market_ready')");
  for (const row of rows) {
    try {
      await settleOne(row);
    } catch (e) {
      log("settle_error", { campaign: row.id, error: e instanceof Error ? e.message.slice(0, 300) : String(e) });
    }
  }
}

async function settleOne(row: ManagedRow): Promise<void> {
  const chain = await readCampaignChain(new PublicKey(row.address));
  if (!chain) return;
  const a = chain.account;
  const now = chain.now;
  if (a.state !== row.state) await q("update campaigns set state = $2, outcome = $3, chain_slot = $4 where id = $1", [row.id, a.state, a.outcome, chain.slot]);

  if ((a.state === "active" || a.state === "paused") && now >= a.salesClose) {
    const sig = await sendWithKeys([sb.closeSalesIx(keys.keeper.publicKey, chain.addrs.campaign)], [keys.keeper]);
    log("close_sales", { campaign: row.id, sig });
    return;
  }
  const unresolved = a.state === "active" || a.state === "paused" || a.state === "sales_closed";
  if (unresolved && now >= a.endTs) {
    const res = await resolutionOf(chain.addrs);
    const attested = res !== null && res.attestedSide !== "none";
    if (!attested && now >= a.attestBy) {
      const sig = await sendWithKeys([sb.resolveIx("resolve_default", keys.keeper.publicKey, chain.addrs)], [keys.keeper]);
      log("resolve_default", { campaign: row.id, sig });
      if (row.demo_role === "waiting" || row.demo_role === "finished-yes") await q("update campaigns set demo_role = 'default' where id = $1", [row.id]);
      return;
    }
    if (!attested || (res && now < res.challengeEnd)) {
      if (!a.attestor.equals(keys.attestor.publicKey)) return;
      const ev = await refreshEvidence(row.id);
      if (!ev.set.evaluation.complete || !ev.set.evaluation.side) {
        log("evidence_incomplete", { campaign: row.id, reasons: ev.set.evaluation.reasons });
        return;
      }
      const hash = ev.set.evidenceHash;
      const sameAsChain = res && Buffer.from(res.evidenceHash).toString("hex") === hash && res.attestedSide === ev.set.evaluation.side;
      if (!attested || (ev.changed && !sameAsChain)) {
        const sig = await sendWithKeys([sb.attestIx({ attestor: keys.attestor.publicKey, addrs: chain.addrs, evidenceHash: hexToBytes(hash), side: ev.set.evaluation.side })], [keys.attestor]);
        await q("update evidence_sets set review_status = 'attested' where id = $1", [ev.id]);
        await q(
          `insert into resolutions (campaign_id, evidence_set_id, attested_side, attest_signature, attested_at, state) values ($1,$2,$3,$4,now(),'attested')
           on conflict (campaign_id) do update set evidence_set_id = excluded.evidence_set_id, attested_side = excluded.attested_side, attest_signature = excluded.attest_signature, attested_at = now(), state = 'attested'`,
          [row.id, ev.id, ev.set.evaluation.side, sig],
        );
        log("attest", { campaign: row.id, side: ev.set.evaluation.side, sig });
      }
      return;
    }
    if (res && now >= res.challengeEnd) {
      const sig = await sendWithKeys([sb.resolveIx("resolve", keys.keeper.publicKey, chain.addrs)], [keys.keeper]);
      log("resolve", { campaign: row.id, side: res.attestedSide, sig });
      if (row.demo_role === "waiting") await q("update campaigns set demo_role = $2 where id = $1", [row.id, res.attestedSide === "yes" ? "finished-yes" : "finished-no"]);
      return;
    }
  }
  if (a.state === "resolved" && a.outcome === "yes") {
    if (!a.claimed) {
      const sig = await sendWithKeys([sb.computeLimitIx(400_000), sb.claimProceedsIx(keys.keeper.publicKey, chain.addrs, collateralMint)], [keys.keeper]);
      log("claim", { campaign: row.id, sig });
      return;
    }
    const due = await q<{ address: string }>("select address from receipts where campaign_address = $1 and kind = 'covered' and remaining_liability > 0 and not refunded order by created_at, address", [row.address]);
    for (const r of due) {
      try {
        const { signature } = await payRefund(chain.addrs.campaign, new PublicKey(r.address));
        log("refund", { campaign: row.id, receipt: r.address, signature });
      } catch (e) {
        log("refund_waiting", { campaign: row.id, receipt: r.address, error: e instanceof Error ? e.message : String(e) });
        break;
      }
    }
  }
}

// ------------------------------------------------------------ demo upkeep

/**
 * Threshold from the NWS hourly forecast for the window. The forecast reaches
 * about 6.5 days ahead; for a window beyond it the latest forecast afternoon is
 * used instead (same local hours, earlier day).
 */
async function forecastThreshold(start: bigint, end: bigint): Promise<bigint> {
  for (let back = 0n; back <= 10n; back++) {
    const s = start - back * 86_400n;
    const f = await forecastExtremes(STATION.lat, STATION.lon, Number(s), Number(end - back * 86_400n), { userAgent: env.WEATHER_USER_AGENT }).catch(() => null);
    if (!f) continue;
    if (back > 0n) log("threshold_from_earlier_forecast", { forecastDay: new Date(Number(s) * 1000).toISOString().slice(0, 10), daysBefore: back.toString() });
    return ((f.maxMilliC + 500n) / 1000n) * 1000n;
  }
  throw new Error("forecast unavailable; not creating a campaign without a forecast-based threshold");
}

const HISTORY_YEARS = 15;
let highsCache: { at: number; highs: Awaited<ReturnType<typeof fetchDailyHighs>> } | null = null;

/** Daily highs for the demo station, fetched from NCEI at most once a day. */
async function stationHighs() {
  if (highsCache && Date.now() - highsCache.at < 86_400_000) return highsCache.highs;
  const last = new Date().getUTCFullYear() - 1;
  const highs = await fetchDailyHighs(GHCN_IDS[STATION.id]!, last - HISTORY_YEARS + 1, last, { userAgent: env.WEATHER_USER_AGENT });
  highsCache = { at: Date.now(), highs };
  return highs;
}

/** History-based odds for any station Skyback has an NCEI id for; null otherwise. */
export async function oddsFor(stationId: string, targetDate: string, comparator: "ANY_AT_OR_ABOVE" | "ANY_AT_OR_BELOW", thresholdMilliC: bigint): Promise<HistoricalOdds | null> {
  if (stationId !== STATION.id) return null;
  return oddsFromHighs(await stationHighs(), { station: STATION.id, ghcnId: GHCN_IDS[STATION.id]!, targetDate, halfWindowDays: 7, comparator, thresholdMilliC });
}

function oddsBase(obsStart: bigint) {
  return { station: STATION.id, ghcnId: GHCN_IDS[STATION.id]!, targetDate: new Date(Number(obsStart) * 1000).toISOString().slice(0, 10), halfWindowDays: 7 };
}

/** Odds for a threshold on the window's date, from station history. Used as the market's opening price. */
export async function historicalOdds(obsStart: bigint, thresholdMilliC: bigint): Promise<HistoricalOdds> {
  return oddsFromHighs(await stationHighs(), { ...oddsBase(obsStart), comparator: "ANY_AT_OR_ABOVE", thresholdMilliC });
}

/** Seed price in basis points from history, kept inside the range the market accepts. */
function seedBps(odds: HistoricalOdds): number {
  return Math.min(9000, Math.max(200, odds.oddsBps));
}

/** SOL every signer of a launch must keep: market rent, campaign accounts, fees. */
const LAUNCH_SOL_LAMPORTS = 250_000_000;

/**
 * Refuses to start a launch that cannot finish. init_campaign spends rent even
 * when seeding later fails, so balances are checked before anything is sent.
 */
async function assertCanLaunch(merchant: Keypair, seed: bigint, fund: bigint): Promise<void> {
  const funderUsdc = (await tokenBalance(sb.ata(collateralMint, keys.funder.publicKey))) ?? 0n;
  if (funderUsdc < seed + fund) throw new Error(`funder holds ${funderUsdc} mUSDC base units, launch needs ${seed + fund}`);
  for (const k of [merchant, keys.funder]) {
    const lamports = await connection.getBalance(k.publicKey, "confirmed");
    if (lamports < LAUNCH_SOL_LAMPORTS) throw new Error(`${k.publicKey.toBase58()} holds ${lamports} lamports, launch needs ${LAUNCH_SOL_LAMPORTS}`);
  }
}

function draft(over: Partial<DraftInput> & Pick<DraftInput, "obsStart" | "obsEnd" | "salesClose" | "thresholdMilliC" | "demoRole">): DraftInput {
  return {
    orgId: null,
    merchant: keys.merchant.publicKey,
    funder: keys.funder.publicKey,
    merchantName: "Desert Bloom Cafe (demo shop)",
    itemLabel: "Iced coffee bundle",
    stationId: STATION.id,
    stationName: STATION.name,
    timezone: STATION.timezone,
    comparator: "ANY_AT_OR_ABOVE",
    salesOpen: 0n,
    reviewWindow: HOUR,
    attestGrace: 6n * HOUR,
    challengeSecs: 300n,
    refundBps: 10_000,
    initialPriceBps: 3000,
    maxCostBps: 4500,
    maxLiability: 2_000n * U,
    maxSpendTotal: 900n * U,
    maxOrderLiability: 200n * U,
    paid: 40n * U,
    eligible: 40n * U,
    seedAmount: 800n * U,
    fundAmount: 300n * U,
    ...over,
  };
}

/**
 * Judging runs to 15 Dec 2026. The live and rollback demos observe 16 Dec,
 * 12:00 to 18:00 MST, so their sales stay open (until 06:00 MST that day)
 * through judging and the keeper launches them once instead of daily.
 */
const JUDGING_OBS_START = BigInt(Date.UTC(2026, 11, 16, 19, 0, 0) / 1000);

/** Next 12:00 to 18:00 local window at the station whose sales can close 6 h before it. */
function nextAfternoon(now: bigint): { obsStart: bigint; obsEnd: bigint } {
  if (JUDGING_OBS_START - 6n * HOUR > now + 2n * HOUR) return { obsStart: JUDGING_OBS_START, obsEnd: JUDGING_OBS_START + 6n * HOUR };
  const offset = -7n * HOUR; // America/Phoenix has no DST
  const localMidnight = ((now + offset) / 86_400n) * 86_400n - offset;
  for (let d = 0n; d < 4n; d++) {
    const obsStart = localMidnight + d * 86_400n + 12n * HOUR;
    if (obsStart - 6n * HOUR > now + 2n * HOUR) return { obsStart, obsEnd: obsStart + 6n * HOUR };
  }
  throw new Error("no window");
}

/** True when the campaign is active on chain, selling for at least `minLeft` more seconds, with room for a sale. */
async function usable(address: string, now: bigint, minLeft: bigint): Promise<boolean> {
  const chain = await readCampaignChain(new PublicKey(address)).catch(() => null);
  if (!chain || chain.account.state !== "active") return false;
  if (chain.account.salesClose - now < minLeft) return false;
  return chain.account.liabilityOpen + chain.account.maxOrderLiability <= chain.account.maxLiability;
}

async function ensureLive(now: bigint) {
  const live = await q1<ManagedRow>("select id, address, demo_role, state, terms from campaigns where cluster = 'devnet' and demo_role = 'live' and state = 'active' order by created_at desc limit 1");
  if (live && (await usable(live.address, now, HOUR))) return;
  const seed = 800n * U;
  const fund = 300n * U;
  await assertCanLaunch(keys.merchant, seed, fund);
  await q("update campaigns set demo_role = null where cluster = 'devnet' and demo_role = 'live' and state in ('draft','market_ready')");
  const { obsStart, obsEnd } = nextAfternoon(now);
  // A rare threshold (about 1 in 10 days like this one), so cover costs about a tenth of the sale.
  const { thresholdMilliC: threshold, odds } = thresholdForOdds(await stationHighs(), oddsBase(obsStart), 1000);
  const d = await saveDraft(draft({ obsStart, obsEnd, salesOpen: now - 60n, salesClose: obsStart - 6n * HOUR, thresholdMilliC: threshold, demoRole: "live", seedAmount: seed, fundAmount: fund, initialPriceBps: seedBps(odds) }));
  const sigs = await launchWithServerKeys(d.id, keys.merchant, keys.funder);
  if (live) await q("update campaigns set demo_role = 'waiting' where id = $1 and demo_role = 'live'", [live.id]);
  log("live_created", { campaign: d.id, threshold: threshold.toString(), odds: `${odds.hits}/${odds.days}`, ...sigs });
}

async function ensureRollback(now: bigint) {
  const rb = await q1<ManagedRow>("select id, address, demo_role, state, terms from campaigns where cluster = 'devnet' and demo_role = 'rollback' and state = 'active' order by created_at desc limit 1");
  if (rb && (await usable(rb.address, now, HOUR))) return;
  const seed = 5n * U;
  const fund = 50n * U;
  await assertCanLaunch(keys.rollbackMerchant, seed, fund);
  await q("update campaigns set demo_role = null where cluster = 'devnet' and demo_role = 'rollback' and state in ('draft','market_ready')");
  const { obsStart, obsEnd } = nextAfternoon(now);
  const d = await saveDraft(
    draft({
      merchant: keys.rollbackMerchant.publicKey,
      merchantName: "Undercovered Shop (rollback demo)",
      itemLabel: "Iced coffee bundle",
      obsStart,
      obsEnd,
      salesOpen: now - 60n,
      salesClose: obsStart - 6n * HOUR,
      thresholdMilliC: 35_000n,
      initialPriceBps: seedBps(await historicalOdds(obsStart, 35_000n)),
      seedAmount: seed,
      fundAmount: fund,
      demoRole: "rollback",
    }),
  );
  const sigs = await launchWithServerKeys(d.id, keys.rollbackMerchant, keys.funder);
  log("rollback_created", { campaign: d.id, ...sigs });
}

/** Short real windows (hours) so finished YES and NO examples exist from real NWS data. */
async function ensureQuick(now: bigint) {
  const open = await q1<{ n: string }>("select count(*)::text as n from campaigns where cluster = 'devnet' and demo_role = 'waiting' and state in ('active','sales_closed','market_ready')");
  const yes = await q1<{ n: string }>("select count(*)::text as n from campaigns where cluster = 'devnet' and demo_role = 'finished-yes'");
  const no = await q1<{ n: string }>("select count(*)::text as n from campaigns where cluster = 'devnet' and demo_role = 'finished-no'");
  const needFinished = Number(yes?.n ?? 0) === 0 || Number(no?.n ?? 0) === 0;
  const last = await q1<{ created_at: Date }>("select created_at from campaigns where cluster = 'devnet' and demo_role in ('waiting','finished-yes','finished-no','default') order by created_at desc limit 1");
  const ageH = last ? (Date.now() - last.created_at.getTime()) / 3_600_000 : 99;
  if (!needFinished || Number(open?.n ?? 0) > 0 || ageH < 1) return;
  const salesClose = now + 600n;
  const obsStart = salesClose + HOUR;
  const obsEnd = obsStart + 2n * HOUR;
  const threshold = await forecastThreshold(obsStart, obsEnd);
  await assertCanLaunch(keys.merchant, 300n * U, 100n * U);
  const d = await saveDraft(draft({ obsStart, obsEnd, salesOpen: now - 60n, salesClose, thresholdMilliC: threshold, demoRole: "waiting", seedAmount: 300n * U, fundAmount: 100n * U, minReadings: 2, initialPriceBps: seedBps(await historicalOdds(obsStart, threshold)) }));
  const sigs = await launchWithServerKeys(d.id, keys.merchant, keys.funder);
  log("quick_created", { campaign: d.id, threshold: threshold.toString(), ...sigs });
  await internalTestSale(d.linkId);
}

/** A labelled internal test sale from the judge-pool wallet (counted as internal on /stats). */
export async function internalTestSale(linkId: string): Promise<string | null> {
  const s = await createSession({ linkId, payer: keys.judgePool.publicKey.toBase58(), mode: "covered" });
  const order = await loadOrder(s.orderId, s.sessionToken);
  const plan = await buildTransaction(order);
  const tx = Transaction.from(Buffer.from(plan.transaction, "base64"));
  tx.partialSign(keys.judgePool);
  const st = await submitSigned(await loadOrder(s.orderId, s.sessionToken), tx.serialize().toString("base64"));
  log("internal_test_sale", { order: s.orderId, state: st.state, signature: st.signature });
  return st.signature;
}

/** PREDICT faucet: 1,000 mUSDC per wallet per hour for the builder wallets that fund demo pools. */
async function topUpFromFaucet() {
  for (const w of [keys.funder, keys.merchant, keys.judgePool, keys.rollbackMerchant]) {
    const r = await fetch("https://pm-amm-devnet.vercel.app/api/faucet", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: w.publicKey.toBase58() }),
    }).catch(() => null);
    log("faucet", { wallet: w.publicKey.toBase58(), status: r?.status ?? "unreachable" });
  }
}

/** Visitors' demo payments land with the demo merchant; above this, they go back to the judge pool that funds new visitors. */
const MERCHANT_FLOAT = 200n * U;
const RECYCLE_MIN = 100n * U;

async function recycleRevenue(): Promise<void> {
  const from = sb.ata(collateralMint, keys.merchant.publicKey);
  const bal = (await tokenBalance(from)) ?? 0n;
  if (bal < MERCHANT_FLOAT + RECYCLE_MIN) return;
  const amount = bal - MERCHANT_FLOAT;
  const sig = await sendWithKeys([
    createAssociatedTokenAccountIdempotentInstruction(keys.merchant.publicKey, sb.ata(collateralMint, keys.judgePool.publicKey), keys.judgePool.publicKey, collateralMint),
    createTransferCheckedInstruction(from, collateralMint, sb.ata(collateralMint, keys.judgePool.publicKey), keys.merchant.publicKey, amount, 6),
  ], [keys.merchant]);
  log("revenue_recycled", { amount: amount.toString(), signature: sig });
}

let lastFaucet = 0;
const backoffUntil = new Map<string, number>();
export async function keeperTick(): Promise<void> {
  if (Date.now() - lastFaucet > 61 * 60_000) {
    lastFaucet = Date.now();
    await topUpFromFaucet();
  }
  await recycleRevenue().catch((e: unknown) => log("recycle_error", { error: e instanceof Error ? e.message.slice(0, 300) : String(e) }));
  const { now } = await clockUnix();
  for (const [name, fn] of [["live", ensureLive], ["rollback", ensureRollback], ["quick", ensureQuick]] as const) {
    if ((backoffUntil.get(name) ?? 0) > Date.now()) continue;
    try {
      await fn(now);
    } catch (e) {
      // A failed launch may already have spent rent; wait before trying again.
      backoffUntil.set(name, Date.now() + 15 * 60_000);
      log(`${name}_error`, { error: e instanceof Error ? e.message.slice(0, 300) : String(e) });
    }
  }
}

export { sb };
