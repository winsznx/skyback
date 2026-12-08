import type { Metadata } from "next";
import Link from "next/link";
import { api } from "@/lib/api";
import type { ReceiptPublic } from "@/lib/types";
import { celsius, currencyLabel, explorerTx, headline, money, thresholdText } from "@/lib/format";
import { localString, utcString, windowPhrase, zoneAbbr } from "@/lib/time";
import { PublicPage, Unavailable } from "@/components/chrome";
import { RECEIPT_TONE } from "@/components/tag";
import { IconAlert, IconCheck, IconClock, IconDash } from "@/components/icons";
import { RefundButton } from "@/components/refund-button";
import { CopyButton } from "@/components/copy-button";
import { TimeText } from "@/components/time-text";
import { PrintButton } from "@/components/print-button";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  const r = await api<ReceiptPublic>(`/api/public/receipts/${encodeURIComponent(token)}`);
  if (!r.ok) return { title: "Receipt" };
  return {
    title: "Receipt",
    description: r.data.statusLine,
    robots: { index: false },
    openGraph: { title: `Paid ${money(r.data.paid)}. Refund covered.`, images: [{ url: `/og/r/${token}.png`, width: 1200, height: 630, alt: `Paid ${money(r.data.paid)}. Refund covered.` }] },
  };
}

const ICON = { check: IconCheck, clock: IconClock, alert: IconAlert, dash: IconDash, cross: IconDash, pause: IconClock, pulse: IconClock };

export default async function ReceiptPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await api<ReceiptPublic>(`/api/public/receipts/${encodeURIComponent(token)}`);
  if (!r.ok) {
    return (
      <PublicPage>
        {r.status === 404 ? <Unavailable title="Receipt not found." body="Check the link from your payment." /> : <Unavailable title="We can't load this receipt right now." body="Your payment record is on chain. Try again in a moment." action={<Link className="btn btn-secondary" href={`/r/${token}`}>Refresh</Link>} />}
      </PublicPage>
    );
  }
  const rc = r.data;
  const c = rc.campaign;
  const t = c.terms;
  const ccy = currencyLabel(rc.cluster);
  const tone = RECEIPT_TONE[rc.status];
  const I = ICON[tone.icon];
  const color = tone.tone === "success" ? "var(--success)" : tone.tone === "warning" ? "var(--warning)" : "var(--ink-secondary)";
  const ev = rc.evidence;
  const sigHref = rc.cluster === "devnet" ? `/v/${rc.signature}` : explorerTx(rc.signature, rc.cluster);

  return (
    <PublicPage>
      <article className="receipt">
        <div className="t-label muted">{t.merchantName} · Receipt</div>
        <div className="verdict" style={{ marginTop: 14 }} role="status">
          <span className="ico" style={{ color }}><I /></span>
          <div>
            <h1 className="t-h3">{rc.statusLine}</h1>
            <p className="t-small secondary" style={{ marginTop: 4 }}>{headline(t.comparator, t.thresholdMilliC)} {rc.kind === "standard" ? "This purchase has no refund promise." : ""}</p>
          </div>
        </div>
        {rc.refundDue ? <RefundButton token={rc.token} /> : null}
        {rc.status === "hit_refunded" && rc.refundSignature ? (
          <p className="t-small secondary" style={{ marginTop: 16 }}>Refund sent to the wallet you paid from. <a className="link" href={rc.cluster === "devnet" ? `/v/${rc.refundSignature}` : "#"}>See the refund</a></p>
        ) : null}
        {rc.status === "refund_awaiting_funds" ? <div className="banner banner-warning" style={{ marginTop: 16 }}>Refund awaiting funds. The shop must add funds; the refund stays due.</div> : null}

        <dl className="ruled" style={{ marginTop: 28 }}>
          <div className="ruled-row"><dt>Paid</dt><dd className="mono">{money(rc.paid)} {ccy}</dd></div>
          <div className="ruled-row"><dt>Refund promise</dt><dd className="mono">{rc.kind === "standard" ? "None" : `${money(rc.refundPromise)} ${ccy}`}</dd></div>
          {BigInt(rc.refundPaid) > 0n ? <div className="ruled-row"><dt>Refund paid</dt><dd className="mono">{money(rc.refundPaid)} {ccy}</dd></div> : null}
          {BigInt(rc.ordinaryReturned) > 0n ? <div className="ruled-row"><dt>Returned by the shop</dt><dd className="mono">{money(rc.ordinaryReturned)} {ccy}</dd></div> : null}
          <div className="ruled-row"><dt>Rule</dt><dd>Any reading {t.comparator === "ANY_AT_OR_ABOVE" ? "at or above" : "at or below"} {thresholdText(t.thresholdMilliC)}</dd></div>
          <div className="ruled-row"><dt>Station</dt><dd>{t.stationName} <span className="mono muted">{t.stationId}</span></dd></div>
          <div className="ruled-row"><dt>Window</dt><dd title={`${utcString(t.obsStart)} to ${utcString(t.obsEnd)}`}>{windowPhrase(t.obsStart, t.obsEnd, t.timezone)} {zoneAbbr(t.obsStart, t.timezone)}</dd></div>
          <div className="ruled-row"><dt>Paid at</dt><dd><TimeText unix={rc.createdAt} tz={t.timezone} /></dd></div>
          <div className="ruled-row"><dt>Receipt id</dt><dd className="mono break">{rc.address}</dd></div>
          <div className="ruled-row"><dt>Transaction</dt><dd className="mono break">{sigHref ? <a className="link" href={sigHref}>{rc.signature.slice(0, 20)}…</a> : rc.signature}</dd></div>
          <div className="ruled-row"><dt>Network</dt><dd>{rc.cluster === "devnet" ? "Solana devnet, test money" : "Fork result"}</dd></div>
          <div className="ruled-row"><dt>Terms hash</dt><dd className="mono break">{t.termsHash}</dd></div>
        </dl>

        {ev ? (
          <section style={{ marginTop: 40 }} aria-labelledby="evidence">
            <h2 id="evidence" className="t-h3">Evidence</h2>
            {ev.label === "historical-replay" ? <p className="banner banner-neutral" style={{ marginTop: 12 }}>Historical replay, not a live campaign.</p> : null}
            <p className="t-small secondary" style={{ marginTop: 8 }}>Checked from the National Weather Service station {t.stationId}. Readings and hashes are public.</p>
            <dl className="ruled" style={{ marginTop: 16 }}>
              <div className="ruled-row"><dt>Readings accepted</dt><dd className="mono">{ev.readings}{ev.rejected ? <span className="muted"> ({ev.rejected} rejected)</span> : null}</dd></div>
              <div className="ruled-row"><dt>{t.comparator === "ANY_AT_OR_ABOVE" ? "Highest reading" : "Lowest reading"}</dt><dd className="mono">{ev.extremeMilliC ? celsius(ev.extremeMilliC) : "Unknown"}{ev.extremeAt ? <span className="muted"> at {localString(Math.floor(Date.parse(ev.extremeAt) / 1000), t.timezone)}</span> : null}</dd></div>
              <div className="ruled-row"><dt>Result</dt><dd>{ev.evaluatedSide === "yes" ? `It ${t.comparator === "ANY_AT_OR_ABOVE" ? "hit" : "dropped to"} ${thresholdText(t.thresholdMilliC)}` : ev.evaluatedSide === "no" ? "Threshold not reached" : "Incomplete: no result"}</dd></div>
              {!ev.complete ? <div className="ruled-row"><dt>Why incomplete</dt><dd>{ev.reasons.join("; ")}</dd></div> : null}
              <div className="ruled-row"><dt>Evidence hash</dt><dd className="mono break">{ev.evidenceHash}</dd></div>
              <div className="ruled-row"><dt>Attested</dt><dd><TimeText unix={ev.attestedAt} tz={t.timezone} /></dd></div>
              <div className="ruled-row"><dt>Resolved</dt><dd><TimeText unix={ev.resolvedAt} tz={t.timezone} /></dd></div>
            </dl>
            <div style={{ display: "flex", gap: 10, marginTop: 16, flexWrap: "wrap" }} className="no-print">
              <a className="btn btn-secondary btn-sm" href={ev.rawUrl}>Raw evidence file</a>
              <CopyButton value={ev.evidenceHash} label="Copy hash" />
            </div>
          </section>
        ) : null}

        {rc.status === "evidence_late" ? <p className="t-small muted" style={{ marginTop: 24 }}>If no one confirms the weather by <TimeText unix={t.attestBy} tz={t.timezone} />, anyone can resolve it in your favour and the refund is paid.</p> : null}

        <div style={{ display: "flex", gap: 10, marginTop: 40, flexWrap: "wrap" }} className="no-print">
          <PrintButton />
          <Link className="btn btn-ghost" href="/">Back to the shop</Link>
        </div>
      </article>
    </PublicPage>
  );
}
