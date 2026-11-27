import { useState } from "react";
import { useAccountEventsMode } from "../accountEvents.ts";
import { useAssets, useTransaction, useTransactionPages } from "../api.ts";
import { Page } from "../components/AppShell.tsx";
import { Badge, Banner, Button, Card, DetailRow, Drawer, ErrorState, Spinner, TxAmount, TxGlyph } from "../components/ui.tsx";
import { chainName, describeTransaction, failureMessage, isDeposit, rampProviderName, rampStatusLabel, relativeTime, shortAddress, tokenAmount, usd } from "../format.ts";
import type { AssetRow, TransactionDetail } from "../types.ts";

type Filter = "all" | "trades" | "deposits" | "sends" | "ramps";

const FILTERS: { label: string; value: Filter }[] = [
  { label: "All", value: "all" },
  { label: "Trades", value: "trades" },
  { label: "Deposits", value: "deposits" },
  { label: "Sends", value: "sends" },
  { label: "Top-ups & cash-outs", value: "ramps" },
];

// Deposits and sends are both transfers upstream; the server's `kind` tells them apart.
const SERVER_TYPE: Record<Filter, string | undefined> = { all: undefined, trades: "order", deposits: "transfer", sends: "transfer", ramps: "ramp" };

export function matchesFilter(tx: TransactionDetail, filter: Filter): boolean {
  if (filter === "all") return true;
  if (filter === "trades") return tx.type === "order";
  if (filter === "deposits") return isDeposit(tx);
  if (filter === "ramps") return tx.type === "ramp";
  return tx.type === "transfer" && !isDeposit(tx);
}

const STATUS: Record<TransactionDetail["status"], { label: string; color: string; dot: string }> = {
  completed: { label: "Completed", color: "text-up", dot: "bg-up" },
  pending: { label: "Pending", color: "text-amber", dot: "bg-amber" },
  active: { label: "Active", color: "text-amber", dot: "bg-amber" },
  failed: { label: "Failed", color: "text-down", dot: "bg-down" },
  canceled: { label: "Canceled", color: "text-down", dot: "bg-down" },
};

// Phones: a two-line card (what · amount, then status · when); lg and up: the five-column table.
const ROW_GRID =
  "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 lg:grid-cols-[minmax(0,2.4fr)_minmax(0,1.6fr)_minmax(0,1.2fr)_minmax(0,1.1fr)_minmax(0,0.6fr)] lg:gap-x-0 lg:gap-y-0";

function stamp(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—";
}

function TransactionDrawer({ id, preview, assets, onClose }: { id: string; preview?: TransactionDetail; assets?: AssetRow[]; onClose: () => void }) {
  const detail = useTransaction(id);
  const tx = detail.data ?? preview;
  const view = tx && describeTransaction(tx, assets);
  const rows: [string, string][] = [];
  if (tx) {
    const symbol = tx.asset_symbol ?? tx.order?.asset_symbol ?? tx.transfer?.asset_symbol ?? "";
    rows.push(["Kind", tx.kind ?? tx.type], ["Status", STATUS[tx.status]?.label ?? tx.status], ["Created", stamp(tx.created_at)]);
    if (tx.completed_at) rows.push(["Completed", stamp(tx.completed_at)]);
    if (tx.qty) rows.push(["Amount", tokenAmount(tx.qty, symbol)]);
    if (tx.order) {
      const o = tx.order;
      rows.push(["Side", o.side], ["Order type", o.type ?? "market"], ["Executed", tokenAmount(o.executed_qty, symbol)]);
      if (Number(o.executed_vwap) > 0) rows.push(["Average price", usd(o.executed_vwap)]);
      if (o.fee && Number(o.fee) > 0) rows.push(["Fee", tokenAmount(o.fee)]);
      if (o.venue) rows.push(["Venue", o.venue]);
      rows.push(["Order id", shortAddress(o.order_id)]);
    }
    if (tx.transfer) {
      const t = tx.transfer;
      rows.push(["Network", chainName(t.chain) || "—"]);
      if (!isDeposit(tx)) rows.push(["To", shortAddress(t.to)]);
      if (t.received && Number(t.received) > 0) rows.push(["Received", tokenAmount(t.received, symbol)]);
      if (t.fee && Number(t.fee) > 0) rows.push(["Fee", tokenAmount(t.fee, symbol)]);
    }
    if (tx.ramp) {
      const r = tx.ramp;
      rows.push(["Provider", rampProviderName(r.payment_method)], ["Direction", r.direction === "onramp" ? "Top-up" : "Cash-out"], ["Progress", rampStatusLabel(r)]);
      rows.push(["Requested", usd(r.amount)]);
      if (r.fiat_amount && Number(r.fiat_amount) > 0) rows.push([r.direction === "onramp" ? "Paid" : "Paid out", `${usd(r.fiat_amount)} ${r.fiat_currency ?? ""}`.trim()]);
      if (r.fee_amount && Number(r.fee_amount) > 0) rows.push(["Provider fee", `${tokenAmount(r.fee_amount)} ${r.fee_currency ?? ""}`.trim()]);
      if (r.chain) rows.push(["Network", chainName(r.chain) || r.chain]);
    }
    const hash = tx.tx_hash ?? tx.order?.tx_hash ?? tx.transfer?.tx_hash ?? tx.ramp?.tx_hash;
    if (hash) rows.push(["Tx hash", shortAddress(hash)]);
  }
  return (
    <Drawer title={view?.title ?? "Transaction"} onClose={onClose}>
      {detail.error && <Banner tone="error">{detail.error.message}</Banner>}
      {!tx && !detail.error && <Spinner />}
      {tx && view && (
        <>
          <div className="flex items-center gap-3">
            <TxGlyph glyph={view.glyph} color={view.glyphColor} />
            <TxAmount amount={view.amount} value={view.value} className="items-start" />
          </div>
          {tx.failure_reason && <Banner tone="error">{failureMessage(tx.failure_reason)}</Banner>}
          <div className="rounded-[14px] border border-edge bg-ink px-4 py-0.5">
            {rows.map(([label, value], i) => (
              <DetailRow key={label} label={label} value={value} last={i === rows.length - 1} />
            ))}
          </div>
          {tx.explorer_url && (
            <a href={tx.explorer_url} target="_blank" rel="noreferrer" className="text-sm">
              View on explorer
            </a>
          )}
          {detail.isFetching && <Spinner label="Refreshing" />}
        </>
      )}
    </Drawer>
  );
}

export function Activity() {
  const assets = useAssets();
  const [filter, setFilter] = useState<Filter>("all");
  const pages = useTransactionPages(SERVER_TYPE[filter]);
  const [open, setOpen] = useState<string | null>(null);
  const mode = useAccountEventsMode();

  const all = pages.data?.pages.flatMap((p) => p.data) ?? [];
  const rows = all.filter((tx) => matchesFilter(tx, filter));

  return (
    <Page title="Activity" subtitle="Every trade, deposit, send, top-up and cash-out on your account.">
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => {
          const active = f.value === filter;
          return (
            <button
              key={f.value}
              type="button"
              aria-pressed={active}
              onClick={() => setFilter(f.value)}
              className={`flex h-9 cursor-pointer items-center border px-3 font-mono text-[13px] ${
                active ? "border-text bg-text text-ink" : "border-edge bg-ink text-muted hover:border-muted hover:text-text"
              }`}
            >
              {f.label}
            </button>
          );
        })}
        <span className="ml-auto">
          {mode === "live" ? (
            <Badge tone="up" title="Order, transfer and ramp updates stream from True Markets account events">
              live updates
            </Badge>
          ) : mode === "off" ? null : (
            <Badge title="Account events aren't streaming right now, so status refreshes every 30 s">refreshing every 30s</Badge>
          )}
        </span>
      </div>

      {pages.error && <ErrorState title="Couldn't load activity" error={pages.error} onRetry={() => void pages.refetch()} retrying={pages.isFetching} />}

      <Card className="flex-1 px-4 pt-1 pb-3 md:px-[26px] md:pt-2">
        <div className={`${ROW_GRID} hidden border-b border-edge py-3.5 text-xs tracking-[0.08em] text-muted lg:grid`}>
          <span>ACTIVITY</span>
          <span className="text-right">AMOUNT</span>
          <span className="pl-8">STATUS</span>
          <span>DATE</span>
          <span className="text-right">TX</span>
        </div>
        {pages.isLoading && (
          <div className="py-6">
            <Spinner />
          </div>
        )}
        {rows.map((tx) => {
          const view = describeTransaction(tx, assets.data);
          const status = STATUS[tx.status] ?? STATUS.pending;
          return (
            <div
              key={tx.id}
              role="button"
              tabIndex={0}
              onClick={() => setOpen(tx.id)}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setOpen(tx.id)}
              className={`${ROW_GRID} cursor-pointer border-b border-line py-3.5 hover:bg-hover`}
            >
              <div className="flex min-w-0 items-center gap-3">
                <TxGlyph glyph={view.glyph} color={view.glyphColor} />
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-[15px] font-bold">{view.title}</span>
                  <span className="truncate text-xs text-muted" title={view.detail}>
                    {view.detail}
                  </span>
                </div>
              </div>
              <TxAmount amount={view.amount} value={view.value} />
              <span className={`flex items-center gap-2 pl-12 text-sm lg:pl-8 ${status.color}`}>
                <span className={`size-2 rounded-full ${status.dot}`} />
                {status.label}
              </span>
              <span className="text-right text-sm text-muted lg:text-left">{relativeTime(tx.created_at)}</span>
              <span className="hidden text-right text-sm lg:block">
                {tx.explorer_url ? (
                  <a href={tx.explorer_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                    View
                  </a>
                ) : (
                  <span className="text-muted">—</span>
                )}
              </span>
            </div>
          );
        })}
        {!pages.isLoading && rows.length === 0 && <p className="py-6 text-sm text-muted">Nothing here yet.</p>}
        {pages.hasNextPage && (
          <div className="flex justify-center pt-4">
            <Button variant="secondary" className="h-9 px-4 text-sm" disabled={pages.isFetchingNextPage} onClick={() => void pages.fetchNextPage()}>
              {pages.isFetchingNextPage ? "Loading…" : "Load more"}
            </Button>
          </div>
        )}
      </Card>
      {open && <TransactionDrawer id={open} preview={all.find((t) => t.id === open)} assets={assets.data} onClose={() => setOpen(null)} />}
    </Page>
  );
}
