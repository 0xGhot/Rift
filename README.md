# RIFT

**Markets are better when opinions collide.**

RIFT is a social trading app on Solana. Traders post plays, back them with real positions, and build a track record that is verified rather than self-reported. Followers can copy a call with one tap, and the person who made the call earns a share of the fee.

- **Perpetuals** run on [Phoenix](https://phoenix.trade). Users open, copy and close isolated positions from their own Phoenix account.
- **Prediction markets** run through [Jupiter](https://developers.jup.ag/docs/prediction), with liquidity from Polymarket and settlement on Solana. Users buy Yes or No contracts in USDC, sell or claim them, and share their calls.
- **Non-custodial.** Users sign every transaction in their own wallet. RIFT never holds funds or keys.

## What's built

| Area | What it does |
| --- | --- |
| **Feed** | Plays, Following and Best tabs. Filter by market type, direction and status. Infinite scroll, with a live "N new plays" pill. |
| **Plays** | Four kinds: opinion, trade idea, verified position and prediction call. A trade idea is checked against the live Phoenix mark before it is accepted. A published thesis can't be edited; target, stop, notes and close are appended as timestamped updates. |
| **Call ticket** | Every idea or position shows a stop → entry → target track with the live mark on it. It also shows estimated PnL, or the move since the call. Closed ideas are frozen at the mark when the author closed them. |
| **Copy trading** | **Copy** opens the trade sheet prefilled with the caller's direction, leverage and TP/SL. The flow steps through register → deposit → sign → verify. A copy is attributed to its source play. |
| **Market pages** | Live Phoenix price, funding, open interest and volume. Includes the Rift meter (how RIFT traders are positioned), area and candle charts, an overlay of RIFT traders' entry/TP/SL levels and play pins, price alerts and a watchlist. |
| **Predictions** | Trending Jupiter events by category, a probability chart, a "RIFT vs. market" split, rules, and a Yes/No buy flow. Orders are built by Jupiter, signed in the user's wallet, executed through Jupiter and verified on-chain. Positions can be sold before the market closes, and winning positions claimed after it resolves. |
| **Portfolio** | Phoenix account value, deposit and withdraw, open positions with liquidation price, editable TP/SL and close, history with realized PnL, prediction positions, and creator rewards. |
| **Leaderboard** | Realized PnL, return on capital, win rate and prediction accuracy over 24h, 7D, 30D or all time. Only trades verified on Phoenix and prediction results reported by Jupiter count. |
| **Profiles** | Verified track record, follow, and tabs for plays, open, closed and predictions. |
| **Social** | Likes, reposts, threaded replies, views, reports and notifications. |
| **Creator rewards** | When a copied trade executes, the caller accrues `CREATOR_REWARD_RATE` × the builder fee. Rewards move from pending → claimable → paid, with the on-chain payout signature recorded. Self-copies never count. |
| **Admin** | Counts, provider health, failed transactions and the audit log. Moderation of reports, user verification and suspension, and reward payouts. Every admin action is audited. |

### How "verified" works

A position is verified only when RIFT has done all of the following:
1. Confirmed the user's transaction on Solana.
2. Checked that the user signed it and that it invoked the Phoenix program.
3. Found the matching position through Phoenix's API.

Realized PnL comes from Phoenix after fees and funding. Prediction results come only from the provider (Jupiter). Nothing a user types can change a track record.

## Stack

- Next.js 16 (App Router, Cache Components), React 19, TypeScript and Tailwind v4.
- Postgres via Supabase. The server connects directly. RLS is enabled on every table with no policies, so the public API keys can't read anything.
- [Privy](https://privy.io) for wallets. Solflare is the featured option (one tap on desktop, deep link into the Solflare app on phones); Phantom, Backpack, Jupiter and any detected Solana wallet also work. People without a wallet can sign up with email and get an embedded Solana wallet, which they can export from Settings.
- Sign-In With Solana on top of Privy: whichever wallet connects signs a nonce message, and the server verifies it and sets an HTTP-only JWT session cookie. The server never relies on Privy's word for who the user is.
- Phoenix perps REST API plus the `@ellipsis-labs/rise` SDK for deposits and withdrawals.
- Jupiter Prediction API for markets, orders, positions, sells and claims.
- TradingView lightweight-charts.

## Local development

Requirements: Node 20+ and a free [Supabase](https://supabase.com) project. No Docker needed.

1. Create a Supabase project (a separate dev project keeps test data out of production).
2. Apply the schema: open **SQL Editor** in the Supabase dashboard and run each file in [supabase/migrations/](supabase/migrations/) in filename order. With the [Supabase CLI](https://supabase.com/docs/guides/cli) you can run `supabase link` then `supabase db push` instead.
3. Copy the connection string from **Connect → Transaction pooler**.

```bash
npm install
cp .env.example .env.local   # set DATABASE_URL, SESSION_SECRET (openssl rand -base64 48), NEXT_PUBLIC_PRIVY_APP_ID
npm run dev
```

### Demo data

`npm run seed:demo` creates 20 demo traders with plays, verified-looking trades, trade ideas, predictions, follows, likes and replies, so the feed and leaderboard aren't empty. Prices come from real Phoenix candles, and chart images are drawn into `public/feed/`. Rerunning it replaces the demo set. `npm run seed:demo -- --reset` removes it. Demo trades use made-up execution signatures, so reset before a real launch.

Built-in avatars in `public/avatars/` are "Notionists" by Zoish via [DiceBear](https://www.dicebear.com/styles/notionists), CC0 1.0. New accounts get one at random.

If you prefer a fully local database, any Postgres 15+ works: run the migration against it and point `DATABASE_URL` at it.

Before you push, run `npx tsc --noEmit`, `npm run lint` and `npm run build`.

## Environment

See [.env.example](.env.example) for every variable. The ones that matter:

| Variable | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | yes | Use the Supabase transaction-pooler URI in production. |
| `SESSION_SECRET` | yes | At least 32 characters. |
| `NEXT_PUBLIC_PRIVY_APP_ID` | yes | From [dashboard.privy.io](https://dashboard.privy.io). Without it the app browses but nobody can sign in. |
| `SOLANA_RPC_URL` | recommended | Mainnet RPC used by the server and, through the `/api/rpc` proxy, by the browser, so its key never reaches the client. Use a dedicated RPC (Helius etc.) in production; the public endpoint rate-limits. |
| `NEXT_PUBLIC_SOLANA_RPC_URL` | no | Fallback for `SOLANA_RPC_URL`, and the websocket endpoint. |
| `JUPITER_API_KEY` | recommended | From [developers.jup.ag/portal](https://developers.jup.ag/portal). Predictions work without it, but keyless access is limited to 0.5 requests a second for the whole server. |
| `PHOENIX_BUILDER_AUTHORITY`, `PHOENIX_BUILDER_FEE_COLLECTOR_TRADER`, `PHOENIX_BUILDER_FEE_BPS` | for creator rewards | A Flight builder code from flight.phoenix.trade. Without it, trading works and copies are still tracked, but rewards don't accrue. |
| `ADMIN_WALLETS` | optional | Comma-separated wallet addresses that get admin access. |

## Deploying (Vercel + Supabase)

1. Create a Supabase project, then run `supabase link` and `supabase db push` to apply the migrations.
2. In the Privy dashboard, create an app, enable Solana wallets and Email login, and add your Vercel domain to Allowed origins.
3. Import the repo into Vercel and set the environment variables above. Use the pooler URI for `DATABASE_URL`.
4. Deploy. Phoenix needs no key; Jupiter works without one but set `JUPITER_API_KEY` for real traffic.

### Render

1. **New → Web Service**, connect the repo. Runtime **Node**, build command `npm ci && npm run build`, start command `npm start`.
2. **Region: Frankfurt or Singapore.** Jupiter rejects prediction orders from US, South Korean and Australian IP addresses, and RIFT's server is what calls Jupiter, so a US region breaks prediction trading.
3. Add the environment variables above plus `NODE_VERSION=22`. `NEXT_PUBLIC_*` values are baked in at build time, so redeploy after changing them.
4. Add the `onrender.com` URL (and any custom domain) to Privy's Allowed origins.

## Known limitations

- **Phoenix is mainnet-only** and not available to US persons or sanctioned jurisdictions; RIFT shows this in the UI. The trading flow is built against Phoenix's live API and the unsigned transactions build correctly, but it has not been run with real funds in this repo.
- **Jupiter predictions** are in beta on Jupiter's side and not available in the US, South Korea or Australia. Orders are filled by Jupiter's keepers a few seconds after the transaction lands, so a new position can take a moment to appear.
- **Unrealized PnL** is estimated client-side from the live mark price and labelled "est."; realized PnL is exact.
- **Rate limiting** is in-memory, so it applies per server instance. Use Redis or Upstash for multi-instance production.
- **Price alerts** are device-local: they're stored in the browser and fire while RIFT is open.
- **Prediction history** charts cover the last seven days, which is what Jupiter provides.
