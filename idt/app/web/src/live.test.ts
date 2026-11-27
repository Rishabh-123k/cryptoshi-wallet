import { describe, expect, it, vi } from "vitest";
import { ApiError, isUpstreamDown, qs, shouldRetry } from "./api.ts";
import { mergePrices, normalizeSymbols, parsePriceFrame, startLiveFeed } from "./hooks.ts";

class FakeSource {
  static last: FakeSource | null = null;
  readyState = 0;
  closed = false;
  onerror: ((e: unknown) => void) | null = null;
  onopen: ((e: unknown) => void) | null = null;
  listeners = new Map<string, (e: { data: string }) => void>();
  constructor(readonly url: string) {
    FakeSource.last = this;
  }
  addEventListener(type: string, fn: (e: { data: string }) => void) {
    this.listeners.set(type, fn);
  }
  emit(type: string, data: string) {
    this.listeners.get(type)?.({ data });
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
}

function fakeTimers() {
  const intervals: (() => void)[] = [];
  return {
    intervals,
    timers: {
      setInterval: ((fn: () => void) => intervals.push(fn)) as unknown as typeof setInterval,
      clearInterval: vi.fn() as unknown as typeof clearInterval,
    },
  };
}

describe("live price helpers", () => {
  it("normalizes symbol sets so the same set opens the same stream", () => {
    expect(normalizeSymbols(["aaplx", "SOL", "AAPLX", " sol ", "bad symbol!"])).toEqual(["AAPLX", "SOL"]);
    expect(normalizeSymbols(Array.from({ length: 80 }, (_, i) => `S${i}`))).toHaveLength(50);
  });

  it("parses a prices frame and drops junk", () => {
    expect(parsePriceFrame('{"aaplx":{"price":"355.70","change_24h":"-0.0061","as_of":"t"},"X":null}')).toEqual({
      AAPLX: { price: "355.70", change_24h: "-0.0061", as_of: "t" },
    });
    expect(parsePriceFrame("not json")).toEqual({});
  });

  it("never replaces a known price with a null one", () => {
    const prev = { SOL: { price: "150", change_24h: "0.01", as_of: "a" } };
    expect(mergePrices(prev, { SOL: { price: null, change_24h: null, as_of: null } })).toEqual(prev);
    expect(mergePrices(prev, { SOL: { price: "151", change_24h: null, as_of: "b" } }).SOL?.price).toBe("151");
  });

  it("builds query strings without empty values", () => {
    expect(qs({ q: "aapl", issuer: undefined, page: 2, orderable: "" })).toBe("?q=aapl&page=2");
    expect(qs({})).toBe("");
  });
});

describe("startLiveFeed", () => {
  it("streams prices over SSE and closes on stop", () => {
    const onPrices = vi.fn();
    const poll = vi.fn();
    const stop = startLiveFeed({ symbols: ["AAPLX", "SOL"], onPrices, poll, createSource: (url) => new FakeSource(url) });
    const src = FakeSource.last!;
    expect(src.url).toBe("/api/stream/prices?symbols=AAPLX%2CSOL");
    src.emit("prices", '{"AAPLX":{"price":"1","change_24h":null,"as_of":null}}');
    expect(onPrices).toHaveBeenCalledWith({ AAPLX: { price: "1", change_24h: null, as_of: null } });
    stop();
    expect(src.closed).toBe(true);
    expect(poll).not.toHaveBeenCalled();
  });

  it("falls back to polling when the server closes the stream", async () => {
    const { intervals, timers } = fakeTimers();
    const poll = vi.fn().mockResolvedValue({ SOL: { price: "2", change_24h: null, as_of: null } });
    const onPrices = vi.fn();
    const onMode = vi.fn();
    const stop = startLiveFeed({ symbols: ["SOL"], onPrices, onMode, poll, timers, createSource: (url) => new FakeSource(url) });
    const src = FakeSource.last!;
    src.readyState = 2;
    src.onerror?.({});
    expect(src.closed).toBe(true);
    expect(onMode).toHaveBeenLastCalledWith("polling");
    await vi.waitFor(() => expect(onPrices).toHaveBeenCalled());
    expect(intervals).toHaveLength(1);
    stop();
    expect(timers.clearInterval).toHaveBeenCalled();
  });

  it("gives up on a stream that keeps erroring while reconnecting", () => {
    const { timers } = fakeTimers();
    const poll = vi.fn().mockResolvedValue({});
    startLiveFeed({ symbols: ["SOL"], onPrices: vi.fn(), poll, timers, createSource: (url) => new FakeSource(url) });
    const src = FakeSource.last!;
    src.onerror?.({});
    src.onerror?.({});
    expect(poll).not.toHaveBeenCalled();
    src.onerror?.({});
    expect(poll).toHaveBeenCalledWith(["SOL"]);
  });

  it("polls straight away without EventSource, and does nothing for no symbols", () => {
    const { timers } = fakeTimers();
    const poll = vi.fn().mockResolvedValue({});
    startLiveFeed({ symbols: ["SOL"], onPrices: vi.fn(), poll, timers, createSource: null });
    expect(poll).toHaveBeenCalledTimes(1);
    const onMode = vi.fn();
    startLiveFeed({ symbols: [], onPrices: vi.fn(), onMode, poll, timers, createSource: null });
    expect(onMode).toHaveBeenCalledWith("idle");
    expect(poll).toHaveBeenCalledTimes(1);
  });
});

describe("query retry policy", () => {
  it("never retries a 4xx and retries an upstream outage only once", () => {
    expect(shouldRetry(0, new ApiError(401, "no"))).toBe(false);
    expect(shouldRetry(0, new ApiError(503, "snowflake down"))).toBe(true);
    expect(shouldRetry(1, new ApiError(503, "snowflake down"))).toBe(false);
    expect(shouldRetry(1, new ApiError(500, "boom"))).toBe(true);
    expect(shouldRetry(2, new Error("network"))).toBe(false);
  });
  it("recognizes 502/503 as an upstream outage", () => {
    expect(isUpstreamDown(new ApiError(502, "x"))).toBe(true);
    expect(isUpstreamDown(new ApiError(500, "x"))).toBe(false);
    expect(isUpstreamDown(new Error("x"))).toBe(false);
  });
});
