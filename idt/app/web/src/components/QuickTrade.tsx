import { createContext, useCallback, useContext, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { useAssets, useMarketDetail, usePortfolio } from "../api.ts";
import { buyChoiceNote, chainName, chooseBuyListing, holdings, sanitizeDecimal, tokenAmount, usd } from "../format.ts";
import { useTradeGuard } from "../idt.ts";
import { orderErrorView, quickTradeKey, sellChips, useOrderTicket, type Side } from "../orderTicket.ts";
import type { BalanceItem, CatalogListing } from "../types.ts";
import { OddsBlock, oddsKeyFor } from "./Odds.tsx";
import { JarDipWarning, useFreeCash, useFreeCashByChain } from "./JarDip.tsx";
import { AssetTile, Badge, Banner, Button, DetailRow, Drawer, Label, SettlementNotice, Spinner, TextButton } from "./ui.tsx";

export function OrderError({ err, onRetry }: { err: Error; onRetry: () => void }) {
  const view = orderErrorView(err);
  return (
    <Banner tone="error" title={view.title}>
      {view.message} <TextButton onClick={onRetry}>{view.retryLabel}</TextButton>
    </Banner>
  );
}

export interface QuickTradeTarget {
  symbol: string;
  side: Side;
  // Disambiguates a symbol listed on more than one chain.
  assetId?: string;
}

interface QuickTradeApi {
  open: (target: QuickTradeTarget) => void;
}

const QuickTradeContext = createContext<QuickTradeApi>({ open: () => undefined });

export function useQuickTrade(): QuickTradeApi {
  return useContext(QuickTradeContext);
}

export function QuickTradeProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<QuickTradeTarget | null>(null);
  const open = useCallback((t: QuickTradeTarget) => setTarget(t), []);
  const api = useMemo(() => ({ open }), [open]);
  return (
    <QuickTradeContext.Provider value={api}>
      {children}
      {target && <QuickTradeDrawer key={`${target.assetId ?? target.symbol}`} target={target} onClose={() => setTarget(null)} />}
    </QuickTradeContext.Provider>
  );
}

function balanceOf(balances: BalanceItem[] | undefined, l: { id: string; symbol: string; chain: string | null }) {
  return balances?.find((b) => b.asset_id === l.id || (b.symbol.toUpperCase() === l.symbol.toUpperCase() && b.chain === l.chain));
}

/** Available balance per listing, keyed both by asset id and by "SYMBOL:chain", for showing Sell only when held. */
export function useHeld(): (l: { id?: string; symbol: string; chain: string | null }) => string | null {
  const portfolio = usePortfolio();
  return useCallback(
    (l) => {
      const b = portfolio.data?.balances.find(
        (x) => (l.id !== undefined && x.asset_id === l.id) || (x.symbol.toUpperCase() === l.symbol.toUpperCase() && x.chain === l.chain),
      );
      return b && Number(b.available) > 0 ? b.available : null;
    },
    [portfolio.data],
  );
}

/** Row keyboard handler: B or S opens QuickTrade for the focused row (S only when `canSell`). */
export function useRowTradeKeys(target: Omit<QuickTradeTarget, "side"> | null, canSell: boolean) {
  const { open } = useQuickTrade();
  return (e: KeyboardEvent) => {
    if (!target) return;
    const side = quickTradeKey(e);
    if (!side || (side === "sell" && !canSell)) return;
    e.preventDefault();
    e.stopPropagation();
    open({ ...target, side });
  };
}

/** Compact inline Buy/Sell; Sell shows only when something is held. A non-orderable listing shows why instead. */
export function TradeButtons({
  symbol,
  assetId,
  orderable = true,
  reason,
  held,
  priced = true,
}: {
  symbol: string;
  assetId?: string;
  orderable?: boolean;
  reason?: string | null;
  held: boolean;
  // Without a live price there's nothing to quote against, so Buy is disabled.
  priced?: boolean;
}) {
  const { open } = useQuickTrade();
  if (!orderable) return <Badge title={reason ?? "Not tradeable from this wallet"}>view only</Badge>;
  const click = (side: Side) => (e: { preventDefault(): void; stopPropagation(): void }) => {
    e.preventDefault();
    e.stopPropagation();
    open({ symbol, assetId, side });
  };
  return (
    <span className="flex items-center justify-end gap-1.5">
      <button
        type="button"
        onClick={click("buy")}
        disabled={!priced}
        title={priced ? undefined : "No live price"}
        aria-label={priced ? `Buy ${symbol}` : `Buy ${symbol} (no live price)`}
        aria-keyshortcuts="B"
        className="h-10 cursor-pointer border border-up/40 bg-transparent px-3 font-mono text-xs text-up md:h-8 hover:bg-up/10 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
      >
        Buy
      </button>
      {held && (
        <button
          type="button"
          onClick={click("sell")}
          aria-label={`Sell ${symbol}`}
          aria-keyshortcuts="S"
          className="h-10 cursor-pointer border border-down/40 bg-transparent px-3 font-mono text-xs text-down md:h-8 hover:bg-down/10"
        >
          Sell
        </button>
      )}
    </span>
  );
}

const BUY_CHIPS = ["10", "25", "50", "100"];

// On a phone, focusing the amount at once would throw the keyboard over the sheet before the user has read it.
const COARSE_POINTER = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;

function QuickTicket({ listing, initialSide, onNavigate }: { listing: CatalogListing; initialSide: Side; onNavigate?: () => void }) {
  const portfolio = usePortfolio();
  const assets = useAssets();
  const guard = useTradeGuard();
  const holding = balanceOf(portfolio.data?.balances, listing);
  const heldQty = holding && Number(holding.available) > 0 ? holding.available : undefined;
  const [side, setSide] = useState<Side>(initialSide === "sell" && !heldQty ? "buy" : initialSide);
  const held = holdings(portfolio.data, assets.data);
  const cash = held.find((h) => h.cash && h.chain === listing.chain);
  // Other dollar stables count as cash, but a buy settles in USDC: point at converting them first.
  const otherStable = held.filter((h) => h.stable && !h.cash && h.chain === listing.chain && Number(h.available) > 0);
  const ticket = useOrderTicket({ assetId: listing.id, side });
  const { quote, settlement, flow, executeError, canSubmit, confirm, retry, amount, setAmount, settled, q, priceEach, done } = ticket;
  const buy = side === "buy";
  const dryRun = guard.data?.dry_run ?? true;
  const overCap = buy && guard.data !== undefined && Number(amount) > guard.data.max_order_usd;
  const usdEstimate = !buy && listing.price && Number(amount) > 0 ? Number(amount) * Number(listing.price) : null;
  const chainCash = cash ? Number(cash.available) : null;
  const { free: freeCash, inJars } = useFreeCash(chainCash);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-1.5 border border-edge bg-raised p-1">
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={side === s}
            disabled={flow !== null || (s === "sell" && !heldQty)}
            title={s === "sell" && !heldQty ? `You don't hold any ${listing.symbol}` : undefined}
            onClick={() => {
              setSide(s);
              setAmount("");
            }}
            className={`h-12 cursor-pointer border-none text-sm font-bold capitalize md:h-10 disabled:cursor-not-allowed disabled:opacity-40 ${
              side === s ? (s === "buy" ? "bg-up text-ink" : "bg-down text-ink") : "bg-transparent text-muted hover:text-text"
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      <label className="flex flex-col items-center gap-1.5">
        <Label>{buy ? "Amount in USD" : `Amount of ${listing.symbol}`}</Label>
        <span className="flex items-baseline gap-2 font-mono text-[44px]">
          {buy && <span className="text-muted">$</span>}
          <input
            autoFocus={!COARSE_POINTER}
            value={amount}
            inputMode="decimal"
            placeholder="0"
            disabled={flow !== null}
            aria-label={buy ? "Amount in US dollars" : `Amount of ${listing.symbol}`}
            onChange={(e) => setAmount(sanitizeDecimal(e.target.value))}
            className="w-[5.5ch] border-none bg-transparent text-center font-mono text-text outline-none placeholder:text-edge"
          />
        </span>
        <span className="text-xs text-muted">
          {buy
            ? freeCash !== null
              ? `${usd(freeCash)} cash available on ${chainName(listing.chain)}${inJars > 0 ? ` · excludes ${usd(inJars)} in jars` : ""}`
              : "—"
            : `${tokenAmount(heldQty ?? "0", listing.symbol)} available${usdEstimate !== null ? ` · ≈ ${usd(usdEstimate)}` : ""}`}
        </span>
        {buy && otherStable.length > 0 && (
          <span className="text-center text-xs text-faint">
            Trades settle in USDC. Your {otherStable.map((h) => `${usd(Number(h.available))} ${h.symbol}`).join(" and ")} counts as cash; sell it for USDC
            from the wallet to trade with it.
          </span>
        )}
      </label>

      <div className={`grid gap-2 ${buy ? "grid-cols-4" : "grid-cols-3"}`}>
        {(buy ? BUY_CHIPS.map((c) => ({ label: `$${c}`, value: c })) : sellChips(heldQty, holding?.decimals ?? 6)).map((chip) => (
          <button
            key={chip.label}
            type="button"
            disabled={flow !== null}
            onClick={() => setAmount(chip.value)}
            className={`h-11 cursor-pointer border bg-raised text-sm text-text md:h-9 hover:bg-hover disabled:opacity-40 ${amount === chip.value ? "border-accent font-bold" : "border-edge"}`}
          >
            {chip.label}
          </button>
        ))}
      </div>

      <div className="border border-edge bg-raised px-4 py-0.5">
        <DetailRow label="You get (est.)" value={q ? (buy ? tokenAmount(q.qty_out, listing.symbol) : `${usd(q.qty_out)} USDC`) : "—"} />
        <DetailRow label="Price" value={priceEach === null ? (listing.price ? `~${usd(listing.price)}` : "—") : `${usd(priceEach)} / ${listing.symbol}`} />
        <DetailRow label="Fee" value={q && Number(q.fee) > 0 ? `${tokenAmount(q.fee)} ${q.fee_asset}` : "Network fee covered by gateway"} last />
      </div>
      <span className="text-xs text-faint">
        {quote.isFetching ? "Getting a quote…" : quote.data ? "Quote refreshes every 10s · confirmation valid 60s" : "Enter an amount to see a live quote."}
      </span>

      {/* What the market thinks: loads on its own and never gates Confirm. */}
      <OddsBlock
        oddsKey={oddsKeyFor(listing)}
        symbol={listing.underlying || listing.symbol}
        side={side}
        priceEach={priceEach}
        tokenPrice={listing.price ? Number(listing.price) : null}
        onNavigate={onNavigate}
      />

      {overCap && <span className="text-center text-xs text-amber">Over the {usd(guard.data!.max_order_usd)} per-order cap.</span>}
      {buy && chainCash !== null && <JarDipWarning amountUsd={Number(settled) || 0} chainCashUsd={chainCash} disabled={flow !== null} />}
      {quote.data?.simulated && (
        <Banner title={quote.data.simulated.code === "country_restricted" ? "Simulated: restricted in this country" : "Simulated quote (dry run)"}>
          {quote.data.simulated.reason} Priced from {quote.data.simulated.source}. Nothing can be signed from it.
        </Banner>
      )}
      {quote.error && !executeError && <OrderError err={quote.error} onRetry={retry} />}
      {executeError && <OrderError err={executeError} onRetry={retry} />}

      {flow ? (
        <SettlementNotice
          state={flow}
          success={buy ? `Bought ${tokenAmount(settlement.data?.executed_qty ?? "0", listing.symbol)}.` : `Sold ${tokenAmount(settlement.data?.executed_qty ?? settled, listing.symbol)}.`}
          failure={settlement.data?.status === "canceled" ? "The order was canceled. Nothing moved." : settlement.data?.failure_reason}
          explorerUrl={settlement.data?.explorer_url}
          onDone={done}
        />
      ) : (
        <Button className="h-[50px] text-base" disabled={!canSubmit || overCap} onClick={confirm}>
          Confirm {side} {listing.symbol}
          {dryRun ? " (simulated)" : ""}
        </Button>
      )}
    </div>
  );
}

function QuickTradeDrawer({ target, onClose }: { target: QuickTradeTarget; onClose: () => void }) {
  const detail = useMarketDetail(target.symbol, "24h");
  const guard = useTradeGuard();
  const cashByChain = useFreeCashByChain();
  // A listing the user switched to from the "your cash is on another chain" note.
  const [switchedTo, setSwitchedTo] = useState<string | null>(null);
  const d = detail.data;
  const choice = d && d.listings.length ? chooseBuyListing(d.listings, cashByChain) : null;
  const wanted = switchedTo ?? target.assetId;
  // No listing named: a buy takes the best-priced listing on a chain with free cash (see chooseBuyListing).
  const listing =
    d &&
    (wanted
      ? (d.listings.find((l) => l.id === wanted) ?? (d.id === wanted ? d : undefined))
      : target.side === "buy" && choice?.listing
        ? choice.listing
        : d);
  const buying = target.side === "buy" && !switchedTo;
  const unfunded = listing && listing.orderable && listing.chain ? !((cashByChain[listing.chain] ?? 0) > 0) : false;
  // A funded alternative exists when the chooser landed somewhere else that does have cash.
  const alternative = choice?.funded && choice.listing && listing && choice.listing.id !== listing.id ? choice.listing : null;
  const note = choice && listing && !target.assetId && !switchedTo && choice.listing?.id === listing.id ? buyChoiceNote(choice) : null;
  const tradeHref = listing
    ? `/trade?${new URLSearchParams({ asset: listing.id, side: target.side, ...(listing.asset_class === "stock" ? { symbol: listing.symbol } : {}) })}`
    : "/trade";

  return (
    <Drawer title={`Trade ${target.symbol.toUpperCase()}`} onClose={onClose} sheet>
      <div className="flex items-center justify-between gap-3">
        {listing ? (
          <span className="flex items-center gap-3">
            <AssetTile symbol={listing.underlying} icon={listing.icon} size={36} />
            <span className="flex flex-col gap-0.5">
              <span className="text-[15px] font-bold">{listing.name}</span>
              <span className="text-xs text-muted">
                {listing.symbol} · {chainName(listing.chain)}
              </span>
            </span>
          </span>
        ) : (
          <span />
        )}
        {guard.data && (guard.data.dry_run ? <Badge tone="amber">DRY_RUN</Badge> : <Badge tone="down">LIVE</Badge>)}
      </div>
      {detail.isPending && <Spinner />}
      {detail.error && <Banner tone="error">{detail.error.message}</Banner>}
      {d && !listing && <Banner tone="error">That listing isn't in the catalog.</Banner>}
      {listing && !listing.orderable && (
        <Banner title="Not tradeable here">{listing.unavailable_reason ?? "This listing can't be traded from this wallet."}</Banner>
      )}
      {buying && note && d && d.listings.length > 1 && <span className="-mt-2 text-xs text-faint">{note}</span>}
      {buying && unfunded && listing && (
        <Banner title={`No free cash on ${chainName(listing.chain)}`}>
          <span className="flex flex-col items-start gap-2">
            <span>
              {listing.symbol} settles on {chainName(listing.chain)}
              {choice?.cashChains.length ? `, and your cash is on ${choice.cashChains.map(chainName).join(" and ")}` : ""}.{" "}
              {alternative ? `${alternative.symbol} on ${chainName(alternative.chain)} can be bought with the cash you have.` : "Move USDC there first or add funds."}
            </span>
            {alternative && (
              <Button variant="secondary" className="h-11 px-3 text-xs md:h-8" onClick={() => setSwitchedTo(alternative.id)}>
                Buy {alternative.symbol} on {chainName(alternative.chain)} instead
              </Button>
            )}
          </span>
        </Banner>
      )}
      {listing && listing.orderable && <QuickTicket key={listing.id} listing={listing} initialSide={target.side} onNavigate={onClose} />}
      <Link to={tradeHref} onClick={onClose} className="mt-auto text-sm text-muted">
        Advanced: open the full Trade page →
      </Link>
    </Drawer>
  );
}
