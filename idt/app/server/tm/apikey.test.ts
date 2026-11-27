import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { loadOrgKey, parseOrgKey, readOrgKey, resolveKeyFile } from "./apikey.ts";

const FIXTURE = "server/tm/testdata/truemarkets-org-api-key-test.json";

function folder(...files: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "tensho-key-"));
  for (const name of files) copyFileSync(FIXTURE, join(dir, name));
  return dir;
}

describe("api key file", () => {
  it("reads the key file the console downloads", () => {
    const key = readOrgKey(FIXTURE);

    expect(key.keyId).toBe("8a4f1e2b-6c3d-4e5f-8a9b-0c1d2e3f4a5b");
    expect(key.privateKey.asymmetricKeyType).toBe("ec");
  });

  it("finds the one key file in a folder, whatever it is named", () => {
    const dir = folder("prod-key (1).json");
    writeFileSync(join(dir, ".gitkeep"), "");

    expect(resolveKeyFile(dir)).toBe(join(dir, "prod-key (1).json"));
  });

  it("finds the console's download by its own name", () => {
    const dir = folder("truemarkets-org-api-key-b232524f.json");

    expect(resolveKeyFile(dir)).toBe(join(dir, "truemarkets-org-api-key-b232524f.json"));
  });

  it("explains where to put a key when the folder has none", () => {
    expect(() => resolveKeyFile(folder())).toThrow("move the key you downloaded from the developer console into it");
  });

  it("names the candidates when the folder has several keys", () => {
    const dir = folder("truemarkets-org-api-key-a.json", "truemarkets-org-api-key-b.json");

    expect(() => resolveKeyFile(dir)).toThrow("truemarkets-org-api-key-a.json, truemarkets-org-api-key-b.json");
  });

  it("rejects a file that is not an API key", () => {
    const dir = folder();
    const file = join(dir, "truemarkets-org-api-key-bad.json");
    writeFileSync(file, JSON.stringify({ key_id: "k" }));

    expect(() => readOrgKey(file)).toThrow("is not a True Markets API key file");
  });

  it("reports a path that does not exist", () => {
    expect(() => readOrgKey("/nonexistent/truemarkets-org-api-key-x.json")).toThrow("cannot read the True Markets API key");
  });
});

describe("api key from TM_API_KEY_JSON", () => {
  const json = readFileSync(FIXTURE, "utf8");

  it("prefers the env content over the key path", () => {
    const { source, key } = loadOrgKey("/nonexistent/folder", json);

    expect(source).toBe("$TM_API_KEY_JSON");
    expect(key.keyId).toBe("8a4f1e2b-6c3d-4e5f-8a9b-0c1d2e3f4a5b");
  });

  it("falls back to the key file when the env var is unset or blank", () => {
    expect(loadOrgKey(FIXTURE, undefined).source).toBe(FIXTURE);
    expect(loadOrgKey(folder("k.json"), "  ").key.keyId).toBe("8a4f1e2b-6c3d-4e5f-8a9b-0c1d2e3f4a5b");
  });

  it("never quotes the content when it is not JSON", () => {
    const secret = '{"key_id":"k","private_key":{"d":"SECRETSCALAR"';
    let message = "";
    try {
      parseOrgKey(secret, "$TM_API_KEY_JSON");
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain("$TM_API_KEY_JSON is not valid JSON");
    expect(message).not.toContain("SECRETSCALAR");
  });

  it("rejects JSON that is not an API key", () => {
    expect(() => parseOrgKey(JSON.stringify({ key_id: "k" }), "$TM_API_KEY_JSON")).toThrow("is not a True Markets API key file");
    expect(() => parseOrgKey("null", "$TM_API_KEY_JSON")).toThrow("is not a True Markets API key file");
  });
});
