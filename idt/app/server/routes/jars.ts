import { Hono } from "hono";
import {
  centsToUsd,
  jarCreateSchema,
  jarMoveSchema,
  jarPatchSchema,
  isStableCash,
  jarTotals,
  MAX_JARS,
  toCents,
  type JarTotals,
} from "../../shared/validation.ts";
import type { AppDeps } from "../app.ts";
import { addJar, jars, LimitReached, removeJar, updateJar, type Customer, type Jar } from "../customers.ts";
import { ApiError, parseJson } from "../http.ts";
import { gatewayUserId, requireCustomer, type AppEnv } from "../session.ts";

/**
 * Jars are a ledger allocation over the wallet's stablecoin cash (USDC, PYUSD, …): nothing moves on-chain. The
 * invariant is checked whenever money goes into a jar: total allocations may never exceed that cash across chains.
 * Jars draw on non-USDC stables first, so USDC (what trades settle in) stays free for trading as long as possible;
 * the web ticket's min(chain USDC, cash − allocated) gives exactly that.
 *
 * Cash can still drop below what's allocated afterwards (a trade or send spends it). Allocations are then left as
 * they are, never shrunk silently, and the response flags `over_allocated_usd` (and each jar's `covered_usd`, its
 * proportional share of the cash that's left). The UI shows the gap; moving money out of a jar always works.
 */
export function jarView(jar: Jar, totals: JarTotals) {
  const coverage = totals.allocated_cents > 0 ? Math.min(1, totals.cash_cents / totals.allocated_cents) : 1;
  return {
    id: jar.id,
    name: jar.name,
    emoji: jar.emoji,
    color: jar.color,
    target_usd: jar.target_cents === null ? null : centsToUsd(jar.target_cents),
    target_date: jar.target_date,
    allocated_usd: centsToUsd(jar.allocated_cents),
    covered_usd: centsToUsd(Math.floor(jar.allocated_cents * coverage)),
    created_at: jar.created_at,
    updated_at: jar.updated_at,
  };
}

export function jarsSummary(list: Jar[], cashCents: number) {
  const totals = jarTotals(
    cashCents,
    list.map((j) => j.allocated_cents),
  );
  return {
    cash_usd: centsToUsd(totals.cash_cents),
    allocated_usd: centsToUsd(totals.allocated_cents),
    available_usd: centsToUsd(totals.available_cents),
    over_allocated_usd: centsToUsd(totals.over_allocated_cents),
    jars: list.map((j) => jarView(j, totals)),
  };
}

const notFound = () => new ApiError(404, "not_found", "no such jar");

export function jarRoutes({ gateway }: AppDeps) {
  // Spendable stablecoin cash across every chain (held funds in open orders don't count).
  async function cashCents(customer: Customer): Promise<number> {
    const { data } = await gateway.balances(gatewayUserId(customer));
    return data.filter(isStableCash).reduce((sum, b) => sum + toCents(b.available), 0);
  }

  function insufficient(wantCents: number, availableCents: number): ApiError {
    return new ApiError(
      422,
      "failed_precondition",
      `only $${centsToUsd(availableCents)} of cash is free to put in a jar (asked for $${centsToUsd(wantCents)})`,
      { code: "insufficient_cash" },
    );
  }

  return new Hono<AppEnv>()
    .get("/jars", requireCustomer, async (c) => c.json(jarsSummary(jars(c.var.customer), await cashCents(c.var.customer))))
    .post("/jars", requireCustomer, async (c) => {
      const body = await parseJson(c, jarCreateSchema);
      const customer = c.var.customer;
      const initial = body.initial_usd ? toCents(body.initial_usd) : 0;
      if (initial > 0) {
        const cash = await cashCents(customer);
        const totals = jarTotals(cash, jars(customer).map((j) => j.allocated_cents));
        if (initial > totals.available_cents) throw insufficient(initial, totals.available_cents);
      }
      try {
        const jar = addJar(
          customer.id,
          {
            name: body.name,
            emoji: body.emoji ?? null,
            color: body.color ?? null,
            target_cents: body.target_usd ? toCents(body.target_usd) : null,
            target_date: body.target_date ?? null,
            allocated_cents: initial,
          },
          MAX_JARS,
        );
        return c.json(jarView(jar, jarTotals(await cashCents(customer), jars(customer).map((j) => j.allocated_cents))), 201);
      } catch (err) {
        if (err instanceof LimitReached) throw new ApiError(400, "invalid_argument", err.message, { code: "limit_reached" });
        throw err;
      }
    })
    .patch("/jars/:id", requireCustomer, async (c) => {
      const patch = await parseJson(c, jarPatchSchema);
      const customer = c.var.customer;
      const updated = updateJar(customer.id, c.req.param("id"), {
        ...(patch.name !== undefined && { name: patch.name }),
        ...(patch.emoji !== undefined && { emoji: patch.emoji ?? null }),
        ...(patch.color !== undefined && { color: patch.color ?? null }),
        ...(patch.target_usd !== undefined && { target_cents: patch.target_usd ? toCents(patch.target_usd) : null }),
        ...(patch.target_date !== undefined && { target_date: patch.target_date ?? null }),
      });
      if (!updated) throw notFound();
      return c.json(jarView(updated, jarTotals(await cashCents(customer), jars(customer).map((j) => j.allocated_cents))));
    })
    .delete("/jars/:id", requireCustomer, (c) => {
      if (!removeJar(c.var.customer.id, c.req.param("id"))) throw notFound();
      return c.body(null, 204);
    })
    .post("/jars/:id/move", requireCustomer, async (c) => {
      const { amount, direction } = await parseJson(c, jarMoveSchema);
      const customer = c.var.customer;
      const jar = jars(customer).find((j) => j.id === c.req.param("id"));
      if (!jar) throw notFound();
      const cents = toCents(amount);
      let next: number;
      if (direction === "in") {
        const totals = jarTotals(await cashCents(customer), jars(customer).map((j) => j.allocated_cents));
        if (cents > totals.available_cents) throw insufficient(cents, totals.available_cents);
        next = jar.allocated_cents + cents;
      } else {
        if (cents > jar.allocated_cents) {
          throw new ApiError(422, "failed_precondition", `${jar.name} only holds $${centsToUsd(jar.allocated_cents)}`, { code: "insufficient_jar" });
        }
        next = jar.allocated_cents - cents;
      }
      updateJar(customer.id, jar.id, { allocated_cents: next });
      return c.json(jarsSummary(jars(customer), await cashCents(customer)));
    });
}
