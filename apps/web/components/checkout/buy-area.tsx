"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { CampaignPublic, CheckoutOffer } from "@/lib/types";
import { conditionPhrase, currencyLabel, explorerTx, money } from "@/lib/format";
import { usePayer } from "@/lib/wallet";
import { COPY, useCheckoutFlow } from "@/lib/checkout-flow";
import { ProofPanel, type ProofOutcome } from "../proof-panel";
import { Sheet } from "../sheet";
import { WalletButton } from "../wallet-button";

export function txHref(sig: string | null | undefined, cluster: "devnet" | "fork"): string | null {
  if (!sig) return null;
  return cluster === "devnet" ? `/v/${sig}` : explorerTx(sig, cluster);
}

/** Network and test-money line (0.7): states the burner's funding honestly. */
export function FundingChip() {
  const payer = usePayer();
  const f = payer.fund;
  if (payer.kind === "wallet") {
    return <span className="net-chip"><span className="dot" />Devnet wallet connected</span>;
  }
  if (payer.kind === "none") return <span className="net-chip"><span className="dot wait" />Loading your wallet...</span>;
  if (f.kind === "funding" || f.kind === "idle") return <span className="net-chip"><span className="dot wait" />Getting devnet test money...</span>;
  if (f.kind === "ready") {
    const funded = payer.balances?.usdc !== null && payer.balances?.usdc !== undefined && payer.balances.usdc > 0n;
    return funded
      ? <span className="net-chip"><span className="dot" />{payer.kind === "privy" ? "Email wallet ready" : "Test wallet ready"}. Devnet test money.</span>
      : <span className="net-chip"><span className="dot wait" />Test money on its way...</span>;
  }
  return <span className="net-chip"><span className="dot wait" />Test money unavailable</span>;
}

function FaucetFallback() {
  const payer = usePayer();
  const f = payer.fund;
  // Both faucets already ran automatically. Only a last-resort retry is offered.
  if (f.kind !== "refused" && f.kind !== "error") return null;
  return (
    <div className="banner banner-neutral" role="status" style={{ marginBottom: 16, flexWrap: "wrap" }}>
      <span style={{ flex: 1, minWidth: 180 }}>{f.reason}</span>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => void payer.fundFromSkyback()}>Try again</button>
    </div>
  );
}

export function BuyArea({ campaign, offer, onDone }: { campaign: CampaignPublic; offer: CheckoutOffer; onDone?: () => void }) {
  const payer = usePayer();
  const flow = useCheckoutFlow(payer);
  const [standardOpen, setStandardOpen] = useState(false);
  const [consent, setConsent] = useState(false);
  const [mode, setMode] = useState<"covered" | "standard">("covered");
  const currency = currencyLabel(campaign.cluster);
  const cond = conditionPhrase(campaign.terms.comparator, campaign.terms.thresholdMilliC);
  const s = flow.state;
  const router = useRouter();
  // After a confirmed sale the server cache is cleared; re-read the page so the cover meter shows the new refund owed.
  useEffect(() => {
    if (s.step === "done") router.refresh();
  }, [s.step, router]);
  const blocked = campaign.state === "paused" ? COPY.paused : campaign.state === "active" ? null : COPY.salesClosed;
  const insufficient = payer.balances?.usdc !== null && payer.balances?.usdc !== undefined && payer.balances.usdc < BigInt(offer.paid);

  const pay = () => {
    setMode("covered");
    void flow.start({ kind: "link", linkId: offer.linkId, mode: "covered" });
  };

  const outcome: ProofOutcome | null =
    s.step === "waiting" ? { kind: "waiting" } :
    s.step === "done" ? { kind: "success", signature: s.status.signature, shortfall: s.status.shortfall } :
    s.step === "failed" ? { kind: "failure", signature: s.status.signature, errorCopy: s.status.errorCopy, feeLamports: s.status.networkFeeLamports } :
    s.step === "unknown" ? { kind: "unknown", signature: s.signature } : null;

  if (outcome) {
    const status = s.step === "done" || s.step === "failed" ? s.status : null;
    return (
      <div className="proof-sheet">
        <ProofPanel
          outcome={outcome}
          paid={offer.paid}
          refund={offer.refund}
          currency={currency}
          before={status?.before ?? null}
          after={status?.after ?? null}
          receiptHref={status?.receiptToken ? `/r/${status.receiptToken}` : null}
          txHref={txHref(outcome.kind === "waiting" ? null : outcome.signature, campaign.cluster)}
          onRetry={() => { flow.reset(); onDone?.(); }}
          onCheckAgain={() => void flow.checkAgain()}
          standard={mode === "standard"}
        />
      </div>
    );
  }

  const busy = s.step === "checking";
  const funding = payer.autoFunded && (payer.fund.kind === "funding" || payer.fund.kind === "idle" || (insufficient && payer.fund.kind === "ready"));
  const buttonLabel = busy ? "Checking wallet..." : funding ? "Getting test money..." : insufficient ? `Needs ${money(offer.paid)} ${currency} to pay` : `Pay ${money(offer.paid)} ${currency}`;
  const disabled = busy || funding || insufficient || blocked !== null || !payer.publicKey || payer.wrongNetwork;

  return (
    <>
      {payer.wrongNetwork ? <div className="banner banner-danger" role="alert" style={{ marginBottom: 16 }}>Switch to Solana devnet.</div> : null}
      <FaucetFallback />
      <div className="card buy-card">
        <div className="wallet-line">
          <span className="t-label muted">{payer.kind === "burner" ? "Paying from" : "Wallet"}</span>
          <WalletButton compact />
        </div>
        <div className="row item">
          <span className="t-body" style={{ fontWeight: 500 }}>{offer.itemLabel}</span>
          <span className="t-h3 tabular mono" style={{ fontSize: 22, lineHeight: "28px" }}>{money(offer.paid)}</span>
        </div>
        <div className="lines">
          <div className="row"><span className="secondary">You pay now</span><span className="mono">{money(offer.paid)}</span></div>
          <div className="row"><span className="secondary">Refund if it {cond}</span><span className="mono">{money(offer.refund)}</span></div>
        </div>
        {s.step === "refused" ? (
          <div className="banner banner-danger" role="alert" style={{ marginBottom: 12 }}>
            <span><strong>{COPY.coverNotAvailable}</strong> {COPY.refused}</span>
          </div>
        ) : null}
        {s.step === "error" ? <div className="banner banner-danger" role="alert" style={{ marginBottom: 12 }}>{s.copy}</div> : null}
        {blocked ? <div className="banner banner-neutral" role="status" style={{ marginBottom: 12 }}>{blocked}</div> : null}
        {insufficient && !funding && !blocked && payer.kind === "wallet" ? <div className="banner banner-neutral" style={{ marginBottom: 12 }}>This wallet has {money(String(payer.balances?.usdc ?? 0n))} {currency}. It needs {money(offer.paid)}.</div> : null}
        <button type="button" className="btn btn-primary btn-block btn-lg btn-pay-main" onClick={pay} disabled={disabled} aria-disabled={disabled}>
          {buttonLabel}
        </button>
        <p className="fine">Your payment only goes through if this refund is covered at the same moment.</p>
        {campaign.cluster === "devnet" ? <p className="netline">Devnet test money. No real goods.</p> : <p className="netline">Fork result. Not a mainnet transaction.</p>}
        <button type="button" className="tertiary" onClick={() => setStandardOpen(true)} disabled={blocked !== null}>
          Pay without the refund promise.
        </button>
      </div>
      {blocked ? null : (
        <div className="paybar" aria-label="Pay">
          <div>
            <div className="t-label muted">You pay</div>
            <div className="mono" style={{ fontWeight: 500 }}>{money(offer.paid)} {currency}</div>
          </div>
          <button type="button" className="btn btn-primary btn-lg" onClick={pay} disabled={disabled}>
            {busy ? "Checking wallet..." : funding ? "Getting test money..." : "Pay"}
          </button>
        </div>
      )}
      <Sheet
        open={standardOpen}
        onOpenChange={(o) => { setStandardOpen(o); if (!o) setConsent(false); }}
        title="Continue without the conditional refund"
        kind="dialog"
        description="This is an ordinary purchase. No weather refund applies to it."
      >
        <ul className="ruled" style={{ marginBottom: 20 }}>
          <li className="ruled-row"><span className="k">You pay</span><span className="v mono">{money(offer.paid)} {currency}</span></li>
          <li className="ruled-row"><span className="k">Refund if it {cond}</span><span className="v">None</span></li>
        </ul>
        <label style={{ display: "flex", gap: 12, alignItems: "flex-start", cursor: "pointer", minHeight: 44 }}>
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} style={{ width: 20, height: 20, marginTop: 2 }} />
          <span className="t-small">I understand this purchase has no weather refund. My receipt will say so.</span>
        </label>
        <button
          type="button"
          className="btn btn-primary btn-block"
          style={{ marginTop: 20 }}
          disabled={!consent || busy}
          onClick={() => {
            setStandardOpen(false);
            setMode("standard");
            void flow.start({ kind: "link", linkId: offer.linkId, mode: "standard", consent: true });
          }}
        >
          Pay {money(offer.paid)} {currency} without the promise
        </button>
        <p className="t-small muted" style={{ marginTop: 12 }}>
          The refund promise stays available. <Link className="link" href="#" onClick={(e) => { e.preventDefault(); setStandardOpen(false); }}>Go back</Link>
        </p>
      </Sheet>
    </>
  );
}
