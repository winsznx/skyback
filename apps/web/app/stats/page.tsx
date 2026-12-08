import { api } from "@/lib/api";
import type { StatsView } from "@/lib/types";
import { PublicPage } from "@/components/chrome";
import { StatsClient } from "@/components/stats-client";

export const dynamic = "force-dynamic";
export const metadata = { title: "Real use", description: "Counts of real devnet use, built only from chain data, with plain definitions." };

export default async function StatsPage() {
  const r = await api<StatsView>("/api/public/stats", { revalidate: 30 });
  return (
    <PublicPage current="stats">
      <section style={{ paddingTop: 40, maxWidth: 760 }}>
        <div className="t-label muted">Solana devnet · from chain data only</div>
        <h1 className="t-h1" style={{ marginTop: 12 }}>Real use so far.</h1>
        <p className="t-lead secondary" style={{ marginTop: 14 }}>Every number is rebuilt from the program&rsquo;s accounts and transaction history. Zero is shown as zero.</p>
      </section>
      {!r.ok ? <div className="banner banner-warning" style={{ marginTop: 24 }}>The indexer did not answer. Counts below will load when it does.</div> : null}
      <StatsClient initial={r.ok ? r.data : null} />
      <section style={{ marginTop: 56, maxWidth: 760 }}>
        <h2 className="t-h3">Read these numbers plainly</h2>
        <ul className="ruled" style={{ marginTop: 12 }}>
          <li className="ruled-row"><span>Unique wallets are not unique people. A test wallet is free, so counts can be inflated.</span></li>
          <li className="ruled-row"><span>Skyback runs no automated traffic against its own live campaigns outside the labelled test runs.</span></li>
          <li className="ruled-row"><span>The builder&rsquo;s wallets are listed and counted as internal.</span></li>
          <li className="ruled-row"><span>These are devnet numbers with test money. The fork run is never counted here.</span></li>
          <li className="ruled-row"><span>On PREDICT&rsquo;s side the trader in each swap is the campaign authority, so PREDICT&rsquo;s per-wallet view counts campaigns, not customers.</span></li>
        </ul>
      </section>
    </PublicPage>
  );
}
