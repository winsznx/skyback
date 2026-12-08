//! Hand-built pm-AMM instructions for a PDA signer.
//!
//! PREDICT's SDK derives user token accounts with `getAssociatedTokenAddress`
//! without `allowOwnerOffCurve`, so it cannot build these for a PDA. The
//! account order and discriminators below follow `idl/pm_amm.json` at
//! sparkfun-labs/pm-amm d5b407b6dbb83272e7dcd5b767270d5fd64786f1.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::invoke_signed;

use crate::errors::SkybackError;

pub const PM_AMM_ID: Pubkey = pubkey!("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
pub const TOKEN_METADATA_ID: Pubkey = pubkey!("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
pub const PROTOCOL_DAO: Pubkey = pubkey!("4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph");

pub const IX_INITIALIZE_MARKET: [u8; 8] = [35, 35, 189, 193, 155, 48, 170, 203];
pub const IX_SWAP: [u8; 8] = [248, 198, 158, 145, 225, 117, 135, 200];
pub const IX_RESOLVE_MARKET: [u8; 8] = [155, 23, 80, 173, 46, 74, 23, 239];
pub const IX_CLAIM_WINNINGS: [u8; 8] = [161, 215, 24, 59, 14, 236, 242, 221];
pub const ACCOUNT_MARKET: [u8; 8] = [219, 190, 213, 55, 0, 227, 198, 154];

pub const MARKET_SEED: &[u8] = b"market";
pub const MARKET_LEN: usize = 443;

/// Fields of pm-AMM's `Market` account, decoded from raw bytes at fixed
/// offsets (Borsh, no padding).
pub struct MarketView {
    pub authority: Pubkey,
    pub market_id: u64,
    pub collateral_mint: Pubkey,
    pub yes_mint: Pubkey,
    pub no_mint: Pubkey,
    pub vault: Pubkey,
    pub start_ts: i64,
    pub end_ts: i64,
    pub l_zero: u128,
    pub reserve_yes: u128,
    pub reserve_no: u128,
    pub last_accrual_ts: i64,
    pub total_lp_shares: u128,
    pub resolved: bool,
    pub winning_side: u8,
    pub initial_price_bps: u16,
    pub group: Pubkey,
    pub unclaimed_excess_yes: u64,
    pub unclaimed_excess_no: u64,
}

fn pk(d: &[u8], o: usize) -> Pubkey {
    Pubkey::new_from_array(d[o..o + 32].try_into().unwrap())
}
fn u64_at(d: &[u8], o: usize) -> u64 {
    u64::from_le_bytes(d[o..o + 8].try_into().unwrap())
}
fn i64_at(d: &[u8], o: usize) -> i64 {
    i64::from_le_bytes(d[o..o + 8].try_into().unwrap())
}
fn u128_at(d: &[u8], o: usize) -> u128 {
    u128::from_le_bytes(d[o..o + 16].try_into().unwrap())
}

impl MarketView {
    pub fn load(info: &AccountInfo) -> Result<MarketView> {
        require_keys_eq!(*info.owner, PM_AMM_ID, SkybackError::WrongMarket);
        let d = info.try_borrow_data()?;
        require!(d.len() >= MARKET_LEN, SkybackError::WrongMarket);
        require!(d[..8] == ACCOUNT_MARKET, SkybackError::WrongMarket);
        // Offsets: 8 disc | authority 32 | market_id 8 | collateral 32 | yes 32 | no 32 |
        // vault 32 | start 8 | end 8 | l_zero 16 | rx 16 | ry 16 | last_accrual 8 |
        // cum_yes 16 | cum_no 16 | yes_dist 8 | no_dist 8 | lp_shares 16 @296 | resolved @312 |
        // winning @313 | bump @314 | name 64 @315 | initial_price @379 | group @381 |
        // unclaimed_excess_yes @413 | unclaimed_excess_no @421
        Ok(MarketView {
            authority: pk(&d, 8),
            market_id: u64_at(&d, 40),
            collateral_mint: pk(&d, 48),
            yes_mint: pk(&d, 80),
            no_mint: pk(&d, 112),
            vault: pk(&d, 144),
            start_ts: i64_at(&d, 176),
            end_ts: i64_at(&d, 184),
            l_zero: u128_at(&d, 192),
            reserve_yes: u128_at(&d, 208),
            reserve_no: u128_at(&d, 224),
            last_accrual_ts: i64_at(&d, 240),
            total_lp_shares: u128_at(&d, 296),
            resolved: d[312] != 0,
            winning_side: d[313],
            initial_price_bps: u16::from_le_bytes([d[379], d[380]]),
            group: pk(&d, 381),
            unclaimed_excess_yes: u64_at(&d, 413),
            unclaimed_excess_no: u64_at(&d, 421),
        })
    }

    pub fn quote_state(&self) -> skyback_quote::MarketState {
        skyback_quote::MarketState {
            end_ts: self.end_ts,
            l_zero: self.l_zero,
            reserve_yes: self.reserve_yes,
            reserve_no: self.reserve_no,
            last_accrual_ts: self.last_accrual_ts,
            total_lp_shares: self.total_lp_shares,
            resolved: self.resolved,
        }
    }
}

pub fn market_pda(market_id: u64) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[MARKET_SEED, &market_id.to_le_bytes()], &PM_AMM_ID)
}

#[allow(clippy::too_many_arguments)]
pub fn initialize_market<'info>(
    authority: &AccountInfo<'info>,
    market: &AccountInfo<'info>,
    collateral_mint: &AccountInfo<'info>,
    yes_mint: &AccountInfo<'info>,
    no_mint: &AccountInfo<'info>,
    vault: &AccountInfo<'info>,
    yes_metadata: &AccountInfo<'info>,
    no_metadata: &AccountInfo<'info>,
    token_metadata_program: &AccountInfo<'info>,
    system_program: &AccountInfo<'info>,
    token_program: &AccountInfo<'info>,
    rent: &AccountInfo<'info>,
    pm_amm_program: &AccountInfo<'info>,
    market_id: u64,
    end_ts: i64,
    name: &str,
    initial_price_bps: u16,
    signer_seeds: &[&[&[u8]]],
) -> Result<()> {
    let mut data = Vec::with_capacity(8 + 8 + 8 + 4 + name.len() + 2);
    data.extend_from_slice(&IX_INITIALIZE_MARKET);
    data.extend_from_slice(&market_id.to_le_bytes());
    data.extend_from_slice(&end_ts.to_le_bytes());
    data.extend_from_slice(&(name.len() as u32).to_le_bytes());
    data.extend_from_slice(name.as_bytes());
    data.extend_from_slice(&initial_price_bps.to_le_bytes());
    let ix = Instruction {
        program_id: PM_AMM_ID,
        accounts: vec![
            AccountMeta::new(*authority.key, true),
            AccountMeta::new(*market.key, false),
            AccountMeta::new_readonly(*collateral_mint.key, false),
            AccountMeta::new(*yes_mint.key, false),
            AccountMeta::new(*no_mint.key, false),
            AccountMeta::new(*vault.key, false),
            AccountMeta::new(*yes_metadata.key, false),
            AccountMeta::new(*no_metadata.key, false),
            AccountMeta::new_readonly(*token_metadata_program.key, false),
            AccountMeta::new_readonly(*system_program.key, false),
            AccountMeta::new_readonly(*token_program.key, false),
            AccountMeta::new_readonly(*rent.key, false),
        ],
        data,
    };
    invoke_signed(
        &ix,
        &[
            authority.clone(),
            market.clone(),
            collateral_mint.clone(),
            yes_mint.clone(),
            no_mint.clone(),
            vault.clone(),
            yes_metadata.clone(),
            no_metadata.clone(),
            token_metadata_program.clone(),
            system_program.clone(),
            token_program.clone(),
            rent.clone(),
            pm_amm_program.clone(),
        ],
        signer_seeds,
    )
    .map_err(Into::into)
}

/// `swap(UsdcToYes, amount_in, min_output)` with the campaign authority as the
/// swapper and market authority. `creator_usdc` is passed as the pm-AMM program
/// id, Anchor's encoding of an absent optional account: the swapper is the
/// creator and keeps the creator half of the fee.
#[allow(clippy::too_many_arguments)]
pub fn swap_usdc_to_yes<'info>(
    signer: &AccountInfo<'info>,
    market: &AccountInfo<'info>,
    collateral_mint: &AccountInfo<'info>,
    yes_mint: &AccountInfo<'info>,
    no_mint: &AccountInfo<'info>,
    vault: &AccountInfo<'info>,
    user_collateral: &AccountInfo<'info>,
    user_yes: &AccountInfo<'info>,
    user_no: &AccountInfo<'info>,
    dao_usdc: &AccountInfo<'info>,
    token_program: &AccountInfo<'info>,
    pm_amm_program: &AccountInfo<'info>,
    amount_in: u64,
    min_output: u64,
    signer_seeds: &[&[&[u8]]],
) -> Result<()> {
    let mut data = Vec::with_capacity(25);
    data.extend_from_slice(&IX_SWAP);
    data.push(0); // SwapDirection::UsdcToYes
    data.extend_from_slice(&amount_in.to_le_bytes());
    data.extend_from_slice(&min_output.to_le_bytes());
    let ix = Instruction {
        program_id: PM_AMM_ID,
        accounts: vec![
            AccountMeta::new(*signer.key, true),
            AccountMeta::new(*market.key, false),
            AccountMeta::new_readonly(*collateral_mint.key, false),
            AccountMeta::new(*yes_mint.key, false),
            AccountMeta::new(*no_mint.key, false),
            AccountMeta::new(*vault.key, false),
            AccountMeta::new(*user_collateral.key, false),
            AccountMeta::new(*user_yes.key, false),
            AccountMeta::new(*user_no.key, false),
            AccountMeta::new(*dao_usdc.key, false),
            AccountMeta::new_readonly(PM_AMM_ID, false),
            AccountMeta::new_readonly(*token_program.key, false),
        ],
        data,
    };
    invoke_signed(
        &ix,
        &[
            signer.clone(),
            market.clone(),
            collateral_mint.clone(),
            yes_mint.clone(),
            no_mint.clone(),
            vault.clone(),
            user_collateral.clone(),
            user_yes.clone(),
            user_no.clone(),
            dao_usdc.clone(),
            pm_amm_program.clone(),
            token_program.clone(),
        ],
        signer_seeds,
    )
    .map_err(Into::into)
}

pub fn resolve_market<'info>(
    signer: &AccountInfo<'info>,
    market: &AccountInfo<'info>,
    pm_amm_program: &AccountInfo<'info>,
    side_yes: bool,
    signer_seeds: &[&[&[u8]]],
) -> Result<()> {
    let mut data = Vec::with_capacity(9);
    data.extend_from_slice(&IX_RESOLVE_MARKET);
    data.push(if side_yes { 0 } else { 1 });
    let ix = Instruction {
        program_id: PM_AMM_ID,
        accounts: vec![
            AccountMeta::new_readonly(*signer.key, true),
            AccountMeta::new(*market.key, false),
        ],
        data,
    };
    invoke_signed(
        &ix,
        &[signer.clone(), market.clone(), pm_amm_program.clone()],
        signer_seeds,
    )
    .map_err(Into::into)
}

#[allow(clippy::too_many_arguments)]
pub fn claim_winnings<'info>(
    signer: &AccountInfo<'info>,
    market: &AccountInfo<'info>,
    collateral_mint: &AccountInfo<'info>,
    yes_mint: &AccountInfo<'info>,
    no_mint: &AccountInfo<'info>,
    vault: &AccountInfo<'info>,
    user_yes: &AccountInfo<'info>,
    user_no: &AccountInfo<'info>,
    user_collateral: &AccountInfo<'info>,
    token_program: &AccountInfo<'info>,
    pm_amm_program: &AccountInfo<'info>,
    signer_seeds: &[&[&[u8]]],
) -> Result<()> {
    let mut data = Vec::with_capacity(16);
    data.extend_from_slice(&IX_CLAIM_WINNINGS);
    data.extend_from_slice(&0u64.to_le_bytes());
    let ix = Instruction {
        program_id: PM_AMM_ID,
        accounts: vec![
            AccountMeta::new(*signer.key, true),
            AccountMeta::new_readonly(*market.key, false),
            AccountMeta::new_readonly(*collateral_mint.key, false),
            AccountMeta::new(*yes_mint.key, false),
            AccountMeta::new(*no_mint.key, false),
            AccountMeta::new(*vault.key, false),
            AccountMeta::new(*user_yes.key, false),
            AccountMeta::new(*user_no.key, false),
            AccountMeta::new(*user_collateral.key, false),
            AccountMeta::new_readonly(*token_program.key, false),
        ],
        data,
    };
    invoke_signed(
        &ix,
        &[
            signer.clone(),
            market.clone(),
            collateral_mint.clone(),
            yes_mint.clone(),
            no_mint.clone(),
            vault.clone(),
            user_yes.clone(),
            user_no.clone(),
            user_collateral.clone(),
            token_program.clone(),
            pm_amm_program.clone(),
        ],
        signer_seeds,
    )
    .map_err(Into::into)
}
