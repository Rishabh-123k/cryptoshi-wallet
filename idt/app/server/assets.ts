import { env } from "./env.ts";
import { errorMessage } from "./tm/errors.ts";
import { listAssets } from "./tm/gateway.ts";
import type { AssetItem, Issuer, Page } from "./tm/types.ts";

const CASH_SYMBOL = "USDC";
// Stock listings change rarely; a restart or this interval picks up new ones.
const STOCK_REFRESH_MS = 6 * 60 * 60_000;

// Each issuer tags its token with a suffix on the real ticker. Checked against all 2,078 stock listings
// (fixtures/truemarkets_assets_stock.json): xStocks always ends in X and Ondo in ON (one is lowercase,
// "NVDAon"), Coinbase in C. Robinhood lists bare tickers, so nothing is stripped there.
const ISSUER_SUFFIX: Partial<Record<Issuer, string>> = { xstocks: "X", ondo: "ON", coinbase: "C" };
// Crypto wrappers whose underlying is the asset they wrap.
const CRYPTO_UNDERLYING: Record<string, string> = { CBBTC: "BTC", WBTC: "BTC", WETH: "ETH" };

export interface CatalogEntry {
  id: string;
  symbol: string;
  name: string;
  issuer: Issuer | null;
  chain: string | null;
  venue: string;
  asset_class: "crypto" | "stock";
  order_types: string[];
  underlying: string;
  economic_asset_id: string | null;
  icon: string | null;
  decimals: number;
  // The allowlist: whether cryptoshi will prepare an order for this listing, and if not, why.
  orderable: boolean;
  unavailable_reason: string | null;
}

export function underlyingOf(symbol: string, issuer?: Issuer | null, assetClass: string = "crypto"): string {
  const upper = symbol.toUpperCase().split("-")[0]!;
  if (assetClass !== "stock") return CRYPTO_UNDERLYING[upper] ?? upper;
  const suffix = issuer ? ISSUER_SUFFIX[issuer] : undefined;
  return suffix && upper.endsWith(suffix) && upper.length > suffix.length ? upper.slice(0, -suffix.length) : upper;
}

interface Catalog {
  tradeable: AssetItem[];
  cash: Map<string, AssetItem>;
  stocks: AssetItem[];
}

let catalog: Catalog = { tradeable: [], cash: new Map(), stocks: [] };
let stockTimer: ReturnType<typeof setInterval> | undefined;

function parseToken(entry: string): { symbol: string; chain: string } {
  const [symbol = "", chain = "solana"] = entry.split("@");
  return { symbol: symbol.toUpperCase(), chain: chain.toLowerCase() };
}

type FetchAssets = (options?: { assetClass?: string }) => Promise<Page<AssetItem>>;

async function fetchStocks(fetchAssets: FetchAssets): Promise<AssetItem[]> {
  const { data } = await fetchAssets({ assetClass: "stock" });
  return data.filter((a) => a.asset_class === "stock");
}

export async function loadAssets(fetchAssets: FetchAssets = listAssets): Promise<void> {
  const [{ data }, stocks] = await Promise.all([
    fetchAssets(),
    // Stocks are best effort: the wallet still runs on crypto if this list is down.
    fetchStocks(fetchAssets).catch((err: unknown) => {
      console.warn(`stock catalog unavailable: ${errorMessage(err)}`);
      return [] as AssetItem[];
    }),
  ]);
  const find = (symbol: string, chain: string) =>
    data.find((a) => a.symbol.toUpperCase() === symbol && a.chain === chain);
  const require = (symbol: string, chain: string) => {
    const item = find(symbol, chain);
    if (!item) throw new Error(`Unknown token ${symbol} on ${chain}`);
    return item;
  };

  const tradeable = env.TM_TOKENS.map(parseToken).map(({ symbol, chain }) => require(symbol, chain));
  const chains = new Set(tradeable.map((a) => a.chain ?? "solana"));
  const cash = new Map([...chains].map((chain) => [chain, require(CASH_SYMBOL, chain)]));
  // A stock on a chain the wallet holds USDC on can be bought with it; other chains get no cash entry.
  for (const chain of new Set(stocks.map((s) => s.chain).filter((c): c is string => !!c))) {
    const usdc = !cash.has(chain) && find(CASH_SYMBOL, chain);
    if (usdc) cash.set(chain, usdc);
  }
  catalog = { tradeable, cash, stocks };
}

export function startStockRefresh(intervalMs = STOCK_REFRESH_MS, fetchAssets: FetchAssets = listAssets): void {
  stockTimer = setInterval(() => {
    fetchStocks(fetchAssets)
      .then((stocks) => {
        if (stocks.length) catalog = { ...catalog, stocks };
      })
      .catch((err: unknown) => console.warn(`stock catalog refresh failed: ${errorMessage(err)}`));
  }, intervalMs);
  stockTimer.unref?.();
}

export function stopStockRefresh(): void {
  clearInterval(stockTimer);
  stockTimer = undefined;
}

function unavailableReason(asset: AssetItem): string | null {
  if (catalog.tradeable.includes(asset)) return null;
  if ([...catalog.cash.values()].includes(asset)) return "USDC is the cash the wallet trades with";
  if (asset.asset_class !== "stock") return `${asset.symbol} is not in TM_TOKENS, the crypto tokens this wallet offers`;
  if (asset.venue !== "defi" || !asset.chain) {
    return "CeFi listings trade from a CeFi balance, which this wallet doesn't fund; pick an on-chain listing";
  }
  if (asset.status && asset.status !== "active") return `this listing is ${asset.status}`;
  if (asset.order_types && !asset.order_types.includes("market")) return "this listing takes no market orders";
  if (!catalog.cash.has(asset.chain)) return `this wallet holds no USDC on ${asset.chain} to buy it with`;
  return null;
}

function toEntry(asset: AssetItem): CatalogEntry {
  const assetClass = asset.asset_class === "stock" ? "stock" : "crypto";
  const reason = unavailableReason(asset);
  return {
    id: asset.id,
    symbol: asset.symbol,
    name: asset.name,
    issuer: asset.issuer ?? null,
    chain: asset.chain,
    venue: asset.venue,
    asset_class: assetClass,
    order_types: asset.order_types ?? ["market"],
    underlying: underlyingOf(asset.symbol, asset.issuer, assetClass),
    economic_asset_id: asset.economic_asset_id ?? null,
    icon: asset.icon,
    decimals: asset.decimals,
    orderable: reason === null,
    unavailable_reason: reason,
  };
}

export interface AssetCatalog {
  byId(id: string): AssetItem | undefined;
  symbolOf(address: string): string;
  tradeable(): AssetItem[];
  isCash(asset: AssetItem): boolean;
  // The configured crypto tokens plus cash; stocks are listed separately.
  all(): AssetItem[];
  stocks(): AssetItem[];
  entry(asset: AssetItem): CatalogEntry;
  // Every listing for one underlying (AAPL: AAPLX, AAPLON, AAPLC, ...), crypto or stock.
  listings(underlying: string): CatalogEntry[];
  bySymbol(symbol: string): CatalogEntry[];
}

export const assets: AssetCatalog = {
  byId(id) {
    return this.all().find((a) => a.id === id) ?? catalog.stocks.find((a) => a.id === id);
  },
  // Quotes name assets by mint or contract address.
  symbolOf(address) {
    return (this.all().find((a) => a.address === address) ?? catalog.stocks.find((a) => a.address === address))?.symbol ?? address;
  },
  tradeable() {
    return catalog.tradeable;
  },
  isCash(asset) {
    return [...catalog.cash.values()].includes(asset);
  },
  all() {
    return [...catalog.tradeable, ...catalog.cash.values()];
  },
  stocks() {
    return catalog.stocks;
  },
  entry: toEntry,
  listings(underlying) {
    const want = underlying.toUpperCase();
    return [...catalog.tradeable, ...catalog.stocks].map(toEntry).filter((e) => e.underlying === want);
  },
  bySymbol(symbol) {
    const want = symbol.toUpperCase();
    return [...catalog.tradeable, ...catalog.stocks]
      .filter((a) => a.symbol.toUpperCase() === want)
      .map(toEntry)
      .sort((a, b) => Number(b.orderable) - Number(a.orderable));
  },
};
