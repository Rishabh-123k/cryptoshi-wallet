import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateP256Scalar, loadP256Key } from "./tm/keys.ts";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tensho-pubkey-"));
  vi.stubEnv("DATA_FILE", join(dir, "customers.json"));
  vi.stubEnv("WALLET_SIGNER_KEY", "");
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("signer:pubkey", () => {
  it("returns only the compressed public key of data/wallet-signer-key", async () => {
    const key = generateP256Scalar();
    writeFileSync(join(dir, "wallet-signer-key"), key);
    const { localSignerPublicKey } = await import("./signer-pubkey.ts");

    const pub = localSignerPublicKey();

    expect(pub).toBe(loadP256Key(key).publicKeyCompressedHex);
    expect(pub).toMatch(/^0[23][0-9a-f]{64}$/);
    expect(pub).not.toContain(key);
  });

  it("prefers WALLET_SIGNER_KEY, like the server", async () => {
    const key = generateP256Scalar();
    vi.stubEnv("WALLET_SIGNER_KEY", key);
    const { localSignerPublicKey } = await import("./signer-pubkey.ts");

    expect(localSignerPublicKey()).toBe(loadP256Key(key).publicKeyCompressedHex);
  });

  it("fails without creating a key when there is none", async () => {
    const { localSignerPublicKey } = await import("./signer-pubkey.ts");

    expect(() => localSignerPublicKey()).toThrow(/no wallet signer here/);
  });
});
