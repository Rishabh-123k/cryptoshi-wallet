import { describe, expect, it, vi } from "vitest";
import { applyAccountEvent, modeFromStatus, parseAccountEvent, queryKeysFor, startAccountEvents, type AccountEventsMode } from "./accountEvents.ts";

class FakeSource {
  static made: FakeSource[] = [];
  readyState = 0;
  closed = false;
  onerror: ((e: unknown) => void) | null = null;
  listeners = new Map<string, (e: { data: string }) => void>();
  constructor(readonly url: string) {
    FakeSource.made.push(this);
  }
  addEventListener(type: string, fn: (e: { data: string }) => void) {
    this.listeners.set(type, fn);
  }
  emit(type: string, data: string) {
    this.listeners.get(type)?.({ data });
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
}

describe("account event messages", () => {
  it("parses a relayed event and drops junk", () => {
    expect(parseAccountEvent('{"type":"order.filled","resource":"order","id":"o1","status":"complete"}')).toMatchObject({ id: "o1", status: "complete" });
    expect(parseAccountEvent('{"type":"ramp.updated","resource":"ramp","id":"r1"}')).toMatchObject({ status: null });
    expect(parseAccountEvent("nope")).toBeNull();
    expect(parseAccountEvent('{"type":"x","resource":"perp","id":"1"}')).toBeNull();
    expect(parseAccountEvent('{"type":"order.filled","resource":"order","id":""}')).toBeNull();
  });

  it("maps the upstream status to a mode", () => {
    expect(modeFromStatus('{"upstream":"open"}')).toBe("live");
    expect(modeFromStatus('{"upstream":"unavailable"}')).toBe("polling");
    expect(modeFromStatus('{"upstream":"retrying"}')).toBe("connecting");
    expect(modeFromStatus("junk")).toBeNull();
  });

  it("refreshes exactly what an event affects", () => {
    const filled = queryKeysFor({ type: "order.filled", resource: "order", id: "o/1", status: "complete" });
    expect(filled).toContainEqual(["settlement", "/api/orders/o%2F1"]);
    expect(filled).toContainEqual(["orders"]);
    expect(filled).toContainEqual(["portfolio"]);
    const pendingSend = queryKeysFor({ type: "transfer.updated", resource: "transfer", id: "t1", status: "pending" });
    expect(pendingSend).toContainEqual(["settlement", "/api/transfers/t1"]);
    expect(pendingSend).not.toContainEqual(["portfolio"]);
    const ramp = queryKeysFor({ type: "ramp.completed", resource: "ramp", id: "r1", status: "completed" });
    expect(ramp).toContainEqual(["ramps"]);
    expect(ramp).toContainEqual(["portfolio"]);
    const client = { invalidateQueries: vi.fn(async () => undefined) };
    applyAccountEvent(client, { type: "ramp.updated", resource: "ramp", id: "r1", status: "pending" });
    expect(client.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["ramps"] });
  });
});

describe("account event stream", () => {
  function setup() {
    FakeSource.made = [];
    const modes: AccountEventsMode[] = [];
    const events: string[] = [];
    let resets = 0;
    const pending: (() => void)[] = [];
    const stop = startAccountEvents({
      createSource: (url) => new FakeSource(url),
      onEvent: (e) => events.push(e.id),
      onReset: () => resets++,
      onMode: (m) => modes.push(m),
      timers: {
        setTimeout: ((fn: () => void) => pending.push(fn)) as unknown as typeof setTimeout,
        clearTimeout: vi.fn() as unknown as typeof clearTimeout,
      },
    });
    return { modes, events, resets: () => resets, pending, stop };
  }

  it("goes live, delivers events and resets", () => {
    const t = setup();
    const s = FakeSource.made[0]!;
    expect(s.url).toBe("/api/stream/account");
    s.emit("status", '{"upstream":"open"}');
    s.emit("account", '{"type":"order.filled","resource":"order","id":"o1","status":"complete"}');
    s.emit("reset", '{"reason":"slow_client"}');
    expect(t.modes).toEqual(["connecting", "live"]);
    expect(t.events).toEqual(["o1"]);
    expect(t.resets()).toBe(1);
    t.stop();
    expect(s.closed).toBe(true);
  });

  it("falls back to polling when the relay reports the upstream unavailable", () => {
    const t = setup();
    FakeSource.made[0]!.emit("status", '{"upstream":"unavailable"}');
    expect(t.modes.at(-1)).toBe("polling");
    t.stop();
  });

  it("falls back to polling on a closed stream and reopens later", () => {
    const t = setup();
    const s = FakeSource.made[0]!;
    s.readyState = 2;
    s.onerror?.({});
    expect(t.modes.at(-1)).toBe("polling");
    expect(FakeSource.made).toHaveLength(1);
    t.pending.shift()!();
    expect(FakeSource.made).toHaveLength(2);
    t.stop();
  });

  it("polls when EventSource doesn't exist", () => {
    const modes: AccountEventsMode[] = [];
    startAccountEvents({ createSource: null, onEvent: () => undefined, onReset: () => undefined, onMode: (m) => modes.push(m) })();
    expect(modes).toEqual(["polling"]);
  });
});
