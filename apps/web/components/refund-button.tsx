"use client";

import { useState } from "react";
import { post } from "@/lib/api";

/** "Send my refund": anyone may trigger it; the program fixes the amount and pays only the original wallet. */
export function RefundButton({ token }: { token: string }) {
  const [state, setState] = useState<{ k: "idle" } | { k: "busy" } | { k: "done"; sig: string } | { k: "err"; msg: string }>({ k: "idle" });
  if (state.k === "done") {
    return (
      <div className="banner banner-info" role="status" style={{ marginTop: 16 }}>
        <span>Refund sent to the wallet you paid from. <a className="link" href={`/v/${state.sig}`}>See the transaction</a></span>
      </div>
    );
  }
  return (
    <div style={{ marginTop: 20 }} className="no-print">
      <button
        type="button"
        className="btn btn-primary"
        disabled={state.k === "busy"}
        onClick={async () => {
          setState({ k: "busy" });
          const r = await post<{ signature: string }>(`/api/public/receipts/${token}/refund`, {});
          if (r.ok) setState({ k: "done", sig: r.data.signature });
          else setState({ k: "err", msg: r.code === "AWAITING_FUNDS" ? "Merchant must add funds. The refund stays due." : r.code === "ALREADY_PAID" ? "Already paid: no second transfer sent." : r.code === "NOT_DUE" ? "Refund is not due yet." : r.status === 0 ? "Can't reach Solana. Nothing was sent. Try again." : "We can't tell if this went through. Check the receipt again before you retry." });
        }}
      >
        {state.k === "busy" ? "Sending..." : "Send my refund"}
      </button>
      {state.k === "err" ? <p className="field-error" role="alert" style={{ marginTop: 10 }}>{state.msg}</p> : null}
    </div>
  );
}
