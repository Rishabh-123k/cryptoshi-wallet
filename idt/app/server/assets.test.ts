import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assets, loadAssets, underlyingOf } from "./assets.ts";
import { assetItem as asset } from "./testing.ts";
import type { AssetItem, Page } from "./tm/types.ts";

function page(...items: AssetItem[]): () => Promise<Page<AssetItem>> {
  return async () => ({ data: items, pagination: { next_cursor: null, limit: 100 } });
}

const LISTED = [
  asset("USDC", "solana"),
  asset("USDC", "base"),
  asset("USDC", "ethereum"),
  asset("SOL"),
  asset("PENGU"),
  asset("AERO", "base"),
  asset("AERO", "solana"),
];

describe("loadAssets", () => {
  it("resolves each configured token on its own chain", async () => {
    await loadAssets(page(...LISTED));

    expect(assets.tradeable().map((a) => a.id)).toEqual(["SOL-solana", "PENGU-solana", "AERO-base"]);
  });

  it("holds USDC as cash on every chain it trades, and only those", async () => {
    await loadAssets(page(...LISTED));

    const cash = assets.all().filter((a) => assets.isCash(a));

    expect(cash.map((a) => a.id)).toEqual(["USDC-solana", "USDC-base"]);
    expect(assets.isCash(assets.byId("SOL-solana")!)).toBe(false);
  });

  it("looks assets up by id and symbols up by address", async () => {
    await loadAssets(page(...LISTED));

    expect(assets.byId("AERO-base")?.chain).toBe("base");
    expect(assets.byId("USDC-ethereum")).toBeUndefined();
    expect(assets.symbolOf("PENGU-mint")).toBe("PENGU");
    expect(assets.symbolOf("unknown-mint")).toBe("unknown-mint");
  });

  it("fails naming a token that is not listed on its chain", async () => {
    const load = loadAssets(page(asset("USDC", "solana"), asset("USDC", "base"), asset("SOL"), asset("PENGU")));

    await expect(load).rejects.toThrow("Unknown token AERO on base");
  });
});

// Real listings from GET /v1/gateway/assets?asset_class=stock, captured 2026-11-26.
const STOCK_FIXTURE = JSON.parse(readFileSync(new URL("../../fixtures/truemarkets_assets_stock.json", import.meta.url), "utf8")) as Page<AssetItem>;

describe("underlyingOf", () => {
  it("strips each issuer's suffix", () => {
    expect(underlyingOf("AAPLX", "xstocks", "stock")).toBe("AAPL");
    expect(underlyingOf("AAPLON", "ondo", "stock")).toBe("AAPL");
    expect(underlyingOf("NVDAon", "ondo", "stock")).toBe("NVDA");
    expect(underlyingOf("AAPLC", "coinbase", "stock")).toBe("AAPL");
    expect(underlyingOf("AAPLC-USDC", "coinbase", "stock")).toBe("AAPL");
    expect(underlyingOf("NFLXX", "xstocks", "stock")).toBe("NFLX");
    // Robinhood lists bare tickers, some of which end in X or C.
    expect(underlyingOf("NFLX", "robinhood", "stock")).toBe("NFLX");
    expect(underlyingOf("CBBTC")).toBe("BTC");
  });

  it("agrees with the real catalog: every multi-issuer group is one company", () => {
    const groups = new Map<string, Set<string>>();
    for (const a of STOCK_FIXTURE.data) {
      const u = underlyingOf(a.symbol, a.issuer, "stock");
      groups.set(u, (groups.get(u) ?? new Set()).add(a.issuer!));
    }
    expect(STOCK_FIXTURE.data).toHaveLength(2078);
    for (const t of ["AAPL", "TSLA", "NVDA", "SPY", "QQQ"]) expect(groups.get(t)!.size).toBeGreaterThanOrEqual(3);
    // Every suffixed issuer's symbol really ends in its suffix, so stripping never eats a ticker letter.
    for (const a of STOCK_FIXTURE.data) {
      const suffix = { xstocks: "X", ondo: "ON", coinbase: "C" }[a.issuer as string];
      if (suffix) expect(a.symbol.toUpperCase().endsWith(suffix), a.symbol).toBe(true);
    }
  });
});

describe("stock catalog allowlist", () => {
  const withStocks = (options?: { assetClass?: string }) =>
    Promise.resolve(options?.assetClass ? STOCK_FIXTURE : { data: LISTED, pagination: { next_cursor: null, limit: 100 } });

  it("allows on-chain listings it holds USDC for, and says why the rest aren't", async () => {
    await loadAssets(withStocks);
    const entry = (symbol: string, venue = "defi") => assets.entry(assets.stocks().find((a) => a.symbol === symbol && a.venue === venue)!);

    expect(assets.stocks()).toHaveLength(2078);
    expect(entry("AAPLX")).toMatchObject({ underlying: "AAPL", issuer: "xstocks", chain: "solana", orderable: true });
    expect(entry("AAPLC")).toMatchObject({ chain: "base", orderable: true });
    expect(entry("AAPLC", "cefi").unavailable_reason).toMatch(/CeFi/);
    expect(entry("AMZN").unavailable_reason).toMatch(/no USDC on robinhood/);
    expect(assets.listings("AAPL").map((l) => l.symbol).sort()).toEqual(["AAPLC", "AAPLC", "AAPLON", "AAPLX"]);
    expect(assets.bySymbol("AAPLC")[0]!.orderable).toBe(true);
    expect(assets.entry(assets.byId("USDC-solana")!).orderable).toBe(false);
    expect(assets.entry(assets.byId("SOL-solana")!).orderable).toBe(true);
  });

  it("keeps the crypto catalog when the stock list is down", async () => {
    const warn = console.warn;
    console.warn = () => {};
    await loadAssets((o) => (o?.assetClass ? Promise.reject(new Error("down")) : page(...LISTED)()));
    console.warn = warn;

    expect(assets.stocks()).toEqual([]);
    expect(assets.tradeable()).toHaveLength(3);
  });
});
