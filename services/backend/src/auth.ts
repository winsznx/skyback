import { randomBytes } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { ed25519 } from "@noble/curves/ed25519";
import bs58 from "bs58";
import type { Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type * as sb from "@skyback/core";
import { env } from "./config.js";
import { q, q1, tx } from "./db.js";
import { ApiFail } from "./http.js";
import { sendEmail } from "./notify.js";
import { secretHash } from "./tokens.js";

const COOKIE = "skyback_session";
const SESSION_DAYS = 7;

export async function walletChallenge(pubkey: string): Promise<{ challengeId: string; message: string }> {
  try {
    new PublicKey(pubkey);
  } catch {
    throw new ApiFail(400, "INVALID_WALLET", "Not a wallet address.");
  }
  const nonce = bs58.encode(randomBytes(16));
  const domain = new URL(env.APP_URL).host;
  const expires = new Date(Date.now() + 5 * 60_000);
  const message = `${domain} wants you to sign in to your Skyback merchant workspace.\n\nWallet: ${pubkey}\nNetwork: Solana devnet\nNonce: ${nonce}\nExpires: ${expires.toISOString()}\n\nSigning proves you own this wallet. It sends nothing.`;
  const row = await q1<{ id: string }>("insert into wallet_challenges (nonce_hash, pubkey, domain, message, purpose, expires_at) values ($1,$2,$3,$4,'signin',$5) returning id", [secretHash(nonce), pubkey, domain, message, expires]);
  return { challengeId: row!.id, message };
}

export async function walletVerify(c: Context, challengeId: string, signatureB58: string): Promise<sb.MerchantSession> {
  if (!/^[0-9a-f-]{36}$/.test(challengeId)) throw new ApiFail(400, "BAD_CHALLENGE", "Unknown challenge.");
  const ch = await q1<{ id: string; pubkey: string; message: string; expires_at: Date; used_at: Date | null }>("select * from wallet_challenges where id = $1", [challengeId]);
  if (!ch || ch.used_at) throw new ApiFail(400, "BAD_CHALLENGE", "This sign-in request was already used. Start again.");
  if (ch.expires_at < new Date()) throw new ApiFail(410, "CHALLENGE_EXPIRED", "Sign-in request expired. Start again.");
  let ok = false;
  try {
    ok = ed25519.verify(bs58.decode(signatureB58), new TextEncoder().encode(ch.message), new PublicKey(ch.pubkey).toBytes());
  } catch {
    ok = false;
  }
  if (!ok) throw new ApiFail(401, "BAD_SIGNATURE", "Signature declined. Nothing was changed.");
  await q("update wallet_challenges set used_at = now() where id = $1 and used_at is null", [ch.id]);
  const userId = await tx(async (cl) => {
    const w = await cl.query<{ user_id: string }>("select user_id from wallets where cluster = 'devnet' and pubkey = $1 and purpose = 'merchant' and revoked_at is null", [ch.pubkey]);
    if (w.rows[0]) return w.rows[0].user_id;
    const u = await cl.query<{ id: string }>("insert into users default values returning id");
    await cl.query("insert into wallets (user_id, cluster, pubkey, purpose) values ($1,'devnet',$2,'merchant')", [u.rows[0]!.id, ch.pubkey]);
    return u.rows[0]!.id;
  });
  await startSession(c, userId);
  return sessionFor(userId, null);
}

async function startSession(c: Context, userId: string) {
  const token = bs58.encode(randomBytes(32));
  const firstOrg = await q1<{ org_id: string }>("select org_id from memberships where user_id = $1 and status = 'active' order by created_at limit 1", [userId]);
  await q("insert into sessions (token_hash, user_id, active_org_id, expires_at) values ($1,$2,$3, now() + interval '7 days')", [secretHash(token), userId, firstOrg?.org_id ?? null]);
  setCookie(c, COOKIE, token, { httpOnly: true, sameSite: "Lax", secure: env.APP_URL.startsWith("https"), path: "/", maxAge: SESSION_DAYS * 86_400 });
}

export async function emailStart(email: string): Promise<{ sent: true }> {
  if (!env.EMAIL_API_KEY || !env.EMAIL_FROM) throw new ApiFail(503, "EMAIL_DISABLED", "Email sign-in is not set up on this deployment. Use a wallet.");
  const e = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new ApiFail(400, "BAD_EMAIL", "That email address is not valid.");
  const token = bs58.encode(randomBytes(32));
  await q("insert into email_links (token_hash, email, expires_at) values ($1,$2, now() + interval '15 minutes')", [secretHash(token), e]);
  const link = `${env.APP_URL}/api/auth/email/callback?token=${token}`;
  const sent = await sendEmail(e, "Your Skyback sign-in link", `Sign in to your merchant workspace: ${link}\nThe link expires in 15 minutes.`);
  if (!sent) throw new ApiFail(503, "EMAIL_FAILED", "We could not send the email. Try again.", true);
  return { sent: true };
}

export async function emailCallback(c: Context, token: string): Promise<boolean> {
  const row = await q1<{ email: string; expires_at: Date; used_at: Date | null }>("select * from email_links where token_hash = $1", [secretHash(token)]);
  if (!row || row.used_at || row.expires_at < new Date()) return false;
  await q("update email_links set used_at = now() where token_hash = $1", [secretHash(token)]);
  const u = (await q1<{ id: string }>("insert into users (email) values ($1) on conflict (email) do update set email = excluded.email returning id", [row.email]))!;
  await startSession(c, u.id);
  return true;
}

export async function currentUser(c: Context): Promise<{ userId: string; activeOrgId: string | null; sessionId: string } | null> {
  const token = getCookie(c, COOKIE);
  if (!token) return null;
  const s = await q1<{ id: string; user_id: string; active_org_id: string | null }>("select id, user_id, active_org_id from sessions where token_hash = $1 and revoked_at is null and expires_at > now()", [secretHash(token)]);
  return s ? { userId: s.user_id, activeOrgId: s.active_org_id, sessionId: s.id } : null;
}

export async function requireUser(c: Context) {
  const u = await currentUser(c);
  if (!u) throw new ApiFail(401, "SESSION_EXPIRED", "Sign in to your merchant workspace.");
  return u;
}

/** Verified membership with one of `roles` in the active org. */
export async function requireOrg(c: Context, roles: sb.MerchantSession["orgs"][number]["role"][] = ["owner", "finance", "operator", "resolver"]) {
  const u = await requireUser(c);
  if (!u.activeOrgId) throw new ApiFail(403, "NO_WORKSPACE", "Create your merchant workspace.");
  const m = await q1<{ role: string }>("select role from memberships where org_id = $1 and user_id = $2 and status = 'active'", [u.activeOrgId, u.userId]);
  if (!m || !roles.includes(m.role as never)) throw new ApiFail(403, "PERMISSION_DENIED", "Your role cannot do this.");
  return { ...u, orgId: u.activeOrgId, role: m.role };
}

export async function sessionFor(userId: string, activeOrgId: string | null): Promise<sb.MerchantSession> {
  const user = await q1<{ email: string | null }>("select email from users where id = $1", [userId]);
  const wallet = await q1<{ pubkey: string }>("select pubkey from wallets where user_id = $1 and revoked_at is null order by verified_at limit 1", [userId]);
  const orgs = await q<{ id: string; name: string; role: "owner" | "finance" | "operator" | "resolver" }>(
    "select o.id, o.name, m.role from memberships m join organizations o on o.id = m.org_id where m.user_id = $1 and m.status = 'active' order by m.created_at",
    [userId],
  );
  return { userId, wallet: wallet?.pubkey ?? null, email: user?.email ?? null, orgs, activeOrgId: activeOrgId ?? orgs[0]?.id ?? null };
}

export async function logout(c: Context) {
  const token = getCookie(c, COOKIE);
  if (token) await q("update sessions set revoked_at = now() where token_hash = $1", [secretHash(token)]);
  deleteCookie(c, COOKIE, { path: "/" });
}

export async function merchantWallet(userId: string): Promise<PublicKey> {
  const w = await q1<{ pubkey: string }>("select pubkey from wallets where user_id = $1 and purpose = 'merchant' and revoked_at is null order by verified_at limit 1", [userId]);
  if (!w) throw new ApiFail(403, "NO_WALLET", "Connect merchant wallet.");
  return new PublicKey(w.pubkey);
}
