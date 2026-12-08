import { randomUUID } from "node:crypto";
import type { Context } from "hono";

/** Program error names to the API codes the web app branches on. */
const CODE_ALIASES: Record<string, string> = {
  SalesClosed: "SALES_CLOSED",
  CampaignPaused: "PAUSED",
  RefundAwaitingFunds: "AWAITING_FUNDS",
  AlreadyPaid: "ALREADY_PAID",
  RefundNotDue: "NOT_DUE",
  IntentExpired: "EXPIRED",
  CHALLENGE_EXPIRED: "EXPIRED",
  LINK_EXPIRED: "EXPIRED",
  CoverNotAvailable: "COVER_NOT_AVAILABLE",
};

export class ApiFail extends Error {
  public code: string;
  constructor(
    public status: number,
    code: string,
    message: string,
    public retryable = false,
    public details?: unknown,
  ) {
    super(message);
    this.code = CODE_ALIASES[code] ?? code;
  }
}

export function errorBody(c: Context, e: unknown) {
  const requestId = (c.get("requestId" as never) as string | undefined) ?? randomUUID();
  if (e instanceof ApiFail) {
    return c.json({ error: { code: e.code, message: e.message, requestId, retryable: e.retryable, details: e.details } }, e.status as 400);
  }
  const message = e instanceof Error ? e.message : String(e);
  process.stderr.write(`${JSON.stringify({ level: "error", requestId, message: message.slice(0, 500) })}\n`);
  return c.json({ error: { code: "INTERNAL", message: "Something went wrong. No new transaction has been confirmed. Check status before retrying.", requestId, retryable: true } }, 500);
}
