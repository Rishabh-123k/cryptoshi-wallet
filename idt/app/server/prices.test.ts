import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prices, setBatchFetcher, startDemandPoller, startPricePoller, stopPricePoller } from "./prices.ts";
import type { BatchPriceHistoryResponse, MarketDataSelector, PriceHistoryResponse, PriceResponse } from "./tm/types.ts";

function history(symbol: string, ...values: string[]): PriceHistoryResponse {
  return {
    symbol,
    window: "24h",
    resolution: "5m",
    points: values.map((price, i) => ({ t: `2026-09-24T10:${String(i).padStart(2, "0")}:00Z`, price })),
  };
}

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  stopPricePoller();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("startPricePoller", () => {
  it("serves the last point and the 24h change", async () => {
    const fetchHistory = vi.fn(async (symbol: string) => history(symbol, "100", "104.5", "110"));

    startPricePoller(["SOL"], 15_000, fetchHistory);
    await vi.advanceTimersByTimeAsync(0);

    expect(prices.get("SOL")).toEqual({ price: "110", change_24h: "0.1000", as_of: "2026-09-24T10:02:00Z" });
  });

  it("reads null for a symbol that never priced", async () => {
    const fetchHistory = vi.fn(async (symbol: string) => {
      if (symbol === "PENGU") throw new Error("unavailable");
      return history(symbol);
    });

    startPricePoller(["SOL", "PENGU"], 15_000, fetchHistory);
    await vi.advanceTimersByTimeAsync(0);

    expect(prices.get("SOL")).toEqual({ price: null, change_24h: null, as_of: null });
    expect(prices.get("PENGU")).toEqual({ price: null, change_24h: null, as_of: null });
  });

  it("keeps the previous value through a failure streak and logs it once", async () => {
    const fetchHistory = vi
      .fn<(symbol: string) => Promise<PriceHistoryResponse>>()
      .mockResolvedValueOnce(history("SOL", "100", "110"))
      .mockRejectedValue(new Error("unavailable"));

    startPricePoller(["SOL"], 15_000, fetchHistory);
    await vi.advanceTimersByTimeAsync(30_000);

    expect(fetchHistory).toHaveBeenCalledTimes(3);
    expect(prices.get("SOL").price).toBe("110");
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("polls every symbol again after each interval", async () => {
    const fetchHistory = vi.fn(async (symbol: string) => history(symbol, "1", "1"));

    startPricePoller(["SOL", "PENGU", "USDC"], 15_000, fetchHistory);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchHistory).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(15_000);

    expect(fetchHistory).toHaveBeenCalledTimes(6);
    expect(fetchHistory.mock.calls.slice(3).map(([s]) => s)).toEqual(["SOL", "PENGU", "USDC"]);
  });
});

describe("on-demand batch prices", () => {
  const batch = (selector: MarketDataSelector): BatchPriceHistoryResponse => ({
    window: "24h",
    resolution: "1h",
    results: ("assetIds" in selector ? selector.assetIds : selector.symbols).map((key) => ({
      asset_id: "assetIds" in selector ? key : undefined,
      // Market data answers with its own symbol; the request's key decides where the quote is filed.
      symbol: "assetIds" in selector ? "WHATEVER" : key,
      points: [
        { t: "2026-11-26T00:00:00Z", price: "100" },
        { t: "2026-11-26T23:00:00Z", price: "101" },
      ],
    })),
  });

  it("prices wanted symbols by economic id in batches of 50, and symbols without one by symbol", async () => {
    const fetchBatch = vi.fn(async (s: MarketDataSelector) => batch(s));
    setBatchFetcher(fetchBatch);
    const keys = Array.from({ length: 60 }, (_, i) => ({ symbol: `S${i}X`, economic_asset_id: `e${i}` }));

    await prices.want([...keys, { symbol: "BARE" }]);

    expect(fetchBatch).toHaveBeenCalledTimes(3);
    expect((fetchBatch.mock.calls[0]![0] as { assetIds: string[] }).assetIds).toHaveLength(50);
    expect(fetchBatch.mock.calls[2]![0]).toEqual({ symbols: ["BARE"] });
    expect(prices.get("s0x")).toEqual({ price: "101", change_24h: "0.0100", as_of: "2026-11-26T23:00:00Z" });
    expect(prices.get("BARE").price).toBe("101");
  });

  it("doesn't refetch what is already priced, or retry an unpriced symbol on every read", async () => {
    const fetchBatch = vi.fn(async (): Promise<BatchPriceHistoryResponse> => ({ window: "24h", resolution: "1h", results: [] }));
    setBatchFetcher(fetchBatch);

    await prices.want([{ symbol: "GHOST" }]);
    await prices.want([{ symbol: "GHOST" }]);

    expect(fetchBatch).toHaveBeenCalledTimes(1);
  });

  it("polls wanted and pinned symbols until demand lapses", async () => {
    const fetchBatch = vi.fn(async (s: MarketDataSelector) => batch(s));
    startDemandPoller({ intervalMs: 20_000, fetchBatch, pinned: () => [{ symbol: "PINNED" }] });
    await prices.want([{ symbol: "SEEN", economic_asset_id: "e-seen" }]);
    fetchBatch.mockClear();

    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchBatch.mock.calls.map(([s]) => s)).toEqual([{ assetIds: ["e-seen"] }, { symbols: ["PINNED"] }]);

    fetchBatch.mockClear();
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(fetchBatch.mock.calls.at(-1)![0]).toEqual({ symbols: ["PINNED"] });
  });
});

describe("summary fallback when price history has no points", () => {
  const summary = (symbol: string, open24: string, close: string): PriceResponse => ({
    symbol,
    candles: [
      { interval: "24h", openPrice: open24, closePrice: close, highPrice: close, lowPrice: open24 },
      { interval: "30s", openPrice: close, closePrice: close, highPrice: close, lowPrice: close },
    ],
  });

  it("prices a polled symbol from /prices when its history 404s", async () => {
    const fetchHistory = vi.fn(async () => {
      throw new Error("no price data found");
    });
    const fetchSummary = vi.fn(async (s: string) => summary(s, "1700", "1643.22"));
    startPricePoller(["ETH"], 15_000, fetchHistory, fetchSummary);
    await vi.advanceTimersByTimeAsync(0);
    expect(prices.get("ETH").price).toBe("1643.22");
    expect(prices.get("ETH").change_24h).toBe("-0.0334");
    expect(warn).not.toHaveBeenCalled();
  });

  it("falls back per symbol for batch entries without points", async () => {
    const fetchBatch = vi.fn(async (): Promise<BatchPriceHistoryResponse> => ({
      window: "24h",
      resolution: "1h",
      results: [
        { symbol: "CBBTC", points: [{ t: "2026-11-29T00:00:00Z", price: "59000" }, { t: "2026-11-29T01:00:00Z", price: "59300" }] },
        { symbol: "AAPLX" },
      ],
    }) as BatchPriceHistoryResponse);
    const fetchSummary = vi.fn(async (s: string) => summary(s, "350", "360"));
    setBatchFetcher(fetchBatch, fetchSummary);
    await prices.want([{ symbol: "CBBTC" }, { symbol: "AAPLX" }]);
    expect(prices.get("CBBTC").price).toBe("59300");
    expect(prices.get("AAPLX").price).toBe("360");
    expect(fetchSummary).toHaveBeenCalledTimes(1);
  });

  it("reads null when neither source prices the symbol", async () => {
    startPricePoller(["NOPE"], 15_000, vi.fn(async () => { throw new Error("404"); }), vi.fn(async () => { throw new Error("404"); }));
    await vi.advanceTimersByTimeAsync(0);
    expect(prices.get("NOPE").price).toBeNull();
  });
});
