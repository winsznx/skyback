"use client";

import Link from "next/link";
import type { HomeView } from "@/lib/types";
import { currencyLabel, money } from "@/lib/format";
import { WalletShell, usePayer } from "@/lib/wallet";
import { COPY, useCheckoutFlow, type FlowState } from "@/lib/checkout-flow";
import { ProofPanel, type ProofOutcome } from "./proof-panel";
import { FundingChip, txHref } from "./checkout/buy-area";
import { WalletButton } from "./wallet-button";

function toOutcome(s: FlowState): ProofOutcome | null {
  if (s.step === "waiting") return { kind: "waiting" };
  if (s.step === "done") return { kind: "success", signature: s.status.signature, shortfall: s.status.shortfall };
  if (s.step === "failed") return { kind: "failure", signature: s.status.signature, errorCopy: s.status.errorCopy, feeLamports: s.status.networkFeeLamports };
  if (s.step === "unknown") return { kind: "unknown", signature: s.signature };
  return null;
}

function TryInner({ home }: { home: HomeView }) {
  const payer = usePayer();
  const live = home.live!;
  const offer = live.checkout!;
  const rollback = home.rollback;
  const ok = useCheckoutFlow(payer);
  const fail = useCheckoutFlow(payer);
  const currency = currencyLabel(live.cluster);
  const okOutcome = toOutcome(ok.state);
  const failOutcome = toOutcome(fail.state);
  const firstDone = ok.state.step === "done";
  const busy = ok.state.step === "checking" || fail.state.step === "checking";
  const insufficient = payer.balances?.usdc !== null && payer.balances?.usdc !== undefined && payer.balances.usdc < BigInt(offer.paid);
  const funding = payer.kind === "burner" && (payer.fund.kind === "funding" || payer.fund.kind === "idle" || (insufficient && payer.fund.kind === "ready"));
  const salesOpen = live.state === "active";

  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between", marginTop: 32 }}>
        <FundingChip />
        <WalletButton />
      </div>
      {payer.fund.kind === "refused" || payer.fund.kind === "error" ? (
        <div className="banner banner-neutral" role="status" style={{ marginTop: 16, flexWrap: "wrap" }}>
          <span style={{ flex: 1 }}>{payer.fund.reason}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void payer.fundFromSkyback()}>Try again</button>
        </div>
      ) : null}

      <div className="two-proofs" style={{ marginTop: 24 }}>
        <div>
          {okOutcome ? (
            <ProofPanel
              title="Live campaign"
              outcome={okOutcome}
              paid={offer.paid}
              refund={offer.refund}
              currency={currency}
              before={ok.state.step === "done" ? ok.state.status.before : null}
              after={ok.state.step === "done" ? ok.state.status.after : null}
              receiptHref={ok.state.step === "done" && ok.state.status.receiptToken ? `/r/${ok.state.status.receiptToken}` : null}
              txHref={okOutcome.kind !== "waiting" ? txHref(okOutcome.signature, live.cluster) : null}
              onRetry={ok.reset}
              onCheckAgain={() => void ok.checkAgain()}
            />
          ) : (
            <div className="card proof">
              <div className="t-label muted" style={{ marginBottom: 6 }}>Step 1 · Live campaign</div>
              <h2 className="t-h3">Pay and watch the cover land.</h2>
              <p className="t-small secondary" style={{ marginTop: 8 }}>{offer.itemLabel}. You pay {money(offer.paid)} {currency}. The refund of {money(offer.refund)} is covered in the same transaction.</p>
              {ok.state.step === "error" ? <div className="banner banner-danger" style={{ marginTop: 16 }}>{ok.state.copy}</div> : null}
              {ok.state.step === "refused" ? <div className="banner banner-danger" style={{ marginTop: 16 }}>{COPY.coverNotAvailable} {COPY.refused}</div> : null}
              <button type="button" className="btn btn-primary btn-block btn-lg" style={{ marginTop: 24 }} disabled={busy || funding || insufficient || !salesOpen || !payer.publicKey} onClick={() => void ok.start({ kind: "link", linkId: offer.linkId, mode: "covered" })}>
                {ok.state.step === "checking" ? "Checking wallet..." : !salesOpen ? "Sales are closed" : funding ? "Getting test money..." : insufficient ? `Needs ${money(offer.paid)} ${currency} to pay` : `Pay ${money(offer.paid)} ${currency}`}
              </button>
              <p className="netline">Devnet test money. No real goods.</p>
            </div>
          )}
        </div>
        <div>
          {failOutcome ? (
            <ProofPanel
              title="Rollback campaign: pool too small"
              outcome={failOutcome}
              paid={offer.paid}
              refund={offer.refund}
              currency={currency}
              before={fail.state.step === "failed" ? fail.state.status.before : null}
              after={fail.state.step === "failed" ? fail.state.status.after : null}
              txHref={failOutcome.kind !== "waiting" ? txHref(failOutcome.signature, live.cluster) : null}
              onRetry={fail.reset}
              onCheckAgain={() => void fail.checkAgain()}
            />
          ) : (
            <div className="card proof" style={{ opacity: firstDone ? 1 : 0.6 }}>
              <div className="t-label muted" style={{ marginBottom: 6 }}>Step 2 · Rollback campaign</div>
              <h2 className="t-h3">Now send the same checkout where cover can&rsquo;t be bought.</h2>
              <p className="t-small secondary" style={{ marginTop: 8 }}>This campaign&rsquo;s pool is too small for a refund this size. The transaction is sent anyway, so the failure is recorded on chain.</p>
              {fail.state.step === "error" ? <div className="banner banner-danger" style={{ marginTop: 16 }}>{fail.state.copy}</div> : null}
              {!rollback ? <div className="banner banner-neutral" style={{ marginTop: 16 }}>The rollback campaign is unavailable right now.</div> : null}
              <button type="button" className="btn btn-secondary btn-block btn-lg" style={{ marginTop: 24 }} disabled={!firstDone || busy || !rollback} onClick={() => void fail.start({ kind: "rollback", sendAnyway: true })}>
                {fail.state.step === "checking" ? "Checking wallet..." : "Show me it fail"}
              </button>
              {!firstDone ? <p className="t-small muted" style={{ marginTop: 10, textAlign: "center" }}>Available after the first payment.</p> : null}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

export function TryClient({ home }: { home: HomeView }) {
  return (
    <WalletShell>
      <TryInner home={home} />
    </WalletShell>
  );
}

export function FinishedLinks({ home }: { home: HomeView }) {
  return (
    <ul className="ruled" style={{ marginTop: 16 }}>
      {home.finishedYes ? <li className="ruled-row"><span>A campaign where it hit the threshold and refunds were paid</span><Link className="link" href={`/r/${home.finishedYes.receiptToken}`}>Open receipt</Link></li> : <li className="ruled-row"><span className="muted">No finished YES campaign yet.</span></li>}
      {home.finishedNo ? <li className="ruled-row"><span>A campaign where it stayed under the threshold</span><Link className="link" href={`/r/${home.finishedNo.receiptToken}`}>Open receipt</Link></li> : <li className="ruled-row"><span className="muted">No finished NO campaign yet.</span></li>}
      {home.waiting ? <li className="ruled-row"><span>A campaign waiting for its weather, with real sales</span><Link className="link" href={`/c/${home.waiting.checkout?.linkId ?? home.waiting.id}`}>Open campaign</Link></li> : null}
      {home.defaultResolved ? <li className="ruled-row"><span>A campaign resolved by the default rule (no attestation arrived)</span><Link className="link" href={`/r/${home.defaultResolved.receiptToken}`}>Open receipt</Link></li> : null}
    </ul>
  );
}
