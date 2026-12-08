"use client";

// Customer and merchant wallets. Two kinds:
// - a devnet burner made in this browser (PREDICT's burner kit pattern): the key stays in
//   localStorage, is never sent anywhere, and is funded by PREDICT's faucet (1,000 mUSDC and
//   0.02 SOL), with Skyback's own faucet as the second source when PREDICT rate-limits;
// - any Wallet Standard wallet (Phantom, Solflare, ...) through wallet-adapter.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ConnectionProvider, WalletProvider, useWallet } from "@solana/wallet-adapter-react";
import { Connection, Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import { ed25519 } from "@noble/curves/ed25519";
import { post } from "./api";
import { PrivyShell, usePrivyPayer } from "./privy";

export const DEVNET_RPC = process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
export const COLLATERAL_MINT = new PublicKey(process.env.NEXT_PUBLIC_COLLATERAL_MINT ?? "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const PREDICT_FAUCET = "https://pm-amm-devnet.vercel.app/api/faucet";
const BURNER_KEY = "skyback-burner";
const MIN_USDC = 50_000_000n;
const MIN_LAMPORTS = 4_000_000;

export function ataOf(owner: PublicKey, mint = COLLATERAL_MINT): PublicKey {
  return PublicKey.findProgramAddressSync([owner.toBytes(), TOKEN_PROGRAM.toBytes(), mint.toBytes()], ATA_PROGRAM)[0];
}

export type FundState =
  | { kind: "idle" }
  | { kind: "funding" }
  | { kind: "ready" }
  | { kind: "refused"; reason: string }
  | { kind: "error"; reason: string };

export interface Balances {
  lamports: number | null;
  usdc: bigint | null;
  readAt: number;
}

export interface Payer {
  kind: "burner" | "wallet" | "privy" | "none";
  /** Test money arrives automatically for the browser test wallet and the email wallet. */
  autoFunded: boolean;
  /** Email or Google sign-in with an embedded wallet, when configured. */
  privy: { available: boolean; email: string | null; login: () => void; logout: () => Promise<void> };
  publicKey: PublicKey | null;
  balances: Balances | null;
  fund: FundState;
  wrongNetwork: boolean;
  sign: (base64: string, format: "legacy" | "v0") => Promise<string>;
  /** Signs a plain message (wallet sign-in). Returns a base58 signature. */
  signMessage: (message: Uint8Array) => Promise<string>;
  refresh: () => Promise<void>;
  fundFromSkyback: () => Promise<void>;
  resetBurner: () => void;
  exportBurner: () => string | null;
}

const PayerCtx = createContext<Payer | null>(null);

function loadBurner(): Keypair {
  try {
    const saved = localStorage.getItem(BURNER_KEY);
    if (saved) return Keypair.fromSecretKey(bs58.decode(saved));
  } catch {
    // corrupted or blocked storage: make a fresh one below
  }
  const kp = Keypair.generate();
  try {
    localStorage.setItem(BURNER_KEY, bs58.encode(kp.secretKey));
  } catch {
    // storage blocked: the burner lives for this page only
  }
  return kp;
}

async function readBalances(connection: Connection, owner: PublicKey): Promise<Balances> {
  const readAt = Math.floor(Date.now() / 1000);
  const [lamports, usdc] = await Promise.all([
    connection.getBalance(owner, "confirmed").catch(() => null),
    connection
      .getTokenAccountBalance(ataOf(owner), "confirmed")
      .then((b) => BigInt(b.value.amount))
      .catch((e: unknown) => (e instanceof Error && /could not find account|Invalid param/i.test(e.message) ? 0n : null)),
  ]);
  return { lamports, usdc, readAt };
}

function hasDevnet(adapter: unknown): boolean | null {
  const chains = (adapter as { wallet?: { chains?: readonly string[] } } | null)?.wallet?.chains;
  if (!chains || chains.length === 0) return null;
  return chains.includes("solana:devnet");
}

function PayerProvider({ children, preferBurner }: { children: React.ReactNode; preferBurner: boolean }) {
  const wallet = useWallet();
  const connection = useMemo(() => new Connection(DEVNET_RPC, "confirmed"), []);
  const [burner, setBurner] = useState<Keypair | null>(null);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [fund, setFund] = useState<FundState>({ kind: "idle" });
  const funding = useRef(false);

  useEffect(() => {
    if (preferBurner) setBurner(loadBurner());
  }, [preferBurner]);

  const privy = usePrivyPayer();
  const usingWallet = wallet.connected && wallet.publicKey !== null;
  const privyAddress = !usingWallet && privy?.authenticated ? privy.address : null;
  // Privy restores a session a moment after load. Until it has (and, if signed
  // in, until the embedded wallet is known), don't fall back to the test
  // wallet, or a signed-in visitor would pay from the wrong wallet.
  const [privyGaveUp, setPrivyGaveUp] = useState(false);
  useEffect(() => {
    if (!privy || privy.ready) return;
    const t = setTimeout(() => setPrivyGaveUp(true), 8000);
    return () => clearTimeout(t);
  }, [privy]);
  const privyPending = !usingWallet && privy !== null && !privyGaveUp && (!privy.ready || (privy.authenticated && !privy.address));
  const kind: Payer["kind"] = usingWallet ? "wallet" : privyAddress ? "privy" : privyPending ? "none" : burner ? "burner" : "none";
  const publicKey = useMemo(
    () => (usingWallet ? wallet.publicKey : privyAddress ? new PublicKey(privyAddress) : privyPending ? null : burner?.publicKey ?? null),
    [usingWallet, wallet.publicKey, privyAddress, privyPending, burner],
  );
  const pkString = publicKey?.toBase58() ?? null;

  const refresh = useCallback(async () => {
    if (!pkString) return;
    setBalances(await readBalances(connection, new PublicKey(pkString)));
  }, [connection, pkString]);

  /** Skyback's own faucet: 200 mUSDC and 0.02 SOL from the builder's test-money wallet. */
  const skybackFaucet = useCallback(async (owner: PublicKey): Promise<FundState> => {
    const r = await post<{ signature: string }>("/api/public/faucet", { wallet: owner.toBase58() });
    if (!r.ok) return { kind: "error", reason: r.code === "RATE_LIMITED" ? "Skyback's faucet already sent test money to this wallet recently." : "Test money is unavailable right now. Try again in a minute." };
    await connection.confirmTransaction(r.data.signature, "confirmed").catch(() => undefined);
    return { kind: "ready" };
  }, [connection]);

  /**
   * First visit: PREDICT's faucet, then Skyback's faucet if PREDICT refuses
   * (it has a daily cap). The visitor never presses a funding button.
   */
  const autoFund = useCallback(async (owner: PublicKey) => {
    if (funding.current) return;
    funding.current = true;
    setFund({ kind: "funding" });
    try {
      let result: FundState = { kind: "error", reason: "" };
      try {
        const res = await fetch(PREDICT_FAUCET, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ wallet: owner.toBase58(), role: "player" }),
        });
        const body = (await res.json().catch(() => ({}))) as { signature?: string };
        if (res.ok && body.signature) {
          await connection.confirmTransaction(body.signature, "confirmed").catch(() => undefined);
          result = { kind: "ready" };
        }
      } catch {
        // PREDICT's faucet did not answer; Skyback's faucet is next.
      }
      if (result.kind !== "ready") result = await skybackFaucet(owner);
      setFund(result);
      setBalances(await readBalances(connection, owner));
    } finally {
      funding.current = false;
    }
  }, [connection, skybackFaucet]);

  // Burner: read balances, then top up automatically when low.
  useEffect(() => {
    if ((kind !== "burner" && kind !== "privy") || !pkString) return;
    let cancelled = false;
    const owner = new PublicKey(pkString);
    readBalances(connection, owner).then((b) => {
      if (cancelled) return;
      setBalances(b);
      const low = b.usdc === null || b.usdc < MIN_USDC || b.lamports === null || b.lamports < MIN_LAMPORTS;
      if (low) void autoFund(owner);
      else setFund({ kind: "ready" });
    });
    return () => {
      cancelled = true;
    };
  }, [kind, pkString, connection, autoFund]);

  useEffect(() => {
    if (kind === "wallet") void refresh();
  }, [kind, refresh]);

  const fundFromSkyback = useCallback(async () => {
    if (!publicKey) return;
    setFund({ kind: "funding" });
    setFund(await skybackFaucet(publicKey));
    setBalances(await readBalances(connection, publicKey));
  }, [connection, publicKey, skybackFaucet]);

  const sign = useCallback(
    async (base64: string, format: "legacy" | "v0") => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const tx = format === "v0" ? VersionedTransaction.deserialize(bytes) : Transaction.from(bytes);
      let signed: Transaction | VersionedTransaction;
      if (kind === "privy" && privy) {
        const out = await privy.signTransaction(bytes);
        let s = "";
        for (const b of out) s += String.fromCharCode(b);
        return btoa(s);
      }
      if (kind === "burner" && burner) {
        if (tx instanceof VersionedTransaction) tx.sign([burner]);
        else tx.partialSign(burner);
        signed = tx;
      } else if (kind === "wallet" && wallet.signTransaction) {
        signed = await wallet.signTransaction(tx);
      } else {
        throw new Error("NO_SIGNER");
      }
      const out = signed instanceof VersionedTransaction ? signed.serialize() : signed.serialize({ requireAllSignatures: true, verifySignatures: false });
      let s = "";
      for (const b of out) s += String.fromCharCode(b);
      return btoa(s);
    },
    [kind, burner, wallet, privy],
  );

  const signMessage = useCallback(
    async (message: Uint8Array) => {
      if (kind === "privy" && privy) return bs58.encode(await privy.signMessage(message));
      if (kind === "burner" && burner) return bs58.encode(ed25519.sign(message, burner.secretKey.slice(0, 32)));
      if (kind === "wallet" && wallet.signMessage) return bs58.encode(await wallet.signMessage(message));
      throw new Error("NO_SIGNER");
    },
    [kind, burner, wallet, privy],
  );

  const resetBurner = useCallback(() => {
    try {
      localStorage.removeItem(BURNER_KEY);
    } catch {
      // nothing stored
    }
    setFund({ kind: "idle" });
    setBurner(loadBurner());
  }, []);

  const exportBurner = useCallback(() => {
    try {
      return localStorage.getItem(BURNER_KEY);
    } catch {
      return null;
    }
  }, []);

  const wrongNetwork = kind === "wallet" && hasDevnet(wallet.wallet?.adapter) === false;

  const privyInfo = useMemo(
    () => ({ available: privy !== null && privy.ready, email: privy?.authenticated ? privy.email : null, login: () => privy?.login(), logout: async () => { await privy?.logout(); } }),
    [privy],
  );
  const value: Payer = { kind, autoFunded: kind === "burner" || kind === "privy", privy: privyInfo, publicKey, balances, fund, wrongNetwork, sign, signMessage, refresh, fundFromSkyback, resetBurner, exportBurner };
  return <PayerCtx.Provider value={value}>{children}</PayerCtx.Provider>;
}

export function WalletShell({ children, preferBurner = true }: { children: React.ReactNode; preferBurner?: boolean }) {
  return (
    <PrivyShell>
      <ConnectionProvider endpoint={DEVNET_RPC}>
        <WalletProvider wallets={[]} autoConnect>
          <PayerProvider preferBurner={preferBurner}>{children}</PayerProvider>
        </WalletProvider>
      </ConnectionProvider>
    </PrivyShell>
  );
}

export function usePayer(): Payer {
  const p = useContext(PayerCtx);
  if (!p) throw new Error("usePayer outside WalletShell");
  return p;
}

export function isWalletRejection(e: unknown): boolean {
  const msg = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  return /reject|declin|cancel|closed|denied|WalletSignTransactionError/i.test(msg);
}
