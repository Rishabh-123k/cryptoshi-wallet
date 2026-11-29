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

## Themes
Two themes, picked in Settings → Appearance and saved in `localStorage["cryptoshi.theme"]`.
- `web/src/theme.ts` sets `<html data-theme>` and the meta theme-color.
- `web/public/theme-init.js` (an external script, because the CSP bans inline ones) applies the saved theme before first paint. `main.tsx` applies it again before React renders.
- A theme only overrides CSS variables, in an `html[data-theme="…"]` block in `styles.css`, so every utility class follows it.
- Primary buttons use `primary` / `primary-hover` / `on-primary`. In the default theme these are the old off-white values.

### cryptoshi (default)
This is the token table above, with square corners and the grid page. The square-corner reset only applies to `html:not([data-theme="truemarkets"])`.

### True Markets (`data-theme="truemarkets"`)
A colour and type theme taken from truemarkets.co's own dark CSS variables (fetched 2026-11-29). No logo or images were copied.

The feel: a flat blue-black page with a faint brand-blue glow at the top, cool slate cards, a 12px card radius, a brand-blue primary button and a sky-blue accent and focus ring.

| Token | Value | TM source | Contrast (vs ink / panel / raised / hover) |
|---|---|---|---|
| `ink` / `night` | #05070c | `--background` 5 7 12 | — |
| `panel` | #13171f | `--card` 19 23 31 | — |
| `raised` | #1a1e26 | `--card-muted` / `--popover` | — |
| `hover` | #23262d | `--sidebar-hover` | — |
| `edge` | #2b2e35 | `--border` (white 10% on card) | — |
| `line` | #21252c | `--appshell-border` (white 6%) | — |
| `strong` | #5a5d62 | `--input` (white ~30%) | — |
| `text` | #e4e7ee | `--foreground` | 16.3 / 14.5 / 13.5 / 12.2 |
| `muted` | #b1b4bc | `--muted-foreground` | 9.7 / 8.7 / 8.1 / 7.3 |
| `faint` | #8b8f99 | between `--dim` and muted, raised to pass AA | 6.2 / 5.5 / 5.2 / 4.7 |
| `accent` / `cyan` / `info` | #75cdff | `--accent`, `--info`, `--ring` | 11.5 / 10.2 / 9.5 / 8.6 |
| `primary` (button) | #3860ff, hover #2a4ff5 | `--primary` | `on-primary` #f7f8fa: 4.6 (hover 5.9) |
| `up` | #24d389 | `--positive` | 10.3 / 9.2 / 8.6 / 7.8 |
| `down` | #ff5a6e | `--negative` | 6.7 / 5.9 / 5.5 / 5.0 |
| `amber` | #ffe454 | `--warning` | 15.8 / 14.1 / 13.1 / 11.9 |
| `model` / `violet` | #ab8fff | `--violet-300` | 7.8 / 6.9 / 6.4 / 5.8 |
| `warn-bg` / `-edge` / `-title` / `-text` | #1d1c14 / #5c5426 / #fff0c2 / #efe9d6 | `--warning-bg` on page | title 15.1, text 14.1 |

Every text colour passes WCAG AA (4.5:1) on every surface. `ink` text on the `accent`, `up` and `text` fills is 10:1 or better.

Type:
- Display (h1/h2): **Plus Jakarta Sans** 500–800. TM's own display face, Codec Pro, is commercial, and Plus Jakarta Sans is the fallback their font stack names.
- Body: Inter. Numbers and labels: JetBrains Mono. These are the same faces TM uses.
- All of them come from Google Fonts, which the CSP already allows.

Radius:
- The rounded-* classes in the markup apply: cards `rounded-[18px]`, tiles `rounded-xl`, and buttons `rounded-lg` (added to `BUTTON_BASE`; the default theme still flattens it).
- Form fields without a radius class get 0.5rem from a base-layer rule.

Not themed:
- `components/charts.tsx` and the `SOURCE_META`/venue colours in `idt.ts` hard-code hex values. They are close enough in both themes.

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
| OddsBlock, OddsCard, OddsChip, OddsSparkline | Odds.tsx | "what the market thinks": order tickets, asset Overview, list rows; helpers in `odds.ts` |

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
- No YES/NO prices in the market list rows. A row may carry one odds chip (`↑ 54%`, the likelier direction at the next resolution, with an info/model dot for the source), fetched only once the row is on screen (`components/Odds.tsx`).
- No prominent prediction widgets on the wallet home; at most one small link card.
