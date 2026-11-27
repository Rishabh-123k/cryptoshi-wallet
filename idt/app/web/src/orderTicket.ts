import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ApiError, isPriceMoved } from "./api.ts";
import { fractionOf, isPositiveDecimal } from "./format.ts";
import { useDebounced, usePreparedFlow } from "./hooks.ts";
import type { OrderDetail, PreparedOrder, Quote } from "./types.ts";

export type Side = "buy" | "sell";

export const ORDER_TERMINAL = ["complete", "failed", "canceled"] as const;

export interface OrderEvidence {
  version: string | null;
  snapshot_id: string | undefined;
  event_id: string | null;
  cited_post_ids: string[];
  rationale?: string;
}

export type EvidenceBuilder = (prepared: Pick<PreparedOrder, "confirm">) => OrderEvidence | null;

/**
 * What POST /orders/:id/execute gets. Evidence is optional for every token: a plain order sends only the confirm token
 * and an optional rationale. When the customer attached a ladder snapshot (BTC/ETH only), the evidence bound to the
 * confirmation goes instead.
 */
export function orderExecuteBody(
  prepared: Pick<PreparedOrder, "confirm">,
  extras: { rationale?: string; evidence?: EvidenceBuilder } = {},
): Record<string, unknown> {
  const evidence = prepared.confirm.evidence_available === false ? null : (extras.evidence?.(prepared) ?? null);
  if (!evidence) return { confirm_token: prepared.confirm.token, rationale: extras.rationale?.trim() || undefined };
  return { confirm_token: prepared.confirm.token, evidence };
}

/**
 * The optional snapshot attachment on the Trade page. It never blocks Confirm: if the attachment can't be bound to this
 * confirmation (nothing picked, or the snapshot refreshed since the quote), the order goes through plain and `note`
 * says why.
 */
export function snapshotAttachment(
  prepared: Pick<PreparedOrder, "confirm"> | undefined,
  pick: {
    attach: boolean;
    snapshotId?: string;
    shownVersion?: string | null;
    eventId?: string | null;
    postIds?: string[];
    rationale?: string;
  },
): { evidence: OrderEvidence | null; note: string | null } {
  if (!pick.attach || !prepared) return { evidence: null, note: null };
  const version = prepared.confirm.evidence_version;
  if (prepared.confirm.evidence_available === false) return { evidence: null, note: null };
  if (!pick.snapshotId || !version) {
    return { evidence: null, note: "No snapshot picked, so this trade will be journaled without one." };
  }
  if (version !== pick.shownVersion) {
    return { evidence: null, note: "The snapshot just refreshed. The quote rebinds within 10s; confirming now journals the trade without it." };
  }
  return {
    evidence: {
      version,
      snapshot_id: pick.snapshotId,
      event_id: pick.eventId ?? null,
      cited_post_ids: pick.postIds ?? [],
      rationale: pick.rationale?.trim() || undefined,
    },
    note: null,
  };
}

/** USD per token from a quote: a buy pays `amount` USD for qty_out tokens, a sell gets qty_out USD for `amount` tokens. */
export function quotePrice(side: Side, amount: string, quote: Pick<Quote, "qty_out"> | undefined): number | null {
  if (!quote || !(Number(quote.qty_out) > 0) || !(Number(amount) > 0)) return null;
  return side === "buy" ? Number(amount) / Number(quote.qty_out) : Number(quote.qty_out) / Number(amount);
}

/** 25%, 50% and Max of a holding, in exact decimal strings so Max never exceeds the balance. */
export function sellChips(available: string | undefined, decimals: number): { label: string; value: string }[] {
  if (!available || !(Number(available) > 0)) return [];
  return [
    { label: "25%", value: fractionOf(available, 25, decimals) },
    { label: "50%", value: fractionOf(available, 50, decimals) },
    { label: "Max", value: available },
  ];
}

export interface OrderErrorView {
  title?: string;
  message: string;
  retryLabel: string;
}

const ERROR_TITLES: Record<string, string> = {
  country_restricted: "Not available in your country",
  market_unavailable: "Market unavailable",
  unfunded: "Not enough funds",
  rate_limited: "Too many requests",
  not_tradeable: "Not tradeable here",
  over_cap: "Over the per-order cap",
  over_total_cap: "Over the total live-trading cap",
  funds_allocated: "Funds are held by open orders",
  quote_rejected: "Order rejected",
};

const ERROR_HINTS: Record<string, string> = {
  country_restricted: "True Markets doesn't allow this trade from the server's country. Nothing was traded.",
  market_unavailable: "No quote right now; stock tokens may not quote outside market hours. Try again later.",
};

/** How a quote or execute error reads on a ticket: the server's message, with a title and hint for known codes. */
export function orderErrorView(err: unknown): OrderErrorView {
  const message = err instanceof Error ? err.message : String(err);
  const code = err instanceof ApiError ? err.code : undefined;
  if (code === "evidence_changed") return { title: "New evidence landed. Nothing was traded.", message, retryLabel: "Review again" };
  if (isPriceMoved(err)) return { title: "Price moved and nothing was traded.", message: "Review the quote again.", retryLabel: "Review again" };
  return { title: code ? ERROR_TITLES[code] : undefined, message: (code && ERROR_HINTS[code]) || message, retryLabel: "Try again" };
}

/**
 * The plain buy/sell order flow shared by the Trade page and QuickTrade: a debounced amount, a live quote that
 * re-prepares every 10s, the server's confirm token, execute, and settlement polling. TradeGuard caps, DRY_RUN and
 * simulated quotes are all enforced server-side and surface through `quote`/`executeError`.
 */
export function useOrderTicket({
  assetId,
  side,
  rationale,
  evidence,
}: {
  assetId: string;
  side: Side;
  rationale?: string;
  // Optional, BTC/ETH only: builds the attached snapshot evidence, or null to send the order plain.
  evidence?: EvidenceBuilder;
}) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState("");
  const settled = useDebounced(amount, 400);
  const order = usePreparedFlow<"order_id", PreparedOrder, OrderDetail>({
    path: "/api/orders",
    idKey: "order_id",
    body: { asset_id: assetId, side, amount: settled },
    ready: assetId !== "" && isPositiveDecimal(settled),
    terminal: ORDER_TERMINAL,
    success: "complete",
    refresh: true,
    executeBody: (prepared) => orderExecuteBody(prepared, { rationale, evidence }),
  });

  // usePreparedFlow refreshes portfolio and transactions on a fill; open orders and the journal change too,
  // including on a dry run (which journals the trade).
  useEffect(() => {
    if (order.flow !== "succeeded" && order.flow !== "dry_run") return;
    for (const key of [["portfolio"], ["transactions"], ["orders"], ["journal"], ["assets"]]) void queryClient.invalidateQueries({ queryKey: key });
  }, [order.flow, queryClient]);

  const q = order.quote.data?.quote;
  return {
    ...order,
    amount,
    setAmount,
    settled,
    q,
    priceEach: quotePrice(side, settled, q),
    // The button only enables once the debounce caught up, so the reviewed quote is the one for the typed amount.
    canSubmit: order.canConfirm && amount === settled,
    done: () => {
      order.reset();
      setAmount("");
    },
  };
}

/** B buys and S sells the focused row; anything with a modifier, or typed into a field, is ignored. */
export function quickTradeKey(e: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; repeat?: boolean; target?: unknown }): Side | null {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return null;
  const el = e.target as { closest?: (s: string) => unknown } | null | undefined;
  if (el?.closest?.("input, textarea, select, [contenteditable='true']")) return null;
  const k = e.key.toLowerCase();
  return k === "b" ? "buy" : k === "s" ? "sell" : null;
}
