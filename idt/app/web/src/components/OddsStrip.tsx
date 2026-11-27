import { Link } from "react-router";
import { nearestContract, resolvesLabel } from "../format.ts";

const strikeLabel = (k: number) => `$${k.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

// "Fri" within the week, otherwise "Dec 12": short enough to keep the strip on one line.
function shortWhen(iso: string): string {
  const days = (Date.parse(iso) - Date.now()) / 86_400_000;
  const opts: Intl.DateTimeFormatOptions =
    days < 6 ? { weekday: "short", timeZone: "America/New_York" } : { month: "short", day: "numeric", timeZone: "America/New_York" };
  return new Date(iso).toLocaleDateString("en-US", opts);
}
import { SOURCE_META, useStockContracts } from "../idt.ts";
import { Badge } from "./ui.tsx";

/**
 * One line of prediction odds for a stock: the strike nearest spot from the engine's YES/NO contracts, linked to
 * the asset's Predictions tab. Renders nothing while loading, on any error, or when there are no contracts.
 */
export function OddsStrip({ underlying, symbol, onNavigate }: { underlying: string; symbol: string; onNavigate?: () => void }) {
  const contracts = useStockContracts(underlying, "next");
  const data = contracts.data;
  const pick = data && !contracts.isError ? nearestContract(data.contracts, data.spot?.mid) : null;
  if (!data || !pick) return null;
  const pct = Math.round(pick.prob * 100);
  return (
    <Link
      to={`/asset/${encodeURIComponent(symbol)}?tab=predictions`}
      onClick={onNavigate}
      title={`${SOURCE_META[data.source].detail}. Resolves ${resolvesLabel(data.resolution_at)}.`}
      className="flex items-center justify-between gap-3 border border-edge bg-raised px-3 py-2 text-[13px] text-muted no-underline hover:bg-hover hover:text-text"
    >
      <span className="min-w-0 truncate">
        {data.source === "market" ? "Market odds" : "Model odds"}: <span className="font-mono font-bold text-text">{pct}%</span> {data.underlying} above{" "}
        {strikeLabel(pick.strike)} by {shortWhen(data.resolution_at)}
      </span>
      <Badge tone={data.source === "market" ? "info" : "model"}>{data.source}</Badge>
    </Link>
  );
}
