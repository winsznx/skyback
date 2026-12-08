"use client";

// Email and Google sign-in with a Privy embedded Solana wallet (REVIEW 10.4).
// The bridge exposes only what the payer needs; when no app id is configured
// it renders nothing extra and the browser test wallet and wallet connect remain.

import { createContext, useContext, useMemo } from "react";
import { PrivyProvider, usePrivy } from "@privy-io/react-auth";
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { useSignMessage, useSignTransaction, useWallets } from "@privy-io/react-auth/solana";

const APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID ?? "";
const RPC = process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? "https://api.devnet.solana.com";

// Privy's embedded-wallet signing window reads the cluster from these; without
// them it fails to render when a transaction is signed.
const SOLANA_RPCS = {
  "solana:devnet": {
    rpc: createSolanaRpc(RPC),
    rpcSubscriptions: createSolanaRpcSubscriptions(RPC.replace(/^http/, "ws")),
  },
};

export interface PrivyPayer {
  ready: boolean;
  authenticated: boolean;
  address: string | null;
  email: string | null;
  login: () => void;
  logout: () => Promise<void>;
  signTransaction: (bytes: Uint8Array) => Promise<Uint8Array>;
  signMessage: (bytes: Uint8Array) => Promise<Uint8Array>;
}

const PrivyCtx = createContext<PrivyPayer | null>(null);

export function usePrivyPayer(): PrivyPayer | null {
  return useContext(PrivyCtx);
}

function Bridge({ children }: { children: React.ReactNode }) {
  const { ready, authenticated, login, logout, user } = usePrivy();
  const { wallets } = useWallets();
  const { signTransaction } = useSignTransaction();
  const { signMessage } = useSignMessage();
  const wallet = wallets.find((w) => w.standardWallet.name === "Privy") ?? null;
  const value = useMemo<PrivyPayer>(
    () => ({
      ready,
      authenticated,
      address: authenticated && wallet ? wallet.address : null,
      email: user?.email?.address ?? user?.google?.email ?? null,
      login: () => login(),
      logout,
      signTransaction: async (bytes) => {
        if (!wallet) throw new Error("NO_SIGNER");
        const { signedTransaction } = await signTransaction({ wallet, chain: "solana:devnet", transaction: bytes });
        return signedTransaction;
      },
      signMessage: async (bytes) => {
        if (!wallet) throw new Error("NO_SIGNER");
        const { signature } = await signMessage({ wallet, message: bytes });
        return signature;
      },
    }),
    [ready, authenticated, wallet, user, login, logout, signTransaction, signMessage],
  );
  return <PrivyCtx.Provider value={value}>{children}</PrivyCtx.Provider>;
}

export function PrivyShell({ children }: { children: React.ReactNode }) {
  if (!APP_ID) return <>{children}</>;
  return (
    <PrivyProvider
      appId={APP_ID}
      config={{
        loginMethods: ["email", "google"],
        appearance: { theme: "light", accentColor: "#101114", walletChainType: "solana-only", landingHeader: "Sign in to Skyback" },
        embeddedWallets: { solana: { createOnLogin: "users-without-wallets" }, ethereum: { createOnLogin: "off" } },
        solana: { rpcs: SOLANA_RPCS },
      }}
    >
      <Bridge>{children}</Bridge>
    </PrivyProvider>
  );
}
