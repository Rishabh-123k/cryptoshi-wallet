import { errorMessage } from "./tm/errors.ts";
import { priceHistory, priceHistoryBatch, prices as priceSummary } from "./tm/gateway.ts";
import type { BatchPriceHistoryResponse, MarketDataSelector, PriceResponse } from "./tm/types.ts";

export interface PriceQuote {
  price: string | null;
  change_24h: string | null;
  as_of: string | null;
}

// economic_asset_id is the key market data resolves unambiguously; symbols collide across issuers.
export interface PriceKey {
  symbol: string;
  economic_asset_id?: string | null;
}

export interface PriceBook {
  get(symbol: string): PriceQuote;
  // Marks symbols as wanted (on screen or watchlisted) so the batch poller keeps them fresh, and prices any
  // that have no quote yet in one batch before returning.
  want(keys: PriceKey[]): Promise<void>;
}

const EMPTY: PriceQuote = { price: null, change_24h: null, as_of: null };

const quotes = new Map<string, PriceQuote>();
const failing = new Set<string>();
let timer: ReturnType<typeof setInterval> | undefined;

function relativeChange(first: string, last: string): string | null {
  const from = Number(first);
  if (!Number.isFinite(from) || from === 0) return null;
  return ((Number(last) - from) / from).toFixed(4);
}

// True Markets' price-history service stopped returning points for most symbols (seen 2026-11-29: BTC, ETH, SOL
// and the xStocks all answer 404 "no price data found"), while the OHLC summary endpoint (/prices) still prices
// them. So a symbol whose history has no points is priced from the summary: the latest candle's close, and the
// change against the 24h candle's open. The summary is one request per symbol, so each is refreshed at most
// every SUMMARY_MIN_MS and a few at a time, to stay inside the market-data rate limit.
type FetchSummary = (symbol: string) => Promise<PriceResponse>;
const SUMMARY_MIN_MS = 30_000;
const SUMMARY_CONCURRENCY = 6;
const summaryAt = new Map<string, number>();
let summaryFetcher: FetchSummary | null = priceSummary;

export function quoteFromSummary(r: PriceResponse, now = new Date()): PriceQuote | null {
  const by = new Map(r.candles.map((c) => [c.interval, c]));
  const latest = by.get("30s") ?? by.get("1h") ?? by.get("4h") ?? by.get("24h");
  if (!latest || !Number.isFinite(Number(latest.closePrice)) || Number(latest.closePrice) <= 0) return null;
  const day = by.get("24h");
  return { price: latest.closePrice, change_24h: day ? relativeChange(day.openPrice, latest.closePrice) : null, as_of: now.toISOString() };
}

async function refreshFromSummary(symbols: string[], fetchSummary: FetchSummary | null = summaryFetcher): Promise<string[]> {
  if (!fetchSummary) return symbols;
  const now = Date.now();
  const due = symbols.filter((s) => {
    const key = s.toUpperCase();
    return !quotes.has(key) || now - (summaryAt.get(key) ?? 0) >= SUMMARY_MIN_MS;
  });
  const unpriced: string[] = [];
  for (const batch of chunk(due, SUMMARY_CONCURRENCY)) {
    await Promise.all(
      batch.map(async (symbol) => {
        const key = symbol.toUpperCase();
        summaryAt.set(key, now);
        try {
          const q = quoteFromSummary(await fetchSummary(symbol));
          if (!q) throw new Error("no price in the summary");
          quotes.set(key, q);
        } catch {
          if (!quotes.has(key)) unpriced.push(symbol);
        }
      }),
    );
  }
  return unpriced;
}

async function refresh(symbol: string, fetchHistory: typeof priceHistory): Promise<void> {
  const key = symbol.toUpperCase();
  try {
    const { points } = await fetchHistory(symbol);
    const first = points[0];
    const last = points.at(-1);
    if (!first || !last) throw new Error("no price points");
    quotes.set(key, { price: last.price, change_24h: relativeChange(first.price, last.price), as_of: last.t });
    failing.delete(key);
  } catch (err) {
    if ((await refreshFromSummary([symbol])).length === 0) {
      failing.delete(key);
      return;
    }
    if (failing.has(key)) return;
    failing.add(key);
    console.warn(`price poll for ${symbol} failed: ${errorMessage(err)}`);
  }
}

// A custom history fetcher (tests) gets no summary fallback unless one is passed, so tests never hit the network.
export function startPricePoller(
  symbols: string[],
  intervalMs = 15_000,
  fetchHistory = priceHistory,
  fetchSummary: FetchSummary | null = fetchHistory === priceHistory ? priceSummary : null,
): void {
  summaryFetcher = fetchSummary;
  const poll = () => Promise.allSettled(symbols.map((s) => refresh(s, fetchHistory)));
  void poll();
  timer = setInterval(poll, intervalMs);
}

// Stock symbols are priced on demand only: about 2,000 listings would never fit the market-data limit
// (1,000/min per IP), so only symbols someone is looking at or watching are polled, 50 to a batch request.
const BATCH_SIZE = 50;
const DEMAND_TTL_MS = 2 * 60_000;
const MAX_DEMAND = 300;
const demand = new Map<string, { key: PriceKey; until: number }>();
// A symbol that didn't price is not retried on every read, only by the poller or after this long.
const RETRY_UNPRICED_MS = 30_000;
const attempted = new Map<string, number>();
let demandTimer: ReturnType<typeof setInterval> | undefined;
type FetchBatch = (assets: MarketDataSelector, window?: string, resolution?: string) => Promise<BatchPriceHistoryResponse>;
let batchFetcher: FetchBatch = priceHistoryBatch;
let pinnedKeys: () => PriceKey[] | Promise<PriceKey[]> = () => [];

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function refreshBatch(keys: PriceKey[], fetchBatch: FetchBatch): Promise<void> {
  const byId = keys.filter((k) => k.economic_asset_id);
  const bySymbol = keys.filter((k) => !k.economic_asset_id);
  const symbolFor = new Map(byId.map((k) => [k.economic_asset_id!, k.symbol.toUpperCase()]));
  const requests: MarketDataSelector[] = [
    ...chunk(byId, BATCH_SIZE).map((c) => ({ assetIds: c.map((k) => k.economic_asset_id!) })),
    ...chunk(bySymbol, BATCH_SIZE).map((c) => ({ symbols: c.map((k) => k.symbol) })),
  ];
  const noHistory = new Set(keys.map((k) => k.symbol.toUpperCase()));
  for (const request of requests) {
    try {
      const { results } = await fetchBatch(request, "24h", "1h");
      for (const r of results) {
        const key = (r.asset_id && symbolFor.get(r.asset_id)) || r.symbol.toUpperCase();
        const first = r.points?.[0];
        const last = r.points?.at(-1);
        if (r.error || !first || !last) continue;
        quotes.set(key, { price: last.price, change_24h: relativeChange(first.price, last.price), as_of: last.t });
        noHistory.delete(key);
      }
    } catch (err) {
      console.warn(`batch price poll failed: ${errorMessage(err)}`);
    }
  }
  if (noHistory.size) await refreshFromSummary(keys.filter((k) => noHistory.has(k.symbol.toUpperCase())).map((k) => k.symbol));
}

// Pinned keys may come from the database (the customer store), hence async.
async function wantedKeys(now = Date.now()): Promise<PriceKey[]> {
  for (const [symbol, entry] of demand) if (entry.until < now) demand.delete(symbol);
  const keys = new Map([...demand.values()].map((e) => [e.key.symbol.toUpperCase(), e.key]));
  let pinned: PriceKey[] = [];
  try {
    pinned = await pinnedKeys();
  } catch (err) {
    console.warn(`pinned price keys unavailable: ${errorMessage(err)}`);
  }
  for (const key of pinned) keys.set(key.symbol.toUpperCase(), key);
  return [...keys.values()];
}

export function startDemandPoller(
  options: {
    intervalMs?: number;
    fetchBatch?: FetchBatch;
    fetchSummary?: FetchSummary | null;
    pinned?: () => PriceKey[] | Promise<PriceKey[]>;
  } = {},
): void {
  batchFetcher = options.fetchBatch ?? priceHistoryBatch;
  summaryFetcher = options.fetchSummary !== undefined ? options.fetchSummary : options.fetchBatch ? null : priceSummary;
  pinnedKeys = options.pinned ?? (() => []);
  demandTimer = setInterval(() => void wantedKeys().then((keys) => refreshBatch(keys, batchFetcher)), options.intervalMs ?? 20_000);
  demandTimer.unref?.();
}

export function stopPricePoller(): void {
  clearInterval(timer);
  clearInterval(demandTimer);
  timer = undefined;
  demandTimer = undefined;
  quotes.clear();
  failing.clear();
  demand.clear();
  attempted.clear();
  summaryAt.clear();
  batchFetcher = priceHistoryBatch;
  summaryFetcher = priceSummary;
}

// For tests: route on-demand reads through a fake without starting the interval.
export function setBatchFetcher(fetchBatch: FetchBatch, fetchSummary: FetchSummary | null = null): void {
  batchFetcher = fetchBatch;
  summaryFetcher = fetchSummary;
}

export const prices: PriceBook = {
  get(symbol) {
    return quotes.get(symbol.toUpperCase()) ?? EMPTY;
  },
  async want(keys) {
    const until = Date.now() + DEMAND_TTL_MS;
    for (const key of keys) {
      const symbol = key.symbol.toUpperCase();
      if (demand.size >= MAX_DEMAND && !demand.has(symbol)) break;
      demand.set(symbol, { key, until });
    }
    const now = Date.now();
    const missing = keys.filter((k) => {
      const symbol = k.symbol.toUpperCase();
      return !quotes.has(symbol) && now - (attempted.get(symbol) ?? 0) > RETRY_UNPRICED_MS;
    });
    for (const k of missing) attempted.set(k.symbol.toUpperCase(), now);
    if (missing.length) await refreshBatch(missing, batchFetcher);
  },
};
