import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { env } from "./env.ts";
import { DATA_DIR } from "./secrets.ts";
import type { OrganizationUserWallet } from "./tm/types.ts";

export type Wallet = OrganizationUserWallet;

export interface WatchItem {
  symbol: string;
  added_at: string;
}

export interface Contact {
  id: string;
  label: string;
  address: string;
  chain_family: "solana" | "evm";
  created_at: string;
  updated_at: string;
}

export interface Jar {
  id: string;
  name: string;
  emoji: string | null;
  color: string | null;
  target_cents: number | null;
  target_date: string | null;
  allocated_cents: number;
  created_at: string;
  updated_at: string;
}

export interface Customer {
  id: string;
  email: string;
  password: { salt: string; hash: string };
  external_ref_id: string;
  user_id: string | null;
  wallets: Wallet[];
  created_at: string;
  // Bumped on password reset; sessions signed with an older version stop working.
  session_version?: number;
  watchlist?: WatchItem[];
  addressBook?: Contact[];
  jars?: Jar[];
}

export const MAX_WATCHLIST = 100;
export const MAX_CONTACTS = 200;

export class LimitReached extends Error {
  constructor(what: string, max: number) {
    super(`${what} holds at most ${max} entries`);
    this.name = "LimitReached";
  }
}

export class DuplicateContact extends Error {
  constructor() {
    super("that address is already in the address book");
    this.name = "DuplicateContact";
  }
}

interface CustomerFile {
  customers: Customer[];
}

export class EmailTaken extends Error {
  constructor() {
    super("an account with this email already exists");
    this.name = "EmailTaken";
  }
}

const SCRYPT = { N: 16384, r: 8, p: 1 } as const;
const KEY_LENGTH = 32;

const DATA_FILE = env.DATA_FILE;

const store: CustomerFile = existsSync(DATA_FILE)
  ? (JSON.parse(readFileSync(DATA_FILE, "utf8")) as CustomerFile)
  : { customers: [] };

function persist(): void {
  mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${DATA_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(store, null, 2));
  renameSync(tmp, DATA_FILE);
}

function hashPassword(password: string, salt: Buffer): Buffer {
  return scryptSync(password, salt, KEY_LENGTH, SCRYPT);
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function findByEmail(email: string): Customer | undefined {
  const normalized = normalizeEmail(email);
  return store.customers.find((c) => c.email === normalized);
}

export function findById(id: string): Customer | undefined {
  return store.customers.find((c) => c.id === id);
}

export function createCustomer(email: string, password: string): Customer {
  if (findByEmail(email)) throw new EmailTaken();

  const id = randomUUID();
  const salt = randomBytes(16);
  const customer: Customer = {
    id,
    email: normalizeEmail(email),
    password: { salt: salt.toString("hex"), hash: hashPassword(password, salt).toString("hex") },
    external_ref_id: `cust_${id}`,
    user_id: null,
    wallets: [],
    created_at: new Date().toISOString(),
  };
  store.customers.push(customer);
  persist();
  return customer;
}

export function verifyPassword(customer: Customer, password: string): boolean {
  const expected = Buffer.from(customer.password.hash, "hex");
  const actual = hashPassword(password, Buffer.from(customer.password.salt, "hex"));
  return timingSafeEqual(expected, actual);
}

export function setGatewayUser(id: string, user: { user_id: string; wallets: Wallet[] }): Customer {
  const customer = findById(id);
  if (!customer) throw new Error(`unknown customer ${id}`);
  customer.user_id = user.user_id;
  customer.wallets = user.wallets.map(({ chain_family, address }) => ({ chain_family, address }));
  persist();
  return customer;
}

export function sessionVersion(customer: Customer): number {
  return customer.session_version ?? 0;
}

export function setPassword(id: string, password: string): Customer {
  const customer = findById(id);
  if (!customer) throw new Error(`unknown customer ${id}`);
  const salt = randomBytes(16);
  customer.password = { salt: salt.toString("hex"), hash: hashPassword(password, salt).toString("hex") };
  customer.session_version = sessionVersion(customer) + 1;
  persist();
  return customer;
}

function mustFind(id: string): Customer {
  const customer = findById(id);
  if (!customer) throw new Error(`unknown customer ${id}`);
  return customer;
}

export function watchlist(customer: Customer): WatchItem[] {
  return customer.watchlist ?? [];
}

// Adding a symbol already watched is a no-op that keeps its original position.
export function addWatch(id: string, symbol: string): WatchItem[] {
  const customer = mustFind(id);
  const list = watchlist(customer);
  const upper = symbol.toUpperCase();
  if (list.some((w) => w.symbol === upper)) return list;
  if (list.length >= MAX_WATCHLIST) throw new LimitReached("the watchlist", MAX_WATCHLIST);
  customer.watchlist = [...list, { symbol: upper, added_at: new Date().toISOString() }];
  persist();
  return customer.watchlist;
}

export function removeWatch(id: string, symbol: string): boolean {
  const customer = mustFind(id);
  const list = watchlist(customer);
  const next = list.filter((w) => w.symbol !== symbol.toUpperCase());
  if (next.length === list.length) return false;
  customer.watchlist = next;
  persist();
  return true;
}

// Every symbol any customer watches, so the price poller keeps them fresh.
export function allWatchedSymbols(): string[] {
  return [...new Set(store.customers.flatMap((c) => watchlist(c).map((w) => w.symbol)))];
}

export function addressBook(customer: Customer): Contact[] {
  return customer.addressBook ?? [];
}

export function addContact(id: string, input: Pick<Contact, "label" | "address" | "chain_family">): Contact {
  const customer = mustFind(id);
  const book = addressBook(customer);
  if (book.length >= MAX_CONTACTS) throw new LimitReached("the address book", MAX_CONTACTS);
  if (book.some((c) => c.address === input.address)) throw new DuplicateContact();
  const now = new Date().toISOString();
  const contact: Contact = { id: randomUUID(), ...input, created_at: now, updated_at: now };
  customer.addressBook = [...book, contact];
  persist();
  return contact;
}

export function updateContact(
  id: string,
  contactId: string,
  patch: Partial<Pick<Contact, "label" | "address" | "chain_family">>,
): Contact | undefined {
  const customer = mustFind(id);
  const book = addressBook(customer);
  const existing = book.find((c) => c.id === contactId);
  if (!existing) return undefined;
  if (patch.address && book.some((c) => c.id !== contactId && c.address === patch.address)) throw new DuplicateContact();
  const updated = { ...existing, ...patch, updated_at: new Date().toISOString() };
  customer.addressBook = book.map((c) => (c.id === contactId ? updated : c));
  persist();
  return updated;
}

export function removeContact(id: string, contactId: string): boolean {
  const customer = mustFind(id);
  const book = addressBook(customer);
  const next = book.filter((c) => c.id !== contactId);
  if (next.length === book.length) return false;
  customer.addressBook = next;
  persist();
  return true;
}

export function jars(customer: Customer): Jar[] {
  return customer.jars ?? [];
}

export function addJar(id: string, input: Omit<Jar, "id" | "created_at" | "updated_at">, max: number): Jar {
  const customer = mustFind(id);
  const list = jars(customer);
  if (list.length >= max) throw new LimitReached("jars", max);
  const now = new Date().toISOString();
  const jar: Jar = { id: randomUUID(), ...input, created_at: now, updated_at: now };
  customer.jars = [...list, jar];
  persist();
  return jar;
}

export function updateJar(id: string, jarId: string, patch: Partial<Omit<Jar, "id" | "created_at" | "updated_at">>): Jar | undefined {
  const customer = mustFind(id);
  const list = jars(customer);
  const existing = list.find((j) => j.id === jarId);
  if (!existing) return undefined;
  const updated: Jar = { ...existing, ...patch, updated_at: new Date().toISOString() };
  customer.jars = list.map((j) => (j.id === jarId ? updated : j));
  persist();
  return updated;
}

// Deleting a jar just drops its allocation, so the money is free cash again.
export function removeJar(id: string, jarId: string): boolean {
  const customer = mustFind(id);
  const list = jars(customer);
  const next = list.filter((j) => j.id !== jarId);
  if (next.length === list.length) return false;
  customer.jars = next;
  persist();
  return true;
}
