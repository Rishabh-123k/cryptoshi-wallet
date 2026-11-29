import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AssetRow,
  CancelResult,
  CandleWindow,
  Contact,
  CreatedRamp,
  PreparedOfframp,
  RampDetail,
  RampProvider,
  HistoryWindow,
  Jar,
  JarsSummary,
  Issuer,
  MarketDetail,
  OpenOrder,
  Page,
  Portfolio,
  PortfolioHistory,
  Profile,
  StocksPage,
  TransactionDetail,
  WatchItem,
} from "./types.ts";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

interface Envelope {
  code?: string;
  message?: string;
}

export async function api<T>(path: string, init: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? "GET",
    headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (res.status === 204) return undefined as T;

  const data: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const envelope = (data ?? {}) as Envelope;
    throw new ApiError(res.status, envelope.message ?? `request failed with status ${res.status}`, envelope.code);
  }
  return data as T;
}

/** 502/503: an upstream (the engine's storage, True Markets) is down, not a bad request. */
export function isUpstreamDown(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 502 || err.status === 503);
}

/** Query retry policy: never retry a 4xx, retry an upstream outage once, anything else twice. */
export function shouldRetry(failures: number, err: unknown): boolean {
  if (err instanceof ApiError && err.status < 500) return false;
  return failures < (isUpstreamDown(err) ? 1 : 2);
}

// Conductor and Tensho both mark a quote that can no longer be signed with code quote_stale.
export function isPriceMoved(err: unknown): boolean {
  return err instanceof ApiError && err.code === "quote_stale";
}

export function useMe() {
  return useQuery({ queryKey: ["me"], queryFn: () => api<Profile>("/api/me") });
}

// Wallet-scoped reads answer 409 until the gateway user is seated, so they wait for it.
function useWalletReady(): boolean {
  return useMe().data?.ready ?? false;
}

export function usePortfolio() {
  return useQuery({
    queryKey: ["portfolio"],
    queryFn: () => api<Portfolio>("/api/portfolio"),
    refetchInterval: 15_000,
    enabled: useWalletReady(),
  });
}

export function useAssets() {
  return useQuery({
    queryKey: ["assets"],
    queryFn: () => api<AssetRow[]>("/api/assets"),
    refetchInterval: 15_000,
  });
}

export function useTransactions() {
  return useQuery({
    queryKey: ["transactions"],
    queryFn: () => api<Page<TransactionDetail>>("/api/transactions"),
    refetchInterval: 15_000,
    enabled: useWalletReady(),
  });
}

/** Builds a query string, dropping empty values. */
export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "");
  return entries.length ? `?${new URLSearchParams(entries.map(([k, v]) => [k, String(v)]))}` : "";
}

// Activity pages by cursor; the first page shares the ["transactions"] key prefix so trades invalidate it.
export function useTransactionPages(type?: string) {
  return useInfiniteQuery({
    queryKey: ["transactions", "pages", type ?? "all"],
    queryFn: ({ pageParam }) => api<Page<TransactionDetail>>(`/api/transactions${qs({ cursor: pageParam, limit: 50, type })}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.pagination.next_cursor ?? undefined,
    refetchInterval: 30_000,
    enabled: useWalletReady(),
  });
}

export function useTransaction(id: string | null) {
  return useQuery({
    queryKey: ["transaction", id],
    queryFn: () => api<TransactionDetail>(`/api/transactions/${encodeURIComponent(id!)}`),
    enabled: id !== null,
  });
}

export function usePortfolioHistory(window: HistoryWindow) {
  return useQuery({
    queryKey: ["portfolio", "history", window],
    queryFn: () => api<PortfolioHistory>(`/api/portfolio/history?window=${window}`),
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
    enabled: useWalletReady(),
  });
}

export interface StocksQuery {
  q?: string;
  issuer?: Issuer;
  orderable?: boolean;
  page?: number;
  page_size?: number;
}

export function useStocks(query: StocksQuery, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["markets", "stocks", query],
    queryFn: () => api<StocksPage>(`/api/markets/stocks${qs({ ...query })}`),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
}

export function useMarketDetail(symbol: string, window: CandleWindow, enabled = true) {
  return useQuery({
    enabled: enabled && symbol !== "",
    queryKey: ["markets", "detail", symbol.toUpperCase(), window],
    queryFn: () => api<MarketDetail>(`/api/markets/${encodeURIComponent(symbol)}?window=${window}`),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
}

export function useWatchlist(enabled = true) {
  return useQuery({ queryKey: ["watchlist"], queryFn: () => api<WatchItem[]>("/api/watchlist"), refetchInterval: 30_000, enabled });
}

export function useToggleWatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ symbol, watched }: { symbol: string; watched: boolean }) =>
      watched
        ? api(`/api/watchlist/${encodeURIComponent(symbol)}`, { method: "DELETE" })
        : api("/api/watchlist", { method: "POST", body: { symbol } }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["watchlist"] });
      void queryClient.invalidateQueries({ queryKey: ["markets", "detail"] });
    },
  });
}

export function useAddressBook() {
  return useQuery({ queryKey: ["address-book"], queryFn: () => api<Contact[]>("/api/address-book") });
}

export function useSaveContact() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Pick<Contact, "label" | "address" | "chain_family">) => api<Contact>("/api/address-book", { method: "POST", body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["address-book"] }),
  });
}

export function useDeleteContact() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/api/address-book/${encodeURIComponent(id)}`, { method: "DELETE" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["address-book"] }),
  });
}

export const OPEN_ORDER_STATUSES = "pending,active";

export function useOpenOrders() {
  return useQuery({
    queryKey: ["orders", "open"],
    queryFn: () => api<Page<OpenOrder>>(`/api/orders?status=${OPEN_ORDER_STATUSES}&limit=50`),
    refetchInterval: 15_000,
    enabled: useWalletReady(),
  });
}

// Under DRY_RUN the server answers status "dry_run" and never sends anything upstream.
export function useCancelOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (orderId: string) => api<CancelResult>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, { method: "POST" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["orders"] }),
  });
}

export function useExecuteCancel() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ orderId, token }: { orderId: string; token: string }) =>
      api<{ order_id: string; status: string }>(`/api/orders/${encodeURIComponent(orderId)}/cancel/execute`, {
        method: "POST",
        body: { confirm_token: token },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["orders"] }),
  });
}

export function useChangePassword() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { current_password: string; new_password: string }) =>
      api<Profile>("/api/password/change", { method: "POST", body }),
    onSuccess: (profile) => queryClient.setQueryData(["me"], profile),
  });
}

const TRADE_ERRORS: Record<string, string> = {
  country_restricted: "Not available in your country",
  market_unavailable: "Market unavailable",
  quote_stale: "Price moved",
  unfunded: "Not enough funds",
  quote_issue: "Quote problem",
  quote_rejected: "Order rejected",
  funds_allocated: "Funds are held by open orders",
  already_submitted: "Already submitted",
  rate_limited: "Too many requests",
  not_tradeable: "Not tradeable here",
  over_cap: "Over the per-order cap",
  over_total_cap: "Over the total live-trading cap",
  no_requires_holding: "NO needs a holding",
  view_mismatch: "View doesn't match",
  view_expired: "This contract has resolved",
  order_not_open: "Order isn't open",
  confirm_invalid: "Confirmation invalid",
  evidence_changed: "New evidence landed",
  dry_run: "Simulated (dry run)",
  phone_not_verified: "Phone verification needed",
  phone_verification_expired: "Phone verification expired",
  provider_terms: "Accept the provider's terms",
  amount_below_minimum: "Below the provider's minimum",
  amount_above_maximum: "Above the provider's limit",
  guest_checkout_limit_exceeded: "Guest-checkout limit reached",
  guest_checkout_unavailable: "Guest checkout unavailable",
  region_unavailable: "Not available in your region",
  insufficient_balance: "Not enough USDC",
  chain_not_supported: "Network not supported",
  bridge_required: "USDC is on another chain",
  ramp_not_found: "Cash-out not found",
};

/** A short title for a trading error code; the server's message is always safe to show under it. */
export function tradeErrorTitle(err: unknown): string | undefined {
  return err instanceof ApiError && err.code ? TRADE_ERRORS[err.code] : undefined;
}

export function useJars() {
  return useQuery({
    queryKey: ["jars"],
    queryFn: () => api<JarsSummary>("/api/jars"),
    refetchInterval: 30_000,
    enabled: useWalletReady(),
  });
}

export interface JarInput {
  name?: string;
  emoji?: string | null;
  color?: string | null;
  target_usd?: string | null;
  target_date?: string | null;
}

function useJarMutation<V, R>(fn: (v: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries({ queryKey: ["jars"] }) });
}

export function useCreateJar() {
  return useJarMutation((body: JarInput & { name: string; initial_usd?: string }) => api<Jar>("/api/jars", { method: "POST", body }));
}

export function useUpdateJar() {
  return useJarMutation(({ id, ...body }: JarInput & { id: string }) => api<Jar>(`/api/jars/${encodeURIComponent(id)}`, { method: "PATCH", body }));
}

export function useDeleteJar() {
  return useJarMutation((id: string) => api(`/api/jars/${encodeURIComponent(id)}`, { method: "DELETE" }));
}

export function useMoveJar() {
  return useJarMutation(({ id, amount, direction }: { id: string; amount: string; direction: "in" | "out" }) =>
    api<JarsSummary>(`/api/jars/${encodeURIComponent(id)}/move`, { method: "POST", body: { amount, direction } }),
  );
}

// ---- Ramps: top-ups and cash-outs through True Markets ---------------------------------------------

export function useRamps() {
  return useQuery({
    queryKey: ["ramps"],
    queryFn: () => api<Page<RampDetail>>("/api/ramps?limit=10"),
    refetchInterval: 30_000,
    enabled: useWalletReady(),
  });
}

const RAMP_DONE = new Set(["completed", "failed", "expired", "simulated"]);

/** One ramp, polled every 5 s until it settles (account events also refresh it the moment it changes). */
export function useRamp(id: string | null) {
  return useQuery({
    queryKey: ["ramps", id],
    queryFn: () => api<RampDetail>(`/api/ramps/${encodeURIComponent(id!)}`),
    enabled: id !== null,
    refetchInterval: (q) => (RAMP_DONE.has(q.state.data?.status ?? "") ? false : 5_000),
  });
}

export function useCreateOnramp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { provider: RampProvider; amount_usd: string; chain?: string }) =>
      api<CreatedRamp>("/api/ramps/onramp", { method: "POST", body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["ramps"] }),
  });
}

export function useCreateOfframp() {
  return useMutation({
    mutationFn: (body: { provider: RampProvider; amount_usd: string }) => api<CreatedRamp>("/api/ramps/offramp", { method: "POST", body }),
  });
}

export function usePrepareOfframp() {
  return useMutation({
    mutationFn: (rampId: string) => api<PreparedOfframp>(`/api/ramps/${encodeURIComponent(rampId)}/prepare`, { method: "POST", body: {} }),
  });
}

export function useExecuteOfframp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ rampId, token }: { rampId: string; token: string }) =>
      api<{ ramp_id: string; status: string; tx_hash?: string; explorer_url?: string | null }>(`/api/ramps/${encodeURIComponent(rampId)}/execute`, {
        method: "POST",
        body: { confirm_token: token },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["ramps"] });
      void queryClient.invalidateQueries({ queryKey: ["transactions"] });
      void queryClient.invalidateQueries({ queryKey: ["portfolio"] });
    },
  });
}
