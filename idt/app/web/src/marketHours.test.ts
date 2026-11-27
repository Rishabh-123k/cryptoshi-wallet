import { describe, expect, it } from "vitest";
import { closedDetail, usMarketSession } from "./marketHours.ts";

// Instants are UTC; New York is UTC−5 in winter (EST) and UTC−4 in summer (EDT).
const at = (iso: string) => usMarketSession(new Date(iso));

describe("US market hours", () => {
  it("is open 9:30–16:00 ET on a regular weekday, in winter and summer time", () => {
    expect(at("2026-12-01T14:30:00Z")).toMatchObject({ open: true, reason: null }); // Tue 9:30 EST
    expect(at("2026-12-01T14:29:00Z")).toMatchObject({ open: false, reason: "pre_market" });
    expect(at("2026-12-01T20:59:00Z").open).toBe(true); // 15:59 EST
    expect(at("2026-12-01T21:00:00Z")).toMatchObject({ open: false, reason: "after_hours" }); // 16:00 EST
    expect(at("2026-07-14T13:30:00Z").open).toBe(true); // Tue 9:30 EDT
    expect(at("2026-07-14T20:00:00Z").open).toBe(false); // 16:00 EDT
  });

  it("is closed on weekends, judged in New York time", () => {
    expect(at("2026-11-28T15:00:00Z")).toMatchObject({ open: false, reason: "weekend" }); // Sat
    // Monday 03:00 UTC is still Sunday evening in New York.
    expect(at("2026-11-30T03:00:00Z")).toMatchObject({ open: false, reason: "weekend", etDate: "2026-11-29" });
  });

  it("knows the 2026 holidays, including the observed Independence Day", () => {
    expect(at("2026-11-26T16:00:00Z")).toMatchObject({ open: false, reason: "holiday", holiday: "Thanksgiving Day" });
    expect(at("2026-07-03T15:00:00Z")).toMatchObject({ reason: "holiday", holiday: "Independence Day (observed)" });
    expect(at("2026-12-25T15:00:00Z").reason).toBe("holiday");
  });

  it("closes at 1 pm ET on early-close days", () => {
    expect(at("2026-11-27T17:59:00Z")).toMatchObject({ open: true, closesAtMin: 780 }); // 12:59 EST
    const after = at("2026-11-27T18:00:00Z");
    expect(after).toMatchObject({ open: false, reason: "after_hours", holiday: "Day after Thanksgiving" });
    expect(closedDetail(after)).toMatch(/Closed early at 1:00 pm ET/);
  });

  it("explains each closed state", () => {
    expect(closedDetail(at("2026-11-28T15:00:00Z"))).toMatch(/weekend/);
    expect(closedDetail(at("2026-12-01T12:00:00Z"))).toMatch(/Before the 9:30 am ET open/);
    expect(closedDetail(at("2026-12-25T15:00:00Z"))).toMatch(/Christmas Day/);
  });
});
