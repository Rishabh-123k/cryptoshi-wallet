## Decisions (user, 2026-11-26)
- **Pitch adopted:** a 24/7 self-custodied stocks+crypto wallet, with prediction odds as the differentiator. Tagline: "Any stock, any hour, from your own wallet. Know the odds before you buy."
- **Not an "everything app".** Budgeting is out, except one wallet-native money feature: **Jars** (Wise-style).
  - Jars are named pots of cash set aside from the wallet's USDC balance, each with an optional goal and progress.
  - They are a ledger allocation on the customer record. No new on-chain accounts are created.
  - Money in jars is excluded from "available to trade", and the trade ticket warns before a trade would dip into it.
- **Ask and Shifts are hidden** from the nav. Their routes redirect to /predictions. The code stays.
- All other MUST/SHOULD items below are accepted. Submission logistics are deferred.

# cryptoshi: product direction

Written 2026-11-26 (product-agent). This doc is for making decisions; no code was changed. The deadline is **Sun 2026-11-29 23:59 UTC (6:59 pm ET)**, which is about 70 hours away.

---

## 1. Hackathon brief

**Event:** "True Markets: Call for Builders", tagline *Build the Next Trading App*. It is virtual, runs on DevSpot, has a single challenge and no tracks.
- Page: https://truemarkets.devspot.app/ (canonical https://devspot.app/hackathons/91). The page renders in JS; the facts below come from the page's embedded data payload.
- Official rules PDF: https://auth.devspot.app/storage/v1/object/public/hackathon-images/resource-images/hackathon_91_rules/49022d6d-4e8b-4dd6-b92d-21b38e1ad058.pdf
- Discord: https://discord.gg/ywqCWyGfY · Host: Marisa McKnight (marisa.mcknight@truemarkets.co)

**Prompt (verbatim, from the DevSpot description):**
> "Are you building the next-generation fintech app? A neobrokerage? An AI financial advisor? If you're building anything that invests or trades, come build with us. Everything is moving to the app layer. Just as stablecoins brought the dollar everywhere, we want you to bring U.S. stocks — and more — everywhere. Over the next 4 weeks, we're challenging builders to integrate the True Markets Gateway API into their app and take it live."

The DevSpot tech tags are `defi`, `payments` and `ai-agents`.

| Item | Fact | Source |
|---|---|---|
| Start | 2026-10-26 | DevSpot data, rules §4 |
| **Join and submit deadline** | **2026-11-29 23:59 UTC**. The DevSpot timestamp decides; email entries are not accepted. | DevSpot data (`deadline_to_submit`, `deadline_to_join`), rules §3, §14 |
| Judging | 2026-11-30 to 2026-12-13. `use_judge_bot: true`, and the rules allow "automated or AI-assisted judging tools". | DevSpot data, rules §10 |
| Winners | 2026-12-14 | rules §4 |
| Office hours | Fridays 10:00 ET in the TM Discord. **The last one is Fri 2026-11-27, 10:00 ET.** | rules §4 |
| Team | 1 to 5 people | DevSpot data |
| Prizes | 1st $1,000 · 2nd $500 · 3rd $250 (total $1,750). No tracks or sponsor bounties. | rules §11 |
| Required API | **True Markets Gateway API**, integrated live on at least one surface. "Non-working or absent Gateway integration" is grounds for disqualification. | rules §1, §6, §15 |

**Judging criteria (rules §10):** "Projects may be evaluated based on factors including":
1. Technical implementation
2. Creativity and originality
3. Design and user experience
4. Quality of integration with sponsor technologies
5. Completeness of submission
6. Demo quality

*Unverified:* a web search attributes "UI/UX, production readiness, and uniqueness" to an organiser LinkedIn post. I couldn't open that post. It is consistent with the rules but not authoritative.

**Submission requirements (rules §5):**
- Required on DevSpot: project name; team details; a summary of the app and the user problem; **the surface where the Gateway is integrated**; and **a working demo link reviewers can access**.
- "Should" items: a source repo link; README or setup docs; and **how to exercise or verify the Gateway integration**.
- A demo video is **not explicitly required**. It is effectively needed anyway, because "demo quality" is a criterion and live trading can't be handed to reviewers.
- Rules §6 (existing code): pre-existing code is allowed, but teams must "identify material new work and disclose relevant pre-existing components". **We forked TM's own Tensho example, and the judges will recognise it.**
- Rules §7 and §13: AI coding tools are allowed. Teams must use safeguards and risk limits, and must **not fabricate demo activity**. Anything simulated (DRY_RUN) has to be labelled as simulated.

**Example ideas from TM:** a neobrokerage, an AI financial advisor, investing or trading apps, and trading bots (unverified, from search). The Gateway docs' use cases are neobanks ("buy crypto and tokenized stocks next to their cash balance"), fintech and payment apps, wallets and brokerages. One listed entry, "Stow", is built on the Gateway (unverified, from search snippets; not inspected).

### True Markets: what they sell and what they'd want showcased
- **Company:** non-custodial trading and settlement infrastructure across CeFi and DeFi (CEO Vishal Gupta). Keys are held in a Turnkey TEE, with qualified custody via Paxos. It runs on Solana, Base, Arbitrum and Bitcoin, with sponsored gas, fees of 0–20 bp, and 24/7 settlement. Sources: https://truemarkets.co/gateway, https://docs.truemarkets.co/
- **Tokenised equities:** TM launched its own on-chain order books in Oct 2026, starting with NVDAc/USDC with TSLAc next, for **non-US clients only**. Its pitch is "best execution" and fixing **"unanchored pricing"**, where a tokenised stock drifts from the real share price off-hours. Source: https://www.financemagnates.com/cryptocurrency/true-markets-launches-tokenized-equity-trading-starting-with-nvidia/
- **Gateway surface** (checked against `gateway.yaml` v1.62.0 on 2026-11-26):
  - Users and wallets: one Solana and one EVM wallet per user, with `TM-On-Behalf-Of`.
  - Quotes; market and limit orders; modify and cancel.
  - Transfers.
  - **Ramps:** onramp via `COINBASE | PAYPAL | APPLE_PAY | GOOGLE_PAY`, offramp to Coinbase or PayPal (`POST /ramps`, which returns a provider `redirect_url`).
  - Custody allocations (DeFi to CeFi).
  - Balances, portfolio, transactions.
  - **Perps** via Hyperliquid (`hypercore-perp`, with TP/SL triggers).
  - SSE account events (order, transfer and ramp).
  - Asset catalog: about 2,078 stock listings plus crypto.
  - **Paper trading** (`/paper/deposits`, `/paper/withdrawals`) exists **only on UAT** (`api.uat.truemarkets.co`) and returns 404 on prod.
- **The API does not support:** recurring or scheduled orders, bank transaction or spending data, cards, yield/earn endpoints (yield appears in marketing only; there is no endpoint in the spec), or budgets.
- **What TM wants showcased:** the Gateway taken *live* in a real consumer surface; stocks "everywhere" (outside US hours and outside US brokerages); best execution and price protection; non-custodial custody; and the payments and agents angles (tags `payments` and `ai-agents`, plus the TM MCP and CLI).

---

## 2. Candidate framings

### A. "The everything money app": budgeting, trading and predictions in one place
- **Pitch and user:** "Budget, invest and bet on your views in one app." The user is a Gen-Z first-time investor.
- **Fit:** creativity is medium. On sponsor integration it is **weak**, because the budgeting half has no TM data behind it (no spending, card or bank feed), so it would be hand-entered or need Plaid. Completeness and production readiness are poor, since three half-products would be built in three days.
- **Exists vs needed:** trading and predictions exist. Budgeting is 0% built and would need a new data source.
- **Risks:** it dilutes the "Gateway taken live" story. It reads as a feature list. It contradicts the user's "predominantly a trading wallet" rule. AI judges will score the unfinished half.
- **3-minute demo:** three tours of three products, with no single wow moment.

### B. "A trading wallet with a second opinion": prediction-market-informed trading
- **Pitch and user:** "Before you buy, see what the prediction markets think." Example: *"NVDA above $190 by Friday: 58% (Polymarket)"* inside the buy ticket. The journal then scores your calls. The user is a retail trader who already watches Kalshi or Polymarket.
- **Fit:** creativity and originality are **high**, because nobody else will fuse implied distributions with a TM order ticket. Integration is good (real orders on stocks and crypto) and the design is distinctive.
- **Exists vs needed:** the ladder, YES/NO contracts, view trades, journal and market|model badges already exist. Still needed: an odds strip *inside* QuickTrade/Overview so the feature sits in the trading flow rather than in a separate tab; storage moved off Snowflake; and deployment.
- **Risks:** it can read as gambling. Model-fallback odds are only as good as realized volatility. If odds dominate the UI, it violates the user's "predictions are secondary" rule.
- **3-minute demo:** strong. Open NVDA, see the odds, buy, then show the journal.

### C. "Stocks for crypto natives": a 24/7 self-custodied stock wallet
- **Pitch and user:** "Own Apple at 2 am on a Sunday, from a wallet you control, paid in USDC." The user is a crypto holder outside the US who wants equity exposure without a broker.
- **Fit:** it echoes TM's own thesis almost word for word ("bring U.S. stocks everywhere", non-custodial, best execution). Integration is **highest**, using the stock catalog across 4 issuers, quotes and on-chain settlement. Originality is **low on its own**, because Tensho, TM's example, is already a wallet.
- **Exists vs needed:** the catalog grouped by underlying, the issuer listings, QuickTrade and P&L all exist. Still needed: an issuer-price comparison ("best listing"), and a premium or discount versus the reference price (TM's "unanchored pricing" story).
- **Risks:** **stocks are geo-blocked from the US**, so a US machine gets `country_restricted` on every live stock order. Without differentiation it looks like "Tensho plus stocks".
- **3-minute demo:** a clean flow, but the stock buy will be labelled *simulated* unless the region or UAT question is solved.

### D. "AI money copilot": an agent that trades through the Gateway
- **Pitch and user:** "Tell it your view and it sizes and places the trade." This matches TM's `ai-agents` tag.
- **Fit:** creativity is high and it fits the theme. Technical risk is **high**.
- **Exists vs needed:** Ask is built on Snowflake Cortex, and **the Snowflake trial has ended**, so Ask is dead. Grok sentiment depends on X. It would need a new LLM backend, tool-calling over the order flow, and guardrails (rules §7).
- **Risks:** an autonomous trading demo with real funds, a 3-day build, and an "AI advisor" scope that every other team will also pitch.
- **3-minute demo:** impressive if it works, fatal if it hallucinates on stage.

---

## 3. Recommendation: **C as the product, B as the edge**

**Tagline:** **"Any stock, any hour, from your own wallet. Know the odds before you buy."**

**Positioning:** cryptoshi is a non-custodial trading wallet for crypto and about 2,000 tokenised US stocks, built on the TM Gateway. It is open 24/7 and settles on-chain. One difference sets it apart from every other wallet: each asset carries a **market-implied second opinion**, the odds that prediction markets (or our volatility model, clearly labelled) put on the price by Friday. Each trade can be logged as a call that the journal scores later. The wallet is the product, and the odds are the reason to remember it.

**Does "everything app" help? No, it dilutes.**
- The judges score Gateway integration quality, completeness and demo quality. "Everything" invites the question "what's finished?"
- The TM API has no spending data, so budgeting would be the one pillar that isn't TM-powered.
- It contradicts the user's own wallet-first rule.
- Use "everything" as a *roadmap* line on the last slide at most ("next: ramps, DCA, perps; the stock account for the app layer").

**If some "money app" flavour is wanted, the minimum credible set is TM-native only:**
| Feature | TM support | Verdict |
|---|---|---|
| Cash vs invested split on the wallet home (USDC = cash) | `/portfolio`, `/balances` (already used) | **Yes:** about 1 h, essentially copy |
| Card or Apple Pay top-up | `POST /ramps` onramp (APPLE_PAY, GOOGLE_PAY, COINBASE, PAYPAL) | **SHOULD:** genuine "payments" integration; provider preconditions (phone verification, limits) may block a live demo |
| Cash out to PayPal or Coinbase | offramp (`/ramps` → prepare → execute) | Only if the onramp lands first |
| Recurring buy (DCA) | **Not supported**; we would need our own scheduler placing market orders with the server-held signer | Later or roadmap. Real-funds automation is risky to ship in 3 days. |
| Spending categories, budgets, goals | **No data source** | **Cut** |

---

## 4. Scope for the remaining ~70 h

Effort is in focused hours for one agent or developer. Routes are web routes in `idt/app/web/src/main.tsx`.

### MUST (demo-critical)
| # | Item | Effort | Screens and routes |
|---|---|---|---|
| M1 | **SQLite fallback for the engine store** (snapshots and evidence, journal, views). Without it, BTC/ETH can't be confirmed and Journal shows "storage offline". | 4–6 h | `/trade` (BTC/ETH), `/journal`, `/asset/:symbol?tab=predictions`; engine `idt/idt/store/` |
| M2 | **Public demo URL** with a reviewer login (seeded demo account, DRY_RUN on, caps on). Use Docker or compose for Node plus the Python engine. The signer key and API key stay server-side and must not be in the repo. | 3–5 h | all routes; `/login` |
| M3 | **One real, tiny live trade** (for example a $2 SOL buy) from a funded wallet, visible in Activity with an explorer link and captured on video. This proves "taken live" without fabricating anything. | 1 h | `/activity`, `/asset/SOL` |
| M4 | **"Second opinion" odds strip** in the QuickTrade drawer and on the asset Overview: one line, e.g. "58% NVDA > $190 by Fri · Polymarket" or "· model". It links to the Predictions tab. *Updated 2026-11-29 at the user's request:* list rows also get one compact chip ("54% odds ↑"), and tickets get a fuller odds block. | 3 h | `components/QuickTrade.tsx`, `/asset/:symbol` |
| M5 | **Hide dead features from the nav**: Ask (Cortex is gone) and Shifts (Grok/Snowflake). Keep the routes but drop the nav items. | 0.5 h | `AppShell.tsx` nav; `/predictions/ask`, `/predictions/shifts` |
| M6 | **Honest simulation labelling:** every DRY_RUN or simulated fill says so in the ticket, the SettlementNotice and Activity (rules §7, §13). Audit, don't rebuild. | 1 h | QuickTrade, `/trade`, `/activity` |
| M7 | **Judge-facing README** covering: what's new vs Tensho (§6 disclosure), a table of where the Gateway is integrated (endpoints to features), how to verify (demo login, DRY_RUN, the live tx hash), and the US stock restriction. AI judges read this. | 2 h | `idt/app/README.md` |
| M8 | **Demo video (3 min) and DevSpot submission** | 3 h | n/a |

That is about 18–22 h of MUST work.

### SHOULD
| # | Item | Effort | Screens and routes |
|---|---|---|---|
| S1 | **Best-listing comparison** on asset Overview: AAPLX vs AAPLON vs AAPLC price, chain and orderable, with the cheapest highlighted. Speaks to TM's best-execution story. | 3 h | `/asset/:symbol` (issuer listings card) |
| S2 | **Apple Pay / Coinbase onramp** on Add funds via `POST /ramps`, falling back to the existing deposit address. | 3–4 h | `/add-funds` |
| S3 | **Live order and transfer status via SSE `/v1/events`** instead of polling. Deeper integration, and it reads well in the README. | 2 h | QuickTrade, `/activity` |
| S4 | Wallet home: cash vs invested split and a P&L headline | 1–2 h | `/` |
| S5 | Off-hours badge: "US market closed, trading 24/7 on-chain" on stock pages. This makes the 24/7 claim visible. | 1 h | `/asset/:symbol`, `/markets` |

### CUT (exists or tempting, but distracts)
| Item | Why |
|---|---|
| Ask (`/predictions/ask`) | Snowflake Cortex is gone. Rebuilding it on another LLM is a new feature, not polish. |
| Shifts (`/predictions/shifts`) | Depends on Grok/X and Snowflake. Leave it out of the demo. |
| `/predictions` BTC/ETH distribution terminal as a headline | Keep the route; the odds strip and Predictions tab carry the story. |
| Budgeting: categories, budgets, goals | No TM data, and it dilutes the pitch (see §3). |
| Recurring buys / DCA | No API support. Real-funds automation is too risky for 3 days. Roadmap slide only. |
| Perps / Hyperliquid, limit orders on 14 CeFi listings | Available in the API, but off-message and adds risk. |
| Figma work and keyboard-shortcut polish | Doesn't move any criterion now. |

---

## 5. Demo script (about 3:00)

| Time | Beat | Screen |
|---|---|---|
| 0:00–0:15 | **Hook:** "It's Sunday night. The stock market is closed, and I want Nvidia." Show the clock or calendar. | Wallet home `/` |
| 0:15–0:35 | **Wallet:** "cryptoshi is a self-custodied wallet on the True Markets Gateway: crypto plus about 2,000 tokenised US stocks from xStocks, Ondo, Coinbase and Robinhood." Show the balance, cash vs invested and holdings. | `/` |
| 0:35–1:05 | **Browse:** search NVDA in Markets, open it, show one underlying across issuers (best listing, S1) and live candles. | `/markets` → `/asset/NVDA` |
| 1:05–1:40 | **Second opinion:** open QuickTrade. "Before I buy, the odds strip says prediction markets put 58% on NVDA above $190 by Friday (Polymarket)." Point at the market/model badge. Enter $25 and see the live Gateway quote and fee. | QuickTrade drawer |
| 1:40–2:05 | **Execute:** confirm. Under DRY_RUN this says *simulated*, and the narration says why: stocks are geo-restricted from the US. Cut to the **real** pre-recorded SOL buy: confirm → settled → Activity → Solscan tx. "This is mainnet: prepare, sign, execute through the Gateway." | QuickTrade → `/activity` |
| 2:05–2:30 | **Make it a call:** on the Predictions tab, log a YES view and show the Journal with past calls resolved against TM spot. | `/asset/NVDA?tab=predictions` → `/journal` |
| 2:30–2:45 | **Money in and out:** Send with the address book, Add funds (Apple Pay onramp if S2 shipped). | `/send`, `/add-funds` |
| 2:45–3:00 | **Close:** "Gateway endpoints used: users, assets, quotes, orders, transfers, portfolio, transactions, market data (and ramps and events). Any stock, any hour, from your own wallet, and you know the odds before you buy." | Title card |

### Submission checklist (DevSpot, before **Sun 29 Nov 23:59 UTC / 6:59 pm ET**)
- [ ] Every team member has joined the challenge on DevSpot. The join deadline equals the submit deadline.
- [ ] Project name, team details, a 2–3 sentence problem and summary
- [ ] **"Where the Gateway is integrated"** section: list the surfaces and endpoints
- [ ] **Working demo link** plus reviewer credentials, with a note that DRY_RUN is on
- [ ] Public repo link. Before publishing, check that `.secrets/`, `data/wallet-signer-key`, `data/customers.json` and `.env` are not tracked.
- [ ] README: setup, how to verify the Gateway integration, the real tx hash, the pre-existing code disclosure (Tensho fork; list the new work)
- [ ] Demo video link (about 3 min)
- [ ] Screenshot of the DevSpot confirmation saved (rules §14: confirming submission is on us)

---

## 6. Open questions for the user
1. **US stock restriction:** live stock orders are refused from US servers. Should we ask TM at **Friday 27 Nov 10:00 ET office hours** (the last one) for UAT paper-trading access, which would let reviewers place real stock orders on paper legitimately, or for guidance on demoing stocks? I recommend **not** hosting in a non-US region just to get around the block without TM's OK.
2. **Hosting:** where does the demo URL live (Fly, Render, a VPS)? Will you fund a demo wallet for the one real crypto trade, and with how much?
3. **Budgeting:** are you OK dropping it to a roadmap line, keeping at most cash vs invested and an onramp?
4. **Ask/AI:** cut it for the submission, or spend about 4 h rebuilding Ask on another LLM provider (risky, and competes with M1/M2)?
5. **Is the Grok/X key still live?** If not, Shifts stays hidden.
6. **Team:** who else is on the DevSpot team, and is everyone registered?
7. **Repo:** can the repo be public? Rules §9 encourages it, and reviewers need access.
