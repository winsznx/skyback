import { Hono } from "hono";
import { env } from "../config.js";
import { q1 } from "../db.js";
import { bindPayer, buildTransaction, loadOrderByReference } from "../orders.js";

/**
 * Solana Pay transaction request (spec: GET returns {label, icon}; POST takes
 * {account} and returns {transaction, message}). The wallet signs only for
 * `account`. The reference maps to one existing order; amounts come from the
 * signed merchant intent, never from the request.
 */
export const payRoutes = new Hono();

payRoutes.get("/:reference", async (c) => {
  const order = await loadOrderByReference(c.req.param("reference"));
  if (!order) return c.json({ message: "Unknown payment request." }, 404);
  const row = await q1<{ terms: { merchantName: string } }>("select terms from campaigns where id = $1", [order.campaign_id]);
  return c.json({ label: `Skyback: ${row?.terms.merchantName ?? "shop"}`, icon: `${env.APP_URL}/icon.png` });
});

payRoutes.post("/:reference", async (c) => {
  const order = await loadOrderByReference(c.req.param("reference"));
  if (!order) return c.json({ message: "Unknown payment request." }, 404);
  const ct = c.req.header("content-type") ?? "";
  if (!ct.includes("application/json")) return c.json({ message: "Expected JSON." }, 415);
  const b = (await c.req.json().catch(() => null)) as { account?: string } | null;
  if (!b?.account) return c.json({ message: "Missing account." }, 400);
  try {
    const bound = await bindPayer(order, b.account);
    const plan = await buildTransaction(bound, b.account);
    const row = await q1<{ terms: { merchantName: string; comparator: string } }>("select terms from campaigns where id = $1", [order.campaign_id]);
    const amount = (Number(order.paid) / 1e6).toFixed(2);
    return c.json({ transaction: plan.transaction, message: `Pay ${amount} test mUSDC to ${row?.terms.merchantName ?? "the shop"}; conditional refund terms apply` });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Payment request unavailable.";
    return c.json({ message: msg }, 422);
  }
});
