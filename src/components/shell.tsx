"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import useSWR from "swr";
import type { ReactNode } from "react";
import { Bell, Compass, Home, LogOut, PenLine, Search, Settings, Shield, Trophy, Wallet } from "lucide-react";
import { useAuth, useSheets, ConnectButton } from "./providers";
import { Avatar, Button, MarketIcon, PostSkeleton, cx } from "./ui";
import { usePerpMarkets } from "@/lib/client/hooks";
import { fmtPct, fmtPrice, fmtUsd, pnlColor, compact } from "@/lib/format";
import type { TraderAccountStatus } from "@/lib/phoenix/types";
import { Suspense, useEffect, useState } from "react";
import { useMarks } from "@/lib/client/hooks";
import { useToast } from "./ui";
import { FundsSheet } from "./funds";

const NAV = [
  { href: "/", label: "Feed", icon: Home },
  { href: "/explore", label: "Explore", icon: Compass },
  { href: "/leaderboard", label: "Leaderboard", icon: Trophy },
  { href: "/portfolio", label: "Portfolio", icon: Wallet },
  { href: "/search", label: "Search", icon: Search },
] as const;

export function Logo({ className }: { className?: string }) {
  return (
    <Link href="/" className={cx("flex items-center gap-2", className)} aria-label="RIFT home">
      <svg viewBox="0 0 32 32" className="size-7" aria-hidden>
        <defs>
          <linearGradient id="rg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#8f7bff" />
            <stop offset="1" stopColor="#7cc4ff" />
          </linearGradient>
        </defs>
        <path d="M6 4h9l-4 12 5 12H6z" fill="#f3f4f6" />
        <path d="M18 4h8v24h-6l-4-12z" fill="url(#rg)" />
      </svg>
      <span className="text-[19px] font-black tracking-[0.18em]">RIFT</span>
    </Link>
  );
}

const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path.startsWith(href));

export function useAccount() {
  const { me } = useAuth();
  return useSWR<{ account: TraderAccountStatus; walletUsdc: number; day: DayPnl | null }>(me ? "/api/perps/account" : null, {
    refreshInterval: 20_000,
  });
}

export type DayPnl = { pnl: number; realized: number; unrealized: number; pct: number | null };

/** Compact account header: balance, 24h PnL, deposit, notifications. */
export function AccountBar() {
  const { me } = useAuth();
  const { data, error } = useAccount();
  const [funds, setFunds] = useState(false);
  if (!me) {
    return (
      <div className="flex items-center justify-between px-4 py-3">
        <Logo className="md:hidden" />
        <span className="hidden text-sm text-muted md:block">Markets are better when opinions collide.</span>
        <ConnectButton />
      </div>
    );
  }
  const acct = data?.account;
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <Link href={`/u/${me.username}`}>
        <Avatar src={me.avatar_url} name={me.username} size={40} />
      </Link>
      <div className="min-w-0 flex-1">
        {acct ? (
          <>
            <div className="num text-[20px] font-bold leading-tight">{fmtUsd(acct.portfolioValue)}</div>
            {data?.day && (
              <div
                className={cx("num flex items-center gap-1.5 text-[12px] font-semibold", pnlColor(data.day.pnl))}
                title={`24h: ${fmtUsd(data.day.realized, { sign: true })} realized, ${fmtUsd(data.day.unrealized, { sign: true })} unrealized`}
              >
                <span>{fmtUsd(data.day.pnl, { sign: true })}</span>
                {data.day.pct != null && <span>({fmtPct(data.day.pct, { sign: true })})</span>}
                <span className="font-normal text-faint">24h</span>
              </div>
            )}
          </>
        ) : error ? (
          <div className="text-[13px] text-muted">Balance unavailable</div>
        ) : (
          <div className="h-9 w-28 animate-pulse rounded-lg bg-surface-2" />
        )}
      </div>
      <Button size="sm" variant="primary" onClick={() => setFunds(true)}>
        Deposit
      </Button>
      <Link href="/notifications" className="relative rounded-full p-2 text-text hover:bg-surface-2" aria-label="Notifications">
        <Bell className="size-[22px]" />
        {me.unread_notifications > 0 && <span className="absolute right-1.5 top-1.5 size-2.5 rounded-full border-2 border-bg bg-rift" />}
      </Link>
      <FundsSheet open={funds} onClose={() => setFunds(false)} />
    </div>
  );
}

function Sidebar() {
  const path = usePathname();
  const { me, signOut } = useAuth();
  const { openCompose } = useSheets();
  return (
    <aside className="sticky top-0 hidden h-dvh w-[232px] shrink-0 flex-col border-r border-line-soft px-3 py-5 md:flex">
      <Logo className="px-3" />
      <nav className="mt-8 flex flex-col gap-1">
        {NAV.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            className={cx(
              "flex items-center gap-3.5 rounded-xl px-3 py-2.5 text-[15px] font-semibold transition",
              isActive(path, href) ? "bg-surface-2 text-text" : "text-muted hover:bg-surface hover:text-text",
            )}
          >
            <Icon className="size-[21px]" strokeWidth={isActive(path, href) ? 2.4 : 1.9} />
            {label}
          </Link>
        ))}
        {me && (
          <Link
            href="/notifications"
            className={cx(
              "flex items-center gap-3.5 rounded-xl px-3 py-2.5 text-[15px] font-semibold transition",
              isActive(path, "/notifications") ? "bg-surface-2 text-text" : "text-muted hover:bg-surface hover:text-text",
            )}
          >
            <span className="relative">
              <Bell className="size-[21px]" />
              {me.unread_notifications > 0 && <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-rift" />}
            </span>
            Notifications
          </Link>
        )}
        {me?.is_admin && (
          <Link href="/admin" className="flex items-center gap-3.5 rounded-xl px-3 py-2.5 text-[15px] font-semibold text-muted hover:bg-surface hover:text-text">
            <Shield className="size-[21px]" /> Admin
          </Link>
        )}
      </nav>
      <Button variant="primary" className="mt-6 h-11" onClick={() => openCompose()}>
        <PenLine className="size-4" /> New play
      </Button>
      <div className="mt-auto">
        {me ? (
          <div className="flex items-center gap-2.5 rounded-xl px-2 py-2">
            <Link href={`/u/${me.username}`} className="flex min-w-0 flex-1 items-center gap-2.5">
              <Avatar src={me.avatar_url} name={me.username} size={34} />
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">{me.display_name || me.username}</div>
                <div className="truncate text-xs text-faint">@{me.username}</div>
              </div>
            </Link>
            <Link href="/settings" className="rounded-lg p-1.5 text-faint hover:text-text" aria-label="Settings">
              <Settings className="size-4" />
            </Link>
            <button onClick={signOut} className="rounded-lg p-1.5 text-faint hover:text-text" aria-label="Sign out">
              <LogOut className="size-4" />
            </button>
          </div>
        ) : (
          <ConnectButton className="w-full" />
        )}
      </div>
    </aside>
  );
}

function BottomNav() {
  const path = usePathname();
  const { openCompose } = useSheets();
  if (path.startsWith("/m/") || path.startsWith("/p/")) return null; // market pages use sticky trade bar
  // Detail and form pages have their own primary action, so the compose button would only cover it.
  const showFab = !["/post/", "/settings", "/admin"].some((p) => path.startsWith(p));
  return (
    <>
      {showFab && <button
        onClick={() => openCompose()}
        className="fixed bottom-[92px] right-4 z-30 flex size-14 items-center justify-center rounded-2xl bg-rift text-white shadow-[0_10px_30px_-8px_rgba(143,123,255,0.7)] transition active:scale-95 md:hidden"
        aria-label="New play"
      >
        <PenLine className="size-6" />
      </button>}
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-30 px-4 md:hidden">
        <div className="mx-auto flex h-[64px] max-w-md items-center justify-around rounded-[22px] border border-line bg-surface/90 backdrop-blur-xl">
          {NAV.map(({ href, label, icon: Icon }) => {
            const active = isActive(path, href);
            return (
              <Link key={href} href={href} aria-label={label} className="relative flex size-12 items-center justify-center">
                <Icon className={cx("size-[24px] transition", active ? "text-text" : "text-faint")} strokeWidth={active ? 2.5 : 1.9} />
                {active && <span className="rift-seam absolute bottom-1 h-[3px] w-4 rounded-full" />}
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}

/** Desktop right rail: trending markets (biggest 24h movers) + top callers. Real Phoenix data. */
function RightRail() {
  const { markets, loading } = usePerpMarkets();
  const movers = [...markets]
    .filter((m) => m.change24h != null && (m.volume24hUsd ?? 0) > 50_000)
    .sort((a, b) => Math.abs(b.change24h!) - Math.abs(a.change24h!))
    .slice(0, 6);
  const { data } = useSWR<{ rows: { user_id: string; username: string; avatar_url: string | null; realized_pnl: number }[] }>(
    "/api/leaderboard?window=7d&metric=pnl",
  );
  return (
    <aside className="sticky top-0 hidden h-dvh w-[330px] shrink-0 space-y-4 overflow-y-auto border-l border-line-soft px-5 py-5 xl:block">
      <section className="rounded-card border border-line-soft bg-surface p-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-bold">Trending</h3>
          <span className="text-[11px] text-faint">24h change</span>
        </div>
        {loading && <div className="h-40 animate-pulse rounded-xl bg-surface-2" />}
        <div className="space-y-1">
          {movers.map((m) => (
            <Link key={m.symbol} href={`/m/${m.symbol}`} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-surface-2">
              <MarketIcon src={m.logoUri} symbol={m.symbol} size={30} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold">{m.symbol}</div>
                <div className="num text-[11px] text-faint">${compact(m.volume24hUsd ?? 0)} vol</div>
              </div>
              <div className="text-right">
                <div className="num text-sm">{fmtPrice(m.markPrice)}</div>
                <div className={cx("num text-[12px] font-semibold", pnlColor(m.change24h))}>{fmtPct(m.change24h, { sign: true })}</div>
              </div>
            </Link>
          ))}
        </div>
      </section>
      <section className="rounded-card border border-line-soft bg-surface p-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-bold">Top callers · 7D</h3>
          <Link href="/leaderboard" className="text-xs font-semibold text-rift">
            All
          </Link>
        </div>
        {data?.rows?.length ? (
          data.rows.slice(0, 5).map((r, i) => (
            <Link key={r.user_id} href={`/u/${r.username}`} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-surface-2">
              <span className="num w-4 text-xs text-faint">{i + 1}</span>
              <Avatar src={r.avatar_url} name={r.username} size={28} />
              <span className="flex-1 truncate text-sm font-semibold">{r.username}</span>
              <span className={cx("num text-sm font-semibold", pnlColor(r.realized_pnl))}>{fmtUsd(r.realized_pnl, { sign: true, compact: true })}</span>
            </Link>
          ))
        ) : (
          <p className="text-sm text-muted">No verified closed trades this week yet. Be the first on the board.</p>
        )}
      </section>
      <p className="px-1 text-[11px] leading-relaxed text-faint">
        Perps on Phoenix, predictions on Jupiter. Non-custodial: you sign every trade. Not available in the U.S. and some other regions.
      </p>
    </aside>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-dvh max-w-[1240px]">
      {/* URL-dependent UI streams in behind static fallbacks so the shell still prerenders. */}
      <Suspense fallback={<div className="hidden w-[232px] shrink-0 border-r border-line-soft md:block" />}>
        <Sidebar />
      </Suspense>
      <main className="min-w-0 flex-1 pb-28 md:pb-10">
        <div className="mx-auto max-w-[640px] md:border-r md:border-line-soft xl:border-r-0">
          <Suspense fallback={<><PostSkeleton /><PostSkeleton /></>}>{children}</Suspense>
        </div>
      </main>
      <RightRail />
      <Suspense fallback={null}>
        <BottomNav />
      </Suspense>
      <AlertWatcher />
    </div>
  );
}

export function PageHeader({ title, back, right, sub }: { title: ReactNode; back?: boolean; right?: ReactNode; sub?: ReactNode }) {
  return (
    <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-line-soft bg-bg/85 px-4 py-3 backdrop-blur-xl">
      {back && (
        <button onClick={() => history.back()} className="-ml-1 rounded-full p-1.5 hover:bg-surface-2" aria-label="Back">
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.2">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
      )}
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-lg font-bold">{title}</h1>
        {sub && <div className="text-xs text-muted">{sub}</div>}
      </div>
      {right}
    </header>
  );
}

/** Checks device-local price alerts against live Phoenix marks. */
function AlertWatcher() {
  const marks = useMarks();
  const toast = useToast();
  const [alerts, setAlerts] = useState<{ symbol: string; price: number; above: boolean }[]>([]);
  useEffect(() => {
    const load = () => setAlerts(JSON.parse(localStorage.getItem("rift:alerts") || "[]"));
    load();
    window.addEventListener("rift:alerts", load);
    return () => window.removeEventListener("rift:alerts", load);
  }, []);
  useEffect(() => {
    if (!alerts.length) return;
    const hit = alerts.filter((a) => marks[a.symbol] != null && (a.above ? marks[a.symbol] >= a.price : marks[a.symbol] <= a.price));
    if (!hit.length) return;
    for (const a of hit) {
      const text = `${a.symbol} crossed ${fmtPrice(a.price)}`;
      toast({ tone: "info", text });
      if ("Notification" in window && Notification.permission === "granted") new Notification("RIFT price alert", { body: text });
    }
    const rest = alerts.filter((a) => !hit.includes(a));
    localStorage.setItem("rift:alerts", JSON.stringify(rest));
    window.dispatchEvent(new Event("rift:alerts"));
  }, [marks, alerts, toast]);
  return null;
}
