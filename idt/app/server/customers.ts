import { jsonCustomerStore } from "./customers-json.ts";
import { pgCustomerStore } from "./customers-pg.ts";
import type { ContactInput, ContactPatch, CustomerStore, JarInput, JarPatch, Wallet } from "./customer-model.ts";
import { connectPostgres } from "./db.ts";
import { env } from "./env.ts";

export {
  addressBook,
  DuplicateContact,
  EmailTaken,
  InsufficientCash,
  InsufficientJar,
  jars,
  LimitReached,
  MAX_CONTACTS,
  MAX_WATCHLIST,
  sessionVersion,
  verifyPassword,
  watchlist,
  type Contact,
  type Customer,
  type CustomerStore,
  type Jar,
  type ResetTokenStore,
  type Wallet,
  type WatchItem,
} from "./customer-model.ts";

/**
 * The customer store: Postgres (Supabase) when DATABASE_URL is set, otherwise the JSON file at DATA_FILE.
 * Both implement CustomerStore with the same behaviour; see customers-json.ts and customers-pg.ts.
 */
export const customerStore: CustomerStore = env.DATABASE_URL
  ? pgCustomerStore(connectPostgres(env.DATABASE_URL))
  : jsonCustomerStore(env.DATA_FILE);

export const findByEmail = (email: string) => customerStore.findByEmail(email);
export const findById = (id: string) => customerStore.findById(id);
export const createCustomer = (email: string, password: string) => customerStore.createCustomer(email, password);
export const setGatewayUser = (id: string, user: { user_id: string; wallets: Wallet[] }) => customerStore.setGatewayUser(id, user);
export const setPassword = (id: string, password: string) => customerStore.setPassword(id, password);
export const addWatch = (id: string, symbol: string) => customerStore.addWatch(id, symbol);
export const removeWatch = (id: string, symbol: string) => customerStore.removeWatch(id, symbol);
export const allWatchedSymbols = () => customerStore.allWatchedSymbols();
export const addContact = (id: string, input: ContactInput) => customerStore.addContact(id, input);
export const updateContact = (id: string, contactId: string, patch: ContactPatch) => customerStore.updateContact(id, contactId, patch);
export const removeContact = (id: string, contactId: string) => customerStore.removeContact(id, contactId);
export const addJar = (id: string, input: JarInput, max: number, cashCents?: number) => customerStore.addJar(id, input, max, cashCents);
export const updateJar = (id: string, jarId: string, patch: JarPatch) => customerStore.updateJar(id, jarId, patch);
export const moveJar = (id: string, jarId: string, direction: "in" | "out", cents: number, cashCents: number) =>
  customerStore.moveJar(id, jarId, direction, cents, cashCents);
export const removeJar = (id: string, jarId: string) => customerStore.removeJar(id, jarId);
export const resetTokens = () => customerStore.resetTokens();
