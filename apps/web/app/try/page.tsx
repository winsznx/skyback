import Link from "next/link";
import { api } from "@/lib/api";
import type { HomeView } from "@/lib/types";
import { headline } from "@/lib/format";
import { PublicPage, Unavailable } from "@/components/chrome";
import { FinishedLinks, TryClient } from "@/components/try-client";

export const dynamic = "force-dynamic";
export const metadata = { title: "Try it", description: "Pay with a test wallet, then watch the same checkout fail and move nothing." };

export default async function TryPage() {
  const r = await api<HomeView>("/api/public/home", { revalidate: 15 });
  const home = r.ok ? r.data : null;
  if (!home?.live?.checkout) {
    return (
      <PublicPage current="try">
        <Unavailable title="Devnet checkout is temporarily unavailable." body="View the merchant workflow or try again." action={<><Link className="btn btn-primary" href="/try">Try again</Link><Link className="btn btn-secondary" href="/app">View the merchant workflow</Link></>} />
      </PublicPage>
    );
  }
  return (
    <PublicPage current="try">
      <section style={{ paddingTop: 32, maxWidth: 760 }}>
        <div className="t-label muted">No sign-up. Devnet test money.</div>
        <h1 className="t-h1" style={{ marginTop: 12 }}>{headline(home.live.terms.comparator, home.live.terms.thresholdMilliC)}</h1>
        <p className="t-lead secondary" style={{ marginTop: 14 }}>A test wallet is made in this browser and funded. Pay once, then send the same checkout to a campaign that can&rsquo;t cover it.</p>
      </section>
      <TryClient home={home} />
      <section style={{ marginTop: 64, maxWidth: 760 }}>
        <h2 className="t-h3">Open a finished example</h2>
        <FinishedLinks home={home} />
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 24 }}>
          <Link className="btn btn-secondary" href="/stats">Count real use</Link>
          <Link className="btn btn-ghost" href="/docs/verify-a-transaction">How to verify a transaction</Link>
        </div>
      </section>
    </PublicPage>
  );
}
