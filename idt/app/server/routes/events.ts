import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { AppDeps } from "../app.ts";
import { AccountEventHub, type HubMessage } from "../events.ts";
import { gatewayUserId, requireCustomer, type AppEnv } from "../session.ts";

const KEEPALIVE_MS = 15_000;

/**
 * `GET /api/stream/account`: the signed-in customer's order, transfer and ramp events, live from True
 * Markets. Frames: `status` {upstream}, `account` {type, resource, id, status, …}, `reset` {reason}.
 * A browser treats `status: unavailable` (or any stream error) as "keep polling".
 */
export function eventRoutes({ gateway }: Pick<AppDeps, "gateway">, hub = new AccountEventHub({ open: (signal, lastId) => gateway.streamEvents(signal, lastId) })) {
  return new Hono<AppEnv>().get("/stream/account", requireCustomer, (c) => {
    const userId = gatewayUserId(c.var.customer);
    return streamSSE(c, async (stream) => {
      const queue: HubMessage[] = [];
      let wake: (() => void) | null = null;
      const unsubscribe = hub.subscribe(userId, (m) => {
        queue.push(m);
        wake?.();
      });
      let closed = false;
      stream.onAbort(() => {
        closed = true;
        unsubscribe();
        wake?.();
      });
      try {
        while (!closed) {
          if (!queue.length) {
            await new Promise<void>((resolve) => {
              wake = resolve;
              setTimeout(resolve, KEEPALIVE_MS);
            });
            wake = null;
            if (!queue.length && !closed) await stream.write(": keepalive\n\n");
            continue;
          }
          const m = queue.shift()!;
          if (m.kind === "event") {
            const e = m.event;
            await stream.writeSSE({
              event: "account",
              id: e.seq ?? undefined,
              data: JSON.stringify({ type: e.type, resource: e.resource, id: e.id, status: e.status, created_at: e.createdAt, ...e.detail }),
            });
          } else if (m.kind === "reset") {
            await stream.writeSSE({ event: "reset", data: JSON.stringify({ reason: m.reason }) });
          } else {
            await stream.writeSSE({ event: "status", data: JSON.stringify({ upstream: m.upstream, ...(m.detail && { detail: m.detail }) }) });
          }
        }
      } finally {
        unsubscribe();
      }
    });
  });
}
