"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import useSWR from "swr";
import { Search as SearchIcon } from "lucide-react";
import { PerpRow, EventCard } from "@/components/markets";
import { PostCard } from "@/components/post";
import { Avatar, Empty, Spinner, Verified, cx, inputCls } from "@/components/ui";
import type { FeedPost } from "@/lib/types";
import type { PerpMarket } from "@/lib/phoenix/types";
import type { PredictionEvent } from "@/lib/predictions/types";

type Results = {
  markets: PerpMarket[];
  traders: { id: string; username: string; display_name: string | null; avatar_url: string | null; is_verified: boolean; followers: number }[];
  predictions: PredictionEvent[];
  posts: FeedPost[];
};

export default function SearchPage() {
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const { data, isLoading } = useSWR<Results>(debounced ? `/api/search?q=${encodeURIComponent(debounced)}` : null);
  const empty = data && !data.markets.length && !data.traders.length && !data.predictions.length && !data.posts.length;
  return (
    <>
      <div className="sticky top-0 z-20 border-b border-line-soft bg-bg/85 px-4 py-3 backdrop-blur-xl">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Markets, traders, callouts…" className={cx(inputCls, "rounded-full pl-10")} />
        </div>
      </div>
      {!debounced && <Empty icon={<SearchIcon className="size-5" />} title="Search RIFT" body="Find perps like BTC or NVDA, prediction markets, traders and callouts." />}
      {isLoading && <div className="flex justify-center py-10"><Spinner /></div>}
      {empty && <Empty title={`No results for “${debounced}”`} />}
      {data && (
        <>
          {data.markets.length > 0 && <Section title="Perpetuals">{data.markets.map((m) => <PerpRow key={m.symbol} m={m} />)}</Section>}
          {data.traders.length > 0 && (
            <Section title="Traders">
              {data.traders.map((t) => (
                <Link key={t.id} href={`/u/${t.username}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface/60">
                  <Avatar src={t.avatar_url} name={t.username} size={38} />
                  <div className="flex-1">
                    <div className="flex items-center gap-1 font-semibold">{t.display_name || t.username} {t.is_verified && <Verified />}</div>
                    <div className="text-[12px] text-faint">@{t.username} · {t.followers} followers</div>
                  </div>
                </Link>
              ))}
            </Section>
          )}
          {data.predictions.length > 0 && <Section title="Predictions">{data.predictions.map((e) => <EventCard key={e.ticker} e={e} />)}</Section>}
          {data.posts.length > 0 && <Section title="Callouts">{data.posts.map((p) => <PostCard key={p.id} post={p} />)}</Section>}
        </>
      )}
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-line-soft py-2">
      <h2 className="px-4 py-2 text-[13px] font-bold uppercase tracking-wider text-faint">{title}</h2>
      {children}
    </section>
  );
}
