"use client";

import { useState } from "react";
import type { StatsView } from "@/lib/types";
import { money } from "@/lib/format";
import { utcString } from "@/lib/time";
import { post } from "@/lib/api";

const DEFS: { key: keyof StatsView; label: string; def: string; money?: boolean }[] = [
  { key: "checkouts", label: "Checkouts", def: "Confirmed checkout transactions that created a receipt. From receipt accounts." },
  { key: "customerWallets", label: "Customer wallets", def: "Distinct payers on those receipts." },
  { key: "externalWallets", label: "Outside wallets", def: "Paying wallets that are not the builder's or a test wallet (all listed below). Most visitors get devnet test money from Skyback's faucet." },
  { key: "selfFundedWallets", label: "Self-funded outside wallets", def: "Outside wallets that brought their own devnet test money instead of using Skyback's faucet. The strictest count." },
  { key: "swaps", label: "Swaps", def: "pm-AMM swaps made by campaign authorities, from inner instructions." },
  { key: "volume", label: "Volume", def: "Sum of swap inputs, gross before fee, in mUSDC. No double counting.", money: true },
  { key: "feesDao", label: "Fees to PREDICT's DAO", def: "The DAO half of the 2% swap fee.", money: true },
  { key: "feesCampaign", label: "Fees kept by campaigns", def: "The creator half, which stays with the campaign because it is both authority and swapper.", money: true },
  { key: "campaigns", label: "Campaigns", def: "Campaign accounts created by the program." },
  { key: "activeCampaigns", label: "Active campaigns", def: "Campaigns currently selling." },
  { key: "markets", label: "Markets", def: "pm-AMM markets created by campaign authorities." },
  { key: "refundsPaid", label: "Refunds paid", def: "Receipts whose refund was transferred to the original payer." },
  { key: "refundsPaidAmount", label: "Refund value paid", def: "Sum of those refund transfers.", money: true },
  { key: "receiptsWithSwap", label: "Receipts with a swap", def: "Receipts whose checkout bought cover in the same transaction." },
  { key: "receiptsCoveredBySurplus", label: "No swap needed", def: "Receipts where cover was already there, so nothing was bought." },
];

export function StatsClient({ initial }: { initial: StatsView | null }) {
  const [s, setS] = useState<StatsView | null>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", marginTop: 24 }}>
        <span className="t-small secondary">
          {s ? <>Last indexed slot <span className="mono">{s.lastIndexedSlot?.toLocaleString("en-US") ?? "Unknown"}</span> · computed {utcString(s.computedAt)}</> : "Counting from the chain..."}
        </span>
        <span style={{ flex: 1 }} />
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={async () => {
          setBusy(true);
          setErr(null);
          const r = await post<StatsView>("/api/public/stats/recompute", {});
          if (r.ok) setS(r.data);
          else setErr("Recompute failed. The numbers shown are the last indexed ones.");
          setBusy(false);
        }}>{busy ? "Counting from the chain..." : "Recompute from the chain"}</button>
        <a className="btn btn-ghost btn-sm" href="/api/public/stats">JSON</a>
        <a className="btn btn-ghost btn-sm" href="/api/public/stats.csv">CSV</a>
      </div>
      {err ? <div className="banner banner-warning" style={{ marginTop: 12 }}>{err}</div> : null}
      <div className="stat-grid" style={{ marginTop: 24 }}>
        {DEFS.map((d) => {
          const raw = s ? s[d.key] : null;
          const val = raw === null || raw === undefined ? "Unknown" : d.money ? money(String(raw)) : Number(raw).toLocaleString("en-US");
          return (
            <div className="stat" key={d.key}>
              <div className="t-label secondary">{d.label}</div>
              <div className="v" aria-live="polite">{s ? val : <span className="skeleton-bar" style={{ width: 64, height: 28 }} aria-label="Counting" />}</div>
              <p className="t-small muted" style={{ marginTop: 8 }}>{d.def}</p>
            </div>
          );
        })}
      </div>
      {s ? (
        <section style={{ marginTop: 40 }}>
          <h2 className="t-h3">Internal wallets</h2>
          <p className="t-small secondary" style={{ marginTop: 6 }}>Builder keys, the demo merchant, the demo funder and test scripts. They are counted as internal.</p>
          <ul style={{ marginTop: 12, display: "grid", gap: 6 }}>
            {s.internalWallets.map((w) => <li key={w} className="mono break">{w}</li>)}
          </ul>
        </section>
      ) : null}
    </>
  );
}
