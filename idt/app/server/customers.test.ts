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
    const created = store.createCustomer("Maya@Example.com", "password123");

    const found = store.findByEmail("maya@EXAMPLE.com");

    expect(found?.id).toBe(created.id);
    expect(found?.external_ref_id).toMatch(/^cust_[A-Za-z0-9_-]{1,59}$/);
    expect(store.verifyPassword(found!, "password123")).toBe(true);
  });

  it("rejects a wrong password", async () => {
    const store = await loadStore();
    const created = store.createCustomer("maya@example.com", "password123");

    expect(store.verifyPassword(created, "password124")).toBe(false);
  });

  it("refuses a second account for the same email", async () => {
    const store = await loadStore();
    store.createCustomer("maya@example.com", "password123");

    expect(() => store.createCustomer("MAYA@example.com", "other-password")).toThrow(store.EmailTaken);
  });

  it("persists the gateway user across a reload", async () => {
    const store = await loadStore();
    const created = store.createCustomer("maya@example.com", "password123");
    const wallets = [
      { chain_family: "solana", address: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU" },
      { chain_family: "evm", address: "0x3fA9b1C47e0D2a8F5E6c9B04d71A2F8e5b3Cc21E" },
    ];
    store.setGatewayUser(created.id, { user_id: "user-1", wallets });

    vi.resetModules();
    const reloaded = (await loadStore()).findById(created.id);

    expect(reloaded?.user_id).toBe("user-1");
    expect(reloaded?.wallets).toEqual(wallets);
  });

  it("persists the watchlist and address book across a reload, atomically", async () => {
    const store = await loadStore();
    const created = store.createCustomer("maya@example.com", "password123");
    store.addWatch(created.id, "aaplx");
    store.addWatch(created.id, "SOL");
    store.addWatch(created.id, "AAPLX");
    store.removeWatch(created.id, "SOL");
    const contact = store.addContact(created.id, { label: "Cold", address: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU", chain_family: "solana" });
    store.updateContact(created.id, contact.id, { label: "Ledger" });

    vi.resetModules();
    const reloaded = await loadStore();
    const customer = reloaded.findById(created.id)!;

    expect(reloaded.watchlist(customer).map((w) => w.symbol)).toEqual(["AAPLX"]);
    expect(reloaded.addressBook(customer)).toEqual([expect.objectContaining({ id: contact.id, label: "Ledger" })]);
    expect(reloaded.allWatchedSymbols()).toEqual(["AAPLX"]);
    expect(existsSync(`${dataFile}.tmp`)).toBe(false);
    expect(() => reloaded.addContact(created.id, { label: "x", address: contact.address, chain_family: "solana" })).toThrow(
      reloaded.DuplicateContact,
    );
    expect(reloaded.removeContact(created.id, contact.id)).toBe(true);
    expect(reloaded.removeContact(created.id, contact.id)).toBe(false);
  });

  it("caps the watchlist", async () => {
    const store = await loadStore();
    const created = store.createCustomer("maya@example.com", "password123");
    for (let i = 0; i < store.MAX_WATCHLIST; i++) store.addWatch(created.id, `T${i}`);

    expect(() => store.addWatch(created.id, "ONE-MORE")).toThrow(store.LimitReached);
  });

  it("never writes the plaintext password", async () => {
    const store = await loadStore();
    store.createCustomer("maya@example.com", "hunter2-plaintext");

    expect(readFileSync(dataFile, "utf8")).not.toContain("hunter2-plaintext");
  });
});
