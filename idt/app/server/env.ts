import { existsSync } from "node:fs";
import { z } from "zod";

if (existsSync(".env")) process.loadEnvFile(".env");

const schema = z.object({
  TM_API_KEY_PATH: z.string().default(".secrets"),
  // The key file's JSON content, for hosts without a key file (Fly.io secrets). Wins over TM_API_KEY_PATH. Never logged.
  TM_API_KEY_JSON: z.string().optional(),
  TM_TOKENS: z
    .string()
    .default(
      "SOL,JUP,JTO,PYTH,RAY,ORCA,DRIFT,W,RENDER,HNT,GRASS,BONK,WIF,PENGU,POPCAT,TRUMP,CBBTC@base,AERO@base,MORPHO@base,ZORA@base",
    )
    .transform((list) =>
      list
        .split(",")
        .map((symbol) => symbol.trim().toUpperCase())
        .filter(Boolean),
    ),
  API_PORT: z.coerce.number().int().positive().default(4747),
  DATA_FILE: z.string().default("data/customers.json"),
  // Set it to keep customers in Postgres (Supabase) instead of DATA_FILE. Never logged.
  DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:\/\//, "must be a postgres:// or postgresql:// connection string")
    .optional(),
  IDT_ENGINE_URL: z.string().url().default("http://127.0.0.1:8787"),
  // Where reset links point; the web app in dev.
  APP_URL: z.string().url().default("http://localhost:5173"),
  // Anything but the literal "false" keeps execution disabled.
  DRY_RUN: z
    .string()
    .default("true")
    .transform((v) => v.toLowerCase() !== "false"),
  MAX_ORDER_USD: z.coerce.number().positive().default(10),
  MAX_TOTAL_USD: z.coerce.number().positive().default(50),
  // The reviewer account `npm run demo:seed` creates. The sign-in page shows it only while DRY_RUN is on.
  DEMO_EMAIL: z.email().optional(),
  DEMO_PASSWORD: z.string().min(8).optional(),
  // Compressed P-256 public keys (66 hex chars, comma-separated) this server must never sign with: on the public
  // demo, the local live wallet's signer (npm run signer:pubkey prints it). Public keys aren't secret. A matching
  // WALLET_SIGNER_KEY makes the server refuse to start (tm/stamp.ts).
  FORBIDDEN_SIGNER_PUBKEYS: z
    .string()
    .default("")
    .transform((list) =>
      list
        .split(",")
        .map((key) => key.trim().toLowerCase())
        .filter(Boolean),
    )
    .pipe(z.array(z.string().regex(/^0[23][0-9a-f]{64}$/, "each entry must be a compressed P-256 public key (npm run signer:pubkey)"))),
});

type Env = z.infer<typeof schema>;

function parseEnv(): Env {
  // A blank line in .env means "use the default", not "set to empty".
  const raw = Object.fromEntries(
    Object.keys(schema.shape).map((name) => [name, process.env[name] || undefined]),
  );
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    throw new Error(`invalid environment:\n  ${problems.join("\n  ")}`);
  }
  return parsed.data;
}

export const env: Readonly<Env> = Object.freeze(parseEnv());
