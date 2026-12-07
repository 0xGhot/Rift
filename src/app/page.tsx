"use client";
import { useMemo, useState } from "react";
import { SlidersHorizontal, Users, PenLine } from "lucide-react";
import { AccountBar } from "@/components/shell";
import { Feed } from "@/components/feed";
import { Tabs, Sheet, Button, Empty, cx } from "@/components/ui";
import { useAuth, useSheets } from "@/components/providers";

type Tab = "callouts" | "following" | "best";
type Filters = { market: "" | "perp" | "prediction"; dir: "" | "long" | "short"; state: "" | "open" | "closed"; following: boolean };
const NONE: Filters = { market: "", dir: "", state: "", following: false };

export default function FeedPage() {
  const [tab, setTab] = useState<Tab>("callouts");
  const [filters, setFilters] = useState<Filters>(NONE);
  const [filterOpen, setFilterOpen] = useState(false);
  const { me, openConnect } = useAuth();
  const { openCompose } = useSheets();
  const active = Object.values(filters).filter(Boolean).length;

  const query = useMemo(() => {
    const q = new URLSearchParams({ tab });
    if (filters.market) q.set("market", filters.market);
    if (filters.dir) q.set("dir", filters.dir);
    if (filters.state) q.set("state", filters.state);
    if (filters.following) q.set("following", "1");
    return q.toString();
  }, [tab, filters]);

  return (
    <>
      <div className="sticky top-0 z-20 border-b border-line-soft bg-bg/85 backdrop-blur-xl">
        <AccountBar />
        <Tabs
          value={tab}
          onChange={setTab}
          className="border-b-0"
          items={[
            { value: "callouts", label: "Callouts" },
            { value: "following", label: "Following" },
            { value: "best", label: "Best" },
          ]}
          right={
            <button
              onClick={() => setFilterOpen(true)}
              className={cx("relative rounded-full p-2 transition hover:bg-surface-2", active ? "text-rift" : "text-muted")}
              aria-label="Filter feed"
            >
              <SlidersHorizontal className="size-5" />
              {active > 0 && <span className="num absolute -right-0.5 -top-0.5 flex size-4 items-center justify-center rounded-full bg-rift text-[10px] font-bold text-white">{active}</span>}
            </button>
          }
        />
      </div>

      {tab === "following" && !me ? (
        <Empty icon={<Users className="size-5" />} title="Follow traders you trust" body="Connect your wallet to see callouts from the people you follow." action={<Button variant="primary" onClick={openConnect}>Connect wallet</Button>} />
      ) : (
        <Feed
          key={query}
          query={query}
          live={tab !== "best"}
          empty={
            tab === "following" ? (
              <Empty icon={<Users className="size-5" />} title="Your following feed is quiet" body="Follow traders from Explore or the Leaderboard and their calls land here." />
            ) : active ? (
              <Empty title="No callouts match these filters" action={<Button onClick={() => setFilters(NONE)}>Clear filters</Button>} />
            ) : (
              <Empty
                icon={<PenLine className="size-5" />}
                title="No callouts yet"
                body="Be the first. Post a thesis, back it with a real position, and let the market decide."
                action={<Button variant="primary" onClick={() => openCompose()}>New callout</Button>}
              />
            )
          }
        />
      )}

      <Sheet open={filterOpen} onClose={() => setFilterOpen(false)} title="Filter callouts">
        <div className="space-y-5 px-5 pb-6 pt-2">
          <Group label="Markets" value={filters.market} onChange={(v) => setFilters((f) => ({ ...f, market: v }))} options={[["", "All"], ["perp", "Perpetuals"], ["prediction", "Predictions"]]} />
          <Group label="Direction" value={filters.dir} onChange={(v) => setFilters((f) => ({ ...f, dir: v }))} options={[["", "Any"], ["long", "Long / bullish"], ["short", "Short / bearish"]]} />
          <Group label="Status" value={filters.state} onChange={(v) => setFilters((f) => ({ ...f, state: v }))} options={[["", "Any"], ["open", "Open calls"], ["closed", "Closed calls"]]} />
          <label className="flex items-center justify-between rounded-2xl border border-line bg-surface-2 px-4 py-3">
            <span className="font-semibold">Only traders I follow</span>
            <input
              type="checkbox"
              checked={filters.following}
              onChange={(e) => {
                if (!me) return openConnect();
                setFilters((f) => ({ ...f, following: e.target.checked }));
              }}
              className="size-5 accent-[#8f7bff]"
            />
          </label>
          <div className="flex gap-3">
            <Button variant="outline" className="flex-1" onClick={() => setFilters(NONE)}>
              Reset
            </Button>
            <Button variant="primary" className="flex-1" onClick={() => setFilterOpen(false)}>
              Show results
            </Button>
          </div>
        </div>
      </Sheet>
    </>
  );
}

function Group<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div>
      <div className="mb-2 text-[13px] font-semibold text-muted">{label}</div>
      <div className="flex flex-wrap gap-2">
        {options.map(([v, l]) => (
          <button
            key={v || "all"}
            onClick={() => onChange(v)}
            className={cx("rounded-full border px-3.5 py-1.5 text-[14px] font-semibold transition", value === v ? "border-rift bg-rift-soft text-text" : "border-line text-muted hover:text-text")}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}
