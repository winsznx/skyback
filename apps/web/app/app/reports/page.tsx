"use client";

import { useState } from "react";
import type { MerchantCampaign } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import { headline } from "@/lib/format";
import { utcString } from "@/lib/time";

export default function Reports() {
  const camps = useApi<{ campaigns: MerchantCampaign[] }>("/api/campaigns");
  const [campaign, setCampaign] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [at, setAt] = useState<number | null>(null);
  const qs = `campaign=${encodeURIComponent(campaign)}&cluster=devnet`;
  return (
    <>
      <div className="workspace-head">
        <div>
          <h1 className="t-h2">Reports</h1>
          <p className="t-body secondary" style={{ marginTop: 6 }}>Reconciliation from finalized chain records: sales, cover bought, fees, returns, refunds and anything still being reconciled.</p>
        </div>
      </div>
      <div className="panel" style={{ padding: 24, maxWidth: 640, display: "grid", gap: 16 }}>
        <label className="field">
          <span className="field-label">Campaign</span>
          <select className="select" value={campaign} onChange={(e) => setCampaign(e.target.value)}>
            <option value="">All campaigns</option>
            {(camps.data?.campaigns ?? []).map((c) => <option key={c.id} value={c.id}>{headline(c.terms.comparator, c.terms.thresholdMilliC)} · {c.terms.merchantName}</option>)}
          </select>
        </label>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-primary" disabled={state === "busy"} onClick={async () => {
            setState("busy");
            try {
              const res = await fetch(`/api/reports/reconciliation?${qs}&format=csv`, { credentials: "include" });
              if (!res.ok) throw new Error(String(res.status));
              const blob = await res.blob();
              const a = document.createElement("a");
              a.href = URL.createObjectURL(blob);
              a.download = `skyback-reconciliation-${campaign || "all"}.csv`;
              a.click();
              URL.revokeObjectURL(a.href);
              setAt(Math.floor(Date.now() / 1000));
              setState("done");
            } catch {
              setState("error");
            }
          }}>{state === "busy" ? "Preparing report..." : "Export reconciliation CSV"}</button>
          <a className="btn btn-ghost" href={`/api/reports/reconciliation?${qs}&format=json`}>JSON</a>
        </div>
        {state === "done" && at ? <p className="t-small" role="status">Report downloaded. Generated {utcString(at)}.</p> : null}
        {state === "error" ? <p className="field-error" role="alert">The report could not be prepared. Try again.</p> : null}
        <p className="t-small muted">Some transactions may still be reconciling. The export includes their status, and unknown values are marked Unknown, never zero.</p>
      </div>
    </>
  );
}
