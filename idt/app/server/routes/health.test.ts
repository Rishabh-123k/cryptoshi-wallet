import { describe, expect, it, vi } from "vitest";
import { healthRoutes } from "./health.ts";

const guard = (dryRun: boolean) => ({ dryRun, maxOrderUsd: 10, maxTotalUsd: 50 });
const demo = { email: "reviewer@example.com", password: "demo-password" };

describe("GET /api/health", () => {
  it("reports dry run, the customer store and the engine's store", async () => {
    const fetchEngine = vi.fn<typeof fetch>(async () => Response.json({ store: "postgres", postgres_down_reason: null }));
    const app = healthRoutes({ guard: guard(true) }, { customerStore: "postgres", engineUrl: "http://engine", fetchEngine });

    const res = await app.request("/health");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, dry_run: true, store: "postgres", engine: { ok: true, store: "postgres" } });
    expect(fetchEngine.mock.calls[0]![0]).toBe("http://engine/internal/store");
  });

  it("stays 200 when the engine is down, and says so", async () => {
    const fetchEngine = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });
    const app = healthRoutes({ guard: guard(true) }, { customerStore: "json", engineUrl: "http://engine", fetchEngine });

    const res = await app.request("/health");

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, store: "json", engine: { ok: false, store: null } });
  });
});

describe("GET /api/demo-login", () => {
  const fetchEngine = vi.fn<typeof fetch>();

  it("shows the reviewer login while DRY_RUN is on", async () => {
    const app = healthRoutes({ guard: guard(true), demo }, { fetchEngine });
    expect(await (await app.request("/demo-login")).json()).toEqual({ demo });
  });

  it("never shows it on a live server, or when none is configured", async () => {
    expect(await (await healthRoutes({ guard: guard(false), demo }, { fetchEngine }).request("/demo-login")).json()).toEqual({ demo: null });
    expect(await (await healthRoutes({ guard: guard(true) }, { fetchEngine }).request("/demo-login")).json()).toEqual({ demo: null });
  });
});
