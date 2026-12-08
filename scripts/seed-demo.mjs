#!/usr/bin/env node
/**
 * Demo data so the feed, leaderboard and profiles don't look empty before launch.
 *
 *   npm run seed:demo          # (re)create 20 demo traders with callouts, trades, predictions and replies
 *   npm run seed:demo -- --reset   # remove every demo account and everything attached to it
 *
 * Prices are real: entries, exits, targets and PnL come from Phoenix 1h candles over the last
 * 30 days, and resolved predictions are settled against those candles. Chart images for some
 * callouts are drawn from the same candles into public/feed/.
 *
 * Demo accounts are identified by wallet addresses derived from their usernames, so a reset
 * deletes exactly these accounts. Their rows cascade (posts, trades, likes, follows, …).
 * Demo trades carry made-up execution signatures: remove the demo data before real launch.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";
import bs58 from "bs58";

const RESET_ONLY = process.argv.includes("--reset");
const PHOENIX = process.env.PHOENIX_API_URL || "https://perp-api.phoenix.trade";
const JUPITER = process.env.JUPITER_PREDICTION_URL || "https://api.jup.ag/prediction/v1";
const FEED_DIR = path.join(process.cwd(), "public", "feed");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.now();

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set. Run with: node --env-file=.env.local scripts/seed-demo.mjs");
  process.exit(1);
}
const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 4 });

// ---------------------------------------------------------------------------
// Deterministic randomness so reruns produce the same cast and story.
// ---------------------------------------------------------------------------
let seed = 0x5eed;
function rand() {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const between = (a, b) => a + rand() * (b - a);
const int = (a, b) => Math.floor(between(a, b + 1));
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const chance = (p) => rand() < p;
const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const demoWallet = (username) => bs58.encode(createHash("sha256").update(`rift-demo:${username}`).digest());
const fakeSig = (key) => bs58.encode(createHash("sha512").update(`rift-demo-sig:${key}`).digest());

// ---------------------------------------------------------------------------
// Cast
// ---------------------------------------------------------------------------
const USERS = [
  { username: "kairo_trades", name: "Kairo", bio: "BTC & ETH swing trader. Levels over vibes.", verified: true, markets: ["BTC", "ETH"], skill: 0.72, size: [1500, 6000] },
  { username: "lunadelta", name: "Luna Δ", bio: "Options brain, perps hands. Funding-rate nerd.", verified: true, markets: ["ETH", "SOL", "HYPE"], skill: 0.68, size: [800, 4000] },
  { username: "thetapunk", name: "thetapunk", bio: "Mean reversion or nothing.", markets: ["SOL", "JUP", "SUI"], skill: 0.6, size: [300, 1500] },
  { username: "ironhands_ade", name: "Ade", bio: "Lagos → Solana. Patient longs, tight stops.", markets: ["SOL", "BTC"], skill: 0.64, size: [400, 2000] },
  { username: "mira_quant", name: "Mira", bio: "Quant by day. Posting my systematic signals here, every one verified.", verified: true, markets: ["BTC", "ETH", "SOL"], skill: 0.7, size: [2000, 8000] },
  { username: "degenhour", name: "degen hour", bio: "Small caps, big leverage, bigger lessons.", markets: ["FARTCOIN", "kPEPE", "DOGE"], skill: 0.45, size: [100, 600] },
  { username: "northwind", name: "Northwind", bio: "Macro, FX and equities, traded on-chain.", markets: ["GBPUSD", "NVDA", "TSLA"], skill: 0.62, size: [1000, 5000] },
  { username: "zecmaxi", name: "zecmaxi", bio: "Privacy is a feature. Long ZEC since it was boring.", markets: ["ZEC", "BTC"], skill: 0.6, size: [500, 2500] },
  { username: "tess_charts", name: "Tess", bio: "Charts first, opinions second. Every call has a stop.", verified: true, markets: ["ETH", "SOL", "AAVE"], skill: 0.66, size: [600, 3000] },
  { username: "hyperloop", name: "hyperloop", bio: "HYPE ecosystem and perps microstructure.", markets: ["HYPE", "SOL"], skill: 0.56, size: [400, 2000] },
  { username: "stonkgoblin", name: "stonk goblin", bio: "Trading NVDA and TSLA perps at 3am because I can.", markets: ["NVDA", "TSLA", "MSTR"], skill: 0.57, size: [300, 1500] },
  { username: "calmcarry", name: "calm carry", bio: "Funding farmer. Delta neutral most days, directional when it's obvious.", markets: ["BTC", "ETH"], skill: 0.63, size: [2000, 6000] },
  { username: "yuki_onchain", name: "Yuki", bio: "Tokyo. Asia-session breakouts.", markets: ["SOL", "BTC", "DOGE"], skill: 0.59, size: [400, 1800] },
  { username: "rektangle", name: "rektangle", bio: "Shorting tops so you don't have to.", markets: ["DOGE", "FARTCOIN", "SOL"], skill: 0.5, size: [200, 1000] },
  { username: "oracle_ope", name: "Ope", bio: "Prediction markets and perps. Calibrated, not certain.", verified: true, markets: ["BTC", "SOL"], skill: 0.61, size: [500, 2000], predictor: true },
  { username: "basisboi", name: "basis boi", bio: "Spread trader. Boring is profitable.", markets: ["ETH", "BTC"], skill: 0.61, size: [1500, 5000] },
  { username: "novasignals", name: "Nova", bio: "Momentum and volume. In and out.", markets: ["SUI", "NEAR", "JUP"], skill: 0.53, size: [300, 1200] },
  { username: "pricefloor", name: "price floor", bio: "Buying fear since 2017.", markets: ["BTC", "ETH", "SOL"], skill: 0.56, size: [800, 3000], predictor: true },
  { username: "jade_vol", name: "Jade", bio: "Vol seller. Ask me about MSTR.", markets: ["MSTR", "BTC"], skill: 0.55, size: [700, 2500] },
  { username: "fademe", name: "fade me", bio: "My calls are public so you can fade them. You're welcome.", markets: ["SOL", "ETH", "TSLA"], skill: 0.36, size: [300, 1500] },
].map((u, i) => ({ ...u, wallet: demoWallet(u.username), avatar: `/avatars/${String(i + 1).padStart(2, "0")}.svg` }));

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------
const WHY_LONG = [
  "Reclaimed the range high on real volume.",
  "Funding flipped negative while price held. Shorts are paying me to wait.",
  "Higher low on the 4h with a clean invalidation underneath.",
  "Swept the lows and reclaimed them within the hour.",
  "Bids have been stacked at this level all week.",
  "Breakout retest is holding. Textbook.",
  "Relative strength vs BTC on every dip this week.",
];
const WHY_SHORT = [
  "Third rejection at the weekly level.",
  "Funding is stretched and OI keeps climbing into resistance.",
  "Lower high on the 4h, momentum fading.",
  "Failed breakout. Trapped longs above.",
  "Volume dried up on this push. Fading it.",
  "Lost the daily open and couldn't get it back.",
];
const WIN_CLOSE = ["Took it at the level, no regrets.", "Partial at TP1, closed the rest into strength.", "Paid. Back to cash until the next setup.", "Played out almost exactly as drawn."];
const LOSS_CLOSE = ["Stopped out. Thesis was wrong, size was right.", "Out. Didn't like how it reacted at resistance.", "Cut it early. Not every idea works.", "Took the loss. Posting the losers too."];
const OPINIONS = [
  ["Everyone's bearish on $ETH again. That's usually when I start paying attention.", "ETH"],
  ["Funding across majors is flat. Nobody's positioned. The next big move catches half the timeline offside.", null],
  ["Rule I keep relearning: if you have to explain why the stop moved, the trade is already over.", null],
  ["$SOL has held up better than BTC on every dip this week. Relative strength matters.", "SOL"],
  ["Tiny size this week. Chop is a tax on impatience.", null],
  ["$HYPE open interest at highs with price flat. Something has to give.", "HYPE"],
  ["A 40% win rate with 3R winners is a great system. Stop chasing hit rate.", null],
  ["$BTC weekly close is the only candle that matters right now.", "BTC"],
  ["Took the weekend off the charts. Best trade I made all month.", null],
  ["$ZEC is still the strongest chart in crypto. Not close.", "ZEC"],
  ["$NVDA perps at 3am are a different sport. Spreads are fine, depth isn't.", "NVDA"],
  ["Copy trading tip: copy the stop, not just the entry.", null],
  ["$DOGE bounce looks like a dead cat to me. Waiting for a lower high to short.", "DOGE"],
  ["GBP/USD on-chain with 24/7 liquidity is still wild to me.", "GBPUSD"],
  ["Posting losers too. A track record means nothing if you only post the winners.", null],
  ["$MSTR is just BTC with extra steps and extra vol. Size it accordingly.", "MSTR"],
  ["Fade-me update: down bad this month. You know what to do.", null],
  ["Prediction markets and rates traders disagree on the next Fed move. One of them is wrong and it's a tradeable gap.", null],
  ["Most blown accounts I've seen didn't die from one bad call. They died from moving stops on good ones.", null],
  ["$SUI keeps printing higher lows while everyone argues about it. Charts don't care about takes.", "SUI"],
];
const REPLIES = [
  "Stop feels tight for this vol.",
  "Copied. Let's see it 🫡",
  "What's your invalidation if it wicks?",
  "Funding is paying you to wait on this one.",
  "Same idea here, entered a bit higher.",
  "Clean chart. Respect for posting the stop.",
  "I'm on the other side of this, good luck.",
  "Target looks ambitious but the level is right.",
  "This aged well.",
  "How are you sizing this?",
  "Took a starter, adding if it holds the retest.",
  "Volume confirms. In.",
  "Fading this one, OI is too crowded.",
  "Saved. Watching for the retest.",
  "Nice. What timeframe are you trading this on?",
];
const AUTHOR_REPLIES = ["Below the 4h low. Not moving it.", "Small size, max 1% risk.", "1h for entries, 4h for the idea.", "Fair. I'd rather be stopped than wrong for longer.", "Appreciate it. Will post the close either way."];

// ---------------------------------------------------------------------------
// Phoenix data
// ---------------------------------------------------------------------------
async function phoenix(p) {
  const res = await fetch(`${PHOENIX}${p}`, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`Phoenix ${p} → ${res.status}`);
  return res.json();
}

const MARKETS = [...new Set(USERS.flatMap((u) => u.markets))];
const candles = new Map();
const marks = new Map();

async function loadPrices() {
  const stats = await phoenix("/v1/markets/stats/latest");
  for (const m of stats.markets) marks.set(m.symbol, m.mark_price);
  await Promise.all(
    MARKETS.map(async (sym) => {
      const q = new URLSearchParams({ timeframe: "1h", startTime: String(NOW - 32 * DAY), endTime: String(NOW), limit: "2500" });
      const rows = await phoenix(`/v1/candles/${sym}?${q}`);
      candles.set(sym, rows.map((r) => ({ t: r.time, o: r.open, h: r.high, l: r.low, c: r.close })).sort((a, b) => a.t - b.t));
    }),
  );
  for (const sym of MARKETS) if (!candles.get(sym)?.length || !marks.has(sym)) throw new Error(`No Phoenix data for ${sym}`);
}

/** Live, liquid Jupiter prediction markets for the open prediction callouts: one per event, not near-certain. */
const liveMarkets = [];
async function loadPredictionMarkets() {
  const q = new URLSearchParams({ includeMarkets: "true", filter: "trending", sortBy: "volume", sortDirection: "desc", start: "0", end: "25" });
  const res = await fetch(`${JUPITER}/events?${q}`, {
    headers: { accept: "application/json", ...(process.env.JUPITER_API_KEY ? { "x-api-key": process.env.JUPITER_API_KEY } : {}) },
  });
  if (!res.ok) throw new Error(`Jupiter /events → ${res.status}`);
  const seen = new Set();
  for (const e of (await res.json()).data) {
    const title = e.metadata?.title;
    if (!title || !e.isActive || seen.has(e.category)) continue;
    const m = (e.markets || [])
      .filter((x) => x.status === "open" && x.closeTime * 1000 > NOW + DAY && x.pricing?.buyYesPriceUsd && x.pricing?.buyNoPriceUsd)
      .map((x) => ({ ...x, yes: (x.pricing.buyYesPriceUsd + (x.pricing.sellYesPriceUsd ?? x.pricing.buyYesPriceUsd)) / 2e6 }))
      .filter((x) => x.yes > 0.12 && x.yes < 0.88)
      .sort((a, b) => (b.pricing.volume ?? 0) - (a.pricing.volume ?? 0))[0];
    if (!m) continue;
    seen.add(e.category);
    liveMarkets.push({
      ticker: m.marketId,
      title: e.markets.length > 1 ? `${title} · ${m.title}` : title,
      yesCents: Math.round(m.pricing.buyYesPriceUsd / 1e4),
      noCents: Math.round(m.pricing.buyNoPriceUsd / 1e4),
    });
    if (liveMarkets.length === 4) break;
  }
  if (!liveMarkets.length) throw new Error("No open Jupiter prediction markets found");
}

/** Close of the last 1h candle at or before t (falls back to the earliest candle). */
function priceAt(sym, t) {
  const cs = candles.get(sym);
  let lo = 0;
  let hi = cs.length - 1;
  if (t < cs[0].t) return cs[0].c;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cs[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }
  return cs[lo].c;
}
const earliest = (sym) => candles.get(sym)[0].t;

/** Round a price to a sensible tick for its magnitude. */
function tick(p) {
  const abs = Math.abs(p);
  const d = abs >= 10_000 ? 0 : abs >= 1000 ? 1 : abs >= 100 ? 2 : abs >= 1 ? 3 : abs >= 0.01 ? 5 : 7;
  return Number(p.toFixed(d));
}
function fmt(p) {
  const abs = Math.abs(p);
  if (abs >= 1000) return `$${Math.round(p).toLocaleString("en-US")}`;
  const d = abs >= 100 ? 2 : abs >= 1 ? 3 : abs >= 0.01 ? 4 : 6;
  return `$${Number(p.toFixed(d))}`;
}
const pct = (x) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;

// ---------------------------------------------------------------------------
// Chart images (SVG, dark theme) drawn from real candles
// ---------------------------------------------------------------------------
function chartSvg({ sym, until, entry, target, stop, direction, handle }) {
  const W = 1200;
  const H = 640;
  const padL = 24;
  const padR = 110;
  const padT = 70;
  const padB = 40;
  const cs = candles.get(sym).filter((c) => c.t <= until).slice(-72);
  const levels = [entry, target, stop].filter((x) => x != null);
  const lo = Math.min(...cs.map((c) => c.l), ...levels);
  const hi = Math.max(...cs.map((c) => c.h), ...levels);
  const span = hi - lo || hi * 0.01;
  const y = (v) => padT + (1 - (v - (lo - span * 0.06)) / (span * 1.12)) * (H - padT - padB);
  const cw = (W - padL - padR) / cs.length;
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">`);
  out.push(`<rect width="${W}" height="${H}" fill="#0e1014"/>`);
  for (let i = 0; i <= 5; i++) {
    const v = lo - span * 0.06 + (span * 1.12 * i) / 5;
    const yy = y(v).toFixed(1);
    out.push(`<line x1="${padL}" x2="${W - padR}" y1="${yy}" y2="${yy}" stroke="#181b21"/>`);
    out.push(`<text x="${W - padR + 12}" y="${Number(yy) + 4}" fill="#5b616b" font-size="13">${fmt(v)}</text>`);
  }
  cs.forEach((c, i) => {
    const x = padL + i * cw + cw / 2;
    const up = c.c >= c.o;
    const col = up ? "#31e6a6" : "#ff5c77";
    out.push(`<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${y(c.h).toFixed(1)}" y2="${y(c.l).toFixed(1)}" stroke="${col}" stroke-width="1.4"/>`);
    const top = y(Math.max(c.o, c.c));
    const bh = Math.max(1.5, Math.abs(y(c.o) - y(c.c)));
    out.push(`<rect x="${(x - cw * 0.34).toFixed(1)}" y="${top.toFixed(1)}" width="${(cw * 0.68).toFixed(1)}" height="${bh.toFixed(1)}" fill="${col}" rx="1"/>`);
  });
  const level = (v, color, label, dash) => {
    const yy = y(v).toFixed(1);
    out.push(`<line x1="${padL}" x2="${W - padR}" y1="${yy}" y2="${yy}" stroke="${color}" stroke-width="2" ${dash ? 'stroke-dasharray="8 6"' : ""} opacity="0.9"/>`);
    out.push(`<rect x="${W - padR + 4}" y="${Number(yy) - 13}" width="${padR - 8}" height="26" rx="6" fill="${color}"/>`);
    out.push(`<text x="${W - padR + 12}" y="${Number(yy) + 5}" fill="#07080a" font-size="13" font-weight="700">${fmt(v)}</text>`);
    out.push(`<text x="${padL + 8}" y="${Number(yy) - 8}" fill="${color}" font-size="13" font-weight="700">${label}</text>`);
  };
  if (target != null) level(target, "#31e6a6", "TARGET", false);
  if (stop != null) level(stop, "#ff5c77", "STOP", false);
  if (entry != null) level(entry, "#8b919c", "ENTRY", true);
  const dirCol = direction === "long" ? "#31e6a6" : "#ff5c77";
  out.push(`<text x="${padL}" y="40" fill="#f3f4f6" font-size="24" font-weight="700" font-family="ui-sans-serif, system-ui, sans-serif">${sym}-PERP <tspan fill="#5b616b" font-size="16" font-weight="500">· 1H · Phoenix</tspan></text>`);
  out.push(`<rect x="${W - padR - 96}" y="18" width="92" height="30" rx="15" fill="${dirCol}" opacity="0.14"/>`);
  out.push(`<text x="${W - padR - 50}" y="39" fill="${dirCol}" font-size="15" font-weight="700" text-anchor="middle" font-family="ui-sans-serif, system-ui, sans-serif">${direction.toUpperCase()}</text>`);
  out.push(`<text x="${padL}" y="${H - 14}" fill="#5b616b" font-size="13">@${handle} on RIFT</text>`);
  out.push(`</svg>`);
  return out.join("\n");
}

// ---------------------------------------------------------------------------
// Story generation (pure data; written to the DB afterwards)
// ---------------------------------------------------------------------------
const posts = []; // { key, user, content, type, marketType, marketId, media, at, thesis?, trade?, prediction? }
const trades = []; // trades without their own post
const resolvedPredictions = [];
const charts = new Map(); // filename → svg

function direction(user, sym, from, to) {
  const move = priceAt(sym, to) - priceAt(sym, from);
  const right = move >= 0 ? "long" : "short";
  return chance(user.skill) ? right : right === "long" ? "short" : "long";
}

function makeTrade(user, sym, openedAt, closedAt, extra = {}) {
  const dir = extra.direction ?? direction(user, sym, openedAt, closedAt ?? NOW);
  const entry = tick(priceAt(sym, openedAt));
  const collateral = Math.round(between(...user.size));
  const leverage = pick([2, 3, 3, 5, 5, 5, 8, 10]);
  const positionSize = collateral * leverage;
  const sizeBase = positionSize / entry;
  const sign = dir === "long" ? 1 : -1;
  const tpPct = between(0.03, 0.09);
  const t = {
    key: `${user.username}:${sym}:${openedAt}`,
    user,
    market: sym,
    direction: dir,
    entry,
    collateral,
    leverage,
    positionSize,
    sizeBase,
    takeProfit: tick(entry * (1 + sign * tpPct)),
    stopLoss: tick(entry * (1 - sign * tpPct * between(0.35, 0.6))),
    openedAt,
    closedAt,
    copiedFrom: extra.copiedFrom ?? null,
  };
  if (closedAt) {
    t.exit = tick(priceAt(sym, closedAt));
    const fees = positionSize * 0.0005 * 2;
    t.fees = Number(fees.toFixed(2));
    t.pnl = Number(((sign * (t.exit - entry)) / entry * positionSize - fees).toFixed(2));
    t.status = t.pnl < -collateral * 0.95 ? "liquidated" : "closed";
    if (t.status === "liquidated") t.pnl = -collateral;
  } else t.status = "open";
  return t;
}

function chartFor(user, sym, at, entry, target, stop, dir) {
  const file = `${user.username}-${sym.toLowerCase()}-${charts.size + 1}.svg`;
  charts.set(file, chartSvg({ sym, until: at, entry, target, stop, direction: dir, handle: user.username }));
  return `/feed/${file}`;
}

function build() {
  USERS.forEach((user, ui) => {
    // Closed history over 30 days, mostly without posts: this is what the leaderboard ranks.
    const nClosed = int(5, 11);
    for (let i = 0; i < nClosed; i++) {
      const sym = pick(user.markets);
      const hold = between(3, 60) * HOUR;
      const start = Math.max(earliest(sym) + HOUR, NOW - 30 * DAY);
      // Every leaderboard window gets activity: each trader's first trade closed within the last day.
      const openedAt = i === 0 ? NOW - hold - between(1, 18) * HOUR : Math.floor(between(start, NOW - hold - 2 * HOUR));
      const t = makeTrade(user, sym, openedAt, openedAt + hold);
      if (i < 2) {
        // Post the most recent closes so the feed shows results, winners and losers alike.
        const win = t.pnl > 0;
        const content = `Closed ${t.leverage}x ${t.direction} ${sym}: ${fmt(t.entry)} → ${fmt(t.exit)}, ${pct(t.pnl / t.collateral)} on margin. ${win ? pick(WIN_CLOSE) : pick(LOSS_CLOSE)}`;
        posts.push({ key: `close:${t.key}`, user, content, type: "position", marketType: "perp", marketId: sym, at: t.openedAt + 5 * 60_000, trade: t });
      } else trades.push(t);
    }

    // One open, verified position with a post (some with a chart).
    {
      const sym = pick(user.markets);
      const openedAt = NOW - between(1, 40) * HOUR;
      const t = makeTrade(user, sym, openedAt, null);
      const why = pick(t.direction === "long" ? WHY_LONG : WHY_SHORT);
      const content = `Opened ${t.leverage}x ${t.direction} ${sym} at ${fmt(t.entry)}. ${why} Stop ${fmt(t.stopLoss)}, target ${fmt(t.takeProfit)}.`;
      const media = chance(0.5) ? chartFor(user, sym, openedAt, t.entry, t.takeProfit, t.stopLoss, t.direction) : null;
      posts.push({ key: `open:${t.key}`, user, content, type: "position", marketType: "perp", marketId: sym, at: openedAt + 3 * 60_000, trade: t, media });
    }

    // Trade ideas: one open, sometimes one closed.
    const ideas = chance(0.6) ? 2 : 1;
    for (let k = 0; k < ideas; k++) {
      const sym = pick(user.markets);
      const closed = k === 1;
      const at = closed ? NOW - between(4, 12) * DAY : NOW - between(0.3, 30) * HOUR;
      const closeAt = closed ? at + between(1, 3) * DAY : null;
      const dir = direction(user, sym, at, closeAt ?? NOW);
      const sign = dir === "long" ? 1 : -1;
      const entry = tick(priceAt(sym, at));
      const m = between(0.04, 0.12);
      const target = tick(entry * (1 + sign * m));
      const stop = tick(entry * (1 - sign * m * between(0.35, 0.55)));
      const lev = chance(0.7) ? pick([2, 3, 5, 5, 10]) : null;
      const why = pick(dir === "long" ? WHY_LONG : WHY_SHORT);
      const content = pick([
        `${sym} ${dir} idea: entry around ${fmt(entry)}, target ${fmt(target)}, invalidation ${fmt(stop)}. ${why}`,
        `Watching ${sym} for a ${dir} here. ${why} ${fmt(stop)} is the line in the sand, ${fmt(target)} is the target.`,
        `${why} ${dir === "long" ? "Long" : "Short"} ${sym} from ${fmt(entry)}, ${fmt(target)} target, ${fmt(stop)} stop.`,
      ]);
      const thesis = {
        market: sym,
        direction: dir,
        entry,
        target,
        stop,
        leverage: lev,
        reference: entry,
        status: closed ? "closed" : "open",
        publishedAt: at,
        closedAt: closeAt,
        closePrice: closed ? tick(priceAt(sym, closeAt)) : null,
        updates: [],
      };
      if (closed) thesis.updates.push({ field: "status", old: "open", new: "closed", note: pick(["Closing the idea here.", "Done with this one.", "Taking it off the board."]), at: closeAt });
      else if (chance(0.35)) {
        const newStop = tick(entry * (1 - sign * m * 0.1));
        thesis.updates.push({ field: "stop_loss", old: String(stop), new: String(newStop), note: "Moving stop to roughly breakeven.", at: Math.min(NOW - 10 * 60_000, at + between(1, 6) * HOUR) });
      }
      const media = !closed && chance(0.4) ? chartFor(user, sym, at, entry, target, stop, dir) : null;
      posts.push({ key: `idea:${user.username}:${k}`, user, content, type: "trade_idea", marketType: "perp", marketId: sym, at, thesis, media });
    }

    // Opinions.
    const o1 = OPINIONS[ui % OPINIONS.length];
    posts.push({ key: `op:${user.username}:1`, user, content: o1[0], type: "opinion", marketType: o1[1] ? "perp" : null, marketId: o1[1], at: NOW - between(0.2, 9) * DAY });
    if (chance(0.5)) {
      const o2 = OPINIONS[(ui + 7) % OPINIONS.length];
      posts.push({ key: `op:${user.username}:2`, user, content: o2[0], type: "opinion", marketType: o2[1] ? "perp" : null, marketId: o2[1], at: NOW - between(0.5, 12) * DAY });
    }
  });
}

/** Prediction markets settled against real candles, plus open calls on round-number levels. */
function buildPredictions() {
  const day = (msAgo) => {
    const d = new Date(NOW - msAgo);
    d.setUTCHours(23, 0, 0, 0);
    return d.getTime();
  };
  const settle = [];
  for (const sym of ["BTC", "ETH", "SOL"]) {
    for (const ago of [3, 10, 17, 24]) {
      const at = day(ago * DAY);
      if (at < earliest(sym) + 2 * DAY) continue;
      const before = priceAt(sym, at - 2 * DAY);
      const step = before >= 10_000 ? 1000 : before >= 1000 ? 50 : before >= 100 ? 5 : 1;
      const level = Math.round(before / step) * step;
      const date = new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
      settle.push({
        ticker: `${sym}-ABOVE-${level}-${new Date(at).toISOString().slice(0, 10)}`,
        title: `Will ${sym} close above ${fmt(level)} on ${date}?`,
        outcome: priceAt(sym, at) > level ? "yes" : "no",
        at,
      });
    }
  }
  const predictors = USERS.filter((u) => u.predictor || chance(0.45));
  for (const u of predictors) {
    for (const m of shuffle(settle).slice(0, u.predictor ? int(6, 9) : int(2, 5))) {
      const right = chance(u.predictor ? 0.72 : u.skill);
      const sel = right ? m.outcome : m.outcome === "yes" ? "no" : "yes";
      resolvedPredictions.push({ user: u, ticker: m.ticker, title: m.title, selected: sel, resolved: m.outcome, at: m.at - between(1, 4) * DAY, resolvedAt: m.at });
    }
  }

  // Open calls are on real, live Jupiter markets so every link resolves to a live market page.
  const why = {
    yes: ["The market is underpricing this.", "Momentum is on this side and the crowd hasn't caught up.", "Positioning is light. It doesn't take much."],
    no: ["Priced too rich for what has to happen.", "Needs a clean catalyst that I'm just not seeing.", "Fading the crowd on this one."],
  };
  const callers = shuffle(USERS).slice(0, 8);
  callers.forEach((u, i) => {
    const m = liveMarkets[i % liveMarkets.length];
    const sel = chance(0.55) ? "yes" : "no";
    posts.push({
      key: `pred:${u.username}:${i}`,
      user: u,
      content: `Taking ${sel.toUpperCase()} on "${m.title}" around ${sel === "yes" ? m.yesCents : m.noCents}¢. ${pick(why[sel])}`,
      type: "prediction",
      marketType: "prediction",
      marketId: m.ticker,
      at: NOW - between(0.5, 72) * HOUR,
      prediction: { ticker: m.ticker, title: m.title, selected: sel, status: "opinion" },
    });
  });
}

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------
async function reset() {
  const wallets = USERS.map((u) => u.wallet);
  const removed = await sql`delete from users where wallet_address = any(${wallets}) returning id`;
  console.log(`Removed ${removed.length} demo accounts (and their posts, trades, follows and replies).`);
}

async function write() {
  await sql.begin(async (tx) => {
    const ids = new Map();
    for (const u of USERS) {
      const joined = new Date(NOW - between(35, 220) * DAY);
      const [row] = await tx`
        insert into users (wallet_address, username, display_name, avatar_url, bio, is_verified, onboarded, created_at)
        values (${u.wallet}, ${u.username}, ${u.name}, ${u.avatar}, ${u.bio}, ${Boolean(u.verified)}, true, ${joined})
        returning id`;
      ids.set(u.username, row.id);
    }
    const uid = (u) => ids.get(u.username);

    const insertTrade = async (t, postId) => {
      const [row] = await tx`
        insert into trades (user_id, post_id, copied_from_post_id, market_id, direction, execution_id, close_signature,
          position_size, size_base, collateral, leverage, entry_price, exit_price, realized_pnl, fees,
          take_profit, stop_loss, status, opened_at, closed_at)
        values (${uid(t.user)}, ${postId}, ${t.copiedFrom}, ${t.market}, ${t.direction}, ${fakeSig(`open:${t.key}`)},
          ${t.closedAt ? fakeSig(`close:${t.key}`) : null}, ${t.positionSize}, ${t.sizeBase}, ${t.collateral}, ${t.leverage},
          ${t.entry}, ${t.exit ?? null}, ${t.pnl ?? null}, ${t.fees ?? null}, ${t.takeProfit}, ${t.stopLoss}, ${t.status},
          ${new Date(t.openedAt)}, ${t.closedAt ? new Date(t.closedAt) : null})
        returning id`;
      return row.id;
    };

    const postIds = [];
    for (const p of posts.sort((a, b) => a.at - b.at)) {
      const [row] = await tx`
        insert into posts (user_id, content, post_type, market_type, market_id, media_url, created_at, updated_at)
        values (${uid(p.user)}, ${p.content}, ${p.type}, ${p.marketType}, ${p.marketId}, ${p.media ?? null}, ${new Date(p.at)}, ${new Date(p.at)})
        returning id`;
      p.id = row.id;
      postIds.push(p);
      if (p.trade) await insertTrade(p.trade, p.id);
      if (p.thesis) {
        const t = p.thesis;
        const [th] = await tx`
          insert into theses (post_id, market_symbol, direction, entry_price, target_price, stop_loss, leverage, reference_price,
            status, published_at, closed_at, close_price)
          values (${p.id}, ${t.market}, ${t.direction}, ${t.entry}, ${t.target}, ${t.stop}, ${t.leverage}, ${t.reference},
            ${t.status}, ${new Date(t.publishedAt)}, ${t.closedAt ? new Date(t.closedAt) : null}, ${t.closePrice})
          returning id`;
        for (const up of t.updates) {
          await tx`insert into thesis_updates (thesis_id, field, old_value, new_value, note, created_at)
                   values (${th.id}, ${up.field}, ${up.old}, ${up.new}, ${up.note}, ${new Date(up.at)})`;
        }
      }
      if (p.prediction) {
        await tx`insert into predictions (post_id, user_id, provider, provider_market_id, market_title, selected_outcome, status, created_at)
                 values (${p.id}, ${uid(p.user)}, 'jupiter', ${p.prediction.ticker}, ${p.prediction.title}, ${p.prediction.selected}, 'opinion', ${new Date(p.at)})`;
      }
    }
    for (const t of trades) await insertTrade(t, null);

    // Copies of open calls: other traders following a callout, attributed to it.
    const copyable = postIds.filter((p) => p.trade?.status === "open" || p.thesis?.status === "open");
    let copies = 0;
    for (const p of shuffle(copyable).slice(0, 10)) {
      const src = p.trade ?? p.thesis;
      for (const u of shuffle(USERS.filter((x) => x !== p.user)).slice(0, int(1, 3))) {
        const at = Math.min(NOW - 5 * 60_000, p.at + between(0.2, 4) * HOUR);
        const t = makeTrade(u, src.market, at, null, { direction: src.direction, copiedFrom: p.id });
        t.key = `copy:${u.username}:${p.key}`;
        await insertTrade(t, null);
        copies++;
      }
    }

    for (const r of resolvedPredictions) {
      await tx`insert into predictions (user_id, provider_market_id, market_title, selected_outcome, status, resolved_outcome, resolved_at, created_at)
               values (${uid(r.user)}, ${r.ticker}, ${r.title}, ${r.selected}, 'resolved', ${r.resolved}, ${new Date(r.resolvedAt)}, ${new Date(r.at)})`;
    }

    // Social graph: everyone follows a handful of others; verified traders get more.
    let follows = 0;
    for (const u of USERS) {
      const pool = shuffle(USERS.filter((x) => x !== u)).filter((x) => chance(x.verified ? 0.85 : 0.4));
      for (const f of pool) {
        await tx`insert into follows (follower_id, following_id, created_at) values (${uid(u)}, ${uid(f)}, ${new Date(NOW - between(1, 30) * DAY)}) on conflict do nothing`;
        follows++;
      }
    }

    // Engagement. Counters are maintained by triggers; views are set directly.
    let likes = 0;
    let comments = 0;
    for (const p of postIds) {
      const ageH = (NOW - p.at) / HOUR;
      const others = shuffle(USERS.filter((x) => x !== p.user));
      const heat = (p.user.verified ? 1.6 : 1) * (p.trade ? 1.3 : 1) * (p.media ? 1.2 : 1);
      const nLikes = Math.min(others.length, Math.round(between(0, 9) * heat));
      for (const u of others.slice(0, nLikes)) {
        await tx`insert into likes (user_id, post_id, created_at) values (${uid(u)}, ${p.id}, ${new Date(Math.min(NOW, p.at + between(0.05, Math.max(0.1, ageH)) * HOUR))})`;
        likes++;
      }
      for (const u of others.slice(nLikes, nLikes + (chance(0.35) ? int(1, 3) : 0))) {
        await tx`insert into reposts (user_id, post_id, created_at) values (${uid(u)}, ${p.id}, ${new Date(Math.min(NOW, p.at + between(0.1, Math.max(0.2, ageH)) * HOUR))})`;
      }
      const nComments = chance(0.6) ? int(1, 4) : 0;
      for (const u of shuffle(others).slice(0, nComments)) {
        const at = Math.min(NOW - 60_000, p.at + between(0.1, Math.max(0.2, Math.min(ageH, 48))) * HOUR);
        const [c] = await tx`insert into comments (user_id, post_id, content, created_at) values (${uid(u)}, ${p.id}, ${pick(REPLIES)}, ${new Date(at)}) returning id`;
        comments++;
        if (chance(0.35)) {
          await tx`insert into comments (user_id, post_id, parent_comment_id, content, created_at)
                   values (${uid(p.user)}, ${p.id}, ${c.id}, ${pick(AUTHOR_REPLIES)}, ${new Date(Math.min(NOW - 30_000, at + between(5, 90) * 60_000))})`;
          comments++;
        }
      }
      await tx`update posts set view_count = ${Math.round((nLikes + 1) * between(9, 40) + between(20, 120))} where id = ${p.id}`;
    }

    console.log(
      `Created ${USERS.length} traders, ${postIds.length} callouts, ${trades.length + postIds.filter((p) => p.trade).length} trades (+${copies} copies), ` +
        `${resolvedPredictions.length} resolved predictions, ${follows} follows, ${likes} likes, ${comments} replies.`,
    );
  });

  // Real users who signed up before built-in avatars existed get one too.
  const filled = await sql`
    update users set avatar_url = '/avatars/' || lpad((1 + floor(random() * 40))::int::text, 2, '0') || '.svg'
    where avatar_url is null returning id`;
  if (filled.length) console.log(`Gave ${filled.length} existing account(s) a built-in avatar.`);
}

async function main() {
  await reset();
  if (RESET_ONLY) return;
  console.log(`Loading Phoenix prices for ${MARKETS.join(", ")}…`);
  await loadPrices();
  console.log("Loading live Jupiter prediction markets…");
  await loadPredictionMarkets();
  build();
  buildPredictions();
  await mkdir(FEED_DIR, { recursive: true });
  for (const f of await readdir(FEED_DIR)) if (f.endsWith(".svg")) await rm(path.join(FEED_DIR, f));
  for (const [file, svg] of charts) await writeFile(path.join(FEED_DIR, file), svg);
  console.log(`Drew ${charts.size} chart images into public/feed/.`);
  await write();
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
