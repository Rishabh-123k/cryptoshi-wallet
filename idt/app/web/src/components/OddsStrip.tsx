import { Link } from "react-router";
import { nearestContract, resolvesLabel, usd } from "../format.ts";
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
      title={SOURCE_META[data.source].detail}
      className="flex items-center justify-between gap-3 border border-edge bg-raised px-3 py-2 text-[13px] text-muted no-underline hover:bg-hover hover:text-text"
    >
      <span className="min-w-0 truncate">
        {data.source === "market" ? "Market odds" : "Model odds"}: <span className="font-mono font-bold text-text">{pct}%</span> {data.underlying} finishes
        above {usd(pick.strike)} by {resolvesLabel(data.resolution_at)}
      </span>
      <Badge tone={data.source === "market" ? "info" : "model"}>{data.source}</Badge>
    </Link>
  );
}
