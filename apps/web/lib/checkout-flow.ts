"use client";

// One checkout attempt, end to end: bind the payer to an order, get the exact transaction,
// sign it in this browser, hand it to the backend to broadcast, then poll the chain-verified
// status. Nothing here decides success: the status comes from the backend's chain read.

import { useCallback, useRef, useState } from "react";
import type { OrderStatus, QuoteView, TransactionPlan } from "./types";
import type { SessionView } from "./types";
import { api, post } from "./api";
import { isWalletRejection, type Payer } from "./wallet";

export type FlowState =
  | { step: "idle" }
  | { step: "checking" }
  | { step: "refused"; copy: string; quote: QuoteView | null }
  | { step: "waiting"; orderId: string; sessionToken: string; signature: string | null }
  | { step: "done"; status: OrderStatus }
  | { step: "failed"; status: OrderStatus }
  | { step: "unknown"; orderId: string; sessionToken: string; signature: string | null }
  | { step: "error"; copy: string };

export const COPY = {
  walletClosed: "Wallet closed the request. Nothing was sent.",
  network: "Can't reach Solana. Nothing was sent. Try again.",
  unknown: "We can't tell if this went through. Check the transaction before you try again.",
  salesClosed: "Sales for this promotion have closed.",
  paused: "This promotion is paused. Nothing was charged.",
  unavailable: "This promotion is temporarily unavailable. No payment was taken.",
  coverNotAvailable: "Cover not available.",
  refused: "Nothing moved. You were not charged.",
  noFunds: "This wallet needs test money first.",
};

const POLL_MS = 1200;
const POLL_LIMIT = 60;

export interface StartArgs {
  kind: "link" | "rollback";
  linkId?: string;
  mode?: "covered" | "standard";
  consent?: boolean;
  /** Send even when the quote says cover is unavailable (the forced rollback demo). */
  sendAnyway?: boolean;
}

export function useCheckoutFlow(payer: Payer) {
  const [state, setState] = useState<FlowState>({ step: "idle" });
  const [plan, setPlan] = useState<TransactionPlan | null>(null);
  const busy = useRef(false);

  const poll = useCallback(async (orderId: string, sessionToken: string, signature: string | null) => {
    for (let i = 0; i < POLL_LIMIT; i++) {
      const r = await api<OrderStatus>(`/api/public/orders/${orderId}/status?sessionToken=${encodeURIComponent(sessionToken)}`);
      if (r.ok) {
        const s = r.data;
        if (s.state === "confirmed" || s.state === "finalized") {
          setState({ step: "done", status: s });
          return;
        }
        if (s.state === "failed" || s.state === "expired") {
          setState({ step: "failed", status: s });
          return;
        }
        if (s.state === "unknown") {
          setState({ step: "unknown", orderId, sessionToken, signature: s.signature ?? signature });
          return;
        }
      }
      await new Promise((res) => setTimeout(res, POLL_MS));
    }
    setState({ step: "unknown", orderId, sessionToken, signature });
  }, []);

  const start = useCallback(
    async (a: StartArgs) => {
      if (busy.current) return;
      if (!payer.publicKey) {
        setState({ step: "error", copy: COPY.noFunds });
        return;
      }
      busy.current = true;
      setState({ step: "checking" });
      try {
        const payerKey = payer.publicKey.toBase58();
        const session =
          a.kind === "rollback"
            ? await post<SessionView>("/api/public/rollback-demo", { payer: payerKey })
            : await post<SessionView>(`/api/public/checkout/${a.linkId}/session`, { payer: payerKey, mode: a.mode ?? "covered", consent: a.consent ?? false });
        if (!session.ok) {
          const copy =
            session.code === "SALES_CLOSED" ? COPY.salesClosed :
            session.code === "PAUSED" ? COPY.paused :
            session.status === 0 ? COPY.network : COPY.unavailable;
          setState({ step: "error", copy });
          return;
        }
        const { orderId, sessionToken, quote } = session.data;
        if (!quote.coverAvailable && !a.sendAnyway && a.mode !== "standard") {
          setState({ step: "refused", copy: COPY.refused, quote });
          return;
        }
        const txr = await post<TransactionPlan>(`/api/public/orders/${orderId}/transaction`, { sessionToken });
        if (!txr.ok) {
          setState({ step: "error", copy: txr.status === 0 ? COPY.network : txr.code === "SALES_CLOSED" ? COPY.salesClosed : txr.code === "PAUSED" ? COPY.paused : COPY.unavailable });
          return;
        }
        setPlan(txr.data);
        let signed: string;
        try {
          signed = await payer.sign(txr.data.transaction, txr.data.format);
        } catch (e) {
          setState({ step: "error", copy: isWalletRejection(e) ? COPY.walletClosed : COPY.unavailable });
          return;
        }
        setState({ step: "waiting", orderId, sessionToken, signature: null });
        const sub = await post<OrderStatus>(`/api/public/orders/${orderId}/submit`, { sessionToken, signedTransaction: signed });
        if (!sub.ok) {
          if (sub.status === 0) {
            setState({ step: "unknown", orderId, sessionToken, signature: null });
            return;
          }
          setState({ step: "error", copy: COPY.unavailable });
          return;
        }
        if (sub.data.state === "failed") {
          setState({ step: "failed", status: sub.data });
          return;
        }
        if (sub.data.state === "confirmed" || sub.data.state === "finalized") {
          setState({ step: "done", status: sub.data });
          return;
        }
        await poll(orderId, sessionToken, sub.data.signature);
      } finally {
        busy.current = false;
        void payer.refresh();
      }
    },
    [payer, poll],
  );

  const checkAgain = useCallback(async () => {
    if (state.step !== "unknown") return;
    await poll(state.orderId, state.sessionToken, state.signature);
  }, [state, poll]);

  const reset = useCallback(() => {
    setState({ step: "idle" });
    setPlan(null);
  }, []);

  return { state, plan, start, checkAgain, reset };
}
