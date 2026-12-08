import { PublicKey } from "@solana/web3.js";

export type Cluster = "devnet" | "mainnet-fork" | "localnet";

export const SKYBACK_PROGRAM_ID = new PublicKey("EdTWA5e7CWoNJ7ZnrVeQJUjgbZTJZ9Z1DVynZEJGP1dW");
export const PM_AMM_PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
export const TOKEN_METADATA_PROGRAM_ID = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
export const PROTOCOL_DAO = new PublicKey("4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph");

export const COLLATERAL_MINTS: Record<Cluster, PublicKey> = {
  devnet: new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"),
  "mainnet-fork": new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"),
  localnet: new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"),
};

export const CURRENCY_LABEL: Record<Cluster, string> = {
  devnet: "mUSDC",
  "mainnet-fork": "USDC",
  localnet: "mUSDC",
};

export const DECIMALS = 6;
export const SWAP_FEE_BPS = 200n;
export const SEED_WINDOW_SECS = 120;
export const SEED_PRICE_TOLERANCE_BPS = 50;
export const PREDICT_DEPLOYED_SHA256 = "cd12a8a7ec8a5b4e4654a17464b730086a31c864d5901ae5be43d63bb0b3a457";
export const PREDICT_SOURCE_COMMIT = "d5b407b6dbb83272e7dcd5b767270d5fd64786f1";

export const CAMPAIGN_STATES = [
  "draft",
  "market_ready",
  "active",
  "paused",
  "sales_closed",
  "resolved",
  "closed",
] as const;
export type CampaignStateName = (typeof CAMPAIGN_STATES)[number];
