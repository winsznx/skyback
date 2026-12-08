use anchor_lang::prelude::*;

#[error_code]
pub enum SkybackError {
    #[msg("Cover not available within the campaign's cost limit")]
    CoverNotAvailable,
    #[msg("Spend cap exceeded")]
    SpendCapExceeded,
    #[msg("Sales are closed")]
    SalesClosed,
    #[msg("Order intent expired")]
    IntentExpired,
    #[msg("Order intent is not signed by the current issuer")]
    IntentInvalid,
    #[msg("Already paid")]
    AlreadyPaid,
    #[msg("Campaign is paused")]
    CampaignPaused,
    #[msg("Market does not match the campaign")]
    WrongMarket,
    #[msg("Invalid time layout")]
    InvalidTimeLayout,
    #[msg("Invalid campaign configuration")]
    InvalidConfig,
    #[msg("Campaign is not in the required state")]
    InvalidState,
    #[msg("Zero refund liability")]
    ZeroLiability,
    #[msg("Liability cap exceeded")]
    LiabilityCapExceeded,
    #[msg("Order liability cap exceeded")]
    OrderCapExceeded,
    #[msg("Seed window passed: the pool was not seeded within 120 seconds of market creation")]
    SeedWindowPassed,
    #[msg("Opened price differs from the chosen seed price")]
    SeedPriceMismatch,
    #[msg("Pool has no liquidity")]
    NoLiquidity,
    #[msg("Treasury is not funded")]
    TreasuryNotFunded,
    #[msg("Too early")]
    TooEarly,
    #[msg("Attestation window is closed")]
    AttestationLocked,
    #[msg("No attestation exists")]
    NotAttested,
    #[msg("An attestation exists")]
    AlreadyAttested,
    #[msg("Refund is not due")]
    RefundNotDue,
    #[msg("Refund vault has too little to pay this refund")]
    RefundAwaitingFunds,
    #[msg("Refunds are still open")]
    RefundsOpen,
    #[msg("Proceeds not claimed yet")]
    NotClaimed,
    #[msg("Caps can only be tightened")]
    CapsCanOnlyTighten,
    #[msg("Return exceeds what was paid")]
    ReturnExceedsPaid,
    #[msg("Wrong destination account")]
    WrongDestination,
    #[msg("Arithmetic overflow")]
    MathOverflow,
    #[msg("Invalid side")]
    InvalidSide,
    #[msg("Withdrawal not allowed")]
    WithdrawNotAllowed,
    #[msg("Account does not match the campaign")]
    AccountMismatch,
}
