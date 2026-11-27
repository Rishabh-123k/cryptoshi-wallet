/**
 * True Markets account events (`GET /v1/events`, SSE) relayed to browsers.
 *
 * The org token streams the events of every user the organization serves, and the stream refuses
 * TM-On-Behalf-Of, so the server holds one upstream connection and fans each event out only to the
 * browser sessions of the event's own user. It opens on the first subscriber, resumes with
 * Last-Event-ID after a drop, and closes when nobody is listening.
 */

export interface SseFrame {
  id?: string;
  event?: string;
  data?: string;
  retry?: number;
  // True for a frame made only of comments (": heartbeat").
  comment?: boolean;
}

/** Splits buffered SSE text into complete frames; whatever follows the last blank line is returned as `rest`. */
export function parseSseFrames(buffer: string): { frames: SseFrame[]; rest: string } {
  const text = buffer.replace(/\r\n?/g, "\n");
  const frames: SseFrame[] = [];
  let start = 0;
  let end: number;
  while ((end = text.indexOf("\n\n", start)) !== -1) {
    const frame = parseFrame(text.slice(start, end));
    if (frame) frames.push(frame);
    start = end + 2;
  }
  return { frames, rest: text.slice(start) };
}

function parseFrame(block: string): SseFrame | null {
  const frame: SseFrame = {};
  const data: string[] = [];
  let fields = 0;
  let comments = 0;
  for (const line of block.split("\n")) {
    if (line === "") continue;
    if (line.startsWith(":")) {
      comments++;
      continue;
    }
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    fields++;
    if (field === "data") data.push(value);
    else if (field === "id") frame.id = value;
    else if (field === "event") frame.event = value;
    else if (field === "retry" && /^\d+$/.test(value)) frame.retry = Number(value);
  }
  if (data.length) frame.data = data.join("\n");
  if (!fields && !comments) return null;
  if (!data.length && !frame.event && comments) frame.comment = true;
  return frame;
}

export type AccountResource = "order" | "transfer" | "ramp";

export interface AccountEvent {
  kind: "event";
  seq: string | null;
  type: string;
  resource: AccountResource;
  userId: string;
  id: string;
  status: string | null;
  createdAt: string | null;
  // The few fields a browser needs to settle a ticket; the full resource stays server-side.
  detail: { failure_reason?: string; tx_hash?: string; explorer_url?: string; direction?: string };
}

export type ParsedFrame =
  | AccountEvent
  | { kind: "reset"; seq: string | null; reason: string }
  | { kind: "heartbeat"; seq: string | null }
  | { kind: "retry"; ms: number };

function str(v: unknown): string | undefined {
  return typeof v === "string" && v !== "" ? v : undefined;
}

/** One frame as a typed account event, a reset, a heartbeat or a retry hint; junk comes back null. */
export function parseAccountFrame(frame: SseFrame): ParsedFrame | null {
  const seq = frame.id ?? null;
  if (frame.event === "reset") {
    let reason = "unknown";
    try {
      reason = str((JSON.parse(frame.data ?? "{}") as { reason?: unknown }).reason) ?? reason;
    } catch {
      // keep "unknown"
    }
    return { kind: "reset", seq, reason };
  }
  if (frame.data === undefined) {
    if (frame.retry !== undefined && seq === null && !frame.comment) return { kind: "retry", ms: frame.retry };
    return seq !== null || frame.comment ? { kind: "heartbeat", seq } : null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(frame.data);
  } catch {
    return null;
  }
  const env = raw as { type?: unknown; user_id?: unknown; created_at?: unknown; data?: unknown };
  const type = str(env.type) ?? str(frame.event);
  const userId = str(env.user_id);
  if (!type || !userId || !env.data || typeof env.data !== "object") return null;
  const resource = type.split(".")[0];
  if (resource !== "order" && resource !== "transfer" && resource !== "ramp") return null;
  const data = env.data as Record<string, unknown>;
  const id = resource === "order" ? str(data.order_id) : str(data.id);
  if (!id) return null;
  const detail: AccountEvent["detail"] = {};
  for (const key of ["failure_reason", "tx_hash", "explorer_url", "direction"] as const) {
    const v = str(data[key]);
    if (v) detail[key] = v;
  }
  return {
    kind: "event",
    seq,
    type,
    resource,
    userId,
    id,
    status: str(data.status) ?? null,
    createdAt: str(env.created_at) ?? null,
    detail,
  };
}

export type HubMessage = { kind: "event"; event: AccountEvent } | { kind: "reset"; reason: string } | { kind: "status"; upstream: UpstreamState; detail?: string };
export type UpstreamState = "connecting" | "open" | "retrying" | "unavailable";

export interface HubOptions {
  open: (signal: AbortSignal, lastEventId?: string) => Promise<Response>;
  // Waits between reconnects; the stream's own `retry:` hint wins when it is longer.
  backoffMs?: (attempt: number) => number;
  // After this many failed connects in a row, subscribers are told to poll; the hub keeps trying slower.
  unavailableAfter?: number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  log?: (message: string) => void;
}

const defaultSleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    });
  });

export class AccountEventHub {
  readonly #subs = new Map<string, Set<(m: HubMessage) => void>>();
  readonly #opts: Required<HubOptions>;
  #abort: AbortController | null = null;
  #lastId: string | undefined;
  #retryMs = 3000;
  #state: UpstreamState = "connecting";

  constructor(options: HubOptions) {
    this.#opts = {
      // 2 s, 4 s, … capped at 5 minutes, so a stream that stays down (e.g. a 404) costs little.
      backoffMs: (n) => Math.min(300_000, 1000 * 2 ** Math.min(n, 9)),
      unavailableAfter: 3,
      sleep: defaultSleep,
      log: (m) => console.warn(m),
      ...options,
    };
  }

  get state(): UpstreamState {
    return this.#state;
  }

  get lastEventId(): string | undefined {
    return this.#lastId;
  }

  subscriberCount(): number {
    let n = 0;
    for (const set of this.#subs.values()) n += set.size;
    return n;
  }

  /** Listens for one gateway user's events. Returns the unsubscribe function. */
  subscribe(userId: string, listener: (m: HubMessage) => void): () => void {
    const set = this.#subs.get(userId) ?? new Set();
    set.add(listener);
    this.#subs.set(userId, set);
    listener({ kind: "status", upstream: this.#state });
    if (!this.#abort) this.#start();
    return () => {
      set.delete(listener);
      if (!set.size) this.#subs.delete(userId);
      if (!this.subscriberCount()) this.stop();
    };
  }

  stop(): void {
    this.#abort?.abort();
    this.#abort = null;
  }

  #broadcast(m: HubMessage) {
    for (const set of this.#subs.values()) for (const fn of set) fn(m);
  }

  #setState(state: UpstreamState, detail?: string) {
    if (state === this.#state && !detail) return;
    this.#state = state;
    this.#broadcast({ kind: "status", upstream: state, detail });
  }

  /** Applies one upstream frame. Exposed for tests. */
  handle(frame: SseFrame): void {
    const parsed = parseAccountFrame(frame);
    if (!parsed) return;
    if (parsed.kind === "retry") {
      this.#retryMs = parsed.ms;
      return;
    }
    if (parsed.seq) this.#lastId = parsed.seq;
    if (frame.retry !== undefined) this.#retryMs = frame.retry;
    if (parsed.kind === "reset") {
      // Events may have been missed: every listener refetches its lists.
      this.#broadcast({ kind: "reset", reason: parsed.reason });
      return;
    }
    if (parsed.kind === "event") {
      for (const fn of this.#subs.get(parsed.userId) ?? []) fn({ kind: "event", event: parsed });
    }
  }

  #start() {
    const abort = new AbortController();
    this.#abort = abort;
    void this.#run(abort.signal);
  }

  async #run(signal: AbortSignal) {
    let failures = 0;
    while (!signal.aborted) {
      try {
        this.#setState(failures ? "retrying" : "connecting");
        const res = await this.#opts.open(signal, this.#lastId);
        failures = 0;
        this.#setState("open");
        const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        try {
          while (!signal.aborted) {
            const { value, done } = await reader.read();
            if (done) break;
            const { frames, rest } = parseSseFrames(buffer + value);
            buffer = rest;
            for (const frame of frames) this.handle(frame);
          }
        } finally {
          await reader.cancel().catch(() => undefined);
        }
      } catch (err) {
        if (signal.aborted) break;
        failures++;
        const message = err instanceof Error ? err.message : String(err);
        this.#opts.log(`account events: ${message}`);
        if (failures >= this.#opts.unavailableAfter) this.#setState("unavailable", message);
      }
      if (signal.aborted) break;
      // The stream closes normally every 30–35 minutes too; reconnect after the advertised retry.
      await this.#opts.sleep(Math.max(this.#retryMs, failures ? this.#opts.backoffMs(failures) : 0), signal);
    }
  }
}
