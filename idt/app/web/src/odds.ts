// Pure helpers for "what the market thinks": the odds shown on order tickets, list rows and asset pages.
// The survival curve is P(price finishes above strike) at each strike, as the engine fits it (decreasing in strike).

export type OddsSource = "market" | "model";

export interface SurvivalPoint {
  strike: number;
  fitted: number;
}

/** Where a probability sits relative to the strike grid: inside it, or past an end (so only a bound is known). */
export type Bound = "exact" | "atMost" | "atLeast";

export interface BoundedProb {
  prob: number;
  bound: Bound;
}

/**
 * P(finish above x), linear between strikes like the engine. Past the top strike only an upper bound is known (the
 * curve keeps falling); below the bottom strike, only a lower bound.
 */
export function probAbove(points: readonly SurvivalPoint[], x: number): BoundedProb | null {
  if (!points.length || !Number.isFinite(x)) return null;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  if (x < first.strike) return { prob: first.fitted, bound: "atLeast" };
  if (x > last.strike) return { prob: last.fitted, bound: "atMost" };
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    if (x >= a.strike && x <= b.strike) {
      const prob = b.strike === a.strike ? a.fitted : a.fitted + ((x - a.strike) / (b.strike - a.strike)) * (b.fitted - a.fitted);
      return { prob, bound: "exact" };
    }
  }
  return { prob: last.fitted, bound: "exact" };
}

const MOVE_STEPS = [1, 2, 3, 5, 10, 15, 20, 30];

/**
 * The ±X% move worth quoting: the step nearest half the 10th–90th percentile width, so the chance lands somewhere
 * informative (not 0% or 100%) whatever the asset's volatility and horizon.
 */
export function chooseMovePct(spot: number | null, q10: number | null, q90: number | null): number {
  if (!spot || q10 === null || q90 === null || !(q90 > q10)) return 5;
  const half = ((q90 - q10) / 2 / spot) * 100;
  let best = MOVE_STEPS[0]!;
  for (const s of MOVE_STEPS) if (Math.abs(Math.log(s / half)) < Math.abs(Math.log(best / half))) best = s;
  return best;
}

export interface MoveOdds {
  pct: number;
  up: number;
  down: number;
  either: number;
  // True when a leg falls past the strike grid, so the number is a bound rather than an estimate.
  approximate: boolean;
}

/** Implied chance of finishing more than pct% above spot, more than pct% below, and either. */
export function moveOdds(points: readonly SurvivalPoint[], spot: number, pct: number): MoveOdds | null {
  const hi = probAbove(points, spot * (1 + pct / 100));
  const lo = probAbove(points, spot * (1 - pct / 100));
  if (!hi || !lo) return null;
  const up = clamp01(hi.prob);
  const down = clamp01(1 - lo.prob);
  return { pct, up, down, either: clamp01(up + down), approximate: hi.bound !== "exact" || lo.bound !== "exact" };
}

function clamp01(p: number): number {
  return Math.min(1, Math.max(0, p));
}

/** Whole-percent label; values that round to 0 or 100 read "<1%" / ">99%" so a quote never claims certainty. */
export function oddsPct(p: number, bound: Bound = "exact"): string {
  const prefix = bound === "atMost" ? "≤" : bound === "atLeast" ? "≥" : "";
  if (p < 0.005) return prefix === "≥" ? "≥0%" : "<1%";
  if (p > 0.995) return prefix === "≤" ? "≤100%" : ">99%";
  return `${prefix}${Math.round(p * 100)}%`;
}

/** The list-row chip: the likelier direction and its chance, e.g. "54% odds ↑" or "69% odds ↓". The word "odds"
 * keeps it from reading as a price change next to the 24h column. */
export function oddsChip(pAbove: number): { arrow: "↑" | "↓"; label: string; up: boolean } {
  const up = pAbove >= 0.5;
  return { arrow: up ? "↑" : "↓", label: `${oddsPct(up ? pAbove : 1 - pAbove)} odds ${up ? "↑" : "↓"}`, up };
}

const ET = "America/New_York";

/** "today 12 PM ET", "Mon 4 PM ET" within the week, otherwise "Dec 12". */
export function resolveWhen(iso: string, now = Date.now()): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const day = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: ET });
  const time = new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: ET }).replace(":00", "");
  if (day(t) === day(now)) return `today ${time} ET`;
  if (t - now < 6 * 86_400_000) return `${new Date(t).toLocaleDateString("en-US", { weekday: "short", timeZone: ET })} ${time} ET`;
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: ET });
}

/** A price in dollars: cents under $1,000, whole dollars above. */
export function oddsPrice(v: number): string {
  return v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: Math.abs(v) < 1000 ? 2 : 0 });
}

/** A range endpoint: "$58.2k" from $10,000 up, whole dollars from $100, cents below. Ranges are estimates. */
export function rangePrice(v: number): string {
  if (Math.abs(v) >= 10_000) return `$${(v / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })}k`;
  if (Math.abs(v) >= 100) return `$${Math.round(v).toLocaleString("en-US")}`;
  return oddsPrice(v);
}

export const VENUE_LABEL: Record<string, string> = { polymarket: "Polymarket", kalshi: "Kalshi", model: "Vol model" };

export function sourceLabel(source: OddsSource, venue: string): string {
  if (source === "model") return "Vol model (realized volatility, no market ladder)";
  const base = venue.split(/[-_:]/)[0]!.toLowerCase();
  return `${VENUE_LABEL[base] ?? venue} ladder`;
}

/** The engine's p_above_spot.clamped text ("at least 0.990 (level below lowest strike)") as a Bound. */
export function boundFromClamped(clamped: string | null | undefined): Bound {
  if (!clamped) return "exact";
  return clamped.startsWith("at most") ? "atMost" : clamped.startsWith("at least") ? "atLeast" : "exact";
}

/** The plain-English line: "Markets give a 58% chance AAPL finishes above $358.57 by Mon 4 PM ET." */
export function oddsTake(
  o: { underlying: string; source: OddsSource; pAbove: number; bound?: Bound; level: number; resolutionAt: string },
  now = Date.now(),
): string {
  const who = o.source === "market" ? "Markets give" : "The vol model gives";
  const p = oddsPct(o.pAbove, o.bound);
  return `${who} ${/^[<>≤≥]/.test(p) ? "" : "a "}${p} chance ${o.underlying} finishes above ${oddsPrice(o.level)} by ${resolveWhen(o.resolutionAt, now)}.`;
}

/**
 * What the trade needs. A buy pays priceEach, so it profits at resolution only if the price finishes above that
 * (fees and spread included). The engine's spot can be a sibling listing or an index-scaled ETF, so the break-even is
 * carried over as a ratio to the token's own market price rather than compared in raw dollars.
 */
export function breakEven(
  points: readonly SurvivalPoint[],
  o: { side: "buy" | "sell"; priceEach: number | null; tokenPrice: number | null; engineSpot: number | null },
): { level: number; prob: number; bound: Bound } | null {
  if (!o.priceEach || !(o.priceEach > 0) || !o.engineSpot) return null;
  const ratio = o.tokenPrice && o.tokenPrice > 0 ? o.priceEach / o.tokenPrice : 1;
  // A ratio this far off means the two prices aren't the same thing; better to show nothing.
  if (!(ratio > 0.8 && ratio < 1.25)) return null;
  const level = o.engineSpot * ratio;
  const above = probAbove(points, level);
  if (!above) return null;
  if (o.side === "buy") return { level, prob: clamp01(above.prob), bound: above.bound };
  // A sell is "right" if the price finishes below what you sold at.
  const flip: Bound = above.bound === "atMost" ? "atLeast" : above.bound === "atLeast" ? "atMost" : "exact";
  return { level, prob: clamp01(1 - above.prob), bound: flip };
}

/** The ladder to quote as "next": the first resolving at least two hours out (a ladder minutes from expiry is noise). */
export function pickNextLadder<E extends { resolution_at: string; n_points: number }>(entries: readonly E[], now = Date.now()): E | null {
  const usable = entries.filter((e) => e.n_points >= 3).sort((a, b) => Date.parse(a.resolution_at) - Date.parse(b.resolution_at));
  return usable.find((e) => Date.parse(e.resolution_at) - now > 2 * 3_600_000) ?? usable[usable.length - 1] ?? null;
}

/** Bars for the probability sparkline: each bucket's mass, dropping the open-ended tails and empty edges. */
export function sparkBars(buckets: readonly { lo: number | null; hi: number | null; mass: number }[]): { lo: number; hi: number; mass: number }[] {
  const inner = buckets.filter((b): b is { lo: number; hi: number; mass: number } => b.lo !== null && b.hi !== null);
  let start = 0;
  let end = inner.length;
  while (start < end && inner[start]!.mass < 0.002) start++;
  while (end > start && inner[end - 1]!.mass < 0.002) end--;
  return inner.slice(start, end);
}
