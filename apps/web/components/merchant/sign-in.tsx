"use client";

import { useState } from "react";
import { useMerchant } from "@/lib/merchant";
import { usePayer } from "@/lib/wallet";
import { shortAddr } from "@/lib/format";
import { WalletButton } from "../wallet-button";

/** Wallet sign-in, with what the merchant will set up shown before signing in. Email sign-in returns with Privy. */
export function SignIn() {
  const m = useMerchant();
  const payer = usePayer();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  return (
    <section className="signin">
      <div>
        <span className="pill"><span className="pill-dot heat-bg" />Merchant workspace</span>
        <h1 className="t-h2" style={{ marginTop: 16 }}>Run Say &ldquo;free if it hits.&rdquo; Cover each refund at the sale.ldquo;free if it hitsSay &ldquo;free if it hits.&rdquo; Cover each refund at the sale.rdquo; with each refund covered at the sale.</h1>
        <p className="t-body secondary" style={{ marginTop: 10 }}>Sign a short message with your wallet. No transaction is sent. The test wallet in this browser works on devnet.</p>
        <div className="card" style={{ padding: 24, marginTop: 24 }}>
          <div className="ruled-row" style={{ padding: "0 0 16px" }}>
            <span className="k">Wallet</span>
            <WalletButton />
          </div>
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled={busy || !payer.publicKey}
            onClick={async () => {
              setBusy(true);
              setMsg(null);
              const err = await m.signIn();
              setMsg(err);
              setBusy(false);
            }}
          >
            {busy ? "Verifying wallet..." : payer.publicKey ? "Sign in with this wallet" : "Connect merchant wallet"}
          </button>
          {payer.publicKey ? <p className="t-small muted" style={{ marginTop: 10, textAlign: "center" }}>Signing as <span className="mono">{shortAddr(payer.publicKey.toBase58())}</span>{payer.kind === "burner" ? " (test wallet in this browser)" : payer.kind === "privy" ? ` (${payer.privy.email ?? "email wallet"})` : ""}</p> : null}
          {msg ? <p className="field-error" role="alert" style={{ marginTop: 12 }}>{msg}</p> : null}
          {payer.privy.available && payer.kind !== "privy" ? (
            <button type="button" className="btn btn-secondary btn-block" style={{ marginTop: 12 }} onClick={() => payer.privy.login()}>Continue with email or Google</button>
          ) : null}
        </div>
      </div>
      <ol className="steps signin-steps" aria-label="What you will set up">
        <li><span className="mono">01</span><div><strong>Pick the weather.</strong> A National Weather Service station, a temperature and a window. Station history shows how often days like it hit.</div></li>
        <li><span className="mono">02</span><div><strong>Set the refund.</strong> How much comes back, per sale and in total.</div></li>
        <li><span className="mono">03</span><div><strong>See the cost.</strong> Cover per 100 sold, from the market math the checkout uses, before you sell anything.</div></li>
        <li><span className="mono">04</span><div><strong>Share the checkout.</strong> A link and a QR code. Each sale pays you and buys its cover in one transaction.</div></li>
      </ol>
    </section>
  );
}
