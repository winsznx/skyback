import { CampaignDetailView } from "@/components/merchant/campaign-detail";

export default async function CampaignRefunds({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CampaignDetailView id={id} tab="refunds" />;
}
