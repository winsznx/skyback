use anchor_lang::prelude::*;

pub const CAMPAIGN_SEED: &[u8] = b"campaign";
pub const AUTH_SEED: &[u8] = b"auth";
pub const REFUND_SEED: &[u8] = b"refund";
pub const RECEIPT_SEED: &[u8] = b"receipt";
pub const RETURN_SEED: &[u8] = b"return";
pub const RESOLUTION_SEED: &[u8] = b"resolution";

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, PartialEq, Eq, Debug)]
pub enum CampaignState {
    Draft,
    MarketReady,
    Active,
    Paused,
    SalesClosed,
    Resolved,
    Closed,
}

pub const OUTCOME_NONE: u8 = 0;
pub const OUTCOME_YES: u8 = 1;
pub const OUTCOME_NO: u8 = 2;

pub const RESOLVED_BY_ATTESTATION: u8 = 1;
pub const RESOLVED_BY_DEFAULT: u8 = 2;

pub const RECEIPT_COVERED: u8 = 0;
pub const RECEIPT_STANDARD: u8 = 1;

#[account]
#[derive(InitSpace)]
pub struct Campaign {
    pub version: u8,
    pub bump: u8,
    pub auth_bump: u8,
    pub refund_bump: u8,
    pub state: CampaignState,
    pub outcome: u8,
    pub resolved_by: u8,
    pub claimed: bool,

    pub merchant: Pubkey,
    pub nonce: u128,
    pub revenue_account: Pubkey,
    pub issuer: Pubkey,
    pub issuer_generation: u32,
    pub attestor: Pubkey,

    pub collateral_mint: Pubkey,
    pub collateral_decimals: u8,
    pub market: Pubkey,
    pub market_id: u64,
    pub yes_mint: Pubkey,
    pub no_mint: Pubkey,
    pub vault: Pubkey,
    pub treasury_collateral: Pubkey,
    pub treasury_yes: Pubkey,
    pub treasury_no: Pubkey,
    pub refund_vault: Pubkey,

    pub terms_hash: [u8; 32],
    pub refund_bps: u16,
    pub initial_price_bps: u16,
    pub max_cost_bps: u16,

    pub sales_open: i64,
    pub sales_close: i64,
    pub obs_start: i64,
    pub obs_end: i64,
    pub review_window: i64,
    pub end_ts: i64,
    pub attest_by: i64,
    pub challenge_secs: i64,
    pub market_created_at: i64,
    pub activated_at: i64,

    pub max_liability: u64,
    pub max_spend_total: u64,
    pub max_order_liability: u64,

    pub liability_open: u64,
    pub liability_total: u64,
    pub spend_total: u64,
    pub shares_bought: u64,
    pub funded_total: u64,
    pub receipts: u64,
    pub standard_receipts: u64,
    pub open_receipts: u64,
    pub paid_total: u64,
    pub returned_total: u64,
    pub claimed_collateral: u64,
    pub refund_topups: u64,
    pub refunds_paid_count: u64,
    pub refunds_paid_total: u64,
    pub withdrawn_total: u64,
}

impl Campaign {
    pub fn is_selling_state(&self) -> bool {
        self.state == CampaignState::Active
    }

    pub fn is_unresolved(&self) -> bool {
        matches!(
            self.state,
            CampaignState::Active | CampaignState::Paused | CampaignState::SalesClosed
        )
    }
}

#[account]
#[derive(InitSpace)]
pub struct Receipt {
    pub campaign: Pubkey,
    pub order_hash: [u8; 32],
    pub payer: Pubkey,
    pub kind: u8,
    pub bump: u8,
    pub refunded: bool,
    pub paid: u64,
    pub eligible: u64,
    pub liability: u64,
    pub remaining_eligible: u64,
    pub remaining_liability: u64,
    pub shortfall: u64,
    pub spend: u64,
    pub shares_added: u64,
    pub ordinary_returned: u64,
    pub conditional_paid: u64,
    pub return_count: u16,
    pub created_at: i64,
    pub slot: u64,
}

#[account]
#[derive(InitSpace)]
pub struct ReturnRecord {
    pub receipt: Pubkey,
    pub nonce: u128,
    pub amount: u64,
    pub eligible_reduction: u64,
    pub liability_before: u64,
    pub liability_after: u64,
    pub executed_at: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct ResolutionRecord {
    pub campaign: Pubkey,
    pub evidence_hash: [u8; 32],
    pub attested_side: u8,
    pub attestations: u8,
    pub final_side: u8,
    pub resolved_by: u8,
    pub bump: u8,
    pub attested_at: i64,
    pub challenge_end: i64,
    pub resolved_at: i64,
    pub resolver: Pubkey,
}
