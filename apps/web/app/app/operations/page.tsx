"use client";

import { useApi } from "@/lib/use-api";
import { post } from "@/lib/api";
import { utcString } from "@/lib/time";
import { ErrorState, LoadingRows } from "@/components/merchant/states";
import { Tag } from "@/components/tag";

interface Ops {
  jobs: { id: string; type: string; status: string; attempts: number; lastError: string | null; nextRetry: number | null }[];
  rpc: { ok: boolean; slot: number | null };
  cursors: { address: string; lastSlot: number | null; updatedAt: number }[];
  alerts: { at: number; text: string }[];
}

export default function Operations() {
  const q = useApi<Ops>("/api/operations");
  if (q.loading) return <LoadingRows label="Reading worker health..." />;
  if (!q.data) return q.res && !q.res.ok ? <ErrorState status={q.res.status} onRetry={q.refresh} /> : null;
  const o = q.data;
  return (
    <>
      <div className="workspace-head"><div><h1 className="t-h2">Operations</h1><p className="t-small muted" style={{ marginTop: 4 }}>Operator only. No spending actions here.</p></div></div>
      <div style={{ display: "flex", gap: 10, marginBottom: 24, flexWrap: "wrap" }}>
        <Tag tone={o.rpc.ok ? "success" : "danger"} icon={o.rpc.ok ? "check" : "cross"}>RPC {o.rpc.ok ? `slot ${o.rpc.slot?.toLocaleString("en-US") ?? "Unknown"}` : "degraded"}</Tag>
        {o.alerts.length ? <Tag tone="warning" icon="alert">{o.alerts.length} alerts</Tag> : <Tag tone="neutral">No alerts</Tag>}
      </div>
      {o.alerts.length ? <ul className="ruled" style={{ marginBottom: 32 }}>{o.alerts.map((a, i) => <li key={i} className="ruled-row"><span>{a.text}</span><span className="t-small muted">{utcString(a.at)}</span></li>)}</ul> : null}
      <h2 className="t-h3">Jobs</h2>
      <table className="table stack" style={{ marginTop: 12 }}>
        <thead><tr><th>Job</th><th>Status</th><th className="num">Attempts</th><th>Last error</th><th /></tr></thead>
        <tbody>
          {o.jobs.map((j) => (
            <tr key={j.id}>
              <td data-label="Job" className="mono">{j.type} <span className="muted">{j.id.slice(0, 24)}</span></td>
              <td data-label="Status"><Tag tone={j.status === "failed" ? "danger" : j.status === "running" ? "accent" : "neutral"}>{j.status}</Tag></td>
              <td data-label="Attempts" className="num mono">{j.attempts}</td>
              <td data-label="Last error" className="t-small">{j.lastError ?? ""}</td>
              <td data-label="">{j.status === "failed" ? <button type="button" className="btn btn-secondary btn-sm" onClick={async () => { await post(`/api/operations/jobs/${j.id}/retry`, {}); q.refresh(); }}>Retry</button> : null}</td>
            </tr>
          ))}
          {o.jobs.length === 0 ? <tr><td colSpan={5} className="muted">No jobs queued.</td></tr> : null}
        </tbody>
      </table>
      <h2 className="t-h3" style={{ marginTop: 32 }}>Chain cursors</h2>
      <ul className="ruled" style={{ marginTop: 12 }}>
        {o.cursors.map((c) => <li key={c.address} className="ruled-row"><span className="mono">{c.address}</span><span className="mono t-small">{c.lastSlot?.toLocaleString("en-US") ?? "Unknown"} · {utcString(c.updatedAt)}</span></li>)}
        {o.cursors.length === 0 ? <li className="ruled-row"><span className="muted">No cursors yet.</span></li> : null}
      </ul>
    </>
  );
}
