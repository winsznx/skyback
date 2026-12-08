import { SOLANA_PATHS } from "./solana-paths";

export function SolanaMark({ size = 18, title = "Solana" }: { size?: number; title?: string }) {
  return (
    <svg width={(size * 313) / 281} height={size} viewBox="0 0 313 281" role="img" aria-label={title} fill="currentColor">
      {SOLANA_PATHS.map((d) => <path key={d.slice(0, 24)} d={d} />)}
    </svg>
  );
}

/** PREDICT's pm/amm wordmark, after doc/design_handoff_pmamm_brand/design_references/shared/logo.js. */
export function PredictMark({ size = 16 }: { size?: number }) {
  return (
    <span className="predict-mark" style={{ fontSize: size, gap: size * 0.4 }} role="img" aria-label="PREDICT pm/amm">
      {/* Same proportions as the header on pm-amm-devnet.vercel.app: box 0.9em, "p" 0.55em mono, gap 0.4em. */}
      <span className="predict-mark-box" style={{ width: size * 0.9, height: size * 0.9, fontSize: size * 0.55 }} aria-hidden="true">p</span>
      <span aria-hidden="true">pm<span className="predict-mark-dim">/</span>amm</span>
    </span>
  );
}

/** National Weather Service seal (US government work, public domain). */
export function NwsMark({ size = 20 }: { size?: number }) {
  // eslint-disable-next-line @next/next/no-img-element -- static SVG seal; next/image adds nothing here
  return <img src="/logos/nws.svg" width={size} height={size} alt="National Weather Service" />;
}
