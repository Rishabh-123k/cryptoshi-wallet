import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { TradeButtons, useRowTradeKeys } from "../components/QuickTrade.tsx";
import { useAssets, useJars, useMe, usePortfolio, usePortfolioHistory, useTransactions, useWatchlist } from "../api.ts";
import { MarketPulse } from "../components/MarketPulse.tsx";
import { holdingPulse, pulsePick } from "../pulse.ts";
import { TimeSeriesChart } from "../components/charts.tsx";
import { Segmented } from "../components/controls.tsx";
import type { HistoryWindow } from "../types.ts";
import { Page } from "../components/AppShell.tsx";
import { ProgressBar, AssetTile, Banner, ButtonLink, Card, GridHorizon, Label, Mono, PriceChange, Spinner, TxAmount, TxGlyph } from "../components/ui.tsx";
import { chainName, describeTransaction, holdings, jarProgress, type Holding, percent, relativeTime, signedUsd, tokenAmount, toRatio, usd } from "../format.ts";

function greeting(hour = new Date().getHours()): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

const HISTORY_WINDOWS: HistoryWindow[] = ["24h", "7d", "30d", "90d"];

function PnlCard() {
  const [window, setWindow] = useState<HistoryWindow>("7d");
  const history = usePortfolioHistory(window);
  const h = history.data;
  const points = useMemo(
    () => (h?.points ?? []).map((p) => ({ t: Date.parse(p.t), close: Number(p.value_usd) })).filter((p) => Number.isFinite(p.t) && Number.isFinite(p.close)),
    [h],
  );
  const change = h ? Number(h.change_usd) : 0;
  return (
    <Card className="flex flex-col gap-3 px-4 py-[18px] md:px-[26px] md:py-[22px]">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="m-0 text-[17px] font-bold">Profit and loss</h2>
          {h && (
            <Mono className={`text-sm ${change < 0 ? "text-down" : change > 0 ? "text-up" : "text-muted"}`}>
              {signedUsd(h.change_usd)} ({percent(h.change_pct === null ? null : Number(h.change_pct))}) over {window}
            </Mono>
          )}
        </div>
        <Segmented label="P&L window" value={window} onChange={setWindow} options={HISTORY_WINDOWS.map((w) => ({ value: w, label: w }))} />
      </div>
      {history.error && <Banner tone="error">{history.error.message}</Banner>}
      {history.isPending && <Spinner />}
      {points.length > 1 ? (
        <TimeSeriesChart points={points} height={220} format={(v) => usd(v)} label={`Portfolio value, ${window}`} />
      ) : (
        h && <p className="m-0 py-8 text-center text-sm text-muted">Not enough price history to chart yet.</p>
      )}
      <span className="text-xs text-faint">
        Today's holdings revalued along each asset's price history (stables at $1). Trades and deposits aren't replayed.
        {h && h.unpriced.length > 0 && ` Unpriced: ${h.unpriced.join(", ")}.`}
      </span>
    </Card>
  );
}

function JarsStrip() {
  const jars = useJars();
  const list = jars.data?.jars ?? [];
  if (jars.isError) return null;
  return (
    <Card className="flex flex-col gap-3 px-4 py-[18px] md:px-[26px]">
      <div className="flex items-baseline justify-between">
        <h2 className="m-0 text-[17px] font-bold">Jars</h2>
        <Link to="/jars" className="text-sm">
          {list.length ? "View all" : "Create a jar"}
        </Link>
      </div>
      {list.length === 0 ? (
        <span className="text-sm text-muted">Set cash aside for a goal. It stays in your wallet, out of your trading cash.</span>
      ) : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {list.slice(0, 4).map((j) => {
            const p = jarProgress(j.allocated_usd, j.target_usd);
            return (
              <Link key={j.id} to="/jars" className="flex flex-col gap-2 border border-edge bg-raised p-3 text-text no-underline hover:bg-hover">
                <span className="flex items-center gap-2 text-sm font-bold">
                  <span aria-hidden>{j.emoji || "🫙"}</span>
                  <span className="truncate">{j.name}</span>
                </span>
                <Mono className="text-[15px]">
                  {usd(j.allocated_usd)}
                  {j.target_usd && <span className="text-xs text-muted"> / {usd(j.target_usd)}</span>}
                </Mono>
                {p !== null && <ProgressBar value={p} color={j.color} />}
              </Link>
            );
          })}
        </div>
      )}
    </Card>
  );
}

// Phones: asset (with balance) · value and 24h stacked · trade. lg and up: the full six-column table.
const HOLDING_GRID = "grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 lg:grid-cols-[2.2fr_1.3fr_1fr_1fr_0.8fr_1.3fr] lg:gap-2";

function HoldingRow({ h, assetId }: { h: Holding; assetId?: string }) {
  const navigate = useNavigate();
  const held = Number(h.available) > 0;
  const tradeKeys = useRowTradeKeys(h.cash ? null : { symbol: h.symbol, assetId }, held);
  const go = () => !h.cash && navigate(`/asset/${encodeURIComponent(h.symbol)}`);
  return (
    <div
      tabIndex={h.cash ? undefined : 0}
      role={h.cash ? undefined : "link"}
      aria-label={h.cash ? undefined : `${h.name}: B to buy${held ? ", S to sell" : ""}, Enter to open`}
      onClick={go}
      onKeyDown={(e) => {
        if (e.key === "Enter") go();
        else tradeKeys(e);
      }}
      className={`${HOLDING_GRID} border-b border-line py-3.5 ${h.cash ? "" : "cursor-pointer hover:bg-hover focus-visible:bg-hover"}`}
    >
      <div className="flex min-w-0 items-center gap-3">
        <AssetTile symbol={h.symbol} icon={h.icon} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-[15px] font-bold">{h.cash ? `Cash (${h.symbol})` : h.name}</span>
          <span className="truncate text-xs text-muted">{chainName(h.chain)}</span>
          <Mono className="truncate text-xs text-muted lg:hidden">{tokenAmount(h.total, h.symbol)}</Mono>
        </span>
      </div>
      <Mono className="hidden text-right text-sm lg:block">{tokenAmount(h.total, h.symbol)}</Mono>
      <Mono className="hidden text-right text-sm text-muted lg:block">{usd(h.price)}</Mono>
      <span className="flex flex-col items-end gap-0.5 lg:contents">
        <Mono className="text-right text-sm">{usd(h.value)}</Mono>
        <PriceChange ratio={h.change} className="text-right text-xs lg:text-sm" />
      </span>
      <span className="flex justify-end">{!h.cash && <TradeButtons symbol={h.symbol} assetId={assetId} held={held} />}</span>
    </div>
  );
}

export function Home() {
  const me = useMe();
  const ready = me.data?.ready ?? false;
  const portfolio = usePortfolio();
  const assets = useAssets();
  const transactions = useTransactions();

  const unpriced = portfolio.data?.priced === false;
  const priced = portfolio.data?.priced === false ? undefined : portfolio.data;
  const rows = holdings(portfolio.data, assets.data)
    .filter((h) => h.cash || Number(h.total) > 0)
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  const unpricedTotal = rows.reduce((sum, h) => sum + (h.value ?? 0), 0);
  const total = priced ? Number(priced.total_usd) : unpriced ? unpricedTotal : null;
  const jars = useJars();
  const cashValue = rows.filter((r) => r.cash || r.stable).reduce((sum, r) => sum + (r.value ?? Number(r.total)), 0);
  const inJars = jars.data ? Number(jars.data.allocated_usd) : 0;
  const freeCash = jars.data ? Number(jars.data.available_usd) : cashValue;
  const invested = total === null ? null : Math.max(0, total - cashValue);
  // The watchlist is only fetched when no holding can be priced, so a funded wallet's home makes no extra call.
  const needWatch = ready && portfolio.isSuccess && holdingPulse(rows, 1).length === 0;
  const watchlist = useWatchlist(needWatch);
  const pulse = pulsePick(rows, needWatch ? watchlist.data : undefined);

  return (
    <Page title={greeting()} subtitle="Here is where your money stands.">
      {!ready && (
        <Banner title="Your wallet is still being set up">
          Sign in again to retry.{me.data?.warning && ` (${me.data.warning})`}
        </Banner>
      )}
      {unpriced && <Banner>Portfolio pricing unavailable; showing live market prices.</Banner>}
      {portfolio.error && <Banner tone="error">{portfolio.error.message}</Banner>}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[2fr_1fr] lg:gap-5">
        <Card className="flex flex-col overflow-hidden">
          <div className="relative flex h-[160px] flex-col gap-2 p-5 md:h-[190px] md:p-7">
          <GridHorizon />
          <span className="relative">
            <Label>Total balance</Label>
          </span>
          <Mono className="relative text-[40px] leading-tight md:text-[52px]">{total === null ? "—" : usd(total)}</Mono>
          {priced && (
            <Mono className={`relative text-[15px] ${Number(priced.change_24h_usd) < 0 ? "text-down" : "text-up"}`}>
              {signedUsd(priced.change_24h_usd)} ({percent(toRatio(priced.change_24h_pct, 100))}) today
            </Mono>
          )}
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-edge px-5 py-3 text-[13px] text-muted md:px-7">
            <span>
              Invested <Mono className="text-text">{usd(invested)}</Mono>
            </span>
            <span>
              Cash available <Mono className="text-text">{usd(freeCash)}</Mono>
            </span>
            <span>
              In jars{" "}
              <Link to="/jars" className="font-mono">
                {usd(inJars)}
              </Link>
            </span>
          </div>
        </Card>
        <Card className="grid grid-cols-2 content-center gap-2.5 p-4 md:p-[22px]">
          <ButtonLink to="/trade">Buy</ButtonLink>
          <ButtonLink to="/trade?side=sell" variant="secondary">
            Sell
          </ButtonLink>
          <ButtonLink to="/add-funds" variant="secondary">
            Add funds
          </ButtonLink>
          <ButtonLink to="/send" variant="secondary">
            Send
          </ButtonLink>
        </Card>
      </div>

      {ready && <JarsStrip />}
      {ready && <PnlCard />}

      <div className="grid grid-cols-[minmax(0,1fr)] flex-1 items-start gap-4 lg:grid-cols-[2fr_1fr] lg:items-stretch lg:gap-5">
        <Card className="flex flex-col px-4 py-[18px] md:px-[26px] md:py-[22px]">
          <h2 className="m-0 mb-2 text-[17px] font-bold">Holdings</h2>
          <div className={`${HOLDING_GRID} hidden border-b border-edge py-2.5 text-xs tracking-[0.08em] text-muted lg:grid`}>
            <span>ASSET</span>
            <span className="text-right">BALANCE</span>
            <span className="text-right">PRICE</span>
            <span className="text-right">VALUE</span>
            <span className="text-right">24H</span>
            <span className="text-right">TRADE</span>
          </div>
          {portfolio.isLoading && (
            <div className="py-6">
              <Spinner />
            </div>
          )}
          {rows.map((h) => (
            <HoldingRow key={`${h.symbol}:${h.chain}`} h={h} assetId={assets.data?.find((a) => a.symbol === h.symbol && a.chain === h.chain)?.asset_id} />
          ))}
          {ready && !portfolio.isLoading && rows.length === 0 && (
            <p className="text-sm text-muted">
              Nothing here yet. <Link to="/add-funds">Add funds</Link> to get started.
            </p>
          )}
        </Card>

        <Card className="flex flex-col px-4 py-[18px] md:px-[26px] md:py-[22px]">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 className="m-0 text-[17px] font-bold">Recent activity</h2>
            <Link to="/activity" className="text-sm">
              View all
            </Link>
          </div>
          {transactions.data?.data.slice(0, 3).map((tx) => {
            const view = describeTransaction(tx, assets.data);
            return (
              <div key={tx.id} className="flex items-center gap-3 border-b border-line py-3">
                <TxGlyph glyph={view.glyph} color={view.glyphColor} />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm font-bold">{view.title}</span>
                  <span className="text-xs text-muted">{relativeTime(tx.created_at)}</span>
                </div>
                <TxAmount amount={view.amount} value={view.value} />
              </div>
            );
          })}
          {transactions.data?.data.length === 0 && <p className="text-sm text-muted">No activity yet.</p>}
        </Card>
      </div>

      {/* Mounted only with something to quote, so its on-screen check starts with the card in the DOM. */}
      {ready && portfolio.isSuccess && pulse.items.length > 0 && <MarketPulse pick={pulse} />}
    </Page>
  );
}
