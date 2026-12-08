import type { Metadata, Viewport } from "next";
import { mono, sans } from "./fonts";
import "./globals.css";

const site = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3100";

export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: { default: "Skyback: free if it hits 35°C (95°F)", template: "%s · Skyback" },
  description: "A shop promises a refund if the weather does something. Skyback buys the cover in the same payment, or the sale doesn't go through.",
  openGraph: { siteName: "Skyback", type: "website" },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#ffffff" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <a href="#main" className="sr-only">Skip to content</a>
        {children}
      </body>
    </html>
  );
}
