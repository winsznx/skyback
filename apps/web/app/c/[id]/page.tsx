import type { Metadata } from "next";
import Link from "next/link";
import { api } from "@/lib/api";
import type { CheckoutView, HomeView } from "@/lib/types";
import { headline } from "@/lib/format";
import { Mark } from "@/components/mark";
import { Unavailable } from "@/components/chrome";
import { PromiseColumn } from "@/components/checkout/promise-column";
import { CheckoutSide } from "@/components/checkout/checkout-client";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const r = await api<CheckoutView>(`/api/public/checkout/${encodeURIComponent(id)}`, { revalidate: 15 });
  if (!r.ok) return { title: "Checkout" };
  const title = headline(r.data.campaign.terms.comparator, r.data.campaign.terms.thresholdMilliC);
  return {
    title: { absolute: `${title} ${r.data.campaign.terms.merchantName}` },
    description: "Your payment only goes through if this refund is covered at the same moment.",
    openGraph: { title, images: [{ url: `/og/c/${r.data.campaign.id}.png`, width: 1200, height: 630, alt: `${title} Covered in the same payment.` }] },
  };
}

/** The one screen (0.6.3). No navigation: the customer sees the promise and the pay card. */
export default async function CheckoutPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [r, h] = await Promise.all([
    api<CheckoutView>(`/api/public/checkout/${encodeURIComponent(id)}`, { revalidate: 15 }),
    api<HomeView>("/api/public/home", { revalidate: 30 }),
  ]);
  return (
    <>
      <header className="frame topbar"><Link href="/" aria-label="skyback"><Mark size={17} /></Link></header>
      <main id="main" className="frame">
        {r.ok ? (
          <div className="checkout has-paybar">
            <PromiseColumn campaign={r.data.campaign} latestSignature={h.ok ? h.data.latestCheckoutSignature : null} />
            <CheckoutSide campaign={r.data.campaign} offer={r.data.offer} />
          </div>
        ) : r.status === 404 || r.status === 410 ? (
          <Unavailable title={r.status === 410 ? "This link has expired." : "Checkout not found."} body="No payment was taken." action={<Link className="btn btn-secondary" href="/">See the live promotion</Link>} />
        ) : (
          <Unavailable title="This promotion is temporarily unavailable." body="No payment was taken. Try again in a moment." action={<Link className="btn btn-secondary" href={`/c/${id}`}>Try again</Link>} />
        )}
      </main>
    </>
  );
}
