import { describe, expect, it } from "vitest";
import { bestListing, formatBps } from "./format.ts";

const l = (id: string, price: string | null, orderable = true) => ({ id, price, orderable });

describe("best listing", () => {
  it("picks the cheapest orderable listing with a live price", () => {
    const { best } = bestListing([l("AAPLX", "250.50"), l("AAPLON", "250.00"), l("AAPLC", "249.00", false)]);
    expect(best?.id).toBe("AAPLON");
  });

  it("measures every priced listing against the best in bps", () => {
    const { spreadBps } = bestListing([l("AAPLX", "250.50"), l("AAPLON", "250.00"), l("AAPLC", "249.00", false), l("AAPL", null)]);
    expect(spreadBps.get("AAPLON")).toBe(0);
    expect(spreadBps.get("AAPLX")).toBe(20);
    // A cheaper listing that can't be ordered here reads as a discount, never as the best.
    expect(spreadBps.get("AAPLC")).toBe(-40);
    expect(spreadBps.get("AAPL")).toBeNull();
  });

  it("ignores zero or missing prices and has no best when nothing qualifies", () => {
    expect(bestListing([l("A", "0"), l("B", null), l("C", "10", false)]).best).toBeNull();
    expect(bestListing([]).best).toBeNull();
    expect(bestListing([l("A", "0"), l("B", "12")]).best?.id).toBe("B");
  });

  it("formats basis points with a sign", () => {
    expect([formatBps(20), formatBps(-3), formatBps(0), formatBps(null), formatBps(1234)]).toEqual(["+20 bps", "−3 bps", "0 bps", "—", "+1,234 bps"]);
  });
});
