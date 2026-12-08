"use client";
import Link from "next/link";
import { useEffect, type ReactNode } from "react";
import useSWR from "swr";
import { Bell, CircleCheck, Flame, Gift, Heart, Megaphone, MessageCircle, Repeat2, Scale, ShieldX, Target, Trophy, UserPlus, Vote, Zap } from "lucide-react";
import { PageHeader } from "@/components/shell";
import { useAuth } from "@/components/providers";
import { Avatar, Button, Empty, ErrorState, MarketIcon, Skeleton, cx } from "@/components/ui";
import { api } from "@/lib/client/api";
import { usePerpMarkets } from "@/lib/client/hooks";
import { fmtPct, fmtPrice, fmtUsd, timeAgo } from "@/lib/format";
import type { NotificationDetail, NotificationItem } from "@/lib/types";

type Badge = { icon: ReactNode; cls: string };
const badge = (Icon: typeof Bell, cls: string): Badge => ({ icon: <Icon className="size-3" strokeWidth={2.6} />, cls });

const BULL = "bg-bull text-[#04140d]";
const BEAR = "bg-bear text-[#1a0308]";
const RIFT = "bg-rift text-white";
const WARN = "bg-warn text-[#1a1203]";
const MUTED = "bg-surface-3 text-muted";

type Rendered = { lead: ReactNode; badge: Badge; title: ReactNode; sub?: ReactNode; href: string };

/** "BTC 5x short" */
function positionLabel(d: NotificationDetail) {
  return `${d.market ?? "Position"} ${d.leverage ? `${Math.round(d.leverage)}x ` : ""}${d.direction ?? ""}`.trim();
}

function render(n: NotificationItem, logo: (s: string | null | undefined) => string | null | undefined): Rendered {
  const d = n.detail ?? {};
  const a = n.actor;
  const who = a ? <b>{a.display_name || a.username}</b> : null;
  const actorLead = a ? <Avatar src={a.avatar_url} name={a.username} size={40} /> : <div className="size-10 rounded-full bg-surface-2" />;
  const postHref = d.post_id ? `/post/${d.post_id}` : n.reference_id ? `/post/${n.reference_id}` : "/";
  const excerpt = d.excerpt ? <span className="line-clamp-1">“{d.excerpt}”</span> : undefined;
  const on = d.market ? ` on ${d.market}` : "";

  switch (n.type) {
    case "position_event": {
      const label = positionLabel(d);
      const roe = d.pnl != null && d.collateral ? d.pnl / d.collateral : null;
      const sub =
        d.pnl != null ? (
          <span className="num">
            <span className={d.pnl >= 0 ? "text-bull" : "text-bear"}>
              {fmtUsd(d.pnl, { sign: true })}
              {roe != null && ` (${fmtPct(roe, { sign: true })})`}
            </span>
            {d.exit_price != null && <span className="text-faint"> · closed at {fmtPrice(d.exit_price)}</span>}
          </span>
        ) : undefined;
      const lead = <MarketIcon src={logo(d.market)} symbol={d.market ?? "?"} size={40} />;
      const href = d.post_id ? `/post/${d.post_id}` : "/portfolio?tab=history";
      const reason = d.close_reason ?? (d.status === "liquidated" ? "liquidated" : null);
      if (reason === "takeProfit") return { lead, href, sub, badge: badge(Target, BULL), title: <>Take-profit hit on your <b>{label}</b></> };
      if (reason === "stopLoss") return { lead, href, sub, badge: badge(ShieldX, BEAR), title: <>Stop-loss hit on your <b>{label}</b></> };
      if (reason === "liquidated") return { lead, href, sub, badge: badge(Flame, BEAR), title: <>Your <b>{label}</b> was liquidated</> };
      if (reason === "adl") return { lead, href, sub, badge: badge(Scale, WARN), title: <>Your <b>{label}</b> was auto-deleveraged by Phoenix</> };
      return { lead, href, sub, badge: badge(CircleCheck, MUTED), title: <>Your <b>{label}</b> closed</> };
    }
    case "copy_executed":
      return {
        lead: actorLead,
        href: postHref,
        badge: badge(Zap, RIFT),
        title: <>{who} copied your {d.market ? <b>{d.market}</b> : null} play</>,
        sub: d.direction ? (
          <span className="num">
            Opened {d.leverage ? `${Math.round(d.leverage)}x ` : ""}
            {d.direction}
            {d.size ? ` · ${fmtUsd(d.size, { compact: true })} position` : ""}
          </span>
        ) : excerpt,
      };
    case "follow":
      return { lead: actorLead, href: a ? `/u/${a.username}` : "/", badge: badge(UserPlus, RIFT), title: <>{who} followed you</> };
    case "like":
      return { lead: actorLead, href: postHref, badge: badge(Heart, BEAR), title: <>{who} liked your play{on}</>, sub: excerpt };
    case "repost":
      return { lead: actorLead, href: postHref, badge: badge(Repeat2, BULL), title: <>{who} reposted your play{on}</>, sub: excerpt };
    case "comment":
      return { lead: actorLead, href: `${postHref}#reply`, badge: badge(MessageCircle, RIFT), title: <>{who} replied to your play{on}</>, sub: excerpt };
    case "reply":
      return { lead: actorLead, href: `${postHref}#reply`, badge: badge(MessageCircle, RIFT), title: <>{who} replied to your comment</>, sub: excerpt };
    case "new_callout":
      return { lead: actorLead, href: postHref, badge: badge(Megaphone, WARN), title: <>{who} posted a new play{on}</>, sub: excerpt };
    case "reward": {
      const lead = d.market ? <MarketIcon src={logo(d.market)} symbol={d.market} size={40} /> : <div className="grid size-10 place-items-center rounded-full bg-surface-2"><Gift className="size-5 text-warn" /></div>;
      const amt = <b className="num text-bull">{fmtUsd(d.amount ?? 0, { decimals: 4 })}</b>;
      const roi = d.roi != null ? <span className={d.roi >= 0 ? "text-bull" : "text-bear"}>{fmtPct(d.roi, { sign: true })}</span> : null;
      const base = { lead, href: "/portfolio?tab=rewards", badge: badge(Gift, WARN) };
      if (d.status === "paid") return { ...base, badge: badge(Gift, BULL), title: <>RIFT paid out your claimable rewards</> };
      if (d.reward_kind === "creator") return { ...base, title: <>You earned {amt} from @{d.trader}&apos;s copy of your {d.market} play</>, sub: <span className="num">Their {positionLabel(d)} closed {roi}</span> };
      if (d.reward_kind === "tail_rebate") return { ...base, title: <>{amt} cashback on your {d.market} copy</>, sub: <span className="num">Your {positionLabel(d)} closed {roi}</span> };
      if (d.reward_kind === "referral") return { ...base, title: <>You earned {amt} from @{d.trader}&apos;s {d.market} trade</>, sub: <>Referral reward</> };
      return { ...base, title: <>Plays reward updated</> };
    }
    case "prediction_resolved": {
      const won = d.result != null && d.result === d.outcome;
      return {
        lead: <div className="grid size-10 place-items-center rounded-full bg-surface-2"><Vote className="size-5 text-rift" /></div>,
        href: d.post_id ? `/post/${d.post_id}` : "/portfolio?tab=positions",
        badge: badge(Trophy, d.result == null ? MUTED : won ? BULL : BEAR),
        title: d.result ? <>Your <b>{d.outcome?.toUpperCase()}</b> call {won ? "was right" : "missed"}: resolved {d.result.toUpperCase()}</> : <>A market you called has resolved</>,
        sub: d.title ? <span className="line-clamp-1">{d.title}</span> : undefined,
      };
    }
    case "prediction_update":
      return {
        lead: <div className="grid size-10 place-items-center rounded-full bg-surface-2"><Vote className="size-5 text-rift" /></div>,
        href: d.post_id ? `/post/${d.post_id}` : "/portfolio?tab=positions",
        badge: badge(Vote, RIFT),
        title: <>A market you called updated</>,
        sub: d.title ? <span className="line-clamp-1">{d.title}</span> : undefined,
      };
    default:
      return { lead: actorLead, href: "/", badge: badge(Bell, MUTED), title: <>{who} {n.type}</> };
  }
}

export default function NotificationsPage() {
  const { me, openConnect, refresh } = useAuth();
  const { data, error, isLoading, mutate } = useSWR<{ items: NotificationItem[] }>(me ? "/api/notifications" : null);
  const { markets } = usePerpMarkets();
  const logo = (s: string | null | undefined) => markets.find((m) => m.symbol === s)?.logoUri;
  const unread = data?.items.filter((n) => !n.read_at).length ?? 0;

  // Opening the inbox marks everything as seen after a short delay, so unread styling is visible first.
  useEffect(() => {
    if (!unread) return;
    const t = setTimeout(async () => {
      await api("/api/notifications", "POST", { all: true }).catch(() => {});
      void refresh();
    }, 2500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unread]);

  if (!me)
    return (
      <>
        <PageHeader title="Notifications" />
        <Empty icon={<Bell className="size-5" />} title="Stay in the loop" body="Connect to see follows, replies, copies and your TP/SL fills." action={<Button variant="primary" onClick={openConnect}>Connect wallet</Button>} />
      </>
    );
  return (
    <>
      <PageHeader
        title="Notifications"
        right={
          unread > 0 && (
            <Button size="sm" variant="ghost" onClick={async () => { await api("/api/notifications", "POST", { all: true }); await mutate(); void refresh(); }}>
              Mark all read
            </Button>
          )
        }
      />
      {error && <ErrorState message={(error as Error).message} onRetry={() => void mutate()} />}
      {isLoading && <div className="space-y-2 p-4">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-14" />)}</div>}
      {data && !data.items.length && <Empty icon={<Bell className="size-5" />} title="Nothing yet" body="Post a play. Replies, follows, copies and TP/SL fills show up here." />}
      {data?.items.map((n) => {
        const r = render(n, logo);
        return (
          <Link key={n.id} href={r.href} className={cx("flex items-start gap-3 border-b border-line-soft px-4 py-3 transition hover:bg-surface/60", !n.read_at && "bg-rift/[0.06]")}>
            <div className="relative shrink-0">
              {r.lead}
              <span className={cx("absolute -bottom-0.5 -right-0.5 grid size-[18px] place-items-center rounded-full border-2 border-bg", r.badge.cls)}>{r.badge.icon}</span>
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[14px] leading-snug">{r.title}</p>
              {r.sub && <div className="mt-0.5 text-[13px] text-muted">{r.sub}</div>}
              <span className="text-[12px] text-faint">{timeAgo(n.created_at)}</span>
            </div>
            {!n.read_at && <span className="mt-2 size-2 shrink-0 rounded-full bg-rift" />}
          </Link>
        );
      })}
    </>
  );
}
