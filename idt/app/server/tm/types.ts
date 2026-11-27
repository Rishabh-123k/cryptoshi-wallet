export interface Page<T> {
  data: T[];
  pagination: { next_cursor: string | null; limit: number };
}

export interface OrganizationUserWallet {
  address: string;
  chain_family: string;
}

export interface OrganizationUser {
  user_id: string;
  external_ref_id: string;
  created_at: string;
  wallets: OrganizationUserWallet[];
}

export interface AssetItem {
  id: string;
  chain: string | null;
  address: string | null;
  symbol: string;
  name: string;
  decimals: number;
  icon: string | null;
  tradeable: boolean;
  stable: boolean;
  venue: string;
  // Present on current servers; absent on fixtures from before stocks were listed.
  economic_asset_id?: string;
  status?: string;
  type?: string;
  asset_class?: AssetClass;
  issuer?: Issuer;
  order_types?: string[];
  cefi_instrument?: string;
}

export type AssetClass = "crypto" | "stock";
export type Issuer = "coinbase" | "robinhood" | "ondo" | "xstocks";

export interface Country {
  code: string;
  name: string;
}

// Each rule selects assets by exactly one of venue, product_type or asset_class.
export interface AssetRestriction {
  venue?: string;
  product_type?: string;
  asset_class?: AssetClass;
  countries: Country[];
}

export interface AssetRestrictions {
  data: AssetRestriction[];
}

// The caller's country as True Markets resolved it ("XX" when unresolved), with what it may trade.
export interface AssetAvailability {
  country: string;
  allowed_product_types: string[];
  allowed_asset_classes: AssetClass[];
}

export interface PricePoint {
  t: string;
  price: string;
}

export interface PriceHistoryResponse {
  asset_id?: string;
  symbol: string;
  window: string;
  resolution: string;
  points: PricePoint[];
}

export interface BatchPriceHistoryResult {
  asset_id?: string;
  symbol: string;
  points?: PricePoint[];
  error?: string;
}

export interface BatchPriceHistoryResponse {
  window: string;
  resolution: string;
  results: BatchPriceHistoryResult[];
}

export interface CandleBucket {
  t: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volume?: string;
}

export interface CandleHistoryResponse {
  asset_id?: string;
  symbol: string;
  window: string;
  resolution: string;
  candles: CandleBucket[];
}

export interface IntervalCandle {
  interval: string;
  openPrice: string;
  closePrice: string;
  highPrice: string;
  lowPrice: string;
}

export interface PriceResponse {
  asset_id?: string;
  symbol: string;
  candles: IntervalCandle[];
}

// Either economic asset ids (preferred: symbols collide across issuers and venues) or symbols.
export type MarketDataSelector = { assetIds: string[] } | { symbols: string[] };

export interface BalanceItem {
  asset_id?: string;
  symbol: string;
  name: string;
  venue: string;
  chain: string | null;
  address: string | null;
  decimals: number;
  total: string;
  available: string;
  held: string;
  stable: boolean;
  tradeable: boolean;
}

export interface BalancesResponse {
  data: BalanceItem[];
}

export interface PortfolioBalance extends BalanceItem {
  icon: string | null;
  price: string | null;
  value: string | null;
  change_24h_pct: string | null;
}

export interface PortfolioResponse {
  total_usd: string;
  balances_usd: string;
  cash_usd: string;
  change_24h_usd: string;
  change_24h_pct: string;
  unrealized_pnl_usd: string;
  realized_pnl_usd: string;
  balances: PortfolioBalance[];
  positions: unknown[];
}

export type OrderSide = "buy" | "sell";
export type QtyUnit = "base" | "quote";

export interface UnsignedPayload {
  digest: string;
  payload: string;
}

export interface QuoteDetails {
  base_asset: string;
  quote_asset: string;
  qty: string;
  qty_out: string;
  fee: string;
  fee_asset: string;
  issues?: string[];
}

export interface CreateOrderRequest {
  asset_id: string;
  // Omitted for a CeFi listing.
  chain?: string;
  side: OrderSide;
  qty: string;
  qty_unit: QtyUnit;
}

export interface CreateOrderResponse {
  order_id: string;
  status: string;
  payloads?: UnsignedPayload[];
  quote?: QuoteDetails;
}

export interface ExecuteOrderResponse {
  status: string;
}

// A CeFi cancel answers 202 with no body (undefined here); a resting DeFi order returns payloads to sign.
export interface CancelOrderResponse {
  payloads?: UnsignedPayload[];
}

export interface ListOrdersQuery {
  status?: string[];
  venue?: string;
  cursor?: string;
  limit?: number;
}

export interface ListTransactionsQuery {
  cursor?: string;
  limit?: number;
  type?: ("order" | "transfer" | "ramp")[];
  id?: string;
}

export interface ListTransfersQuery {
  status?: string;
  cursor?: string;
  limit?: number;
}

export interface OrderDetail {
  order_id: string;
  base_asset: string;
  quote_asset: string;
  asset_id?: string;
  asset_symbol?: string;
  type: string;
  side: OrderSide;
  price: string | null;
  qty: string;
  qty_unit: QtyUnit;
  executed_qty: string;
  leaves_qty: string;
  executed_vwap: string;
  fee: string;
  tx_hash?: string;
  explorer_url?: string;
  failure_reason?: string;
  venue: string;
  status: string;
  created_at: string;
}

export interface CreateTransferRequest {
  asset_id: string;
  qty: string;
  to: string;
}

export interface TransferDetail {
  id: string;
  status: string;
  // "in" is a deposit another wallet sent; "out" is a send from this wallet.
  direction?: "in" | "out";
  venue: string;
  asset_id: string;
  asset_symbol: string;
  chain: string | null;
  network: string | null;
  to: string;
  qty: string;
  qty_unit: string;
  sent: string;
  fee: string;
  received: string;
  tx_hash: string;
  explorer_url: string | null;
  payloads: UnsignedPayload[] | null;
  created_at: string;
  updated_at: string;
}

export interface TransactionDetail {
  id: string;
  type: "order" | "transfer" | "ramp";
  asset_flow: "in" | "out";
  status: "pending" | "active" | "completed" | "failed" | "canceled";
  created_at: string;
  completed_at: string | null;
  qty: string | null;
  asset_id: string | null;
  asset_symbol: string | null;
  tx_hash: string | null;
  explorer_url: string | null;
  failure_reason: string | null;
  order?: OrderDetail;
  transfer?: TransferDetail;
  ramp?: RampDetail;
}

// ---- Ramps (fiat in and out through a provider) ----------------------------------------------

// APPLE_PAY and GOOGLE_PAY are onramp-only and need a `channel`.
export type RampPaymentMethod = "COINBASE" | "PAYPAL" | "APPLE_PAY" | "GOOGLE_PAY";
export type RampDirection = "onramp" | "offramp";
export type RampStatus = "created" | "pending" | "completed" | "failed" | "expired";

export interface CreateRampRequest {
  payment_method: RampPaymentMethod;
  direction: RampDirection;
  // Fiat to spend on an onramp, or settlement stablecoin to sell on an offramp. Above 0, at most 100000.
  amount: string;
  channel?: "web" | "ios" | "android";
}

export interface RampBridgePlan {
  id: string;
  payloads: UnsignedPayload[];
  steps: { kind: string; amount: string; asset_symbol: string; dst_asset_symbol?: string; src_chain: string }[];
  shortfall: { amount: string; asset_symbol: string };
}

export interface CreateRampResponse {
  id: string;
  redirect_url: string;
  bridge_plan?: RampBridgePlan;
}

export interface RampDetail {
  id: string;
  payment_method: RampPaymentMethod;
  direction: RampDirection;
  status: RampStatus;
  amount: string;
  chain: string;
  asset_symbol?: string;
  asset_amount?: string;
  fiat_currency?: string;
  fiat_amount?: string;
  fee_amount?: string;
  fee_currency?: string;
  exchange_rate?: string;
  wallet_address?: string;
  provider_wallet_address?: string;
  tx_hash?: string;
  redirect_url?: string;
  failure_reason?: string;
  created_at: string;
  updated_at: string;
  completed_at?: string;
}

export interface ListRampsQuery {
  status?: RampStatus;
  cursor?: string;
  limit?: number;
}

export interface RampTransferPrepareResponse {
  transfer_id: string;
  payloads: UnsignedPayload[];
}

export interface RampTransferExecuteResponse {
  tx_hash: string;
  chain: string;
  asset: string;
  from: string;
  to: string;
  sent: string;
  fee: string;
  received: string;
}
