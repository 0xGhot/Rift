"use client";
/**
 * Wallet layer, powered by Privy.
 *
 * Privy handles connecting wallets (Solflare first, then Phantom, Backpack, Jupiter and any other
 * detected Solana wallet) and email sign-up with an embedded Solana wallet. RIFT's own session is still
 * Sign-In With Solana, so the server keeps verifying a wallet signature and never trusts Privy blindly.
 *
 * Everything else in the app talks to `useWalletBridge()` / `useSolana()`, never to Privy directly.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { PrivyProvider, useConnectWallet, useLogin, useLoginWithEmail, usePrivy, type User } from "@privy-io/react-auth";
import {
  toSolanaWalletConnectors,
  useCreateWallet,
  useExportWallet,
  useSignMessage,
  useSignTransaction,
  useStandardWallets,
  useWallets,
} from "@privy-io/react-auth/solana";
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { Connection, PublicKey, VersionedTransaction } from "@solana/web3.js";
import { useMe } from "@/lib/client/hooks";
import type { SignTx } from "@/lib/client/tx";

// Browser RPC goes through our own /api/rpc proxy: the public mainnet endpoint rejects browser
// origins with 403, and a paid endpoint's key stays on the server (SOLANA_RPC_URL).
const RPC = typeof window === "undefined" ? "http://localhost/api/rpc" : `${window.location.origin}/api/rpc`;
const WSS = (process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com").replace(/^http/, "ws");
const PRIVY_APP_ID = (process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim();
// Privy throws during render on a malformed ID (they are always 25 characters), which would take down every page.
const PRIVY_READY = PRIVY_APP_ID.length === 25;
if (PRIVY_APP_ID && !PRIVY_READY && typeof window !== "undefined") {
  console.error("NEXT_PUBLIC_PRIVY_APP_ID looks wrong (expected 25 characters). Sign-in is disabled until it is fixed.");
}
const PRIVY_CLIENT_ID = process.env.NEXT_PUBLIC_PRIVY_CLIENT_ID || undefined;

/** One shared RPC connection for reads, sends and confirmations. */
export const connection = new Connection(RPC, { commitment: "confirmed", wsEndpoint: WSS });

export type ConnectMethod = "solflare" | "wallet" | "email";
export type WalletInfo = { address: string; name: string; icon: string | null; embedded: boolean };

type Bridge = {
  /** False when NEXT_PUBLIC_PRIVY_APP_ID is missing: the app still browses, but can't sign in. */
  configured: boolean;
  ready: boolean;
  /** Wallets connected right now (external and embedded). */
  connected: WalletInfo[];
  solflareInstalled: boolean;
  /** Opens Privy for the chosen method. Resolves with the wallet address, or null if the user backed out. */
  connect: (method: ConnectMethod) => Promise<string | null>;
  /** Emails a one-time sign-in code, for RIFT's own email form (no Privy window). */
  sendEmailCode: (email: string) => Promise<void>;
  /** Checks the emailed code. Resolves with the user's embedded Solana wallet (created on first sign-in), or null if it failed. */
  verifyEmailCode: (code: string) => Promise<string | null>;
  isEmbedded: (address: string) => boolean;
  signMessage: (address: string, message: Uint8Array) => Promise<Uint8Array>;
  signTransaction: (address: string, tx: Uint8Array) => Promise<Uint8Array>;
  exportWallet: (address: string) => Promise<void>;
  disconnect: () => Promise<void>;
};

const notConfigured = () => Promise.reject(new Error("Wallet sign-in isn't configured on this deployment (missing NEXT_PUBLIC_PRIVY_APP_ID)."));
const OFFLINE: Bridge = {
  configured: false,
  ready: true,
  connected: [],
  solflareInstalled: false,
  connect: notConfigured,
  sendEmailCode: notConfigured,
  verifyEmailCode: notConfigured,
  isEmbedded: () => false,
  signMessage: notConfigured,
  signTransaction: notConfigured,
  exportWallet: notConfigured,
  disconnect: () => Promise.resolve(),
};

const BridgeContext = createContext<Bridge>(OFFLINE);
export const useWalletBridge = () => useContext(BridgeContext);

function embeddedSolanaAddresses(user: User | null): string[] {
  return (user?.linkedAccounts ?? [])
    .filter((a) => a.type === "wallet" && a.chainType === "solana" && (a.walletClientType === "privy" || a.walletClientType === "privy-v2"))
    .map((a) => (a as { address: string }).address);
}

function PrivyBridge({ children }: { children: ReactNode }) {
  const { ready, authenticated, user, logout } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { wallets: standard } = useStandardWallets();
  const { signMessage } = useSignMessage();
  const { signTransaction } = useSignTransaction();
  const { createWallet } = useCreateWallet();
  const { exportWallet } = useExportWallet();

  // Signing happens in async flows that outlive a render, so read the latest wallets through a ref.
  const walletsRef = useRef(wallets);
  useEffect(() => {
    walletsRef.current = wallets;
  }, [wallets]);

  const pending = useRef<((address: string | null) => void) | null>(null);
  const settle = (address: string | null) => {
    pending.current?.(address);
    pending.current = null;
  };

  const { connectWallet } = useConnectWallet({
    onSuccess: ({ wallet }) => settle(wallet.address),
    onError: () => settle(null),
  });
  // Email sign-in (Privy's window or RIFT's own form) ends with the user's embedded Solana wallet.
  const onEmailLogin = async ({ user: u }: { user: User }) => {
    const existing = embeddedSolanaAddresses(u)[0];
    if (existing) return settle(existing);
    try {
      settle((await createWallet()).wallet.address);
    } catch {
      settle(null);
    }
  };
  const { login } = useLogin({ onComplete: onEmailLogin, onError: () => settle(null) });
  const { sendCode, loginWithCode } = useLoginWithEmail({ onComplete: onEmailLogin, onError: () => settle(null) });

  const embedded = useMemo(() => new Set(embeddedSolanaAddresses(user)), [user]);

  const waitForWallet = useCallback(async (address: string) => {
    // Privy registers a freshly connected or created wallet a moment after its callback fires.
    for (let i = 0; i < 60; i++) {
      const w = walletsRef.current.find((x) => x.address === address);
      if (w) return w;
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(`Reconnect the wallet you signed in with (${address.slice(0, 4)}…${address.slice(-4)}).`);
  }, []);

  const bridge = useMemo<Bridge>(() => {
    const solflare = standard.find((w) => /solflare/i.test(w.name));
    return {
      configured: true,
      ready: ready && walletsReady,
      connected: wallets.map((w) => ({
        address: w.address,
        name: embedded.has(w.address) ? "RIFT wallet" : w.standardWallet.name,
        icon: embedded.has(w.address) ? null : (w.standardWallet.icon ?? null),
        embedded: embedded.has(w.address),
      })),
      solflareInstalled: Boolean(solflare),
      connect: (method) => {
        settle(null); // a newer request replaces any abandoned one
        return new Promise<string | null>((resolve) => {
          pending.current = resolve;
          if (method === "email") {
            const existing = authenticated ? embeddedSolanaAddresses(user)[0] : undefined;
            if (existing) return settle(existing);
            login({ loginMethods: ["email"] });
          } else {
            connectWallet({
              walletChainType: "solana-only",
              ...(method === "solflare" ? { walletList: ["solflare"] } : {}),
            });
          }
        });
      },
      sendEmailCode: async (email) => {
        // A previous Privy session (another email) would block a fresh code.
        if (authenticated) await logout().catch(() => {});
        await sendCode({ email });
      },
      verifyEmailCode: (code) => {
        settle(null);
        return new Promise<string | null>((resolve, reject) => {
          pending.current = resolve;
          loginWithCode({ code }).catch((e: unknown) => {
            pending.current = null;
            reject(e instanceof Error ? e : new Error("That code didn't work. Check it and try again."));
          });
        });
      },
      isEmbedded: (address) => embedded.has(address),
      signMessage: async (address, message) => {
        const wallet = await waitForWallet(address);
        // Embedded wallets sign the sign-in message silently: the user already proved who they are by email.
        const { signature } = await signMessage({
          message,
          wallet,
          options: { uiOptions: { showWalletUIs: !embedded.has(address), title: "Sign in to RIFT" } },
        });
        return signature;
      },
      signTransaction: async (address, tx) => {
        const wallet = await waitForWallet(address);
        const { signedTransaction } = await signTransaction({ transaction: tx, wallet, chain: "solana:mainnet" });
        return signedTransaction;
      },
      exportWallet: (address) => exportWallet({ address }),
      disconnect: async () => {
        await Promise.all(walletsRef.current.filter((w) => !embedded.has(w.address)).map((w) => w.disconnect().catch(() => {})));
        if (authenticated) await logout().catch(() => {});
      },
    };
    // `login`, `connectWallet` and the Privy signers are stable across renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, walletsReady, wallets, standard, embedded, authenticated, user]);

  return <BridgeContext.Provider value={bridge}>{children}</BridgeContext.Provider>;
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const config = useMemo(
    () => ({
      appearance: {
        theme: "dark" as const,
        accentColor: "#8f7bff" as const,
        landingHeader: "Join RIFT",
        loginMessage: "Trade perps on Phoenix and call outcomes through Jupiter. Your keys, your funds.",
        walletChainType: "solana-only" as const,
        // Solflare first; Privy deep-links into Solflare's in-app browser on phones.
        walletList: ["solflare" as const, "phantom" as const, "backpack" as const, "jupiter" as const, "detected_solana_wallets" as const],
        showWalletLoginFirst: true,
      },
      embeddedWallets: {
        ethereum: { createOnLogin: "off" as const },
        // Created explicitly after email login, so the flow knows exactly which address to sign in with.
        solana: { createOnLogin: "off" as const },
      },
      externalWallets: { solana: { connectors: toSolanaWalletConnectors({ shouldAutoConnect: true }) } },
      solana: {
        rpcs: {
          "solana:mainnet": {
            rpc: createSolanaRpc(RPC),
            rpcSubscriptions: createSolanaRpcSubscriptions(WSS),
            blockExplorerUrl: "https://solscan.io",
          },
        },
      },
    }),
    [],
  );

  if (!PRIVY_READY) return <BridgeContext.Provider value={OFFLINE}>{children}</BridgeContext.Provider>;
  return (
    <PrivyProvider appId={PRIVY_APP_ID} clientId={PRIVY_CLIENT_ID} config={config}>
      <PrivyBridge>{children}</PrivyBridge>
    </PrivyProvider>
  );
}

/**
 * What trading code needs: an RPC connection, the signed-in wallet and a transaction signer.
 * `publicKey` is the session's wallet. If it isn't connected right now (for example after a reload),
 * signing asks the user to reconnect it rather than silently using another wallet.
 */
export function useSolana(): { connection: Connection; publicKey: PublicKey | null; signTransaction: SignTx | undefined } {
  const { me } = useMe();
  const bridge = useWalletBridge();
  const address = me?.wallet_address ?? null;

  const signTx = useCallback<SignTx>(
    async (tx) => {
      if (!address) throw new Error("Sign in first.");
      if (!bridge.connected.some((w) => w.address === address)) {
        const got = await bridge.connect(bridge.isEmbedded(address) ? "email" : "wallet");
        if (got !== address) throw new Error(`Connect the wallet you signed in with (${address.slice(0, 4)}…${address.slice(-4)}).`);
      }
      const signed = await bridge.signTransaction(address, tx.serialize());
      return VersionedTransaction.deserialize(signed) as typeof tx;
    },
    [address, bridge],
  );

  return useMemo(
    () => ({
      connection,
      publicKey: address ? new PublicKey(address) : null,
      signTransaction: address && bridge.configured ? signTx : undefined,
    }),
    [address, bridge.configured, signTx],
  );
}
