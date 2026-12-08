"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { CampaignDetail, MerchantCampaign } from "@/lib/types";
import { api } from "@/lib/api";
import { useApi } from "@/lib/use-api";
import { headline, money, shortAddr } from "@/lib/format";
import { TimeText } from "../time-text";
import { Tag } from "../tag";
import { ErrorState, LoadingRows } from "./states";

/** Sales or refunds across every campaign in the workspace. */
export function Across({ kind }: { kind: "sales" | "refunds" }) {
  const list = useApi<{ campaigns: MerchantCampaign[] }>("/api/campaigns");
  const [details, setDetails] = useState<CampaignDetail[] | null>(null);
  useEffect(() => {
    const cs = list.data?.campaigns;
    if (!cs) return;
    let live = true;
    Promise.all(cs.map((c) => api<CampaignDetail>(`/api/campaigns/${c.id}`))).then((rs) => {
      if (live) setDetails(rs.flatMap((r) => (r.ok ? [r.data] : [])));
    });
    return () => {
      live = false;
    };
  }, [list.data]);

  const title = kind === "sales" ? "Sales" : "Refunds";
  if (list.loading || (list.data && !details)) return <><h1 className="t-h2" style={{ marginBottom: 24 }}>{title}</h1><LoadingRows label={kind === "sales" ? "Checking confirmed payments..." : "Checking refunds..."} /></>;
  if (!list.data) return list.res && !list.res.ok ? <ErrorState status={list.res.status} onRetry={list.refresh} /> : null;
  interface Row { d: CampaignDetail; key: string; at: number | null; payer: string; a: string; b: string | null; sig: string | null; state: string }
  const rows: Row[] = (details ?? []).flatMap((d): Row[] =>
    kind === "sales"
      ? d.sales.map((s) => ({ d, key: s.receipt, at: s.createdAt, payer: s.payer, a: s.paid, b: s.kind === "standard" ? null : s.liability, sig: s.signature, state: s.kind === "standard" ? "No promise" : BigInt(s.shortfall) === 0n ? "Already covered" : "Covered" }))
      : d.refunds.map((r) => ({ d, key: r.receipt, at: null as number | null, payer: r.payer, a: r.due, b: r.paid, sig: r.signature, state: r.state })),
  );
  return (
    <>
      <div className="workspace-head"><h1 className="t-h2">{title}</h1></div>
      {rows.length === 0 ? <p className="t-body secondary" style={{ padding: "32px 0" }}>{kind === "sales" ? "No confirmed payments" : "No refunds due"}.</p> : (
        <table className="table stack">
          <thead><tr><th>Campaign</th>{kind === "sales" ? <th>Time</th> : null}<th>Customer</th><th className="num">{kind === "sales" ? "Paid" : "Due"}</th><th className="num">{kind === "sales" ? "Refund" : "Paid"}</th><th>State</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td data-label="Campaign"><Link className="link" href={`/app/c/${r.d.id}${kind === "refunds" ? "/refunds" : ""}`}>{headline(r.d.terms.comparator, r.d.terms.thresholdMilliC)}</Link></td>
                {kind === "sales" ? <td data-label="Time"><TimeText unix={r.at} tz={r.d.terms.timezone} /></td> : null}
                <td data-label="Customer" className="mono">{shortAddr(r.payer)}</td>
                <td data-label={kind === "sales" ? "Paid" : "Due"} className="num mono">{money(r.a)}</td>
                <td data-label={kind === "sales" ? "Refund" : "Paid"} className="num mono">{r.b === null ? "None" : money(r.b)}</td>
                <td data-label="State"><Tag tone={r.state === "paid" ? "success" : r.state === "waiting_for_funds" ? "warning" : "neutral"}>{r.state === "waiting_for_funds" ? "Refund awaiting funds" : r.state === "paid" ? "Paid" : r.state === "due" ? "Due" : r.state === "not_due" ? "Not due" : r.state}</Tag></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
