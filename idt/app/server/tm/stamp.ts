import { createPublicKey, sign } from "node:crypto";
import { env } from "../env.ts";
import { persistentSecret } from "../secrets.ts";
import { generateP256Scalar, loadP256Key } from "./keys.ts";
import type { UnsignedPayload } from "./types.ts";

export const walletSigner = persistentSecret("wallet-signer-key", generateP256Scalar);

const signer = loadP256Key(walletSigner.value);

// The public demo lists the local live wallet's public key in FORBIDDEN_SIGNER_PUBKEYS, so a copied key can't
// boot there: every process that can sign (the server, demo:seed) stops here before it serves or signs anything.
export function assertSignerAllowed(publicKeyHex: string, forbidden: readonly string[], source: string): void {
  if (!forbidden.includes(publicKeyHex.toLowerCase())) return;
  throw new Error(
    `refusing to start: the wallet signer key from ${source} has public key ${publicKeyHex}, which FORBIDDEN_SIGNER_PUBKEYS lists. ` +
      "This deployment must use its own fresh WALLET_SIGNER_KEY, never the local live wallet's (see DEPLOY.md).",
  );
}

assertSignerAllowed(signer.publicKeyCompressedHex, env.FORBIDDEN_SIGNER_PUBKEYS, walletSigner.file);

export const signerPublicKeyCompressedHex = signer.publicKeyCompressedHex;
export const signerPublicKey = createPublicKey(signer.privateKey);

export function stamp(payload: string): string {
  const signature = sign("sha256", Buffer.from(payload), signer.privateKey).toString("hex");
  const json = JSON.stringify({
    publicKey: signer.publicKeyCompressedHex,
    signature,
    scheme: "SIGNATURE_SCHEME_TK_API_P256",
  });
  return Buffer.from(json).toString("base64url");
}

export function stampAll(payloads: readonly UnsignedPayload[]): string[] {
  return payloads.map((p) => stamp(p.payload));
}
