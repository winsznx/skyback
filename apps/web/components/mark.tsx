// Interface mark (0.6.2): "skyback" lowercase in Instrument Sans 600, then a short rule
// ending in a small square terminal: the cover line.
export function Mark({ size = 19, label = true }: { size?: number; label?: boolean }) {
  const rule = Math.round(size * 1.15);
  const sq = Math.max(4, Math.round(size * 0.3));
  return (
    <span className="mark" aria-label={label ? "skyback" : undefined}>
      <span className="mark-word" style={{ fontSize: size }} aria-hidden={label}>skyback</span>
      <svg className="mark-rule" width={rule + sq} height={sq} viewBox={`0 0 ${rule + sq} ${sq}`} aria-hidden="true">
        <rect x="0" y={sq / 2 - 0.9} width={rule} height="1.8" fill="currentColor" />
        <rect x={rule} y="0" width={sq} height={sq} fill="currentColor" />
      </svg>
    </span>
  );
}
