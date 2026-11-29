/**
 * One-off database chores for the Postgres (Supabase) customer and engine store.
 *
 *   npm run db:migrate   applies supabase/migrations/*.sql in order (all idempotent)
 *   npm run db:import    copies DATA_FILE (data/customers.json) into Postgres; existing ids/emails are skipped.
 *                        Refused unless CRYPTOSHI_IMPORT_CONFIRM=copy-real-accounts: those are real accounts, and
 *                        the public demo uses its own Supabase project that never holds them.
 *
 * Both read DATABASE_URL. Neither prints the URL, emails, password hashes or any other record content: only counts.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { CustomerFile } from "./customers-json.ts";
import { importCustomer } from "./customers-pg.ts";
import { connectPostgres, type Db } from "./db.ts";
import { env } from "./env.ts";

const MIGRATIONS = resolve(import.meta.dirname, "../../../supabase/migrations");

export const IMPORT_CONFIRM = "copy-real-accounts";

// The local customer file holds real accounts (emails, password hashes, live wallets). Copying them into the
// public demo's database would let them sign in there, so the import needs a deliberate opt-in.
export function assertImportConfirmed(value: string | undefined): void {
  if (value === IMPORT_CONFIRM) return;
  throw new Error(
    "db:import copies your real local accounts into DATABASE_URL. The public demo must use its own Supabase project " +
      `and never imports them. To copy them into a private database anyway, set CRYPTOSHI_IMPORT_CONFIRM=${IMPORT_CONFIRM}.`,
  );
}

export async function migrate(db: Db, dir = MIGRATIONS): Promise<string[]> {
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) await db.query(readFileSync(join(dir, f), "utf8"));
  return files;
}

export async function importFile(db: Db, dataFile: string) {
  const { customers } = JSON.parse(readFileSync(dataFile, "utf8")) as CustomerFile;
  const counts = { customers: 0, skipped: 0, watchlist: 0, contacts: 0, jars: 0 };
  for (const c of customers) {
    if ((await importCustomer(db, c)) === "skipped") {
      counts.skipped++;
      continue;
    }
    counts.customers++;
    counts.watchlist += c.watchlist?.length ?? 0;
    counts.contacts += c.addressBook?.length ?? 0;
    counts.jars += c.jars?.length ?? 0;
  }
  return counts;
}

async function main(command: string | undefined): Promise<void> {
  // Before connecting, so a refused import never touches the database.
  if (command === "import") assertImportConfirmed(process.env.CRYPTOSHI_IMPORT_CONFIRM);
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is not set (see supabase/README.md)");
  const db = connectPostgres(env.DATABASE_URL, { max: 1 });
  try {
    if (command === "migrate") {
      const files = await migrate(db);
      console.log(`applied ${files.length} migration file(s): ${files.join(", ")}`);
    } else if (command === "import") {
      if (!existsSync(env.DATA_FILE)) throw new Error(`no customer file at ${env.DATA_FILE}`);
      const n = await importFile(db, env.DATA_FILE);
      console.log(
        `imported ${n.customers} customer(s) with ${n.watchlist} watchlist item(s), ${n.contacts} contact(s) and ${n.jars} jar(s); ` +
          `skipped ${n.skipped} already in the database`,
      );
    } else {
      throw new Error("usage: tsx server/db-tool.ts migrate|import");
    }
  } finally {
    await db.end();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  main(process.argv[2]).catch((err: unknown) => {
    // Postgres errors can echo connection details; print the message and code only.
    const e = err as { message?: string; code?: string };
    console.error(`db-tool failed: ${e.message ?? String(err)}${e.code ? ` (${e.code})` : ""}`);
    process.exitCode = 1;
  });
}
