import { PublicPage } from "@/components/chrome";
import { VerifyForm } from "@/components/verify-form";

export const metadata = { title: "Verify a transaction", description: "Open a Skyback devnet signature and see the four rails, balance changes, size and compute units." };

export default function VerifyIndex() {
  return (
    <PublicPage current="verify">
      <section style={{ paddingTop: 40, maxWidth: 720 }}>
        <h1 className="t-h1">Verify a transaction.</h1>
        <p className="t-lead secondary" style={{ marginTop: 14 }}>Paste a devnet signature. We decode it from the chain: who paid, what the shop received, what cover was bought, and the receipt.</p>
        <VerifyForm />
        <p className="t-small muted" style={{ marginTop: 16 }}>Fork results cannot be opened here. They come from the proof file in the repository.</p>
      </section>
    </PublicPage>
  );
}
