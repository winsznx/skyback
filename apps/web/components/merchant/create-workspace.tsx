"use client";

import { useState } from "react";
import { post } from "@/lib/api";
import { useMerchant } from "@/lib/merchant";
import type { MerchantSession } from "@/lib/types";

/** First sign-in: a merchant has no workspace yet. One field, one button. */
export function CreateWorkspace() {
  const m = useMerchant();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <section style={{ maxWidth: 480, padding: "48px 0" }}>
      <h1 className="t-h2">Name your shop</h1>
      <p className="t-body secondary" style={{ marginTop: 10 }}>This is the workspace your campaigns, sales and refunds live in. Customers see this name at checkout.</p>
      <form
        className="card"
        style={{ padding: 24, marginTop: 28, display: "grid", gap: 16 }}
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr(null);
          const r = await post<MerchantSession>("/api/orgs", { name: name.trim() });
          if (r.ok) await m.reload();
          else setErr(r.status === 0 ? "Can't reach Skyback. Try again." : "The workspace could not be created. Try again.");
          setBusy(false);
        }}
      >
        <label className="field">
          <span className="field-label">Shop name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoComplete="organization" autoFocus />
        </label>
        <button type="submit" className="btn btn-primary btn-block" disabled={busy || name.trim().length === 0}>{busy ? "Creating workspace..." : "Create workspace"}</button>
        {err ? <p className="field-error" role="alert">{err}</p> : null}
      </form>
    </section>
  );
}
