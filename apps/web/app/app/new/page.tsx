"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { QuoteEngine } from "@skyback/core/quote";
import type { CampaignTermsView } from "@/lib/types";
import { api, post } from "@/lib/api";
import { useSignedAction } from "@/lib/merchant";
import { usePayer } from "@/lib/wallet";
import { celsius, money, parseMoney, thresholdText } from "@/lib/format";
import { localString, utcString, zoneAbbr } from "@/lib/time";
import { unixToZoned, zonedToUnix } from "@/lib/zone";
import { LineChart, type Pt } from "@/components/merchant/chart";
import { IconCheck, IconClock, IconCross } from "@/components/icons";
import { CopyButton } from "@/components/copy-button";

interface Station { id: string; name: string; timezone: string; latitude: number; longitude: number }

const STEPS = ["Weather", "Refund", "Cover and cost", "Review"] as const;
const H = 3600;
const REVIEW_SECS = 6 * H;

function Field({ label, help, error, children }: { label: string; help?: string; error?: string | null; children: React.ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {error ? <span className="field-error" role="alert">{error}</span> : help ? <span className="field-help">{help}</span> : null}
    </label>
  );
}

function milliFromText(t: string): bigint | null {
  const s = t.trim();
  if (!/^-?\d+(\.\d{1,3})?$/.test(s)) return null;
  const neg = s.startsWith("-");
  const [w, f = ""] = s.replace("-", "").split(".");
  const v = BigInt(w!) * 1000n + BigInt(f.padEnd(3, "0"));
  return neg ? -v : v;
}

function pctToBps(t: string): number | null {
  const s = t.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [w, f = ""] = s.split(".");
  return Number(w) * 100 + Number(f.padEnd(2, "0"));
}

interface HistOdds {
  hits: number;
  days: number;
  firstYear: number;
  lastYear: number;
  oddsBps: number;
  method: string;
}

/** "Hit on N of M days like this", with how it is computed. */
function OddsLine({ odds, stationId }: { odds: HistOdds | null | "none" | "loading"; stationId: string | null }) {
  if (odds === "loading") return <p className="field-help">Reading station history...</p>;
  if (odds === "none" || odds === null) return <p className="field-help">No station history for {stationId ?? "this station"} yet. Set the seed price yourself; history-based odds cover Phoenix Sky Harbor (KPHX) today.</p>;
  return (
    <div className="odds-line">
      <span className="odds-big mono">{odds.hits} of {odds.days}</span>
      <span>days like this met the rule, {odds.firstYear} to {odds.lastYear} ({(odds.oddsBps / 100).toFixed(1)}%).</span>
      <span className="t-small muted">{odds.method}</span>
    </div>
  );
}

export default function NewCampaign() {
  const payer = usePayer();
  const run = useSignedAction();
  const [step, setStep] = useState(0);
  const now = useMemo(() => Math.floor(Date.now() / 1000), []);

  // step 1
  const [q, setQ] = useState("KPHX");
  const [stations, setStations] = useState<Station[] | null>(null);
  const [station, setStation] = useState<Station | null>(null);
  const [comparator, setComparator] = useState<"ANY_AT_OR_ABOVE" | "ANY_AT_OR_BELOW">("ANY_AT_OR_ABOVE");
  const [threshold, setThreshold] = useState("35");
  const tz = station?.timezone ?? "America/Phoenix";
  const tomorrow = unixToZoned(now + 2 * 86400, tz);
  const [obsDate, setObsDate] = useState(tomorrow.date);
  const [obsFrom, setObsFrom] = useState("12:00");
  const [obsTo, setObsTo] = useState("18:00");
  const [gapHours, setGapHours] = useState("6");
  // step 2
  const [merchantName, setMerchantName] = useState("");
  const [item, setItem] = useState("");
  const [price, setPrice] = useState("40");
  const [refundPct, setRefundPct] = useState("100");
  const [budget, setBudget] = useState("2000");
  const [orderCap, setOrderCap] = useState("200");
  const [spendCap, setSpendCap] = useState("800");
  // step 3
  const [seedPct, setSeedPct] = useState("20");
  const [seedTouched, setSeedTouched] = useState(false);
  const [odds, setOdds] = useState<HistOdds | null | "none" | "loading">("loading");
  const [pool, setPool] = useState("1000");
  const [fund, setFund] = useState("500");
  const [ceilingPct, setCeilingPct] = useState("45");
  // step 4
  const [draft, setDraft] = useState<{ id: string; terms: CampaignTermsView; termsHash: string } | null>(null);
  const [draftErr, setDraftErr] = useState<string | null>(null);
  const [signs, setSigns] = useState<{ create: "pending" | "busy" | "done" | "failed"; fund: "pending" | "busy" | "done" | "failed"; createSig: string | null; fundSig: string | null; err: string | null; createdAt: number | null }>({ create: "pending", fund: "pending", createSig: null, fundSig: null, err: null, createdAt: null });
  const [clock, setClock] = useState(0);

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      api<{ stations: Station[] }>(`/api/public/stations?q=${encodeURIComponent(q)}`).then((r) => {
        if (!live) return;
        setStations(r.ok ? r.data.stations : []);
        if (r.ok && !station && r.data.stations[0]) setStation(r.data.stations[0]);
      });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q, station]);

  useEffect(() => {
    if (!signs.createdAt || signs.fund === "done") return;
    const i = setInterval(() => setClock(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(i);
  }, [signs.createdAt, signs.fund]);

  // derived values
  const thresholdMilli = milliFromText(threshold);

  // Odds from station history (REVIEW 10.1); they set the suggested seed price.
  useEffect(() => {
    if (!station || thresholdMilli === null || !obsDate) return;
    let live = true;
    setOdds("loading");
    const t = setTimeout(() => {
      api<{ odds: HistOdds | null }>(`/api/public/odds?station=${station.id}&date=${obsDate}&comparator=${comparator}&threshold=${thresholdMilli.toString()}`).then((r) => {
        if (!live) return;
        const o = r.ok ? r.data.odds : null;
        setOdds(o ?? "none");
        if (o && !seedTouched) setSeedPct((Math.min(90, Math.max(2, o.oddsBps / 100))).toFixed(1));
      });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [station, thresholdMilli, obsDate, comparator, seedTouched]);
  const obsStart = zonedToUnix(obsDate, obsFrom, tz);
  const obsEndRaw = zonedToUnix(obsDate, obsTo, tz);
  const obsEnd = obsStart !== null && obsEndRaw !== null && obsEndRaw <= obsStart ? obsEndRaw + 86400 : obsEndRaw;
  const gap = Number(gapHours);
  const salesClose = obsStart !== null && Number.isFinite(gap) ? obsStart - Math.round(gap * H) : null;
  const endTs = obsEnd !== null ? obsEnd + REVIEW_SECS : null;
  const paid = parseMoney(price);
  const refundBps = pctToBps(refundPct);
  const refund = paid !== null && refundBps !== null ? (paid * BigInt(refundBps)) / 10_000n : null;
  const seedBps = pctToBps(seedPct);
  const poolUnits = parseMoney(pool);
  const fundUnits = parseMoney(fund);
  const ceilingBps = pctToBps(ceilingPct);

  const errors1 = {
    station: station ? null : "Choose an NWS station.",
    threshold: thresholdMilli === null ? "Enter a temperature in °C, up to 3 decimals." : null,
    window: obsStart === null || obsEnd === null ? "Enter the window." : obsStart <= now + H ? "The window must start later than an hour from now." : obsEnd - obsStart > 7 * 86400 ? "Keep the window under 7 days." : null,
    gap: !Number.isFinite(gap) || gap < 1 ? "Sales close time must precede the observation window by at least 1 hour." : salesClose !== null && salesClose <= now + 600 ? "Sales would close in under 10 minutes. Move the window later or shorten the gap." : null,
  };
  const errors2 = {
    merchant: merchantName.trim() ? null : "Enter the shop name customers will see.",
    item: item.trim() ? null : "Enter the item name.",
    price: paid === null || paid === 0n ? "Enter a price." : null,
    refund: refundBps === null || refundBps < 1 || refundBps > 10_000 ? "Refund percent is between 0.01 and 100." : null,
    budget: parseMoney(budget) === null ? "Enter a refund budget." : null,
    orderCap: parseMoney(orderCap) === null ? "Enter a per-order cap." : refund !== null && parseMoney(orderCap)! < refund ? "The per-order cap is below one sale's refund." : null,
    spendCap: parseMoney(spendCap) === null ? "Enter a cover budget." : null,
  };
  const errors3 = {
    seed: seedBps === null || seedBps < 100 || seedBps > 9900 ? "Seed price is between 1% and 99%." : null,
    pool: poolUnits === null || poolUnits < 1_000n ? "Enter a pool size." : null,
    fund: fundUnits === null || fundUnits === 0n ? "Enter how much to put in the cover treasury." : null,
    ceiling: ceilingBps === null || ceilingBps < 1 || ceilingBps > 10_000 ? "Cost limit is between 0.01% and 100%." : null,
  };
  const valid = [errors1, errors2, errors3].map((e) => Object.values(e).every((v) => v === null));
  const [v0, v1, v2] = valid;

  // quote engine
  const engine = useRef<QuoteEngine | null>(null);
  const [engineState, setEngineState] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => {
    fetch("/skyback_quote.wasm").then((r) => r.arrayBuffer()).then((b) => QuoteEngine.load(b)).then((e) => { engine.current = e; setEngineState("ready"); }, () => setEngineState("failed"));
  }, []);

  const curve = useMemo(() => {
    const e = engine.current;
    if (engineState !== "ready" || !e || !v0 || !v1 || !v2 || salesClose === null || endTs === null || refund === null || refund === 0n || poolUnits === null || seedBps === null || ceilingBps === null) return null;
    try {
      e.seed(poolUnits, seedBps, BigInt(now), BigInt(now), BigInt(endTs));
      const N = 16;
      const cost: Pt[] = [];
      const cap: Pt[] = [];
      for (let i = 0; i <= N; i++) {
        const t = now + Math.floor(((salesClose - 60 - now) * i) / N);
        const c = e.coverCost(BigInt(t), refund);
        cost.push({ x: t, y: c === null ? null : Number((c * 1_000_000n) / refund) / 1_000_000 });
        const k = e.capacity(BigInt(t), ceilingBps, 1_000_000n, poolUnits * 20n);
        cap.push({ x: t, y: Number(k / 10_000n) / 100 });
      }
      const costNow = e.coverCost(BigInt(now + 60), refund);
      const costLast = e.coverCost(BigInt(salesClose - 60), refund);
      const capNow = e.capacity(BigInt(now + 60), ceilingBps, 1_000_000n, poolUnits * 20n);
      const capLast = e.capacity(BigInt(salesClose - 60), ceilingBps, 1_000_000n, poolUnits * 20n);
      const salesLeft = capNow / refund;
      const allNow = salesLeft > 0n ? e.coverCost(BigInt(now + 60), salesLeft * refund) : 0n;
      return { cost, cap, costNow, costLast, capNow, capLast, salesLeft, allNow, price: e.priceMicros(BigInt(now + 60)) };
    } catch {
      return null;
    }
  }, [engineState, v0, v1, v2, salesClose, endTs, refund, poolUnits, seedBps, ceilingBps, now]);

  const per100 = (c: bigint | null | undefined) => (c === null || c === undefined || refund === null || refund === 0n ? null : Number((c * 100n * 100n) / refund) / 100);

  async function makeDraft() {
    setDraftErr(null);
    const body = {
      merchantName: merchantName.trim(), itemLabel: item.trim(), stationId: station!.id, comparator, thresholdMilliC: thresholdMilli!.toString(),
      obsStart, obsEnd, timezone: tz, salesClose, refundBps, paid: paid!.toString(), eligible: paid!.toString(),
      maxLiability: parseMoney(budget)!.toString(), maxSpendTotal: parseMoney(spendCap)!.toString(), maxOrderLiability: parseMoney(orderCap)!.toString(),
      maxCostBps: ceilingBps, initialPriceBps: seedBps, seedAmount: poolUnits!.toString(), fundAmount: fundUnits!.toString(), funder: "self",
    };
    const r = await post<{ id: string; terms: CampaignTermsView; termsHash: string }>("/api/campaigns", body);
    if (r.ok) setDraft(r.data);
    else setDraftErr(r.status === 401 ? "Sign in again to save this draft." : r.message);
  }

  async function signCreate() {
    if (!draft) return;
    setSigns((s) => ({ ...s, create: "busy", err: null }));
    const r = await run(`/api/campaigns/${draft.id}/plan`, { action: "create_and_seed" });
    if (r.ok) {
      setSigns((s) => ({ ...s, create: "done", createSig: r.signature, createdAt: Math.floor(Date.now() / 1000) }));
      void signFund();
    } else setSigns((s) => ({ ...s, create: "failed", createSig: r.signature, err: r.copy }));
  }

  async function signFund() {
    if (!draft) return;
    setSigns((s) => ({ ...s, fund: "busy", err: null }));
    const r = await run(`/api/campaigns/${draft.id}/plan`, { action: "fund_and_activate" });
    if (r.ok) setSigns((s) => ({ ...s, fund: "done", fundSig: r.signature }));
    else setSigns((s) => ({ ...s, fund: "failed", fundSig: r.signature, err: r.copy }));
  }

  const go = (n: number) => {
    setStep(n);
    if (n === 3 && !draft) void makeDraft();
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const canNext = step < 3 && valid[step];
  const secondsLeft = signs.createdAt ? Math.max(0, 120 - ((clock || signs.createdAt) - signs.createdAt)) : null;

  const statusIcon = (s: "pending" | "busy" | "done" | "failed") =>
    s === "done" ? <span style={{ color: "var(--success)" }}><IconCheck size={18} /></span> : s === "failed" ? <span style={{ color: "var(--danger)" }}><IconCross size={18} /></span> : <span style={{ color: s === "busy" ? "var(--warning)" : "var(--ink-muted)" }}><IconClock size={18} /></span>;

  return (
    <>
      <div className="workspace-head">
        <div>
          <Link href="/app" className="quiet-link t-small">Campaigns</Link>
          <h1 className="t-h2" style={{ marginTop: 4 }}>New campaign</h1>
        </div>
      </div>
      <div className="new-grid">
        <nav className="stepper" aria-label="Steps">
          {STEPS.map((s, i) => (
            <button key={s} type="button" className="step" aria-current={i === step ? "step" : undefined} data-done={i < step} onClick={() => (i < step || valid.slice(0, i).every(Boolean)) && go(i)}>
              <span className="n">{i + 1}</span><span className="lbl">{s}</span>
            </button>
          ))}
        </nav>

        <section style={{ minWidth: 0, maxWidth: 760 }}>
          {step === 0 ? (
            <div style={{ display: "grid", gap: 20 }}>
              <h2 className="t-h3">1 Weather.</h2>
              <Field label="NWS station" error={errors1.station} help={station ? `${station.name} · ${station.timezone}` : undefined}>
                <input className="input" value={q} onChange={(e) => { setQ(e.target.value); setStation(null); }} placeholder="Search by code or city" aria-controls="stations" />
              </Field>
              <ul id="stations" className="ruled" style={{ marginTop: -8 }}>
                {(stations ?? []).slice(0, 6).map((s) => (
                  <li key={s.id}>
                    <button type="button" onClick={() => setStation(s)} style={{ width: "100%", display: "flex", justifyContent: "space-between", padding: "12px 4px", minHeight: 44, textAlign: "left", background: station?.id === s.id ? "var(--surface-muted)" : undefined }} aria-pressed={station?.id === s.id}>
                      <span>{s.name}</span><span className="mono muted">{s.id}</span>
                    </button>
                  </li>
                ))}
                {stations && stations.length === 0 ? <li className="ruled-row"><span className="t-small muted">No stations match. Try a 4 letter code like KPHX.</span></li> : null}
              </ul>
              <Field label="Metric"><input className="input" value="Air temperature (°C)" readOnly aria-readonly /></Field>
              <div className="field">
                <span className="field-label">Refund if it</span>
                <div className="segmented" role="group" aria-label="Comparator">
                  <button type="button" aria-pressed={comparator === "ANY_AT_OR_ABOVE"} onClick={() => setComparator("ANY_AT_OR_ABOVE")}>hits or goes above</button>
                  <button type="button" aria-pressed={comparator === "ANY_AT_OR_BELOW"} onClick={() => setComparator("ANY_AT_OR_BELOW")}>drops to or below</button>
                </div>
              </div>
              <Field label="Threshold" error={errors1.threshold}>
                <div className="input-suffix"><input className="input mono" inputMode="decimal" value={threshold} onChange={(e) => setThreshold(e.target.value)} /><span>°C</span></div>
              </Field>
              <OddsLine odds={odds} stationId={station?.id ?? null} />
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12 }}>
                <Field label={`Day (${zoneAbbr(obsStart ?? now, tz)})`}><input className="input" type="date" value={obsDate} onChange={(e) => setObsDate(e.target.value)} /></Field>
                <Field label="From"><input className="input" type="time" value={obsFrom} onChange={(e) => setObsFrom(e.target.value)} /></Field>
                <Field label="To"><input className="input" type="time" value={obsTo} onChange={(e) => setObsTo(e.target.value)} /></Field>
              </div>
              {errors1.window ? <p className="field-error" role="alert">{errors1.window}</p> : obsStart && obsEnd ? <p className="field-help">Window {localString(obsStart, tz)} to {localString(obsEnd, tz)} · {utcString(obsStart)} to {utcString(obsEnd)}</p> : null}
              <Field label="Last sale, hours before the window" error={errors1.gap} help={salesClose ? `Sales close ${localString(salesClose, tz)}. Minimum 1 hour, default 6.` : undefined}>
                <input className="input mono" inputMode="decimal" value={gapHours} onChange={(e) => setGapHours(e.target.value)} />
              </Field>
            </div>
          ) : null}

          {step === 1 ? (
            <div style={{ display: "grid", gap: 20 }}>
              <h2 className="t-h3">2 Refund.</h2>
              <Field label="Shop name" error={errors2.merchant}><input className="input" value={merchantName} onChange={(e) => setMerchantName(e.target.value)} /></Field>
              <Field label="Item" error={errors2.item}><input className="input" value={item} onChange={(e) => setItem(e.target.value)} placeholder="Linen shirt" /></Field>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
                <Field label="Price" error={errors2.price}><div className="input-suffix"><input className="input mono" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /><span>mUSDC</span></div></Field>
                <Field label="Refund percent" error={errors2.refund} help={refund !== null ? `Refund per sale ${money(refund)} (rounded down to the base unit).` : undefined}><div className="input-suffix"><input className="input mono" inputMode="decimal" value={refundPct} onChange={(e) => setRefundPct(e.target.value)} /><span>%</span></div></Field>
                <Field label="Refund budget (all open refunds)" error={errors2.budget}><div className="input-suffix"><input className="input mono" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} /><span>mUSDC</span></div></Field>
                <Field label="Per-order refund cap" error={errors2.orderCap}><div className="input-suffix"><input className="input mono" inputMode="decimal" value={orderCap} onChange={(e) => setOrderCap(e.target.value)} /><span>mUSDC</span></div></Field>
                <Field label="Cover budget (lifetime spend)" error={errors2.spendCap}><div className="input-suffix"><input className="input mono" inputMode="decimal" value={spendCap} onChange={(e) => setSpendCap(e.target.value)} /><span>mUSDC</span></div></Field>
              </div>
            </div>
          ) : null}

          {step === 2 ? (
            <div style={{ display: "grid", gap: 20 }}>
              <h2 className="t-h3">3 Cover and cost.</h2>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12 }}>
                <Field label="Seed price" error={errors3.seed} help={typeof odds === "object" && odds ? `Suggested ${(odds.oddsBps / 100).toFixed(1)}% from station history.` : "The market's opening chance of a refund."}><div className="input-suffix"><input className="input mono" inputMode="decimal" value={seedPct} onChange={(e) => { setSeedTouched(true); setSeedPct(e.target.value); }} /><span>%</span></div></Field>
                <Field label="Pool size" error={errors3.pool} help="Your wallet funds it."><div className="input-suffix"><input className="input mono" inputMode="decimal" value={pool} onChange={(e) => setPool(e.target.value)} /><span>mUSDC</span></div></Field>
                <Field label="Cover treasury" error={errors3.fund} help="Pays for cover at each sale."><div className="input-suffix"><input className="input mono" inputMode="decimal" value={fund} onChange={(e) => setFund(e.target.value)} /><span>mUSDC</span></div></Field>
                <Field label="Cost limit per sale" error={errors3.ceiling} help="Sales above it are refused."><div className="input-suffix"><input className="input mono" inputMode="decimal" value={ceilingPct} onChange={(e) => setCeilingPct(e.target.value)} /><span>%</span></div></Field>
              </div>
              <OddsLine odds={odds} stationId={station?.id ?? null} />
              {typeof odds === "object" && odds && seedBps !== null && Math.abs(seedBps - odds.oddsBps) > 1000 ? (
                <div className="banner banner-warning" role="alert">Your seed price is {((seedBps - odds.oddsBps) / 100).toFixed(1)} points away from station history. {seedBps < odds.oddsBps ? "Traders can buy cover below the real odds and drain the pool." : "Customers' cover will cost more than history suggests."} <button type="button" className="link" onClick={() => { setSeedTouched(false); setSeedPct((odds.oddsBps / 100).toFixed(1)); }}>Use {(odds.oddsBps / 100).toFixed(1)}%</button></div>
              ) : null}
              <div className="banner banner-neutral">A shop that funds its own cover keeps part of the risk. Whoever funds the pool loses if the weather event happens, earns no swap fees, and is promised nothing.</div>
              {engineState === "failed" ? <div className="banner banner-danger">The cost engine did not load. Refresh to try again.</div> : null}
              {curve ? (
                <>
                  <div className="card" style={{ padding: 24 }}>
                    <p className="t-lead" style={{ fontWeight: 500 }}>
                      This promotion costs about {per100(curve.costNow)?.toFixed(0) ?? "Unknown"} per 100 sold if it all sells at today&rsquo;s price. It rises as the day gets closer. Last sale: about {per100(curve.costLast)?.toFixed(0) ?? "Unknown"}.
                    </p>
                    <p className="t-body secondary" style={{ marginTop: 8 }}>Cover left for about {curve.salesLeft.toString()} more sales of this size.</p>
                  </div>
                  <div>
                    <h3 className="t-label secondary">Cost of cover per 1.00 refunded, over the sales window</h3>
                    <LineChart fit title="cost" desc="Cost per 1.00 refunded rises toward the last sale." points={curve.cost} yLabel="per 1.00" yFormat={(y) => y.toFixed(3)} xLabel={(x) => localString(x, tz)} />
                  </div>
                  <div>
                    <h3 className="t-label secondary">Capacity at or below the cost limit, over the sales window</h3>
                    <LineChart band title="capacity" desc="Refund value that can be covered at or below the cost limit falls as the market ages." points={curve.cap} yLabel="refund value" yFormat={(y) => y.toLocaleString("en-US", { maximumFractionDigits: 0 })} xLabel={(x) => localString(x, tz)} />
                  </div>
                  <table className="table stack">
                    <thead><tr><th>Sale size</th><th className="num">Sales left at this size</th><th className="num">Cost of the promotion if every sale is this size</th><th className="num">Price of the last sale</th></tr></thead>
                    <tbody>
                      <tr>
                        <td data-label="Sale size" className="mono">{money(paid)} <span className="muted">(refund {money(refund)})</span></td>
                        <td data-label="Sales left" className="num mono">{curve.salesLeft.toString()}</td>
                        <td data-label="Cost if all sell now" className="num mono">{money(curve.allNow ?? null)}</td>
                        <td data-label="Last sale" className="num mono">{money(curve.costLast)} <span className="muted">({per100(curve.costLast)?.toFixed(1) ?? "Unknown"} per 100)</span></td>
                      </tr>
                    </tbody>
                  </table>
                  <p className="t-small secondary">Skyback fee per covered sale: shown here when charged. Not charged on devnet.</p>
                  <p className="t-small muted">From PREDICT&rsquo;s market math run in your browser, the same engine the checkout uses. Each figure buys from an untraded pool. The numbers are not a promise. Opening price {curve.price !== null ? `${(Number(curve.price) / 10_000).toFixed(2)}%` : "Unknown"}.</p>
                </>
              ) : engineState === "loading" ? <p className="t-small muted">Loading the cost engine...</p> : <p className="t-small muted">Fill steps 1 to 3 to see the curve.</p>}
            </div>
          ) : null}

          {step === 3 ? (
            <div style={{ display: "grid", gap: 20 }}>
              <h2 className="t-h3">4 Review.</h2>
              {draftErr ? <div className="banner banner-danger" role="alert">{draftErr} <button type="button" className="link" onClick={() => void makeDraft()}>Try again</button></div> : null}
              {!draft && !draftErr ? <p className="t-small muted">Saving draft...</p> : null}
              {draft ? (
                <>
                  <div className="card" style={{ padding: 24 }}>
                    <p className="t-lead">
                      {draft.terms.merchantName} sells {draft.terms.itemLabel} for {money(paid)} mUSDC. If any accepted reading at {draft.terms.stationName} ({draft.terms.stationId}) between {localString(draft.terms.obsStart, draft.terms.timezone)} and {localString(draft.terms.obsEnd, draft.terms.timezone)} is {draft.terms.comparator === "ANY_AT_OR_ABOVE" ? "at or above" : "at or below"} {thresholdText(draft.terms.thresholdMilliC)}, the buyer gets {money(refund)} back. Sales close {localString(draft.terms.salesClose, draft.terms.timezone)}. If the weather is not confirmed by {localString(draft.terms.attestBy, draft.terms.timezone)}, refunds are paid anyway.
                    </p>
                    <div className="ruled-row" style={{ marginTop: 16 }}><span className="k">Terms hash</span><span className="v mono break" style={{ maxWidth: 420 }}>{draft.termsHash}</span></div>
                    <CopyButton value={draft.termsHash} label="Copy terms hash" />
                  </div>
                  <ol className="ruled">
                    <li className="ruled-row" style={{ alignItems: "center" }}>
                      <span style={{ display: "flex", gap: 10, alignItems: "center" }}>{statusIcon(signs.create)}<span><strong>Create market and seed</strong><br /><span className="t-small muted">Market with this campaign as its authority, seeded with {money(poolUnits)} mUSDC.</span></span></span>
                      {signs.createSig ? <a className="link mono t-small" href={`/v/${signs.createSig}`}>{signs.createSig.slice(0, 8)}…</a> : null}
                    </li>
                    <li className="ruled-row" style={{ alignItems: "center" }}>
                      <span style={{ display: "flex", gap: 10, alignItems: "center" }}>{statusIcon(signs.fund)}<span><strong>Fund cover</strong><br /><span className="t-small muted">{money(fundUnits)} mUSDC into the cover treasury.</span></span></span>
                      {signs.fundSig ? <a className="link mono t-small" href={`/v/${signs.fundSig}`}>{signs.fundSig.slice(0, 8)}…</a> : null}
                    </li>
                    <li className="ruled-row" style={{ alignItems: "center" }}>
                      <span style={{ display: "flex", gap: 10, alignItems: "center" }}>{statusIcon(signs.fund)}<span><strong>Start selling</strong><br /><span className="t-small muted">Signed together with Fund cover.</span></span></span>
                    </li>
                  </ol>
                  {signs.err ? <div className="banner banner-danger" role="alert">{signs.err}</div> : null}
                  {secondsLeft !== null && signs.fund !== "done" ? <div className="banner banner-warning" role="status">Fund cover and Start selling within {secondsLeft} seconds of creating the market, or the campaign can&rsquo;t start and needs a new one.</div> : null}
                  {signs.fund === "done" ? (
                    <div className="banner banner-info" role="status">Campaign active. <Link className="link" href={`/app/c/${draft.id}`}>Open the campaign</Link></div>
                  ) : signs.create === "done" ? (
                    <button type="button" className="btn btn-primary btn-lg" disabled={signs.fund === "busy" || secondsLeft === 0} onClick={() => void signFund()}>{signs.fund === "busy" ? "Waiting for wallet..." : "Fund cover and start selling"}</button>
                  ) : (
                    <button type="button" className="btn btn-primary btn-lg" disabled={signs.create === "busy" || !payer.publicKey} onClick={() => void signCreate()}>{signs.create === "busy" ? "Waiting for wallet..." : "Start selling"}</button>
                  )}
                  <p className="t-small muted">You sign two transactions. The second must follow within 120 seconds of the first (PREDICT PR #11 guard).</p>
                </>
              ) : null}
            </div>
          ) : null}

          <div className="sticky-continue">
            {step > 0 ? <button type="button" className="btn btn-secondary" onClick={() => go(step - 1)}>Back</button> : null}
            {step < 3 ? <button type="button" className="btn btn-primary" disabled={!canNext} onClick={() => go(step + 1)}>Continue</button> : null}
          </div>
        </section>
      </div>
    </>
  );
}
