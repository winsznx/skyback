//! Skyback quote engine.
//!
//! The curve math is PREDICT's own code (see `vendor/`), vendored at a pinned
//! commit so a quote is computed by the same instructions the pm-AMM program
//! runs. This crate adds the parts Skyback needs on top: the accrual step a
//! swap performs first, the 2% USDC-leg fee and the share of it a campaign
//! keeps, the smallest input that buys a shortfall, capacity under a cost
//! ceiling, and a seed preview for a pool that does not exist yet.
//!
//! Money is `u64` base units. Nothing here uses floats except the LUT
//! interpolation inside the vendored PREDICT code, which the program also runs.

pub mod vendor;

#[cfg(target_arch = "wasm32")]
mod wasm;

use fixed::types::I80F48;
use vendor::pm_math::{self, SwapSide};

/// pm-AMM's swap fee on the USDC leg, in basis points.
pub const SWAP_FEE_BPS: u64 = 200;
/// Base units added to a quoted input to absorb rounding between quote and execution.
pub const INPUT_PAD: u64 = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum QuoteError {
    Math,
    Resolved,
    NoLiquidity,
    Expired,
    ZeroInput,
    ZeroOutput,
    Insolvent,
    Unreachable,
}

impl From<vendor::shim::PmAmmError> for QuoteError {
    fn from(_: vendor::shim::PmAmmError) -> Self {
        QuoteError::Math
    }
}

pub type QResult<T> = core::result::Result<T, QuoteError>;

/// The fields of a pm-AMM `Market` account the swap path reads. The `u128`
/// fields hold `I80F48` bits exactly as the account stores them.
#[derive(Debug, Clone, Copy, Default)]
pub struct MarketState {
    pub end_ts: i64,
    pub l_zero: u128,
    pub reserve_yes: u128,
    pub reserve_no: u128,
    pub last_accrual_ts: i64,
    pub total_lp_shares: u128,
    pub resolved: bool,
}

/// Token supplies and vault balance for pm-AMM's solvency guard. Optional:
/// without it a quote can succeed where the program would refuse the swap.
#[derive(Debug, Clone, Copy, Default)]
pub struct Solvency {
    pub yes_supply: u64,
    pub no_supply: u64,
    pub vault: u64,
    pub unclaimed_excess_yes: u64,
    pub unclaimed_excess_no: u64,
}

fn fx(bits: u128) -> I80F48 {
    I80F48::from_bits(bits as i128)
}

impl MarketState {
    /// Port of `accrual::compute_accrual` + `apply_accrual` restricted to the
    /// reserve and timestamp fields a swap depends on.
    pub fn accrued(&self, now: i64) -> QResult<MarketState> {
        let mut m = *self;
        if m.resolved || m.total_lp_shares == 0 || m.l_zero == 0 {
            return Ok(m);
        }
        let clamped_now = now.min(m.end_ts);
        let dt = clamped_now - m.last_accrual_ts;
        if dt <= 0 {
            return Ok(m);
        }
        let t_rem_old = m.end_ts - m.last_accrual_ts;
        let t_rem_new = m.end_ts - clamped_now;
        if t_rem_new <= 0 {
            m.reserve_yes = 0;
            m.reserve_no = 0;
            m.last_accrual_ts = clamped_now;
            return Ok(m);
        }
        let l_zero = fx(m.l_zero);
        let l_eff_old = pm_math::l_effective(l_zero, t_rem_old)?;
        let l_eff_new = pm_math::l_effective(l_zero, t_rem_new)?;
        let raw_price = pm_math::price_from_reserves(fx(m.reserve_yes), fx(m.reserve_no), l_eff_old)?;
        let price = raw_price
            .max(pm_math::PRICE_LOWER_BOUND)
            .min(pm_math::PRICE_UPPER_BOUND);
        let (x_new, y_new) = pm_math::reserves_from_price(price, l_eff_new)?;
        m.reserve_yes = x_new.to_bits() as u128;
        m.reserve_no = y_new.to_bits() as u128;
        m.last_accrual_ts = clamped_now;
        Ok(m)
    }

    /// YES price after accrual, in millionths (1_000_000 = 1.00).
    pub fn price_micros(&self, now: i64) -> QResult<u64> {
        if self.l_zero == 0 {
            return Err(QuoteError::NoLiquidity);
        }
        let m = self.accrued(now)?;
        let remaining = m.end_ts - now;
        if remaining <= 0 {
            return Err(QuoteError::Expired);
        }
        let l_eff = pm_math::l_effective(fx(m.l_zero), remaining)?;
        let p = pm_math::price_from_reserves(fx(m.reserve_yes), fx(m.reserve_no), l_eff)?;
        Ok((p * I80F48::from_num(1_000_000u64)).max(I80F48::ZERO).to_num::<u64>())
    }
}

/// Fee charged on a USDC input.
pub fn fee_of(amount_in: u64) -> u64 {
    ((amount_in as u128) * (SWAP_FEE_BPS as u128) / 10_000u128) as u64
}

/// Collateral that leaves a campaign treasury for `amount_in`: the net that
/// trades plus the DAO's half of the fee. The creator half stays, because the
/// campaign authority is both the market authority and the swapper.
pub fn treasury_cost(amount_in: u64) -> u64 {
    let fee = fee_of(amount_in);
    amount_in - (fee - fee / 2)
}

/// YES base units a `UsdcToYes` swap of `amount_in` mints at `now`, exactly as
/// `swap::handler` computes it.
pub fn swap_output(m: &MarketState, solvency: Option<&Solvency>, now: i64, amount_in: u64) -> QResult<u64> {
    if amount_in == 0 {
        return Err(QuoteError::ZeroInput);
    }
    let swap_in = amount_in - fee_of(amount_in);
    if swap_in == 0 {
        return Err(QuoteError::ZeroInput);
    }
    if m.resolved {
        return Err(QuoteError::Resolved);
    }
    if m.l_zero == 0 {
        return Err(QuoteError::NoLiquidity);
    }
    let a = m.accrued(now)?;
    let remaining = a.end_ts - now;
    if remaining <= 0 {
        return Err(QuoteError::Expired);
    }
    let l_eff = pm_math::l_effective(fx(a.l_zero), remaining)?;
    let r = pm_math::compute_swap_output(
        fx(a.reserve_yes),
        fx(a.reserve_no),
        l_eff,
        I80F48::from_num(swap_in),
        SwapSide::Usdc,
        SwapSide::Yes,
    )?;
    let out = r.output.max(I80F48::ZERO).to_num::<u64>();
    if out == 0 {
        return Err(QuoteError::ZeroOutput);
    }
    if let Some(s) = solvency {
        let rx = r.x_new.max(I80F48::ZERO).to_num::<u64>();
        let ry = r.y_new.max(I80F48::ZERO).to_num::<u64>();
        let post_ys = s.yes_supply.saturating_add(out);
        let post_vault = s.vault.saturating_add(swap_in);
        let owed_y = post_ys.saturating_add(rx).saturating_add(s.unclaimed_excess_yes);
        let owed_n = s.no_supply.saturating_add(ry).saturating_add(s.unclaimed_excess_no);
        if post_vault < owed_y.max(owed_n) {
            return Err(QuoteError::Insolvent);
        }
    }
    Ok(out)
}

/// Smallest `amount_in` whose output covers `shortfall` at `now`. Output is never
/// below the net input, so `amount_in` with net input `shortfall` always
/// suffices and bounds the search.
pub fn min_input_for(m: &MarketState, solvency: Option<&Solvency>, now: i64, shortfall: u64) -> QResult<u64> {
    if shortfall == 0 {
        return Ok(0);
    }
    let mut hi = gross_for_net(shortfall);
    match swap_output(m, solvency, now, hi) {
        Ok(out) if out >= shortfall => {}
        Ok(_) => return Err(QuoteError::Unreachable),
        Err(e) => return Err(e),
    }
    let mut lo = 0u64;
    while hi - lo > 1 {
        let mid = lo + (hi - lo) / 2;
        match swap_output(m, solvency, now, mid) {
            Ok(out) if out >= shortfall => hi = mid,
            _ => lo = mid,
        }
    }
    Ok(hi)
}

/// Smallest gross input whose net (after the 2% fee) is at least `net`.
pub fn gross_for_net(net: u64) -> u64 {
    let mut a = ((net as u128) * 10_000u128).div_ceil(10_000 - SWAP_FEE_BPS as u128) as u64;
    while a - fee_of(a) < net {
        a += 1;
    }
    while a > 0 && (a - 1) - fee_of(a - 1) >= net {
        a -= 1;
    }
    a
}

/// The input a checkout should send: the larger of the minimum at `now` and at
/// `now + drift_secs`, plus `INPUT_PAD`. The program still enforces
/// `min_output == shortfall` exactly.
pub fn quote_input(m: &MarketState, solvency: Option<&Solvency>, now: i64, shortfall: u64, drift_secs: i64) -> QResult<u64> {
    if shortfall == 0 {
        return Ok(0);
    }
    let a = min_input_for(m, solvency, now, shortfall)?;
    let later = (now + drift_secs.max(0)).min(m.end_ts - 1);
    let b = if later > now { min_input_for(m, solvency, later, shortfall)? } else { a };
    Ok(a.max(b) + INPUT_PAD)
}

/// Treasury cost of covering `shortfall` at `now` (padded input, net of the kept fee half).
pub fn cover_cost(m: &MarketState, solvency: Option<&Solvency>, now: i64, shortfall: u64) -> QResult<u64> {
    Ok(treasury_cost(quote_input(m, solvency, now, shortfall, 0)?))
}

/// Largest refund value that can be covered from this state at an average cost
/// of at most `ceiling_bps` per unit refunded. Average cost rises with size, so
/// bisection is sound above `floor` (below it the fixed input pad dominates).
pub fn capacity(m: &MarketState, solvency: Option<&Solvency>, now: i64, ceiling_bps: u64, floor: u64, upper: u64) -> u64 {
    let ok = |s: u64| -> bool {
        if s == 0 {
            return true;
        }
        match cover_cost(m, solvency, now, s) {
            Ok(c) => (c as u128) * 10_000u128 <= (ceiling_bps as u128) * (s as u128),
            Err(_) => false,
        }
    };
    let floor = floor.max(1);
    if !ok(floor) {
        return 0;
    }
    let (mut lo, mut hi) = (floor, upper.max(floor + 1));
    if ok(hi) {
        return hi;
    }
    while hi - lo > 1 {
        let mid = lo + (hi - lo) / 2;
        if ok(mid) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    lo
}

/// State of a pool seeded with `deposit` at `price_bps`, created at
/// `created_at` and seeded at `deposited_at`, exactly as `deposit_liquidity`
/// bootstraps it (including its unmoved `last_accrual_ts`, PREDICT PR #11).
pub fn seeded_state(deposit: u64, price_bps: u16, created_at: i64, deposited_at: i64, end_ts: i64) -> QResult<MarketState> {
    let bps = if price_bps == 0 { 5000u32 } else { price_bps as u32 };
    let target = I80F48::from_num(bps) / I80F48::from_num(10_000u32);
    let remaining = end_ts - deposited_at;
    let l_zero = pm_math::suggest_l_zero_for_max_reserve(deposit, remaining, target)?;
    let l_eff = pm_math::l_effective(l_zero, remaining)?;
    let (x, y) = pm_math::reserves_from_price(target, l_eff)?;
    Ok(MarketState {
        end_ts,
        l_zero: l_zero.to_bits() as u128,
        reserve_yes: x.to_bits() as u128,
        reserve_no: y.to_bits() as u128,
        last_accrual_ts: created_at,
        total_lp_shares: I80F48::from_num(deposit).to_bits() as u128,
        resolved: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOUR: i64 = 3600;

    fn pool(deposit_usdc: u64, price_bps: u16, hours: i64) -> MarketState {
        seeded_state(deposit_usdc * 1_000_000, price_bps, 0, 0, hours * HOUR).unwrap()
    }

    #[test]
    fn fee_split_keeps_creator_half() {
        assert_eq!(fee_of(10_000), 200);
        assert_eq!(treasury_cost(10_000), 9_900);
        assert_eq!(treasury_cost(101), 101 - (2 - 1));
    }

    #[test]
    fn gross_for_net_is_minimal() {
        for net in [1u64, 2, 49, 50, 98, 99, 1_000_000, 123_456_789] {
            let g = gross_for_net(net);
            assert!(g - fee_of(g) >= net);
            assert!(g == 0 || (g - 1) - fee_of(g - 1) < net);
        }
    }

    #[test]
    fn min_input_is_minimal_and_sufficient() {
        let m = pool(1_000, 2000, 204);
        let s = 100_000_000;
        let a = min_input_for(&m, None, 0, s).unwrap();
        assert!(swap_output(&m, None, 0, a).unwrap() >= s);
        assert!(swap_output(&m, None, 0, a - 1).unwrap() < s);
    }

    #[test]
    fn prd_illustration_is_in_range() {
        // 0.4.8: 1,000 pool at 20%, 204 h market, 100 refunded costs about 21.6 at the start.
        let m = pool(1_000, 2000, 204);
        let c = cover_cost(&m, None, 0, 100_000_000).unwrap();
        assert!((20_000_000..24_000_000).contains(&c), "cost {c}");
    }

    #[test]
    fn cost_rises_as_market_ages() {
        let m = pool(1_000, 2000, 204);
        let early = cover_cost(&m, None, 0, 500_000_000).unwrap();
        let late = cover_cost(&m, None, 168 * HOUR, 500_000_000).unwrap();
        assert!(late > early);
    }

    #[test]
    fn capacity_respects_ceiling() {
        let m = pool(1_000, 2000, 204);
        let cap = capacity(&m, None, 0, 4_500, 1_000_000, 10_000_000_000);
        assert!(cap > 0);
        let c = cover_cost(&m, None, 0, cap).unwrap();
        assert!((c as u128) * 10_000 <= 4_500u128 * cap as u128);
        let c2 = cover_cost(&m, None, 0, cap + 1_000_000).unwrap();
        assert!((c2 as u128) * 10_000 > 4_500u128 * (cap as u128 + 1_000_000));
    }

    #[test]
    fn price_matches_seed() {
        let m = pool(1_000, 2000, 204);
        let p = m.price_micros(1).unwrap();
        assert!((199_000..201_000).contains(&p), "price {p}");
    }
}
