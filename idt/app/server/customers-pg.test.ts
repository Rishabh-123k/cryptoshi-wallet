import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { newDb } from "pg-mem";
import { describe, expect, it } from "vitest";
import {
  DuplicateContact,
  EmailTaken,
  InsufficientCash,
  InsufficientJar,
  LimitReached,
  MAX_WATCHLIST,
  verifyPassword,
  type CustomerStore,
  type Jar,
} from "./customer-model.ts";
import { jsonCustomerStore } from "./customers-json.ts";
import { importCustomer, pgCustomerStore } from "./customers-pg.ts";
import { connectPostgres, type Db, type Row } from "./db.ts";
import { importFile, migrate } from "./db-tool.ts";

const MIGRATION_DIR = resolve(import.meta.dirname, "../../../supabase/migrations");
const MIGRATION = readFileSync(join(MIGRATION_DIR, "0001_init.sql"), "utf8");
const SOL_ADDRESS = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

// pg-mem can't parse ALTER … ENABLE ROW LEVEL SECURITY or the DO block, so it gets the CREATE statements only.
function createStatements(sql: string): string[] {
  return sql
    .replace(/--.*$/gm, "")
    .split(";")
    .map((s) => s.trim())
    .filter((s) => /^CREATE (TABLE|INDEX)/i.test(s));
}

/** An in-memory Postgres. pg-mem has no real transactions, so tx() serializes callers instead. */
function memDb(): Db {
  const mem = newDb();
  for (const stmt of createStatements(MIGRATION)) mem.public.none(stmt);
  const { Pool } = mem.adapters.createPg();
  const pool = new Pool();
  let chain: Promise<unknown> = Promise.resolve();
  const db: Db = {
    query: async <T extends Row>(text: string, params: unknown[] = []) => (await pool.query(text, params)).rows as T[],
    tx: <T>(fn: (d: Db) => Promise<T>) => {
      const run = chain.then(() => fn({ ...db, tx: (inner) => inner(db) }));
      chain = run.catch(() => undefined);
      return run as Promise<T>;
    },
    end: async () => undefined,
  };
  return db;
}

const JAR = { name: "Trip", emoji: null, color: null, target_cents: 50_000, target_date: "2027-06-01", allocated_cents: 0 };

const stores: [string, () => CustomerStore][] = [
  ["json", () => jsonCustomerStore(join(mkdtempSync(join(tmpdir(), "tensho-store-")), "customers.json"))],
  ["postgres (pg-mem)", () => pgCustomerStore(memDb())],
];

// The same behaviour, whichever store is selected.
describe.each(stores)("customer store: %s", (_name, make) => {
  it("creates, finds by email in any case, verifies the password and refuses a duplicate", async () => {
    const s = make();
    const created = await s.createCustomer("Maya@Example.com", "password123");
    const found = await s.findByEmail("maya@EXAMPLE.com");
    expect(found).toMatchObject({ id: created.id, email: "maya@example.com", user_id: null, wallets: [], external_ref_id: `cust_${created.id}` });
    expect(found!.created_at).toBe(created.created_at);
    expect(verifyPassword(found!, "password123")).toBe(true);
    expect(verifyPassword(found!, "password124")).toBe(false);
    await expect(s.createCustomer("MAYA@example.com", "x-password")).rejects.toThrow(EmailTaken);
    expect(await s.findById("nope")).toBeUndefined();
  });

  it("seats the gateway user and bumps the session version on a new password", async () => {
    const s = make();
    const { id } = await s.createCustomer("a@example.com", "password123");
    const wallets = [{ chain_family: "solana", address: SOL_ADDRESS }];
    expect((await s.setGatewayUser(id, { user_id: "user-1", wallets })).wallets).toEqual(wallets);
    const after = await s.setPassword(id, "new-password");
    expect(after.session_version).toBe(1);
    expect(verifyPassword(after, "new-password")).toBe(true);
    expect(await s.findById(id)).toMatchObject({ user_id: "user-1", wallets, session_version: 1 });
    await expect(s.setPassword("missing", "x")).rejects.toThrow(/unknown customer/);
  });

  it("keeps watchlist order, ignores repeats, caps it, and lists every watched symbol", async () => {
    const s = make();
    const a = await s.createCustomer("a@example.com", "password123");
    const b = await s.createCustomer("b@example.com", "password123");
    await s.addWatch(a.id, "aaplx");
    await s.addWatch(a.id, "SOL");
    expect((await s.addWatch(a.id, "AAPLX")).map((w) => w.symbol)).toEqual(["AAPLX", "SOL"]);
    await s.addWatch(b.id, "sol");
    expect(await s.allWatchedSymbols()).toEqual(["AAPLX", "SOL"]);
    expect(await s.removeWatch(a.id, "sol")).toBe(true);
    expect(await s.removeWatch(a.id, "sol")).toBe(false);
    for (let i = 0; i < MAX_WATCHLIST; i++) await s.addWatch(b.id, `T${i}`).catch(() => undefined);
    await expect(s.addWatch(b.id, "ONE-MORE")).rejects.toThrow(LimitReached);
    expect((await s.findById(a.id))!.watchlist!.map((w) => w.symbol)).toEqual(["AAPLX"]);
  });

  it("manages the address book with duplicate checks", async () => {
    const s = make();
    const { id } = await s.createCustomer("a@example.com", "password123");
    const contact = await s.addContact(id, { label: "Cold", address: SOL_ADDRESS, chain_family: "solana" });
    await expect(s.addContact(id, { label: "x", address: SOL_ADDRESS, chain_family: "solana" })).rejects.toThrow(DuplicateContact);
    const other = await s.addContact(id, { label: "Hot", address: "0x3fA9b1C47e0D2a8F5E6c9B04d71A2F8e5b3Cc21E", chain_family: "evm" });
    await expect(s.updateContact(id, other.id, { address: SOL_ADDRESS })).rejects.toThrow(DuplicateContact);
    const renamed = await s.updateContact(id, contact.id, { label: "Ledger" });
    expect(renamed).toMatchObject({ id: contact.id, label: "Ledger", address: SOL_ADDRESS, created_at: contact.created_at });
    expect(await s.updateContact(id, "missing", { label: "x" })).toBeUndefined();
    expect((await s.findById(id))!.addressBook!.map((c) => c.label)).toEqual(["Ledger", "Hot"]);
    expect(await s.removeContact(id, contact.id)).toBe(true);
    expect(await s.removeContact(id, contact.id)).toBe(false);
  });

  it("keeps the jar ledger inside the cash and the jar balance", async () => {
    const s = make();
    const { id } = await s.createCustomer("a@example.com", "password123");
    await expect(s.addJar(id, { ...JAR, allocated_cents: 2_000 }, 20, 1_000)).rejects.toThrow(InsufficientCash);
    const trip = await s.addJar(id, { ...JAR, allocated_cents: 600 }, 20, 1_000);
    expect(trip).toMatchObject({ name: "Trip", allocated_cents: 600, target_cents: 50_000, target_date: "2027-06-01" });
    const rainy = await s.addJar(id, { ...JAR, name: "Rainy day" }, 2);
    await expect(s.addJar(id, JAR, 2)).rejects.toThrow(LimitReached);

    const err = await s.moveJar(id, rainy.id, "in", 500, 1_000).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InsufficientCash);
    expect(err).toMatchObject({ wantCents: 500, availableCents: 400 });
    expect((await s.moveJar(id, rainy.id, "in", 400, 1_000))!.allocated_cents).toBe(400);
    await expect(s.moveJar(id, trip.id, "out", 601, 0)).rejects.toThrow(InsufficientJar);
    expect((await s.moveJar(id, trip.id, "out", 600, 0))!.allocated_cents).toBe(0);
    expect(await s.moveJar(id, "missing", "in", 1, 1_000)).toBeUndefined();

    const edited = await s.updateJar(id, trip.id, { name: "Japan", emoji: "🗻", target_cents: null });
    expect(edited).toMatchObject({ name: "Japan", emoji: "🗻", target_cents: null, allocated_cents: 0 });
    expect((await s.findById(id))!.jars!.map((j: Jar) => [j.name, j.allocated_cents])).toEqual([
      ["Japan", 0],
      ["Rainy day", 400],
    ]);
    expect(await s.removeJar(id, trip.id)).toBe(true);
    expect(await s.removeJar(id, trip.id)).toBe(false);
  });

  it("never lets concurrent moves push the jars past the cash", async () => {
    const s = make();
    const { id } = await s.createCustomer("a@example.com", "password123");
    const jar = await s.addJar(id, JAR, 20);
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => s.moveJar(id, jar.id, "in", 1_000, 3_000)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    expect((await s.findById(id))!.jars![0]!.allocated_cents).toBe(3_000);
  });

  it("issues single-use reset tokens, at most one per 30 seconds, valid for 15 minutes", async () => {
    const s = make();
    const { id } = await s.createCustomer("a@example.com", "password123");
    const resets = s.resetTokens();
    const t0 = Date.now();
    const token = (await resets.issue(id, t0))!;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await resets.issue(id, t0 + 1_000)).toBeNull();
    expect(await resets.consume(token, t0 + 2_000)).toBe(id);
    expect(await resets.consume(token, t0 + 3_000)).toBeUndefined();
    const late = (await resets.issue(id, t0 + 60_000))!;
    expect(await resets.consume(late, t0 + 60_000 + 15 * 60_000 + 1)).toBeUndefined();
  });
});

describe("postgres customer store", () => {
  it("never stores the plaintext password or a usable reset token", async () => {
    const db = memDb();
    const s = pgCustomerStore(db);
    const { id } = await s.createCustomer("a@example.com", "hunter2-plaintext");
    const token = (await s.resetTokens().issue(id))!;
    const dump = JSON.stringify([await db.query("SELECT * FROM customers"), await db.query("SELECT * FROM password_resets")]);
    expect(dump).not.toContain("hunter2-plaintext");
    expect(dump).not.toContain(token);
  });

  it("imports a JSON store file once, keeping ids, hashes, order and timestamps", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tensho-import-"));
    const file = join(dir, "customers.json");
    const json = jsonCustomerStore(file);
    const c = await json.createCustomer("maya@example.com", "password123");
    await json.setGatewayUser(c.id, { user_id: "user-1", wallets: [{ chain_family: "solana", address: SOL_ADDRESS }] });
    await json.setPassword(c.id, "password456");
    await json.addWatch(c.id, "SOL");
    await json.addWatch(c.id, "AAPLX");
    await json.addContact(c.id, { label: "Cold", address: SOL_ADDRESS, chain_family: "solana" });
    await json.addJar(c.id, { ...JAR, allocated_cents: 250 }, 20);
    await json.addJar(c.id, { ...JAR, name: "Second" }, 20);
    await json.createCustomer("other@example.com", "password123");

    const db = memDb();
    expect(await importFile(db, file)).toEqual({ customers: 2, skipped: 0, watchlist: 2, contacts: 1, jars: 2 });
    expect(await importFile(db, file)).toMatchObject({ customers: 0, skipped: 2 });

    const pg = pgCustomerStore(db);
    const before = (await jsonCustomerStore(file).findById(c.id))!;
    const after = (await pg.findById(c.id))!;
    expect(after).toEqual({ ...before, session_version: 1 });
    expect(verifyPassword(after, "password456")).toBe(true);
    expect(await importCustomer(db, { ...before, id: "new-id" })).toBe("skipped"); // same email
  });

  it("splits the migration into the statements pg-mem gets, and the full file covers RLS for every table", () => {
    const tables = [...MIGRATION.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1]);
    const rls = [...MIGRATION.matchAll(/ALTER TABLE (\w+) ENABLE ROW LEVEL SECURITY/g)].map((m) => m[1]);
    expect(tables).toHaveLength(12);
    expect(new Set(rls)).toEqual(new Set(tables));
    expect(MIGRATION).not.toMatch(/CREATE POLICY/i);
    expect(createStatements(MIGRATION).every((s) => /IF NOT EXISTS/.test(s))).toBe(true);
  });
});

// Against a real, throwaway Postgres: TEST_DATABASE_URL=postgres://… npm test -- customers-pg
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
describe.skipIf(!TEST_DATABASE_URL)("postgres customer store on a real database", () => {
  it("migrates twice (idempotent) and holds the jar invariant under real concurrency", async () => {
    const db = connectPostgres(TEST_DATABASE_URL!, { max: 5 });
    try {
      await migrate(db, MIGRATION_DIR);
      await migrate(db, MIGRATION_DIR);
      const s = pgCustomerStore(db);
      const { id } = await s.createCustomer(`t-${Date.now()}@example.com`, "password123");
      const jar = await s.addJar(id, JAR, 20);
      const results = await Promise.allSettled(Array.from({ length: 8 }, () => s.moveJar(id, jar.id, "in", 1_000, 3_000)));
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
      expect((await s.findById(id))!.jars![0]!.allocated_cents).toBe(3_000);
      await db.query("DELETE FROM customers WHERE id = $1", [id]);
    } finally {
      await db.end();
    }
  });
});
