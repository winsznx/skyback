"use client";

import { useEffect } from "react";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <main className="frame" style={{ padding: "96px 24px", maxWidth: 560 }}>
      <h1 className="t-h2">Something went wrong.</h1>
      <p className="t-lead secondary" style={{ marginTop: 12 }}>No new transaction has been confirmed. Check status before retrying.</p>
      <div style={{ display: "flex", gap: 12, marginTop: 24 }}>
        <button type="button" className="btn btn-primary" onClick={reset}>Try again</button>
        <a className="btn btn-secondary" href="/status">Check status</a>
      </div>
      <p className="t-small muted mono" style={{ marginTop: 24, overflowWrap: "anywhere" }}>{error.digest ? `Reference ${error.digest}. ` : ""}{error.message.slice(0, 240)}</p>
    </main>
  );
}
