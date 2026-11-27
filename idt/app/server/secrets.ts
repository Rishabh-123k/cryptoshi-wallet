import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { env } from "./env.ts";

export const DATA_DIR = dirname(env.DATA_FILE);

export interface PersistentSecret {
  value: string;
  file: string;
  created: boolean;
}

// The env var that overrides a secret file when deployed: "session-secret" reads SESSION_SECRET.
export const secretEnvName = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]+/g, "_");

// Generated on first boot and kept in data/, so a disposable run needs no key setup. A deployment (Fly.io) sets
// the env var instead, so the secret survives without a volume. Secrets never go in the database.
export function persistentSecret(name: string, generate: () => string): PersistentSecret {
  const fromEnv = process.env[secretEnvName(name)]?.trim();
  if (fromEnv) return { value: fromEnv, file: `$${secretEnvName(name)}`, created: false };
  const file = join(DATA_DIR, name);
  if (existsSync(file)) return { value: readFileSync(file, "utf8").trim(), file, created: false };
  const value = generate();
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(file, value, { mode: 0o600 });
  return { value, file, created: true };
}
