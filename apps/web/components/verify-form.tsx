"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function VerifyForm({ initial = "" }: { initial?: string }) {
  const [v, setV] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();
  return (
    <form
      style={{ display: "flex", gap: 10, marginTop: 28, flexWrap: "wrap" }}
      onSubmit={(e) => {
        e.preventDefault();
        const s = v.trim();
        if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(s)) {
          setErr("That doesn't look like a Solana signature.");
          return;
        }
        router.push(`/v/${s}`);
      }}
    >
      <label className="sr-only" htmlFor="sig">Transaction signature</label>
      <input id="sig" className="input mono" style={{ flex: 1, minWidth: 260 }} placeholder="Transaction signature" value={v} onChange={(e) => { setV(e.target.value); setErr(null); }} aria-invalid={err ? true : undefined} aria-describedby={err ? "sig-err" : undefined} autoComplete="off" spellCheck={false} />
      <button className="btn btn-primary" type="submit">Verify</button>
      {err ? <p id="sig-err" className="field-error" role="alert" style={{ width: "100%" }}>{err}</p> : null}
    </form>
  );
}
