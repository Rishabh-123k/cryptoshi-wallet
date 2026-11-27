# cryptoshi backend API: contract for the frontend

This document covers every new or changed route under `/api`. The browser talks only to the Node server: same origin, cookie session (`tensho_session`), JSON in and out. Routes marked **auth** need a signed-in customer and answer `401 {"type":"unauthenticated"}` otherwise.

Every error uses one envelope:

```json
{ "type": "failed_precondition", "code": "country_restricted", "message": "Tokenised stocks can't be traded from US. …", "field_violations": [{ "field": "amount", "message": "…" }] }
```

`code` and `field_violations` are optional. `message` is always safe to show as-is. If an upstream True Markets error has no mapping, it is relayed with its own status and body.

Every trade action keeps the existing safety layer:

- `DRY_RUN` stays on by default (`GET /api/trade-guard`).
- Per-order and total USD caps apply.
- A 60-second `confirm.token` is required.
- Under `DRY_RUN`, nothing is signed, sent or cancelled upstream.

---

## Error codes for trading

| code | HTTP | Meaning / suggested UI |
|---|---|---|
| `not_tradeable` | 400 | The listing isn't in the allowlist. `message` gives the reason, for example a CeFi listing, a chain with no USDC, or a crypto token not in `TM_TOKENS`. |
| `country_restricted` | 403 | True Markets blocks stocks in this server's country, or the location couldn't be determined. **From the dev machine this is `US`, so stocks always hit it.** |
| `quote_stale` | 409/422 | The quote or confirmation expired, or the price moved before it landed. Re-review. |
| `unfunded` | 422 | The wallet can't fund the order. This includes a 201 with an empty `order_id` and quote issues like "insufficient balance". |
| `quote_issue` | 422 | The quote returned some other issue text, shown verbatim. |
| `quote_rejected` | 400 | True Markets rejected the request (for example below the 1.00 minimum). The message is the upstream one. |
| `market_unavailable` | 503 | No quote is possible right now. Stocks may not quote outside market hours. |
| `funds_allocated` | 422 | The funds are held by open CeFi orders. |
| `already_submitted` | 409 | The order was already submitted. Check Activity. |
| `rate_limited` | 429 | True Markets is rate limiting. Retry in a few seconds. |
| `over_cap` / `over_total_cap` | 400 | Over `MAX_ORDER_USD` or `MAX_TOTAL_USD`. |
| `no_requires_holding` | 422 | A NO view sells the token, and the wallet doesn't hold enough of it. Disable NO when the holding is 0. |
| `view_mismatch` | 400 | The view's underlying doesn't match the listing, or `side` contradicts the view. |
| `view_expired` | 400 | `view.resolves_at` is in the past. |
| `order_not_open` | 422 | A cancel was requested for an order that isn't `pending`/`active`. |
| `confirm_invalid` | 403 | The confirm token is wrong. |
| `evidence_changed` | 409 | (BTC/ETH with an attached snapshot only) A newer snapshot landed. Re-review, or confirm without the attachment. |
| `dry_run` | 403 | An execute-only action (for example cancel execute) was attempted under DRY_RUN. |

Under **DRY_RUN**, a prepare that fails with `unfunded`, `quote_issue`, `country_restricted`, `market_unavailable` or `funds_allocated` (or any other 422) doesn't return an error. It returns a **simulated** quote instead, with `simulated` set (see `POST /orders`). This is how the ticket works from an unfunded wallet or a restricted country.

---

## Markets

### `GET /api/markets/stocks` (auth)
Stock listings grouped by underlying (AAPLX, AAPLON and AAPLC all group under `AAPL`). Only the page returned is priced.

Query parameters (all optional):

| Param | Values |
|---|---|
| `q` | Prefix of the underlying or symbol, or a substring of the name. Case-insensitive. |
| `issuer` | `xstocks`, `ondo`, `coinbase` or `robinhood` |
| `chain` | `solana`, `base`, `robinhood`… |
| `orderable` | `true` or `false` |
| `page` | Starts at 1 |
| `page_size` | 1–100, default 25 |

```json
{
  "page": 1, "page_size": 25, "total": 1685, "has_more": true,
  "data": [{
    "underlying": "AAPL",
    "name": "Apple",
    "price": "355.70", "change_24h": "-0.0061",
    "headline_symbol": "AAPLX",
    "orderable": true,
    "issuers": ["xstocks", "ondo", "coinbase"],
    "listings": [CatalogListing, …]
  }]
}
```

`CatalogListing`, used everywhere below:

```json
{
  "id": "22948836-…",                 // asset_id for POST /orders
  "symbol": "AAPLX", "name": "Apple",
  "issuer": "xstocks",                // xstocks | ondo | coinbase | robinhood | null (crypto)
  "chain": "solana",                  // null for CeFi listings
  "venue": "defi",                    // defi | cefi
  "asset_class": "stock",             // stock | crypto
  "order_types": ["market"],
  "underlying": "AAPL",
  "economic_asset_id": "eb11db35-…",
  "icon": "https://…", "decimals": 8,
  "orderable": true,                  // the allowlist
  "unavailable_reason": null,         // why not orderable, e.g. "this wallet holds no USDC on robinhood to buy it with"
  "price": "355.70", "change_24h": "-0.0061", "as_of": "2026-11-26T23:00:00Z"   // null until priced
}
```

Listings are sorted orderable first, then by issuer: xstocks, ondo, coinbase, robinhood. On the live catalog, xStocks (1,512), Ondo (452) and Coinbase on Base (13) are orderable. Robinhood-chain listings (87) and CeFi listings (14) are not.

### `GET /api/markets/:symbol?window=30d` (auth)
Detail for one listing symbol (for example `AAPLX`; a symbol is case-insensitive). `window` is one of `24h | 7d | 30d | 90d | 1y`, and it picks the candle resolution: 1h, 4h, 1d, 1d and 1d respectively.

```json
{
  …CatalogListing,
  "watchlisted": false,
  "summary": [{ "interval": "1h", "openPrice": "…", "closePrice": "…", "highPrice": "…", "lowPrice": "…" }, …],
  "candles": { "window": "30d", "resolution": "1d", "available": true,
               "data": [{ "t": "2026-11-20T00:00:00Z", "open": "…", "high": "…", "low": "…", "close": "…", "volume": "…" }] },
  "listings": [CatalogListing, …]      // every listing of the same underlying, across issuers, priced
}
```

- `candles.available: false` means the asset's price source has no OHLC. Fall back to a line chart from the price, or hide the chart.
- `404` means the symbol isn't listed.
- Crypto symbols from `TM_TOKENS` work here too.

### `GET /api/stream/prices?symbols=AAPLX,SOL&bbo=0` (auth, SSE)
A server-sent event stream for `EventSource`.

- `symbols` is optional, up to 50, and defaults to the customer's watchlist.
- Every 5 seconds the stream sends:

  ```
  event: prices
  data: {"AAPLX":{"price":"355.70","change_24h":"-0.0061","as_of":"…"},"SOL":{…}}
  ```
- With `bbo=1`, the upstream `/v1/defi/market/stream/bbo` events are relayed as `event: bbo`, with the upstream `data` unchanged.
  - **Unverified:** the upstream event schema is undocumented. Only `: ping` frames arrived during a 25 s probe with the market closed.
  - A relay failure arrives as `event: bbo_error`.

---

## Orders

### `POST /api/orders` (auth): prepare (changed)

```json
{ "asset_id": "…", "side": "buy" | "sell", "amount": "5" }
```

The view form, where `side` is optional and derived from the view:

```json
{ "asset_id": "<AAPLX id>", "amount": "5",
  "view": { "underlying": "AAPL", "strike": 360, "side": "yes" | "no", "prob": 0.42,
            "resolves_at": "2026-11-27T21:00:00Z", "source": "market" | "model" } }
```

Without a view:
- A buy `amount` is USDC.
- A sell `amount` is base units.

With a view, `amount` is always the **USD stake**:
- **YES** buys the token with the stake.
- **NO** sells stake ÷ price of the token, and **only if held**. Otherwise the route answers `422 no_requires_holding`.
- The stake is checked against `MAX_ORDER_USD`.
- The asset must be on the allowlist.
- For stocks, the country restriction is checked before anything is quoted.

Response:

```json
{
  "order_id": "…" | "dryrun-…",
  "status": "initialized" | "simulated",
  "side": "buy", "amount": "5",
  "quote": { "base_asset": "AAPLX", "quote_asset": "USDC", "qty": "5", "qty_out": "0.01405", "fee": "0", "fee_asset": "USDC" },
  "simulated": null | { "reason": "Tokenised stocks can't be traded from US. …", "code": "country_restricted",
                        "source": "True Markets market-data mid (simulated, fee not included)" },
  "view": { … } | null,
  "prepared_at": "…",
  "confirm": { "token": "…", "expires_at": "…", "evidence_asset": "BTC" | null, "evidence_version": "…" | null,
               "evidence_required": false, "evidence_available": true | false, "usd_amount": 5 }
}
```

Evidence is **optional for every token**. A plain buy or sell (BTC and ETH included) executes with just the confirm token. `evidence_required` is always `false` and is kept only for compatibility. `evidence_available` is `true` for BTC/ETH tokens such as cbBTC, which may attach a prediction-market ladder snapshot. `evidence_version` is the snapshot run that attachment must match, or `null` when nothing is stored.

### `POST /api/orders/:id/execute` (auth, changed)

```json
{ "confirm_token": "…", "evidence": { "version": "…", "snapshot_id": "…", "event_id": null, "cited_post_ids": [], "rationale": "…" }, "rationale": "…" }
```

- `evidence` is optional. A plain order sends `{confirm_token}`, optionally with `rationale`, and is journaled without a snapshot (`snapshot_id: null`).
- When the customer attached a snapshot (BTC/ETH only), send `evidence`. Its `version` must equal `confirm.evidence_version` and still be the latest run, otherwise the route answers `409 evidence_changed`. `evidence` on a token with no ladders (`evidence_available: false`) answers `400`.
- Response: `{ "order_id": "…", "status": "dry_run" | "pending" | …, "trade_id": "…" }`.
- The journal entry carries `view`, `symbol` and `asset_class`.

### `GET /api/orders?status=pending,active&cursor=…&limit=50` (auth, new)

```json
{ "data": [OrderDetail & { "asset_symbol": "AAPLX", "explorer_url": "…" }], "pagination": { "next_cursor": "…" | null, "limit": 50 } }
```

`OrderDetail` is True Markets' shape:

```
order_id, base_asset, quote_asset, asset_id, type, side, price, qty, qty_unit,
executed_qty, leaves_qty, executed_vwap, fee, tx_hash, failure_reason, venue,
status (initialized | pending | active | complete | failed | cancel_pending | canceled),
created_at
```

### `POST /api/orders/:id/cancel` (auth, new): prepare a cancel
The body is empty. Only `pending`/`active` orders can be cancelled; any other status answers `422 order_not_open`. There are three possible responses:

- DRY_RUN: `{ "order_id", "status": "dry_run", "needs_signature": false, "message": "DRY_RUN is on, so the cancel was not sent." }`. Nothing is sent upstream.
- CeFi order: `{ "order_id", "status": "cancel_requested", "needs_signature": false }`. The cancel takes effect immediately; poll `GET /orders/:id`.
- Resting DeFi order: `{ "order_id", "status": "awaiting_signature", "needs_signature": true, "confirm": { "token", "expires_at" } }`.

### `POST /api/orders/:id/cancel/execute` (auth, new)
- Body: `{ "confirm_token": "…" }`.
- Response: `{ "order_id", "status": "cancel_pending" | … }`.
- Under DRY_RUN this returns `403 dry_run`.

---

## Wallet

### `GET /api/transactions?cursor=…&limit=50&type=order,transfer` (auth, changed)
- Now pages by cursor.
- Every row gains a `kind`: `buy | sell | deposit | send | ramp | order`.
- Deposits are inbound transfers (`transfer.direction: "in"`), so they now appear in Activity.

```json
{ "data": [TransactionDetail & { "kind": "deposit" }], "pagination": { "next_cursor": "…" | null, "limit": 50 } }
```

`TransactionDetail` fields:

```
id, type, asset_flow (in | out),
status (pending | active | completed | failed | canceled),
created_at, completed_at, qty, asset_id, asset_symbol, tx_hash, explorer_url, failure_reason,
order? | transfer? | ramp?
```

### `GET /api/transactions/:id` (auth, new)
Returns one `TransactionDetail & { kind }` for the detail drawer, or `404`.

### `GET /api/portfolio/history?window=7d` (auth, new)
`window` is one of `24h | 7d | 30d | 90d`.

The series is **today's holdings revalued** along each asset's price history, with stables counted at $1. Trades and deposits are not replayed, which is why `basis` says `current_holdings`.

```json
{ "window": "7d", "resolution": "4h", "basis": "current_holdings",
  "points": [{ "t": "2026-11-20T00:00:00Z", "value_usd": "410.00" }, …],
  "change_usd": "100.00", "change_pct": "0.2439", "unpriced": ["XYZ"] }
```

### Watchlist (auth, new). Stored on the customer record.
| Route | Body | Response |
|---|---|---|
| `GET /api/watchlist` | n/a | `[{ "symbol": "AAPLX", "added_at", "name", "underlying", "asset_class", "asset_id", "price", "change_24h", "as_of" }]` |
| `POST /api/watchlist` | `{ "symbol": "AAPLX" }` | `201` with the full list `[{ "symbol", "added_at" }]`. Adding an existing symbol is a no-op. An unlisted symbol returns `400`. At most 100 entries (`400 limit_reached`). |
| `DELETE /api/watchlist/:symbol` | n/a | `204`, or `404` |

Watchlisted symbols are kept priced by the server's batch poller.

### Address book (auth, new). Stored on the customer record.
| Route | Body | Response |
|---|---|---|
| `GET /api/address-book` | n/a | `[Contact]` |
| `POST /api/address-book` | `{ "label": "Ledger", "address": "…", "chain_family": "solana" \| "evm" }` | `201 Contact`. An address that doesn't match its chain returns `400`. A duplicate address returns `409 already_exists`. At most 200 entries. |
| `PATCH /api/address-book/:id` | any subset of `{label, address, chain_family}` | `Contact`, or `404` |
| `DELETE /api/address-book/:id` | n/a | `204`, or `404` |

`Contact = { "id", "label", "address", "chain_family", "created_at", "updated_at" }`. For Send, use an `evm` contact for Base tokens and a `solana` contact for Solana tokens.

---

## Auth

### `POST /api/password/change` (auth, new)
- Body: `{ "current_password": "…", "new_password": "≥8 chars, different" }`.
- On success, returns `200` with the profile `{ "email", "wallets", "ready" }`. The server also:
  - bumps `session_version`, which signs out every other session;
  - re-issues this browser's cookie.
- A wrong current password returns `401 { "code": "wrong_password" }`.
- A short password, or one equal to the current password, returns `400`.

---

## Customer store (Node: JSON file or Postgres)
Customer records live in one of two stores with identical behaviour, chosen at startup:

| `DATABASE_URL` | Store |
|---|---|
| unset (default) | `DATA_FILE` (`data/customers.json`), rewritten atomically (temp file + rename) on every change. Reset links are in memory. |
| `postgres://…` | Postgres (Supabase): tables `customers`, `customer_watchlist`, `customer_contacts`, `customer_jars` and `password_resets`. See `supabase/README.md`. |

- **What's stored:** email, scrypt salt and hash (never the password), `external_ref_id`, the True Markets `user_id` and wallets, `session_version`, the watchlist, the address book, jars (integer cents) and the sha256 hashes of reset links (never a usable token).
- **Atomicity:** every Postgres write runs in one transaction that first locks the customer row (`SELECT … FOR UPDATE`). The watchlist/contact/jar caps, duplicate-address checks and the jar cash rule (allocations never exceed cash when money goes in; never take out more than a jar holds) are checked inside that lock. So two concurrent jar moves can't both spend the same free cash. A reset link is consumed with a single `DELETE … RETURNING`, so it works once.
- **API behaviour is unchanged:** the same responses and error codes (`insufficient_cash`, `insufficient_jar`, `limit_reached`, `reset_invalid`, …) on either store.
- **Secrets are never in the database.** `WALLET_SIGNER_KEY` and `SESSION_SECRET` env vars override the generated files `data/wallet-signer-key` and `data/session-secret`; set them as secrets when deploying. The True Markets key stays at `TM_API_KEY_PATH`.
- **One-off chores** (`cd idt/app`, with `DATABASE_URL` set):
  - `npm run db:migrate` applies `supabase/migrations/*.sql`.
  - `npm run db:import` copies `DATA_FILE` into Postgres. It skips customers already there and prints counts only.

---

## Engine (proxied unchanged at `/api/idt/*`, public GETs)

### Store backend (Postgres, Snowflake or SQLite)
The engine stores snapshots, shift events, posts and the trade journal in Postgres (Supabase, `DATABASE_URL`) or Snowflake when it can reach one, and in SQLite (`idt/data/idt.sqlite`, gitignored) otherwise. All three have the same tables (`supabase/migrations/0001_init.sql` for Postgres). `IDT_STORE` picks the mode:

| `IDT_STORE` | Behaviour |
|---|---|
| `auto` (default) | Try, in order, Postgres (if `DATABASE_URL` is set; connect timeout `PG_CONNECT_TIMEOUT`, 5 s), then Snowflake (if `SNOWFLAKE_ACCOUNT`/`SNOWFLAKE_USER` are set; login timeout `SNOWFLAKE_LOGIN_TIMEOUT`, 8 s), then SQLite. Each remote's failure is cached for `STORE_RETRY_SECONDS` (600 s) and the next backend serves every call meanwhile. A connection lost mid-call is retried on the next backend. |
| `postgres` | Postgres only. When it's unreachable, store-backed routes answer `503 {"detail": "journal storage is unavailable: …", "code": "store_unavailable"}`. |
| `snowflake` | Snowflake only, with the same 503. |
| `sqlite` | SQLite only. |

- Store-backed responses (`/internal/journal`, `/internal/trades/total`, `/internal/evidence/version`, `/api/idt/evidence`, `/api/idt/shifts`, `/api/idt/shifts/:id`, `/api/idt/ask`) carry an `X-IDT-Store: postgres | snowflake | sqlite` header. The dict bodies of evidence, ask, trades total and evidence version also carry `"store"`. The journal stays a bare list.
- `GET /internal/store` returns `{ mode, store, postgres_down_reason, snowflake_down_reason }`.
- Postgres connects with prepared statements off, so Supabase's transaction pooler (port 6543) works. On first connect it creates any missing engine tables and enables RLS on them (idempotent).
- On Postgres and on SQLite, Cortex isn't available:
  - Nothing is embedded or sentiment-scored, so `sentiment` labels are `null`.
  - Ask ranks shift events by the size of the probability move and posts by in-window first, then newest. `similarity`/`sim` is `null`.
  - When `AI_COMPLETE` can't run, ask returns `degraded: true`, no written answer, and the numbers and posts it found.
  - Evidence fills from live venues: an empty or stale store starts a background snapshot (`refreshing: true`), and the next poll has ladders.
- `/internal/trades/total` (the cumulative cap) adds SQLite's live trades to the remote store's (Postgres or Snowflake), so trades made during an outage still count.
- Data written to SQLite during an outage is not copied back to the remote store.

### `GET /api/idt/stocks/ladder?underlying=AAPL&horizon=next&symbol=AAPLX`

`horizon` takes one of three forms:
- `next`, the soonest market ladder;
- a span such as `6h`, `1d` or `2w`;
- an ISO datetime.

A market ladder is used when one resolves within max(12h, 25% of the span) of the horizon. Otherwise the vol model is used, and with `next` the model horizon is 7 days. `symbol` is optional; by default the first TM-priced listing among `{U}X`, `{U}ON`, `{U}` and `{U}C` is used.

```json
{
  "underlying": "AAPL", "symbol": "AAPLX",
  "source": "market" | "model",
  "venue": "polymarket" | "kalshi" | "kalshi-range" | "model",
  "resolution_at": "2026-11-30T21:00:00+00:00", "horizon": "next",
  "spot": { "underlying": "AAPL", "symbol": "AAPLX", "mid": 355.70, "taken_at": "…", "source": "…" },
  "model": null | { "sigma_annual": 0.254, "n_returns": 89, "drift": 0.0, "weak_estimate": false, "history": "AAPLX 90d daily, True Markets" },
  "index_scale": null | { "index": "SPX", "factor": 0.0996, "method": "SPY spot / soonest SPX ladder median (7,233.33)" },
  "available": [{ "venue": "polymarket", "resolution_at": "…", "n_points": 7 }],
  "source_errors": [],
  "distribution": { … same shape as /api/idt/distribution: points[{strike, raw, fitted, bid, ask, volume, market_ids}],
                    buckets, quantiles, mean, iqr, p_above_spot, caveats, rules … }
}
```

- SPY and QQQ use Kalshi S&P 500 and Nasdaq-100 ladders (`KXINXU` and `KXNASDAQ100U`), with strikes scaled into ETF dollars.
- Single names use Polymarket "close above" events.
- Anything else uses the model.
- Show a `market` or `model` badge from `source`.
- Errors: `400` for a bad ticker or horizon, `404` when TM has no price for any listing, `503` when market data is down.

### `GET /api/idt/stocks/contracts?underlying=AAPL&horizon=next`

```json
{ "underlying", "symbol", "source", "venue", "resolution_at", "horizon", "spot", "model",
  "median": 364.8,
  "contracts": [{ "strike": 360, "prob": 0.42, "yes_cents": 42, "no_cents": 58,
                  "yes_bid_cents": 38 | null, "yes_ask_cents": 47 | null, "market_ids": ["…"] }] }
```

- `yes_cents` is `prob_above(strike)` on the fitted curve, clamped to 1–99.
- `no_cents` is 100 − `yes_cents`.
- To place a view, send `POST /api/orders` with `view: { underlying, strike, side, prob, resolves_at: resolution_at, source }`. Send the contract's `prob` (the YES probability, P(above strike)) for **both** sides. The engine (`idt/idt/views.py`) works out a NO's entry cost as 1 − `prob` itself, so sending 1 − `prob` for NO would double-flip it and misprice the journal outcome.

### Changed: `/api/idt/ladders`, `/distribution` and `/spot`
`asset` now also accepts a stock ticker, which returns market ladders only. `/shifts`, `/evidence` and the optional snapshot attachment stay BTC/ETH-only and answer `400` for stocks.

### Journal: `GET /api/journal` (changed)
Each row gains:
- `symbol`
- `asset_class` (`crypto` or `stock`)
- `view: null | { underlying, strike, side, prob, resolves_at, source, outcome }`

`outcome` has a `status` of `open`, `won`, `lost` or `unresolved`, and once resolved it also carries `price_at_resolution`, `above`, `entry_cents` and `pnl_cents`.

- A view resolves against TM spot at `resolves_at`. A close exactly at the strike counts as not above.
- For rows without a ladder snapshot (stocks), `venue`, `resolution_at`, `snapshot_taken_at` and `thesis` are `null`.


---

## Ramps: top-ups and cash-outs (auth)

Wraps the True Markets Gateway ramps (`POST/GET /v1/gateway/ramps`, `GET /ramps/{id}`, `POST /ramps/{id}/prepare`, `POST /ramps/{id}/execute`), on behalf of the customer's gateway user.

What the Gateway requires (gateway.yaml, checked 2026-11-27):
- `CreateRampRequest` is `{payment_method: PAYPAL|COINBASE|APPLE_PAY|GOOGLE_PAY, direction: onramp|offramp, amount, channel?}`. `amount` is a decimal string, above 0 and at most 100000. **There is no chain or network parameter**: True Markets picks the settlement chain and reports it as `chain` on the ramp.
- `APPLE_PAY` and `GOOGLE_PAY` are onramp-only and need `channel` (we always send `web`). Venmo and Zelle don't exist.
- An onramp has nothing to sign. It is subject to provider preconditions: **phone verification, accepted provider terms, an active wallet and amount limits** (error codes `phone_not_verified`, `phone_verification_expired`, `amount_below_minimum`, `amount_above_maximum`, `guest_checkout_limit_exceeded`, `guest_checkout_unavailable`). The spec documents no KYC step of its own and no endpoint to verify a phone.
- An offramp: create → the user finishes the provider page (`redirect_url`) → `prepare` returns the unsigned USDC transfer to the provider's deposit address → `execute` with `{transfer_id, signatures, auth_type}`. Uncovered balances answer `422 insufficient_balance`; funds on another chain come back as a `bridge_plan` to sign first.
- Statuses: `created` (until funds move) → `pending` → `completed` | `failed` | `expired`. Rate limit: money movement (200/min, 3,000/day per org).

### `POST /api/ramps/onramp` `{provider, amount_usd, chain?}`
`provider` is one of PAYPAL, APPLE_PAY, GOOGLE_PAY, COINBASE; `amount_usd` has at most 2 decimals. `chain` (solana|base) is recorded for display only, since the API takes none. Returns 201 `{ramp_id, redirect_url, provider, provider_name, amount_usd, requested_chain, status: "created"}`. Open `redirect_url` in a new tab. Allowed under DRY_RUN: nothing is signed from the wallet, and the customer pays on the provider page.

### `POST /api/ramps/offramp` `{provider, amount_usd}`
`provider` is PAYPAL or COINBASE. Capped by `MAX_ORDER_USD` (`400 over_cap`). Under DRY_RUN nothing is created upstream: the response is `status: "simulated"` with a `dryrun-ramp-…` id and `simulated.reason`, and the rest of the flow runs against it. Live: 201 `{ramp_id, redirect_url, status: "created"}`. A `bridge_plan` is refused with `422 bridge_required`, never signed implicitly.

### `POST /api/ramps/:id/prepare`
After the provider page. Live: calls upstream prepare and caches the payloads. Returns `{ramp_id, transfer_id, amount_usd, provider, simulated, confirm: {token, expires_at, usd_amount}}`. The confirmation lives 60 s.

### `POST /api/ramps/:id/execute` `{confirm_token}`
Checks the token (`403 confirm_invalid`) and its 60 s life (`409 quote_stale`). Simulated ramps answer `{status: "dry_run"}`. Live cash-outs run one at a time and count against `MAX_TOTAL_USD` together with live trades (`400 over_total_cap`). Payloads older than 20 s are prepared again before signing. Returns `{ramp_id, status: "pending", tx_hash, explorer_url}`.

### `GET /api/ramps?status=&cursor=&limit=`, `GET /api/ramps/:id`
Relayed `RampDetail` rows. Ramps also appear in `GET /api/transactions` as `type: "ramp"` (kind `ramp`), with the `ramp` object.

### Ramp error codes
| Code | Status | Meaning |
|---|---|---|
| `phone_not_verified`, `phone_verification_expired` | 422 | The provider needs a verified phone on the TM account. cryptoshi can't verify phones. |
| `provider_terms` | 422 | The provider's terms haven't been accepted. |
| `amount_below_minimum`, `amount_above_maximum` | 422 | Outside the provider's limits (named when the gateway sends them in `metadata`). |
| `guest_checkout_limit_exceeded`, `guest_checkout_unavailable` | 422 | Provider guest-checkout limits. |
| `region_unavailable` | 403 | The provider isn't available in the customer's region. |
| `insufficient_balance`, `bridge_required` | 422 | Not enough USDC, or it's on another chain. |
| `over_cap`, `over_total_cap` | 400 | TradeGuard caps. |

## Live account events

### `GET /api/stream/account` (auth, SSE)
The signed-in customer's order, transfer and ramp events from True Markets `GET /v1/events`. The org token streams every user's events and the endpoint refuses `TM-On-Behalf-Of`, so the server holds **one** upstream connection (`server/events.ts` `AccountEventHub`), opened on the first subscriber and closed after the last, and forwards each event only to sessions of the event's `user_id`. It resumes with `Last-Event-ID`, honours `retry:`, backs off (2 s doubling to 5 min) and broadcasts upstream resets.

Frames:
- `status` `{upstream: "connecting"|"open"|"retrying"|"unavailable", detail?}`: `unavailable` after 3 failed connects in a row; the browser keeps polling.
- `account` `{type, resource: "order"|"transfer"|"ramp", id, status, created_at, failure_reason?, tx_hash?, explorer_url?, direction?}`, with `id:` the upstream sequence.
- `reset` `{reason}`: refetch lists.
- `: keepalive` every 15 s.

The web app (`web/src/accountEvents.ts`, mounted in AppShell) invalidates the affected queries: a ticket's settlement poll (`/api/orders/:id`, `/api/transfers/:id`), Activity, open orders, ramps and, on completion, the portfolio. Polling stays on as the fallback.

**Prod status (2026-11-27):** `GET https://api.truemarkets.co/v1/events` with this org's token answers **404 Not Found** (also on `/v1/gateway/events`), so the relay reports `unavailable` and the app polls. The code path is covered by tests with a mocked stream.

## Jars (auth)

A jar is a named pot of cash set aside from the wallet's USDC. It is a **ledger allocation** stored on the customer record (`jars[]`, the same atomic JSON write as the watchlist): nothing moves on-chain. Cash is the spendable (`available`) USDC across all chains, from `balances`.

| Route | Body | Response |
|---|---|---|
| `GET /api/jars` | n/a | `Summary` |
| `POST /api/jars` | `{ name, emoji?, color? ("#rrggbb"), target_usd?, target_date? ("YYYY-MM-DD"), initial_usd? }` | `201 Jar`; `422 insufficient_cash` if `initial_usd` exceeds free cash; at most 20 jars (`400 limit_reached`) |
| `PATCH /api/jars/:id` | any subset of the create fields except `initial_usd`; `null` clears a target | `Jar`, or `404` |
| `DELETE /api/jars/:id` | n/a | `204`. The allocation is dropped, so the money is free cash again. |
| `POST /api/jars/:id/move` | `{ amount, direction: "in" \| "out" }` | `Summary`; `422 insufficient_cash` (in) or `422 insufficient_jar` (out) |

Amounts are dollar strings with at most 2 decimals; they are stored as integer cents. Schemas live in `shared/validation.ts`.

```json
Summary = { "cash_usd": "100.00", "allocated_usd": "30.00", "available_usd": "70.00", "over_allocated_usd": "0.00", "jars": [Jar] }
Jar     = { "id", "name", "emoji", "color", "target_usd": "500.00" | null, "target_date": "2026-12-20" | null,
            "allocated_usd": "30.00", "covered_usd": "30.00", "created_at", "updated_at" }
```

**Invariant:** putting money into a jar (create with `initial_usd`, or `move in`) is refused when total allocations would exceed cash.

**When cash later drops below what's allocated** (a trade or send spent it), allocations are **not** shrunk: silently rewriting someone's savings goals is worse than showing the gap. Instead the summary reports `over_allocated_usd > 0`, and each jar's `covered_usd` is its proportional share of the cash that's left. The UI shows a warning and moving money **out** of a jar always works. Trade tickets treat only `available_usd` as free cash, and warn (without blocking) when a buy would use jar money.
