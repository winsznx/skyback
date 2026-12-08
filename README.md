# Skyback

Skyback lets a shop say "free if it hits 26°C" and refuses the sale unless the
refund is covered in the same payment. It puts a prediction market inside a
checkout people already understand: the user is a shop and its customers, not a
trader.

**Devnet and fork only.** All demo payments use test mUSDC with no monetary
value. Not insurance. The refund is the shop's promise. Skyback is built on
PREDICT's pm-AMM, which is PREDICT's work.

**Links:** [live site](https://skyback.vercel.app) · [try the checkout](https://skyback.vercel.app/try) · demo video: <!-- video:pitch -->[pitch](https://youtu.be/sqWzV8ha8gU)<!-- /video:pitch --> · technical video: <!-- video:tech -->[technical](https://youtu.be/3fkeUY_66Y8)<!-- /video:tech --> · [docs](https://skyback.vercel.app/docs) · [stats](https://skyback.vercel.app/stats) · [status](https://skyback.vercel.app/status)

## One payment, one cover, one receipt

At checkout the customer signs one transaction with three instructions: a
compute budget, an Ed25519 check of the shop's signed order, and
`skyback.checkout`. Inside `checkout` the customer pays the shop, the campaign
buys only the YES it is missing from PREDICT's pm-AMM (the campaign PDA signs
the swap), the program re-reads the balances and refuses unless the refund is
covered, and a receipt account is written. If any step fails, nothing moves.

<!-- hero:start -->
Hero transaction on devnet: [RupLDCPm…](https://explorer.solana.com/tx/RupLDCPm8o92bV57DpjyySYypY4RiDZguCL1jSzGZt9n2GXbqFdoJay4cmzkPMMngwssHBnyobgCmpaMGo2EAhS?cluster=devnet). Customer `-40.00` mUSDC, shop `+40.00`, campaign cover `+40.001221` YES, receipts `+1`, one signature, 1,064 bytes, 671,978 compute units.
<!-- hero:end -->

## Measured

<!-- proof:table:start -->
| Measured item | Devnet (public) | Fork of mainnet |
|---|---|---|
| Checkout transaction: instructions | 3 | 3 |
| Checkout transaction: serialized size, legacy / v0 | 1064 B / not run | 1064 B / not run |
| Compute units: total | 671,978 | 684,988 |
| Compute units: per instruction | budget native, ed25519 native, skyback.checkout 671828 | budget native, ed25519 native, skyback.checkout 684838 |
| Signatures on the checkout | 1 (customer) | 1 (customer) |
| Customer paid, shop received, cover bought, receipt written, in one signature | [RupLDCPm…](https://explorer.solana.com/tx/RupLDCPm8o92bV57DpjyySYypY4RiDZguCL1jSzGZt9n2GXbqFdoJay4cmzkPMMngwssHBnyobgCmpaMGo2EAhS?cluster=devnet) | `3rve78Q5WAHm…` in `proof/fork-run.json` |
| Forced rollback: same four numbers, none moved | [2ivUiv8W…](https://explorer.solana.com/tx/2ivUiv8WyWr5fctEkoDRxEYscj9hVuyioswPZ4b9k9Ptn84mAFLMv3oyVW4THjZnAwB4PDXV6eDUnywec1eh2z8m?cluster=devnet) `CoverNotAvailable`, unchanged: true | `49e22riwGAgU…` in `proof/fork-run.json` `CoverNotAvailable`, unchanged: true |
| Shortfall case: a sale that cost nothing in cover | [28k7SLwB…](https://explorer.solana.com/tx/28k7SLwBnuGVMTyEgGKHjX1JA4LzY2W5VPM9PZrZsCGK2Vnjn2iNBkUEET56nRxf7QCpanUszgTiFf13E7Y8qHeW?cluster=devnet) | `FQHxiUx3nx1G…` in `proof/fork-run.json` |
| Resolve, claim, refund | see /stats and finished campaigns (live NWS windows, keeper) | signatures in `proof/fork-run.json` (Historical replay, not a live campaign) |
| Quote engine equals program output exactly | not run | 120 of 120 compared states exact, 100 not compared (max diff 0, fork of devnet) |
| PREDICT program build hash against the deployed hash | match: `cd12a8a7ec8a5b4e…` from `d5b407b` (Agave 3.0.14 cargo-build-sbf, platform-tools v1.52) | match (same bytes on mainnet) |

Fork results come from a Surfpool fork of mainnet. No mainnet transaction was sent.
<!-- proof:table:end -->

## Observed and not observed

| Observed | Not observed |
|---|---|
| One payment, one cover and one receipt commit together on a Surfpool fork of mainnet and a fork of devnet (`proof/fork-run.json`, `proof/fork-devnet-run.json`) | Anything on mainnet. No mainnet transaction was sent. |
| The forced failure (`CoverNotAvailable`) leaves the customer, shop, cover and receipt numbers unchanged | A mainnet failure under real congestion |
| A refund is paid only to the payer's token account, once; a second call fails `AlreadyPaid` | A second independent liquidity provider |
| A replayed order fails `AlreadyPaid`; a tampered amount fails `IntentInvalid`; resolve before the end or inside the challenge window fails `TooEarly`; a refund on a NO campaign fails `RefundNotDue` | An NWS outage and the default (YES) resolution on devnet |
| The quote engine equals the program's swap output on every compared state (see table) | Wallet compatibility for Phantom, Solflare or any wallet over Solana Pay; no wallet has been tested on a device |
| PREDICT's deployed program bytes rebuild exactly from public source `d5b407b` | v0 transactions and address lookup tables (the checkout fits legacy at 1,064 bytes) |
| Compute units and size as measured | Live NWS resolution on devnet (pending the first short-window campaign) |

## What the shop pays, and why the price is not made up

The market's opening price comes from the station's own history, not from a
number someone types. For the demo station (Phoenix Sky Harbor, NCEI GHCN-Daily
`USW00023183`) Skyback reads 15 years of daily highs and counts the days within
7 calendar days of the window's date that met the rule. At 26°C in mid
December that is roughly 1 day in 12, so the demo market opens at about 7%, and
covering a 40.00 refund costs about 3 at checkout: costs like a small discount,
sells like free. The landing page and the New campaign wizard show the live
figure ("N of M days like this", the suggested seed price, cost per 100 sold),
and the merchant gets a warning if they seed far from history. Stations without
an NCEI mapping say so and ask the merchant to set the price.

**Who takes the other side.** Today the shop or the builder funds the market,
so the shop keeps the risk. The next step is one underwriting pool per weather
station, where outside depositors earn the premiums across many shops. It does
not exist yet.

**How Skyback makes money.** A fee on each covered sale, shown in the cost
preview. Not charged on devnet; no program change has been made for it.

**Who it is for.** Shops already sell weather promotions and insure them:
Tokio Marine HCC [writes prize indemnity cover](https://www.tmhcc.com/en-us/news-and-articles/thought-leadership/how-retailers-can-use-prize-indemnity-insurance-for-weather-promotions-to-drive-sales)
for retailer weather promotions. First users: online shops and event sellers
that can take USDC. Skyback does air temperature only today, so it does not
cover snow or rain promotions.

## How it works

1. A shop publishes a weather rule (air temperature at an NWS station, at or above or at or below a threshold, in a window), a refund percent and caps.
2. The campaign PDA creates a PREDICT binary market as its authority; a funder seeds it within 120 seconds (PREDICT PR #11), and the shop funds the cover treasury.
3. Each checkout pays the shop and buys only the shortfall `max(0, open refunds + this refund - YES held)` in the same transaction.
4. After the market ends (weather window plus a review window), the attestor posts the evidence hash and side; after a challenge window anyone can resolve. With no attestation by `attest_by`, anyone can resolve YES.
5. On YES the program claims the market proceeds into a refund vault and pays each receipt's refund to its payer, once.

```
Campaign  ["campaign", merchant, nonce]      terms hash, caps, time layout, counters
  └ CampaignAuthority ["auth", campaign]     pm-AMM market authority and swapper; owns treasury USDC/YES/NO
  └ RefundVaultAuthority ["refund", campaign] owns the refund vault
  └ Receipt ["receipt", campaign, order_hash] one per order; a second checkout of the same order fails
  └ ResolutionRecord ["resolution", campaign] evidence hash, attested side, challenge end, final side

sales_open ≤ sales_close ≤ obs_start − 1h (default 6h)
obs_start < obs_end;  end_ts = obs_end + review (≥1h);  attest_by = end_ts + grace
```

## Try it in 60 seconds

Open [skyback.vercel.app](https://skyback.vercel.app). The browser creates a
devnet test wallet and asks PREDICT's faucet for test mUSDC. Tap **Pay 40.00
mUSDC**, watch the proof panel, then **Show me it fail** on [/try](https://skyback.vercel.app/try).
**Count real use** opens [/stats](https://skyback.vercel.app/stats).

## Run it

Prerequisites: Node 22+, pnpm 10, Rust 1.95 (to install `cargo-build-sbf` 4.6.0), Agave CLI 4.5 (deploys), Surfpool 1.5+, Postgres 16. Agave 3.0.14 with platform-tools v1.52 is only needed to reproduce PREDICT's build hash.

```bash
corepack enable && pnpm install --frozen-lockfile
cp .env.example .env              # fill keys with: node scripts/gen-keys.mjs
pnpm quote:wasm                   # builds crates/skyback-quote to WebAssembly
pnpm program:build                # builds programs/skyback
pnpm fork:start                   # Surfpool fork of mainnet on :8999 (separate terminal)
bash scripts/deploy-program.sh http://127.0.0.1:8999
pnpm fork:run                     # full lifecycle on the fork; writes proof/fork-run.json
pnpm --filter @skyback/proof golden -- --samples 220 --mainnet
pnpm proof:table                  # prints the measured table from proof/*.json
pnpm --filter @skyback/proof devnet:fund   # SOL + faucet mUSDC for the builder wallets
pnpm devnet:run                   # checkout phase against devnet with the keys in .env
```

Backend locally: `pnpm --filter @skyback/backend migrate` then `pnpm --filter @skyback/backend dev`. Web: `pnpm dev`.

## Real use so far

Counted only from chain data on [/stats](https://skyback.vercel.app/stats) (JSON and CSV there). Unique wallets are not unique people, burner wallets are free, and the builder's wallets are listed and counted as internal. These are devnet numbers; the fork run is never counted.

## Limits

Devnet and fork only. Test money has no value. Not insurance. The pool is funded by the builder in the demo, so the demo does not show independent risk transfer. One weather family (air temperature at an NWS station). The attestor is a trusted input. PREDICT has a single upgrade key and no third-party audit at its last release, and Skyback's upgrade key is held by its builder. Real USDC has a freeze authority. Other traders can trade the market during the weather. Liquidity falls as the market ages and capacity can run out. PREDICT [PR #11](https://github.com/sparkfun-labs/pm-amm/pull/11) (accrual clock on first deposit) and [issue #12](https://github.com/sparkfun-labs/pm-amm/issues/12) (later deposits over 1.4M CU) were open on 5 December 2026 and shape the design: create and seed land within 120 seconds, and Skyback adds no liquidity after creation. No wallet is listed as supported unless it was tested. Email sign-in with a Privy embedded Solana wallet was tested on the live site on 8 Dec 2026; Google sign-in and paying from the embedded wallet have not been tested yet. Nothing here has had a security audit or a legal review.

## Skyback program build

Devnet runs SIMD-500, which refuses new SBPF v0 to v2 deployments, so the program is built as SBPFv3 with `cargo-build-sbf` 4.6.0 and platform-tools v1.56 (`scripts/build-program.sh`). The devnet program and the fork run use the same bytes: 674,728 bytes, SHA-256 `e6b09041fd1b43ca1f752e7177b68a64a02c138421169d1b35888ffca868d504`.

## PREDICT program pinning

The deployed pm-AMM bytes (devnet and mainnet are identical) are reproduced from
`sparkfun-labs/pm-amm` commit `d5b407b6dbb83272e7dcd5b767270d5fd64786f1` with
Agave 3.0.14 `cargo-build-sbf --tools-version v1.52`: 1,513,032 bytes, SHA-256
`cd12a8a7ec8a5b4e4654a17464b730086a31c864d5901ae5be43d63bb0b3a457`
(`proof/build-hashes.json`). Built from `d5b407b`.

## What was built during the hackathon, and what is not ours

Built here: the Skyback program (`programs/skyback`), the quote crate that wraps PREDICT's math for WebAssembly (`crates/skyback-quote`), the checkout and merchant app (`apps/web`), the backend (API, indexer, evidence, resolution, claims, refunds, keeper: `services/backend`), the docs site, and the proof scripts (`proof/`).

Not ours, credited: the pm-AMM program and IDL (PREDICT, sparkfun-labs); the pm-AMM math in `crates/skyback-quote/src/vendor` (MIT, copyright MattDgn, vendored unchanged from `d5b407b` except an error shim; it includes PREDICT's own f64 LUT interpolation, which is why the quote equals the program bit for bit); PREDICT's burner wallet pattern and faucet; Metaplex token metadata; Anchor; SPL Token; Next.js; Surfpool.

## How it meets the hackathon

| Judging question | Answer and proof |
|---|---|
| A real user and a real problem | Shops already run weather refund promotions (SCA weather rebates, WeatherPromise on Vrbo, PlayAbly with Forme). Skyback has no merchant interviews or signed customers yet. |
| A working end to end demo | Live devnet app; full lifecycle with forced failure proven on forks (proof files). |
| A reason it belongs on Solana | One transaction carries the payment, the cover purchase and the receipt and reverts as a whole; the program is the market authority and signs by PDA. |
| Quality of execution | Quote engine equal to the program, measured size and compute units, shortfall-only buying, a market that outlasts the weather, forced rollback shown, reproduced upstream build. |

## Credits and license

MIT for original code (see `LICENSE`). The vendored pm-AMM math keeps its MIT license and copyright (`crates/skyback-quote/LICENSE-pm-amm`). Security reports: see `SECURITY.md`.
