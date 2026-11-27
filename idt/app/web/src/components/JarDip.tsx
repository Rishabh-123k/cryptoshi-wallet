import { useAssets, useJars, useMoveJar, usePortfolio } from "../api.ts";
import { freeCashByChain, freeCashOnChain, holdings, jarDip, usd } from "../format.ts";
import { Banner, Button } from "./ui.tsx";

/** Free cash on a chain for a buy ticket: USDC there, minus what's set aside in jars (null while jars load). */
export function useFreeCash(chainCashUsd: number | null): { free: number | null; inJars: number; freeTotal: number | null } {
  const jars = useJars();
  const freeTotal = jars.data ? Number(jars.data.available_usd) : null;
  return {
    free: chainCashUsd === null ? null : freeCashOnChain(chainCashUsd, freeTotal),
    inJars: jars.data ? Number(jars.data.allocated_usd) : 0,
    freeTotal,
  };
}

/** Free cash (USDC minus jar money) per chain, for picking which listing a Buy should use. Empty while loading. */
export function useFreeCashByChain(): Record<string, number> {
  const portfolio = usePortfolio();
  const assets = useAssets();
  const jars = useJars();
  return freeCashByChain(holdings(portfolio.data, assets.data), jars.data ? Number(jars.data.available_usd) : null);
}

/**
 * Warns when a buy would spend jar money, and offers to take it out of a jar first. It never blocks the buy:
 * the jar is a label on the cash, and the order itself is unchanged.
 */
export function JarDipWarning({ amountUsd, chainCashUsd, disabled = false }: { amountUsd: number; chainCashUsd: number; disabled?: boolean }) {
  const jars = useJars();
  const move = useMoveJar();
  if (!jars.data) return null;
  const dip = jarDip({ amountUsd, chainCashUsd, freeCashUsd: Number(jars.data.available_usd) });
  if (dip <= 0) return null;
  // Take it from the fullest jar; if that one holds less than the gap, it covers what it can.
  const jar = [...jars.data.jars].sort((a, b) => Number(b.allocated_usd) - Number(a.allocated_usd))[0];
  const take = jar ? Math.min(dip, Number(jar.allocated_usd)) : 0;
  return (
    <Banner title={`This uses ${usd(dip)} from your jars`}>
      <span className="flex flex-col items-start gap-2">
        <span>You can still buy. To keep your jars honest, take the money out of a jar first, or lower the amount.</span>
        {jar && take > 0 && (
          <Button
            variant="secondary"
            className="h-8 px-3 text-xs"
            disabled={disabled || move.isPending}
            onClick={() => move.mutate({ id: jar.id, amount: take.toFixed(2), direction: "out" })}
          >
            {move.isPending ? "Moving…" : `Take ${usd(take)} from ${jar.emoji ? `${jar.emoji} ` : ""}${jar.name}`}
          </Button>
        )}
        {move.error && <span className="text-xs text-down">{move.error.message}</span>}
      </span>
    </Banner>
  );
}
