import type { Block } from "@/lib/docs";
import type { MeasuredRow } from "@/lib/proof";
import { CopyButton } from "./copy-button";

export function DocBlocks({ blocks, measured }: { blocks: Block[]; measured: MeasuredRow[] }) {
  return (
    <>
      {blocks.map((b, i) => {
        if (b.t === "p") return <p key={i}>{b.text}</p>;
        if (b.t === "h2") return <h2 key={i}>{b.text}</h2>;
        if (b.t === "h3") return <h3 key={i}>{b.text}</h3>;
        if (b.t === "list") {
          const L = b.ordered ? "ol" : "ul";
          return <L key={i}>{b.items.map((it) => <li key={it}>{it}</li>)}</L>;
        }
        if (b.t === "code") {
          return (
            <div className="codeblock" key={i}>
              <pre><code>{b.text}</code></pre>
              <CopyButton value={b.text} label="Copy" className="" />
            </div>
          );
        }
        if (b.t === "table") {
          return (
            <div key={i} style={{ overflowX: "auto" }}>
              <table>
                <thead><tr>{b.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
                <tbody>{b.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k} className={k === 0 && /^[a-z_/ ()|-]+$/i.test(c) && !c.includes(" ") ? "mono" : undefined}>{c}</td>)}</tr>)}</tbody>
              </table>
            </div>
          );
        }
        return (
          <div key={i}>
            <h2>Measured</h2>
            <p>Filled from the proof files. Fork results come from a Surfpool fork of mainnet; no mainnet transaction was sent.</p>
            <div style={{ overflowX: "auto" }}>
              <table>
                <thead><tr><th>Measured item</th><th>Devnet (public)</th><th>Fork of mainnet</th></tr></thead>
                <tbody>{measured.map((r) => <tr key={r.label}><td>{r.label}</td><td className="mono break">{r.devnet}</td><td className="mono break">{r.fork}</td></tr>)}</tbody>
              </table>
            </div>
          </div>
        );
      })}
    </>
  );
}
