import { Hono } from "hono";
import type { AppDeps } from "../app.ts";
import { env } from "../env.ts";

export interface HealthOptions {
  customerStore?: "postgres" | "json";
  engineUrl?: string;
  fetchEngine?: typeof fetch;
}

const ENGINE_TIMEOUT_MS = 1500;

// The engine's own store name ("postgres", "snowflake", "sqlite"), or null when it doesn't answer in time.
async function engineStore(fetchEngine: typeof fetch, engineUrl: string): Promise<string | null> {
  try {
    const res = await fetchEngine(`${engineUrl}/internal/store`, { signal: AbortSignal.timeout(ENGINE_TIMEOUT_MS) });
    if (!res.ok) return null;
    const body = (await res.json()) as { store?: unknown };
    return typeof body.store === "string" ? body.store : "unknown";
  } catch {
    return null;
  }
}

/**
 * GET /api/health: the Fly.io health check. Always 200 while this process serves, so a slow engine never makes
 * Fly restart the machine; the body says what is up. No secrets, no URLs, no counts.
 * GET /api/demo-login: the reviewer login for the sign-in page, only while DRY_RUN is on.
 */
export function healthRoutes({ guard, demo }: Pick<AppDeps, "guard" | "demo">, options: HealthOptions = {}) {
  const customerStore = options.customerStore ?? (env.DATABASE_URL ? "postgres" : "json");
  const engineUrl = options.engineUrl ?? env.IDT_ENGINE_URL;
  const fetchEngine = options.fetchEngine ?? fetch;
  return new Hono()
    .get("/health", async (c) => {
      const store = await engineStore(fetchEngine, engineUrl);
      c.header("Cache-Control", "no-store");
      return c.json({
        ok: true,
        dry_run: guard.dryRun,
        store: customerStore,
        engine: { ok: store !== null, store },
      });
    })
    .get("/demo-login", (c) => c.json({ demo: guard.dryRun && demo ? demo : null }));
}
