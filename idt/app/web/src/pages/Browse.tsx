import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useAssets, useStocks, useToggleWatch, useWatchlist } from "../api.ts";
import { Page } from "../components/AppShell.tsx";
import { Segmented } from "../components/controls.tsx";
import { AssetTile, Badge, Banner, Button, Card, Mono, PriceChange, Spinner, WatchStar } from "../components/ui.tsx";
import { chainName, issuerLabel, toRatio, usd } from "../format.ts";
import { useDebounced, useLivePrices } from "../hooks.ts";
import type { CatalogListing, Issuer, PriceMap, StockGroup, WatchItem } from "../types.ts";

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
const ROW_GRID = "grid grid-cols-[28px_minmax(0,2.4fr)_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,0.6fr)] items-center gap-3";

function livePrice(prices: PriceMap, symbol: string, fallback: { price?: string | null; change_24h?: string | null }) {
  const tick = prices[symbol.toUpperCase()];
  return { price: tick?.price ?? fallback.price ?? null, change: toRatio(tick?.change_24h ?? fallback.change_24h ?? null) };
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
  return (
    <Link to={`/asset/${encodeURIComponent(l.symbol)}`} className={`${ROW_GRID} rounded-xl px-2 py-2 text-text no-underline hover:bg-hover`}>
      <WatchStar symbol={l.symbol} watched={watch.watched.has(l.symbol.toUpperCase())} onToggle={() => watch.toggle(l.symbol)} disabled={watch.pending} />
      <span className="flex items-center gap-2 text-sm">
        <Mono>{l.symbol}</Mono>
        <span className="text-muted">{issuerLabel(l.issuer)}</span>
      </span>
      <span className="text-xs text-muted">{l.chain ? chainName(l.chain) : l.venue === "cefi" ? "CeFi" : "—"}</span>
      <Mono className="text-right text-sm">{usd(p.price)}</Mono>
      <PriceChange ratio={p.change} className="text-right text-sm" />
      <span className="text-right">
        {l.orderable ? <Badge tone="up">tradeable</Badge> : <Badge title={l.unavailable_reason ?? undefined}>view only</Badge>}
      </span>
    </Link>
  );
}

function GroupRow({ g, prices, watch }: { g: StockGroup; prices: PriceMap; watch: ReturnType<typeof useWatch> }) {
  const [open, setOpen] = useState(false);
  const p = livePrice(prices, g.headline_symbol, g);
  return (
    <div className="border-b border-line py-1.5">
      <div className={`${ROW_GRID} px-2 py-2`}>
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
            <Mono className="text-xs text-muted">{g.underlying}</Mono>
          </span>
        </Link>
        <span className="flex flex-wrap gap-1">
          {g.issuers.map((i) => (
            <Badge key={i}>{issuerLabel(i)}</Badge>
          ))}
        </span>
        <Mono className="text-right text-sm">{usd(p.price)}</Mono>
        <PriceChange ratio={p.change} className="text-right text-sm" />
        <span className="text-right text-xs text-muted">{g.listings.length} listing{g.listings.length === 1 ? "" : "s"}</span>
      </div>
      {open && (
        <div className="ml-8 flex flex-col border-l border-line pl-3">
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
    <div className={`${ROW_GRID} border-b border-edge px-2 py-2.5 text-xs tracking-[0.08em] text-muted`}>
      <span />
      <span>ASSET</span>
      <span>ISSUERS / NETWORK</span>
      <span className="text-right">PRICE</span>
      <span className="text-right">24H</span>
      <span />
    </div>
  );
}

function WatchRows({ items, prices, watch }: { items: WatchItem[]; prices: PriceMap; watch: ReturnType<typeof useWatch> }) {
  if (items.length === 0) return <p className="py-6 text-sm text-muted">Your watchlist is empty. Star a listing to keep it here.</p>;
  return (
    <>
      {items.map((w) => {
        const p = livePrice(prices, w.symbol, w);
        return (
          <Link key={w.symbol} to={`/asset/${encodeURIComponent(w.symbol)}`} className={`${ROW_GRID} border-b border-line px-2 py-3 text-text no-underline hover:bg-hover`}>
            <WatchStar symbol={w.symbol} watched onToggle={() => watch.toggle(w.symbol)} disabled={watch.pending} />
            <span className="flex min-w-0 items-center gap-3">
              <AssetTile symbol={w.underlying} size={34} />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-[15px] font-bold">{w.name ?? w.symbol}</span>
                <Mono className="text-xs text-muted">{w.symbol}</Mono>
              </span>
            </span>
            <span className="text-xs text-muted">{w.asset_class ?? ""}</span>
            <Mono className="text-right text-sm">{usd(p.price)}</Mono>
            <PriceChange ratio={p.change} className="text-right text-sm" />
            <span />
          </Link>
        );
      })}
    </>
  );
}

function StocksTab({ watch }: { watch: ReturnType<typeof useWatch> }) {
  const [search, setSearch] = useState("");
  const [issuer, setIssuer] = useState<IssuerFilter>("all");
  const [tradeableOnly, setTradeableOnly] = useState(false);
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
  const groups = stocks.data?.data ?? [];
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
          className="h-9 w-[260px] border border-edge bg-ink px-3 font-mono text-[13px] text-text outline-none focus:border-muted disabled:opacity-40"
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
      <Card className="flex flex-col px-[22px] py-3">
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
              <div className="flex items-center justify-between pt-3 text-sm text-muted">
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
        Tokenised stocks from xStocks and Ondo (Solana), Coinbase (Base) and Robinhood. Listings marked view only can't be bought from this wallet; hover the badge for why.
      </p>
    </>
  );
}

function CryptoTab({ watch }: { watch: ReturnType<typeof useWatch> }) {
  const assets = useAssets();
  const tokens = (assets.data ?? []).filter((a) => !a.cash);
  const { prices } = useLivePrices(tokens.map((t) => t.symbol));
  return (
    <>
      {assets.error && <Banner tone="error">{assets.error.message}</Banner>}
      <Card className="flex flex-col px-[22px] py-3">
        <Header />
        {assets.isPending && (
          <div className="py-6">
            <Spinner />
          </div>
        )}
        {tokens.map((t) => {
          const p = livePrice(prices, t.symbol, t);
          return (
            <Link key={t.asset_id} to={`/asset/${encodeURIComponent(t.symbol)}`} className={`${ROW_GRID} border-b border-line px-2 py-3 text-text no-underline hover:bg-hover`}>
              <WatchStar symbol={t.symbol} watched={watch.watched.has(t.symbol.toUpperCase())} onToggle={() => watch.toggle(t.symbol)} disabled={watch.pending} />
              <span className="flex min-w-0 items-center gap-3">
                <AssetTile symbol={t.symbol} icon={t.icon} size={34} />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-[15px] font-bold">{t.name}</span>
                  <Mono className="text-xs text-muted">{t.symbol}</Mono>
                </span>
              </span>
              <span className="text-xs text-muted">{chainName(t.chain)}</span>
              <Mono className="text-right text-sm">{usd(p.price)}</Mono>
              <PriceChange ratio={p.change} className="text-right text-sm" />
              <span className="text-right">
                <Badge tone="up">tradeable</Badge>
              </span>
            </Link>
          );
        })}
      </Card>
      <p className="m-0 text-xs text-faint">
        Prediction-market odds for BTC and ETH are under <Link to="/predictions">Predictions</Link>.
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
      <Segmented
        label="Asset class"
        value={tab}
        onChange={(t) => setParams({ tab: t }, { replace: true })}
        options={[
          { value: "stocks", label: "Stocks" },
          { value: "crypto", label: "Crypto" },
        ]}
      />
      {tab === "stocks" ? <StocksTab watch={watch} /> : <CryptoTab watch={watch} />}
    </Page>
  );
}
