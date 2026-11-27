import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { jarTotals } from "../shared/validation.ts";
import type { OrganizationUserWallet } from "./tm/types.ts";

// The customer record and the store contract shared by the JSON-file store and the Postgres store.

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

export type JarInput = Omit<Jar, "id" | "created_at" | "updated_at">;
export type JarPatch = Partial<JarInput>;
export type ContactInput = Pick<Contact, "label" | "address" | "chain_family">;
export type ContactPatch = Partial<ContactInput>;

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

export class EmailTaken extends Error {
  constructor() {
    super("an account with this email already exists");
    this.name = "EmailTaken";
  }
}

// Money going into jars would take allocations past the wallet's cash.
export class InsufficientCash extends Error {
  constructor(
    readonly wantCents: number,
    readonly availableCents: number,
  ) {
    super("not enough free cash for that jar");
    this.name = "InsufficientCash";
  }
}

// Moving out more than a jar holds.
export class InsufficientJar extends Error {
  constructor(readonly jar: Jar) {
    super(`${jar.name} holds less than that`);
    this.name = "InsufficientJar";
  }
}

/** Password reset links: hashed, single use, 15 minutes. In-process for the JSON store, a table for Postgres. */
export interface ResetTokenStore {
  issue(customerId: string, now?: number): Promise<string | null> | string | null;
  consume(token: string, now?: number): Promise<string | undefined> | string | undefined;
}

/** Every write is atomic: the JSON store is synchronous in-process, the Postgres store locks the customer row. */
export interface CustomerStore {
  readonly kind: "json" | "postgres";
  findByEmail(email: string): Promise<Customer | undefined>;
  findById(id: string): Promise<Customer | undefined>;
  createCustomer(email: string, password: string): Promise<Customer>;
  setGatewayUser(id: string, user: { user_id: string; wallets: Wallet[] }): Promise<Customer>;
  setPassword(id: string, password: string): Promise<Customer>;
  addWatch(id: string, symbol: string): Promise<WatchItem[]>;
  removeWatch(id: string, symbol: string): Promise<boolean>;
  allWatchedSymbols(): Promise<string[]>;
  addContact(id: string, input: ContactInput): Promise<Contact>;
  updateContact(id: string, contactId: string, patch: ContactPatch): Promise<Contact | undefined>;
  removeContact(id: string, contactId: string): Promise<boolean>;
  /** With cashCents, refuses (InsufficientCash) an initial allocation the free cash can't cover. */
  addJar(id: string, input: JarInput, max: number, cashCents?: number): Promise<Jar>;
  updateJar(id: string, jarId: string, patch: JarPatch): Promise<Jar | undefined>;
  /** Moves cents in (checked against cashCents) or out (checked against the jar) in one atomic step. */
  moveJar(id: string, jarId: string, direction: "in" | "out", cents: number, cashCents: number): Promise<Jar | undefined>;
  removeJar(id: string, jarId: string): Promise<boolean>;
  resetTokens(): ResetTokenStore;
  close(): Promise<void>;
}

const SCRYPT = { N: 16384, r: 8, p: 1 } as const;
const KEY_LENGTH = 32;

function hashPassword(password: string, salt: Buffer): Buffer {
  return scryptSync(password, salt, KEY_LENGTH, SCRYPT);
}

export function newPasswordHash(password: string): { salt: string; hash: string } {
  const salt = randomBytes(16);
  return { salt: salt.toString("hex"), hash: hashPassword(password, salt).toString("hex") };
}

export function verifyPassword(customer: Customer, password: string): boolean {
  const expected = Buffer.from(customer.password.hash, "hex");
  const actual = hashPassword(password, Buffer.from(customer.password.salt, "hex"));
  return timingSafeEqual(expected, actual);
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function sessionVersion(customer: Customer): number {
  return customer.session_version ?? 0;
}

export function watchlist(customer: Customer): WatchItem[] {
  return customer.watchlist ?? [];
}

export function addressBook(customer: Customer): Contact[] {
  return customer.addressBook ?? [];
}

export function jars(customer: Customer): Jar[] {
  return customer.jars ?? [];
}

/** The jar ledger rules both stores apply inside their atomic section. */
export function checkJarMove(list: Jar[], jar: Jar, direction: "in" | "out", cents: number, cashCents: number): number {
  if (direction === "in") {
    const { available_cents } = jarTotals(cashCents, list.map((j) => j.allocated_cents));
    if (cents > available_cents) throw new InsufficientCash(cents, available_cents);
    return jar.allocated_cents + cents;
  }
  if (cents > jar.allocated_cents) throw new InsufficientJar(jar);
  return jar.allocated_cents - cents;
}

export function checkInitialAllocation(list: Jar[], initialCents: number, cashCents: number | undefined): void {
  if (cashCents === undefined || initialCents <= 0) return;
  const { available_cents } = jarTotals(cashCents, list.map((j) => j.allocated_cents));
  if (initialCents > available_cents) throw new InsufficientCash(initialCents, available_cents);
}
