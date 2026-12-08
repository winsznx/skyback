/** Skyback program error codes (Anchor custom errors start at 6000), in program order. */
export const SKYBACK_ERRORS = [
  "CoverNotAvailable",
  "SpendCapExceeded",
  "SalesClosed",
  "IntentExpired",
  "IntentInvalid",
  "AlreadyPaid",
  "CampaignPaused",
  "WrongMarket",
  "InvalidTimeLayout",
  "InvalidConfig",
  "InvalidState",
  "ZeroLiability",
  "LiabilityCapExceeded",
  "OrderCapExceeded",
  "SeedWindowPassed",
  "SeedPriceMismatch",
  "NoLiquidity",
  "TreasuryNotFunded",
  "TooEarly",
  "AttestationLocked",
  "NotAttested",
  "AlreadyAttested",
  "RefundNotDue",
  "RefundAwaitingFunds",
  "RefundsOpen",
  "NotClaimed",
  "CapsCanOnlyTighten",
  "ReturnExceedsPaid",
  "WrongDestination",
  "MathOverflow",
  "InvalidSide",
  "WithdrawNotAllowed",
  "AccountMismatch",
] as const;
export type SkybackErrorName = (typeof SKYBACK_ERRORS)[number];

export function skybackErrorName(code: number): SkybackErrorName | null {
  return SKYBACK_ERRORS[code - 6000] ?? null;
}

/** One line of customer copy per error (section 0.6.5). */
export const CUSTOMER_COPY: Partial<Record<SkybackErrorName, string>> = {
  CoverNotAvailable: "Cover not available.",
  SpendCapExceeded: "This promotion has reached its cover budget.",
  SalesClosed: "Sales for this promotion have closed.",
  IntentExpired: "This checkout expired. Nothing was charged.",
  IntentInvalid: "This checkout link is not valid. Nothing was charged.",
  AlreadyPaid: "This order is already paid.",
  CampaignPaused: "This promotion is paused. Nothing was charged.",
  WrongMarket: "This promotion is temporarily unavailable. No payment was taken.",
  LiabilityCapExceeded: "Cover not available.",
  OrderCapExceeded: "This order is over the promotion's limit.",
};

/** Extracts a Skyback error name from a transaction error object or log lines. */
export function parseSkybackError(err: unknown, logs?: string[] | null): SkybackErrorName | null {
  const custom = (err as { InstructionError?: [number, { Custom?: number }] } | null)?.InstructionError?.[1]?.Custom;
  if (typeof custom === "number") {
    const n = skybackErrorName(custom);
    if (n) return n;
  }
  for (const line of logs ?? []) {
    const m = line.match(/Error Code: (\w+)/);
    if (m && (SKYBACK_ERRORS as readonly string[]).includes(m[1]!)) return m[1] as SkybackErrorName;
  }
  return null;
}
