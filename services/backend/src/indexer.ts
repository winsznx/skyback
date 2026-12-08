import { PublicKey, type ConfirmedSignatureInfo, type VersionedTransactionResponse } from "@solana/web3.js";
import { sha256 } from "@noble/hashes/sha256";
import bs58 from "bs58";
import * as sb from "@skyback/core";
import { programId } from "./config.js";
import { connection } from "./chain.js";
import { q, q1 } from "./db.js";
import { notifyCampaign } from "./notify.js";

function log(event: string, detail: Record<string, unknown> = {}) {
  process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), component: "indexer", event, ...detail })}\n`);
}

const enc = new TextEncoder();
const evDisc = (name: string) => Buffer.from(sha256(enc.encode(`event:${name}`)).slice(0, 8)).toString("hex");
const EVENTS = {
  CheckoutCompleted: evDisc("CheckoutCompleted"),
  StandardCheckoutCompleted: evDisc("StandardCheckoutCompleted"),
  RefundPaid: evDisc("RefundPaid"),
  OrdinaryReturned: evDisc("OrdinaryReturned"),
  CampaignResolved: evDisc("CampaignResolved"),
  ProceedsClaimed: evDisc("ProceedsClaimed"),
  OutcomeAttested: evDisc("OutcomeAttested"),
  MarketCreated: evDisc("MarketCreated"),
  CampaignActivated: evDisc("CampaignActivated"),
  CampaignCreated: evDisc("CampaignCreated"),
};
const SWAP_DISC = Buffer.from([248, 198, 158, 145, 225, 117, 135, 200]).toString("hex");

interface ParsedEvent {
  name: keyof typeof EVENTS;
  data: Buffer;
}

export function parseEvents(logs: string[]): ParsedEvent[] {
  const out: ParsedEvent[] = [];
  const names = Object.entries(EVENTS);
  let depth = 0;
  const stack: string[] = [];
  for (const line of logs) {
    const inv = line.match(/^Program (\w+) invoke \[(\d+)\]$/);
    if (inv) {
      depth = Number(inv[2]);
      stack[depth] = inv[1]!;
      continue;
    }
    if (/^Program \w+ (success|failed)/.test(line)) {
      depth -= 1;
      continue;
    }
    const m = line.match(/^Program data: (.+)$/);
    if (!m || stack[depth] !== programId.toBase58()) continue;
    const buf = Buffer.from(m[1]!, "base64");
    const d = buf.subarray(0, 8).toString("hex");
    const hit = names.find(([, v]) => v === d);
    if (hit) out.push({ name: hit[0] as keyof typeof EVENTS, data: buf.subarray(8) });
  }
  return out;
}

const rd = (b: Buffer) => {
  let o = 0;
  return {
    pk: () => {
      const p = new PublicKey(b.subarray(o, o + 32));
      o += 32;
      return p.toBase58();
    },
    bytes: (n: number) => {
      const x = b.subarray(o, o + n);
      o += n;
      return x;
    },
    u64: () => {
      const v = b.readBigUInt64LE(o);
      o += 8;
      return v;
    },
    i64: () => {
      const v = b.readBigInt64LE(o);
      o += 8;
      return v;
    },
    u8: () => b[o++]!,
  };
};

/** pm-AMM swap inputs made inside this transaction (inner instructions). */
function swapInputs(t: VersionedTransactionResponse): bigint[] {
  const keys = t.transaction.message.getAccountKeys({ accountKeysFromLookups: t.meta?.loadedAddresses });
  const out: bigint[] = [];
  for (const group of t.meta?.innerInstructions ?? []) {
    for (const ix of group.instructions) {
      const prog = keys.get(ix.programIdIndex)?.toBase58();
      if (prog !== sb.PM_AMM_PROGRAM_ID.toBase58()) continue;
      const data = Buffer.from(bs58.decode(ix.data));
      if (data.subarray(0, 8).toString("hex") === SWAP_DISC && data[8] === 0) out.push(data.readBigUInt64LE(9));
    }
  }
  return out;
}

export async function indexTransaction(sig: string, info?: ConfirmedSignatureInfo): Promise<void> {
  // web3.js 1.x cannot decode transaction version 1 (Agave 4.5 CLI program
  // deploys use it). No Skyback client sends v1, so such transactions carry no
  // Skyback events and are skipped rather than stalling the cursor.
  const t = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }).catch((e: unknown) => {
    if (e instanceof Error && e.message.includes("Transaction version")) {
      log("skip_unsupported_version", { signature: sig });
      return null;
    }
    throw e;
  });
  if (!t || !t.meta) return;
  const blockTime = t.blockTime ? new Date(t.blockTime * 1000) : new Date();
  const ok = t.meta.err === null;
  const logs = t.meta.logMessages ?? [];
  await q(
    "insert into tx_attempts (cluster, purpose, signature, status, slot, compute_units, error_code, confirmed_at) values ('devnet', 'indexed', $1, $2, $3, $4, $5, $6) on conflict (cluster, signature) where signature is not null do update set status = excluded.status, slot = excluded.slot, compute_units = coalesce(tx_attempts.compute_units, excluded.compute_units), error_code = excluded.error_code",
    [sig, ok ? "confirmed" : "failed", t.slot, t.meta.computeUnitsConsumed ?? null, ok ? null : sb.parseSkybackError(t.meta.err, logs) ?? JSON.stringify(t.meta.err), blockTime],
  );
  if (!ok) return;
  const swaps = swapInputs(t);
  let swapIdx = 0;
  for (const ev of parseEvents(logs)) {
    const r = rd(ev.data);
    if (ev.name === "CheckoutCompleted") {
      const campaign = r.pk();
      const receipt = r.pk();
      const payer = r.pk();
      r.bytes(32);
      const paid = r.u64();
      const liability = r.u64();
      const shortfall = r.u64();
      const spend = r.u64();
      const shares = r.u64();
      const row = await q1<{ id: string; org_id: string | null }>("select id, org_id from campaigns where address = $1", [campaign]);
      await q(
        `insert into receipts (address, cluster, org_id, campaign_id, campaign_address, kind, payer, paid, eligible, liability, remaining_liability, shortfall, spend, shares_added, signature, slot, created_at)
         values ($1,'devnet',$2,$3,$4,'covered',$5,$6,$6,$7,$7,$8,$9,$10,$11,$12,$13)
         on conflict (cluster, address) do update set signature = excluded.signature, slot = excluded.slot`,
        [receipt, row?.org_id ?? null, row?.id ?? null, campaign, payer, paid.toString(), liability.toString(), shortfall.toString(), spend.toString(), shares.toString(), sig, t.slot, blockTime],
      );
      await movement(sig, `checkout:${receipt}`, campaign, receipt, "payment", paid, t.slot, blockTime, { payer });
      if (shortfall > 0n) {
        const input = swaps[swapIdx++] ?? null;
        const fee = input === null ? null : (input * 200n) / 10_000n;
        await movement(sig, `swap:${receipt}`, campaign, receipt, "swap", input ?? spend, t.slot, blockTime, {
          input: input?.toString() ?? null,
          spend: spend.toString(),
          shares: shares.toString(),
          feeDao: fee === null ? null : (fee / 2n).toString(),
          feeCampaign: fee === null ? null : (fee - fee / 2n).toString(),
        });
      }
      if (row) await notifyCampaign(row.id, "sale", `New sale: ${sb.formatAmount(paid)} mUSDC.`);
    } else if (ev.name === "StandardCheckoutCompleted") {
      const campaign = r.pk();
      const receipt = r.pk();
      const payer = r.pk();
      r.bytes(32);
      const paid = r.u64();
      const row = await q1<{ id: string; org_id: string | null }>("select id, org_id from campaigns where address = $1", [campaign]);
      await q(
        `insert into receipts (address, cluster, org_id, campaign_id, campaign_address, kind, payer, paid, eligible, liability, remaining_liability, shortfall, spend, shares_added, signature, slot, created_at)
         values ($1,'devnet',$2,$3,$4,'standard',$5,$6,0,0,0,0,0,0,$7,$8,$9) on conflict (cluster, address) do nothing`,
        [receipt, row?.org_id ?? null, row?.id ?? null, campaign, payer, paid.toString(), sig, t.slot, blockTime],
      );
      await movement(sig, `standard:${receipt}`, campaign, receipt, "payment", paid, t.slot, blockTime, { payer });
    } else if (ev.name === "RefundPaid") {
      const campaign = r.pk();
      const receipt = r.pk();
      const payer = r.pk();
      const amount = r.u64();
      await q("update receipts set refunded = true, conditional_paid = conditional_paid + $2, remaining_liability = 0, refund_signature = $3 where cluster = 'devnet' and address = $1 and refund_signature is distinct from $3", [receipt, amount.toString(), sig]);
      await q("insert into refunds (cluster, campaign_address, receipt_address, kind, recipient, amount, state, signature, paid_at) values ('devnet',$1,$2,'conditional',$3,$4,'confirmed',$5,$6) on conflict (cluster, receipt_address, kind, nonce) do nothing", [campaign, receipt, payer, amount.toString(), sig, blockTime]);
      await movement(sig, `refund:${receipt}`, campaign, receipt, "refund", amount, t.slot, blockTime, { payer });
    } else if (ev.name === "OrdinaryReturned") {
      const campaign = r.pk();
      const receipt = r.pk();
      const amount = r.u64();
      const reduction = r.u64();
      r.u64();
      const after = r.u64();
      await q("update receipts set ordinary_returned = ordinary_returned + $2, remaining_liability = $3 where cluster = 'devnet' and address = $1", [receipt, amount.toString(), after.toString()]);
      await movement(sig, `return:${receipt}:${t.slot}`, campaign, receipt, "return", amount, t.slot, blockTime, { reduction: reduction.toString() });
    } else if (ev.name === "ProceedsClaimed") {
      const campaign = r.pk();
      const amount = r.u64();
      await movement(sig, `claim:${campaign}`, campaign, null, "claim", amount, t.slot, blockTime, {});
      await q("update resolutions set claim_signature = $2, claimed_collateral = $3 where campaign_id = (select id from campaigns where address = $1)", [campaign, sig, amount.toString()]);
    } else if (ev.name === "CampaignResolved") {
      const campaign = r.pk();
      const side = r.u8();
      const by = r.u8();
      await q(
        `insert into resolutions (campaign_id, resolve_signature, resolved_by, resolved_at, state)
         select id, $2, $3, $4, 'resolved' from campaigns where address = $1
         on conflict (campaign_id) do update set resolve_signature = excluded.resolve_signature, resolved_by = excluded.resolved_by, resolved_at = excluded.resolved_at, state = 'resolved'`,
        [campaign, sig, by === 2 ? "default" : "attestation", blockTime],
      );
      await q("update campaigns set state = 'resolved', outcome = $2 where address = $1", [campaign, side === 1 ? "yes" : "no"]);
      const row = await q1<{ id: string }>("select id from campaigns where address = $1", [campaign]);
      if (row && side === 1) await notifyCampaign(row.id, "refund_due", "The weather hit. Refunds are due.");
    } else if (ev.name === "OutcomeAttested") {
      const campaign = r.pk();
      const side = r.u8();
      r.bytes(32);
      const challengeEnd = r.i64();
      await q(
        `insert into resolutions (campaign_id, attested_side, attest_signature, attested_at, challenge_end, state)
         select id, $2, $3, $4, to_timestamp($5), 'attested' from campaigns where address = $1
         on conflict (campaign_id) do update set attested_side = excluded.attested_side, attest_signature = excluded.attest_signature, attested_at = excluded.attested_at, challenge_end = excluded.challenge_end, state = 'attested'`,
        [campaign, side === 1 ? "yes" : "no", sig, blockTime, Number(challengeEnd)],
      );
    }
  }
  void info;
}

async function movement(sig: string, key: string, campaign: string, receipt: string | null, kind: string, amount: bigint, slot: number, at: Date, detail: Record<string, unknown>) {
  await q(
    "insert into position_movements (cluster, signature, movement_key, campaign_address, receipt_address, kind, amount, slot, block_time, detail) values ('devnet',$1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict do nothing",
    [sig, key, campaign, receipt, kind, amount.toString(), slot, at, detail],
  );
}

/** Walks program signatures newer than the cursor, oldest first. Restart-safe. */
export async function indexOnce(): Promise<number> {
  const cursor = await q1<{ last_signature: string | null }>("select last_signature from chain_cursors where cluster = 'devnet' and address = $1", [programId.toBase58()]);
  const sigs: ConfirmedSignatureInfo[] = [];
  let before: string | undefined;
  for (let page = 0; page < 10; page++) {
    const batch = await connection.getSignaturesForAddress(programId, { before, until: cursor?.last_signature ?? undefined, limit: 200 }, "confirmed");
    sigs.push(...batch);
    if (batch.length < 200) break;
    before = batch[batch.length - 1]!.signature;
  }
  sigs.reverse();
  for (const s of sigs) {
    await indexTransaction(s.signature, s);
    await q(
      "insert into chain_cursors (cluster, address, last_signature, last_slot, provider, updated_at) values ('devnet', $1, $2, $3, 'rpc', now()) on conflict (cluster, address) do update set last_signature = excluded.last_signature, last_slot = excluded.last_slot, updated_at = now()",
      [programId.toBase58(), s.signature, s.slot],
    );
  }
  return sigs.length;
}

/** Rebuilds the projection from the chain: clears the cursor and re-walks all history. */
export async function reindexAll(): Promise<number> {
  await q("delete from chain_cursors where cluster = 'devnet' and address = $1", [programId.toBase58()]);
  let total = 0;
  for (let i = 0; i < 50; i++) {
    const n = await indexOnce();
    total += n;
    if (n === 0) break;
  }
  return total;
}
