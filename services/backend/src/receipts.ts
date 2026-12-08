import { PublicKey, Transaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import * as sb from "@skyback/core";
import { collateralMint, keys } from "./config.js";
import { connection, readCampaignChain } from "./chain.js";
import { q, q1 } from "./db.js";
import { ApiFail } from "./http.js";
import { receiptTokenHash } from "./tokens.js";
import { campaignPublic, type CampaignRow } from "./views.js";
import { formatCelsius } from "@skyback/core";

function dayName(unix: number, tz: string) {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: tz }).format(new Date(unix * 1000));
}
function dayTime(unix: number, tz: string) {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz }).format(new Date(unix * 1000)).replace(",", "");
}

export async function evidenceSummary(campaignId: string): Promise<sb.EvidenceSummary | null> {
  const ev = await q1<{ id: string; label: string; accepted_count: number; rejected_count: number; extreme_milli_c: number | null; extreme_at: string | null; evidence_hash: string; evaluated_side: string | null; complete: boolean; reasons: string[] }>(
    "select * from evidence_sets where campaign_id = $1 and superseded_by is null order by version desc limit 1",
    [campaignId],
  );
  const res = await q1<{ attest_signature: string | null; attested_at: Date | null; challenge_end: Date | null; resolve_signature: string | null; resolved_at: Date | null }>("select * from resolutions where campaign_id = $1", [campaignId]);
  if (!ev) return null;
  const t = (d: Date | null | undefined) => (d ? Math.floor(d.getTime() / 1000) : null);
  return {
    label: ev.label as "live" | "historical-replay",
    readings: ev.accepted_count,
    rejected: ev.rejected_count,
    extremeMilliC: ev.extreme_milli_c === null ? null : String(ev.extreme_milli_c),
    extremeAt: ev.extreme_at,
    evidenceHash: ev.evidence_hash,
    evaluatedSide: (ev.evaluated_side as "yes" | "no" | null) ?? null,
    complete: ev.complete,
    reasons: ev.reasons,
    rawUrl: `/api/public/evidence/${ev.id}`,
    attestedAt: t(res?.attested_at),
    attestSignature: res?.attest_signature ?? null,
    challengeEnd: t(res?.challenge_end),
    resolvedAt: t(res?.resolved_at),
    resolveSignature: res?.resolve_signature ?? null,
  };
}

export async function receiptByToken(token: string): Promise<sb.ReceiptPublic> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{10,40}$/.test(token)) throw new ApiFail(404, "NOT_FOUND", "Receipt not found.");
  const map = await q1<{ receipt_address: string }>("select receipt_address from receipt_tokens where token_hash = $1", [receiptTokenHash(token)]);
  if (!map) throw new ApiFail(404, "NOT_FOUND", "Receipt not found.");
  const info = await connection.getAccountInfo(new PublicKey(map.receipt_address), "confirmed");
  if (!info) throw new ApiFail(404, "NOT_FOUND", "Receipt not found.");
  const r = sb.decodeReceipt(info.data);
  const row = await q1<CampaignRow>("select * from campaigns where address = $1", [r.campaign.toBase58()]);
  if (!row) throw new ApiFail(404, "NOT_FOUND", "Receipt not found.");
  const chain = await readCampaignChain(r.campaign);
  const campaign = await campaignPublic(row, chain);
  const a = chain?.account;
  const tz = row.terms.timezone;
  const threshold = formatCelsius(BigInt(row.terms.thresholdMilliC));
  const verb = row.terms.comparator === "ANY_AT_OR_ABOVE" ? "hit" : "dropped to";
  const meta = await q1<{ signature: string | null; refund_signature: string | null }>("select signature, refund_signature from receipts where cluster = 'devnet' and address = $1", [map.receipt_address]);
  let status: sb.ReceiptStatus;
  let line: string;
  if (r.kind === "standard") {
    status = "standard";
    line = "Paid. No refund promise on this order.";
  } else if (a?.outcome === "yes" && r.refunded) {
    status = a.resolvedBy === "default" ? "default_resolved" : "hit_refunded";
    line = a.resolvedBy === "default" ? "Weather data never arrived. Refund sent anyway." : `It ${verb} ${threshold}. Refund sent.`;
  } else if (a?.outcome === "yes" && r.remainingLiability > 0n) {
    const vault = chain?.refundVault ?? 0n;
    status = vault >= r.remainingLiability ? "hit_refund_due" : "refund_awaiting_funds";
    line = status === "hit_refund_due" ? `It ${verb} ${threshold}. Your refund is ready.` : `It ${verb} ${threshold}. Refund waiting for the shop's funds.`;
  } else if (a?.outcome === "no") {
    status = "missed";
    line = row.terms.comparator === "ANY_AT_OR_ABOVE" ? `It stayed under ${threshold}. No refund.` : `It stayed above ${threshold}. No refund.`;
  } else if (a && chain && chain.now >= a.endTs + 3600n) {
    status = "evidence_late";
    line = `Weather data is late. If it isn't confirmed by ${dayTime(Number(a.attestBy), tz)}, the refund is paid anyway.`;
  } else {
    status = "waiting";
    line = `Paid. Waiting for ${dayName(Number(row.terms.obsStart), tz)}.`;
  }
  return {
    token,
    address: map.receipt_address,
    cluster: "devnet",
    campaign,
    kind: r.kind,
    status,
    statusLine: line,
    paid: r.paid.toString(),
    refundPromise: r.liability.toString(),
    refundPaid: r.conditionalPaid.toString(),
    ordinaryReturned: r.ordinaryReturned.toString(),
    signature: meta?.signature ?? "",
    refundSignature: meta?.refund_signature ?? null,
    createdAt: Number(r.createdAt),
    evidence: await evidenceSummary(row.id),
    refundDue: status === "hit_refund_due",
  };
}

/** Customer-triggered refund. The keeper pays the fee; the program fixes amount and destination. */
export async function triggerRefund(token: string): Promise<{ signature: string }> {
  const rec = await receiptByToken(token);
  if (rec.status === "hit_refunded" || rec.status === "default_resolved") throw new ApiFail(409, "AlreadyPaid", "Already paid: no second transfer sent.");
  if (rec.status === "refund_awaiting_funds") throw new ApiFail(422, "RefundAwaitingFunds", "Merchant must add funds.");
  if (!rec.refundDue) throw new ApiFail(422, "RefundNotDue", "Refund is not due yet.");
  return payRefund(new PublicKey(rec.campaign.address), new PublicKey(rec.address));
}

export async function payRefund(campaign: PublicKey, receipt: PublicKey): Promise<{ signature: string }> {
  const chain = await readCampaignChain(campaign);
  if (!chain) throw new ApiFail(503, "CHAIN_UNAVAILABLE", "Can't reach Solana.", true);
  const r = sb.decodeReceipt((await connection.getAccountInfo(receipt, "confirmed"))!.data);
  const tx = new Transaction().add(
    createAssociatedTokenAccountIdempotentInstruction(keys.keeper.publicKey, sb.ata(collateralMint, r.payer), r.payer, collateralMint),
    sb.payRefundIx({ caller: keys.keeper.publicKey, addrs: chain.addrs, receipt, payer: r.payer, collateralMint }),
  );
  const sig = await connection.sendTransaction(tx, [keys.keeper], { preflightCommitment: "confirmed" }).catch((e: unknown) => {
    const name = sb.parseSkybackError(null, (e as { logs?: string[] }).logs);
    throw new ApiFail(422, name ?? "REFUND_FAILED", name === "AlreadyPaid" ? "Already paid: no second transfer sent." : name === "RefundAwaitingFunds" ? "Merchant must add funds." : "The refund could not be sent.");
  });
  await sb.confirmSignature(connection, sig);
  await q("update receipts set refund_signature = $2, refunded = true where cluster = 'devnet' and address = $1", [receipt.toBase58(), sig]);
  return { signature: sig };
}
