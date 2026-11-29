import { useRef } from "react";
import { Link } from "react-router";
import { oddsPct, oddsTake, resolveWhen, sourceLabel } from "../odds.ts";
import type { PulsePick } from "../pulse.ts";
import { predictionsHref, useOdds, useSeen } from "./Odds.tsx";
import { AssetTile, Card, Mono } from "./ui.tsx";

/**
 * The wallet home's one prediction card: for up to three holdings (or watchlist names), the chance each finishes above
 * today's price at its next resolution. It asks the engine only once scrolled into view, reserves no space beyond its
 * rows while loading, and disappears when none of them can be priced.
 */
export function MarketPulse({ pick }: { pick: PulsePick }) {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useSeen(ref);
  // A fixed three calls keeps the hook order stable however many items there are; a null key fetches nothing.
  const [a, b, c] = pick.items;
  const results = [useOdds(a?.key ?? null, seen), useOdds(b?.key ?? null, seen), useOdds(c?.key ?? null, seen)];
  const rows = pick.items.slice(0, 3).map((item, i) => ({ item, ...results[i]! }));
  // Before the card is seen every row is a placeholder; after, a row stays only while loading or once it has odds.
  const live = rows.filter((r) => !seen || r.loading || r.odds?.pAbove);
  if (!pick.items.length || (seen && !live.length)) return null;

  return (
    <Card className="flex flex-col gap-3 px-4 py-[18px] md:px-[26px]">
      <div ref={ref} className="flex items-baseline justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="m-0 text-[17px] font-bold">Market pulse</h2>
          <span className="text-xs text-muted">
            {pick.from === "holdings" ? "Your holdings" : "Your watchlist"} · chance of finishing above today's price
          </span>
        </div>
        <Link to="/predictions" className="shrink-0 text-sm">
          Predictions
        </Link>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2 md:grid-cols-3">
        {live.map(({ item, odds }) => {
          const p = odds?.pAbove ?? null;
          const up = p ? p.prob >= 0.5 : null;
          return (
            <Link
              key={item.symbol}
              to={predictionsHref(item.key, item.symbol)}
              title={
                odds && p
                  ? `${oddsTake({ underlying: odds.underlying, source: odds.source, pAbove: p.prob, bound: p.bound, level: odds.spot ?? 0, resolutionAt: odds.resolutionAt })} Source: ${sourceLabel(odds.source, odds.venue)}.`
                  : undefined
              }
              className="flex min-w-0 items-center gap-3 border border-edge bg-raised px-3 py-2.5 text-text no-underline hover:bg-hover"
            >
              <AssetTile symbol={item.symbol} icon={item.icon} size={28} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-sm font-bold">{item.symbol}</span>
                <span className="truncate text-xs text-faint">{odds ? `by ${resolveWhen(odds.resolutionAt)}` : "Loading odds…"}</span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-0.5">
                <Mono className={`text-[15px] ${up === null ? "text-faint" : up ? "text-up" : "text-down"}`}>
                  {p ? oddsPct(p.prob, p.bound) : "—"}
                </Mono>
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-muted">
                  up
                  {odds && <span aria-hidden className={`size-1.5 ${odds.source === "market" ? "bg-info" : "bg-model"}`} />}
                  {odds && <span className="sr-only">{odds.source === "market" ? "market odds" : "model odds"}</span>}
                </span>
              </span>
            </Link>
          );
        })}
      </div>
    </Card>
  );
}
