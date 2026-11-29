/**
 * npm run signer:pubkey: prints the compressed public key of this machine's wallet signer and nothing else.
 *
 * The signer is the one the server would use: WALLET_SIGNER_KEY when set, else data/wallet-signer-key. It never
 * prints the private key and never creates one. Put the output in fly.toml FORBIDDEN_SIGNER_PUBKEYS so the public
 * demo refuses to boot with this key (see DEPLOY.md).
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DATA_DIR, secretEnvName } from "./secrets.ts";
import { loadP256Key } from "./tm/keys.ts";

const NAME = "wallet-signer-key";

export function localSignerPublicKey(): string {
  const fromEnv = process.env[secretEnvName(NAME)]?.trim();
  const file = join(DATA_DIR, NAME);
  if (!fromEnv && !existsSync(file)) throw new Error(`no wallet signer here: WALLET_SIGNER_KEY is unset and ${file} doesn't exist`);
  return loadP256Key(fromEnv || readFileSync(file, "utf8").trim()).publicKeyCompressedHex;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    console.log(localSignerPublicKey());
  } catch (err) {
    // loadP256Key's errors name the format, never the key.
    console.error(`signer:pubkey failed: ${(err as Error).message}`);
    process.exitCode = 1;
  }
}
