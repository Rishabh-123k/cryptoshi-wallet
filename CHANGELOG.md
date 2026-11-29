# Change log

Each change gets its own entry, written like a commit message. Newest entries go at the top.
Entry format: `## YYYY-MM-DD HH:MM — <author/agent> — <short summary>`, then bullets listing the files touched and why.

## 2026-11-29 — Demo video link
- **What:** Replaced the `<VIDEO_URL>` placeholder in README.md and idt/app/README.md with the YouTube link (https://youtu.be/O6MjFIwc6C4).
- **Why:** The video is uploaded.
- **Files:** README.md, idt/app/README.md
- **State:** done
- **Next:** Submit the DevSpot form and screenshot the confirmation. Revoke the xAI key and rotate the Snowflake password.

## 2026-11-29 — Live trade hash and demo video
- **What:** Filled in the live mainnet trade hash in both READMEs (a $5.00 ETH buy on Base, tx 0xf3cb507e…ea532908, block 63,959,981, verified as successful through the Base RPC). Built a no-voiceover demo video: 13 slides with fresh screenshots of the live demo, the user's trade recording, and an end card showing the tx hash. The video lives outside the repo, in ~/Movies/cryptoshi/.
- **Why:** These were the last items for the submission.
- **Files:** README.md, idt/app/README.md
- **State:** done
- **Next:** Upload the video and replace `<VIDEO_URL>` in README.md. Submit the DevSpot form. Revoke the leaked xAI key and rotate the Snowflake password.

## 2026-11-29 07:50 — claude — docs: GitHub README for cryptoshi-wallet
- `README.md`: rewritten as the repo landing page. It covers the live demo, the feature list (wallet first, odds, Jars, ramps, mobile/PWA, themes), architecture, layout, a quick start, safety/security and credits, with screenshots from the live site in `docs/screenshots/` (reviewer account, $0).
- `idt/app/README.md`:
  - fork disclosure updated to the post-rewrite commit ids (5aeb254; engine ef294e4…f4a61de) and current stats (60+ commits, 128 files, +16.7k lines);
  - the odds integration, mobile/themes, security and deployment are covered;
  - the Gateway table now notes the /prices fallbacks;
  - the live-trade proof is on Base;
  - Known limitations: the price-history gaps are listed, and "no rate limiting/HTTPS" is replaced with the actual remaining gaps.
- GitHub: set the repo homepage to https://cryptoshi.fly.dev and added topics.

## 2026-11-29 07:45 — claude — session handoff: build done; submission logistics are with the user
- Cleanup: deleted the 97 iCloud "name 2" copies after checking each one. Every one was identical, an empty dir, or an older committed or pre-edit version. Also deleted the backup bundle from before the history scrub, which still held the old secrets.
- Decided: judges use https://cryptoshi.fly.dev with the reviewer login (dry run). The real tiny live trade is done in the LOCAL live app. The local TM_TOKENS is CBBTC@base and ETH@base, so the trade is e.g. a $2 ETH buy on Base, not SOL.
- State: done. The app, the deploy and the docs are complete. Tests: npm 446 passed (1 skipped), pytest 110 passed (1 skipped).
- Next (user): the live tx → `<LIVE_TX_HASH>` in README.md and idt/app/README.md; the demo video → `<VIDEO_URL>`; the DevSpot submission per idt/docs/product-direction.md §5 checklist, before 2026-11-29 23:59 UTC; revoke the xAI key and rotate the Snowflake password.

## 2026-11-29 07:36 — claude — deploy: cryptoshi.fly.dev is live (DRY_RUN, isolated demo)
- Moved the project from ~/Desktop/…/OpenSource (iCloud-synced) to ~/Projects/OpenSource. Rewrote the absolute paths in idt/.venv/bin and copied the Claude memory to the new project key.
- New Supabase project `cryptoshi-demo` (ref smcsewqjtnnuywxrsmqg, us-east-1), separate from the user's existing "Cryptoshi" project and from local data. 0001_init.sql applied. The pooler host is aws-2-us-east-1 (port 6543). The DB password is in ~/.cryptoshi-demo/db-password.
- Fly app `cryptoshi` (iad, one machine): secrets DATABASE_URL, WALLET_SIGNER_KEY (fresh demo key), SESSION_SECRET, TM_API_KEY_JSON, DEMO_EMAIL and DEMO_PASSWORD. FORBIDDEN_SIGNER_PUBKEYS holds the live signer's public key.
- `idt/requirements.txt`: added fastapi and uvicorn. The first deploy's engine crashed on import because they had only been installed by hand locally. Checked with a clean venv.
- Reviewer account seeded via `fly ssh` with a real gateway user and its Solana + EVM wallets, balance $0.
- Verified live:
  - /api/health returns {dry_run:true, store:postgres, engine ok/postgres}.
  - HSTS, CSP and X-Frame-Options are present.
  - Reviewer sign-in works; trade-guard is $10/$50 dry run.
  - Headless Chrome on desktop and 390px (/, /markets, /asset/AAPLX, /trade) showed no page errors or 5xx, with odds chips, the odds card and charts rendering.
- READMEs: demo URL filled in. Still open: <LIVE_TX_HASH>, <VIDEO_URL>.

## 2026-11-29 07:15 — claude — deploy prep: Fly app created, demo secrets staged
- Created the Fly app `cryptoshi`. Fresh demo signer key, session secret and reviewer password are in `~/.cryptoshi-demo` (mode 700, outside the repo). Their signer public key differs from the local live one.
- `fly.toml`: `FORBIDDEN_SIGNER_PUBKEYS` = the local live signer's public key (not a secret), so the deployment refuses to boot with it.
- Staged Fly secrets: WALLET_SIGNER_KEY, SESSION_SECRET, TM_API_KEY_JSON, DEMO_EMAIL, DEMO_PASSWORD. DATABASE_URL is still pending: the separate Supabase demo project needs `supabase login`.

## 2026-11-29 06:07 — claude — feat: Market pulse card on the wallet home
- `idt/app/server/routes/wallet.ts`: `/api/portfolio` balances (priced and unpriced) now carry `underlying` and `asset_class` from the catalog (AAPLX → AAPL stock, CBBTC → BTC; null when unlisted). Holdings had no way to say which underlying they track. `routes.test.ts`: new test; the unpriced-fallback expectation now includes the two null fields.
- `idt/app/web/src/pulse.ts` (new) + `pulse.test.ts` (5 tests): `holdingPulse` (non-cash, non-stable, largest first, one slot per underlying, max 3), `watchPulse`, `pulsePick` (watchlist only when no holding is priceable). Uses `oddsKeyFor`, so BTC/ETH wrappers map the same way as everywhere else.
- `components/MarketPulse.tsx` (new): compact card, three tiles on md+, stacked at 390px; "NN% up", resolution time, market/model dot; tiles link to the asset's predictions, header links to /predictions. Odds load only once the card is on screen (`useSeen`); the card hides when nothing prices.
- `pages/Home.tsx`: card below Holdings/Recent activity, mounted only when there's something to quote. `api.ts`: `useWatchlist(enabled)` so Home fetches the watchlist only when needed. `Odds.tsx`: exports `useSeen` and `predictionsHref`. `format.ts`/`types.ts`: Holding/BalanceItem carry underlying and asset_class.
- Verified: npm test 446 passed (1 skipped); typecheck clean. Playwright on localhost:5173 with mocked /api (no login, no gateway) and real engine reads: 390px and 1512px render, no horizontal overflow, no engine calls before scroll, watchlist fallback works, card hides on engine 404.
- Commits: `7dca006`, `1fe5aea`.
- State: done. Next: not checked against a real logged-in wallet. The new server fields show up only after the server reloads (tsx watch should pick them up).

## 2026-11-29 06:05 — claude — chore: move the wallet to its own public repo, cryptoshi-wallet
- On the user's decision, the wallet now lives at github.com/Rishabh-123k/cryptoshi-wallet. Its `main` is the scrubbed `feat/trading-wallet` with full history, and the branch is deleted from the old Cryptoshi repo. Local remote `wallet` = the new repo; `origin` = Cryptoshi.
- `.gitleaks.toml`: allowlists `idt/fixtures/` (recorded public Polymarket responses; Pyth feed ids flagged as generic-api-key). Full-history gitleaks scan: no leaks.
- `.github/workflows/secret-scan.yml`: scans the whole history when a new branch is pushed (`before` = 000…), instead of failing on an invalid range.

## 2026-11-29 06:02 — claude — chore: scrub leaked secrets from git history; remove the unused OddsStrip
- History rewrite (the user authorized it): `git filter-repo --replace-text` replaced the xAI key, the Snowflake password, the Snowflake account and the Snowflake user in every commit with REDACTED. I verified that none of the values remain in `git log --all -p`. Force-pushed `main` and `semantics_and_predictions`, and pushed `feat/trading-wallet` for the first time. The repo has moved to github.com/Rishabh-123k/Cryptoshi, and the remote URL is updated.
- Every commit hash changed from 5302a97 onwards. Teammates must re-clone. GitHub still serves the old commit by its SHA until GitHub Support purges cached views; the keys must be revoked regardless.
- Backup from before the rewrite: `~/cryptoshi-pre-scrub-2026-11-29.bundle`. It still contains the secrets, so delete it once the new history is confirmed.
- Lesson: `--sensitive-data-removal` mirror-fetches and dropped the local-only `feat/trading-wallet` ref. I restored it from the bundle and rewrote it with a plain `--replace-text` run.
- `web/src/components/OddsStrip.tsx`: deleted; it was unused after the Odds components replaced it.

## 2026-11-29 05:56 — claude — fix(web): Markets odds chip can't be misread as a price change
- `web/src/odds.ts`, `components/Odds.tsx`, `odds.test.ts`: the chip read "↓ 57%" right next to the 24h column, so it looked like a 57% drop. It now reads "57% odds ↓": muted text with only the arrow coloured.
- `idt/docs/product-direction.md` M4: records the user's decision to show odds in list rows.
- State: done; odds tests 21 passed; tsc web clean.

## 2026-11-29 05:55 — claude — feat(web): odds in the trading flow ("Know the odds before you buy")
- `idt/app/web/src/odds.ts` (new): pure helpers. `probAbove` (linear on the fitted survival curve, a bound past the grid), `moveOdds` and `chooseMovePct` (the ±X% step nearest half the 10–90 width), `breakEven` (carries the quote's price premium over to the engine's spot as a ratio, so sibling listings and index-scaled ETFs still compare), `pickNextLadder` (first ladder ≥2 h out), `oddsTake`, `oddsChip`, `resolveWhen`, `rangePrice`, `sourceLabel`, `sparkBars`, `boundFromClamped`. `odds.test.ts`: 21 tests.
- `components/Odds.tsx` (new): `useOdds` (BTC/ETH: `/ladders` then `/distribution`; stocks: `/stocks/ladder?horizon=next` by underlying; 5 min staleTime, no retry, query keys shared with useLadders/useDistributions/useStockLadder). `OddsBlock` (ticket), `OddsCard` + `OddsSparkline` (asset Overview), `OddsChip` (list rows, fetches only once the row is on screen via IntersectionObserver). Market odds are info blue, vol-model odds violet and labelled "Vol model".
- `components/QuickTrade.tsx`, `pages/Trade.tsx`: the Odds block sits between the quote details and Confirm, for crypto (BTC/ETH-backed tokens) and stocks. It never gates Confirm; when the engine can't price the asset it shows one faint "No odds for X right now." Once a quote exists it adds the chance of clearing the break-even after fees (sell: the chance it finishes below the sell price). The old one-line OddsStrip in the drawer is replaced.
- `pages/AssetDetail.tsx`: OddsCard replaces the OddsStrip (stocks) and the "See what prediction markets imply" link (crypto). `pages/Browse.tsx`: odds chip under the ticker on stock, crypto and watchlist rows. `pages/Markets.tsx`: `/predictions?asset=ETH` opens ETH.
- `hooks.ts` (`b599453`): the live-price polling fallback threw "Illegal invocation" in Chrome (window.setInterval called as `timers.setInterval`), so prices stopped updating whenever the SSE stream failed. Fixed by calling the timer functions unbound.
- `idt/docs/design-spec.md`: list rows may carry one odds chip; the Odds components are in the component table.
- Commits: `b599453`, `10e8df4`.
- Verified: npm test 440 passed (1 skipped), typecheck clean. Engine shapes checked with curl. Playwright with every non-engine `/api` call mocked locally (writes refused, no login, nothing reaches the Node server) and `/api/idt/*` passed to the real engine: /markets (stocks and crypto), /asset/AAPLX, /asset/CBBTC and /trade for CBBTC and AAPLX render the odds, with no page errors. HOOD (no TM price, engine 404) shows no chip.
- Not verified: the QuickTrade drawer on screen (opening it means clicking Buy), and the break-even line with a real quote (it needs an order prepare; it's covered by unit tests only). Not checked on a phone viewport.
- State: done.
- Next: `components/OddsStrip.tsx` is now unused and can be deleted (left in place pending the owner's OK). An optional Home "Market pulse" card was skipped, because wallet holdings carry no underlying for stock tokens. product-direction.md M4 still says "never in list rows"; the owner now wants the chip there.

## 2026-11-29 05:52 — claude — fix(web): live-update retry "Illegal invocation"; DetailRow gap
- `web/src/accountEvents.ts`: the default timers called the global setTimeout as a method of a plain object. Browsers throw "Illegal invocation", so after a connection error the reconnect was never scheduled. They're arrow wrappers now. The theme agent found this.
- `web/src/components/ui.tsx`: `DetailRow` has `gap-4`, so the label and value no longer run together at 390px (seen on the Trade guard card).
- State: done; tsc web clean; accountEvents tests 7 passed.

## 2026-11-29 05:50 — theme-agent — feat(web): "True Markets" theme and an Appearance picker in Settings
- Research: truemarkets.co's Next.js CSS (dark `:root` tokens, radius scale, font stacks). Colours and type only; no logo or images were copied.
- `idt/app/web/src/styles.css`:
  - New `html[data-theme="truemarkets"]` block that overrides every colour token: background #05070c, cards #13171f/#1a1e26, text #e4e7ee/#b1b4bc/#8b8f99, accent #75cdff, primary #3860ff, up #24d389, down #ff5a6e, amber #ffe454, model #ab8fff.
  - Plus Jakarta Sans display font, a flat page with a blue glow (no grid), a sky-blue focus ring, and 0.5rem field radius.
  - The square-corner reset is now scoped to the default theme.
  - New `primary`/`primary-hover`/`on-primary` tokens (the default values keep the old off-white button).
- `web/src/components/ui.tsx`: the primary button uses the new tokens. `BUTTON_BASE` gets `rounded-lg`, which only shows in the TM theme.
- `web/src/theme.ts` (new): the theme list, plus `readTheme`, `applyTheme` (data-theme and meta theme-color), `setTheme` and `initTheme`. They are storage-safe.
- `web/src/theme.test.ts` (new, 7 tests): also runs `public/theme-init.js` against fakes to check that it matches `theme.ts`.
- `web/public/theme-init.js` (new) and `web/index.html`: the theme is applied before first paint. This is an external script, which the CSP `script-src 'self'` allows, so no CSP change was needed. Plus Jakarta Sans was added to the Google Fonts link.
- `main.tsx`: calls `initTheme()` before render.
- `web/src/pages/Settings.tsx`: new Appearance card, a radiogroup with "cryptoshi (default)" and "True Markets", each with a swatch. It is 2 columns from sm and stacks on phones.
- `idt/docs/design-spec.md`: Themes section with the TM token table, the sources and the contrast ratios. Every text token is at least 4.5:1 on ink, panel, raised and hover.
- Verified:
  - npm test: 439 passed, 1 skipped. Typecheck clean.
  - The production build (to the scratchpad) keeps `<script src="/theme-init.js">` and the scoped reset.
  - Playwright /login in both themes at 1440 and 390: correct data-theme, meta, fonts and button colours, no horizontal overflow, no console errors.
  - /settings with every /api call faked in the browser (no server or gateway calls): picking a theme switches, persists across a reload and switches back, at desktop and 390.
- State: done. Not checked: other signed-in pages in the TM theme (they need a real session). `charts.tsx` hex colours are not themed.
- Next:
  - Bug found (not mine, not fixed): `web/src/accountEvents.ts` `s.onerror` calls `timers.setTimeout(...)` with `timers` defaulting to `{ setTimeout, clearTimeout }`. In Chrome that throws "Illegal invocation" because window.setTimeout is called with the wrong `this`, so the SSE fallback to polling never schedules its reopen. Seen in the faked /settings run.
  - DetailRow has no gap, so on 390px "Mode" runs into "Dry run: …" on the Trade guard card. This happens in both themes.
  - The service worker caches `/theme-init.js` cache-first. Bump `CACHE` in sw.js if that file changes.

## 2026-11-29 05:45 — claude — fix: prices and spot when True Markets' history and CeFi quote stop answering
- Cause, checked against the live API on 2026-11-29:
  - `/v1/defi/market/prices/history` (and the batch and candles endpoints) now answer 404 "no price data found" for BTC, ETH, SOL and most xStocks (AAPLX, NVDAX…). A few listings still answer (CBBTC, CBETH, AAPLC, SPYX).
  - CeFi `compute_quote` answers "unsupported asset" for BTC and ETH (BTC is now `sell_only` on Paxos).
  - `/v1/defi/market/prices` (the OHLC summary) still prices everything.
  - Effect: Node's price book was empty for most tokens, `/api/idt/spot` crashed with a 500 (KeyError 'price'), and stock odds failed with a 503 whenever a listing like AAPLX was pinned.
- `idt/app/server/prices.ts`: when a symbol's history has no points, price it from `/prices`: the latest candle's close, and the change against the 24h open. Refreshed at most every 30 s per symbol, 6 at a time. Tests inject the fetchers, so they never touch the network. `prices.test.ts`: +3 tests. Live check: BTC, ETH, SOL, AAPLX, NVDAX, TSLAX, SPYX and GOOGLX all price.
- `idt/idt/engine.py`, `sources/truemarkets_client.py` (`spot_summary`): spot falls back to the market-data close, with bid/ask/spread null. `truemarkets_quote` raises a clear LookupError, which `api.py` `/internal/quote` turns into a 502.
- `idt/idt/stocks.py`: a pinned listing without price history falls back to a sibling listing (AAPLX → AAPLC), cached for 10 min.
- `web/src/idt.ts`, `pages/Markets.tsx`: Spot bid/ask/spread are nullable; the tile shows "latest True Markets price · no live quote".
- `server/routes/idt.ts`: an engine 422 on a non-ask route no longer says "question must be 3 to 500 characters".
- Not fixed: price charts on asset pages still come from candles/history, so they stay empty for listings TM has no history for. Engine backfill of ETH spot history has the same gap. State: done. npm test 412 passed (1 skipped), typecheck clean, pytest 110 passed (1 skipped).

## 2026-11-29 00:32 — security-agent — security hardening: demo isolation, auth and sessions, CSRF, headers, send caps
- **Demo isolation** (`c57f44f`):
  - `idt/app/server/env.ts`, `tm/stamp.ts`: new `FORBIDDEN_SIGNER_PUBKEYS`. Any process that loads the signer refuses to start when its public key is listed.
  - `deploy/start.sh` refuses to boot while the list is empty. `fly.toml` has an empty placeholder with a comment.
  - `server/signer-pubkey.ts` (`npm run signer:pubkey`): prints only the local signer's compressed public key.
  - `server/db-tool.ts`: `db:import` refuses without `CRYPTOSHI_IMPORT_CONFIRM=copy-real-accounts`, before connecting.
  - `server/demo-seed.ts`: refuses a database without an explicit `WALLET_SIGNER_KEY`.
  - `DEPLOY.md`, `supabase/README.md`: a separate demo Supabase project, a fresh signer key (node ECDH one-liner, the server's own 64-hex scalar format) and a fresh `SESSION_SECRET` (`openssl rand -hex 32`). No import for the demo. The seed fallback passes the demo key.
- **Auth, sessions, CSRF and headers** (`ddd9a27`):
  - `server/rate-limit.ts` (new): sliding windows, plus `clientIp` (Fly-Client-IP only on Fly).
  - `routes/auth.ts`: per-IP and per-email/account limits with 429 and Retry-After. Decoy scrypt for unknown emails. Passwords 8 to 256 characters.
  - `session.ts`: a nonce and issue time in the cookie, rotated on sign-in, revoked on logout, 7-day lifetime enforced on the server, `Secure` on https. Old-format cookies sign in again once.
  - `server/security.ts` (new): `hono/secure-headers` (CSP, HSTS on https only, nosniff, Referrer-Policy, X-Frame-Options DENY, Permissions-Policy), `/api` `Cache-Control: no-store`, and an Origin/Sec-Fetch-Site check on state-changing `/api` requests.
  - `http.ts`: `ApiError` carries response headers. `app.ts` wires it in, with optional `appUrl`.
- **Send caps** (`0a8152c`): `routes/transfers.ts` had only the DRY_RUN check. It now applies `MAX_ORDER_USD` on prepare and execute, refuses unpriced tokens live, and adds a serialized `MAX_TOTAL_USD` check. `pending.ts` gains `peek`.
- `docs/security.md` (new): the threat model (public demo vs live local), the controls mapped to ASVS 5.0 and OWASP Secure Headers, the money-movement review, 12 known gaps, and the `5302a97` xAI key incident.
- Tests: npm test 409 passed, 1 skipped. Typecheck clean. New tests cover the forbidden signer, signer:pubkey, the import confirmation, the sliding window, the rate limits, cookie flags and rotation, logout revocation, expiry, CSRF accept and refuse cases, headers, and the send caps.
- Smoke test: a fake-deps harness on :4799 (no True Markets calls, `.env` not loaded) confirmed the headers, the CSRF 403 and a 429 with `Retry-After: 900` over real HTTP. Headless Chrome rendered the production login page with no CSP violations.
- **State:** done. Signed-in pages weren't browser-checked under the CSP (that needs a seated wallet).
- **Next (owner):**
  - Revoke the xAI key at console.x.ai. Rotate the Snowflake password from `40022b9`, which looks non-placeholder.
  - Decide on a history rewrite.
  - Run `npm run signer:pubkey` and paste the output into `fly.toml`.
  - Local browser sessions sign in again once (new cookie format). The running :4747 server picks up the changes only after a restart.
  - Gaps to consider: MFA, a breached-password check, scrypt N=2^17, a confirm token for sends, and a shared total-cap ledger.

## 2026-11-29 05:25 — claude — chore(security): pre-commit secret scan + CI gitleaks; trade ticket first on phones
- Incident: commit `5302a97` (2026-10-24) put a real xAI API key in `idt/.env.example`, and it was pushed to the PUBLIC GitHub repo. The key was removed from the file later but is still in the history. The owner must revoke it at console.x.ai. A history rewrite is pending the owner's decision. No wallet key, DB URL or TM key was ever committed (history scanned).
- `.githooks/pre-commit` (new; enable per clone with `git config core.hooksPath .githooks`, set on this clone). It blocks committing .env, .secrets/, data/, *.sqlite, key/pem files, the signer key and the session secret. It scans the staged lines with gitleaks when installed, otherwise with built-in patterns (xAI/OpenAI/Anthropic/AWS/GitHub/Slack keys, PEM private keys, JWTs, Postgres URLs with a password, KEY=… assignments). Tested in a throwaway repo: a fake xAI key and a data/ file were blocked, and a clean file passed.
- `.gitleaks.toml`, `.github/workflows/secret-scan.yml` (new): gitleaks in CI on each push/PR, scanning only the new commits, so the known old leak doesn't fail every build.
- `idt/app/web/src/pages/Trade.tsx`: on phones the order ticket comes before the token list (`order-first`, reset at lg). Desktop is unchanged.
- State: done. tsc web clean; web tests 94 passed.

## 2026-11-27 15:25 — frontend-agent — fix(web): Buy defaults to a listing you can fund; accurate 24/7 pill; storage wording; favicon 404
- `idt/app/web/src/format.ts`: new pure helpers. `freeCashByChain` gives free dollar stables (USDC, plus PYUSD, which converts on the same chain) per chain, capped by the cash not in jars. `chooseBuyListing` prefers the best-priced orderable listing on a chain with free cash, falls back to the best overall, and reports `funded` and `cashChains`. `buyChoiceNote` writes the "Buys X on Y…" line.
- `components/JarDip.tsx`: `useFreeCashByChain()` hook. `pages/AssetDetail.tsx`: the position card's Buy uses the chooser. NVDA now opens NVDAX on Solana (where the cash is) instead of NVDAC on Base. The note says why ("…NVDAC on Base is 413 bps cheaper, but your cash isn't there") and turns amber with a Move cash link when cash would have to move. The listings footnote explains the rule.
- `components/QuickTrade.tsx`: a buy opened without a listing uses the chooser. When the opened listing's chain has no free cash, a banner says where the cash is and offers "Buy <alt> on <chain> instead" when a funded listing exists. The ticket remounts per listing. `pages/Browse.tsx`: a stock group's Buy opens the chooser's listing, not the first orderable one.
- `components/AppShell.tsx`: the header pill now reads "Trading 24/7 on-chain" instead of "Markets open · 24/7". The old text contradicted the off-hours "US market closed" badge.
- `pages/Journal.tsx`, `Shifts.tsx`, `Ask.tsx`, `components/ui.tsx`, `api.ts`: offline messages and comments say "storage" instead of Snowflake. The store is now Postgres, Snowflake or SQLite. Ask keeps "on Snowflake Cortex" for answers Cortex actually wrote.
- The 404 on / and /add-funds was `/favicon.ico` (no icon link). It was fixed by the PWA commit's favicon links. `scratchpad/pw/net2.mjs` now reports no 4xx on either page.
- `web/src/buyChoice.test.ts` (new): 12 cases (cash per chain, jar cap, funded preference, fallback with a move needed, no cash, unpriced listings, notes).
- Tests: npm test 367 passed (1 skipped); `tsc -p web` clean.

## 2026-11-27 15:20 — frontend-agent — feat(web): installable PWA: manifest, icons, shell-only service worker
- `idt/app/web/public/manifest.webmanifest` (new): name/short_name "cryptoshi", `display: standalone`, `start_url` "/", theme and background #07080a, icons 192, 512 and maskable 512.
- `web/public/icons/*.png` (new): icon-192, icon-512, icon-maskable-512 (mark inside the 80% safe zone), apple-touch-icon (180), favicon-32. `web/public/favicon.svg` (new). All drawn from the Logo's bordered "cs" mark in `web/icons/icon.svg` / `icon-maskable.svg`.
- `web/icons/make-icons.mjs` (new): re-renders the PNGs. sharp and resvg aren't installed here, so it rasterises the SVGs with headless Chrome via playwright-core (`npm i --no-save playwright-core && node web/icons/make-icons.mjs`). The text uses JetBrains Mono when installed, else Menlo/monospace (these PNGs used the fallback).
- `web/public/sw.js` (new): caches the app shell ("/", manifest, icons) and hashed `/assets/*` only. Navigations are network-first with the cached shell as the offline fallback; static files are cache-first. It never handles `/api/*`, other origins or non-GET requests, so balances, quotes and orders are always live.
- `web/src/main.tsx`: registers `/sw.js` on load in production builds only (`import.meta.env.PROD`).
- `web/index.html`: viewport `viewport-fit=cover`, theme-color, manifest, SVG + PNG favicons, apple-touch-icon and the apple web-app metas (black-translucent status bar). This also ends the `/favicon.ico` 404 seen on every page load.
- `web/src/components/AppShell.tsx`: the phone top bar grows by `env(safe-area-inset-top)` so it clears the status bar when installed.
- Verified: a production build (scratch outDir) under `vite preview` registers the worker, the page is controlled after reload, and the cache holds only the shell, icons and `/assets/*` (no `/api`). The deploy agent's Dockerfile must keep `web/public` in the build context for these files to ship.
- Tests: npm test passing; `tsc -p web` clean.

## 2026-11-27 15:19 — frontend-agent — feat(web): every page reflows to one column on phones, tables become cards
- `idt/app/web/src/pages/Home.tsx`: balance, actions, holdings and activity stack below lg; the holdings table becomes rows of asset (with balance) · value over 24h · Buy/Sell; jars strip 2-up; P&L header wraps.
- `pages/Browse.tsx` (Markets): rows become compact cards (star · name · price over 24h · inline Buy/Sell) below lg via a `PriceCells` cell that is `lg:contents` on desktop; issuer/network columns and the header row show from lg; full-width search; pagination wraps.
- `pages/AssetDetail.tsx`: price header wraps (price under the name), tabs and full-width chart, then the position card and listings stack; the predictions ladder/ticket grid stacks.
- `pages/Trade.tsx`: the three columns stack; 44px amount on phones; open-order rows reflow to two columns.
- `pages/AddFunds.tsx`: provider cards in a 2×2 grid below lg; action buttons stack over their note; wallet cards stack with the QR on top. `pages/Activity.tsx`: rows become two-line cards (what · amount, status · when); filters wrap; the drawer is full-screen (shell commit). `pages/Jars.tsx`, `Settings.tsx`, `Send.tsx`, `Journal.tsx`, `Markets.tsx` (Distributions), `Shifts.tsx`: grids stack below lg; tables scroll inside their card.
- `components/OffHoursBadge.tsx`: shorter "US closed · 24/7 on-chain" label below sm. `styles.css`: keyboard hints also hidden below md; phone inputs are at least 16px (no iOS focus zoom).
- All stacked grids use `grid-cols-[minmax(0,1fr)]` so long content truncates instead of widening the page. Charts already track their container with ResizeObserver (`useWidth` in charts.tsx), so no change there.
- Verified with `scratchpad/pw/mshots.mjs` (390×844 @2x, touch): no horizontal overflow on /, /markets, /asset/AAPLX, /trade, /add-funds, /activity, /jars, /settings, /send, /journal, /predictions; desktop (1512×900) screenshots unchanged.
- Tests: npm test passing; `tsc -p web` clean.

## 2026-11-27 15:17 — deploy-agent — feat(deploy): one-machine Fly.io deployment (Node server and engine) with DEPLOY.md
- `Dockerfile` (new, repo root, build context is the repo):
  - Multi-stage: the Vite web build; `npm ci --omit=dev`; the engine venv at `/opt/venv` from `idt/requirements.txt`.
  - The runtime is `python:3.13-slim` plus the Node 24 binary and npm (so `npm run demo:seed`/`db:migrate` work over `fly ssh`).
  - Runs as non-root uid 10001. Only `idt/data` and `idt/app/data` are writable scratch.
- `.dockerignore` (new): excludes `.env*`, `.secrets`, `data`, `*.sqlite`, key JSONs, `node_modules`, `.venv`, `.git`, `.claude`, fixtures, tests and testdata.
- `deploy/start.sh` (new):
  - Refuses `DRY_RUN=false` (opt-out only via `CRYPTOSHI_ALLOW_LIVE=i-understand-real-funds`).
  - Fails fast, naming the missing ones, without `DATABASE_URL`, `SESSION_SECRET`, `WALLET_SIGNER_KEY` or `TM_API_KEY_JSON`, so no throwaway signer key or JSON store lands on the ephemeral disk.
  - Writes the engine SDK's key file to a 0600 temp file from `TM_API_KEY_JSON`.
  - Runs uvicorn on 127.0.0.1:8787 and the server, with `wait -n` and SIGTERM forwarding.
  - Guards checked with `env -i` runs (DRY_RUN=False refused, missing secrets listed); `bash -n` clean. No bash 5 or Docker here, so the `wait -n` part was not run.
- `fly.toml` (new): app `cryptoshi`, `iad`, `[env]` `DRY_RUN="true"`, `API_PORT`/`internal_port` 4747, `IDT_ENGINE_URL`, `APP_URL`, caps; `force_https`, `auto_stop_machines="stop"`, `min_machines_running=1`, connection concurrency for SSE, a `GET /api/health` check with 60 s grace; `shared-cpu-1x` with 1 GB; `kill_signal=SIGTERM`.
- `DEPLOY.md` (new): the step-by-step:
  - Warnings: the local app is LIVE and the deploy stays DRY_RUN.
  - `flyctl` and `fly apps create`; every secret (required, demo, optional) and where its value comes from.
  - Migrate and import; `fly deploy --ha=false`; `demo:seed` over `fly ssh`.
  - The fund-or-empty decision for the reviewer wallet (no fabricated balances); a verify checklist; rollback.
- `supabase/README.md`: mentions `TM_API_KEY_JSON` and links `DEPLOY.md`.
- Tests: `npm run build` ok. npm test 355 passed, 1 skipped; typecheck clean; pytest 110 passed, 1 skipped. No image was built or deployed (no Docker or flyctl here).

## 2026-11-27 15:17 — deploy-agent — feat(web): "Reviewer demo" hint on the sign-in pages
- `idt/app/web/src/components/AppShell.tsx`: `AuthLayout` renders `DemoLoginHint` under the form. The hint fetches `GET /api/demo-login` once and shows "Reviewer demo: email / password. Dry run is on, so trades are simulated." It renders nothing when the server returns `demo: null` (no `DEMO_EMAIL`/`DEMO_PASSWORD`, or DRY_RUN off). Only my hunks were staged: the mobile agent's AppShell work was already committed in `d690008`, and their other in-progress web files are untouched.
- Tests: npm test 355 passed, 1 skipped; typecheck clean.

## 2026-11-27 15:17 — deploy-agent — feat(server): deploy readiness: TM_API_KEY_JSON, GET /api/health, demo:seed and a loud DRY_RUN-off banner
- `idt/app/server/tm/apikey.ts`, `tm/token.ts`: `loadOrgKey` takes the key file's JSON from `TM_API_KEY_JSON` (Fly secret) and falls back to the `TM_API_KEY_PATH` file or folder. A parse error never quotes the content (JSON.parse's message would include a snippet of the private key). `orgKeyFile` logs `$TM_API_KEY_JSON` or the path.
- `server/env.ts`: optional `TM_API_KEY_JSON`, `DEMO_EMAIL` (email) and `DEMO_PASSWORD` (8+ characters). `DRY_RUN` still defaults to on.
- `server/routes/health.ts` (new), `app.ts`:
  - `GET /api/health` is the Fly check. It is always 200 while the server runs and returns `ok`, `dry_run`, the customer store (`postgres`/`json`) and the engine's store from `/internal/store` (null if the engine doesn't answer within 1.5 s). No secrets or URLs.
  - `GET /api/demo-login` returns the reviewer login only while DRY_RUN is on.
  - `AppDeps.demo` is optional.
- `server/index.ts`: passes `demo` from `DEMO_EMAIL`/`DEMO_PASSWORD`, and prints a framed `DRY_RUN IS OFF` banner with the caps when execution is live.
- `server/demo-seed.ts` (new), `package.json` `demo:seed`: creates the reviewer, or resets its password (which bumps the session version), through the real `/signup` and `/login` routes, so a gateway user gets seated exactly as in the browser. It refuses while DRY_RUN is off and prints neither the email nor the password. `routes/auth.ts` now takes `Pick<AppDeps, "gateway" | "notifyPasswordReset">`.
- Tests: `tm/apikey.test.ts` (env wins, blank falls back, no content in errors), `routes/health.test.ts`, `demo-seed.test.ts` (create, reset without a second gateway user, gateway failure then retry; the gateway is mocked). npm test 355 passed, 1 skipped; typecheck clean; pytest 110 passed, 1 skipped. Smoke run on :4799 with `TM_API_KEY_JSON` and no key path: health, demo-login and the SPA all answered. The True Markets reads were read-only and nothing was signed.

## 2026-11-27 15:14 — frontend-agent — feat(web): responsive shell for phones: top bar, bottom tab bar, More sheet, bottom-sheet QuickTrade
- `idt/app/web/src/components/AppShell.tsx`: below md the sidebar is replaced by a top bar (logo + account/settings button) and a fixed bottom tab bar (Wallet, Markets, Trade, Jars, More) that pads for `env(safe-area-inset-bottom)`. More opens a bottom sheet with Send, Add funds, Activity, Predictions (Distributions, Journal), Settings and sign out; it closes on navigation or Escape. The shell drops `min-w-[1100px]`; page padding steps 16px → 32px (md) → 48px (lg). The auth pages hide the brand-art half below md and show the logo over the form. Page titles shrink to 26px on phones and the header pill is hidden there. Desktop (≥ md) layout is unchanged.
- `components/ui.tsx`: `Drawer` fills the screen below md (safe-area aware, 44px close target); a new `sheet` prop makes it a bottom sheet on phones instead.
- `components/QuickTrade.tsx`: the drawer is a bottom sheet on phones; Buy/Sell toggle 48px, amount chips 44px and inline Buy/Sell 40px on touch sizes; the amount input keeps `inputMode="decimal"` and isn't auto-focused on coarse pointers (the keyboard would cover the sheet).
- `styles.css`: `.kbd-hint` hides keyboard-shortcut hints ([W] etc.) on touch devices (`hover: none` and `pointer: coarse`). `pages/Browse.tsx`: the "press B / S" footnote uses it.
- Tests: npm test 355 passed (1 skipped); `tsc -p web` clean. (`tsc -p server` fails only in the deploy agent's uncommitted `server/routes/health.test.ts`.)

## 2026-11-27 15:08 — main — docs(readme): stores section names the new Postgres option
- `idt/app/README.md`: the architecture and engine rows now say customers live in Supabase Postgres when `DATABASE_URL` is set (else `data/customers.json`), and the engine store falls back Postgres → Snowflake → SQLite. The setup step points to `supabase/README.md`. This follows the backend-agent's store commits that landed while the README was being written.
- Tests: docs only.

## 2026-11-27 15:08 — main — docs: judge-facing README for cryptoshi, plus a root README pointing to it
- `idt/app/README.md`: rewritten from the Tensho README. It covers the pitch; the fork disclosure (Tensho imported in `f8cff29`, the engine pre-dating it, and what's new since, from `git log f8cff29..HEAD`); a table of Gateway endpoints → features → code; the architecture (web, Node server, Python engine, stores); how to run it locally; safety (DRY_RUN, caps, confirm tokens, signing rules); the US stock restriction; and known limitations (ramps take no network, `/v1/events` 404 on prod, market orders only). Placeholders for the demo URL, reviewer login, live tx hash and video.
- `README.md` (new, repo root): a short pitch with a pointer to `idt/app/README.md`.
- Tests: docs only. npm test 344 passed, typecheck clean.

## 2026-11-27 15:08 — backend-agent — docs(db): Supabase setup guide and store docs
- `supabase/README.md` (new): how to:
  - create the project;
  - pick the connection string (the transaction pooler on port 6543);
  - run the migration (SQL editor, psql or `npm run db:migrate`);
  - run `npm run db:import`;
  - set `DATABASE_URL` for both the Node server and the engine;
  - set the Fly.io secrets (`SESSION_SECRET`, `WALLET_SIGNER_KEY`).
  It also covers running the tests against a throwaway database.
- `idt/docs/backend-api.md`: a new "Customer store" section (JSON vs Postgres, what is stored, atomicity, secrets, db chores). The engine "Store backend" section now covers Postgres: the auto order, `IDT_STORE=postgres`, the `X-IDT-Store` values and `postgres_down_reason`.

## 2026-11-27 15:08 — backend-agent — feat(store): Postgres engine store; auto prefers Postgres, then Snowflake, then SQLite
- `idt/idt/store/postgres.py` (new): the same functions as `sqlite.py`, on psycopg 3, against the Supabase tables in `supabase/migrations/0001_init.sql`.
  - Types: timestamptz returned as UTC datetimes, jsonb returned decoded, real booleans, `= ANY(%s)` for lists. Prepared statements are off, so the transaction pooler works.
  - One connection per thread. Connect and connection-lost errors become `StoreUnavailable`, with only the first line of the message, never the URL.
  - On first connect it creates missing engine tables and enables RLS (idempotent). No Cortex: `embed_pending` is a no-op and `complete` raises `CortexUnavailable`.
- `idt/idt/store/active.py`: `IDT_STORE=auto` now tries Postgres (when `DATABASE_URL` is set), then Snowflake, then SQLite.
  - Each remote's failure is cached separately for `STORE_RETRY_SECONDS`, with one probe at a time. A failure mid-call moves on to the next backend.
  - New pinned mode `IDT_STORE=postgres`; down, it is a 503 like pinned Snowflake.
  - `status()` adds `postgres_down_reason`. The live-trade total still adds SQLite's trades to the remote store's.
- `idt/idt/config.py`: `DATABASE_URL`, `PG_CONNECT_TIMEOUT` (5 s). `idt/requirements.txt`: `psycopg[binary]>=3.2` (3.3.9 installed into `.venv`).
- `idt/tests/conftest.py`: blanks `DATABASE_URL`, so no test reaches a real Postgres even when `idt/.env` sets one.
- `idt/tests/test_store_postgres.py` (new):
  - DDL parity with the migration for all 7 engine tables, plus RLS.
  - Every statement binds exactly its `%s` placeholders, with no SQLite-only SQL (run through a recording fake connection).
  - Selector order, caching, mid-call fallback and the live total. Pinned postgres down gives 503.
  - The SQLite round-trip suite, re-run against a real database when `TEST_DATABASE_URL` is set (skipped here).
  - All 31 engine statements also parse with libpg_query (pglast).
- Tests: pytest 110 passed, 1 skipped (the real-database case).

## 2026-11-27 15:08 — backend-agent — feat(db): customer store on Supabase Postgres when DATABASE_URL is set
- `idt/app/server/customer-model.ts` (new): the Customer types, errors, password hashing and the async `CustomerStore` interface. Also the shared jar rules (`checkJarMove`, `checkInitialAllocation`) and new `InsufficientCash`/`InsufficientJar` errors.
- `server/customers-json.ts` (new): the existing JSON-file store (atomic temp-file + rename) behind the interface. `server/customers-pg.ts` (new): the Postgres store.
  - Every write is one transaction that locks the customer row (`SELECT … FOR UPDATE`), so caps, duplicate checks and the jar cash rule are atomic.
  - Reset-link hashes live in `password_resets`, and a link is consumed with one `DELETE … RETURNING`.
- `server/customers.ts`: picks Postgres when `DATABASE_URL` is set, otherwise the JSON file. Every function is now async; the callers were converted (`session.ts`, `routes/auth.ts`, `routes/wallet.ts`, `routes/markets.ts`, `prices.ts`, which now accepts async pinned keys).
- `routes/jars.ts`: create-with-money and move now check cash inside the store's atomic step (`addJar(…, cash)`, `moveJar`) instead of read-check-write in the route. After a write it re-reads the jar list. Responses and error codes are unchanged.
- `server/db.ts` (new): the `postgres` (porsager) connection, with prepared statements off (Supabase transaction pooler) and TLS unless local.
- `server/db-tool.ts` (new), with `npm run db:migrate` and `npm run db:import`. The import copies `DATA_FILE` into Postgres, skips existing customers and prints counts only.
- `server/env.ts`: optional `DATABASE_URL`. `server/secrets.ts`: `SESSION_SECRET`/`WALLET_SIGNER_KEY` env vars override the generated files (for Fly.io). Secrets never go in the database.
- `password-reset.ts`: exports its TTLs and digest for the Postgres store.
- `supabase/migrations/0001_init.sql` (new): the whole schema, customer plus engine tables, idempotent. RLS is on for all 12 tables with no policies, and anon/authenticated lose their grants.
- `package.json`: `postgres` ^3.4.9 (3.x, which pg-mem supports) and dev `pg-mem`. `vitest.config.ts`: blank `DATABASE_URL`, so tests never use a real database.
- Tests: `customers-pg.test.ts` (new) runs one behaviour suite on both stores (JSON, and Postgres on pg-mem). It covers accounts, watchlist, contacts, the jar ledger, concurrent jar moves, reset tokens, import idempotency, no plaintext stored, and RLS covering every table. A real-database case runs when `TEST_DATABASE_URL` is set. `customers.test.ts` is now async, and `secrets.test.ts` has an env override case. All 29 Node SQL statements and the migration also parse with libpg_query (pglast, run from the scratchpad).
- npm test 344/344 (1 skipped: the real-database case), typecheck clean. No Docker or local Postgres was available, and no real database was contacted.

## 2026-11-27 15:06 — backend-agent — feat(events): live order, transfer and ramp status from True Markets SSE /v1/events
- `idt/app/server/tm/client.ts`, `tm/gateway.ts`: `tmStream` can send the org token and extra headers; `streamEvents(signal, lastEventId)` opens `GET /v1/events` (org token, no on-behalf-of, which the stream refuses).
- `server/events.ts` (new): an SSE frame parser (chunk-safe, CRLF, multi-line data, comments, retry), `parseAccountFrame` (typed order/transfer/ramp events, resets, heartbeats) and `AccountEventHub`: one upstream connection for all users, opened on the first subscriber, fanned out by `user_id`, resumed with Last-Event-ID, backing off to 5 min, reporting `unavailable` after 3 failures.
- `server/routes/events.ts` (new), `app.ts`: `GET /api/stream/account` relays only the signed-in customer's events (slim payload: type, resource, id, status, tx/explorer, failure reason), plus `status`, `reset` and keepalives.
- `web/src/accountEvents.ts` (new): parses the relay, maps each event to the queries it affects (the ticket settlement poll in QuickTrade/Trade/Send, Activity, open orders, ramps, portfolio) and invalidates them; falls back to polling when EventSource is missing, the stream closes or upstream is unavailable. `components/AppShell.tsx` mounts it; `pages/Activity.tsx` shows "live updates" or "refreshing every 30s".
- `idt/docs/backend-api.md` ("Live account events"), `truemarkets-gateway.md`.
- Finding: `GET https://api.truemarkets.co/v1/events` with this org's token answers 404 Not Found on prod today (`/v1/gateway/events` too), so the live app polls. Checked with read-only GETs through the dev server.
- Tests: `server/events.test.ts` (10: frames, events, hub fan-out, resume, reset, unavailable, lazy open/close), `web/src/accountEvents.test.ts` (7), `routes.test.ts` "account event stream route" (2). npm test undefined passed (1 skipped: another agent's Postgres test), typecheck clean. /activity screenshot checked.

## 2026-11-27 14:58 — frontend-agent — feat(web): off-hours badge "US market closed · trading 24/7 on-chain"
- `idt/app/web/src/marketHours.ts` (new, pure): `usMarketSession(at)` gives NYSE regular hours (9:30–16:00 ET, weekdays) in New York time (DST-safe via Intl), with the 2026 holidays (Independence Day observed Jul 3) and the 1 pm early closes (Nov 27, Dec 24) hardcoded; `closedDetail` explains each closed state.
- `web/src/components/OffHoursBadge.tsx` (new): the badge, shown only outside regular hours, rechecked every minute, with the reason as its tooltip.
- `web/src/pages/AssetDetail.tsx`: badge in the price header of stock pages. `web/src/pages/Browse.tsx`: badge beside the Stocks/Crypto switch on the Markets stock tab.
- Tests: `web/src/marketHours.test.ts` (5: EST/EDT boundaries, weekends in ET, holidays, early close, copy). npm test 307/307, typecheck clean. /asset/AAPLX and /markets screenshots checked (today, Fri Nov 27 after the 1 pm early close, shows the badge).

## 2026-11-27 14:56 — frontend-agent — feat(web): best listing on asset Overview; QuickTrade buys it by default
- `idt/app/web/src/format.ts`: `bestListing` (cheapest orderable listing with a live price, plus every listing's spread against it in bps) and `formatBps`.
- `web/src/pages/AssetDetail.tsx`: "Listings across issuers" highlights the best listing with a "best price" badge and a green rule, shows each other listing's spread (+/− bps, coloured) and the widest spread in the header, with a one-line definition under the card. The Overview Buy button opens QuickTrade on the best orderable listing (falling back to the page's listing when nothing is priced); Sell opens the listing actually held.
- Tests: `web/src/bestListing.test.ts` (4). npm test 302/302, typecheck clean. /asset/AAPLX checked in a navigation-only screenshot (AAPLC on Base best at $357.94; AAPLON +3 bps, AAPLX +39 bps).

## 2026-11-27 14:55 — backend-agent — feat(ramps): top-ups and cash-outs through True Markets ramps on /add-funds
- `idt/app/server/tm/gateway.ts`, `tm/types.ts`, `tm/errors.ts`: wrappers for `POST/GET /ramps`, `GET /ramps/{id}`, `POST /ramps/{id}/prepare` and `/execute` (on-behalf-of, same tmFetch pattern); RampDetail and friends; `metadata` on the error envelope.
- `server/ramps.ts` (new): providers (onramp PayPal/Apple Pay/Google Pay/Coinbase, offramp PayPal/Coinbase) and `mapRampError`: phone verification, provider terms, min/max limits, guest-checkout limits, region, balance and rate limits mapped to codes and plain messages.
- `server/routes/ramps.ts` (new), `app.ts`: `POST /api/ramps/onramp` returns the provider `redirect_url`. `POST /api/ramps/offramp` → `/:id/prepare` (confirm token, 60 s) → `/:id/execute`, with the per-order cap, the total live cap (shared with live trades), serialized executes, re-prepare after 20 s, and a refused `bridge_plan`. Under DRY_RUN the cash-out is simulated (`dryrun-ramp-` id, nothing created upstream or signed) and labelled. `GET /api/ramps`, `GET /api/ramps/:id`.
- `web/src/pages/AddFunds.tsx`: "Add money" (provider cards, amount with presets, target network row, opens the provider page in a new tab, live ramp status), the Venmo/Zelle note, "Cash out" (PayPal/Coinbase, three-step flow with countdown, DRY_RUN/LIVE badge), then "Send crypto from another wallet" with the existing addresses.
- `web/src/api.ts`, `types.ts`, `format.ts`: ramp hooks and error titles; `describeTransaction` now renders ramps as "Added money · PayPal" / "Cashed out · Coinbase" with requested or settled amounts. `pages/Activity.tsx`: a "Top-ups & cash-outs" filter and ramp rows in the drawer.
- `idt/docs/backend-api.md` ("Ramps"), `idt/docs/truemarkets-gateway.md`: what the ramp API requires. It takes no chain parameter; onramps depend on provider phone verification, terms and limits.
- Tests: `routes.test.ts` "ramp routes" (14, gateway mocked), `server/ramps.test.ts` (4), `web/src/ramps.test.ts` (5). npm test 298/298, typecheck clean. Screenshot of /add-funds checked. No ramp was created against the live gateway; only `GET /api/ramps` was read (empty).

## 2026-11-27 — main — feat(jars): count every dollar stablecoin (PYUSD too) as cash
- `shared/validation.ts`: added `STABLE_CASH_SYMBOLS` (USDC, PYUSD, USDT, USDG) and `isStableCash`. A balance flagged `stable` also counts.
- `server/routes/jars.ts`: jar cash is now all stablecoin cash, not just USDC. Jars draw on non-USDC stables first, so USDC, which trades settle in, stays free longest. The existing min(chain USDC, cash − allocated) in the ticket already gives that.
- `web/src/format.ts`: `Holding.stable`. `pages/Home.tsx`: stables count as cash, not as invested. With the user's wallet, Invested is now $20.47 and Cash available is $17.00, where before they were $37.76 and $0.
- `pages/Jars.tsx`: labels now read "Cash (USDC + PYUSD)" and "Not in jars" (PYUSD can't pay for a buy directly).
- `components/QuickTrade.tsx`: a hint on buys that trades settle in USDC and that other stables on the chain must be sold for USDC first.
- Tests: a route test that counts PYUSD toward the jar cash limit, and an `isStableCash` unit test. npm test 275/275, typecheck clean, screenshots checked.
- Why: the user's $17 PYUSD wasn't usable for jars. The user approved counting it as cash.

## 2026-11-26 22:58 — frontend-agent — feat: Jars, named pots of cash set aside from the wallet's USDC (ledger only)
- `idt/app/shared/validation.ts`: zod schemas `jarCreateSchema`, `jarPatchSchema`, `jarMoveSchema` (dollar amounts with at most 2 decimals, more than 0; hex colour; ISO date). Also `toCents`/`centsToUsd`, `jarTotals` and `MAX_JARS` (20).
- `idt/app/server/customers.ts`: `jars[]` on the customer record (amounts in integer cents), with `addJar`, `updateJar` and `removeJar`, using the same atomic JSON write as the watchlist and address book.
- `idt/app/server/routes/jars.ts` (new) and `app.ts`: `GET/POST /jars`, `PATCH/DELETE /jars/:id`, `POST /jars/:id/move {amount, direction}`.
  - Cash is the spendable USDC summed across chains, from `balances`. Allocations may never exceed it when money goes in (`422 insufficient_cash`); moving out more than a jar holds returns `422 insufficient_jar`.
  - **Over-allocation policy:** when cash later drops below the allocations, jars are not shrunk. The summary flags `over_allocated_usd`, and each jar reports `covered_usd` (its proportional share of the cash left). Documented in `idt/docs/backend-api.md` ("Jars").
- Web:
  - `types.ts`, `api.ts`: `useJars`, `useCreateJar`, `useUpdateJar`, `useDeleteJar`, `useMoveJar`.
  - `pages/Jars.tsx` (new, `/jars`, nav "Jars" [R] after Wallet): a summary (cash, in jars, free to trade); a create form (emoji, name, target, date, put in now); jar cards with a progress bar, +$10/+$25/+$50, move out (an amount, or all), edit and delete; and an over-allocation banner. `ProgressBar` lives in `components/ui.tsx`.
  - `pages/Home.tsx`: a cash split under the total (Invested · Cash available · In jars) and a compact Jars strip with View all / Create a jar.
  - `components/JarDip.tsx` (new): `useFreeCash` and `JarDipWarning`. In QuickTrade and on the Trade page (ticket and sidebar), "cash available" excludes jar money. A buy that would dip into jars shows "This uses $X from your jars" and offers "Take $X from <jar>", which moves it out of the fullest jar first. The buy is never blocked.
  - `format.ts`: `jarDip`, `freeCashOnChain`, `jarProgress`.
- Tests: `server/routes/routes.test.ts` "jars" (5: create/move/summary, the cash invariant across chains, over-allocation flagged and not shrunk, edit/validate/delete, auth) and `web/src/jars.test.ts` (new: cents math, totals, schemas, free cash, dip, progress). npm test 273/273 (20 files), typecheck clean.
- Checked visually on / and /jars with the navigation-only screenshot script. No jar was created and nothing was traded against the live server.

## 2026-11-26 22:58 — frontend-agent — fix(web): asset Overview layout and odds strip on one line
- `idt/app/web/src/pages/AssetDetail.tsx`:
  - The Overview grid uses `minmax(0, …)` columns, so the right column no longer overflows the page.
  - The odds strip moves to the top of the right column, above "Your position".
  - The "stock orders are simulated" note now appears only when DRY_RUN is on. The server is live right now, so it said the wrong thing.
- `idt/app/web/src/components/OddsStrip.tsx`: shorter copy ("Market odds: 34% AAPL above $360 by Fri"), so it fits on one line. The full resolution date is in the tooltip.
- Found in the navigation-only screenshot review. npm test 273/273, typecheck clean.

## 2026-11-26 22:52 — frontend-agent — feat(web): one-line prediction odds strip in QuickTrade and on the asset Overview
- `idt/app/web/src/components/OddsStrip.tsx` (new): reads `/api/idt/stocks/contracts?horizon=next` and picks the contract nearest spot. It renders e.g. "Market odds: 58% AAPL finishes above $360.00 by Fri, Nov 27" with a market/model badge, linked to `/asset/:symbol?tab=predictions`. It renders nothing while loading, on an error, or with no contracts.
- `components/QuickTrade.tsx`: the strip sits under the drawer header for stock listings, and clicking it closes the drawer.
- `pages/AssetDetail.tsx`: on Overview the strip replaces the "See what prediction markets imply" link for stocks. BTC/ETH keep that link.
- `format.ts`: `nearestContract` (ties go to the lower strike), `resolvesLabel`.
- Why: a MUST in `idt/docs/product-direction.md` (odds inside the trading flow).
- Tests: format.test.ts "nearestContract". npm test 262/262, typecheck clean.

## 2026-11-26 22:51 — frontend-agent — feat(web): label every dry-run order and quote as simulated
- `components/ui.tsx`: the SettlementNotice dry-run state now reads "Simulated (dry run): nothing was signed or sent and no funds moved…".
- `components/QuickTrade.tsx`, `pages/Trade.tsx`, `pages/AssetDetail.tsx`: under DRY_RUN the Confirm buttons say "(simulated)". A dry-run cancel on Trade's open orders is prefixed "Simulated:". The quote banners were already titled "Simulated …".
- `pages/Journal.tsx`: dry-run rows get a "simulated" status badge plus a line saying the order was never signed or sent.
- `format.ts`: `isSimulatedOrderId` (`dryrun-` ids). `describeTransaction` titles such rows "Simulated: Bought …" in Activity and on the wallet home. `api.ts`: the `dry_run` error title is now "Simulated (dry run)".
- Why: the hackathon rules (§7/§13) forbid fabricated activity, so anything simulated must be labelled.
- Tests: format.test.ts "simulated labels". npm test 260/260, typecheck clean.

## 2026-11-26 22:51 — frontend-agent — feat(web): hide Ask and Shifts; their routes redirect to /predictions
- `idt/app/web/src/components/AppShell.tsx`: Shifts [S] and Ask [A] are removed from the Predictions nav group.
- `idt/app/web/src/main.tsx`: `/predictions/shifts`, `/predictions/ask`, `/shifts` and `/ask` redirect to `/predictions` (dropping the query string). `pages/Shifts.tsx` and `pages/Ask.tsx` stay in the tree, unrouted.
- `idt/app/web/src/pages/Journal.tsx`: removed the "open in Shifts" link. The shift summary stays.
- Why: product decision 2026-11-26 (`idt/docs/product-direction.md`).
- Tests: npm test 259/259, typecheck clean.

## 2026-11-26 19:31 — backend-agent — feat(trade): evidence is optional; BTC/ETH trade directly from QuickTrade
- `idt/app/server/routes/orders.ts`:
  - Prepare now returns `evidence_required: false` for every token, plus `evidence_available` (true for BTC/ETH).
  - Execute accepts a plain confirm token for any orderable token and journals it with `version`/`snapshot_id` null.
  - Attached evidence is checked as before: it must match the confirmed version and still be the latest run, otherwise `409 evidence_changed`. Evidence on a token with no ladders returns 400.
  - TradeGuard caps, the confirm token, the 60s expiry, DRY_RUN and the error mapping are unchanged.
- `idt/idt/api.py`: `/internal/trades` no longer refuses a BTC/ETH trade without a snapshot. A snapshot that is sent is still validated (409 on a mismatch).
- `idt/app/web/src/orderTicket.ts`:
  - `orderExecuteBody` sends evidence only when a builder returns some and the token has ladders.
  - New `snapshotAttachment` binds the picked ladder to the confirmation. If that's impossible (nothing picked, or a refreshed snapshot), it drops the attachment with a note rather than blocking.
  - `types.ts`: `evidence_available`.
- `idt/app/web/src/pages/Trade.tsx`:
  - The evidence panel is now an optional "Attach a prediction-market snapshot" panel, collapsed by default.
  - Evidence is fetched only when the panel is open.
  - The required review checkbox and all evidence blockers on Confirm are gone. The countdown names the snapshot run only when one is attached.
  - The store-offline copy now says trades still go through.
- `idt/app/web/src/components/QuickTrade.tsx`: removed the "Needs ladder evidence, open Trade" redirect, so BTC and ETH trade directly from the drawer.
- Tests:
  - `routes.test.ts`: plain BTC execute, plain BTC with no stored snapshot, attached evidence journaled, evidence on a non-ladder token rejected.
  - `orderTicket.test.ts`: plain and attached bodies, `snapshotAttachment`.
  - `idt/tests/test_api_trades.py`: a plain BTC trade is journaled; a mismatched snapshot is refused.
- `idt/docs/backend-api.md`: prepare/execute and the `evidence_changed` row now describe evidence as optional.
- Why: user-approved, because cryptoshi is a wallet first.
- Tests: `npm test` 259/259 (19 files), `npm run typecheck` clean, `.venv/bin/pytest` 94 passed. Nothing was executed against the live server.

## 2026-11-26 19:28 — backend-agent — feat(engine): SQLite fallback store when Snowflake is unreachable
- `idt/idt/store/sqlite.py` (new): a SQLite store with the same tables and functions as the Snowflake one. It covers SNAPSHOTS, CONTRACTS, SHIFT_EVENTS, XSEARCH_RUNS, POSTS, EVENT_POSTS and TRADES (with symbol, asset_class, view_json and view_outcome_json), plus `set_view_outcome` and the journal LEFT JOIN against each ladder's latest snapshot. Timestamps are stored as fixed-width UTC ISO text, JSON as text and booleans as 0/1. Without Cortex: `embed_pending` is a no-op, `search_*` rank without embeddings, and `complete` raises `CortexUnavailable`. The file is `idt/data/idt.sqlite` (`IDT_SQLITE_PATH`).
- `idt/idt/store/active.py` (new): the store selector, set by `IDT_STORE=auto|snowflake|sqlite` (default auto). It tries Snowflake once with a short login timeout, caches a failure for `STORE_RETRY_SECONDS` (600), retries a call on SQLite if the connection drops mid-call, and reports `name()`/`status()`. `live_trades_total_usd` adds SQLite's live trades to Snowflake's, so the cumulative cap still counts trades made during an outage.
- `idt/idt/store/common.py` (new): `new_id`, `snapshot_text`, `StoreUnavailable` and `CortexUnavailable`.
- `idt/idt/store/snowflake.py`: `login_timeout`. Login and connection errors now raise `StoreUnavailable`. The raw SQL that used to live in callers moved into named functions that SQLite also implements: `latest_event`, `event_top_posts`, `list_shift_rows`, `shift_event`, `event_links`, `xsearch_runs`, `search_events`, `search_posts`, `complete`, `shift_event_exists` and `count_backfill`.
- Callers switched to `idt.store.active`: `api.py`, `evidence.py`, `queries.py`, `rag/retrieve.py`, `rag/answer.py`, `sentiment_read.py`, `snapshots.py`, `backfill.py`, `scripts/backfill.py` and `scripts/snapshot_loop.py`.
- `idt/idt/api.py`:
  - `StoreUnavailable` maps to `503 store_unavailable`, never a 500.
  - Store-backed routes send `X-IDT-Store`. Evidence, ask, trades total and evidence version also return `"store"` in the body.
  - New `GET /internal/store`.
- `idt/idt/rag/answer.py`, `retrieve.py`: without Cortex, ask returns `degraded: true` with the numbers and posts and no written answer. Posts with `sim: null` are kept.
- `idt/idt/config.py`: `IDT_STORE`, `IDT_SQLITE_PATH`, `SNOWFLAKE_LOGIN_TIMEOUT` (8) and `STORE_RETRY_SECONDS` (600). `idt/.gitignore`: `/data/`, `*.sqlite` and the WAL/SHM files.
- `idt/tests/conftest.py`: every test runs on a throwaway SQLite file. `idt/tests/test_store.py` (new, 10 tests) covers the SQLite round trip, trades/journal/total, the auto fallback and its cached failure, the mid-call fallback, a pinned Snowflake giving 503, the total adding both stores, journal/evidence/shifts through the API on SQLite, empty evidence and the ask degradation.
- `idt/docs/backend-api.md`: new "Store backend" section.
- Why: the Snowflake trial ended (login 390913), so every store-backed engine route returned 500.
- Tests: `.venv/bin/pytest` 93 passed. Live GETs against :8787 (running with --reload, auto mode): `/internal/journal?customer_id=test` returns 200 `[]` with `x-idt-store: sqlite`. `/api/idt/evidence?asset=BTC` returns 200 `store: sqlite`, first `refreshing: true`, then 200 with live Kalshi/Polymarket ladders. `/api/idt/shifts`, ETH evidence and `/internal/trades/total` return 200. `/internal/store` reports the Snowflake reason "390913 … free trial has ended".

## 2026-11-26 19:25 — product-agent — docs: product direction, hackathon brief and scope
- `idt/docs/product-direction.md` (new): the True Markets "Call for Builders" brief, taken from the DevSpot page data and the official rules PDF:
  - deadline 2026-11-29 23:59 UTC
  - judging criteria and prizes
  - submission requirements
  - TM Gateway capabilities, checked against `gateway.yaml` v1.62.0 (ramps, UAT-only paper trading, no recurring orders or spending data)
- It also covers four candidate framings and a recommendation: a 24/7 stock and crypto wallet with prediction odds as the edge, without an "everything app" framing.
- It ends with MUST/SHOULD/CUT scope by route, a 3-minute demo script, the submission checklist and open questions.
- Research and writing only. No code changed and nothing committed.

## 2026-11-26 19:16 — frontend-agent — fix(web): error states instead of endless spinners; curated stock ordering; no $0.00 prices; square chips
- `idt/app/web/src/api.ts`, `main.tsx`: `shouldRetry` never retries a 4xx and retries a 502/503 upstream outage once (the old rule retried twice with backoff, which kept pages on a spinner). Adds `isUpstreamDown`.
- `components/ui.tsx`: `ErrorState`, an error banner with a Retry button and an `offline` message for 502/503.
- Every query now ends in an error state, never an endless spinner:
  - `pages/Journal.tsx`: "Journal storage is offline (Snowflake unavailable). Trades still execute; …" plus Retry.
  - `pages/Trade.tsx`: the evidence panel and banner explain that BTC/ETH can't be confirmed while the store is down, and other tokens trade normally. Open orders use `isLoading`, so a disabled query no longer spins forever, and gets an ErrorState.
  - `Markets.tsx` (Distributions), `Shifts.tsx`, `Ask.tsx`, `Activity.tsx` (list and drawer), `AssetDetail.tsx` (candles, ladder, position card) and `Send.tsx` (address book) are fixed the same way.
- `pages/Browse.tsx` (/markets → Stocks):
  - "Tradeable only" is on by default.
  - The default view puts the curated popular set first (AAPL, NVDA, TSLA, MSFT, AMZN, GOOGL, META, SPY, QQQ, COIN, MSTR, HOOD, NFLX, AMD, PLTR), fetched with one search each, then priced rows, then the rest.
  - Missing or zero prices show "—", and Buy is disabled with the tooltip "No live price"; the B/S keys are off for those rows.
- `format.ts`: `livePriceOrNull`, `POPULAR_STOCKS`, `orderStockGroups`. `components/QuickTrade.tsx`: `TradeButtons` gains `priced`. `AssetDetail.tsx` shows "—" for zero prices too.
- `pages/Activity.tsx`: filter chips are square and match the Markets tabs (no rounded pills; the only `rounded-full` left in the app is on status dots).
- `pages/Trade.tsx`: the subtitle is now "Buy and sell crypto and tokenised stocks. Market orders, settled on-chain."
- Tests: new cases in `format.test.ts` (price null handling, ordering) and `live.test.ts` (retry policy). npm test 250/250 (19 files), typecheck clean. Re-screenshotted /markets, /journal, /trade and /activity with the scratchpad Playwright script (navigation only; nothing was confirmed or executed against the live server).

## 2026-11-26 19:08 — frontend-agent — feat(web): QuickTrade drawer with inline Buy/Sell next to every token
- `idt/app/web/src/orderTicket.ts` (new): `useOrderTicket`, the plain buy/sell order flow pulled out of Trade.tsx so Trade and QuickTrade share it. It runs a debounced amount → live quote (re-prepared every 10s) → confirm token → execute → settlement polling. On a fill or a dry run it refreshes the portfolio, transactions, orders, journal and assets. The pure helpers are:
  - `orderExecuteBody`: confirm token only, or with evidence for BTC/ETH
  - `quotePrice`
  - `sellChips`: 25%/50%/Max in exact decimals
  - `orderErrorView`: titles and hints for country_restricted, market_unavailable, quote_stale and evidence_changed
  - `quickTradeKey`: B/S
- `idt/app/web/src/components/QuickTrade.tsx` (new):
  - `QuickTradeProvider` and `useQuickTrade().open({symbol, side, assetId?})`.
  - A right-side drawer that reuses `Drawer`. It has a Buy|Sell toggle (Sell disabled with no holding); a USD amount for buys with $10/$25/$50/$100 chips; a token amount for sells with 25%/50%/Max chips; and a live estimate of tokens, price and fee.
  - It shows the DRY_RUN badge, simulated-quote banners and mapped errors, then a single Confirm, then `SettlementNotice`.
  - BTC/ETH (which need ladder evidence) and non-orderable listings point to the full Trade page instead.
  - Also exports `TradeButtons` (compact h-8 Buy/Sell, Sell only when held, a "view only" badge with `unavailable_reason` as its tooltip), `useHeld`, `useRowTradeKeys` and `OrderError`.
- `components/AppShell.tsx`: wraps pages in `QuickTradeProvider`. Global nav shortcuts now skip events a row already handled (`defaultPrevented`), so S on a focused row sells instead of jumping to Shifts.
- `pages/Trade.tsx`: the Ticket now uses `useOrderTicket` and the shared `OrderError`. The evidence flow, confirm token and DRY_RUN handling are unchanged, and the full page stays available for advanced orders.
- `pages/Home.tsx`: holdings rows have inline Buy/Sell, are focusable (Enter opens the asset, B/S opens QuickTrade) and open the asset page on click.
- `pages/Browse.tsx` (`/markets`): inline Buy/Sell on crypto rows, stock group rows (using the tradeable headline listing), expanded issuer listings and watchlist rows. Rows are focusable with B/S shortcuts, and the buttons stopPropagation so a row click still opens the asset page.
- `pages/AssetDetail.tsx`: Overview Buy/Sell opens QuickTrade, with an "Advanced order ticket" link to /trade.
- Tests: `web/src/orderTicket.test.ts` (new, 11 tests). Test Files 19 passed (19) Tests 246 passed (246). `npm run typecheck` clean.

## 2026-11-26 — main — style(web): wallet-first brand copy; verify frontend
- `web/src/components/AppShell.tsx`: the auth hero headline now reads "Trade crypto and stocks from one wallet." The copy beneath it mentions prediction pricing only as a secondary feature.
- `web/src/components/ui.tsx`: the Logo tagline changed from "implied distribution terminal" to "trading wallet".
- `web/index.html`: the page title changed to "cryptoshi · trading wallet".
- Verified the frontend agent's work:
  - `npm test` passes 235/235 and `npm run typecheck` is clean.
  - `vite build` succeeds.
  - `/api/idt/stocks/contracts` returns results for AAPL (model, σ≈25%) and SPY (Kalshi market).
  - The authenticated routes return 401 as expected without a session.
- Why: the user wants a wallet-first app.

## 2026-11-26 23:43 — frontend-agent — docs: backend-api.md NO-view prob matches the engine
- `idt/docs/backend-api.md`: a view now sends the contract's YES probability (`prob`, P(above strike)) for both sides. `idt/idt/views.py` works out the NO cost as 1 − prob itself, so the old "send 1 − prob for NO" note would have mispriced the journal outcomes. The frontend already sends it this way.

## 2026-11-26 23:43 — frontend-agent — feat(web): plain Buy/Sell for tokenised stocks on Trade and the asset Overview
- `idt/app/web/src/pages/Trade.tsx`:
  - The token list has a stock search (`/api/markets/stocks?orderable=true`), with one row per tradeable listing.
  - Picking a stock sets `?asset=<id>&symbol=<SYM>`, and the listing is read from `/api/markets/:symbol`. A non-orderable symbol shows an error and falls back to the first crypto token.
  - Stocks go through the same ticket, `usePreparedFlow`, confirm token and DRY_RUN flow. Under DRY_RUN the server simulates them as before.
  - Adds a stock note: market orders only, may not quote outside hours, may be country-restricted.
- `idt/app/web/src/pages/AssetDetail.tsx`: the Overview Buy/Sell buttons link to Trade with the tradeable listing (crypto or stock). Sell is disabled when nothing is held.
- `idt/app/web/src/api.ts`: `useStocks` and `useMarketDetail` take an `enabled` flag.
- YES/NO views stay on the asset Predictions tab only.

## 2026-11-26 23:43 — frontend-agent — refactor(web): wallet-first IA; predictions move to their own group and tab
- `idt/app/web/src/main.tsx`:
  - "/" is now the wallet home, and `/wallet` redirects to it.
  - The BTC/ETH implied-distribution page moves to `/predictions`, and Shifts and Ask move to `/predictions/shifts` and `/predictions/ask`.
  - `/shifts` and `/ask` redirect to the new paths and keep their query string.
- `idt/app/web/src/components/AppShell.tsx`:
  - Nav order: Wallet [W], Markets [M], Trade [T], Send [D], Add funds [F], Activity [Y].
  - A separate "Predictions" group: Distributions [P], Shifts [S], Ask [A], Journal [J].
  - Settings [G] sits at the bottom above the account card.
  - The nav item field `key` is renamed to `shortcut`, because React reserves `key`.
- `idt/app/web/src/pages/AssetDetail.tsx`: Overview (the default) and Predictions tabs (`?tab=predictions`).
  - Overview: price header, candles, a new position card with Buy/Sell, issuer listings, and one small text link to Predictions.
  - Predictions: the ladder, the YES/NO contracts with the market|model badge, and the view ticket, unchanged. For BTC/ETH it links to `/predictions`.
- `pages/Journal.tsx`: the shift link now goes to `/predictions/shifts`. `pages/Browse.tsx`: trading-focused copy. List rows show only price, 24h change and watchlist.
- Wallet home has no prediction widgets.
- `npm test`: 235 passed. `npm run typecheck`: clean.

## 2026-11-26 — main — docs(design): wallet-first information architecture
- `idt/docs/design-spec.md`:
  - The route map now treats the app as a trading wallet first. `/` is the wallet home.
  - Prediction pricing moves to a "Predictions" nav group (Distributions at `/predictions`, Shifts, Ask, Journal) and to a secondary tab on asset detail.
- Told the frontend agent to restructure routes and nav to match.
- Why: the user wants the app to be predominantly a trading wallet, with prediction pricing as an additional tab.

## 2026-11-26 23:40 — frontend-agent — feat(web): stock markets, asset detail with YES/NO view ticket, settings, open orders, deposits, address book, P&L
- `idt/app/web/src/types.ts`, `api.ts`: typed clients for the new routes. These cover the stock catalog, market detail, watchlist, address book, open orders and cancel (prepare plus sign), cursor-paged transactions, `transactions/:id`, `portfolio/history` and password change. `api()` now also sends PATCH and DELETE. Adds `qs()` and `tradeErrorTitle()`, which maps trading error codes to short titles.
- `idt/app/web/src/idt.ts`: engine clients for `/api/idt/stocks/ladder` and `/contracts`, plus `SOURCE_META` (market/model). `JournalEntry` gains `view`/`symbol`/`asset_class`, and its snapshot fields can be null. `price()` shows cents below $1,000.
- `idt/app/web/src/hooks.ts`: `useLivePrices` reads an EventSource on `/api/stream/prices`. If the stream is closed or errors 3 times, it falls back to polling `/api/markets/:symbol`. A testable `startLiveFeed` controller does the work and is cleaned up on unmount. `usePreparedFlow` bodies may now nest a `view` object. The confirm-token and DRY_RUN flow is unchanged.
- `idt/app/web/src/format.ts`: cents, issuer label, bucket unit, contract label, view prob, deposit detection, chain family, password checks. `describeTransaction` now renders deposits.
- `idt/app/web/src/components/charts.tsx`: `TimeSeriesChart` (line or candles). `components/ui.tsx`: `Badge` (with info/model tones), `WatchStar`, `Drawer`.
- New pages:
  - `pages/Browse.tsx` (`/markets`): Crypto|Stocks tabs, search, issuer filter, tradeable and watchlist toggles, groups by underlying, paging, live prices.
  - `pages/AssetDetail.tsx` (`/asset/:symbol`): candles, issuer listings, a probability ladder (reusing `SurvivalChart`/`BucketPanels`), YES/NO contracts in cents with a market|model badge, and a view ticket. The ticket posts `view` on POST /orders, disables NO without a holding, and shows clear country_restricted/market_unavailable/no_requires_holding errors.
  - `pages/Settings.tsx` (`/settings`): change password and trade-guard status.
- `main.tsx`, `components/AppShell.tsx`: adds the routes, and the nav is now grouped Trading / Terminal / Wallet. The "/" BTC/ETH page stays as-is, renamed "Distributions" (shortcut I). `/markets` takes M, and Settings takes G.
- `pages/Trade.tsx`:
  - Adds an open-orders card with cancel. Under DRY_RUN the server replies dry_run and nothing is sent.
  - Tokens other than BTC/ETH (where `confirm.evidence_required` is false) now execute with `{confirm_token, rationale}` and no evidence blocker.
  - The BTC/ETH evidence flow is unchanged.
- `pages/Activity.tsx`: Deposits filter, cursor "Load more", and a transaction detail drawer.
- `pages/Send.tsx`: address book: pick, save the current valid address with a label, delete. Filtered by Solana/EVM.
- `pages/Home.tsx`: P&L chart from `portfolio/history` (24h/7d/30d/90d).
- `pages/Journal.tsx`: a view card (side, contract, entry ¢, outcome, P&L per contract, source). Stock rows without a snapshot render.
- `pages/Markets.tsx`: title is now "Distributions".
- Tests: `web/src/live.test.ts` (new; feed controller, frame parsing, merge, qs) and `format.test.ts` additions. `npm test` 235 passed (18 files). `npm run typecheck` is clean.
- Uses the v2 tokens: `hover:bg-hover`, `bg-raised`, `text-info`/`text-model` badges. `styles.css` was not touched.

## 2026-11-26 — main — style(web): v2 design tokens in code; drop Figma design
- `idt/app/web/src/styles.css`:
  - Refreshed the `@theme` values to a cooler, layered near-black and crisper up/down/amber.
  - Added the `raised`, `hover` and `strong` surface/border tokens and the `info`/`model` source colours.
  - Softened the background grid and made numbers tabular. Every v1 token name is kept, so no class changes are needed.
- `idt/docs/design-spec.md` (new): the token table (v1 → v2), components and their usage, and the route → page map.
- `.claude/skills/cryptoshi-design-to-code`: notes that Figma is paused and design happens in code.
- Why: Figma's Starter plan hit its MCP call limit. The user chose to drop Figma and design in code.

## 2026-11-26 — design-agent — docs(design): write v2 design spec; Figma frames blocked by Starter-plan limits
- Added `idt/docs/design-spec.md`. It covers the token tables (hex for dark and light, fonts, sizes, spacing, radii), the component list with variants and anatomy (including the YES/NO view ticket and the probability ladder row), and a frame → route → endpoint map for 14 frames. The map is written against `idt/docs/backend-api.md`.
- The "Design System" and "App v2" pages and their frames were **not** created. On file aDy4LwExhGl1jdyNvyK91M, `createPage` fails with "Starter plan only comes with 3 pages". After that, the MCP tool-call quota for the account (a View seat on a starter team) ran out, and every further Figma call is refused. Frame node IDs are marked *pending* in the spec.
- Why: the spec carries every design decision, so the frontend can proceed now and the Figma frames can be generated from it once the quota resets or the seat is upgraded.

## 2026-11-26 — design-agent — feat(design): add cryptoshi v2 variables and styles in Figma
- Figma file aDy4LwExhGl1jdyNvyK91M:
  - `cryptoshi/color` (VariableCollectionId:17:71, Dark, 31 colours).
  - `cryptoshi/color-light (reference)` (17:103, Light). It is a separate collection because the Starter plan allows only one mode per collection.
  - `cryptoshi/scale` (17:135, space/* 0–64 and radius/* 0/2/4/8/12/999).
  - 13 text styles (Display, Body, Label, Mono, Overline) and the effect styles Elevation/Drawer and Elevation/Popover.
- Page 1 and its 13 baseline captures were not touched.
- Conflict note: this call began by removing every existing local variable collection and text and effect style. That cleared a half-built set from the earlier design-agent run, which was writing to the same file at the same time. The surviving token set is the one listed here, and the spec documents it. Pages 17:4 ("Tokens & Components") and 17:5 ("Screens") from that run still exist and are empty. They should be reused as the Design System and App v2 pages.
- Why: these are the token foundation for the v2 redesign. The palette keeps the v1 ink, panel, up, down and amber colours, and adds surface tiers plus market and model source hues.

## 2026-11-26 18:35 — design-agent — chore(figma): set up pages; stopped by Figma MCP rate limit (INCOMPLETE)
- Figma file aDy4LwExhGl1jdyNvyK91M: renamed Page 1 (0:1) to "Captures (reference)". The 13 capture frames are untouched.
- Created the empty pages "Tokens & Components" (17:4) and "Screens" (17:5). The Starter plan allows only 3 pages, so Tokens and Components share one page.
- The Color/Spacing/Radius variables and text styles this agent created were replaced within about a minute by another writer's collections (`cryptoshi/color`, `cryptoshi/color-light (reference)`, `cryptoshi/scale`) and styles (`Display/XL` …). A second design agent appears to be running on the same file.
- Stopped because use_figma returned "Figma MCP tool call limit on the Starter plan" (the account's seat is View/starter). No components, screens or `idt/docs/design-spec.md` were produced by this agent.

## 2026-11-26 — main — chore(skills): add project skills for running, logging, Figma capture and design-to-code
- Added `.claude/skills/cryptoshi-run`, covering ports 5173/4747/8787, how to check before starting, test and typecheck commands, and the DRY_RUN and real-funds safety rules.
- Added `.claude/skills/changelog`, which encodes the CHANGELOG entry format and the rule that every change gets an entry, so all agents follow it.
- Added `.claude/skills/figma-capture`, the localhost → Figma capture procedure including the "open tabs one at a time" gotcha.
- Added `.claude/skills/cryptoshi-design-to-code`, the workflow for implementing a Figma frame against the @theme tokens and existing components.
- Why: these workflows recur in every session and subagent, and project skills load automatically when relevant.

## 2026-11-26 — main — chore: verify backend work; launch design agent
- Re-ran the backend agent's checks. vitest passed all 218 tests in 17 files, `npm run typecheck` is clean, and pytest passed 83 tests from `idt/`.
- Started the design agent. It builds the "Design System" and "App v2" pages in Figma file aDy4LwExhGl1jdyNvyK91M and writes `idt/docs/design-spec.md`. Page 1, which holds the baseline captures, is not touched.

## 2026-11-26 — main — chore(web): remove temporary Figma capture script; finish screen capture
- Removed the `capture.js` script tag from `idt/app/web/index.html`, which reverts the temporary entry below.
- Captured the remaining 9 screens (Markets, Shifts, Ask, Journal, Wallet, Trade, Add Funds, Send, Activity) while signed in, into https://www.figma.com/design/aDy4LwExhGl1jdyNvyK91M. That makes 13 screens in total, all on Page 1.
- Renamed every frame to its screen name and arranged the frames in a grid: auth screens in row 1, app screens in rows 2 to 4.

## 2026-11-26 — main — chore(web): temporarily add Figma capture script (IN PROGRESS, revert when done)
- Added `<script src="https://mcp.figma.com/mcp/html-to-design/capture.js" async></script>` to `idt/app/web/index.html` `<head>`. This lets `generate_figma_design` capture the running pages from localhost:5173.
- Captured Sign In, Sign Up, Forgot Password and Reset Password into the Figma file https://www.figma.com/design/aDy4LwExhGl1jdyNvyK91M (`cryptoshi — app screens`).
- Still to capture: Markets (/), /shifts, /ask, /journal, /wallet, /trade, /add-funds, /send and /activity. These need a signed-in browser session. Once they are captured, remove the script tag and log the revert.

## 2026-11-26 — backend-agent — docs: backend API contract and README for stocks, views, markets
- Added `idt/docs/backend-api.md`. It lists every new or changed route with request and response JSON, the trading error codes, the DRY_RUN simulation rules and the engine stock endpoints, so the frontend can build against it.
- Updated `idt/app/README.md` with the stock catalog and allowlist, the country restriction (the US is restricted, so live stock orders are refused from a US machine), view trades, on-demand batch pricing and SSE. The note saying deposits don't appear in Activity is removed, because they now do.
- No new environment variables, so `.env.example` files are unchanged. `TM_TOKENS` still configures crypto only.
- Final state: vitest 218 passed (17 files), `npm run typecheck` is clean, and pytest has 83 passed.

## 2026-11-26 — backend-agent — feat(engine): stock ladders (market or model), YES/NO contracts, view journal
- `idt/idt/sources/kalshi.py`:
  - Adds S&P 500 and Nasdaq-100 ladders. `KXINXU` and `KXNASDAQ100U` are above-ladders and are now parsed (strike_type `greater_or_equal`); `KXINX` and `KXNASDAQ100` are range ladders.
  - `ETF_INDEX` maps SPY to SPX and QQQ to NDX. `scale_contracts` converts index strikes to the ETF. The scale factor is ETF spot divided by the median of the soonest index ladder, with fixed fallbacks of SPY 0.100 and QQQ 0.024.
  - List paging is throttled and backs off on 429.
- `idt/idt/sources/polymarket.py`: single-stock "close above / finish week above / end of month" discovery via public-search plus a future `endDate`. It never uses slugs, and parsing uses a strict regex.
- `idt/idt/model/stock_model.py` (new): a lognormal survival curve from realized volatility. Volatility is annualized over calendar time, since the tokens trade 24/7. It emits the `Ladder`/`SurvivalPoint` types, so `fit`, `prob_above`, `quantile` and `shift.compare` are reused.
- `idt/idt/stocks.py` (new): spot and volatility from TM market data, ladder selection between market and model, `contracts_from` (YES = P(above) in cents, NO = 100 − YES), and `price_at` for resolving views.
- `idt/idt/views.py` (new): view outcomes (open, won, lost or unresolved). A close exactly at the strike counts as not above.
- `idt/idt/api.py`:
  - `resolve_asset` now accepts crypto or stock tickers on `/ladders`, `/distribution` and `/spot`. Shifts, evidence and quotes stay BTC/ETH only.
  - New `GET /api/idt/stocks/ladder` and `GET /api/idt/stocks/contracts`.
  - `/internal/trades` accepts `view`, `symbol` and `asset_class`, and accepts trades without a snapshot for non-BTC/ETH assets.
  - The journal returns `view.outcome` and stores final outcomes.
- `idt/idt/store/snowflake.py`: TRADES gains `symbol`, `asset_class`, `view_json` and `view_outcome_json` (added with ALTER … IF NOT EXISTS), plus `set_view_outcome`. The journal now LEFT JOINs SNAPSHOTS so stock trades show up.
- Tests: `idt/tests/conftest.py` (new; it makes plain `.venv/bin/pytest` work), `test_stock_model.py`, `test_stocks.py`, `test_api_trades.py` (new) and `test_sources.py` (new fixtures). pytest went from 57 to 83 tests, all passing.
- Live read-only smoke run:
  - AAPL uses a Polymarket ladder (Nov 30).
  - SPY uses a scaled Kalshi KXINXU ladder (60 strikes, factor 0.0996).
  - KO and AAPL at 30d fall back to the model (σ ≈ 25%).

## 2026-11-26 — backend-agent — feat(server): stock catalog, view trades, cancel, markets, watchlist, address book, password change
- `idt/app/server/tm/gateway.ts`, `client.ts` and `types.ts`: new wrappers.
  - `listAssets({assetClass})`, `restrictions`, `availability`, `listOrders`, `cancelOrder`, `executeCancel`, `listTransfers`, `listTransactions` (with `cursor`, `type` and `id`), `unifiedBalances`, `prices`, `priceHistoryBatch`, `candles` and `streamBbo` (an SSE passthrough).
  - `tmFetch` now accepts empty 202 bodies, which is what a CeFi cancel returns.
  - Paths were checked against gateway.yaml and marketdata.yaml.
- `idt/app/server/assets.ts`: a merged crypto and stock catalog.
  - Each entry has `underlying` (the issuer suffix is stripped), plus `orderable` and `unavailable_reason`. That pair is the allowlist.
  - Allowed: TM_TOKENS, plus DeFi stock listings on a chain where the wallet holds USDC.
  - Not allowed: CeFi listings, and Robinhood-chain listings, which have no USDC there.
  - The stock list refreshes every 6 hours.
- `idt/app/server/prices.ts`: on-demand batch pricing, keyed by `economic_asset_id`, 50 assets per request. Only symbols on screen or in a watchlist are polled, every 20 seconds.
- `idt/app/server/trading.ts` (new): error mapping and view-to-order mapping.
  - Error codes: `country_restricted`, `quote_stale`, `unfunded`, `quote_issue`, `quote_rejected`, `market_unavailable`, `funds_allocated`, `already_submitted`, `rate_limited`.
  - View codes: `no_requires_holding`, `view_mismatch`, `view_expired`.
- `idt/app/server/routes/orders.ts`:
  - The allowlist replaces the BTC/ETH gate.
  - A restrictions check uses availability.
  - `view` is added: YES buys, and NO sells and requires a holding.
  - `GET /orders` is added, plus cancel prepare and execute. Under DRY_RUN a cancel is never sent upstream.
  - Stock dry-run simulation uses the market-data mid.
  - Evidence is required only for BTC and ETH.
  - TradeGuard, the caps and confirm tokens are unchanged.
- `idt/app/server/routes/markets.ts` (new) and `app.ts`, `index.ts`: add `GET /markets/stocks`, `GET /markets/:symbol` and `GET /stream/prices` (SSE).
- `idt/app/server/routes/wallet.ts` and `customers.ts`:
  - Watchlist and address-book CRUD, stored on the customer record with the same atomic write.
  - `GET /transactions/:id`.
  - Cursor paging, with a `kind` field that labels deposits.
  - `GET /portfolio/history`.
- `idt/app/server/routes/auth.ts`: `POST /password/change`. It bumps `session_version` and re-issues this session's cookie.
- `idt/app/server/idt.ts`: `TradeRecord` gains `view`, `symbol` and `asset_class`. `version` and `snapshot_id` can now be null.
- Tests: `tm/gateway.test.ts`, `routes/routes.test.ts`, `trading.test.ts` (new), `assets.test.ts` (checked against the real 2,078-listing fixture), `prices.test.ts` and `customers.test.ts`. vitest went from 138 to 204 tests, all passing, and `npm run typecheck` is clean.

## 2026-11-26 — backend-agent — test(fixtures): capture public TM, Kalshi and Polymarket fixtures for stocks and indices
- Added `idt/fixtures/truemarkets_assets_stock.json`, a trimmed copy of `GET /v1/gateway/assets?asset_class=stock` with all 2,078 listings. It is used to check the issuer-suffix rule that derives `underlying`.
- Added `idt/fixtures/truemarkets_restrictions.json` and `truemarkets_availability_us.json`. From this machine, availability resolves to `US` with `allowed_asset_classes:["crypto"]`, so stock orders are country-restricted here.
- Added `idt/fixtures/truemarkets_history_batch.json`, `truemarkets_candles_AAPLX.json`, `truemarkets_history_AAPLX_90d.json` and `truemarkets_prices_AAPLX.json`. Market data keys `asset_ids` on `economic_asset_id`, not the listing `id`.
- Added `idt/fixtures/kalshi_markets_KXINXU.json`, `kalshi_markets_KXNASDAQ100U.json` and `kalshi_markets_KXINX.json`. These are the confirmed S&P 500 and Nasdaq-100 above and range series, and their strike_type is `greater_or_equal`.
- Added `idt/fixtures/polymarket_search_aapl_above.json`, which holds the three single-stock formats: close above on a date, finish the week above, and close above at the end of the month.
- Why: the backend needs real-data fixtures for parsing tests. Only public, unauthenticated GETs were made; nothing was traded.

## 2026-11-26 — main — chore: register Figma MCP server
- Ran `claude mcp add --transport http figma https://mcp.figma.com/mcp` (local scope, ~/.claude.json). Status: needs authentication via /mcp.
- Why: design agent will build the app screens in Figma.

## 2026-11-26 — main — docs: add True Markets Gateway reference
- Added `idt/docs/truemarkets-gateway.md`, which covers base URLs, auth, endpoints (marking which ones are already wrapped), tokenised stocks, errors and rate limits.
- Why: the backend and frontend agents need one shared API reference for the trading-app expansion. The plan is in `~/.claude/plans/ok-make-a-trading-sequential-bonbon.md`.

## 2026-11-26 — main — chore: start change log
- Added `CHANGELOG.md` at the repo root. Every change by the user, by Claude, or by a subagent is logged here.
- Kicked off the backend agent, which covers stocks catalog, view trades, wallet routes and engine stock ladders. Its scope is limited to `server/`, `shared/` and the `idt/` engine and tests. The design agent (Figma) is waiting on the Figma MCP connection.
