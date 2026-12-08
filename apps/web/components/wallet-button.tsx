"use client";

import { useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletReadyState, type WalletName } from "@solana/wallet-adapter-base";
import { usePayer } from "@/lib/wallet";
import { shortAddr } from "@/lib/format";
import { Sheet } from "./sheet";
import { IconWallet } from "./icons";

/** Short address of the paying wallet, and a way to switch between the test wallet and a real one. */
export function WalletButton({ compact = false }: { compact?: boolean }) {
  const payer = usePayer();
  const wallet = useWallet();
  const [open, setOpen] = useState(false);
  const installed = wallet.wallets.filter((w) => w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable);

  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(true)} aria-label="Choose wallet">
        <IconWallet size={16} />
        <span className="mono">{payer.publicKey ? shortAddr(payer.publicKey.toBase58()) : "No wallet"}</span>
        {!compact ? <span className="muted t-small">{payer.kind === "burner" ? "Test wallet" : payer.kind === "privy" ? payer.privy.email ?? "Email wallet" : payer.kind === "wallet" ? wallet.wallet?.adapter.name ?? "Wallet" : ""}</span> : null}
      </button>
      <Sheet open={open} onOpenChange={setOpen} title="Wallet" kind="dialog" description="Pay from the test wallet in this browser or connect your own devnet wallet.">
        <ul className="ruled">
          {payer.privy.available ? (
            <li className="ruled-row" style={{ alignItems: "center" }}>
              <div>
                <div style={{ fontWeight: 600 }}>Email or Google</div>
                <div className="t-small muted">{payer.kind === "privy" ? `Signed in${payer.privy.email ? ` as ${payer.privy.email}` : ""}. A Solana wallet is kept for you by Privy.` : "Sign in and get a Solana wallet. No extension needed."}</div>
              </div>
              {payer.kind === "privy" ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => { void payer.privy.logout(); setOpen(false); }}>Sign out</button>
              ) : (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => { void wallet.disconnect(); payer.privy.login(); setOpen(false); }}>Continue</button>
              )}
            </li>
          ) : null}
          <li className="ruled-row" style={{ alignItems: "center" }}>
            <div>
              <div style={{ fontWeight: 600 }}>Test wallet in this browser</div>
              <div className="t-small muted">Devnet only. The key never leaves this browser.</div>
            </div>
            {payer.kind === "burner" ? (
              <span className="tag tag-success">In use</span>
            ) : (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => { void wallet.disconnect(); if (payer.kind === "privy") void payer.privy.logout(); setOpen(false); }}>Use</button>
            )}
          </li>
          {installed.map((w) => (
            <li key={w.adapter.name} className="ruled-row" style={{ alignItems: "center" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={w.adapter.icon} alt="" width={24} height={24} style={{ borderRadius: 6 }} />
                <span style={{ fontWeight: 600 }}>{w.adapter.name}</span>
              </div>
              {wallet.wallet?.adapter.name === w.adapter.name && wallet.connected ? (
                <span className="tag tag-success">Connected</span>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    wallet.select(w.adapter.name as WalletName);
                    setOpen(false);
                  }}
                >
                  Connect
                </button>
              )}
            </li>
          ))}
          {installed.length === 0 ? (
            <li className="ruled-row"><span className="t-small muted">No browser wallet found. The test wallet works without one.</span></li>
          ) : null}
        </ul>
        {payer.kind === "burner" ? (
          <div style={{ display: "flex", gap: 10, marginTop: 20, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { const k = payer.exportBurner(); if (k) void navigator.clipboard.writeText(k); }}>Copy test key</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { payer.resetBurner(); setOpen(false); }}>New test wallet</button>
          </div>
        ) : null}
        {payer.kind === "burner" ? <p className="t-small muted" style={{ marginTop: 12 }}>A new test wallet loses access to the old one unless you copied its key.</p> : null}
      </Sheet>
    </>
  );
}
