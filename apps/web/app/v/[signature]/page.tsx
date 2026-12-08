import Link from "next/link";
import { api } from "@/lib/api";
import type { VerifyView } from "@/lib/types";
import { money, shortAddr, signedMoney } from "@/lib/format";
import { utcString } from "@/lib/time";
import { PublicPage, Unavailable } from "@/components/chrome";
import { StaticRails } from "@/components/proof-panel";
import { Tag } from "@/components/tag";
import { VerifyForm } from "@/components/verify-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Verify", robots: { index: false } };

export default async function VerifyPage({ params }: { params: Promise<{ signature: string }> }) {
  const { signature } = await params;
  const r = await api<VerifyView>(`/api/public/verify/${encodeURIComponent(signature)}`, { revalidate: 60 });
  if (!r.ok) {
    const title = r.code === "NOT_SKYBACK" ? "Not a Skyback transaction." : r.code === "NOT_FOUND" || r.status === 404 ? "Transaction not found on this cluster." : "We can't read the chain right now.";
    return (
      <PublicPage current="verify">
        <Unavailable title={title} body={r.code === "NOT_FOUND" ? "This page reads Solana devnet. Fork results come from the proof file." : undefined} action={<Link className="btn btn-secondary" href="/v">Verify another</Link>} />
        <div style={{ maxWidth: 720 }}><VerifyForm initial={signature} /></div>
      </PublicPage>
    );
  }
  const v = r.data;
  const d = v.rails.deltas;
  const rows = v.kind === "checkout"
    ? [
        { label: "You pay", amount: d ? signedMoney(d.customer) : "Unknown" },
        { label: "Shop receives", amount: d ? signedMoney(d.shop) : "Unknown" },
        { label: "Refund covered", amount: d ? `${signedMoney(d.cover)} cover${BigInt(d.cover) === 0n && v.ok ? ", already covered" : ""}` : "Unknown" },
        { label: "Receipt written", amount: d ? String(d.receipts) : "Unknown" },
      ]
    : null;
  const failed = !v.ok;
  return (
    <PublicPage current="verify">
      <section style={{ paddingTop: 32 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <Tag tone={v.cluster === "devnet" ? "accent" : "warning"}>{v.cluster === "devnet" ? "Devnet" : "Fork result"}</Tag>
          {failed ? <Tag tone="danger" icon="cross">Failed: {v.error ?? "Unknown"}</Tag> : <Tag tone="success" icon="check">Confirmed</Tag>}
          <Tag>{v.kind === "checkout" ? "Covered checkout" : v.kind === "checkout_standard" ? "Ordinary checkout" : v.kind === "refund" ? "Refund" : "Skyback instruction"}</Tag>
        </div>
        <h1 className="t-h2 mono" style={{ fontSize: 22, lineHeight: "30px", letterSpacing: 0, marginTop: 16, fontWeight: 500 }}>{shortAddr(v.signature, 12)}</h1>
        <p className="mono t-small muted" style={{ marginTop: 6, overflowWrap: "anywhere" }}>{v.signature}</p>
        <p className="t-small secondary" style={{ marginTop: 6 }}>Slot {v.slot.toLocaleString("en-US")}{v.blockTime ? ` · ${utcString(v.blockTime)}` : ""}</p>
      </section>

      <div className="detail" style={{ marginTop: 32 }}>
        <div>
          {rows ? (
            <div className="card" style={{ padding: 28 }}>
              <h2 className="t-h3" style={{ marginBottom: 20 }}>{failed ? "Nothing moved." : "One signature, four effects."}</h2>
              <StaticRails rows={rows} success={!failed} />
            </div>
          ) : null}
          <h2 className="t-h3" style={{ marginTop: 40 }}>Balance changes</h2>
          <table className="table stack" style={{ marginTop: 12 }}>
            <thead><tr><th>Account</th><th>Owner</th><th className="num">Before</th><th className="num">After</th><th className="num">Change</th></tr></thead>
            <tbody>
              {v.balances.map((b) => (
                <tr key={b.account}>
                  <td data-label="Account"><div style={{ fontWeight: 500 }}>{b.label}</div><div className="mono muted">{shortAddr(b.account, 6)}</div></td>
                  <td data-label="Owner" className="mono">{shortAddr(b.owner, 6)}</td>
                  <td data-label="Before" className="num mono">{money(b.before)}</td>
                  <td data-label="After" className="num mono">{money(b.after)}</td>
                  <td data-label="Change" className="num mono">{signedMoney(b.delta)}</td>
                </tr>
              ))}
              {v.balances.length === 0 ? <tr><td colSpan={5} className="muted">No token balance changed.</td></tr> : null}
            </tbody>
          </table>
        </div>
        <aside className="inspector">
          <div className="panel" style={{ padding: 20 }}>
            <h2 className="t-label secondary">Transaction</h2>
            <dl className="ruled" style={{ marginTop: 12 }}>
              <div className="ruled-row"><dt>Instructions</dt><dd className="mono">{v.instructions.length}</dd></div>
              <div className="ruled-row"><dt>Size</dt><dd className="mono">{v.sizeBytes ? `${v.sizeBytes} bytes` : "Unknown"}</dd></div>
              <div className="ruled-row"><dt>Compute units</dt><dd className="mono">{v.computeUnits?.toLocaleString("en-US") ?? "Unknown"}</dd></div>
            </dl>
            <ol style={{ marginTop: 20, display: "grid", gap: 10 }}>
              {v.instructions.map((ix) => (
                <li key={ix.index} style={{ display: "grid", gridTemplateColumns: "24px 1fr auto", gap: 8, fontSize: 14 }}>
                  <span className="mono muted">{ix.index}</span>
                  <span><span style={{ fontWeight: 500 }}>{ix.name}</span><br /><span className="mono muted">{shortAddr(ix.program, 6)}</span></span>
                  <span className="mono muted">{ix.units ? ix.units.toLocaleString("en-US") : ""}</span>
                </li>
              ))}
            </ol>
            {v.cluster === "devnet" ? <a className="link t-small" style={{ display: "inline-block", marginTop: 20 }} href={`https://explorer.solana.com/tx/${v.signature}?cluster=devnet`}>Open in Solana Explorer (devnet)</a> : null}
          </div>
        </aside>
      </div>
    </PublicPage>
  );
}
