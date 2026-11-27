import { describe, expect, it } from "vitest";
import { buyChoiceNote, chooseBuyListing, freeCashByChain } from "./format.ts";

const l = (id: string, chain: string | null, price: string | null, orderable = true) => ({ id, chain, price, orderable });

// NVDA as listed today: Coinbase on Base is cheapest, xStocks and Ondo sit on Solana.
const NVDA = [l("NVDAX", "solana", "155.40"), l("NVDAON", "solana", "155.26"), l("NVDAC", "base", "155.10")];

describe("freeCashByChain", () => {
  const rows = [
    { cash: true, stable: true, chain: "solana", available: "12" },
    { cash: false, stable: true, chain: "solana", available: "5" }, // PYUSD: converts to USDC on the same chain
    { cash: true, stable: true, chain: "base", available: "0" },
    { cash: false, stable: false, chain: "solana", available: "5" }, // a token, not cash
    { cash: true, stable: true, chain: null, available: "3" },
  ];

  it("sums dollar stables per chain and skips empty chains, tokens and chainless rows", () => {
    expect(freeCashByChain(rows, null)).toEqual({ solana: 17 });
  });

  it("caps each chain at the cash that isn't in jars", () => {
    expect(freeCashByChain(rows, 10)).toEqual({ solana: 10 });
    expect(freeCashByChain(rows, 0)).toEqual({ solana: 0 });
  });
});

describe("chooseBuyListing", () => {
  it("prefers the cheapest listing on a chain where the user has cash", () => {
    const c = chooseBuyListing(NVDA, { solana: 17 });
    expect(c.listing?.id).toBe("NVDAON");
    expect(c.best?.id).toBe("NVDAC");
    expect(c.funded).toBe(true);
  });

  it("takes the overall best when it is on a funded chain", () => {
    const c = chooseBuyListing(NVDA, { solana: 5, base: 20 });
    expect(c.listing?.id).toBe("NVDAC");
    expect(c.listing).toBe(c.best);
    expect(c.cashChains).toEqual(["base", "solana"]);
  });

  it("falls back to the overall best and flags that cash must move when no funded chain lists it", () => {
    const c = chooseBuyListing([l("AAPLC", "base", "250"), l("AAPLX", "solana", "251", false)], { solana: 17 });
    expect(c.listing?.id).toBe("AAPLC");
    expect(c.funded).toBe(false);
    expect(c.cashChains).toEqual(["solana"]);
  });

  it("with no cash anywhere it picks the best and reports no cash chains", () => {
    const c = chooseBuyListing(NVDA, {});
    expect(c.listing?.id).toBe("NVDAC");
    expect(c.funded).toBe(false);
    expect(c.cashChains).toEqual([]);
  });

  it("ignores cash chains whose listings aren't orderable or priced, and zero balances", () => {
    expect(chooseBuyListing([l("A", "solana", "10", false), l("B", "base", "11")], { solana: 50, base: 0 }).listing?.id).toBe("B");
    // Without any live price, an orderable listing on a funded chain still beats one elsewhere.
    const c = chooseBuyListing([l("A", "base", null), l("B", "solana", null)], { solana: 5 });
    expect([c.listing?.id, c.best, c.funded]).toEqual(["B", null, true]);
  });

  it("returns nothing when nothing is orderable", () => {
    expect(chooseBuyListing([l("A", "solana", "10", false)], { solana: 5 }).listing).toBeNull();
  });
});

describe("buyChoiceNote", () => {
  const sym = (id: string, chain: string | null, price: string | null, orderable = true) => ({ ...l(id, chain, price, orderable), symbol: id });
  const nvda = [sym("NVDAX", "solana", "155.40"), sym("NVDAON", "solana", "155.26"), sym("NVDAC", "base", "155.10")];

  it("names the funded listing and why the cheaper one wasn't picked", () => {
    expect(buyChoiceNote(chooseBuyListing(nvda, { solana: 17 }))).toBe(
      "Buys NVDAON on Solana, the best price where you have cash. NVDAC on Base is 10 bps cheaper, but your cash isn't there.",
    );
  });

  it("calls the overall best the best-priced listing when it is funded", () => {
    expect(buyChoiceNote(chooseBuyListing(nvda, { base: 20 }))).toBe("Buys NVDAC on Base, the best-priced listing.");
  });

  it("says where the cash is when it would have to move", () => {
    expect(buyChoiceNote(chooseBuyListing([sym("AAPLC", "base", "250")], { solana: 17 }))).toBe(
      "Buys AAPLC on Base, the best-priced listing. Your cash is on Solana: move USDC to Base first.",
    );
  });

  it("points to Add funds with no cash anywhere, and is null with nothing orderable", () => {
    expect(buyChoiceNote(chooseBuyListing(nvda, {}))).toBe("Buys NVDAC on Base, the best-priced listing. Add funds on Base to buy it.");
    expect(buyChoiceNote(chooseBuyListing([sym("A", "base", "1", false)], {}))).toBeNull();
  });
});
