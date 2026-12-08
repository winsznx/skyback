//! C-ABI surface for WebAssembly. The host sets a market snapshot, then calls
//! the quote functions. `u128` fields cross as two `u64` halves. A return of
//! `u64::MAX` means "no quote" (the program would refuse the swap).

use std::cell::Cell;

use crate::{capacity, quote_input, seeded_state, swap_output, treasury_cost, MarketState, Solvency};

thread_local! {
    static MARKET: Cell<MarketState> = Cell::new(MarketState::default());
    static SOLVENCY: Cell<Option<Solvency>> = const { Cell::new(None) };
}

const NONE: u64 = u64::MAX;

fn join(lo: u64, hi: u64) -> u128 {
    ((hi as u128) << 64) | lo as u128
}

#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn sq_set_market(
    end_ts: i64,
    l0_lo: u64,
    l0_hi: u64,
    x_lo: u64,
    x_hi: u64,
    y_lo: u64,
    y_hi: u64,
    last_accrual_ts: i64,
    shares_lo: u64,
    shares_hi: u64,
    resolved: u32,
) {
    MARKET.with(|m| {
        m.set(MarketState {
            end_ts,
            l_zero: join(l0_lo, l0_hi),
            reserve_yes: join(x_lo, x_hi),
            reserve_no: join(y_lo, y_hi),
            last_accrual_ts,
            total_lp_shares: join(shares_lo, shares_hi),
            resolved: resolved != 0,
        })
    });
}

#[no_mangle]
pub extern "C" fn sq_set_solvency(enabled: u32, yes_supply: u64, no_supply: u64, vault: u64, excess_yes: u64, excess_no: u64) {
    SOLVENCY.with(|s| {
        s.set(if enabled == 0 {
            None
        } else {
            Some(Solvency { yes_supply, no_supply, vault, unclaimed_excess_yes: excess_yes, unclaimed_excess_no: excess_no })
        })
    });
}

/// Replaces the snapshot with a freshly seeded pool. Returns 0 on success, 1 on error.
#[no_mangle]
pub extern "C" fn sq_seed(deposit: u64, price_bps: u32, created_at: i64, deposited_at: i64, end_ts: i64) -> u32 {
    match seeded_state(deposit, price_bps as u16, created_at, deposited_at, end_ts) {
        Ok(state) => {
            MARKET.with(|m| m.set(state));
            SOLVENCY.with(|s| s.set(None));
            0
        }
        Err(_) => 1,
    }
}

fn with_state<T>(f: impl FnOnce(&MarketState, Option<&Solvency>) -> T) -> T {
    let m = MARKET.with(|m| m.get());
    let s = SOLVENCY.with(|s| s.get());
    f(&m, s.as_ref())
}

#[no_mangle]
pub extern "C" fn sq_swap_output(now: i64, amount_in: u64) -> u64 {
    with_state(|m, s| swap_output(m, s, now, amount_in).unwrap_or(NONE))
}

#[no_mangle]
pub extern "C" fn sq_quote_input(now: i64, shortfall: u64, drift_secs: i64) -> u64 {
    with_state(|m, s| quote_input(m, s, now, shortfall, drift_secs).unwrap_or(NONE))
}

#[no_mangle]
pub extern "C" fn sq_treasury_cost(amount_in: u64) -> u64 {
    treasury_cost(amount_in)
}

#[no_mangle]
pub extern "C" fn sq_capacity(now: i64, ceiling_bps: u64, floor: u64, upper: u64) -> u64 {
    with_state(|m, s| capacity(m, s, now, ceiling_bps, floor, upper))
}

#[no_mangle]
pub extern "C" fn sq_price_micros(now: i64) -> u64 {
    with_state(|m, _| m.price_micros(now).unwrap_or(NONE))
}
