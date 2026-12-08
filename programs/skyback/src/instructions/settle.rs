use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use crate::errors::SkybackError;
use crate::pm_amm::{self, PM_AMM_ID};
use crate::state::*;

// ---------------------------------------------------------------- returns

#[event]
pub struct OrdinaryReturned {
    pub campaign: Pubkey,
    pub receipt: Pubkey,
    pub amount: u64,
    pub eligible_reduction: u64,
    pub liability_before: u64,
    pub liability_after: u64,
}

#[derive(Accounts)]
#[instruction(nonce: u128)]
pub struct OrdinaryReturn<'info> {
    #[account(mut)]
    pub merchant: Signer<'info>,
    #[account(mut,
        constraint = merchant_token.owner == merchant.key() @ SkybackError::AccountMismatch,
        constraint = merchant_token.mint == campaign.collateral_mint @ SkybackError::AccountMismatch)]
    pub merchant_token: Box<Account<'info, TokenAccount>>,
    #[account(mut, has_one = merchant, has_one = collateral_mint)]
    pub campaign: Box<Account<'info, Campaign>>,
    #[account(mut, has_one = campaign)]
    pub receipt: Box<Account<'info, Receipt>>,
    #[account(mut)]
    pub payer_token: Box<Account<'info, TokenAccount>>,
    #[account(
        init,
        payer = merchant,
        space = 8 + ReturnRecord::INIT_SPACE,
        seeds = [RETURN_SEED, receipt.key().as_ref(), &nonce.to_le_bytes()],
        bump,
    )]
    pub return_record: Box<Account<'info, ReturnRecord>>,
    pub collateral_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

/// Ordinary return (section 8.7). Pays `amount` from the merchant to the
/// original payer and lowers the conditional entitlement to
/// `floor(remaining_eligible * refund_bps / 10_000)`, minus anything already
/// paid conditionally. Freed YES stays in the treasury as surplus.
pub fn ordinary_return(ctx: Context<OrdinaryReturn>, nonce: u128, amount: u64, eligible_reduction: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let receipt = &ctx.accounts.receipt;
    let camp = &ctx.accounts.campaign;
    require!(camp.state != CampaignState::Closed, SkybackError::InvalidState);
    let dest = get_associated_token_address(&receipt.payer, &camp.collateral_mint);
    require_keys_eq!(ctx.accounts.payer_token.key(), dest, SkybackError::WrongDestination);
    require!(amount > 0 || eligible_reduction > 0, SkybackError::InvalidConfig);
    let paid_out = receipt
        .ordinary_returned
        .checked_add(receipt.conditional_paid)
        .and_then(|v| v.checked_add(amount))
        .ok_or(SkybackError::MathOverflow)?;
    require!(paid_out <= receipt.paid, SkybackError::ReturnExceedsPaid);
    require!(eligible_reduction <= receipt.remaining_eligible, SkybackError::ReturnExceedsPaid);

    if amount > 0 {
        token::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.merchant_token.to_account_info(),
                    mint: ctx.accounts.collateral_mint.to_account_info(),
                    to: ctx.accounts.payer_token.to_account_info(),
                    authority: ctx.accounts.merchant.to_account_info(),
                },
            ),
            amount,
            ctx.accounts.collateral_mint.decimals,
        )?;
    }

    let refund_bps = camp.refund_bps as u128;
    let resolved_no = camp.state == CampaignState::Resolved && camp.outcome == OUTCOME_NO
        || camp.state == CampaignState::Closed;
    let r = &mut ctx.accounts.receipt;
    let before = r.remaining_liability;
    r.remaining_eligible -= eligible_reduction;
    let entitlement = ((r.remaining_eligible as u128) * refund_bps / 10_000u128) as u64;
    let after = if r.kind == RECEIPT_STANDARD || resolved_no {
        0
    } else {
        entitlement.saturating_sub(r.conditional_paid)
    };
    let after = after.min(before);
    r.remaining_liability = after;
    r.ordinary_returned += amount;
    r.return_count = r.return_count.saturating_add(1);
    let receipt_key = r.key();

    let rec = &mut ctx.accounts.return_record;
    rec.receipt = receipt_key;
    rec.nonce = nonce;
    rec.amount = amount;
    rec.eligible_reduction = eligible_reduction;
    rec.liability_before = before;
    rec.liability_after = after;
    rec.executed_at = now;
    rec.bump = ctx.bumps.return_record;

    let campaign_key = ctx.accounts.campaign.key();
    let camp = &mut ctx.accounts.campaign;
    if !resolved_no {
        camp.liability_open = camp.liability_open.saturating_sub(before - after);
        if before > 0 && after == 0 {
            camp.open_receipts = camp.open_receipts.saturating_sub(1);
        }
    }
    camp.returned_total = camp.returned_total.checked_add(amount).ok_or(SkybackError::MathOverflow)?;
    emit!(OrdinaryReturned { campaign: campaign_key, receipt: receipt_key, amount, eligible_reduction, liability_before: before, liability_after: after });
    Ok(())
}

// ------------------------------------------------------------- resolution

#[event]
pub struct OutcomeAttested {
    pub campaign: Pubkey,
    pub side: u8,
    pub evidence_hash: [u8; 32],
    pub challenge_end: i64,
    pub attestations: u8,
}

#[derive(Accounts)]
pub struct AttestOutcome<'info> {
    pub attestor: Signer<'info>,
    #[account(has_one = attestor)]
    pub campaign: Box<Account<'info, Campaign>>,
    #[account(mut, has_one = campaign, seeds = [RESOLUTION_SEED, campaign.key().as_ref()], bump = resolution.bump)]
    pub resolution: Box<Account<'info, ResolutionRecord>>,
}

pub fn attest_outcome(ctx: Context<AttestOutcome>, evidence_hash: [u8; 32], side: u8) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let camp = &ctx.accounts.campaign;
    require!(side == OUTCOME_YES || side == OUTCOME_NO, SkybackError::InvalidSide);
    require!(camp.is_unresolved(), SkybackError::InvalidState);
    require!(now >= camp.end_ts, SkybackError::TooEarly);
    let res = &mut ctx.accounts.resolution;
    if res.attested_side == OUTCOME_NONE {
        // A missing attestor cannot cost customers their refund: after
        // attest_by only the default (YES) path remains.
        require!(now < camp.attest_by, SkybackError::AttestationLocked);
        res.challenge_end = now.checked_add(camp.challenge_secs).ok_or(SkybackError::MathOverflow)?;
    } else {
        require!(now < res.challenge_end, SkybackError::AttestationLocked);
    }
    res.attested_side = side;
    res.evidence_hash = evidence_hash;
    res.attested_at = now;
    res.attestations = res.attestations.saturating_add(1);
    emit!(OutcomeAttested {
        campaign: camp.key(),
        side,
        evidence_hash,
        challenge_end: res.challenge_end,
        attestations: res.attestations,
    });
    Ok(())
}

#[event]
pub struct CampaignResolved {
    pub campaign: Pubkey,
    pub side: u8,
    pub resolved_by: u8,
    pub evidence_hash: [u8; 32],
    pub at: i64,
}

#[derive(Accounts)]
pub struct Resolve<'info> {
    pub caller: Signer<'info>,
    #[account(mut, has_one = market)]
    pub campaign: Box<Account<'info, Campaign>>,
    #[account(mut, has_one = campaign, seeds = [RESOLUTION_SEED, campaign.key().as_ref()], bump = resolution.bump)]
    pub resolution: Box<Account<'info, ResolutionRecord>>,
    /// CHECK: signs resolve_market.
    #[account(seeds = [AUTH_SEED, campaign.key().as_ref()], bump = campaign.auth_bump)]
    pub campaign_authority: UncheckedAccount<'info>,
    /// CHECK: bound to the campaign.
    #[account(mut)]
    pub market: UncheckedAccount<'info>,
    /// CHECK: address checked.
    #[account(address = PM_AMM_ID)]
    pub pm_amm_program: UncheckedAccount<'info>,
}

fn finish_resolution(ctx: Context<Resolve>, side: u8, by: u8) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let campaign_key = ctx.accounts.campaign.key();
    let auth_bump = [ctx.accounts.campaign.auth_bump];
    let seeds: &[&[u8]] = &[AUTH_SEED, campaign_key.as_ref(), &auth_bump];
    pm_amm::resolve_market(
        &ctx.accounts.campaign_authority.to_account_info(),
        &ctx.accounts.market.to_account_info(),
        &ctx.accounts.pm_amm_program.to_account_info(),
        side == OUTCOME_YES,
        &[seeds],
    )?;
    let res = &mut ctx.accounts.resolution;
    res.final_side = side;
    res.resolved_by = by;
    res.resolved_at = now;
    res.resolver = ctx.accounts.caller.key();
    let evidence_hash = res.evidence_hash;

    let camp = &mut ctx.accounts.campaign;
    camp.state = CampaignState::Resolved;
    camp.outcome = side;
    camp.resolved_by = by;
    if side == OUTCOME_NO {
        camp.liability_open = 0;
        camp.open_receipts = 0;
    }
    emit!(CampaignResolved { campaign: campaign_key, side, resolved_by: by, evidence_hash, at: now });
    Ok(())
}

pub fn resolve(ctx: Context<Resolve>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let camp = &ctx.accounts.campaign;
    let res = &ctx.accounts.resolution;
    require!(camp.is_unresolved(), SkybackError::InvalidState);
    require!(now >= camp.end_ts, SkybackError::TooEarly);
    require!(res.attested_side != OUTCOME_NONE, SkybackError::NotAttested);
    require!(now >= res.challenge_end, SkybackError::TooEarly);
    let side = res.attested_side;
    finish_resolution(ctx, side, RESOLVED_BY_ATTESTATION)
}

pub fn resolve_default(ctx: Context<Resolve>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let camp = &ctx.accounts.campaign;
    require!(camp.is_unresolved(), SkybackError::InvalidState);
    require!(now >= camp.attest_by, SkybackError::TooEarly);
    require!(ctx.accounts.resolution.attested_side == OUTCOME_NONE, SkybackError::AlreadyAttested);
    finish_resolution(ctx, OUTCOME_YES, RESOLVED_BY_DEFAULT)
}

// ------------------------------------------------------------------ claim

#[event]
pub struct ProceedsClaimed {
    pub campaign: Pubkey,
    pub collateral: u64,
}

#[derive(Accounts)]
pub struct ClaimProceeds<'info> {
    pub caller: Signer<'info>,
    #[account(mut, has_one = market, has_one = collateral_mint, has_one = yes_mint, has_one = no_mint,
        has_one = vault, has_one = treasury_collateral, has_one = treasury_yes, has_one = treasury_no, has_one = refund_vault)]
    pub campaign: Box<Account<'info, Campaign>>,
    /// CHECK: signs claim_winnings and the move to the refund vault.
    #[account(mut, seeds = [AUTH_SEED, campaign.key().as_ref()], bump = campaign.auth_bump)]
    pub campaign_authority: UncheckedAccount<'info>,
    /// CHECK: bound to the campaign.
    pub market: UncheckedAccount<'info>,
    pub collateral_mint: Box<Account<'info, Mint>>,
    /// CHECK: bound to the campaign.
    #[account(mut)]
    pub yes_mint: UncheckedAccount<'info>,
    /// CHECK: bound to the campaign.
    #[account(mut)]
    pub no_mint: UncheckedAccount<'info>,
    /// CHECK: bound to the campaign.
    #[account(mut)]
    pub vault: UncheckedAccount<'info>,
    #[account(mut)]
    pub treasury_collateral: Box<Account<'info, TokenAccount>>,
    /// CHECK: bound to the campaign; closed by pm-AMM when emptied.
    #[account(mut)]
    pub treasury_yes: UncheckedAccount<'info>,
    /// CHECK: bound to the campaign; closed by pm-AMM when emptied.
    #[account(mut)]
    pub treasury_no: UncheckedAccount<'info>,
    #[account(mut)]
    pub refund_vault: Box<Account<'info, TokenAccount>>,
    /// CHECK: address checked.
    #[account(address = PM_AMM_ID)]
    pub pm_amm_program: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

fn token_amount(info: &AccountInfo) -> u64 {
    if info.data_is_empty() || *info.owner != anchor_spl::token::ID {
        return 0;
    }
    let d = info.try_borrow_data().map(|d| d.to_vec()).unwrap_or_default();
    if d.len() < 72 {
        return 0;
    }
    u64::from_le_bytes(d[64..72].try_into().unwrap())
}

/// Redeems the treasury's YES through pm-AMM and moves exactly the new
/// collateral into the refund vault.
pub fn claim_proceeds(ctx: Context<ClaimProceeds>) -> Result<()> {
    let camp = &ctx.accounts.campaign;
    require!(camp.state == CampaignState::Resolved || camp.state == CampaignState::Closed, SkybackError::InvalidState);
    require!(camp.outcome == OUTCOME_YES, SkybackError::RefundNotDue);
    require!(!camp.claimed, SkybackError::AlreadyPaid);
    let campaign_key = camp.key();
    let auth_bump = [camp.auth_bump];
    let seeds: &[&[u8]] = &[AUTH_SEED, campaign_key.as_ref(), &auth_bump];

    let before = ctx.accounts.treasury_collateral.amount;
    let yes = token_amount(&ctx.accounts.treasury_yes.to_account_info());
    let no = token_amount(&ctx.accounts.treasury_no.to_account_info());
    if yes > 0 || no > 0 {
        let a = &ctx.accounts;
        pm_amm::claim_winnings(
            &a.campaign_authority.to_account_info(),
            &a.market.to_account_info(),
            &a.collateral_mint.to_account_info(),
            &a.yes_mint.to_account_info(),
            &a.no_mint.to_account_info(),
            &a.vault.to_account_info(),
            &a.treasury_yes.to_account_info(),
            &a.treasury_no.to_account_info(),
            &a.treasury_collateral.to_account_info(),
            &a.token_program.to_account_info(),
            &a.pm_amm_program.to_account_info(),
            &[seeds],
        )?;
    }
    ctx.accounts.treasury_collateral.reload()?;
    let delta = ctx.accounts.treasury_collateral.amount.checked_sub(before).ok_or(SkybackError::MathOverflow)?;
    if delta > 0 {
        token::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.treasury_collateral.to_account_info(),
                    mint: ctx.accounts.collateral_mint.to_account_info(),
                    to: ctx.accounts.refund_vault.to_account_info(),
                    authority: ctx.accounts.campaign_authority.to_account_info(),
                },
                &[seeds],
            ),
            delta,
            ctx.accounts.collateral_mint.decimals,
        )?;
    }
    let camp = &mut ctx.accounts.campaign;
    camp.claimed = true;
    camp.claimed_collateral = delta;
    emit!(ProceedsClaimed { campaign: campaign_key, collateral: delta });
    Ok(())
}

// ----------------------------------------------------------------- refund

#[event]
pub struct RefundPaid {
    pub campaign: Pubkey,
    pub receipt: Pubkey,
    pub payer: Pubkey,
    pub amount: u64,
}

#[derive(Accounts)]
pub struct PayRefund<'info> {
    pub caller: Signer<'info>,
    #[account(mut, has_one = refund_vault, has_one = collateral_mint)]
    pub campaign: Box<Account<'info, Campaign>>,
    #[account(mut, has_one = campaign)]
    pub receipt: Box<Account<'info, Receipt>>,
    /// CHECK: owns the refund vault.
    #[account(seeds = [REFUND_SEED, campaign.key().as_ref()], bump = campaign.refund_bump)]
    pub refund_authority: UncheckedAccount<'info>,
    #[account(mut)]
    pub refund_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub payer_token: Box<Account<'info, TokenAccount>>,
    pub collateral_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
}

/// Pays a receipt's remaining refund to the original payer's associated token
/// account. Anyone may call it; the program fixes the amount and destination.
pub fn pay_refund(ctx: Context<PayRefund>) -> Result<()> {
    let camp = &ctx.accounts.campaign;
    let receipt = &ctx.accounts.receipt;
    require!(camp.state == CampaignState::Resolved, SkybackError::RefundNotDue);
    require!(camp.outcome == OUTCOME_YES, SkybackError::RefundNotDue);
    require!(receipt.kind == RECEIPT_COVERED, SkybackError::RefundNotDue);
    if receipt.remaining_liability == 0 {
        return if receipt.refunded { err!(SkybackError::AlreadyPaid) } else { err!(SkybackError::RefundNotDue) };
    }
    let dest = get_associated_token_address(&receipt.payer, &camp.collateral_mint);
    require_keys_eq!(ctx.accounts.payer_token.key(), dest, SkybackError::WrongDestination);
    let amount = receipt.remaining_liability;
    require!(ctx.accounts.refund_vault.amount >= amount, SkybackError::RefundAwaitingFunds);

    let campaign_key = camp.key();
    let bump = [camp.refund_bump];
    let seeds: &[&[u8]] = &[REFUND_SEED, campaign_key.as_ref(), &bump];
    token::transfer_checked(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.refund_vault.to_account_info(),
                mint: ctx.accounts.collateral_mint.to_account_info(),
                to: ctx.accounts.payer_token.to_account_info(),
                authority: ctx.accounts.refund_authority.to_account_info(),
            },
            &[seeds],
        ),
        amount,
        ctx.accounts.collateral_mint.decimals,
    )?;

    let r = &mut ctx.accounts.receipt;
    r.conditional_paid = r.conditional_paid.checked_add(amount).ok_or(SkybackError::MathOverflow)?;
    r.remaining_liability = 0;
    r.refunded = true;
    let receipt_key = r.key();
    let payer = r.payer;
    let camp = &mut ctx.accounts.campaign;
    camp.liability_open = camp.liability_open.saturating_sub(amount);
    camp.open_receipts = camp.open_receipts.saturating_sub(1);
    camp.refunds_paid_count += 1;
    camp.refunds_paid_total = camp.refunds_paid_total.checked_add(amount).ok_or(SkybackError::MathOverflow)?;
    emit!(RefundPaid { campaign: campaign_key, receipt: receipt_key, payer, amount });
    Ok(())
}

// ------------------------------------------------------- close & withdraw

#[derive(Accounts)]
pub struct ReconcileAndClose<'info> {
    pub merchant: Signer<'info>,
    #[account(mut, has_one = merchant)]
    pub campaign: Box<Account<'info, Campaign>>,
}

pub fn reconcile_and_close(ctx: Context<ReconcileAndClose>) -> Result<()> {
    let camp = &mut ctx.accounts.campaign;
    require!(camp.state == CampaignState::Resolved, SkybackError::InvalidState);
    if camp.outcome == OUTCOME_YES {
        require!(camp.claimed, SkybackError::NotClaimed);
        require!(camp.open_receipts == 0 && camp.liability_open == 0, SkybackError::RefundsOpen);
    }
    camp.state = CampaignState::Closed;
    Ok(())
}

#[event]
pub struct SurplusWithdrawn {
    pub campaign: Pubkey,
    pub amount: u64,
    pub from_refund_vault: bool,
}

#[derive(Accounts)]
pub struct WithdrawSurplus<'info> {
    pub merchant: Signer<'info>,
    #[account(mut, has_one = merchant, has_one = revenue_account, has_one = treasury_collateral,
        has_one = refund_vault, has_one = collateral_mint)]
    pub campaign: Box<Account<'info, Campaign>>,
    /// CHECK: signs treasury withdrawals.
    #[account(seeds = [AUTH_SEED, campaign.key().as_ref()], bump = campaign.auth_bump)]
    pub campaign_authority: UncheckedAccount<'info>,
    /// CHECK: signs refund vault withdrawals.
    #[account(seeds = [REFUND_SEED, campaign.key().as_ref()], bump = campaign.refund_bump)]
    pub refund_authority: UncheckedAccount<'info>,
    #[account(mut)]
    pub treasury_collateral: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub refund_vault: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub revenue_account: Box<Account<'info, TokenAccount>>,
    pub collateral_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
}

/// Surplus goes only to the campaign's revenue account: after reconciliation,
/// or before activation when no receipt exists.
pub fn withdraw_surplus(ctx: Context<WithdrawSurplus>, amount: u64, from_refund_vault: bool) -> Result<()> {
    let camp = &ctx.accounts.campaign;
    require!(amount > 0, SkybackError::InvalidConfig);
    let pre_activation = matches!(camp.state, CampaignState::MarketReady) && camp.receipts == 0 && camp.standard_receipts == 0;
    require!(camp.state == CampaignState::Closed || (pre_activation && !from_refund_vault), SkybackError::WithdrawNotAllowed);
    let campaign_key = camp.key();
    let (from, authority, seeds_owner, bump) = if from_refund_vault {
        (
            ctx.accounts.refund_vault.to_account_info(),
            ctx.accounts.refund_authority.to_account_info(),
            REFUND_SEED,
            camp.refund_bump,
        )
    } else {
        (
            ctx.accounts.treasury_collateral.to_account_info(),
            ctx.accounts.campaign_authority.to_account_info(),
            AUTH_SEED,
            camp.auth_bump,
        )
    };
    let available = if from_refund_vault { ctx.accounts.refund_vault.amount } else { ctx.accounts.treasury_collateral.amount };
    require!(amount <= available, SkybackError::WithdrawNotAllowed);
    let bump = [bump];
    let seeds: &[&[u8]] = &[seeds_owner, campaign_key.as_ref(), &bump];
    token::transfer_checked(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from,
                mint: ctx.accounts.collateral_mint.to_account_info(),
                to: ctx.accounts.revenue_account.to_account_info(),
                authority,
            },
            &[seeds],
        ),
        amount,
        ctx.accounts.collateral_mint.decimals,
    )?;
    let camp = &mut ctx.accounts.campaign;
    camp.withdrawn_total = camp.withdrawn_total.checked_add(amount).ok_or(SkybackError::MathOverflow)?;
    emit!(SurplusWithdrawn { campaign: campaign_key, amount, from_refund_vault });
    Ok(())
}
