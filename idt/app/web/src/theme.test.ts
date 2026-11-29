import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyTheme, initTheme, isThemeId, readTheme, setTheme, THEME_STORAGE_KEY, THEMES, type ThemeDocument } from "./theme.ts";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

function fakeDocument(withMeta = true) {
  const meta = { content: "", setAttribute(_: string, v: string) { this.content = v; } };
  const doc: ThemeDocument & { meta: typeof meta } = {
    meta,
    documentElement: { dataset: {} },
    querySelector: (sel: string) => (withMeta && sel === 'meta[name="theme-color"]' ? meta : null),
  };
  return doc;
}

const throwing = {
  getItem: () => { throw new Error("SecurityError"); },
  setItem: () => { throw new Error("QuotaExceededError"); },
};

describe("theme", () => {
  it("lists the default and True Markets themes", () => {
    expect(THEMES.map((t) => t.id)).toEqual(["default", "truemarkets"]);
    expect(isThemeId("truemarkets")).toBe(true);
    expect(isThemeId("light")).toBe(false);
    expect(isThemeId(null)).toBe(false);
  });

  it("reads the saved theme and falls back to the default", () => {
    expect(readTheme(memoryStorage({ [THEME_STORAGE_KEY]: "truemarkets" }))).toBe("truemarkets");
    expect(readTheme(memoryStorage())).toBe("default");
    expect(readTheme(memoryStorage({ [THEME_STORAGE_KEY]: "neon" }))).toBe("default");
    expect(readTheme(null)).toBe("default");
    expect(readTheme(throwing)).toBe("default");
  });

  it("applies data-theme and the meta theme-color", () => {
    const doc = fakeDocument();
    applyTheme("truemarkets", doc);
    expect(doc.documentElement.dataset.theme).toBe("truemarkets");
    expect(doc.meta.content).toBe("#05070c");
    applyTheme("default", doc);
    expect(doc.documentElement.dataset.theme).toBe("default");
    expect(doc.meta.content).toBe("#07080a");
  });

  it("works without a meta tag or a document", () => {
    const doc = fakeDocument(false);
    applyTheme("truemarkets", doc);
    expect(doc.documentElement.dataset.theme).toBe("truemarkets");
    expect(() => applyTheme("truemarkets", null)).not.toThrow();
  });

  it("saves and applies on setTheme, even when storage fails", () => {
    const storage = memoryStorage();
    const doc = fakeDocument();
    setTheme("truemarkets", storage, doc);
    expect(storage.data.get(THEME_STORAGE_KEY)).toBe("truemarkets");
    expect(doc.documentElement.dataset.theme).toBe("truemarkets");

    const doc2 = fakeDocument();
    expect(() => setTheme("truemarkets", throwing, doc2)).not.toThrow();
    expect(doc2.documentElement.dataset.theme).toBe("truemarkets");
  });

  it("initTheme applies the stored choice", () => {
    const doc = fakeDocument();
    expect(initTheme(memoryStorage({ [THEME_STORAGE_KEY]: "truemarkets" }), doc)).toBe("truemarkets");
    expect(doc.documentElement.dataset.theme).toBe("truemarkets");
  });

  it("theme-init.js uses the same key, ids and colours as theme.ts", () => {
    const src = readFileSync(join(import.meta.dirname, "../public/theme-init.js"), "utf8");
    const run = (saved: string | null, failStorage = false) => {
      const doc = fakeDocument();
      const window = { localStorage: failStorage ? throwing : memoryStorage(saved ? { [THEME_STORAGE_KEY]: saved } : {}) };
      new Function("window", "document", src)(window, doc);
      return doc;
    };
    for (const t of THEMES) {
      const doc = run(t.id);
      expect(doc.documentElement.dataset.theme).toBe(t.id);
      expect(doc.meta.content).toBe(t.themeColor);
    }
    expect(run("bogus").documentElement.dataset.theme).toBe("default");
    expect(run(null, true).documentElement.dataset.theme).toBe("default");
  });
});
