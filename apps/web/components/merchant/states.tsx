"use client";

import { utcString } from "@/lib/time";

export function LoadingRows({ label, rows = 4 }: { label: string; rows?: number }) {
  return (
    <div aria-busy="true" aria-label={label}>
      <p className="t-small muted" style={{ marginBottom: 12 }}>{label}</p>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} style={{ display: "flex", gap: 20, padding: "18px 0", borderTop: "1px solid var(--border)" }}>
          <span className="skeleton-bar" style={{ width: 120 }} />
          <span className="skeleton-bar" style={{ width: "40%" }} />
          <span className="skeleton-bar" style={{ width: 80, marginLeft: "auto" }} />
        </div>
      ))}
    </div>
  );
}

export function Freshness({ at, offline, onRefresh }: { at: number | null; offline: boolean; onRefresh: () => void }) {
  if (!at) return null;
  const stale = Date.now() / 1000 - at > 60;
  return (
    <div className="t-small muted" style={{ display: "flex", gap: 10, alignItems: "center" }}>
      {offline ? <span className="tag tag-warning">Offline · last known numbers</span> : null}
      <span title={utcString(at)}>{stale || offline ? `As of ${utcString(at)}` : "Up to date"}</span>
      <button type="button" className="link" onClick={onRefresh} style={{ minHeight: 32 }}>Refresh</button>
    </div>
  );
}

export function ErrorState({ status, onRetry }: { status: number; onRetry: () => void }) {
  const title = status === 403 ? "Permission denied." : status === 404 ? "Not found." : status === 0 ? "Can't reach Skyback." : "Something went wrong.";
  const body = status === 403 ? "Your role in this workspace can't open this." : status === 404 ? "This campaign does not exist in your workspace." : "No new transaction has been confirmed. Check status before retrying.";
  return (
    <div style={{ padding: "48px 0", maxWidth: 520 }}>
      <h2 className="t-h3">{title}</h2>
      <p className="t-body secondary" style={{ marginTop: 8 }}>{body}</p>
      {status !== 403 && status !== 404 ? <button type="button" className="btn btn-secondary" style={{ marginTop: 20 }} onClick={onRetry}>Try again</button> : null}
    </div>
  );
}
