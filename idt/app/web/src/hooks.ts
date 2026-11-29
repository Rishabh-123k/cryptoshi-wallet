import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { api } from "./api.ts";
import type { SettlementState } from "./components/ui.tsx";
import type { MarketDetail, PriceMap, PriceTick } from "./types.ts";

const QUOTE_REFRESH_MS = 10_000;
const SETTLE_POLL_MS = 2_000;
const SETTLE_TIMEOUT_MS = 60_000;

export function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

// Polling pauses in a hidden tab, so a returning viewer gets a fresh quote before they can confirm a stale one.
function useLiveQuote<T>(path: string, body: Record<string, unknown>, enabled: boolean, refresh: boolean) {
  return useQuery({
    queryKey: ["quote", path, body],
    queryFn: () => api<T>(path, { method: "POST", body }),
    enabled,
    refetchInterval: refresh ? QUOTE_REFRESH_MS : false,
    refetchOnWindowFocus: "always",
    retry: false,
    gcTime: 0,
  });
}

export function settlementState(input: {
  dryRun?: boolean;
  signing: boolean;
  startedAt: number | null;
  status: string | undefined;
  terminal: readonly string[];
  success: string;
  now: number;
}): SettlementState | null {
  const { dryRun, signing, startedAt, status, terminal, success, now } = input;
  if (signing) return "signing";
  if (dryRun) return "dry_run";
  if (startedAt === null) return null;
  if (status !== undefined && terminal.includes(status)) return status === success ? "succeeded" : "failed";
  return now - startedAt > SETTLE_TIMEOUT_MS ? "timed_out" : "pending";
}

function useSettlement<T extends { status: string }>(path: string | null, terminal: readonly string[], startedAt: number) {
  const isTerminal = (status?: string) => status !== undefined && terminal.includes(status);
  return useQuery({
    queryKey: ["settlement", path],
    queryFn: () => api<T>(path!),
    enabled: path !== null,
    refetchInterval: (q) =>
      isTerminal(q.state.data?.status) || Date.now() - startedAt > SETTLE_TIMEOUT_MS ? false : SETTLE_POLL_MS,
    gcTime: 0,
  });
}

interface PreparedFlowOptions<K extends string, Prepared = unknown> {
  path: "/api/orders" | "/api/transfers";
  idKey: K;
  // Plain fields, or a nested `view` object for a YES/NO view trade.
  body: Record<string, unknown>;
  ready: boolean;
  // Each prepare creates a real order or transfer upstream; only a price that moves is worth re-quoting.
  refresh: boolean;
  terminal: readonly string[];
  success: string;
  // Extra fields the execute call must carry, built from the reviewed quote (e.g. a confirmation token).
  executeBody?: (prepared: Prepared) => unknown;
}

export function usePreparedFlow<K extends string, Prepared extends Record<K, string>, Detail extends { status: string }>({
  path,
  idKey,
  body,
  ready,
  refresh,
  terminal,
  success,
  executeBody,
}: PreparedFlowOptions<K, Prepared>) {
  const queryClient = useQueryClient();
  const [executed, setExecuted] = useState<{ id: string; startedAt: number } | null>(null);
  const [dryRun, setDryRun] = useState<Record<string, string> | null>(null);

  const execute = useMutation({
    mutationFn: (prepared: Prepared) =>
      api<Record<string, string>>(`${path}/${encodeURIComponent(prepared[idKey])}/execute`, {
        method: "POST",
        body: executeBody?.(prepared),
      }),
    onSuccess: (res) => {
      if (res.status === "dry_run") setDryRun(res);
      else setExecuted({ id: res[idKey]!, startedAt: Date.now() });
    },
  });
  const quote = useLiveQuote<Prepared>(path, body, ready && execute.isIdle && executed === null && dryRun === null, refresh);
  const settlement = useSettlement<Detail>(
    executed && `${path}/${encodeURIComponent(executed.id)}`,
    terminal,
    executed?.startedAt ?? 0,
  );

  const status = settlement.data?.status;
  const [, setDeadlinePassed] = useState(false);
  useEffect(() => {
    setDeadlinePassed(false);
    if (!executed) return;
    const timer = setTimeout(() => setDeadlinePassed(true), executed.startedAt + SETTLE_TIMEOUT_MS + 1 - Date.now());
    return () => clearTimeout(timer);
  }, [executed]);
  useEffect(() => {
    if (status !== success) return;
    void queryClient.invalidateQueries({ queryKey: ["portfolio"] });
    void queryClient.invalidateQueries({ queryKey: ["transactions"] });
  }, [status, success, queryClient]);

  return {
    quote,
    settlement,
    dryRun,
    flow: settlementState({
      dryRun: dryRun !== null,
      signing: execute.isPending,
      startedAt: executed?.startedAt ?? null,
      status,
      terminal,
      success,
      now: Date.now(),
    }),
    executeError: execute.error,
    canConfirm: quote.data !== undefined && !quote.isError && !quote.isFetching && execute.isIdle,
    confirm: () => quote.data && execute.mutate(quote.data),
    reset: () => {
      setExecuted(null);
      setDryRun(null);
      execute.reset();
    },
    retry: () => {
      execute.reset();
      void quote.refetch();
    },
  };
}

// ---- Live prices -------------------------------------------------------------------------------

const STREAM_MAX_SYMBOLS = 50;
const POLL_FALLBACK_MS = 20_000;
const POLL_MAX_SYMBOLS = 10;
// EventSource retries on its own; after this many errors in a row the feed gives up and polls instead.
const STREAM_MAX_ERRORS = 3;

/** Upper-cased, de-duplicated, sorted and capped, so the same set always opens the same stream. */
export function normalizeSymbols(symbols: readonly string[], max = STREAM_MAX_SYMBOLS): string[] {
  return [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter((s) => /^[A-Z0-9.\-]{1,24}$/.test(s)))].sort().slice(0, max);
}

/** Parses one `prices` SSE frame; malformed frames and missing entries are dropped rather than thrown. */
export function parsePriceFrame(data: string): PriceMap {
  let raw: unknown;
  try {
    raw = JSON.parse(data);
  } catch {
    return {};
  }
  if (!raw || typeof raw !== "object") return {};
  const out: PriceMap = {};
  for (const [symbol, tick] of Object.entries(raw as Record<string, unknown>)) {
    if (!tick || typeof tick !== "object") continue;
    const t = tick as Partial<PriceTick>;
    out[symbol.toUpperCase()] = { price: t.price ?? null, change_24h: t.change_24h ?? null, as_of: t.as_of ?? null };
  }
  return out;
}

/** Merges new ticks over old ones; a null price never overwrites a known price. */
export function mergePrices(prev: PriceMap, next: PriceMap): PriceMap {
  const out = { ...prev };
  for (const [symbol, tick] of Object.entries(next)) {
    if (!tick) continue;
    const old = out[symbol];
    out[symbol] = tick.price === null && old?.price ? old : tick;
  }
  return out;
}

interface EventSourceLike {
  readyState: number;
  addEventListener(type: string, listener: (e: { data: string }) => void): void;
  close(): void;
  onerror: ((e: unknown) => void) | null;
  onopen: ((e: unknown) => void) | null;
}

export interface LiveFeedOptions {
  symbols: string[];
  onPrices: (prices: PriceMap) => void;
  onMode?: (mode: LiveMode) => void;
  createSource?: ((url: string) => EventSourceLike) | null;
  poll: (symbols: string[]) => Promise<PriceMap>;
  pollMs?: number;
  timers?: { setInterval: typeof setInterval; clearInterval: typeof clearInterval };
}

export type LiveMode = "idle" | "stream" | "polling";

/**
 * Prices over SSE (/api/stream/prices), falling back to polling when EventSource is missing or the stream keeps failing.
 * Returns a stop function that closes the stream and clears the poll timer.
 */
export function startLiveFeed({
  symbols,
  onPrices,
  onMode,
  createSource,
  poll,
  pollMs = POLL_FALLBACK_MS,
  timers = { setInterval, clearInterval },
}: LiveFeedOptions): () => void {
  let stopped = false;
  let source: EventSourceLike | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let errors = 0;

  if (symbols.length === 0) {
    onMode?.("idle");
    return () => undefined;
  }

  function startPolling() {
    if (stopped || timer !== null) return;
    onMode?.("polling");
    const pollSymbols = symbols.slice(0, POLL_MAX_SYMBOLS);
    const tick = () =>
      poll(pollSymbols)
        .then((p) => !stopped && onPrices(p))
        .catch(() => undefined);
    void tick();
    // Called unbound: window.setInterval invoked as timers.setInterval (this = timers) throws "Illegal invocation".
    const every = timers.setInterval;
    timer = every(tick, pollMs);
  }

  if (!createSource) {
    startPolling();
  } else {
    source = createSource(`/api/stream/prices?symbols=${encodeURIComponent(symbols.join(","))}`);
    onMode?.("stream");
    source.addEventListener("prices", (e) => {
      errors = 0;
      if (!stopped) onPrices(parsePriceFrame(e.data));
    });
    source.onopen = () => {
      errors = 0;
    };
    source.onerror = () => {
      errors += 1;
      // readyState 2 is CLOSED: the server refused the stream (e.g. 401), so EventSource won't retry.
      if (source && (source.readyState === 2 || errors >= STREAM_MAX_ERRORS)) {
        source.close();
        source = null;
        startPolling();
      }
    };
  }

  return () => {
    stopped = true;
    source?.close();
    const clear = timers.clearInterval;
    if (timer !== null) clear(timer);
  };
}

// Fallback reader: the per-symbol detail route already carries price and 24h change (cached server-side for 60s).
async function pollDetails(symbols: string[]): Promise<PriceMap> {
  const rows = await Promise.allSettled(
    symbols.map((s) => api<MarketDetail>(`/api/markets/${encodeURIComponent(s)}?window=24h`)),
  );
  const out: PriceMap = {};
  rows.forEach((r, idx) => {
    if (r.status === "fulfilled") {
      out[symbols[idx]!] = { price: r.value.price ?? null, change_24h: r.value.change_24h ?? null, as_of: r.value.as_of ?? null };
    }
  });
  return out;
}

/** Live price ticks for the given symbols; the map is keyed by upper-case symbol. */
export function useLivePrices(symbols: readonly string[]): { prices: PriceMap; mode: LiveMode } {
  const key = normalizeSymbols(symbols).join(",");
  const [prices, setPrices] = useState<PriceMap>({});
  const [mode, setMode] = useState<LiveMode>("idle");
  useEffect(() => {
    const list = key ? key.split(",") : [];
    return startLiveFeed({
      symbols: list,
      onPrices: (p) => setPrices((prev) => mergePrices(prev, p)),
      onMode: setMode,
      createSource: typeof EventSource === "undefined" ? null : (url) => new EventSource(url) as unknown as EventSourceLike,
      poll: pollDetails,
    });
  }, [key]);
  return useMemo(() => ({ prices, mode }), [prices, mode]);
}
