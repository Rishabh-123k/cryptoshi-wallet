import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deps, TM_API_URL } from "./client.ts";
import * as gateway from "./gateway.ts";

const USER = "0e7c5a52-3a8b-4d6e-9f10-2b3c4d5e6f70";
const ASSET = "5f1d2c3b-4a59-4e6f-8a7b-9c0d1e2f3a4b";

const original = { ...deps };
let fetchMock: ReturnType<typeof vi.fn<typeof deps.fetch>>;

beforeEach(() => {
  fetchMock = vi.fn<typeof deps.fetch>(async () => new Response("{}", { status: 200 }));
  deps.fetch = fetchMock;
  deps.mintOrgToken = async () => "org-token";
  deps.organizationId = async () => "org-1";
});

afterEach(() => {
  Object.assign(deps, original);
});

interface Case {
  name: string;
  call: () => Promise<unknown>;
  method: string;
  path: string;
  authorized: boolean;
  onBehalfOf?: string;
  body?: unknown;
}

const cases: Case[] = [
  {
    name: "createOrganizationUser",
    call: () => gateway.createOrganizationUser("cust_1", "02ab"),
    method: "POST",
    path: "/v1/account/organizations/org-1/users",
    authorized: true,
    body: { external_ref_id: "cust_1", signer_public_key: "02ab" },
  },
  {
    name: "listAssets",
    call: () => gateway.listAssets(),
    method: "GET",
    path: "/v1/gateway/assets?venue=defi&limit=100",
    authorized: false,
  },
  {
    name: "priceHistory",
    call: () => gateway.priceHistory("SOL"),
    method: "GET",
    path: "/v1/defi/market/prices/history?symbol=SOL&window=24h&resolution=5m",
    authorized: false,
  },
  {
    name: "portfolio",
    call: () => gateway.portfolio(USER),
    method: "GET",
    path: "/v1/gateway/portfolio",
    authorized: true,
    onBehalfOf: USER,
  },
  {
    name: "balances",
    call: () => gateway.balances(USER),
    method: "GET",
    path: "/v1/gateway/balances",
    authorized: true,
    onBehalfOf: USER,
  },
  {
    name: "createOrder",
    call: () => gateway.createOrder(USER, { asset_id: ASSET, chain: "solana", side: "buy", qty: "1.20", qty_unit: "quote" }),
    method: "POST",
    path: "/v1/gateway/orders",
    authorized: true,
    onBehalfOf: USER,
    body: { asset_id: ASSET, chain: "solana", side: "buy", qty: "1.20", qty_unit: "quote", type: "market" },
  },
  {
    name: "executeOrder",
    call: () => gateway.executeOrder(USER, "ord-1", ["s1", "s2"]),
    method: "POST",
    path: "/v1/gateway/orders/ord-1/execute",
    authorized: true,
    onBehalfOf: USER,
    body: { signatures: ["s1", "s2"], auth_type: "api_key" },
  },
  {
    name: "getOrder",
    call: () => gateway.getOrder(USER, "ord-1"),
    method: "GET",
    path: "/v1/gateway/orders/ord-1",
    authorized: true,
    onBehalfOf: USER,
  },
  {
    name: "createTransfer",
    call: () => gateway.createTransfer(USER, { asset_id: ASSET, qty: "0.01", to: "addr" }),
    method: "POST",
    path: "/v1/gateway/transfers",
    authorized: true,
    onBehalfOf: USER,
    body: { asset_id: ASSET, qty: "0.01", to: "addr", qty_unit: "base" },
  },
  {
    name: "executeTransfer",
    call: () => gateway.executeTransfer(USER, "tr-1", ["s1"]),
    method: "POST",
    path: "/v1/gateway/transfers/tr-1/execute",
    authorized: true,
    onBehalfOf: USER,
    body: { signatures: ["s1"], auth_type: "api_key" },
  },
  {
    name: "getTransfer",
    call: () => gateway.getTransfer(USER, "tr-1"),
    method: "GET",
    path: "/v1/gateway/transfers/tr-1",
    authorized: true,
    onBehalfOf: USER,
  },
  {
    name: "listTransactions",
    call: () => gateway.listTransactions(USER),
    method: "GET",
    path: "/v1/gateway/transactions?limit=50",
    authorized: true,
    onBehalfOf: USER,
  },
  {
    name: "listAssets with an asset class",
    call: () => gateway.listAssets({ assetClass: "crypto,stock" }),
    method: "GET",
    path: "/v1/gateway/assets?asset_class=crypto%2Cstock",
    authorized: false,
  },
  {
    name: "restrictions",
    call: () => gateway.restrictions(),
    method: "GET",
    path: "/v1/gateway/assets/restrictions",
    authorized: false,
  },
  {
    name: "availability",
    call: () => gateway.availability(),
    method: "GET",
    path: "/v1/gateway/assets/availability",
    authorized: true,
  },
  {
    name: "listOrders",
    call: () => gateway.listOrders(USER, { status: ["pending", "active"], cursor: "c1" }),
    method: "GET",
    path: "/v1/gateway/orders?limit=50&cursor=c1&status=pending%2Cactive",
    authorized: true,
    onBehalfOf: USER,
  },
  {
    name: "cancelOrder",
    call: () => gateway.cancelOrder(USER, "ord-1"),
    method: "POST",
    path: "/v1/gateway/orders/ord-1/cancel",
    authorized: true,
    onBehalfOf: USER,
  },
  {
    name: "executeCancel",
    call: () => gateway.executeCancel(USER, "ord-1", ["s1"]),
    method: "POST",
    path: "/v1/gateway/orders/ord-1/cancel/execute",
    authorized: true,
    onBehalfOf: USER,
    body: { signatures: ["s1"], auth_type: "api_key" },
  },
  {
    name: "listTransfers",
    call: () => gateway.listTransfers(USER, { cursor: "c2" }),
    method: "GET",
    path: "/v1/gateway/transfers?limit=50&cursor=c2",
    authorized: true,
    onBehalfOf: USER,
  },
  {
    name: "listTransactions with a cursor",
    call: () => gateway.listTransactions(USER, { cursor: "next/1", limit: 20 }),
    method: "GET",
    path: "/v1/gateway/transactions?limit=20&cursor=next%2F1",
    authorized: true,
    onBehalfOf: USER,
  },
  {
    name: "listTransactions by id",
    call: () => gateway.listTransactions(USER, { id: "tx-1", limit: 1 }),
    method: "GET",
    path: "/v1/gateway/transactions?limit=1&id=tx-1",
    authorized: true,
    onBehalfOf: USER,
  },
  {
    name: "unifiedBalances",
    call: () => gateway.unifiedBalances(USER),
    method: "GET",
    path: "/v1/gateway/balances/unified",
    authorized: true,
    onBehalfOf: USER,
  },
  {
    name: "prices",
    call: () => gateway.prices("AAPLX"),
    method: "GET",
    path: "/v1/defi/market/prices?symbol=AAPLX",
    authorized: false,
  },
  {
    name: "priceHistoryBatch by economic asset id",
    call: () => gateway.priceHistoryBatch({ assetIds: ["e1", "e2"] }, "1d", "1h"),
    method: "GET",
    path: "/v1/defi/market/prices/history/batch?asset_ids=e1%2Ce2&window=1d&resolution=1h",
    authorized: false,
  },
  {
    name: "priceHistoryBatch by symbol",
    call: () => gateway.priceHistoryBatch({ symbols: ["AAPLX", "SOL"] }),
    method: "GET",
    path: "/v1/defi/market/prices/history/batch?symbols=AAPLX%2CSOL&window=24h&resolution=1h",
    authorized: false,
  },
  {
    name: "candles",
    call: () => gateway.candles({ assetIds: ["e1"] }, "7d", "1d"),
    method: "GET",
    path: "/v1/defi/market/prices/candles?asset_id=e1&window=7d&resolution=1d",
    authorized: false,
  },
];

it.each(cases)("$name", async (tc) => {
  await tc.call();

  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0]!;
  const headers = init!.headers as Record<string, string>;
  expect(url).toBe(`${TM_API_URL}${tc.path}`);
  expect(init!.method).toBe(tc.method);
  expect(headers.Authorization).toBe(tc.authorized ? "Bearer org-token" : undefined);
  expect(headers["TM-On-Behalf-Of"]).toBe(tc.onBehalfOf);
  expect(init!.body === undefined ? undefined : JSON.parse(init!.body as string)).toEqual(tc.body);
});

it("reads a 202 with no body as undefined (a CeFi cancel)", async () => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 202 }));

  await expect(gateway.cancelOrder(USER, "ord-1")).resolves.toBeUndefined();
});

it("relays the BBO stream response without reading it", async () => {
  const body = new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode("event: bbo\ndata: {}\n\n")) });
  fetchMock.mockResolvedValueOnce(new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } }));

  const res = await gateway.streamBbo();

  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url).toBe(`${TM_API_URL}/v1/defi/market/stream/bbo`);
  expect((init!.headers as Record<string, string>).Authorization).toBeUndefined();
  expect(res.headers.get("Content-Type")).toBe("text/event-stream");
  await res.body!.cancel();
});

it("throws the upstream envelope when the stream is refused", async () => {
  fetchMock.mockResolvedValueOnce(new Response('{"type":"resource_exhausted","message":"too many streams"}', { status: 429 }));

  await expect(gateway.streamBbo()).rejects.toMatchObject({ status: 429, message: "too many streams" });
});
