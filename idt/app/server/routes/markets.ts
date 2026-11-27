import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { AppDeps } from "../app.ts";
import type { CatalogEntry } from "../assets.ts";
import { allWatchedSymbols, watchlist } from "../customers.ts";
import { ApiError } from "../http.ts";
import { requireCustomer, type AppEnv } from "../session.ts";
import { errorMessage, TMError } from "../tm/errors.ts";
import type { CandleHistoryResponse, PriceResponse } from "../tm/types.ts";

const stocksQuery = z.object({
  q: z.string().trim().max(64).optional(),
  issuer: z.enum(["xstocks", "ondo", "coinbase", "robinhood"]).optional(),
  chain: z.string().regex(/^[a-z-]{1,24}$/).optional(),
  orderable: z.enum(["true", "false"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(25),
});

const CANDLE_WINDOWS: Record<string, string> = { "24h": "1h", "7d": "4h", "30d": "1d", "90d": "1d", "1y": "1d" };
const DETAIL_TTL_MS = 60_000;
const STREAM_TICK_MS = 5_000;
const MAX_STREAM_SYMBOLS = 50;

class TtlCache<T> {
  readonly #entries = new Map<string, { at: number; value: Promise<T> }>();
  constructor(readonly ttlMs: number) {}

  get(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.#entries.get(key);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.value;
    const value = load();
    this.#entries.set(key, { at: Date.now(), value });
    value.catch(() => this.#entries.delete(key));
    if (this.#entries.size > 500) this.#entries.delete(this.#entries.keys().next().value!);
    return value;
  }
}

// Issuer order when picking a group's headline listing: the on-chain ones the wallet can buy first.
const ISSUER_RANK: Record<string, number> = { xstocks: 0, ondo: 1, coinbase: 2, robinhood: 3 };

function rank(e: CatalogEntry): number {
  return (e.orderable ? 0 : 10) + (ISSUER_RANK[e.issuer ?? ""] ?? 5);
}

export function groupByUnderlying(entries: CatalogEntry[]): { underlying: string; name: string; listings: CatalogEntry[] }[] {
  const groups = new Map<string, CatalogEntry[]>();
  for (const e of entries) groups.set(e.underlying, [...(groups.get(e.underlying) ?? []), e]);
  return [...groups.entries()]
    .map(([underlying, listings]) => {
      const sorted = [...listings].sort((a, b) => rank(a) - rank(b));
      // The longest name is usually the most complete one ("Arm Holdings plc" over "ARM").
      const name = listings.map((l) => l.name).sort((a, b) => b.length - a.length)[0] ?? underlying;
      return { underlying, name, listings: sorted };
    })
    .sort((a, b) => a.underlying.localeCompare(b.underlying));
}

function matches(e: CatalogEntry, q: string): boolean {
  const needle = q.toUpperCase();
  return e.underlying.startsWith(needle) || e.symbol.toUpperCase().startsWith(needle) || e.name.toUpperCase().includes(needle);
}

export function marketRoutes({ gateway, assets, prices }: AppDeps) {
  const candleCache = new TtlCache<CandleHistoryResponse | null>(DETAIL_TTL_MS);
  const summaryCache = new TtlCache<PriceResponse | null>(DETAIL_TTL_MS);

  const key = (e: CatalogEntry) => ({ symbol: e.symbol, economic_asset_id: e.economic_asset_id });
  const withPrice = (e: CatalogEntry) => ({ ...e, ...prices.get(e.symbol) });

  return new Hono<AppEnv>()
    .get("/markets/stocks", requireCustomer, async (c) => {
      const parsed = stocksQuery.safeParse(c.req.query());
      if (!parsed.success) throw new ApiError(400, "invalid_argument", parsed.error.issues[0]?.message ?? "bad query");
      const { q, issuer, chain, orderable, page, page_size } = parsed.data;
      const entries = assets
        .stocks()
        .map((a) => assets.entry(a))
        .filter((e) => (!issuer || e.issuer === issuer) && (!chain || e.chain === chain))
        .filter((e) => !orderable || String(e.orderable) === orderable)
        .filter((e) => !q || matches(e, q));
      const groups = groupByUnderlying(entries);
      const slice = groups.slice((page - 1) * page_size, page * page_size);
      // Only the page on screen is priced, which keeps batch reads inside the market-data limit.
      await prices.want(slice.flatMap((g) => g.listings.map(key))).catch(() => undefined);
      return c.json({
        page,
        page_size,
        total: groups.length,
        has_more: page * page_size < groups.length,
        data: slice.map((g) => {
          const listings = g.listings.map(withPrice);
          const headline = listings.find((l) => l.price !== null) ?? listings[0]!;
          return {
            underlying: g.underlying,
            name: g.name,
            price: headline.price,
            change_24h: headline.change_24h,
            headline_symbol: headline.symbol,
            orderable: listings.some((l) => l.orderable),
            issuers: [...new Set(listings.map((l) => l.issuer).filter(Boolean))],
            listings,
          };
        }),
      });
    })
    .get("/markets/:symbol", requireCustomer, async (c) => {
      const symbol = c.req.param("symbol").toUpperCase();
      const window = c.req.query("window") ?? "30d";
      const resolution = CANDLE_WINDOWS[window];
      if (!resolution) throw new ApiError(400, "invalid_argument", `window: one of ${Object.keys(CANDLE_WINDOWS).join(", ")}`);
      const listing = assets.bySymbol(symbol)[0];
      if (!listing) throw new ApiError(404, "not_found", `${symbol} is not listed`);
      const siblings = assets.listings(listing.underlying);
      await prices.want(siblings.map(key)).catch(() => undefined);

      const selector = listing.economic_asset_id ? { assetIds: [listing.economic_asset_id] } : { symbols: [listing.symbol] };
      const [candles, summary] = await Promise.all([
        candleCache.get(`${listing.economic_asset_id ?? symbol}:${window}`, () =>
          gateway.candles(selector, window, resolution).catch((err: unknown) => {
            // Some price sources can't produce OHLC (400) or have no data yet (404); the page still renders.
            if (err instanceof TMError && (err.status === 400 || err.status === 404)) return null;
            throw err;
          }),
        ),
        summaryCache.get(symbol, () => gateway.prices(listing.symbol).catch(() => null)),
      ]);
      return c.json({
        ...withPrice(listing),
        watchlisted: watchlist(c.var.customer).some((w) => w.symbol === listing.symbol.toUpperCase()),
        summary: summary?.candles ?? [],
        candles: { window, resolution, data: candles?.candles ?? [], available: candles !== null },
        listings: siblings.map(withPrice),
      });
    })
    // Polled prices for the requested symbols every 5 s as `prices` events. With bbo=1 the upstream best
    // bid/offer stream is relayed too, as `bbo` events with the upstream data unchanged.
    .get("/stream/prices", requireCustomer, (c) => {
      const requested = (c.req.query("symbols") ?? "")
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter((s) => /^[A-Z0-9.\-]{1,24}$/.test(s));
      const symbols = [...new Set(requested.length ? requested : watchlist(c.var.customer).map((w) => w.symbol))].slice(
        0,
        MAX_STREAM_SYMBOLS,
      );
      const keys = symbols.map((s) => {
        const e = assets.bySymbol(s)[0];
        return { symbol: s, economic_asset_id: e?.economic_asset_id ?? null };
      });
      const relayBbo = c.req.query("bbo") === "1";

      return streamSSE(c, async (stream) => {
        const abort = new AbortController();
        stream.onAbort(() => abort.abort());
        const tick = async () => {
          await prices.want(keys).catch(() => undefined);
          const data = Object.fromEntries(symbols.map((s) => [s, prices.get(s)]));
          await stream.writeSSE({ event: "prices", data: JSON.stringify(data) });
        };

        const relay = relayBbo
          ? (async () => {
              try {
                const res = await gateway.streamBbo(abort.signal);
                const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
                let buffer = "";
                while (!abort.signal.aborted) {
                  const { value, done } = await reader.read();
                  if (done) break;
                  buffer += value;
                  let end: number;
                  while ((end = buffer.indexOf("\n\n")) !== -1) {
                    const frame = buffer.slice(0, end);
                    buffer = buffer.slice(end + 2);
                    const data = frame
                      .split("\n")
                      .filter((l) => l.startsWith("data:"))
                      .map((l) => l.slice(5).trimStart())
                      .join("\n");
                    if (data) await stream.writeSSE({ event: "bbo", data });
                  }
                }
                await reader.cancel().catch(() => undefined);
              } catch (err) {
                if (!abort.signal.aborted) await stream.writeSSE({ event: "bbo_error", data: JSON.stringify({ message: errorMessage(err) }) });
              }
            })()
          : Promise.resolve();

        await tick();
        while (!abort.signal.aborted) {
          await stream.sleep(STREAM_TICK_MS);
          if (abort.signal.aborted) break;
          await tick();
        }
        await relay;
      });
    });
}

// Watched symbols across every customer, for the batch price poller.
export function pinnedPriceKeys(deps: Pick<AppDeps, "assets">) {
  return async () =>
    (await allWatchedSymbols()).map((symbol) => ({ symbol, economic_asset_id: deps.assets.bySymbol(symbol)[0]?.economic_asset_id ?? null }));
}
