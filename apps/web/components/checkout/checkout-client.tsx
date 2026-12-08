"use client";

import type { CampaignPublic, CheckoutOffer } from "@/lib/types";
import { WalletShell } from "@/lib/wallet";
import { BuyArea, FundingChip } from "./buy-area";

export function CheckoutSide({ campaign, offer }: { campaign: CampaignPublic; offer: CheckoutOffer }) {
  return (
    <WalletShell>
      <aside className="checkout-side" aria-label="Pay">
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 14 }}><FundingChip /></div>
        <BuyArea campaign={campaign} offer={offer} />
      </aside>
    </WalletShell>
  );
}
