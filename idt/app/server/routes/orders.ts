import { randomBytes, randomUUID } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import type { AppDeps } from "../app.ts";
import type { CatalogEntry } from "../assets.ts";
import { explorerTxUrl } from "../explorer.ts";
import { ApiError, dryRunBlocked, nothingToSign, parseJson, positiveDecimal, quoteExpired } from "../http.ts";
import type { TradeView } from "../idt.ts";
import { QuoteCache } from "../pending.ts";
import { gatewayUserId, requireCustomer, type AppEnv } from "../session.ts";
import { stampAll } from "../tm/stamp.ts";
import type { AssetAvailability, AssetItem, OrderDetail, UnsignedPayload } from "../tm/types.ts";
import {
  countryRestricted,
  mapOrderError,
  mapQuoteError,
  marketUnavailable,
  quoteIssue,
  SIMULATE_ON,
  stocksAllowed,
  unfunded,
  viewToOrder,
} from "../trading.ts";

const viewSchema = z.object({
  underlying: z.string().regex(/^[A-Za-z0-9.]{1,12}$/, "must be a ticker"),
  strike: z.number().positive(),
  side: z.enum(["yes", "no"]),
  prob: z.number().min(0).max(1),
  resolves_at: z.iso.datetime({ offset: true }),
  source: z.enum(["market", "model"]),
});

// With a view, `amount` is the USD stake and the side comes from the view (a side sent too must agree).
const orderBody = z
  .object({
    asset_id: z.string().min(1),
    side: z.enum(["buy", "sell"]).optional(),
    amount: positiveDecimal,
    view: viewSchema.optional(),
  })
  .refine((b) => b.side !== undefined || b.view !== undefined, { message: "side is required without a view", path: ["side"] });

const evidenceSchema = z.object({
  version: z.string().min(1),
  snapshot_id: z.string().min(1),
  event_id: z.string().min(1).nullish(),
  cited_post_ids: z.array(z.string()).max(20).default([]),
  rationale: z.string().max(1000).optional(),
});

// Evidence is required only for assets that have stored ladder snapshots (BTC, ETH).
const executeBody = z.object({
  confirm_token: z.string().min(1),
  evidence: evidenceSchema.optional(),
  rationale: z.string().max(1000).optional(),
});

const cancelExecuteBody = z.object({ confirm_token: z.string().min(1) });

const listQuery = z.object({
  status: z.string().regex(/^[a-z_,]+$/).optional(),
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

// What prepare runs on, cached so a stale quote is re-prepared from exactly what was reviewed.
interface OrderRequest {
  asset_id: string;
  side: "buy" | "sell";
  amount: string;
}

// Spec: a confirmation dies after 60s, or as soon as a newer snapshot changes the evidence it was shown with.
const CONFIRM_TTL_MS = 60_000;
const ORDER_TERMINAL = new Set(["complete", "failed", "canceled"]);
const CANCELLABLE = new Set(["pending", "active"]);
const AVAILABILITY_TTL_MS = 10 * 60_000;

interface Confirmation {
  token: string;
  customerId: string;
  issuedAt: number;
  // Evidence asset (BTC/ETH) or null when the listing has no stored snapshots.
  asset: string | null;
  underlying: string;
  symbol: string;
  assetClass: "crypto" | "stock";
  version: string | null;
  side: "buy" | "sell";
  usd: number;
  quote: unknown;
  view: TradeView | null;
}

interface CancelConfirmation {
  token: string;
  customerId: string;
  issuedAt: number;
  payloads: UnsignedPayload[];
}

const evidenceChanged = (message = "A newer snapshot landed after you reviewed this trade. Review the evidence again.") =>
  new ApiError(409, "failed_precondition", message, { code: "evidence_changed" });

export function orderRoutes({ gateway, assets, guard, idt, prices }: AppDeps) {
  const quotes = new QuoteCache<OrderRequest>();
  const confirmations = new Map<string, Confirmation>();
  const cancels = new Map<string, CancelConfirmation>();
  const tradeByOrder = new Map<string, string>();
  let liveQueue: Promise<unknown> = Promise.resolve();
  let availability: { at: number; value: AssetAvailability } | null = null;

  // Live executes run one at a time so two orders can't both pass the cumulative cap check.
  function serialized<T>(fn: () => Promise<T>): Promise<T> {
    const run = liveQueue.then(fn, fn);
    liveQueue = run.catch(() => undefined);
    return run;
  }

  const overCap = (usd: number) =>
    new ApiError(400, "invalid_argument", `orders are capped at $${guard.maxOrderUsd} (this one is about $${usd.toFixed(2)})`, {
      code: "over_cap",
    });

  // The allowlist: only catalog listings the wallet can actually fund and sign for.
  function gate(assetId: string): { asset: AssetItem; entry: CatalogEntry } {
    const asset = assets.byId(assetId);
    if (!asset) throw new ApiError(400, "invalid_argument", `asset_id: ${assetId} is not offered for trading`, { code: "not_tradeable" });
    const entry = assets.entry(asset);
    if (!entry.orderable) {
      throw new ApiError(400, "invalid_argument", `${asset.symbol} can't be traded here: ${entry.unavailable_reason}`, { code: "not_tradeable" });
    }
    return { asset, entry };
  }

  // Availability resolves this server's country. If it can't be read, the venue's own 403 still guards.
  async function checkRestrictions(entry: CatalogEntry): Promise<void> {
    if (entry.asset_class !== "stock") return;
    if (!availability || Date.now() - availability.at > AVAILABILITY_TTL_MS) {
      const value = await gateway.availability().catch(() => null);
      if (!value) return;
      availability = { at: Date.now(), value };
    }
    if (!stocksAllowed(availability.value)) throw countryRestricted(availability.value.country);
  }

  async function priceOf(entry: CatalogEntry): Promise<number | null> {
    await prices.want([{ symbol: entry.symbol, economic_asset_id: entry.economic_asset_id }]).catch(() => undefined);
    const polled = Number(prices.get(entry.symbol).price);
    if (polled > 0) return polled;
    const history = await gateway.priceHistory(entry.symbol, "1h", "5m").catch(() => null);
    const last = Number(history?.points.at(-1)?.price);
    return last > 0 ? last : null;
  }

  async function prepare(userId: string, { asset_id, side, amount }: OrderRequest) {
    const { asset, entry } = gate(asset_id);
    // A buy is sized in USDC, so it can be checked before anything is created upstream.
    if (side === "buy" && Number(amount) > guard.maxOrderUsd) throw overCap(Number(amount));
    await checkRestrictions(entry);

    const created = await gateway
      .createOrder(userId, {
        asset_id: asset.id,
        ...(asset.chain && { chain: asset.chain }),
        side,
        qty: amount,
        qty_unit: side === "buy" ? "quote" : "base",
      })
      .catch((err: unknown) => {
        throw mapQuoteError(err);
      });
    // The gateway answers an order it can't fund with 201 and an empty order_id.
    if (!created.order_id) throw unfunded();
    const issue = created.quote?.issues?.[0];
    if (issue) throw quoteIssue(issue);
    const usd = side === "buy" ? Number(amount) : Number(created.quote?.qty_out);
    if (side === "sell") {
      if (!Number.isFinite(usd)) throw new ApiError(422, "failed_precondition", "couldn't value this sale against the order cap");
      if (usd > guard.maxOrderUsd) throw overCap(usd);
    }
    if (!created.payloads?.length) throw nothingToSign();
    return { ...created, id: created.order_id, payloads: created.payloads, usd };
  }

  // DRY_RUN only. BTC/ETH price from a CeFi quote (as before); everything else from the market-data mid.
  async function simulate({ asset_id, side, amount }: OrderRequest) {
    const { asset, entry } = gate(asset_id);
    const evidenceAsset = idt.assetFor(asset.symbol);
    if (evidenceAsset) {
      const usd = side === "buy" ? Number(amount) : Number(amount) * (await idt.cefiQuote(evidenceAsset, "sell", 10)).price;
      if (usd > guard.maxOrderUsd) throw overCap(usd);
      const q = await idt.cefiQuote(evidenceAsset, side, usd);
      return { usd, source: q.source, price: q.price, fee: q.fee ?? "0" };
    }
    const price = await priceOf(entry);
    if (!price) throw marketUnavailable("no price to simulate against");
    const usd = side === "buy" ? Number(amount) : Number(amount) * price;
    if (usd > guard.maxOrderUsd) throw overCap(usd);
    return { usd, source: "True Markets market-data mid (simulated, fee not included)", price, fee: "0" };
  }

  async function simulated(request: OrderRequest, symbol: string) {
    const sim = await simulate(request);
    return {
      id: `dryrun-${randomUUID()}`,
      status: "simulated",
      usd: sim.usd,
      source: sim.source,
      quote: {
        base_asset: symbol,
        quote_asset: "USDC",
        qty: request.amount,
        qty_out: request.side === "buy" ? (sim.usd / sim.price).toFixed(8) : sim.usd.toFixed(2),
        fee: sim.fee,
        fee_asset: "USDC",
      },
    };
  }

  function issueConfirmation(orderId: string, c: Omit<Confirmation, "token" | "issuedAt">): Confirmation {
    const now = Date.now();
    for (const [key, entry] of confirmations) {
      if (now - entry.issuedAt > 5 * CONFIRM_TTL_MS) confirmations.delete(key);
    }
    const confirmation = { ...c, token: randomBytes(16).toString("hex"), issuedAt: now };
    confirmations.set(orderId, confirmation);
    return confirmation;
  }

  async function settle(tradeId: string, update: { status: string; order_id?: string; error?: string }) {
    await idt.updateTrade(tradeId, update).catch((err: unknown) => console.error(`journal update failed for ${tradeId}`, err));
  }

  function withSymbols(order: OrderDetail) {
    const chain = order.asset_id ? assets.byId(order.asset_id)?.chain : undefined;
    return {
      ...order,
      asset_symbol: order.asset_symbol ?? assets.symbolOf(order.base_asset),
      explorer_url: order.explorer_url ?? explorerTxUrl(chain, order.tx_hash),
    };
  }

  return new Hono<AppEnv>()
    .get("/orders", requireCustomer, async (c) => {
      const q = listQuery.safeParse(c.req.query());
      if (!q.success) throw new ApiError(400, "invalid_argument", "status, cursor or limit is malformed");
      const page = await gateway
        .listOrders(gatewayUserId(c.var.customer), { status: q.data.status?.split(","), cursor: q.data.cursor, limit: q.data.limit })
        .catch((err: unknown) => {
          throw mapOrderError(err);
        });
      return c.json({ ...page, data: page.data.map(withSymbols) });
    })
    .post("/orders", requireCustomer, async (c) => {
      const customer = c.var.customer;
      const body = await parseJson(c, orderBody);
      const { asset, entry } = gate(body.asset_id);
      const userId = gatewayUserId(customer);

      let request: OrderRequest;
      if (body.view) {
        const view = body.view;
        const holding =
          view.side === "no"
            ? (await gateway.balances(userId)).data.find(
                (b) => b.asset_id === asset.id || (b.symbol.toUpperCase() === asset.symbol.toUpperCase() && b.chain === asset.chain),
              )
            : undefined;
        const mapped = viewToOrder(view, {
          underlying: entry.underlying,
          stakeUsd: body.amount,
          decimals: asset.decimals,
          price: view.side === "no" ? await priceOf(entry) : null,
          holding,
        });
        if (body.side && body.side !== mapped.side) {
          throw new ApiError(400, "invalid_argument", `side: a ${view.side.toUpperCase()} view is a ${mapped.side}`, { code: "view_mismatch" });
        }
        // The cap is on the USD stake either way.
        if (Number(body.amount) > guard.maxOrderUsd) throw overCap(Number(body.amount));
        request = { asset_id: asset.id, ...mapped };
      } else {
        request = { asset_id: asset.id, side: body.side!, amount: body.amount };
      }

      let created: { id: string; status?: string; usd: number };
      let quote: unknown;
      let simulatedInfo: { reason: string; code: string | null; source: string } | null = null;
      let preparedAt = Date.now();
      try {
        const real = await prepare(userId, request);
        preparedAt = quotes.put(real.id, customer.id, request, real.payloads);
        created = real;
        quote = real.quote && {
          ...real.quote,
          base_asset: assets.symbolOf(real.quote.base_asset),
          quote_asset: assets.symbolOf(real.quote.quote_asset),
          fee_asset: assets.symbolOf(real.quote.fee_asset),
        };
      } catch (err) {
        // Dry run only: an order the wallet can't fill (unfunded, restricted country, no quote) is priced
        // from a simulated quote instead, labeled as simulated, and never cached for signing.
        const code = err instanceof ApiError ? err.code : undefined;
        const simulatable = err instanceof ApiError && (err.status === 422 || (code !== undefined && SIMULATE_ON.has(code)));
        if (!(guard.dryRun && simulatable)) throw err;
        const sim = await simulated(request, asset.symbol);
        created = sim;
        quote = sim.quote;
        simulatedInfo = { reason: err.message, code: code ?? null, source: sim.source };
      }
      const evidenceAsset = idt.assetFor(asset.symbol) ?? null;
      const version = evidenceAsset ? await idt.evidenceVersion(evidenceAsset).catch(() => null) : null;
      const confirm = issueConfirmation(created.id, {
        customerId: customer.id,
        asset: evidenceAsset,
        underlying: entry.underlying,
        symbol: asset.symbol,
        assetClass: entry.asset_class,
        version,
        side: request.side,
        usd: created.usd,
        quote,
        view: body.view ?? null,
      });
      return c.json({
        order_id: created.id,
        status: created.status,
        side: request.side,
        amount: request.amount,
        quote,
        simulated: simulatedInfo,
        view: body.view ?? null,
        prepared_at: new Date(preparedAt).toISOString(),
        confirm: {
          token: confirm.token,
          expires_at: new Date(confirm.issuedAt + CONFIRM_TTL_MS).toISOString(),
          evidence_asset: confirm.asset,
          evidence_version: version,
          // Evidence is optional: a plain buy/sell needs none. BTC/ETH may attach a ladder snapshot (evidence_available).
          evidence_required: false,
          evidence_available: confirm.asset !== null,
          usd_amount: created.usd,
        },
      });
    })
    .post("/orders/:id/execute", requireCustomer, async (c) => {
      const customer = c.var.customer;
      const orderId = c.req.param("id");
      const confirm = confirmations.get(orderId);
      if (!confirm || confirm.customerId !== customer.id) throw quoteExpired();

      const { confirm_token, evidence, rationale } = await parseJson(c, executeBody);
      if (confirm_token !== confirm.token) {
        throw new ApiError(403, "permission_denied", "confirmation token doesn't match this quote", { code: "confirm_invalid" });
      }
      if (Date.now() - confirm.issuedAt > CONFIRM_TTL_MS) {
        confirmations.delete(orderId);
        throw new ApiError(409, "failed_precondition", "confirmation expired after 60 seconds, review again", { code: "quote_stale" });
      }
      // Evidence is optional. When the customer attached a ladder snapshot it must match the reviewed version.
      if (evidence) {
        if (!confirm.asset) {
          throw new ApiError(400, "invalid_argument", "evidence: this token has no prediction-market ladders to attach");
        }
        if (!confirm.version) throw evidenceChanged("There's no stored snapshot to journal this trade against yet.");
        if (evidence.version !== confirm.version || (await idt.evidenceVersion(confirm.asset)) !== confirm.version) {
          confirmations.delete(orderId);
          throw evidenceChanged();
        }
      }
      confirmations.delete(orderId);

      const tradeId = randomUUID().replaceAll("-", "");
      const record = {
        trade_id: tradeId,
        customer_id: customer.id,
        asset: confirm.asset ?? confirm.underlying,
        symbol: confirm.symbol,
        asset_class: confirm.assetClass,
        view: confirm.view,
        side: confirm.side,
        usd_amount: confirm.usd,
        quote: confirm.quote,
        order_id: orderId,
        version: evidence ? confirm.version : null,
        snapshot_id: evidence ? evidence.snapshot_id : null,
        event_id: evidence?.event_id ?? null,
        cited_post_ids: evidence?.cited_post_ids ?? [],
        rationale: evidence?.rationale ?? rationale,
      };

      if (guard.dryRun) {
        await idt.recordTrade({ ...record, status: "dry_run", dry_run: true });
        return c.json({ order_id: orderId, status: "dry_run", trade_id: tradeId });
      }

      return serialized(async () => {
        const committed = await idt.liveTotalUsd();
        if (committed + confirm.usd > guard.maxTotalUsd) {
          throw new ApiError(
            400,
            "invalid_argument",
            `this would take live trading to $${(committed + confirm.usd).toFixed(2)}, over the $${guard.maxTotalUsd} total cap`,
            { code: "over_total_cap" },
          );
        }
        // Journal first: if the journal is unreachable, nothing gets signed.
        await idt.recordTrade({ ...record, status: "executing", dry_run: false });

        const userId = gatewayUserId(customer);
        try {
          const order = await quotes.signable(orderId, customer.id, (request) => prepare(userId, request));
          if (!order) {
            await settle(tradeId, { status: "rejected", error: "quote expired before signing" });
            throw quoteExpired();
          }
          const { status } = await gateway.executeOrder(userId, order.id, stampAll(order.payloads));
          tradeByOrder.set(order.id, tradeId);
          await settle(tradeId, { status: status ?? "pending", order_id: order.id });
          return c.json({ order_id: order.id, status, trade_id: tradeId });
        } catch (err) {
          if (!(err instanceof ApiError && err.code === "quote_stale" && err.message === quoteExpired().message)) {
            await settle(tradeId, { status: "failed", error: err instanceof Error ? err.message : String(err) });
          }
          throw mapOrderError(err);
        }
      });
    })
    .get("/orders/:id", requireCustomer, async (c) => {
      const orderId = c.req.param("id");
      const order = await gateway.getOrder(gatewayUserId(c.var.customer), orderId);
      const tradeId = tradeByOrder.get(orderId);
      if (tradeId && order.status && ORDER_TERMINAL.has(order.status)) {
        tradeByOrder.delete(orderId);
        await settle(tradeId, { status: order.status, error: order.failure_reason ?? undefined });
      }
      // Conductor's single-order read omits the chain, so it never builds the explorer link its list reads carry.
      const chain = order.asset_id ? assets.byId(order.asset_id)?.chain : undefined;
      return c.json({ ...order, explorer_url: order.explorer_url ?? explorerTxUrl(chain, order.tx_hash) });
    })
    // Prepare a cancel. A CeFi cancel takes effect on this very call, so under DRY_RUN nothing is sent upstream.
    .post("/orders/:id/cancel", requireCustomer, async (c) => {
      const customer = c.var.customer;
      const orderId = c.req.param("id");
      const userId = gatewayUserId(customer);
      const order = await gateway.getOrder(userId, orderId);
      if (!CANCELLABLE.has(order.status)) {
        throw new ApiError(422, "failed_precondition", `this order is ${order.status}, so there is nothing to cancel`, { code: "order_not_open" });
      }
      if (guard.dryRun) {
        return c.json({ order_id: orderId, status: "dry_run", needs_signature: false, message: "DRY_RUN is on, so the cancel was not sent." });
      }
      const res = await gateway.cancelOrder(userId, orderId).catch((err: unknown) => {
        throw mapOrderError(err);
      });
      if (!res?.payloads?.length) return c.json({ order_id: orderId, status: "cancel_requested", needs_signature: false });
      const token = randomBytes(16).toString("hex");
      cancels.set(orderId, { token, customerId: customer.id, issuedAt: Date.now(), payloads: res.payloads });
      return c.json({
        order_id: orderId,
        status: "awaiting_signature",
        needs_signature: true,
        confirm: { token, expires_at: new Date(Date.now() + CONFIRM_TTL_MS).toISOString() },
      });
    })
    .post("/orders/:id/cancel/execute", requireCustomer, async (c) => {
      const customer = c.var.customer;
      const orderId = c.req.param("id");
      const { confirm_token } = await parseJson(c, cancelExecuteBody);
      if (guard.dryRun) throw dryRunBlocked();
      const pending = cancels.get(orderId);
      if (!pending || pending.customerId !== customer.id || Date.now() - pending.issuedAt > CONFIRM_TTL_MS) {
        cancels.delete(orderId);
        throw new ApiError(409, "failed_precondition", "cancel expired, request it again", { code: "quote_stale" });
      }
      if (confirm_token !== pending.token) {
        throw new ApiError(403, "permission_denied", "confirmation token doesn't match this cancel", { code: "confirm_invalid" });
      }
      cancels.delete(orderId);
      const { status } = await gateway.executeCancel(gatewayUserId(customer), orderId, stampAll(pending.payloads)).catch((err: unknown) => {
        throw mapOrderError(err);
      });
      return c.json({ order_id: orderId, status });
    });
}
