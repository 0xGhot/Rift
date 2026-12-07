"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import useSWR from "swr";
import { Calendar, Copy, ExternalLink, Settings } from "lucide-react";
import { PageHeader } from "@/components/shell";
import { Feed } from "@/components/feed";
import { FollowButton } from "@/components/follow";
import { useAuth } from "@/components/providers";
import { Avatar, Button, Empty, ErrorState, Skeleton, Tabs, Verified, cx, useToast } from "@/components/ui";
import { fmtPct, fmtUsd, pnlColor, shortAddr } from "@/lib/format";
import type { Profile } from "@/lib/types";

type Tab = "callouts" | "open" | "closed" | "predictions";

export default function ProfilePage() {
  const { username } = useParams<{ username: string }>();
  const { data, error, mutate } = useSWR<{ profile: Profile }>(`/api/users/${encodeURIComponent(username)}`);
  const { me } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("callouts");
  const p = data?.profile;
  const query = useMemo(() => {
    const q = new URLSearchParams({ author: username });
    if (tab === "open") q.set("state", "open");
    if (tab === "closed") q.set("state", "closed");
    if (tab === "predictions") q.set("marketType", "prediction");
    return q.toString();
  }, [username, tab]);

  if (error) return (<><PageHeader title="Profile" back /><ErrorState message={(error as Error).message} /></>);
  const s = p?.stats;
  const mine = me?.id === p?.id;
  return (
    <>
      <PageHeader title={p ? p.display_name || p.username : "Profile"} sub={p ? `${p.callouts} callouts` : undefined} back />
      {!p ? (
        <div className="space-y-3 p-4"><Skeleton className="h-20 w-20 rounded-full" /><Skeleton className="h-24" /></div>
      ) : (
        <>
          <div className="relative">
            <div className="h-24 bg-gradient-to-r from-rift/30 via-ice/10 to-transparent" />
            <div className="-mt-10 flex items-end justify-between px-4">
              <div className="rounded-full ring-4 ring-bg"><Avatar src={p.avatar_url} name={p.username} size={80} /></div>
              {mine ? (
                <Link href="/settings"><Button variant="outline" size="sm"><Settings className="size-4" /> Edit profile</Button></Link>
              ) : (
                <FollowButton username={p.username} following={p.viewer_follows} size="md" onChange={() => void mutate()} />
              )}
            </div>
          </div>
          <div className="px-4 pt-3">
            <div className="flex items-center gap-1.5">
              <h1 className="text-xl font-bold">{p.display_name || p.username}</h1>
              {p.is_verified && <Verified className="size-5" />}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 text-[13px] text-faint">
              <span>@{p.username}</span>
              <button
                className="flex items-center gap-1 hover:text-text"
                onClick={() => {
                  void navigator.clipboard.writeText(p.wallet_address);
                  toast({ tone: "success", text: "Wallet address copied" });
                }}
              >
                <span className="num">{shortAddr(p.wallet_address)}</span> <Copy className="size-3" />
              </button>
              {p.x_handle && (
                <a href={`https://x.com/${p.x_handle}`} target="_blank" rel="noreferrer" className="flex items-center gap-1 hover:text-text">
                  𝕏 {p.x_handle} <ExternalLink className="size-3" />
                </a>
              )}
              <span className="flex items-center gap-1"><Calendar className="size-3" /> Joined {new Date(p.created_at).toLocaleDateString(undefined, { month: "short", year: "numeric" })}</span>
            </div>
            {p.bio && <p className="mt-2 whitespace-pre-wrap text-[14px]">{p.bio}</p>}
            <div className="mt-2 flex gap-4 text-[13px]">
              <span><b className="num">{p.following}</b> <span className="text-faint">following</span></span>
              <span><b className="num">{p.followers}</b> <span className="text-faint">followers</span></span>
            </div>
          </div>

          {s && (
            <div className="mx-4 mt-4 overflow-hidden rounded-3xl border border-line bg-surface">
              <div className="flex items-center justify-between border-b border-line-soft px-4 py-2.5 text-[12px]">
                <span className="font-semibold text-muted">Verified track record</span>
                <span className="text-faint">Phoenix and World only, never self-reported</span>
              </div>
              <div className="grid grid-cols-2 divide-x divide-line-soft sm:grid-cols-4">
                <Metric k="Realized PnL" v={fmtUsd(s.realized_pnl, { sign: true, compact: true })} tone={pnlColor(s.realized_pnl)} />
                <Metric k="Return on capital" v={fmtPct(s.return_on_collateral, { sign: true })} tone={pnlColor(s.return_on_collateral)} />
                <Metric k="Win rate" v={s.closed_trades ? fmtPct(s.win_rate) : "—"} sub={`${s.wins}/${s.closed_trades} trades`} />
                <Metric k="Prediction accuracy" v={s.prediction_calls ? fmtPct(s.prediction_correct / s.prediction_calls) : "—"} sub={`${s.prediction_correct}/${s.prediction_calls} resolved`} />
              </div>
              <div className="border-t border-line-soft px-4 py-2 text-[12px] text-faint">
                {s.verified_trades} verified trades · {s.open_trades} open now
              </div>
            </div>
          )}

          <Tabs
            className="mt-4"
            value={tab}
            onChange={setTab}
            items={[
              { value: "callouts", label: "Callouts" },
              { value: "open", label: "Open" },
              { value: "closed", label: "Closed" },
              { value: "predictions", label: "Predictions" },
            ]}
          />
          <Feed key={query} query={query} empty={<Empty title={mine ? "You haven't posted yet" : `@${p.username} hasn't posted here yet`} />} />
        </>
      )}
    </>
  );
}

function Metric({ k, v, tone, sub }: { k: string; v: string; tone?: string; sub?: string }) {
  return (
    <div className="p-4">
      <div className="text-[11px] text-faint">{k}</div>
      <div className={cx("num mt-1 text-lg font-bold", tone)}>{v}</div>
      {sub && <div className="num text-[11px] text-faint">{sub}</div>}
    </div>
  );
}
