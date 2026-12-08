// DEV FIXTURES ONLY. A local stand-in for services/backend so layouts can be checked in a
// browser before the backend runs. Never deployed, never imported by the app, and every
// value below is a labelled fixture, not chain data. Run: SKYBACK_API_ORIGIN=http://127.0.0.1:8799
import { createServer } from "node:http";
import { Connection, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";

const PORT = Number(process.env.DEV_API_PORT ?? 8799);
const now = Math.floor(Date.now() / 1000);
const H = 3600;
const sig = (n) => `DevFixtureSig${n}`.padEnd(88, "x");

const terms = (o = {}) => ({
  merchantName: "Dev fixture shop",
  merchantLogoUrl: null,
  itemLabel: "Linen shirt",
  headline: "Free if it hits 35°C.",
  stationId: "KPHX",
  stationName: "Phoenix Sky Harbor International Airport",
  timezone: "America/Phoenix",
  comparator: "ANY_AT_OR_ABOVE",
  thresholdMilliC: "35000",
  obsStart: now + 30 * H,
  obsEnd: now + 36 * H,
  salesOpen: now - 2 * H,
  salesClose: now + 24 * H,
  endTs: now + 42 * H,
  attestBy: now + 114 * H,
  challengeSecs: 7200,
  refundBps: 10000,
  maxCostBps: 4500,
  termsHash: "9f2c1e0a7b5d4c3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d9e",
  termsCanonical: { version: "skyback/terms/v1" },
  ...o,
});

const campaign = (id, o = {}) => ({
  id,
  address: "Fix7ureCampaign1111111111111111111111111111",
  cluster: "devnet",
  state: "active",
  outcome: "none",
  resolvedBy: "none",
  terms: terms(o.terms),
  market: "Fix7ureMarket11111111111111111111111111111",
  authority: "Fix7ureAuth111111111111111111111111111111",
  cover: { liabilityOpen: "1240000000", yesBalance: "1240310000", capacity: "560000000", roomBps: 3112, priceMicros: "214000", stamp: { slot: 412345678, readAt: now } },
  counts: { receipts: 31, refundsPaid: 0, paidTotal: "1240000000", liabilityTotal: "1240000000", spendTotal: "268140000", sharesBought: "1240310000" },
  checkout: { linkId: `${id}-link`, itemLabel: "Linen shirt", paid: "40000000", eligible: "40000000", refund: "40000000", currency: "mUSDC", expiresAt: null },
  liquidityDisclosure: "The demo's cover is funded by the builder's test wallet. A shop that funds its own cover keeps part of the risk.",
  demoRole: "live",
  latestSignature: sig(1),
  ...o,
  terms: terms(o.terms),
});

const home = {
  live: campaign("live"),
  rollback: campaign("rollback", { demoRole: "rollback" }),
  finishedYes: { campaign: campaign("yes", { state: "closed", outcome: "yes", demoRole: "finished-yes" }), receiptToken: "rcpt-yes" },
  finishedNo: { campaign: campaign("no", { state: "closed", outcome: "no", demoRole: "finished-no" }), receiptToken: "rcpt-no" },
  waiting: campaign("wait", { state: "sales_closed", demoRole: "waiting" }),
  defaultResolved: null,
  latestCheckoutSignature: sig(1),
};

const evidence = { label: "live", readings: 7, rejected: 1, extremeMilliC: "36100", extremeAt: new Date((now - 20 * H) * 1000).toISOString(), evidenceHash: "c0ffee1234567890abcdef1234567890abcdef1234567890abcdef1234567890", evaluatedSide: "yes", complete: true, reasons: [], rawUrl: "/evidence/yes.json", attestedAt: now - 10 * H, attestSignature: sig(2), challengeEnd: now - 8 * H, resolvedAt: now - 7 * H, resolveSignature: sig(3) };

const receipt = (token, status) => ({
  token,
  address: "Fix7ureReceipt1111111111111111111111111111",
  cluster: "devnet",
  campaign: status === "hit_refunded" ? home.finishedYes.campaign : status === "missed" ? home.finishedNo.campaign : home.live,
  kind: "covered",
  status,
  statusLine: { waiting: "Paid. Waiting for Saturday.", hit_refunded: "It hit 35°C. Refund sent.", hit_refund_due: "It hit 35°C. Refund due.", missed: "It stayed under 35°C. No refund.", evidence_late: "Weather data is late. If it isn't confirmed by Tuesday 18:00, the refund is paid anyway." }[status] ?? status,
  paid: "40000000",
  refundPromise: "40000000",
  refundPaid: status === "hit_refunded" ? "40000000" : "0",
  ordinaryReturned: "0",
  signature: sig(4),
  refundSignature: status === "hit_refunded" ? sig(5) : null,
  createdAt: now - 26 * H,
  evidence: status === "waiting" ? null : evidence,
  refundDue: status === "hit_refund_due",
});

const orders = new Map();
let n = 0;
const conn = new Connection("https://api.devnet.solana.com");

async function devTx(payer) {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash().catch(() => ({ blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 0 }));
  const pk = new PublicKey(payer);
  const tx = new Transaction({ feePayer: pk, blockhash, lastValidBlockHeight }).add(SystemProgram.transfer({ fromPubkey: pk, toPubkey: pk, lamports: 0 }));
  return { b64: tx.serialize({ requireAllSignatures: false }).toString("base64"), blockhash, lastValidBlockHeight };
}

const routes = [
  ["GET", /^\/api\/public\/home$/, () => home],
  ["GET", /^\/api\/public\/campaigns\/(.+)$/, (m) => campaign(m[1])],
  ["GET", /^\/api\/public\/checkout\/(.+)$/, (m) => ({ campaign: campaign(m[1].replace(/-link$/, "")), offer: campaign("x").checkout })],
  ["POST", /^\/api\/public\/checkout\/(.+)\/session$/, (m, b) => { const id = `ord${++n}`; orders.set(id, { payer: b.payer, fail: false, t: 0 }); return { orderId: id, sessionToken: "dev", quote: quote(true), reference: "Fix7ureRef11111111111111111111111111111111" }; }],
  ["POST", /^\/api\/public\/rollback-demo$/, (m, b) => { const id = `ord${++n}`; orders.set(id, { payer: b.payer, fail: true, t: 0 }); return { orderId: id, sessionToken: "dev", quote: quote(false) }; }],
  ["POST", /^\/api\/public\/orders\/(.+)\/transaction$/, async (m) => { const o = orders.get(m[1]); const t = await devTx(o.payer); return { orderId: m[1], transaction: t.b64, format: "legacy", sizeBytes: 1064, blockhash: t.blockhash, lastValidBlockHeight: t.lastValidBlockHeight, expectedSigners: [o.payer], receipt: "Fix7ureReceipt1111111111111111111111111111", quote: quote(!o.fail) }; }],
  ["POST", /^\/api\/public\/orders\/(.+)\/submit$/, (m) => { const o = orders.get(m[1]); o.t = Date.now(); return status(m[1]); }],
  ["GET", /^\/api\/public\/orders\/([^/?]+)\/status/, (m) => status(m[1])],
  ["GET", /^\/api\/public\/receipts\/(.+)$/, (m) => receipt(m[1], m[1] === "rcpt-yes" ? "hit_refunded" : m[1] === "rcpt-no" ? "missed" : m[1] === "rcpt-due" ? "hit_refund_due" : m[1] === "rcpt-late" ? "evidence_late" : "waiting")],
  ["GET", /^\/api\/public\/verify\/(.+)$/, (m) => ({ signature: m[1], cluster: "devnet", isSkyback: true, ok: true, error: null, slot: 412345678, blockTime: now - 300, sizeBytes: 1064, computeUnits: 685674, kind: "checkout", instructions: [{ index: 0, program: "ComputeBudget111111111111111111111111111111", name: "Set compute unit limit", units: null }, { index: 1, program: "Ed25519SigVerify111111111111111111111111111", name: "Verify order signature", units: null }, { index: 2, program: "EdTWA5e7CWoNJ7ZnrVeQJUjgbZTJZ9Z1DVynZEJGP1dW", name: "checkout", units: 685374 }], balances: [{ account: "Fix7ureA", owner: "Fix7ureCustomer", label: "Customer", before: "200000000", after: "160000000", delta: "-40000000" }, { account: "Fix7ureB", owner: "Fix7ureShop", label: "Shop revenue", before: "0", after: "40000000", delta: "40000000" }, { account: "Fix7ureC", owner: "Fix7ureAuth", label: "Campaign cover", before: "0", after: "40001026", delta: "40001026" }], rails: { customer: "-40000000", shop: "40000000", cover: "40001026", receipts: 1, deltas: { customer: "-40000000", shop: "40000000", cover: "40001026", receipts: 1 } } })],
  ["GET", /^\/api\/public\/stats$/, () => stats],
  ["POST", /^\/api\/public\/stats\/recompute$/, () => stats],
  ["GET", /^\/api\/public\/status$/, () => ({ cluster: "devnet", slot: 412345678, rpcOk: true, workerOk: true, lastIndexedSlot: 412345670, programId: "EdTWA5e7CWoNJ7ZnrVeQJUjgbZTJZ9Z1DVynZEJGP1dW", pmAmmProgramId: "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y", predictHash: "cd12a8a7ec8a5b4e4654a17464b730086a31c864d5901ae5be43d63bb0b3a457", skybackUpgradeAuthority: "4vcVLewwWNHr4FmFHJUJ51GcRZSgMhGnDcUTykPtTVZe", notes: ["Dev fixture status."] })],
  ["GET", /^\/api\/public\/stations/, () => ({ stations: [{ id: "KPHX", name: "Phoenix Sky Harbor International Airport", timezone: "America/Phoenix", latitude: 33.43, longitude: -112.0 }, { id: "KLAS", name: "Las Vegas Harry Reid International Airport", timezone: "America/Los_Angeles", latitude: 36.07, longitude: -115.16 }] })],
  ["POST", /^\/api\/public\/faucet$/, () => ({ signature: sig(9), amount: 1000, sol: 0.02 })],
  ["GET", /^\/api\/me$/, () => ({ userId: "u1", wallet: "Fix7ureMerchant11111111111111111111111111", email: null, orgs: [{ id: "o1", name: "Dev fixture shop", role: "owner" }], activeOrgId: "o1" })],
  ["GET", /^\/api\/campaigns$/, () => ({ campaigns: [{ ...home.live, queueTag: "selling", costSoFar: "268140000" }, { ...home.waiting, queueTag: "waiting", costSoFar: "120000000" }, { ...home.finishedYes.campaign, queueTag: "done", costSoFar: "88000000" }, { ...campaign("draft", { state: "draft" }), queueTag: "draft", costSoFar: "0" }] })],
  ["GET", /^\/api\/campaigns\/(.+)$/, (m) => ({ ...campaign(m[1]), queueTag: "selling", sales: Array.from({ length: 6 }, (_, i) => ({ receipt: `Fix7ureR${i}`, payer: `Fix7urePayer${i}1111111111111111111111111`, paid: "40000000", liability: "40000000", shortfall: i % 3 === 2 ? "0" : "40000000", spend: i % 3 === 2 ? "0" : "8299795", signature: sig(10 + i), createdAt: now - i * H, kind: "covered", state: "confirmed" })), refunds: [], evidence: null, timeline: [{ at: now - 50 * H, label: "Market created and seeded", signature: sig(20) }, { at: now - 50 * H, label: "Selling started", signature: sig(21) }], links: [campaign("x").checkout] })],
  ["GET", /^\/api\/settings$/, () => ({ email: "", telegramChatId: "", issuer: "DMTXSShtekSSKX1CevdAMfSBUJ1gyaZB8yrboTuKpPkM", attestor: "EcQLPR9bigHYwyUHHkQPwa7754GumsvPA3CiXxJLLcb", wallets: [], members: [] })],
  ["GET", /^\/api\/operations$/, () => ({ jobs: [], rpc: { ok: true, slot: 412345678 }, cursors: [], alerts: [] })],
];

const stats = { cluster: "devnet", lastIndexedSlot: 412345670, computedAt: now, checkouts: 0, customerWallets: 0, externalWallets: 0, swaps: 0, volume: "0", feesDao: "0", feesCampaign: "0", campaigns: 0, activeCampaigns: 0, markets: 0, refundsPaid: 0, refundsPaidAmount: "0", receiptsWithSwap: 0, receiptsCoveredBySurplus: 0, internalWallets: ["G9ai3C8njGKSwiBwHici4PBLsqCsgxFYfkJ3pwokoy36"] };

function quote(ok) {
  return { orderId: "x", shortfall: "40000000", input: ok ? "8384000" : "41300000", expectedCost: ok ? "8299795" : "40887000", fee: "167680", networkFeeLamports: 5000, expiresAt: now + 20, slot: 412345678, coverAvailable: ok, reason: ok ? null : "Cover not available within the cost limit" };
}

function status(id) {
  const o = orders.get(id);
  const done = o && o.t && Date.now() - o.t > 2500;
  const before = { customer: "1000000000", shop: "5200000000", cover: "1240310000", receipts: 31 };
  if (!done) return { orderId: id, state: "submitted", signature: sig(30), error: null, errorCopy: null, receiptToken: null, before, after: null, deltas: null, shortfall: null, networkFeeLamports: null };
  if (o.fail) return { orderId: id, state: "failed", signature: sig(31), error: "CoverNotAvailable", errorCopy: "Cover not available.", receiptToken: null, before, after: before, deltas: { customer: "0", shop: "0", cover: "0", receipts: 0 }, shortfall: "40000000", networkFeeLamports: 5000 };
  return { orderId: id, state: "confirmed", signature: sig(32), error: null, errorCopy: null, receiptToken: "rcpt-waiting", before, after: { customer: "960000000", shop: "5240000000", cover: "1280311026", receipts: 32 }, deltas: { customer: "-40000000", shop: "40000000", cover: "40001026", receipts: 1 }, shortfall: "40000000", networkFeeLamports: 5000 };
}

createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  let body = "";
  for await (const c of req) body += c;
  const parsed = body ? JSON.parse(body) : {};
  for (const [method, re, fn] of routes) {
    const m = url.pathname.match(re);
    if (m && req.method === method) {
      const out = await fn(m, parsed);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(out));
      return;
    }
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "dev fixture route missing", requestId: "dev", retryable: false } }));
}).listen(PORT, () => console.log(`dev fixtures on :${PORT}`));
