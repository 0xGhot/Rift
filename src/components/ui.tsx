"use client";
import clsx from "clsx";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, BadgeCheck, Loader2, X } from "lucide-react";
import { usePerpMarkets } from "@/lib/client/hooks";

export { clsx as cx };
const noopSubscribe = () => () => {};

// --------------------------------------------------------------------------
// Button
// --------------------------------------------------------------------------
type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "bull" | "bear" | "outline" | "danger";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
};
export function Button({ variant = "secondary", size = "md", loading, className, children, disabled, ...rest }: BtnProps) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={clsx(
        "inline-flex items-center justify-center gap-2 rounded-full font-semibold transition active:scale-[0.98] disabled:opacity-45 disabled:active:scale-100 select-none",
        size === "sm" && "h-8 px-3 text-[13px]",
        size === "md" && "h-10 px-4 text-sm",
        size === "lg" && "h-13 px-6 text-base",
        variant === "primary" && "bg-rift text-white hover:brightness-110",
        variant === "secondary" && "bg-surface-3 text-text hover:bg-[#252a33]",
        variant === "ghost" && "text-muted hover:text-text hover:bg-surface-2",
        variant === "outline" && "border border-line text-text hover:bg-surface-2",
        variant === "bull" && "bg-bull text-[#04140d] hover:brightness-105",
        variant === "bear" && "bg-bear text-[#1a0308] hover:brightness-105",
        variant === "danger" && "bg-bear-soft text-bear hover:bg-bear/20",
        className,
      )}
    >
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  );
}

// --------------------------------------------------------------------------
// Avatar: real image if provided, otherwise a flat initial.
// --------------------------------------------------------------------------
export function Avatar({ src, name, size = 40, ring }: { src?: string | null; name: string; size?: number; ring?: "bull" | "bear" | "rift" | null }) {
  return (
    <span
      className={clsx(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold",
        !src && "bg-surface-3 text-muted",
        ring === "bull" && "ring-2 ring-bull/70 ring-offset-2 ring-offset-bg",
        ring === "bear" && "ring-2 ring-bear/70 ring-offset-2 ring-offset-bg",
        ring === "rift" && "ring-2 ring-rift/70 ring-offset-2 ring-offset-bg",
      )}
      style={{
        width: size,
        height: size,
        fontSize: size * 0.4,
      }}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" className="size-full object-cover" referrerPolicy="no-referrer" />
      ) : (
        name.slice(0, 1).toUpperCase()
      )}
    </span>
  );
}

export function Verified({ className }: { className?: string }) {
  return <BadgeCheck className={clsx("size-4 shrink-0 fill-rift text-bg", className)} aria-label="Verified" />;
}

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** Market logo. Without `src` it looks the logo up from the (shared, cached) market list. */
export function MarketIcon({ src, symbol, size = 36 }: { src?: string | null; symbol: string; size?: number }) {
  const h = hash(symbol);
  const { markets } = usePerpMarkets();
  const [broken, setBroken] = useState<string | null>(null);
  const sym = symbol.replace(/-PERP$/i, "").toUpperCase();
  const logo = src ?? markets.find((m) => m.symbol.toUpperCase() === sym)?.logoUri ?? null;
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[30%] bg-surface-3 font-bold"
      style={{ width: size, height: size, fontSize: size * 0.32, color: `hsl(${h % 360} 70% 70%)` }}
    >
      {logo && broken !== logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logo} alt="" className="size-full object-cover" onError={() => setBroken(logo)} />
      ) : (
        symbol.slice(0, 3)
      )}
    </span>
  );
}

// --------------------------------------------------------------------------
// States
// --------------------------------------------------------------------------
export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx("animate-pulse rounded-xl bg-surface-2", className)} />;
}

export function PostSkeleton() {
  return (
    <div className="flex gap-3 border-b border-line-soft px-4 py-4">
      <Skeleton className="size-10 rounded-full" />
      <div className="flex-1 space-y-2.5">
        <Skeleton className="h-3.5 w-40" />
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-2/3" />
        <Skeleton className="h-20 w-full rounded-2xl" />
      </div>
    </div>
  );
}

export function Empty({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-8 py-14 text-center animate-fade">
      {icon && <div className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-surface-2 text-muted">{icon}</div>}
      <p className="font-semibold">{title}</p>
      {body && <p className="mt-1.5 max-w-xs text-sm text-muted">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message?: string; onRetry?: () => void }) {
  return (
    <div className="m-4 flex items-start gap-3 rounded-card border border-line bg-surface p-4 text-sm">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-bear" />
      <div className="flex-1">
        <p className="text-text">{message || "Something went wrong loading this."}</p>
        {onRetry && (
          <button onClick={onRetry} className="mt-2 font-semibold text-bear hover:underline">
            Try again
          </button>
        )}
      </div>
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={clsx("size-5 animate-spin text-muted", className)} />;
}

export function Chip({ tone = "neutral", children, className }: { tone?: "bull" | "bear" | "rift" | "neutral" | "warn"; children: ReactNode; className?: string }) {
  return (
    <span
      className={clsx(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[12px] font-semibold",
        tone === "bull" && "bg-bull-soft text-bull",
        tone === "bear" && "bg-bear-soft text-bear",
        tone === "rift" && "bg-rift-soft text-rift",
        tone === "warn" && "bg-warn/15 text-warn",
        tone === "neutral" && "bg-surface-3 text-muted",
        className,
      )}
    >
      {children}
    </span>
  );
}

// --------------------------------------------------------------------------
// Tabs (underline) and segmented control
// --------------------------------------------------------------------------
export function Tabs<T extends string>({
  value,
  onChange,
  items,
  className,
  right,
}: {
  value: T;
  onChange: (v: T) => void;
  items: { value: T; label: ReactNode }[];
  className?: string;
  right?: ReactNode;
}) {
  return (
    <div className={clsx("flex items-center border-b border-line-soft", className)}>
      <div className="scrollbar-none flex flex-1 gap-6 overflow-x-auto px-4">
        {items.map((it) => (
          <button
            key={it.value}
            onClick={() => onChange(it.value)}
            className={clsx(
              "relative shrink-0 py-3.5 text-[15px] font-semibold transition",
              value === it.value ? "text-text" : "text-faint hover:text-muted",
            )}
          >
            {it.label}
            {value === it.value && <span className="rift-seam absolute inset-x-0 -bottom-px h-[2px] rounded-full" />}
          </button>
        ))}
      </div>
      {right && <div className="pr-3">{right}</div>}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  items,
  size = "md",
}: {
  value: T;
  onChange: (v: T) => void;
  items: { value: T; label: ReactNode }[];
  size?: "sm" | "md";
}) {
  return (
    <div className="inline-flex rounded-full border border-line bg-surface p-0.5">
      {items.map((it) => (
        <button
          key={it.value}
          onClick={() => onChange(it.value)}
          className={clsx(
            "rounded-full font-semibold transition",
            size === "sm" ? "px-2.5 py-1 text-[12px]" : "px-3.5 py-1.5 text-[13px]",
            value === it.value ? "bg-text text-bg" : "text-muted hover:text-text",
          )}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

// --------------------------------------------------------------------------
// Sheet: bottom sheet on mobile, centered panel on desktop.
// --------------------------------------------------------------------------

/**
 * The part of the screen the user can actually see. On phones the on-screen keyboard shrinks the
 * visual viewport without resizing the page, so a sheet pinned to the layout viewport ends up behind
 * the keyboard and the browser scrolls the whole page to compensate. Tracking the visual viewport
 * keeps the sheet sitting right on top of the keyboard and the page underneath perfectly still.
 */
function useVisibleViewport(active: boolean) {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (!active || !vv) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setBox({ top: vv.offsetTop, height: vv.height }));
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      cancelAnimationFrame(frame);
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      setBox(null);
    };
  }, [active]);
  return box;
}

export function Sheet({
  open,
  onClose,
  children,
  title,
  wide,
  tall,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  title?: ReactNode;
  wide?: boolean;
  /** Fixed height on phones, so content changes inside (tabs, pickers) scroll instead of resizing the sheet. */
  tall?: boolean;
}) {
  const mounted = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const viewport = useVisibleViewport(open);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  if (!mounted || !open) return null;
  return createPortal(
    <div
      className="fixed inset-x-0 top-0 z-50 flex h-dvh items-end justify-center transition-[height,top] duration-200 ease-out md:items-center"
      style={viewport ? { top: viewport.top, height: viewport.height } : undefined}
    >
      <div className="absolute inset-0 bg-black/70 backdrop-blur-[2px] animate-fade" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        className={clsx(
          "relative flex max-h-[calc(100%-max(12px,env(safe-area-inset-top)))] w-full flex-col overflow-hidden rounded-t-[26px] border border-line bg-surface animate-sheet md:max-h-[92%] md:rounded-[26px] md:animate-rise",
          tall && "h-[calc(100%-max(12px,env(safe-area-inset-top)))] md:h-auto",
          wide ? "md:max-w-2xl" : "md:max-w-md",
        )}
      >
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-line md:hidden" />
        {title !== undefined && (
          <div className="flex shrink-0 items-center justify-between px-5 pt-3 pb-1 md:pt-5">
            <div className="text-lg font-bold">{title}</div>
            <button onClick={onClose} className="rounded-full p-1.5 text-muted hover:bg-surface-2 hover:text-text" aria-label="Close">
              <X className="size-5" />
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

// --------------------------------------------------------------------------
// Toasts
// --------------------------------------------------------------------------
type Toast = { id: number; tone: "success" | "error" | "info"; text: string; href?: string; hrefLabel?: string };
const ToastCtx = createContext<(t: Omit<Toast, "id">) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const id = useRef(0);
  const push = useCallback((t: Omit<Toast, "id">) => {
    const tid = ++id.current;
    setToasts((ts) => [...ts.slice(-2), { ...t, id: tid }]);
    setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== tid)), t.tone === "error" ? 6000 : 3800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex flex-col items-center gap-2 px-4">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={clsx(
              "pointer-events-auto flex max-w-md items-center gap-3 rounded-2xl border px-4 py-3 text-sm shadow-2xl animate-rise",
              t.tone === "success" && "border-bull/30 bg-[#0c1a15]",
              t.tone === "error" && "border-bear/30 bg-[#1c0d11]",
              t.tone === "info" && "border-line bg-surface-2",
            )}
          >
            <span
              className={clsx(
                "size-2 shrink-0 rounded-full",
                t.tone === "success" ? "bg-bull" : t.tone === "error" ? "bg-bear" : "bg-rift",
              )}
            />
            <span className="flex-1">{t.text}</span>
            {t.href && (
              <a href={t.href} target="_blank" rel="noreferrer" className="font-semibold text-rift hover:underline">
                {t.hrefLabel || "View"}
              </a>
            )}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center justify-between text-[13px] font-medium text-muted">
        {label}
        {hint && <span className="text-faint">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export const inputCls =
  "w-full rounded-xl border border-line bg-surface-2 px-3.5 py-2.5 text-[15px] text-text placeholder:text-faint outline-none transition focus:border-rift/60";
