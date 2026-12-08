// Response shapes are owned by packages/core (api-types.ts). Re-exported here so app code
// has one import path; type-only, nothing from core lands in the client bundle.
export type * from "../../../packages/core/src/api-types";
import type { CampaignPublic, CheckoutOffer, CampaignQueueTag, EvidenceSummary } from "../../../packages/core/src/api-types";

export interface HomeView {
  live: CampaignPublic | null;
  rollback: CampaignPublic | null;
  finishedYes: { campaign: CampaignPublic; receiptToken: string } | null;
  finishedNo: { campaign: CampaignPublic; receiptToken: string } | null;
  waiting: CampaignPublic | null;
  defaultResolved: { campaign: CampaignPublic; receiptToken: string } | null;
  latestCheckoutSignature: string | null;
}

export interface CheckoutView {
  campaign: CampaignPublic;
  offer: CheckoutOffer;
}

export interface SessionView {
  orderId: string;
  sessionToken: string;
  quote: import("../../../packages/core/src/api-types").QuoteView;
  reference?: string;
}

export interface DemoStatus {
  payable: boolean;
  campaignId: string | null;
  salesClose: number | null;
}

export interface WalletStatus {
  role: string;
  address: string;
  sol: number | null;
  collateral: string | null;
}

export interface StatusView {
  demos: { live: DemoStatus; rollback: DemoStatus };
  wallets: WalletStatus[];
  cluster: string;
  slot: number | null;
  rpcOk: boolean;
  workerOk: boolean;
  lastIndexedSlot: number | null;
  programId: string;
  pmAmmProgramId: string;
  predictHash: string;
  skybackUpgradeAuthority: string | null;
  notes: string[];
}

export interface SaleRow {
  receipt: string;
  payer: string;
  paid: string;
  liability: string;
  shortfall: string;
  spend: string;
  signature: string;
  createdAt: number;
  kind: "covered" | "standard";
  state: string;
}

export interface RefundRow {
  receipt: string;
  payer: string;
  due: string;
  paid: string;
  state: "due" | "paid" | "waiting_for_funds" | "not_due";
  signature: string | null;
}

export interface MerchantCampaign extends CampaignPublic {
  queueTag: CampaignQueueTag;
  costSoFar: string;
}

export interface CampaignDetail extends CampaignPublic {
  queueTag: CampaignQueueTag;
  sales: SaleRow[];
  refunds: RefundRow[];
  evidence: EvidenceSummary | null;
  timeline: { at: number; label: string; signature: string | null }[];
  links: CheckoutOffer[];
}

export interface PlanView {
  transaction: string;
  expectedSigners: string[];
  description: string;
}

export interface SubmitView {
  signature: string;
  ok: boolean;
  error: string | null;
  errorCopy: string | null;
}

export interface LandingView {
  station: { stationId: string; celsius: number; at: string | null } | null;
  live: CampaignPublic | null;
  odds: { station: string; ghcnId: string; hits: number; days: number; firstYear: number; lastYear: number; halfWindowDays: number; oddsBps: number; method: string } | null;
  costCurve: { sales: number; refunds: string; cost: string | null }[];
  checkoutProof: import("../../../packages/core/src/api-types").VerifyView | null;
  failureProof: import("../../../packages/core/src/api-types").VerifyView | null;
  finished: { campaign: CampaignPublic; receiptToken: string | null; series: { t: number; milliC: string }[] } | null;
  stats: import("../../../packages/core/src/api-types").StatsView;
  programId: string;
  pmAmmProgramId: string;
}
