// Hand-drawn SVG charts (0.6.6): hairline axes, one ink line or one accent band, no
// gridlines, no gradients.

export interface Pt {
  x: number;
  y: number | null;
}

export function LineChart({ points, xLabel, yLabel, yFormat, band = false, title, desc, fit = false }: { points: Pt[]; xLabel: (x: number) => string; yLabel: string; yFormat: (y: number) => string; band?: boolean; title: string; desc: string; fit?: boolean }) {
  const W = 560, H = 220, L = 48, R = 12, T = 16, B = 32;
  const valid = points.filter((p): p is { x: number; y: number } => p.y !== null);
  if (valid.length < 2) {
    return <div className="inset" style={{ height: H, display: "grid", placeItems: "center" }}><span className="t-small muted">Not enough data to draw.</span></div>;
  }
  const xs = valid.map((p) => p.x), ys = valid.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const hi = Math.max(...ys), lo = Math.min(...ys);
  const span = hi - lo || hi * 0.1 || 1;
  const yMin = fit ? Math.max(0, lo - span * 0.6) : 0;
  const yMax = fit ? hi + span * 0.6 : hi * 1.12 || 1;
  const sx = (x: number) => L + ((x - x0) / (x1 - x0 || 1)) * (W - L - R);
  const sy = (y: number) => T + (1 - (y - yMin) / (yMax - yMin)) * (H - T - B);
  const d = valid.map((p, i) => `${i ? "L" : "M"}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(" ");
  const base = sy(yMin);
  const area = `${d} L${sx(valid[valid.length - 1]!.x).toFixed(1)},${base} L${sx(valid[0]!.x).toFixed(1)},${base} Z`;
  const first = valid[0]!, last = valid[valid.length - 1]!;
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={`${title}-t ${title}-d`}>
      <title id={`${title}-t`}>{title}</title>
      <desc id={`${title}-d`}>{desc}</desc>
      <line x1={L} y1={base} x2={W - R} y2={base} stroke="var(--border-strong)" strokeWidth="1" />
      <line x1={L} y1={T} x2={L} y2={base} stroke="var(--border-strong)" strokeWidth="1" />
      {fit && yMin > 0 ? <text x={L - 8} y={base} textAnchor="end">{yFormat(yMin)}</text> : null}
      {band ? <path d={area} fill="var(--accent-soft)" /> : null}
      <path d={d} fill="none" stroke={band ? "var(--accent)" : "var(--ink)"} strokeWidth="1.75" strokeLinejoin="round" />
      <rect x={sx(last.x) - 3} y={sy(last.y) - 3} width="6" height="6" fill={band ? "var(--accent)" : "var(--ink)"} />
      <text x={L - 8} y={sy(first.y) + 4} textAnchor="end">{yFormat(first.y)}</text>
      <text x={W - R} y={sy(last.y) - 10} textAnchor="end">{yFormat(last.y)}</text>
      <text x={L} y={H - 8}>{xLabel(x0)}</text>
      <text x={W - R} y={H - 8} textAnchor="end">{xLabel(x1)}</text>
      <text x={L + 6} y={T + 4}>{yLabel}</text>
    </svg>
  );
}
