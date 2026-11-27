# cryptoshi design spec (v2, in code)

Figma was dropped on 2026-11-26 because the Starter plan's MCP call limit was reached. The design system now lives in code:
- The tokens are the `@theme` block in `idt/app/web/src/styles.css`.
- The components are in `idt/app/web/src/components/`.
- The Figma file `aDy4LwExhGl1jdyNvyK91M` keeps the 13 v1 captures for reference only, on the "Captures (reference)" page.

## Principles
- A monochrome terminal: a near-black grid page, off-white type, **square corners** (enforced in the base layer), and mono UI chrome.
- Colour is reserved for data: up/down, amber warnings, and info (market-sourced) versus model (vol-model fallback) provenance.
- Numbers are always mono and tabular. Prices are shown in `$`, contract prices in `¢`, and probabilities in `%`.
- Every trade surface shows its DRY_RUN or simulated state explicitly.

## Tokens (`@theme`)
| Token | v1 | v2 | Use |
|---|---|---|---|
| `ink` | #0d0d0d | #07080a | page background |
| `night` | #0a0a0a | #050607 | sidebar, deepest layer |
| `panel` | #111111 | #0e1013 | cards |
| `raised` | — | #14171b | nested surfaces, inputs, tickets |
| `hover` | — | #1a1e23 | row and item hover |
| `line` | #1f1f1f | #1c2026 | dividers inside cards |
| `edge` | #2e2e2e | #272c33 | card and control borders |
| `strong` | — | #3b424c | focused or selected borders |
| `text` / `accent` | #f5f5f5 | #f3f5f7 | primary text, primary button |
| `muted` | #a3a3a3 | #a3abb6 | secondary text |
| `faint` | #737373 | #6b7380 | tertiary text, captions |
| `up` | #3ddc97 | #2bd68e | gains, YES, won |
| `down` | #ff6b6b | #ff5f6d | losses, NO, lost, errors |
| `amber` | #ffb547 | #ffb238 | warnings, DRY_RUN, pending |
| `info` | — | #5ab8ff | `market` source badge (Kalshi/Polymarket) |
| `model` | — | #a594ff | `model` source badge (vol fallback) |
| `warn-*` | | slightly cooler | Banner (warning) |

Type is unchanged:
- Oxanium (display, h1/h2)
- Inter (body)
- JetBrains Mono (numbers, labels: 11px uppercase with 0.08em tracking)

Spacing uses the Tailwind default scale on a 4px base.

## Components → usage
| Component | File | Notes |
|---|---|---|
| Button / ButtonLink (primary, secondary) | ui.tsx | 48px high by default; use h-9 for compact |
| Card, Stat, Label, Mono, DetailRow | ui.tsx | |
| Badge (neutral/up/down/amber + info/model) | ui.tsx | source badges: market → info, model → model |
| Banner (warning/error) | ui.tsx | country_restricted and market-unavailable states |
| PriceChange, AssetTile, TxGlyph, TxAmount | ui.tsx | |
| SettlementNotice | ui.tsx | includes the dry_run state |
| SurvivalChart, BucketPanels | charts.tsx | probability ladder on asset detail |

## Information architecture: wallet first
cryptoshi is a **trading wallet**. Prediction pricing is an additional feature in its own nav group and tab, not the centrepiece.

**Primary nav:** Wallet · Markets · Trade · Send · Add funds · Activity
**Predictions group:** Distributions · Shifts · Ask · Journal
**Bottom:** Settings

| Screen | Route | Page |
|---|---|---|
| Wallet home (landing) | `/` | Home.tsx |
| Markets (crypto + stocks browse, watchlist) | `/markets` | Browse.tsx |
| Asset detail: **Overview** tab (default; candles, position, listings, Buy/Sell) | `/asset/:symbol` | AssetDetail.tsx |
| Asset detail: **Predictions** tab (ladder, YES/NO, view ticket) | `/asset/:symbol?tab=predictions` | AssetDetail.tsx |
| Trade + open orders | `/trade` | Trade.tsx |
| Send (address book) / Add funds | `/send`, `/add-funds` | Send.tsx, AddFunds.tsx |
| Activity + detail drawer | `/activity` | Activity.tsx |
| Predictions › Distributions (old terminal) | `/predictions` | Markets.tsx |
| Predictions › Shifts / Ask | `/predictions/shifts`, `/predictions/ask` | Shifts.tsx, Ask.tsx |
| Predictions › Journal (view outcomes) | `/journal` | Journal.tsx |
| Settings | `/settings` | Settings.tsx |

Rules:
- No YES/NO prices in the market list rows.
- No prominent prediction widgets on the wallet home; at most one small link card.
