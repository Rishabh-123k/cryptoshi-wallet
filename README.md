# cryptoshi

**Any stock, any hour, from your own wallet. Know the odds before you buy.**

A self-custodied trading wallet for crypto and tokenised US stocks, built on the True Markets Gateway API, with prediction-market odds next to every trade. Submitted to True Markets' "Call for Builders" hackathon.

- **Start here: [idt/app/README.md](idt/app/README.md)**. It covers what's new versus the True Markets Tensho example we forked, a table mapping Gateway endpoints to features, the architecture, how to run it, safety, and known limitations.
- Demo: https://cryptoshi.fly.dev (reviewer login shown on the sign-in page; dry run, orders simulated) · Live mainnet trade: `<LIVE_TX_HASH>`
- Layout: `idt/app` (web and Node server, a Tensho fork), `idt/idt` (Python prediction-market engine), `idt/docs` (API contract and product notes), `CHANGELOG.md` (every change).
