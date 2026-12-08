import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Connection, PublicKey } from "@solana/web3.js";
import { getAccount, getMint } from "@solana/spl-token";
import * as sb from "@skyback/core";
import { collateralMint, env, expectedGenesis } from "./config.js";

export const connection = new Connection(env.SOLANA_RPC_URL, { commitment: "confirmed" });
export const scanConnection = new Connection(env.SOLANA_SCAN_RPC_URL, { commitment: "confirmed" });
export const fallbackConnection = env.SOLANA_RPC_FALLBACK_URL ? new Connection(env.SOLANA_RPC_FALLBACK_URL, "confirmed") : null;

let enginePromise: Promise<sb.QuoteEngine> | null = null;
export function engine(): Promise<sb.QuoteEngine> {
  enginePromise ??= sb.QuoteEngine.load(readFileSync(resolve(import.meta.dirname, "../../../packages/core/wasm/skyback_quote.wasm")));
  return enginePromise;
}

/** Refuses to run against a cluster other than the configured one (mainnet guard). */
export async function assertCluster(): Promise<void> {
  if (!expectedGenesis) return;
  const g = await connection.getGenesisHash();
  if (g !== expectedGenesis) throw new Error(`RPC genesis ${g} is not devnet; refusing to start`);
  const mint = await connection.getAccountInfo(collateralMint);
  if (!mint) throw new Error("collateral mint not found on this cluster");
}

export async function clockUnix(): Promise<{ now: bigint; slot: number }> {
  const info = await connection.getAccountInfoAndContext(new PublicKey("SysvarC1ock11111111111111111111111111111111"), "confirmed");
  if (!info.value) throw new Error("clock unavailable");
  const d = info.value.data;
  return { now: new DataView(d.buffer, d.byteOffset).getBigInt64(32, true), slot: info.context.slot };
}

export async function tokenBalance(address: PublicKey): Promise<bigint | null> {
  try {
    return (await getAccount(connection, address, "confirmed")).amount;
  } catch (e) {
    const name = (e as { name?: string }).name ?? "";
    if (name === "TokenAccountNotFoundError") return 0n;
    return null;
  }
}

export interface CampaignChain {
  account: sb.CampaignAccount;
  addrs: sb.CampaignAddresses;
  market: sb.PmMarket | null;
  yesBalance: bigint | null;
  treasuryCollateral: bigint | null;
  refundVault: bigint | null;
  slot: number;
  now: bigint;
}

export async function readCampaignChain(address: PublicKey): Promise<CampaignChain | null> {
  const res = await connection.getAccountInfoAndContext(address, "confirmed");
  if (!res.value) return null;
  const account = sb.decodeCampaign(res.value.data);
  const addrs = sb.campaignAddresses(account.merchant, account.nonce, account.collateralMint);
  const [marketInfo, yes, tc, rv, clock] = await Promise.all([
    connection.getAccountInfo(addrs.market, "confirmed"),
    tokenBalance(addrs.treasuryYes),
    tokenBalance(addrs.treasuryCollateral),
    tokenBalance(addrs.refundVault),
    clockUnix(),
  ]);
  return {
    account,
    addrs,
    market: marketInfo ? sb.decodePmMarket(marketInfo.data) : null,
    yesBalance: yes,
    treasuryCollateral: tc,
    refundVault: rv,
    slot: res.context.slot,
    now: clock.now,
  };
}

export async function solvencyFor(addrs: sb.CampaignAddresses): Promise<sb.SolvencyInput | undefined> {
  try {
    const [y, n, v] = await Promise.all([
      getMint(connection, addrs.yesMint, "confirmed"),
      getMint(connection, addrs.noMint, "confirmed"),
      tokenBalance(addrs.vault),
    ]);
    if (v === null) return undefined;
    return { yesSupply: y.supply, noSupply: n.supply, vault: v };
  } catch {
    return undefined;
  }
}

/** Capacity at the campaign's cost ceiling and the room left for new sales. */
export async function coverView(c: CampaignChain): Promise<sb.CoverView> {
  const stamp = { slot: c.slot, readAt: Math.floor(Date.now() / 1000) };
  const liabilityOpen = c.account.liabilityOpen;
  let capacity: bigint | null = null;
  let price: bigint | null = null;
  if (c.market && c.market.lZero > 0n && !c.market.resolved && c.account.state === "active") {
    const e = await engine();
    e.setMarket(c.market, await solvencyFor(c.addrs));
    price = e.priceMicros(c.now);
    capacity = e.capacity(c.now, c.account.maxCostBps);
    const treasuryLimit = c.treasuryCollateral === null ? null : (c.treasuryCollateral * 10_000n) / BigInt(Math.max(1, c.account.maxCostBps));
    if (treasuryLimit !== null && treasuryLimit < capacity) capacity = treasuryLimit;
    const spendLeft = c.account.maxSpendTotal - c.account.spendTotal;
    const spendLimit = (spendLeft * 10_000n) / BigInt(Math.max(1, c.account.maxCostBps));
    if (spendLimit < capacity) capacity = spendLimit;
    const liabLeft = c.account.maxLiability - c.account.liabilityOpen;
    if (liabLeft < capacity) capacity = liabLeft;
    if (capacity < 0n) capacity = 0n;
  } else if (c.account.state !== "active") {
    capacity = 0n;
  }
  const total = capacity === null ? null : capacity + liabilityOpen;
  return {
    liabilityOpen: liabilityOpen.toString(),
    yesBalance: c.yesBalance === null ? (null as unknown as string) : c.yesBalance.toString(),
    capacity: capacity === null ? null : capacity.toString(),
    roomBps: capacity === null || total === null ? null : total === 0n ? 0 : Number((capacity * 10_000n) / total),
    priceMicros: price === null ? null : price.toString(),
    stamp,
  };
}

export async function fourNumbers(c: { campaign: PublicKey; revenueAccount: PublicKey; treasuryYes: PublicKey }, payer: PublicKey): Promise<sb.FourNumbers> {
  const [cust, shop, cover, info] = await Promise.all([
    tokenBalance(sb.ata(collateralMint, payer)),
    tokenBalance(c.revenueAccount),
    tokenBalance(c.treasuryYes),
    connection.getAccountInfo(c.campaign, "confirmed"),
  ]);
  return {
    customer: cust?.toString() ?? null,
    shop: shop?.toString() ?? null,
    cover: cover?.toString() ?? null,
    receipts: info ? Number(sb.decodeCampaign(info.data).receipts + sb.decodeCampaign(info.data).standardReceipts) : null,
  };
}
