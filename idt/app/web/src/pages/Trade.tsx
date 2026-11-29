import { CrowdVsMarket, SentimentChip } from "../components/sentiment.tsx";
import { ChevronDown, ChevronUp, ExternalLink } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import {
  tradeErrorTitle,
  useAssets,
  useCancelOrder,
  useExecuteCancel,
  useMarketDetail,
  useOpenOrders,
  usePortfolio,
  useStocks,
} from "../api.ts";
import { Page } from "../components/AppShell.tsx";
import {
  AssetTile,
  Banner,
  Button,
  Card,
  Label,
  Mono,
  DetailRow,
  PriceChange,
  SettlementNotice,
  ErrorState,
  Spinner,
  Stat,
} from "../components/ui.tsx";
import { chainName, issuerLabel, fractionOf, holdings, relativeTime, sanitizeDecimal, tokenAmount, toRatio, usd, type Holding } from "../format.ts";
import { useDebounced, useNow } from "../hooks.ts";
import { snapshotAttachment, useOrderTicket, type Side } from "../orderTicket.ts";
import { OrderError } from "../components/QuickTrade.tsx";
import { JarDipWarning, useFreeCash } from "../components/JarDip.tsx";
import { OddsBlock, oddsKeyFor, type OddsKey } from "../components/Odds.tsx";
import type { AssetRow, CancelResult, CatalogListing, OpenOrder } from "../types.ts";
import {
  EVIDENCE_ASSET,
  etDate,
  etDateLabel,
  etStamp,
  etTime,
  pct,
  price,
  useEvidence,
  useTradeGuard,
  venueMeta,
  type Evidence,
  type IdtAsset,
} from "../idt.ts";


const BUY_CHIPS = ["10", "25", "50"];
const SELL_CHIPS = [25, 50, 75];

/** A catalog stock listing in the shape the ticket trades. */
export function stockRow(l: CatalogListing): AssetRow {
  return {
    asset_id: l.id,
    symbol: l.symbol,
    name: l.name,
    chain: l.chain,
    icon: l.icon,
    price: l.price ?? null,
    change_24h: l.change_24h ?? null,
    as_of: l.as_of ?? null,
    cash: false,
  };
}

function TokenButton({ token, active, onClick, detail }: { token: AssetRow; active: boolean; onClick: () => void; detail?: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`flex cursor-pointer items-center gap-3 rounded-[14px] border p-3 text-left text-text ${
        active ? "border-accent bg-line" : "border-transparent bg-transparent hover:bg-hover"
      }`}
    >
      <AssetTile symbol={token.symbol} icon={token.icon} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[15px] font-bold">{token.name}</span>
        <span className="text-[13px] text-muted">
          {token.symbol} · {detail ?? chainName(token.chain)}
        </span>
      </span>
      <span className="flex flex-col items-end gap-0.5">
        <Mono className="text-sm">{usd(token.price)}</Mono>
        <PriceChange ratio={toRatio(token.change_24h)} className="text-xs" />
      </span>
    </button>
  );
}

function StockResults({ q, selected, onPick }: { q: string; selected?: string; onPick: (l: CatalogListing) => void }) {
  const stocks = useStocks({ q, orderable: true, page_size: 8 });
  // One row per tradeable listing, so AAPLX and AAPLON can both be picked.
  const listings = (stocks.data?.data ?? []).flatMap((g) => g.listings.filter((l) => l.orderable));
  return (
    <>
      {stocks.isPending && <Spinner label="Searching stocks" />}
      {stocks.error && <span className="text-xs text-down">{stocks.error.message}</span>}
      {listings.map((l) => (
        <TokenButton
          key={l.id}
          token={stockRow(l)}
          active={l.id === selected}
          onClick={() => onPick(l)}
          detail={`${issuerLabel(l.issuer)} · ${chainName(l.chain)}`}
        />
      ))}
      {stocks.data && listings.length === 0 && <span className="mx-1.5 text-sm text-muted">No tradeable stock matches “{q}”.</span>}
    </>
  );
}

function TokenList({
  tokens,
  stock,
  selected,
  onSelect,
  onPickStock,
}: {
  tokens: AssetRow[];
  stock?: AssetRow;
  selected?: string;
  onSelect: (assetId: string) => void;
  onPickStock: (l: CatalogListing) => void;
}) {
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim(), 300);
  return (
    <Card className="flex max-h-[720px] flex-col gap-1.5 overflow-y-auto p-[18px]">
      <input
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search stocks, e.g. AAPL"
        aria-label="Search tokenised stocks"
        className="mb-2 h-10 border border-edge bg-raised px-3 font-mono text-[13px] text-text outline-none focus:border-muted"
      />
      {q ? (
        <StockResults q={q} selected={selected} onPick={(l) => { onPickStock(l); setSearch(""); }} />
      ) : (
        <>
          {stock && (
            <>
              <h2 className="m-0 mb-1 ml-1.5 text-[13px] font-bold text-muted">Stock</h2>
              <TokenButton token={stock} active={stock.asset_id === selected} onClick={() => onSelect(stock.asset_id)} />
            </>
          )}
          <h2 className="m-0 mt-1 mb-1 ml-1.5 text-[13px] font-bold text-muted">Crypto</h2>
          {tokens.map((token) => (
            <TokenButton key={token.asset_id} token={token} active={token.asset_id === selected} onClick={() => onSelect(token.asset_id)} />
          ))}
        </>
      )}
      <p className="mx-1.5 mt-2 mb-0 text-[13px] text-faint">
        Crypto and tokenised stocks on Solana and Base. Your cash is held as USDC on each network. Stocks take market orders only.
      </p>
    </Card>
  );
}

function quoteHint(fetching: boolean, failed: boolean): string {
  if (fetching) return "Getting a quote…";
  if (failed) return "No quote available.";
  return "Enter an amount to see a live quote.";
}

function QuoteAge({ preparedAt }: { preparedAt: string }) {
  const now = useNow(1000);
  return <>Updated {Math.max(0, Math.round((now - Date.parse(preparedAt)) / 1000))}s ago · refreshes every 10s</>;
}

interface Selection {
  // Evidence is optional: the snapshot is attached only while the panel is open.
  attach: boolean;
  ladderKey: string | null;
  postIds: string[];
  rationale: string;
}

const EMPTY_SELECTION: Selection = { attach: false, ladderKey: null, postIds: [], rationale: "" };

function ladderKey(l: { venue: string; resolution_at: string }): string {
  return `${l.venue}|${l.resolution_at}`;
}

function ConfirmCountdown({ expiresAt, version }: { expiresAt: string; version: string | null }) {
  const now = useNow(1000);
  const left = Math.max(0, Math.round((Date.parse(expiresAt) - now) / 1000));
  return (
    <>
      Confirmation valid {left}s
      {version && (
        <>
          {" "}
          · bound to snapshot run <span className="font-mono">{version.slice(0, 8)}</span>
        </>
      )}
    </>
  );
}

function EvidencePanel({
  asset,
  evidence,
  selection,
  onChange,
  loading,
  failed = false,
}: {
  asset: IdtAsset;
  evidence?: Evidence;
  selection: Selection;
  onChange: (next: Selection) => void;
  loading: boolean;
  failed?: boolean;
}) {
  const ev = evidence?.event;
  const age = evidence?.age_seconds;
  const stale = age !== null && age !== undefined && age > (evidence?.fresh_for_seconds ?? 360);
  const set = (patch: Partial<Selection>) => onChange({ ...selection, ...patch });

  if (!selection.attach) {
    return (
      <Card className="flex flex-col gap-2 p-[22px]">
        <button
          type="button"
          aria-expanded={false}
          onClick={() => set({ attach: true })}
          className="flex cursor-pointer items-center justify-between gap-3 border-none bg-transparent p-0 text-left text-text"
        >
          <span className="flex flex-col gap-1">
            <span className="text-[17px] font-bold">Attach a prediction-market snapshot</span>
            <span className="text-xs text-faint">Optional. Journal this {asset} trade against a ladder and the posts behind its latest shift.</span>
          </span>
          <ChevronDown aria-hidden className="size-5 shrink-0 text-muted" />
        </button>
      </Card>
    );
  }

  return (
    <Card className="flex flex-col gap-5 p-[22px]">
      <div className="flex flex-col gap-1">
        <button
          type="button"
          aria-expanded
          onClick={() => set({ attach: false })}
          className="flex cursor-pointer items-center justify-between gap-3 border-none bg-transparent p-0 text-left text-text"
        >
          <span className="text-[17px] font-bold">Attach a prediction-market snapshot</span>
          <span className="flex items-center gap-1 text-xs text-muted">
            Don't attach <ChevronUp aria-hidden className="size-4" />
          </span>
        </button>
        <span className="text-xs text-faint">
          {evidence?.taken_at ? (
            <>
              Snapshot {etStamp(evidence.taken_at)} · run <span className="font-mono">{evidence.version?.slice(0, 8)}</span>
              {stale && <span className="text-amber"> · stale</span>}
            </>
          ) : (
            "No stored snapshot yet"
          )}
          {evidence?.refreshing && " · taking a fresh snapshot…"}
        </span>
      </div>

      {loading && !evidence && !failed && <Spinner label="Loading evidence" />}
      {failed && !evidence && (
        <span className="text-sm text-muted">
          No snapshot to attach: the snapshot store is unreachable. Your trade still goes through, journaled without one.
        </span>
      )}

      {evidence && (
        <div className="flex flex-col gap-2">
          <Label>1 · The ladder your trade is about</Label>
          <div role="radiogroup" aria-label="Thesis ladder" className="flex max-h-[260px] flex-col gap-1.5 overflow-y-auto">
            {evidence.ladders.map((l) => {
              const key = ladderKey(l);
              const active = key === selection.ladderKey;
              const v = venueMeta(l.venue);
              return (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => set({ ladderKey: key })}
                  className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left text-[13px] ${
                    active ? "border-muted bg-line text-text" : "border-edge bg-transparent text-muted hover:text-text"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span className="size-2 rounded-full" style={{ background: v.color }} />
                    {v.label} · {etDateLabel(etDate(l.resolution_at))} {etTime(l.resolution_at)}
                  </span>
                  <span className="font-mono text-xs">
                    P(&gt;{price(l.p_above_spot?.level, asset)}) {pct(l.p_above_spot?.prob)} · med {price(l.median, asset)}
                  </span>
                </button>
              );
            })}
            {evidence.ladders.length === 0 && <span className="text-sm text-muted">No ladders in the latest snapshot.</span>}
          </div>
        </div>
      )}

      {evidence && (
        <div className="flex flex-col gap-2">
          <Label>2 · Posts behind the latest shift (cite the ones you relied on)</Label>
          {ev ? (
            <>
              <div className="rounded-xl border border-line px-3 py-2.5 text-[13px]">
                <span className="text-text">
                  {venueMeta(ev.venue).label} · {etDateLabel(etDate(ev.resolution_at))} ladder
                </span>
                <span className="block text-muted">
                  {etStamp(ev.window_start)} → {etStamp(ev.window_end)} · P(&gt;{price(ev.level, asset)}) {pct(ev.p_before)} → {pct(ev.p_after)}
                </span>
                {ev.source === "backfill" && <span className="block text-xs text-amber">reconstructed from price history</span>}
              </div>
              {ev.sentiment && ev.sentiment.overall.scored > 0 && <CrowdVsMarket s={ev.sentiment} title="Crowd vs market in this window" />}
              {ev.posts.map((p) => {
                const checked = selection.postIds.includes(p.post_id);
                return (
                  <label key={p.post_id} className="flex cursor-pointer gap-3 rounded-xl border border-line px-3 py-2.5 text-[13px]">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        set({ postIds: checked ? selection.postIds.filter((x) => x !== p.post_id) : [...selection.postIds, p.post_id] })
                      }
                      className="mt-0.5 accent-[#f5f5f5]"
                    />
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="flex items-center gap-2 text-text">
                        @{p.author ?? "unknown"}
                        <SentimentChip label={p.sentiment} />
                        <span className="text-xs text-faint">{etStamp(p.posted_at)}</span>
                        <a href={p.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="flex items-center text-xs">
                          X <ExternalLink aria-hidden className="ml-0.5 size-3" />
                        </a>
                      </span>
                      <span className="line-clamp-3 text-muted">“{p.text}”</span>
                    </span>
                  </label>
                );
              })}
            </>
          ) : (
            <span className="text-sm text-muted">No shift in the last 24 hours, so there are no posts to cite.</span>
          )}
        </div>
      )}

      {evidence && (
        <div className="flex flex-col gap-2">
          <Label>3 · Your rationale (optional, saved to the journal)</Label>
          <textarea
            value={selection.rationale}
            maxLength={1000}
            rows={3}
            onChange={(e) => set({ rationale: e.target.value })}
            placeholder="e.g. Markets price 51% above spot for Oct 30 after the liquidation flush; I think that's too low."
            className="resize-none rounded-xl border border-edge bg-ink px-3 py-2.5 text-sm text-text outline-none focus:border-muted"
          />
          <span className="text-xs text-faint">cryptoshi never suggests or places trades on its own. Only your confirm click executes.</span>
        </div>
      )}
    </Card>
  );
}

function Ticket({
  token,
  side,
  onSide,
  position,
  cash,
  evidence,
  selection,
  dryRun,
  canAttach,
  oddsKey,
  oddsName,
}: {
  token: AssetRow;
  side: Side;
  onSide: (side: Side) => void;
  position?: Holding;
  cash?: Holding;
  evidence?: Evidence;
  selection: Selection;
  dryRun: boolean;
  // BTC/ETH tokens may attach ladder evidence (optional); any token executes with just the confirm token.
  canAttach: boolean;
  // Which engine ladder prices this token's odds (BTC/ETH, or a stock's underlying); null shows none.
  oddsKey: OddsKey | null;
  oddsName: string;
}) {
  const snapshot = evidence?.ladders.find((l) => ladderKey(l) === selection.ladderKey);
  const pick = {
    attach: canAttach && selection.attach,
    snapshotId: snapshot?.snapshot_id,
    shownVersion: evidence?.version,
    eventId: evidence?.event?.event_id ?? null,
    postIds: selection.postIds.filter((id) => evidence?.event?.posts.some((p) => p.post_id === id)),
    rationale: selection.rationale,
  };
  const { quote, settlement, flow, executeError, canSubmit, confirm, retry, amount, setAmount, settled, q, priceEach, done } = useOrderTicket({
    assetId: token.asset_id,
    side,
    rationale: selection.rationale,
    evidence: pick.attach ? (prepared) => snapshotAttachment(prepared, pick).evidence : undefined,
  });
  const confirmInfo = quote.data?.confirm;
  // Never blocks Confirm: an attachment that can't bind is dropped and the note says so.
  const attachment = snapshotAttachment(quote.data, pick);
  const status = settlement.data?.status;

  const buy = side === "buy";
  const chainCash = cash ? Number(cash.available) : null;
  const { free: freeCash, inJars } = useFreeCash(chainCash);
  // A buy's "available" is free cash: USDC on this chain minus what's set aside in jars.
  const available = buy ? (freeCash === null ? cash?.available : freeCash.toFixed(2)) : position?.available;
  const decimals = buy ? 2 : (position?.decimals ?? 6);

  return (
    <Card className="flex min-w-0 flex-col gap-[18px] p-4 md:p-6">
      <div className="grid grid-cols-2 gap-1.5 rounded-[14px] border border-edge bg-ink p-1">
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={side === s}
            disabled={flow !== null}
            onClick={() => onSide(s)}
            className={`h-[42px] cursor-pointer rounded-[10px] border-none text-[15px] font-bold capitalize ${
              side === s ? "bg-accent text-ink" : "bg-transparent text-muted hover:text-text"
            }`}
          >
            {s} {token.symbol}
          </button>
        ))}
      </div>

      <label className="flex flex-col items-center gap-1.5 pt-3.5 pb-1">
        <Label>{buy ? "You pay" : "You sell"}</Label>
        <span className="flex items-baseline gap-2 font-mono text-[44px] md:text-[56px]">
          {buy && <span className="text-muted">$</span>}
          <input
            value={amount}
            inputMode="decimal"
            placeholder="0"
            disabled={flow !== null}
            aria-label={buy ? "Amount in US dollars" : `Amount of ${token.symbol}`}
            onChange={(e) => setAmount(sanitizeDecimal(e.target.value))}
            className="w-[5.5ch] border-none bg-transparent text-center font-mono text-text outline-none placeholder:text-edge"
          />
          {!buy && <span className="text-2xl text-muted">{token.symbol}</span>}
        </span>
        <span className="text-sm text-muted">
          {available === undefined
            ? "—"
            : buy
              ? `${usd(available)} cash available${inJars > 0 ? ` · excludes ${usd(inJars)} in jars` : ""}`
              : `${tokenAmount(available, token.symbol)} available`}
        </span>
      </label>

      <div className="grid grid-cols-4 gap-2">
        {buy
          ? BUY_CHIPS.map((chip) => (
              <Chip key={chip} active={amount === chip} disabled={flow !== null} onClick={() => setAmount(chip)}>
                ${chip}
              </Chip>
            ))
          : SELL_CHIPS.map((pct) => {
              const value = available ? fractionOf(available, pct, decimals) : "";
              return (
                <Chip key={pct} active={!!value && amount === value} disabled={!available || flow !== null} onClick={() => setAmount(value)}>
                  {pct}%
                </Chip>
              );
            })}
        <Chip active={!!available && amount === available} disabled={!available || flow !== null} onClick={() => setAmount(available ?? "")}>
          Max
        </Chip>
      </div>

      <div className="rounded-[14px] border border-edge bg-ink px-4 py-0.5">
        <DetailRow
          label="You get (est.)"
          value={q ? (buy ? tokenAmount(q.qty_out, token.symbol) : `${usd(q.qty_out)} USDC`) : "—"}
        />
        <DetailRow label="Price" value={priceEach === null ? "—" : `${usd(priceEach)} / ${token.symbol}`} />
        <DetailRow label="Network fee" value="Covered by gateway" />
        {q && Number(q.fee) > 0 && <DetailRow label="Fee" value={`${tokenAmount(q.fee)} ${q.fee_asset}`} />}
        <p className="m-0 py-2.5 text-xs text-faint">
          {quote.data ? <QuoteAge preparedAt={quote.data.prepared_at} /> : quoteHint(quote.isFetching, quote.isError)}
          {confirmInfo && (
            <span className="block">
              <ConfirmCountdown expiresAt={confirmInfo.expires_at} version={attachment.evidence ? confirmInfo.evidence_version : null} />
            </span>
          )}
        </p>
      </div>

      {/* What the market thinks: loads on its own and never gates Confirm. */}
      <OddsBlock oddsKey={oddsKey} symbol={oddsName} side={side} priceEach={priceEach} tokenPrice={token.price ? Number(token.price) : null} />

      {buy && chainCash !== null && <JarDipWarning amountUsd={Number(settled) || 0} chainCashUsd={chainCash} disabled={flow !== null} />}
      {quote.data?.simulated && (
        <Banner title="Simulated quote (dry run)">
          True Markets can't fill this order from your wallet ({quote.data.simulated.reason}), so it's priced from{" "}
          {quote.data.simulated.source}. Nothing can be signed from it.
        </Banner>
      )}
      {quote.error && !executeError && <OrderError err={quote.error} onRetry={retry} />}
      {executeError && <OrderError err={executeError} onRetry={retry} />}
      {!flow && attachment.note && <span className="text-center text-xs text-amber">{attachment.note}</span>}

      {flow ? (
        <SettlementNotice
          state={flow}
          success={
            buy
              ? `Bought ${tokenAmount(settlement.data?.executed_qty ?? "0", token.symbol)}.`
              : `Sold ${tokenAmount(settlement.data?.executed_qty ?? settled, token.symbol)}.`
          }
          failure={status === "canceled" ? "The order was canceled. Nothing moved." : settlement.data?.failure_reason}
          explorerUrl={settlement.data?.explorer_url}
          onDone={done}
        />
      ) : (
        <Button
          className="mt-auto h-[54px] rounded-2xl text-base"
          disabled={!canSubmit}
          onClick={confirm}
        >
          Confirm {side}
          {dryRun ? " (simulated)" : ""}
        </Button>
      )}
    </Card>
  );
}

function OpenOrderRow({ order }: { order: OpenOrder }) {
  const cancel = useCancelOrder();
  const sign = useExecuteCancel();
  const result: CancelResult | undefined = cancel.data;
  const err = cancel.error ?? sign.error;
  const symbol = order.asset_symbol ?? order.base_asset;
  return (
    <div className="grid grid-cols-2 items-center gap-3 border-b border-line py-3 text-sm lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1.4fr)]">
      <span className="flex flex-col gap-0.5">
        <span className="font-bold capitalize">
          {order.side} {symbol}
        </span>
        <span className="text-xs text-muted">
          {order.type ?? "market"} · {relativeTime(order.created_at)}
        </span>
      </span>
      <Mono className="text-right">{tokenAmount(order.qty)}{order.qty_unit === "quote" ? " USD" : ` ${symbol}`}</Mono>
      <Mono className="text-right text-muted">{order.price ? usd(order.price) : "market"}</Mono>
      <span className="text-amber capitalize">{order.status.replace("_", " ")}</span>
      <span className="col-span-2 flex flex-col items-end gap-1 lg:col-span-1">
        {result?.status === "awaiting_signature" ? (
          <Button
            variant="secondary"
            className="h-8 px-3 text-xs"
            disabled={sign.isPending || sign.isSuccess}
            onClick={() => sign.mutate({ orderId: order.order_id, token: result.confirm.token })}
          >
            {sign.isSuccess ? "Cancel sent" : "Sign cancel"}
          </Button>
        ) : (
          <Button
            variant="secondary"
            className="h-8 px-3 text-xs"
            disabled={cancel.isPending || result !== undefined}
            onClick={() => cancel.mutate(order.order_id)}
          >
            {cancel.isPending ? "Cancelling…" : "Cancel"}
          </Button>
        )}
        {result?.status === "dry_run" && <span className="text-right text-xs text-amber">Simulated: {result.message}</span>}
        {result?.status === "cancel_requested" && <span className="text-xs text-muted">Cancel requested.</span>}
        {err && (
          <span role="alert" className="text-right text-xs text-down">
            {tradeErrorTitle(err) ? `${tradeErrorTitle(err)}: ` : ""}
            {err.message}
          </span>
        )}
      </span>
    </div>
  );
}

function OpenOrders() {
  const orders = useOpenOrders();
  const rows = orders.data?.data ?? [];
  return (
    <Card className="flex flex-col px-[26px] py-[22px]">
      <h2 className="m-0 mb-2 text-[17px] font-bold">Open orders</h2>
      {orders.isLoading && <Spinner />}
      {orders.error && <ErrorState title="Couldn't load open orders" error={orders.error} onRetry={() => void orders.refetch()} retrying={orders.isFetching} />}
      {rows.map((o) => (
        <OpenOrderRow key={o.order_id} order={o} />
      ))}
      {orders.data && rows.length === 0 && <p className="m-0 text-sm text-muted">No open orders. Market orders usually fill straight away.</p>}
    </Card>
  );
}

export function Chip({ active, disabled, onClick, children }: { active: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`h-10 cursor-pointer rounded-xl border bg-ink text-sm text-text disabled:cursor-not-allowed disabled:opacity-40 ${
        active ? "border-accent font-bold" : "border-edge"
      }`}
    >
      {children}
    </button>
  );
}

export function Trade() {
  const [params, setParams] = useSearchParams();
  const assets = useAssets();
  const portfolio = usePortfolio();

  const tokens = assets.data?.filter((a) => !a.cash) ?? [];
  const side: Side = params.get("side") === "sell" ? "sell" : "buy";
  const crypto = tokens.find((t) => t.asset_id === params.get("asset"));
  // A stock comes in as ?symbol=AAPLX (from the picker or an asset page); its listing is read from the catalog.
  const stockSymbol = crypto ? "" : (params.get("symbol") ?? "");
  const stockDetail = useMarketDetail(stockSymbol, "24h", stockSymbol !== "");
  const stockListing = stockDetail.data?.orderable && stockDetail.data.asset_class === "stock" ? stockDetail.data : undefined;
  const stock = stockListing ? stockRow(stockListing) : undefined;
  const stockError =
    stockDetail.error ?? (stockDetail.data && !stockListing ? new Error(`${stockDetail.data.symbol} can't be traded here: ${stockDetail.data.unavailable_reason ?? "not orderable"}`) : null);
  const token = crypto ?? stock ?? (stockSymbol && !stockError ? undefined : tokens[0]);
  const rows = holdings(portfolio.data, assets.data);
  const position = rows.find((h) => h.symbol === token?.symbol && h.chain === token.chain);
  const cash = rows.find((h) => h.cash && h.chain === token?.chain);
  const sideFree = useFreeCash(cash ? Number(cash.available) : null);

  function select(next: { asset?: string; symbol?: string; side?: Side }) {
    const asset = next.asset ?? token?.asset_id ?? "";
    const symbol = next.symbol ?? (asset === stock?.asset_id ? stock.symbol : undefined);
    setParams({ asset, ...(symbol ? { symbol } : {}), side: next.side ?? side }, { replace: true });
  }

  const evidenceAsset = token ? EVIDENCE_ASSET[token.symbol.toUpperCase()] : undefined;
  const guard = useTradeGuard();
  const [selection, setSelection] = useState<Selection>(EMPTY_SELECTION);
  // Evidence is fetched only once the customer opens the optional snapshot panel.
  const evidence = useEvidence(selection.attach ? evidenceAsset : undefined);
  const ev = evidence.data;

  useEffect(() => setSelection(EMPTY_SELECTION), [evidenceAsset]);

  // Default thesis ladder: the nearest one that resolves more than two hours out.
  const defaultKey = useMemo(() => {
    const later = ev?.ladders.filter((l) => Date.parse(l.resolution_at) - Date.now() > 2 * 3_600_000) ?? [];
    return (later[0] ?? ev?.ladders[0]) ? ladderKey((later[0] ?? ev!.ladders[0])!) : null;
  }, [ev]);
  const eventId = ev?.event?.event_id;
  useEffect(() => {
    setSelection((s) => ({ ...s, postIds: ev?.event?.posts.filter((p) => p.in_window).map((p) => p.post_id) ?? [] }));
    // Re-default cited posts only when the event itself changes.
  }, [eventId]);
  const effective: Selection = {
    ...selection,
    ladderKey: selection.ladderKey && ev?.ladders.some((l) => ladderKey(l) === selection.ladderKey) ? selection.ladderKey : defaultKey,
  };

  return (
    <Page title="Trade" subtitle="Buy and sell crypto and tokenised stocks. Market orders, settled on-chain.">
      {guard.data && (
        <Banner title={guard.data.dry_run ? "Dry run: orders are journaled but never signed or sent" : "Live trading on mainnet"}>
          Orders are capped at {usd(guard.data.max_order_usd)} each and {usd(guard.data.max_total_usd)} in total across live trades. A
          confirmation expires after 60 seconds, or, with a snapshot attached, as soon as a newer one lands.
        </Banner>
      )}
      {assets.error && <Banner tone="error">{assets.error.message}</Banner>}
      {stockError && (
        <Banner tone="error" title="Couldn't open that stock">
          {stockError.message}
        </Banner>
      )}
      {evidence.error && evidenceAsset && selection.attach && (
        <ErrorState
          title="Snapshot unavailable"
          error={evidence.error}
          offline={`Snapshot storage is offline. Attaching a snapshot is optional: ${evidenceAsset} trades still go through, journaled without one.`}
          onRetry={() => void evidence.refetch()}
          retrying={evidence.isFetching}
        />
      )}
      {!token ? (
        <Spinner />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] flex-1 items-start gap-4 lg:grid-cols-[0.8fr_1.05fr_1.25fr] lg:gap-5">
          <div className="flex flex-col gap-4">
            <TokenList
              tokens={tokens}
              stock={stock}
              selected={token.asset_id}
              onSelect={(asset) => select({ asset })}
              onPickStock={(l) => select({ asset: l.id, symbol: l.symbol })}
            />
            <Card className="flex flex-col gap-3 p-[18px]">
              <Stat
                label={`Your ${token.symbol}`}
                value={tokenAmount(position?.total ?? "0", token.symbol)}
                detail={usd(position?.value ?? (position ? null : 0))}
              />
              <div className="flex flex-col gap-1">
                <Label>Cash available</Label>
                <Mono className="text-lg">{usd(sideFree.free ?? cash?.available ?? 0)}</Mono>
                {sideFree.inJars > 0 && (
                  <Link to="/jars" className="text-xs text-muted">
                    excludes {usd(sideFree.inJars)} in jars
                  </Link>
                )}
              </div>
            </Card>
          </div>
          {/* Phones: the ticket comes first so Buy/Sell is on screen without scrolling past the token list. */}
          <div className="order-first lg:order-none">
          <Ticket
            key={`${token.asset_id}:${side}`}
            token={token}
            side={side}
            onSide={(s) => select({ side: s })}
            position={position}
            cash={cash}
            evidence={ev}
            selection={effective}
            dryRun={guard.data?.dry_run ?? true}
            canAttach={evidenceAsset !== undefined}
            oddsKey={oddsKeyFor(stock && stockListing ? stockListing : { symbol: token.symbol })}
            oddsName={stock && stockListing ? stockListing.underlying : (evidenceAsset ?? token.symbol)}
          />
          </div>
          {evidenceAsset ? (
            <EvidencePanel asset={evidenceAsset} evidence={ev} selection={effective} onChange={setSelection} loading={evidence.isPending} failed={evidence.isError} />
          ) : (
            <Banner title={stock ? "Tokenised stock" : "No ladder evidence for this token"}>
              {stock
                ? `${token.symbol} trades as a market order on ${chainName(token.chain)}. Stocks may not quote outside market hours, and True Markets restricts stock trading in some countries; under dry run those orders are simulated.`
                : `Only BTC and ETH have prediction-market ladders to attach. ${token.symbol} trades are journaled without one.`}{" "}
              <Link to={`/asset/${encodeURIComponent(token.symbol)}`}>Open {token.symbol}</Link>
            </Banner>
          )}
        </div>
      )}
      <OpenOrders />
    </Page>
  );
}
