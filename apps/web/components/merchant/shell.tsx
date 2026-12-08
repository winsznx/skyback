"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { WalletShell } from "@/lib/wallet";
import { MerchantProvider, useMerchant } from "@/lib/merchant";
import { Mark } from "../mark";
import { IconChart, IconList, IconMenu, IconMore, IconPlus, IconReceipt, IconReturn, IconSliders } from "../icons";
import { WalletButton } from "../wallet-button";
import { SignIn } from "./sign-in";
import { CreateWorkspace } from "./create-workspace";

const NAV = [
  { href: "/app", label: "Campaigns", icon: IconList, match: (p: string) => p === "/app" || p.startsWith("/app/c/") || p === "/app/new" },
  { href: "/app/sales", label: "Sales", icon: IconReceipt, match: (p: string) => p.startsWith("/app/sales") },
  { href: "/app/refunds", label: "Refunds", icon: IconReturn, match: (p: string) => p.startsWith("/app/refunds") },
  { href: "/app/reports", label: "Reports", icon: IconChart, match: (p: string) => p.startsWith("/app/reports") },
  { href: "/app/settings", label: "Settings", icon: IconSliders, match: (p: string) => p.startsWith("/app/settings") || p.startsWith("/app/operations") },
];

function Rail({ open, onNavigate }: { open: boolean; onNavigate: () => void }) {
  const path = usePathname();
  const m = useMerchant();
  const session = m.state.k === "in" ? m.state.session : null;
  const org = session ? session.orgs.find((o) => o.id === session.activeOrgId) ?? session.orgs[0] : null;
  return (
    <aside className={`rail-nav${open ? " open" : ""}`} aria-label="Merchant navigation">
      <Link href="/" onClick={onNavigate} aria-label="skyback home"><Mark size={17} /></Link>
      {org ? (
        <div className="inset" style={{ padding: "10px 12px" }}>
          <div className="t-small" style={{ fontWeight: 600 }}>{org.name}</div>
          <div className="t-label muted" style={{ textTransform: "capitalize" }}>{org.role}</div>
        </div>
      ) : null}
      <nav className="navlist">
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} onClick={onNavigate} aria-current={n.match(path) ? "page" : undefined}><n.icon size={18} />{n.label}</Link>
        ))}
      </nav>
      <Link href="/app/new" className="btn btn-primary btn-sm" onClick={onNavigate}><IconPlus size={16} />New campaign</Link>
      <div className="rail-foot">
        <WalletButton compact />
        <span className="net-chip" style={{ justifySelf: "start" }}><span className="dot" />Solana devnet</span>
        {m.state.k === "in" ? <button type="button" className="quiet-link t-small" style={{ textAlign: "left", minHeight: 32 }} onClick={() => void m.signOut()}>Sign out</button> : null}
      </div>
    </aside>
  );
}

function Gate({ children }: { children: React.ReactNode }) {
  const m = useMerchant();
  if (m.state.k === "loading") {
    return <div style={{ padding: "48px 0" }} aria-busy="true"><span className="skeleton-bar" style={{ width: 220 }} /><p className="t-small muted" style={{ marginTop: 12 }}>Checking your session...</p></div>;
  }
  if (m.state.k === "unavailable") {
    return (
      <div style={{ padding: "64px 0", maxWidth: 520 }}>
        <h1 className="t-h2">The merchant workspace is unavailable.</h1>
        <p className="t-lead secondary" style={{ marginTop: 12 }}>Skyback&rsquo;s API did not answer. Live receipts and refunds are on chain and keep working.</p>
        <button type="button" className="btn btn-secondary" style={{ marginTop: 24 }} onClick={() => void m.reload()}>Try again</button>
      </div>
    );
  }
  if (m.state.k === "out") return <SignIn />;
  if (m.state.k === "in" && m.state.session.orgs.length === 0) return <CreateWorkspace />;
  return <>{children}</>;
}

function MobileNav({ onMenu }: { onMenu: () => void }) {
  const path = usePathname();
  return (
    <>
      <div className="mobile-top">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onMenu} aria-label="Open navigation"><IconMenu /></button>
        <Mark size={16} />
        <WalletButton compact />
      </div>
      <nav className="bottom-nav" aria-label="Merchant">
        {NAV.slice(0, 3).map((n) => (
          <Link key={n.href} href={n.href} aria-current={n.match(path) ? "page" : undefined}><n.icon size={20} />{n.label}</Link>
        ))}
        <button type="button" onClick={onMenu}><IconMore size={20} />More</button>
      </nav>
    </>
  );
}

export function MerchantShell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <WalletShell>
      <MerchantProvider>
        <div className="shell">
          <Rail open={open} onNavigate={() => setOpen(false)} />
          {open ? <div className="overlay" style={{ zIndex: 79 }} onClick={() => setOpen(false)} aria-hidden="true" /> : null}
          <div style={{ minWidth: 0 }}>
            <MobileNav onMenu={() => setOpen(true)} />
            <main id="main" className="workspace"><Gate>{children}</Gate></main>
          </div>
        </div>
      </MerchantProvider>
    </WalletShell>
  );
}
