"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SWRConfig } from "swr";
import { useRouter } from "next/navigation";
import bs58 from "bs58";
import { ArrowRight, LogOut, Mail, Wallet as WalletIcon, X } from "lucide-react";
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
const REF_KEY = "rift:ref";
const REF_TTL_MS = 30 * 86_400_000;
function storedRef(): string | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(REF_KEY) || "null") as { code: string; at: number } | null;
    return v && Date.now() - v.at < REF_TTL_MS ? v.code : undefined;
  } catch {
    return undefined;
  }
}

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

  // Remember an invite link (?ref=code) until this device signs up; the first invite wins.
  useEffect(() => {
    const ref = new URLSearchParams(location.search).get("ref");
    if (ref && /^[a-z0-9]{4,16}$/i.test(ref) && !storedRef()) {
      localStorage.setItem(REF_KEY, JSON.stringify({ code: ref.toLowerCase(), at: Date.now() }));
    }
  }, []);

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
        await api("/api/auth/verify", "POST", { wallet: address, message, signature: bs58.encode(sig), ref: storedRef() });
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

  const sendEmailCode = useCallback((email: string) => bridge.sendEmailCode(email), [bridge]);
  const verifyEmailCode = useCallback(
    async (code: string) => {
      setBusy("Checking your code…");
      let address: string | null;
      try {
        address = await bridge.verifyEmailCode(code);
      } catch (e) {
        setBusy(null);
        throw e;
      }
      if (!address) {
        setBusy(null);
        throw new Error("That code didn't work. Check it and try again.");
      }
      await signInWith(address);
    },
    [bridge, signInWith],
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
        solflareInstalled={bridge.solflareInstalled}
        onChoose={(m) => void choose(m)}
        onContinue={(a) => void signInWith(a)}
        onSendCode={sendEmailCode}
        onVerifyCode={verifyEmailCode}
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

function ConnectSheet(props: {
  open: boolean;
  busy: string | null;
  connected: WalletInfo[];
  solflareInstalled: boolean;
  onChoose: (m: ConnectMethod) => void;
  onContinue: (address: string) => void;
  onSendCode: (email: string) => Promise<void>;
  onVerifyCode: (code: string) => Promise<void>;
  onClose: () => void;
}) {
  return (
    <Sheet open={props.open} onClose={props.onClose}>
      <ConnectCard {...props} />
    </Sheet>
  );
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function ConnectCard({
  busy,
  connected,
  solflareInstalled,
  onChoose,
  onContinue,
  onSendCode,
  onVerifyCode,
  onClose,
}: Parameters<typeof ConnectSheet>[0]) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const disabled = Boolean(busy) || sending;
  const emailOk = EMAIL_RE.test(email.trim());

  async function sendCode() {
    if (!emailOk) return setErr("Enter a valid email address.");
    setErr(null);
    setSending(true);
    try {
      await onSendCode(email.trim());
      setCode("");
      setStep("code");
    } catch (e) {
      setErr((e as Error).message || "We couldn't send a code. Try again.");
    } finally {
      setSending(false);
    }
  }

  async function verify() {
    setErr(null);
    try {
      await onVerifyCode(code.trim());
    } catch (e) {
      setErr((e as Error).message || "That code didn't work. Check it and try again.");
    }
  }

  return (
    <div className="relative overflow-hidden px-6 pb-6 pt-9 text-center sm:px-7">
      <button onClick={onClose} className="absolute right-4 top-4 rounded-full p-1.5 text-muted transition hover:bg-surface-2 hover:text-text" aria-label="Close">
        <X className="size-4" />
      </button>

      <div className="relative mx-auto grid size-14 place-items-center rounded-2xl border border-line bg-bg">
        <svg viewBox="0 0 32 32" className="size-8" aria-hidden>
          <defs>
            <linearGradient id="connect-rg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#8f7bff" />
              <stop offset="1" stopColor="#7cc4ff" />
            </linearGradient>
          </defs>
          <path d="M6 4h9l-4 12 5 12H6z" fill="#f3f4f6" />
          <path d="M18 4h8v24h-6l-4-12z" fill="url(#connect-rg)" />
        </svg>
      </div>
      <h2 className="relative mt-5 text-xl font-bold tracking-tight">Connect to RIFT</h2>
      <p className="relative mx-auto mt-2 max-w-[19rem] text-[14px] leading-relaxed text-muted">
        Trade, post plays and copy traders from your own wallet.
      </p>

      <div className="relative mt-6 space-y-3 text-left">
        {connected.length > 0 && (
          <>
            {connected.map((w) => (
              <button
                key={w.address}
                onClick={() => onContinue(w.address)}
                disabled={disabled}
                className="flex w-full items-center gap-3 rounded-2xl border border-rift/45 bg-surface-2 px-3.5 py-3 text-left transition hover:border-rift disabled:opacity-60"
              >
                <WalletTile icon={w.icon} embedded={w.embedded} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-semibold">Continue as {shortAddr(w.address)}</span>
                  <span className="block text-xs text-muted">{w.name} · connected</span>
                </span>
                <ArrowRight className="size-4 text-rift" />
              </button>
            ))}
            <Divider label="or" />
          </>
        )}

        {step === "email" ? (
          <form
            className="space-y-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              void sendCode();
            }}
          >
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setErr(null);
              }}
              placeholder="you@email.com"
              disabled={disabled}
              className="h-12 w-full rounded-xl border border-rift/40 bg-surface-2 px-4 text-[15px] text-text outline-none transition placeholder:text-faint focus:border-rift focus:shadow-[0_0_0_3px_rgba(143,123,255,0.16)] disabled:opacity-60"
            />
            <BrandButton type="submit" disabled={disabled} loading={sending}>
              Continue with email
            </BrandButton>
          </form>
        ) : (
          <form
            className="space-y-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              void verify();
            }}
          >
            <p className="text-center text-[13px] text-muted">
              Enter the 6-digit code we sent to <span className="font-semibold text-text">{email.trim()}</span>
            </p>
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              maxLength={6}
              value={code}
              onChange={(e) => {
                setCode(e.target.value.replace(/\D/g, ""));
                setErr(null);
              }}
              placeholder="000000"
              disabled={disabled}
              className="h-12 w-full rounded-xl border border-rift/40 bg-surface-2 px-4 text-center font-mono text-xl tracking-[0.5em] text-text outline-none transition placeholder:text-faint focus:border-rift focus:shadow-[0_0_0_3px_rgba(143,123,255,0.16)] disabled:opacity-60"
            />
            <BrandButton type="submit" disabled={disabled || code.length !== 6} loading={Boolean(busy)}>
              Verify and sign in
            </BrandButton>
            <div className="flex justify-between text-[12px]">
              <button type="button" disabled={disabled} onClick={() => { setStep("email"); setErr(null); }} className="text-muted hover:text-text disabled:opacity-60">
                Use a different email
              </button>
              <button type="button" disabled={disabled} onClick={() => void sendCode()} className="font-semibold text-rift hover:brightness-110 disabled:opacity-60">
                Resend code
              </button>
            </div>
          </form>
        )}
        {err && <p className="text-center text-[13px] text-bear">{err}</p>}

        <Divider label="or" />

        {/* Solflare is the featured path: one tap on desktop, deep link into the Solflare app on phones. */}
        <WalletRow
          onClick={() => onChoose("solflare")}
          disabled={disabled}
          icon={
            // Bundled official mark, so it shows even when the extension isn't installed.
            // eslint-disable-next-line @next/next/no-img-element
            <img src="/wallets/solflare.svg" alt="" className="size-9 rounded-xl" />
          }
          title={
            <>
              Solflare <span className="ml-1.5 rounded-full bg-rift-soft px-2 py-0.5 align-middle text-[10px] font-bold uppercase tracking-wide text-rift">Recommended</span>
            </>
          }
          subtitle={solflareInstalled ? "Detected in this browser" : "Browser extension or the Solflare app"}
        />
        <WalletRow
          onClick={() => onChoose("wallet")}
          disabled={disabled}
          icon={
            <span className="grid size-9 place-items-center rounded-xl bg-surface-3 text-rift">
              <WalletIcon className="size-[18px]" />
            </span>
          }
          title="Solana wallet"
          subtitle="Phantom, Backpack, Jupiter and more"
        />

        <div className={cx("flex items-center justify-center gap-2 text-[13px] text-muted transition-opacity", busy ? "min-h-5 opacity-100" : "h-0 opacity-0")} aria-live="polite">
          {busy && (
            <>
              <Spinner className="size-4" /> {busy}
            </>
          )}
        </div>
      </div>

      <p className="relative mt-5 font-mono text-[11px] uppercase tracking-[0.22em] text-faint">Secured by Privy</p>
    </div>
  );
}

function BrandButton({ children, loading, className, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={cx(
        "flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-rift font-mono text-[13px] font-semibold uppercase tracking-[0.14em] text-white transition hover:brightness-110 active:scale-[0.99] disabled:opacity-45 disabled:active:scale-100",
        className,
      )}
    >
      {loading && <Spinner className="size-4 text-white" />}
      {children}
    </button>
  );
}

function WalletRow({ onClick, disabled, icon, title, subtitle }: { onClick: () => void; disabled: boolean; icon: ReactNode; title: ReactNode; subtitle: string }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="group flex w-full items-center gap-3 rounded-2xl border border-line bg-surface-2/70 px-3.5 py-3 text-left transition hover:border-rift/50 hover:bg-surface-2 disabled:opacity-60"
    >
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold">{title}</span>
        <span className="block truncate text-xs text-muted">{subtitle}</span>
      </span>
      <ArrowRight className="size-4 text-faint transition group-hover:translate-x-0.5 group-hover:text-text" />
    </button>
  );
}

function WalletTile({ icon, embedded }: { icon: string | null; embedded: boolean }) {
  if (icon) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={icon} alt="" className="size-9 rounded-xl" />;
  }
  return (
    <span className="grid size-9 place-items-center rounded-xl bg-surface-3 text-rift">
      {embedded ? <Mail className="size-[18px]" /> : <WalletIcon className="size-[18px]" />}
    </span>
  );
}

function Divider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 py-0.5 font-mono text-[11px] uppercase tracking-[0.2em] text-faint">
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
  /** Margin as a share of available balance, from the caller's trade. */
  presetCollateralPct?: number | null;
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
