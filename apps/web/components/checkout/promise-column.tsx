import type { CampaignPublic } from "@/lib/types";
import { conditionPhrase, currencyLabel, headline } from "@/lib/format";
import { utcString, windowPhrase, zoneAbbr } from "@/lib/time";
import { CoverMeter } from "../cover-meter";
import { IconBag, IconDash, IconReturn } from "../icons";
import { CoverSheetLink } from "./cover-sheet";

function shortStation(name: string): string {
  return name.replace(/\s+International Airport$/i, "").replace(/\s+Airport$/i, "");
}

/** Left column of the checkout (0.6.3). */
export function PromiseColumn({ campaign, display = false, latestSignature, lead }: { campaign: CampaignPublic; display?: boolean; latestSignature: string | null; lead?: string }) {
  const t = campaign.terms;
  const cond = conditionPhrase(t.comparator, t.thresholdMilliC);
  const offer = campaign.checkout;
  const currency = currencyLabel(campaign.cluster);
  return (
    <section className="checkout-promise" aria-labelledby="headline">
      <div className="merchant-line t-label">
        {t.merchantLogoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={t.merchantLogoUrl} alt="" />
        ) : null}
        <span>{t.merchantName}</span>
      </div>
      <h1 id="headline" className={display ? "t-display" : "t-h1"} style={{ marginTop: 16 }}>
        {headline(t.comparator, t.thresholdMilliC)}
      </h1>
      <p className="t-lead" style={{ marginTop: 18 }}>
        <span title={`${utcString(t.obsStart)} to ${utcString(t.obsEnd)} (${t.timezone})`}>
          {windowPhrase(t.obsStart, t.obsEnd, t.timezone)} {zoneAbbr(t.obsStart, t.timezone)}
        </span>
        , {shortStation(t.stationName)}.
      </p>
      {lead ? <p className="t-body secondary" style={{ marginTop: 10, maxWidth: 560 }}>{lead}</p> : null}
      <CoverMeter cover={campaign.cover} currency={currency} />
      <ul className="promise-lines">
        <li className="promise-line"><IconBag /><span><strong>Pay now.</strong> The item is yours.</span></li>
        <li className="promise-line"><IconReturn /><span><strong>If it {cond}, the refund comes back to this wallet.</strong> We check the National Weather Service station, not a forecast.</span></li>
        <li className="promise-line"><IconDash /><span><strong>If it doesn&rsquo;t, nothing else happens.</strong></span></li>
      </ul>
      {offer ? <CoverSheetLink paid={formatPlain(offer.paid)} refund={formatPlain(offer.refund)} latestSignature={latestSignature} /> : null}
    </section>
  );
}

function formatPlain(units: string): string {
  const v = BigInt(units);
  return `${(v / 1_000_000n).toString()}.${(v % 1_000_000n).toString().padStart(6, "0").slice(0, 2)}`;
}
