import * as sb from "@skyback/core";
import { internalWallets, programId } from "./config.js";
import { scanConnection } from "./chain.js";
import { q, q1 } from "./db.js";

/**
 * /stats numbers, from the program's accounts and indexed transactions only
 * (0.10). Outside wallets: payers not on the internal list (every wallet the
 * builder controls or tested with). Visitors get devnet test money from
 * Skyback's faucet, so the strictest count, self-funded wallets, also
 * excludes any wallet the faucet funded.
 */
export async function computeStats(): Promise<sb.StatsView> {
  const accounts = await scanConnection.getProgramAccounts(programId, { commitment: "confirmed" });
  const campaignDisc = Buffer.from(sb.accountDiscriminator("Campaign"));
  const receiptDisc = Buffer.from(sb.accountDiscriminator("Receipt"));
  let campaigns = 0;
  let active = 0;
  const receipts: sb.ReceiptAccount[] = [];
  for (const a of accounts) {
    const d = a.account.data;
    if (d.subarray(0, 8).equals(campaignDisc)) {
      campaigns += 1;
      if (sb.decodeCampaign(d).state === "active") active += 1;
    } else if (d.subarray(0, 8).equals(receiptDisc)) {
      receipts.push(sb.decodeReceipt(d));
    }
  }
  const covered = receipts.filter((r) => r.kind === "covered");
  const payers = [...new Set(covered.map((r) => r.payer.toBase58()))];
  const internal = new Set(internalWallets);
  const fundedByBuilder = new Set((await q<{ wallet: string }>("select distinct wallet from faucet_grants")).map((r) => r.wallet));
  const external = payers.filter((p) => !internal.has(p));
  const selfFunded = external.filter((p) => !fundedByBuilder.has(p));
  const swaps = await q<{ amount: string; detail: { input: string | null; feeDao: string | null; feeCampaign: string | null } }>("select amount, detail from position_movements where cluster = 'devnet' and kind = 'swap'");
  let volume = 0n;
  let feesDao = 0n;
  let feesCampaign = 0n;
  for (const s of swaps) {
    volume += BigInt(s.detail.input ?? s.amount);
    feesDao += BigInt(s.detail.feeDao ?? "0");
    feesCampaign += BigInt(s.detail.feeCampaign ?? "0");
  }
  const refunds = covered.filter((r) => r.refunded);
  const cursor = await q1<{ last_slot: number | null }>("select last_slot from chain_cursors where cluster = 'devnet' and address = $1", [programId.toBase58()]);
  const markets = (await q1<{ n: string }>("select count(*)::text as n from campaigns where cluster = 'devnet' and market is not null"))?.n ?? "0";
  const view: sb.StatsView = {
    cluster: "devnet",
    lastIndexedSlot: cursor?.last_slot ?? null,
    computedAt: Math.floor(Date.now() / 1000),
    checkouts: covered.length,
    customerWallets: payers.length,
    externalWallets: external.length,
    selfFundedWallets: selfFunded.length,
    swaps: swaps.length,
    volume: volume.toString(),
    feesDao: feesDao.toString(),
    feesCampaign: feesCampaign.toString(),
    campaigns,
    activeCampaigns: active,
    markets: Number(markets),
    refundsPaid: refunds.length,
    refundsPaidAmount: refunds.reduce((s, r) => s + r.conditionalPaid, 0n).toString(),
    receiptsWithSwap: covered.filter((r) => r.shortfall > 0n).length,
    receiptsCoveredBySurplus: covered.filter((r) => r.shortfall === 0n).length,
    internalWallets,
  };
  await q("insert into stats_snapshots (cluster, data, computed_at) values ('devnet', $1, now()) on conflict (cluster) do update set data = excluded.data, computed_at = now()", [view]);
  return view;
}

export async function cachedStats(): Promise<sb.StatsView> {
  const s = await q1<{ data: sb.StatsView; computed_at: Date }>("select data, computed_at from stats_snapshots where cluster = 'devnet'");
  if (s && Date.now() - s.computed_at.getTime() < 120_000) return s.data;
  return computeStats();
}

export function statsCsv(s: sb.StatsView): string {
  const rows: [string, string, string][] = [
    ["checkouts", String(s.checkouts), "Confirmed checkout transactions that created a receipt"],
    ["customer_wallets", String(s.customerWallets), "Distinct payers on those receipts"],
    ["outside_wallets", String(s.externalWallets), "Payers not on the internal list (builder and test wallets)"],
    ["self_funded_wallets", String(s.selfFundedWallets), "Outside wallets that were not funded by Skyback's test-money faucet"],
    ["swaps", String(s.swaps), "pm-AMM swaps made by campaign authorities"],
    ["volume_base_units", s.volume, "Sum of swap inputs, gross before fee"],
    ["fees_dao_base_units", s.feesDao, "DAO share of swap fees"],
    ["fees_campaign_base_units", s.feesCampaign, "Share of swap fees the campaign keeps"],
    ["campaigns", String(s.campaigns), "Campaign accounts"],
    ["active_campaigns", String(s.activeCampaigns), "Campaigns selling now"],
    ["refunds_paid", String(s.refundsPaid), "Receipts refunded"],
    ["refunds_paid_base_units", s.refundsPaidAmount, "Refund amount paid"],
    ["receipts_with_swap", String(s.receiptsWithSwap), "Receipts whose cover was bought in the checkout"],
    ["receipts_covered_by_surplus", String(s.receiptsCoveredBySurplus), "Receipts that needed no swap"],
    ["last_indexed_slot", String(s.lastIndexedSlot ?? "Unknown"), "Last indexed slot"],
  ];
  const esc = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""');
  return ["metric,value,definition", ...rows.map((r) => r.map((v) => `"${esc(v)}"`).join(","))].join("\n") + "\n";
}

