//! Replaces `anchor_lang::prelude::*` for the vendored pm-AMM math so the crate
//! builds for native, WebAssembly and SBF without Anchor.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PmAmmError {
    MathOverflow,
    InvalidPrice,
    InvalidDuration,
    InvalidBudget,
}

pub type Result<T> = core::result::Result<T, PmAmmError>;

macro_rules! err {
    ($e:expr) => {
        Err($e)
    };
}
pub(crate) use err;
