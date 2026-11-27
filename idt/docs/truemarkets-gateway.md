# True Markets Gateway: working reference

Researched on 2026-11-26. Sources: https://docs.truemarkets.co (OpenAPI files `gateway.yaml`, `account.yaml`, `auth.yaml`, `events.yaml`, `marketdata.yaml`, and `asyncapi/marketdata.yaml`).

## Base URLs
| | Prod | UAT |
|---|---|---|
| Gateway | `https://api.truemarkets.co/v1/gateway` | `https://api.uat.truemarkets.co/v1/gateway` |
| Account | `/v1/account` | same, on uat |
| Auth | `/v1/auth` | same, on uat |
| Events (SSE) | `/v1/events` | same, on uat |
| Market data | `/v1/defi/market/...` | same, on uat |

There is no real sandbox and no test mode, so the first live run is a small real trade. Paper-trading endpoints return 404 on prod.

## Auth
- **Org API key.** Call `POST /v1/auth/api-key/token` with `{key_id, timestamp, signature}`. The signature is ES256 (P1363) over `"{key_id}.{timestamp}"`. The response is an `access_token` JWT whose `tm.organization_id` claim holds the org id. There is no refresh token. Implemented in `app/server/tm/token.ts`.
- **Gateway users.** Call `POST /v1/account/organizations/{org}/users` with `{external_ref_id, signer_public_key}`. It is idempotent and returns `user_id` and `wallets[]`.
- **Acting for a user.** Send `Authorization: Bearer <org token>` together with `TM-On-Behalf-Of: <user_id>`.
- **Stamping.** Order and transfer create calls return `payloads[{digest,payload}]`. Sign each with P-256 and send the result as base64url JSON `{publicKey, signature, scheme:"SIGNATURE_SCHEME_TK_API_P256"}` to `/execute`, with `auth_type:"api_key"`. Implemented in `app/server/tm/stamp.ts`.

## Endpoints
[W] marks endpoints already wrapped in `app/server/tm/gateway.ts`.

**Users**
- `POST .../organizations/{org}/users` [W]
- `GET .../users`
- `GET .../users/{id}`
- `GET /account/me/trading`

**Balances**
- `GET /balances` [W]
- `GET /balances/unified`
- `GET /portfolio` [W]
- `GET /positions` (perps)

**Assets**
- `GET /assets` [W]. Filters: `venue`, `asset_class` (`crypto`, `stock`, or `crypto,stock`), `product_type`.
- `GET /assets/{chain}/{address}`
- `GET /assets/availability`
- `GET /assets/restrictions`

**Market data (public)**
- `/v1/defi/market/prices`
- `/prices/history` [W]
- `/history/point`
- `/history/batch`
- `/candles`
- `/assets/candles`
- `/indicators`
- `/range`
- trending and surging endpoints
- `/v1/cefi/market/prices/*`
- SSE `GET /v1/defi/market/stream/bbo`
- WebSocket `/v1/defi/market`, with channels candles, trending and surging

**Quotes**
- `POST /quotes`. Not used in the TS app, which uses the create-order response instead.

**Orders**
- `POST /orders` [W]: market only today
- `POST /orders/{id}/execute` [W]
- `GET /orders/{id}` [W]
- `GET /orders`
- `GET /orders/{id}/status`
- `PATCH /orders/{id}` (limit orders)
- `POST /orders/{id}/cancel`, then `/cancel/execute`
- `POST /orders/all/cancel`

Order statuses: initialized, pending, active, complete, failed, cancel_pending, canceled.

**Transfers**
- `POST /transfers` [W]
- `/transfers/{id}/execute` [W]
- `GET /transfers/{id}` [W]
- `GET /transfers`
- Ramps [W]: `POST /ramps`, `GET /ramps`, `GET /ramps/{id}`, `POST /ramps/{id}/prepare`, `POST /ramps/{id}/execute` (fiat in via PayPal, Apple Pay, Google Pay or Coinbase; out via PayPal or Coinbase). No chain parameter. See `backend-api.md` "Ramps".

**Transactions**
- `GET /transactions` [W]: limit=50, no cursor used yet
- SSE `GET /v1/events` (account events) [W] as `streamEvents`: org token only (`TM-On-Behalf-Of` is refused). On 2026-11-27 it answered 404 on prod for this org, so the app falls back to polling. See `backend-api.md` "Live account events".

## Tokenised stocks
Stock listings appear only when you request `asset_class=stock`. That returned 2,078 listings on 2026-11-26:

| Issuer | Chain | Count | Symbols |
|---|---|---|---|
| xStocks | solana | 1,512 | `…X` (AAPLX, SPYX, TSLAX) |
| Ondo | solana | 452 | `…ON` (AAPLON, NVDAON) |
| Robinhood | robinhood chain | 87 | bare tickers |
| Robinhood | cefi | 2 | |
| Coinbase | base | 13 | `…C` (AAPLC, TSLAC) |
| Coinbase | cefi | 12 | `AAPLC-USDC` and similar |

The listings include ETFs (SPY, QQQ, GLD, IBIT…).

- **Order types.** Almost every listing is market-only. The 14 cefi listings also allow limit orders.
- **Restrictions.** Stocks are blocked in restricted jurisdictions, and a location that can't be determined counts as restricted. Check `GET /assets/restrictions`. A blocked order fails with 403 `country_restricted`.
- **Market hours.** The docs say nothing about them, so treat any quote failure as "market unavailable".

## Orders, errors, limits
- Market buys are sized in quote units and sells in base units. The minimum is 1.00 of the quote asset.
- Errors to expect:
  - 201 with an empty `order_id` means the order is unfunded.
  - 422 `quote_stale`
  - 403 `country_restricted`
  - 409 `already_submitted`
- A Solana payload expires about 60 s after it is created. Re-prepare any quote older than 20 s.
- The `fee` field includes all fees. In the fixtures it comes to about 0.04%. There is no published fee schedule.

Rate limits:
- org: 2,000/min
- per on-behalf-of user: 100/min
- orders: 100/s and 1,200/min
- quotes: 1,200/min, or 120/min per IP without a token
- money movement: 200/min and 3,000/day
- token exchange: 30/min per IP

A rate-limited call returns 429.
