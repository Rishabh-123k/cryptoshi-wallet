import { Hono } from "hono";
import { z } from "zod";
import type { AppDeps } from "../app.ts";
import type { AssetItem } from "../tm/types.ts";
import { isAddressOn } from "../../shared/validation.ts";
import { ApiError, dryRunBlocked, nothingToSign, parseJson, positiveDecimal, quoteExpired } from "../http.ts";
import { QuoteCache } from "../pending.ts";
import { gatewayUserId, requireCustomer, type AppEnv } from "../session.ts";
import { stampAll } from "../tm/stamp.ts";

const transferBody = z.object({
  asset_id: z.string().min(1),
  qty: positiveDecimal,
  to: z.string().min(1),
});

type TransferBody = z.infer<typeof transferBody>;

export function transferRoutes({ gateway, assets, guard, idt, prices }: AppDeps) {
  const quotes = new QuoteCache<TransferBody>();
  // Live sends this process has signed, counted against the same total cap as live trades (like ramps' cash-outs).
  let sentUsd = 0;
  let liveQueue: Promise<unknown> = Promise.resolve();

  function serialized<T>(fn: () => Promise<T>): Promise<T> {
    const run = liveQueue.then(fn, fn);
    liveQueue = run.catch(() => undefined);
    return run;
  }

  // A dollar stable counts at $1; anything else at the polled price, or null when there is none.
  function usdOf(asset: AssetItem, qty: string): number | null {
    if (asset.stable) return Number(qty);
    const price = prices.get(asset.symbol).price;
    return price === null ? null : Number(qty) * Number(price);
  }

  const overCap = (usd: number) =>
    new ApiError(400, "invalid_argument", `sends are capped at ${guard.maxOrderUsd} each (this one is about ${usd.toFixed(2)})`, { code: "over_cap" });

  async function prepare(userId: string, { asset_id, qty, to }: TransferBody) {
    const asset = assets.byId(asset_id);
    if (!asset) throw new ApiError(400, "invalid_argument", `asset_id: ${asset_id} cannot be sent from Tensho`);
    if (!isAddressOn(asset.chain, to)) {
      throw new ApiError(400, "invalid_argument", `to: must be a ${asset.chain} address`);
    }
    const usd = usdOf(asset, qty);
    if (usd !== null && usd > guard.maxOrderUsd) throw overCap(usd);

    const created = await gateway.createTransfer(userId, { asset_id: asset.id, qty, to });
    if (!created.payloads?.length) throw nothingToSign();
    return { ...created, payloads: created.payloads };
  }

  return new Hono<AppEnv>()
    .post("/transfers", requireCustomer, async (c) => {
      const customer = c.var.customer;
      const request = await parseJson(c, transferBody);
      const created = await prepare(gatewayUserId(customer), request);
      const preparedAt = quotes.put(created.id, customer.id, request, created.payloads);
      return c.json({
        transfer_id: created.id,
        status: created.status,
        fee: created.fee,
        qty: created.qty,
        prepared_at: new Date(preparedAt).toISOString(),
      });
    })
    .post("/transfers/:id/execute", requireCustomer, async (c) => {
      if (guard.dryRun) throw dryRunBlocked();
      const customer = c.var.customer;
      const userId = gatewayUserId(customer);
      const reviewed = quotes.peek(c.req.param("id"), customer.id);
      if (!reviewed) throw quoteExpired();
      const asset = assets.byId(reviewed.asset_id);
      const usd = asset ? usdOf(asset, reviewed.qty) : null;
      // Live money leaves the wallet here, so the caps must be checkable: an unpriced token isn't sent.
      if (usd === null) {
        throw new ApiError(422, "failed_precondition", "this token has no live price, so the send can't be checked against the caps", {
          code: "unpriced",
        });
      }
      if (usd > guard.maxOrderUsd) throw overCap(usd);

      return serialized(async () => {
        const committed = (await idt.liveTotalUsd()) + sentUsd;
        if (committed + usd > guard.maxTotalUsd) {
          throw new ApiError(
            400,
            "invalid_argument",
            `this would take live money movement to ${(committed + usd).toFixed(2)}, over the ${guard.maxTotalUsd} total cap`,
            { code: "over_total_cap" },
          );
        }
        const transfer = await quotes.signable(c.req.param("id"), customer.id, (request) => prepare(userId, request));
        if (!transfer) throw quoteExpired();

        const signatures = stampAll(transfer.payloads);
        const { status } = await gateway.executeTransfer(userId, transfer.id, signatures);
        sentUsd += usd;
        return c.json({ transfer_id: transfer.id, status });
      });
    })
    .get("/transfers/:id", requireCustomer, async (c) => {
      return c.json(await gateway.getTransfer(gatewayUserId(c.var.customer), c.req.param("id")));
    });
}
