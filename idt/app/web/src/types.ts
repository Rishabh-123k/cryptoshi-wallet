export interface Wallet {
  chain_family: string;
  address: string;
}

export interface Profile {
  email: string;
  wallets: Wallet[];
  ready: boolean;
  warning?: string;
}

export interface AssetRow {
  asset_id: string;
  symbol: string;
  name: string;
  chain: string | null;
  icon: string | null;
  price: string | null;
  change_24h: string | null;
  as_of: string | null;
  cash: boolean;
}

export interface BalanceItem {
  asset_id?: string;
  symbol: string;
  name: string;
  chain: string | null;
  decimals: number;
  total: string;
  available: string;
  held: string;
  stable: boolean;
  tradeable: boolean;
  /** The ticker the token tracks (AAPLX → AAPL, CBBTC → BTC); null when the catalog doesn't list it. */
  underlying?: string | null;
  asset_class?: "crypto" | "stock" | null;
}

export interface PortfolioBalance extends BalanceItem {
  icon: string | null;
  price: string | null;
  value: string | null;
  change_24h_pct: string | null;
}

export interface PricedPortfolio {
  priced?: undefined;
  total_usd: string;
  change_24h_usd: string;
  change_24h_pct: string;
  balances: PortfolioBalance[];
}

export interface UnpricedPortfolio {
  priced: false;
  balances: BalanceItem[];
}

export type Portfolio = PricedPortfolio | UnpricedPortfolio;

export interface Quote {
  base_asset: string;
  quote_asset: string;
  qty: string;
  qty_out: string;
  fee: string;
  fee_asset: string;
}

export interface TradeView {
  underlying: string;
  strike: number;
  side: "yes" | "no";
  prob: number;
  resolves_at: string;
  source: "market" | "model";
}

export interface PreparedOrder {
  order_id: string;
  status: string;
  side?: "buy" | "sell";
  amount?: string;
  quote?: Quote;
  prepared_at: string;
  simulated: { reason: string; code?: string | null; source: string } | null;
  view?: TradeView | null;
  confirm: {
    token: string;
    expires_at: string;
    evidence_asset: string | null;
    evidence_version: string | null;
    // Always false now: evidence is optional for every token.
    evidence_required?: boolean;
    // True for BTC/ETH tokens, which may attach a prediction-market ladder snapshot.
    evidence_available?: boolean;
    usd_amount: number;
  };
}

export interface OrderDetail {
  order_id: string;
  asset_symbol?: string;
  asset_id?: string;
  base_asset: string;
  quote_asset?: string;
  type?: string;
  side: "buy" | "sell";
  price?: string | null;
  qty: string;
  qty_unit?: string;
  leaves_qty?: string;
  fee?: string;
  venue?: string;
  tx_hash?: string;
  executed_qty: string;
  executed_vwap: string;
  status: string;
  explorer_url?: string;
  failure_reason?: string;
  created_at: string;
}

export interface PreparedTransfer {
  transfer_id: string;
  status: string;
  fee: string;
  qty: string;
  prepared_at: string;
}

export interface TransferDetail {
  id: string;
  status: string;
  // "in" is a deposit another wallet sent; "out" is a send from this wallet.
  direction?: "in" | "out";
  fee?: string;
  received?: string;
  tx_hash?: string;
  asset_symbol: string;
  chain: string | null;
  to: string;
  qty: string;
  qty_unit: "base" | "quote";
  sent: string;
  explorer_url: string | null;
  created_at: string;
}

export type TransactionKind = "buy" | "sell" | "deposit" | "send" | "ramp" | "order";

export interface TransactionDetail {
  id: string;
  type: "order" | "transfer" | "ramp";
  kind?: TransactionKind;
  asset_flow: "in" | "out";
  status: "pending" | "active" | "completed" | "failed" | "canceled";
  created_at: string;
  completed_at?: string | null;
  qty: string | null;
  asset_id?: string | null;
  tx_hash?: string | null;
  asset_symbol: string | null;
  explorer_url: string | null;
  failure_reason: string | null;
  order?: OrderDetail;
  transfer?: TransferDetail;
  ramp?: RampDetail;
}

export type RampProvider = "PAYPAL" | "APPLE_PAY" | "GOOGLE_PAY" | "COINBASE";
export type RampStatus = "created" | "pending" | "completed" | "failed" | "expired";

export interface RampDetail {
  id: string;
  payment_method: RampProvider;
  direction: "onramp" | "offramp";
  status: RampStatus | "simulated";
  amount: string;
  chain?: string;
  asset_symbol?: string;
  asset_amount?: string;
  fiat_currency?: string;
  fiat_amount?: string;
  fee_amount?: string;
  fee_currency?: string;
  wallet_address?: string;
  provider_wallet_address?: string;
  tx_hash?: string;
  redirect_url?: string;
  failure_reason?: string;
  created_at?: string;
  updated_at?: string;
  completed_at?: string;
  simulated?: boolean;
}

export interface CreatedRamp {
  ramp_id: string;
  redirect_url: string | null;
  provider: RampProvider;
  provider_name: string;
  amount_usd: string;
  status: "created" | "simulated";
  requested_chain?: string | null;
  simulated?: { reason: string } | null;
}

export interface PreparedOfframp {
  ramp_id: string;
  transfer_id: string | null;
  amount_usd: string;
  provider: RampProvider;
  simulated: boolean;
  confirm: { token: string; expires_at: string; usd_amount: number };
}

export interface Page<T> {
  data: T[];
  pagination: { next_cursor: string | null; limit: number };
}

export type Issuer = "xstocks" | "ondo" | "coinbase" | "robinhood";

export interface CatalogListing {
  id: string;
  symbol: string;
  name: string;
  issuer: Issuer | null;
  chain: string | null;
  venue: string;
  asset_class: "stock" | "crypto";
  order_types: string[];
  underlying: string;
  economic_asset_id: string | null;
  icon: string | null;
  decimals: number;
  orderable: boolean;
  unavailable_reason: string | null;
  price?: string | null;
  change_24h?: string | null;
  as_of?: string | null;
}

export interface StockGroup {
  underlying: string;
  name: string;
  price: string | null;
  change_24h: string | null;
  headline_symbol: string;
  orderable: boolean;
  issuers: Issuer[];
  listings: CatalogListing[];
}

export interface StocksPage {
  page: number;
  page_size: number;
  total: number;
  has_more: boolean;
  data: StockGroup[];
}

export interface Candle {
  t: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volume?: string;
}

export type CandleWindow = "24h" | "7d" | "30d" | "90d" | "1y";

export interface MarketDetail extends CatalogListing {
  watchlisted: boolean;
  summary: { interval: string; openPrice: string; closePrice: string; highPrice: string; lowPrice: string }[];
  candles: { window: CandleWindow; resolution: string; available: boolean; data: Candle[] };
  listings: CatalogListing[];
}

export interface PriceTick {
  price: string | null;
  change_24h: string | null;
  as_of: string | null;
}

export type PriceMap = Record<string, PriceTick | undefined>;

export interface WatchItem extends Partial<PriceTick> {
  symbol: string;
  added_at: string;
  name: string | null;
  underlying: string;
  asset_class: "stock" | "crypto" | null;
  asset_id: string | null;
}

export interface Contact {
  id: string;
  label: string;
  address: string;
  chain_family: "solana" | "evm";
  created_at: string;
  updated_at: string;
}

export type HistoryWindow = "24h" | "7d" | "30d" | "90d";

export interface PortfolioHistory {
  window: HistoryWindow;
  resolution: string;
  basis: "current_holdings";
  points: { t: string; value_usd: string }[];
  change_usd: string;
  change_pct: string | null;
  unpriced: string[];
}

export interface OpenOrder extends OrderDetail {
  explorer_url?: string;
}

export type CancelResult =
  | { order_id: string; status: "dry_run"; needs_signature: false; message: string }
  | { order_id: string; status: "cancel_requested"; needs_signature: false }
  | { order_id: string; status: "awaiting_signature"; needs_signature: true; confirm: { token: string; expires_at: string } };

export interface Jar {
  id: string;
  name: string;
  emoji: string | null;
  color: string | null;
  target_usd: string | null;
  target_date: string | null;
  allocated_usd: string;
  // Its share of the cash that's left when cash has dropped below what's allocated.
  covered_usd: string;
  created_at: string;
  updated_at: string;
}

export interface JarsSummary {
  cash_usd: string;
  allocated_usd: string;
  available_usd: string;
  over_allocated_usd: string;
  jars: Jar[];
}
