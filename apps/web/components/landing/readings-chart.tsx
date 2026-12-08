import { celsius, thresholdText } from "@/lib/format";
import { utcString } from "@/lib/time";

/** Screen 5: the station's accepted readings for a finished campaign, with the threshold line. */
export function ReadingsChart({ series, thresholdMilliC, stationId }: { series: { t: number; milliC: string }[]; thresholdMilliC: string; stationId: string }) {
  if (series.length < 2) return null;
  const W = 1000;
  const H = 320;
  const pad = 28;
  const th = Number(thresholdMilliC);
  const vals = series.map((p) => Number(p.milliC));
  const lo = Math.min(...vals, th) - 1500;
  const hi = Math.max(...vals, th) + 1500;
  const t0 = series[0]!.t;
  const t1 = series[series.length - 1]!.t;
  const x = (t: number) => pad + ((t - t0) / Math.max(1, t1 - t0)) * (W - 2 * pad);
  const y = (v: number) => H - pad - ((v - lo) / (hi - lo)) * (H - 2 * pad);
  const d = series.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(Number(p.milliC)).toFixed(1)}`).join(" ");
  const first = series.find((p) => Number(p.milliC) >= th) ?? null;
  const peak = series.reduce((a, b) => (Number(b.milliC) > Number(a.milliC) ? b : a));
  return (
    <figure className="readings">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${stationId} readings, peak ${celsius(peak.milliC)}, threshold ${thresholdText(thresholdMilliC)}`}>
        <line x1={pad} x2={W - pad} y1={y(th)} y2={y(th)} className="readings-threshold" />
        <text x={W - pad} y={y(th) - 8} textAnchor="end" className="readings-label heat-text">Threshold {thresholdText(thresholdMilliC)}</text>
        <path d={d} className="readings-line" />
        {first ? <circle cx={x(first.t)} cy={y(Number(first.milliC))} r={7} className="readings-hit" /> : null}
        <text x={x(peak.t)} y={y(Number(peak.milliC)) - 14} textAnchor={x(peak.t) < 140 ? "start" : x(peak.t) > W - 140 ? "end" : "middle"} className="readings-label">Peak {celsius(peak.milliC)}</text>
      </svg>
      <figcaption className="t-small muted">
        {series.length} accepted National Weather Service readings at {stationId}, {utcString(t0)} to {utcString(t1)}.
        {first ? ` First reading at or above the threshold: ${utcString(first.t)}.` : ""}
      </figcaption>
    </figure>
  );
}
