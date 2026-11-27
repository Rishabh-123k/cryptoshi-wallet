/**
 * NYSE regular hours (9:30–16:00 ET, Monday to Friday), with the 2026 exchange holidays and 1 pm early closes
 * hardcoded. Pure: pass the instant to test. Tokenised stocks trade on-chain 24/7 regardless; this only says
 * whether the underlying US market is open.
 */

// NYSE 2026 full-day closures (Independence Day falls on a Saturday, so it's observed Friday Jul 3).
export const NYSE_HOLIDAYS_2026: Record<string, string> = {
  "2026-01-01": "New Year's Day",
  "2026-01-19": "Martin Luther King Jr. Day",
  "2026-02-16": "Washington's Birthday",
  "2026-04-03": "Good Friday",
  "2026-05-25": "Memorial Day",
  "2026-06-19": "Juneteenth",
  "2026-07-03": "Independence Day (observed)",
  "2026-09-07": "Labor Day",
  "2026-11-26": "Thanksgiving Day",
  "2026-12-25": "Christmas Day",
};

// 1:00 pm ET closes.
export const NYSE_EARLY_CLOSES_2026: Record<string, string> = {
  "2026-11-27": "Day after Thanksgiving",
  "2026-12-24": "Christmas Eve",
};

const OPEN_MIN = 9 * 60 + 30;
const CLOSE_MIN = 16 * 60;
const EARLY_CLOSE_MIN = 13 * 60;

export type MarketClosedReason = "weekend" | "holiday" | "pre_market" | "after_hours";

export interface UsMarketSession {
  open: boolean;
  reason: MarketClosedReason | null;
  /** The holiday or early-close name, when one applies today. */
  holiday: string | null;
  /** Today's close in ET minutes after midnight (960, or 780 on an early close); null on a closed day. */
  closesAtMin: number | null;
  /** ET calendar date, YYYY-MM-DD. */
  etDate: string;
}

const ET_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function etParts(at: Date): { date: string; weekday: string; minutes: number } {
  const parts = Object.fromEntries(ET_PARTS.formatToParts(at).map((p) => [p.type, p.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: parts.weekday ?? "",
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

export function usMarketSession(at: Date = new Date()): UsMarketSession {
  const { date, weekday, minutes } = etParts(at);
  const base = { etDate: date };
  if (weekday === "Sat" || weekday === "Sun") return { ...base, open: false, reason: "weekend", holiday: null, closesAtMin: null };
  const holiday = NYSE_HOLIDAYS_2026[date];
  if (holiday) return { ...base, open: false, reason: "holiday", holiday, closesAtMin: null };
  const early = NYSE_EARLY_CLOSES_2026[date] ?? null;
  const close = early ? EARLY_CLOSE_MIN : CLOSE_MIN;
  if (minutes < OPEN_MIN) return { ...base, open: false, reason: "pre_market", holiday: early, closesAtMin: close };
  if (minutes >= close) return { ...base, open: false, reason: "after_hours", holiday: early, closesAtMin: close };
  return { ...base, open: true, reason: null, holiday: early, closesAtMin: close };
}

/** A short line on why the US market is closed, for the badge tooltip. */
export function closedDetail(s: UsMarketSession): string {
  switch (s.reason) {
    case "weekend":
      return "US stock market closed for the weekend. Tokenised stocks keep trading on-chain.";
    case "holiday":
      return `US stock market closed for ${s.holiday}. Tokenised stocks keep trading on-chain.`;
    case "pre_market":
      return "Before the 9:30 am ET open. Tokenised stocks keep trading on-chain.";
    case "after_hours":
      return s.holiday
        ? `Closed early at 1:00 pm ET (${s.holiday}). Tokenised stocks keep trading on-chain.`
        : "After the 4:00 pm ET close. Tokenised stocks keep trading on-chain.";
    default:
      return "US stock market open (9:30 am–4:00 pm ET).";
  }
}
