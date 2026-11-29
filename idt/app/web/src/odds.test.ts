import { describe, expect, it } from "vitest";
import {
  boundFromClamped,
  breakEven,
  chooseMovePct,
  moveOdds,
  oddsChip,
  oddsPct,
  oddsTake,
  pickNextLadder,
  probAbove,
  rangePrice,
  resolveWhen,
  sourceLabel,
  sparkBars,
} from "./odds.ts";

// P(above) falls from 90% at $90 to 10% at $110, linearly through 50% at $100.
const curve = [
  { strike: 90, fitted: 0.9 },
  { strike: 100, fitted: 0.5 },
  { strike: 110, fitted: 0.1 },
];

describe("probAbove", () => {
  it("interpolates between strikes", () => {
    expect(probAbove(curve, 100)).toEqual({ prob: 0.5, bound: "exact" });
    expect(probAbove(curve, 95)!.prob).toBeCloseTo(0.7);
    expect(probAbove(curve, 105)!.bound).toBe("exact");
  });
  it("gives only a bound past the grid", () => {
    expect(probAbove(curve, 120)).toEqual({ prob: 0.1, bound: "atMost" });
    expect(probAbove(curve, 80)).toEqual({ prob: 0.9, bound: "atLeast" });
  });
  it("is null with no curve or a bad level", () => {
    expect(probAbove([], 100)).toBeNull();
    expect(probAbove(curve, Number.NaN)).toBeNull();
  });
});

describe("moveOdds", () => {
  it("sums the up and down tails", () => {
    const m = moveOdds(curve, 100, 5)!;
    expect(m.up).toBeCloseTo(0.3);
    expect(m.down).toBeCloseTo(0.3);
    expect(m.either).toBeCloseTo(0.6);
    expect(m.approximate).toBe(false);
  });
  it("flags a move past the grid as approximate", () => {
    expect(moveOdds(curve, 100, 20)!.approximate).toBe(true);
  });
});

describe("chooseMovePct", () => {
  it("picks the step nearest half the 10–90 width", () => {
    expect(chooseMovePct(100, 90, 110)).toBe(10);
    expect(chooseMovePct(59500, 58131, 61152)).toBe(3);
    expect(chooseMovePct(350, 333.8, 367.3)).toBe(5);
  });
  it("falls back to 5% without quantiles", () => {
    expect(chooseMovePct(null, 1, 2)).toBe(5);
    expect(chooseMovePct(100, null, 110)).toBe(5);
  });
});

describe("oddsPct and oddsChip", () => {
  it("never claims certainty", () => {
    expect(oddsPct(0.001)).toBe("<1%");
    expect(oddsPct(0.999)).toBe(">99%");
    expect(oddsPct(0.584)).toBe("58%");
    expect(oddsPct(0.1, "atMost")).toBe("≤10%");
    expect(oddsPct(0.9, "atLeast")).toBe("≥90%");
  });
  it("shows the likelier direction", () => {
    expect(oddsChip(0.54)).toEqual({ arrow: "↑", label: "54% odds ↑", up: true });
    expect(oddsChip(0.31)).toEqual({ arrow: "↓", label: "69% odds ↓", up: false });
    expect(oddsChip(0.5).up).toBe(true);
  });
});

describe("rangePrice", () => {
  it("compacts by magnitude", () => {
    expect(rangePrice(58159.4)).toBe("$58.2k");
    expect(rangePrice(351.09)).toBe("$351");
    expect(rangePrice(2950.6)).toBe("$2,951");
    expect(rangePrice(12.345)).toBe("$12.35");
  });
});

describe("boundFromClamped", () => {
  it("reads the engine's clamped note", () => {
    expect(boundFromClamped(null)).toBe("exact");
    expect(boundFromClamped("at most 0.012 (level above highest strike)")).toBe("atMost");
    expect(boundFromClamped("at least 0.990 (level below lowest strike)")).toBe("atLeast");
  });
});

describe("resolveWhen and oddsTake", () => {
  // Sun 29 Nov 2026, 00:45 ET.
  const now = Date.parse("2026-11-29T05:45:00Z");
  it("labels today, this week and later", () => {
    expect(resolveWhen("2026-11-29T17:00:00Z", now)).toBe("today 12 PM ET");
    expect(resolveWhen("2026-11-30T21:00:00Z", now)).toBe("Mon 4 PM ET");
    expect(resolveWhen("2026-12-12T21:00:00Z", now)).toBe("Dec 12");
  });
  it("writes a market or model take", () => {
    expect(oddsTake({ underlying: "AAPL", source: "market", pAbove: 0.58, level: 358.57, resolutionAt: "2026-11-30T21:00:00Z" }, now)).toBe(
      "Markets give a 58% chance AAPL finishes above $358.57 by Mon 4 PM ET.",
    );
    expect(oddsTake({ underlying: "BTC", source: "model", pAbove: 0.001, level: 59500.5, resolutionAt: "2026-11-29T17:00:00Z" }, now)).toBe(
      "The vol model gives <1% chance BTC finishes above $59,501 by today 12 PM ET.",
    );
  });
  it("names the source honestly", () => {
    expect(sourceLabel("market", "polymarket")).toBe("Polymarket ladder");
    expect(sourceLabel("market", "kalshi")).toBe("Kalshi ladder");
    expect(sourceLabel("model", "model")).toMatch(/^Vol model/);
  });
});

describe("breakEven", () => {
  it("carries the paid premium over to the engine's spot", () => {
    // Paid $102 for a token marked at $100 (2% fees and spread) against an engine spot of $100.
    const b = breakEven(curve, { side: "buy", priceEach: 102, tokenPrice: 100, engineSpot: 100 })!;
    expect(b.level).toBeCloseTo(102);
    expect(b.prob).toBeCloseTo(0.42);
  });
  it("scales when the engine prices a sibling listing", () => {
    const b = breakEven(curve, { side: "buy", priceEach: 51, tokenPrice: 50, engineSpot: 100 })!;
    expect(b.level).toBeCloseTo(102);
  });
  it("flips for a sell", () => {
    const b = breakEven(curve, { side: "sell", priceEach: 98, tokenPrice: 100, engineSpot: 100 })!;
    expect(b.prob).toBeCloseTo(1 - 0.58);
  });
  it("gives up on missing or mismatched prices", () => {
    expect(breakEven(curve, { side: "buy", priceEach: null, tokenPrice: 100, engineSpot: 100 })).toBeNull();
    expect(breakEven(curve, { side: "buy", priceEach: 100, tokenPrice: 100, engineSpot: null })).toBeNull();
    expect(breakEven(curve, { side: "buy", priceEach: 200, tokenPrice: 100, engineSpot: 100 })).toBeNull();
  });
});

describe("pickNextLadder", () => {
  const now = Date.parse("2026-11-29T05:45:00Z");
  const e = (at: string, n = 10) => ({ venue: "x", resolution_at: at, n_points: n });
  it("skips ladders about to expire and thin ones", () => {
    expect(pickNextLadder([e("2026-11-29T17:00:00Z"), e("2026-11-29T06:00:00Z"), e("2026-11-29T10:00:00Z", 2)], now)!.resolution_at).toBe(
      "2026-11-29T17:00:00Z",
    );
  });
  it("falls back to the latest when all are close", () => {
    expect(pickNextLadder([e("2026-11-29T06:00:00Z"), e("2026-11-29T06:30:00Z")], now)!.resolution_at).toBe("2026-11-29T06:30:00Z");
    expect(pickNextLadder([], now)).toBeNull();
  });
});

describe("sparkBars", () => {
  it("drops open tails and empty edges", () => {
    const bars = sparkBars([
      { lo: null, hi: 90, mass: 0.05 },
      { lo: 90, hi: 95, mass: 0 },
      { lo: 95, hi: 100, mass: 0.5 },
      { lo: 100, hi: 105, mass: 0.4 },
      { lo: 105, hi: 110, mass: 0.001 },
      { lo: 110, hi: null, mass: 0.049 },
    ]);
    expect(bars.map((b) => b.lo)).toEqual([95, 100]);
  });
});
