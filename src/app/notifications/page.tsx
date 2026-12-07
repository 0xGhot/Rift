"use client";
import Link from "next/link";
import { useEffect } from "react";
import useSWR from "swr";
import { Bell, Copy, Heart, MessageCircle, Repeat2, Target, Trophy, UserPlus, Zap } from "lucide-react";
import { PageHeader } from "@/components/shell";
import { useAuth } from "@/components/providers";
import { Avatar, Button, Empty, ErrorState, Skeleton, cx } from "@/components/ui";
import { api } from "@/lib/client/api";
import { timeAgo } from "@/lib/format";
import type { NotificationItem } from "@/lib/types";

const META: Record<string, { icon: React.ReactNode; text: string; href: (ref: string | null, actor: string | null) => string }> = {
  follow: { icon: <UserPlus className="size-4 text-ice" />, text: "followed you", href: (_r, a) => (a ? `/u/${a}` : "/") },
  like: { icon: <Heart className="size-4 text-bear" />, text: "liked your callout", href: (r) => `/post/${r}` },
  repost: { icon: <Repeat2 className="size-4 text-bull" />, text: "reposted your callout", href: (r) => `/post/${r}` },
  comment: { icon: <MessageCircle className="size-4 text-rift" />, text: "replied to your callout", href: (r) => `/post/${r}#reply` },
  reply: { icon: <MessageCircle className="size-4 text-rift" />, text: "replied to your comment", href: (r) => `/post/${r}#reply` },
  new_callout: { icon: <Zap className="size-4 text-warn" />, text: "posted a new callout", href: (r) => `/post/${r}` },
  copy_executed: { icon: <Copy className="size-4 text-bull" />, text: "copied your call on Phoenix", href: (r) => `/post/${r}` },
  position_event: { icon: <Target className="size-4 text-ice" />, text: "One of your positions closed", href: () => "/portfolio" },
  reward: { icon: <Trophy className="size-4 text-warn" />, text: "Creator reward updated", href: () => "/portfolio" },
  prediction_update: { icon: <Target className="size-4 text-rift" />, text: "A market you called updated", href: () => "/portfolio" },
  prediction_resolved: { icon: <Trophy className="size-4 text-rift" />, text: "A market you called has resolved", href: () => "/portfolio" },
};

export default function NotificationsPage() {
  const { me, openConnect, refresh } = useAuth();
  const { data, error, isLoading, mutate } = useSWR<{ items: NotificationItem[] }>(me ? "/api/notifications" : null);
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
        <Empty icon={<Bell className="size-5" />} title="Stay in the loop" body="Connect to see follows, replies, copies of your calls and resolved markets." action={<Button variant="primary" onClick={openConnect}>Connect wallet</Button>} />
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
      {data && !data.items.length && <Empty icon={<Bell className="size-5" />} title="Nothing yet" body="Post a callout. Replies, follows and copies show up here." />}
      {data?.items.map((n) => {
        const m = META[n.type] ?? { icon: <Bell className="size-4" />, text: n.type, href: () => "/" };
        const actor = n.actor;
        return (
          <Link key={n.id} href={m.href(n.reference_id, actor?.username ?? null)} className={cx("flex items-start gap-3 border-b border-line-soft px-4 py-3 transition hover:bg-surface/60", !n.read_at && "bg-rift/[0.06]")}>
            <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-2">{m.icon}</div>
            <div className="min-w-0 flex-1">
              {actor && <Avatar src={actor.avatar_url} name={actor.username} size={28} />}
              <p className="mt-1 text-[14px]">
                {actor && <b>{actor.display_name || actor.username} </b>}
                <span className={actor ? "text-muted" : ""}>{m.text}</span>
              </p>
              <span className="text-[12px] text-faint">{timeAgo(n.created_at)}</span>
            </div>
            {!n.read_at && <span className="mt-2 size-2 rounded-full bg-rift" />}
          </Link>
        );
      })}
    </>
  );
}
