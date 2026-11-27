import { describe, expect, it } from "vitest";
import {
  bucketUnit,
  cents,
  chainFamily,
  contractLabel,
  describeTransaction,
  isDeposit,
  issuerLabel,
  passwordProblem,
  seriesChange,
  viewProb,
} from "./format.ts";
import type { AssetRow, TransactionDetail } from "./types.ts";

const USDC = { symbol: "USDC", chain: "solana", cash: true } as AssetRow;
const PENGU = { symbol: "PENGU", chain: "solana", cash: false, price: "0.01" } as AssetRow;

function transfer(symbol: string, qty: string, unit: "base" | "quote" = "base", sent = qty): TransactionDetail {
  return {
    id: "t",
    type: "transfer",
    asset_flow: "out",
    status: "completed",
    qty,
    asset_symbol: symbol,
    transfer: { asset_symbol: symbol, chain: "solana", to: "7FW5ST96Ww1joBgcL2ex3Lx7cYwVMUnV61vGhLFjGL8A", qty_unit: unit, sent },
  } as TransactionDetail;
}

describe("describeTransaction", () => {
  it("values an order at its fill price", () => {
    const order = {
      type: "order",
      asset_flow: "in",
      qty: "119.17",
      asset_symbol: "PENGU",
      order: { side: "buy", executed_qty: "119.17", executed_vwap: "0.01007" },
    } as TransactionDetail;

    expect(describeTransaction(order, [PENGU])).toMatchObject({ amount: "+119.17 PENGU", value: "$1.20" });
  });

  it("values a cash send at its amount", () => {
    expect(describeTransaction(transfer("USDC", "1.2"), [USDC])).toMatchObject({ amount: "−1.2 USDC", value: "$1.20" });
  });

  it("shows no value for a token send, since no price at the time exists", () => {
    expect(describeTransaction(transfer("PENGU", "119.17"), [PENGU]).value).toBeNull();
  });

  it("reads a quote-unit send as dollars, with the tokens actually sent as the amount", () => {
    const view = describeTransaction(transfer("PENGU", "5", "quote", "498.5"), [PENGU]);

    expect(view).toMatchObject({ amount: "−498.5 PENGU", value: "$5.00" });
  });

  it("shows the customer-facing part of a failure and no value for a send that never moved", () => {
    const failed = {
      ...transfer("USDC", "0.187015"),
      status: "failed",
      failure_reason:
        "create defi transfer: prepare: deficore: failed to prepare transfer: invalid_argument/amount_below_minimum: transfer amount is below minimum transfer size",
    } as TransactionDetail;

    expect(describeTransaction(failed, [USDC])).toMatchObject({
      detail: "Transfer amount is below minimum transfer size",
      value: null,
    });
  });
});

describe("stock and view helpers", () => {
  it("formats prediction prices in cents", () => {
    expect(cents(42)).toBe("42¢");
    expect(cents(0.425, { fromProb: true })).toBe("43¢");
    expect(cents(null)).toBe("—");
  });

  it("prices YES at P(above) and NO at its complement", () => {
    expect(viewProb("yes", 0.42)).toBeCloseTo(0.42);
    expect(viewProb("no", 0.42)).toBeCloseTo(0.58);
  });

  it("picks round bucket widths about 1/60th of spot", () => {
    expect(bucketUnit(355)).toBe(10);
    expect(bucketUnit(50)).toBe(1);
    expect(bucketUnit(80_000)).toBe(2000);
    expect(bucketUnit(null)).toBe(1);
  });

  it("labels contracts and issuers", () => {
    expect(contractLabel("AAPL", 360, "2026-11-30T21:00:00Z")).toBe("AAPL > $360.00 by Mon, Nov 30");
    expect(issuerLabel("xstocks")).toBe("xStocks");
    expect(issuerLabel(null)).toBe("Native");
  });

  it("maps chains to address-book families", () => {
    expect(chainFamily("solana")).toBe("solana");
    expect(chainFamily("base")).toBe("evm");
  });

  it("measures a series' change", () => {
    expect(seriesChange([100, 110])).toEqual({ abs: 10, ratio: 0.1 });
    expect(seriesChange([5])).toEqual({ abs: 0, ratio: null });
  });

  it("checks a password change before sending it", () => {
    expect(passwordProblem("", "longenough", "longenough")).toMatch(/current/);
    expect(passwordProblem("old-pass", "short", "short")).toMatch(/8 characters/);
    expect(passwordProblem("same-pass", "same-pass", "same-pass")).toMatch(/differ/);
    expect(passwordProblem("old-pass", "new-pass-1", "new-pass-2")).toMatch(/match/);
    expect(passwordProblem("old-pass", "new-pass-1", "new-pass-1")).toBeNull();
  });
});

describe("deposits", () => {
  const deposit = {
    id: "t1",
    type: "transfer",
    kind: "deposit",
    asset_flow: "in",
    status: "completed",
    created_at: "2026-11-26T00:00:00Z",
    qty: "25",
    asset_symbol: "USDC",
    explorer_url: null,
    failure_reason: null,
  } as TransactionDetail;

  it("recognizes deposits by kind, or by an inbound transfer without one", () => {
    expect(isDeposit(deposit)).toBe(true);
    expect(isDeposit({ ...deposit, kind: "send" })).toBe(false);
    expect(isDeposit({ ...deposit, kind: undefined, transfer: { direction: "in" } as TransactionDetail["transfer"] })).toBe(true);
  });

  it("describes a deposit as money received", () => {
    const view = describeTransaction(deposit, [USDC]);
    expect(view.title).toBe("Received USDC");
    expect(view.amount).toBe("+25 USDC");
    expect(view.value).toBe("$25.00");
  });
});
