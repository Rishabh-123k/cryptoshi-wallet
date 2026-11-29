import { Hono } from "hono";
import { z } from "zod";
import { isAddressOn } from "../../shared/validation.ts";
import type { AppDeps } from "../app.ts";
import {
  addContact,
  addressBook,
  addWatch,
  DuplicateContact,
  LimitReached,
  removeContact,
  removeWatch,
  updateContact,
  watchlist,
} from "../customers.ts";
import { ApiError, parseJson } from "../http.ts";
import { chunk } from "../prices.ts";
import { gatewayUserId, requireCustomer, type AppEnv } from "../session.ts";
import { TMError } from "../tm/errors.ts";
import type { BalanceItem, MarketDataSelector, TransactionDetail } from "../tm/types.ts";

const SYMBOL = z.string().regex(/^[A-Za-z0-9.\-]{1,24}$/, "must be a token symbol");
const watchBody = z.object({ symbol: SYMBOL });
const contactBody = z.object({
  label: z.string().trim().min(1).max(64),
  address: z.string().trim().min(1).max(64),
  chain_family: z.enum(["solana", "evm"]),
});
const contactPatch = contactBody.partial().refine((p) => Object.keys(p).length > 0, { message: "nothing to change" });

const txQuery = z.object({
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  type: z.string().regex(/^(order|transfer|ramp)(,(order|transfer|ramp))*$/).optional(),
});

// window -> resolution for the portfolio chart; each stays well under a few hundred points.
const HISTORY_WINDOWS: Record<string, string> = { "24h": "1h", "7d": "4h", "30d": "1d", "90d": "1d" };

export type TransactionKind = "buy" | "sell" | "deposit" | "send" | "ramp" | "order";

// A label the UI can show without reading the typed object. Deposits are inbound transfers.
export function transactionKind(tx: TransactionDetail): TransactionKind {
  if (tx.type === "order") return tx.order?.side ?? "order";
  if (tx.type === "transfer") return tx.transfer?.direction === "in" || tx.asset_flow === "in" ? "deposit" : "send";
  return "ramp";
}

function labeled(tx: TransactionDetail) {
  return { ...tx, kind: transactionKind(tx) };
}

// Conductor lists prepared-but-unsigned transfers, while it already leaves unexecuted orders out.
const signed = (tx: TransactionDetail) => tx.transfer?.status !== "awaiting_signature";

function contactError(err: unknown): never {
  if (err instanceof LimitReached) throw new ApiError(400, "invalid_argument", err.message, { code: "limit_reached" });
  if (err instanceof DuplicateContact) throw new ApiError(409, "already_exists", err.message);
  throw err;
}

function checkAddress(chainFamily: "solana" | "evm", address: string) {
  if (!isAddressOn(chainFamily === "solana" ? "solana" : "base", address)) {
    throw new ApiError(400, "invalid_argument", `address: not a valid ${chainFamily === "solana" ? "Solana" : "EVM"} address`);
  }
}

export function walletRoutes({ gateway, assets, prices }: AppDeps) {
  async function holdings(userId: string): Promise<BalanceItem[]> {
    try {
      return (await gateway.portfolio(userId)).balances;
    } catch (err) {
      if (!(err instanceof TMError) || err.status !== 503) throw err;
      return (await gateway.balances(userId)).data;
    }
  }

  // Which underlying a holding tracks (AAPLX → AAPL, CBBTC → BTC), so the web can ask the engine for its odds.
  function withUnderlying<B extends BalanceItem>(b: B): B & { underlying: string | null; asset_class: "crypto" | "stock" | null } {
    const listing = b.asset_id ? assets.byId(b.asset_id) : undefined;
    const entry = listing ? assets.entry(listing) : assets.bySymbol(b.symbol)[0];
    return { ...b, underlying: entry?.underlying ?? null, asset_class: entry?.asset_class ?? null };
  }

  function priceKey(symbol: string) {
    const entry = assets.bySymbol(symbol)[0];
    return { symbol, economic_asset_id: entry?.economic_asset_id ?? null };
  }

  return new Hono<AppEnv>()
    .get("/portfolio", requireCustomer, async (c) => {
      const userId = gatewayUserId(c.var.customer);
      try {
        const portfolio = await gateway.portfolio(userId);
        return c.json({ ...portfolio, balances: portfolio.balances.map(withUnderlying) });
      } catch (err) {
        // Conductor answers 503 when it cannot price the portfolio; quantities are still worth showing.
        if (!(err instanceof TMError) || err.status !== 503) throw err;
        const { data } = await gateway.balances(userId);
        return c.json({ priced: false, balances: data.map(withUnderlying) });
      }
    })
    // Today's holdings revalued along the window's price history. It doesn't replay trades or deposits,
    // so it reads as "what what I hold now was worth then", which the response says in `basis`.
    .get("/portfolio/history", requireCustomer, async (c) => {
      const window = c.req.query("window") ?? "7d";
      const resolution = HISTORY_WINDOWS[window];
      if (!resolution) throw new ApiError(400, "invalid_argument", `window: one of ${Object.keys(HISTORY_WINDOWS).join(", ")}`);
      const rows = (await holdings(gatewayUserId(c.var.customer))).filter((b) => Number(b.total) > 0);

      const stableUsd = rows.filter((b) => b.stable).reduce((sum, b) => sum + Number(b.total), 0);
      const risky = rows.filter((b) => !b.stable);
      const keyOf = (b: BalanceItem) => {
        const listing = b.asset_id ? assets.byId(b.asset_id) : undefined;
        return listing?.economic_asset_id ?? assets.bySymbol(b.symbol)[0]?.economic_asset_id ?? null;
      };
      const qtyByKey = new Map<string, number>();
      for (const b of risky) {
        const key = keyOf(b) ?? `sym:${b.symbol.toUpperCase()}`;
        qtyByKey.set(key, (qtyByKey.get(key) ?? 0) + Number(b.total));
      }
      const ids = [...qtyByKey.keys()].filter((k) => !k.startsWith("sym:"));
      const symbols = [...qtyByKey.keys()].filter((k) => k.startsWith("sym:")).map((k) => k.slice(4));
      const requests: MarketDataSelector[] = [
        ...chunk(ids, 50).map((assetIds) => ({ assetIds })),
        ...chunk(symbols, 50).map((s) => ({ symbols: s })),
      ];
      // Only timestamps every priced holding has a point for, so a gap never reads as a drop in value.
      const series = new Map<string, { value: number; n: number }>();
      let priced = 0;
      const unpriced: string[] = [];
      for (const request of requests) {
        const { results } = await gateway.priceHistoryBatch(request, window, resolution);
        for (const r of results) {
          const qty = (r.asset_id && qtyByKey.get(r.asset_id)) || qtyByKey.get(`sym:${r.symbol.toUpperCase()}`) || 0;
          if (r.error || !r.points?.length) {
            unpriced.push(r.symbol || r.asset_id || "?");
            continue;
          }
          priced++;
          for (const p of r.points) {
            const at = series.get(p.t) ?? { value: stableUsd, n: 0 };
            series.set(p.t, { value: at.value + qty * Number(p.price), n: at.n + 1 });
          }
        }
      }
      const points = [...series.entries()]
        .filter(([, v]) => v.n === priced)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([t, v]) => ({ t, value_usd: v.value.toFixed(2) }));
      if (!points.length && rows.length) points.push({ t: new Date().toISOString(), value_usd: stableUsd.toFixed(2) });
      const first = Number(points[0]?.value_usd ?? 0);
      const last = Number(points.at(-1)?.value_usd ?? 0);
      return c.json({
        window,
        resolution,
        basis: "current_holdings",
        points,
        change_usd: (last - first).toFixed(2),
        change_pct: first ? ((last - first) / first).toFixed(4) : null,
        unpriced,
      });
    })
    .get("/assets", requireCustomer, (c) => {
      const rows = assets.all().map((asset) => ({
        asset_id: asset.id,
        symbol: asset.symbol,
        name: asset.name,
        chain: asset.chain,
        icon: asset.icon,
        ...prices.get(asset.symbol),
        cash: assets.isCash(asset),
      }));
      return c.json(rows);
    })
    .get("/transactions", requireCustomer, async (c) => {
      const q = txQuery.safeParse(c.req.query());
      if (!q.success) throw new ApiError(400, "invalid_argument", "cursor, limit or type is malformed");
      const page = await gateway.listTransactions(gatewayUserId(c.var.customer), {
        cursor: q.data.cursor,
        limit: q.data.limit,
        type: q.data.type?.split(",") as ("order" | "transfer" | "ramp")[] | undefined,
      });
      return c.json({ ...page, data: page.data.filter(signed).map(labeled) });
    })
    .get("/transactions/:id", requireCustomer, async (c) => {
      const id = c.req.param("id");
      const page = await gateway.listTransactions(gatewayUserId(c.var.customer), { id, limit: 1 });
      const tx = page.data.find((t) => t.id === id && signed(t));
      if (!tx) throw new ApiError(404, "not_found", "no such transaction");
      return c.json(labeled(tx));
    })
    .get("/watchlist", requireCustomer, async (c) => {
      const list = watchlist(c.var.customer);
      await prices.want(list.map((w) => priceKey(w.symbol))).catch(() => undefined);
      return c.json(
        list.map((w) => {
          const entry = assets.bySymbol(w.symbol)[0];
          return {
            ...w,
            name: entry?.name ?? null,
            underlying: entry?.underlying ?? w.symbol,
            asset_class: entry?.asset_class ?? null,
            asset_id: entry?.id ?? null,
            ...prices.get(w.symbol),
          };
        }),
      );
    })
    .post("/watchlist", requireCustomer, async (c) => {
      const { symbol } = await parseJson(c, watchBody);
      if (!assets.bySymbol(symbol).length) throw new ApiError(400, "invalid_argument", `symbol: ${symbol.toUpperCase()} is not listed`);
      try {
        return c.json(await addWatch(c.var.customer.id, symbol), 201);
      } catch (err) {
        return contactError(err);
      }
    })
    .delete("/watchlist/:symbol", requireCustomer, async (c) => {
      if (!(await removeWatch(c.var.customer.id, c.req.param("symbol")))) throw new ApiError(404, "not_found", "not on the watchlist");
      return c.body(null, 204);
    })
    .get("/address-book", requireCustomer, (c) => c.json(addressBook(c.var.customer)))
    .post("/address-book", requireCustomer, async (c) => {
      const body = await parseJson(c, contactBody);
      checkAddress(body.chain_family, body.address);
      try {
        return c.json(await addContact(c.var.customer.id, body), 201);
      } catch (err) {
        return contactError(err);
      }
    })
    .patch("/address-book/:id", requireCustomer, async (c) => {
      const patch = await parseJson(c, contactPatch);
      const existing = addressBook(c.var.customer).find((x) => x.id === c.req.param("id"));
      if (!existing) throw new ApiError(404, "not_found", "no such contact");
      checkAddress(patch.chain_family ?? existing.chain_family, patch.address ?? existing.address);
      try {
        return c.json(await updateContact(c.var.customer.id, existing.id, patch));
      } catch (err) {
        return contactError(err);
      }
    })
    .delete("/address-book/:id", requireCustomer, async (c) => {
      if (!(await removeContact(c.var.customer.id, c.req.param("id")))) throw new ApiError(404, "not_found", "no such contact");
      return c.body(null, 204);
    });
}
