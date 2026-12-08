"use client";

// Merchant session and wallet-signed actions. The server prepares every merchant
// transaction as a plan; the merchant's wallet signs it here; the server broadcasts and the
// result comes from the chain.

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { MerchantSession } from "./types";
import type { PlanView, SubmitView } from "./types";
import { api, post } from "./api";
import { isWalletRejection, usePayer } from "./wallet";

type SessionState =
  | { k: "loading" }
  | { k: "out" }
  | { k: "in"; session: MerchantSession }
  | { k: "unavailable" };

interface Ctx {
  state: SessionState;
  reload: () => Promise<void>;
  signIn: () => Promise<string | null>;
  signOut: () => Promise<void>;
}

const MerchantCtx = createContext<Ctx | null>(null);

export function MerchantProvider({ children }: { children: React.ReactNode }) {
  const payer = usePayer();
  const [state, setState] = useState<SessionState>({ k: "loading" });

  const reload = useCallback(async () => {
    const r = await api<MerchantSession>("/api/me");
    if (r.ok) setState({ k: "in", session: r.data });
    else if (r.status === 401 || r.status === 403) setState({ k: "out" });
    else setState({ k: "unavailable" });
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const signIn = useCallback(async () => {
    if (!payer.publicKey) return "Connect merchant wallet";
    const ch = await post<{ challengeId: string; message: string }>("/api/auth/wallet/challenge", { pubkey: payer.publicKey.toBase58() });
    if (!ch.ok) return ch.status === 0 ? "Can't reach Skyback. Try again." : "Sign-in is unavailable right now.";
    let signature: string;
    try {
      signature = await payer.signMessage(new TextEncoder().encode(ch.data.message));
    } catch (e) {
      return isWalletRejection(e) ? "Signature declined. Nothing was changed." : "This wallet can't sign messages.";
    }
    const v = await post<MerchantSession>("/api/auth/wallet/verify", { challengeId: ch.data.challengeId, signature });
    if (!v.ok) return v.code === "EXPIRED" ? "Link expired. Request a new sign-in link." : "Signature could not be verified.";
    setState({ k: "in", session: v.data });
    return null;
  }, [payer]);

  const signOut = useCallback(async () => {
    await post("/api/auth/logout", {});
    setState({ k: "out" });
  }, []);

  return <MerchantCtx.Provider value={{ state, reload, signIn, signOut }}>{children}</MerchantCtx.Provider>;
}

export function useMerchant(): Ctx {
  const c = useContext(MerchantCtx);
  if (!c) throw new Error("useMerchant outside MerchantProvider");
  return c;
}

export type ActionResult = { ok: true; signature: string } | { ok: false; copy: string; signature: string | null };

/** Prepare, sign and submit one merchant transaction. */
export function useSignedAction() {
  const payer = usePayer();
  return useCallback(
    async (path: string, body: unknown): Promise<ActionResult> => {
      const plan = await post<PlanView & { format?: "legacy" | "v0" }>(path, body);
      if (!plan.ok) return { ok: false, copy: plan.status === 0 ? "Can't reach Skyback. Nothing was sent." : plan.message || "This action is not available.", signature: null };
      let signed: string;
      try {
        signed = await payer.sign(plan.data.transaction, plan.data.format ?? "legacy");
      } catch (e) {
        return { ok: false, copy: isWalletRejection(e) ? "Signature declined. Nothing was changed." : "This wallet can't sign this transaction.", signature: null };
      }
      const sub = await post<SubmitView>("/api/transactions/submit", { signedTransaction: signed });
      if (!sub.ok) return { ok: false, copy: sub.status === 0 ? "We can't tell if this went through. Check the campaign before you try again." : sub.message, signature: null };
      if (!sub.data.ok) return { ok: false, copy: sub.data.errorCopy ?? sub.data.error ?? "The transaction failed on chain.", signature: sub.data.signature };
      return { ok: true, signature: sub.data.signature };
    },
    [payer],
  );
}
