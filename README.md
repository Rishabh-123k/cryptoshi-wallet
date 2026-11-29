# cryptoshi

**Any stock, any hour, from your own wallet. Know the odds before you buy.**

cryptoshi is a trading wallet for crypto and about 2,000 tokenised US stocks, built on the [True Markets Gateway API](https://truemarkets.co). Each trade shows what prediction markets (Polymarket, Kalshi) imply about the price before you confirm. It's our entry to True Markets' *Call for Builders* hackathon.

| | |
|---|---|
| **Live demo** | **https://cryptoshi.fly.dev**. The reviewer login is shown on the sign-in page. Dry run: quotes are real and orders are simulated. |
| Live mainnet trade | A $5 ETH buy on Base, made from the local live app: [`0xf3cb507e…ea532908`](https://basescan.org/tx/0xf3cb507eebd467d224ea2b05c9ff799e4edc63704d03934182da7819ea532908) (block 63,959,981) |
| Demo video | **[https://youtu.be/O6MjFIwc6C4](https://youtu.be/O6MjFIwc6C4)** (4 min, no voiceover: slides, then the live trade) |
| Judge guide | **[idt/app/README.md](idt/app/README.md)**: what's new versus the Tensho example, every Gateway endpoint mapped to a feature, how to verify, safety |

<p>
  <img src="docs/screenshots/markets.png" alt="Markets: every stock with its price, 24h change and prediction-market odds" width="64%">
  <img src="docs/screenshots/mobile-asset.png" alt="Asset page on a phone" width="22%">
</p>
<img src="docs/screenshots/asset-odds.png" alt="Asset page: price candles and the 'What the market thinks' odds card" width="87%">

## What it does

- **A wallet first.** Sign up with an email and get a Solana and an EVM wallet with no seed phrase. The home page shows balance, cash vs invested, holdings, P&L and activity. Cash counts every dollar stablecoin (USDC, PYUSD, USDT, USDG).
- **Trade anything, any hour.** Crypto and tokenised stocks from xStocks, Ondo, Coinbase and Robinhood, 24/7, including when the NYSE is closed. Every row has Buy/Sell buttons that open a quick-trade drawer, so there's no page hop. The app also picks the best-priced listing on a chain where you actually hold cash.
- **Know the odds.** The order ticket shows the chance the asset finishes above today's price, the likely range, the chance of a ±X% move and the odds of beating your break-even. Markets rows carry an "odds" chip, and asset pages have a *What the market thinks* card. Odds come from Polymarket and Kalshi ladders where they exist, otherwise from a volatility model, and each source is labelled.
- **Jars.** Wise-style pots for setting cash aside toward a goal. The trade ticket warns before a buy dips into jar money.
- **Money in and out.** Top up with PayPal, Apple Pay, Google Pay or Coinbase, and cash out to PayPal or Coinbase, through True Markets ramps. Send to any address, with an address book.
- **Predictions tab.** Full implied-probability distributions, YES/NO "views" placed as real orders, and a journal that scores them against True Markets spot.
- **Works on phones.** Responsive layout with a bottom tab bar, and installable as a PWA. There are two themes: the default terminal look and a True Markets-inspired one, set in Settings → Appearance.

## How it's built

```
browser (React 19 · Vite · Tailwind v4 · TanStack Query, PWA)
   │  /api/*  cookie session · SSE prices
   ▼
Node server (Hono)  ── org token + TM-On-Behalf-Of ──▶  True Markets Gateway (users, assets, quotes,
   │  signs only payloads True Markets returned                 orders, transfers, ramps, portfolio, market data)
   ▼
Python engine (FastAPI)  ──▶  Polymarket · Kalshi · True Markets market data  →  implied distributions
   │
   ▼
Supabase Postgres (customers, jars, journal), with JSON / SQLite fallbacks for local dev
```

| Path | What's there |
|---|---|
| [`idt/app`](idt/app) | Web app and Node API server (forked from True Markets' Tensho example; see the disclosure in its README) |
| [`idt/idt`](idt/idt) | Prediction-market engine: ladders → distributions, the stock vol model, the journal |
| [`idt/docs`](idt/docs) | API contract, design spec, product direction |
| [`docs/security.md`](docs/security.md) | Threat model, controls (mapped to OWASP ASVS) and known gaps |
| [`DEPLOY.md`](DEPLOY.md), `fly.toml`, `Dockerfile` | One-machine Fly.io deployment with Supabase |
| [`CHANGELOG.md`](CHANGELOG.md) | Every change, with the files touched and test results |

## Run it locally

Requirements: Node 22+, Python 3.13, and a True Markets organization API key.

```sh
cd idt && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cd app && npm install && cp .env.example .env      # DRY_RUN=true by default
# put the org API key JSON in idt/app/.secrets/ and point TM_API_KEY_PATH at it
npm run dev                                         # web http://localhost:5173 · API :4747 · engine :8787
```

Tests: `npm test` (vitest), `npm run typecheck` and `cd .. && .venv/bin/pytest`. Gateway calls are mocked in tests. To enable the shared secret-scanning hook, run `git config core.hooksPath .githooks`.

## Safety and security

- **Dry run by default.** Only the literal `DRY_RUN=false` turns live execution on. The public demo refuses to boot live.
- **Order guards.** Per-order and total caps cover trades, sends and cash-outs. Each one needs a server-issued confirm token, which expires after 60 s, and live executes run one at a time.
- **Isolated demo.** The public demo runs on its own wallet signer key and its own database, and it refuses to start with the live key.
- **Sign-in protection.** Passwords are hashed with scrypt, and sign-in, sign-up and password reset are rate-limited. Session ids rotate on login, and cookies are `HttpOnly`/`Secure`/`SameSite=Lax`.
- **Browser hardening.** Writes from other origins are rejected (CSRF), and responses carry a CSP, HSTS and frame-deny.
- **Secret scanning.** Secrets are scanned in a pre-commit hook and in CI (gitleaks).

The details, and what's not covered yet (two-factor sign-in, for example), are in [docs/security.md](docs/security.md).

## Credits

Built on the [True Markets](https://truemarkets.co) Gateway API and forked from its Tensho wallet example. Prediction-market data comes from [Polymarket](https://polymarket.com) and [Kalshi](https://kalshi.com).
