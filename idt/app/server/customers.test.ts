import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let dataFile: string;

function loadStore() {
  return import("./customers.ts");
}

beforeEach(() => {
  dataFile = join(mkdtempSync(join(tmpdir(), "tensho-customers-")), "nested", "customers.json");
  vi.stubEnv("DATA_FILE", dataFile);
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("customers", () => {
  it("finds a created customer by email regardless of case and verifies the password", async () => {
    const store = await loadStore();
    const created = await store.createCustomer("Maya@Example.com", "password123");

    const found = await store.findByEmail("maya@EXAMPLE.com");

    expect(found?.id).toBe(created.id);
    expect(found?.external_ref_id).toMatch(/^cust_[A-Za-z0-9_-]{1,59}$/);
    expect(store.verifyPassword(found!, "password123")).toBe(true);
  });

  it("rejects a wrong password", async () => {
    const store = await loadStore();
    const created = await store.createCustomer("maya@example.com", "password123");

    expect(store.verifyPassword(created, "password124")).toBe(false);
  });

  it("refuses a second account for the same email", async () => {
    const store = await loadStore();
    await store.createCustomer("maya@example.com", "password123");

    await expect(store.createCustomer("MAYA@example.com", "other-password")).rejects.toThrow(store.EmailTaken);
  });

  it("persists the gateway user across a reload", async () => {
    const store = await loadStore();
    const created = await store.createCustomer("maya@example.com", "password123");
    const wallets = [
      { chain_family: "solana", address: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU" },
      { chain_family: "evm", address: "0x3fA9b1C47e0D2a8F5E6c9B04d71A2F8e5b3Cc21E" },
    ];
    await store.setGatewayUser(created.id, { user_id: "user-1", wallets });

    vi.resetModules();
    const reloaded = await (await loadStore()).findById(created.id);

    expect(reloaded?.user_id).toBe("user-1");
    expect(reloaded?.wallets).toEqual(wallets);
  });

  it("persists the watchlist and address book across a reload, atomically", async () => {
    const store = await loadStore();
    const created = await store.createCustomer("maya@example.com", "password123");
    await store.addWatch(created.id, "aaplx");
    await store.addWatch(created.id, "SOL");
    await store.addWatch(created.id, "AAPLX");
    await store.removeWatch(created.id, "SOL");
    const contact = await store.addContact(created.id, { label: "Cold", address: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU", chain_family: "solana" });
    await store.updateContact(created.id, contact.id, { label: "Ledger" });

    vi.resetModules();
    const reloaded = await loadStore();
    const customer = (await reloaded.findById(created.id))!;

    expect(reloaded.watchlist(customer).map((w) => w.symbol)).toEqual(["AAPLX"]);
    expect(reloaded.addressBook(customer)).toEqual([expect.objectContaining({ id: contact.id, label: "Ledger" })]);
    expect(await reloaded.allWatchedSymbols()).toEqual(["AAPLX"]);
    expect(existsSync(`${dataFile}.tmp`)).toBe(false);
    await expect(reloaded.addContact(created.id, { label: "x", address: contact.address, chain_family: "solana" })).rejects.toThrow(
      reloaded.DuplicateContact,
    );
    expect(await reloaded.removeContact(created.id, contact.id)).toBe(true);
    expect(await reloaded.removeContact(created.id, contact.id)).toBe(false);
  });

  it("caps the watchlist", async () => {
    const store = await loadStore();
    const created = await store.createCustomer("maya@example.com", "password123");
    for (let i = 0; i < store.MAX_WATCHLIST; i++) await store.addWatch(created.id, `T${i}`);

    await expect(store.addWatch(created.id, "ONE-MORE")).rejects.toThrow(store.LimitReached);
  });

  it("never writes the plaintext password", async () => {
    const store = await loadStore();
    await store.createCustomer("maya@example.com", "hunter2-plaintext");

    expect(readFileSync(dataFile, "utf8")).not.toContain("hunter2-plaintext");
  });
});
