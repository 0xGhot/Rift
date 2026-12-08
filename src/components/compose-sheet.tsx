"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import useSWR, { mutate as globalMutate } from "swr";
import { useRouter } from "next/navigation";
import { BarChart3, ImagePlus, Loader2, MessageSquareText, Target, Vote, X } from "lucide-react";
import { useSheets, useAuth, type ComposeRequest } from "./providers";
import { Sheet, Button, Avatar, MarketIcon, Chip, cx, inputCls, useToast } from "./ui";
import { api } from "@/lib/client/api";
import { usePerpMarkets, useMarks } from "@/lib/client/hooks";
import { fmtPrice, fmtUsd } from "@/lib/format";
import type { PredictionEvent, PredictionMarket } from "@/lib/predictions/types";

type Kind = "opinion" | "trade_idea" | "position" | "prediction";
const KINDS: { value: Kind; label: string; icon: typeof Target }[] = [
  { value: "opinion", label: "Opinion", icon: MessageSquareText },
  { value: "trade_idea", label: "Trade idea", icon: Target },
  { value: "position", label: "My position", icon: BarChart3 },
  { value: "prediction", label: "Prediction", icon: Vote },
];

export function ComposeSheetHost() {
  const { compose, close } = useSheets();
  return (
    <Sheet open={Boolean(compose)} onClose={() => close("compose")} title="New play" wide tall>
      {compose && <Composer init={compose} onDone={() => close("compose")} />}
    </Sheet>
  );
}

type MyTrade = { id: string; market_id: string; direction: "long" | "short"; leverage: number | null; position_size: number | null; entry_price: number | null; status: string };
type MyPrediction = { id: string; provider_market_id: string; market_title: string | null; selected_outcome: "yes" | "no"; participation_amount: number | null };

function Composer({ init, onDone }: { init: ComposeRequest; onDone: () => void }) {
  const { me } = useAuth();
  const toast = useToast();
  const router = useRouter();
  const [kind, setKind] = useState<Kind>(init.kind ?? (init.symbol ? "trade_idea" : "opinion"));
  const [content, setContent] = useState("");
  const [symbol, setSymbol] = useState(init.symbol ?? "");
  const [direction, setDirection] = useState<"long" | "short">("long");
  const [entry, setEntry] = useState("");
  const [entryHigh, setEntryHigh] = useState("");
  const [target, setTarget] = useState("");
  const [stop, setStop] = useState("");
  const [lev, setLev] = useState("");
  const [tradeId, setTradeId] = useState(init.tradeId ?? "");
  const [pTicker, setPTicker] = useState(init.predictionTicker ?? "");
  const [pOutcome, setPOutcome] = useState<"yes" | "no">(init.predictionOutcome ?? "yes");
  const [participationId, setParticipationId] = useState(init.participationId ?? "");
  const [pSearch, setPSearch] = useState("");
  const textRef = useRef<HTMLTextAreaElement>(null);
  // Focus once the sheet has finished sliding in: focusing mid-animation makes phones scroll the page
  // to chase the caret while the keyboard opens, which is the jump users see.
  useEffect(() => {
    const t = setTimeout(() => textRef.current?.focus({ preventScroll: true }), 360);
    return () => clearTimeout(t);
  }, []);
  const [media, setMedia] = useState<{ preview: string; url: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const uploading = Boolean(media && !media.url);

  async function attach(file: File | null | undefined) {
    if (!file) return;
    if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.type)) return toast({ tone: "error", text: "Use a PNG, JPG, WebP or GIF image." });
    const preview = URL.createObjectURL(file);
    setMedia({ preview, url: null });
    try {
      const body = new FormData();
      body.append("file", await shrinkImage(file));
      const res = await fetch("/api/uploads", { method: "POST", body, credentials: "same-origin" });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || "Couldn't upload the image.");
      setMedia((m) => (m?.preview === preview ? { preview, url: out.url } : m));
    } catch (e) {
      setMedia((m) => (m?.preview === preview ? null : m));
      toast({ tone: "error", text: (e as Error).message });
    }
  }
  const { markets } = usePerpMarkets();
  const marks = useMarks();
  const { data: mine } = useSWR<{ trades: MyTrade[]; predictions: MyPrediction[] }>(kind === "position" || kind === "prediction" ? "/api/trades/mine" : null);
  const { data: preds } = useSWR<{ events: PredictionEvent[] }>(
    kind === "prediction" ? `/api/predictions${pSearch.length > 1 ? `?q=${encodeURIComponent(pSearch)}` : ""}` : null,
  );
  const [marketQuery, setMarketQuery] = useState("");
  const filtered = useMemo(
    () => markets.filter((m) => !marketQuery || m.symbol.toLowerCase().includes(marketQuery.toLowerCase()) || m.name.toLowerCase().includes(marketQuery.toLowerCase())).slice(0, 30),
    [markets, marketQuery],
  );
  const selectedMarket = markets.find((m) => m.symbol === symbol);

  const allPredMarkets = (preds?.events ?? []).flatMap((e) => e.markets.filter((m) => m.status === "open").map((m) => ({ ...m, eventTitle: e.title })));
  const listedPred = allPredMarkets.find((m) => m.ticker === pTicker);
  // A market opened from its page or after a buy may not be in the trending list: load it directly.
  const { data: pickedPred } = useSWR<{ market: PredictionMarket }>(kind === "prediction" && pTicker && !listedPred ? `/api/predictions/${encodeURIComponent(pTicker)}` : null);
  const selectedPred = listedPred ?? pickedPred?.market;

  const valid =
    content.trim().length > 0 &&
    (kind === "opinion" ||
      (kind === "trade_idea" && symbol) ||
      (kind === "position" && tradeId) ||
      (kind === "prediction" && pTicker));

  async function submit() {
    setBusy(true);
    const num = (s: string) => (s.trim() ? Number(s) : undefined);
    try {
      const body: Record<string, unknown> = { content: content.trim(), kind };
      if (media?.url) body.media_url = media.url;
      if (kind === "opinion" && symbol) body.market_symbol = symbol;
      if (kind === "trade_idea") {
        body.market_symbol = symbol;
        body.thesis = { direction, entry_price: num(entry), entry_price_high: num(entryHigh), target_price: num(target), stop_loss: num(stop), leverage: num(lev) };
      }
      if (kind === "position") body.trade_id = tradeId;
      if (kind === "prediction") body.prediction = { ticker: pTicker, outcome: pOutcome, participation_id: participationId || undefined };
      const { id } = await api<{ id: string }>("/api/posts", "POST", body);
      toast({ tone: "success", text: "Play published" });
      void globalMutate((k) => typeof k === "string" && k.startsWith("/api/posts"));
      onDone();
      router.push(`/post/${id}`);
    } catch (e) {
      toast({ tone: "error", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-full flex-col gap-4 px-5 pt-2">
      <div className="scrollbar-none -mx-5 flex gap-2 overflow-x-auto px-5">
        {KINDS.map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            onClick={() => setKind(value)}
            className={cx(
              "flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] font-semibold transition",
              kind === value ? "border-rift bg-rift-soft text-text" : "border-line text-muted hover:text-text",
            )}
          >
            <Icon className="size-3.5" /> {label}
          </button>
        ))}
      </div>

      <div className="flex gap-3">
        {me && <Avatar src={me.avatar_url} name={me.username} size={38} />}
        <textarea
          ref={textRef}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          onPaste={(e) => {
            const img = Array.from(e.clipboardData.files).find((f) => f.type.startsWith("image/"));
            if (img) {
              e.preventDefault();
              void attach(img);
            }
          }}
          maxLength={2000}
          rows={4}
          placeholder={kind === "trade_idea" ? "What's the thesis? Why now?" : kind === "prediction" ? "Make the case for your outcome…" : "What are you seeing?"}
          className="min-h-[96px] flex-1 resize-none bg-transparent text-[16px] leading-relaxed outline-none placeholder:text-faint"
        />
      </div>

      {(kind === "trade_idea" || kind === "opinion") && (
        <div className="space-y-3 rounded-2xl border border-line-soft bg-surface-2/50 p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold text-muted">{kind === "opinion" ? "Tag a market (optional)" : "Market"}</span>
            {selectedMarket && (
              <span className="num text-[12px] text-faint">Mark {fmtPrice(marks[selectedMarket.symbol] ?? selectedMarket.markPrice)}</span>
            )}
          </div>
          {selectedMarket ? (
            <div className="flex items-center gap-2.5">
              <MarketIcon src={selectedMarket.logoUri} symbol={selectedMarket.symbol} size={30} />
              <span className="font-semibold">{selectedMarket.symbol}</span>
              <span className="text-sm text-muted">{selectedMarket.name}</span>
              <button onClick={() => setSymbol("")} className="ml-auto text-[13px] font-semibold text-rift">
                Change
              </button>
            </div>
          ) : (
            <>
              <input value={marketQuery} onChange={(e) => setMarketQuery(e.target.value)} placeholder="Search BTC, SOL, NVDA…" className={inputCls} />
              <div className="scrollbar-none flex gap-2 overflow-x-auto">
                {filtered.map((m) => (
                  <button key={m.symbol} onClick={() => setSymbol(m.symbol)} className="flex shrink-0 items-center gap-1.5 rounded-full bg-surface-3 py-1 pl-1 pr-3 text-[13px] font-semibold hover:bg-line">
                    <MarketIcon src={m.logoUri} symbol={m.symbol} size={22} /> {m.symbol}
                  </button>
                ))}
              </div>
            </>
          )}
          {kind === "trade_idea" && (
            <>
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-surface-3 p-1">
                {(["long", "short"] as const).map((d) => (
                  <button
                    key={d}
                    onClick={() => setDirection(d)}
                    className={cx("rounded-lg py-2 text-sm font-bold capitalize", direction === d ? (d === "long" ? "bg-bull text-[#04140d]" : "bg-bear text-[#1a0308]") : "text-muted")}
                  >
                    {d}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <NumIn label="Entry" value={entry} set={setEntry} placeholder="market" />
                <NumIn label="Entry high (range)" value={entryHigh} set={setEntryHigh} placeholder="optional" />
                <NumIn label="Target" value={target} set={setTarget} placeholder="take-profit" />
                <NumIn label="Stop" value={stop} set={setStop} placeholder="stop-loss" />
                <NumIn label="Leverage" value={lev} set={setLev} placeholder="e.g. 5" />
              </div>
              <p className="text-[12px] text-faint">Levels are timestamped. Later changes show as public updates.</p>
            </>
          )}
        </div>
      )}

      {kind === "position" && (
        <div className="space-y-2">
          <span className="text-[13px] font-semibold text-muted">Attach a verified position</span>
          {mine?.trades?.length ? (
            mine.trades.map((t) => (
              <button
                key={t.id}
                onClick={() => setTradeId(t.id)}
                className={cx("flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition", tradeId === t.id ? "border-rift bg-rift-soft" : "border-line bg-surface-2")}
              >
                <MarketIcon symbol={t.market_id} src={markets.find((m) => m.symbol === t.market_id)?.logoUri} size={32} />
                <div className="flex-1">
                  <div className="font-semibold">{t.market_id}</div>
                  <Chip tone={t.direction === "long" ? "bull" : "bear"}>
                    {t.leverage ? `${Math.round(t.leverage)}x ` : ""}
                    {t.direction}
                  </Chip>
                </div>
                <div className="text-right text-[13px]">
                  <div className="num font-semibold">{fmtUsd(t.position_size, { compact: true })}</div>
                  <div className="num text-faint">@ {fmtPrice(t.entry_price)}</div>
                </div>
              </button>
            ))
          ) : (
            <p className="rounded-2xl border border-line bg-surface-2 p-4 text-sm text-muted">
              No unshared positions. Open a trade, then share it from there.
            </p>
          )}
        </div>
      )}

      {kind === "prediction" && (
        <div className="space-y-3">
          {selectedPred ? (
            <div className="rounded-2xl border border-line bg-surface-2 p-3.5">
              <div className="text-[12px] text-faint">{selectedPred.eventTitle}</div>
              <div className="font-semibold">{selectedPred.title}</div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {(["yes", "no"] as const).map((o) => (
                  <button
                    key={o}
                    disabled={Boolean(participationId)}
                    onClick={() => setPOutcome(o)}
                    className={cx("rounded-xl border py-2 text-sm font-bold", pOutcome === o ? (o === "yes" ? "border-bull bg-bull-soft text-bull" : "border-bear bg-bear-soft text-bear") : "border-line text-muted")}
                  >
                    {o === "yes" ? selectedPred.yesLabel : selectedPred.noLabel}
                  </button>
                ))}
              </div>
              {!init.predictionTicker && (
                <button onClick={() => { setPTicker(""); setParticipationId(""); }} className="mt-2 text-[13px] font-semibold text-rift">
                  Change market
                </button>
              )}
            </div>
          ) : (
            <>
              <input value={pSearch} onChange={(e) => setPSearch(e.target.value)} placeholder="Search prediction markets…" className={inputCls} />
              <div className="max-h-60 space-y-1.5 overflow-y-auto">
                {allPredMarkets.slice(0, 20).map((m) => (
                  <button key={m.ticker} onClick={() => setPTicker(m.ticker)} className="flex w-full items-center gap-3 rounded-xl bg-surface-2 p-2.5 text-left hover:bg-surface-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12px] text-faint">{m.eventTitle}</div>
                      <div className="truncate text-sm font-semibold">{m.title}</div>
                    </div>
                    {m.yesPrice != null && <span className="num text-sm font-bold text-bull">{Math.round(m.yesPrice * 100)}%</span>}
                  </button>
                ))}
              </div>
            </>
          )}
          {mine?.predictions?.some((p) => p.provider_market_id === pTicker) && !participationId && (
            <div className="space-y-1.5">
              <span className="text-[12px] text-faint">Attach your participation</span>
              {mine.predictions
                .filter((p) => p.provider_market_id === pTicker)
                .map((p) => (
                  <button key={p.id} onClick={() => { setParticipationId(p.id); setPOutcome(p.selected_outcome); }} className="block w-full rounded-xl bg-surface-2 p-2.5 text-left text-sm">
                    {p.selected_outcome.toUpperCase()} · {fmtUsd(p.participation_amount)}
                  </button>
                ))}
            </div>
          )}
          {participationId && <Chip tone="rift">Verified participation attached</Chip>}
        </div>
      )}

      {media && (
        <div className="relative self-start overflow-hidden rounded-2xl border border-line">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={media.preview} alt="Attached image" className={cx("max-h-56 w-auto object-contain", uploading && "opacity-50")} />
          {uploading && (
            <span className="absolute inset-0 grid place-items-center">
              <Loader2 className="size-6 animate-spin text-text" />
            </span>
          )}
          <button onClick={() => setMedia(null)} className="absolute right-2 top-2 grid size-7 place-items-center rounded-full bg-bg/80 text-text backdrop-blur hover:bg-bg" aria-label="Remove image">
            <X className="size-4" />
          </button>
        </div>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          void attach(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      {/* Pinned to the bottom of the sheet so Publish stays reachable above the keyboard. */}
      <div className="sticky bottom-0 -mx-5 mt-auto flex items-center justify-between border-t border-line-soft bg-surface px-5 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-3">
          <button
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
            className="-ml-1.5 rounded-full p-1.5 text-rift transition hover:bg-surface-2 disabled:opacity-40"
            aria-label="Add image"
          >
            <ImagePlus className="size-[21px]" />
          </button>
          <span className="num text-[12px] text-faint">{content.length}/2000</span>
        </div>
        <Button variant="primary" disabled={!valid || uploading} loading={busy} onClick={() => void submit()}>
          Publish
        </Button>
      </div>
    </div>
  );
}

function NumIn({ label, value, set, placeholder }: { label: string; value: string; set: (s: string) => void; placeholder?: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[12px] text-faint">{label}</span>
      <input inputMode="decimal" value={value} onChange={(e) => set(e.target.value.replace(/[^0-9.]/g, ""))} placeholder={placeholder} className={cx(inputCls, "num py-2 text-sm")} />
    </label>
  );
}

/**
 * Downscales large photos and screenshots before upload (longest side 1600px) so plays load fast.
 * GIFs pass through untouched to keep their animation.
 */
async function shrinkImage(file: File): Promise<Blob> {
  const MAX = 1600;
  if (file.type === "image/gif") return file;
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    return file;
  }
  const scale = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
  if (scale === 1 && file.size < 1_500_000) return file;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const encode = (type: string) => new Promise<Blob | null>((r) => canvas.toBlob(r, type, 0.86));
  // Browsers that can't encode WebP fall back to PNG for that type; use JPEG there instead.
  const webp = await encode("image/webp");
  const out = webp?.type === "image/webp" ? webp : await encode("image/jpeg");
  return out && out.size < file.size ? out : file;
}
