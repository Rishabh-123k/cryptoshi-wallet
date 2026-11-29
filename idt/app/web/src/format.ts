import { STABLE_CASH_SYMBOLS } from "../../shared/validation.ts";
import { POSITIVE_DECIMAL } from "../../shared/validation.ts";
import type { AssetRow, BalanceItem, Portfolio, PortfolioBalance, RampDetail, TransactionDetail } from "./types.ts";

export function isPositiveDecimal(value: string): boolean {
  return POSITIVE_DECIMAL.test(value);
}

export function sanitizeDecimal(input: string): string {
  return input.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1");
}

export function usd(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  const digits = abs !== 0 && abs < 1 ? Math.min(8, Math.max(3, 2 - Math.floor(Math.log10(abs)) + 1)) : 2;
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: Math.min(digits, 2),
    maximumFractionDigits: digits,
  });
}

export function signedUsd(value: number | string): string {
  const n = Number(value);
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${usd(Math.abs(n))}`;
}

export function tokenAmount(qty: string | number, symbol?: string): string {
  const n = Number(qty);
  const text = Number.isFinite(n) ? n.toLocaleString("en-US", { maximumFractionDigits: n !== 0 && Math.abs(n) < 1 ? 6 : 4 }) : String(qty);
  return symbol ? `${text} ${symbol}` : text;
}

export function percent(ratio: number | null): string {
  if (ratio === null || !Number.isFinite(ratio)) return "—";
  const sign = ratio > 0 ? "+" : ratio < 0 ? "−" : "";
  return `${sign}${Math.abs(ratio * 100).toFixed(1)}%`;
}

export function toRatio(value: string | null | undefined, scale = 1): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value) / scale;
  return Number.isFinite(n) ? n : null;
}

const CHAIN_NAMES: Record<string, string> = { solana: "Solana", base: "Base", ethereum: "Ethereum" };

export function chainName(chain: string | null): string {
  return chain ? (CHAIN_NAMES[chain] ?? chain) : "";
}

export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address;
}

export function relativeTime(iso: string, now = Date.now()): string {
  const seconds = Math.round((now - Date.parse(iso)) / 1000);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  const date = new Date(iso);
  const time = date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (seconds < 86_400 && new Date(now).getDate() === date.getDate()) return `Today, ${time}`;
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" }) + `, ${time}`;
}

// Exact decimal math on strings so a "75%" chip never asks to sell more than the balance holds.
export function fractionOf(amount: string, percentage: number, decimals: number): string {
  const [whole = "0", frac = ""] = amount.split(".");
  const scaled = BigInt(whole + frac.padEnd(decimals, "0").slice(0, decimals));
  const part = (scaled * BigInt(percentage)) / 100n;
  const digits = part.toString().padStart(decimals + 1, "0");
  const intPart = digits.slice(0, digits.length - decimals);
  const fracPart = digits.slice(digits.length - decimals).replace(/0+$/, "");
  return fracPart ? `${intPart}.${fracPart}` : intPart;
}

export interface Holding {
  symbol: string;
  name: string;
  icon: string | null;
  decimals: number;
  total: string;
  available: string;
  chain: string | null;
  cash: boolean;
  /** A dollar stablecoin (USDC, PYUSD, …): counted as cash, not as invested. */
  stable: boolean;
  price: number | null;
  value: number | null;
  change: number | null;
  underlying: string | null;
  asset_class: "crypto" | "stock" | null;
}

export function holdings(portfolio: Portfolio | undefined, assets: AssetRow[] | undefined): Holding[] {
  if (!portfolio) return [];
  const polled = new Map((assets ?? []).map((a) => [`${a.symbol}:${a.chain}`, a]));

  const rows = portfolio.balances as (BalanceItem & Partial<PortfolioBalance>)[];
  return rows.map((row) => {
    const asset = polled.get(`${row.symbol}:${row.chain}`);
    const price = toRatio(row.price) ?? (row.stable ? 1 : toRatio(asset?.price));
    return {
      symbol: row.symbol,
      name: row.name,
      icon: row.icon ?? asset?.icon ?? null,
      decimals: row.decimals,
      total: row.total,
      available: row.available,
      chain: row.chain,
      cash: asset?.cash ?? false,
      stable: row.stable === true || STABLE_CASH_SYMBOLS.has(row.symbol.toUpperCase()),
      price,
      value: toRatio(row.value) ?? (price === null ? null : Number(row.total) * price),
      change: row.stable ? null : (toRatio(row.change_24h_pct, 100) ?? toRatio(asset?.change_24h)),
      underlying: row.underlying ?? null,
      asset_class: row.asset_class ?? null,
    };
  });
}

export interface TransactionView {
  glyph: string;
  glyphColor: string;
  title: string;
  detail: string;
  amount: string;
  // USD at the time of the transaction; null when no historical price exists.
  value: string | null;
}

// Conductor's failure_reason is the wrapped internal error chain; its last segment is the part a customer can act on.
export function failureMessage(reason: string | null): string {
  if (!reason) return "";
  const last = reason.split(": ").at(-1) ?? reason;
  return last.charAt(0).toUpperCase() + last.slice(1);
}

export function describeTransaction(tx: TransactionDetail, assets: AssetRow[] = []): TransactionView {
  const symbol = tx.asset_symbol ?? tx.order?.asset_symbol ?? tx.order?.base_asset ?? tx.transfer?.asset_symbol ?? "";
  const sign = tx.asset_flow === "in" ? "+" : "−";
  const amount = tx.qty ? `${sign}${tokenAmount(tx.qty, symbol)}` : "—";
  const detail = failureMessage(tx.failure_reason);
  const moved = tx.status !== "failed" && tx.status !== "canceled";

  if (tx.type === "order" && tx.order) {
    const buy = tx.order.side === "buy";
    const simulated = isSimulatedOrderId(tx.order.order_id);
    const executed = Number(tx.order.executed_qty) * Number(tx.order.executed_vwap);
    return {
      glyph: buy ? "↗" : "↘",
      glyphColor: buy ? "text-up" : "text-accent",
      title: `${simulated ? "Simulated: " : ""}${buy ? "Bought" : "Sold"} ${symbol}`,
      detail: detail || (simulated ? "Dry run, never sent" : "Market order"),
      amount,
      value: moved && executed > 0 ? usd(executed) : null,
    };
  }
  if (tx.type === "transfer" && isDeposit(tx)) {
    return {
      glyph: "↓",
      glyphColor: "text-up",
      title: `Received ${symbol}`,
      detail: detail || "Deposit",
      amount: tx.qty ? `+${tokenAmount(tx.qty, symbol)}` : amount,
      value: moved && tx.qty && assets.some((a) => a.cash && a.symbol === symbol) ? usd(tx.qty) : null,
    };
  }
  if (tx.type === "transfer") {
    const transfer = tx.transfer;
    const inQuote = transfer?.qty_unit === "quote";
    const tokens = inQuote ? transfer?.sent : tx.qty;
    const cash = assets.some((a) => a.cash && a.symbol === symbol && a.chain === transfer?.chain);
    return {
      glyph: "↑",
      glyphColor: "text-cyan",
      title: `Sent ${symbol}`,
      detail: detail || (transfer ? `To ${shortAddress(transfer.to)}` : ""),
      amount: tokens && Number(tokens) > 0 ? `−${tokenAmount(tokens, symbol)}` : amount,
      value: moved && tx.qty && (inQuote || cash) ? usd(tx.qty) : null,
    };
  }
  if (tx.type === "ramp") return describeRamp(tx, detail, amount);
  return { glyph: "+", glyphColor: "text-cyan", title: `Ramp ${symbol}`.trim(), detail, amount, value: null };
}

const RAMP_PROVIDERS: Record<string, string> = { PAYPAL: "PayPal", APPLE_PAY: "Apple Pay", GOOGLE_PAY: "Google Pay", COINBASE: "Coinbase" };

export function rampProviderName(method: string | null | undefined): string {
  return method ? (RAMP_PROVIDERS[method] ?? method) : "a provider";
}

const RAMP_TERMINAL = new Set(["completed", "failed", "expired", "simulated"]);

/** A ramp stops changing once it completes, fails, expires, or was only simulated. */
export function isRampTerminal(status: string | null | undefined): boolean {
  return status !== null && status !== undefined && RAMP_TERMINAL.has(status);
}

/** Plain words for a ramp's lifecycle; `created` means the provider page hasn't been finished yet. */
export function rampStatusLabel(ramp: Pick<RampDetail, "status" | "direction" | "payment_method">): string {
  const provider = rampProviderName(ramp.payment_method);
  switch (ramp.status) {
    case "created":
      return `Waiting for you to finish on ${provider}`;
    case "pending":
      return ramp.direction === "onramp" ? `${provider} is settling. USDC arrives shortly.` : `Sent. ${provider} is paying out.`;
    case "completed":
      return ramp.direction === "onramp" ? "Completed. The USDC is in your wallet." : `Completed. Paid out to ${provider}.`;
    case "failed":
      return "Failed. Nothing moved.";
    case "expired":
      return "Expired before any money moved.";
    case "simulated":
      return "Simulated (dry run). Nothing was created, signed or sent.";
    default:
      return ramp.status;
  }
}

function describeRamp(tx: TransactionDetail, detail: string, fallbackAmount: string): TransactionView {
  const ramp = tx.ramp;
  const onramp = ramp ? ramp.direction === "onramp" : tx.asset_flow === "in";
  const provider = rampProviderName(ramp?.payment_method);
  const qty = tx.qty ?? ramp?.asset_amount ?? null;
  const symbol = tx.asset_symbol ?? ramp?.asset_symbol ?? "USDC";
  const requested = ramp?.amount;
  const amount = qty ? `${onramp ? "+" : "−"}${tokenAmount(qty, symbol)}` : requested ? `${onramp ? "+" : "−"}${usd(requested)}` : fallbackAmount;
  const fiat = ramp?.fiat_amount && Number(ramp.fiat_amount) > 0 ? `${usd(ramp.fiat_amount)}${ramp.fiat_currency && ramp.fiat_currency !== "USD" ? ` ${ramp.fiat_currency}` : ""}` : null;
  return {
    glyph: onramp ? "+" : "$",
    glyphColor: onramp ? "text-up" : "text-cyan",
    title: onramp ? `Added money · ${provider}` : `Cashed out · ${provider}`,
    detail: detail || (onramp ? `Top-up via ${provider}` : `Cash-out to ${provider}`),
    amount,
    value: fiat,
  };
}

export function isDeposit(tx: TransactionDetail): boolean {
  if (tx.kind) return tx.kind === "deposit";
  return tx.type === "transfer" && (tx.transfer?.direction === "in" || tx.asset_flow === "in");
}

/** Prediction-market style price: 0.42 or 42 → "42¢". */
export function cents(value: number | null | undefined, { fromProb = false } = {}): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const c = fromProb ? value * 100 : value;
  return `${Math.round(c)}¢`;
}

const ISSUERS: Record<string, string> = { xstocks: "xStocks", ondo: "Ondo", coinbase: "Coinbase", robinhood: "Robinhood" };

export function issuerLabel(issuer: string | null | undefined): string {
  if (!issuer) return "Native";
  return ISSUERS[issuer] ?? issuer;
}

/** A round per-bucket unit for the density panels, about 1/60th of spot: $1, $2, $5, $10, ... */
export function bucketUnit(spot: number | null | undefined): number {
  if (!spot || !Number.isFinite(spot) || spot <= 0) return 1;
  const raw = spot / 60;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  return Math.max(step, 0.01);
}

/** "AAPL > $360.00 by Fri, Nov 30" */
export function contractLabel(underlying: string, strike: number, resolvesAt: string): string {
  const when = new Date(resolvesAt).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/New_York" });
  return `${underlying} > ${usd(strike)} by ${when}`;
}

/** The probability a view pays on: YES pays when above, so it costs prob; NO costs 1 − prob. */
export function viewProb(side: "yes" | "no", probAbove: number): number {
  return side === "yes" ? probAbove : 1 - probAbove;
}

/** Spot-path change between the first and last point of a series, as a ratio. */
export function seriesChange(values: number[]): { abs: number; ratio: number | null } {
  if (values.length < 2) return { abs: 0, ratio: null };
  const first = values[0]!;
  const last = values[values.length - 1]!;
  return { abs: last - first, ratio: first ? (last - first) / first : null };
}

/** Client-side checks that mirror the server's: at least 8 characters, different from the current one, typed twice. */
export function passwordProblem(current: string, next: string, again: string): string | null {
  if (!current) return "Enter your current password.";
  if (next.length < 8) return "The new password needs at least 8 characters.";
  if (next === current) return "The new password must differ from the current one.";
  if (next !== again) return "The two new passwords don't match.";
  return null;
}

/** The address-book family a chain's addresses belong to: Solana, or EVM for Base and Ethereum. */
export function chainFamily(chain: string | null): "solana" | "evm" {
  return chain === "solana" ? "solana" : "evm";
}

/** A usable live price, or null: a missing, zero or negative price means "no quote", shown as "—", never $0.00. */
export function livePriceOrNull(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? String(value) : null;
}

export const POPULAR_STOCKS = ["AAPL", "NVDA", "TSLA", "MSFT", "AMZN", "GOOGL", "META", "SPY", "QQQ", "COIN", "MSTR", "HOOD", "NFLX", "AMD", "PLTR"];

/** Markets default order: the curated popular names (in that order), then groups with a live price, then the rest. */
export function orderStockGroups<G extends { underlying: string; price: string | null }>(groups: G[], popular: readonly string[] = POPULAR_STOCKS): G[] {
  const rank = (g: G) => {
    const p = popular.indexOf(g.underlying.toUpperCase());
    if (p !== -1) return p;
    return popular.length + (livePriceOrNull(g.price) ? 0 : 1);
  };
  return groups.map((g, i) => ({ g, i, r: rank(g) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.g);
}

export interface BestListing<L> {
  /** The cheapest listing this wallet can order, among those with a live price; null when none qualifies. */
  best: L | null;
  /** Each priced listing's premium over the best, in basis points (0 for the best); null when it can't be compared. */
  spreadBps: Map<string, number | null>;
}

/** Picks the cheapest orderable listing of one underlying and the spread of every other listing against it. */
export function bestListing<L extends { id: string; orderable: boolean; price?: string | null }>(listings: readonly L[]): BestListing<L> {
  let best: L | null = null;
  for (const l of listings) {
    const p = livePriceOrNull(l.price);
    if (!l.orderable || p === null) continue;
    if (best === null || Number(p) < Number(best.price)) best = l;
  }
  const spreadBps = new Map<string, number | null>();
  const base = best ? Number(best.price) : null;
  for (const l of listings) {
    const p = livePriceOrNull(l.price);
    spreadBps.set(l.id, base === null || p === null ? null : Math.round(((Number(p) - base) / base) * 10_000));
  }
  return { best, spreadBps };
}

/**
 * Free cash per chain: each chain's dollar stables (USDC, plus PYUSD and the like, which convert to USDC on the
 * same chain without a transfer), capped by the cash that isn't in jars. `freeTotalUsd` null (jars still
 * loading) means no cap. Chains with no cash are left out.
 */
export function freeCashByChain(
  rows: readonly Pick<Holding, "cash" | "stable" | "chain" | "available">[],
  freeTotalUsd: number | null,
): Record<string, number> {
  const byChain: Record<string, number> = {};
  for (const r of rows) {
    if (!(r.cash || r.stable) || !r.chain) continue;
    const amount = Number(r.available);
    if (Number.isFinite(amount) && amount > 0) byChain[r.chain] = (byChain[r.chain] ?? 0) + amount;
  }
  for (const chain of Object.keys(byChain)) byChain[chain] = freeCashOnChain(byChain[chain]!, freeTotalUsd);
  return byChain;
}

export interface BuyChoice<L> {
  /** The listing a Buy opens: the cheapest orderable one on a chain with free cash, else the cheapest overall. */
  listing: L | null;
  /** The cheapest orderable listing anywhere (what the "best price" badge marks). */
  best: L | null;
  /** True when `listing` sits on a chain where the user has free cash. */
  funded: boolean;
  /** Chains holding free cash, most cash first; non-empty with `funded` false means cash would have to move first. */
  cashChains: string[];
}

/**
 * Which listing a Buy should default to. Prefers the best-priced orderable listing on a chain where the user has
 * free cash, so a buy can settle without moving money; falls back to the best overall (then any orderable listing
 * without a live price). Pure: pass the listings and `freeCashByChain`.
 */
export function chooseBuyListing<L extends { id: string; orderable: boolean; price?: string | null; chain: string | null }>(
  listings: readonly L[],
  cashByChain: Record<string, number>,
): BuyChoice<L> {
  const cashChains = Object.entries(cashByChain)
    .filter(([, usd]) => usd > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([chain]) => chain);
  const hasCash = (l: L) => l.chain !== null && (cashByChain[l.chain] ?? 0) > 0;
  const { best } = bestListing(listings);
  const fundedBest = bestListing(listings.filter(hasCash)).best;
  const listing = fundedBest ?? best ?? listings.find((l) => l.orderable && hasCash(l)) ?? listings.find((l) => l.orderable) ?? null;
  return { listing, best, funded: listing !== null && hasCash(listing), cashChains };
}

/** The line under a Buy button saying which listing it buys and why; null when there's nothing to buy. */
export function buyChoiceNote<L extends { symbol: string; chain: string | null; price?: string | null }>(c: BuyChoice<L>): string | null {
  const l = c.listing;
  if (!l) return null;
  const where = chainName(l.chain) || "its network";
  const cashWhere = c.cashChains.map((ch) => chainName(ch) || ch).join(" and ");
  if (!c.funded) {
    const lead = `Buys ${l.symbol} on ${where}${l === c.best ? ", the best-priced listing" : ""}.`;
    return c.cashChains.length
      ? `${lead} Your cash is on ${cashWhere}: move USDC to ${where} first.`
      : `${lead} Add funds on ${where} to buy it.`;
  }
  if (c.best && c.best !== l) {
    const base = Number(livePriceOrNull(c.best.price));
    const p = Number(livePriceOrNull(l.price));
    const bps = base > 0 && p > 0 ? Math.round(((p - base) / base) * 10_000) : null;
    return `Buys ${l.symbol} on ${where}, the best price where you have cash. ${c.best.symbol} on ${chainName(c.best.chain) || "another network"} is ${
      bps !== null && bps > 0 ? `${formatBps(bps).replace(/^\+/, "")} ` : ""
    }cheaper, but your cash isn't there.`;
  }
  return l === c.best ? `Buys ${l.symbol} on ${where}, the best-priced listing.` : `Buys ${l.symbol} on ${where}.`;
}

/** "+12 bps", "−3 bps", "0 bps". */
export function formatBps(bps: number | null | undefined): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) return "—";
  return `${bps > 0 ? "+" : bps < 0 ? "−" : ""}${Math.abs(bps).toLocaleString("en-US")} bps`;
}

/** Dry-run orders get server ids prefixed "dryrun-"; anything carrying one must be labelled simulated. */
export function isSimulatedOrderId(id: string | null | undefined): boolean {
  return typeof id === "string" && id.startsWith("dryrun-");
}

/** The contract whose strike sits closest to spot (ties go to the lower strike); null when there's nothing to show. */
export function nearestContract<C extends { strike: number }>(contracts: readonly C[] | undefined, spot: number | null | undefined): C | null {
  if (!contracts?.length || spot === null || spot === undefined || !Number.isFinite(spot)) return null;
  let best = contracts[0]!;
  for (const c of contracts) {
    const d = Math.abs(c.strike - spot);
    const bd = Math.abs(best.strike - spot);
    if (d < bd || (d === bd && c.strike < best.strike)) best = c;
  }
  return best;
}

/** "Fri, Nov 30" in New York time, for a resolution timestamp. */
export function resolvesLabel(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/New_York" });
}

/**
 * How much of a buy would come out of jar money. Cash on the ticket's chain is spent, and only free cash (total USDC
 * minus jar allocations) is "yours to trade"; anything beyond it on this chain dips into jars.
 */
export function jarDip({ amountUsd, chainCashUsd, freeCashUsd }: { amountUsd: number; chainCashUsd: number; freeCashUsd: number }): number {
  if (!(amountUsd > 0)) return 0;
  const freeOnChain = Math.max(0, Math.min(chainCashUsd, freeCashUsd));
  const spend = Math.min(amountUsd, Math.max(0, chainCashUsd));
  return Math.max(0, Math.ceil((spend - freeOnChain) * 100 - 1e-6) / 100);
}

/** Cash on one chain that's free to trade: never more than the wallet's free cash overall. */
export function freeCashOnChain(chainCashUsd: number, freeCashUsd: number | null): number {
  return freeCashUsd === null ? chainCashUsd : Math.max(0, Math.min(chainCashUsd, freeCashUsd));
}

/** Progress toward a jar's target, 0–1; null without a target. */
export function jarProgress(allocatedUsd: string, targetUsd: string | null): number | null {
  if (!targetUsd || !(Number(targetUsd) > 0)) return null;
  return Math.max(0, Math.min(1, Number(allocatedUsd) / Number(targetUsd)));
}
