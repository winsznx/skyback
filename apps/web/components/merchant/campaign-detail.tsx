"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import * as Tabs from "@radix-ui/react-tabs";
import QRCode from "qrcode";
import type { CampaignDetail, CheckoutOffer, SaleRow } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import { post } from "@/lib/api";
import { useSignedAction, type ActionResult } from "@/lib/merchant";
import { bpsPercent, celsius, currencyLabel, headline, money, parseMoney, shortAddr, thresholdText } from "@/lib/format";
import { localString, utcString, windowPhrase, zoneAbbr } from "@/lib/time";
import { CoverMeter } from "../cover-meter";
import { StateTag, Tag } from "../tag";
import { Sheet } from "../sheet";
import { CopyButton } from "../copy-button";
import { TimeText } from "../time-text";
import { ErrorState, Freshness, LoadingRows } from "./states";

type Tab = "sales" | "evidence" | "refunds";

function sigLink(sig: string | null, cluster: "devnet" | "fork") {
  if (!sig) return <span className="muted">Unknown</span>;
  return cluster === "devnet" ? <a className="link mono" href={`/v/${sig}`}>{sig.slice(0, 8)}…</a> : <span className="mono">{sig.slice(0, 8)}…</span>;
}

function ActionButton({ label, path, body, onDone, kind = "secondary", confirm }: { label: string; path: string; body: unknown; onDone: (r: ActionResult) => void; kind?: "primary" | "secondary" | "danger"; confirm?: string }) {
  const run = useSignedAction();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={`btn btn-${kind} btn-sm`}
      disabled={busy}
      onClick={async () => {
        if (confirm && !window.confirm(confirm)) return;
        setBusy(true);
        onDone(await run(path, body));
        setBusy(false);
      }}
    >
      {busy ? "Waiting for wallet..." : label}
    </button>
  );
}

function LinksPanel({ campaignId, links, onCreated }: { campaignId: string; links: CheckoutOffer[]; onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  const [item, setItem] = useState("");
  const [price, setPrice] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [qr, setQr] = useState<{ id: string; url: string; data: string } | null>(null);
  const origin = typeof window === "undefined" ? "" : window.location.origin;

  return (
    <section style={{ marginTop: 24 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h3 className="t-label secondary">Checkout links</h3>
        <button type="button" className="link t-small" style={{ minHeight: 32 }} onClick={() => setOpen(true)}>Create checkout link</button>
      </div>
      {links.length === 0 ? <p className="t-small muted" style={{ marginTop: 8 }}>No checkout links yet.</p> : null}
      <ul style={{ marginTop: 8 }} className="ruled">
        {links.map((l) => (
          <li key={l.linkId} style={{ padding: "12px 0", display: "grid", gap: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span className="t-small" style={{ fontWeight: 500 }}>{l.itemLabel}</span>
              <span className="mono t-small">{money(l.paid)}</span>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <CopyButton value={`${origin}/c/${l.linkId}`} label="Copy payment link" />
              <button type="button" className="btn btn-ghost btn-sm" onClick={async () => {
                const url = `${origin}/c/${l.linkId}`;
                setQr({ id: l.linkId, url, data: await QRCode.toDataURL(url, { margin: 1, width: 320, color: { dark: "#0b0b0c", light: "#ffffff" } }) });
              }}>QR</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={async () => { await post(`/api/checkout-links/${l.linkId}`, { disabled: true }); onCreated(); }}>Disable</button>
            </div>
            {l.expiresAt ? <span className="t-label muted">Expires {utcString(l.expiresAt)}</span> : null}
          </li>
        ))}
      </ul>
      <Sheet open={open} onOpenChange={setOpen} title="Create checkout link" kind="dialog">
        <form onSubmit={async (e) => {
          e.preventDefault();
          const units = parseMoney(price);
          if (!item.trim() || units === null || units === 0n) { setErr("Enter an item name and a price."); return; }
          const r = await post<CheckoutOffer>(`/api/campaigns/${campaignId}/checkout-links`, { itemLabel: item.trim(), paid: units.toString(), eligible: units.toString(), expiresAt: null });
          if (!r.ok) { setErr(r.message); return; }
          setOpen(false); setItem(""); setPrice(""); setErr(null); onCreated();
        }} style={{ display: "grid", gap: 14 }}>
          <label className="field"><span className="field-label">Item</span><input className="input" value={item} onChange={(e) => setItem(e.target.value)} /></label>
          <label className="field"><span className="field-label">Price</span><input className="input mono" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="40.00" /></label>
          {err ? <p className="field-error" role="alert">{err}</p> : null}
          <button type="submit" className="btn btn-primary">Create checkout link</button>
        </form>
      </Sheet>
      <Sheet open={qr !== null} onOpenChange={(o) => !o && setQr(null)} title="Checkout QR" kind="dialog" description="Opens the hosted checkout. The URL works without a camera.">
        {qr ? (
          <div style={{ display: "grid", justifyItems: "center", gap: 14 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr.data} alt={`QR code for ${qr.url}`} width={240} height={240} />
            <span className="mono t-small break" style={{ textAlign: "center" }}>{qr.url}</span>
            <CopyButton value={qr.url} label="Copy payment link" />
          </div>
        ) : null}
      </Sheet>
    </section>
  );
}

function ReturnSheet({ sale, cluster, onDone, onClose }: { sale: SaleRow | null; cluster: "devnet" | "fork"; onDone: (r: ActionResult) => void; onClose: () => void }) {
  const [amount, setAmount] = useState("");
  const run = useSignedAction();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!sale) return null;
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title="Start ordinary return" kind="dialog" description="Pays the original wallet from your revenue account and lowers its refund promise. Each return runs once.">
      <dl className="ruled" style={{ marginBottom: 16 }}>
        <div className="ruled-row"><dt>Customer</dt><dd className="mono">{shortAddr(sale.payer, 6)}</dd></div>
        <div className="ruled-row"><dt>Paid</dt><dd className="mono">{money(sale.paid)} {currencyLabel(cluster)}</dd></div>
      </dl>
      <label className="field"><span className="field-label">Amount to return</span><input className="input mono" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={money(sale.paid)} /></label>
      {err ? <p className="field-error" role="alert" style={{ marginTop: 8 }}>{err}</p> : null}
      <button type="button" className="btn btn-primary btn-block" style={{ marginTop: 16 }} disabled={busy} onClick={async () => {
        const u = parseMoney(amount);
        if (u === null || u === 0n || u > BigInt(sale.paid)) { setErr("Enter an amount up to what was paid."); return; }
        setBusy(true);
        const r = await run(`/api/receipts/${sale.receipt}/return`, { amount: u.toString(), eligibleReduction: u.toString() });
        setBusy(false);
        onDone(r);
        if (r.ok) onClose(); else setErr(r.copy);
      }}>{busy ? "Waiting for wallet..." : "Return to original wallet"}</button>
    </Sheet>
  );
}

export function CampaignDetailView({ id, tab }: { id: string; tab: Tab }) {
  const q = useApi<CampaignDetail>(`/api/campaigns/${id}`);
  const [current, setCurrent] = useState<Tab>(tab);
  const [notice, setNotice] = useState<{ ok: boolean; text: string; sig: string | null } | null>(null);
  const [returning, setReturning] = useState<SaleRow | null>(null);
  const [topUp, setTopUp] = useState("");
  useEffect(() => setCurrent(tab), [tab]);

  if (q.loading) return <LoadingRows label="Checking confirmed balances..." />;
  if (!q.data) return q.res && !q.res.ok ? <ErrorState status={q.res.status} onRetry={q.refresh} /> : null;
  const c = q.data;
  const t = c.terms;
  const ccy = currencyLabel(c.cluster);
  const done = (r: ActionResult) => {
    setNotice(r.ok ? { ok: true, text: "Confirmed on chain.", sig: r.signature } : { ok: false, text: r.copy, sig: r.signature });
    q.refresh();
  };
  const plan = `/api/campaigns/${id}/plan`;
  const due = c.refunds.filter((r) => r.state === "due" || r.state === "waiting_for_funds").length;

  return (
    <>
      <div className="workspace-head">
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <h1 className="t-h2">{headline(t.comparator, t.thresholdMilliC)}</h1>
            <StateTag state={c.state} />
          </div>
          <p className="t-body secondary" style={{ marginTop: 6 }}>{t.merchantName} · {windowPhrase(t.obsStart, t.obsEnd, t.timezone)} {zoneAbbr(t.obsStart, t.timezone)} · {t.stationName}</p>
          <Freshness at={q.at} offline={q.offline} onRefresh={q.refresh} />
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {c.state === "active" ? <ActionButton label="Pause sales" path={plan} body={{ action: "pause" }} onDone={done} /> : null}
          {c.state === "paused" ? <ActionButton label="Resume sales" path={plan} body={{ action: "resume" }} onDone={done} kind="primary" /> : null}
          {(c.state === "active" || c.state === "paused") && Date.now() / 1000 > t.salesClose ? <ActionButton label="Close sales" path={plan} body={{ action: "close_sales" }} onDone={done} /> : null}
          {c.state === "resolved" && c.outcome === "yes" ? <ActionButton label="Claim market proceeds" path={plan} body={{ action: "claim_proceeds" }} onDone={done} kind="primary" /> : null}
          {c.state === "resolved" && due === 0 ? <ActionButton label="Reconcile and close" path={plan} body={{ action: "reconcile_and_close" }} onDone={done} /> : null}
          {c.state === "closed" ? <ActionButton label="Withdraw available surplus" path={plan} body={{ action: "withdraw_surplus" }} onDone={done} kind="primary" /> : null}
          {c.checkout ? <Link className="btn btn-ghost btn-sm" href={`/c/${c.checkout.linkId}`}>Open checkout</Link> : null}
        </div>
      </div>

      {notice ? (
        <div className={`banner ${notice.ok ? "banner-info" : "banner-danger"}`} role="status" style={{ marginBottom: 20 }}>
          <span>{notice.text} {notice.sig ? sigLink(notice.sig, c.cluster) : null}</span>
        </div>
      ) : null}

      <p className="t-body" style={{ marginBottom: 24 }}>
        Sold <strong className="tabular">{c.counts.receipts}</strong>, Refund promised <strong className="mono">{money(c.counts.liabilityTotal)}</strong>, Cover bought <strong className="mono">{money(c.counts.sharesBought)}</strong>, Cost so far <strong className="mono">{money(c.counts.spendTotal)}</strong> <span className="muted">{ccy}</span>.
      </p>

      <div className="detail">
        <div style={{ minWidth: 0 }}>
          <Tabs.Root value={current} onValueChange={(v) => setCurrent(v as Tab)}>
            <Tabs.List className="tabs-list" aria-label="Campaign sections">
              <Tabs.Trigger value="sales">Sales</Tabs.Trigger>
              <Tabs.Trigger value="evidence">Evidence</Tabs.Trigger>
              <Tabs.Trigger value="refunds">Refunds{due ? ` (${due})` : ""}</Tabs.Trigger>
            </Tabs.List>
            <Tabs.Content value="sales">
              {c.sales.length === 0 ? <p className="t-body secondary" style={{ padding: "32px 0" }}>No sales yet. Your link is ready.</p> : (
                <table className="table stack">
                  <thead><tr><th>Time</th><th>Customer</th><th className="num">Paid</th><th className="num">Refund</th><th className="num">Cover cost</th><th>Transaction</th><th /></tr></thead>
                  <tbody>
                    {c.sales.map((s) => (
                      <tr key={s.receipt}>
                        <td data-label="Time"><TimeText unix={s.createdAt} tz={t.timezone} /></td>
                        <td data-label="Customer" className="mono">{shortAddr(s.payer)}</td>
                        <td data-label="Paid" className="num mono">{money(s.paid)}</td>
                        <td data-label="Refund" className="num mono">{s.kind === "standard" ? "None" : money(s.liability)}</td>
                        <td data-label="Cover cost" className="num mono">{s.kind === "standard" ? "None" : BigInt(s.shortfall) === 0n ? <Tag tone="accent">Already covered</Tag> : money(s.spend)}</td>
                        <td data-label="Transaction">{sigLink(s.signature, c.cluster)}</td>
                        <td data-label="">{c.state !== "closed" ? <button type="button" className="link t-small" style={{ minHeight: 32 }} onClick={() => setReturning(s)}>Return</button> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Tabs.Content>
            <Tabs.Content value="evidence">
              <ol className="ruled">
                {[
                  { label: "Observation window", at: t.obsStart, detail: `${localString(t.obsStart, t.timezone)} to ${localString(t.obsEnd, t.timezone)}` },
                  ...(c.evidence ? [{ label: `Readings: ${c.evidence.readings} accepted, ${c.evidence.rejected} rejected`, at: null as number | null, detail: c.evidence.extremeMilliC ? `${t.comparator === "ANY_AT_OR_ABOVE" ? "Highest" : "Lowest"} ${celsius(c.evidence.extremeMilliC)}` : "No readings yet" }] : []),
                  { label: "Attestation", at: c.evidence?.attestedAt ?? null, detail: c.evidence?.attestedAt ? `Side ${c.evidence.evaluatedSide?.toUpperCase() ?? "Unknown"}, hash ${c.evidence.evidenceHash.slice(0, 16)}…` : `Awaiting observation. Attest by ${localString(t.attestBy, t.timezone)}.` },
                  { label: "Challenge window", at: c.evidence?.challengeEnd ?? null, detail: c.evidence?.challengeEnd ? `Ends ${localString(c.evidence.challengeEnd, t.timezone)}` : `${Math.round(t.challengeSecs / 60)} minutes after attestation` },
                  { label: "Resolution", at: c.evidence?.resolvedAt ?? null, detail: c.outcome === "none" ? "Not resolved" : `${c.outcome.toUpperCase()}${c.resolvedBy === "default" ? ", by the default rule" : ""}` },
                  ...c.timeline.map((e) => ({ label: e.label, at: e.at, detail: e.signature ? `tx ${e.signature.slice(0, 10)}…` : "" })),
                ].map((e, i) => (
                  <li key={i} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) auto", gap: 12, padding: "14px 0" }}>
                    <div><div style={{ fontWeight: 500 }}>{e.label}</div><div className="t-small muted">{e.detail}</div></div>
                    <div className="t-small muted">{e.at ? <TimeText unix={e.at} tz={t.timezone} /> : null}</div>
                  </li>
                ))}
              </ol>
              {c.evidence && !c.evidence.complete ? <div className="banner banner-warning" style={{ marginTop: 16 }}>Evidence incomplete: no result submitted. {c.evidence.reasons.join("; ")}</div> : null}
              <div style={{ display: "flex", gap: 10, marginTop: 16, flexWrap: "wrap" }}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={async () => { const r = await post(`/api/campaigns/${id}/evidence/refresh`, {}); setNotice(r.ok ? { ok: true, text: "Evidence refreshed from NWS.", sig: null } : { ok: false, text: "Evidence refresh failed. NWS may be delayed.", sig: null }); q.refresh(); }}>Refresh evidence</button>
                {c.evidence ? <a className="btn btn-ghost btn-sm" href={c.evidence.rawUrl}>Raw evidence</a> : null}
              </div>
            </Tabs.Content>
            <Tabs.Content value="refunds">
              {c.outcome === "no" ? <p className="t-body secondary" style={{ padding: "24px 0" }}>Condition not met: no promotional refund due.</p> : null}
              {c.refunds.length === 0 && c.outcome !== "no" ? <p className="t-body secondary" style={{ padding: "24px 0" }}>No refunds due.</p> : null}
              {c.refunds.length > 0 ? (
                <table className="table stack">
                  <thead><tr><th>Customer</th><th className="num">Due</th><th className="num">Paid</th><th>State</th><th>Transaction</th></tr></thead>
                  <tbody>
                    {c.refunds.map((r) => (
                      <tr key={r.receipt}>
                        <td data-label="Customer" className="mono">{shortAddr(r.payer)}</td>
                        <td data-label="Due" className="num mono">{money(r.due)}</td>
                        <td data-label="Paid" className="num mono">{money(r.paid)}</td>
                        <td data-label="State">{r.state === "paid" ? <Tag tone="success" icon="check">Refund paid to original wallet</Tag> : r.state === "waiting_for_funds" ? <Tag tone="warning" icon="clock">Refund awaiting funds</Tag> : r.state === "due" ? <Tag tone="accent" icon="clock">Due</Tag> : <Tag>Not due</Tag>}</td>
                        <td data-label="Transaction">{r.signature ? sigLink(r.signature, c.cluster) : <span className="muted">None yet</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
              {c.state === "resolved" || c.state === "sales_closed" ? (
                <div className="panel" style={{ padding: 20, marginTop: 20, display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
                  <label className="field" style={{ flex: 1, minWidth: 180 }}><span className="field-label">Add refund funds</span><input className="input mono" inputMode="decimal" value={topUp} onChange={(e) => setTopUp(e.target.value)} placeholder="0.00" /></label>
                  <ActionButton label="Add refund funds" path={plan} body={{ action: "top_up_refunds", params: { amount: parseMoney(topUp)?.toString() ?? "0" } }} onDone={done} />
                </div>
              ) : null}
            </Tabs.Content>
          </Tabs.Root>
        </div>
        <aside className="inspector">
          <div className="panel" style={{ padding: 20 }}>
            <h2 className="t-label secondary">Cover</h2>
            <CoverMeter cover={c.cover} currency={ccy} />
            <h2 className="t-label secondary" style={{ marginTop: 28 }}>Terms</h2>
            <dl className="ruled" style={{ marginTop: 8 }}>
              <div className="ruled-row"><dt>Rule</dt><dd>{t.comparator === "ANY_AT_OR_ABOVE" ? "At or above" : "At or below"} {thresholdText(t.thresholdMilliC)}</dd></div>
              <div className="ruled-row"><dt>Station</dt><dd className="mono">{t.stationId}</dd></div>
              <div className="ruled-row"><dt>Refund</dt><dd>{bpsPercent(t.refundBps)} of the sale</dd></div>
              <div className="ruled-row"><dt>Cost limit</dt><dd>{bpsPercent(t.maxCostBps)} per sale</dd></div>
              <div className="ruled-row"><dt>Sales close</dt><dd><TimeText unix={t.salesClose} tz={t.timezone} /></dd></div>
              <div className="ruled-row"><dt>Market ends</dt><dd><TimeText unix={t.endTs} tz={t.timezone} /></dd></div>
              <div className="ruled-row"><dt>Attest by</dt><dd><TimeText unix={t.attestBy} tz={t.timezone} /></dd></div>
              <div className="ruled-row"><dt>Terms hash</dt><dd className="mono break" style={{ maxWidth: 180 }}>{t.termsHash.slice(0, 20)}…</dd></div>
              <div className="ruled-row"><dt>Market</dt><dd className="mono">{c.cluster === "devnet" ? <a className="link" href={`https://explorer.solana.com/address/${c.market}?cluster=devnet`}>{shortAddr(c.market)}</a> : shortAddr(c.market)}</dd></div>
              <div className="ruled-row"><dt>Authority</dt><dd className="mono">{shortAddr(c.authority)}</dd></div>
            </dl>
            <LinksPanel campaignId={id} links={c.links} onCreated={q.refresh} />
          </div>
        </aside>
      </div>
      <ReturnSheet sale={returning} cluster={c.cluster} onDone={done} onClose={() => setReturning(null)} />
    </>
  );
}
