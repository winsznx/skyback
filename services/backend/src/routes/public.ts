import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import { LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction } from "@solana/spl-token";
import * as sb from "@skyback/core";
import { collateralMint, env, keys, programId } from "../config.js";
import { clockUnix, connection, tokenBalance } from "../chain.js";
import { q, q1 } from "../db.js";
import { evidenceFile } from "../evidence.js";
import { ApiFail } from "../http.js";
import { cached } from "../cache.js";
import { historicalOdds, oddsFor } from "../keeper.js";
import { reindexAll } from "../indexer.js";
import { buildTransaction, coverCostNow, createSession, findByReference, loadOrder, quoteFor, reconcileOrder, statusOf, submitSigned } from "../orders.js";
import { receiptByToken, triggerRefund } from "../receipts.js";
import { cachedStats, computeStats, statsCsv } from "../stats.js";
import { verifySignature } from "../verify.js";
import { campaignById, campaignPublic, demoCampaign, type CampaignRow } from "../views.js";
import { receiptTokenFor } from "../orders.js";

export const publicRoutes = new Hono();

const body = async <T extends z.ZodTypeAny>(c: { req: { json: () => Promise<unknown> } }, schema: T): Promise<z.infer<T>> => {
  const raw = await c.req.json().catch(() => {
    throw new ApiFail(400, "BAD_JSON", "Request body must be JSON.");
  });
  const r = schema.safeParse(raw);
  if (!r.success) throw new ApiFail(400, "VALIDATION", "Invalid request.", false, r.error.flatten());
  return r.data;
};

async function finishedExample(role: "finished-yes" | "finished-no" | "default") {
  const row = await demoCampaign(role);
  if (!row) return null;
  const order = await q1<{ id: string }>("select o.id from orders o where o.campaign_id = $1 and o.state in ('confirmed','finalized') and o.mode = 'covered' order by o.created_at limit 1", [row.id]);
  return { campaign: await campaignPublic(row), receiptToken: order ? receiptTokenFor(order.id) : null };
}

async function homeView() {
  const [live, rollback, waiting, latest] = await Promise.all([
    demoCampaign("live"),
    demoCampaign("rollback"),
    demoCampaign("waiting"),
    q1<{ signature: string }>("select signature from receipts where kind = 'covered' and signature is not null order by created_at desc limit 1"),
  ]);
  const [liveView, rollbackView, waitingView, finishedYes, finishedNo, defaultResolved] = await Promise.all([
    live ? campaignPublic(live) : null,
    rollback ? campaignPublic(rollback) : null,
    waiting ? campaignPublic(waiting) : null,
    finishedExample("finished-yes"),
    finishedExample("finished-no"),
    finishedExample("default"),
  ]);
  return { live: liveView, rollback: rollbackView, waiting: waitingView, finishedYes, finishedNo, defaultResolved, latestCheckoutSignature: latest?.signature ?? null };
}

publicRoutes.get("/home", async (c) => c.json(await cached("home", 8_000, homeView)));

/** Latest reading at the demo station (NWS), for the landing's live numeral. */
async function stationLatest(stationId: string) {
  const r = await fetch(`https://api.weather.gov/stations/${stationId}/observations/latest`, { headers: { "User-Agent": env.WEATHER_USER_AGENT, Accept: "application/geo+json" } }).catch(() => null);
  if (!r?.ok) return null;
  const j = (await r.json()) as { properties?: { timestamp?: string; temperature?: { value: number | null } } };
  const v = j.properties?.temperature?.value;
  return v === null || v === undefined ? null : { stationId, celsius: Math.round(v * 10) / 10, at: j.properties?.timestamp ?? null };
}

/** Readings (time, milli-C) from a finished campaign's published evidence file. */
function evidenceSeries(path: string, obsStart: number, obsEnd: number) {
  const doc = JSON.parse(readFileSync(path, "utf8")) as { observations: { epochSecs: number; milliC: string | null; accepted: boolean }[] };
  // The fetched pages can run past the window; only readings inside it decide the rule.
  return doc.observations
    .filter((o) => o.accepted && o.milliC !== null && o.epochSecs >= obsStart && o.epochSecs < obsEnd)
    .sort((a, b) => a.epochSecs - b.epochSecs)
    .map((o) => ({ t: o.epochSecs, milliC: o.milliC! }));
}

async function landingView() {
  const home = await cached("home", 8_000, homeView);
  const live = home.live;
  const [station, okRow, failRow, stats] = await Promise.all([
    stationLatest(live?.terms.stationId ?? "KPHX").catch(() => null),
    q1<{ signature: string }>("select signature from receipts where cluster = 'devnet' and kind = 'covered' and spend > 0 and signature is not null order by created_at desc limit 1"),
    q1<{ signature: string }>("select signature from tx_attempts where cluster = 'devnet' and status = 'failed' and error_code = 'CoverNotAvailable' and signature is not null order by confirmed_at desc nulls last limit 1"),
    cachedStats(),
  ]);
  const okSig = okRow?.signature ?? home.latestCheckoutSignature;
  const [checkoutProof, failureProof] = await Promise.all([
    okSig ? verifySignature(okSig).catch(() => null) : null,
    failRow ? verifySignature(failRow.signature).catch(() => null) : null,
  ]);
  const odds = live ? await historicalOdds(BigInt(live.terms.obsStart), BigInt(live.terms.thresholdMilliC)).catch(() => null) : null;
  let finished: { campaign: unknown; receiptToken: string | null; series: { t: number; milliC: string }[] } | null = null;
  if (home.finishedYes) {
    const ev = await q1<{ raw_path: string }>("select raw_path from evidence_sets where campaign_id = $1 and superseded_by is null order by version desc limit 1", [home.finishedYes.campaign.id]);
    finished = { ...home.finishedYes, series: ev ? evidenceSeries(ev.raw_path, home.finishedYes.campaign.terms.obsStart, home.finishedYes.campaign.terms.obsEnd) : [] };
  }
  // Cover cost for 1..N sales of this campaign's checkout, quoted from its live market.
  const costCurve: { sales: number; refunds: string; cost: string | null }[] = [];
  const liveRow = live ? await campaignById(live.id) : null;
  if (liveRow && live?.checkout) {
    const per = BigInt(live.checkout.refund);
    for (const n of [1, 5, 10, 20, 30, 40]) {
      const refunds = per * BigInt(n);
      if (refunds > BigInt(liveRow.terms.maxLiability)) break;
      costCurve.push({ sales: n, refunds: refunds.toString(), cost: (await coverCostNow(liveRow, refunds).catch(() => null))?.toString() ?? null });
    }
  }
  return { station, live, odds, costCurve, checkoutProof, failureProof, finished, stats, programId: programId.toBase58(), pmAmmProgramId: sb.PM_AMM_PROGRAM_ID.toBase58() };
}

/** Historical odds for a rule, for the New campaign wizard (REVIEW 10.1). */
publicRoutes.get("/odds", async (c) => {
  const station = (c.req.query("station") ?? "").toUpperCase();
  const date = c.req.query("date") ?? "";
  const comparator = c.req.query("comparator") === "ANY_AT_OR_BELOW" ? "ANY_AT_OR_BELOW" : "ANY_AT_OR_ABOVE";
  const threshold = c.req.query("threshold") ?? "";
  if (!/^[A-Z0-9]{3,5}$/.test(station) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^-?\d{1,6}$/.test(threshold)) throw new ApiFail(400, "VALIDATION", "station, date and threshold (milli-C) are required.");
  const odds = await cached(`odds:${station}:${date}:${comparator}:${threshold}`, 3_600_000, () => oddsFor(station, date, comparator, BigInt(threshold)));
  return c.json({ odds });
});

publicRoutes.get("/landing", async (c) => c.json(await cached("landing", 30_000, landingView)));

publicRoutes.get("/campaigns/:id", async (c) => {
  const id = c.req.param("id");
  return c.json(
    await cached(`campaign:${id}`, 5_000, async () => {
      const row = await campaignById(id);
      if (!row) throw new ApiFail(404, "NOT_FOUND", "Campaign not found.");
      return campaignPublic(row);
    }),
  );
});

publicRoutes.get("/checkout/:linkId", async (c) => {
  const link = await q1<{ id: string; campaign_id: string; item_label: string; paid: string; eligible: string; expires_at: Date | null; disabled_at: Date | null }>("select * from checkout_links where id = $1", [c.req.param("linkId")]);
  if (!link) throw new ApiFail(404, "NOT_FOUND", "This checkout link does not exist.");
  const row = (await campaignById(link.campaign_id))!;
  const campaign = await campaignPublic(row);
  if (link.disabled_at || (link.expires_at && link.expires_at < new Date())) throw new ApiFail(410, "LINK_EXPIRED", "This link has expired.", false, { campaign });
  const offer = {
    linkId: link.id,
    itemLabel: link.item_label,
    paid: link.paid,
    eligible: link.eligible,
    refund: sb.liabilityOf(BigInt(link.eligible), campaign.terms.refundBps).toString(),
    currency: "mUSDC",
    expiresAt: link.expires_at ? Math.floor(link.expires_at.getTime() / 1000) : null,
  };
  return c.json({ campaign, offer });
});

const sessionSchema = z.object({ payer: z.string(), mode: z.enum(["covered", "standard"]), consent: z.boolean().optional(), solanaPay: z.boolean().optional() });

publicRoutes.post("/checkout/:linkId/session", async (c) => {
  const b = await body(c, sessionSchema);
  return c.json(await createSession({ linkId: c.req.param("linkId"), ...b }));
});

publicRoutes.post("/rollback-demo", async (c) => {
  const b = await body(c, z.object({ payer: z.string() }));
  const rb = await demoCampaign("rollback");
  if (!rb) throw new ApiFail(503, "NO_ROLLBACK_CAMPAIGN", "The rollback demo campaign is not available right now.", true);
  const link = await q1<{ id: string }>("select id from checkout_links where campaign_id = $1 and disabled_at is null order by created_at limit 1", [rb.id]);
  if (!link) throw new ApiFail(503, "NO_ROLLBACK_CAMPAIGN", "The rollback demo campaign is not available right now.", true);
  return c.json(await createSession({ linkId: link.id, payer: b.payer, mode: "covered", rollbackDemo: true }));
});

publicRoutes.post("/orders/:id/quote", async (c) => {
  const b = await body(c, z.object({ sessionToken: z.string() }));
  const o = await loadOrder(c.req.param("id"), b.sessionToken);
  const row = (await q1<CampaignRow>("select * from campaigns where id = $1", [o.campaign_id]))!;
  return c.json(await quoteFor(o, row));
});

publicRoutes.post("/orders/:id/transaction", async (c) => {
  const b = await body(c, z.object({ sessionToken: z.string() }));
  return c.json(await buildTransaction(await loadOrder(c.req.param("id"), b.sessionToken)));
});

publicRoutes.post("/orders/:id/submit", async (c) => {
  const b = await body(c, z.object({ sessionToken: z.string(), signedTransaction: z.string().max(4000) }));
  return c.json(await submitSigned(await loadOrder(c.req.param("id"), b.sessionToken), b.signedTransaction));
});

publicRoutes.get("/orders/:id/status", async (c) => {
  const o = await findByReference(await loadOrder(c.req.param("id"), c.req.query("sessionToken") ?? ""));
  if (o.state === "unknown" || o.state === "submitted") return c.json(await reconcileOrder(o));
  return c.json(await statusOf(o));
});

publicRoutes.get("/receipts/:token", async (c) => c.json(await receiptByToken(c.req.param("token"))));
publicRoutes.post("/receipts/:token/refund", async (c) => c.json(await triggerRefund(c.req.param("token"))));

publicRoutes.get("/verify/:signature", async (c) => c.json(await verifySignature(c.req.param("signature"))));

publicRoutes.get("/stats", async (c) => c.json(await cachedStats()));
publicRoutes.get("/stats.json", async (c) => c.json(await cachedStats()));
publicRoutes.get("/stats.csv", async (c) => {
  c.header("content-type", "text/csv; charset=utf-8");
  c.header("content-disposition", 'attachment; filename="skyback-devnet-stats.csv"');
  return c.body(statsCsv(await cachedStats()));
});

let lastRecompute = 0;
publicRoutes.post("/stats/recompute", async (c) => {
  if (Date.now() - lastRecompute < 60_000) return c.json(await cachedStats());
  lastRecompute = Date.now();
  await reindexAll();
  return c.json(await computeStats());
});

publicRoutes.get("/evidence/:id", async (c) => {
  const path = await evidenceFile(c.req.param("id"));
  if (!path) throw new ApiFail(404, "NOT_FOUND", "Evidence not found.");
  c.header("content-type", "application/json");
  return c.body(readFileSync(path, "utf8"));
});

publicRoutes.get("/status", async (c) => {
  const [slot, cursor, prog] = await Promise.all([
    connection.getSlot("confirmed").catch(() => null),
    q1<{ last_slot: number | null; updated_at: Date }>("select last_slot, updated_at from chain_cursors where cluster = 'devnet' and address = $1", [programId.toBase58()]),
    connection.getAccountInfo(programId).catch(() => null),
  ]);
  let upgradeAuthority: string | null = null;
  if (prog) {
    const pd = new PublicKey(prog.data.subarray(4, 36));
    const pdInfo = await connection.getAccountInfo(pd).catch(() => null);
    if (pdInfo && pdInfo.data[12] === 1) upgradeAuthority = new PublicKey(pdInfo.data.subarray(13, 45)).toBase58();
  }
  const heartbeat = await q1<{ heartbeat: Date | null }>("select heartbeat from job_runs where job_key = 'worker:loop'");
  const [live, rollback] = await Promise.all([demoCampaign("live"), demoCampaign("rollback")]);
  const demo = (row: Awaited<ReturnType<typeof demoCampaign>>) =>
    row ? { payable: true, campaignId: row.id, salesClose: Number(row.terms.salesClose) } : { payable: false, campaignId: null, salesClose: null };
  const roles = [
    ["Demo merchant", keys.merchant],
    ["Demo funder (seeds markets)", keys.funder],
    ["Rollback merchant", keys.rollbackMerchant],
    ["Keeper (fees, refunds)", keys.keeper],
    ["Attestor", keys.attestor],
    ["Test money for visitors", keys.judgePool],
  ] as const;
  const wallets = await Promise.all(
    roles.map(async ([role, k]) => ({
      role,
      address: k.publicKey.toBase58(),
      sol: await connection.getBalance(k.publicKey, "confirmed").catch(() => null),
      collateral: (await tokenBalance(sb.ata(collateralMint, k.publicKey)))?.toString() ?? null,
    })),
  );
  return c.json({
    demos: { live: demo(live), rollback: demo(rollback) },
    wallets,
    cluster: "devnet",
    slot,
    rpcOk: slot !== null,
    workerOk: heartbeat?.heartbeat ? Date.now() - heartbeat.heartbeat.getTime() < 180_000 : false,
    lastIndexedSlot: cursor?.last_slot ?? null,
    programId: programId.toBase58(),
    pmAmmProgramId: sb.PM_AMM_PROGRAM_ID.toBase58(),
    predictHash: sb.PREDICT_DEPLOYED_SHA256,
    skybackUpgradeAuthority: upgradeAuthority,
    notes: [
      "Devnet only. Test mUSDC has no value.",
      "Skyback's program can be upgraded by its builder's key. An upgrade could change the rules.",
      "PREDICT's pm-AMM program has a single upgrade key.",
      "The attestor is a trusted input. Anyone can recompute the rule from the public evidence file.",
    ],
  });
});

publicRoutes.get("/stations", async (c) => {
  const qy = (c.req.query("q") ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9 ]{2,40}$/.test(qy)) return c.json({ stations: [] });
  const r = await fetch(`https://api.weather.gov/stations?limit=500&state=${encodeURIComponent(qy.length === 2 ? qy : "")}`, { headers: { "User-Agent": env.WEATHER_USER_AGENT, Accept: "application/geo+json" } }).catch(() => null);
  let features: { properties?: { stationIdentifier?: string; name?: string; timeZone?: string }; geometry?: { coordinates?: [number, number] } }[] = [];
  if (qy.length >= 3 && /^[A-Z0-9]{3,5}$/.test(qy)) {
    // People type airport codes (PHX); NWS ids for US airports add a K (KPHX).
    for (const id of qy.length === 3 ? [qy, `K${qy}`] : [qy]) {
      const one = await fetch(`https://api.weather.gov/stations/${id}`, { headers: { "User-Agent": env.WEATHER_USER_AGENT, Accept: "application/geo+json" } }).catch(() => null);
      if (one?.ok) features = features.concat([(await one.json()) as (typeof features)[number]]);
    }
  }
  if (r?.ok && qy.length === 2) features = features.concat(((await r.json()) as { features?: typeof features }).features ?? []);
  return c.json({
    stations: features.slice(0, 50).map((f) => ({
      id: f.properties?.stationIdentifier ?? "",
      name: f.properties?.name ?? "",
      timezone: f.properties?.timeZone ?? "UTC",
      longitude: f.geometry?.coordinates?.[0] ?? 0,
      latitude: f.geometry?.coordinates?.[1] ?? 0,
    })),
  });
});

// Builder-funded second source of devnet test money (0.7). Limited per wallet and per network address.
publicRoutes.post("/faucet", async (c) => {
  const b = await body(c, z.object({ wallet: z.string() }));
  let wallet: PublicKey;
  try {
    wallet = new PublicKey(b.wallet);
  } catch {
    throw new ApiFail(400, "INVALID_WALLET", "Not a wallet address.");
  }
  const ip = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? c.req.header("x-real-ip") ?? "unknown";
  const ipHash = createHash("sha256").update(`${env.SESSION_SECRET}:${ip}`).digest("hex");
  const recent = await q1<{ w: string; i: string }>(
    "select (select count(*) from faucet_grants where wallet = $1 and created_at > now() - interval '24 hours')::text as w, (select count(*) from faucet_grants where ip_hash = $2 and created_at > now() - interval '1 hour')::text as i",
    [wallet.toBase58(), ipHash],
  );
  // Requests arrive through Vercel's proxy, so many visitors can share one forwarded address; the per-wallet rule is the real limit.
  if (Number(recent?.w ?? 0) >= 1 || Number(recent?.i ?? 0) >= 200) throw new ApiFail(429, "RATE_LIMITED", "Test money already sent to this wallet today.");
  const amount = 200n * 1_000_000n;
  const pool = keys.judgePool;
  const tx = new Transaction().add(
    SystemProgram.transfer({ fromPubkey: pool.publicKey, toPubkey: wallet, lamports: 0.02 * LAMPORTS_PER_SOL }),
    createAssociatedTokenAccountIdempotentInstruction(pool.publicKey, sb.ata(collateralMint, wallet), wallet, collateralMint),
    createTransferCheckedInstruction(sb.ata(collateralMint, pool.publicKey), collateralMint, sb.ata(collateralMint, wallet), pool.publicKey, amount, 6),
  );
  const sig = await connection.sendTransaction(tx, [pool], { preflightCommitment: "confirmed" }).catch(() => {
    throw new ApiFail(503, "FAUCET_EMPTY", "Skyback's test money is out right now. Try again later.", true);
  });
  await sb.confirmSignature(connection, sig);
  await q("insert into faucet_grants (wallet, ip_hash, amount, signature) values ($1,$2,$3,$4)", [wallet.toBase58(), ipHash, amount.toString(), sig]);
  return c.json({ signature: sig, amount: "200", sol: 0.02 });
});

publicRoutes.get("/clock", async (c) => {
  const { now, slot } = await clockUnix();
  return c.json({ now: Number(now), slot });
});

export { q };
