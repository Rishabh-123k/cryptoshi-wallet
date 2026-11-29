# cryptoshi

**Any stock, any hour, from your own wallet. Know the odds before you buy.**

cryptoshi is a self-custodied trading wallet built on the **True Markets Gateway API**. Sign up with an email and you get a Solana and an EVM wallet with no seed phrase. You can then:

- buy and sell crypto and about 2,000 tokenised US stocks (xStocks, Ondo, Coinbase, Robinhood) around the clock, including when the NYSE is closed;
- see the cheapest listing of a stock across issuers before you buy;
- read what prediction markets (Polymarket, Kalshi) imply about the price before you trade, and log a YES/NO "view" that the journal scores later;
- top up with PayPal, Apple Pay, Google Pay or Coinbase, and cash out to PayPal or Coinbase, through True Markets ramps.

| | |
|---|---|
| Live demo | https://cryptoshi.fly.dev (the reviewer login is shown on the sign-in page; DRY_RUN on, so orders are simulated) |
| Proof of a live mainnet trade | Base tx [`0xf3cb507eebd467d224ea2b05c9ff799e4edc63704d03934182da7819ea532908`](https://basescan.org/tx/0xf3cb507eebd467d224ea2b05c9ff799e4edc63704d03934182da7819ea532908), a $5.00 ETH buy made from the local live app on 2026-11-29 (block 63,959,981) |
| Demo video | [https://youtu.be/O6MjFIwc6C4](https://youtu.be/O6MjFIwc6C4) |

## What's new versus the Tensho example (pre-existing code disclosure)

cryptoshi is a **fork of True Markets' own Tensho wallet example**. It was imported in commit `5aeb254` (2026-10-24, "added tensho wallet fork": 75 files, the Hono server, the `server/tm/` client, the React app). The Python engine in `../idt` started in the same repo before the fork (commits `ef294e4`…`f4a61de`), as a prediction-market distribution engine. (Commit ids are after the 2026-11-29 history rewrite that removed leaked keys; see `docs/security.md`.)

From Tensho we kept: email/password accounts, one gateway user per customer, the org-token and signer-key plumbing (`server/tm/token.ts`, `stamp.ts`, `client.ts`), and prepare → sign → execute for crypto market orders and sends.

New since the fork (`git log 5aeb254..HEAD`, 60+ commits; `idt/app` alone is 128 files, about +16,700/−700 lines):

| Area | What we added |
|---|---|
| Tokenised stocks | Stock catalog from `GET /assets?asset_class=stock` (about 2,078 listings), grouped by underlying (AAPLX / AAPLON / AAPLC → AAPL), an order allowlist, and a country pre-check through `/assets/availability` |
| Best execution | "Listings across issuers" with a **best price** badge on the cheapest orderable listing and every other listing's spread in bps; Buy opens the best listing |
| 24/7 | An off-hours badge ("US market closed · trading 24/7 on-chain") from a tested NYSE-hours helper with 2026 holidays and early closes |
| Know the odds | An **Odds block in every order ticket**: the chance of finishing above today's price, the 10–90% range, the chance of a ±X% move, the odds of beating your break-even after fees, and a market or model badge. Markets rows get a "54% odds ↑" chip, asset pages a *What the market thinks* card with a distribution sparkline, and the wallet home a **Market pulse** card for your holdings. There's also a Predictions tab with implied-probability ladders, YES/NO **views** sent as real orders, and a journal that resolves them against True Markets spot |
| Trading UX | The QuickTrade drawer from any row, a full Trade page, open orders and cancel, a watchlist, an address book, portfolio history, and live prices over SSE |
| Money in and out | **Ramps**: onramp via PayPal, Apple Pay, Google Pay or Coinbase (opens the provider page); offramp to PayPal or Coinbase through prepare, a confirm token and execute; ramps in Activity |
| Live status | A relay of True Markets account events (`/v1/events`) to the browser, which refreshes a ticket's settlement and Activity the moment an order, transfer or ramp changes, with polling as the fallback |
| Jars | Named pots of cash set aside from the wallet's stablecoins (a ledger allocation only). The trade ticket warns before a buy dips into them |
| Safety | TradeGuard caps and confirm tokens on orders and cash-outs, `DRY_RUN` simulation labelled "simulated" everywhere, and serialized live executes |
| Mobile and themes | A responsive layout with a bottom tab bar and bottom-sheet trade drawer, installable as a PWA with a shell-only service worker. A second, True Markets-inspired theme lives in Settings → Appearance |
| Security | Rate-limited auth, session rotation, CSRF origin checks, CSP/HSTS headers, caps on sends, a secret-scanning pre-commit hook and CI, and an isolated public demo (its own signer key and database). See `../../docs/security.md` |
| Engine | FastAPI service: Polymarket and Kalshi ladders → implied distributions, a lognormal fallback model, stock ladders (Kalshi index ladders scaled to SPY/QQQ), a trade and view journal, and Postgres / Snowflake / SQLite stores with automatic fallback |

The `CHANGELOG.md` at the repo root lists every change with its files and test results.

## Where the Gateway is integrated

Every call is made by the Node server with the org token. Per-customer calls add `TM-On-Behalf-Of: <gateway user id>`. The browser never sees a True Markets credential.

| True Markets endpoint | Feature in cryptoshi | Code |
|---|---|---|
| `POST /v1/auth/api-key/token` | Org access token (ES256 over `key_id.timestamp`), cached and renewed | `server/tm/token.ts` |
| `POST /v1/account/organizations/{org}/users` | Sign-up creates the customer's Solana and EVM wallets (idempotent) | `routes/auth.ts` |
| `GET /v1/gateway/assets` (crypto, `asset_class=stock`) | Markets, the stock catalog, issuer grouping, best listing, the order allowlist | `server/assets.ts`, `routes/markets.ts` |
| `GET /v1/gateway/assets/availability` | Stock restriction pre-check (the US is restricted) | `routes/orders.ts` |
| `GET /v1/gateway/portfolio`, `/balances` | Wallet home, cash vs invested, Jars, ticket balances | `routes/wallet.ts`, `routes/jars.ts` |
| `POST /v1/gateway/orders` → `/orders/{id}/execute`, `GET /orders/{id}`, `GET /orders` | QuickTrade, Trade, YES/NO views, settlement polling, open orders | `routes/orders.ts` |
| `POST /orders/{id}/cancel` → `/cancel/execute` | Cancel an open order | `routes/orders.ts` |
| `POST /v1/gateway/transfers` → `/transfers/{id}/execute`, `GET /transfers/{id}` | Send to any address on the same chain | `routes/transfers.ts` |
| `GET /v1/gateway/transactions` | Activity: trades, deposits, sends, top-ups and cash-outs | `routes/wallet.ts` |
| `POST /v1/gateway/ramps`, `GET /ramps`, `GET /ramps/{id}`, `POST /ramps/{id}/prepare` → `/execute` | Add funds: onramp (PayPal, Apple Pay, Google Pay, Coinbase) and cash-out (PayPal, Coinbase) | `routes/ramps.ts`, `server/ramps.ts` |
| `GET /v1/events` (SSE) | Live order, transfer and ramp status, relayed per user | `server/events.ts`, `routes/events.ts` |
| `GET /v1/defi/market/prices/history`, `/history/batch`, `/prices`, `/prices/candles` | Live prices, 24h change, candles, portfolio history. When history has no points for a listing, which has been common since 2026-11-29, the price comes from the `/prices` OHLC summary | `server/prices.ts`, `routes/markets.ts` |
| `GET /v1/defi/market/stream/bbo` (SSE) | Optional best bid/offer relay on `/api/stream/prices?bbo=1` | `routes/markets.ts` |
| `POST /quotes` (Python SDK `compute_quote`) | BTC/ETH CeFi spot for the engine and dry-run pricing. It now answers "unsupported asset" for BTC/ETH, so the engine falls back to the `/prices` close | `../idt/sources/truemarkets_client.py` |

**How to verify:** sign in to the demo. `/markets` shows each stock's odds chip, and `/asset/AAPLX` shows the *What the market thinks* card. Press Buy and enter $5. You get a live Gateway quote, or a quote labelled "simulated" from a restricted country (see below). `/activity` lists the account's real Gateway transactions, including the live trade above. `/add-funds` creates real provider sessions through `POST /ramps`.

## Architecture

```
browser (React 19, Vite, Tailwind v4, TanStack Query)
   │  /api/*  (cookie session; SSE for prices and account events)
   ▼
Node server (Hono, port 4747)  ─── org token + TM-On-Behalf-Of ──▶  True Markets Gateway
   │  signs only payloads True Markets returned (P-256 signer key)      (REST + SSE)
   │  /api/idt/* proxy, /internal/* journal calls
   ▼
Python engine (FastAPI, port 8787)  ──▶  Polymarket, Kalshi, True Markets market data
   │
   ▼
Stores: customers (Jars, watchlist, address book) in Supabase Postgres when DATABASE_URL is set, else data/customers.json
        engine journal and snapshots: Postgres, then Snowflake, then SQLite (idt/data/idt.sqlite), whichever answers first
```

- `web/src`: pages for Wallet, Jars, Markets, the asset page (Overview and Predictions), Trade, Send, Add funds, Activity, Distributions, Journal and Settings. The QuickTrade drawer is `components/QuickTrade.tsx`.
- `server/`: `tm/` is the Gateway client (fetch plus node:crypto only). `routes/` holds the HTTP API. `trading.ts` and `ramps.ts` map errors to plain messages. `events.ts` is the account-event hub. The full route contract is in `../docs/backend-api.md`.
- `../idt`: the engine (`idt/api.py`, `model/`, `sources/`, `store/`) and its pytest suite.
- **Deployment** (`../../DEPLOY.md`): one Fly.io machine runs the Node server and the engine, with Supabase Postgres for storage. The public demo has its **own** signer key and Supabase project, and `FORBIDDEN_SIGNER_PUBKEYS` makes it refuse to boot with the live key.

## Run it locally

Requirements: Node 22+, Python 3.13 with a venv at `idt/.venv`, and a True Markets organization API key (the JSON file from the developer console).

```sh
cd idt && python -m venv .venv && .venv/bin/pip install -r requirements.txt   # the engine
cd app && npm install
cp .env.example .env            # keep DRY_RUN=true (the default); DATABASE_URL is optional (see ../../supabase/README.md)
# put the org API key JSON into idt/app/.secrets/ (gitignored)
npm run dev                     # engine :8787, API :4747, web http://localhost:5173
```

- `npm test` runs vitest (server and web) and `npm run typecheck` runs tsc. `cd .. && .venv/bin/pytest` runs the engine tests. Gateway calls are mocked in tests.
- `docker compose up --build` serves the built app on :4747 (the key is mounted read-only from `.secrets/`).
- First start creates `data/wallet-signer-key`. It signs for every customer's wallet, so **back it up before funding anything**.

## Safety

- **`DRY_RUN` is on by default.** Anything but the literal `DRY_RUN=false` keeps execution off. Quotes still come from the Gateway, but nothing is signed or sent. A trade that can't be quoted for real (unfunded, restricted country, no market) is priced from market data and labelled **simulated** in the ticket, the settlement notice, Activity and the journal. Cash-outs are simulated end to end and labelled the same way.
- **Caps (TradeGuard):** `MAX_ORDER_USD` (default $10) per order, send and cash-out, and `MAX_TOTAL_USD` (default $50) across all live trades, sends and cash-outs. Live executes run one at a time, so two can't both pass the cap check.
- **Confirm tokens:** every order, cancel and cash-out is prepared first. Execute needs the server-issued token, which expires after 60 s. Payloads older than 20 s are prepared again before signing.
- **Signing:** the server signs only payloads it received from True Markets, never anything the browser sends. A cash-out that would need a cross-chain bridge plan is refused rather than signed implicitly.
- No model or agent places orders. Every trade is a customer click on a reviewed quote.

## The US stock restriction

True Markets restricts tokenised stocks by the requesting country, and every call comes from this server. From a US machine, `/assets/availability` excludes stocks and a live stock order fails with `403 country_restricted`. cryptoshi checks availability before quoting and says so plainly. Under DRY_RUN the stock ticket still works, priced from market data and labelled "simulated: restricted in this country". Crypto trades live from anywhere the Gateway allows. We did not host outside the US to get around the restriction.

## Known limitations

- **Stocks can't be traded live from the US** (see above). The demo shows them simulated, and the live proof is a crypto trade.
- **Ramps:** True Markets' ramp API takes no network choice. True Markets picks the settlement chain, and the app shows the target as your Solana wallet. Onramps depend on provider preconditions: phone verification on the True Markets account, accepted provider terms and amount limits. cryptoshi maps those errors to plain messages but can't verify a phone itself. Venmo and Zelle aren't offered by True Markets.
- **Account events:** `GET /v1/events` answered 404 for our org on prod (2026-11-27), so the app currently falls back to polling. The relay and the client are tested against a mocked stream.
- Market orders only. Limit orders exist only on the 14 CeFi listings, which are browse-only here, and there's no shorting (a NO view sells a token you already hold).
- Prepared quotes and cash-outs live in server memory. A restart between review and confirm asks you to review again.
- Prediction odds are as good as their source: market ladders where they exist, otherwise a lognormal model on realized volatility, labelled "model".
- **Price history gaps:** True Markets' history service returns no points for many listings, for example AAPLX, ETH and SOL as of 2026-11-29. Prices fall back to the `/prices` summary, but candle charts stay empty for those listings.
- Not production-hardened for real money at scale: there's no two-factor sign-in yet, sends have no confirm token, the spending totals live in memory, and there's no shared state across instances. The full list is in `../../docs/security.md`.
