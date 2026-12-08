import { api } from "@/lib/api";
import type { CampaignPublic } from "@/lib/types";
import { headline } from "@/lib/format";
import { ogImage } from "@/lib/og";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await api<CampaignPublic>(`/api/public/campaigns/${encodeURIComponent(id.replace(/\.png$/, ""))}`, { revalidate: 300 });
  const h = r.ok ? headline(r.data.terms.comparator, r.data.terms.thresholdMilliC) : "Free if it hits 35°C.";
  return ogImage(h, "skyback  covered in the same payment");
}
