import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";

/**
 * Live order, transfer and ramp status from True Markets account events, relayed by the server at
 * /api/stream/account. Each event refreshes exactly the queries it affects (a ticket's settlement poll,
 * Activity, open orders, ramps). Polling stays on underneath, so if the stream is unavailable nothing
 * changes except speed.
 */

export interface AccountEventMessage {
  type: string;
  resource: "order" | "transfer" | "ramp";
  id: string;
  status: string | null;
  created_at?: string | null;
  failure_reason?: string;
  tx_hash?: string;
  explorer_url?: string;
  direction?: string;
}

export type AccountEventsMode = "off" | "connecting" | "live" | "polling";

/** One `account` frame's data; anything malformed is dropped rather than thrown. */
export function parseAccountEvent(data: string): AccountEventMessage | null {
  let raw: unknown;
  try {
    raw = JSON.parse(data);
  } catch {
    return null;
  }
  const m = raw as Partial<AccountEventMessage> | null;
  if (!m || typeof m.type !== "string" || typeof m.id !== "string" || !m.id) return null;
  if (m.resource !== "order" && m.resource !== "transfer" && m.resource !== "ramp") return null;
  return { ...m, status: typeof m.status === "string" ? m.status : null } as AccountEventMessage;
}

/** The upstream state a `status` frame reports, as a browser mode. */
export function modeFromStatus(data: string): AccountEventsMode | null {
  try {
    const upstream = (JSON.parse(data) as { upstream?: unknown }).upstream;
    if (upstream === "open") return "live";
    if (upstream === "unavailable") return "polling";
    if (upstream === "connecting" || upstream === "retrying") return "connecting";
  } catch {
    // fall through
  }
  return null;
}

const SETTLED = new Set(["complete", "completed", "filled"]);

/** Query keys to refresh for one event. Keys are prefixes, as react-query matches them. */
export function queryKeysFor(e: AccountEventMessage): unknown[][] {
  const keys: unknown[][] = [["transactions"], ["transaction", e.id]];
  if (e.resource === "order") keys.push(["settlement", `/api/orders/${encodeURIComponent(e.id)}`], ["orders"]);
  if (e.resource === "transfer") keys.push(["settlement", `/api/transfers/${encodeURIComponent(e.id)}`]);
  if (e.resource === "ramp") keys.push(["ramps"]);
  if ((e.status && SETTLED.has(e.status)) || /\.(filled|completed)$/.test(e.type)) keys.push(["portfolio"], ["jars"]);
  return keys;
}

/** After a reset events may have been missed, so every list the stream keeps fresh is refetched. */
export const RESET_KEYS: unknown[][] = [["transactions"], ["orders"], ["ramps"], ["settlement"], ["portfolio"]];

export function applyAccountEvent(client: Pick<QueryClient, "invalidateQueries">, e: AccountEventMessage): void {
  for (const queryKey of queryKeysFor(e)) void client.invalidateQueries({ queryKey });
}

interface SourceLike {
  readyState: number;
  addEventListener(type: string, listener: (e: { data: string }) => void): void;
  close(): void;
  onerror: ((e: unknown) => void) | null;
}

export interface AccountStreamOptions {
  createSource: ((url: string) => SourceLike) | null;
  onEvent: (e: AccountEventMessage) => void;
  onReset: () => void;
  onMode: (mode: AccountEventsMode) => void;
  timers?: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout };
  reopenMs?: number;
}

const MAX_ERRORS = 3;

/** Opens the account stream; returns a stop function. Without EventSource it reports "polling" and does nothing. */
export function startAccountEvents({
  createSource,
  onEvent,
  onReset,
  onMode,
  // Arrow wrappers: calling the bare globals as methods of this object throws "Illegal invocation" in browsers.
  timers = { setTimeout: ((fn: () => void, ms?: number) => setTimeout(fn, ms)) as typeof setTimeout, clearTimeout: (id) => clearTimeout(id) },
  reopenMs = 30_000,
}: AccountStreamOptions): () => void {
  let stopped = false;
  let source: SourceLike | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let errors = 0;

  if (!createSource) {
    onMode("polling");
    return () => undefined;
  }
  const make = createSource;

  function open() {
    if (stopped) return;
    onMode("connecting");
    const s = make("/api/stream/account");
    source = s;
    s.addEventListener("account", (e) => {
      errors = 0;
      const parsed = parseAccountEvent(e.data);
      if (parsed && !stopped) onEvent(parsed);
    });
    s.addEventListener("reset", () => !stopped && onReset());
    s.addEventListener("status", (e) => {
      const mode = modeFromStatus(e.data);
      if (mode === "live") errors = 0;
      if (mode && !stopped) onMode(mode);
    });
    s.onerror = () => {
      errors += 1;
      // CLOSED (e.g. a 401) never retries on its own; repeated errors mean the relay is down. Poll, try later.
      if (s.readyState === 2 || errors >= MAX_ERRORS) {
        s.close();
        source = null;
        onMode("polling");
        timer = timers.setTimeout(() => {
          errors = 0;
          open();
        }, reopenMs);
      }
    };
  }

  open();
  return () => {
    stopped = true;
    source?.close();
    if (timer !== null) timers.clearTimeout(timer);
  };
}

// ---- React --------------------------------------------------------------------------------------

let currentMode: AccountEventsMode = "off";
const listeners = new Set<() => void>();

function setMode(mode: AccountEventsMode) {
  if (mode === currentMode) return;
  currentMode = mode;
  for (const l of listeners) l();
}

/** Whether order/transfer/ramp status is arriving live, or by polling. */
export function useAccountEventsMode(): AccountEventsMode {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => currentMode,
  );
}

/** Mount once for a signed-in, wallet-ready customer. */
export function useAccountEvents(enabled: boolean): void {
  const client = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    const stop = startAccountEvents({
      createSource: typeof EventSource === "undefined" ? null : (url) => new EventSource(url) as unknown as SourceLike,
      onEvent: (e) => applyAccountEvent(client, e),
      onReset: () => RESET_KEYS.forEach((queryKey) => void client.invalidateQueries({ queryKey })),
      onMode: setMode,
    });
    return () => {
      stop();
      setMode("off");
    };
  }, [enabled, client]);
}
