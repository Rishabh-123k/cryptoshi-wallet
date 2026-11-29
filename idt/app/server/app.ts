import { existsSync } from "node:fs";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import type { AssetCatalog } from "./assets.ts";
import { env } from "./env.ts";
import type { IdtClient } from "./idt.ts";
import type { ResetNotifier } from "./password-reset.ts";
import { jarRoutes } from "./routes/jars.ts";
import { journalRoutes } from "./routes/journal.ts";
import { ApiError, errorResponse } from "./http.ts";
import type { PriceBook } from "./prices.ts";
import { authRoutes } from "./routes/auth.ts";
import { idtRoutes } from "./routes/idt.ts";
import { marketRoutes } from "./routes/markets.ts";
import { orderRoutes } from "./routes/orders.ts";
import { eventRoutes } from "./routes/events.ts";
import { healthRoutes } from "./routes/health.ts";
import { rampRoutes } from "./routes/ramps.ts";
import { transferRoutes } from "./routes/transfers.ts";
import { walletRoutes } from "./routes/wallet.ts";
import { noStore, sameOriginWrites, securityHeaders } from "./security.ts";
import type * as gateway from "./tm/gateway.ts";

export interface TradeGuard {
  dryRun: boolean;
  maxOrderUsd: number;
  maxTotalUsd: number;
}

export interface AppDeps {
  gateway: typeof gateway;
  assets: AssetCatalog;
  prices: PriceBook;
  guard: TradeGuard;
  idt: IdtClient;
  notifyPasswordReset: ResetNotifier;
  // The reviewer login shown on the sign-in page (DEMO_EMAIL/DEMO_PASSWORD), only while DRY_RUN is on.
  demo?: { email: string; password: string };
  // Where the web app is served (APP_URL): decides HSTS and the origin a state-changing request may come from.
  appUrl?: string;
}

const DIST = "./dist";

export function createApp(deps: AppDeps) {
  const appUrl = deps.appUrl ?? env.APP_URL;
  const app = new Hono()
    .use(securityHeaders(appUrl))
    .use("/api/*", noStore, sameOriginWrites(appUrl))
    .route("/api", healthRoutes(deps))
    .route("/api", authRoutes(deps))
    .route("/api", walletRoutes(deps))
    .route("/api", orderRoutes(deps))
    .route("/api", marketRoutes(deps))
    .route("/api", transferRoutes(deps))
    .route("/api", rampRoutes(deps))
    .route("/api", eventRoutes(deps))
    .route("/api", idtRoutes())
    .route("/api", journalRoutes(deps))
    .route("/api", jarRoutes(deps))
    .all("/api/*", () => {
      throw new ApiError(404, "not_found", "not found");
    });

  app.onError(errorResponse);

  if (existsSync(DIST)) {
    app.use("*", serveStatic({ root: DIST }));
    app.get("*", serveStatic({ path: `${DIST}/index.html` }));
  }

  return app;
}
