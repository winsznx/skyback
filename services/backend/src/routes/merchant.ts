import { Hono, type Context } from "hono";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import bs58 from "bs58";
import * as sb from "@skyback/core";
import { collateralMint, env, keys } from "../config.js";
import { connection, readCampaignChain } from "../chain.js";
import { createAndSeedIxs, fundAndActivateIxs, initIxs, loadStored, saveDraft } from "../campaigns.js";
import { q, q1, withOrg } from "../db.js";
import { refreshEvidence } from "../evidence.js";
import { ApiFail } from "../http.js";
import { indexTransaction } from "../indexer.js";
import { evidenceSummary } from "../receipts.js";
import { emailCallback, emailStart, logout, merchantWallet, requireOrg, requireUser, sessionFor, walletChallenge, walletVerify } from "../auth.js";
import { campaignPublic, queueTag, type CampaignRow } from "../views.js";

export const merchantRoutes = new Hono();

const body = async <T extends z.ZodTypeAny>(c: { req: { json: () => Promise<unknown> } }, schema: T): Promise<z.infer<T>> => {
  const raw = await c.req.json().catch(() => {
    throw new ApiFail(400, "BAD_JSON", "Request body must be JSON.");
  });
  const r = schema.safeParse(raw);
  if (!r.success) throw new ApiFail(400, "VALIDATION", "Invalid request.", false, r.error.flatten());
  return r.data;
};

async function audit(orgId: string | null, actor: string, action: string, target: string, detail: unknown = {}) {
  await q("insert into audit_events (org_id, actor, action, target, detail) values ($1,$2,$3,$4,$5)", [orgId, actor, action, target, detail]);
}

// ------------------------------------------------------------------ auth

merchantRoutes.post("/auth/wallet/challenge", async (c) => {
  const b = await body(c, z.object({ pubkey: z.string() }));
  return c.json(await walletChallenge(b.pubkey));
});
merchantRoutes.post("/auth/wallet/verify", async (c) => {
  const b = await body(c, z.object({ challengeId: z.string(), signature: z.string() }));
  return c.json(await walletVerify(c, b.challengeId, b.signature));
});
merchantRoutes.post("/auth/email/start", async (c) => {
  const b = await body(c, z.object({ email: z.string().max(200) }));
  return c.json(await emailStart(b.email));
});
merchantRoutes.get("/auth/email/callback", async (c) => {
  const ok = await emailCallback(c, c.req.query("token") ?? "");
  return c.redirect(ok ? `${env.APP_URL}/app` : `${env.APP_URL}/auth?expired=1`);
});
merchantRoutes.post("/auth/logout", async (c) => {
  await logout(c);
  return c.json({ ok: true });
});
merchantRoutes.get("/me", async (c) => {
  const u = await requireUser(c);
  return c.json(await sessionFor(u.userId, u.activeOrgId));
});

// ---------------------------------------------------------- organizations

merchantRoutes.post("/orgs", async (c) => {
  const u = await requireUser(c);
  const b = await body(c, z.object({ name: z.string().min(1).max(80) }));
  const org = (await q1<{ id: string }>("insert into organizations (name, owner_user_id) values ($1,$2) returning id", [b.name, u.userId]))!;
  await q("insert into memberships (org_id, user_id, role) values ($1,$2,'owner')", [org.id, u.userId]);
  await q("update sessions set active_org_id = $2 where id = $1", [u.sessionId, org.id]);
  await audit(org.id, u.userId, "org_created", org.id);
  return c.json(await sessionFor(u.userId, org.id));
});

merchantRoutes.get("/orgs/:id/members", async (c) => {
  const u = await requireOrg(c);
  if (u.orgId !== c.req.param("id")) throw new ApiFail(403, "PERMISSION_DENIED", "Not your workspace.");
  const rows = await withOrg(u.orgId, async (cl) =>
    (await cl.query("select m.user_id, m.role, m.status, u.email, (select pubkey from wallets w where w.user_id = m.user_id and revoked_at is null limit 1) as wallet from memberships m join users u on u.id = m.user_id where m.org_id = $1", [u.orgId])).rows,
  );
  const invites = await withOrg(u.orgId, async (cl) => (await cl.query("select id, email, role, expires_at, accepted_at from invitations where org_id = $1 order by created_at desc", [u.orgId])).rows);
  return c.json({ members: rows, invitations: invites });
});

merchantRoutes.post("/orgs/:id/invitations", async (c) => {
  const u = await requireOrg(c, ["owner"]);
  const b = await body(c, z.object({ email: z.string().email(), role: z.enum(["owner", "finance", "operator", "resolver"]) }));
  const token = bs58.encode(randomBytes(24));
  await withOrg(u.orgId, (cl) => cl.query("insert into invitations (org_id, email, role, token_hash, expires_at) values ($1,$2,$3,$4, now() + interval '7 days')", [u.orgId, b.email.toLowerCase(), b.role, bytesToHex(sha256(new TextEncoder().encode(token)))]));
  await audit(u.orgId, u.userId, "invite", b.email, { role: b.role });
  const { sendEmail } = await import("../notify.js");
  const sent = await sendEmail(b.email, "You're invited to a Skyback workspace", `Accept: ${env.APP_URL}/auth?invite=${token}`);
  return c.json({ invited: true, emailSent: sent, acceptUrl: sent ? null : `${env.APP_URL}/auth?invite=${token}` });
});

merchantRoutes.post("/invitations/accept", async (c) => {
  const u = await requireUser(c);
  const b = await body(c, z.object({ token: z.string() }));
  const inv = await q1<{ id: string; org_id: string; role: string; expires_at: Date; accepted_at: Date | null }>("select * from invitations where token_hash = $1", [bytesToHex(sha256(new TextEncoder().encode(b.token)))]);
  if (!inv || inv.accepted_at) throw new ApiFail(404, "NOT_FOUND", "This invitation is expired");
  if (inv.expires_at < new Date()) throw new ApiFail(410, "EXPIRED", "This invitation is expired");
  await q("insert into memberships (org_id, user_id, role) values ($1,$2,$3) on conflict (org_id, user_id) do update set role = excluded.role, status = 'active'", [inv.org_id, u.userId, inv.role]);
  await q("update invitations set accepted_at = now() where id = $1", [inv.id]);
  await q("update sessions set active_org_id = $2 where id = $1", [u.sessionId, inv.org_id]);
  return c.json(await sessionFor(u.userId, inv.org_id));
});

merchantRoutes.patch("/orgs/:id/members/:userId", async (c) => {
  const u = await requireOrg(c, ["owner"]);
  const b = await body(c, z.object({ role: z.enum(["owner", "finance", "operator", "resolver"]) }));
  const target = c.req.param("userId");
  if (b.role !== "owner") {
    const owners = await q1<{ n: string }>("select count(*)::text as n from memberships where org_id = $1 and role = 'owner' and status = 'active' and user_id <> $2", [u.orgId, target]);
    if (Number(owners?.n ?? 0) === 0) throw new ApiFail(409, "LAST_OWNER", "A workspace needs at least one owner.");
  }
  await q("update memberships set role = $3 where org_id = $1 and user_id = $2", [u.orgId, target, b.role]);
  await audit(u.orgId, u.userId, "role_changed", target, { role: b.role });
  return c.json({ ok: true });
});

merchantRoutes.delete("/orgs/:id/members/:userId", async (c) => {
  const u = await requireOrg(c, ["owner"]);
  const target = c.req.param("userId");
  const owners = await q1<{ n: string }>("select count(*)::text as n from memberships where org_id = $1 and role = 'owner' and status = 'active' and user_id <> $2", [u.orgId, target]);
  if (Number(owners?.n ?? 0) === 0) throw new ApiFail(409, "LAST_OWNER", "A workspace needs at least one owner.");
  await q("update memberships set status = 'removed' where org_id = $1 and user_id = $2", [u.orgId, target]);
  await audit(u.orgId, u.userId, "member_removed", target);
  return c.json({ ok: true });
});

// -------------------------------------------------------------- campaigns

async function orgCampaign(orgId: string, id: string): Promise<CampaignRow> {
  const row = await withOrg(orgId, async (cl) => (await cl.query<CampaignRow>("select * from campaigns where id = $1", [id])).rows[0]);
  if (!row) throw new ApiFail(404, "NOT_FOUND", "Campaign not found.");
  return row;
}

merchantRoutes.get("/campaigns", async (c) => {
  const u = await requireOrg(c);
  const rows = await withOrg(u.orgId, async (cl) => (await cl.query<CampaignRow>("select * from campaigns order by created_at desc limit 200")).rows);
  const campaigns = await Promise.all(
    rows.map(async (r) => {
      const v = await campaignPublic(r);
      const open = Number(v.cover.liabilityOpen ?? "0") > 0;
      return { ...v, queueTag: queueTag(v.state, v.outcome, open), costSoFar: v.counts.spendTotal };
    }),
  );
  return c.json({ campaigns });
});

const draftSchema = z.object({
  merchantName: z.string().min(1).max(60),
  itemLabel: z.string().min(1).max(60),
  stationId: z.string().regex(/^[A-Z0-9]{3,5}$/),
  stationName: z.string().min(1).max(120),
  timezone: z.string().min(1).max(60),
  comparator: z.enum(["ANY_AT_OR_ABOVE", "ANY_AT_OR_BELOW"]),
  thresholdMilliC: z.string().regex(/^-?\d{1,6}$/),
  obsStart: z.number().int(),
  obsEnd: z.number().int(),
  salesClose: z.number().int(),
  refundBps: z.number().int().min(1).max(10_000),
  paid: z.string().regex(/^\d+$/),
  eligible: z.string().regex(/^\d+$/),
  maxLiability: z.string().regex(/^\d+$/),
  maxSpendTotal: z.string().regex(/^\d+$/),
  maxOrderLiability: z.string().regex(/^\d+$/),
  maxCostBps: z.number().int().min(1).max(10_000),
  initialPriceBps: z.number().int().min(100).max(9_900),
  seedAmount: z.string().regex(/^\d+$/),
  fundAmount: z.string().regex(/^\d+$/),
  reviewWindowSecs: z.number().int().min(3600).default(21_600),
  attestGraceSecs: z.number().int().min(3600).default(259_200),
  challengeSecs: z.number().int().min(60).default(7_200),
});

merchantRoutes.post("/campaigns", async (c) => {
  const u = await requireOrg(c, ["owner", "operator"]);
  const b = await body(c, draftSchema);
  const now = Math.floor(Date.now() / 1000);
  if (b.salesClose > b.obsStart - 3600) throw new ApiFail(422, "InvalidTimeLayout", "Sales close time must precede the observation window by at least 1 hour.");
  if (b.obsEnd <= b.obsStart) throw new ApiFail(422, "InvalidTimeLayout", "The weather window must end after it starts.");
  if (b.salesClose <= now + 600) throw new ApiFail(422, "InvalidTimeLayout", "Sales must stay open for at least 10 minutes.");
  if (BigInt(b.eligible) > BigInt(b.paid)) throw new ApiFail(422, "InvalidConfig", "The refund base cannot exceed the price.");
  const merchant = await merchantWallet(u.userId);
  const d = await saveDraft({
    orgId: u.orgId,
    merchant,
    funder: merchant,
    merchantName: b.merchantName,
    itemLabel: b.itemLabel,
    stationId: b.stationId,
    stationName: b.stationName,
    timezone: b.timezone,
    comparator: b.comparator,
    thresholdMilliC: BigInt(b.thresholdMilliC),
    obsStart: BigInt(b.obsStart),
    obsEnd: BigInt(b.obsEnd),
    salesOpen: BigInt(now - 60),
    salesClose: BigInt(b.salesClose),
    reviewWindow: BigInt(b.reviewWindowSecs),
    attestGrace: BigInt(b.attestGraceSecs),
    challengeSecs: BigInt(b.challengeSecs),
    refundBps: b.refundBps,
    initialPriceBps: b.initialPriceBps,
    maxCostBps: b.maxCostBps,
    maxLiability: BigInt(b.maxLiability),
    maxSpendTotal: BigInt(b.maxSpendTotal),
    maxOrderLiability: BigInt(b.maxOrderLiability),
    paid: BigInt(b.paid),
    eligible: BigInt(b.eligible),
    seedAmount: BigInt(b.seedAmount),
    fundAmount: BigInt(b.fundAmount),
    demoRole: null,
  });
  await audit(u.orgId, u.userId, "campaign_draft", d.id);
  const row = await orgCampaign(u.orgId, d.id);
  const v = await campaignPublic(row, null);
  return c.json({ id: d.id, address: d.address, terms: v.terms, termsHash: d.termsHash, linkId: d.linkId });
});

merchantRoutes.get("/campaigns/:id", async (c) => {
  const u = await requireOrg(c);
  const row = await orgCampaign(u.orgId, c.req.param("id"));
  const v = await campaignPublic(row);
  const sales = await q<{ address: string; payer: string; paid: string; liability: string; shortfall: string; spend: string; signature: string; created_at: Date; kind: string; refunded: boolean; remaining_liability: string; refund_signature: string | null }>(
    "select * from receipts where campaign_address = $1 order by created_at desc limit 500",
    [row.address],
  );
  const chain = await readCampaignChain(new PublicKey(row.address)).catch(() => null);
  const outcome = chain?.account.outcome ?? "none";
  const vault = chain?.refundVault ?? 0n;
  let runningVault = vault;
  const refunds = sales
    .filter((s) => s.kind === "covered")
    .reverse()
    .map((s) => {
      const due = BigInt(s.remaining_liability);
      let state: "due" | "paid" | "waiting_for_funds" | "not_due" = "not_due";
      if (s.refunded) state = "paid";
      else if (outcome === "yes" && due > 0n) {
        state = runningVault >= due ? "due" : "waiting_for_funds";
        if (state === "due") runningVault -= due;
      }
      return { receipt: s.address, payer: s.payer, due: s.remaining_liability, paid: s.refunded ? s.liability : "0", state, signature: s.refund_signature };
    });
  const timeline = await q<{ at: Date; label: string; signature: string | null }>(
    `select block_time as at, kind as label, signature from position_movements where campaign_address = $1 and kind in ('claim')
     union all select attested_at, 'attestation', attest_signature from resolutions where campaign_id = $2 and attested_at is not null
     union all select resolved_at, 'resolution', resolve_signature from resolutions where campaign_id = $2 and resolved_at is not null
     order by 1`,
    [row.address, row.id],
  );
  const links = await withOrg(u.orgId, async (cl) => (await cl.query("select id, item_label, paid, eligible, expires_at, disabled_at from checkout_links where campaign_id = $1 order by created_at", [row.id])).rows);
  return c.json({
    ...v,
    queueTag: queueTag(v.state, v.outcome, refunds.some((r) => r.state !== "paid" && r.state !== "not_due")),
    sales: sales.map((s) => ({ receipt: s.address, payer: s.payer, paid: s.paid, liability: s.liability, shortfall: s.shortfall, spend: s.spend, signature: s.signature, createdAt: Math.floor(s.created_at.getTime() / 1000), kind: s.kind, state: s.refunded ? "refunded" : "confirmed" })),
    refunds,
    evidence: await evidenceSummary(row.id),
    timeline: [
      { at: Number(v.terms.salesClose), label: "Sales close", signature: null },
      { at: v.terms.obsStart, label: "Weather window opens", signature: null },
      { at: v.terms.obsEnd, label: "Weather window closes", signature: null },
      { at: v.terms.endTs, label: "Market ends", signature: null },
      ...timeline.map((t) => ({ at: Math.floor(new Date(t.at).getTime() / 1000), label: t.label, signature: t.signature })),
    ].sort((a, b) => a.at - b.at),
    links: links.map((l: { id: string; item_label: string; paid: string; eligible: string; expires_at: Date | null; disabled_at: Date | null }) => ({ linkId: l.id, itemLabel: l.item_label, paid: l.paid, eligible: l.eligible, refund: sb.liabilityOf(BigInt(l.eligible), v.terms.refundBps).toString(), currency: "mUSDC", expiresAt: l.expires_at ? Math.floor(l.expires_at.getTime() / 1000) : null, disabled: l.disabled_at !== null })),
  });
});

const planSchema = z.object({
  action: z.enum(["init", "create_and_seed", "fund_and_activate", "pause", "resume", "close_sales", "top_up_refunds", "reconcile_and_close", "withdraw_surplus", "set_caps", "set_issuer", "set_attestor", "claim_proceeds", "fund_treasury"]),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
});

/** Every merchant transaction is built here and its message hash recorded; submit accepts only those. */
async function planTx(orgId: string, campaignId: string | null, feePayer: PublicKey, ixs: TransactionInstruction[], purpose: string, description: string) {
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer, blockhash, lastValidBlockHeight }).add(...ixs);
  const message = tx.serializeMessage();
  await q("insert into tx_attempts (org_id, cluster, purpose, campaign_id, message_hash, blockhash, last_valid_height, size_bytes) values ($1,'devnet',$2,$3,$4,$5,$6,$7)", [orgId, purpose, campaignId, bytesToHex(sha256(message)), blockhash, lastValidBlockHeight, message.length + 65]);
  return { transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"), format: "legacy" as const, expectedSigners: [feePayer.toBase58()], description };
}

merchantRoutes.post("/campaigns/:id/plan", async (c) => {
  const u = await requireOrg(c, ["owner", "finance"]);
  const b = await body(c, planSchema);
  const row = await orgCampaign(u.orgId, c.req.param("id"));
  const wallet = await merchantWallet(u.userId);
  if (row.merchant !== wallet.toBase58()) throw new ApiFail(403, "WRONG_WALLET", "Only the campaign's merchant wallet can sign this.");
  const s = await loadStored(row.id);
  const addrs = sb.campaignAddresses(wallet, BigInt(s.nonce), collateralMint);
  const p = b.params ?? {};
  const amount = (k: string) => {
    const v = p[k];
    if (typeof v !== "string" || !/^\d+$/.test(v) || BigInt(v) === 0n) throw new ApiFail(400, "VALIDATION", `${k} must be a positive amount in base units.`);
    return BigInt(v);
  };
  let ixs: TransactionInstruction[];
  let description: string;
  switch (b.action) {
    case "init":
      ixs = initIxs(s);
      description = "Create the campaign account with its terms hash.";
      break;
    case "create_and_seed":
      ixs = createAndSeedIxs(s);
      description = "Create market and seed. Fund cover within 120 seconds.";
      break;
    case "fund_and_activate":
      ixs = fundAndActivateIxs(s);
      description = "Fund cover and start selling.";
      break;
    case "pause":
    case "resume":
      ixs = [sb.merchantActionIx(b.action, wallet, addrs.campaign)];
      description = b.action === "pause" ? "Pause sales" : "Resume sales";
      break;
    case "close_sales":
      ixs = [sb.closeSalesIx(wallet, addrs.campaign)];
      description = "Close sales";
      break;
    case "fund_treasury":
      ixs = [sb.fundIx({ funder: wallet, funderAccount: sb.ata(collateralMint, wallet), campaign: addrs.campaign, destination: addrs.treasuryCollateral, collateralMint, amount: amount("amount") })];
      description = "Fund cover";
      break;
    case "top_up_refunds":
      ixs = [sb.fundIx({ funder: wallet, funderAccount: sb.ata(collateralMint, wallet), campaign: addrs.campaign, destination: addrs.refundVault, collateralMint, amount: amount("amount"), refundVault: true })];
      description = "Add refund funds";
      break;
    case "claim_proceeds":
      ixs = [sb.computeLimitIx(400_000), sb.claimProceedsIx(wallet, addrs, collateralMint)];
      description = "Claim market proceeds";
      break;
    case "reconcile_and_close":
      ixs = [sb.reconcileIx(wallet, addrs.campaign)];
      description = "Reconcile and close";
      break;
    case "withdraw_surplus":
      ixs = [sb.withdrawSurplusIx({ merchant: wallet, addrs, revenueAccount: sb.ata(collateralMint, wallet), collateralMint, amount: amount("amount"), fromRefundVault: p.fromRefundVault === true })];
      description = "Withdraw available surplus";
      break;
    case "set_caps":
      ixs = [sb.setCapsIx({ merchant: wallet, campaign: addrs.campaign, maxLiability: amount("maxLiability"), maxSpendTotal: amount("maxSpendTotal"), maxOrderLiability: amount("maxOrderLiability"), maxCostBps: Number(p.maxCostBps) })];
      description = "Tighten caps";
      break;
    case "set_issuer":
    case "set_attestor": {
      const k = new PublicKey(String(p.key ?? (b.action === "set_issuer" ? keys.issuer.publicKey : keys.attestor.publicKey).toBase58()));
      ixs = [sb.setKeyIx(b.action, wallet, addrs.campaign, k)];
      description = b.action === "set_issuer" ? "Rotate order issuer" : "Change attestor";
      break;
    }
  }
  await audit(u.orgId, u.userId, `plan_${b.action}`, row.id);
  return c.json(await planTx(u.orgId, row.id, wallet, ixs, b.action, description));
});

merchantRoutes.post("/transactions/submit", async (c) => {
  const u = await requireOrg(c, ["owner", "finance"]);
  const b = await body(c, z.object({ signedTransaction: z.string().max(4000) }));
  const tx = Transaction.from(Buffer.from(b.signedTransaction, "base64"));
  const hash = bytesToHex(sha256(tx.serializeMessage()));
  const attempt = await q1<{ id: string; campaign_id: string | null; purpose: string; last_valid_height: number }>("select id, campaign_id, purpose, last_valid_height from tx_attempts where org_id = $1 and message_hash = $2 and signature is null", [u.orgId, hash]);
  if (!attempt) throw new ApiFail(409, "UNKNOWN_TRANSACTION", "This transaction was not prepared by Skyback.");
  if (!tx.verifySignatures()) throw new ApiFail(400, "BAD_SIGNATURE", "Signature declined. Nothing was changed.");
  let sig: string;
  try {
    sig = await connection.sendRawTransaction(tx.serialize(), { preflightCommitment: "confirmed", maxRetries: 5 });
  } catch (e) {
    const name = sb.parseSkybackError(null, (e as { logs?: string[] }).logs);
    return c.json({ signature: null, ok: false, error: name ?? "SIMULATION_FAILED", errorCopy: name ? sb.CUSTOMER_COPY[name] ?? name : "Nothing was sent." });
  }
  await q("update tx_attempts set signature = $2, status = 'submitted', submitted_at = now() where id = $1", [attempt.id, sig]);
  const res = await sb.confirmSignature(connection, sig, attempt.last_valid_height).catch(() => null);
  const ok = res !== null && res.err === null;
  await q("update tx_attempts set status = $2, confirmed_at = now() where id = $1", [attempt.id, res === null ? "unknown" : ok ? "confirmed" : "failed"]);
  if (attempt.campaign_id && ok) {
    const map: Record<string, string> = { create_and_seed: "market_ready", fund_and_activate: "active", pause: "paused", resume: "active", close_sales: "sales_closed", reconcile_and_close: "closed" };
    if (map[attempt.purpose]) await q("update campaigns set state = $2 where id = $1", [attempt.campaign_id, map[attempt.purpose]]);
    await indexTransaction(sig).catch(() => undefined);
  }
  return c.json({ signature: sig, ok, error: ok ? null : res === null ? "UNKNOWN" : JSON.stringify(res.err), errorCopy: ok ? null : res === null ? "We can't tell if this went through. Check the transaction before you try again." : "The transaction failed. Nothing changed." });
});

merchantRoutes.post("/campaigns/:id/checkout-links", async (c) => {
  const u = await requireOrg(c, ["owner", "operator"]);
  const row = await orgCampaign(u.orgId, c.req.param("id"));
  const b = await body(c, z.object({ itemLabel: z.string().min(1).max(60), paid: z.string().regex(/^\d+$/), eligible: z.string().regex(/^\d+$/), expiresAt: z.number().int().nullable().optional() }));
  if (BigInt(b.eligible) > BigInt(b.paid) || BigInt(b.paid) === 0n) throw new ApiFail(422, "InvalidConfig", "The refund base cannot exceed the price.");
  const id = bs58.encode(randomBytes(12));
  await withOrg(u.orgId, (cl) => cl.query("insert into checkout_links (id, org_id, campaign_id, item_label, paid, eligible, expires_at) values ($1,$2,$3,$4,$5,$6,$7)", [id, u.orgId, row.id, b.itemLabel, b.paid, b.eligible, b.expiresAt ? new Date(b.expiresAt * 1000) : null]));
  await audit(u.orgId, u.userId, "link_created", id);
  return c.json({ linkId: id, itemLabel: b.itemLabel, paid: b.paid, eligible: b.eligible, refund: sb.liabilityOf(BigInt(b.eligible), Number(row.terms.refundBps)).toString(), currency: "mUSDC", expiresAt: b.expiresAt ?? null });
});

async function disableLink(c: Context) {
  const u = await requireOrg(c, ["owner", "operator"]);
  await withOrg(u.orgId, (cl) => cl.query("update checkout_links set disabled_at = now() where id = $1", [c.req.param("id")]));
  await audit(u.orgId, u.userId, "link_disabled", c.req.param("id") ?? "");
  return c.json({ ok: true });
}
merchantRoutes.patch("/checkout-links/:id", disableLink);
merchantRoutes.post("/checkout-links/:id", disableLink);

merchantRoutes.post("/receipts/:address/return", async (c) => {
  const u = await requireOrg(c, ["owner", "finance"]);
  const b = await body(c, z.object({ amount: z.string().regex(/^\d+$/), eligibleReduction: z.string().regex(/^\d+$/) }));
  const rec = await withOrg(u.orgId, async (cl) => (await cl.query<{ address: string; campaign_address: string; payer: string }>("select address, campaign_address, payer from receipts where address = $1", [c.req.param("address")])).rows[0]);
  if (!rec) throw new ApiFail(404, "NOT_FOUND", "Receipt not found.");
  const wallet = await merchantWallet(u.userId);
  const nonce = BigInt("0x" + randomBytes(8).toString("hex"));
  const receipt = new PublicKey(rec.address);
  const ix = sb.ordinaryReturnIx({ merchant: wallet, merchantToken: sb.ata(collateralMint, wallet), campaign: new PublicKey(rec.campaign_address), receipt, payer: new PublicKey(rec.payer), returnRecord: sb.returnPda(receipt, nonce), collateralMint, nonce, amount: BigInt(b.amount), eligibleReduction: BigInt(b.eligibleReduction) });
  const row = await q1<{ id: string }>("select id from campaigns where address = $1", [rec.campaign_address]);
  return c.json(await planTx(u.orgId, row?.id ?? null, wallet, [ix], "ordinary_return", "Start ordinary return"));
});

merchantRoutes.post("/campaigns/:id/evidence/refresh", async (c) => {
  const u = await requireOrg(c, ["owner", "operator", "resolver"]);
  const row = await orgCampaign(u.orgId, c.req.param("id"));
  await refreshEvidence(row.id);
  return c.json(await evidenceSummary(row.id));
});

merchantRoutes.get("/reports/reconciliation", async (c) => {
  const u = await requireOrg(c, ["owner", "finance"]);
  const campaign = c.req.query("campaign");
  const rows = await withOrg(u.orgId, async (cl) =>
    (
      await cl.query(
        `select r.address as receipt, c.address as campaign, r.kind, r.payer, r.paid, r.eligible, r.liability, r.remaining_liability, r.shortfall, r.spend, r.shares_added, r.ordinary_returned, r.conditional_paid, r.refunded, r.signature, r.refund_signature, r.commitment, r.created_at
         from receipts r join campaigns c on c.address = r.campaign_address where ($1::uuid is null or c.id = $1::uuid) order by r.created_at`,
        [campaign && /^[0-9a-f-]{36}$/.test(campaign) ? campaign : null],
      )
    ).rows,
  );
  if (c.req.query("format") === "json") return c.json({ generatedAt: new Date().toISOString(), rows });
  const cols = ["receipt", "campaign", "kind", "payer", "paid", "eligible", "liability", "remaining_liability", "shortfall", "spend", "shares_added", "ordinary_returned", "conditional_paid", "refunded", "signature", "refund_signature", "commitment", "created_at"];
  const esc = (v: unknown) => {
    const s = v instanceof Date ? v.toISOString() : String(v ?? "");
    return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
  };
  c.header("content-type", "text/csv; charset=utf-8");
  c.header("content-disposition", `attachment; filename="skyback-reconciliation-${new Date().toISOString().slice(0, 10)}.csv"`);
  return c.body([`# generated ${new Date().toISOString()}; amounts in base units (6 decimals); devnet test mUSDC`, cols.join(","), ...rows.map((r: Record<string, unknown>) => cols.map((k) => esc(r[k])).join(","))].join("\n") + "\n");
});

merchantRoutes.get("/settings", async (c) => {
  const u = await requireOrg(c);
  const n = await withOrg(u.orgId, async (cl) => (await cl.query<{ email: string | null; telegram_chat_id: string | null; events: string[] }>("select email, telegram_chat_id, events from notification_settings where org_id = $1", [u.orgId])).rows[0]);
  const wallets = await q<{ pubkey: string; purpose: string; verified_at: Date }>("select pubkey, purpose, verified_at from wallets where user_id = $1 and revoked_at is null", [u.userId]);
  const members = await q<{ user_id: string; role: string; status: string; email: string | null; wallet: string | null }>(
    "select m.user_id, m.role, m.status, us.email, (select pubkey from wallets w where w.user_id = m.user_id and revoked_at is null limit 1) as wallet from memberships m join users us on us.id = m.user_id where m.org_id = $1",
    [u.orgId],
  );
  return c.json({
    email: n?.email ?? null,
    telegramChatId: n?.telegram_chat_id ?? null,
    events: n?.events ?? ["sale", "cover_low", "evidence_ready", "refund_due"],
    emailEnabled: Boolean(env.EMAIL_API_KEY),
    telegramEnabled: Boolean(env.TELEGRAM_BOT_TOKEN),
    issuer: keys.issuer.publicKey.toBase58(),
    attestor: keys.attestor.publicKey.toBase58(),
    wallets: wallets.map((w) => ({ pubkey: w.pubkey, purpose: w.purpose, verifiedAt: Math.floor(w.verified_at.getTime() / 1000) })),
    members: members.map((m) => ({ userId: m.user_id, label: m.email ?? m.wallet ?? m.user_id, role: m.role, status: m.status })),
    widgetSnippet: `<div data-skyback-link="LINK_ID"></div>\n<script src="${env.APP_URL}/widget.js" async></script>`,
  });
});

merchantRoutes.put("/settings", async (c) => {
  const u = await requireOrg(c, ["owner"]);
  const b = await body(c, z.object({ email: z.string().email().nullable(), telegramChatId: z.string().regex(/^-?\d{3,20}$/).nullable(), events: z.array(z.enum(["sale", "cover_low", "evidence_ready", "refund_due"])).optional() }));
  const events = b.events ?? ["sale", "cover_low", "evidence_ready", "refund_due"];
  await withOrg(u.orgId, (cl) => cl.query("insert into notification_settings (org_id, email, telegram_chat_id, events) values ($1,$2,$3,$4) on conflict (org_id) do update set email = excluded.email, telegram_chat_id = excluded.telegram_chat_id, events = excluded.events", [u.orgId, b.email, b.telegramChatId, events]));
  return c.json({ ok: true });
});

async function requireOperator(c: Context) {
  const token = c.req.header("x-operator-token");
  if (env.OPERATOR_TOKEN && token === env.OPERATOR_TOKEN) return;
  const u = await requireOrg(c, ["owner"]).catch(() => null);
  if (!u) throw new ApiFail(403, "PERMISSION_DENIED", "Operators only.");
}

merchantRoutes.get("/operations", async (c) => {
  await requireOperator(c);
  const [jobs, cursors, failures] = await Promise.all([
    q<{ job_key: string; type: string; status: string; attempts: number; last_error: string | null; next_retry: Date }>("select job_key, type, status, attempts, last_error, next_retry from job_runs order by updated_at desc limit 50"),
    q<{ address: string; last_slot: number | null; updated_at: Date }>("select address, last_slot, updated_at from chain_cursors"),
    q<{ signature: string | null; purpose: string; error_code: string | null; created_at: Date }>("select signature, purpose, error_code, created_at from tx_attempts where status in ('failed','unknown') order by created_at desc limit 50"),
  ]);
  const slot = await connection.getSlot().catch(() => null);
  return c.json({
    jobs: jobs.map((j) => ({ id: j.job_key, type: j.type, status: j.status, attempts: j.attempts, lastError: j.last_error, nextRetry: Math.floor(j.next_retry.getTime() / 1000) })),
    rpc: { ok: slot !== null, slot },
    cursors: cursors.map((x) => ({ address: x.address, lastSlot: x.last_slot, updatedAt: Math.floor(x.updated_at.getTime() / 1000) })),
    alerts: failures.map((f) => ({ at: Math.floor(f.created_at.getTime() / 1000), text: `${f.purpose} ${f.error_code ?? "unknown"} ${f.signature ?? ""}`.trim() })),
  });
});

/** Re-queues a read job. Never runs an unrestricted financial operation. */
merchantRoutes.post("/operations/jobs/:id/retry", async (c) => {
  await requireOperator(c);
  await q("update job_runs set status = 'queued', next_retry = now(), updated_at = now() where job_key = $1", [c.req.param("id")]);
  return c.json({ queued: true });
});
