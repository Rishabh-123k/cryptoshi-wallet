import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type RefObject } from "react";
import { Link } from "react-router";
import { api } from "../api.ts";
import { EVIDENCE_ASSET, SOURCE_META, type DistributionView, type IdtAsset, type LadderEntry, type StockLadder } from "../idt.ts";
import {
  boundFromClamped,
  breakEven,
  chooseMovePct,
  moveOdds,
  oddsChip,
  oddsPct,
  oddsPrice,
  oddsTake,
  pickNextLadder,
  probAbove,
  rangePrice,
  resolveWhen,
  sourceLabel,
  sparkBars,
  type BoundedProb,
  type OddsSource,
  type SurvivalPoint,
} from "../odds.ts";
import { Badge, Card, Label, Mono } from "./ui.tsx";

/** Which engine route prices an asset: BTC/ETH ladders, or the stock ladder (market or vol model) by underlying. */
export type OddsKey = { kind: "crypto"; asset: IdtAsset } | { kind: "stock"; underlying: string };

export function oddsKeyFor(x: { symbol: string; underlying?: string | null; asset_class?: string | null }): OddsKey | null {
  const crypto = EVIDENCE_ASSET[x.symbol.toUpperCase()] ?? (x.underlying ? EVIDENCE_ASSET[x.underlying.toUpperCase()] : undefined);
  if (crypto) return { kind: "crypto", asset: crypto };
  if (x.asset_class === "stock" && x.underlying) return { kind: "stock", underlying: x.underlying.toUpperCase() };
  return null;
}

export interface Odds {
  underlying: string;
  source: OddsSource;
  venue: string;
  resolutionAt: string;
  spot: number | null;
  pAbove: BoundedProb | null;
  q10: number | null;
  q90: number | null;
  points: SurvivalPoint[];
  buckets: { lo: number | null; hi: number | null; mass: number }[];
}

function fromDistribution(underlying: string, source: OddsSource, d: Omit<DistributionView, "asset" | "spot">, spot: number | null): Odds {
  const q = (level: number) => d.quantiles.find((x) => x.q === level)?.value ?? null;
  const p = d.p_above_spot;
  return {
    underlying,
    source,
    venue: d.venue,
    resolutionAt: d.resolution_at,
    spot: spot ?? p?.level ?? null,
    pAbove: p ? { prob: p.prob, bound: boundFromClamped(p.clamped) } : spot !== null ? probAbove(d.points, spot) : null,
    q10: q(0.1),
    q90: q(0.9),
    points: d.points,
    buckets: d.buckets,
  };
}

// Odds move slowly next to a trade decision; a long staleTime keeps list pages from re-asking the engine per render.
const STALE = 5 * 60_000;

/**
 * The next-resolution odds for an asset, or null while loading, on error, or when nothing prices it. Shares query keys
 * with useLadders/useDistributions/useStockLadder, so an asset page and its ticket reuse one engine call.
 */
export function useOdds(key: OddsKey | null, enabled = true): { odds: Odds | null; loading: boolean; failed: boolean } {
  const crypto = key?.kind === "crypto" ? key.asset : undefined;
  const stock = key?.kind === "stock" ? key.underlying : undefined;
  const ladders = useQuery({
    queryKey: ["idt", "ladders", crypto],
    queryFn: () => api<LadderEntry[]>(`/api/idt/ladders?asset=${crypto}`),
    enabled: enabled && crypto !== undefined,
    staleTime: STALE,
    retry: false,
    retryOnMount: false,
  });
  const next = ladders.data ? pickNextLadder(ladders.data) : null;
  const dist = useQuery({
    queryKey: ["idt", "distribution", crypto, next?.venue, next?.resolution_at],
    queryFn: () => api<DistributionView>(`/api/idt/distribution?${new URLSearchParams({ asset: crypto!, venue: next!.venue, resolution_at: next!.resolution_at })}`),
    enabled: enabled && crypto !== undefined && next !== null,
    staleTime: STALE,
    retry: false,
    retryOnMount: false,
  });
  const ladder = useQuery({
    queryKey: ["idt", "stocks", "ladder", stock, "next", undefined],
    queryFn: () => api<StockLadder>(`/api/idt/stocks/ladder?${new URLSearchParams({ underlying: stock!, horizon: "next" })}`),
    enabled: enabled && stock !== undefined,
    staleTime: STALE,
    retry: false,
    retryOnMount: false,
  });
  if (crypto) {
    const d = dist.data;
    const odds = d && d.asset === crypto && d.points.length ? fromDistribution(crypto, "market", d, d.spot?.mid ?? null) : null;
    const failed = ladders.isError || dist.isError || (ladders.isSuccess && next === null);
    return { odds, loading: !odds && !failed && enabled, failed };
  }
  if (stock) {
    const s = ladder.data;
    const odds = s && s.distribution.points.length ? fromDistribution(s.underlying, s.source, s.distribution, s.spot?.mid ?? null) : null;
    return { odds, loading: !odds && !ladder.isError && enabled, failed: ladder.isError };
  }
  return { odds: null, loading: false, failed: false };
}

/** True once the element has scrolled into view (and stays true), so list rows only ask for odds when seen. */
export function useSeen(ref: RefObject<Element | null>): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (seen || !el) return;
    if (typeof IntersectionObserver === "undefined") return setSeen(true);
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: "120px" });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, seen]);
  return seen;
}

export function predictionsHref(key: OddsKey, symbol?: string): string {
  if (key.kind === "crypto") return `/predictions?asset=${key.asset}`;
  return `/asset/${encodeURIComponent(symbol ?? key.underlying)}?tab=predictions`;
}

function SourceBadge({ odds }: { odds: Odds }) {
  return (
    <Badge tone={odds.source === "market" ? "info" : "model"} title={SOURCE_META[odds.source].detail}>
      {odds.source === "market" ? sourceLabel("market", odds.venue).replace(" ladder", "") : "model"}
    </Badge>
  );
}

/** List-row chip, "54% odds ↑": the likelier direction at the next resolution. Fetches only once the row is on screen. */
export function OddsChip({ oddsKey }: { oddsKey: OddsKey | null }) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useSeen(ref);
  const { odds } = useOdds(oddsKey, seen);
  const p = odds?.pAbove;
  const chip = p ? oddsChip(p.prob) : null;
  return (
    <span ref={ref} className="inline-flex items-center">
      {odds && chip && (
        <span
          title={`${oddsTake({ underlying: odds.underlying, source: odds.source, pAbove: p!.prob, bound: p!.bound, level: odds.spot ?? 0, resolutionAt: odds.resolutionAt })} Source: ${sourceLabel(odds.source, odds.venue)}.`}
          className="inline-flex items-center gap-1 font-mono text-[11px] text-muted tabular-nums"
        >
          {chip.label.slice(0, -1)}
          <span aria-hidden className={chip.up ? "text-up" : "text-down"}>{chip.arrow}</span>
          <span aria-hidden className={`size-1.5 ${odds.source === "market" ? "bg-info" : "bg-model"}`} />
          <span className="sr-only">{odds.source === "market" ? "market odds" : "model odds"}</span>
        </span>
      )}
    </span>
  );
}

function rangeLabel(o: Odds): string {
  return o.q10 !== null && o.q90 !== null ? `${rangePrice(o.q10)}–${rangePrice(o.q90)}` : "—";
}

/**
 * The order ticket's "what the market thinks" block: chance of finishing above today's price, the 10th–90th range,
 * a ±X% move, and what the trade needs to break even. Loads on its own and never gates Confirm: while loading it
 * reserves no space, and when nothing prices the asset it says so in one faint line.
 */
export function OddsBlock({
  oddsKey,
  symbol,
  side,
  priceEach,
  tokenPrice,
  onNavigate,
}: {
  oddsKey: OddsKey | null;
  symbol: string;
  side: "buy" | "sell";
  priceEach: number | null;
  tokenPrice: number | null;
  onNavigate?: () => void;
}) {
  const { odds, failed } = useOdds(oddsKey);
  if (!oddsKey) return null;
  if (!odds || !odds.pAbove) return failed ? <span className="text-xs text-faint">No odds for {symbol} right now.</span> : null;
  const move = odds.spot ? moveOdds(odds.points, odds.spot, chooseMovePct(odds.spot, odds.q10, odds.q90)) : null;
  const be = breakEven(odds.points, { side, priceEach, tokenPrice, engineSpot: odds.spot });
  return (
    <div className="flex flex-col gap-2 border border-edge bg-raised px-3 py-2.5" aria-label={`Odds for ${odds.underlying}`}>
      <div className="flex items-center justify-between gap-2">
        <Label>Odds · by {resolveWhen(odds.resolutionAt)}</Label>
        <SourceBadge odds={odds} />
      </div>
      <p className="m-0 text-[13px] leading-snug text-text">
        {oddsTake({ underlying: odds.underlying, source: odds.source, pAbove: odds.pAbove.prob, bound: odds.pAbove.bound, level: odds.spot!, resolutionAt: odds.resolutionAt })}
      </p>
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-4 text-xs">
        <span className="flex flex-col gap-0.5">
          <span className="text-faint">Above today</span>
          <Mono className="text-text">{oddsPct(odds.pAbove.prob, odds.pAbove.bound)}</Mono>
        </span>
        <span className="flex flex-col gap-0.5">
          <span className="text-faint">10–90% range</span>
          <Mono className="truncate text-text">{rangeLabel(odds)}</Mono>
        </span>
        <span className="flex flex-col gap-0.5" title={move ? `${oddsPct(move.up)} up, ${oddsPct(move.down)} down` : undefined}>
          <span className="text-faint">Moves ±{move?.pct ?? "—"}%</span>
          <Mono className="text-text">{move ? `${move.approximate ? "~" : ""}${oddsPct(move.either)}` : "—"}</Mono>
        </span>
      </div>
      {be && (
        <span className="text-xs text-muted">
          {side === "buy" ? (
            <>
              You need {symbol} above <Mono className="text-text">{oddsPrice(be.level)}</Mono> to break even after fees:{" "}
              <Mono className="text-text">{oddsPct(be.prob, be.bound)}</Mono> chance.
            </>
          ) : (
            <>
              Chance it finishes below your sell price: <Mono className="text-text">{oddsPct(be.prob, be.bound)}</Mono>.
            </>
          )}
        </span>
      )}
      <span className="flex items-center justify-between gap-2 text-[11px] text-faint">
        <span>{sourceLabel(odds.source, odds.venue)}{odds.source === "model" ? "" : " · not advice"}</span>
        <Link to={predictionsHref(oddsKey, symbol)} onClick={onNavigate} className="text-muted">
          Full odds →
        </Link>
      </span>
    </div>
  );
}

/** Probability by price as a small histogram: bars above today's price in the source colour, below it dimmed. */
export function OddsSparkline({ odds, height = 56 }: { odds: Odds; height?: number }) {
  const bars = sparkBars(odds.buckets);
  if (bars.length < 3) return null;
  const lo = bars[0]!.lo;
  const hi = bars[bars.length - 1]!.hi;
  const W = 300;
  const x = (v: number) => ((v - lo) / (hi - lo)) * W;
  // Density (mass per dollar), so uneven strike spacing doesn't fake a spike.
  const dens = bars.map((b) => b.mass / Math.max(b.hi - b.lo, 1e-9));
  const top = Math.max(...dens, 1e-12);
  const color = odds.source === "market" ? "var(--color-info)" : "var(--color-model)";
  const spot = odds.spot;
  return (
    <figure className="m-0 flex flex-col gap-1">
      <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" className="block h-14 w-full" role="img" aria-label={`Implied probability by price for ${odds.underlying}`}>
        {bars.map((b, i) => {
          const h = Math.max(1, (dens[i]! / top) * (height - 4));
          const x0 = x(b.lo) + 1;
          const w = Math.max(1, x(b.hi) - x(b.lo) - 2);
          const above = spot !== null && b.lo >= spot;
          return (
            <rect key={i} x={x0} y={height - h} width={w} height={h} fill={color} opacity={spot === null || above ? 0.9 : 0.35}>
              <title>{`${oddsPrice(b.lo)}–${oddsPrice(b.hi)}: ${oddsPct(b.mass)}`}</title>
            </rect>
          );
        })}
        {spot !== null && spot > lo && spot < hi && (
          <line x1={x(spot)} x2={x(spot)} y1={0} y2={height} stroke="var(--color-text)" strokeWidth={1.5} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
        )}
      </svg>
      <figcaption className="flex justify-between font-mono text-[11px] text-faint tabular-nums">
        <span>{oddsPrice(lo)}</span>
        {spot !== null && <span className="text-muted">today {oddsPrice(spot)}</span>}
        <span>{oddsPrice(hi)}</span>
      </figcaption>
    </figure>
  );
}

/** The asset page's odds card: the headline chance, the distribution sparkline, range, move, and a link to the full view. */
export function OddsCard({ oddsKey, symbol }: { oddsKey: OddsKey | null; symbol: string }) {
  const { odds, failed, loading } = useOdds(oddsKey);
  if (!oddsKey) return null;
  if (!odds || !odds.pAbove) {
    if (loading) return <Card className="h-[188px] animate-pulse p-4 md:p-5">{null}</Card>;
    return failed ? <span className="text-xs text-faint">No odds for {symbol} right now.</span> : null;
  }
  const move = odds.spot ? moveOdds(odds.points, odds.spot, chooseMovePct(odds.spot, odds.q10, odds.q90)) : null;
  return (
    <Card className="flex flex-col gap-3 p-4 md:p-5">
      <div className="flex items-center justify-between gap-2">
        <Label>What the market thinks</Label>
        <SourceBadge odds={odds} />
      </div>
      <div className="flex items-baseline gap-3">
        <Mono className="text-[34px] leading-none font-bold text-text">{oddsPct(odds.pAbove.prob, odds.pAbove.bound)}</Mono>
        <span className="text-[13px] leading-snug text-muted">
          chance {odds.underlying} finishes above today's {odds.spot !== null ? oddsPrice(odds.spot) : "price"} by {resolveWhen(odds.resolutionAt)}
        </span>
      </div>
      <OddsSparkline odds={odds} />
      <div className="grid grid-cols-2 gap-2 border-t border-line pt-3 text-xs">
        <span className="flex flex-col gap-0.5">
          <span className="text-faint">80% of outcomes land in</span>
          <Mono className="text-text">{rangeLabel(odds)}</Mono>
        </span>
        <span className="flex flex-col gap-0.5">
          <span className="text-faint">Chance of a ±{move?.pct ?? "—"}% move</span>
          <Mono className="text-text">
            {move ? `${move.approximate ? "~" : ""}${oddsPct(move.either)}` : "—"}
            {move && <span className="text-faint"> ({oddsPct(move.up)} up · {oddsPct(move.down)} down)</span>}
          </Mono>
        </span>
      </div>
      <span className="flex items-center justify-between gap-2 text-[11px] text-faint">
        <span>{sourceLabel(odds.source, odds.venue)}</span>
        <Link to={predictionsHref(oddsKey, symbol)} className="text-[13px] text-muted">
          Full odds →
        </Link>
      </span>
    </Card>
  );
}
