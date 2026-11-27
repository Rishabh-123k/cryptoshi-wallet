import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppDeps } from "./app.ts";

beforeEach(() => {
  vi.stubEnv("DATA_FILE", join(mkdtempSync(join(tmpdir(), "tensho-demo-")), "customers.json"));
  vi.resetModules();
});

function fakeGateway() {
  const createOrganizationUser = vi.fn(async (ref: string) => ({
    user_id: `user-${ref}`,
    external_ref_id: ref,
    created_at: "2026-11-27T00:00:00Z",
    wallets: [{ chain: "solana", address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM" }],
  }));
  return { createOrganizationUser, gateway: { createOrganizationUser } as unknown as AppDeps["gateway"] };
}

describe("seedDemo", () => {
  it("creates the reviewer through sign-up, with a gateway user", async () => {
    const { seedDemo } = await import("./demo-seed.ts");
    const { findByEmail, verifyPassword } = await import("./customers.ts");
    const { gateway, createOrganizationUser } = fakeGateway();

    const result = await seedDemo({ gateway, notifyPasswordReset: () => {} }, "reviewer@example.com", "demo-pass-1");

    expect(result).toEqual({ action: "created", ready: true, warning: undefined });
    expect(createOrganizationUser).toHaveBeenCalledTimes(1);
    const customer = await findByEmail("reviewer@example.com");
    expect(customer && verifyPassword(customer, "demo-pass-1")).toBe(true);
  });

  it("resets the password of an existing reviewer, revoking old sessions, without a second gateway user", async () => {
    const { seedDemo } = await import("./demo-seed.ts");
    const { findByEmail, sessionVersion, verifyPassword } = await import("./customers.ts");
    const { gateway, createOrganizationUser } = fakeGateway();
    const deps = { gateway, notifyPasswordReset: () => {} };
    await seedDemo(deps, "reviewer@example.com", "demo-pass-1");
    const before = sessionVersion((await findByEmail("reviewer@example.com"))!);

    const result = await seedDemo(deps, "reviewer@example.com", "demo-pass-2");

    const customer = (await findByEmail("reviewer@example.com"))!;
    expect(result).toMatchObject({ action: "reset", ready: true });
    expect(verifyPassword(customer, "demo-pass-2")).toBe(true);
    expect(verifyPassword(customer, "demo-pass-1")).toBe(false);
    expect(sessionVersion(customer)).toBeGreaterThan(before);
    expect(createOrganizationUser).toHaveBeenCalledTimes(1);
  });

  it("reports a gateway failure, and a re-run finishes the wallets", async () => {
    const { seedDemo } = await import("./demo-seed.ts");
    const { TMError } = await import("./tm/errors.ts");
    const { gateway, createOrganizationUser } = fakeGateway();
    createOrganizationUser.mockRejectedValueOnce(new TMError(503, { type: "unavailable", message: "wallet service unavailable" }));
    const deps = { gateway, notifyPasswordReset: () => {} };

    expect(await seedDemo(deps, "reviewer@example.com", "demo-pass-1")).toMatchObject({ action: "created", ready: false });
    expect(await seedDemo(deps, "reviewer@example.com", "demo-pass-1")).toMatchObject({ action: "reset", ready: true });
  });
});
