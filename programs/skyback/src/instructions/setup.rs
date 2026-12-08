use anchor_lang::prelude::*;
use solana_sha256_hasher::hashv;
use anchor_lang::system_program;
use anchor_spl::associated_token::{self, AssociatedToken};
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use crate::errors::SkybackError;
use crate::pm_amm::{self, MarketView, PM_AMM_ID, TOKEN_METADATA_ID};
use crate::state::*;

pub const MIN_SALES_GAP_SECS: i64 = 3_600;
pub const MIN_REVIEW_WINDOW_SECS: i64 = 3_600;
pub const MIN_ATTEST_GRACE_SECS: i64 = 3_600;
pub const MIN_CHALLENGE_SECS: i64 = 60;
pub const SEED_WINDOW_SECS: i64 = 120;
pub const SEED_PRICE_TOLERANCE_BPS: u64 = 50;

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CampaignConfig {
    pub nonce: u128,
    pub terms_hash: [u8; 32],
    pub refund_bps: u16,
    pub initial_price_bps: u16,
    pub max_cost_bps: u16,
    pub sales_open: i64,
    pub sales_close: i64,
    pub obs_start: i64,
    pub obs_end: i64,
    pub review_window: i64,
    pub attest_grace: i64,
    pub challenge_secs: i64,
    pub max_liability: u64,
    pub max_spend_total: u64,
    pub max_order_liability: u64,
    pub issuer: Pubkey,
    pub attestor: Pubkey,
}

#[event]
pub struct CampaignCreated {
    pub campaign: Pubkey,
    pub merchant: Pubkey,
    pub terms_hash: [u8; 32],
}

#[derive(Accounts)]
#[instruction(config: CampaignConfig)]
pub struct InitCampaign<'info> {
    #[account(mut)]
    pub merchant: Signer<'info>,
    #[account(
        init,
        payer = merchant,
        space = 8 + Campaign::INIT_SPACE,
        seeds = [CAMPAIGN_SEED, merchant.key().as_ref(), &config.nonce.to_le_bytes()],
        bump,
    )]
    pub campaign: Box<Account<'info, Campaign>>,
    #[account(
        init,
        payer = merchant,
        space = 8 + ResolutionRecord::INIT_SPACE,
        seeds = [RESOLUTION_SEED, campaign.key().as_ref()],
        bump,
    )]
    pub resolution: Box<Account<'info, ResolutionRecord>>,
    pub collateral_mint: Box<Account<'info, Mint>>,
    #[account(constraint = revenue_account.mint == collateral_mint.key() @ SkybackError::AccountMismatch)]
    pub revenue_account: Box<Account<'info, TokenAccount>>,
    pub system_program: Program<'info, System>,
}

pub fn init_campaign(ctx: Context<InitCampaign>, config: CampaignConfig) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let c = &config;
    require!(c.sales_open < c.sales_close, SkybackError::InvalidTimeLayout);
    require!(c.sales_close > now, SkybackError::InvalidTimeLayout);
    require!(
        c.obs_start.checked_sub(c.sales_close).ok_or(SkybackError::MathOverflow)? >= MIN_SALES_GAP_SECS,
        SkybackError::InvalidTimeLayout
    );
    require!(c.obs_start < c.obs_end, SkybackError::InvalidTimeLayout);
    require!(c.review_window >= MIN_REVIEW_WINDOW_SECS, SkybackError::InvalidTimeLayout);
    require!(c.attest_grace >= MIN_ATTEST_GRACE_SECS, SkybackError::InvalidTimeLayout);
    require!(c.challenge_secs >= MIN_CHALLENGE_SECS, SkybackError::InvalidTimeLayout);
    let end_ts = c.obs_end.checked_add(c.review_window).ok_or(SkybackError::MathOverflow)?;
    let attest_by = end_ts.checked_add(c.attest_grace).ok_or(SkybackError::MathOverflow)?;
    require!(
        c.challenge_secs < c.attest_grace,
        SkybackError::InvalidTimeLayout
    );
    require!((1..=10_000).contains(&c.refund_bps), SkybackError::InvalidConfig);
    require!((1..=10_000).contains(&c.max_cost_bps), SkybackError::InvalidConfig);
    require!((100..=9_900).contains(&c.initial_price_bps), SkybackError::InvalidConfig);
    require!(c.max_liability > 0 && c.max_spend_total > 0 && c.max_order_liability > 0, SkybackError::InvalidConfig);
    require!(c.issuer != Pubkey::default() && c.attestor != Pubkey::default(), SkybackError::InvalidConfig);

    let campaign_key = ctx.accounts.campaign.key();
    let (_, auth_bump) = Pubkey::find_program_address(&[AUTH_SEED, campaign_key.as_ref()], &crate::ID);
    let (_, refund_bump) = Pubkey::find_program_address(&[REFUND_SEED, campaign_key.as_ref()], &crate::ID);

    let camp = &mut ctx.accounts.campaign;
    camp.version = 1;
    camp.bump = ctx.bumps.campaign;
    camp.auth_bump = auth_bump;
    camp.refund_bump = refund_bump;
    camp.state = CampaignState::Draft;
    camp.merchant = ctx.accounts.merchant.key();
    camp.nonce = c.nonce;
    camp.revenue_account = ctx.accounts.revenue_account.key();
    camp.issuer = c.issuer;
    camp.issuer_generation = 1;
    camp.attestor = c.attestor;
    camp.collateral_mint = ctx.accounts.collateral_mint.key();
    camp.collateral_decimals = ctx.accounts.collateral_mint.decimals;
    camp.terms_hash = c.terms_hash;
    camp.refund_bps = c.refund_bps;
    camp.initial_price_bps = c.initial_price_bps;
    camp.max_cost_bps = c.max_cost_bps;
    camp.sales_open = c.sales_open;
    camp.sales_close = c.sales_close;
    camp.obs_start = c.obs_start;
    camp.obs_end = c.obs_end;
    camp.review_window = c.review_window;
    camp.end_ts = end_ts;
    camp.attest_by = attest_by;
    camp.challenge_secs = c.challenge_secs;
    camp.max_liability = c.max_liability;
    camp.max_spend_total = c.max_spend_total;
    camp.max_order_liability = c.max_order_liability;

    let res = &mut ctx.accounts.resolution;
    res.campaign = campaign_key;
    res.bump = ctx.bumps.resolution;

    emit!(CampaignCreated { campaign: campaign_key, merchant: camp.merchant, terms_hash: c.terms_hash });
    Ok(())
}

/// Deterministic pm-AMM market id for a campaign.
pub fn derive_market_id(campaign: &Pubkey) -> u64 {
    let h = hashv(&[b"skyback/market", campaign.as_ref()]).to_bytes();
    u64::from_le_bytes(h[..8].try_into().unwrap())
}

#[event]
pub struct MarketCreated {
    pub campaign: Pubkey,
    pub market: Pubkey,
    pub market_id: u64,
    pub end_ts: i64,
    pub created_at: i64,
}

#[derive(Accounts)]
pub struct CreateMarket<'info> {
    #[account(mut)]
    pub merchant: Signer<'info>,
    #[account(mut, has_one = merchant, has_one = collateral_mint)]
    pub campaign: Box<Account<'info, Campaign>>,
    /// CHECK: system-owned PDA with no data; pm-AMM market authority and payer.
    #[account(mut, seeds = [AUTH_SEED, campaign.key().as_ref()], bump = campaign.auth_bump)]
    pub campaign_authority: UncheckedAccount<'info>,
    /// CHECK: created by pm-AMM; address checked against the derived market id.
    #[account(mut)]
    pub market: UncheckedAccount<'info>,
    pub collateral_mint: Box<Account<'info, Mint>>,
    /// CHECK: created by pm-AMM (seeds checked there).
    #[account(mut)]
    pub yes_mint: UncheckedAccount<'info>,
    /// CHECK: created by pm-AMM.
    #[account(mut)]
    pub no_mint: UncheckedAccount<'info>,
    /// CHECK: created by pm-AMM.
    #[account(mut)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: created by Metaplex inside pm-AMM.
    #[account(mut)]
    pub yes_metadata: UncheckedAccount<'info>,
    /// CHECK: created by Metaplex inside pm-AMM.
    #[account(mut)]
    pub no_metadata: UncheckedAccount<'info>,
    /// CHECK: associated token account created here for the campaign authority.
    #[account(mut)]
    pub treasury_collateral: UncheckedAccount<'info>,
    /// CHECK: associated token account created here.
    #[account(mut)]
    pub treasury_yes: UncheckedAccount<'info>,
    /// CHECK: associated token account created here.
    #[account(mut)]
    pub treasury_no: UncheckedAccount<'info>,
    /// CHECK: system-owned PDA that owns the refund vault.
    #[account(seeds = [REFUND_SEED, campaign.key().as_ref()], bump = campaign.refund_bump)]
    pub refund_authority: UncheckedAccount<'info>,
    /// CHECK: associated token account created here.
    #[account(mut)]
    pub refund_vault: UncheckedAccount<'info>,
    /// CHECK: address checked.
    #[account(address = TOKEN_METADATA_ID)]
    pub token_metadata_program: UncheckedAccount<'info>,
    /// CHECK: address checked.
    #[account(address = PM_AMM_ID)]
    pub pm_amm_program: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

fn create_ata<'info>(
    payer: &AccountInfo<'info>,
    ata: &AccountInfo<'info>,
    owner: &AccountInfo<'info>,
    mint: &AccountInfo<'info>,
    ctx_programs: (&AccountInfo<'info>, &AccountInfo<'info>, &AccountInfo<'info>),
) -> Result<()> {
    let (ata_program, system, token) = ctx_programs;
    let expected = anchor_spl::associated_token::get_associated_token_address(owner.key, mint.key);
    require_keys_eq!(*ata.key, expected, SkybackError::AccountMismatch);
    associated_token::create_idempotent(CpiContext::new(
        *ata_program.key,
        associated_token::Create {
            payer: payer.clone(),
            associated_token: ata.clone(),
            authority: owner.clone(),
            mint: mint.clone(),
            system_program: system.clone(),
            token_program: token.clone(),
        },
    ))
}

pub fn create_market(ctx: Context<CreateMarket>, name: String, rent_lamports: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(ctx.accounts.campaign.state == CampaignState::Draft, SkybackError::InvalidState);
    require!(!name.is_empty() && name.len() <= 64, SkybackError::InvalidConfig);
    require!(now < ctx.accounts.campaign.sales_close, SkybackError::SalesClosed);

    let campaign_key = ctx.accounts.campaign.key();
    let market_id = derive_market_id(&campaign_key);
    let (market_key, _) = pm_amm::market_pda(market_id);
    require_keys_eq!(ctx.accounts.market.key(), market_key, SkybackError::WrongMarket);

    if rent_lamports > 0 {
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                system_program::Transfer {
                    from: ctx.accounts.merchant.to_account_info(),
                    to: ctx.accounts.campaign_authority.to_account_info(),
                },
            ),
            rent_lamports,
        )?;
    }

    let auth_bump = [ctx.accounts.campaign.auth_bump];
    let seeds: &[&[u8]] = &[AUTH_SEED, campaign_key.as_ref(), &auth_bump];
    let a = &ctx.accounts;
    pm_amm::initialize_market(
        &a.campaign_authority.to_account_info(),
        &a.market.to_account_info(),
        &a.collateral_mint.to_account_info(),
        &a.yes_mint.to_account_info(),
        &a.no_mint.to_account_info(),
        &a.vault.to_account_info(),
        &a.yes_metadata.to_account_info(),
        &a.no_metadata.to_account_info(),
        &a.token_metadata_program.to_account_info(),
        &a.system_program.to_account_info(),
        &a.token_program.to_account_info(),
        &a.rent.to_account_info(),
        &a.pm_amm_program.to_account_info(),
        market_id,
        a.campaign.end_ts,
        &name,
        a.campaign.initial_price_bps,
        &[seeds],
    )?;

    let view = MarketView::load(&a.market.to_account_info())?;
    require_keys_eq!(view.authority, a.campaign_authority.key(), SkybackError::WrongMarket);
    require_keys_eq!(view.yes_mint, a.yes_mint.key(), SkybackError::WrongMarket);
    require_keys_eq!(view.no_mint, a.no_mint.key(), SkybackError::WrongMarket);
    require_keys_eq!(view.vault, a.vault.key(), SkybackError::WrongMarket);

    let payer = a.merchant.to_account_info();
    let auth = a.campaign_authority.to_account_info();
    let programs = (
        &a.associated_token_program.to_account_info(),
        &a.system_program.to_account_info(),
        &a.token_program.to_account_info(),
    );
    let (p0, p1, p2) = (programs.0.clone(), programs.1.clone(), programs.2.clone());
    create_ata(&payer, &a.treasury_collateral.to_account_info(), &auth, &a.collateral_mint.to_account_info(), (&p0, &p1, &p2))?;
    create_ata(&payer, &a.treasury_yes.to_account_info(), &auth, &a.yes_mint.to_account_info(), (&p0, &p1, &p2))?;
    create_ata(&payer, &a.treasury_no.to_account_info(), &auth, &a.no_mint.to_account_info(), (&p0, &p1, &p2))?;
    create_ata(
        &payer,
        &a.refund_vault.to_account_info(),
        &a.refund_authority.to_account_info(),
        &a.collateral_mint.to_account_info(),
        (&p0, &p1, &p2),
    )?;

    let treasury_collateral = a.treasury_collateral.key();
    let treasury_yes = a.treasury_yes.key();
    let treasury_no = a.treasury_no.key();
    let refund_vault = a.refund_vault.key();
    let yes_mint = a.yes_mint.key();
    let no_mint = a.no_mint.key();
    let vault = a.vault.key();
    let end_ts = a.campaign.end_ts;

    let camp = &mut ctx.accounts.campaign;
    camp.market = market_key;
    camp.market_id = market_id;
    camp.yes_mint = yes_mint;
    camp.no_mint = no_mint;
    camp.vault = vault;
    camp.treasury_collateral = treasury_collateral;
    camp.treasury_yes = treasury_yes;
    camp.treasury_no = treasury_no;
    camp.refund_vault = refund_vault;
    camp.market_created_at = now;
    camp.state = CampaignState::MarketReady;

    emit!(MarketCreated { campaign: campaign_key, market: market_key, market_id, end_ts, created_at: now });
    Ok(())
}

#[event]
pub struct TreasuryFunded {
    pub campaign: Pubkey,
    pub funder: Pubkey,
    pub amount: u64,
    pub refund_vault: bool,
}

#[derive(Accounts)]
pub struct FundTreasury<'info> {
    pub funder: Signer<'info>,
    #[account(mut, constraint = funder_account.owner == funder.key() @ SkybackError::AccountMismatch,
        constraint = funder_account.mint == campaign.collateral_mint @ SkybackError::AccountMismatch)]
    pub funder_account: Box<Account<'info, TokenAccount>>,
    #[account(mut, has_one = collateral_mint)]
    pub campaign: Box<Account<'info, Campaign>>,
    /// CHECK: must equal the campaign's treasury collateral or refund vault, checked in handler.
    #[account(mut)]
    pub destination: UncheckedAccount<'info>,
    pub collateral_mint: Box<Account<'info, Mint>>,
    pub token_program: Program<'info, Token>,
}

fn fund_into(ctx: Context<FundTreasury>, amount: u64, refund_vault: bool) -> Result<()> {
    require!(amount > 0, SkybackError::InvalidConfig);
    let camp = &ctx.accounts.campaign;
    let expected = if refund_vault { camp.refund_vault } else { camp.treasury_collateral };
    require!(expected != Pubkey::default(), SkybackError::InvalidState);
    require_keys_eq!(ctx.accounts.destination.key(), expected, SkybackError::AccountMismatch);
    if refund_vault {
        require!(camp.state != CampaignState::Closed, SkybackError::InvalidState);
    } else {
        require!(
            matches!(camp.state, CampaignState::MarketReady | CampaignState::Active | CampaignState::Paused),
            SkybackError::InvalidState
        );
    }
    token::transfer_checked(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.funder_account.to_account_info(),
                mint: ctx.accounts.collateral_mint.to_account_info(),
                to: ctx.accounts.destination.to_account_info(),
                authority: ctx.accounts.funder.to_account_info(),
            },
        ),
        amount,
        ctx.accounts.collateral_mint.decimals,
    )?;
    let campaign_key = ctx.accounts.campaign.key();
    let camp = &mut ctx.accounts.campaign;
    if refund_vault {
        camp.refund_topups = camp.refund_topups.checked_add(amount).ok_or(SkybackError::MathOverflow)?;
    } else {
        camp.funded_total = camp.funded_total.checked_add(amount).ok_or(SkybackError::MathOverflow)?;
    }
    emit!(TreasuryFunded { campaign: campaign_key, funder: ctx.accounts.funder.key(), amount, refund_vault });
    Ok(())
}

pub fn fund_treasury(ctx: Context<FundTreasury>, amount: u64) -> Result<()> {
    fund_into(ctx, amount, false)
}

pub fn top_up_refunds(ctx: Context<FundTreasury>, amount: u64) -> Result<()> {
    fund_into(ctx, amount, true)
}

#[event]
pub struct CampaignActivated {
    pub campaign: Pubkey,
    pub opened_price_micros: u64,
    pub at: i64,
}

#[derive(Accounts)]
pub struct Activate<'info> {
    pub merchant: Signer<'info>,
    #[account(mut, has_one = merchant, has_one = market, has_one = treasury_collateral)]
    pub campaign: Box<Account<'info, Campaign>>,
    /// CHECK: decoded and validated against the campaign in the handler.
    pub market: UncheckedAccount<'info>,
    pub treasury_collateral: Box<Account<'info, TokenAccount>>,
}

pub fn activate(ctx: Context<Activate>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let camp = &ctx.accounts.campaign;
    require!(camp.state == CampaignState::MarketReady, SkybackError::InvalidState);
    require!(now < camp.sales_close, SkybackError::SalesClosed);
    require!(now - camp.market_created_at <= SEED_WINDOW_SECS, SkybackError::SeedWindowPassed);

    let campaign_key = camp.key();
    let (auth, _) = Pubkey::find_program_address(&[AUTH_SEED, campaign_key.as_ref()], &crate::ID);
    let m = MarketView::load(&ctx.accounts.market.to_account_info())?;
    require_keys_eq!(m.authority, auth, SkybackError::WrongMarket);
    require!(m.end_ts == camp.end_ts, SkybackError::WrongMarket);
    require_keys_eq!(m.collateral_mint, camp.collateral_mint, SkybackError::WrongMarket);
    require_keys_eq!(m.yes_mint, camp.yes_mint, SkybackError::WrongMarket);
    require_keys_eq!(m.no_mint, camp.no_mint, SkybackError::WrongMarket);
    require_keys_eq!(m.vault, camp.vault, SkybackError::WrongMarket);
    require!(!m.resolved, SkybackError::WrongMarket);
    require!(m.group == Pubkey::default(), SkybackError::WrongMarket);
    require!(m.l_zero > 0 && m.total_lp_shares > 0, SkybackError::NoLiquidity);
    require!(ctx.accounts.treasury_collateral.amount > 0, SkybackError::TreasuryNotFunded);

    let price = m.quote_state().price_micros(now).map_err(|_| SkybackError::NoLiquidity)?;
    let target = camp.initial_price_bps as u64 * 100;
    let diff = price.abs_diff(target);
    require!(diff <= SEED_PRICE_TOLERANCE_BPS * 100, SkybackError::SeedPriceMismatch);

    let camp = &mut ctx.accounts.campaign;
    camp.state = CampaignState::Active;
    camp.activated_at = now;
    emit!(CampaignActivated { campaign: campaign_key, opened_price_micros: price, at: now });
    Ok(())
}

#[derive(Accounts)]
pub struct MerchantOnly<'info> {
    pub merchant: Signer<'info>,
    #[account(mut, has_one = merchant)]
    pub campaign: Box<Account<'info, Campaign>>,
}

#[event]
pub struct CampaignStateChanged {
    pub campaign: Pubkey,
    pub state: u8,
    pub at: i64,
}

pub fn pause(ctx: Context<MerchantOnly>) -> Result<()> {
    let camp = &mut ctx.accounts.campaign;
    require!(camp.state == CampaignState::Active, SkybackError::InvalidState);
    camp.state = CampaignState::Paused;
    emit!(CampaignStateChanged { campaign: camp.key(), state: camp.state as u8, at: Clock::get()?.unix_timestamp });
    Ok(())
}

pub fn resume(ctx: Context<MerchantOnly>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let camp = &mut ctx.accounts.campaign;
    require!(camp.state == CampaignState::Paused, SkybackError::InvalidState);
    require!(now < camp.sales_close, SkybackError::SalesClosed);
    camp.state = CampaignState::Active;
    emit!(CampaignStateChanged { campaign: camp.key(), state: camp.state as u8, at: now });
    Ok(())
}

#[event]
pub struct KeyRotated {
    pub campaign: Pubkey,
    pub role: u8,
    pub key: Pubkey,
    pub generation: u32,
}

pub fn set_issuer(ctx: Context<MerchantOnly>, issuer: Pubkey) -> Result<()> {
    require!(issuer != Pubkey::default(), SkybackError::InvalidConfig);
    let camp = &mut ctx.accounts.campaign;
    require!(camp.state != CampaignState::Closed, SkybackError::InvalidState);
    camp.issuer = issuer;
    camp.issuer_generation = camp.issuer_generation.checked_add(1).ok_or(SkybackError::MathOverflow)?;
    emit!(KeyRotated { campaign: camp.key(), role: 0, key: issuer, generation: camp.issuer_generation });
    Ok(())
}

pub fn set_attestor(ctx: Context<MerchantOnly>, attestor: Pubkey) -> Result<()> {
    require!(attestor != Pubkey::default(), SkybackError::InvalidConfig);
    let now = Clock::get()?.unix_timestamp;
    let camp = &mut ctx.accounts.campaign;
    require!(camp.state != CampaignState::Resolved && camp.state != CampaignState::Closed, SkybackError::InvalidState);
    // The attestor cannot be swapped once the market has ended, so an
    // attestation in progress cannot be replaced by a merchant-chosen key.
    require!(now < camp.end_ts, SkybackError::AttestationLocked);
    camp.attestor = attestor;
    emit!(KeyRotated { campaign: camp.key(), role: 1, key: attestor, generation: camp.issuer_generation });
    Ok(())
}

pub fn set_caps(
    ctx: Context<MerchantOnly>,
    max_liability: u64,
    max_spend_total: u64,
    max_order_liability: u64,
    max_cost_bps: u16,
) -> Result<()> {
    let camp = &mut ctx.accounts.campaign;
    require!(camp.state != CampaignState::Closed, SkybackError::InvalidState);
    require!(
        max_liability <= camp.max_liability
            && max_spend_total <= camp.max_spend_total
            && max_order_liability <= camp.max_order_liability
            && max_cost_bps <= camp.max_cost_bps,
        SkybackError::CapsCanOnlyTighten
    );
    require!(
        max_liability >= camp.liability_open && max_spend_total >= camp.spend_total && max_order_liability > 0 && max_cost_bps > 0,
        SkybackError::CapsCanOnlyTighten
    );
    camp.max_liability = max_liability;
    camp.max_spend_total = max_spend_total;
    camp.max_order_liability = max_order_liability;
    camp.max_cost_bps = max_cost_bps;
    Ok(())
}

#[derive(Accounts)]
pub struct Permissionless<'info> {
    pub caller: Signer<'info>,
    #[account(mut)]
    pub campaign: Box<Account<'info, Campaign>>,
}

pub fn close_sales(ctx: Context<Permissionless>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let camp = &mut ctx.accounts.campaign;
    require!(now >= camp.sales_close, SkybackError::TooEarly);
    require!(
        matches!(camp.state, CampaignState::Active | CampaignState::Paused),
        SkybackError::InvalidState
    );
    camp.state = CampaignState::SalesClosed;
    emit!(CampaignStateChanged { campaign: camp.key(), state: camp.state as u8, at: now });
    Ok(())
}
