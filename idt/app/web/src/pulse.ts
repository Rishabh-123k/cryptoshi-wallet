// Picks what the wallet home's "Market pulse" card quotes odds for: the biggest holdings the engine can price, or the
// watchlist when nothing held is priceable (cash only, or an empty wallet).
import { oddsKeyFor, type OddsKey } from "./components/Odds.tsx";

export interface PulseItem {
  symbol: string;
  name: string;
  icon: string | null;
  key: OddsKey;
}

export interface PulsePick {
  from: "holdings" | "watchlist";
  items: PulseItem[];
}

type Priceable = { symbol: string; underlying?: string | null; asset_class?: string | null };

/** One id per engine route, so CBBTC and WBTC (both BTC) or AAPLX and AAPLON (both AAPL) take one slot. */
export function oddsKeyId(key: OddsKey): string {
  return key.kind === "crypto" ? `crypto:${key.asset}` : `stock:${key.underlying}`;
}

function pick<T extends Priceable>(rows: readonly T[], max: number, toItem: (row: T, key: OddsKey) => PulseItem): PulseItem[] {
  const seen = new Set<string>();
  const out: PulseItem[] = [];
  for (const row of rows) {
    if (out.length >= max) break;
    const key = oddsKeyFor(row);
    if (!key || seen.has(oddsKeyId(key))) continue;
    seen.add(oddsKeyId(key));
    out.push(toItem(row, key));
  }
  return out;
}

/** Held, non-cash tokens with a priceable underlying, largest position first. */
export function holdingPulse(
  holdings: readonly (Priceable & { name: string; icon: string | null; cash: boolean; stable: boolean; total: string; value: number | null })[],
  max = 3,
): PulseItem[] {
  const held = holdings.filter((h) => !h.cash && !h.stable && Number(h.total) > 0).sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  return pick(held, max, (h, key) => ({ symbol: h.symbol, name: h.name, icon: h.icon, key }));
}

/** Watchlist entries with a priceable underlying, in the order they were added. */
export function watchPulse(watch: readonly (Priceable & { name: string | null })[], max = 3): PulseItem[] {
  return pick(watch, max, (w, key) => ({ symbol: w.symbol, name: w.name ?? w.symbol, icon: null, key }));
}

/** Holdings first; the watchlist only when no holding can be priced. */
export function pulsePick(
  holdings: Parameters<typeof holdingPulse>[0],
  watch: Parameters<typeof watchPulse>[0] | undefined,
  max = 3,
): PulsePick {
  const held = holdingPulse(holdings, max);
  if (held.length) return { from: "holdings", items: held };
  return { from: "watchlist", items: watch ? watchPulse(watch, max) : [] };
}
