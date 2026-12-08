import Link from "next/link";
import Image from "next/image";
import { api } from "@/lib/api";
import type { LandingView } from "@/lib/types";
import { celsius, headline, money, shortAddr, signedMoney, thresholdText } from "@/lib/format";
import { utcString, windowPhrase } from "@/lib/time";
import { Footer, TopBar } from "@/components/chrome";
import { StaticRails } from "@/components/proof-panel";
import { IconArrowRight } from "@/components/icons";
import { NwsMark, PredictMark, SolanaMark } from "@/components/logos";
import { CostSlider } from "@/components/landing/cost-slider";
import { ReadingsChart } from "@/components/landing/readings-chart";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const r = await api<LandingView>("/api/public/landing", { revalidate: 30 });
  const live = r.ok ? r.data.live : null;
  if (!live) return {};
  const title = headline(live.terms.comparator, live.terms.thresholdMilliC);
  return {
    title: { absolute: `${title} Skyback` },
    openGraph: { title, images: [{ url: `/og/c/${live.id}.png`, width: 1200, height: 630, alt: `${title} Covered in the same payment.` }] },
  };
}

const pct = (part: bigint, whole: bigint) => (whole === 0n ? 0 : Number((part * 1000n) / whole) / 10);

function railRows(d: { customer: string; shop: string; cover: string; receipts: number } | null) {
  return [
    { label: "Customer paid", amount: d ? signedMoney(d.customer) : "Unknown" },
    { label: "Shop paid", amount: d ? signedMoney(d.shop) : "Unknown" },
    { label: "Refund covered", amount: d ? `${signedMoney(d.cover)} cover` : "Unknown" },
    { label: "Receipt written", amount: d ? String(d.receipts) : "Unknown" },
  ];
}

export default async function Landing() {
  const r = await api<LandingView>("/api/public/landing", { revalidate: 30 });
  const v = r.ok ? r.data : null;
  const live = v?.live ?? null;
  const offer = live?.checkout ?? null;
  const t = live?.terms ?? null;
  const threshold = t ? thresholdText(t.thresholdMilliC) : null;
  const one = v?.costCurve.find((p) => p.sales === 1 && p.cost !== null) ?? null;
  const share = one ? pct(BigInt(one.cost!), BigInt(one.refunds)) : null;
  const ok = v?.checkoutProof ?? null;
  const fail = v?.failureProof ?? null;
  const fin = v?.finished ?? null;
  const stats = v?.stats ?? null;

  return (
    <>
      <TopBar />
      <main id="main" className="landing">
        {/* 1. Split: the promise and the live station */}
        <section className="screen frame s-hero" aria-labelledby="s1">
          <div className="s-hero-copy">
            <span className="pill"><span className="pill-dot" />Weather promotions for shops</span>
            <h1 id="s1" className="claim">Say &ldquo;free if it hits {threshold ?? "35°C (95°F)"}.&rdquo; Mean it.</h1>
            <p className="t-lead secondary">Your customer pays and the refund is covered in the same tap. No cover, no sale. A prediction market inside a checkout people already understand.</p>
            <div className="cta-row">
              <Link className="btn btn-primary btn-lg" href="/try">Try the checkout</Link>
              <Link className="btn btn-secondary btn-lg" href="/app/new">Set up a promotion</Link>
            </div>
          </div>
          <div className="sky">
            <div className="sky-reading">
              <span className="t-label">{v?.station ? `${t?.stationName ?? "Phoenix Sky Harbor"}, now` : "Station reading unavailable"}</span>
              <span className="giant mono" aria-label={v?.station ? `${v.station.celsius} degrees Celsius` : undefined}>{v?.station ? `${Math.round(v.station.celsius)}°` : "--"}</span>
              <span className="t-small secondary">{v?.station?.at ? `NWS ${v.station.stationId}, ${utcString(Math.floor(Date.parse(v.station.at) / 1000))}` : "National Weather Service"}{threshold ? ` · refund at ${threshold}` : ""}</span>
            </div>
            {offer && t ? (
              <div className="paper">
                <div className="paper-head"><span>{t.merchantName}</span><span className="mono">devnet</span></div>
                <div className="paper-row"><span>{offer.itemLabel}</span><span className="mono">{money(offer.paid)}</span></div>
                <div className="paper-row muted"><span>Refund if it hits {threshold}</span><span className="mono">{money(offer.refund)}</span></div>
                {one ? <div className="paper-row muted"><span>Cover bought in the same payment</span><span className="mono">{money(one.cost!)}</span></div> : null}
                <div className="paper-row muted"><span>{windowPhrase(t.obsStart, t.obsEnd, t.timezone)}</span></div>
                <Link className="btn btn-primary btn-block" href="/try">Pay {money(offer.paid)} mUSDC <IconArrowRight size={16} /></Link>
                <p className="netline">Devnet test money. No wallet needed.</p>
              </div>
            ) : (
              <div className="paper"><p className="t-body">The live demo is restarting. <Link className="link" href="/status">See status</Link>.</p></div>
            )}
          </div>
        </section>

        {/* 2. Two giant numbers: what cover costs */}
        <section className="screen frame s-cost" aria-labelledby="s2">
          <span className="pill"><span className="pill-dot heat-bg" />What the shop pays</span>
          <h2 id="s2" className="claim">{share !== null ? `Costs like ${Math.round(share)}% off. Sells like free.` : "You pay the odds, not the refund."}</h2>
          <p className="t-lead secondary">
            {v?.odds && threshold ? `${t?.stationName ?? v.odds.station} reached ${threshold} on ${v.odds.hits} of ${v.odds.days} days like this, ${v.odds.firstYear} to ${v.odds.lastYear}. ` : ""}
            {one && offer ? `Covering one ${money(offer.refund)} refund costs ${money(one.cost!)} right now, quoted from the live market.` : ""}
          </p>
          <CostSlider curve={v?.costCurve ?? []} currency="mUSDC" />
          <dl className="facts">
            <div><dt>How the odds are set</dt><dd>{v?.odds ? `${v.odds.method} The market opens at that rate, so nobody can buy cover cheaper than the history says.` : "From station history (NCEI daily highs)."}</dd></div>
            <div><dt>Who takes the other side</dt><dd>Today the shop or the builder funds the market, so the shop keeps the risk. Next: one underwriting pool per weather station, where outside depositors earn the premiums across many shops. It does not exist yet.</dd></div>
            <div><dt>Skyback&rsquo;s fee</dt><dd>A fee on each covered sale, shown in the cost preview. Not charged on devnet.</dd></div>
          </dl>
        </section>

        {/* 3. Centred: the one payment */}
        <section className="screen frame s-rails" aria-labelledby="s3">
          <span className="pill"><span className="pill-dot covered-bg" />One Solana transaction</span>
          <h2 id="s3" className="claim center">One payment. Four things, or none.</h2>
          <p className="t-lead secondary center">Paid, shop paid, refund covered, receipt written.</p>
          <div className="rails-wide"><StaticRails rows={railRows(ok?.rails.deltas ?? null)} /></div>
          {ok ? (
            <p className="t-small muted center">
              A real devnet checkout: <Link className="link mono" href={`/v/${ok.signature}`}>{shortAddr(ok.signature)}</Link>
              {ok.computeUnits ? ` · ${ok.computeUnits.toLocaleString("en-US")} compute units` : ""}{ok.sizeBytes ? ` · ${ok.sizeBytes.toLocaleString("en-US")} bytes` : ""} ·{" "}
              <a className="link" href={`https://explorer.solana.com/tx/${ok.signature}?cluster=devnet`} target="_blank" rel="noreferrer">Solana Explorer</a>
            </p>
          ) : null}
        </section>

        {/* 4. Inverted: the refusal */}
        <section className="screen s-dark" aria-labelledby="s4">
          <div className="frame s-dark-inner">
            <div>
              <span className="pill pill-dark"><span className="pill-dot" style={{ background: "var(--danger)" }} />Forced failure</span>
              <h2 id="s4" className="claim">No cover, no sale.</h2>
              <p className="t-lead">If the refund can&rsquo;t be bought, the customer isn&rsquo;t charged.</p>
              <Link className="btn btn-on-dark btn-lg" href="/try">Show me it fail</Link>
            </div>
            <div className="dark-card">
              <StaticRails success={false} rows={[
                { label: "Customer paid", amount: "Not done." },
                { label: "Shop paid", amount: "Not done." },
                { label: "Refund covered", amount: "Cover not available." },
                { label: "Receipt written", amount: "Not done." },
              ]} />
              <p className="nothing">Nothing moved.</p>
              {fail ? (
                <p className="t-small">
                  Real failed devnet transaction <Link className="link mono" href={`/v/${fail.signature}`}>{shortAddr(fail.signature)}</Link>, error <span className="mono">{fail.error ?? "CoverNotAvailable"}</span>. Only the network fee was used.
                </p>
              ) : null}
            </div>
          </div>
        </section>

        {/* 5. Wide chart: the station decides */}
        <section className="screen frame s-chart" aria-labelledby="s5">
          <div className="s-chart-head">
            <div>
              <span className="pill"><span className="pill-dot heat-bg" />A finished campaign</span>
              <h2 id="s5" className="claim">The weather station decides.</h2>
            </div>
            <p className="t-lead secondary">Official readings, then the refund goes back to the wallet that paid.</p>
          </div>
          {fin ? (
            <div className="s-chart-body">
              <ReadingsChart series={fin.series} thresholdMilliC={fin.campaign.terms.thresholdMilliC} stationId={fin.campaign.terms.stationId} />
              <div className="paper stamped">
                <div className="paper-head"><span>{fin.campaign.terms.merchantName}</span><span className="mono">receipt</span></div>
                <div className="paper-row"><span>{headline(fin.campaign.terms.comparator, fin.campaign.terms.thresholdMilliC)}</span></div>
                <div className="paper-row muted"><span>{windowPhrase(fin.campaign.terms.obsStart, fin.campaign.terms.obsEnd, fin.campaign.terms.timezone)}</span></div>
                <span className="stamp">Refund sent</span>
                {fin.receiptToken ? <Link className="btn btn-secondary btn-block" href={`/r/${fin.receiptToken}`}>Open the receipt</Link> : null}
              </div>
            </div>
          ) : <p className="t-body secondary">No finished campaign yet.</p>}
        </section>

        {/* 6. Stepper: set it up */}
        <section className="screen frame s-steps" aria-labelledby="s6">
          <div>
            <span className="pill"><span className="pill-dot" />For the shop</span>
            <h2 id="s6" className="claim">Set it up in four steps.</h2>
            <p className="t-lead secondary">You see the cost before you start selling.</p>
            <ol className="steps">
              <li><span className="mono">01</span><div><strong>Pick the weather.</strong> A National Weather Service station, a temperature and a window.</div></li>
              <li><span className="mono">02</span><div><strong>Set the refund.</strong> How much comes back, per sale and in total.</div></li>
              <li className="on"><span className="mono">03</span><div><strong>See the cost.</strong> The odds from station history and the cover cost per sale.</div></li>
              <li><span className="mono">04</span><div><strong>Share the checkout.</strong> A link and a QR code. Sales stop when the cover runs out.</div></li>
            </ol>
            <Link className="btn btn-primary btn-lg" href="/app/new">Set up a promotion</Link>
          </div>
          <div className="shot">
            <Image src="/landing/new-campaign.png" alt="Skyback New campaign, step 3: odds from station history, the suggested seed price and the cost per 100 sold" width={1480} height={1240} />
          </div>
        </section>

        {/* 7. Closing card */}
        <section className="screen frame s-close" aria-labelledby="s7">
          <div className="close-card">
            <span className="pill"><span className="pill-dot covered-bg" />Live on Solana devnet</span>
            <h2 id="s7" className="claim center">Try it now. No wallet needed.</h2>
            <p className="t-lead secondary center">Live on Solana devnet with test money. Not insurance.</p>
            <div className="counts">
              <div><span className="count mono">{stats?.checkouts ?? "--"}</span><span className="t-label secondary">Checkouts</span></div>
              <div><span className="count mono">{stats?.customerWallets ?? "--"}</span><span className="t-label secondary">Paying wallets</span></div>
              <div><span className="count mono">{stats?.externalWallets ?? "--"}</span><span className="t-label secondary">Outside wallets</span></div>
              <div><span className="count mono">{stats?.refundsPaid ?? "--"}</span><span className="t-label secondary">Refunds paid</span></div>
            </div>
            <div className="cta-row center">
              <Link className="btn btn-primary btn-lg" href="/try">Try the checkout</Link>
              <Link className="btn btn-ghost btn-lg" href="/stats">How these are counted <IconArrowRight size={16} /></Link>
            </div>
            <p className="t-small muted center">
              Shops already sell weather promotions and insure them: <a className="link" href="https://www.tmhcc.com/en-us/news-and-articles/thought-leadership/how-retailers-can-use-prize-indemnity-insurance-for-weather-promotions-to-drive-sales" target="_blank" rel="noreferrer">Tokio Marine HCC</a> writes prize indemnity cover for them. Skyback does temperature only.
            </p>
            <p className="t-small muted center">
              Program <span className="mono">{v ? shortAddr(v.programId) : "Unknown"}</span> · Cover is bought on PREDICT&rsquo;s pm-AMM <PredictMark size={15} />, which is PREDICT&rsquo;s work. The campaign account creates its market and signs every swap, resolve and claim.
            </p>
          </div>
          <section className="builton" aria-label="Built on">
            <a className="builton-cell" href="https://solana.com" target="_blank" rel="noreferrer">
              <span className="builton-logo"><SolanaMark size={18} />Solana</span>
              <p>The payment, the cover purchase and the receipt settle in one transaction, or none of them do.</p>
            </a>
            <a className="builton-cell" href="https://github.com/sparkfun-labs/pm-amm" target="_blank" rel="noreferrer">
              <span className="builton-logo"><PredictMark size={18} /><span className="builton-by">by PREDICT</span></span>
              <p>PREDICT&rsquo;s prediction market. Each campaign owns one market and buys only the cover it is missing.</p>
            </a>
            <a className="builton-cell" href="https://www.weather.gov" target="_blank" rel="noreferrer">
              <span className="builton-logo"><NwsMark size={24} />National Weather Service</span>
              <p>The station&rsquo;s recorded readings decide the refund. Anyone can recheck them from the public evidence file.</p>
            </a>
          </section>
        </section>
      </main>
      <Footer />
    </>
  );
}
