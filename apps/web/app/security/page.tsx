import { PublicPage } from "@/components/chrome";
import { ContactLine } from "../legal";

export const metadata = { title: "Security" };

export default function Security() {
  const repo = process.env.NEXT_PUBLIC_REPO_URL;
  return (
    <PublicPage>
      <article className="prose" style={{ maxWidth: 720, paddingTop: 40 }}>
        <h1>Security</h1>
        <p>Skyback has had no security audit. It runs on Solana devnet and a local mainnet fork only.</p>
        <h2>Report a problem</h2>
        <p>Write to <ContactLine /> with steps to reproduce. Please give a reasonable time to fix before publishing. There is no bug bounty.</p>
        <h2>What the program enforces</h2>
        <ul>
          <li>No sale completes unless the cover is bought in the same transaction.</li>
          <li>The order amounts, payer, terms and spend limit are inside a digest the program recomputes and checks against the issuer&rsquo;s Ed25519 signature.</li>
          <li>Each order hash makes one receipt. A replay fails.</li>
          <li>A refund goes only to the original payer&rsquo;s token account, once.</li>
          <li>The market is resolved by the campaign&rsquo;s program address, never earlier than the market end.</li>
        </ul>
        <h2>What it does not guarantee</h2>
        <ul>
          <li>That PREDICT&rsquo;s vault can always pay, or that its single upgrade key won&rsquo;t change its program.</li>
          <li>That Skyback&rsquo;s own upgrade key won&rsquo;t change this program.</li>
          <li>That NWS data is right, or that the attestor reports it faithfully.</li>
        </ul>
        {repo ? <p>Source: <a href={repo}>{repo}</a></p> : null}
      </article>
    </PublicPage>
  );
}
