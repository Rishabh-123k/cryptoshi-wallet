import { errorMessage } from "./tm/errors.ts";
import { priceHistory, priceHistoryBatch } from "./tm/gateway.ts";
import type { BatchPriceHistoryResponse, MarketDataSelector } from "./tm/types.ts";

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
    if (failing.has(key)) return;
    failing.add(key);
    console.warn(`price poll for ${symbol} failed: ${errorMessage(err)}`);
  }
}

export function startPricePoller(symbols: string[], intervalMs = 15_000, fetchHistory = priceHistory): void {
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
  for (const request of requests) {
    try {
      const { results } = await fetchBatch(request, "24h", "1h");
      for (const r of results) {
        const key = (r.asset_id && symbolFor.get(r.asset_id)) || r.symbol.toUpperCase();
        const first = r.points?.[0];
        const last = r.points?.at(-1);
        if (r.error || !first || !last) continue;
        quotes.set(key, { price: last.price, change_24h: relativeChange(first.price, last.price), as_of: last.t });
      }
    } catch (err) {
      console.warn(`batch price poll failed: ${errorMessage(err)}`);
    }
  }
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
  options: { intervalMs?: number; fetchBatch?: FetchBatch; pinned?: () => PriceKey[] | Promise<PriceKey[]> } = {},
): void {
  batchFetcher = options.fetchBatch ?? priceHistoryBatch;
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
  batchFetcher = priceHistoryBatch;
}

// For tests: route on-demand reads through a fake without starting the interval.
export function setBatchFetcher(fetchBatch: FetchBatch): void {
  batchFetcher = fetchBatch;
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
