use anchor_lang::prelude::*;
use solana_sdk_ids::sysvar::instructions::ID as INSTRUCTIONS_ID;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use crate::errors::SkybackError;
use crate::intent;
use crate::pm_amm::{self, PM_AMM_ID, PROTOCOL_DAO};
use crate::state::*;

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CheckoutArgs {
    pub order_hash: [u8; 32],
    pub paid: u64,
    pub eligible: u64,
    pub input: u64,
    pub expiry: i64,
    pub max_spend: u64,
}

#[event]
pub struct CheckoutCompleted {
    pub campaign: Pubkey,
    pub receipt: Pubkey,
    pub payer: Pubkey,
    pub order_hash: [u8; 32],
    pub paid: u64,
    pub liability: u64,
    pub shortfall: u64,
    pub spend: u64,
    pub shares_added: u64,
    pub liability_open: u64,
    pub yes_balance: u64,
}

#[derive(Accounts)]
pub struct Checkout<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut,
        constraint = payer_token.owner == payer.key() @ SkybackError::AccountMismatch,
        constraint = payer_token.mint == campaign.collateral_mint @ SkybackError::AccountMismatch)]
    pub payer_token: Box<Account<'info, TokenAccount>>,
    #[account(mut,
        has_one = revenue_account, has_one = treasury_collateral, has_one = treasury_yes, has_one = treasury_no,
        has_one = market, has_one = collateral_mint, has_one = yes_mint, has_one = no_mint, has_one = vault)]
    pub campaign: Box<Account<'info, Campaign>>,
    /// CHECK: system-owned PDA; signs the swap.
    #[account(mut, seeds = [AUTH_SEED, campaign.key().as_ref()], bump = campaign.auth_bump)]
    pub campaign_authority: UncheckedAccount<'info>,
    /// CHECK: created in the handler at the receipt PDA; creation fails if it exists, which is the replay guard.
    #[account(mut)]
    pub receipt: UncheckedAccount<'info>,
    #[account(mut)]
    pub revenue_account: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub treasury_collateral: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub treasury_yes: Box<Account<'info, TokenAccount>>,
    #[account(mut)]
    pub treasury_no: Box<Account<'info, TokenAccount>>,
    /// CHECK: pm-AMM market; bound to the campaign by has_one and validated by pm-AMM.
    #[account(mut)]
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
    #[account(mut,
        constraint = dao_usdc.owner == PROTOCOL_DAO @ SkybackError::AccountMismatch,
        constraint = dao_usdc.mint == campaign.collateral_mint @ SkybackError::AccountMismatch)]
    pub dao_usdc: Box<Account<'info, TokenAccount>>,
    /// CHECK: address checked.
    #[account(address = PM_AMM_ID)]
    pub pm_amm_program: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    /// CHECK: address checked.
    #[account(address = INSTRUCTIONS_ID)]
    pub instructions: UncheckedAccount<'info>,
}

fn require_open_for_sales(camp: &Campaign, now: i64, expiry: i64) -> Result<()> {
    match camp.state {
        CampaignState::Active => {}
        CampaignState::Paused => return err!(SkybackError::CampaignPaused),
        CampaignState::SalesClosed | CampaignState::Resolved | CampaignState::Closed => {
            return err!(SkybackError::SalesClosed)
        }
        _ => return err!(SkybackError::InvalidState),
    }
    require!(now >= camp.sales_open, SkybackError::TooEarly);
    require!(now < camp.sales_close, SkybackError::SalesClosed);
    require!(now < expiry, SkybackError::IntentExpired);
    Ok(())
}

pub fn checkout(ctx: Context<Checkout>, args: CheckoutArgs) -> Result<()> {
    let clock = Clock::get()?;
    let now = clock.unix_timestamp;
    let camp = &ctx.accounts.campaign;
    let payer = ctx.accounts.payer.key();
    let campaign_key = camp.key();

    // 1. replay, state and time
    require!(
        ctx.accounts.receipt.data_is_empty() && ctx.accounts.receipt.lamports() == 0,
        SkybackError::AlreadyPaid
    );
    require_open_for_sales(camp, now, args.expiry)?;

    // 2. issuer intent over a digest the program recomputes
    let digest = intent::covered_digest(
        &campaign_key,
        &args.order_hash,
        &payer,
        args.paid,
        args.eligible,
        &camp.terms_hash,
        args.expiry,
        camp.issuer_generation,
        args.max_spend,
    );
    intent::require_issuer_signature(&ctx.accounts.instructions.to_account_info(), &camp.issuer, &digest)?;
    require!(args.eligible <= args.paid, SkybackError::IntentInvalid);

    // 3. liability and caps
    let liability = ((args.eligible as u128) * (camp.refund_bps as u128) / 10_000u128) as u64;
    require!(liability > 0, SkybackError::ZeroLiability);
    require!(liability <= camp.max_order_liability, SkybackError::OrderCapExceeded);
    let required = camp.liability_open.checked_add(liability).ok_or(SkybackError::MathOverflow)?;
    require!(required <= camp.max_liability, SkybackError::LiabilityCapExceeded);

    // 4. customer pays the shop
    token::transfer_checked(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.payer_token.to_account_info(),
                mint: ctx.accounts.collateral_mint.to_account_info(),
                to: ctx.accounts.revenue_account.to_account_info(),
                authority: ctx.accounts.payer.to_account_info(),
            },
        ),
        args.paid,
        ctx.accounts.collateral_mint.decimals,
    )?;

    // 5. shortfall against the YES actually held
    let yes_before = ctx.accounts.treasury_yes.amount;
    let collateral_before = ctx.accounts.treasury_collateral.amount;
    let shortfall = required.saturating_sub(yes_before);

    // 6. buy only what is missing
    if shortfall > 0 {
        let expected_spend = skyback_quote::treasury_cost(args.input);
        let remaining_cap = camp.max_spend_total.saturating_sub(camp.spend_total);
        require!(args.input > 0, SkybackError::CoverNotAvailable);
        require!(expected_spend <= collateral_before, SkybackError::CoverNotAvailable);
        require!(
            (expected_spend as u128) * 10_000u128 <= (camp.max_cost_bps as u128) * (args.eligible as u128),
            SkybackError::CoverNotAvailable
        );
        require!(expected_spend <= args.max_spend, SkybackError::SpendCapExceeded);
        require!(expected_spend <= remaining_cap, SkybackError::SpendCapExceeded);

        let auth_bump = [camp.auth_bump];
        let seeds: &[&[u8]] = &[AUTH_SEED, campaign_key.as_ref(), &auth_bump];
        let a = &ctx.accounts;
        pm_amm::swap_usdc_to_yes(
            &a.campaign_authority.to_account_info(),
            &a.market.to_account_info(),
            &a.collateral_mint.to_account_info(),
            &a.yes_mint.to_account_info(),
            &a.no_mint.to_account_info(),
            &a.vault.to_account_info(),
            &a.treasury_collateral.to_account_info(),
            &a.treasury_yes.to_account_info(),
            &a.treasury_no.to_account_info(),
            &a.dao_usdc.to_account_info(),
            &a.token_program.to_account_info(),
            &a.pm_amm_program.to_account_info(),
            args.input,
            shortfall,
            &[seeds],
        )?;
    }

    // 7. re-read balances and enforce the cover and the spend limits
    ctx.accounts.treasury_yes.reload()?;
    ctx.accounts.treasury_collateral.reload()?;
    let yes_after = ctx.accounts.treasury_yes.amount;
    let collateral_after = ctx.accounts.treasury_collateral.amount;
    require!(yes_after >= required, SkybackError::CoverNotAvailable);
    let spend = collateral_before.checked_sub(collateral_after).ok_or(SkybackError::MathOverflow)?;
    let camp = &ctx.accounts.campaign;
    require!(spend <= args.max_spend, SkybackError::SpendCapExceeded);
    require!(spend <= camp.max_spend_total.saturating_sub(camp.spend_total), SkybackError::SpendCapExceeded);
    require!(
        (spend as u128) * 10_000u128 <= (camp.max_cost_bps as u128) * (args.eligible as u128),
        SkybackError::SpendCapExceeded
    );
    let shares_added = yes_after - yes_before;

    // 8. receipt and counters
    let receipt_key = ctx.accounts.receipt.key();
    let receipt_bump = create_receipt(
        &ctx.accounts.payer.to_account_info(),
        &ctx.accounts.receipt.to_account_info(),
        &ctx.accounts.system_program.to_account_info(),
        &campaign_key,
        &args.order_hash,
    )?;
    let mut r = Receipt {
        campaign: campaign_key,
        order_hash: args.order_hash,
        payer,
        kind: RECEIPT_COVERED,
        bump: receipt_bump,
        refunded: false,
        paid: 0,
        eligible: 0,
        liability: 0,
        remaining_eligible: 0,
        remaining_liability: 0,
        shortfall: 0,
        spend: 0,
        shares_added: 0,
        ordinary_returned: 0,
        conditional_paid: 0,
        return_count: 0,
        created_at: 0,
        slot: 0,
    };
    r.campaign = campaign_key;
    r.paid = args.paid;
    r.eligible = args.eligible;
    r.liability = liability;
    r.remaining_eligible = args.eligible;
    r.remaining_liability = liability;
    r.shortfall = shortfall;
    r.spend = spend;
    r.shares_added = shares_added;
    r.created_at = now;
    r.slot = clock.slot;
    write_receipt(&ctx.accounts.receipt.to_account_info(), &r)?;

    let camp = &mut ctx.accounts.campaign;
    camp.liability_open = required;
    camp.liability_total = camp.liability_total.checked_add(liability).ok_or(SkybackError::MathOverflow)?;
    camp.spend_total = camp.spend_total.checked_add(spend).ok_or(SkybackError::MathOverflow)?;
    camp.shares_bought = camp.shares_bought.checked_add(shares_added).ok_or(SkybackError::MathOverflow)?;
    camp.receipts += 1;
    camp.open_receipts += 1;
    camp.paid_total = camp.paid_total.checked_add(args.paid).ok_or(SkybackError::MathOverflow)?;

    emit!(CheckoutCompleted {
        campaign: campaign_key,
        receipt: receipt_key,
        payer,
        order_hash: args.order_hash,
        paid: args.paid,
        liability,
        shortfall,
        spend,
        shares_added,
        liability_open: required,
        yes_balance: yes_after,
    });
    Ok(())
}


/// Creates the receipt PDA owned by this program. `create_account` fails if the
/// address already holds lamports and data, so a second checkout with the same
/// order hash cannot succeed.
pub(crate) fn create_receipt<'info>(
    payer: &AccountInfo<'info>,
    receipt: &AccountInfo<'info>,
    system_program: &AccountInfo<'info>,
    campaign: &Pubkey,
    order_hash: &[u8; 32],
) -> Result<u8> {
    let (expected, bump) =
        Pubkey::find_program_address(&[RECEIPT_SEED, campaign.as_ref(), order_hash], &crate::ID);
    require_keys_eq!(*receipt.key, expected, SkybackError::AccountMismatch);
    require!(receipt.data_is_empty() && receipt.lamports() == 0, SkybackError::AlreadyPaid);
    let space = 8 + Receipt::INIT_SPACE;
    let lamports = Rent::get()?.minimum_balance(space);
    let bump_bytes = [bump];
    let seeds: &[&[u8]] = &[RECEIPT_SEED, campaign.as_ref(), order_hash, &bump_bytes];
    anchor_lang::system_program::create_account(
        CpiContext::new_with_signer(
            *system_program.key,
            anchor_lang::system_program::CreateAccount { from: payer.clone(), to: receipt.clone() },
            &[seeds],
        ),
        lamports,
        space as u64,
        &crate::ID,
    )?;
    Ok(bump)
}

pub(crate) fn write_receipt(receipt: &AccountInfo, r: &Receipt) -> Result<()> {
    let mut data = receipt.try_borrow_mut_data()?;
    let mut cursor: &mut [u8] = &mut data[..];
    r.try_serialize(&mut cursor)
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct StandardArgs {
    pub order_hash: [u8; 32],
    pub paid: u64,
    pub expiry: i64,
}

#[event]
pub struct StandardCheckoutCompleted {
    pub campaign: Pubkey,
    pub receipt: Pubkey,
    pub payer: Pubkey,
    pub order_hash: [u8; 32],
    pub paid: u64,
}

#[derive(Accounts)]
#[instruction(args: StandardArgs)]
pub struct CheckoutStandard<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut,
        constraint = payer_token.owner == payer.key() @ SkybackError::AccountMismatch,
        constraint = payer_token.mint == campaign.collateral_mint @ SkybackError::AccountMismatch)]
    pub payer_token: Box<Account<'info, TokenAccount>>,
    #[account(mut, has_one = revenue_account, has_one = collateral_mint)]
    pub campaign: Box<Account<'info, Campaign>>,
    #[account(
        init,
        payer = payer,
        space = 8 + Receipt::INIT_SPACE,
        seeds = [RECEIPT_SEED, campaign.key().as_ref(), &args.order_hash],
        bump,
    )]
    pub receipt: Box<Account<'info, Receipt>>,
    #[account(mut)]
    pub revenue_account: Box<Account<'info, TokenAccount>>,
    pub collateral_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    /// CHECK: address checked.
    #[account(address = INSTRUCTIONS_ID)]
    pub instructions: UncheckedAccount<'info>,
}

pub fn checkout_standard(ctx: Context<CheckoutStandard>, args: StandardArgs) -> Result<()> {
    let clock = Clock::get()?;
    let now = clock.unix_timestamp;
    let camp = &ctx.accounts.campaign;
    let payer = ctx.accounts.payer.key();
    let campaign_key = camp.key();
    match camp.state {
        CampaignState::Active => {}
        CampaignState::Paused => return err!(SkybackError::CampaignPaused),
        _ => return err!(SkybackError::SalesClosed),
    }
    require!(now < camp.sales_close, SkybackError::SalesClosed);
    require!(now < args.expiry, SkybackError::IntentExpired);
    require!(args.paid > 0, SkybackError::InvalidConfig);
    let digest = intent::standard_digest(
        &campaign_key,
        &args.order_hash,
        &payer,
        args.paid,
        &camp.terms_hash,
        args.expiry,
        camp.issuer_generation,
    );
    intent::require_issuer_signature(&ctx.accounts.instructions.to_account_info(), &camp.issuer, &digest)?;

    token::transfer_checked(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.payer_token.to_account_info(),
                mint: ctx.accounts.collateral_mint.to_account_info(),
                to: ctx.accounts.revenue_account.to_account_info(),
                authority: ctx.accounts.payer.to_account_info(),
            },
        ),
        args.paid,
        ctx.accounts.collateral_mint.decimals,
    )?;

    let r = &mut ctx.accounts.receipt;
    r.campaign = campaign_key;
    r.order_hash = args.order_hash;
    r.payer = payer;
    r.kind = RECEIPT_STANDARD;
    r.bump = ctx.bumps.receipt;
    r.paid = args.paid;
    r.created_at = now;
    r.slot = clock.slot;
    let receipt_key = r.key();

    let camp = &mut ctx.accounts.campaign;
    camp.standard_receipts += 1;
    camp.paid_total = camp.paid_total.checked_add(args.paid).ok_or(SkybackError::MathOverflow)?;
    emit!(StandardCheckoutCompleted { campaign: campaign_key, receipt: receipt_key, payer, order_hash: args.order_hash, paid: args.paid });
    Ok(())
}
