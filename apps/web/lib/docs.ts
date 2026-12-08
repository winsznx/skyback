// Docs source. Every page is structured blocks so the same content renders to HTML at
// /docs and to plain Markdown at /llms-full.txt. scripts/check-llms.mjs fails the build
// if a page here is missing from llms-full.

export type Block =
  | { t: "p"; text: string }
  | { t: "h2"; text: string }
  | { t: "h3"; text: string }
  | { t: "list"; items: string[]; ordered?: boolean }
  | { t: "code"; lang: string; text: string }
  | { t: "table"; head: string[]; rows: string[][] }
  | { t: "measured" };

export interface DocPage {
  slug: string;
  title: string;
  summary: string;
  blocks: Block[];
}

const PROGRAM_ID = "EdTWA5e7CWoNJ7ZnrVeQJUjgbZTJZ9Z1DVynZEJGP1dW";
const PM_AMM = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";

const ERRORS: [string, string][] = [
  ["CoverNotAvailable", "Cover not available within the campaign's cost limit, or the treasury cannot pay for it."],
  ["SpendCapExceeded", "The swap would exceed the signed spend limit or the campaign's lifetime spend cap."],
  ["SalesClosed", "Sales for this promotion have closed (sales_close passed, or the campaign is past selling)."],
  ["IntentExpired", "The signed order intent is past its expiry."],
  ["IntentInvalid", "The Ed25519 instruction is missing, malformed, signed by another key, or over a different digest."],
  ["AlreadyPaid", "A receipt for this order already exists, or this refund was already paid."],
  ["CampaignPaused", "The merchant paused new sales."],
  ["WrongMarket", "The market account does not match the campaign (owner, authority, mints, vault, expiry)."],
  ["InvalidTimeLayout", "The time layout breaks a rule: gap, review window, grace or challenge window."],
  ["InvalidConfig", "A configuration value is out of range."],
  ["InvalidState", "The campaign is not in the state this instruction needs."],
  ["ZeroLiability", "The refund for this sale rounds to zero."],
  ["LiabilityCapExceeded", "The campaign's total open refunds would exceed its cap."],
  ["OrderCapExceeded", "This order's refund is over the per-order cap."],
  ["SeedWindowPassed", "Activation came more than 120 seconds after the market was created (PREDICT PR #11 guard)."],
  ["SeedPriceMismatch", "The opened price differs from the chosen seed price by more than 50 basis points."],
  ["NoLiquidity", "The pool has no liquidity."],
  ["TreasuryNotFunded", "The treasury holds no collateral."],
  ["TooEarly", "The time condition for this instruction has not been reached."],
  ["AttestationLocked", "The challenge window closed, or attest_by passed with no attestation."],
  ["NotAttested", "No attestation exists yet."],
  ["AlreadyAttested", "An attestation exists, so the default path is closed."],
  ["RefundNotDue", "No refund is due on this receipt."],
  ["RefundAwaitingFunds", "The refund vault holds less than this refund. It stays due until topped up."],
  ["RefundsOpen", "Refunds are still open, so the campaign cannot close."],
  ["NotClaimed", "Proceeds have not been claimed yet."],
  ["CapsCanOnlyTighten", "Caps can only go down, and never below what is already spent or owed."],
  ["ReturnExceedsPaid", "The return would pay out more than the customer paid."],
  ["WrongDestination", "The destination is not the original payer's associated token account."],
  ["MathOverflow", "Arithmetic overflow."],
  ["InvalidSide", "The side must be YES or NO."],
  ["WithdrawNotAllowed", "Withdrawal is allowed only before activation with no receipts, or after reconciliation."],
  ["AccountMismatch", "An account does not match what the campaign records."],
];

export const DOCS: DocPage[] = [
  {
    slug: "start",
    title: "Start in 5 minutes",
    summary: "Run a weather refund promotion from a merchant wallet on devnet.",
    blocks: [
      { t: "p", text: "Skyback lets a shop say \"free if it hits 35°C\" and refuses the sale unless the refund is covered in the same payment. This guide sets up a campaign on Solana devnet with test money." },
      { t: "list", ordered: true, items: [
        "Open /app and sign in with a devnet wallet. You sign a short message to prove you hold it; no transaction is sent.",
        "Choose New campaign. Step 1 Weather: pick an NWS station, the threshold and the observation window.",
        "Step 2 Refund: the price, the refund percent and the caps.",
        "Step 3 Cover and cost: the pool size and seed price. Read the cost curve before you continue.",
        "Step 4 Review: sign Create market and seed, then Fund cover and Start selling within 120 seconds.",
        "Share the checkout link or the Solana Pay QR from the campaign page.",
      ] },
      { t: "p", text: "Use the faucet button in the app for devnet SOL and mUSDC. mUSDC is PREDICT's devnet test collateral and has no value." },
      { t: "h2", text: "What you need" },
      { t: "list", items: ["A devnet wallet (Phantom or Solflare set to devnet), or the in-browser test wallet.", "About 0.1 devnet SOL for market rent and fees.", "mUSDC for the pool seed and the cover treasury."] },
    ],
  },
  {
    slug: "weather-rule",
    title: "Set the weather rule",
    summary: "One rule family: air temperature at an NWS station, any reading at or above (or at or below) a threshold.",
    blocks: [
      { t: "p", text: "The rule is exact: at least one accepted National Weather Service station observation in [start, end) reports air temperature at or above X °C (or at or below X °C). It is not a claim about the true continuous maximum, and forecasts are never used to settle." },
      { t: "h2", text: "Source" },
      { t: "code", lang: "http", text: "GET https://api.weather.gov/stations/{stationId}/observations?start=...&end=...&limit=500\nUser-Agent: skyback/0.1 (contact)" },
      { t: "p", text: "Temperatures arrive as {unitCode: wmoUnit:degC, value, qualityControl} at 0.1 degree steps. Skyback converts to integer milli-degrees, rounding half away from zero." },
      { t: "h2", text: "What counts" },
      { t: "list", items: [
        "Accepted quality flags: V, S, C, Z, G. Other flags and null values are rejected with a reason.",
        "Duplicate timestamps with different values are both rejected and flagged for review.",
        "Completeness: the first and last accepted readings are within the maximum gap (default 90 minutes) of the window edges, no interior gap is longer, and at least the minimum count is accepted.",
        "The same completeness rule applies to YES and NO. Missing data is never NO.",
      ] },
      { t: "h2", text: "Time layout" },
      { t: "code", lang: "text", text: "sales_open <= sales_close <= obs_start - min_gap   (min_gap >= 1 hour, default 6)\nobs_start < obs_end\nend_ts    = obs_end + review_window                 (review >= 1 hour, default 6)\nattest_by = end_ts + attest_grace                   (default 72 hours)" },
      { t: "p", text: "Sales stop at sales_close inside the Skyback program. The market ends after the weather and the review window, so it cannot resolve before the weather happens." },
    ],
  },
  {
    slug: "cost-and-cover",
    title: "Cost and cover",
    summary: "How the cover is bought, what it costs, and why the cost rises as the day gets closer.",
    blocks: [
      { t: "p", text: "Each refund is covered by YES tokens in PREDICT's pm-AMM market. A YES token redeems exactly 1 unit of collateral if the rule is met. The campaign holds at least as many YES tokens as the refunds it owes." },
      { t: "h2", text: "Buy only what is missing" },
      { t: "code", lang: "text", text: "L        = floor(eligible * refund_bps / 10_000)\nrequired = liability_open + L\nshortfall = max(0, required - YES held by the treasury)" },
      { t: "p", text: "If the shortfall is zero (earlier returns left surplus), the sale buys nothing and costs nothing in cover. Otherwise the program swaps collateral for YES in the same transaction and re-reads the balance afterwards." },
      { t: "h2", text: "The fee" },
      { t: "p", text: "pm-AMM charges 2% on the collateral input. Half goes to PREDICT's DAO. The other half goes to the market creator, which is the campaign itself, because the campaign authority is both the market authority and the swapper. So the treasury cost is amount_in - (fee - floor(fee / 2)), about 1%." },
      { t: "h2", text: "Depth falls with time" },
      { t: "p", text: "Liquidity is L_eff = L_0 * sqrt(T - t). The same refund costs more as the market ages. The merchant sees this curve before starting: cost per 1.00 refunded and capacity over the sales window, from the same quote engine the checkout uses." },
      { t: "h2", text: "The quote engine" },
      { t: "p", text: "crates/skyback-quote vendors PREDICT's pm_math.rs and lut.rs (MIT, MattDgn) at commit d5b407b, so a quote runs the same instructions as the program, including PREDICT's own float interpolation inside its lookup table. It compiles to WebAssembly for this site and the server. The smallest input whose output covers the shortfall is found by integer bisection; 2 base units are added as padding; min_output is the shortfall exactly." },
      { t: "h2", text: "Who provides the liquidity" },
      { t: "p", text: "In the public demo the builder's test wallet funds the pool with mUSDC from PREDICT's faucet. A shop that funds its own cover keeps part of the risk. Real risk transfer needs an independent liquidity provider. The LP loses if the weather event happens, earns no swap fees, may recover residual tokens and collateral after resolution, and nothing is promised. Skyback adds no LP yield." },
      { t: "measured" },
    ],
  },
  {
    slug: "checkout",
    title: "The checkout",
    summary: "Hosted link, embeddable widget and Solana Pay QR. One transaction: pay, cover, receipt.",
    blocks: [
      { t: "p", text: "Every protected sale is one Solana transaction with three instructions: a compute budget, an Ed25519 verification of the order issuer's signature over a 32 byte digest, and Skyback's checkout. Any failure reverts the payment, the cover and the receipt together. The customer pays only the network fee." },
      { t: "h2", text: "Hosted link" },
      { t: "p", text: "Each campaign has checkout links at /c/{id}. The price is fixed on the server; the client never chooses an amount." },
      { t: "h2", text: "Embeddable widget" },
      { t: "code", lang: "html", text: "<div data-skyback-checkout=\"LINK_ID\"></div>\n<script src=\"https://SKYBACK_HOST/widget.js\" async></script>" },
      { t: "p", text: "The script renders a pay button inside the div and opens the hosted checkout in a sheet. Replace SKYBACK_HOST with this site's host." },
      { t: "h2", text: "Solana Pay" },
      { t: "p", text: "The transaction request endpoint is /api/pay/{reference}. GET returns {label, icon}. POST {account} returns {transaction, message} for that exact payer. The QR encodes solana:<url-encoded endpoint>. Only wallets tested with this flow are listed as supported." },
      { t: "h2", text: "The signed order" },
      { t: "code", lang: "text", text: "digest = sha256(\"skyback/order/2026-12\" || program_id || campaign || order_hash || payer\n                || paid_u64 || eligible_u64 || terms_hash || expiry_i64\n                || issuer_generation_u32 || max_spend_u64)          (little endian)" },
      { t: "p", text: "The program recomputes the digest from its arguments and requires the instruction before it to be an Ed25519 verification of that digest by the campaign's issuer key, with every offset inside that instruction. The customer cannot change the payer, the amounts, the terms or the spend limit." },
      { t: "h2", text: "Without the promise" },
      { t: "p", text: "A customer may choose an ordinary purchase explicitly. It uses checkout_standard: its own receipt, no cover, no refund. It is never used as a silent substitute when cover is unavailable." },
    ],
  },
  {
    slug: "notifications",
    title: "Notifications",
    summary: "Telegram and email: a sale, cover running low, evidence ready, a refund due.",
    blocks: [
      { t: "p", text: "Merchants can receive four events by Telegram and email. Each is one line with the campaign headline and a link. No marketing content." },
      { t: "table", head: ["Event", "When"], rows: [["A sale", "A checkout confirms on chain."], ["Cover running low", "Room for new sales drops under 20%."], ["Evidence ready", "The observation window closed and the evidence set is built."], ["A refund due", "The campaign resolved YES and receipts have refunds due."]] },
      { t: "p", text: "Set the Telegram chat id and the email address in Settings. Email needs the deployment's mail key; when it is not configured the setting says so." },
    ],
  },
  {
    slug: "resolution",
    title: "Resolution and the unresolved remedy",
    summary: "Attestation, a challenge window, then anyone can resolve. If nobody attests, it resolves YES.",
    blocks: [
      { t: "list", ordered: true, items: [
        "After end_ts the attestor submits attest_outcome(evidence_hash, side).",
        "A challenge window opens (default 2 hours, fixed at creation). Inside it the attestor can replace the attestation if NWS corrects data.",
        "After the window anyone calls resolve. Skyback calls pm-AMM's resolve_market with the attested side, signed by the campaign authority PDA.",
      ] },
      { t: "p", text: "Nothing can resolve a market earlier. The program refuses resolve before end_ts, and pm-AMM refuses it too." },
      { t: "h2", text: "If nobody attests" },
      { t: "p", text: "Binary pm-AMM markets have no void path. So the remedy is in the terms before the first sale: if no attestation exists at attest_by, anyone can call resolve_default and the market resolves YES. Customers get their refunds. The cost of that choice falls on the liquidity provider." },
      { t: "h2", text: "Trust" },
      { t: "p", text: "The attestor is a trusted input and is disclosed as one. It cannot spend and cannot resolve by itself. Anyone can recompute the rule from the public evidence file: it lists every raw page with its SHA-256, the normalized readings, and the evaluation." },
    ],
  },
  {
    slug: "refunds",
    title: "Refunds",
    summary: "Claim, then pay each receipt once, only to the wallet that paid.",
    blocks: [
      { t: "p", text: "After a YES resolution, claim_proceeds redeems the treasury's YES through pm-AMM's claim_winnings, measures the new collateral and moves exactly that amount to the refund vault." },
      { t: "p", text: "pay_refund(receipt) pays the receipt's remaining refund to the original payer's associated token account. Anyone may call it; the program fixes the amount and destination. Each receipt is paid at most once." },
      { t: "p", text: "If the vault holds less than a refund, the call fails with RefundAwaitingFunds and the refund stays due. Anyone can top up with top_up_refunds. Ordinary returns before resolution lower the refund by the formula floor(remaining_eligible * refund_bps / 10_000)." },
    ],
  },
  {
    slug: "verify-a-transaction",
    title: "Verify a transaction",
    summary: "Open any devnet signature at /v/{signature}.",
    blocks: [
      { t: "p", text: "The verify page reads the transaction from devnet and shows the four rails (customer pays, shop receives, cover bought, receipt written), the balance changes before and after, the instruction list, the serialized size and compute units." },
      { t: "p", text: "A failed checkout shows the same accounts with no balance change, and its error code. Fork results are not opened here; they live in proof/fork-run.json and are labelled as fork results." },
    ],
  },
  {
    slug: "stats",
    title: "Stats definitions",
    summary: "How /stats counts real use from chain data.",
    blocks: [
      { t: "table", head: ["Number", "Definition"], rows: [
        ["Checkouts", "Confirmed checkout transactions that created a receipt."],
        ["Customer wallets", "Distinct payers on those receipts."],
        ["External wallets", "Payers whose funding did not come from a builder wallet and who are not on the internal list."],
        ["Swaps", "pm-AMM swaps made by campaign authorities."],
        ["Volume", "Sum of swap inputs, gross before fee, in mUSDC."],
        ["Fees", "The DAO's share and the share the campaign keeps, separately."],
        ["Campaigns and markets", "Created and active, from program accounts."],
        ["Refunds paid", "Count and amount, from receipts and refund transfers."],
      ] },
      { t: "p", text: "Unique wallets are not unique people. Burner wallets are free, so counts can be inflated. The builder's wallets are listed and counted as internal. These are devnet numbers; the fork run is never counted." },
    ],
  },
  {
    slug: "program-reference",
    title: "Program reference",
    summary: "Accounts, seeds, instructions and error codes of the skyback program.",
    blocks: [
      { t: "p", text: `Program id ${PROGRAM_ID} on devnet. It calls PREDICT's pm-AMM ${PM_AMM} by CPI with hand-built instructions (account order from idl/pm_amm.json at d5b407b), because the SDK cannot take a PDA signer.` },
      { t: "h2", text: "Accounts" },
      { t: "table", head: ["Account", "Seeds", "Holds"], rows: [
        ["Campaign", "[\"campaign\", merchant, nonce_u128_le]", "Terms hash, keys, market, mints, time layout, caps, counters, state."],
        ["CampaignAuthority", "[\"auth\", campaign]", "System PDA with no data. pm-AMM market authority and swapper; owns the treasury collateral, YES and NO accounts."],
        ["RefundAuthority", "[\"refund\", campaign]", "System PDA that owns the refund vault."],
        ["Receipt", "[\"receipt\", campaign, order_hash]", "Payer, paid, eligible, refund, remaining, spend, shares added. Created once; replay fails."],
        ["ReturnRecord", "[\"return\", receipt, nonce_u128_le]", "One ordinary return."],
        ["ResolutionRecord", "[\"resolution\", campaign]", "Evidence hash, attested side, challenge end, final side, how it resolved."],
      ] },
      { t: "h2", text: "Instructions" },
      { t: "table", head: ["Instruction", "Signer", "Does"], rows: [
        ["init_campaign", "merchant", "Creates the campaign and checks the time layout and caps."],
        ["create_market", "merchant", "CPI initialize_market with the campaign PDA as authority and payer; creates treasury and refund vault accounts."],
        ["deposit_liquidity (pm-AMM)", "funder", "Top level, same transaction as create_market. The LP position belongs to the funder."],
        ["fund_treasury / top_up_refunds", "any funder", "Collateral into the treasury or the refund vault."],
        ["activate", "merchant", "Checks the market, liquidity, funding, the 120 second seed window and the opened price."],
        ["pause / resume", "merchant", "Stops or restarts new sales."],
        ["set_issuer / set_attestor / set_caps", "merchant", "Rotates keys (issuer bumps the generation) or tightens caps."],
        ["close_sales", "anyone", "After sales_close."],
        ["checkout", "customer", "Pay, buy the shortfall by CPI swap, re-read balances, write the receipt."],
        ["checkout_standard", "customer", "Ordinary purchase with its own receipt, no cover."],
        ["ordinary_return", "merchant", "Return to the original payer once per nonce; lowers the refund."],
        ["attest_outcome", "attestor", "After end_ts; starts or replaces within the challenge window."],
        ["resolve / resolve_default", "anyone", "CPI resolve_market signed by the PDA."],
        ["claim_proceeds", "anyone", "CPI claim_winnings; moves only the new collateral to the refund vault."],
        ["pay_refund", "anyone", "Pays one receipt's refund to the original payer, once."],
        ["reconcile_and_close / withdraw_surplus", "merchant", "Close with no open refunds; withdraw surplus to the revenue account."],
      ] },
      { t: "h2", text: "Error codes" },
      { t: "table", head: ["Code", "Name", "Meaning"], rows: ERRORS.map(([n, m], i) => [String(6000 + i), n, m]) },
      { t: "h2", text: "Terms hash" },
      { t: "p", text: "Terms are a fixed list of string fields (skyback/terms/v1). The hash is SHA-256 over, for each field in order: the key as a u16 length then UTF-8 bytes, and the NFC-normalized value as a u32 length then UTF-8 bytes. The on-chain campaign stores the hash; the full terms are public on the campaign page." },
    ],
  },
  {
    slug: "api",
    title: "API reference",
    summary: "The public and merchant endpoints under /api. Version in the Skyback-Version header.",
    blocks: [
      { t: "p", text: "JSON over HTTPS. Money is a decimal string of base units (6 decimals). Errors are {error: {code, message, requestId, retryable}}. Write endpoints accept Idempotency-Key." },
      { t: "table", head: ["Method and route", "Purpose"], rows: [
        ["GET /api/public/home", "Live, rollback and finished demo campaigns."],
        ["GET /api/public/checkout/:link", "Public terms and the fixed offer for a link."],
        ["POST /api/public/checkout/:link/session", "Bind a payer and mode; returns order, session token and quote."],
        ["POST /api/public/orders/:id/transaction", "The exact unsigned transaction for that payer."],
        ["POST /api/public/orders/:id/submit", "Broadcast the signed transaction; status follows from the chain."],
        ["GET /api/public/orders/:id/status", "Chain-verified order status and the four numbers."],
        ["GET|POST /api/pay/:reference", "Solana Pay transaction request."],
        ["GET /api/public/receipts/:token", "A receipt and its refund state."],
        ["POST /api/public/receipts/:token/refund", "Trigger the exact refund to the original payer."],
        ["GET /api/public/verify/:signature", "Decoded devnet transaction."],
        ["GET /api/public/stats, /stats.csv", "Real use counts from chain data."],
        ["POST /api/public/stats/recompute", "Rebuild the counts from the program's accounts."],
        ["POST /api/auth/wallet/challenge, /verify", "Merchant sign-in by wallet signature."],
        ["GET|POST /api/campaigns", "Merchant campaigns."],
        ["POST /api/campaigns/:id/plan", "An unsigned transaction for a merchant action."],
        ["GET /api/reports/reconciliation", "CSV or JSON reconciliation export."],
      ] },
    ],
  },
  {
    slug: "limits",
    title: "Limits",
    summary: "What Skyback does not do or guarantee today.",
    blocks: [
      { t: "list", items: [
        "Devnet and fork only. Test money has no value. No mainnet transaction was sent.",
        "Not insurance. The refund is the shop's promise. Skyback buys cover for it. Payouts depend on the weather rule, the cover and the market.",
        "The demo pool is funded by the builder, so the demo does not show independent risk transfer.",
        "One weather family: air temperature at an NWS station.",
        "The attestor is a trusted input.",
        "PREDICT's program has a single upgrade key and no third-party audit at its last release. Skyback's upgrade key is held by its builder; an upgrade could change the rules.",
        "Real USDC has a freeze authority.",
        "Other traders can trade the market during the weather.",
        "Liquidity falls as the market ages and capacity can run out.",
        "PREDICT issue #12 (later deposits over 1.4M compute units) and PR #11 (accrual clock on first deposit) are open and shape the design: create and seed land within 120 seconds and no liquidity is added later.",
        "No wallet is listed as supported unless it was tested; v0 support inside Solana Pay is tested per wallet.",
        "Nothing here has had a security audit or a legal review.",
      ] },
    ],
  },
];

export function docBySlug(slug: string): DocPage | undefined {
  return DOCS.find((d) => d.slug === slug);
}

export function toMarkdown(page: DocPage, measured?: string): string {
  const out: string[] = [`# ${page.title}`, "", page.summary, ""];
  for (const b of page.blocks) {
    if (b.t === "p") out.push(b.text, "");
    else if (b.t === "h2") out.push(`## ${b.text}`, "");
    else if (b.t === "h3") out.push(`### ${b.text}`, "");
    else if (b.t === "list") out.push(...b.items.map((it, i) => (b.ordered ? `${i + 1}. ${it}` : `- ${it}`)), "");
    else if (b.t === "code") out.push("```" + b.lang, b.text, "```", "");
    else if (b.t === "table") out.push(`| ${b.head.join(" | ")} |`, `|${b.head.map(() => "---").join("|")}|`, ...b.rows.map((r) => `| ${r.map((c) => c.replace(/\|/g, "\\|")).join(" | ")} |`), "");
    else if (b.t === "measured") out.push(measured ?? "Measured numbers: not run.", "");
  }
  return out.join("\n");
}
