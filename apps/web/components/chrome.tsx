import Link from "next/link";
import { Mark } from "./mark";
import { SolanaMark } from "./logos";

export function TopBar({ current }: { current?: "try" | "stats" | "docs" | "app" | "verify" }) {
  const cur = (k: string) => (current === k ? { "aria-current": "page" as const } : {});
  return (
    <header className="frame topbar no-print">
      <Link href="/" aria-label="skyback home"><Mark /></Link>
      <nav aria-label="Main">
        <Link href="/try" {...cur("try")}>Try it</Link>
        <Link href="/stats" className="hide-sm" {...cur("stats")}>Stats</Link>
        <Link href="/docs" className="hide-sm" {...cur("docs")}>Docs</Link>
        <Link href="/v" className="hide-sm" {...cur("verify")}>Verify</Link>
        <Link href="/app" {...cur("app")}>Start your own</Link>
      </nav>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="frame no-print">
      <div className="footer">
        <span>Not insurance. The refund is the shop&rsquo;s promise. Skyback buys cover for it. Built on PREDICT&rsquo;s pm-AMM.</span>
        <span className="footer-solana"><SolanaMark size={12} />Solana devnet</span>
        <nav aria-label="Footer">
          <Link href="/status">Status</Link>
          <Link href="/docs">Docs</Link>
          <Link href="/stats">Stats</Link>
          <Link href="/terms">Terms</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/security">Security</Link>
          <a href="/llms.txt">llms.txt</a>
        </nav>
      </div>
    </footer>
  );
}

export function PublicPage({ current, children, wide = true }: { current?: Parameters<typeof TopBar>[0]["current"]; children: React.ReactNode; wide?: boolean }) {
  return (
    <>
      <TopBar current={current} />
      <main id="main" className={wide ? "frame" : undefined}>{children}</main>
      <Footer />
    </>
  );
}

export function Unavailable({ title, body, action }: { title: string; body?: string; action?: React.ReactNode }) {
  return (
    <section style={{ padding: "96px 0", maxWidth: 560 }}>
      <h1 className="t-h2">{title}</h1>
      {body ? <p className="t-lead secondary" style={{ marginTop: 12 }}>{body}</p> : null}
      {action ? <div style={{ marginTop: 24, display: "flex", gap: 12, flexWrap: "wrap" }}>{action}</div> : null}
    </section>
  );
}
