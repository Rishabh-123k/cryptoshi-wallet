import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  addressBook,
  checkInitialAllocation,
  checkJarMove,
  DuplicateContact,
  EmailTaken,
  jars,
  LimitReached,
  MAX_CONTACTS,
  MAX_WATCHLIST,
  newPasswordHash,
  normalizeEmail,
  sessionVersion,
  watchlist,
  type Contact,
  type Customer,
  type CustomerStore,
  type Jar,
  type WatchItem,
} from "./customer-model.ts";
import { ResetTokens } from "./password-reset.ts";

export interface CustomerFile {
  customers: Customer[];
}

/**
 * The single-file store: everything lives in memory and each write replaces the file atomically (write a temp file,
 * then rename). Node runs these synchronously, so every operation is atomic within the process.
 */
export function jsonCustomerStore(dataFile: string): CustomerStore {
  const store: CustomerFile = existsSync(dataFile)
    ? (JSON.parse(readFileSync(dataFile, "utf8")) as CustomerFile)
    : { customers: [] };

  function persist(): void {
    mkdirSync(dirname(dataFile), { recursive: true });
    const tmp = `${dataFile}.tmp`;
    writeFileSync(tmp, JSON.stringify(store, null, 2));
    renameSync(tmp, dataFile);
  }

  const byEmail = (email: string) => {
    const normalized = normalizeEmail(email);
    return store.customers.find((c) => c.email === normalized);
  };
  const byId = (id: string) => store.customers.find((c) => c.id === id);
  function mustFind(id: string): Customer {
    const customer = byId(id);
    if (!customer) throw new Error(`unknown customer ${id}`);
    return customer;
  }

  return {
    kind: "json",
    findByEmail: async (email) => byEmail(email),
    findById: async (id) => byId(id),

    async createCustomer(email, password) {
      if (byEmail(email)) throw new EmailTaken();
      const id = randomUUID();
      const customer: Customer = {
        id,
        email: normalizeEmail(email),
        password: newPasswordHash(password),
        external_ref_id: `cust_${id}`,
        user_id: null,
        wallets: [],
        created_at: new Date().toISOString(),
      };
      store.customers.push(customer);
      persist();
      return customer;
    },

    async setGatewayUser(id, user) {
      const customer = mustFind(id);
      customer.user_id = user.user_id;
      customer.wallets = user.wallets.map(({ chain_family, address }) => ({ chain_family, address }));
      persist();
      return customer;
    },

    async setPassword(id, password) {
      const customer = mustFind(id);
      customer.password = newPasswordHash(password);
      customer.session_version = sessionVersion(customer) + 1;
      persist();
      return customer;
    },

    // Adding a symbol already watched is a no-op that keeps its original position.
    async addWatch(id, symbol) {
      const customer = mustFind(id);
      const list = watchlist(customer);
      const upper = symbol.toUpperCase();
      if (list.some((w) => w.symbol === upper)) return list;
      if (list.length >= MAX_WATCHLIST) throw new LimitReached("the watchlist", MAX_WATCHLIST);
      const next: WatchItem[] = [...list, { symbol: upper, added_at: new Date().toISOString() }];
      customer.watchlist = next;
      persist();
      return next;
    },

    async removeWatch(id, symbol) {
      const customer = mustFind(id);
      const list = watchlist(customer);
      const next = list.filter((w) => w.symbol !== symbol.toUpperCase());
      if (next.length === list.length) return false;
      customer.watchlist = next;
      persist();
      return true;
    },

    // Every symbol any customer watches, so the price poller keeps them fresh.
    allWatchedSymbols: async () => [...new Set(store.customers.flatMap((c) => watchlist(c).map((w) => w.symbol)))],

    async addContact(id, input) {
      const customer = mustFind(id);
      const book = addressBook(customer);
      if (book.length >= MAX_CONTACTS) throw new LimitReached("the address book", MAX_CONTACTS);
      if (book.some((c) => c.address === input.address)) throw new DuplicateContact();
      const now = new Date().toISOString();
      const contact: Contact = { id: randomUUID(), ...input, created_at: now, updated_at: now };
      customer.addressBook = [...book, contact];
      persist();
      return contact;
    },

    async updateContact(id, contactId, patch) {
      const customer = mustFind(id);
      const book = addressBook(customer);
      const existing = book.find((c) => c.id === contactId);
      if (!existing) return undefined;
      if (patch.address && book.some((c) => c.id !== contactId && c.address === patch.address)) throw new DuplicateContact();
      const updated = { ...existing, ...patch, updated_at: new Date().toISOString() };
      customer.addressBook = book.map((c) => (c.id === contactId ? updated : c));
      persist();
      return updated;
    },

    async removeContact(id, contactId) {
      const customer = mustFind(id);
      const book = addressBook(customer);
      const next = book.filter((c) => c.id !== contactId);
      if (next.length === book.length) return false;
      customer.addressBook = next;
      persist();
      return true;
    },

    async addJar(id, input, max, cashCents) {
      const customer = mustFind(id);
      const list = jars(customer);
      checkInitialAllocation(list, input.allocated_cents, cashCents);
      if (list.length >= max) throw new LimitReached("jars", max);
      const now = new Date().toISOString();
      const jar: Jar = { id: randomUUID(), ...input, created_at: now, updated_at: now };
      customer.jars = [...list, jar];
      persist();
      return jar;
    },

    async updateJar(id, jarId, patch) {
      const customer = mustFind(id);
      const list = jars(customer);
      const existing = list.find((j) => j.id === jarId);
      if (!existing) return undefined;
      const updated: Jar = { ...existing, ...patch, updated_at: new Date().toISOString() };
      customer.jars = list.map((j) => (j.id === jarId ? updated : j));
      persist();
      return updated;
    },

    async moveJar(id, jarId, direction, cents, cashCents) {
      const customer = mustFind(id);
      const list = jars(customer);
      const existing = list.find((j) => j.id === jarId);
      if (!existing) return undefined;
      const allocated_cents = checkJarMove(list, existing, direction, cents, cashCents);
      const updated: Jar = { ...existing, allocated_cents, updated_at: new Date().toISOString() };
      customer.jars = list.map((j) => (j.id === jarId ? updated : j));
      persist();
      return updated;
    },

    // Deleting a jar just drops its allocation, so the money is free cash again.
    async removeJar(id, jarId) {
      const customer = mustFind(id);
      const list = jars(customer);
      const next = list.filter((j) => j.id !== jarId);
      if (next.length === list.length) return false;
      customer.jars = next;
      persist();
      return true;
    },

    resetTokens: () => new ResetTokens(),
    close: async () => undefined,
  };
}
