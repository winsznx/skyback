import { PublicKey } from "@solana/web3.js";
import * as sb from "@skyback/core";
import { collateralMint, programId } from "./config.js";
import { connection } from "./chain.js";
import { ApiFail } from "./http.js";

const NAMES: Record<string, string> = {
  ComputeBudget111111111111111111111111111111: "Compute budget",
  Ed25519SigVerify111111111111111111111111111: "Ed25519 verify (order intent)",
  ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL: "Create token account",
  TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: "Token transfer",
  "11111111111111111111111111111111": "System",
};

function ixName(program: string, data: Buffer): string {
  if (program === programId.toBase58()) {
    for (const n of ["checkout", "checkout_standard", "pay_refund", "claim_proceeds", "resolve", "resolve_default", "attest_outcome", "init_campaign", "create_market", "fund_treasury", "activate", "ordinary_return", "top_up_refunds", "close_sales", "pause", "resume", "reconcile_and_close", "withdraw_surplus"]) {
      if (Buffer.from(sb.ixDiscriminator(n)).equals(data.subarray(0, 8))) return `Skyback ${n}`;
    }
    return "Skyback";
  }
  if (program === sb.PM_AMM_PROGRAM_ID.toBase58()) return "PREDICT pm-AMM";
  return NAMES[program] ?? program;
}

export async function verifySignature(signature: string): Promise<sb.VerifyView> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(signature)) throw new ApiFail(400, "BAD_SIGNATURE", "That is not a transaction signature.");
  const t = await connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  if (!t || !t.meta) throw new ApiFail(404, "NOT_FOUND", "Transaction not found on this cluster.");
  const keys = t.transaction.message.getAccountKeys({ accountKeysFromLookups: t.meta.loadedAddresses });
  const compiled = t.transaction.message.compiledInstructions;
  const isSkyback = compiled.some((ix) => keys.get(ix.programIdIndex)?.equals(programId));
  if (!isSkyback) throw new ApiFail(404, "NOT_SKYBACK", "Not a Skyback transaction.");
  const logs = t.meta.logMessages ?? [];
  const usage = sb.computeByInstruction(logs, compiled.map((ix) => keys.get(ix.programIdIndex)!));
  const instructions = compiled.map((ix, i) => {
    const program = keys.get(ix.programIdIndex)!.toBase58();
    return { index: i, program, name: ixName(program, Buffer.from(ix.data)), units: usage[i]?.units ?? null };
  });
  const kind: sb.VerifyView["kind"] = instructions.some((i) => i.name === "Skyback checkout")
    ? "checkout"
    : instructions.some((i) => i.name === "Skyback checkout_standard")
      ? "checkout_standard"
      : instructions.some((i) => i.name === "Skyback pay_refund")
        ? "refund"
        : "other";

  const pre = new Map((t.meta.preTokenBalances ?? []).map((b) => [b.accountIndex, b]));
  const post = new Map((t.meta.postTokenBalances ?? []).map((b) => [b.accountIndex, b]));
  const idx = new Set([...pre.keys(), ...post.keys()]);
  const balances: sb.VerifyView["balances"] = [];
  const payer = keys.get(0)!.toBase58();
  let campaign: PublicKey | null = null;
  const sky = compiled.find((ix) => keys.get(ix.programIdIndex)?.equals(programId));
  if (sky && kind === "checkout") campaign = keys.get(sky.accountKeyIndexes[2]!) ?? null;
  if (sky && kind === "checkout_standard") campaign = keys.get(sky.accountKeyIndexes[2]!) ?? null;
  let addrs: sb.CampaignAddresses | null = null;
  let revenue: string | null = null;
  if (campaign) {
    const info = await connection.getAccountInfo(campaign, "confirmed");
    if (info) {
      const c = sb.decodeCampaign(info.data);
      addrs = sb.campaignAddresses(c.merchant, c.nonce, c.collateralMint);
      revenue = c.revenueAccount.toBase58();
    }
  }
  let customer: bigint | null = null;
  let shop: bigint | null = null;
  let cover: bigint | null = null;
  for (const i of idx) {
    const a = pre.get(i);
    const b = post.get(i);
    const before = BigInt(a?.uiTokenAmount.amount ?? "0");
    const after = BigInt(b?.uiTokenAmount.amount ?? "0");
    const account = keys.get(i)!.toBase58();
    const owner = b?.owner ?? a?.owner ?? null;
    const mint = b?.mint ?? a?.mint ?? "";
    let label = mint === collateralMint.toBase58() ? "mUSDC" : addrs && mint === addrs.yesMint.toBase58() ? "YES shares" : addrs && mint === addrs.noMint.toBase58() ? "NO shares" : "Other token";
    if (owner === payer && mint === collateralMint.toBase58()) {
      label = "Customer";
      customer = after - before;
    } else if (account === revenue) {
      label = "Shop revenue";
      shop = after - before;
    } else if (addrs && account === addrs.treasuryYes.toBase58()) {
      label = "Campaign cover";
      cover = after - before;
    } else if (addrs && account === addrs.treasuryCollateral.toBase58()) label = "Campaign treasury";
    else if (addrs && account === addrs.vault.toBase58()) label = "pm-AMM vault";
    else if (addrs && account === addrs.refundVault.toBase58()) label = "Refund vault";
    else if (owner === sb.PROTOCOL_DAO.toBase58()) label = "PREDICT DAO fee";
    balances.push({ account, owner, label, before: before.toString(), after: after.toString(), delta: (after - before).toString() });
  }
  const receiptsDelta = kind === "checkout" || kind === "checkout_standard" ? (t.meta.err ? 0 : 1) : 0;
  const ok = t.meta.err === null;
  const zero = (v: bigint | null) => (v === null ? "0" : v.toString());
  return {
    signature,
    cluster: "devnet",
    isSkyback,
    ok,
    error: ok ? null : sb.parseSkybackError(t.meta.err, logs) ?? JSON.stringify(t.meta.err),
    slot: t.slot,
    blockTime: t.blockTime ?? null,
    sizeBytes: t.transaction.message.serialize().length + 1 + 64 * t.transaction.signatures.length,
    computeUnits: t.meta.computeUnitsConsumed ?? null,
    instructions,
    balances,
    rails: {
      customer: customer?.toString() ?? null,
      shop: shop?.toString() ?? null,
      cover: cover?.toString() ?? null,
      receipts: receiptsDelta,
      deltas: { customer: zero(customer), shop: zero(shop), cover: zero(cover), receipts: receiptsDelta },
    },
    kind,
  };
}
