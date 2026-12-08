"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { api, post } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { useMerchant } from "@/lib/merchant";
import { usePayer } from "@/lib/wallet";
import type { MerchantCampaign } from "@/lib/types";
import { CopyButton } from "@/components/copy-button";
import { LoadingRows } from "@/components/merchant/states";

interface Settings {
  email: string;
  telegramChatId: string;
  issuer: string;
  attestor: string;
  wallets: { pubkey: string; purpose: string; verifiedAt: number }[];
  members: { userId: string; label: string; role: string; status: string }[];
}

export default function SettingsPage() {
  const m = useMerchant();
  const payer = usePayer();
  const s = useApi<Settings>("/api/settings");
  const camps = useApi<{ campaigns: MerchantCampaign[] }>("/api/campaigns");
  const [email, setEmail] = useState("");
  const [tg, setTg] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [invite, setInvite] = useState({ email: "", role: "operator" });
  const [inviteMsg, setInviteMsg] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const session = m.state.k === "in" ? m.state.session : null;
  const org = session ? session.orgs.find((o) => o.id === session.activeOrgId) ?? null : null;
  const link = camps.data?.campaigns.find((c) => c.checkout)?.checkout?.linkId ?? "LINK_ID";
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const snippet = `<div data-skyback-checkout="${link}"></div>\n<script src="${origin}/widget.js" async></script>`;

  useEffect(() => {
    if (s.data) {
      setEmail(s.data.email);
      setTg(s.data.telegramChatId);
    }
  }, [s.data]);
  useEffect(() => {
    void QRCode.toDataURL(`${origin}/c/${link}`, { margin: 1, width: 240 }).then(setQr, () => setQr(null));
  }, [origin, link]);

  if (s.loading) return <LoadingRows label="Loading settings..." />;
  return (
    <>
      <div className="workspace-head"><h1 className="t-h2">Settings</h1></div>
      <div style={{ display: "grid", gap: 40, maxWidth: 760 }}>
        <section>
          <h2 className="t-h3">Team</h2>
          <p className="t-small secondary" style={{ marginTop: 4 }}>{org ? `${org.name} · you are ${org.role}` : "Unknown workspace"}. Roles are checked by the server; only declared keys can sign money movements.</p>
          <ul className="ruled" style={{ marginTop: 12 }}>
            {(s.data?.members ?? []).map((mb) => (
              <li key={mb.userId} className="ruled-row" style={{ alignItems: "center" }}>
                <span>{mb.label} <span className="muted t-small">{mb.status}</span></span>
                <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <select className="select" style={{ minHeight: 36, width: "auto" }} defaultValue={mb.role} onChange={async (e) => { await api(`/api/orgs/${org?.id}/members/${mb.userId}`, { method: "PATCH", body: JSON.stringify({ role: e.target.value }) }); s.refresh(); }} aria-label="Change role">
                    {["owner", "finance", "operator", "resolver"].map((r) => <option key={r}>{r}</option>)}
                  </select>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={async () => { await api(`/api/orgs/${org?.id}/members/${mb.userId}`, { method: "DELETE" }); s.refresh(); }}>Remove access</button>
                </span>
              </li>
            ))}
            {(s.data?.members ?? []).length === 0 ? <li className="ruled-row"><span className="muted t-small">Only you so far.</span></li> : null}
          </ul>
          <form style={{ display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap" }} onSubmit={async (e) => {
            e.preventDefault();
            const r = await post(`/api/orgs/${org?.id}/invitations`, invite);
            setInviteMsg(r.ok ? "Invitation sent." : r.code === "EMAIL_DISABLED" ? "Email is off on this deployment, so invitations can't be sent." : r.message);
          }}>
            <input className="input" style={{ flex: 1, minWidth: 200 }} type="email" required placeholder="teammate@shop.com" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} aria-label="Teammate email" />
            <select className="select" style={{ width: "auto" }} value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value })} aria-label="Role">
              {["finance", "operator", "resolver", "owner"].map((r) => <option key={r}>{r}</option>)}
            </select>
            <button type="submit" className="btn btn-secondary">Invite teammate</button>
          </form>
          {inviteMsg ? <p className="t-small" role="status" style={{ marginTop: 8 }}>{inviteMsg}</p> : null}
        </section>

        <section>
          <h2 className="t-h3">Wallets and keys</h2>
          <p className="t-small secondary" style={{ marginTop: 4 }}>Public keys only. Changing the issuer or attestor needs your wallet&rsquo;s approval on chain.</p>
          <dl className="ruled" style={{ marginTop: 12 }}>
            <div className="ruled-row"><dt>Merchant wallet</dt><dd className="mono break">{payer.publicKey?.toBase58() ?? "Not connected"}</dd></div>
            {(s.data?.wallets ?? []).map((w) => <div key={w.pubkey} className="ruled-row"><dt>{w.purpose}</dt><dd className="mono break">{w.pubkey}</dd></div>)}
            <div className="ruled-row"><dt>Order issuer</dt><dd className="mono break">{s.data?.issuer ?? "Unknown"}</dd></div>
            <div className="ruled-row"><dt>Weather attestor</dt><dd className="mono break">{s.data?.attestor ?? "Unknown"}</dd></div>
          </dl>
          <p className="t-small muted" style={{ marginTop: 8 }}>The issuer signs order intents and cannot spend. The attestor signs the weather result and cannot spend or resolve alone.</p>
        </section>

        <section>
          <h2 className="t-h3">Notifications</h2>
          <p className="t-small secondary" style={{ marginTop: 4 }}>A sale, cover running low, evidence ready, a refund due. One line each.</p>
          <form style={{ display: "grid", gap: 14, marginTop: 12 }} onSubmit={async (e) => {
            e.preventDefault();
            const r = await api("/api/settings", { method: "PUT", body: JSON.stringify({ email, telegramChatId: tg }) });
            setSaved(r.ok ? "Saved." : r.code === "EMAIL_DISABLED" ? "Saved. Email delivery is off on this deployment." : "Could not save.");
          }}>
            <label className="field"><span className="field-label">Email</span><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <label className="field"><span className="field-label">Telegram chat id</span><input className="input mono" value={tg} onChange={(e) => setTg(e.target.value)} /><span className="field-help">Message the Skyback bot, then paste the chat id it replies with.</span></label>
            <div><button type="submit" className="btn btn-primary">Save notifications</button> {saved ? <span className="t-small" role="status" style={{ marginLeft: 10 }}>{saved}</span> : null}</div>
          </form>
        </section>

        <section>
          <h2 className="t-h3">Checkout widget and QR</h2>
          <p className="t-small secondary" style={{ marginTop: 4 }}>One script tag and one div. It opens the hosted checkout in a sheet.</p>
          <div className="codeblock"><pre><code>{snippet}</code></pre></div>
          <CopyButton value={snippet} label="Copy snippet" />
          {qr ? (
            <div style={{ marginTop: 20, display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qr} alt="QR code for the checkout link" width={140} height={140} />
              <span className="mono t-small break">{origin}/c/{link}</span>
            </div>
          ) : null}
        </section>
      </div>
    </>
  );
}
