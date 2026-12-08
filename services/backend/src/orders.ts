import { randomBytes } from "node:crypto";
import { PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import { ed25519 } from "@noble/curves/ed25519";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils";
import bs58 from "bs58";
import * as sb from "@skyback/core";
import { invalidate } from "./cache.js";
import { collateralMint, env, keys } from "./config.js";
import { clockUnix, connection, engine, fourNumbers, readCampaignChain, solvencyFor, tokenBalance } from "./chain.js";
import { q, q1 } from "./db.js";
import { ApiFail } from "./http.js";
import { receiptTokenHash } from "./tokens.js";
import type { CampaignRow } from "./views.js";

const INTENT_TTL_SECS = 600n;

export interface OrderRow {
  id: string;
  campaign_id: string;
  link_id: string | null;
  mode: "covered" | "standard";
  payer: string;
  order_hash: string;
  reference: string | null;
  session_token_hash: string;
  paid: string;
  eligible: string;
  terms_hash: string;
  expiry: number;
  max_spend: string;
  issuer_generation: number;
  intent_digest: string;
  state: string;
  quote: sb.QuoteView | null;
  message_hash: string | null;
  signature: string | null;
  error: string | null;
  before_numbers: sb.FourNumbers | null;
  after_numbers: sb.FourNumbers | null;
  demo_rollback: boolean;
  created_at: Date;
}

const hashToken = (t: string) => bytesToHex(sha256(new TextEncoder().encode(`${env.SESSION_SECRET}:${t}`)));

function parsePubkey(s: string, field: string): PublicKey {
  try {
    const p = new PublicKey(s);
    if (!PublicKey.isOnCurve(p.toBytes())) throw new Error("off curve");
    return p;
  } catch {
    throw new ApiFail(400, "INVALID_WALLET", `${field} is not a wallet address`);
  }
}

export const PENDING_PAYER = "11111111111111111111111111111111";

export async function createSession(p: { linkId: string; payer?: string; mode: "covered" | "standard"; consent?: boolean; solanaPay?: boolean; rollbackDemo?: boolean }) {
  // A Solana Pay order learns its payer when the wallet posts its account; the
  // intent is signed again for that payer then (bindPayer).
  const payer = p.payer ? parsePubkey(p.payer, "payer") : p.solanaPay ? new PublicKey(PENDING_PAYER) : parsePubkey("", "payer");
  if (p.mode === "standard" && p.consent !== true) {
    throw new ApiFail(422, "CONSENT_REQUIRED", "Paying without the refund promise needs explicit consent.");
  }
  const link = await q1<{ id: string; campaign_id: string; paid: string; eligible: string; org_id: string | null; expires_at: Date | null; disabled_at: Date | null }>(
    "select * from checkout_links where id = $1",
    [p.linkId],
  );
  if (!link) throw new ApiFail(404, "NOT_FOUND", "This checkout link does not exist.");
  if (link.disabled_at || (link.expires_at && link.expires_at < new Date())) throw new ApiFail(410, "LINK_EXPIRED", "This link has expired.");
  const row = await q1<CampaignRow>("select * from campaigns where id = $1", [link.campaign_id]);
  if (!row) throw new ApiFail(404, "NOT_FOUND", "Campaign not found.");
  const chain = await readCampaignChain(new PublicKey(row.address));
  if (!chain) throw new ApiFail(503, "CHAIN_UNAVAILABLE", "Can't reach Solana. Nothing was sent. Try again.", true);
  const a = chain.account;
  if (a.state === "paused") throw new ApiFail(422, "CampaignPaused", "This promotion is paused. Nothing was charged.");
  if (a.state !== "active" || chain.now >= a.salesClose) throw new ApiFail(422, "SalesClosed", "Sales for this promotion have closed.");

  const paid = BigInt(link.paid);
  const eligible = p.mode === "standard" ? 0n : BigInt(link.eligible);
  const orderHash = randomBytes(32);
  const expiry = chain.now + INTENT_TTL_SECS;
  const maxSpend = (eligible * BigInt(a.maxCostBps)) / 10_000n;
  const digest =
    p.mode === "covered"
      ? sb.coveredDigest({ campaign: chain.addrs.campaign, orderHash, payer, paid, eligible, termsHash: a.termsHash, expiry, issuerGeneration: a.issuerGeneration, maxSpend })
      : sb.standardDigest({ campaign: chain.addrs.campaign, orderHash, payer, paid, termsHash: a.termsHash, expiry, issuerGeneration: a.issuerGeneration });
  const sessionToken = bs58.encode(randomBytes(24));
  const reference = p.solanaPay ? bs58.encode(randomBytes(32)) : null;
  const order = await q1<OrderRow>(
    `insert into orders (org_id, campaign_id, link_id, cluster, mode, payer, order_hash, reference, session_token_hash, paid, eligible, terms_hash, expiry, max_spend, issuer_generation, intent_digest, state, demo_rollback)
     values ($1,$2,$3,'devnet',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'created',$16) returning *`,
    [link.org_id, row.id, link.id, p.mode, payer.toBase58(), bytesToHex(orderHash), reference, hashToken(sessionToken), paid.toString(), eligible.toString(), bytesToHex(a.termsHash), Number(expiry), maxSpend.toString(), a.issuerGeneration, bytesToHex(digest), p.rollbackDemo === true],
  );
  const quote = await quoteFor(order!, row);
  await q("update orders set quote = $2, state = 'quoted', updated_at = now() where id = $1", [order!.id, quote]);
  return { orderId: order!.id, sessionToken, quote, reference };
}

export async function loadOrder(orderId: string, sessionToken: string | null): Promise<OrderRow> {
  if (!/^[0-9a-f-]{36}$/.test(orderId)) throw new ApiFail(404, "NOT_FOUND", "Order not found.");
  const o = await q1<OrderRow>("select * from orders where id = $1", [orderId]);
  if (!o) throw new ApiFail(404, "NOT_FOUND", "Order not found.");
  if (sessionToken !== null && hashToken(sessionToken) !== o.session_token_hash) throw new ApiFail(403, "FORBIDDEN", "This session does not own the order.");
  return o;
}

export async function loadOrderByReference(reference: string): Promise<OrderRow | null> {
  return q1<OrderRow>("select * from orders where reference = $1", [reference]);
}

/**
 * What the campaign's market charges right now for `amount` of fresh cover
 * (ignoring cover it already holds). Null when the market can't fill it.
 */
export async function coverCostNow(row: CampaignRow, amount: bigint): Promise<bigint | null> {
  const chain = await readCampaignChain(new PublicKey(row.address));
  if (!chain || !chain.market) return null;
  const e = await engine();
  e.setMarket(chain.market, await solvencyFor(chain.addrs));
  const input = e.quoteInput(chain.now, amount, 30n);
  return input === null ? null : e.treasuryCost(input);
}

export async function quoteFor(order: OrderRow, row: CampaignRow): Promise<sb.QuoteView> {
  const chain = await readCampaignChain(new PublicKey(row.address));
  const ttl = BigInt(env.QUOTE_TTL_SECONDS);
  if (!chain || !chain.market) {
    return { orderId: order.id, shortfall: "0", input: "0", expectedCost: "0", fee: "0", networkFeeLamports: 10_000, expiresAt: Math.floor(Date.now() / 1000) + Number(ttl), slot: 0, coverAvailable: false, reason: "Can't reach Solana." };
  }
  const a = chain.account;
  if (order.mode === "standard") {
    return { orderId: order.id, shortfall: "0", input: "0", expectedCost: "0", fee: "0", networkFeeLamports: 10_000, expiresAt: Number(chain.now + ttl), slot: chain.slot, coverAvailable: true, reason: null };
  }
  const liability = sb.liabilityOf(BigInt(order.eligible), a.refundBps);
  const yes = chain.yesBalance ?? 0n;
  const required = a.liabilityOpen + liability;
  const shortfall = required > yes ? required - yes : 0n;
  let input = 0n;
  let reason: string | null = null;
  if (shortfall > 0n) {
    const e = await engine();
    e.setMarket(chain.market, await solvencyFor(chain.addrs));
    const qi = e.quoteInput(chain.now, shortfall, 30n);
    if (qi === null) reason = "Cover not available.";
    else input = qi;
  }
  const e = await engine();
  const cost = shortfall === 0n ? 0n : e.treasuryCost(input);
  const fee = sb.liabilityOf(input, Number(sb.SWAP_FEE_BPS));
  const eligible = BigInt(order.eligible);
  if (!reason) {
    if (cost * 10_000n > BigInt(a.maxCostBps) * eligible) reason = "Cover not available.";
    else if (chain.treasuryCollateral !== null && cost > chain.treasuryCollateral) reason = "Cover not available.";
    else if (cost > a.maxSpendTotal - a.spendTotal) reason = "This promotion has reached its cover budget.";
    else if (required > a.maxLiability) reason = "Cover not available.";
    else if (liability > a.maxOrderLiability) reason = "This order is over the promotion's limit.";
  }
  return {
    orderId: order.id,
    shortfall: shortfall.toString(),
    input: input.toString(),
    expectedCost: cost.toString(),
    fee: fee.toString(),
    networkFeeLamports: 10_000,
    expiresAt: Number(chain.now + ttl),
    slot: chain.slot,
    coverAvailable: reason === null,
    reason,
  };
}

/** Builds the exact checkout transaction for the bound payer. The payer signs it unchanged. */
export async function buildTransaction(order: OrderRow, payerOverride?: string): Promise<sb.TransactionPlan> {
  if (order.state !== "quoted" && order.state !== "created") throw new ApiFail(409, "ORDER_STATE", "This order was already submitted.");
  const row = await q1<CampaignRow>("select * from campaigns where id = $1", [order.campaign_id]);
  if (!row) throw new ApiFail(404, "NOT_FOUND", "Campaign not found.");
  if (payerOverride && payerOverride !== order.payer) throw new ApiFail(403, "PAYER_MISMATCH", "This order is bound to another wallet.");
  const { now } = await clockUnix();
  if (BigInt(order.expiry) <= now) {
    await q("update orders set state = 'expired' where id = $1", [order.id]);
    throw new ApiFail(410, "IntentExpired", "This checkout expired. Nothing was charged.");
  }
  const quote = await quoteFor(order, row);
  if (!quote.coverAvailable && !order.demo_rollback) {
    throw new ApiFail(422, "CoverNotAvailable", quote.reason ?? "Cover not available.", false, { quote });
  }
  const chain = await readCampaignChain(new PublicKey(row.address));
  if (!chain) throw new ApiFail(503, "CHAIN_UNAVAILABLE", "Can't reach Solana. Nothing was sent. Try again.", true);
  const payer = new PublicKey(order.payer);
  const orderHash = hexToBytes(order.order_hash);
  const digest = hexToBytes(order.intent_digest);
  const signature = ed25519.sign(digest, keys.issuer.secretKey.slice(0, 32));
  const receipt = sb.receiptPda(chain.addrs.campaign, orderHash);
  const reference = order.reference ? new PublicKey(order.reference) : undefined;
  const ixs: TransactionInstruction[] = [];
  const payerAta = sb.ata(collateralMint, payer);
  if ((await tokenBalance(payerAta)) === 0n && !(await connection.getAccountInfo(payerAta))) {
    ixs.push(createAssociatedTokenAccountIdempotentInstruction(payer, payerAta, payer, collateralMint));
  }
  if (order.mode === "covered") {
    const needsSwap = BigInt(quote.shortfall) > 0n;
    ixs.push(
      sb.computeLimitIx(needsSwap ? 1_000_000 : 120_000),
      sb.issuerVerifyIx(keys.issuer.publicKey, digest, signature),
      sb.checkoutIx({
        payer,
        addrs: chain.addrs,
        collateralMint,
        revenueAccount: chain.account.revenueAccount,
        receipt,
        reference,
        args: { orderHash, paid: BigInt(order.paid), eligible: BigInt(order.eligible), input: BigInt(quote.input), expiry: BigInt(order.expiry), maxSpend: BigInt(order.max_spend) },
      }),
    );
  } else {
    ixs.push(
      sb.issuerVerifyIx(keys.issuer.publicKey, digest, signature),
      sb.checkoutStandardIx({ payer, campaign: chain.addrs.campaign, collateralMint, revenueAccount: chain.account.revenueAccount, receipt, orderHash, paid: BigInt(order.paid), expiry: BigInt(order.expiry), reference }),
    );
  }
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: payer, blockhash, lastValidBlockHeight }).add(...ixs);
  const message = tx.serializeMessage();
  const size = message.length + 1 + 64 * tx.signatures.length;
  if (size > 1232) throw new ApiFail(500, "TX_TOO_LARGE", "The checkout transaction does not fit.");
  const format = "legacy" as const;
  const messageHash = bytesToHex(sha256(message));
  await q("update orders set quote = $2, message_hash = $3, state = 'quoted', updated_at = now() where id = $1", [order.id, quote, messageHash]);
  await q("insert into tx_attempts (org_id, cluster, purpose, campaign_id, order_id, message_hash, blockhash, last_valid_height, size_bytes) values ($1,'devnet',$2,$3,$4,$5,$6,$7,$8)", [
    null,
    order.mode === "covered" ? "checkout" : "checkout_standard",
    order.campaign_id,
    order.id,
    messageHash,
    blockhash,
    lastValidBlockHeight,
    size,
  ]);
  return {
    orderId: order.id,
    transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"),
    format,
    sizeBytes: size,
    blockhash,
    lastValidBlockHeight,
    expectedSigners: [order.payer],
    receipt: receipt.toBase58(),
    quote,
  };
}

/** Accepts the payer-signed transaction only if its message is exactly the one we built. */
export async function submitSigned(order: OrderRow, signedB64: string): Promise<sb.OrderStatus> {
  if (order.state === "submitted" || order.state === "confirmed" || order.state === "finalized" || order.state === "failed") {
    return statusOf(order);
  }
  let tx: Transaction;
  try {
    tx = Transaction.from(Buffer.from(signedB64, "base64"));
  } catch {
    throw new ApiFail(400, "BAD_TRANSACTION", "That is not a transaction.");
  }
  const messageHash = bytesToHex(sha256(tx.serializeMessage()));
  if (!order.message_hash || messageHash !== order.message_hash) throw new ApiFail(409, "MESSAGE_CHANGED", "The signed transaction differs from the one we built.");
  if (!tx.feePayer || tx.feePayer.toBase58() !== order.payer || !tx.verifySignatures()) throw new ApiFail(400, "BAD_SIGNATURE", "The payer signature is missing or invalid.");
  const row = await q1<CampaignRow>("select * from campaigns where id = $1", [order.campaign_id]);
  const chain = await readCampaignChain(new PublicKey(row!.address));
  const numbersCtx = { campaign: chain!.addrs.campaign, revenueAccount: chain!.account.revenueAccount, treasuryYes: chain!.addrs.treasuryYes };
  const before = await fourNumbers(numbersCtx, new PublicKey(order.payer));
  const raw = tx.serialize();
  const sig = bs58.encode(tx.signature!);
  await q("update orders set state = 'submitted', signature = $2, before_numbers = $3, updated_at = now() where id = $1", [order.id, sig, before]);
  await q("update tx_attempts set signature = $2, status = 'submitted', submitted_at = now() where order_id = $1 and message_hash = $3", [order.id, sig, messageHash]);
  try {
    await connection.sendRawTransaction(raw, { skipPreflight: order.demo_rollback, preflightCommitment: "confirmed", maxRetries: 5 });
  } catch (e) {
    const logs = (e as { logs?: string[] }).logs ?? null;
    const name = sb.parseSkybackError(null, logs);
    const message = e instanceof Error ? e.message : String(e);
    // Preflight refusal: nothing reached the chain.
    await q("update orders set state = 'failed', error = $2, updated_at = now() where id = $1", [order.id, name ?? message.slice(0, 200)]);
    return { ...(await statusOf((await loadOrder(order.id, null)))), signature: null };
  }
  return waitAndRecord(order.id, sig, tx.recentBlockhash!, numbersCtx);
}

async function waitAndRecord(orderId: string, sig: string, blockhash: string, ctx: { campaign: PublicKey; revenueAccount: PublicKey; treasuryYes: PublicKey }): Promise<sb.OrderStatus> {
  const order = await loadOrder(orderId, null);
  const lvh = (await q1<{ last_valid_height: number }>("select last_valid_height from tx_attempts where signature = $1", [sig]))?.last_valid_height ?? 0;
  try {
    if (blockhash) await sb.confirmSignature(connection, sig, lvh);
  } catch {
    await q("update orders set state = 'unknown', updated_at = now() where id = $1", [orderId]);
    return statusOf(await loadOrder(orderId, null));
  }
  const t = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  if (!t) {
    await q("update orders set state = 'unknown', updated_at = now() where id = $1", [orderId]);
    return statusOf(await loadOrder(orderId, null));
  }
  const after = await fourNumbers(ctx, new PublicKey(order.payer));
  const err = t.meta?.err ?? null;
  const errorName = err ? sb.parseSkybackError(err, t.meta?.logMessages) ?? JSON.stringify(err) : null;
  await q("update orders set state = $2, error = $3, after_numbers = $4, updated_at = now() where id = $1", [orderId, err ? "failed" : "confirmed", errorName, after]);
  invalidate("home");
  invalidate("campaign:");
  await q("update tx_attempts set status = $2, slot = $3, compute_units = $4, error_code = $5, confirmed_at = now() where signature = $1", [sig, err ? "failed" : "confirmed", t.slot, t.meta?.computeUnitsConsumed ?? null, errorName]);
  if (!err) await issueReceiptToken(await loadOrder(orderId, null));
  return statusOf(await loadOrder(orderId, null));
}

/** One receipt token per confirmed order; the plain token is derivable only server side. */
export async function issueReceiptToken(order: OrderRow): Promise<string> {
  const row = await q1<CampaignRow>("select address from campaigns where id = $1", [order.campaign_id]);
  const receipt = sb.receiptPda(new PublicKey(row!.address), hexToBytes(order.order_hash)).toBase58();
  const token = receiptTokenFor(order.id);
  await q("insert into receipt_tokens (token_hash, cluster, receipt_address) values ($1,'devnet',$2) on conflict do nothing", [receiptTokenHash(token), receipt]);
  return token;
}

/** Deterministic from the order id and the pepper, so it can be shown again to the same session. */
export function receiptTokenFor(orderId: string): string {
  return bs58.encode(sha256(new TextEncoder().encode(`receipt:${env.RECEIPT_TOKEN_PEPPER}:${orderId}`)).slice(0, 18));
}

export async function statusOf(order: OrderRow): Promise<sb.OrderStatus> {
  const b = order.before_numbers;
  const a = order.after_numbers;
  const d = (x: string | null | undefined, y: string | null | undefined) => (x == null || y == null ? "0" : (BigInt(y) - BigInt(x)).toString());
  const deltas = b && a ? { customer: d(b.customer, a.customer), shop: d(b.shop, a.shop), cover: d(b.cover, a.cover), receipts: (a.receipts ?? 0) - (b.receipts ?? 0) } : null;
  const ok = order.state === "confirmed" || order.state === "finalized";
  const errorName = order.error as sb.SkybackErrorName | null;
  return {
    orderId: order.id,
    state: order.state as sb.OrderStatus["state"],
    signature: order.signature,
    error: order.error,
    errorCopy: errorName ? sb.CUSTOMER_COPY[errorName] ?? "We can't tell if this went through. Check the transaction before you try again." : null,
    receiptToken: ok ? receiptTokenFor(order.id) : null,
    before: b,
    after: a,
    deltas,
    shortfall: order.quote?.shortfall ?? null,
    networkFeeLamports: order.signature ? ((await connection.getTransaction(order.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }).catch(() => null))?.meta?.fee ?? null) : null,
  };
}

/** Re-checks an order left in "unknown" or "submitted" against the chain. */
export async function reconcileOrder(order: OrderRow): Promise<sb.OrderStatus> {
  if (!order.signature || (order.state !== "unknown" && order.state !== "submitted")) return statusOf(order);
  const st = await connection.getSignatureStatus(order.signature, { searchTransactionHistory: true });
  if (!st.value) return statusOf(order);
  const row = await q1<CampaignRow>("select * from campaigns where id = $1", [order.campaign_id]);
  const chain = await readCampaignChain(new PublicKey(row!.address));
  return waitAndRecord(order.id, order.signature, "", { campaign: chain!.addrs.campaign, revenueAccount: chain!.account.revenueAccount, treasuryYes: chain!.addrs.treasuryYes });
}

/** Binds a Solana Pay order to the wallet that posted its account and re-signs the intent for it. */
export async function bindPayer(order: OrderRow, account: string): Promise<OrderRow> {
  const payer = parsePubkey(account, "account");
  if (order.payer === payer.toBase58()) return order;
  if (order.payer !== PENDING_PAYER || order.state !== "quoted") throw new ApiFail(409, "ORDER_BOUND", "This payment request was already used by another wallet.");
  const row = await q1<CampaignRow>("select * from campaigns where id = $1", [order.campaign_id]);
  const chain = await readCampaignChain(new PublicKey(row!.address));
  if (!chain) throw new ApiFail(503, "CHAIN_UNAVAILABLE", "Can't reach Solana.", true);
  const a = chain.account;
  const orderHash = hexToBytes(order.order_hash);
  const digest =
    order.mode === "covered"
      ? sb.coveredDigest({ campaign: chain.addrs.campaign, orderHash, payer, paid: BigInt(order.paid), eligible: BigInt(order.eligible), termsHash: a.termsHash, expiry: BigInt(order.expiry), issuerGeneration: a.issuerGeneration, maxSpend: BigInt(order.max_spend) })
      : sb.standardDigest({ campaign: chain.addrs.campaign, orderHash, payer, paid: BigInt(order.paid), termsHash: a.termsHash, expiry: BigInt(order.expiry), issuerGeneration: a.issuerGeneration });
  const updated = await q1<OrderRow>("update orders set payer = $2, intent_digest = $3, issuer_generation = $4, updated_at = now() where id = $1 and payer = $5 returning *", [order.id, payer.toBase58(), bytesToHex(digest), a.issuerGeneration, PENDING_PAYER]);
  if (!updated) throw new ApiFail(409, "ORDER_BOUND", "This payment request was already used by another wallet.");
  return updated;
}

/** A Solana Pay wallet submits the transaction itself; find it by the order reference. */
export async function findByReference(order: OrderRow): Promise<OrderRow> {
  if (!order.reference || order.signature) return order;
  const sigs = await connection.getSignaturesForAddress(new PublicKey(order.reference), { limit: 5 }, "confirmed").catch(() => []);
  const hit = sigs[0];
  if (!hit) return order;
  await q("update orders set signature = $2, state = 'submitted', updated_at = now() where id = $1 and signature is null", [order.id, hit.signature]);
  return loadOrder(order.id, null);
}
