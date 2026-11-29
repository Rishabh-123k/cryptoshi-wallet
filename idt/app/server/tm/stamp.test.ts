import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeStamp, verifiesStamp } from "../testing.ts";
import { signerPublicKeyCompressedHex, stamp, stampAll } from "./stamp.ts";

describe("stamp", () => {
  it("encodes the Turnkey API stamp JSON", () => {
    const decoded = decodeStamp(stamp("hello"));

    expect(Object.keys(decoded).sort()).toEqual(["publicKey", "scheme", "signature"]);
    expect(decoded.scheme).toBe("SIGNATURE_SCHEME_TK_API_P256");
    expect(decoded.publicKey).toBe(signerPublicKeyCompressedHex);
  });

  it("signs the payload bytes with a DER ECDSA signature", () => {
    const stamped = stamp("hello");

    expect(Buffer.from(decodeStamp(stamped).signature!, "hex")[0]).toBe(0x30);
    expect(verifiesStamp(stamped, "hello")).toBe(true);
    expect(verifiesStamp(stamped, "hellp")).toBe(false);
  });

  it("is base64url without padding", () => {
    expect(stamp("hello")).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});

describe("stampAll", () => {
  it("stamps each payload in order", () => {
    const [a, b] = stampAll([
      { digest: "da", payload: "a" },
      { digest: "db", payload: "b" },
    ]);

    expect(a).not.toBe(b);
    expect(verifiesStamp(a!, "a")).toBe(true);
    expect(verifiesStamp(b!, "b")).toBe(true);
  });
});

describe("FORBIDDEN_SIGNER_PUBKEYS", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function withSigner(forbidden: (publicKey: string) => string) {
    const { generateP256Scalar, loadP256Key } = await import("./keys.ts");
    const key = generateP256Scalar();
    vi.stubEnv("WALLET_SIGNER_KEY", key);
    vi.stubEnv("FORBIDDEN_SIGNER_PUBKEYS", forbidden(loadP256Key(key).publicKeyCompressedHex));
    vi.resetModules();
  }

  it("refuses to load a signer whose public key is listed, whatever the case", async () => {
    await withSigner((pub) => `02${"a".repeat(64)}, ${pub.toUpperCase()}`);

    await expect(import("./stamp.ts")).rejects.toThrow(/refusing to start: .*\$WALLET_SIGNER_KEY.*FORBIDDEN_SIGNER_PUBKEYS/);
  });

  it("loads a signer that isn't listed", async () => {
    await withSigner(() => `03${"b".repeat(64)}`);

    await expect(import("./stamp.ts")).resolves.toHaveProperty("signerPublicKeyCompressedHex");
  });

  it("rejects an entry that isn't a compressed public key", async () => {
    await withSigner(() => "not-a-key");

    await expect(import("./stamp.ts")).rejects.toThrow(/FORBIDDEN_SIGNER_PUBKEYS\.0: each entry must be a compressed P-256 public key/);
  });
});
