import { describe, expect, it, vi } from "vitest";
import { AccountEventHub, parseAccountFrame, parseSseFrames, type HubMessage } from "./events.ts";

const ORDER_FILLED =
  'id: 1042\nevent: order.filled\ndata: {"id":"e1","type":"order.filled","created_at":"2026-11-23T12:00:00.000Z","user_id":"u1","data":{"order_id":"o1","status":"complete","tx_hash":"5x","explorer_url":"https://solscan.io/tx/5x","qty":"1"}}\n\n';

function sseResponse(chunks: string[], { hold = false } = {}): Response {
  const encoder = new TextEncoder();
  let cancel: () => void = () => undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      if (!hold) controller.close();
      cancel = () => controller.close();
    },
    cancel() {
      cancel = () => undefined;
    },
  });
  void cancel;
  return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
}

const tick = () => new Promise((r) => setTimeout(r, 5));

describe("SSE frame parsing", () => {
  it("parses id, event, data and retry, and keeps a partial frame for the next chunk", () => {
    const { frames, rest } = parseSseFrames("retry: 3127\n\n" + ORDER_FILLED + "id: 10");
    expect(frames[0]).toEqual({ retry: 3127 });
    expect(frames[1]).toMatchObject({ id: "1042", event: "order.filled" });
    expect(JSON.parse(frames[1]!.data!)).toMatchObject({ user_id: "u1" });
    expect(rest).toBe("id: 10");
  });

  it("handles CRLF, multi-line data and comments", () => {
    const { frames } = parseSseFrames("id: 7\r\n: heartbeat\r\n\r\ndata: a\ndata: b\n\n: just a comment\n\n");
    expect(frames).toEqual([{ id: "7", comment: true }, { data: "a\nb" }, { comment: true }]);
  });

  it("reassembles a frame split across chunks", () => {
    const half = ORDER_FILLED.length / 2;
    const first = parseSseFrames(ORDER_FILLED.slice(0, half));
    const second = parseSseFrames(first.rest + ORDER_FILLED.slice(half));
    expect(first.frames).toEqual([]);
    expect(second.frames).toHaveLength(1);
  });
});

describe("account event parsing", () => {
  it("types order, transfer and ramp events by their resource id", () => {
    const order = parseAccountFrame(parseSseFrames(ORDER_FILLED).frames[0]!);
    expect(order).toMatchObject({
      kind: "event",
      seq: "1042",
      type: "order.filled",
      resource: "order",
      userId: "u1",
      id: "o1",
      status: "complete",
      detail: { tx_hash: "5x", explorer_url: "https://solscan.io/tx/5x" },
    });
    const transfer = parseAccountFrame({ id: "2", data: JSON.stringify({ type: "transfer.completed", user_id: "u1", data: { id: "t1", status: "completed", direction: "out" } }) });
    expect(transfer).toMatchObject({ resource: "transfer", id: "t1", status: "completed", detail: { direction: "out" } });
    const ramp = parseAccountFrame({ id: "3", data: JSON.stringify({ type: "ramp.updated", user_id: "u2", data: { id: "r1", status: "pending" } }) });
    expect(ramp).toMatchObject({ resource: "ramp", id: "r1", userId: "u2" });
  });

  it("reads resets, heartbeats and the retry hint", () => {
    expect(parseAccountFrame({ id: "9", event: "reset", data: '{"reason":"resume_too_old"}' })).toEqual({ kind: "reset", seq: "9", reason: "resume_too_old" });
    expect(parseAccountFrame({ id: "1057", comment: true })).toEqual({ kind: "heartbeat", seq: "1057" });
    expect(parseAccountFrame({ retry: 2000 })).toEqual({ kind: "retry", ms: 2000 });
  });

  it("drops junk: bad JSON, unknown resources, missing user or id", () => {
    expect(parseAccountFrame({ data: "not json" })).toBeNull();
    expect(parseAccountFrame({ data: JSON.stringify({ type: "perp.funded", user_id: "u", data: { id: "x" } }) })).toBeNull();
    expect(parseAccountFrame({ data: JSON.stringify({ type: "order.filled", data: { order_id: "o" } }) })).toBeNull();
    expect(parseAccountFrame({ data: JSON.stringify({ type: "order.filled", user_id: "u", data: {} }) })).toBeNull();
  });
});

describe("account event hub", () => {
  it("fans each event out only to its own user's subscribers", async () => {
    const open = vi.fn(async () => sseResponse([ORDER_FILLED], { hold: true }));
    const hub = new AccountEventHub({ open, sleep: async () => undefined, log: () => undefined });
    const mine: HubMessage[] = [];
    const theirs: HubMessage[] = [];
    const stopMine = hub.subscribe("u1", (m) => mine.push(m));
    const stopTheirs = hub.subscribe("u9", (m) => theirs.push(m));
    await tick();

    expect(open).toHaveBeenCalledTimes(1);
    expect(mine.filter((m) => m.kind === "event")).toHaveLength(1);
    expect(theirs.filter((m) => m.kind === "event")).toHaveLength(0);
    expect(mine.some((m) => m.kind === "status" && m.upstream === "open")).toBe(true);
    expect(hub.lastEventId).toBe("1042");
    stopMine();
    stopTheirs();
    expect(hub.subscriberCount()).toBe(0);
  });

  it("reconnects with Last-Event-ID after the stream ends, and broadcasts a reset to everyone", async () => {
    const calls: (string | undefined)[] = [];
    const open = vi.fn(async (_s: AbortSignal, last?: string) => {
      calls.push(last);
      return calls.length === 1 ? sseResponse([ORDER_FILLED]) : sseResponse(['id: 2000\nevent: reset\ndata: {"reason":"resume_too_old"}\n\n'], { hold: true });
    });
    const hub = new AccountEventHub({ open, sleep: async () => undefined, log: () => undefined });
    const seen: HubMessage[] = [];
    const stop = hub.subscribe("someone-else", (m) => seen.push(m));
    await tick();
    await tick();

    expect(calls).toEqual([undefined, "1042"]);
    expect(seen.some((m) => m.kind === "reset" && m.reason === "resume_too_old")).toBe(true);
    expect(hub.lastEventId).toBe("2000");
    stop();
  });

  it("tells subscribers to poll after repeated failures, and keeps retrying", async () => {
    let n = 0;
    const open = vi.fn(async () => {
      n++;
      if (n < 5) throw new Error("upstream returned status 404");
      return sseResponse([], { hold: true });
    });
    const hub = new AccountEventHub({ open, sleep: async () => undefined, log: () => undefined, unavailableAfter: 3 });
    const states: string[] = [];
    const stop = hub.subscribe("u1", (m) => m.kind === "status" && states.push(m.upstream));
    for (let i = 0; i < 6; i++) await tick();

    expect(states).toContain("unavailable");
    expect(states.at(-1)).toBe("open");
    stop();
  });

  it("opens nothing until someone subscribes, and closes when the last one leaves", async () => {
    let aborted = false;
    const open = vi.fn(async (signal: AbortSignal) => {
      signal.addEventListener("abort", () => (aborted = true));
      return sseResponse([], { hold: true });
    });
    const hub = new AccountEventHub({ open, sleep: async () => undefined, log: () => undefined });
    expect(open).not.toHaveBeenCalled();
    const stop = hub.subscribe("u1", () => undefined);
    await tick();
    stop();
    expect(aborted).toBe(true);
  });
});
