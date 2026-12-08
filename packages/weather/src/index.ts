import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";

/**
 * NWS station observations as settlement evidence.
 *
 * Endpoint (OpenAPI, api.weather.gov): GET /stations/{id}/observations with
 * `start`, `end`, `limit` and a pagination cursor. Temperature is
 * `{unitCode: "wmoUnit:degC", value, qualityControl}`. Fixed host, no
 * user-supplied URLs.
 */

export const NWS_HOST = "https://api.weather.gov";
const STATION_RE = /^[A-Z0-9]{3,5}$/;
/** MADIS QC flags accepted as valid readings. Z (preliminary), C (coarse pass), S (screened), V (verified), G (subjective good). */
export const ACCEPTED_QC = new Set(["V", "S", "C", "Z", "G"]);

export interface RawPage {
  url: string;
  fetchedAt: string;
  status: number;
  body: string;
  sha256: string;
}

export interface Observation {
  id: string;
  observedAt: string;
  epochSecs: number;
  milliC: bigint | null;
  sourceUnit: string;
  qc: string | null;
  accepted: boolean;
  rejection: string | null;
}

export interface WeatherRule {
  stationId: string;
  comparator: "ANY_AT_OR_ABOVE" | "ANY_AT_OR_BELOW";
  thresholdMilliC: bigint;
  obsStart: number;
  obsEnd: number;
  maxGapSecs: number;
  minReadings: number;
}

export interface Evaluation {
  side: "yes" | "no" | null;
  complete: boolean;
  reasons: string[];
  acceptedCount: number;
  rejectedCount: number;
  extremeMilliC: bigint | null;
  extremeAt: string | null;
  firstAt: string | null;
  lastAt: string | null;
  largestGapSecs: number | null;
}

export interface EvidenceSet {
  version: "skyback/evidence/v1";
  label: "live" | "historical-replay";
  rule: Record<string, string | number>;
  pages: RawPage[];
  observations: (Omit<Observation, "milliC"> & { milliC: string | null })[];
  evaluation: Omit<Evaluation, "extremeMilliC"> & { extremeMilliC: string | null };
  evidenceHash: string;
}

export interface FetchOpts {
  userAgent: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** Decimal degrees C from NWS (0.1 steps, often float noise) to integer milli-degrees, rounded half away from zero. */
export function toMilliC(value: number): bigint {
  const m = Math.round(Math.abs(value) * 1000);
  return BigInt(value < 0 ? -m : m);
}

export async function fetchObservations(stationId: string, startIso: string, endIso: string, opts: FetchOpts): Promise<RawPage[]> {
  if (!STATION_RE.test(stationId)) throw new Error("invalid station id");
  const f = opts.fetchImpl ?? fetch;
  const pages: RawPage[] = [];
  let url: string | null =
    `${NWS_HOST}/stations/${stationId}/observations?start=${encodeURIComponent(startIso)}&end=${encodeURIComponent(endIso)}&limit=500`;
  for (let i = 0; url && i < 10; i++) {
    if (!url.startsWith(`${NWS_HOST}/`)) throw new Error("pagination left the NWS host");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 15_000);
    let res: Response;
    try {
      res = await f(url, { headers: { "User-Agent": opts.userAgent, Accept: "application/geo+json" }, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
    const body = await res.text();
    if (body.length > 5_000_000) throw new Error("NWS response too large");
    pages.push({ url, fetchedAt: new Date().toISOString(), status: res.status, body, sha256: bytesToHex(sha256(new TextEncoder().encode(body))) });
    if (!res.ok) throw new Error(`NWS ${res.status}`);
    const json = JSON.parse(body) as { features?: unknown[]; pagination?: { next?: string } };
    const next = json.pagination?.next;
    url = next && (json.features?.length ?? 0) > 0 ? next : null;
  }
  return pages;
}

interface NwsFeature {
  id?: string;
  properties?: {
    "@id"?: string;
    timestamp?: string;
    temperature?: { unitCode?: string; value?: number | null; qualityControl?: string | null };
  };
}

export function normalize(pages: RawPage[]): Observation[] {
  const seen = new Map<string, Observation>();
  const out: Observation[] = [];
  for (const p of pages) {
    const json = JSON.parse(p.body) as { features?: NwsFeature[] };
    for (const f of json.features ?? []) {
      const props = f.properties ?? {};
      const ts = props.timestamp;
      if (!ts) continue;
      const t = props.temperature ?? {};
      const id = props["@id"] ?? f.id ?? ts;
      const unit = t.unitCode ?? "";
      let rejection: string | null = null;
      let milliC: bigint | null = null;
      if (t.value === null || t.value === undefined) rejection = "missing value";
      else if (unit !== "wmoUnit:degC") rejection = `unexpected unit ${unit}`;
      else milliC = toMilliC(t.value);
      const qc = t.qualityControl ?? null;
      if (!rejection && (!qc || !ACCEPTED_QC.has(qc))) rejection = `quality flag ${qc ?? "none"}`;
      const obs: Observation = {
        id,
        observedAt: ts,
        epochSecs: Math.floor(Date.parse(ts) / 1000),
        milliC,
        sourceUnit: unit,
        qc,
        accepted: rejection === null,
        rejection,
      };
      const prior = seen.get(ts);
      if (prior) {
        if (prior.milliC !== obs.milliC && obs.accepted && prior.accepted) {
          prior.accepted = false;
          prior.rejection = "conflicting duplicate timestamp";
          obs.accepted = false;
          obs.rejection = "conflicting duplicate timestamp";
        } else continue;
      }
      seen.set(ts, obs);
      out.push(obs);
    }
  }
  return out.sort((a, b) => a.epochSecs - b.epochSecs);
}

/**
 * The rule: at least one accepted reading in [obsStart, obsEnd) at or above
 * (or at or below) the threshold. The same completeness rule applies to YES
 * and NO: first and last readings within maxGap of the window edges, no
 * interior gap over maxGap, at least minReadings accepted. Missing data is
 * never NO.
 */
export function evaluate(rule: WeatherRule, observations: Observation[]): Evaluation {
  const inWindow = observations.filter((o) => o.epochSecs >= rule.obsStart && o.epochSecs < rule.obsEnd);
  const accepted = inWindow.filter((o) => o.accepted && o.milliC !== null);
  const reasons: string[] = [];
  let largestGap: number | null = null;
  if (accepted.length > 0) {
    const times = [rule.obsStart, ...accepted.map((o) => o.epochSecs), rule.obsEnd];
    largestGap = 0;
    for (let i = 1; i < times.length; i++) largestGap = Math.max(largestGap, times[i]! - times[i - 1]!);
  }
  if (accepted.length < rule.minReadings) reasons.push(`only ${accepted.length} accepted readings, need ${rule.minReadings}`);
  if (largestGap === null || largestGap > rule.maxGapSecs) reasons.push(`gap of ${largestGap ?? "the whole window"} seconds exceeds ${rule.maxGapSecs}`);
  const complete = reasons.length === 0;
  const above = rule.comparator === "ANY_AT_OR_ABOVE";
  let extreme: Observation | null = null;
  for (const o of accepted) {
    if (!extreme || (above ? o.milliC! > extreme.milliC! : o.milliC! < extreme.milliC!)) extreme = o;
  }
  const hit = accepted.some((o) => (above ? o.milliC! >= rule.thresholdMilliC : o.milliC! <= rule.thresholdMilliC));
  return {
    side: complete ? (hit ? "yes" : "no") : null,
    complete,
    reasons,
    acceptedCount: accepted.length,
    rejectedCount: inWindow.length - accepted.length,
    extremeMilliC: extreme?.milliC ?? null,
    extremeAt: extreme?.observedAt ?? null,
    firstAt: accepted[0]?.observedAt ?? null,
    lastAt: accepted[accepted.length - 1]?.observedAt ?? null,
    largestGapSecs: largestGap,
  };
}

function stableJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
    .join(",")}}`;
}

/**
 * Evidence hash: SHA-256 of a stable JSON document holding the rule, the hash
 * of every raw page, the normalized readings and the evaluation. Anyone can
 * refetch the pages, recompute and compare.
 */
export function buildEvidence(rule: WeatherRule, pages: RawPage[], label: EvidenceSet["label"]): EvidenceSet {
  const observations = normalize(pages);
  const ev = evaluate(rule, observations);
  const ruleDoc = {
    stationId: rule.stationId,
    comparator: rule.comparator,
    thresholdMilliC: rule.thresholdMilliC.toString(),
    obsStart: rule.obsStart,
    obsEnd: rule.obsEnd,
    maxGapSecs: rule.maxGapSecs,
    minReadings: rule.minReadings,
  };
  const obsDoc = observations.map((o) => ({ ...o, milliC: o.milliC?.toString() ?? null }));
  const evDoc = { ...ev, extremeMilliC: ev.extremeMilliC?.toString() ?? null };
  const hashed = stableJson({
    version: "skyback/evidence/v1",
    label,
    rule: ruleDoc,
    pages: pages.map((p) => ({ url: p.url, sha256: p.sha256 })),
    observations: obsDoc,
    evaluation: evDoc,
  });
  return {
    version: "skyback/evidence/v1",
    label,
    rule: ruleDoc,
    pages,
    observations: obsDoc,
    evaluation: evDoc,
    evidenceHash: bytesToHex(sha256(new TextEncoder().encode(hashed))),
  };
}

export interface Station {
  id: string;
  name: string;
  timezone: string;
  latitude: number;
  longitude: number;
}

export async function fetchStation(stationId: string, opts: FetchOpts): Promise<Station> {
  if (!STATION_RE.test(stationId)) throw new Error("invalid station id");
  const res = await (opts.fetchImpl ?? fetch)(`${NWS_HOST}/stations/${stationId}`, {
    headers: { "User-Agent": opts.userAgent, Accept: "application/geo+json" },
  });
  if (!res.ok) throw new Error(`NWS ${res.status}`);
  const j = (await res.json()) as { geometry?: { coordinates?: [number, number] }; properties?: { stationIdentifier?: string; name?: string; timeZone?: string } };
  return {
    id: j.properties?.stationIdentifier ?? stationId,
    name: j.properties?.name ?? stationId,
    timezone: j.properties?.timeZone ?? "UTC",
    longitude: j.geometry?.coordinates?.[0] ?? 0,
    latitude: j.geometry?.coordinates?.[1] ?? 0,
  };
}

/** Hourly forecast high/low (milli-C) over a window, used only to pick a demo threshold. Never used to settle. */
export async function forecastExtremes(lat: number, lon: number, startSecs: number, endSecs: number, opts: FetchOpts): Promise<{ maxMilliC: bigint; minMilliC: bigint } | null> {
  const f = opts.fetchImpl ?? fetch;
  const h = { "User-Agent": opts.userAgent, Accept: "application/geo+json" };
  const p = await f(`${NWS_HOST}/points/${lat.toFixed(4)},${lon.toFixed(4)}`, { headers: h });
  if (!p.ok) return null;
  const pj = (await p.json()) as { properties?: { forecastHourly?: string } };
  const url = pj.properties?.forecastHourly;
  if (!url || !url.startsWith(`${NWS_HOST}/`)) return null;
  const fr = await f(url, { headers: h });
  if (!fr.ok) return null;
  const fj = (await fr.json()) as { properties?: { periods?: { startTime: string; temperature: number; temperatureUnit: string }[] } };
  let max: bigint | null = null;
  let min: bigint | null = null;
  for (const per of fj.properties?.periods ?? []) {
    const t = Date.parse(per.startTime) / 1000;
    if (t < startSecs - 3600 || t >= endSecs) continue;
    const c = per.temperatureUnit === "F" ? ((per.temperature - 32) * 5) / 9 : per.temperature;
    const m = toMilliC(c);
    if (max === null || m > max) max = m;
    if (min === null || m < min) min = m;
  }
  return max === null || min === null ? null : { maxMilliC: max, minMilliC: min };
}

// ------------------------------------------------------------ station history

/** NCEI GHCN-Daily identifiers for the NWS stations Skyback offers. */
export const GHCN_IDS: Record<string, string> = {
  KPHX: "USW00023183",
};

const NCEI_HOST = "https://www.ncei.noaa.gov";

export interface HistoricalOdds {
  station: string;
  ghcnId: string;
  /** Days in the sample whose daily high met the rule. */
  hits: number;
  /** Days in the sample with a recorded daily high. */
  days: number;
  firstYear: number;
  lastYear: number;
  /** Calendar days either side of the target date that count as "days like this". */
  halfWindowDays: number;
  /** hits / days in basis points. */
  oddsBps: number;
  method: string;
}

type DailyHigh = { date: string; tmaxMilliC: bigint };

/** Daily highs (TMAX) for one station and year range from NCEI daily summaries. No key needed. */
export async function fetchDailyHighs(ghcnId: string, firstYear: number, lastYear: number, opts: FetchOpts): Promise<DailyHigh[]> {
  const f = opts.fetchImpl ?? fetch;
  const url = `${NCEI_HOST}/access/services/data/v1?dataset=daily-summaries&stations=${ghcnId}&startDate=${firstYear}-01-01&endDate=${lastYear}-12-31&dataTypes=TMAX&format=json&units=metric`;
  const r = await f(url, { headers: { "User-Agent": opts.userAgent, Accept: "application/json" } });
  if (!r.ok) throw new Error(`NCEI daily summaries answered ${r.status}`);
  const rows = (await r.json()) as { DATE: string; TMAX?: string }[];
  return rows.filter((x) => x.TMAX !== undefined && x.TMAX !== "").map((x) => ({ date: x.DATE, tmaxMilliC: toMilliC(Number(x.TMAX)) }));
}

/** Day-of-year distance that wraps around the new year (Dec 30 and Jan 2 are 3 days apart). */
function dayDistance(a: string, b: string): number {
  const doy = (iso: string) => {
    const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
    return Math.floor((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000);
  };
  const diff = Math.abs(doy(a) - doy(b));
  return Math.min(diff, 365 - diff);
}

/**
 * How often days like the target day met the rule: every recorded daily high
 * within `halfWindowDays` calendar days of the target date, in each past year.
 */
export function oddsFromHighs(
  highs: DailyHigh[],
  rule: { station: string; ghcnId: string; comparator: "ANY_AT_OR_ABOVE" | "ANY_AT_OR_BELOW"; thresholdMilliC: bigint; targetDate: string; halfWindowDays: number },
): HistoricalOdds {
  const sample = highs.filter((h) => dayDistance(h.date, rule.targetDate) <= rule.halfWindowDays);
  const hits = sample.filter((h) => (rule.comparator === "ANY_AT_OR_ABOVE" ? h.tmaxMilliC >= rule.thresholdMilliC : h.tmaxMilliC <= rule.thresholdMilliC)).length;
  const years = sample.map((h) => Number(h.date.slice(0, 4)));
  return {
    station: rule.station,
    ghcnId: rule.ghcnId,
    hits,
    days: sample.length,
    firstYear: years.length ? Math.min(...years) : 0,
    lastYear: years.length ? Math.max(...years) : 0,
    halfWindowDays: rule.halfWindowDays,
    oddsBps: sample.length ? Math.round((hits * 10_000) / sample.length) : 0,
    method: `Daily highs at ${rule.station} (NCEI GHCN-Daily ${rule.ghcnId}) within ${rule.halfWindowDays} days of the same calendar date in each past year.`,
  };
}

/** Lowest whole-degree threshold (for at-or-above) whose historical odds are at or under `targetBps`. */
export function thresholdForOdds(highs: DailyHigh[], base: Omit<Parameters<typeof oddsFromHighs>[1], "thresholdMilliC" | "comparator">, targetBps: number): { thresholdMilliC: bigint; odds: HistoricalOdds } {
  for (let c = -10; c <= 50; c++) {
    const odds = oddsFromHighs(highs, { ...base, comparator: "ANY_AT_OR_ABOVE", thresholdMilliC: BigInt(c) * 1000n });
    if (odds.days > 0 && odds.oddsBps <= targetBps) return { thresholdMilliC: BigInt(c) * 1000n, odds };
  }
  throw new Error("no threshold reaches the target odds");
}
