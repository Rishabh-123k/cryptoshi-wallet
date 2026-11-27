import { describe, expect, it } from "vitest";
import { ApiError } from "./api.ts";
import { orderErrorView, orderExecuteBody, quickTradeKey, quotePrice, sellChips, snapshotAttachment } from "./orderTicket.ts";

const confirm = (evidence_available?: boolean, evidence_version: string | null = "v1") => ({
  confirm: {
    token: "tok",
    expires_at: "x",
    evidence_asset: evidence_available ? "BTC" : null,
    evidence_version,
    evidence_required: false,
    evidence_available,
    usd_amount: 5,
  },
});

describe("orderExecuteBody", () => {
  it("sends only the confirm token (and rationale) for a plain order", () => {
    expect(orderExecuteBody(confirm(false), { rationale: "  dip buy  " })).toEqual({ confirm_token: "tok", rationale: "dip buy" });
    expect(orderExecuteBody(confirm(false), { rationale: "   " })).toEqual({ confirm_token: "tok", rationale: undefined });
  });

  it("sends a plain BTC/ETH order when no snapshot is attached", () => {
    expect(orderExecuteBody(confirm(true), { rationale: "dca" })).toEqual({ confirm_token: "tok", rationale: "dca" });
    expect(orderExecuteBody(confirm(true), { rationale: "dca", evidence: () => null })).toEqual({ confirm_token: "tok", rationale: "dca" });
  });

  it("sends attached evidence bound to the reviewed confirmation for BTC/ETH", () => {
    const body = orderExecuteBody(confirm(true), {
      evidence: (p) => ({ version: p.confirm.evidence_version, snapshot_id: "s1", event_id: null, cited_post_ids: [] }),
    });
    expect(body).toEqual({ confirm_token: "tok", evidence: { version: "v1", snapshot_id: "s1", event_id: null, cited_post_ids: [] } });
  });

  it("never sends evidence for a token with no ladders", () => {
    const body = orderExecuteBody(confirm(false), {
      evidence: () => ({ version: "v1", snapshot_id: "s1", event_id: null, cited_post_ids: [] }),
    });
    expect(body).toEqual({ confirm_token: "tok", rationale: undefined });
  });
});

describe("snapshotAttachment", () => {
  const pick = { attach: true, snapshotId: "s1", shownVersion: "v1", eventId: "e1", postIds: ["p1"], rationale: " why " };

  it("attaches nothing (and says nothing) when the panel is closed", () => {
    expect(snapshotAttachment(confirm(true), { ...pick, attach: false })).toEqual({ evidence: null, note: null });
  });

  it("binds the picked snapshot to the confirmation", () => {
    expect(snapshotAttachment(confirm(true), pick)).toEqual({
      evidence: { version: "v1", snapshot_id: "s1", event_id: "e1", cited_post_ids: ["p1"], rationale: "why" },
      note: null,
    });
  });

  it("drops an attachment that can't bind, with a note, instead of blocking Confirm", () => {
    expect(snapshotAttachment(confirm(true), { ...pick, snapshotId: undefined })).toMatchObject({ evidence: null, note: expect.any(String) });
    expect(snapshotAttachment(confirm(true, null), pick)).toMatchObject({ evidence: null, note: expect.any(String) });
    expect(snapshotAttachment(confirm(true, "v2"), pick).evidence).toBeNull();
    expect(snapshotAttachment(undefined, pick)).toEqual({ evidence: null, note: null });
  });
});

describe("quotePrice", () => {
  it("is USD per token on both sides", () => {
    expect(quotePrice("buy", "10", { qty_out: "0.05" })).toBeCloseTo(200);
    expect(quotePrice("sell", "0.05", { qty_out: "10" })).toBeCloseTo(200);
  });
  it("is null without a usable quote", () => {
    expect(quotePrice("buy", "10", undefined)).toBeNull();
    expect(quotePrice("buy", "10", { qty_out: "0" })).toBeNull();
    expect(quotePrice("buy", "", { qty_out: "1" })).toBeNull();
  });
});

describe("sellChips", () => {
  it("offers 25%, 50% and Max in exact decimals", () => {
    expect(sellChips("1.5", 6)).toEqual([
      { label: "25%", value: "0.375" },
      { label: "50%", value: "0.75" },
      { label: "Max", value: "1.5" },
    ]);
  });
  it("offers nothing when nothing is held", () => {
    expect(sellChips(undefined, 6)).toEqual([]);
    expect(sellChips("0", 6)).toEqual([]);
  });
});

describe("orderErrorView", () => {
  it("explains country restrictions and unavailable markets", () => {
    expect(orderErrorView(new ApiError(403, "blocked in US", "country_restricted")).title).toBe("Not available in your country");
    const unavailable = orderErrorView(new ApiError(503, "no quote", "market_unavailable"));
    expect(unavailable.title).toBe("Market unavailable");
    expect(unavailable.message).toMatch(/market hours/);
  });
  it("asks for a re-review when the price moved or evidence changed", () => {
    expect(orderErrorView(new ApiError(409, "stale", "quote_stale"))).toMatchObject({ retryLabel: "Review again" });
    expect(orderErrorView(new ApiError(409, "new snapshot", "evidence_changed"))).toMatchObject({ message: "new snapshot", retryLabel: "Review again" });
  });
  it("falls back to the server's message", () => {
    expect(orderErrorView(new Error("boom"))).toEqual({ title: undefined, message: "boom", retryLabel: "Try again" });
  });
});

describe("quickTradeKey", () => {
  it("maps B and S, case-insensitively", () => {
    expect(quickTradeKey({ key: "b" })).toBe("buy");
    expect(quickTradeKey({ key: "S" })).toBe("sell");
    expect(quickTradeKey({ key: "x" })).toBeNull();
  });
  it("ignores modifiers, repeats and typing in fields", () => {
    expect(quickTradeKey({ key: "b", metaKey: true })).toBeNull();
    expect(quickTradeKey({ key: "s", repeat: true })).toBeNull();
    expect(quickTradeKey({ key: "b", target: { closest: () => ({}) } })).toBeNull();
  });
});
