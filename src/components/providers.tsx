"use client";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { SWRConfig } from "swr";
import { useRouter } from "next/navigation";
import bs58 from "bs58";
import { ArrowRight, LogOut, Mail, Wallet as WalletIcon } from "lucide-react";
import { ToastProvider, Sheet, useToast, Button, Spinner, cx } from "./ui";
import { WalletProvider, useWalletBridge, type ConnectMethod, type WalletInfo } from "./wallet";
import { shortAddr } from "@/lib/format";
import { useMe } from "@/lib/client/hooks";
import { api, fetcher } from "@/lib/client/api";
import { friendlyTxError } from "@/lib/client/tx";
import type { Me } from "@/lib/types";
import type { FeedPost } from "@/lib/types";

// --------------------------------------------------------------------------
// Auth: Privy connects a wallet (or creates one from an email) → the wallet signs a
// message (no transaction) → RIFT session cookie. The server verifies the signature itself.
// --------------------------------------------------------------------------
type AuthCtx = {
  me: Me | null;
  loading: boolean;
  /** Ensures the user is connected + signed in. Resolves true when ready. */
  ensureAuth: () => Promise<boolean>;
  openConnect: () => void;
  /** Asks the user to confirm, then ends the session and disconnects the wallet. */
  signOut: () => void;
  refresh: () => void;
};
const AuthContext = createContext<AuthCtx | null>(null);
export function useAuth() {
  const c = useContext(AuthContext);
  if (!c) throw new Error("useAuth outside provider");
  return c;
}

function AuthProvider({ children }: { children: ReactNode }) {
  const { me, loading, mutate } = useMe();
  const bridge = useWalletBridge();
  const toast = useToast();
  const router = useRouter();
  const [connectOpen, setConnectOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const pending = useRef<((ok: boolean) => void) | null>(null);

  const finish = (ok: boolean) => {
    pending.current?.(ok);
    pending.current = null;
  };

  const signInWith = useCallback(
    async (address: string) => {
      setBusy(bridge.isEmbedded(address) ? "Signing you in…" : "Sign the message in your wallet…");
      try {
        const { message } = await api<{ message: string }>("/api/auth/nonce", "POST", { wallet: address });
        const sig = await bridge.signMessage(address, new TextEncoder().encode(message));
        await api("/api/auth/verify", "POST", { wallet: address, message, signature: bs58.encode(sig) });
        const fresh = await mutate();
        setConnectOpen(false);
        finish(true);
        if (fresh?.user && !fresh.user.onboarded) router.push("/settings?welcome=1");
      } catch (e) {
        // Keep the sheet open so the user can retry or pick another method.
        toast({ tone: "error", text: friendlyTxError(e) });
      } finally {
        setBusy(null);
      }
    },
    [bridge, mutate, router, toast],
  );

  const choose = useCallback(
    async (method: ConnectMethod) => {
      setBusy(method === "email" ? "Finish signing up in the Privy window…" : "Approve the connection in your wallet…");
      try {
        const address = await bridge.connect(method);
        if (address) return await signInWith(address);
      } catch (e) {
        toast({ tone: "error", text: friendlyTxError(e) });
      }
      setBusy(null);
    },
    [bridge, signInWith, toast],
  );

  const open = useCallback(() => {
    if (!bridge.configured) {
      toast({ tone: "error", text: "Sign-in isn't configured on this deployment yet." });
      return false;
    }
    setConnectOpen(true);
    return true;
  }, [bridge.configured, toast]);

  const ensureAuth = useCallback(() => {
    if (me) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      finish(false);
      pending.current = resolve;
      if (!open()) finish(false);
    });
  }, [me, open]);

  const [signOutOpen, setSignOutOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const signOut = useCallback(() => setSignOutOpen(true), []);
  const confirmSignOut = useCallback(async () => {
    setSigningOut(true);
    try {
      await api("/api/auth/logout");
      await bridge.disconnect();
      await mutate();
      setSignOutOpen(false);
    } finally {
      setSigningOut(false);
    }
  }, [bridge, mutate]);

  const value = useMemo<AuthCtx>(
    () => ({ me, loading, ensureAuth, openConnect: () => void open(), signOut, refresh: () => void mutate() }),
    [me, loading, ensureAuth, open, signOut, mutate],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      <ConnectSheet
        open={connectOpen}
        busy={busy}
        connected={bridge.connected}
        solflareIcon={bridge.solflareIcon}
        solflareInstalled={bridge.solflareInstalled}
        onChoose={(m) => void choose(m)}
        onContinue={(a) => void signInWith(a)}
        onClose={() => {
          setConnectOpen(false);
          setBusy(null);
          finish(false);
        }}
      />
      <Sheet open={signOutOpen} onClose={() => !signingOut && setSignOutOpen(false)}>
        <div className="p-6 text-center">
          <span className="mx-auto grid size-12 place-items-center rounded-full bg-bear-soft text-bear">
            <LogOut className="size-5" />
          </span>
          <h2 className="mt-4 text-lg font-bold">Sign out of RIFT?</h2>
          <p className="mt-1.5 text-sm text-muted">
            {me ? <>You&apos;ll be signed out as <span className="font-semibold text-text">@{me.username}</span> and your wallet will be disconnected.</> : "Your wallet will be disconnected."}{" "}
            Open positions stay on Phoenix.
          </p>
          <div className="mt-6 grid grid-cols-2 gap-2.5">
            <Button variant="outline" disabled={signingOut} onClick={() => setSignOutOpen(false)}>
              Cancel
            </Button>
            <Button variant="bear" loading={signingOut} onClick={() => void confirmSignOut()}>
              Sign out
            </Button>
          </div>
        </div>
      </Sheet>
    </AuthContext.Provider>
  );
}

function ConnectSheet({
  open,
  busy,
  connected,
  solflareIcon,
  solflareInstalled,
  onChoose,
  onContinue,
  onClose,
}: {
  open: boolean;
  busy: string | null;
  connected: WalletInfo[];
  solflareIcon: string | null;
  solflareInstalled: boolean;
  onChoose: (m: ConnectMethod) => void;
  onContinue: (address: string) => void;
  onClose: () => void;
}) {
  const disabled = Boolean(busy);
  return (
    <Sheet open={open} onClose={onClose} title="Sign in to RIFT">
      <div className="space-y-3 px-5 pb-6 pt-2">
        <p className="text-sm text-muted">Your keys stay in your wallet. Signing in is a free message signature, never a transaction.</p>

        {connected.length > 0 && (
          <div className="space-y-2">
            {connected.map((w) => (
              <button
                key={w.address}
                onClick={() => onContinue(w.address)}
                disabled={disabled}
                className="flex w-full items-center gap-3 rounded-2xl border border-rift/40 bg-rift-soft px-4 py-3 text-left transition hover:border-rift disabled:opacity-60"
              >
                <WalletTile icon={w.icon} embedded={w.embedded} />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">Continue as {shortAddr(w.address)}</span>
                  <span className="block text-xs text-muted">{w.name} · connected</span>
                </span>
                <ArrowRight className="size-4 text-rift" />
              </button>
            ))}
            <Divider label="or use another" />
          </div>
        )}

        {/* Solflare is the featured path: one tap on desktop, deep link into the Solflare app on phones. */}
        <button
          onClick={() => onChoose("solflare")}
          disabled={disabled}
          className="group relative flex w-full items-center gap-3 overflow-hidden rounded-2xl border border-[#fc7c3d]/45 bg-gradient-to-r from-[#fc7c3d]/16 via-[#ffd23f]/8 to-transparent px-4 py-3.5 text-left transition hover:border-[#fc7c3d] disabled:opacity-60"
        >
          {solflareIcon ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={solflareIcon} alt="" className="size-10 rounded-xl" />
          ) : (
            <span className="grid size-10 place-items-center rounded-xl bg-gradient-to-br from-[#ffd23f] to-[#fc7c3d] text-lg font-black text-black">S</span>
          )}
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 font-semibold">
              Solflare <span className="rounded-full bg-[#fc7c3d]/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#ffb27a]">Recommended</span>
            </span>
            <span className="block text-xs text-muted">{solflareInstalled ? "Detected in this browser" : "Browser extension or the Solflare app"}</span>
          </span>
          <ArrowRight className="size-4 text-[#ffb27a] transition group-hover:translate-x-0.5" />
        </button>

        <MethodButton
          onClick={() => onChoose("wallet")}
          disabled={disabled}
          icon={<WalletIcon className="size-5" />}
          title="Another Solana wallet"
          subtitle="Phantom, Backpack, Jupiter and more"
        />

        <Divider label="new to Solana?" />

        <MethodButton
          onClick={() => onChoose("email")}
          disabled={disabled}
          icon={<Mail className="size-5" />}
          title="Continue with email"
          subtitle="We create a Solana wallet for you. No extension needed."
        />

        <div className={cx("flex min-h-5 items-center gap-2 text-sm text-muted transition-opacity", busy ? "opacity-100" : "opacity-0")} aria-live="polite">
          {busy && (
            <>
              <Spinner className="size-4" /> {busy}
            </>
          )}
        </div>
        <p className="text-center text-[11px] text-faint">Wallet connection secured by Privy</p>
      </div>
    </Sheet>
  );
}

function MethodButton({ onClick, disabled, icon, title, subtitle }: { onClick: () => void; disabled: boolean; icon: ReactNode; title: string; subtitle: string }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="flex w-full items-center gap-3 rounded-2xl border border-line bg-surface-2 px-4 py-3 text-left transition hover:border-rift/50 disabled:opacity-60"
    >
      <span className="grid size-10 place-items-center rounded-xl bg-surface-3 text-muted">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        <span className="block text-xs text-muted">{subtitle}</span>
      </span>
      <ArrowRight className="size-4 text-faint" />
    </button>
  );
}

function WalletTile({ icon, embedded }: { icon: string | null; embedded: boolean }) {
  if (icon) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={icon} alt="" className="size-10 rounded-xl" />;
  }
  return (
    <span className="grid size-10 place-items-center rounded-xl bg-surface-3 text-rift">
      {embedded ? <Mail className="size-5" /> : <WalletIcon className="size-5" />}
    </span>
  );
}

function Divider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 py-1 text-[11px] uppercase tracking-wider text-faint">
      <span className="h-px flex-1 bg-line" />
      {label}
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

// --------------------------------------------------------------------------
// Global sheets: trade + compose. Components register via context.
// --------------------------------------------------------------------------
export type TradeRequest = {
  symbol: string;
  direction: "long" | "short";
  copyFrom?: FeedPost | null;
  postId?: string | null;
  presetLeverage?: number | null;
  presetTp?: number | null;
  presetSl?: number | null;
};
export type PredictRequest = { ticker: string; outcome: "yes" | "no" };
export type ComposeRequest = {
  kind?: "opinion" | "trade_idea" | "position" | "prediction";
  symbol?: string;
  tradeId?: string;
  predictionTicker?: string;
  predictionOutcome?: "yes" | "no";
  participationId?: string;
};

type SheetsCtx = {
  openTrade: (r: TradeRequest) => void;
  openPredict: (r: PredictRequest) => void;
  openCompose: (r?: ComposeRequest) => void;
  trade: TradeRequest | null;
  predict: PredictRequest | null;
  compose: ComposeRequest | null;
  close: (which: "trade" | "predict" | "compose") => void;
};
const SheetsContext = createContext<SheetsCtx | null>(null);
export function useSheets() {
  const c = useContext(SheetsContext);
  if (!c) throw new Error("useSheets outside provider");
  return c;
}

function SheetsProvider({ children }: { children: ReactNode }) {
  const { ensureAuth } = useAuth();
  const [trade, setTrade] = useState<TradeRequest | null>(null);
  const [predict, setPredict] = useState<PredictRequest | null>(null);
  const [compose, setCompose] = useState<ComposeRequest | null>(null);
  const value = useMemo<SheetsCtx>(
    () => ({
      trade,
      predict,
      compose,
      openTrade: (r) => void ensureAuth().then((ok) => ok && setTrade(r)),
      openPredict: (r) => void ensureAuth().then((ok) => ok && setPredict(r)),
      openCompose: (r) => void ensureAuth().then((ok) => ok && setCompose(r ?? {})),
      close: (w) => (w === "trade" ? setTrade(null) : w === "predict" ? setPredict(null) : setCompose(null)),
    }),
    [trade, predict, compose, ensureAuth],
  );
  return <SheetsContext.Provider value={value}>{children}</SheetsContext.Provider>;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <SWRConfig value={{ fetcher, shouldRetryOnError: false, revalidateOnFocus: false }}>
      <WalletProvider>
        <ToastProvider>
          <AuthProvider>
            <SheetsProvider>{children}</SheetsProvider>
          </AuthProvider>
        </ToastProvider>
      </WalletProvider>
    </SWRConfig>
  );
}

export function ConnectButton({ className }: { className?: string }) {
  const { openConnect } = useAuth();
  return (
    <Button variant="primary" size="sm" className={className} onClick={openConnect}>
      Connect
    </Button>
  );
}
