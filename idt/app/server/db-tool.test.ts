import { describe, expect, it } from "vitest";
import { assertImportConfirmed, IMPORT_CONFIRM } from "./db-tool.ts";

describe("db:import confirmation", () => {
  it.each([undefined, "", "yes", "copy-real-account"])("refuses without CRYPTOSHI_IMPORT_CONFIRM=copy-real-accounts (%s)", (value) => {
    expect(() => assertImportConfirmed(value)).toThrow(/public demo must use its own Supabase project/);
  });

  it("allows the import with the exact phrase", () => {
    expect(IMPORT_CONFIRM).toBe("copy-real-accounts");
    expect(() => assertImportConfirmed("copy-real-accounts")).not.toThrow();
  });
});
