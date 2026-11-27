import { randomBytes, randomUUID } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import type { AppDeps } from "../app.ts";
import { explorerTxUrl } from "../explorer.ts";
import { ApiError, dryRunBlocked, nothingToSign, parseJson, positiveDecimal } from "../http.ts";
import { mapRampError, OFFRAMP_PROVIDERS, ONRAMP_PROVIDERS, providerName } from "../ramps.ts";
import { gatewayUserId, requireCustomer, type AppEnv } from "../session.ts";
import { stampAll } from "../tm/stamp.ts";
import type { RampPaymentMethod, UnsignedPayload } from "../tm/types.ts";

// The gateway takes 0 < amount <= 100000.
const rampAmount = positiveDecimal
  .refine((v) => /^\d+(\.\d{1,2})?$/.test(v), "at most 2 decimals")
  .refine((v) => Number(v) <= 100_000, "at most 100000");

const onrampBody = z.object({
  provider: z.enum(ONRAMP_PROVIDERS),
  amount_usd: rampAmount,
  // The wallet the customer wants it on. The ramp API has no chain parameter yet: True Markets picks the
  // settlement chain and reports it on the ramp, so this is recorded for display, never sent upstream.
  chain: z.enum(["solana", "base"]).optional(),
});

const offrampBody = z.object({
  provider: z.enum(OFFRAMP_PROVIDERS),
  amount_usd: rampAmount,
});

const executeBody = z.object({ confirm_token: z.string().min(1) });

const listQuery = z.object({
  status: z.enum(["pending", "completed", "failed"]).optional(),
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const CONFIRM_TTL_MS = 60_000;
// A Solana payload carries a blockhash that dies after about a minute, so a prepare this old is redone.
const REPREPARE_AFTER_MS = 20_000;
const OFFRAMP_TTL_MS = 30 * 60_000;
const SIMULATED_PREFIX = "dryrun-ramp-";

interface Offramp {
  customerId: string;
  provider: RampPaymentMethod;
  usd: number;
  createdAt: number;
  simulated: boolean;
  // Set by prepare.
  transferId?: string;
  payloads?: UnsignedPayload[];
  preparedAt?: number;
  confirm?: { token: string; issuedAt: number };
}

export function rampRoutes({ gateway, guard, idt }: AppDeps) {
  const offramps = new Map<string, Offramp>();
  // Live cash-outs this process has sent, counted against the same total cap as live trades.
  let offrampedUsd = 0;
  let liveQueue: Promise<unknown> = Promise.resolve();

  function serialized<T>(fn: () => Promise<T>): Promise<T> {
    const run = liveQueue.then(fn, fn);
    liveQueue = run.catch(() => undefined);
    return run;
  }

  function sweep() {
    const now = Date.now();
    for (const [id, o] of offramps) if (now - o.createdAt > OFFRAMP_TTL_MS) offramps.delete(id);
  }

  const overCap = (usd: number) =>
    new ApiError(400, "invalid_argument", `cash-outs are capped at $${guard.maxOrderUsd} each (this one is $${usd.toFixed(2)})`, { code: "over_cap" });

  const notFound = () => new ApiError(404, "not_found", "no such cash-out in progress; start it again", { code: "ramp_not_found" });

  function mine(id: string, customerId: string): Offramp {
    const o = offramps.get(id);
    if (!o || o.customerId !== customerId) throw notFound();
    return o;
  }

  async function prepareUpstream(userId: string, rampId: string, o: Offramp) {
    const prepared = await gateway.prepareRamp(userId, rampId).catch((err: unknown) => {
      throw mapRampError(err, o.provider, "offramp");
    });
    if (!prepared.payloads?.length) throw nothingToSign();
    o.transferId = prepared.transfer_id;
    o.payloads = prepared.payloads;
    o.preparedAt = Date.now();
  }

  return new Hono<AppEnv>()
    .get("/ramps", requireCustomer, async (c) => {
      const q = listQuery.safeParse(c.req.query());
      if (!q.success) throw new ApiError(400, "invalid_argument", "status, cursor or limit is malformed");
      return c.json(await gateway.listRamps(gatewayUserId(c.var.customer), q.data));
    })
    .get("/ramps/:id", requireCustomer, async (c) => {
      const id = c.req.param("id");
      if (id.startsWith(SIMULATED_PREFIX)) {
        const o = mine(id, c.var.customer.id);
        return c.json({ id, status: "simulated", direction: "offramp", payment_method: o.provider, amount: o.usd.toFixed(2), simulated: true });
      }
      return c.json(await gateway.getRamp(gatewayUserId(c.var.customer), id));
    })
    // Buy USDC with fiat. Nothing is signed from the wallet: the customer pays on the provider's page.
    .post("/ramps/onramp", requireCustomer, async (c) => {
      const body = await parseJson(c, onrampBody);
      const created = await gateway
        .createRamp(gatewayUserId(c.var.customer), {
          payment_method: body.provider,
          direction: "onramp",
          amount: body.amount_usd,
          channel: "web",
        })
        .catch((err: unknown) => {
          throw mapRampError(err, body.provider, "onramp");
        });
      return c.json(
        {
          ramp_id: created.id,
          redirect_url: created.redirect_url,
          provider: body.provider,
          provider_name: providerName(body.provider),
          amount_usd: body.amount_usd,
          requested_chain: body.chain ?? null,
          status: "created",
        },
        201,
      );
    })
    // Sell USDC for fiat: create → finish the provider page → prepare (confirm token) → execute.
    .post("/ramps/offramp", requireCustomer, async (c) => {
      const customer = c.var.customer;
      const body = await parseJson(c, offrampBody);
      const usd = Number(body.amount_usd);
      if (usd > guard.maxOrderUsd) throw overCap(usd);
      sweep();

      if (guard.dryRun) {
        const id = `${SIMULATED_PREFIX}${randomUUID()}`;
        offramps.set(id, { customerId: customer.id, provider: body.provider, usd, createdAt: Date.now(), simulated: true });
        return c.json(
          {
            ramp_id: id,
            redirect_url: null,
            provider: body.provider,
            provider_name: providerName(body.provider),
            amount_usd: body.amount_usd,
            status: "simulated",
            simulated: { reason: "DRY_RUN is on, so no cash-out was created with True Markets and nothing will be signed or sent." },
          },
          201,
        );
      }

      const created = await gateway
        .createRamp(gatewayUserId(customer), { payment_method: body.provider, direction: "offramp", amount: body.amount_usd, channel: "web" })
        .catch((err: unknown) => {
          throw mapRampError(err, body.provider, "offramp");
        });
      if (created.bridge_plan) {
        // Moving funds across chains first would be a second signed movement; refuse it rather than sign it implicitly.
        const s = created.bridge_plan.shortfall;
        throw new ApiError(
          422,
          "failed_precondition",
          `${s.amount} ${s.asset_symbol} would first have to be bridged onto the settlement chain. Move USDC to that chain yourself, then cash out again.`,
          { code: "bridge_required" },
        );
      }
      offramps.set(created.id, { customerId: customer.id, provider: body.provider, usd, createdAt: Date.now(), simulated: false });
      return c.json(
        {
          ramp_id: created.id,
          redirect_url: created.redirect_url,
          provider: body.provider,
          provider_name: providerName(body.provider),
          amount_usd: body.amount_usd,
          status: "created",
          simulated: null,
        },
        201,
      );
    })
    // After the provider page: the unsigned transfer to the provider, plus a confirmation that dies in 60 s.
    .post("/ramps/:id/prepare", requireCustomer, async (c) => {
      const customer = c.var.customer;
      const id = c.req.param("id");
      const o = mine(id, customer.id);
      if (!o.simulated) {
        if (guard.dryRun) throw dryRunBlocked();
        await prepareUpstream(gatewayUserId(customer), id, o);
      }
      const token = randomBytes(16).toString("hex");
      o.confirm = { token, issuedAt: Date.now() };
      return c.json({
        ramp_id: id,
        transfer_id: o.transferId ?? null,
        amount_usd: o.usd.toFixed(2),
        provider: o.provider,
        simulated: o.simulated,
        confirm: { token, expires_at: new Date(o.confirm.issuedAt + CONFIRM_TTL_MS).toISOString(), usd_amount: o.usd },
      });
    })
    .post("/ramps/:id/execute", requireCustomer, async (c) => {
      const customer = c.var.customer;
      const id = c.req.param("id");
      const { confirm_token } = await parseJson(c, executeBody);
      const o = mine(id, customer.id);
      if (!o.confirm) throw new ApiError(409, "failed_precondition", "review the cash-out first", { code: "quote_stale" });
      if (confirm_token !== o.confirm.token) {
        throw new ApiError(403, "permission_denied", "confirmation token doesn't match this cash-out", { code: "confirm_invalid" });
      }
      if (Date.now() - o.confirm.issuedAt > CONFIRM_TTL_MS) {
        o.confirm = undefined;
        throw new ApiError(409, "failed_precondition", "confirmation expired after 60 seconds, review again", { code: "quote_stale" });
      }
      o.confirm = undefined;
      if (o.simulated) {
        offramps.delete(id);
        return c.json({ ramp_id: id, status: "dry_run" });
      }
      if (guard.dryRun) throw dryRunBlocked();

      return serialized(async () => {
        const committed = (await idt.liveTotalUsd()) + offrampedUsd;
        if (committed + o.usd > guard.maxTotalUsd) {
          throw new ApiError(
            400,
            "invalid_argument",
            `this would take live money movement to $${(committed + o.usd).toFixed(2)}, over the $${guard.maxTotalUsd} total cap`,
            { code: "over_total_cap" },
          );
        }
        const userId = gatewayUserId(customer);
        if (!o.payloads || !o.transferId || Date.now() - (o.preparedAt ?? 0) > REPREPARE_AFTER_MS) await prepareUpstream(userId, id, o);
        offramps.delete(id);
        const sent = await gateway.executeRamp(userId, id, o.transferId!, stampAll(o.payloads!)).catch((err: unknown) => {
          throw mapRampError(err, o.provider, "offramp");
        });
        offrampedUsd += o.usd;
        return c.json({ ramp_id: id, status: "pending", tx_hash: sent.tx_hash, explorer_url: explorerTxUrl(sent.chain, sent.tx_hash) ?? null });
      });
    });
}
