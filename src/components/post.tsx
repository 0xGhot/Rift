"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { mutate as globalMutate } from "swr";
import { CheckCircle2, Eye, Flag, Heart, Link2, MessageCircle, MoreHorizontal, Repeat2, Share, Trash2, Users, Zap } from "lucide-react";
import { useAuth, useSheets, type TradeRequest } from "./providers";
import { Avatar, Verified, MarketIcon, Chip, cx, useToast, Sheet, Button } from "./ui";
import { api } from "@/lib/client/api";
import { useMarks, usePerpMarkets } from "@/lib/client/hooks";
import { estPnl, fmtPct, fmtPrice, fmtUsd, pnlColor, solscanTx, timeAgo, compact, fmtPriceShort } from "@/lib/format";
import type { FeedPost, Thesis, Trade, PredictionRef } from "@/lib/types";
import useSWR from "swr";
import type { PredictionMarket } from "@/lib/predictions/types";

// --------------------------------------------------------------------------
// Rift meter: bulls vs bears split with the signature seam
// --------------------------------------------------------------------------
export function RiftMeter({ long, short, labels = ["Long", "Short"], compactView }: { long: number; short: number; labels?: [string, string]; compactView?: boolean }) {
  const total = long + short;
  const pct = total ? long / total : 0.5;
  return (
    <div>
      {!compactView && (
        <div className="mb-1.5 flex justify-between text-[12px] font-semibold">
          <span className="text-bull">
            {labels[0]} <span className="num">{total ? Math.round(pct * 100) : 0}%</span>
          </span>
          <span className="text-faint">{total ? `${total} open play${total === 1 ? "" : "s"}` : "No open plays yet"}</span>
          <span className="text-bear">
            <span className="num">{total ? 100 - Math.round(pct * 100) : 0}%</span> {labels[1]}
          </span>
        </div>
      )}
      <div className="relative flex h-2 overflow-hidden rounded-full bg-surface-3">
        {total > 0 && (
          <>
            <div className="bg-bull transition-all duration-500" style={{ width: `${pct * 100}%` }} />
            <div className="flex-1 bg-bear" />
            <div className="rift-seam absolute top-0 h-full w-[3px] -translate-x-1/2 shadow-[0_0_8px_#8f7bff]" style={{ left: `${pct * 100}%` }} />
          </>
        )}
      </div>
    </div>
  );
}

// --------------------------------------------------------------------------
// Target track: stop ◀──●──▶ target with the live price marker
// --------------------------------------------------------------------------
function TargetTrack({ stop, entry, target, now, direction }: { stop: number | null; entry: number | null; target: number | null; now: number | null; direction: "long" | "short" }) {
  if (stop == null || target == null || now == null) return null;
  const lo = Math.min(stop, target);
  const hi = Math.max(stop, target);
  const pos = (v: number) => Math.min(100, Math.max(0, ((v - lo) / (hi - lo || 1)) * 100));
  // Visual left = stop side, right = target side.
  const flip = direction === "short";
  const x = (v: number) => (flip ? 100 - pos(v) : pos(v));
  const progress = x(now);
  return (
    <div className="mt-3">
      <div className="relative h-1.5 rounded-full bg-gradient-to-r from-bear/50 via-surface-3 to-bull/50">
        {entry != null && <span className="absolute top-1/2 h-3 w-px -translate-y-1/2 bg-muted" style={{ left: `${x(entry)}%` }} title="Entry" />}
        <span
          className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-bg bg-text shadow-[0_0_0_3px_rgba(143,123,255,0.35)] transition-all duration-700"
          style={{ left: `${progress}%` }}
        />
      </div>
      <div className="mt-1.5 grid grid-cols-3 gap-2 text-[11px] leading-tight">
        <span className="text-left">
          <span className="block text-faint">Stop</span>
          <span className="num text-bear">{fmtPriceShort(stop)}</span>
        </span>
        <span className="text-center">
          {entry != null && (
            <>
              <span className="block text-faint">Entry</span>
              <span className="num text-muted">{fmtPriceShort(entry)}</span>
            </>
          )}
        </span>
        <span className="text-right">
          <span className="block text-faint">Target</span>
          <span className="num text-bull">{fmtPriceShort(target)}</span>
        </span>
      </div>
    </div>
  );
}

// --------------------------------------------------------------------------
// Call ticket: thesis and/or verified position
// --------------------------------------------------------------------------
export function CallTicket({ thesis, trade, symbol }: { thesis: Thesis | null; trade: Trade | null; symbol: string }) {
  const marks = useMarks();
  const { markets } = usePerpMarkets();
  const logo = markets.find((m) => m.symbol === symbol)?.logoUri;
  const mark = marks[symbol] ?? null;
  const direction = trade?.direction ?? thesis!.direction;
  const leverage = trade?.leverage ?? thesis?.leverage ?? null;
  const open = trade ? trade.status === "open" : thesis?.status === "open";
  const pnl = trade ? (trade.status === "open" ? estPnl(direction, trade.size_base, trade.entry_price, mark) : trade.realized_pnl) : null;
  const pnlPct = pnl != null && trade?.collateral ? pnl / trade.collateral : null;
  // Thesis performance since publish (reference price at publish time is recorded server-side).
  const thesisRef = thesis?.entry_price ?? thesis?.reference_price ?? null;
  const ideaPrice = thesis?.status === "closed" ? (thesis.close_price ?? null) : mark;
  const thesisMove = !trade && thesisRef && ideaPrice ? ((ideaPrice - thesisRef) / thesisRef) * (direction === "long" ? 1 : -1) : null;
  const latestTarget = latestUpdate(thesis, "target_price") ?? thesis?.target_price ?? trade?.take_profit ?? null;
  const latestStop = latestUpdate(thesis, "stop_loss") ?? thesis?.stop_loss ?? trade?.stop_loss ?? null;

  return (
    <Link
      href={`/m/${symbol}`}
      onClick={(e) => e.stopPropagation()}
      className="ticket mt-3 block rounded-2xl border border-line bg-surface p-3.5 transition hover:bg-surface-2"
      style={{ ["--notch-y" as string]: "38px" }}
    >
      <div className="flex items-center gap-3">
        <MarketIcon src={logo} symbol={symbol} size={40} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-bold">{symbol}</span>
            <Chip tone={direction === "long" ? "bull" : "bear"}>
              {leverage ? `${Math.round(leverage)}x ` : ""}
              {direction === "long" ? "Long" : "Short"}
            </Chip>
          </div>
          <div className="mt-0.5 whitespace-nowrap text-[12px] text-faint">
            {trade ? "" : "Idea · "}
            {open ? "Open" : trade?.status === "liquidated" ? "Liquidated" : "Closed"}
          </div>
        </div>
        {trade ? (
          <div className="flex shrink-0 gap-4 text-right">
            <div className="hidden min-[440px]:block">
              <div className="text-[11px] text-faint">Position</div>
              <div className="num font-semibold">{fmtUsd(trade.position_size, { compact: true })}</div>
            </div>
            <div>
              <div className="text-[11px] text-faint">{trade.status === "open" ? "PnL (est.)" : "Realized"}</div>
              <div className={cx("num font-semibold", pnlColor(pnl))}>{fmtUsd(pnl, { sign: true, compact: Math.abs(pnl ?? 0) >= 10_000 })}</div>
              {pnlPct != null && <div className={cx("num text-[11px]", pnlColor(pnlPct))}>{fmtPct(pnlPct, { sign: true })}</div>}
            </div>
          </div>
        ) : (
          <div className="text-right">
            <div className="text-[11px] text-faint">{thesis?.status === "closed" ? "At close" : "Since posted"}</div>
            <div className={cx("num font-semibold", pnlColor(thesisMove))}>{fmtPct(thesisMove, { sign: true })}</div>
          </div>
        )}
      </div>
      <TargetTrack stop={latestStop} entry={trade?.entry_price ?? thesisRef} target={latestTarget} now={open ? mark : (trade?.exit_price ?? thesis?.close_price ?? null)} direction={direction} />
      {!latestStop && !latestTarget && (
        <div className="num mt-2.5 flex justify-between text-[12px] text-muted">
          <span>Entry {fmtPrice(trade?.entry_price ?? thesisRef)}</span>
          <span>{open ? "Now" : "Exit"} {fmtPrice(open ? mark : (trade?.exit_price ?? thesis?.close_price ?? null))}</span>
        </div>
      )}
    </Link>
  );
}

function latestUpdate(thesis: Thesis | null, field: string): number | null {
  const u = thesis?.updates?.filter((x) => x.field === field).at(-1);
  return u?.new_value ? Number(u.new_value) : null;
}

export function PredictionTicket({ prediction }: { prediction: PredictionRef }) {
  const { data } = useSWR<{ market?: PredictionMarket }>(`/api/predictions/${encodeURIComponent(prediction.provider_market_id)}`, {
    revalidateOnFocus: false,
    dedupingInterval: 30_000,
  });
  const m = data?.market;
  const yesProb = m?.yesPrice ?? null;
  const prob = yesProb == null ? null : prediction.selected_outcome === "yes" ? yesProb : 1 - yesProb;
  const resolved = prediction.status === "resolved";
  return (
    <Link
      href={`/p/${encodeURIComponent(prediction.provider_market_id)}`}
      onClick={(e) => e.stopPropagation()}
      className="mt-3 flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-3.5 transition hover:bg-surface-2"
    >
      <ProbRing value={prob} tone={prediction.selected_outcome === "yes" ? "bull" : "bear"} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12px] text-faint">{m?.eventTitle ?? "Prediction"}</div>
        <div className="truncate font-semibold">{m?.title ?? prediction.market_title}</div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px]">
          <Chip tone={prediction.selected_outcome === "yes" ? "bull" : "bear"}>
            {prediction.selected_outcome === "yes" ? m?.yesLabel || "Yes" : m?.noLabel || "No"}
          </Chip>
          {prediction.tx_signature ? (
            <span className="flex items-center gap-1 text-rift">
              <CheckCircle2 className="size-3.5" /> {fmtUsd(prediction.participation_amount)} on Jupiter
            </span>
          ) : (
            <span className="text-faint">Opinion only</span>
          )}
          <span className="text-faint">· {resolved ? "Resolved" : m ? statusLabel(m.status) : prediction.status}</span>
        </div>
      </div>
      {prediction.tx_signature && prediction.avg_price && !resolved && (
        <div className="text-right">
          <div className="text-[11px] text-faint">Pays</div>
          <div className="num font-semibold text-bull">{fmtUsd((prediction.participation_amount ?? 0) / prediction.avg_price, { compact: true })}</div>
        </div>
      )}
    </Link>
  );
}

const statusLabel = (s: string) => ({ open: "Open", upcoming: "Opens soon", closed: "Closed to new entries", resolved: "Resolved", cancelled: "Cancelled" })[s] ?? s;

export function ProbRing({ value, tone, size = 52 }: { value: number | null; tone: "bull" | "bear"; size?: number }) {
  const r = size / 2 - 4;
  const c = 2 * Math.PI * r;
  const v = value ?? 0;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-surface-3)" strokeWidth="4" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={tone === "bull" ? "var(--color-bull)" : "var(--color-bear)"}
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={`${c * v} ${c}`}
          className="transition-all duration-700"
        />
      </svg>
      <span className="num absolute inset-0 flex items-center justify-center text-[13px] font-bold">{value == null ? "—" : `${Math.round(v * 100)}%`}</span>
    </div>
  );
}

// --------------------------------------------------------------------------
// Post card
// --------------------------------------------------------------------------
export function PostCard({ post: initial, detail, onRemoved }: { post: FeedPost; detail?: boolean; onRemoved?: () => void }) {
  const [post, setPost] = useState(initial);
  const [prevInitial, setPrevInitial] = useState(initial);
  if (initial !== prevInitial) {
    setPrevInitial(initial);
    setPost(initial);
  }
  const { me, ensureAuth } = useAuth();
  const { openTrade } = useSheets();
  const toast = useToast();
  const router = useRouter();
  const [expanded, setExpanded] = useState(Boolean(detail));
  const [menu, setMenu] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const long = post.content.length > 280 || post.content.split("\n").length > 6;
  const text = expanded || !long ? post.content : `${post.content.slice(0, 260).trimEnd()}…`;
  const symbol = post.trade?.market_id ?? post.thesis?.market_symbol ?? (post.market_type === "perp" ? post.market_id : null);
  const mine = me?.id === post.author.id;
  const canCopy = Boolean(symbol && (post.trade || post.thesis) && !mine && (post.trade ? post.trade.status === "open" : post.thesis?.status === "open"));

  // Count a view once the card is meaningfully on screen.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let sent = false;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting && !sent) {
          sent = true;
          void fetch(`/api/posts/${post.id}/view`, { method: "POST" }).catch(() => {});
          io.disconnect();
        }
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [post.id]);

  async function toggle(kind: "like" | "repost") {
    if (!(await ensureAuth())) return;
    const on = kind === "like" ? post.viewer.liked : post.viewer.reposted;
    const countKey = kind === "like" ? "like_count" : "repost_count";
    const viewerKey = kind === "like" ? "liked" : "reposted";
    const prev = post;
    setPost((p) => ({ ...p, [countKey]: p[countKey] + (on ? -1 : 1), viewer: { ...p.viewer, [viewerKey]: !on } }));
    try {
      const res = await api<Record<string, number>>(`/api/posts/${post.id}/${kind}`, on ? "DELETE" : "POST");
      setPost((p) => ({ ...p, [countKey]: res[countKey] ?? p[countKey] }));
    } catch (e) {
      setPost(prev); // rollback
      toast({ tone: "error", text: (e as Error).message });
    }
  }

  async function share() {
    const url = `${location.origin}/post/${post.id}`;
    if (navigator.share) {
      try {
        await navigator.share({ url, title: `@${post.author.username} on RIFT` });
        return;
      } catch {
        /* fall through to copy */
      }
    }
    await navigator.clipboard.writeText(url);
    toast({ tone: "info", text: "Link copied" });
  }

  async function remove() {
    setMenu(false);
    try {
      await api(`/api/posts/${post.id}`, "DELETE");
      toast({ tone: "info", text: "Play removed" });
      onRemoved?.();
      void globalMutate((k) => typeof k === "string" && k.startsWith("/api/posts"));
    } catch (e) {
      toast({ tone: "error", text: (e as Error).message });
    }
  }

  return (
    <article
      ref={ref}
      onClick={() => !detail && router.push(`/post/${post.id}`)}
      className={cx("border-b border-line-soft px-4 py-4 transition animate-rise", !detail && "cursor-pointer hover:bg-surface/50")}
    >
      {post.reposted_by && (
        <div className="mb-2 ml-[52px] flex items-center gap-1.5 text-[12px] font-semibold text-faint">
          <Repeat2 className="size-3.5" /> @{post.reposted_by} reposted
        </div>
      )}
      <div className="flex gap-3">
        <Link href={`/u/${post.author.username}`} onClick={(e) => e.stopPropagation()} className="shrink-0">
          <Avatar
            src={post.author.avatar_url}
            name={post.author.username}
            size={42}
            ring={post.trade?.status === "open" ? (post.trade.direction === "long" ? "bull" : "bear") : null}
          />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <Link href={`/u/${post.author.username}`} onClick={(e) => e.stopPropagation()} className="truncate font-bold hover:underline">
              {post.author.display_name || post.author.username}
            </Link>
            {post.author.is_verified && <Verified />}
            {post.author.x_handle && (
              <a
                href={`https://x.com/${post.author.x_handle}`}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="text-[13px] font-bold text-faint hover:text-text"
                aria-label="X profile"
              >
                𝕏
              </a>
            )}
            <span className="truncate text-[13px] text-faint">· {timeAgo(post.created_at)}</span>
            <div className="ml-auto flex items-center" onClick={(e) => e.stopPropagation()}>
              <button onClick={() => void share()} className="rounded-full p-1.5 text-faint hover:bg-surface-2 hover:text-text" aria-label="Share">
                <Share className="size-4" />
              </button>
              <button onClick={() => setMenu(true)} className="rounded-full p-1.5 text-faint hover:bg-surface-2 hover:text-text" aria-label="More">
                <MoreHorizontal className="size-4" />
              </button>
            </div>
          </div>

          <p className={cx("mt-1 whitespace-pre-wrap break-words leading-relaxed text-text/95", detail ? "text-[17px]" : "text-[15px]")}>{text}</p>
          {long && !detail && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                setExpanded((x) => !x);
              }}
              className="mt-1 text-[14px] font-semibold text-muted hover:text-text"
            >
              {expanded ? "Show less" : "Show more"}
            </button>
          )}
          {post.media_url && (
            <a href={post.media_url} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className="mt-3 block overflow-hidden rounded-2xl border border-line">
              {/\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(post.media_url) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={post.media_url} alt="Attached media" className="max-h-96 w-full object-cover" referrerPolicy="no-referrer" />
              ) : (
                <span className="flex items-center gap-2 px-3 py-2.5 text-sm text-muted">
                  <Link2 className="size-4" /> {new URL(post.media_url).hostname}
                </span>
              )}
            </a>
          )}
          {symbol && (post.thesis || post.trade) && <CallTicket thesis={post.thesis} trade={post.trade} symbol={symbol} />}
          {symbol && !post.thesis && !post.trade && (
            <Link href={`/m/${symbol}`} onClick={(e) => e.stopPropagation()} className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-[13px] font-semibold hover:bg-surface-3">
              ${symbol}
            </Link>
          )}
          {post.prediction && <PredictionTicket prediction={post.prediction} />}

          <div className="mt-3 flex items-center gap-1 text-faint" onClick={(e) => e.stopPropagation()}>
            <Action icon={Heart} active={post.viewer.liked} activeCls="text-bear fill-bear" count={post.like_count} onClick={() => void toggle("like")} label="Like" />
            <Action icon={Repeat2} active={post.viewer.reposted} activeCls="text-bull" count={post.repost_count} onClick={() => void toggle("repost")} label="Repost" />
            <Action icon={MessageCircle} count={post.comment_count} onClick={() => router.push(`/post/${post.id}#reply`)} label="Comment" />
            <span className="flex items-center gap-1.5 px-2 text-[13px]">
              <Eye className="size-[17px]" />
              <span className="num">{post.view_count ? compact(post.view_count) : ""}</span>
            </span>
            {post.copy_count > 0 && (
              <span className="flex items-center gap-1 px-2 text-[13px]" title="Verified copies">
                <Users className="size-[15px]" /> <span className="num">{post.copy_count}</span>
              </span>
            )}
            {canCopy && <CopyTradeButton post={post} symbol={symbol!} onCopy={openTrade} />}
          </div>
        </div>
      </div>

      <Sheet open={menu} onClose={() => setMenu(false)}>
        <div className="space-y-1 p-3 pb-6" onClick={(e) => e.stopPropagation()}>
          <MenuItem
            icon={Link2}
            label="Copy link"
            onClick={() => {
              void navigator.clipboard.writeText(`${location.origin}/post/${post.id}`);
              toast({ tone: "info", text: "Link copied" });
              setMenu(false);
            }}
          />
          {post.trade && <MenuItem icon={CheckCircle2} label="View execution on Solscan" onClick={() => window.open(solscanTx(post.trade!.execution_id), "_blank")} />}
          {mine ? (
            <MenuItem icon={Trash2} label="Delete play" danger onClick={() => void remove()} />
          ) : (
            <MenuItem
              icon={Flag}
              label="Report"
              danger
              onClick={() => {
                setMenu(false);
                void ensureAuth().then((ok) => ok && setReportOpen(true));
              }}
            />
          )}
        </div>
      </Sheet>
      <ReportSheet open={reportOpen} onClose={() => setReportOpen(false)} postId={post.id} />
    </article>
  );
}

/** One tap: opens the trade sheet on Review with the caller's setup (size share, leverage, TP, SL). */
function CopyTradeButton({ post, symbol, onCopy }: { post: FeedPost; symbol: string; onCopy: (r: TradeRequest) => void }) {
  const direction = post.trade?.direction ?? post.thesis!.direction;
  const leverage = post.trade?.leverage ?? post.thesis?.leverage ?? null;
  const long = direction === "long";
  return (
    <button
      onClick={() =>
        onCopy({
          symbol,
          direction,
          copyFrom: post,
          presetLeverage: leverage,
          presetTp: latestUpdate(post.thesis, "target_price") ?? post.thesis?.target_price ?? post.trade?.take_profit ?? null,
          presetSl: latestUpdate(post.thesis, "stop_loss") ?? post.thesis?.stop_loss ?? post.trade?.stop_loss ?? null,
          presetCollateralPct: post.trade?.risk_pct ?? null,
        })
      }
      aria-label={`Copy this ${direction}`}
      className={cx(
        "ml-auto flex items-center gap-1.5 rounded-full py-1.5 pl-2.5 pr-3 text-[13px] font-bold transition active:scale-95",
        long ? "bg-bull text-[#04140d] hover:brightness-110" : "bg-bear text-[#1a0308] hover:brightness-110",
      )}
    >
      <Zap className="size-3.5 fill-current" />
      Copy {leverage ? `${Math.round(leverage)}x ` : ""}
      {long ? "long" : "short"}
    </button>
  );
}

function Action({ icon: Icon, count, onClick, active, activeCls, label }: { icon: typeof Heart; count: number; onClick: () => void; active?: boolean; activeCls?: string; label: string }) {
  return (
    <button onClick={onClick} aria-label={label} aria-pressed={active} className={cx("group flex items-center gap-1.5 rounded-full px-2 py-1 text-[13px] transition hover:text-text", active && activeCls)}>
      <Icon className={cx("size-[17px] transition group-active:scale-125", active && activeCls)} />
      <span className="num min-w-[1ch]">{count ? compact(count) : ""}</span>
    </button>
  );
}

function MenuItem({ icon: Icon, label, onClick, danger }: { icon: typeof Heart; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button onClick={onClick} className={cx("flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left font-semibold hover:bg-surface-2", danger && "text-bear")}>
      <Icon className="size-[18px]" /> {label}
    </button>
  );
}

function ReportSheet({ open, onClose, postId }: { open: boolean; onClose: () => void; postId: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const reasons = [
    ["scam", "Scam or phishing"],
    ["misleading", "Misleading trading claims"],
    ["spam", "Spam"],
    ["harassment", "Harassment"],
    ["other", "Something else"],
  ] as const;
  return (
    <Sheet open={open} onClose={onClose} title="Report play">
      <div className="space-y-2 px-5 pb-6" onClick={(e) => e.stopPropagation()}>
        {reasons.map(([v, l]) => (
          <Button
            key={v}
            variant="outline"
            className="w-full justify-start"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api(`/api/posts/${postId}/report`, "POST", { reason: v });
                toast({ tone: "success", text: "Thanks. Our moderators will review it." });
                onClose();
              } catch (e) {
                toast({ tone: "error", text: (e as Error).message });
              } finally {
                setBusy(false);
              }
            }}
          >
            {l}
          </Button>
        ))}
      </div>
    </Sheet>
  );
}
