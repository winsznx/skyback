/**
 * Shapes returned by the Skyback API (services/backend) and consumed by the web
 * app. Money is a decimal string of base units (6 decimals). Times are unix
 * seconds as numbers. `null` means Unknown, never zero.
 */

export type Amount = string;
export type ClusterLabel = "devnet" | "fork";

export interface ApiError {
  error: { code: string; message: string; requestId: string; retryable: boolean; details?: unknown };
}

export interface ChainStamp {
  slot: number | null;
  readAt: number;
}

export interface CampaignTermsView {
  merchantName: string;
  merchantLogoUrl: string | null;
  itemLabel: string;
  headline: string;
  stationId: string;
  stationName: string;
  timezone: string;
  comparator: "ANY_AT_OR_ABOVE" | "ANY_AT_OR_BELOW";
  thresholdMilliC: string;
  obsStart: number;
  obsEnd: number;
  salesOpen: number;
  salesClose: number;
  endTs: number;
  attestBy: number;
  challengeSecs: number;
  refundBps: number;
  maxCostBps: number;
  termsHash: string;
  termsCanonical: Record<string, string>;
}

export type CampaignStateView =
  | "draft"
  | "market_ready"
  | "active"
  | "paused"
  | "sales_closed"
  | "resolved"
  | "closed";

/** Merchant-facing grouping (0.6.6): Draft, Selling, Waiting for weather, Needs attention, Done. */
export type CampaignQueueTag = "draft" | "selling" | "waiting" | "attention" | "done";

export interface CoverView {
  liabilityOpen: Amount;
  yesBalance: Amount;
  /** Refund value still coverable at or below the cost ceiling. */
  capacity: Amount | null;
  /** capacity / (capacity + liabilityOpen), basis points. */
  roomBps: number | null;
  priceMicros: string | null;
  stamp: ChainStamp;
}

export interface CampaignPublic {
  id: string;
  address: string;
  cluster: ClusterLabel;
  state: CampaignStateView;
  outcome: "none" | "yes" | "no";
  resolvedBy: "none" | "attestation" | "default";
  terms: CampaignTermsView;
  market: string;
  authority: string;
  cover: CoverView;
  counts: {
    receipts: number;
    refundsPaid: number;
    paidTotal: Amount;
    liabilityTotal: Amount;
    spendTotal: Amount;
    sharesBought: Amount;
  };
  /** The demo checkout item for this campaign, if it has a public link. */
  checkout: CheckoutOffer | null;
  liquidityDisclosure: string;
  demoRole: "live" | "rollback" | "finished-yes" | "finished-no" | "waiting" | "default" | null;
  latestSignature: string | null;
}

export interface CheckoutOffer {
  linkId: string;
  itemLabel: string;
  paid: Amount;
  eligible: Amount;
  refund: Amount;
  currency: string;
  expiresAt: number | null;
}

export interface QuoteView {
  orderId: string;
  shortfall: Amount;
  input: Amount;
  expectedCost: Amount;
  fee: Amount;
  networkFeeLamports: number;
  expiresAt: number;
  slot: number;
  coverAvailable: boolean;
  reason: string | null;
}

export interface TransactionPlan {
  orderId: string;
  transaction: string;
  format: "legacy" | "v0";
  sizeBytes: number;
  blockhash: string;
  lastValidBlockHeight: number;
  expectedSigners: string[];
  receipt: string;
  quote: QuoteView;
}

export interface FourNumbers {
  customer: Amount | null;
  shop: Amount | null;
  cover: Amount | null;
  receipts: number | null;
}

export interface OrderStatus {
  orderId: string;
  state: "created" | "quoted" | "submitted" | "confirmed" | "finalized" | "failed" | "unknown" | "expired";
  signature: string | null;
  error: string | null;
  errorCopy: string | null;
  receiptToken: string | null;
  before: FourNumbers | null;
  after: FourNumbers | null;
  deltas: { customer: Amount; shop: Amount; cover: Amount; receipts: number } | null;
  shortfall: Amount | null;
  networkFeeLamports: number | null;
}

export type ReceiptStatus =
  | "waiting"
  | "evidence_late"
  | "hit_refund_due"
  | "hit_refunded"
  | "refund_awaiting_funds"
  | "missed"
  | "standard"
  | "default_resolved";

export interface ReceiptPublic {
  token: string;
  address: string;
  cluster: ClusterLabel;
  campaign: CampaignPublic;
  kind: "covered" | "standard";
  status: ReceiptStatus;
  statusLine: string;
  paid: Amount;
  refundPromise: Amount;
  refundPaid: Amount;
  ordinaryReturned: Amount;
  signature: string;
  refundSignature: string | null;
  createdAt: number;
  evidence: EvidenceSummary | null;
  refundDue: boolean;
}

export interface EvidenceSummary {
  label: "live" | "historical-replay";
  readings: number;
  rejected: number;
  extremeMilliC: string | null;
  extremeAt: string | null;
  evidenceHash: string;
  evaluatedSide: "yes" | "no" | null;
  complete: boolean;
  reasons: string[];
  rawUrl: string;
  attestedAt: number | null;
  attestSignature: string | null;
  challengeEnd: number | null;
  resolvedAt: number | null;
  resolveSignature: string | null;
}

export interface VerifyView {
  signature: string;
  cluster: ClusterLabel;
  isSkyback: boolean;
  ok: boolean;
  error: string | null;
  slot: number;
  blockTime: number | null;
  sizeBytes: number | null;
  computeUnits: number | null;
  instructions: { index: number; program: string; name: string; units: number | null }[];
  balances: { account: string; owner: string | null; label: string; before: Amount; after: Amount; delta: Amount }[];
  rails: FourNumbers & { deltas: OrderStatus["deltas"] };
  kind: "checkout" | "checkout_standard" | "refund" | "other";
}

export interface StatsView {
  cluster: "devnet";
  lastIndexedSlot: number | null;
  computedAt: number;
  checkouts: number;
  customerWallets: number;
  /** Payers not on the internal list. */
  externalWallets: number;
  /** Outside wallets not funded by Skyback's faucet. */
  selfFundedWallets: number;
  swaps: number;
  volume: Amount;
  feesDao: Amount;
  feesCampaign: Amount;
  campaigns: number;
  activeCampaigns: number;
  markets: number;
  refundsPaid: number;
  refundsPaidAmount: Amount;
  receiptsWithSwap: number;
  receiptsCoveredBySurplus: number;
  internalWallets: string[];
}

export interface MerchantSession {
  userId: string;
  wallet: string | null;
  email: string | null;
  orgs: { id: string; name: string; role: "owner" | "finance" | "operator" | "resolver" }[];
  activeOrgId: string | null;
}
