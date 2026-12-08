import { PublicKey } from "@solana/web3.js";
import * as sb from "@skyback/core";
import { coverView, readCampaignChain, type CampaignChain } from "./chain.js";
import { q, q1 } from "./db.js";

export interface CampaignRow {
  id: string;
  org_id: string | null;
  address: string;
  merchant: string;
  terms: sb.CampaignTerms & { headline?: string; merchantLogoUrl?: string | null };
  terms_hash: string;
  demo_role: sb.CampaignPublic["demoRole"];
  checkout_paid: string | null;
  checkout_eligible: string | null;
  state: string;
  outcome: string;
  market: string | null;
  authority: string | null;
  created_at: Date;
}

export const LIQUIDITY_DISCLOSURE = "The demo's cover is funded by the builder's test wallet. A shop that funds its own cover keeps part of the risk.";

export function termsView(row: CampaignRow, chain: CampaignChain | null): sb.CampaignTermsView {
  const t = row.terms;
  const a = chain?.account;
  return {
    merchantName: t.merchantName,
    merchantLogoUrl: t.merchantLogoUrl ?? null,
    itemLabel: t.itemLabel,
    headline: sb.headlineFor(t),
    stationId: t.stationId,
    stationName: t.stationName,
    timezone: t.timezone,
    comparator: t.comparator,
    thresholdMilliC: t.thresholdMilliC,
    obsStart: Number(t.obsStart),
    obsEnd: Number(t.obsEnd),
    salesOpen: Number(t.salesOpen),
    salesClose: Number(t.salesClose),
    endTs: a ? Number(a.endTs) : Number(t.obsEnd) + Number(t.reviewWindowSecs),
    attestBy: a ? Number(a.attestBy) : Number(t.obsEnd) + Number(t.reviewWindowSecs) + Number(t.attestGraceSecs),
    challengeSecs: Number(t.challengeSecs),
    refundBps: Number(t.refundBps),
    maxCostBps: Number(t.maxCostBps),
    termsHash: row.terms_hash,
    termsCanonical: Object.fromEntries(sb.TERMS_FIELDS.map((k) => [k, String(t[k])])),
  };
}

export async function linkFor(campaignId: string): Promise<sb.CheckoutOffer | null> {
  const l = await q1<{ id: string; item_label: string; paid: string; eligible: string; expires_at: Date | null }>(
    "select id, item_label, paid, eligible, expires_at from checkout_links where campaign_id = $1 and disabled_at is null and (expires_at is null or expires_at > now()) order by created_at limit 1",
    [campaignId],
  );
  return l ? offerOf(l) : null;
}

export function offerOf(l: { id: string; item_label: string; paid: string; eligible: string; expires_at: Date | null }, refundBps = 10_000): sb.CheckoutOffer {
  return {
    linkId: l.id,
    itemLabel: l.item_label,
    paid: l.paid,
    eligible: l.eligible,
    refund: sb.liabilityOf(BigInt(l.eligible), refundBps).toString(),
    currency: "mUSDC",
    expiresAt: l.expires_at ? Math.floor(l.expires_at.getTime() / 1000) : null,
  };
}

export async function campaignPublic(row: CampaignRow, chainIn?: CampaignChain | null): Promise<sb.CampaignPublic> {
  const chain = chainIn === undefined ? await readCampaignChain(new PublicKey(row.address)).catch(() => null) : chainIn;
  const a = chain?.account;
  const cover: sb.CoverView = chain
    ? await coverView(chain)
    : { liabilityOpen: null as unknown as string, yesBalance: null as unknown as string, capacity: null, roomBps: null, priceMicros: null, stamp: { slot: null, readAt: Math.floor(Date.now() / 1000) } };
  const link = await linkFor(row.id);
  if (link && a) link.refund = sb.liabilityOf(BigInt(link.eligible), a.refundBps).toString();
  const latest = await q1<{ signature: string }>("select signature from receipts where campaign_address = $1 and signature is not null order by created_at desc limit 1", [row.address]);
  return {
    id: row.id,
    address: row.address,
    cluster: "devnet",
    state: (a?.state ?? row.state) as sb.CampaignStateView,
    outcome: a?.outcome ?? (row.outcome as "none" | "yes" | "no"),
    resolvedBy: a?.resolvedBy ?? "none",
    terms: termsView(row, chain),
    market: chain?.addrs.market.toBase58() ?? row.market ?? "",
    authority: chain?.addrs.authority.toBase58() ?? row.authority ?? "",
    cover,
    counts: {
      receipts: a ? Number(a.receipts) : 0,
      refundsPaid: a ? Number(a.refundsPaidCount) : 0,
      paidTotal: a?.paidTotal.toString() ?? "0",
      liabilityTotal: a?.liabilityTotal.toString() ?? "0",
      spendTotal: a?.spendTotal.toString() ?? "0",
      sharesBought: a?.sharesBought.toString() ?? "0",
    },
    checkout: link,
    liquidityDisclosure: LIQUIDITY_DISCLOSURE,
    demoRole: row.demo_role,
    latestSignature: latest?.signature ?? null,
  };
}

export async function campaignById(id: string): Promise<CampaignRow | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  return q1<CampaignRow>("select * from campaigns where id = $1", [id]);
}

/**
 * The newest campaign for a demo role. Live and rollback must be payable right
 * now (active, sales still open); a draft or half-launched campaign is never shown.
 */
export async function demoCampaign(role: string): Promise<CampaignRow | null> {
  if (role === "live" || role === "rollback") {
    return q1<CampaignRow>(
      "select * from campaigns where demo_role = $1 and cluster = 'devnet' and state = 'active' and (terms->>'salesClose')::bigint > extract(epoch from now()) order by created_at desc limit 1",
      [role],
    );
  }
  return q1<CampaignRow>("select * from campaigns where demo_role = $1 and cluster = 'devnet' order by created_at desc limit 1", [role]);
}

export async function demoCampaigns(role: string, limit = 5): Promise<CampaignRow[]> {
  return q<CampaignRow>("select * from campaigns where demo_role = $1 and cluster = 'devnet' order by created_at desc limit $2", [role, limit]);
}

export function queueTag(state: string, outcome: string, refundsOpen: boolean): sb.CampaignQueueTag {
  if (state === "draft" || state === "market_ready") return "draft";
  if (state === "active") return "selling";
  if (state === "paused") return "attention";
  if (state === "sales_closed") return "waiting";
  if (state === "resolved" && outcome === "yes" && refundsOpen) return "attention";
  return "done";
}
