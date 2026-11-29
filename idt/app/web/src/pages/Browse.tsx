import { ChevronDown, ChevronRight } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { TradeButtons, useHeld, useRowTradeKeys } from "../components/QuickTrade.tsx";
import { useFreeCashByChain } from "../components/JarDip.tsx";
import { useQueries } from "@tanstack/react-query";
import { api, qs, useAssets, useStocks, useToggleWatch, useWatchlist } from "../api.ts";
import { Page } from "../components/AppShell.tsx";
import { Segmented } from "../components/controls.tsx";
import { OffHoursBadge } from "../components/OffHoursBadge.tsx";
import { OddsChip, oddsKeyFor } from "../components/Odds.tsx";
import { AssetTile, Badge, Banner, Button, Card, Mono, PriceChange, Spinner, WatchStar } from "../components/ui.tsx";
import { chainName, chooseBuyListing, issuerLabel, livePriceOrNull, orderStockGroups, POPULAR_STOCKS, toRatio, usd } from "../format.ts";
import { useDebounced, useLivePrices } from "../hooks.ts";
import type { CatalogListing, Issuer, PriceMap, StockGroup, StocksPage, WatchItem } from "../types.ts";

type Tab = "crypto" | "stocks";
type IssuerFilter = Issuer | "all";

const ISSUER_OPTIONS: { value: IssuerFilter; label: string }[] = [
  { value: "all", label: "All issuers" },
  { value: "xstocks", label: "xStocks" },
  { value: "ondo", label: "Ondo" },
  { value: "coinbase", label: "Coinbase" },
  { value: "robinhood", label: "Robinhood" },
];

const PAGE_SIZE = 25;
// Phones: a compact card (star · name · price over 24h · Buy/Sell); lg and up: the full six-column table.
const ROW_GRID =
  "grid grid-cols-[28px_minmax(0,1fr)_auto_auto] items-center gap-2 lg:grid-cols-[28px_minmax(0,2.4fr)_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1.1fr)] lg:gap-3";

/** Price and 24h stacked in one cell on phones; `lg:contents` lets them be two table columns on desktop. */
function PriceCells({ price, change }: { price: string | null; change: number | null }) {
  return (
    <span className="flex flex-col items-end gap-0.5 lg:contents">
      <Mono className="text-right text-sm">{usd(price)}</Mono>
      <PriceChange ratio={change} className="text-right text-xs lg:text-sm" />
    </span>
  );
}

/** A row that opens the asset page; when focused, B/S open QuickTrade for it. */
function TradeRow({
  to,
  target,
  canSell,
  className,
  children,
}: {
  to: string;
  target: { symbol: string; assetId?: string } | null;
  canSell: boolean;
  className: string;
  children: ReactNode;
}) {
  const keys = useRowTradeKeys(target, canSell);
  return (
    <Link to={to} onKeyDown={keys} aria-keyshortcuts={target ? (canSell ? "B S" : "B") : undefined} className={`${className} focus-visible:bg-hover`}>
      {children}
    </Link>
  );
}

function livePrice(prices: PriceMap, symbol: string, fallback: { price?: string | null; change_24h?: string | null }) {
  const tick = prices[symbol.toUpperCase()];
  const price = livePriceOrNull(tick?.price) ?? livePriceOrNull(fallback.price);
  return { price, change: price === null ? null : toRatio(tick?.change_24h ?? fallback.change_24h ?? null) };
}

// The curated names, fetched one search each (q is a prefix, so the exact underlying is picked from the results).
function usePopularGroups(enabled: boolean, orderable: boolean): StockGroup[] {
  const results = useQueries({
    queries: POPULAR_STOCKS.map((ticker) => ({
      queryKey: ["markets", "stocks", { q: ticker, orderable, page_size: 5 }],
      queryFn: () => api<StocksPage>(`/api/markets/stocks${qs({ q: ticker, orderable: orderable ? true : undefined, page_size: 5 })}`),
      enabled,
      staleTime: 60_000,
      refetchInterval: 120_000,
    })),
  });
  return results.flatMap((r, i) => r.data?.data.filter((g) => g.underlying === POPULAR_STOCKS[i]) ?? []);
}

function useWatch() {
  const watchlist = useWatchlist();
  const toggle = useToggleWatch();
  const watched = new Set((watchlist.data ?? []).map((w) => w.symbol.toUpperCase()));
  return {
    watchlist,
    watched,
    toggle: (symbol: string) => toggle.mutate({ symbol, watched: watched.has(symbol.toUpperCase()) }),
    pending: toggle.isPending,
    error: toggle.error,
  };
}

function ListingRow({ l, prices, watch }: { l: CatalogListing; prices: PriceMap; watch: ReturnType<typeof useWatch> }) {
  const p = livePrice(prices, l.symbol, l);
  const held = useHeld()(l) !== null;
  return (
    <TradeRow
      to={`/asset/${encodeURIComponent(l.symbol)}`}
      target={l.orderable && p.price !== null ? { symbol: l.symbol, assetId: l.id } : null}
      canSell={held}
      className={`${ROW_GRID} rounded-xl px-2 py-2 text-text no-underline hover:bg-hover`}
    >
      <WatchStar symbol={l.symbol} watched={watch.watched.has(l.symbol.toUpperCase())} onToggle={() => watch.toggle(l.symbol)} disabled={watch.pending} />
      <span className="flex min-w-0 flex-col text-sm lg:flex-row lg:items-center lg:gap-2">
        <Mono>{l.symbol}</Mono>
        <span className="truncate text-xs text-muted lg:text-sm">
          {issuerLabel(l.issuer)}
          <span className="lg:hidden"> · {l.chain ? chainName(l.chain) : l.venue === "cefi" ? "CeFi" : "—"}</span>
        </span>
      </span>
      <span className="hidden text-xs text-muted lg:block">{l.chain ? chainName(l.chain) : l.venue === "cefi" ? "CeFi" : "—"}</span>
      <PriceCells price={p.price} change={p.change} />
      <span className="flex justify-end">
        <TradeButtons symbol={l.symbol} assetId={l.id} orderable={l.orderable} reason={l.unavailable_reason} held={held} priced={p.price !== null} />
      </span>
    </TradeRow>
  );
}

function GroupRow({ g, prices, watch }: { g: StockGroup; prices: PriceMap; watch: ReturnType<typeof useWatch> }) {
  const [open, setOpen] = useState(false);
  const p = livePrice(prices, g.headline_symbol, g);
  const navigate = useNavigate();
  const heldOf = useHeld();
  // Buy opens the best-priced listing on a chain with free cash (else the best overall), like the asset page.
  const tradeable = chooseBuyListing(g.listings, useFreeCashByChain()).listing ?? undefined;
  const held = tradeable ? heldOf(tradeable) !== null : false;
  const keys = useRowTradeKeys(tradeable && p.price !== null ? { symbol: tradeable.symbol, assetId: tradeable.id } : null, held);
  return (
    <div className="border-b border-line py-1.5">
      <div
        tabIndex={0}
        aria-label={`${g.name}${tradeable ? `: B to buy ${tradeable.symbol}${held ? ", S to sell" : ""}` : ""}, Enter to open`}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter") navigate(`/asset/${encodeURIComponent(g.headline_symbol)}`);
          else keys(e);
        }}
        className={`${ROW_GRID} px-2 py-2 outline-none hover:bg-hover focus-visible:bg-hover`}
      >
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${open ? "Hide" : "Show"} ${g.underlying} listings`}
          onClick={() => setOpen(!open)}
          className="flex cursor-pointer items-center border-none bg-transparent p-0 text-muted hover:text-text"
        >
          {open ? <ChevronDown aria-hidden className="size-4" /> : <ChevronRight aria-hidden className="size-4" />}
        </button>
        <Link to={`/asset/${encodeURIComponent(g.headline_symbol)}`} className="flex min-w-0 items-center gap-3 text-text no-underline">
          <AssetTile symbol={g.underlying} icon={g.listings[0]?.icon} size={34} />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-[15px] font-bold">{g.name}</span>
            <span className="flex min-w-0 items-center gap-2">
              <Mono className="truncate text-xs text-muted">
                {g.underlying}
                {g.listings.length > 1 && <span className="font-sans text-faint lg:hidden"> · {g.listings.length} listings</span>}
              </Mono>
              <OddsChip oddsKey={{ kind: "stock", underlying: g.underlying }} />
            </span>
          </span>
        </Link>
        <span className="hidden flex-wrap items-center gap-1 lg:flex">
          {g.issuers.map((i) => (
            <Badge key={i}>{issuerLabel(i)}</Badge>
          ))}
          {g.listings.length > 1 && <span className="text-xs text-faint">{g.listings.length} listings</span>}
        </span>
        <PriceCells price={p.price} change={p.change} />
        <span className="flex justify-end">
          <TradeButtons
            symbol={tradeable?.symbol ?? g.headline_symbol}
            assetId={tradeable?.id}
            orderable={tradeable !== undefined}
            reason={g.listings[0]?.unavailable_reason}
            held={held}
            priced={p.price !== null}
          />
        </span>
      </div>
      {open && (
        <div className="ml-3 flex flex-col border-l border-line pl-1 lg:ml-8 lg:pl-3">
          {g.listings.map((l) => (
            <ListingRow key={l.id} l={l} prices={prices} watch={watch} />
          ))}
        </div>
      )}
    </div>
  );
}

function Header() {
  return (
    <div className={`${ROW_GRID} hidden border-b border-edge px-2 py-2.5 text-xs tracking-[0.08em] text-muted lg:grid`}>
      <span />
      <span>ASSET</span>
      <span>ISSUERS / NETWORK</span>
      <span className="text-right">PRICE</span>
      <span className="text-right">24H</span>
      <span className="text-right">TRADE</span>
    </div>
  );
}

function WatchRows({ items, prices, watch }: { items: WatchItem[]; prices: PriceMap; watch: ReturnType<typeof useWatch> }) {
  const heldOf = useHeld();
  if (items.length === 0) return <p className="py-6 text-sm text-muted">Your watchlist is empty. Star a listing to keep it here.</p>;
  return (
    <>
      {items.map((w) => {
        const p = livePrice(prices, w.symbol, w);
        const held = heldOf({ id: w.asset_id ?? undefined, symbol: w.symbol, chain: null }) !== null;
        return (
          <TradeRow
            key={w.symbol}
            to={`/asset/${encodeURIComponent(w.symbol)}`}
            target={p.price !== null ? { symbol: w.symbol, assetId: w.asset_id ?? undefined } : null}
            canSell={held}
            className={`${ROW_GRID} border-b border-line px-2 py-3 text-text no-underline hover:bg-hover`}
          >
            <WatchStar symbol={w.symbol} watched onToggle={() => watch.toggle(w.symbol)} disabled={watch.pending} />
            <span className="flex min-w-0 items-center gap-3">
              <AssetTile symbol={w.underlying} size={34} />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-[15px] font-bold">{w.name ?? w.symbol}</span>
                <span className="flex items-center gap-2">
                  <Mono className="text-xs text-muted">{w.symbol}</Mono>
                  <OddsChip oddsKey={oddsKeyFor(w)} />
                </span>
              </span>
            </span>
            <span className="hidden text-xs text-muted lg:block">{w.asset_class ?? ""}</span>
            <PriceCells price={p.price} change={p.change} />
            <span className="flex justify-end">
              <TradeButtons symbol={w.symbol} assetId={w.asset_id ?? undefined} held={held} priced={p.price !== null} />
            </span>
          </TradeRow>
        );
      })}
    </>
  );
}

function StocksTab({ watch }: { watch: ReturnType<typeof useWatch> }) {
  const [search, setSearch] = useState("");
  const [issuer, setIssuer] = useState<IssuerFilter>("all");
  const [tradeableOnly, setTradeableOnly] = useState(true);
  const [watchOnly, setWatchOnly] = useState(false);
  const [page, setPage] = useState(1);
  const q = useDebounced(search.trim(), 300);
  const stocks = useStocks({
    q: q || undefined,
    issuer: issuer === "all" ? undefined : issuer,
    orderable: tradeableOnly ? true : undefined,
    page,
    page_size: PAGE_SIZE,
  });
  const defaultView = !q && issuer === "all" && page === 1 && !watchOnly;
  const popular = usePopularGroups(defaultView, tradeableOnly);
  const pageGroups = stocks.data?.data ?? [];
  const popularSet = new Set(popular.map((g) => g.underlying));
  const groups = orderStockGroups(defaultView ? [...popular, ...pageGroups.filter((g) => !popularSet.has(g.underlying))] : pageGroups);
  const watchItems = (watch.watchlist.data ?? []).filter((w) => w.asset_class !== "crypto");
  const visible = watchOnly ? watchItems.map((w) => w.symbol) : groups.map((g) => g.headline_symbol);
  const { prices } = useLivePrices(visible);
  const pages = stocks.data ? Math.max(1, Math.ceil(stocks.data.total / PAGE_SIZE)) : 1;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Search ticker or company"
          aria-label="Search stocks"
          disabled={watchOnly}
          className="h-11 w-full border border-edge bg-ink px-3 font-mono text-base sm:w-[260px] md:h-9 md:text-[13px] text-text outline-none focus:border-muted disabled:opacity-40"
        />
        <Segmented
          label="Issuer"
          value={issuer}
          onChange={(v) => {
            setIssuer(v);
            setPage(1);
          }}
          options={ISSUER_OPTIONS}
        />
        <label className="flex items-center gap-2 text-[13px] text-muted">
          <input type="checkbox" checked={tradeableOnly} onChange={(e) => { setTradeableOnly(e.target.checked); setPage(1); }} className="accent-[#f5f5f5]" />
          Tradeable only
        </label>
        <label className="flex items-center gap-2 text-[13px] text-muted">
          <input type="checkbox" checked={watchOnly} onChange={(e) => setWatchOnly(e.target.checked)} className="accent-[#f5f5f5]" />
          Watchlist only
        </label>
      </div>
      {stocks.error && <Banner tone="error" title="Couldn't load stocks">{stocks.error.message}</Banner>}
      {watch.error && <Banner tone="error">{watch.error.message}</Banner>}
      <Card className="flex flex-col px-1.5 py-1.5 md:px-[22px] md:py-3">
        <Header />
        {watchOnly ? (
          <WatchRows items={watchItems} prices={prices} watch={watch} />
        ) : (
          <>
            {stocks.isPending && (
              <div className="py-6">
                <Spinner label="Loading the stock catalog" />
              </div>
            )}
            {groups.map((g) => (
              <GroupRow key={g.underlying} g={g} prices={prices} watch={watch} />
            ))}
            {stocks.data && groups.length === 0 && <p className="py-6 text-sm text-muted">No listings match.</p>}
            {stocks.data && stocks.data.total > PAGE_SIZE && (
              <div className="flex flex-wrap items-center justify-between gap-3 px-2 pt-3 pb-2 text-sm text-muted lg:px-0 lg:pb-0">
                <span>
                  {stocks.data.total.toLocaleString("en-US")} underlyings · page {page} of {pages}
                </span>
                <span className="flex gap-2">
                  <Button variant="secondary" className="h-9 px-4 text-sm" disabled={page <= 1 || stocks.isFetching} onClick={() => setPage(page - 1)}>
                    Previous
                  </Button>
                  <Button variant="secondary" className="h-9 px-4 text-sm" disabled={!stocks.data.has_more || stocks.isFetching} onClick={() => setPage(page + 1)}>
                    Next
                  </Button>
                </span>
              </div>
            )}
          </>
        )}
      </Card>
      <p className="m-0 text-xs text-faint">
        Tokenised stocks from xStocks and Ondo (Solana), Coinbase (Base) and Robinhood. Listings marked view only can't be bought from this wallet; hover the badge for why.<span className="kbd-hint"> Focus a row and press B to buy or S to sell.</span>
      </p>
    </>
  );
}

function CryptoTab({ watch }: { watch: ReturnType<typeof useWatch> }) {
  const assets = useAssets();
  const tokens = (assets.data ?? []).filter((a) => !a.cash);
  const { prices } = useLivePrices(tokens.map((t) => t.symbol));
  const heldOf = useHeld();
  return (
    <>
      {assets.error && <Banner tone="error">{assets.error.message}</Banner>}
      <Card className="flex flex-col px-1.5 py-1.5 md:px-[22px] md:py-3">
        <Header />
        {assets.isPending && (
          <div className="py-6">
            <Spinner />
          </div>
        )}
        {tokens.map((t) => {
          const p = livePrice(prices, t.symbol, t);
          const held = heldOf({ id: t.asset_id, symbol: t.symbol, chain: t.chain }) !== null;
          return (
            <TradeRow
              key={t.asset_id}
              to={`/asset/${encodeURIComponent(t.symbol)}`}
              target={p.price !== null ? { symbol: t.symbol, assetId: t.asset_id } : null}
              canSell={held}
              className={`${ROW_GRID} border-b border-line px-2 py-3 text-text no-underline hover:bg-hover`}
            >
              <WatchStar symbol={t.symbol} watched={watch.watched.has(t.symbol.toUpperCase())} onToggle={() => watch.toggle(t.symbol)} disabled={watch.pending} />
              <span className="flex min-w-0 items-center gap-3">
                <AssetTile symbol={t.symbol} icon={t.icon} size={34} />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-[15px] font-bold">{t.name}</span>
                  <span className="flex items-center gap-2">
                    <Mono className="text-xs text-muted">{t.symbol}</Mono>
                    <OddsChip oddsKey={oddsKeyFor(t)} />
                  </span>
                </span>
              </span>
              <span className="hidden text-xs text-muted lg:block">{chainName(t.chain)}</span>
              <PriceCells price={p.price} change={p.change} />
              <span className="flex justify-end">
                <TradeButtons symbol={t.symbol} assetId={t.asset_id} held={held} priced={p.price !== null} />
              </span>
            </TradeRow>
          );
        })}
      </Card>
      <p className="m-0 text-xs text-faint">
        ↑/↓ is the likelier direction at the next resolution: blue-marked odds come from Polymarket or Kalshi, violet from the vol model. Full BTC and ETH odds are under <Link to="/predictions">Predictions</Link>.
      </p>
    </>
  );
}

export function MarketsBrowse() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get("tab") === "crypto" ? "crypto" : "stocks";
  const watch = useWatch();
  return (
    <Page title="Markets" subtitle="Crypto and tokenised stocks you can trade on True Markets. Search, watch, and open one to buy or sell.">
      <div className="flex flex-wrap items-center justify-between gap-3 md:gap-4">
        <Segmented
          label="Asset class"
          value={tab}
          onChange={(t) => setParams({ tab: t }, { replace: true })}
          options={[
            { value: "stocks", label: "Stocks" },
            { value: "crypto", label: "Crypto" },
          ]}
        />
        {tab === "stocks" && <OffHoursBadge />}
      </div>
      {tab === "stocks" ? <StocksTab watch={watch} /> : <CryptoTab watch={watch} />}
    </Page>
  );
}
