import { ApiError } from "./http.ts";
import type { TradeView } from "./idt.ts";
import { TMError } from "./tm/errors.ts";
import type { AssetAvailability, BalanceItem } from "./tm/types.ts";

// Error codes the UI can switch on. The message is always safe to show as-is.
export type TradeErrorCode =
  | "not_tradeable"
  | "country_restricted"
  | "quote_stale"
  | "unfunded"
  | "quote_issue"
  | "quote_rejected"
  | "market_unavailable"
  | "funds_allocated"
  | "already_submitted"
  | "rate_limited"
  | "no_requires_holding"
  | "view_mismatch"
  | "view_expired"
  | "order_not_open";

// In DRY_RUN these prepare failures are priced from a simulated quote instead (labeled `simulated`), so
// the ticket can be exercised from an unfunded wallet or a restricted country. Never outside DRY_RUN.
export const SIMULATE_ON = new Set<string>(["unfunded", "quote_issue", "country_restricted", "market_unavailable", "funds_allocated"]);

const err = (status: 400 | 403 | 409 | 422 | 429 | 503, type: string, code: TradeErrorCode, message: string) =>
  new ApiError(status, type, message, { code });

export const countryRestricted = (country?: string) =>
  err(
    403,
    "permission_denied",
    "country_restricted",
    `Tokenised stocks can't be traded from ${country && country !== "XX" ? country : "this location"}. True Markets restricts stock listings there (and wherever the location can't be determined).`,
  );

export const unfunded = () =>
  err(422, "failed_precondition", "unfunded", "This wallet doesn't hold enough to fund the order. Add USDC, or lower the amount.");

export const marketUnavailable = (detail?: string) =>
  err(
    503,
    "unavailable",
    "market_unavailable",
    `Market unavailable${detail ? ` (${detail})` : ""}. Tokenised stocks may not quote outside market hours; try again later.`,
  );

// A quote's `issues` are free text; balance problems read as "unfunded", anything else is shown verbatim.
export function quoteIssue(issue: string): ApiError {
  if (/insufficient|balance|fund/i.test(issue)) return new ApiError(422, "failed_precondition", issue, { code: "unfunded" });
  return new ApiError(422, "failed_precondition", issue, { code: "quote_issue" });
}

// Upstream errors from placing, executing or canceling, mapped to codes and plain messages.
export function mapOrderError(e: unknown): unknown {
  if (!(e instanceof TMError)) return e;
  const code = e.body.code ?? "";
  if (e.status === 403 && (code === "country_restricted" || /country|restricted/i.test(e.message))) return countryRestricted();
  if (code === "quote_stale") {
    return err(422, "failed_precondition", "quote_stale", "The price moved before the order landed. Review the quote again.");
  }
  if (code === "funds_allocated") {
    return err(422, "failed_precondition", "funds_allocated", "Those funds are held by open CeFi orders. Cancel them or wait for them to fill.");
  }
  if (code === "already_submitted" || (e.status === 409 && /already/i.test(e.message))) {
    return err(409, "failed_precondition", "already_submitted", "This order was already submitted. Check Activity before trying again.");
  }
  if (e.status === 429) return err(429, "resource_exhausted", "rate_limited", "True Markets is rate limiting requests. Wait a few seconds and retry.");
  return e;
}

// At prepare time any other failure to quote means the market can't be priced right now.
export function mapQuoteError(e: unknown): unknown {
  const mapped = mapOrderError(e);
  if (mapped !== e || !(e instanceof TMError)) return mapped;
  if (e.status === 400) return new ApiError(400, "invalid_argument", e.message, { code: "quote_rejected" });
  if ([404, 422, 502, 503].includes(e.status)) return marketUnavailable(e.message);
  return e;
}

export function stocksAllowed(availability: AssetAvailability): boolean {
  return availability.allowed_asset_classes.includes("stock");
}

export interface ViewContext {
  // The listing's underlying (AAPL for AAPLX).
  underlying: string;
  // USD stake from the ticket.
  stakeUsd: string;
  decimals: number;
  // Mid price of the token, needed to size a NO (a sale) in base units.
  price: number | null;
  holding: BalanceItem | undefined;
  now?: number;
}

// YES on "above K" buys the token with the stake. NO sells stake-worth of the token, which needs the token
// on hand: there are no shorts, so a NO without a holding is refused rather than turned into anything else.
export function viewToOrder(view: TradeView, ctx: ViewContext): { side: "buy" | "sell"; amount: string } {
  if (view.underlying.toUpperCase() !== ctx.underlying) {
    throw err(400, "invalid_argument", "view_mismatch", `this view is on ${view.underlying.toUpperCase()}, but the order is for a ${ctx.underlying} listing`);
  }
  if (Date.parse(view.resolves_at) <= (ctx.now ?? Date.now())) {
    throw err(400, "invalid_argument", "view_expired", "this view has already resolved; pick a later contract");
  }
  if (view.side === "yes") return { side: "buy", amount: ctx.stakeUsd };

  if (!ctx.price || !Number.isFinite(ctx.price) || ctx.price <= 0) throw marketUnavailable("no price to size the sale");
  const qty = Number(ctx.stakeUsd) / ctx.price;
  const held = Number(ctx.holding?.available ?? 0);
  if (!(held > 0) || held < qty) {
    const have = held > 0 ? `only ${held} (about $${(held * ctx.price).toFixed(2)})` : "none";
    throw err(
      422,
      "failed_precondition",
      "no_requires_holding",
      `NO sells the token you already hold, since shorting isn't possible. This needs ${qty.toPrecision(6)} and the wallet holds ${have}.`,
    );
  }
  const places = Math.min(ctx.decimals, 8);
  const amount = qty.toFixed(places).replace(/\.?0+$/, "");
  if (!(Number(amount) > 0)) throw err(400, "invalid_argument", "quote_rejected", "the stake is too small to sell any of this token");
  return { side: "sell", amount };
}
