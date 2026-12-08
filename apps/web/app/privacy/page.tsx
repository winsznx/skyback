import { PublicPage } from "@/components/chrome";
import { ContactLine } from "../legal";

export const metadata = { title: "Privacy" };

export default function Privacy() {
  return (
    <PublicPage>
      <article className="prose" style={{ maxWidth: 720, paddingTop: 40 }}>
        <h1>Privacy</h1>
        <h2>Customers</h2>
        <p>A checkout needs only a wallet address. The test wallet&rsquo;s key is made and kept in your browser and is never sent to Skyback or to the faucet. Your payment, receipt and any refund are public on Solana devnet and cannot be deleted from the chain.</p>
        <p>Receipt links contain a random token. Skyback stores only a hash of it.</p>
        <h2>Merchants</h2>
        <p>Signing in stores your wallet address and, if you choose email, your email address. Notification settings store the email address or Telegram chat id you enter. Nothing is sold or shared.</p>
        <h2>Logs</h2>
        <p>Servers keep request logs with a request id, route and timing for operations. They do not record private keys, signed transactions, full receipt tokens or wallet secrets.</p>
        <h2>Analytics</h2>
        <p>No third-party analytics or advertising trackers are used.</p>
        <h2>Contact</h2>
        <p><ContactLine /></p>
      </article>
    </PublicPage>
  );
}
