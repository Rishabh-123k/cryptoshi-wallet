import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { underlyingOf, type AssetCatalog, type CatalogEntry } from "../assets.ts";
import type { PriceBook, PriceQuote } from "../prices.ts";
import { TMError } from "../tm/errors.ts";
import type { IdtClient } from "../idt.ts";
import type * as gatewayModule from "../tm/gateway.ts";
import { env } from "../env.ts";
import { signerPublicKeyCompressedHex } from "../tm/stamp.ts";
import { assetItem, verifiesStamp } from "../testing.ts";
import type { AssetItem, CreateOrderResponse, OrganizationUser, TransactionDetail, TransferDetail } from "../tm/types.ts";

type Gateway = typeof gatewayModule;
type OrderDetail = Awaited<ReturnType<Gateway["getOrder"]>>;

const SOLANA_ADDRESS = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const OTHER_ADDRESS = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const EVM_ADDRESS = "0x3fA9b1C47e0D2a8F5E6c9B04d71A2F8e5b3Cc21E";

const SOL = assetItem("SOL");
const PENGU = assetItem("PENGU");
const USDC = assetItem("USDC");
const AERO = assetItem("AERO", "base");
const BASE_USDC = assetItem("USDC", "base");
const ORDER = { asset_id: PENGU.id, side: "buy", amount: "1.20" };
const TRANSFER = { asset_id: SOL.id, qty: "0.01", to: SOLANA_ADDRESS };
const ALL = [SOL, PENGU, AERO, USDC, BASE_USDC];
const AAPLX: AssetItem = { ...assetItem("AAPLX"), asset_class: "stock", issuer: "xstocks", economic_asset_id: "econ-aaplx", order_types: ["market"] };
const AAPLON: AssetItem = { ...assetItem("AAPLON"), asset_class: "stock", issuer: "ondo", economic_asset_id: "econ-aaplon", order_types: ["market"] };
const AAPLC_CEFI: AssetItem = {
  ...assetItem("AAPLC"),
  id: "AAPLC-cefi",
  chain: null,
  venue: "cefi",
  asset_class: "stock",
  issuer: "coinbase",
  economic_asset_id: "econ-aaplc",
  order_types: ["market", "limit"],
};
const STOCKS = [AAPLX, AAPLON, AAPLC_CEFI];
const TRADEABLE = [SOL, PENGU, AERO];
const isCash = (asset: AssetItem) => asset === USDC || asset === BASE_USDC;

function entryOf(asset: AssetItem): CatalogEntry {
  const stock = asset.asset_class === "stock";
  const reason = isCash(asset)
    ? "USDC is the cash the wallet trades with"
    : stock
      ? asset.venue === "cefi"
        ? "CeFi listings trade from a CeFi balance"
        : null
      : TRADEABLE.includes(asset)
        ? null
        : "not in TM_TOKENS";
  return {
    id: asset.id,
    symbol: asset.symbol,
    name: asset.name,
    issuer: asset.issuer ?? null,
    chain: asset.chain,
    venue: asset.venue,
    asset_class: stock ? "stock" : "crypto",
    order_types: asset.order_types ?? ["market"],
    underlying: underlyingOf(asset.symbol, asset.issuer, stock ? "stock" : "crypto"),
    economic_asset_id: asset.economic_asset_id ?? null,
    icon: null,
    decimals: asset.decimals,
    orderable: reason === null,
    unavailable_reason: reason,
  };
}

const catalog: AssetCatalog = {
  byId: (id) => [...ALL, ...STOCKS].find((a) => a.id === id),
  symbolOf: (address) => [...ALL, ...STOCKS].find((a) => a.address === address)?.symbol ?? address,
  tradeable: () => TRADEABLE,
  isCash,
  all: () => ALL,
  stocks: () => STOCKS,
  entry: entryOf,
  listings: (underlying) => [...TRADEABLE, ...STOCKS].map(entryOf).filter((e) => e.underlying === underlying.toUpperCase()),
  bySymbol: (symbol) => [...TRADEABLE, ...STOCKS].filter((a) => a.symbol === symbol.toUpperCase()).map(entryOf),
};

const PRICED: Record<string, PriceQuote> = {
  SOL: { price: "150.25", change_24h: "0.0310", as_of: "2026-09-24T10:00:00Z" },
  AAPLX: { price: "250", change_24h: "0.0100", as_of: "2026-09-24T10:00:00Z" },
};

const priceBook = {
  get: (symbol: string): PriceQuote => PRICED[symbol.toUpperCase()] ?? { price: null, change_24h: null, as_of: null },
  want: vi.fn<PriceBook["want"]>(async () => undefined),
} satisfies PriceBook;

function organizationUser(externalRefId: string): OrganizationUser {
  return {
    user_id: `user-${externalRefId}`,
    external_ref_id: externalRefId,
    created_at: "2026-09-24T10:00:00Z",
    wallets: [
      { chain_family: "solana", address: SOLANA_ADDRESS },
      { chain_family: "evm", address: "0x3fA9b1C47e0D2a8F5E6c9B04d71A2F8e5b3Cc21E" },
    ],
  };
}

function preparedOrder(orderId: string): CreateOrderResponse {
  return {
    order_id: orderId,
    status: "initialized",
    payloads: [
      { digest: "d1", payload: `${orderId}-payload-1` },
      { digest: "d2", payload: `${orderId}-payload-2` },
    ],
    quote: {
      base_asset: PENGU.address!,
      quote_asset: USDC.address!,
      qty: "1.20",
      qty_out: "40.1",
      fee: "0.0024",
      fee_asset: USDC.address!,
    },
  };
}

function preparedTransfer(id: string): TransferDetail {
  return {
    id,
    status: "awaiting_signature",
    venue: "defi",
    asset_id: SOL.id,
    asset_symbol: "SOL",
    chain: "solana",
    network: null,
    to: SOLANA_ADDRESS,
    qty: "0.01",
    qty_unit: "base",
    sent: "0",
    fee: "0",
    received: "0",
    tx_hash: "",
    explorer_url: null,
    payloads: [{ digest: "d1", payload: `${id}-payload-1` }],
    created_at: "2026-09-24T10:00:00Z",
    updated_at: "2026-09-24T10:00:00Z",
  };
}

function fakeGateway() {
  return {
    createOrganizationUser: vi.fn<Gateway["createOrganizationUser"]>(async (ref) => organizationUser(ref)),
    listAssets: vi.fn<Gateway["listAssets"]>(),
    priceHistory: vi.fn<Gateway["priceHistory"]>(),
    portfolio: vi.fn<Gateway["portfolio"]>(),
    balances: vi.fn<Gateway["balances"]>(),
    createOrder: vi.fn<Gateway["createOrder"]>(async () => preparedOrder("order-1")),
    executeOrder: vi.fn<Gateway["executeOrder"]>(async () => ({ status: "pending" })),
    getOrder: vi.fn<Gateway["getOrder"]>(),
    createTransfer: vi.fn<Gateway["createTransfer"]>(async () => preparedTransfer("transfer-1")),
    executeTransfer: vi.fn<Gateway["executeTransfer"]>(async () => ({
      ...preparedTransfer("transfer-1"),
      status: "pending",
      payloads: [],
    })),
    getTransfer: vi.fn<Gateway["getTransfer"]>(),
    listTransactions: vi.fn<Gateway["listTransactions"]>(),
    restrictions: vi.fn<Gateway["restrictions"]>(),
    availability: vi.fn<Gateway["availability"]>(async () => ({
      country: "DE",
      allowed_product_types: ["spot"],
      allowed_asset_classes: ["crypto", "stock"],
    })),
    prices: vi.fn<Gateway["prices"]>(async (symbol) => ({ symbol, candles: [] })),
    priceHistoryBatch: vi.fn<Gateway["priceHistoryBatch"]>(async () => ({ window: "7d", resolution: "4h", results: [] })),
    candles: vi.fn<Gateway["candles"]>(async () => ({ symbol: "AAPLX", window: "30d", resolution: "1d", candles: [] })),
    streamBbo: vi.fn<Gateway["streamBbo"]>(),
    streamEvents: vi.fn<Gateway["streamEvents"]>(),
    unifiedBalances: vi.fn<Gateway["unifiedBalances"]>(),
    listOrders: vi.fn<Gateway["listOrders"]>(),
    cancelOrder: vi.fn<Gateway["cancelOrder"]>(),
    executeCancel: vi.fn<Gateway["executeCancel"]>(async () => ({ status: "cancel_pending" })),
    listTransfers: vi.fn<Gateway["listTransfers"]>(),
    createRamp: vi.fn<Gateway["createRamp"]>(async () => ({ id: "ramp-1", redirect_url: "https://pay.example/checkout/ramp-1" })),
    listRamps: vi.fn<Gateway["listRamps"]>(async () => ({ data: [], pagination: { next_cursor: null, limit: 50 } })),
    getRamp: vi.fn<Gateway["getRamp"]>(),
    prepareRamp: vi.fn<Gateway["prepareRamp"]>(async () => ({
      transfer_id: "rt-1",
      payloads: [{ digest: "d1", payload: "ramp-1-payload-1" }],
    })),
    executeRamp: vi.fn<Gateway["executeRamp"]>(async () => ({
      tx_hash: "5xRampTx",
      chain: "solana",
      asset: "USDC",
      from: SOLANA_ADDRESS,
      to: OTHER_ADDRESS,
      sent: "5",
      fee: "0",
      received: "5",
    })),
  } satisfies Gateway;
}

let createApp: typeof import("../app.ts").createApp;
let gateway: ReturnType<typeof fakeGateway>;
let app: Hono;
let emailCounter = 0;

beforeAll(async () => {
  vi.stubEnv("DATA_FILE", join(mkdtempSync(join(tmpdir(), "tensho-routes-")), "customers.json"));
  ({ createApp } = await import("../app.ts"));
});

function fakeIdt() {
  return {
    // PENGU stands in for an evidence-backed token here; stocks have no stored ladder evidence.
    assetFor: vi.fn<IdtClient["assetFor"]>((symbol) => (symbol.toUpperCase().startsWith("AAPL") ? undefined : "BTC")),
    evidenceVersion: vi.fn<IdtClient["evidenceVersion"]>(async () => "v1"),
    recordTrade: vi.fn<IdtClient["recordTrade"]>(async () => undefined),
    updateTrade: vi.fn<IdtClient["updateTrade"]>(async () => undefined),
    liveTotalUsd: vi.fn<IdtClient["liveTotalUsd"]>(async () => 0),
    journal: vi.fn<IdtClient["journal"]>(async () => []),
    cefiQuote: vi.fn<IdtClient["cefiQuote"]>(async () => ({
      price: 80_000,
      qty: "0.00006",
      notional: "4.8",
      fee: "0.002",
      source: "True Markets compute_quote (CeFi)",
    })),
  } satisfies IdtClient;
}

let idt: ReturnType<typeof fakeIdt>;
let resetLinks: { email: string; link: string }[] = [];
const OPEN_GUARD = { dryRun: false, maxOrderUsd: 1_000_000, maxTotalUsd: 1_000_000 };

function freshApp(guard = OPEN_GUARD) {
  gateway = fakeGateway();
  idt = fakeIdt();
  resetLinks = [];
  app = createApp({
    gateway,
    assets: catalog,
    prices: priceBook,
    guard,
    idt,
    notifyPasswordReset: (email, link) => resetLinks.push({ email, link }),
  });
}

interface Prepared {
  order_id: string;
  confirm: { token: string; evidence_version: string | null };
}

async function prepareOrder(cookie: string, body: unknown = ORDER): Promise<Prepared> {
  const res = await post("/api/orders", body, cookie);
  expect(res.status).toBe(200);
  return (await res.json()) as Prepared;
}

function confirmed(prepared: Prepared, evidence: Record<string, unknown> = {}) {
  return {
    confirm_token: prepared.confirm.token,
    evidence: { version: "v1", snapshot_id: "snap-1", event_id: "evt-1", cited_post_ids: ["post-1"], rationale: "test", ...evidence },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

function post(path: string, body: unknown, cookie?: string) {
  return app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cookie && { Cookie: cookie }) },
    body: JSON.stringify(body),
  });
}

function get(path: string, cookie?: string) {
  return app.request(path, { headers: cookie ? { Cookie: cookie } : {} });
}

function sessionCookie(res: Response): string {
  const header = res.headers.get("Set-Cookie") ?? "";
  return header.split(";")[0]!;
}

async function signUp(): Promise<{ cookie: string; email: string }> {
  const email = `customer${++emailCounter}@example.com`;
  const res = await post("/api/signup", { email, password: "password123" });
  expect(res.status).toBe(201);
  return { cookie: sessionCookie(res), email };
}

describe("auth routes", () => {
  beforeEach(freshApp);

  it("signs up, seats a gateway user and sets the session cookie", async () => {
    const res = await post("/api/signup", { email: "Maya@Example.com", password: "password123" });

    expect(res.status).toBe(201);
    expect(res.headers.get("Set-Cookie")).toMatch(/^tensho_session=.+HttpOnly/);
    const body = (await res.json()) as { email: string; wallets: unknown[]; ready: boolean };
    expect(body).toMatchObject({ email: "maya@example.com", ready: true });
    expect(body.wallets).toHaveLength(2);
    const [ref, signerKey] = gateway.createOrganizationUser.mock.calls[0]!;
    expect(ref).toMatch(/^cust_/);
    expect(signerKey).toBe(signerPublicKeyCompressedHex);
  });

  it("keeps a customer whose wallet step failed and finishes it on the next login", async () => {
    gateway.createOrganizationUser.mockRejectedValueOnce(
      new TMError(503, { type: "unavailable", message: "wallet service unavailable" }),
    );

    const signup = await post("/api/signup", { email: "retry@example.com", password: "password123" });
    const notReady = await get("/api/portfolio", sessionCookie(signup));
    const login = await post("/api/login", { email: "retry@example.com", password: "password123" });

    expect(signup.status).toBe(201);
    expect(await signup.json()).toMatchObject({ ready: false, warning: "wallet service unavailable" });
    expect(notReady.status).toBe(409);
    expect(login.status).toBe(200);
    expect(await login.json()).toMatchObject({ ready: true });
    const [first, second] = gateway.createOrganizationUser.mock.calls;
    expect(second).toEqual(first);
  });

  it("rejects a wrong password", async () => {
    const { email } = await signUp();

    const res = await post("/api/login", { email, password: "not-the-password" });

    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ type: "unauthenticated" });
  });

  it("rejects a session-only route without the cookie", async () => {
    const res = await get("/api/portfolio");

    expect(res.status).toBe(401);
    expect(gateway.portfolio).not.toHaveBeenCalled();
  });

  it.each([
    ["an unsigned cookie", () => "tensho_session=some-customer-id"],
    ["a tampered signature", (cookie: string) => cookie.replace(/.$/, (ch) => (ch === "A" ? "B" : "A"))],
  ])("rejects %s", async (_, forge) => {
    const { cookie } = await signUp();

    const res = await get("/api/portfolio", forge(cookie));

    expect(res.status).toBe(401);
    expect(gateway.portfolio).not.toHaveBeenCalled();
  });

  it("answers an unknown API path with a JSON 404", async () => {
    const res = await get("/api/nope");

    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ type: "not_found" });
  });

  it("refuses a second account for the same email", async () => {
    const { email } = await signUp();

    const res = await post("/api/signup", { email: email.toUpperCase(), password: "password123" });

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ type: "already_exists" });
    expect(gateway.createOrganizationUser).toHaveBeenCalledTimes(1);
  });

  it("signs a seated customer in without creating the gateway user again", async () => {
    const { email } = await signUp();

    const res = await post("/api/login", { email, password: "password123" });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ email, ready: true });
    expect(res.headers.get("Set-Cookie")).toMatch(/^tensho_session=/);
    expect(gateway.createOrganizationUser).toHaveBeenCalledTimes(1);
  });

  it("clears the session cookie on logout", async () => {
    const { cookie } = await signUp();

    const res = await post("/api/logout", {}, cookie);

    expect(res.status).toBe(204);
    expect(res.headers.get("Set-Cookie")).toMatch(/^tensho_session=;.*Max-Age=0/);
  });
});

describe("wallet routes", () => {
  let cookie: string;

  beforeEach(async () => {
    freshApp();
    ({ cookie } = await signUp());
  });

  it("relays the portfolio", async () => {
    const portfolio = { total_usd: "12.5", balances: [] } as unknown as Awaited<ReturnType<Gateway["portfolio"]>>;
    gateway.portfolio.mockResolvedValueOnce(portfolio);

    const res = await get("/api/portfolio", cookie);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(portfolio);
  });

  it("falls back to unpriced balances when the portfolio is unavailable", async () => {
    const balances = [{ symbol: "USDC", total: "3" }] as unknown as Awaited<ReturnType<Gateway["balances"]>>["data"];
    gateway.portfolio.mockRejectedValueOnce(new TMError(503, { type: "unavailable", message: "pricing down" }));
    gateway.balances.mockResolvedValueOnce({ data: balances });

    const res = await get("/api/portfolio", cookie);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ priced: false, balances: [{ symbol: "USDC", total: "3", underlying: null, asset_class: null }] });
  });

  it("tags each holding with the underlying it tracks", async () => {
    const balances = [
      { symbol: "AAPLX", asset_id: AAPLX.id, total: "2" },
      { symbol: "SOL", total: "1" },
      { symbol: "NOTLISTED", total: "4" },
    ];
    gateway.portfolio.mockResolvedValueOnce({ total_usd: "650", balances } as unknown as Awaited<ReturnType<Gateway["portfolio"]>>);

    const res = await get("/api/portfolio", cookie);

    const body = (await res.json()) as { total_usd: string; balances: { symbol: string; underlying: string | null; asset_class: string | null }[] };
    expect(body.total_usd).toBe("650");
    expect(body.balances.map((b) => [b.symbol, b.underlying, b.asset_class])).toEqual([
      ["AAPLX", "AAPL", "stock"],
      ["SOL", "SOL", "crypto"],
      ["NOTLISTED", null, null],
    ]);
  });

  it("relays a portfolio error other than 503 instead of falling back", async () => {
    const raw = '{"type":"internal","message":"internal server error","request_id":"req-2"}';
    gateway.portfolio.mockRejectedValueOnce(new TMError(500, JSON.parse(raw), raw));

    const res = await get("/api/portfolio", cookie);

    expect(res.status).toBe(500);
    expect(await res.text()).toBe(raw);
    expect(gateway.balances).not.toHaveBeenCalled();
  });

  it("lists signed activity and leaves out transfers that were prepared but never signed", async () => {
    const row = (id: string, status: string) =>
      ({ id, type: "transfer", status: "pending", transfer: { ...preparedTransfer(id), status } }) as unknown as TransactionDetail;
    const order = { id: "o-1", type: "order", status: "completed" } as unknown as TransactionDetail;
    gateway.listTransactions.mockResolvedValueOnce({
      data: [row("t-unsigned", "awaiting_signature"), row("t-landing", "pending"), row("t-done", "completed"), order],
      pagination: { next_cursor: null, limit: 50 },
    });

    const res = await get("/api/transactions", cookie);

    const body = (await res.json()) as { data: { id: string }[] };
    expect(body.data.map((tx) => tx.id)).toEqual(["t-landing", "t-done", "o-1"]);
  });

  it("lists the tradeable tokens and cash with polled prices", async () => {
    const res = await get("/api/assets", cookie);

    const rows = (await res.json()) as { symbol: string; price: string | null; change_24h: string | null; cash: boolean }[];
    expect(rows.map((r) => r.symbol)).toEqual(["SOL", "PENGU", "AERO", "USDC", "USDC"]);
    expect(rows[0]).toMatchObject({ price: "150.25", change_24h: "0.0310" });
    expect(rows[1]).toMatchObject({ price: null, change_24h: null });
    expect(rows.filter((r) => r.cash).map((r) => r.symbol)).toEqual(["USDC", "USDC"]);
  });
});

describe("order routes", () => {
  let cookie: string;

  beforeEach(async () => {
    freshApp();
    ({ cookie } = await signUp());
  });

  it("prepares a buy in quote units and returns the quote", async () => {
    const res = await post("/api/orders", ORDER, cookie);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { order_id: string; quote: unknown; prepared_at: string };
    expect(body.order_id).toBe("order-1");
    expect(body.quote).toEqual({
      base_asset: "PENGU",
      quote_asset: "USDC",
      qty: "1.20",
      qty_out: "40.1",
      fee: "0.0024",
      fee_asset: "USDC",
    });
    expect(Date.parse(body.prepared_at)).not.toBeNaN();
    expect(body).not.toHaveProperty("payloads");
    expect(gateway.createOrder.mock.calls[0]![1]).toEqual({
      asset_id: PENGU.id,
      chain: "solana",
      side: "buy",
      qty: "1.20",
      qty_unit: "quote",
    });
  });

  it("places a Base token's order on the Base chain", async () => {
    await post("/api/orders", { ...ORDER, asset_id: AERO.id }, cookie);

    expect(gateway.createOrder.mock.calls[0]![1]).toMatchObject({ asset_id: AERO.id, chain: "base" });
  });

  it("refuses to trade a cash asset", async () => {
    const res = await post("/api/orders", { ...ORDER, asset_id: BASE_USDC.id }, cookie);

    expect(res.status).toBe(400);
    expect(gateway.createOrder).not.toHaveBeenCalled();
  });

  it("prepares a sell in base units", async () => {
    await post("/api/orders", { ...ORDER, side: "sell", amount: "40.1" }, cookie);

    expect(gateway.createOrder.mock.calls[0]![1]).toMatchObject({ side: "sell", qty: "40.1", qty_unit: "base" });
  });

  it("refuses a quote that carries issues and caches nothing", async () => {
    const withIssue = preparedOrder("order-issue");
    withIssue.quote!.issues = ["insufficient balance"];
    gateway.createOrder.mockResolvedValueOnce(withIssue);

    const res = await post("/api/orders", ORDER, cookie);
    const execute = await post("/api/orders/order-issue/execute", {}, cookie);

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ type: "failed_precondition", code: "unfunded", message: "insufficient balance" });
    expect(execute.status).toBe(409);
  });

  it("executes a fresh quote with index-aligned stamps of the cached payloads", async () => {
    const prepared = await prepareOrder(cookie);

    const res = await post("/api/orders/order-1/execute", confirmed(prepared), cookie);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ order_id: "order-1", status: "pending", trade_id: expect.any(String) });
    expect(gateway.createOrder).toHaveBeenCalledTimes(1);
    const [, orderId, signatures] = gateway.executeOrder.mock.calls[0]!;
    expect(orderId).toBe("order-1");
    expect(signatures).toHaveLength(2);
    expect(verifiesStamp(signatures[0]!, "order-1-payload-1")).toBe(true);
    expect(verifiesStamp(signatures[1]!, "order-1-payload-2")).toBe(true);
  });

  it("re-prepares a quote older than 20 seconds and executes the new order", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const prepared = await prepareOrder(cookie);
    gateway.createOrder.mockResolvedValueOnce(preparedOrder("order-2"));

    vi.setSystemTime(Date.now() + 21_000);
    const res = await post("/api/orders/order-1/execute", confirmed(prepared), cookie);

    expect(await res.json()).toEqual({ order_id: "order-2", status: "pending", trade_id: expect.any(String) });
    expect(gateway.createOrder).toHaveBeenCalledTimes(2);
    expect(gateway.createOrder.mock.calls[1]).toEqual(gateway.createOrder.mock.calls[0]);
    const [, orderId, signatures] = gateway.executeOrder.mock.calls[0]!;
    expect(orderId).toBe("order-2");
    expect(verifiesStamp(signatures[0]!, "order-2-payload-1")).toBe(true);
  });

  it("refuses a stale quote whose fresh prepare carries issues, signing nothing", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const prepared = await prepareOrder(cookie);
    const withIssue = preparedOrder("order-2");
    withIssue.quote!.issues = ["insufficient balance"];
    gateway.createOrder.mockResolvedValueOnce(withIssue);

    vi.setSystemTime(Date.now() + 21_000);
    const res = await post("/api/orders/order-1/execute", confirmed(prepared), cookie);

    expect(res.status).toBe(422);
    expect(gateway.executeOrder).not.toHaveBeenCalled();
  });

  it("refuses a prepare that returns nothing to sign and caches nothing", async () => {
    gateway.createOrder.mockResolvedValueOnce({ ...preparedOrder("order-empty"), payloads: [] });

    const res = await post("/api/orders", ORDER, cookie);
    const execute = await post("/api/orders/order-empty/execute", {}, cookie);

    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ type: "unavailable" });
    expect(execute.status).toBe(409);
  });

  it("builds the explorer link conductor omits on a single-order read", async () => {
    const detail = { order_id: "order-1", status: "complete", asset_id: PENGU.id, tx_hash: "sig1" } as unknown as OrderDetail;
    gateway.getOrder.mockResolvedValueOnce(detail);

    const res = await get("/api/orders/order-1", cookie);

    expect(await res.json()).toEqual({ ...detail, explorer_url: "https://solscan.io/tx/sig1" });
    expect(gateway.getOrder.mock.calls[0]![1]).toBe("order-1");
  });

  it("keeps the explorer link conductor returns", async () => {
    const detail = {
      order_id: "order-1",
      asset_id: PENGU.id,
      tx_hash: "sig1",
      explorer_url: "https://explorer.example/tx/sig1",
    } as unknown as OrderDetail;
    gateway.getOrder.mockResolvedValueOnce(detail);

    const res = await get("/api/orders/order-1", cookie);

    expect(await res.json()).toEqual(detail);
  });

  it("leaves the explorer link out of an order that has no transaction yet", async () => {
    gateway.getOrder.mockResolvedValueOnce({ order_id: "order-1", asset_id: PENGU.id } as unknown as OrderDetail);

    const res = await get("/api/orders/order-1", cookie);

    expect(await res.json()).not.toHaveProperty("explorer_url");
  });

  it("answers a second execute of the same quote with 409", async () => {
    const prepared = await prepareOrder(cookie);
    await post("/api/orders/order-1/execute", confirmed(prepared), cookie);

    const res = await post("/api/orders/order-1/execute", confirmed(prepared), cookie);

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ type: "failed_precondition", code: "quote_stale", message: "quote expired, review again" });
    expect(gateway.executeOrder).toHaveBeenCalledTimes(1);
  });

  it("never executes a quote prepared for another customer", async () => {
    const other = await signUp();
    const prepared = await prepareOrder(cookie);

    const res = await post("/api/orders/order-1/execute", confirmed(prepared), other.cookie);

    expect(res.status).toBe(409);
    expect(gateway.executeOrder).not.toHaveBeenCalled();
  });

  it("maps a stale quote at execute to a clear quote_stale error and journals the failure", async () => {
    const raw = '{"type":"failed_precondition","code":"quote_stale","message":"quote expired before it landed","request_id":"req-1"}';
    gateway.executeOrder.mockRejectedValueOnce(new TMError(422, JSON.parse(raw), raw));
    const prepared = await prepareOrder(cookie);

    const res = await post("/api/orders/order-1/execute", confirmed(prepared), cookie);

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      type: "failed_precondition",
      code: "quote_stale",
      message: "The price moved before the order landed. Review the quote again.",
    });
    expect(idt.updateTrade.mock.calls[0]![1]).toMatchObject({ status: "failed", error: "quote expired before it landed" });
  });

  it("relays an unmapped True Markets error with its status and bytes unchanged", async () => {
    const raw = '{"type":"internal","message":"venue hiccup","request_id":"req-9"}';
    gateway.executeOrder.mockRejectedValueOnce(new TMError(500, JSON.parse(raw), raw));
    const prepared = await prepareOrder(cookie);

    const res = await post("/api/orders/order-1/execute", confirmed(prepared), cookie);

    expect(res.status).toBe(500);
    expect(await res.text()).toBe(raw);
  });

  it("rejects an amount that is not a positive decimal", async () => {
    const res = await post("/api/orders", { ...ORDER, amount: "0" }, cookie);

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ type: "invalid_argument" });
    expect(gateway.createOrder).not.toHaveBeenCalled();
  });
});

describe("transfer routes", () => {
  let cookie: string;

  beforeEach(async () => {
    freshApp();
    ({ cookie } = await signUp());
  });

  it.each([
    ["a Solana asset to an EVM address", { ...TRANSFER, to: EVM_ADDRESS }],
    ["a Base asset to a Solana address", { asset_id: BASE_USDC.id, qty: "1", to: SOLANA_ADDRESS }],
  ])("refuses to send %s without calling True Markets", async (_, body) => {
    const res = await post("/api/transfers", body, cookie);

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ type: "invalid_argument" });
    expect(gateway.createTransfer).not.toHaveBeenCalled();
  });

  it("sends a Base asset to an EVM address", async () => {
    gateway.createTransfer.mockResolvedValueOnce({ ...preparedTransfer("transfer-base"), chain: "base" });

    const res = await post("/api/transfers", { asset_id: BASE_USDC.id, qty: "1", to: EVM_ADDRESS }, cookie);

    expect(res.status).toBe(200);
    expect(gateway.createTransfer.mock.calls[0]![1]).toEqual({ asset_id: BASE_USDC.id, qty: "1", to: EVM_ADDRESS });
  });

  it("relays a transfer's detail", async () => {
    const detail = preparedTransfer("transfer-1");
    gateway.getTransfer.mockResolvedValueOnce(detail);

    const res = await get("/api/transfers/transfer-1", cookie);

    expect(await res.json()).toEqual(detail);
    expect(gateway.getTransfer.mock.calls[0]![1]).toBe("transfer-1");
  });

  it("prepares and executes a send with stamps of the cached payloads", async () => {
    const prepared = await post("/api/transfers", TRANSFER, cookie);
    const executed = await post("/api/transfers/transfer-1/execute", {}, cookie);

    expect(await prepared.json()).toMatchObject({ transfer_id: "transfer-1", qty: "0.01", fee: "0" });
    expect(gateway.createTransfer.mock.calls[0]![1]).toEqual({ asset_id: SOL.id, qty: "0.01", to: SOLANA_ADDRESS });
    expect(await executed.json()).toEqual({ transfer_id: "transfer-1", status: "pending" });
    const [, transferId, signatures] = gateway.executeTransfer.mock.calls[0]!;
    expect(transferId).toBe("transfer-1");
    expect(signatures).toHaveLength(1);
    expect(verifiesStamp(signatures[0]!, "transfer-1-payload-1")).toBe(true);
  });

  it("re-prepares a stale send from the reviewed request, never from the execute body", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await post("/api/transfers", TRANSFER, cookie);
    gateway.createTransfer.mockResolvedValueOnce(preparedTransfer("transfer-2"));

    vi.setSystemTime(Date.now() + 21_000);
    const res = await post("/api/transfers/transfer-1/execute", { ...TRANSFER, to: OTHER_ADDRESS }, cookie);

    expect(await res.json()).toEqual({ transfer_id: "transfer-2", status: "pending" });
    expect(gateway.createTransfer).toHaveBeenCalledTimes(2);
    expect(gateway.createTransfer.mock.calls[1]![1]).toMatchObject({ to: SOLANA_ADDRESS });
    const [, transferId, signatures] = gateway.executeTransfer.mock.calls[0]!;
    expect(transferId).toBe("transfer-2");
    expect(verifiesStamp(signatures[0]!, "transfer-2-payload-1")).toBe(true);
  });
});

describe("trade guard", () => {
  let cookie: string;

  async function withGuard(guard: Partial<typeof OPEN_GUARD>) {
    freshApp({ ...OPEN_GUARD, ...guard });
    ({ cookie } = await signUp());
  }

  it("journals a dry run without signing or executing anything", async () => {
    await withGuard({ dryRun: true, maxOrderUsd: 10 });
    const prepared = await prepareOrder(cookie);

    const res = await post("/api/orders/order-1/execute", confirmed(prepared), cookie);

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ order_id: "order-1", status: "dry_run" });
    expect(gateway.executeOrder).not.toHaveBeenCalled();
    expect(idt.recordTrade.mock.calls[0]![0]).toMatchObject({
      status: "dry_run",
      dry_run: true,
      asset: "BTC",
      side: "buy",
      usd_amount: 1.2,
      version: "v1",
      snapshot_id: "snap-1",
      event_id: "evt-1",
      cited_post_ids: ["post-1"],
    });
  });

  it("never executes a send under DRY_RUN", async () => {
    await withGuard({ dryRun: true, maxOrderUsd: 10 });
    await post("/api/transfers", { asset_id: BASE_USDC.id, qty: "1", to: EVM_ADDRESS }, cookie);

    const res = await post("/api/transfers/transfer-1/execute", {}, cookie);

    expect(res.status).toBe(403);
    expect(gateway.executeTransfer).not.toHaveBeenCalled();
  });

  it("rejects a buy over the cap before creating anything upstream", async () => {
    await withGuard({ maxOrderUsd: 1 });

    const res = await post("/api/orders", ORDER, cookie);

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "over_cap" });
    expect(gateway.createOrder).not.toHaveBeenCalled();
  });

  it("rejects a sell whose quoted proceeds exceed the cap and caches nothing", async () => {
    await withGuard({ maxOrderUsd: 10 });

    const res = await post("/api/orders", { ...ORDER, side: "sell", amount: "40.1" }, cookie);
    const execute = await post("/api/orders/order-1/execute", {}, cookie);

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "over_cap" });
    expect(execute.status).toBe(409);
    expect(gateway.executeOrder).not.toHaveBeenCalled();
  });

  it("in DRY_RUN, prices an order the wallet can't fill from a CeFi quote, labeled simulated", async () => {
    await withGuard({ dryRun: true, maxOrderUsd: 10 });
    const unfillable = preparedOrder("order-x");
    unfillable.quote!.issues = ["Insufficient balance"];
    gateway.createOrder.mockResolvedValueOnce(unfillable);

    const res = await post("/api/orders", ORDER, cookie);
    const body = (await res.json()) as Prepared & { simulated: { reason: string }; quote: { qty_out: string } };

    expect(res.status).toBe(200);
    expect(body.order_id).toMatch(/^dryrun-/);
    expect(body.simulated.reason).toBe("Insufficient balance");
    expect(body.quote.qty_out).toBe((1.2 / 80_000).toFixed(8));

    const execute = await post(`/api/orders/${body.order_id}/execute`, confirmed(body), cookie);
    expect(await execute.json()).toMatchObject({ status: "dry_run" });
    expect(idt.recordTrade.mock.calls[0]![0]).toMatchObject({ dry_run: true, usd_amount: 1.2 });
    expect(gateway.executeOrder).not.toHaveBeenCalled();
  });

  it("never simulates outside DRY_RUN: an unfillable order is refused with the venue's reason", async () => {
    await withGuard({ dryRun: false });
    const unfillable = preparedOrder("order-x");
    unfillable.quote!.issues = ["Insufficient balance"];
    gateway.createOrder.mockResolvedValueOnce(unfillable);

    const res = await post("/api/orders", ORDER, cookie);

    expect(res.status).toBe(422);
    expect(idt.cefiQuote).not.toHaveBeenCalled();
  });

  it("quotes an allowlisted token that has no implied distribution, with no evidence required", async () => {
    await withGuard({});
    idt.assetFor.mockReturnValue(undefined);

    const prepared = await prepareOrder(cookie);
    const res = await post("/api/orders/order-1/execute", { confirm_token: prepared.confirm.token }, cookie);

    expect(prepared.confirm).toMatchObject({ evidence_asset: null, evidence_required: false });
    expect(res.status).toBe(200);
    expect(idt.evidenceVersion).not.toHaveBeenCalled();
    expect(idt.recordTrade.mock.calls[0]![0]).toMatchObject({ asset: "PENGU", symbol: "PENGU", version: null, snapshot_id: null });
  });

  it("executes a BTC/ETH token with no evidence attached and journals it without a snapshot", async () => {
    await withGuard({});
    const prepared = await prepareOrder(cookie);
    const res = await post("/api/orders/order-1/execute", { confirm_token: prepared.confirm.token, rationale: "dca" }, cookie);

    expect(prepared.confirm).toMatchObject({ evidence_asset: "BTC", evidence_required: false, evidence_available: true });
    expect(res.status).toBe(200);
    expect(idt.recordTrade.mock.calls[0]![0]).toMatchObject({
      asset: "BTC",
      version: null,
      snapshot_id: null,
      event_id: null,
      cited_post_ids: [],
      rationale: "dca",
    });
    expect(gateway.executeOrder).toHaveBeenCalledTimes(1);
  });

  it("executes a plain BTC/ETH trade even when no snapshot is stored yet", async () => {
    await withGuard({});
    idt.evidenceVersion.mockResolvedValue(null);
    const prepared = await prepareOrder(cookie);

    const res = await post("/api/orders/order-1/execute", { confirm_token: prepared.confirm.token }, cookie);

    expect(res.status).toBe(200);
    expect(gateway.executeOrder).toHaveBeenCalledTimes(1);
  });

  it("journals attached evidence against the confirmed snapshot", async () => {
    await withGuard({});
    const prepared = await prepareOrder(cookie);

    const res = await post("/api/orders/order-1/execute", confirmed(prepared), cookie);

    expect(res.status).toBe(200);
    expect(idt.recordTrade.mock.calls[0]![0]).toMatchObject({
      asset: "BTC",
      version: "v1",
      snapshot_id: "snap-1",
      event_id: "evt-1",
      cited_post_ids: ["post-1"],
    });
  });

  it("rejects evidence attached to a token with no ladders", async () => {
    await withGuard({});
    idt.assetFor.mockReturnValue(undefined);
    const prepared = await prepareOrder(cookie);

    const res = await post("/api/orders/order-1/execute", confirmed(prepared), cookie);

    expect(res.status).toBe(400);
    expect(gateway.executeOrder).not.toHaveBeenCalled();
  });

  it("issues a confirmation bound to the current evidence version", async () => {
    await withGuard({});
    const prepared = await prepareOrder(cookie);

    expect(prepared.confirm.token).toMatch(/^[0-9a-f]{32}$/);
    expect(prepared.confirm.evidence_version).toBe("v1");
  });

  it("rejects a confirmation token that doesn't match the quote", async () => {
    await withGuard({});
    const prepared = await prepareOrder(cookie);

    const res = await post("/api/orders/order-1/execute", { ...confirmed(prepared), confirm_token: "nope" }, cookie);

    expect(res.status).toBe(403);
    expect(gateway.executeOrder).not.toHaveBeenCalled();
  });

  it("expires a confirmation after 60 seconds", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await withGuard({});
    const prepared = await prepareOrder(cookie);

    vi.setSystemTime(Date.now() + 61_000);
    const res = await post("/api/orders/order-1/execute", confirmed(prepared), cookie);

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "quote_stale" });
    expect(idt.recordTrade).not.toHaveBeenCalled();
    expect(gateway.executeOrder).not.toHaveBeenCalled();
  });

  it("voids the confirmation when a new snapshot lands before execute", async () => {
    await withGuard({});
    const prepared = await prepareOrder(cookie);
    idt.evidenceVersion.mockResolvedValue("v2");

    const res = await post("/api/orders/order-1/execute", confirmed(prepared), cookie);

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "evidence_changed" });
    expect(idt.recordTrade).not.toHaveBeenCalled();
    expect(gateway.executeOrder).not.toHaveBeenCalled();
  });

  it("rejects evidence from a different version than the one confirmed", async () => {
    await withGuard({});
    const prepared = await prepareOrder(cookie);

    const res = await post("/api/orders/order-1/execute", confirmed(prepared, { version: "v0" }), cookie);

    expect(res.status).toBe(409);
    expect(gateway.executeOrder).not.toHaveBeenCalled();
  });

  it("enforces the cumulative cap across live trades", async () => {
    await withGuard({ maxTotalUsd: 50 });
    idt.liveTotalUsd.mockResolvedValue(49.5);
    const prepared = await prepareOrder(cookie);

    const res = await post("/api/orders/order-1/execute", confirmed(prepared), cookie);

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "over_total_cap" });
    expect(idt.recordTrade).not.toHaveBeenCalled();
    expect(gateway.executeOrder).not.toHaveBeenCalled();
  });

  it("journals before signing and signs nothing if the journal is down", async () => {
    await withGuard({});
    idt.recordTrade.mockRejectedValueOnce(new Error("snowflake down"));
    const prepared = await prepareOrder(cookie);

    const res = await post("/api/orders/order-1/execute", confirmed(prepared), cookie);

    expect(res.status).toBe(500);
    expect(gateway.executeOrder).not.toHaveBeenCalled();
  });

  it("journals a live trade as executing, then records the venue status and final settlement", async () => {
    await withGuard({ maxOrderUsd: 10 });
    const prepared = await prepareOrder(cookie);

    const res = await post("/api/orders/order-1/execute", confirmed(prepared), cookie);
    const { trade_id } = (await res.json()) as { trade_id: string };

    expect(idt.recordTrade.mock.calls[0]![0]).toMatchObject({ trade_id, status: "executing", dry_run: false });
    expect(idt.recordTrade.mock.invocationCallOrder[0]!).toBeLessThan(gateway.executeOrder.mock.invocationCallOrder[0]!);
    expect(idt.updateTrade.mock.calls[0]).toEqual([trade_id, { status: "pending", order_id: "order-1" }]);

    gateway.getOrder.mockResolvedValueOnce({ order_id: "order-1", status: "complete", asset_id: PENGU.id } as unknown as OrderDetail);
    await get("/api/orders/order-1", cookie);
    expect(idt.updateTrade.mock.calls[1]).toEqual([trade_id, { status: "complete", error: undefined }]);
  });
});

describe("password reset", () => {
  beforeEach(freshApp);

  const tokenOf = (link: string) => new URL(link).searchParams.get("token")!;

  it("answers the same way for unknown and known emails, and only sends a link for a real account", async () => {
    const { email } = await signUp();

    const unknown = await post("/api/password/forgot", { email: "nobody@example.com" });
    const known = await post("/api/password/forgot", { email: email.toUpperCase() });

    expect(unknown.status).toBe(202);
    expect(known.status).toBe(202);
    expect(await unknown.json()).toEqual(await known.json());
    expect(resetLinks).toHaveLength(1);
    expect(resetLinks[0]!.email).toBe(email);
    expect(resetLinks[0]!.link).toMatch(/\/reset-password\?token=/);
  });

  it("sets the new password, signs in, and revokes sessions from before the reset", async () => {
    const { cookie: oldCookie, email } = await signUp();
    await post("/api/password/forgot", { email });

    const res = await post("/api/password/reset", { token: tokenOf(resetLinks[0]!.link), password: "brand-new-pass" });

    expect(res.status).toBe(200);
    expect((await get("/api/me", sessionCookie(res))).status).toBe(200);
    expect((await get("/api/me", oldCookie)).status).toBe(401);
    expect((await post("/api/login", { email, password: "password123" })).status).toBe(401);
    expect((await post("/api/login", { email, password: "brand-new-pass" })).status).toBe(200);
  });

  it("accepts a reset link only once", async () => {
    const { email } = await signUp();
    await post("/api/password/forgot", { email });
    const token = tokenOf(resetLinks[0]!.link);

    await post("/api/password/reset", { token, password: "brand-new-pass" });
    const again = await post("/api/password/reset", { token, password: "another-pass" });

    expect(again.status).toBe(400);
    expect(await again.json()).toMatchObject({ code: "reset_invalid" });
  });

  it("expires a reset link after 15 minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { email } = await signUp();
    await post("/api/password/forgot", { email });

    vi.setSystemTime(Date.now() + 16 * 60_000);
    const res = await post("/api/password/reset", { token: tokenOf(resetLinks[0]!.link), password: "brand-new-pass" });

    expect(res.status).toBe(400);
  });

  it("doesn't reissue a link within 30 seconds, and rejects short passwords and made-up tokens", async () => {
    const { email } = await signUp();
    await post("/api/password/forgot", { email });
    await post("/api/password/forgot", { email });
    expect(resetLinks).toHaveLength(1);

    expect((await post("/api/password/reset", { token: tokenOf(resetLinks[0]!.link), password: "short" })).status).toBe(400);
    expect((await post("/api/password/reset", { token: "x".repeat(43), password: "brand-new-pass" })).status).toBe(400);
  });
});

const FUTURE = new Date(Date.now() + 7 * 86_400_000).toISOString();
const YES_VIEW = { underlying: "AAPL", strike: 260, side: "yes", prob: 0.42, resolves_at: FUTURE, source: "model" };

function holding(symbol: string, available: string) {
  return { ...assetItem(symbol), asset_id: `${symbol}-solana`, total: available, available, held: "0" } as unknown as Awaited<
    ReturnType<Gateway["balances"]>
  >["data"][number];
}

describe("stock orders: allowlist, restrictions and error mapping", () => {
  let cookie: string;

  async function withGuard(guard: Partial<typeof OPEN_GUARD> = {}) {
    freshApp({ ...OPEN_GUARD, ...guard });
    ({ cookie } = await signUp());
  }

  it("quotes an on-chain stock listing on its chain", async () => {
    await withGuard();

    const res = await post("/api/orders", { asset_id: AAPLX.id, side: "buy", amount: "5" }, cookie);

    expect(res.status).toBe(200);
    expect(gateway.createOrder.mock.calls[0]![1]).toMatchObject({ asset_id: AAPLX.id, chain: "solana", qty_unit: "quote" });
    expect(gateway.availability).toHaveBeenCalledTimes(1);
  });

  it("refuses a listing outside the allowlist with its reason, before quoting", async () => {
    await withGuard();

    const res = await post("/api/orders", { asset_id: AAPLC_CEFI.id, side: "buy", amount: "5" }, cookie);

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "not_tradeable", message: expect.stringContaining("CeFi") });
    expect(gateway.createOrder).not.toHaveBeenCalled();
  });

  it("refuses an unknown asset id", async () => {
    await withGuard();

    const res = await post("/api/orders", { asset_id: "nope", side: "buy", amount: "5" }, cookie);

    expect(await res.json()).toMatchObject({ code: "not_tradeable" });
  });

  it("refuses a stock from a restricted country without creating an order", async () => {
    await withGuard();
    gateway.availability.mockResolvedValue({ country: "US", allowed_product_types: ["spot"], allowed_asset_classes: ["crypto"] });

    const res = await post("/api/orders", { asset_id: AAPLX.id, side: "buy", amount: "5" }, cookie);

    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "country_restricted", message: expect.stringContaining("US") });
    expect(gateway.createOrder).not.toHaveBeenCalled();
  });

  it("never checks restrictions for crypto", async () => {
    await withGuard();

    await prepareOrder(cookie);

    expect(gateway.availability).not.toHaveBeenCalled();
  });

  it("in DRY_RUN, simulates a restricted stock order from the market-data price", async () => {
    await withGuard({ dryRun: true, maxOrderUsd: 10 });
    gateway.availability.mockResolvedValue({ country: "US", allowed_product_types: ["spot"], allowed_asset_classes: ["crypto"] });

    const res = await post("/api/orders", { asset_id: AAPLX.id, side: "buy", amount: "5" }, cookie);
    const body = (await res.json()) as Prepared & { simulated: { code: string }; quote: { qty_out: string } };

    expect(res.status).toBe(200);
    expect(body.simulated).toMatchObject({ code: "country_restricted" });
    expect(body.quote.qty_out).toBe((5 / 250).toFixed(8));
    expect(idt.cefiQuote).not.toHaveBeenCalled();
    const execute = await post(`/api/orders/${body.order_id}/execute`, { confirm_token: body.confirm.token }, cookie);
    expect(await execute.json()).toMatchObject({ status: "dry_run" });
    expect(idt.recordTrade.mock.calls[0]![0]).toMatchObject({ asset: "AAPL", symbol: "AAPLX", asset_class: "stock", dry_run: true });
  });

  it.each([
    ["403 country_restricted", new TMError(403, { type: "permission_denied", code: "country_restricted", message: "restricted" }), 403, "country_restricted"],
    ["503 from the quote", new TMError(503, { type: "unavailable", message: "no route" }), 503, "market_unavailable"],
    ["404 from the quote", new TMError(404, { type: "not_found", message: "no liquidity" }), 503, "market_unavailable"],
    ["400 from the quote", new TMError(400, { type: "invalid_argument", message: "qty below minimum 1.00" }), 400, "quote_rejected"],
    ["429", new TMError(429, { type: "resource_exhausted", message: "slow down" }), 429, "rate_limited"],
  ])("maps a %s at prepare to a clear code", async (_, error, status, code) => {
    await withGuard();
    gateway.createOrder.mockRejectedValueOnce(error);

    const res = await post("/api/orders", { asset_id: AAPLX.id, side: "buy", amount: "5" }, cookie);

    expect(res.status).toBe(status);
    expect(await res.json()).toMatchObject({ code });
  });

  it("reads a 201 with an empty order_id as unfunded", async () => {
    await withGuard();
    gateway.createOrder.mockResolvedValueOnce({ order_id: "", status: "initialized" });

    const res = await post("/api/orders", ORDER, cookie);

    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "unfunded" });
  });
});

describe("view trades", () => {
  let cookie: string;

  beforeEach(async () => {
    freshApp({ ...OPEN_GUARD, dryRun: true, maxOrderUsd: 10 });
    ({ cookie } = await signUp());
  });

  it("maps YES to a buy sized by the USD stake and journals the view", async () => {
    const res = await post("/api/orders", { asset_id: AAPLX.id, amount: "5", view: YES_VIEW }, cookie);
    const body = (await res.json()) as Prepared & { side: string; view: unknown };

    expect(res.status).toBe(200);
    expect(body).toMatchObject({ side: "buy", amount: "5", view: YES_VIEW });
    expect(gateway.createOrder.mock.calls[0]![1]).toMatchObject({ side: "buy", qty: "5", qty_unit: "quote" });

    await post(`/api/orders/${body.order_id}/execute`, { confirm_token: body.confirm.token }, cookie);
    expect(idt.recordTrade.mock.calls[0]![0]).toMatchObject({ view: YES_VIEW, side: "buy", asset: "AAPL" });
  });

  it("refuses NO when the token isn't held, without quoting", async () => {
    gateway.balances.mockResolvedValueOnce({ data: [] });

    const res = await post("/api/orders", { asset_id: AAPLX.id, amount: "5", view: { ...YES_VIEW, side: "no" } }, cookie);

    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "no_requires_holding" });
    expect(gateway.createOrder).not.toHaveBeenCalled();
  });

  it("maps NO to a sale of stake-worth of a held token, in base units", async () => {
    gateway.balances.mockResolvedValueOnce({ data: [holding("AAPLX", "1")] });
    const sale = preparedOrder("order-no");
    sale.quote!.qty_out = "4.99";
    gateway.createOrder.mockResolvedValueOnce(sale);

    const res = await post("/api/orders", { asset_id: AAPLX.id, amount: "5", view: { ...YES_VIEW, side: "no" } }, cookie);

    expect(res.status).toBe(200);
    expect(gateway.createOrder.mock.calls[0]![1]).toMatchObject({ side: "sell", qty: "0.02", qty_unit: "base" });
  });

  it.each([
    ["on another underlying", { asset_id: AAPLX.id, amount: "5", view: { ...YES_VIEW, underlying: "TSLA" } }, "view_mismatch"],
    ["whose side contradicts it", { asset_id: AAPLX.id, amount: "5", side: "sell", view: YES_VIEW }, "view_mismatch"],
    ["that already resolved", { asset_id: AAPLX.id, amount: "5", view: { ...YES_VIEW, resolves_at: "2020-01-01T00:00:00Z" } }, "view_expired"],
  ])("refuses a view %s", async (_, body, code) => {
    const res = await post("/api/orders", body, cookie);

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code });
    expect(gateway.createOrder).not.toHaveBeenCalled();
  });

  it("applies the order cap to the stake", async () => {
    const res = await post("/api/orders", { asset_id: AAPLX.id, amount: "11", view: YES_VIEW }, cookie);

    expect(await res.json()).toMatchObject({ code: "over_cap" });
  });

  it("requires a side when there's no view", async () => {
    const res = await post("/api/orders", { asset_id: AAPLX.id, amount: "5" }, cookie);

    expect(res.status).toBe(400);
  });
});

describe("open orders and cancel", () => {
  let cookie: string;
  const open = { order_id: "order-9", status: "active", asset_id: PENGU.id, base_asset: PENGU.address } as unknown as OrderDetail;

  async function withGuard(guard: Partial<typeof OPEN_GUARD> = {}) {
    freshApp({ ...OPEN_GUARD, ...guard });
    ({ cookie } = await signUp());
  }

  it("lists orders with the status filter and cursor passed through, naming each asset", async () => {
    await withGuard();
    gateway.listOrders.mockResolvedValueOnce({ data: [open], pagination: { next_cursor: "c2", limit: 50 } });

    const res = await get("/api/orders?status=pending,active&cursor=c1", cookie);

    const body = (await res.json()) as { data: { asset_symbol: string }[]; pagination: { next_cursor: string } };
    expect(gateway.listOrders.mock.calls[0]![1]).toEqual({ status: ["pending", "active"], cursor: "c1", limit: undefined });
    expect(body.data[0]!.asset_symbol).toBe("PENGU");
    expect(body.pagination.next_cursor).toBe("c2");
  });

  it("never sends a cancel upstream under DRY_RUN", async () => {
    await withGuard({ dryRun: true });
    gateway.getOrder.mockResolvedValueOnce(open);

    const res = await post("/api/orders/order-9/cancel", {}, cookie);

    expect(await res.json()).toMatchObject({ status: "dry_run", needs_signature: false });
    expect(gateway.cancelOrder).not.toHaveBeenCalled();
    const exec = await post("/api/orders/order-9/cancel/execute", { confirm_token: "x" }, cookie);
    expect(exec.status).toBe(403);
    expect(gateway.executeCancel).not.toHaveBeenCalled();
  });

  it("refuses to cancel an order that is no longer open", async () => {
    await withGuard();
    gateway.getOrder.mockResolvedValueOnce({ ...open, status: "complete" });

    const res = await post("/api/orders/order-9/cancel", {}, cookie);

    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "order_not_open" });
    expect(gateway.cancelOrder).not.toHaveBeenCalled();
  });

  it("finishes a CeFi cancel in one step", async () => {
    await withGuard();
    gateway.getOrder.mockResolvedValueOnce(open);
    gateway.cancelOrder.mockResolvedValueOnce(undefined);

    const res = await post("/api/orders/order-9/cancel", {}, cookie);

    expect(await res.json()).toMatchObject({ status: "cancel_requested", needs_signature: false });
  });

  it("signs a resting DeFi cancel's payloads on confirm, and only with the matching token", async () => {
    await withGuard();
    gateway.getOrder.mockResolvedValueOnce(open);
    gateway.cancelOrder.mockResolvedValueOnce({ payloads: [{ digest: "d", payload: "cancel-payload" }] });

    const prepared = (await (await post("/api/orders/order-9/cancel", {}, cookie)).json()) as { confirm: { token: string } };
    const wrong = await post("/api/orders/order-9/cancel/execute", { confirm_token: "nope" }, cookie);
    const res = await post("/api/orders/order-9/cancel/execute", { confirm_token: prepared.confirm.token }, cookie);

    expect(wrong.status).toBe(403);
    expect(await res.json()).toEqual({ order_id: "order-9", status: "cancel_pending" });
    const [, orderId, signatures] = gateway.executeCancel.mock.calls[0]!;
    expect(orderId).toBe("order-9");
    expect(verifiesStamp(signatures[0]!, "cancel-payload")).toBe(true);
  });
});

describe("wallet additions", () => {
  let cookie: string;

  beforeEach(async () => {
    freshApp();
    ({ cookie } = await signUp());
  });

  function send(method: string, path: string, body?: unknown) {
    return app.request(path, {
      method,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  it("adds, lists with prices and removes watchlist symbols", async () => {
    expect((await post("/api/watchlist", { symbol: "aaplx" }, cookie)).status).toBe(201);
    await post("/api/watchlist", { symbol: "AAPLX" }, cookie);
    expect((await post("/api/watchlist", { symbol: "NOPE" }, cookie)).status).toBe(400);

    const list = (await (await get("/api/watchlist", cookie)).json()) as { symbol: string; price: string; underlying: string }[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ symbol: "AAPLX", underlying: "AAPL", price: "250" });
    expect(priceBook.want).toHaveBeenCalledWith([{ symbol: "AAPLX", economic_asset_id: "econ-aaplx" }]);

    expect((await send("DELETE", "/api/watchlist/AAPLX")).status).toBe(204);
    expect((await send("DELETE", "/api/watchlist/AAPLX")).status).toBe(404);
  });

  it("keeps an address book with validated, unique addresses", async () => {
    const created = await post("/api/address-book", { label: "Cold", address: SOLANA_ADDRESS, chain_family: "solana" }, cookie);
    const contact = (await created.json()) as { id: string };
    const dup = await post("/api/address-book", { label: "Again", address: SOLANA_ADDRESS, chain_family: "solana" }, cookie);
    const wrongChain = await post("/api/address-book", { label: "Bad", address: SOLANA_ADDRESS, chain_family: "evm" }, cookie);
    const renamed = await send("PATCH", `/api/address-book/${contact.id}`, { label: "Ledger" });

    expect(created.status).toBe(201);
    expect(dup.status).toBe(409);
    expect(wrongChain.status).toBe(400);
    expect(await renamed.json()).toMatchObject({ label: "Ledger", address: SOLANA_ADDRESS });
    expect(await (await get("/api/address-book", cookie)).json()).toHaveLength(1);
    expect((await send("DELETE", `/api/address-book/${contact.id}`)).status).toBe(204);
    expect(await (await get("/api/address-book", cookie)).json()).toEqual([]);
  });

  it("pages transactions by cursor and labels deposits", async () => {
    const deposit = {
      id: "t-in",
      type: "transfer",
      asset_flow: "in",
      status: "completed",
      transfer: { ...preparedTransfer("t-in"), status: "completed", direction: "in" },
    } as unknown as TransactionDetail;
    const buy = { id: "o-1", type: "order", asset_flow: "in", status: "completed", order: { side: "buy" } } as unknown as TransactionDetail;
    gateway.listTransactions.mockResolvedValueOnce({ data: [deposit, buy], pagination: { next_cursor: "n2", limit: 20 } });

    const res = await get("/api/transactions?cursor=n1&limit=20", cookie);

    const body = (await res.json()) as { data: { id: string; kind: string }[]; pagination: { next_cursor: string } };
    expect(gateway.listTransactions.mock.calls[0]![1]).toEqual({ cursor: "n1", limit: 20, type: undefined });
    expect(body.data.map((t) => t.kind)).toEqual(["deposit", "buy"]);
    expect(body.pagination.next_cursor).toBe("n2");
  });

  it("reads one transaction by id, and 404s one it can't find", async () => {
    const buy = { id: "o-1", type: "order", status: "completed", order: { side: "sell" } } as unknown as TransactionDetail;
    gateway.listTransactions.mockResolvedValueOnce({ data: [buy], pagination: { next_cursor: null, limit: 1 } });
    gateway.listTransactions.mockResolvedValueOnce({ data: [], pagination: { next_cursor: null, limit: 1 } });

    const found = await get("/api/transactions/o-1", cookie);
    const missing = await get("/api/transactions/o-2", cookie);

    expect(await found.json()).toMatchObject({ id: "o-1", kind: "sell" });
    expect(gateway.listTransactions.mock.calls[0]![1]).toEqual({ id: "o-1", limit: 1 });
    expect(missing.status).toBe(404);
  });

  it("revalues today's holdings along the price history", async () => {
    gateway.portfolio.mockResolvedValueOnce({
      balances: [
        { ...holding("AAPLX", "2"), asset_id: AAPLX.id, stable: false },
        { ...holding("USDC", "10"), stable: true },
      ],
    } as unknown as Awaited<ReturnType<Gateway["portfolio"]>>);
    gateway.priceHistoryBatch.mockResolvedValueOnce({
      window: "7d",
      resolution: "4h",
      results: [{ asset_id: "econ-aaplx", symbol: "AAPLX", points: [{ t: "2026-11-20T00:00:00Z", price: "200" }, { t: "2026-11-21T00:00:00Z", price: "250" }] }],
    });

    const res = await get("/api/portfolio/history?window=7d", cookie);

    expect(gateway.priceHistoryBatch.mock.calls[0]).toEqual([{ assetIds: ["econ-aaplx"] }, "7d", "4h"]);
    expect(await res.json()).toMatchObject({
      basis: "current_holdings",
      points: [
        { t: "2026-11-20T00:00:00Z", value_usd: "410.00" },
        { t: "2026-11-21T00:00:00Z", value_usd: "510.00" },
      ],
      change_usd: "100.00",
    });
    expect((await get("/api/portfolio/history?window=5y", cookie)).status).toBe(400);
  });
});

describe("jars", () => {
  let cookie: string;

  beforeEach(async () => {
    freshApp();
    ({ cookie } = await signUp());
    // $100 of USDC split across Solana and Base, plus a non-cash token that must not count.
    gateway.balances.mockResolvedValue({
      data: [
        { symbol: "USDC", chain: "solana", total: "60", available: "60", stable: true },
        { symbol: "USDC", chain: "base", total: "40", available: "40", stable: true },
        { symbol: "SOL", chain: "solana", total: "3", available: "3", stable: false },
      ],
    } as unknown as Awaited<ReturnType<Gateway["balances"]>>);
  });

  function send(method: string, path: string, body?: unknown) {
    return app.request(path, {
      method,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  interface Summary {
    cash_usd: string;
    allocated_usd: string;
    available_usd: string;
    over_allocated_usd: string;
    jars: { id: string; name: string; allocated_usd: string; covered_usd: string; target_usd: string | null }[];
  }

  it("creates a jar, moves cash in and out, and reports what's free", async () => {
    const created = await send("POST", "/api/jars", { name: "Holiday", emoji: "🏖", target_usd: "500", target_date: "2026-12-20", initial_usd: "25" });
    expect(created.status).toBe(201);
    const jar = (await created.json()) as { id: string; allocated_usd: string; target_usd: string };
    expect(jar).toMatchObject({ allocated_usd: "25.00", target_usd: "500.00" });

    const moved = (await (await send("POST", `/api/jars/${jar.id}/move`, { amount: "10.5", direction: "in" })).json()) as Summary;
    expect(moved).toMatchObject({ cash_usd: "100.00", allocated_usd: "35.50", available_usd: "64.50", over_allocated_usd: "0.00" });

    const out = (await (await send("POST", `/api/jars/${jar.id}/move`, { amount: "5.50", direction: "out" })).json()) as Summary;
    expect(out.jars[0]!.allocated_usd).toBe("30.00");

    const list = (await (await get("/api/jars", cookie)).json()) as Summary;
    expect(list).toMatchObject({ allocated_usd: "30.00", available_usd: "70.00" });
  });

  it("never lets allocations exceed the USDC cash across chains", async () => {
    const tooBig = await send("POST", "/api/jars", { name: "Car", initial_usd: "100.01" });
    expect(tooBig.status).toBe(422);
    expect(await tooBig.json()).toMatchObject({ code: "insufficient_cash" });

    const a = (await (await send("POST", "/api/jars", { name: "A", initial_usd: "80" })).json()) as { id: string };
    const b = (await (await send("POST", "/api/jars", { name: "B" })).json()) as { id: string };
    const over = await send("POST", `/api/jars/${b.id}/move`, { amount: "20.01", direction: "in" });
    expect(over.status).toBe(422);
    expect((await send("POST", `/api/jars/${b.id}/move`, { amount: "20", direction: "in" })).status).toBe(200);
    const drain = await send("POST", `/api/jars/${a.id}/move`, { amount: "80.01", direction: "out" });
    expect(drain.status).toBe(422);
    expect(await drain.json()).toMatchObject({ code: "insufficient_jar" });
  });

  it("counts every dollar stablecoin (PYUSD too) as cash, not just USDC", async () => {
    gateway.balances.mockResolvedValue({
      data: [
        { symbol: "PYUSD", chain: "solana", total: "17", available: "17", stable: false },
        { symbol: "USDC", chain: "base", total: "3", available: "3", stable: true },
        { symbol: "CBBTC", chain: "base", total: "0.0002", available: "0.0002", stable: false },
      ],
    } as unknown as Awaited<ReturnType<Gateway["balances"]>>);
    const created = await send("POST", "/api/jars", { name: "Holiday", initial_usd: "15" });
    expect(created.status).toBe(201);
    const list = (await (await get("/api/jars", cookie)).json()) as Summary;
    expect(list).toMatchObject({ cash_usd: "20.00", allocated_usd: "15.00", available_usd: "5.00" });
    expect((await send("POST", "/api/jars", { name: "Car", initial_usd: "5.01" })).status).toBe(422);
  });

  it("flags jars as over-allocated when cash later drops, without shrinking them", async () => {
    const jar = (await (await send("POST", "/api/jars", { name: "Rent", initial_usd: "80" })).json()) as { id: string };
    gateway.balances.mockResolvedValue({
      data: [{ symbol: "USDC", chain: "solana", total: "40", available: "40", stable: true }],
    } as unknown as Awaited<ReturnType<Gateway["balances"]>>);

    const list = (await (await get("/api/jars", cookie)).json()) as Summary;
    expect(list).toMatchObject({ cash_usd: "40.00", allocated_usd: "80.00", available_usd: "0.00", over_allocated_usd: "40.00" });
    expect(list.jars[0]).toMatchObject({ allocated_usd: "80.00", covered_usd: "40.00" });
    // Moving out always works, even while over-allocated.
    expect((await send("POST", `/api/jars/${jar.id}/move`, { amount: "50", direction: "out" })).status).toBe(200);
  });

  it("edits, validates and deletes jars", async () => {
    const jar = (await (await send("POST", "/api/jars", { name: "Gifts", initial_usd: "10" })).json()) as { id: string };

    const renamed = await send("PATCH", `/api/jars/${jar.id}`, { name: "Presents", target_usd: null, color: "#2bd68e" });
    expect(await renamed.json()).toMatchObject({ name: "Presents", target_usd: null, color: "#2bd68e" });
    expect((await send("PATCH", `/api/jars/${jar.id}`, {})).status).toBe(400);
    expect((await send("POST", "/api/jars", { name: "" })).status).toBe(400);
    expect((await send("POST", "/api/jars", { name: "X", initial_usd: "1.234" })).status).toBe(400);
    expect((await send("POST", `/api/jars/${jar.id}/move`, { amount: "0", direction: "in" })).status).toBe(400);

    expect((await send("DELETE", `/api/jars/${jar.id}`)).status).toBe(204);
    expect((await send("DELETE", `/api/jars/${jar.id}`)).status).toBe(404);
    expect(await (await get("/api/jars", cookie)).json()).toMatchObject({ allocated_usd: "0.00", available_usd: "100.00", jars: [] });
  });

  it("requires a signed-in customer", async () => {
    expect((await get("/api/jars")).status).toBe(401);
  });
});

describe("password change", () => {
  beforeEach(freshApp);

  it("needs the current password, then revokes older sessions and signs this one in again", async () => {
    const { cookie, email } = await signUp();

    const wrong = await post("/api/password/change", { current_password: "nope-nope", new_password: "brand-new-pass" }, cookie);
    const same = await post("/api/password/change", { current_password: "password123", new_password: "password123" }, cookie);
    const res = await post("/api/password/change", { current_password: "password123", new_password: "brand-new-pass" }, cookie);

    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toMatchObject({ code: "wrong_password" });
    expect(same.status).toBe(400);
    expect(res.status).toBe(200);
    expect((await get("/api/me", cookie)).status).toBe(401);
    expect((await get("/api/me", sessionCookie(res))).status).toBe(200);
    expect((await post("/api/login", { email, password: "brand-new-pass" })).status).toBe(200);
  });

  it("requires a signed-in customer", async () => {
    const res = await post("/api/password/change", { current_password: "a", new_password: "brand-new-pass" });

    expect(res.status).toBe(401);
  });
});

describe("market routes", () => {
  let cookie: string;

  beforeEach(async () => {
    freshApp();
    ({ cookie } = await signUp());
  });

  it("groups stock listings by underlying and prices only the page", async () => {
    const res = await get("/api/markets/stocks?q=aap", cookie);

    const body = (await res.json()) as {
      total: number;
      data: { underlying: string; headline_symbol: string; issuers: string[]; orderable: boolean; listings: { symbol: string }[] }[];
    };
    expect(body.total).toBe(1);
    expect(body.data[0]).toMatchObject({ underlying: "AAPL", headline_symbol: "AAPLX", orderable: true });
    expect(body.data[0]!.listings.map((l) => l.symbol)).toEqual(["AAPLX", "AAPLON", "AAPLC"]);
    expect(priceBook.want.mock.calls[0]![0]).toHaveLength(3);
  });

  it("filters by issuer and chain", async () => {
    const ondo = (await (await get("/api/markets/stocks?issuer=ondo", cookie)).json()) as { data: { listings: unknown[] }[] };
    const none = (await (await get("/api/markets/stocks?chain=base", cookie)).json()) as { total: number };

    expect(ondo.data[0]!.listings).toHaveLength(1);
    expect(none.total).toBe(0);
    expect((await get("/api/markets/stocks?issuer=acme", cookie)).status).toBe(400);
  });

  it("details one listing with candles by economic id and its sibling listings", async () => {
    const res = await get("/api/markets/AAPLX?window=7d", cookie);

    const body = (await res.json()) as { symbol: string; candles: { available: boolean }; listings: unknown[]; watchlisted: boolean };
    expect(body).toMatchObject({ symbol: "AAPLX", underlying: "AAPL", price: "250", watchlisted: false, candles: { available: true } });
    expect(body.listings).toHaveLength(3);
    expect(gateway.candles.mock.calls[0]).toEqual([{ assetIds: ["econ-aaplx"] }, "7d", "4h"]);
  });

  it("still details a listing whose price source has no candles", async () => {
    gateway.candles.mockRejectedValueOnce(new TMError(400, { type: "invalid_argument", message: "candles unavailable" }));

    const res = await get("/api/markets/AAPLON", cookie);

    expect(await res.json()).toMatchObject({ candles: { available: false, data: [] } });
  });

  it("404s an unlisted symbol", async () => {
    expect((await get("/api/markets/NOPE", cookie)).status).toBe(404);
  });

  it("streams polled prices for the requested symbols", async () => {
    const res = await get("/api/stream/prices?symbols=AAPLX,SOL", cookie);

    expect(res.headers.get("Content-Type")).toMatch(/text\/event-stream/);
    const reader = res.body!.getReader();
    const { value } = await reader.read();
    await reader.cancel();
    const text = new TextDecoder().decode(value);
    expect(text).toContain("event: prices");
    const data = JSON.parse(text.split("data: ")[1]!.split("\n")[0]!) as Record<string, { price: string }>;
    expect(data.AAPLX!.price).toBe("250");
    expect(data.SOL!.price).toBe("150.25");
    expect(gateway.streamBbo).not.toHaveBeenCalled();
  });
});

describe("ramp routes", () => {
  let cookie: string;

  async function withGuard(guard: Partial<typeof OPEN_GUARD> = {}) {
    freshApp({ ...OPEN_GUARD, ...guard });
    ({ cookie } = await signUp());
  }

  it("creates an onramp for the customer and returns the provider page", async () => {
    await withGuard();

    const res = await post("/api/ramps/onramp", { provider: "APPLE_PAY", amount_usd: "50", chain: "solana" }, cookie);

    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      ramp_id: "ramp-1",
      redirect_url: "https://pay.example/checkout/ramp-1",
      provider_name: "Apple Pay",
      requested_chain: "solana",
    });
    const [userId, body] = gateway.createRamp.mock.calls[0]!;
    expect(userId).toMatch(/^user-cust_/);
    // The ramp API takes no chain; Apple Pay needs a channel.
    expect(body).toEqual({ payment_method: "APPLE_PAY", direction: "onramp", amount: "50", channel: "web" });
  });

  it("refuses Venmo, an offramp to Apple Pay, and bad amounts without calling upstream", async () => {
    await withGuard();

    const venmo = await post("/api/ramps/onramp", { provider: "VENMO", amount_usd: "20" }, cookie);
    const applePayOut = await post("/api/ramps/offramp", { provider: "APPLE_PAY", amount_usd: "5" }, cookie);
    const tooPrecise = await post("/api/ramps/onramp", { provider: "PAYPAL", amount_usd: "10.123" }, cookie);
    const tooBig = await post("/api/ramps/onramp", { provider: "PAYPAL", amount_usd: "100001" }, cookie);

    expect([venmo.status, applePayOut.status, tooPrecise.status, tooBig.status]).toEqual([400, 400, 400, 400]);
    expect(gateway.createRamp).not.toHaveBeenCalled();
  });

  it.each([
    ["phone_not_verified", 422, "phone_not_verified", /verified phone number/],
    ["amount_below_minimum", 422, "amount_below_minimum", /below PayPal's minimum of \$10/],
    ["guest_checkout_limit_exceeded", 422, "guest_checkout_limit_exceeded", /guest-checkout limit/],
    ["country_restricted", 403, "region_unavailable", /isn't available in your region/],
  ])("maps the provider precondition %s to a clear message", async (upstreamCode, status, code, message) => {
    await withGuard();
    gateway.createRamp.mockRejectedValueOnce(
      new TMError(upstreamCode === "country_restricted" ? 403 : 422, {
        type: "failed_precondition",
        code: upstreamCode,
        message: "upstream text",
        metadata: { min_amount: "10" },
      }),
    );

    const res = await post("/api/ramps/onramp", { provider: "PAYPAL", amount_usd: "5" }, cookie);

    expect(res.status).toBe(status);
    const body = (await res.json()) as { code: string; message: string };
    expect(body.code).toBe(code);
    expect(body.message).toMatch(message);
  });

  it("simulates a cash-out under DRY_RUN: nothing is created upstream, signed or sent", async () => {
    await withGuard({ dryRun: true, maxOrderUsd: 10 });

    const created = await post("/api/ramps/offramp", { provider: "PAYPAL", amount_usd: "5" }, cookie);
    const { ramp_id, status, simulated } = (await created.json()) as { ramp_id: string; status: string; simulated: unknown };
    const prepared = (await (await post(`/api/ramps/${ramp_id}/prepare`, {}, cookie)).json()) as { confirm: { token: string }; simulated: boolean };
    const executed = await post(`/api/ramps/${ramp_id}/execute`, { confirm_token: prepared.confirm.token }, cookie);

    expect(created.status).toBe(201);
    expect(status).toBe("simulated");
    expect(simulated).toBeTruthy();
    expect(prepared.simulated).toBe(true);
    expect(await executed.json()).toMatchObject({ status: "dry_run" });
    expect(gateway.createRamp).not.toHaveBeenCalled();
    expect(gateway.prepareRamp).not.toHaveBeenCalled();
    expect(gateway.executeRamp).not.toHaveBeenCalled();
  });

  it("caps a cash-out like an order", async () => {
    await withGuard({ maxOrderUsd: 10 });

    const res = await post("/api/ramps/offramp", { provider: "COINBASE", amount_usd: "10.01" }, cookie);

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "over_cap" });
    expect(gateway.createRamp).not.toHaveBeenCalled();
  });

  it("runs a live cash-out through prepare, the confirm token and execute, signing the prepared payloads", async () => {
    await withGuard();

    const created = (await (await post("/api/ramps/offramp", { provider: "PAYPAL", amount_usd: "5" }, cookie)).json()) as { ramp_id: string; redirect_url: string };
    const wrongToken = await post(`/api/ramps/${created.ramp_id}/execute`, { confirm_token: "nope" }, cookie);
    const prepared = (await (await post(`/api/ramps/${created.ramp_id}/prepare`, {}, cookie)).json()) as { confirm: { token: string }; transfer_id: string };
    const executed = await post(`/api/ramps/${created.ramp_id}/execute`, { confirm_token: prepared.confirm.token }, cookie);
    const again = await post(`/api/ramps/${created.ramp_id}/execute`, { confirm_token: prepared.confirm.token }, cookie);

    expect(created.redirect_url).toBe("https://pay.example/checkout/ramp-1");
    expect(gateway.createRamp.mock.calls[0]![1]).toMatchObject({ direction: "offramp", payment_method: "PAYPAL", amount: "5" });
    expect([403, 409]).toContain(wrongToken.status);
    expect(prepared.transfer_id).toBe("rt-1");
    expect(executed.status).toBe(200);
    expect(await executed.json()).toMatchObject({ status: "pending", tx_hash: "5xRampTx", explorer_url: "https://solscan.io/tx/5xRampTx" });
    const [, rampId, transferId, signatures] = gateway.executeRamp.mock.calls[0]!;
    expect([rampId, transferId]).toEqual(["ramp-1", "rt-1"]);
    expect(verifiesStamp(signatures[0]!, "ramp-1-payload-1")).toBe(true);
    expect(again.status).toBe(404);
  });

  it("refuses an expired cash-out confirmation and never signs", async () => {
    await withGuard();
    vi.useFakeTimers({ toFake: ["Date"] });
    const created = (await (await post("/api/ramps/offramp", { provider: "PAYPAL", amount_usd: "5" }, cookie)).json()) as { ramp_id: string };
    const prepared = (await (await post(`/api/ramps/${created.ramp_id}/prepare`, {}, cookie)).json()) as { confirm: { token: string } };
    vi.advanceTimersByTime(61_000);

    const res = await post(`/api/ramps/${created.ramp_id}/execute`, { confirm_token: prepared.confirm.token }, cookie);

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "quote_stale" });
    expect(gateway.executeRamp).not.toHaveBeenCalled();
  });

  it("holds cash-outs to the total live cap, together with live trades", async () => {
    await withGuard({ maxTotalUsd: 20 });
    idt.liveTotalUsd.mockResolvedValue(18);
    const created = (await (await post("/api/ramps/offramp", { provider: "PAYPAL", amount_usd: "5" }, cookie)).json()) as { ramp_id: string };
    const prepared = (await (await post(`/api/ramps/${created.ramp_id}/prepare`, {}, cookie)).json()) as { confirm: { token: string } };

    const res = await post(`/api/ramps/${created.ramp_id}/execute`, { confirm_token: prepared.confirm.token }, cookie);

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "over_total_cap" });
    expect(gateway.executeRamp).not.toHaveBeenCalled();
  });

  it("refuses a cash-out that would need a bridge rather than signing it implicitly", async () => {
    await withGuard();
    gateway.createRamp.mockResolvedValueOnce({
      id: "ramp-2",
      redirect_url: "https://pay.example/r2",
      bridge_plan: { id: "b1", payloads: [{ digest: "x", payload: "y" }], steps: [], shortfall: { amount: "5", asset_symbol: "USDC" } },
    });

    const res = await post("/api/ramps/offramp", { provider: "PAYPAL", amount_usd: "5" }, cookie);

    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "bridge_required" });
  });

  it("never lets another customer prepare someone else's cash-out", async () => {
    await withGuard();
    const created = (await (await post("/api/ramps/offramp", { provider: "PAYPAL", amount_usd: "5" }, cookie)).json()) as { ramp_id: string };
    const other = await signUp();

    const res = await post(`/api/ramps/${created.ramp_id}/prepare`, {}, other.cookie);

    expect(res.status).toBe(404);
    expect(gateway.prepareRamp).not.toHaveBeenCalled();
  });

  it("lists the customer's ramps on behalf of their gateway user", async () => {
    await withGuard();

    const res = await get("/api/ramps?status=pending&limit=10", cookie);

    expect(res.status).toBe(200);
    const [userId, q] = gateway.listRamps.mock.calls[0]!;
    expect(userId).toMatch(/^user-cust_/);
    expect(q).toEqual({ status: "pending", limit: 10 });
  });
});

describe("account event stream route", () => {
  it("relays only the signed-in customer's events from the org-wide stream", async () => {
    freshApp();
    const { cookie } = await signUp();
    const me = gateway.createOrganizationUser.mock.results[0]!.value as Promise<OrganizationUser>;
    const userId = (await me).user_id;
    const frames = [
      `id: 1\nevent: order.filled\ndata: ${JSON.stringify({ id: "e1", type: "order.filled", user_id: "someone-else", data: { order_id: "theirs", status: "complete" } })}\n\n`,
      `id: 2\nevent: order.filled\ndata: ${JSON.stringify({ id: "e2", type: "order.filled", user_id: userId, data: { order_id: "mine", status: "complete", tx_hash: "5x" } })}\n\n`,
    ];
    gateway.streamEvents.mockImplementation(async () => {
      const encoder = new TextEncoder();
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            for (const f of frames) controller.enqueue(encoder.encode(f));
          },
        }),
      );
    });

    const res = await get("/api/stream/account", cookie);
    expect(res.headers.get("Content-Type")).toMatch(/text\/event-stream/);
    const reader = res.body!.getReader();
    let text = "";
    for (let i = 0; i < 10 && !text.includes("event: account"); i++) text += new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();

    expect(text).toContain("event: status");
    expect(text).toContain('"id":"mine"');
    expect(text).toContain('"tx_hash":"5x"');
    expect(text).not.toContain("theirs");
    // The org stream is opened without TM-On-Behalf-Of: the gateway wrapper takes no user id.
    expect(gateway.streamEvents.mock.calls[0]).toHaveLength(2);
  });

  it("needs a session", async () => {
    freshApp();
    expect((await get("/api/stream/account")).status).toBe(401);
    expect(gateway.streamEvents).not.toHaveBeenCalled();
  });
});

describe("security hardening", () => {
  const APP_URL = "http://localhost:5173";

  function appWith(extra: Partial<Parameters<typeof createApp>[0]> = {}) {
    freshApp();
    app = createApp({
      gateway,
      assets: catalog,
      prices: priceBook,
      guard: OPEN_GUARD,
      idt,
      notifyPasswordReset: (email, link) => resetLinks.push({ email, link }),
      appUrl: APP_URL,
      ...extra,
    });
  }

  function postWith(path: string, body: unknown, headers: Record<string, string>) {
    return app.request(path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  }

  beforeEach(() => appWith());

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe("headers", () => {
    it("sends the security headers and no-store on API answers, errors included", async () => {
      for (const res of [await get("/api/nope"), await get("/api/me"), await get("/api/demo-login")]) {
        const csp = res.headers.get("Content-Security-Policy") ?? "";
        expect(csp).toContain("default-src 'self'");
        expect(csp).toContain("script-src 'self'");
        expect(csp).toContain("style-src 'self' https://fonts.googleapis.com");
        expect(csp).toContain("font-src 'self' https://fonts.gstatic.com data:");
        expect(csp).toContain("frame-ancestors 'none'");
        expect(csp).toContain("object-src 'none'");
        expect(csp).toContain("worker-src 'self'");
        expect(csp).not.toContain("unsafe-inline");
        expect(csp).not.toContain("upgrade-insecure-requests");
        expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
        expect(res.headers.get("X-Frame-Options")).toBe("DENY");
        expect(res.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
        expect(res.headers.get("Permissions-Policy")).toMatch(/camera=\(\).*microphone=\(\).*clipboard-write=\(self\)/);
        expect(res.headers.get("Cache-Control")).toBe("no-store");
        expect(res.headers.get("Strict-Transport-Security")).toBeNull();
      }
    });

    it("adds HSTS and upgrade-insecure-requests only when the site is https", async () => {
      appWith({ appUrl: "https://cryptoshi.fly.dev" });

      const res = await get("/api/me");

      expect(res.headers.get("Strict-Transport-Security")).toBe("max-age=63072000; includeSubDomains");
      expect(res.headers.get("Content-Security-Policy")).toContain("upgrade-insecure-requests");
    });
  });

  describe("cross-site request checks", () => {
    const login = { email: "nobody@example.com", password: "password123" };

    it.each([
      ["a foreign Origin", { Origin: "https://evil.example" }],
      ["Origin null", { Origin: "null" }],
      ["a cross-site fetch without Origin", { "Sec-Fetch-Site": "cross-site" }],
      ["a same-site (sibling subdomain) fetch without Origin", { "Sec-Fetch-Site": "same-site" }],
    ])("refuses a state-changing request with %s before it runs", async (_, headers) => {
      const res = await postWith("/api/signup", { email: "csrf@example.com", password: "password123" }, headers);

      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: "cross_site" });
      expect(gateway.createOrganizationUser).not.toHaveBeenCalled();
    });

    it.each([
      ["the APP_URL origin (the Vite dev server)", { Origin: APP_URL }],
      ["an Origin matching the request's own host", { Origin: "http://127.0.0.1:4747", Host: "127.0.0.1:4747" }],
      ["Sec-Fetch-Site same-origin", { "Sec-Fetch-Site": "same-origin" }],
      ["no browser headers at all (curl, demo:seed)", {}],
    ])("lets through a request from %s", async (_, headers) => {
      const res = await postWith("/api/login", login, headers);

      expect(res.status).toBe(401);
    });

    it("leaves reads alone", async () => {
      const res = await app.request("/api/demo-login", { headers: { Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" } });

      expect(res.status).toBe(200);
    });
  });

  describe("rate limits", () => {
    it("locks an email after 10 failed sign-ins, answering 429 with Retry-After, even for the right password", async () => {
      const { email } = await signUp();
      for (let i = 0; i < 10; i++) expect((await post("/api/login", { email, password: "wrong-password" })).status).toBe(401);

      const locked = await post("/api/login", { email: email.toUpperCase(), password: "password123" });

      expect(locked.status).toBe(429);
      expect(Number(locked.headers.get("Retry-After"))).toBeGreaterThan(0);
      expect(Number(locked.headers.get("Retry-After"))).toBeLessThanOrEqual(15 * 60);
      expect(await locked.json()).toMatchObject({ type: "resource_exhausted", code: "rate_limited" });
    });

    it("answers an unknown email exactly like a wrong password, and limits it the same way", async () => {
      const { email } = await signUp();
      const known = await post("/api/login", { email, password: "wrong-password" });
      const unknown = await post("/api/login", { email: "ghost@example.com", password: "wrong-password" });

      expect(unknown.status).toBe(known.status);
      expect(await unknown.json()).toEqual(await known.json());
      for (let i = 0; i < 9; i++) await post("/api/login", { email: "ghost@example.com", password: "wrong-password" });
      expect((await post("/api/login", { email: "ghost@example.com", password: "x" })).status).toBe(429);
    });

    it("doesn't count successful sign-ins against the account, so the shared demo login keeps working", async () => {
      const { email } = await signUp();
      for (let i = 0; i < 12; i++) expect((await post("/api/login", { email, password: "password123" })).status).toBe(200);
    });

    it("limits sign-in attempts per IP (Fly-Client-IP on Fly), whatever the email", async () => {
      vi.stubEnv("FLY_APP_NAME", "cryptoshi");
      const from = (ip: string, n: number) => postWith("/api/login", { email: `ip${n}@example.com`, password: "wrong-password" }, { "Fly-Client-IP": ip });
      for (let i = 0; i < 30; i++) expect((await from("198.51.100.7", i)).status).toBe(401);

      const blocked = await from("198.51.100.7", 99);
      const other = await from("203.0.113.9", 100);

      expect(blocked.status).toBe(429);
      expect(blocked.headers.get("Retry-After")).toMatch(/^\d+$/);
      expect(other.status).toBe(401);
    });

    it("limits sign-ups per IP", async () => {
      for (let i = 0; i < 10; i++) await post("/api/signup", { email: `many${i}@example.com`, password: "password123" });

      const res = await post("/api/signup", { email: "one-more@example.com", password: "password123" });

      expect(res.status).toBe(429);
      expect(res.headers.get("Retry-After")).toMatch(/^\d+$/);
    });

    it("limits reset requests per email without revealing whether it exists", async () => {
      for (const email of ["ghost@example.com", (await signUp()).email]) {
        for (let i = 0; i < 3; i++) expect((await post("/api/password/forgot", { email })).status).toBe(202);
        expect((await post("/api/password/forgot", { email })).status).toBe(429);
      }
    });

    it("enforces the 8-character minimum and allows long passwords", async () => {
      expect((await post("/api/signup", { email: "short@example.com", password: "1234567" })).status).toBe(400);
      expect((await post("/api/signup", { email: "long@example.com", password: "p".repeat(128) })).status).toBe(201);
    });
  });

  describe("session cookie", () => {
    it("is HttpOnly and SameSite=Lax, and Secure over https", async () => {
      const res = await app.request("https://cryptoshi.test/api/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "secure@example.com", password: "password123" }),
      });

      const cookie = res.headers.get("Set-Cookie") ?? "";
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/SameSite=Lax/);
      expect(cookie).toMatch(/Secure/);
    });

    it.skipIf(env.APP_URL.startsWith("https:"))("isn't Secure on plain-http localhost", async () => {
      const res = await post("/api/signup", { email: "plain@example.com", password: "password123" });

      expect(res.headers.get("Set-Cookie")).not.toMatch(/Secure/);
    });

    it("issues a new token on every sign-in and ends the one the request came with", async () => {
      const { cookie: first, email } = await signUp();

      const again = await app.request("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: first },
        body: JSON.stringify({ email, password: "password123" }),
      });
      const second = sessionCookie(again);

      expect(second).not.toBe(first);
      expect((await get("/api/me", second)).status).toBe(200);
      expect((await get("/api/me", first)).status).toBe(401);
    });

    it("revokes the token on the server at logout, so a copied cookie stops working", async () => {
      const { cookie, email } = await signUp();
      const other = sessionCookie(await post("/api/login", { email, password: "password123" }));

      await post("/api/logout", {}, cookie);

      expect((await get("/api/me", cookie)).status).toBe(401);
      expect((await get("/api/me", other)).status).toBe(200);
    });

    it("expires a session after 7 days on the server, whatever the browser keeps", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      const { cookie } = await signUp();

      vi.setSystemTime(Date.now() + 7 * 86_400_000 + 1_000);

      expect((await get("/api/me", cookie)).status).toBe(401);
    });
  });
});

describe("send guard", () => {
  let cookie: string;

  async function withGuard(guard: Partial<typeof OPEN_GUARD>) {
    freshApp({ ...OPEN_GUARD, ...guard });
    ({ cookie } = await signUp());
  }

  it("refuses a send over the per-send cap before creating anything upstream", async () => {
    await withGuard({ maxOrderUsd: 10 });

    const res = await post("/api/transfers", { asset_id: SOL.id, qty: "0.1", to: SOLANA_ADDRESS }, cookie);

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "over_cap" });
    expect(gateway.createTransfer).not.toHaveBeenCalled();
  });

  it("counts a dollar stable at $1 against the cap", async () => {
    await withGuard({ maxOrderUsd: 10 });

    const res = await post("/api/transfers", { asset_id: BASE_USDC.id, qty: "10.01", to: EVM_ADDRESS }, cookie);

    expect(await res.json()).toMatchObject({ code: "over_cap" });
  });

  it("never signs a live send of a token it can't price", async () => {
    await withGuard({});
    await post("/api/transfers", { asset_id: PENGU.id, qty: "5", to: SOLANA_ADDRESS }, cookie);

    const res = await post("/api/transfers/transfer-1/execute", {}, cookie);

    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "unpriced" });
    expect(gateway.executeTransfer).not.toHaveBeenCalled();
  });

  it("enforces the total cap across live trades and sends", async () => {
    await withGuard({ maxTotalUsd: 50 });
    idt.liveTotalUsd.mockResolvedValue(49);
    await post("/api/transfers", TRANSFER, cookie);

    const res = await post("/api/transfers/transfer-1/execute", {}, cookie);

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "over_total_cap" });
    expect(gateway.executeTransfer).not.toHaveBeenCalled();
  });

  it("adds each live send to the total", async () => {
    await withGuard({ maxTotalUsd: 2 });
    gateway.createTransfer.mockResolvedValueOnce(preparedTransfer("transfer-a")).mockResolvedValueOnce(preparedTransfer("transfer-b"));
    await post("/api/transfers", TRANSFER, cookie);
    await post("/api/transfers", TRANSFER, cookie);

    expect((await post("/api/transfers/transfer-a/execute", {}, cookie)).status).toBe(200);
    expect(await (await post("/api/transfers/transfer-b/execute", {}, cookie)).json()).toMatchObject({ code: "over_total_cap" });
    expect(gateway.executeTransfer).toHaveBeenCalledTimes(1);
  });
});
