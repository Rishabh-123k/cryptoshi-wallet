import { describe, expect, it } from "vitest";
import { SlidingWindow } from "./rate-limit.ts";

describe("SlidingWindow", () => {
  it("allows up to the limit inside the window, then says how long to wait", () => {
    const w = new SlidingWindow(3, 60_000);
    for (const t of [0, 10_000, 20_000]) {
      expect(w.retryAfter("k", t)).toBe(0);
      w.hit("k", t);
    }

    expect(w.retryAfter("k", 30_000)).toBe(30);
    expect(w.retryAfter("other", 30_000)).toBe(0);
  });

  it("slides: the oldest hit leaving the window frees one attempt", () => {
    const w = new SlidingWindow(2, 60_000);
    w.hit("k", 0);
    w.hit("k", 50_000);

    expect(w.retryAfter("k", 59_999)).toBe(1);
    expect(w.retryAfter("k", 60_000)).toBe(0);
    w.hit("k", 60_000);
    expect(w.retryAfter("k", 60_001)).toBe(50);
  });

  it("forgets a key on reset", () => {
    const w = new SlidingWindow(1, 60_000);
    w.hit("k", 0);
    w.reset("k");

    expect(w.retryAfter("k", 1)).toBe(0);
  });
});
