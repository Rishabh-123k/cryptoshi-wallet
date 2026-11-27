import { isStableCash } from "../../shared/validation.ts";
import { describe, expect, it } from "vitest";
import { centsToUsd, jarCreateSchema, jarMoveSchema, jarPatchSchema, jarTotals, toCents } from "../../shared/validation.ts";
import { freeCashOnChain, jarDip, jarProgress } from "./format.ts";

describe("jar ledger math", () => {
  it("converts dollars and cents exactly", () => {
    expect(toCents("10.5")).toBe(1050);
    expect(toCents("0.07")).toBe(7);
    expect(centsToUsd(1050)).toBe("10.50");
  });

  it("splits cash into allocated, free and over-allocated", () => {
    expect(jarTotals(10_000, [2_500, 1_000])).toEqual({ cash_cents: 10_000, allocated_cents: 3_500, available_cents: 6_500, over_allocated_cents: 0 });
    expect(jarTotals(4_000, [8_000])).toEqual({ cash_cents: 4_000, allocated_cents: 8_000, available_cents: 0, over_allocated_cents: 4_000 });
  });

  it("validates jar input", () => {
    expect(jarCreateSchema.safeParse({ name: "Trip", initial_usd: "12.50" }).success).toBe(true);
    expect(jarCreateSchema.safeParse({ name: "Trip", initial_usd: "1.234" }).success).toBe(false);
    expect(jarCreateSchema.safeParse({ name: "  " }).success).toBe(false);
    expect(jarCreateSchema.safeParse({ name: "Trip", color: "green" }).success).toBe(false);
    expect(jarPatchSchema.safeParse({}).success).toBe(false);
    expect(jarPatchSchema.safeParse({ target_usd: null }).success).toBe(true);
    expect(jarMoveSchema.safeParse({ amount: "0", direction: "in" }).success).toBe(false);
    expect(jarMoveSchema.safeParse({ amount: "5", direction: "sideways" }).success).toBe(false);
  });
});

describe("jar-aware tickets", () => {
  it("shows free cash on a chain as never more than the wallet's free cash", () => {
    expect(freeCashOnChain(60, 30)).toBe(30);
    expect(freeCashOnChain(20, 30)).toBe(20);
    expect(freeCashOnChain(60, null)).toBe(60);
  });

  it("measures how much of a buy comes out of jars", () => {
    // $60 on this chain, $100 cash overall with $80 in jars → $20 free.
    expect(jarDip({ amountUsd: 15, chainCashUsd: 60, freeCashUsd: 20 })).toBe(0);
    expect(jarDip({ amountUsd: 25, chainCashUsd: 60, freeCashUsd: 20 })).toBe(5);
    // Can't spend more than the chain holds, so the dip is capped there.
    expect(jarDip({ amountUsd: 500, chainCashUsd: 60, freeCashUsd: 20 })).toBe(40);
    expect(jarDip({ amountUsd: 10.004, chainCashUsd: 60, freeCashUsd: 10 })).toBe(0.01);
    expect(jarDip({ amountUsd: 0, chainCashUsd: 60, freeCashUsd: 0 })).toBe(0);
  });

  it("tracks progress toward a target", () => {
    expect(jarProgress("50", "200")).toBe(0.25);
    expect(jarProgress("250", "200")).toBe(1);
    expect(jarProgress("50", null)).toBeNull();
  });
});

describe("isStableCash", () => {
  it("treats USDC, PYUSD and flagged stables as cash, and volatile tokens as not", () => {
    expect(isStableCash({ symbol: "USDC" })).toBe(true);
    expect(isStableCash({ symbol: "pyusd" })).toBe(true);
    expect(isStableCash({ symbol: "XYZUSD", stable: true })).toBe(true);
    expect(isStableCash({ symbol: "CBBTC", stable: false })).toBe(false);
  });
});
