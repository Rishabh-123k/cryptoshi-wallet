import { deps, tmFetch, tmStream } from "./client.ts";
import type {
  AssetAvailability,
  AssetItem,
  AssetRestrictions,
  BatchPriceHistoryResponse,
  CancelOrderResponse,
  CandleHistoryResponse,
  ListOrdersQuery,
  ListTransactionsQuery,
  ListTransfersQuery,
  MarketDataSelector,
  PriceResponse,
  BalancesResponse,
  CreateOrderRequest,
  CreateOrderResponse,
  CreateRampRequest,
  CreateRampResponse,
  CreateTransferRequest,
  ListRampsQuery,
  RampDetail,
  RampTransferExecuteResponse,
  RampTransferPrepareResponse,
  ExecuteOrderResponse,
  OrderDetail,
  OrganizationUser,
  Page,
  PortfolioResponse,
  PriceHistoryResponse,
  TransactionDetail,
  TransferDetail,
} from "./types.ts";

const GATEWAY = "/v1/gateway";
const MARKET = "/v1/defi/market";

function query(params: Record<string, string | number | undefined>): string {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") q.set(key, String(value));
  }
  const text = q.toString();
  return text ? `?${text}` : "";
}

function selector(s: MarketDataSelector, single = false): Record<string, string> {
  if ("assetIds" in s) return { [single ? "asset_id" : "asset_ids"]: s.assetIds.join(",") };
  return { [single ? "symbol" : "symbols"]: s.symbols.join(",") };
}

export async function createOrganizationUser(externalRefId: string, signerPublicKey: string): Promise<OrganizationUser> {
  return tmFetch(`/v1/account/organizations/${await deps.organizationId()}/users`, {
    method: "POST",
    body: { external_ref_id: externalRefId, signer_public_key: signerPublicKey },
  });
}

// With no asset class this is the DeFi crypto list the wallet always read. Stocks are opt-in upstream.
export function listAssets(options: { assetClass?: string; venue?: string } = {}): Promise<Page<AssetItem>> {
  const { assetClass, venue = assetClass ? undefined : "defi" } = options;
  const params = assetClass ? { venue, asset_class: assetClass } : { venue, limit: 100 };
  return tmFetch(`${GATEWAY}/assets${query(params)}`, { auth: "none" });
}

// Countries each set of assets can't be traded from. Public.
export function restrictions(): Promise<AssetRestrictions> {
  return tmFetch(`${GATEWAY}/assets/restrictions`, { auth: "none" });
}

// What the requesting country (this server's, since every call originates here) may trade.
export function availability(): Promise<AssetAvailability> {
  return tmFetch(`${GATEWAY}/assets/availability`);
}

export function priceHistory(symbol: string, window = "24h", resolution = "5m"): Promise<PriceHistoryResponse> {
  return tmFetch(`${MARKET}/prices/history${query({ symbol, window, resolution })}`, { auth: "none" });
}

// One symbol's 1h/4h/24h OHLC summary. The endpoint takes a single asset, so batch reads use priceHistoryBatch.
export function prices(symbol: string): Promise<PriceResponse> {
  return tmFetch(`${MARKET}/prices${query({ symbol })}`, { auth: "none" });
}

// Unknown assets come back as per-entry errors, not a failed request.
export function priceHistoryBatch(
  assets: MarketDataSelector,
  window = "24h",
  resolution = "1h",
): Promise<BatchPriceHistoryResponse> {
  return tmFetch(`${MARKET}/prices/history/batch${query({ ...selector(assets), window, resolution })}`, { auth: "none" });
}

export function candles(asset: MarketDataSelector, window = "30d", resolution = "1d"): Promise<CandleHistoryResponse> {
  return tmFetch(`${MARKET}/prices/candles${query({ ...selector(asset, true), window, resolution })}`, { auth: "none" });
}

// Account events (orders, transfers, ramps) for every user the organization serves, as server-sent events.
// The org token streams all users; TM-On-Behalf-Of is refused, so callers filter by each event's user_id.
export function streamEvents(signal?: AbortSignal, lastEventId?: string): Promise<Response> {
  return tmStream("/v1/events", signal, { auth: "org", headers: lastEventId ? { "Last-Event-ID": lastEventId } : {} });
}

// Best bid/offer server-sent events, relayed as-is. The caller owns the body and must cancel it.
export function streamBbo(signal?: AbortSignal): Promise<Response> {
  return tmStream(`${MARKET}/stream/bbo`, signal);
}

export function unifiedBalances(userId: string): Promise<BalancesResponse> {
  return tmFetch(`${GATEWAY}/balances/unified`, { onBehalfOf: userId });
}

export function portfolio(userId: string): Promise<PortfolioResponse> {
  return tmFetch(`${GATEWAY}/portfolio`, { onBehalfOf: userId });
}

export function balances(userId: string): Promise<BalancesResponse> {
  return tmFetch(`${GATEWAY}/balances`, { onBehalfOf: userId });
}

export function createOrder(userId: string, order: CreateOrderRequest): Promise<CreateOrderResponse> {
  return tmFetch(`${GATEWAY}/orders`, {
    method: "POST",
    onBehalfOf: userId,
    body: { ...order, type: "market" },
  });
}

export function executeOrder(userId: string, orderId: string, signatures: string[]): Promise<ExecuteOrderResponse> {
  return tmFetch(`${GATEWAY}/orders/${encodeURIComponent(orderId)}/execute`, {
    method: "POST",
    onBehalfOf: userId,
    body: { signatures, auth_type: "api_key" },
  });
}

export function getOrder(userId: string, orderId: string): Promise<OrderDetail> {
  return tmFetch(`${GATEWAY}/orders/${encodeURIComponent(orderId)}`, { onBehalfOf: userId });
}

export function listOrders(userId: string, q: ListOrdersQuery = {}): Promise<Page<OrderDetail>> {
  const params = { limit: q.limit ?? 50, cursor: q.cursor, status: q.status?.join(","), venue: q.venue };
  return tmFetch(`${GATEWAY}/orders${query(params)}`, { onBehalfOf: userId });
}

// CeFi: canceled at once (202, no body). Resting DeFi: payloads to sign and pass to executeCancel.
export function cancelOrder(userId: string, orderId: string): Promise<CancelOrderResponse | undefined> {
  return tmFetch(`${GATEWAY}/orders/${encodeURIComponent(orderId)}/cancel`, { method: "POST", onBehalfOf: userId });
}

export function executeCancel(userId: string, orderId: string, signatures: string[]): Promise<ExecuteOrderResponse> {
  return tmFetch(`${GATEWAY}/orders/${encodeURIComponent(orderId)}/cancel/execute`, {
    method: "POST",
    onBehalfOf: userId,
    body: { signatures, auth_type: "api_key" },
  });
}

export function createTransfer(userId: string, transfer: CreateTransferRequest): Promise<TransferDetail> {
  return tmFetch(`${GATEWAY}/transfers`, {
    method: "POST",
    onBehalfOf: userId,
    body: { ...transfer, qty_unit: "base" },
  });
}

export function executeTransfer(userId: string, transferId: string, signatures: string[]): Promise<TransferDetail> {
  return tmFetch(`${GATEWAY}/transfers/${encodeURIComponent(transferId)}/execute`, {
    method: "POST",
    onBehalfOf: userId,
    body: { signatures, auth_type: "api_key" },
  });
}

export function getTransfer(userId: string, transferId: string): Promise<TransferDetail> {
  return tmFetch(`${GATEWAY}/transfers/${encodeURIComponent(transferId)}`, { onBehalfOf: userId });
}

export function listTransfers(userId: string, q: ListTransfersQuery = {}): Promise<Page<TransferDetail>> {
  return tmFetch(`${GATEWAY}/transfers${query({ limit: q.limit ?? 50, cursor: q.cursor, status: q.status })}`, {
    onBehalfOf: userId,
  });
}

export function listTransactions(userId: string, q: ListTransactionsQuery = {}): Promise<Page<TransactionDetail>> {
  const params = { limit: q.limit ?? 50, cursor: q.cursor, type: q.type?.join(","), id: q.id };
  return tmFetch(`${GATEWAY}/transactions${query(params)}`, { onBehalfOf: userId });
}

// ---- Ramps: fiat in and out through PayPal, Coinbase, Apple Pay or Google Pay ----------------------

// An onramp has nothing to sign: the user pays on the provider's redirect_url. An offramp is created here,
// completed on the provider page, then its on-chain transfer is prepared, signed and executed below.
export function createRamp(userId: string, ramp: CreateRampRequest): Promise<CreateRampResponse> {
  return tmFetch(`${GATEWAY}/ramps`, { method: "POST", onBehalfOf: userId, body: ramp });
}

export function listRamps(userId: string, q: ListRampsQuery = {}): Promise<Page<RampDetail>> {
  return tmFetch(`${GATEWAY}/ramps${query({ limit: q.limit ?? 50, cursor: q.cursor, status: q.status })}`, { onBehalfOf: userId });
}

export function getRamp(userId: string, rampId: string): Promise<RampDetail> {
  return tmFetch(`${GATEWAY}/ramps/${encodeURIComponent(rampId)}`, { onBehalfOf: userId });
}

export function prepareRamp(userId: string, rampId: string): Promise<RampTransferPrepareResponse> {
  return tmFetch(`${GATEWAY}/ramps/${encodeURIComponent(rampId)}/prepare`, { method: "POST", onBehalfOf: userId });
}

export function executeRamp(userId: string, rampId: string, transferId: string, signatures: string[]): Promise<RampTransferExecuteResponse> {
  return tmFetch(`${GATEWAY}/ramps/${encodeURIComponent(rampId)}/execute`, {
    method: "POST",
    onBehalfOf: userId,
    body: { transfer_id: transferId, signatures, auth_type: "api_key" },
  });
}
