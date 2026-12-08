import { MerchantShell } from "@/components/merchant/shell";

export const metadata = { title: { default: "Campaigns", template: "%s · Skyback" }, robots: { index: false } };

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <MerchantShell>{children}</MerchantShell>;
}
