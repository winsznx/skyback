import { Fragment } from "react";
import { api } from "@/lib/api";
import type { DemoStatus, StatusView } from "@/lib/types";
import { money } from "@/lib/format";
import { PublicPage } from "@/components/chrome";
import { Tag } from "@/components/tag";
import { utcString } from "@/lib/time";

export const dynamic = "force-dynamic";
export const metadata = { title: "Status" };

function demoTag(d: DemoStatus | undefined) {
  if (!d) return "Unknown";
  if (!d.payable) return <Tag tone="danger" icon="cross">Not payable right now</Tag>;
  return <Tag tone="success" icon="check">{`Payable, sales open until ${d.salesClose ? utcString(d.salesClose) : "Unknown"}`}</Tag>;
}

export default async function StatusPage() {
  const r = await api<StatusView>("/api/public/status");
  const s = r.ok ? r.data : null;
  const row = (k: string, v: React.ReactNode) => <div className="ruled-row"><dt>{k}</dt><dd className="break">{v}</dd></div>;
  return (
    <PublicPage>
      <section style={{ paddingTop: 40, maxWidth: 760 }}>
        <h1 className="t-h1">Status</h1>
        <p className="t-small muted" style={{ marginTop: 10 }}>Checked {utcString(r.at)}</p>
        {!s ? <div className="banner banner-danger" style={{ marginTop: 20 }}>The Skyback API did not answer. Existing receipts and refunds stay on chain.</div> : null}
        <dl className="ruled" style={{ marginTop: 24 }}>
          {row("Network", s ? <Tag tone="accent">Solana {s.cluster}</Tag> : "Unknown")}
          {row("RPC", s ? (s.rpcOk ? <Tag tone="success" icon="check">Reachable, slot {s.slot?.toLocaleString("en-US") ?? "Unknown"}</Tag> : <Tag tone="danger" icon="cross">Degraded</Tag>) : "Unknown")}
          {row("Worker and indexer", s ? (s.workerOk ? <Tag tone="success" icon="check">Running</Tag> : <Tag tone="danger" icon="cross">Not reporting</Tag>) : "Unknown")}
          {row("Last indexed slot", <span className="mono">{s?.lastIndexedSlot?.toLocaleString("en-US") ?? "Unknown"}</span>)}
          {row("Skyback program", <span className="mono">{s?.programId ?? "Unknown"}</span>)}
          {row("Skyback upgrade key", <span className="mono">{s?.skybackUpgradeAuthority ?? "Unknown"}</span>)}
          {row("PREDICT pm-AMM program", <span className="mono">{s?.pmAmmProgramId ?? "Unknown"}</span>)}
          {row("PREDICT deployed bytes (SHA-256)", <span className="mono">{s?.predictHash ?? "Unknown"}</span>)}
        </dl>
        <h2 className="t-h3" style={{ marginTop: 40 }}>Demo checkouts</h2>
        <dl className="ruled" style={{ marginTop: 12 }}>
          {row("Live checkout (/ and /try)", demoTag(s?.demos.live))}
          {row("Forced failure (/try)", demoTag(s?.demos.rollback))}
        </dl>
        <h2 className="t-h3" style={{ marginTop: 40 }}>Builder wallets</h2>
        <dl className="ruled" style={{ marginTop: 12 }}>
          {(s?.wallets ?? []).map((w) => <Fragment key={w.address}>{row(w.role, <span className="mono">{w.address.slice(0, 4)}&hellip;{w.address.slice(-4)} &middot; {w.sol === null ? "Unknown" : (w.sol / 1e9).toFixed(3)} SOL &middot; {w.collateral === null ? "Unknown" : money(w.collateral)} mUSDC</span>)}</Fragment>)}
        </dl>
        <h2 className="t-h3" style={{ marginTop: 40 }}>Disclosures</h2>
        <ul className="ruled" style={{ marginTop: 12 }}>
          {(s?.notes ?? []).map((n) => <li key={n} className="ruled-row"><span>{n}</span></li>)}
        </ul>
      </section>
    </PublicPage>
  );
}
