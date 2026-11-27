import { randomBytes, randomUUID } from "node:crypto";
import {
  checkInitialAllocation,
  checkJarMove,
  DuplicateContact,
  EmailTaken,
  LimitReached,
  MAX_CONTACTS,
  MAX_WATCHLIST,
  newPasswordHash,
  normalizeEmail,
  type Contact,
  type Customer,
  type CustomerStore,
  type Jar,
  type ResetTokenStore,
  type WatchItem,
} from "./customer-model.ts";
import { isUniqueViolation, type Db, type Row } from "./db.ts";
import { digest, REISSUE_AFTER_MS, TTL_MS } from "./password-reset.ts";

// Tables come from supabase/migrations/0001_init.sql. Every write runs in a transaction that first locks the
// customer's row (SELECT … FOR UPDATE), so concurrent requests for one customer (two jar moves, a watchlist add
// racing the cap) are serialized exactly like the single-process JSON store.

const iso = (v: unknown): string => (v instanceof Date ? v : new Date(String(v))).toISOString();
const num = (v: unknown): number => Number(v);
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

const CUSTOMER_COLS =
  "id, email, password_salt, password_hash, external_ref_id, user_id, wallets, session_version, created_at";
const CONTACT_COLS = "id, label, address, chain_family, created_at, updated_at";
const JAR_COLS = "id, name, emoji, color, target_cents, target_date, allocated_cents, created_at, updated_at";

function toWatch(r: Row): WatchItem {
  return { symbol: String(r.symbol), added_at: iso(r.added_at) };
}

function toContact(r: Row): Contact {
  return {
    id: String(r.id),
    label: String(r.label),
    address: String(r.address),
    chain_family: r.chain_family as Contact["chain_family"],
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
  };
}

function toJar(r: Row): Jar {
  return {
    id: String(r.id),
    name: String(r.name),
    emoji: (r.emoji as string | null) ?? null,
    color: (r.color as string | null) ?? null,
    target_cents: numOrNull(r.target_cents),
    target_date: (r.target_date as string | null) ?? null,
    allocated_cents: num(r.allocated_cents),
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
  };
}

function parseWallets(v: unknown): Customer["wallets"] {
  return (typeof v === "string" ? JSON.parse(v) : (v ?? [])) as Customer["wallets"];
}

async function load(db: Db, row: Row): Promise<Customer> {
  const id = String(row.id);
  const [watch, contacts, jarRows] = await Promise.all([
    db.query("SELECT symbol, added_at FROM customer_watchlist WHERE customer_id = $1 ORDER BY seq", [id]),
    db.query(`SELECT ${CONTACT_COLS} FROM customer_contacts WHERE customer_id = $1 ORDER BY seq`, [id]),
    db.query(`SELECT ${JAR_COLS} FROM customer_jars WHERE customer_id = $1 ORDER BY seq`, [id]),
  ]);
  return {
    id,
    email: String(row.email),
    password: { salt: String(row.password_salt), hash: String(row.password_hash) },
    external_ref_id: String(row.external_ref_id),
    user_id: (row.user_id as string | null) ?? null,
    wallets: parseWallets(row.wallets),
    created_at: iso(row.created_at),
    session_version: num(row.session_version),
    watchlist: watch.map(toWatch),
    addressBook: contacts.map(toContact),
    jars: jarRows.map(toJar),
  };
}

/** Locks the customer's row for the rest of the transaction; throws for an unknown id like the JSON store. */
async function lock(db: Db, id: string): Promise<void> {
  const rows = await db.query("SELECT id FROM customers WHERE id = $1 FOR UPDATE", [id]);
  if (!rows.length) throw new Error(`unknown customer ${id}`);
}

async function watchRows(db: Db, id: string): Promise<WatchItem[]> {
  return (await db.query("SELECT symbol, added_at FROM customer_watchlist WHERE customer_id = $1 ORDER BY seq", [id])).map(toWatch);
}

async function contactRows(db: Db, id: string): Promise<Contact[]> {
  return (await db.query(`SELECT ${CONTACT_COLS} FROM customer_contacts WHERE customer_id = $1 ORDER BY seq`, [id])).map(toContact);
}

async function jarRowsOf(db: Db, id: string): Promise<Jar[]> {
  return (await db.query(`SELECT ${JAR_COLS} FROM customer_jars WHERE customer_id = $1 ORDER BY seq`, [id])).map(toJar);
}

async function writeJar(db: Db, id: string, jar: Jar): Promise<void> {
  await db.query(
    `UPDATE customer_jars SET name = $3, emoji = $4, color = $5, target_cents = $6, target_date = $7,
        allocated_cents = $8, updated_at = $9::timestamptz
      WHERE customer_id = $1 AND id = $2`,
    [id, jar.id, jar.name, jar.emoji, jar.color, jar.target_cents, jar.target_date, jar.allocated_cents, jar.updated_at],
  );
}

function pgResetTokens(db: Db): ResetTokenStore {
  return {
    async issue(customerId, now = Date.now()) {
      return db.tx(async (t) => {
        await lock(t, customerId);
        await t.query("DELETE FROM password_resets WHERE issued_at < $1::timestamptz", [new Date(now - TTL_MS).toISOString()]);
        const open = await t.query("SELECT issued_at FROM password_resets WHERE customer_id = $1", [customerId]);
        if (open.some((r) => now - new Date(iso(r.issued_at)).getTime() < REISSUE_AFTER_MS)) return null;
        await t.query("DELETE FROM password_resets WHERE customer_id = $1", [customerId]);
        const token = randomBytes(32).toString("base64url");
        await t.query("INSERT INTO password_resets (token_hash, customer_id, issued_at) VALUES ($1, $2, $3::timestamptz)", [
          digest(token),
          customerId,
          new Date(now).toISOString(),
        ]);
        return token;
      });
    },
    // One DELETE … RETURNING, so a token can be consumed once even by concurrent requests.
    async consume(token, now = Date.now()) {
      const rows = await db.query("DELETE FROM password_resets WHERE token_hash = $1 RETURNING customer_id, issued_at", [digest(token)]);
      const pending = rows[0];
      if (!pending || now - new Date(iso(pending.issued_at)).getTime() > TTL_MS) return undefined;
      return String(pending.customer_id);
    },
  };
}

export function pgCustomerStore(db: Db): CustomerStore {
  async function findById(id: string): Promise<Customer | undefined> {
    const rows = await db.query(`SELECT ${CUSTOMER_COLS} FROM customers WHERE id = $1`, [id]);
    return rows[0] ? load(db, rows[0]) : undefined;
  }

  async function mustFind(id: string): Promise<Customer> {
    const customer = await findById(id);
    if (!customer) throw new Error(`unknown customer ${id}`);
    return customer;
  }

  return {
    kind: "postgres",
    findById,
    async findByEmail(email) {
      const rows = await db.query(`SELECT ${CUSTOMER_COLS} FROM customers WHERE email = $1`, [normalizeEmail(email)]);
      return rows[0] ? load(db, rows[0]) : undefined;
    },

    async createCustomer(email, password) {
      const normalized = normalizeEmail(email);
      if ((await db.query("SELECT 1 FROM customers WHERE email = $1", [normalized])).length) throw new EmailTaken();
      const id = randomUUID();
      const { salt, hash } = newPasswordHash(password);
      const created_at = new Date().toISOString();
      try {
        await db.query(
          `INSERT INTO customers (id, email, password_salt, password_hash, external_ref_id, user_id, wallets, session_version, created_at)
           VALUES ($1, $2, $3, $4, $5, NULL, '[]'::jsonb, 0, $6::timestamptz)`,
          [id, normalized, salt, hash, `cust_${id}`, created_at],
        );
      } catch (err) {
        if (isUniqueViolation(err)) throw new EmailTaken(); // lost a race with a signup for the same email
        throw err;
      }
      return {
        id,
        email: normalized,
        password: { salt, hash },
        external_ref_id: `cust_${id}`,
        user_id: null,
        wallets: [],
        created_at,
        session_version: 0,
        watchlist: [],
        addressBook: [],
        jars: [],
      };
    },

    async setGatewayUser(id, user) {
      const wallets = user.wallets.map(({ chain_family, address }) => ({ chain_family, address }));
      const rows = await db.query("UPDATE customers SET user_id = $2, wallets = $3::jsonb WHERE id = $1 RETURNING id", [
        id,
        user.user_id,
        JSON.stringify(wallets),
      ]);
      if (!rows.length) throw new Error(`unknown customer ${id}`);
      return mustFind(id);
    },

    async setPassword(id, password) {
      const { salt, hash } = newPasswordHash(password);
      // One statement: the hash and the session version change together.
      const rows = await db.query(
        "UPDATE customers SET password_salt = $2, password_hash = $3, session_version = session_version + 1 WHERE id = $1 RETURNING id",
        [id, salt, hash],
      );
      if (!rows.length) throw new Error(`unknown customer ${id}`);
      return mustFind(id);
    },

    // Adding a symbol already watched is a no-op that keeps its original position.
    async addWatch(id, symbol) {
      const upper = symbol.toUpperCase();
      return db.tx(async (t) => {
        await lock(t, id);
        const list = await watchRows(t, id);
        if (list.some((w) => w.symbol === upper)) return list;
        if (list.length >= MAX_WATCHLIST) throw new LimitReached("the watchlist", MAX_WATCHLIST);
        await t.query("INSERT INTO customer_watchlist (customer_id, symbol, added_at) VALUES ($1, $2, $3::timestamptz)", [
          id,
          upper,
          new Date().toISOString(),
        ]);
        return watchRows(t, id);
      });
    },

    async removeWatch(id, symbol) {
      await mustExist(id);
      const rows = await db.query("DELETE FROM customer_watchlist WHERE customer_id = $1 AND symbol = $2 RETURNING symbol", [
        id,
        symbol.toUpperCase(),
      ]);
      return rows.length > 0;
    },

    async allWatchedSymbols() {
      const rows = await db.query("SELECT symbol, MIN(seq) AS first FROM customer_watchlist GROUP BY symbol ORDER BY first");
      return rows.map((r) => String(r.symbol));
    },

    async addContact(id, input) {
      return db.tx(async (t) => {
        await lock(t, id);
        const book = await contactRows(t, id);
        if (book.length >= MAX_CONTACTS) throw new LimitReached("the address book", MAX_CONTACTS);
        if (book.some((c) => c.address === input.address)) throw new DuplicateContact();
        const now = new Date().toISOString();
        const contact: Contact = { id: randomUUID(), ...input, created_at: now, updated_at: now };
        await t.query(
          `INSERT INTO customer_contacts (id, customer_id, label, address, chain_family, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz)`,
          [contact.id, id, contact.label, contact.address, contact.chain_family, now, now],
        );
        return contact;
      });
    },

    async updateContact(id, contactId, patch) {
      return db.tx(async (t) => {
        await lock(t, id);
        const book = await contactRows(t, id);
        const existing = book.find((c) => c.id === contactId);
        if (!existing) return undefined;
        if (patch.address && book.some((c) => c.id !== contactId && c.address === patch.address)) throw new DuplicateContact();
        const updated: Contact = { ...existing, ...patch, updated_at: new Date().toISOString() };
        await t.query(
          `UPDATE customer_contacts SET label = $3, address = $4, chain_family = $5, updated_at = $6::timestamptz
           WHERE customer_id = $1 AND id = $2`,
          [id, contactId, updated.label, updated.address, updated.chain_family, updated.updated_at],
        );
        return updated;
      });
    },

    async removeContact(id, contactId) {
      await mustExist(id);
      const rows = await db.query("DELETE FROM customer_contacts WHERE customer_id = $1 AND id = $2 RETURNING id", [id, contactId]);
      return rows.length > 0;
    },

    async addJar(id, input, max, cashCents) {
      return db.tx(async (t) => {
        await lock(t, id);
        const list = await jarRowsOf(t, id);
        checkInitialAllocation(list, input.allocated_cents, cashCents);
        if (list.length >= max) throw new LimitReached("jars", max);
        const now = new Date().toISOString();
        const jar: Jar = { id: randomUUID(), ...input, created_at: now, updated_at: now };
        await t.query(
          `INSERT INTO customer_jars (id, customer_id, name, emoji, color, target_cents, target_date, allocated_cents, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $10::timestamptz)`,
          [jar.id, id, jar.name, jar.emoji, jar.color, jar.target_cents, jar.target_date, jar.allocated_cents, now, now],
        );
        return jar;
      });
    },

    async updateJar(id, jarId, patch) {
      return db.tx(async (t) => {
        await lock(t, id);
        const existing = (await jarRowsOf(t, id)).find((j) => j.id === jarId);
        if (!existing) return undefined;
        const updated: Jar = { ...existing, ...patch, updated_at: new Date().toISOString() };
        await writeJar(t, id, updated);
        return updated;
      });
    },

    async moveJar(id, jarId, direction, cents, cashCents) {
      return db.tx(async (t) => {
        await lock(t, id);
        const list = await jarRowsOf(t, id);
        const existing = list.find((j) => j.id === jarId);
        if (!existing) return undefined;
        const allocated_cents = checkJarMove(list, existing, direction, cents, cashCents);
        const updated: Jar = { ...existing, allocated_cents, updated_at: new Date().toISOString() };
        await writeJar(t, id, updated);
        return updated;
      });
    },

    // Deleting a jar just drops its allocation, so the money is free cash again.
    async removeJar(id, jarId) {
      await mustExist(id);
      const rows = await db.query("DELETE FROM customer_jars WHERE customer_id = $1 AND id = $2 RETURNING id", [id, jarId]);
      return rows.length > 0;
    },

    resetTokens: () => pgResetTokens(db),
    close: () => db.end(),
  };

  async function mustExist(id: string): Promise<void> {
    if (!(await db.query("SELECT 1 FROM customers WHERE id = $1", [id])).length) throw new Error(`unknown customer ${id}`);
  }
}

/** Copies one JSON-store record into Postgres (db:import). A record whose id, email or external ref is already there is skipped, never overwritten. */
export async function importCustomer(db: Db, c: Customer): Promise<"inserted" | "skipped"> {
  return db.tx(async (t) => {
    const existing = await t.query("SELECT 1 FROM customers WHERE id = $1 OR email = $2 OR external_ref_id = $3", [
      c.id,
      normalizeEmail(c.email),
      c.external_ref_id,
    ]);
    if (existing.length) return "skipped";
    await t.query(
      `INSERT INTO customers (id, email, password_salt, password_hash, external_ref_id, user_id, wallets, session_version, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9::timestamptz)`,
      [
        c.id,
        normalizeEmail(c.email),
        c.password.salt,
        c.password.hash,
        c.external_ref_id,
        c.user_id,
        JSON.stringify(c.wallets ?? []),
        c.session_version ?? 0,
        c.created_at,
      ],
    );
    for (const w of c.watchlist ?? []) {
      await t.query("INSERT INTO customer_watchlist (customer_id, symbol, added_at) VALUES ($1, $2, $3::timestamptz)", [c.id, w.symbol, w.added_at]);
    }
    for (const k of c.addressBook ?? []) {
      await t.query(
        `INSERT INTO customer_contacts (id, customer_id, label, address, chain_family, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz)`,
        [k.id, c.id, k.label, k.address, k.chain_family, k.created_at, k.updated_at],
      );
    }
    for (const j of c.jars ?? []) {
      await t.query(
        `INSERT INTO customer_jars (id, customer_id, name, emoji, color, target_cents, target_date, allocated_cents, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $10::timestamptz)`,
        [j.id, c.id, j.name, j.emoji, j.color, j.target_cents, j.target_date, j.allocated_cents, j.created_at, j.updated_at],
      );
    }
    return "inserted";
  });
}
