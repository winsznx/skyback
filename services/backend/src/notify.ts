import { env } from "./config.js";
import { q, q1 } from "./db.js";

export type NotifyEvent = "sale" | "cover_low" | "evidence_ready" | "refund_due";

/**
 * Merchant notifications: one line with the campaign headline and a link.
 * Email is sent only when EMAIL_API_KEY is configured (Resend-compatible
 * HTTP API); Telegram only when TELEGRAM_BOT_TOKEN is configured. Without
 * keys nothing is sent and nothing claims to have been sent.
 */
export async function notifyCampaign(campaignId: string, event: NotifyEvent, line: string): Promise<{ email: boolean; telegram: boolean }> {
  const row = await q1<{ org_id: string | null; terms: { merchantName: string; comparator: string; thresholdMilliC: string } }>("select org_id, terms from campaigns where id = $1", [campaignId]);
  if (!row?.org_id) return { email: false, telegram: false };
  const s = await q1<{ email: string | null; telegram_chat_id: string | null; events: string[] }>("select * from notification_settings where org_id = $1", [row.org_id]);
  if (!s || !s.events.includes(event)) return { email: false, telegram: false };
  const link = `${env.APP_URL}/app/c/${campaignId}`;
  const text = `${row.terms.merchantName}: ${line} ${link}`;
  let email = false;
  let telegram = false;
  if (s.email && env.EMAIL_API_KEY && env.EMAIL_FROM) {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${env.EMAIL_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: s.email, subject: line, text }),
    }).catch(() => null);
    email = r?.ok ?? false;
  }
  if (s.telegram_chat_id && env.TELEGRAM_BOT_TOKEN) {
    const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: s.telegram_chat_id, text, disable_web_page_preview: true }),
    }).catch(() => null);
    telegram = r?.ok ?? false;
  }
  await q("insert into audit_events (org_id, actor, action, target, detail) values ($1, 'worker', 'notify', $2, $3)", [row.org_id, campaignId, { event, email, telegram }]);
  return { email, telegram };
}

export async function sendEmail(to: string, subject: string, text: string): Promise<boolean> {
  if (!env.EMAIL_API_KEY || !env.EMAIL_FROM) return false;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.EMAIL_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ from: env.EMAIL_FROM, to, subject, text }),
  }).catch(() => null);
  return r?.ok ?? false;
}
