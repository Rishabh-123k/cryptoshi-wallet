import { describe, expect, it } from "vitest";
import { ApiError } from "./http.ts";
import type { TradeView } from "./idt.ts";
import { TMError } from "./tm/errors.ts";
import type { BalanceItem } from "./tm/types.ts";
import { mapOrderError, mapQuoteError, quoteIssue, stocksAllowed, viewToOrder } from "./trading.ts";

const NOW = Date.parse("2026-11-26T12:00:00Z");
const VIEW: TradeView = { underlying: "aapl", strike: 360, side: "yes", prob: 0.4, resolves_at: "2026-11-27T21:00:00Z", source: "market" };
const held = (available: string) => ({ available }) as BalanceItem;
const ctx = { underlying: "AAPL", stakeUsd: "5", decimals: 8, price: 250, holding: undefined, now: NOW };

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    return (err as ApiError).code;
  }
  return "no error";
};

describe("viewToOrder", () => {
  it("buys the token with the stake on YES", () => {
    expect(viewToOrder(VIEW, ctx)).toEqual({ side: "buy", amount: "5" });
  });

  it("sells stake-worth of a held token on NO, trimmed to the token's decimals", () => {
    expect(viewToOrder({ ...VIEW, side: "no" }, { ...ctx, holding: held("1") })).toEqual({ side: "sell", amount: "0.02" });
    expect(viewToOrder({ ...VIEW, side: "no" }, { ...ctx, price: 3, decimals: 2, holding: held("10") })).toEqual({ side: "sell", amount: "1.67" });
  });

  it.each([
    ["no holding", { ...ctx }, "no_requires_holding"],
    ["too small a holding", { ...ctx, holding: held("0.01") }, "no_requires_holding"],
    ["no price", { ...ctx, price: null, holding: held("1") }, "market_unavailable"],
  ])("refuses NO with %s", (_, c, code) => {
    expect(codeOf(() => viewToOrder({ ...VIEW, side: "no" }, c))).toBe(code);
  });

  it("refuses a view on another underlying or one already resolved", () => {
    expect(codeOf(() => viewToOrder(VIEW, { ...ctx, underlying: "TSLA" }))).toBe("view_mismatch");
    expect(codeOf(() => viewToOrder(VIEW, { ...ctx, now: Date.parse("2026-11-28T00:00:00Z") }))).toBe("view_expired");
  });
});

describe("error mapping", () => {
  const tm = (status: number, code?: string, message = "upstream says no") =>
    new TMError(status, { type: "x", message, ...(code && { code }) });

  it.each([
    [tm(403, "country_restricted"), 403, "country_restricted"],
    [tm(422, "quote_stale"), 422, "quote_stale"],
    [tm(422, "funds_allocated"), 422, "funds_allocated"],
    [tm(409, "already_submitted"), 409, "already_submitted"],
    [tm(429), 429, "rate_limited"],
  ])("maps %o", (err, status, code) => {
    const mapped = mapOrderError(err) as ApiError;
    expect(mapped).toBeInstanceOf(ApiError);
    expect(mapped.status).toBe(status);
    expect(mapped.code).toBe(code);
  });

  it("passes through anything it doesn't know", () => {
    const err = tm(500);
    expect(mapOrderError(err)).toBe(err);
    expect(mapOrderError("x")).toBe("x");
  });

  it("treats a failed quote as market unavailable, but keeps a 400's own message", () => {
    expect((mapQuoteError(tm(503)) as ApiError).code).toBe("market_unavailable");
    expect((mapQuoteError(tm(404)) as ApiError).code).toBe("market_unavailable");
    const bad = mapQuoteError(tm(400, undefined, "qty below minimum")) as ApiError;
    expect([bad.code, bad.message]).toEqual(["quote_rejected", "qty below minimum"]);
  });

  it("reads balance issues as unfunded", () => {
    expect(quoteIssue("Insufficient balance").code).toBe("unfunded");
    expect(quoteIssue("route not found").code).toBe("quote_issue");
  });

  it("reads availability", () => {
    expect(stocksAllowed({ country: "US", allowed_product_types: ["spot"], allowed_asset_classes: ["crypto"] })).toBe(false);
    expect(stocksAllowed({ country: "DE", allowed_product_types: ["spot"], allowed_asset_classes: ["crypto", "stock"] })).toBe(true);
  });
});
