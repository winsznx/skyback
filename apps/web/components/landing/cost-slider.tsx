"use client";

import { useState } from "react";
import { money } from "@/lib/format";

/** Screen 2: pick how many sales; refunds owed on a hot day against what cover costs now, quoted from the live market. */
export function CostSlider({ curve, currency }: { curve: { sales: number; refunds: string; cost: string | null }[]; currency: string }) {
  const usable = curve.filter((p) => p.cost !== null);
  const [i, setI] = useState(0);
  if (usable.length === 0) return <p className="t-body secondary">The live market can&rsquo;t quote cover right now.</p>;
  const p = usable[Math.min(i, usable.length - 1)]!;
  return (
    <div className="cost">
      <div className="cost-figures">
        <div>
          <div className="cost-num heat mono">{money(p.refunds)}</div>
          <div className="t-label secondary">Refunds owed if it hits</div>
        </div>
        <div className="cost-vs" aria-hidden="true">vs</div>
        <div>
          <div className="cost-num covered mono">{money(p.cost!)}</div>
          <div className="t-label secondary">Cover bought at checkout</div>
        </div>
      </div>
      <label className="cost-slider">
        <span className="t-label">{p.sales} {p.sales === 1 ? "sale" : "sales"} of {money(BigInt(p.refunds) / BigInt(p.sales))} {currency}</span>
        <input type="range" min={0} max={usable.length - 1} step={1} value={i} onChange={(e) => setI(Number(e.target.value))} aria-label="Number of sales" />
      </label>
    </div>
  );
}
