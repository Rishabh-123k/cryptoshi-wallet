/**
 * npm run demo:seed: creates the reviewer account, or resets its password when it already exists.
 *
 *   DEMO_EMAIL=… DEMO_PASSWORD=… npm run demo:seed     (on Fly.io: fly ssh console, then cd /app/idt/app)
 *
 * It goes through the normal sign-up and sign-in routes, so a new account gets a True Markets gateway user with
 * its Solana and EVM wallets, exactly like a customer signing up in the browser. That is an outward-facing call,
 * so a person runs this, not a test. A reset bumps the session version, which signs out every open demo session.
 * Prints neither the email nor the password.
 *
 * Seeding a database (DATABASE_URL) needs WALLET_SIGNER_KEY set to the deployment's own demo key: without it the
 * new reviewer's wallets would be bound to whatever data/wallet-signer-key this machine has, which on your laptop
 * is the live wallet's signer.
 */
import { resolve } from "node:path";
import type { AppDeps } from "./app.ts";
import { findByEmail, setPassword } from "./customers.ts";
import { errorResponse } from "./http.ts";
import { authRoutes } from "./routes/auth.ts";

export interface SeedResult {
  action: "created" | "reset";
  ready: boolean;
  warning?: string;
}

type Profile = { ready?: boolean; warning?: string; message?: string };

export async function seedDemo(deps: Pick<AppDeps, "gateway" | "notifyPasswordReset">, email: string, password: string): Promise<SeedResult> {
  const routes = authRoutes(deps).onError(errorResponse);
  const call = async (path: string) => {
    const res = await routes.request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const body = (await res.json()) as Profile;
    if (!res.ok) throw new Error(`${path} answered ${res.status}: ${body.message ?? "no message"}`);
    return body;
  };

  const existing = await findByEmail(email);
  if (existing) await setPassword(existing.id, password);
  // Login seats a gateway user for an account whose wallet step failed earlier; signup seats a new one.
  const profile = await call(existing ? "/login" : "/signup");
  return { action: existing ? "reset" : "created", ready: profile.ready === true, warning: profile.warning };
}

async function main(): Promise<void> {
  const { env } = await import("./env.ts");
  if (!env.DEMO_EMAIL || !env.DEMO_PASSWORD) throw new Error("set DEMO_EMAIL and DEMO_PASSWORD (at least 8 characters)");
  if (!env.DRY_RUN) throw new Error("refusing to seed a public reviewer account while DRY_RUN is off");
  if (env.DATABASE_URL && !process.env.WALLET_SIGNER_KEY?.trim()) {
    throw new Error("set WALLET_SIGNER_KEY to the demo deployment's own signer key; refusing to bind demo wallets to data/wallet-signer-key");
  }
  const gateway = await import("./tm/gateway.ts");
  const result = await seedDemo(
    { gateway, notifyPasswordReset: () => {} },
    env.DEMO_EMAIL,
    env.DEMO_PASSWORD,
  );
  console.log(
    `demo account ${result.action} for DEMO_EMAIL (store: ${env.DATABASE_URL ? "postgres" : env.DATA_FILE}); ` +
      `gateway wallets: ${result.ready ? "ready" : `not ready (${result.warning ?? "unknown"}); run it again to retry`}`,
  );
  if (!result.ready) process.exitCode = 2;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  main()
    .catch((err: unknown) => {
      console.error(`demo:seed failed: ${(err as Error).message ?? String(err)}`);
      process.exitCode = 1;
    })
    // The customer store may hold a Postgres pool open.
    .finally(() => setTimeout(() => process.exit(), 100).unref());
}
