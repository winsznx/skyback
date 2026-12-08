"use client";

import { useState } from "react";
import { Sheet } from "../sheet";
import { StaticRails } from "../proof-panel";

/** "How is the refund covered?" (0.6.6): three rows and the four rails in static form. */
export function CoverSheetLink({ paid, refund, latestSignature }: { paid: string; refund: string; latestSignature: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="quiet-link t-small" style={{ marginTop: 20, minHeight: 44 }} onClick={() => setOpen(true)}>
        How is the refund covered?
      </button>
      <Sheet open={open} onOpenChange={setOpen} title="How is the refund covered?">
        <ol className="ruled" style={{ marginBottom: 28 }}>
          {["We buy the cover when you pay.", "It is in the same Solana transaction.", "If the cover can't be bought, your payment is cancelled."].map((t, i) => (
            <li key={t} style={{ display: "grid", gridTemplateColumns: "28px 1fr", padding: "14px 0" }}>
              <span className="mono muted">{i + 1}</span>
              <span style={{ fontWeight: 500 }}>{t}</span>
            </li>
          ))}
        </ol>
        <StaticRails
          rows={[
            { label: "You pay", amount: `-${paid}` },
            { label: "Shop receives", amount: `+${paid}` },
            { label: "Refund covered", amount: `+${refund} cover` },
            { label: "Receipt written", amount: "1" },
          ]}
        />
        <p className="t-small secondary" style={{ marginTop: 24 }}>
          All four happen together or none of them do. The cover is bought from PREDICT&rsquo;s market on Solana.
        </p>
        {latestSignature ? (
          <a className="link t-small" href={`/v/${latestSignature}`} style={{ display: "inline-block", marginTop: 12 }}>
            Verify the latest real transaction
          </a>
        ) : null}
      </Sheet>
    </>
  );
}
