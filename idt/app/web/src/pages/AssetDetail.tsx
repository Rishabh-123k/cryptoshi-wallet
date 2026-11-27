import { useMemo, useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { ApiError, isPriceMoved, tradeErrorTitle, useMarketDetail, usePortfolio, useToggleWatch } from "../api.ts";
import { Page } from "../components/AppShell.tsx";
import { useQuickTrade } from "../components/QuickTrade.tsx";
import { useFreeCashByChain } from "../components/JarDip.tsx";
import { OffHoursBadge } from "../components/OffHoursBadge.tsx";
import { OddsStrip } from "../components/OddsStrip.tsx";
import { BucketPanels, focusDomain, Legend, SurvivalChart, TimeSeriesChart, type CurveSeries, type SeriesPoint } from "../components/charts.tsx";
import { Segmented } from "../components/controls.tsx";
import {
  AssetTile,
  Badge,
  Banner,
  Button,
  ButtonLink,
  Card,
  DetailRow,
  Label,
  Mono,
  PriceChange,
  SettlementNotice,
  ErrorState,
  Spinner,
  TextButton,
  WatchStar,
} from "../components/ui.tsx";
import { bestListing, buyChoiceNote, chooseBuyListing, formatBps, livePriceOrNull, bucketUnit, cents, chainName, contractLabel, isPositiveDecimal, issuerLabel, sanitizeDecimal, tokenAmount, toRatio, usd, viewProb } from "../format.ts";
import { useDebounced, useLivePrices, useNow, usePreparedFlow } from "../hooks.ts";
import {
  EVIDENCE_ASSET,
  SOURCE_META,
  etStamp,
  pct,
  price,
  useStockContracts,
  useStockLadder,
  useTradeGuard,
  venueMeta,
  type StockContract,
  type StockContracts,
  type StockHorizon,
} from "../idt.ts";
import type { BalanceItem, CandleWindow, CatalogListing, MarketDetail, OrderDetail, PreparedOrder, TradeView } from "../types.ts";

const WINDOWS: CandleWindow[] = ["24h", "7d", "30d", "90d", "1y"];
const HORIZONS: { value: StockHorizon; label: string }[] = [
  { value: "next", label: "Next market" },
  { value: "1d", label: "1 day" },
  { value: "1w", label: "1 week" },
  { value: "2w", label: "2 weeks" },
  { value: "4w", label: "4 weeks" },
];
const ORDER_TERMINAL = ["complete", "failed", "canceled"] as const;
const STAKE_CHIPS = ["5", "10", "25"];

function SourceBadge({ source, venue }: { source: "market" | "model"; venue: string }) {
  const meta = SOURCE_META[source];
  return (
    <span className="flex items-center gap-2">
      <Badge tone={source === "market" ? "info" : "model"} title={meta.detail}>
        {meta.label}
      </Badge>
      {source === "market" && <span className="text-xs text-muted">{venueMeta(venue.replace(/-range$/, "")).label}</span>}
    </span>
  );
}

function PriceHeader({ d, livePrice, liveChange }: { d: MarketDetail; livePrice: string | null; liveChange: number | null }) {
  const toggle = useToggleWatch();
  return (
    <Card className="flex flex-wrap items-center gap-x-5 gap-y-3 p-4 md:flex-nowrap md:p-6">
      <AssetTile symbol={d.underlying} icon={d.icon} size={52} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-center gap-3">
          <span className="truncate text-[19px] font-bold md:text-[22px]">{d.name}</span>
          <WatchStar
            symbol={d.symbol}
            watched={d.watchlisted}
            disabled={toggle.isPending}
            onToggle={() => toggle.mutate({ symbol: d.symbol, watched: d.watchlisted })}
          />
        </span>
        <span className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
          <Mono>{d.symbol}</Mono>· {d.asset_class === "stock" ? `${issuerLabel(d.issuer)} · ` : ""}
          {d.chain ? chainName(d.chain) : d.venue}
          {d.orderable ? <Badge tone="up">tradeable</Badge> : <Badge title={d.unavailable_reason ?? undefined}>view only</Badge>}
          {d.asset_class === "stock" && <OffHoursBadge />}
        </span>
        {toggle.error && <span className="text-xs text-down">{toggle.error.message}</span>}
      </div>
      <div className="flex w-full items-baseline gap-3 md:w-auto md:flex-col md:items-end md:gap-1">
        <Mono className="text-[30px] leading-none md:text-[34px]">{usd(livePriceOrNull(livePrice))}</Mono>
        <PriceChange ratio={liveChange} className="text-sm" />
      </div>
    </Card>
  );
}

function CandleCard({ symbol, window, onWindow }: { symbol: string; window: CandleWindow; onWindow: (w: CandleWindow) => void }) {
  const detail = useMarketDetail(symbol, window);
  const candles = detail.data?.candles;
  const points: SeriesPoint[] = useMemo(
    () =>
      (candles?.data ?? [])
        .map((c) => ({ t: Date.parse(c.t), open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close) }))
        .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.close))
        .sort((a, b) => a.t - b.t),
    [candles],
  );
  return (
    <Card className="flex min-w-0 flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 md:gap-4">
        <h2 className="m-0 text-lg font-bold">Price</h2>
        <Segmented label="Chart window" value={window} onChange={onWindow} options={WINDOWS.map((w) => ({ value: w, label: w }))} />
      </div>
      {detail.isFetching && points.length === 0 && !detail.error && <Spinner label="Loading candles" />}
      {detail.error && !candles && <ErrorState title="Couldn't load the chart" error={detail.error} onRetry={() => void detail.refetch()} retrying={detail.isFetching} />}
      {candles && (!candles.available || points.length === 0) ? (
        <p className="m-0 py-10 text-center text-sm text-muted">No candle data for this listing's price source.</p>
      ) : (
        points.length > 0 && <TimeSeriesChart points={points} candles={points.length <= 120} format={(v) => usd(v)} label={`${symbol} price, ${window}`} />
      )}
      {candles && <span className="text-xs text-faint">{candles.resolution} candles · True Markets market data</span>}
    </Card>
  );
}

function ListingsCard({ listings, current }: { listings: CatalogListing[]; current: string }) {
  const { best, spreadBps } = bestListing(listings);
  const others = listings.filter((l) => l !== best && spreadBps.get(l.id) !== null);
  const widest = others.length ? Math.max(...others.map((l) => Math.abs(spreadBps.get(l.id)!))) : null;
  return (
    <Card className="flex flex-col px-4 py-4 md:px-6 md:py-5">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="m-0 text-[17px] font-bold">Listings across issuers</h2>
        {best && widest !== null && <span className="text-xs text-muted">vs best · spread up to {formatBps(widest).replace(/^[+−]/, "")}</span>}
      </div>
      {listings.map((l) => {
        const isBest = l === best;
        const spread = spreadBps.get(l.id);
        return (
          <Link
            key={l.id}
            to={`/asset/${encodeURIComponent(l.symbol)}`}
            aria-current={l.symbol === current ? "page" : undefined}
            className={`grid grid-cols-[4.75rem_minmax(0,1fr)_auto_auto] items-center gap-3 border-b border-line py-2.5 text-sm text-text no-underline last:border-0 ${
              l.symbol === current ? "font-bold" : ""
            } ${isBest ? "-mx-2 border-l-2 border-l-up bg-up/5 px-2" : ""}`}
          >
            <Mono>{l.symbol}</Mono>
            <span className="truncate text-muted">
              {issuerLabel(l.issuer)} · {l.chain ? chainName(l.chain) : l.venue}
            </span>
            <span className="flex flex-col items-end">
              <Mono>{usd(livePriceOrNull(l.price))}</Mono>
              {best && !isBest && spread !== null && spread !== undefined && (
                <Mono className={`text-[11px] font-normal whitespace-nowrap ${spread > 0 ? "text-down" : spread < 0 ? "text-up" : "text-muted"}`}>
                  {formatBps(spread)}
                </Mono>
              )}
            </span>
            {isBest ? (
              <Badge tone="up" title="Cheapest listing you can order from this wallet">
                best price
              </Badge>
            ) : l.orderable ? (
              <Badge tone="up">tradeable</Badge>
            ) : (
              <Badge title={l.unavailable_reason ?? undefined}>view only</Badge>
            )}
          </Link>
        );
      })}
      {best && <span className="pt-2 text-xs text-faint">Best price = cheapest listing this wallet can order, at the live mid. Buy opens it when you have cash on its network, otherwise the cheapest listing where you do.</span>}
    </Card>
  );
}

function LadderCard({ underlying, horizon, symbol }: { underlying: string; horizon: StockHorizon; symbol?: string }) {
  const ladder = useStockLadder(underlying, horizon, symbol);
  const l = ladder.data;
  const d = l?.distribution;
  const color = l ? (l.source === "market" ? venueMeta(l.venue.replace(/-range$/, "")).color : SOURCE_META.model.color) : "#a3a3a3";
  const series: CurveSeries[] = d ? [{ venue: l!.venue, label: l!.source === "market" ? venueMeta(l!.venue.replace(/-range$/, "")).label : "Model", color, points: d.points }] : [];
  const domain = focusDomain(series);
  const spot = l?.spot?.mid ?? null;
  return (
    <Card className="flex flex-col gap-4 p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="m-0 text-lg font-bold">Chance {underlying} finishes above each price</h2>
          <span className="text-[13px] text-muted">
            {l ? `Resolves ${etStamp(l.resolution_at)}` : "Implied distribution"}
            {l?.index_scale && ` · scaled from ${l.index_scale.index} (×${l.index_scale.factor.toFixed(4)})`}
          </span>
        </div>
        {l && <SourceBadge source={l.source} venue={l.venue} />}
      </div>
      {ladder.error && (
        <Banner tone="error" title="No distribution for this horizon">
          {ladder.error.message}
        </Banner>
      )}
      {ladder.isPending && !ladder.error && <Spinner label="Fitting the distribution" />}
      {l?.model && (
        <span className="text-xs text-model">
          Model: σ {pct(l.model.sigma_annual)} annualized from {l.model.n_returns} returns ({l.model.history})
          {l.model.weak_estimate && " · weak estimate, few returns"}
        </span>
      )}
      {d && d.points.length > 0 && (
        <>
          <Legend items={series.map((s) => ({ label: s.label, color: s.color }))} />
          <SurvivalChart series={series} domain={domain} spot={spot} asset={underlying} height={300} />
          <BucketPanels series={[{ venue: l!.venue, label: series[0]!.label, color, buckets: d.buckets }]} domain={domain} asset={underlying} unit={bucketUnit(spot)} />
          <div className="grid grid-cols-4 gap-3 text-sm">
            {[0.1, 0.5, 0.9].map((q) => {
              const v = d.quantiles.find((x) => Math.abs(x.q - q) < 1e-9);
              return (
                <div key={q} className="flex flex-col gap-0.5">
                  <Label>{q === 0.5 ? "Median" : `${q * 100}th pct`}</Label>
                  <Mono>{v?.value != null ? price(v.value, underlying) : (v?.bound ?? "—")}</Mono>
                </div>
              );
            })}
            <div className="flex flex-col gap-0.5">
              <Label>P(above spot)</Label>
              <Mono>{pct(d.p_above_spot?.prob)}</Mono>
            </div>
          </div>
          {d.caveats.length > 0 && <span className="text-xs text-faint">{d.caveats.join(" ")}</span>}
        </>
      )}
    </Card>
  );
}

interface ContractPick {
  contract: StockContract;
  side: "yes" | "no";
}

function ContractsCard({ data, pick, onPick, noDisabled }: { data?: StockContracts; pick: ContractPick | null; onPick: (p: ContractPick) => void; noDisabled: boolean }) {
  const contracts = data?.contracts ?? [];
  return (
    <Card className="flex flex-col px-6 py-5">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="m-0 text-[17px] font-bold">Contracts</h2>
        {data && <SourceBadge source={data.source} venue={data.venue} />}
      </div>
      {data && <span className="mb-2 text-xs text-faint">Resolves {etStamp(data.resolution_at)} · YES pays if the price finishes above the strike</span>}
      <div className="grid grid-cols-[1fr_auto_auto] items-center gap-x-3 border-b border-edge py-2 text-xs tracking-[0.08em] text-muted">
        <span>STRIKE</span>
        <span className="w-[76px] text-center">YES</span>
        <span className="w-[76px] text-center">NO</span>
      </div>
      <div className="flex max-h-[440px] flex-col overflow-y-auto">
        {contracts.map((c) => {
          const nearSpot = data?.spot && Math.abs(c.strike - data.spot.mid) / data.spot.mid < 0.02;
          return (
            <div key={c.strike} className={`grid grid-cols-[1fr_auto_auto] items-center gap-x-3 border-b border-line py-2 ${nearSpot ? "bg-line/40" : ""}`}>
              <span className="flex flex-col">
                <Mono className="text-sm">&gt; {usd(c.strike)}</Mono>
                {c.yes_bid_cents !== null && c.yes_ask_cents !== null && (
                  <Mono className="text-[11px] text-faint">
                    bid {cents(c.yes_bid_cents)} · ask {cents(c.yes_ask_cents)}
                  </Mono>
                )}
              </span>
              {(["yes", "no"] as const).map((side) => {
                const active = pick?.contract.strike === c.strike && pick.side === side;
                const disabled = side === "no" && noDisabled;
                return (
                  <button
                    key={side}
                    type="button"
                    aria-pressed={active}
                    disabled={disabled}
                    title={disabled ? "NO sells the token, and this wallet doesn't hold any" : undefined}
                    onClick={() => onPick({ contract: c, side })}
                    className={`h-9 w-[76px] cursor-pointer rounded-lg border font-mono text-sm disabled:cursor-not-allowed disabled:opacity-30 ${
                      active
                        ? side === "yes"
                          ? "border-up bg-up text-ink"
                          : "border-down bg-down text-ink"
                        : side === "yes"
                          ? "border-up/40 bg-transparent text-up hover:bg-up/10"
                          : "border-down/40 bg-transparent text-down hover:bg-down/10"
                    }`}
                  >
                    {side.toUpperCase()} {cents(side === "yes" ? c.yes_cents : c.no_cents)}
                  </button>
                );
              })}
            </div>
          );
        })}
        {data && contracts.length === 0 && <p className="text-sm text-muted">No strikes for this horizon.</p>}
      </div>
    </Card>
  );
}

function Countdown({ expiresAt }: { expiresAt: string }) {
  const now = useNow(1000);
  return <>Confirmation valid {Math.max(0, Math.round((Date.parse(expiresAt) - now) / 1000))}s</>;
}

function TradeError({ err, onRetry }: { err: Error; onRetry: () => void }) {
  const code = err instanceof ApiError ? err.code : undefined;
  const hint: Record<string, ReactNode> = {
    country_restricted: "True Markets doesn't allow tokenised stock trades from this server's country. Nothing was traded.",
    market_unavailable: "No quote right now; stock tokens may not quote outside market hours. Try again later.",
    no_requires_holding: "A NO view sells the token, and the wallet doesn't hold enough of it. ContractPick YES, or buy the token first.",
  };
  return (
    <Banner tone="error" title={tradeErrorTitle(err) ?? (isPriceMoved(err) ? "Price moved" : undefined)}>
      {(code && hint[code]) || err.message} <TextButton onClick={onRetry}>{isPriceMoved(err) ? "Review again" : "Try again"}</TextButton>
    </Banner>
  );
}

function ViewTicket({
  listing,
  holding,
  data,
  pick,
  dryRun,
  maxOrderUsd,
}: {
  listing: CatalogListing;
  holding: BalanceItem | undefined;
  data: StockContracts;
  pick: ContractPick;
  dryRun: boolean;
  maxOrderUsd: number | undefined;
}) {
  const [stake, setStake] = useState("");
  const settled = useDebounced(stake, 400);
  const { contract, side } = pick;
  const view: TradeView = {
    underlying: data.underlying,
    strike: contract.strike,
    side,
    // P(above) for both sides; the engine prices a NO as 1 − prob when it resolves the view.
    prob: contract.prob,
    resolves_at: new Date(data.resolution_at).toISOString(),
    source: data.source,
  };
  const { quote, settlement, flow, executeError, canConfirm, confirm, reset, retry } = usePreparedFlow<"order_id", PreparedOrder, OrderDetail>({
    path: "/api/orders",
    idKey: "order_id",
    body: { asset_id: listing.id, amount: settled, view },
    ready: isPositiveDecimal(settled),
    terminal: ORDER_TERMINAL,
    success: "complete",
    refresh: true,
    executeBody: (prepared) => ({
      confirm_token: prepared.confirm.token,
      rationale: `${side.toUpperCase()} ${contractLabel(data.underlying, contract.strike, data.resolution_at)} at ${cents(viewProb(side, contract.prob), { fromProb: true })} (${data.source})`,
    }),
  });
  const q = quote.data?.quote;
  const priceCents = viewProb(side, contract.prob);
  const payout = isPositiveDecimal(settled) && priceCents > 0 ? Number(settled) / priceCents : null;
  const overCap = maxOrderUsd !== undefined && Number(stake) > maxOrderUsd;

  return (
    <Card className="flex flex-col gap-4 p-6">
      <div className="flex flex-col gap-1">
        <Label>Your view</Label>
        <span className={`text-[17px] font-bold ${side === "yes" ? "text-up" : "text-down"}`}>
          {side.toUpperCase()} · {contractLabel(data.underlying, contract.strike, data.resolution_at)}
        </span>
        <span className="text-[13px] text-muted">
          {cents(priceCents, { fromProb: true })} per contract · {side === "yes" ? `buys ${listing.symbol} with the stake` : `sells about the stake's worth of ${listing.symbol}`}
        </span>
      </div>
      <label className="flex flex-col items-center gap-1.5 pt-2">
        <Label>Stake</Label>
        <span className="flex items-baseline gap-2 font-mono text-[44px]">
          <span className="text-muted">$</span>
          <input
            value={stake}
            inputMode="decimal"
            placeholder="0"
            disabled={flow !== null}
            aria-label="Stake in US dollars"
            onChange={(e) => setStake(sanitizeDecimal(e.target.value))}
            className="w-[5ch] border-none bg-transparent text-center font-mono text-text outline-none placeholder:text-edge"
          />
        </span>
        {side === "no" && holding && <span className="text-xs text-muted">{tokenAmount(holding.available, listing.symbol)} available to sell</span>}
      </label>
      <div className="grid grid-cols-3 gap-2">
        {STAKE_CHIPS.map((chip) => (
          <button
            key={chip}
            type="button"
            disabled={flow !== null}
            onClick={() => setStake(chip)}
            className={`h-10 cursor-pointer rounded-xl border bg-ink text-sm text-text disabled:opacity-40 ${stake === chip ? "border-accent font-bold" : "border-edge"}`}
          >
            ${chip}
          </button>
        ))}
      </div>
      <div className="rounded-[14px] border border-edge bg-ink px-4 py-0.5">
        <DetailRow label="Trades" value={`${side === "yes" ? "Buy" : "Sell"} ${listing.symbol}`} />
        <DetailRow
          label={side === "yes" ? "You get (est.)" : "You receive (est.)"}
          value={q ? (side === "yes" ? tokenAmount(q.qty_out, listing.symbol) : `${usd(q.qty_out)} USDC`) : "—"}
        />
        <DetailRow label="Pays if right (contract terms)" value={payout === null ? "—" : usd(payout)} last />
        <p className="m-0 py-2.5 text-xs text-faint">
          {quote.isFetching ? "Getting a quote…" : quote.data ? "Quote refreshes every 10s" : "Enter a stake to see a live quote."}
          {quote.data?.confirm && (
            <span className="block">
              <Countdown expiresAt={quote.data.confirm.expires_at} />
            </span>
          )}
        </p>
      </div>
      {overCap && <span className="text-center text-xs text-amber">Over the {usd(maxOrderUsd)} per-order cap.</span>}
      {quote.data?.simulated && (
        <Banner title={quote.data.simulated.code === "country_restricted" ? "Simulated: stocks are restricted here" : "Simulated quote (dry run)"}>
          {quote.data.simulated.reason} Priced from {quote.data.simulated.source}. Nothing can be signed from it.
        </Banner>
      )}
      {quote.error && !executeError && <TradeError err={quote.error} onRetry={retry} />}
      {executeError && <TradeError err={executeError} onRetry={retry} />}
      {flow ? (
        <SettlementNotice
          state={flow}
          success={side === "yes" ? `Bought ${tokenAmount(settlement.data?.executed_qty ?? "0", listing.symbol)}.` : `Sold ${tokenAmount(settlement.data?.executed_qty ?? "0", listing.symbol)}.`}
          failure={settlement.data?.status === "canceled" ? "The order was canceled. Nothing moved." : settlement.data?.failure_reason}
          explorerUrl={settlement.data?.explorer_url}
          onDone={() => {
            reset();
            setStake("");
          }}
        />
      ) : (
        <Button className="h-[54px] rounded-2xl text-base" disabled={!canConfirm || stake !== settled || overCap} onClick={confirm}>
          Confirm {side.toUpperCase()}
          {dryRun ? " (simulated)" : ""}
        </Button>
      )}
      <span className="text-center text-xs text-faint">The view and its outcome land in your journal. Only your confirm click executes.</span>
    </Card>
  );
}

function StockSection({ detail }: { detail: MarketDetail }) {
  const [horizon, setHorizon] = useState<StockHorizon>("next");
  const [pick, setPick] = useState<ContractPick | null>(null);
  // An unpriced listing (e.g. Robinhood-chain) would 404 the engine, so let it pick the first priced one instead.
  const engineSymbol = detail.price ? detail.symbol : undefined;
  const contracts = useStockContracts(detail.underlying, horizon, engineSymbol);
  const portfolio = usePortfolio();
  const guard = useTradeGuard();
  const listing = detail.orderable ? detail : detail.listings.find((l) => l.orderable);
  const holding = listing
    ? portfolio.data?.balances.find((b) => b.asset_id === listing.id || (b.symbol.toUpperCase() === listing.symbol.toUpperCase() && b.chain === listing.chain))
    : undefined;
  const noDisabled = !holding || Number(holding.available) <= 0;
  const effectivePick = pick && pick.side === "no" && noDisabled ? null : pick;
  // A pick from another horizon's ladder no longer matches the contracts on screen.
  const livePick = effectivePick && contracts.data?.contracts.find((c) => c.strike === effectivePick.contract.strike) ? effectivePick : null;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Label>Horizon</Label>
        <Segmented
          label="Horizon"
          value={horizon}
          onChange={(h) => {
            setHorizon(h);
            setPick(null);
          }}
          options={HORIZONS}
        />
      </div>
      <LadderCard underlying={detail.underlying} horizon={horizon} symbol={engineSymbol} />
      {contracts.error && <Banner tone="error" title="No contracts for this horizon">{contracts.error.message}</Banner>}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[1.1fr_1fr] lg:gap-5">
        <ContractsCard data={contracts.data} pick={livePick} onPick={setPick} noDisabled={noDisabled} />
        {!listing ? (
          <Banner title="View only">
            None of the {detail.underlying} listings can be bought from this wallet
            {detail.unavailable_reason ? ` (${detail.unavailable_reason})` : ""}.
          </Banner>
        ) : livePick && contracts.data ? (
          <ViewTicket
            key={`${livePick.contract.strike}:${livePick.side}:${horizon}`}
            listing={listing}
            holding={holding}
            data={contracts.data}
            pick={livePick}
            dryRun={guard.data?.dry_run ?? true}
            maxOrderUsd={guard.data?.max_order_usd}
          />
        ) : (
          <Card className="flex flex-col gap-2 p-6 text-sm text-muted">
            <Label>View ticket</Label>
            <span>ContractPick YES or NO on a strike to place a view. It trades {listing.symbol}{listing.symbol !== detail.symbol ? " (the tradeable listing)" : ""}.</span>
            {noDisabled && <span className="text-xs text-faint">NO is off: it sells {listing.symbol}, and this wallet holds none. Shorts aren't possible.</span>}
            {guard.data?.dry_run && <span className="text-xs text-amber">Dry run is on: views are journaled but never signed or sent.</span>}
          </Card>
        )}
      </div>
    </>
  );
}

type DetailTab = "overview" | "predictions";

function tradeLink(l: CatalogListing, side: "buy" | "sell"): string {
  const params = new URLSearchParams({ asset: l.id, side, ...(l.asset_class === "stock" ? { symbol: l.symbol } : {}) });
  return `/trade?${params}`;
}

function PositionCard({ detail }: { detail: MarketDetail }) {
  const portfolio = usePortfolio();
  const quick = useQuickTrade();
  const guard = useTradeGuard();
  // Buy defaults to the best-priced orderable listing on a chain where there's free cash, else the best overall;
  // with no live prices it falls back to this page's listing.
  const choice = chooseBuyListing(detail.listings, useFreeCashByChain());
  const listing = choice.listing ?? (detail.orderable ? detail : undefined);
  const note = choice.listing ? buyChoiceNote(choice) : null;
  const held = (portfolio.data?.balances ?? []).filter(
    (b) => Number(b.total) > 0 && detail.listings.some((l) => b.asset_id === l.id || (b.symbol.toUpperCase() === l.symbol.toUpperCase() && b.chain === l.chain)),
  );
  const holdingOf = (l: CatalogListing) => held.find((b) => b.asset_id === l.id || (b.symbol.toUpperCase() === l.symbol.toUpperCase() && b.chain === l.chain));
  const own = listing ? holdingOf(listing) : undefined;
  // Sell what's actually held: the best listing if it's held, otherwise the first held orderable listing.
  const sellListing = own && Number(own.available) > 0 ? listing : detail.listings.find((l) => l.orderable && Number(holdingOf(l)?.available ?? 0) > 0);
  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex flex-col gap-1">
        <Label>Your position</Label>
        {portfolio.isLoading ? (
          <Spinner />
        ) : held.length === 0 ? (
          <Mono className="text-[22px]">None</Mono>
        ) : (
          held.map((b) => {
            const l = detail.listings.find((x) => x.id === b.asset_id || x.symbol.toUpperCase() === b.symbol.toUpperCase());
            const value = l?.price ? Number(b.total) * Number(l.price) : null;
            return (
              <span key={`${b.symbol}:${b.chain}`} className="flex items-baseline justify-between gap-3">
                <Mono className="text-[20px]">{tokenAmount(b.total, b.symbol)}</Mono>
                <Mono className="text-sm text-muted">{usd(value)}</Mono>
              </span>
            );
          })
        )}
      </div>
      {listing ? (
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-2 gap-2.5">
            <Button className="h-10 border-up bg-up text-ink hover:bg-up/90" onClick={() => quick.open({ symbol: listing.symbol, assetId: listing.id, side: "buy" })}>
              Buy
            </Button>
            <Button
              variant="secondary"
              className="h-10 border-down/60 text-down hover:bg-down hover:text-ink"
              disabled={!sellListing}
              title={sellListing ? `Sell ${sellListing.symbol}` : `You don't hold any ${detail.underlying}`}
              onClick={() => sellListing && quick.open({ symbol: sellListing.symbol, assetId: sellListing.id, side: "sell" })}
            >
              Sell
            </Button>
          </div>
          <Link to={tradeLink(listing, "buy")} className="text-xs text-muted">
            Advanced order ticket →
          </Link>
        </div>
      ) : (
        <span className="text-sm text-muted">{detail.unavailable_reason ?? "None of these listings can be traded from this wallet."}</span>
      )}
      {note && (detail.listings.length > 1 || !choice.funded) && (
        <span className={`text-xs ${choice.funded ? "text-faint" : "text-amber"}`}>
          {note}
          {!choice.funded && choice.cashChains.length > 0 && (
            <>
              {" "}
              <Link to="/send">Move cash</Link>
            </>
          )}
        </span>
      )}
      {listing?.asset_class === "stock" && (
        <span className="text-xs text-faint">Market orders only.{guard.data?.dry_run ? " Dry run is on, so stock orders are simulated." : ""}</span>
      )}
    </Card>
  );
}

export function AssetDetail() {
  const { symbol = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const tab: DetailTab = params.get("tab") === "predictions" ? "predictions" : "overview";
  const [chartWindow, setChartWindow] = useState<CandleWindow>("30d");
  const detail = useMarketDetail(symbol, "30d");
  const { prices } = useLivePrices(symbol ? [symbol] : []);
  const d = detail.data;
  const tick = prices[symbol.toUpperCase()];
  const evidence = d ? EVIDENCE_ASSET[d.symbol.toUpperCase()] : undefined;
  const setTab = (t: DetailTab) => setParams(t === "overview" ? {} : { tab: t }, { replace: true });

  return (
    <Page title={d?.underlying ?? symbol.toUpperCase()} subtitle={d?.asset_class === "stock" ? `Tokenised stock · ${d.name}` : (d?.name ?? "Crypto token")}>
      <Link to={`/markets${d?.asset_class === "crypto" ? "?tab=crypto" : ""}`} className="-mt-4 text-sm">
        ← All markets
      </Link>
      {detail.error && (
        <Banner tone="error" title={detail.error instanceof ApiError && detail.error.status === 404 ? "Not listed" : "Couldn't load this market"}>
          {detail.error.message}
        </Banner>
      )}
      {detail.isPending && <Spinner />}
      {d && (
        <>
          <PriceHeader d={d} livePrice={tick?.price ?? d.price ?? null} liveChange={toRatio(tick?.change_24h ?? d.change_24h ?? null)} />
          <Segmented
            label="Asset view"
            value={tab}
            onChange={setTab}
            options={[
              { value: "overview", label: "Overview" },
              { value: "predictions", label: "Predictions" },
            ]}
          />
          {tab === "overview" ? (
            <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:gap-5">
              <CandleCard symbol={d.symbol} window={chartWindow} onWindow={setChartWindow} />
              <div className="flex flex-col gap-4">
                {d.asset_class === "stock" ? (
                  <OddsStrip underlying={d.underlying} symbol={d.symbol} />
                ) : (
                  evidence && (
                    <button
                      type="button"
                      onClick={() => setTab("predictions")}
                      className="cursor-pointer border-none bg-transparent p-0 text-left text-[13px] text-muted underline hover:text-text"
                    >
                      See what prediction markets imply for {d.underlying} →
                    </button>
                  )
                )}
                <PositionCard detail={d} />
                <ListingsCard listings={d.listings} current={d.symbol} />
              </div>
            </div>
          ) : d.asset_class === "stock" ? (
            <StockSection detail={d} />
          ) : (
            <Card className="flex flex-col items-start gap-3 p-6 text-sm text-muted">
              {evidence ? (
                <>
                  <span>{evidence} implied distributions from Polymarket and Kalshi live in Predictions.</span>
                  <ButtonLink to="/predictions" variant="secondary">
                    Open {evidence} distributions
                  </ButtonLink>
                </>
              ) : (
                <span>No prediction-market pricing for {d.symbol}.</span>
              )}
            </Card>
          )}
        </>
      )}
    </Page>
  );
}
