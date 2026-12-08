#![allow(unexpected_cfgs)]
#![allow(clippy::too_many_arguments, clippy::diverging_sub_expression)]

//! # Skyback
//!
//! A shop promises a refund if the weather does something. Each sale buys the
//! cover for its own refund from PREDICT's pm-AMM inside the same transaction,
//! or the sale does not complete. The campaign authority PDA is the pm-AMM
//! market authority and signs every swap, resolve and claim by CPI.

pub mod errors;
pub mod instructions;
pub mod intent;
pub mod pm_amm;
pub mod state;

use anchor_lang::prelude::*;

pub use instructions::*;
pub use state::*;

declare_id!("EdTWA5e7CWoNJ7ZnrVeQJUjgbZTJZ9Z1DVynZEJGP1dW");

#[program]
pub mod skyback {
    use super::*;

    pub fn init_campaign(ctx: Context<InitCampaign>, config: CampaignConfig) -> Result<()> {
        instructions::setup::init_campaign(ctx, config)
    }

    pub fn create_market(ctx: Context<CreateMarket>, name: String, rent_lamports: u64) -> Result<()> {
        instructions::setup::create_market(ctx, name, rent_lamports)
    }

    pub fn fund_treasury(ctx: Context<FundTreasury>, amount: u64) -> Result<()> {
        instructions::setup::fund_treasury(ctx, amount)
    }

    pub fn top_up_refunds(ctx: Context<FundTreasury>, amount: u64) -> Result<()> {
        instructions::setup::top_up_refunds(ctx, amount)
    }

    pub fn activate(ctx: Context<Activate>) -> Result<()> {
        instructions::setup::activate(ctx)
    }

    pub fn pause(ctx: Context<MerchantOnly>) -> Result<()> {
        instructions::setup::pause(ctx)
    }

    pub fn resume(ctx: Context<MerchantOnly>) -> Result<()> {
        instructions::setup::resume(ctx)
    }

    pub fn set_issuer(ctx: Context<MerchantOnly>, issuer: Pubkey) -> Result<()> {
        instructions::setup::set_issuer(ctx, issuer)
    }

    pub fn set_attestor(ctx: Context<MerchantOnly>, attestor: Pubkey) -> Result<()> {
        instructions::setup::set_attestor(ctx, attestor)
    }

    pub fn set_caps(
        ctx: Context<MerchantOnly>,
        max_liability: u64,
        max_spend_total: u64,
        max_order_liability: u64,
        max_cost_bps: u16,
    ) -> Result<()> {
        instructions::setup::set_caps(ctx, max_liability, max_spend_total, max_order_liability, max_cost_bps)
    }

    pub fn close_sales(ctx: Context<Permissionless>) -> Result<()> {
        instructions::setup::close_sales(ctx)
    }

    pub fn checkout(ctx: Context<Checkout>, args: CheckoutArgs) -> Result<()> {
        instructions::checkout::checkout(ctx, args)
    }

    pub fn checkout_standard(ctx: Context<CheckoutStandard>, args: StandardArgs) -> Result<()> {
        instructions::checkout::checkout_standard(ctx, args)
    }

    pub fn ordinary_return(ctx: Context<OrdinaryReturn>, nonce: u128, amount: u64, eligible_reduction: u64) -> Result<()> {
        instructions::settle::ordinary_return(ctx, nonce, amount, eligible_reduction)
    }

    pub fn attest_outcome(ctx: Context<AttestOutcome>, evidence_hash: [u8; 32], side: u8) -> Result<()> {
        instructions::settle::attest_outcome(ctx, evidence_hash, side)
    }

    pub fn resolve(ctx: Context<Resolve>) -> Result<()> {
        instructions::settle::resolve(ctx)
    }

    pub fn resolve_default(ctx: Context<Resolve>) -> Result<()> {
        instructions::settle::resolve_default(ctx)
    }

    pub fn claim_proceeds(ctx: Context<ClaimProceeds>) -> Result<()> {
        instructions::settle::claim_proceeds(ctx)
    }

    pub fn pay_refund(ctx: Context<PayRefund>) -> Result<()> {
        instructions::settle::pay_refund(ctx)
    }

    pub fn reconcile_and_close(ctx: Context<ReconcileAndClose>) -> Result<()> {
        instructions::settle::reconcile_and_close(ctx)
    }

    pub fn withdraw_surplus(ctx: Context<WithdrawSurplus>, amount: u64, from_refund_vault: bool) -> Result<()> {
        instructions::settle::withdraw_surplus(ctx, amount, from_refund_vault)
    }
}
