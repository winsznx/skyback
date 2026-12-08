"use client";

// The atomic proof and rollback moment (0.6.4). A designed sequence, not a spinner.
// Four rails: You pay / Shop receives / Refund covered / Receipt written. On success they
// draw, a commit line sweeps across, all four turn solid and end in green terminals at the
// same instant. On failure the sweep stops at 60% with a red tick on rail 3, the rails
// retract and the numbers return to 0.00.

import { useEffect, useMemo, useRef, useState } from "react";
import type { FourNumbers } from "@/lib/types";
import { money } from "@/lib/format";
import { IconCheck, IconCross } from "./icons";

export type ProofOutcome =
  | { kind: "waiting" }
  | { kind: "success"; signature: string | null; shortfall: string | null }
  | { kind: "failure"; signature: string | null; errorCopy: string | null; feeLamports: number | null }
  | { kind: "unknown"; signature: string | null };

export interface ProofProps {
  outcome: ProofOutcome;
  paid: string;
  refund: string;
  currency: string;
  before?: FourNumbers | null;
  after?: FourNumbers | null;
  receiptHref?: string | null;
  txHref?: string | null;
  onRetry?: () => void;
  onCheckAgain?: () => void;
  title?: string;
  /** An ordinary purchase the customer chose: no refund promise, no cover. */
  standard?: boolean;
}

type Phase = "waiting" | "drawing" | "sweep" | "solid" | "done" | "retract" | "failed" | "unknown";

const DRAW = 360;
const STAGGER = 80;

function usePrefersReducedMotion(): boolean {
  const [rm, setRm] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setRm(mq.matches);
    const on = () => setRm(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return rm;
}

function solFee(l: number | null): string {
  if (l === null) return "a small network fee";
  const s = (l / 1e9).toFixed(9).replace(/0+$/, "").replace(/\.$/, "");
  return `${s} SOL`;
}

export function ProofPanel(p: ProofProps) {
  const reduced = usePrefersReducedMotion();
  const [phase, setPhase] = useState<Phase>("waiting");
  const [sweep, setSweep] = useState<{ left: string; on: boolean }>({ left: "0%", on: false });
  const timers = useRef<number[]>([]);
  const kind = p.outcome.kind;

  useEffect(() => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
    const at = (ms: number, f: () => void) => timers.current.push(window.setTimeout(f, ms));
    if (kind === "waiting") {
      setPhase("waiting");
      setSweep({ left: "0%", on: false });
    } else if (kind === "unknown") {
      setPhase("unknown");
    } else if (reduced) {
      setPhase(kind === "success" ? "done" : "failed");
    } else if (kind === "success") {
      setPhase("drawing");
      at(1000, () => {
        setPhase("sweep");
        setSweep({ left: "0%", on: true });
        requestAnimationFrame(() => requestAnimationFrame(() => setSweep({ left: "100%", on: true })));
      });
      at(1220, () => {
        setPhase("solid");
        setSweep({ left: "100%", on: false });
      });
      at(1420, () => setPhase("done"));
    } else {
      setPhase("drawing");
      at(1000, () => {
        setPhase("sweep");
        setSweep({ left: "0%", on: true });
        requestAnimationFrame(() => requestAnimationFrame(() => setSweep({ left: "60%", on: true })));
      });
      at(1220, () => {
        setPhase("retract");
        setSweep({ left: "60%", on: false });
      });
      at(1580, () => setPhase("failed"));
    }
    return () => timers.current.forEach((t) => window.clearTimeout(t));
  }, [kind, reduced]);

  const shortfall = p.outcome.kind === "success" ? p.outcome.shortfall : null;
  const alreadyCovered = shortfall !== null && shortfall !== undefined && BigInt(shortfall) === 0n;
  const isFailure = kind === "failure";
  const retracted = phase === "retract" || phase === "failed";
  const drawn = phase !== "waiting" && phase !== "unknown" && !retracted;

  const rails = useMemo(
    () => [
      { label: "You pay", amount: `-${money(p.paid)}` },
      { label: "Shop receives", amount: `+${money(p.paid)}` },
      {
        label: "Refund covered",
        amount: p.standard ? "No refund promise" : alreadyCovered ? "+0.00 cover, already covered" : `+${money(kind === "success" && shortfall !== null ? shortfall : p.refund)} cover`,
      },
      { label: "Receipt written", amount: "1" },
    ],
    [p.paid, p.refund, alreadyCovered, shortfall, kind, p.standard],
  );

  const announce =
    phase === "waiting" ? "Waiting for Solana." :
    phase === "done" ? (p.standard ? "Payment confirmed. No refund promise." : "Payment confirmed. Refund covered.") :
    phase === "failed" ? "Nothing moved. You were not charged." :
    phase === "unknown" ? "We can't tell if this went through." : "";

  const headline =
    phase === "done" ? (p.standard ? "Paid. No refund promise." : "Paid. Refund covered.") :
    phase === "failed" ? "Nothing moved." :
    phase === "unknown" ? "We can't tell if this went through." :
    phase === "waiting" ? "Waiting for Solana..." : isFailure ? "Checking cover..." : "Confirmed on Solana.";

  const rm = reduced && (phase === "done" || phase === "failed");

  return (
    <div
      className={`card proof${rm ? " proof-rm" : ""}`}
      data-phase={phase}
      data-solid={phase === "solid" || phase === "done"}
      data-terms={phase === "solid" || phase === "done"}
      data-success={phase === "solid" || phase === "done"}
      data-tick={isFailure && (phase === "sweep" || phase === "retract")}
    >
      {p.title ? <div className="t-label muted" style={{ marginBottom: 6 }}>{p.title}</div> : null}
      <div className="proof-head">
        <h2 className={`t-h3${phase === "done" || phase === "failed" ? " fade-in" : ""}`}>{headline}</h2>
        {phase === "failed" ? (
          <p className="t-small secondary fade-in" style={{ marginTop: 6 }}>
            You were not charged. Only the network fee of {solFee(p.outcome.kind === "failure" ? p.outcome.feeLamports : null)} was used.
          </p>
        ) : null}
        {phase === "unknown" ? (
          <p className="t-small secondary" style={{ marginTop: 6 }}>Check the transaction before you try again.</p>
        ) : null}
      </div>

      <div className="proof-rails">
        {rails.map((r, i) => {
          const delay = isFailure ? i * STAGGER : i < 3 ? i * STAGGER : DRAW + 2 * STAGGER;
          const width = drawn ? "100%" : "0%";
          const style = {
            width,
            transitionDelay: drawn && phase === "drawing" ? `${delay}ms` : "0ms",
            transitionDuration: `${DRAW}ms`,
          };
          const showAmount = phase === "waiting" || drawn || phase === "unknown";
          const amount = retracted ? (i === 3 ? "0" : "0.00") : r.amount;
          return (
            <div className="rail" key={r.label}>
              <div className="rail-top">
                <span className="t-label">{r.label}</span>
                {rm ? (
                  <span className="rail-state" style={{ color: phase === "done" ? "var(--success)" : "var(--danger)" }}>
                    {phase === "done" ? <IconCheck size={14} /> : <IconCross size={14} />}
                    <span className="rail-amount">{phase === "done" ? r.amount : "Not done."}</span>
                  </span>
                ) : (
                  <span className="rail-amount" style={{ color: retracted ? "var(--ink-muted)" : undefined, opacity: showAmount || retracted ? 1 : 0 }}>
                    {amount}
                  </span>
                )}
              </div>
              <div className="rail-line">
                <span className="rail-ghost" />
                <span className="rail-draw" style={style} />
                <span className="rail-term" style={{ left: "100%" }} />
                {i === 2 && p.outcome.kind === "failure" ? (
                  <>
                    <span className="rail-tick" style={{ left: "60%" }} />
                    <span className="rail-tick-label">Cover not available.</span>
                  </>
                ) : null}
              </div>
            </div>
          );
        })}
        <span
          className="commit-line"
          aria-hidden="true"
          style={{ left: sweep.left, opacity: sweep.on ? 1 : 0, transition: sweep.on ? "left 220ms var(--ease), opacity 60ms linear" : "opacity 140ms var(--ease)" }}
        />
      </div>

      {(p.before || p.after) && (phase === "done" || phase === "failed") ? (
        <FourNumbersTable before={p.before ?? null} after={p.after ?? null} currency={p.currency} />
      ) : null}

      <div className="proof-foot">
        {phase === "done" ? (
          <>
            {p.receiptHref ? <a className="btn btn-primary" href={p.receiptHref}>See your receipt</a> : null}
            {p.txHref ? <a className="link t-small" href={p.txHref}>See the transaction</a> : null}
          </>
        ) : null}
        {phase === "failed" ? (
          <>
            {p.onRetry ? <button type="button" className="btn btn-primary" onClick={p.onRetry}>Try again</button> : null}
            {p.txHref ? <a className="link t-small" href={p.txHref}>See the transaction</a> : null}
          </>
        ) : null}
        {phase === "unknown" ? (
          <>
            {p.onCheckAgain ? <button type="button" className="btn btn-primary" onClick={p.onCheckAgain}>Check again</button> : null}
            {p.outcome.kind === "unknown" && p.outcome.signature ? <span className="mono break muted">{p.outcome.signature}</span> : null}
          </>
        ) : null}
      </div>
      <div className="sr-only" aria-live="polite" role="status">{announce}</div>
    </div>
  );
}

export function FourNumbersTable({ before, after, currency }: { before: FourNumbers | null; after: FourNumbers | null; currency: string }) {
  const rows: [string, keyof FourNumbers, boolean][] = [
    ["Customer wallet", "customer", true],
    ["Shop wallet", "shop", true],
    ["Campaign cover", "cover", true],
    ["Receipts", "receipts", false],
  ];
  const cell = (n: FourNumbers | null, k: keyof FourNumbers, isMoney: boolean) => {
    const v = n?.[k];
    if (v === null || v === undefined) return "Unknown";
    return isMoney ? money(String(v)) : String(v);
  };
  return (
    <table className="table" style={{ marginTop: 24 }}>
      <thead>
        <tr><th>Read from chain</th><th className="num">Before</th><th className="num">After</th></tr>
      </thead>
      <tbody>
        {rows.map(([label, k, m]) => (
          <tr key={k}>
            <td className="t-small">{label}{m && k !== "cover" ? <span className="muted"> {currency}</span> : null}</td>
            <td className="num mono">{cell(before, k, m)}</td>
            <td className="num mono">{cell(after, k, m)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Static form for the verify page and the "How is the refund covered?" sheet. */
export function StaticRails({ rows, success = true }: { rows: { label: string; amount: string }[]; success?: boolean }) {
  return (
    <div className="proof" data-solid="true" data-terms="true" data-success={success} style={{ padding: 0 }}>
      <div className="proof-rails" style={{ marginTop: 0 }}>
        {rows.map((r) => (
          <div className="rail" key={r.label}>
            <div className="rail-top"><span className="t-label">{r.label}</span><span className="rail-amount">{r.amount}</span></div>
            <div className="rail-line"><span className="rail-draw" style={{ width: "100%", transition: "none" }} /><span className="rail-term" style={{ left: "100%", transition: "none" }} /></div>
          </div>
        ))}
      </div>
    </div>
  );
}
