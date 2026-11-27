import postgres from "postgres";

export type Row = Record<string, unknown>;

/** The narrow SQL surface the Postgres customer store needs, so tests can run it on pg-mem. */
export interface Db {
  query<T extends Row = Row>(text: string, params?: unknown[]): Promise<T[]>;
  /** Runs fn in one transaction (nested calls join the outer one). */
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  end(): Promise<void>;
}

function isLocalHost(url: string): boolean {
  try {
    return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * Connects with a Postgres URL (Supabase's pooled "transaction" URL works: prepared statements are off, which
 * transaction pooling requires). TLS is required unless the host is local or the URL says sslmode=disable.
 */
export function connectPostgres(url: string, options: { max?: number } = {}): Db {
  const ssl = isLocalHost(url) || /[?&]sslmode=disable\b/.test(url) ? false : ("require" as const);
  const sql = postgres(url, {
    prepare: false,
    ssl,
    max: options.max ?? 5,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => undefined,
  });
  const wrap = (s: postgres.Sql | postgres.TransactionSql, inTx: boolean): Db => ({
    query: <T extends Row>(text: string, params: unknown[] = []) =>
      s.unsafe(text, params as postgres.ParameterOrJSON<never>[]) as unknown as Promise<T[]>,
    tx: <T>(fn: (db: Db) => Promise<T>): Promise<T> =>
      inTx ? fn(wrap(s, true)) : ((sql.begin((t) => fn(wrap(t, true))) as unknown) as Promise<T>),
    end: () => sql.end({ timeout: 5 }),
  });
  return wrap(sql, false);
}

/** The Postgres error code for a unique violation. */
export function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "23505";
}
