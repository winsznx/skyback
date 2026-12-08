"use client";

import Link from "next/link";
import type { MerchantCampaign } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import { headline, money, currencyLabel } from "@/lib/format";
import { windowPhrase, zoneAbbr } from "@/lib/time";
import { QueueTag } from "@/components/tag";
import { IconPlus } from "@/components/icons";
import { ErrorState, Freshness, LoadingRows } from "@/components/merchant/states";

export default function Campaigns() {
  const q = useApi<{ campaigns: MerchantCampaign[] }>("/api/campaigns");
  const list = q.data?.campaigns ?? null;
  return (
    <>
      <div className="workspace-head">
        <div>
          <h1 className="t-h2">Campaigns</h1>
          <Freshness at={q.at} offline={q.offline} onRefresh={q.refresh} />
        </div>
        <Link href="/app/new" className="btn btn-primary"><IconPlus size={16} />New campaign</Link>
      </div>
      {q.loading ? <LoadingRows label="Checking confirmed balances..." /> : null}
      {!q.loading && !list && q.res && !q.res.ok ? <ErrorState status={q.res.status} onRetry={q.refresh} /> : null}
      {list && list.length === 0 ? (
        <section style={{ padding: "64px 0", maxWidth: 520 }}>
          <h2 className="t-h3">No campaigns yet. Start with the weather.</h2>
          <p className="t-body secondary" style={{ marginTop: 8 }}>Pick a station, a threshold and a window. You see the cost before anything is signed.</p>
          <Link href="/app/new" className="btn btn-primary" style={{ marginTop: 20 }}>New campaign</Link>
        </section>
      ) : null}
      {list && list.length > 0 ? (
        <div role="list">
          {list.map((c) => (
            <div className="queue-row" role="listitem" key={c.id}>
              <div className="q-tag"><QueueTag tag={c.queueTag} /></div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>{headline(c.terms.comparator, c.terms.thresholdMilliC)} <span className="secondary" style={{ fontWeight: 400 }}>{c.terms.merchantName}</span></div>
                <div className="t-small muted">{windowPhrase(c.terms.obsStart, c.terms.obsEnd, c.terms.timezone)} {zoneAbbr(c.terms.obsStart, c.terms.timezone)} · {c.terms.stationId}</div>
              </div>
              <div className="q-cost" style={{ textAlign: "right" }}>
                <div className="t-label muted">Cost so far</div>
                <div className="mono">{money(c.costSoFar)} {currencyLabel(c.cluster)}</div>
              </div>
              <div style={{ textAlign: "right" }}><Link className="btn btn-secondary btn-sm" href={`/app/c/${c.id}`}>Open</Link></div>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}
