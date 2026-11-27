import { describe, expect, it } from "vitest";
import { describeTransaction, isRampTerminal, rampProviderName, rampStatusLabel } from "./format.ts";
import type { RampDetail, TransactionDetail } from "./types.ts";

const ramp = (over: Partial<RampDetail> = {}): RampDetail => ({
  id: "r1",
  payment_method: "PAYPAL",
  direction: "onramp",
  status: "pending",
  amount: "50",
  chain: "solana",
  ...over,
});

const row = (r: RampDetail, over: Partial<TransactionDetail> = {}): TransactionDetail => ({
  id: r.id,
  type: "ramp",
  asset_flow: r.direction === "onramp" ? "in" : "out",
  status: "pending",
  created_at: "2026-11-27T12:00:00Z",
  qty: null,
  asset_symbol: null,
  explorer_url: null,
  failure_reason: null,
  ramp: r,
  ...over,
});

describe("ramps in Activity", () => {
  it("titles a top-up and a cash-out by provider", () => {
    expect(describeTransaction(row(ramp())).title).toBe("Added money · PayPal");
    expect(describeTransaction(row(ramp({ direction: "offramp", payment_method: "COINBASE" }))).title).toBe("Cashed out · Coinbase");
    expect(describeTransaction(row(ramp({ payment_method: "APPLE_PAY" }))).detail).toBe("Top-up via Apple Pay");
  });

  it("shows the requested dollars until it settles, then the USDC and the fiat paid", () => {
    expect(describeTransaction(row(ramp())).amount).toBe("+$50.00");
    const settled = describeTransaction(
      row(ramp({ status: "completed", asset_amount: "49.1", fiat_amount: "50", fiat_currency: "USD" }), { qty: "49.1", asset_symbol: "USDC", status: "completed" }),
    );
    expect(settled.amount).toBe("+49.1 USDC");
    expect(settled.value).toBe("$50.00");
    expect(describeTransaction(row(ramp({ direction: "offramp" }))).amount).toBe("−$50.00");
  });

  it("puts the failure reason in the detail", () => {
    expect(describeTransaction(row(ramp({ status: "failed" }), { failure_reason: "provider: card declined" })).detail).toBe("Card declined");
  });

  it("names providers and statuses in plain words", () => {
    expect(rampProviderName("GOOGLE_PAY")).toBe("Google Pay");
    expect(rampStatusLabel(ramp({ status: "created" }))).toBe("Waiting for you to finish on PayPal");
    expect(rampStatusLabel(ramp({ status: "completed" }))).toMatch(/USDC is in your wallet/);
    expect(rampStatusLabel(ramp({ status: "completed", direction: "offramp" }))).toMatch(/Paid out to PayPal/);
    expect(rampStatusLabel(ramp({ status: "simulated" }))).toMatch(/Simulated/);
  });

  it("knows when a ramp has stopped changing", () => {
    expect(["created", "pending"].map(isRampTerminal)).toEqual([false, false]);
    expect(["completed", "failed", "expired", "simulated"].map(isRampTerminal)).toEqual([true, true, true, true]);
    expect(isRampTerminal(undefined)).toBe(false);
  });
});
