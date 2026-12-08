//! Order intents. The order issuer signs a 32 byte digest off chain; the
//! transaction carries an Ed25519 verify instruction immediately before the
//! Skyback instruction, and the program recomputes the digest from its own
//! arguments. A customer therefore cannot change the payer, the amounts, the
//! terms or the spend limit without breaking the signature.

use anchor_lang::prelude::*;
use solana_instructions_sysvar::{load_current_index_checked, load_instruction_at_checked};
use solana_sdk_ids::ed25519_program;
use solana_sha256_hasher::hashv;

use crate::errors::SkybackError;

pub const ORDER_DOMAIN: &[u8] = b"skyback/order/2026-12";
pub const STANDARD_DOMAIN: &[u8] = b"skyback/order-standard/2026-12";

#[allow(clippy::too_many_arguments)]
pub fn covered_digest(
    campaign: &Pubkey,
    order_hash: &[u8; 32],
    payer: &Pubkey,
    paid: u64,
    eligible: u64,
    terms_hash: &[u8; 32],
    expiry: i64,
    issuer_generation: u32,
    max_spend: u64,
) -> [u8; 32] {
    hashv(&[
        ORDER_DOMAIN,
        crate::ID.as_ref(),
        campaign.as_ref(),
        order_hash,
        payer.as_ref(),
        &paid.to_le_bytes(),
        &eligible.to_le_bytes(),
        terms_hash,
        &expiry.to_le_bytes(),
        &issuer_generation.to_le_bytes(),
        &max_spend.to_le_bytes(),
    ])
    .to_bytes()
}

#[allow(clippy::too_many_arguments)]
pub fn standard_digest(
    campaign: &Pubkey,
    order_hash: &[u8; 32],
    payer: &Pubkey,
    paid: u64,
    terms_hash: &[u8; 32],
    expiry: i64,
    issuer_generation: u32,
) -> [u8; 32] {
    hashv(&[
        STANDARD_DOMAIN,
        crate::ID.as_ref(),
        campaign.as_ref(),
        order_hash,
        payer.as_ref(),
        &paid.to_le_bytes(),
        terms_hash,
        &expiry.to_le_bytes(),
        &issuer_generation.to_le_bytes(),
    ])
    .to_bytes()
}

/// Requires the instruction immediately before the current one to be a single
/// Ed25519 verification of `digest` by `issuer`, with every offset pointing into
/// that same instruction.
pub fn require_issuer_signature(
    instructions_sysvar: &AccountInfo,
    issuer: &Pubkey,
    digest: &[u8; 32],
) -> Result<()> {
    let current = load_current_index_checked(instructions_sysvar)?;
    require!(current > 0, SkybackError::IntentInvalid);
    let ix = load_instruction_at_checked((current - 1) as usize, instructions_sysvar)?;
    require_keys_eq!(ix.program_id, ed25519_program::ID, SkybackError::IntentInvalid);
    require!(ix.accounts.is_empty(), SkybackError::IntentInvalid);
    let d = &ix.data;
    require!(d.len() >= 16 && d[0] == 1, SkybackError::IntentInvalid);
    let rd = |o: usize| u16::from_le_bytes([d[o], d[o + 1]]);
    let sig_offset = rd(2) as usize;
    let sig_ix = rd(4);
    let pk_offset = rd(6) as usize;
    let pk_ix = rd(8);
    let msg_offset = rd(10) as usize;
    let msg_size = rd(12) as usize;
    let msg_ix = rd(14);
    require!(
        sig_ix == u16::MAX && pk_ix == u16::MAX && msg_ix == u16::MAX,
        SkybackError::IntentInvalid
    );
    require!(msg_size == 32, SkybackError::IntentInvalid);
    require!(
        sig_offset.checked_add(64).is_some_and(|e| e <= d.len())
            && pk_offset.checked_add(32).is_some_and(|e| e <= d.len())
            && msg_offset.checked_add(32).is_some_and(|e| e <= d.len()),
        SkybackError::IntentInvalid
    );
    require!(&d[pk_offset..pk_offset + 32] == issuer.as_ref(), SkybackError::IntentInvalid);
    require!(&d[msg_offset..msg_offset + 32] == digest, SkybackError::IntentInvalid);
    Ok(())
}
