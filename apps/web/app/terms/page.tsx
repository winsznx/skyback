import { PublicPage } from "@/components/chrome";
import { ContactLine } from "../legal";

export const metadata = { title: "Terms" };

export default function Terms() {
  return (
    <PublicPage>
      <article className="prose" style={{ maxWidth: 720, paddingTop: 40 }}>
        <h1>Terms of the devnet demo</h1>
        <p>You&rsquo;re using Solana devnet. Test mUSDC has no monetary value. No real goods, payments or refunds are exchanged in this test environment.</p>
        <h2>What Skyback is</h2>
        <p>Not insurance. The refund is the shop&rsquo;s promise. Skyback buys cover for it. Payouts depend on the weather rule, the cover and the market.</p>
        <h2>Each campaign&rsquo;s terms</h2>
        <p>Every campaign publishes its rule, station, window, refund percent, caps and the unresolved remedy before the first sale. Their SHA-256 hash is stored on chain and cannot change after activation. If no weather attestation arrives by the campaign&rsquo;s deadline, anyone can resolve it in the customers&rsquo; favour.</p>
        <h2>Who decides the outcome</h2>
        <p>The rule is evaluated from National Weather Service station readings. An attestor submits the result and an evidence hash; it is a trusted input and is disclosed as one. The market is resolved by the campaign&rsquo;s program address, not by a person.</p>
        <h2>Refunds</h2>
        <p>A refund is paid only to the wallet that paid, once per receipt. If a campaign&rsquo;s refund vault is short, the refund stays due until it is topped up.</p>
        <h2>No warranty</h2>
        <p>This is unaudited test software on a test network. It has had no security audit and no legal review. Real-money operation is disabled.</p>
        <h2>Contact</h2>
        <p><ContactLine /></p>
      </article>
    </PublicPage>
  );
}
