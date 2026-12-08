import { api } from "@/lib/api";
import type { ReceiptPublic } from "@/lib/types";
import { money } from "@/lib/format";
import { ogImage } from "@/lib/og";

// Receipt image: the amount and that the refund is covered. Never a wallet address.
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await api<ReceiptPublic>(`/api/public/receipts/${encodeURIComponent(token.replace(/\.png$/, ""))}`, { revalidate: 300 });
  const h = r.ok ? (r.data.kind === "standard" ? `Paid ${money(r.data.paid)}.` : `Paid ${money(r.data.paid)}. Refund covered.`) : "Paid. Refund covered.";
  return ogImage(h, "skyback  covered in the same payment");
}
