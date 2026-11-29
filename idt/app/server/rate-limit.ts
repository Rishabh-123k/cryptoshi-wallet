import type { Context } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";

const SWEEP_EVERY = 1_000;

/**
 * Sliding-window counters kept in process memory. cryptoshi runs on one machine, so this sees every request; a
 * restart forgets the counts. Each key keeps the times of its hits inside the window, at most `limit` of them.
 */
export class SlidingWindow {
  readonly #hits = new Map<string, number[]>();
  #writes = 0;

  constructor(
    readonly limit: number,
    readonly windowMs: number,
  ) {}

  #recent(key: string, now: number): number[] {
    const hits = (this.#hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (hits.length) this.#hits.set(key, hits);
    else this.#hits.delete(key);
    return hits;
  }

  /** Whole seconds until `key` may try again, or 0 while it's under the limit. Counts nothing. */
  retryAfter(key: string, now = Date.now()): number {
    const hits = this.#recent(key, now);
    if (hits.length < this.limit) return 0;
    return Math.max(1, Math.ceil((hits[hits.length - this.limit]! + this.windowMs - now) / 1000));
  }

  hit(key: string, now = Date.now()): void {
    const hits = this.#recent(key, now);
    hits.push(now);
    this.#hits.set(key, hits.slice(-this.limit));
    if (++this.#writes % SWEEP_EVERY === 0) for (const k of [...this.#hits.keys()]) this.#recent(k, now);
  }

  reset(key: string): void {
    this.#hits.delete(key);
  }
}

/**
 * The visitor's IP. On Fly.io the socket peer is Fly's edge proxy, which sets Fly-Client-IP to the real client, so
 * that header is read there (FLY_APP_NAME is set on every Fly machine) and ignored anywhere else, where a client
 * could send it itself.
 */
export function clientIp(c: Context): string {
  if (process.env.FLY_APP_NAME) {
    const ip = c.req.header("fly-client-ip");
    if (ip) return ip;
  }
  try {
    return getConnInfo(c).remote.address ?? "unknown";
  } catch {
    // app.request() in tests has no socket.
    return "unknown";
  }
}
