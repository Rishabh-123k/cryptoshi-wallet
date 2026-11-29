import { describe, expect, it } from "vitest";
import { holdingPulse, oddsKeyId, pulsePick, watchPulse } from "./pulse.ts";

const h = (symbol: string, value: number | null, extra: Partial<Parameters<typeof holdingPulse>[0][number]> = {}) => ({
  symbol,
  name: symbol,
  icon: null,
  cash: false,
  stable: false,
  total: "1",
  value,
  underlying: null,
  asset_class: null,
  ...extra,
});

describe("holdingPulse", () => {
  it("maps a stock token to its underlying and BTC/ETH wrappers to the crypto ladders", () => {
    const items = holdingPulse([
      h("AAPLX", 50, { underlying: "AAPL", asset_class: "stock" }),
      h("CBBTC", 40),
      h("WETH", 30, { underlying: "ETH", asset_class: "crypto" }),
    ]);
    expect(items.map((i) => [i.symbol, i.key])).toEqual([
      ["AAPLX", { kind: "stock", underlying: "AAPL" }],
      ["CBBTC", { kind: "crypto", asset: "BTC" }],
      ["WETH", { kind: "crypto", asset: "ETH" }],
    ]);
  });

  it("orders by value, caps at max and gives one slot per underlying", () => {
    const items = holdingPulse(
      [
        h("AAPLON", 10, { underlying: "AAPL", asset_class: "stock" }),
        h("AAPLX", 90, { underlying: "AAPL", asset_class: "stock" }),
        h("WBTC", 20),
        h("CBBTC", 80),
        h("NVDAX", 70, { underlying: "NVDA", asset_class: "stock" }),
        h("TSLAX", 60, { underlying: "TSLA", asset_class: "stock" }),
      ],
      3,
    );
    expect(items.map((i) => i.symbol)).toEqual(["AAPLX", "CBBTC", "NVDAX"]);
  });

  it("skips cash, stables, empty balances and tokens nothing prices", () => {
    const items = holdingPulse([
      h("USDC", 100, { cash: true }),
      h("PYUSD", 90, { stable: true }),
      h("NVDAX", 80, { underlying: "NVDA", asset_class: "stock", total: "0" }),
      h("SOL", 70, { underlying: "SOL", asset_class: "crypto" }),
      h("AAPLX", 60), // an unlisted stock token: no underlying from the server, so no guess
      h("ETH", 5),
    ]);
    expect(items.map((i) => i.symbol)).toEqual(["ETH"]);
  });
});

describe("watchPulse / pulsePick", () => {
  const watch = [
    { symbol: "TSLAX", name: "Tesla xStock", underlying: "TSLA", asset_class: "stock" },
    { symbol: "PENGU", name: null, underlying: "PENGU", asset_class: "crypto" },
    { symbol: "CBBTC", name: null, underlying: "BTC", asset_class: "crypto" },
  ];

  it("maps watchlist entries and falls back to the symbol for a missing name", () => {
    expect(watchPulse(watch).map((i) => [i.name, oddsKeyId(i.key)])).toEqual([
      ["Tesla xStock", "stock:TSLA"],
      ["CBBTC", "crypto:BTC"],
    ]);
  });

  it("prefers holdings and uses the watchlist only when no holding is priceable", () => {
    expect(pulsePick([h("ETH", 5)], watch)).toMatchObject({ from: "holdings", items: [{ symbol: "ETH" }] });
    expect(pulsePick([h("USDC", 100, { cash: true })], watch)).toMatchObject({ from: "watchlist", items: [{ symbol: "TSLAX" }, { symbol: "CBBTC" }] });
    expect(pulsePick([], undefined)).toEqual({ from: "watchlist", items: [] });
  });
});
