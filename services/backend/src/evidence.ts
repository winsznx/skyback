import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildEvidence, fetchObservations, type EvidenceSet } from "@skyback/weather";
import * as sb from "@skyback/core";
import { env } from "./config.js";
import { q, q1, tx } from "./db.js";
import { notifyCampaign } from "./notify.js";

/**
 * Fetches the campaign's NWS window, stores the raw pages content-addressed on
 * disk and the normalized readings in Postgres, and returns the evaluation.
 * A new version is written only when the evidence hash changes (corrections).
 */
export async function refreshEvidence(campaignId: string): Promise<{ set: EvidenceSet; id: string; version: number; changed: boolean }> {
  const row = await q1<{ id: string; terms: sb.CampaignTerms }>("select id, terms from campaigns where id = $1", [campaignId]);
  if (!row) throw new Error("campaign not found");
  const t = row.terms;
  const start = Number(t.obsStart);
  const end = Number(t.obsEnd);
  // Fetch a margin around the window so boundary coverage can be checked.
  const pages = await fetchObservations(t.stationId, new Date((start - 3600) * 1000).toISOString(), new Date((end + 3600) * 1000).toISOString(), {
    userAgent: env.WEATHER_USER_AGENT,
    timeoutMs: 20_000,
  });
  const set = buildEvidence(
    {
      stationId: t.stationId,
      comparator: t.comparator,
      thresholdMilliC: BigInt(t.thresholdMilliC),
      obsStart: start,
      obsEnd: end,
      maxGapSecs: Number(t.maxGapSecs),
      minReadings: Number(t.minReadings),
    },
    pages,
    "live",
  );
  const prior = await q1<{ id: string; version: number; evidence_hash: string }>("select id, version, evidence_hash from evidence_sets where campaign_id = $1 and superseded_by is null order by version desc limit 1", [campaignId]);
  if (prior && prior.evidence_hash === set.evidenceHash) return { set, id: prior.id, version: prior.version, changed: false };
  const version = (prior?.version ?? 0) + 1;
  const dir = resolve(env.EVIDENCE_DIR, campaignId);
  mkdirSync(dir, { recursive: true });
  const rawPath = resolve(dir, `${version}-${set.evidenceHash}.json`);
  writeFileSync(rawPath, JSON.stringify(set));
  const id = await tx(async (c) => {
    const ins = await c.query<{ id: string }>(
      `insert into evidence_sets (campaign_id, version, label, station_id, raw_path, evidence_hash, complete, evaluated_side, accepted_count, rejected_count, extreme_milli_c, extreme_at, reasons)
       values ($1,$2,'live',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
      [campaignId, version, t.stationId, rawPath, set.evidenceHash, set.evaluation.complete, set.evaluation.side, set.evaluation.acceptedCount, set.evaluation.rejectedCount, set.evaluation.extremeMilliC, set.evaluation.extremeAt, JSON.stringify(set.evaluation.reasons)],
    );
    for (const o of set.observations) {
      await c.query(
        "insert into observations (evidence_set_id, provider_id, observed_at, milli_c, source_unit, qc, accepted, rejection_reason) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing",
        [ins.rows[0]!.id, o.id, o.observedAt, o.milliC, o.sourceUnit, o.qc, o.accepted, o.rejection],
      );
    }
    if (prior) await c.query("update evidence_sets set superseded_by = $2 where id = $1", [prior.id, ins.rows[0]!.id]);
    return ins.rows[0]!.id;
  });
  if (set.evaluation.complete) await notifyCampaign(campaignId, "evidence_ready", `Evidence ready: ${set.evaluation.side === "yes" ? "the weather hit" : "the weather missed"}.`);
  return { set, id, version, changed: true };
}

export async function evidenceFile(id: string): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const r = await q1<{ raw_path: string }>("select raw_path from evidence_sets where id = $1", [id]);
  return r?.raw_path ?? null;
}

export { q };
