// Visual theme: "default" (cryptoshi's monochrome terminal) or "truemarkets" (True Markets' own dark look).
// The choice lives in localStorage and on <html data-theme>; styles.css swaps the CSS variables per theme.
// web/public/theme-init.js applies the saved choice before first paint and must use the same key and ids.

export const THEME_STORAGE_KEY = "cryptoshi.theme";

export type ThemeId = "default" | "truemarkets";

export interface ThemeOption {
  id: ThemeId;
  label: string;
  /** Browser chrome colour (meta theme-color): the page background. */
  themeColor: string;
  /** Colours for the picker's preview swatch. */
  swatch: { bg: string; surface: string; text: string; accent: string };
}

export const THEMES: readonly ThemeOption[] = [
  {
    id: "default",
    label: "cryptoshi (default)",
    themeColor: "#07080a",
    swatch: { bg: "#07080a", surface: "#14171b", text: "#f3f5f7", accent: "#2bd68e" },
  },
  {
    id: "truemarkets",
    label: "True Markets",
    themeColor: "#05070c",
    swatch: { bg: "#05070c", surface: "#13171f", text: "#e4e7ee", accent: "#3860ff" },
  },
];

export const DEFAULT_THEME: ThemeId = "default";

export function isThemeId(value: unknown): value is ThemeId {
  return THEMES.some((t) => t.id === value);
}

type ThemeStorage = Pick<Storage, "getItem" | "setItem">;

/** The parts of the document applyTheme touches; tests pass a fake. */
export interface ThemeDocument {
  documentElement: { dataset: Record<string, string | undefined> };
  querySelector(selector: string): { setAttribute(name: string, value: string): void } | null;
}

function browserStorage(): ThemeStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null; // storage disabled (privacy mode, sandboxed frame)
  }
}

function browserDocument(): ThemeDocument | null {
  return typeof document === "undefined" ? null : document;
}

/** The saved theme; unknown, missing or unreadable values fall back to the default. */
export function readTheme(storage: ThemeStorage | null = browserStorage()): ThemeId {
  try {
    const saved = storage?.getItem(THEME_STORAGE_KEY);
    return isThemeId(saved) ? saved : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

/** Sets <html data-theme> and the meta theme-color. */
export function applyTheme(id: ThemeId, doc: ThemeDocument | null = browserDocument()): void {
  if (!doc) return;
  const theme = THEMES.find((t) => t.id === id) ?? THEMES[0]!;
  doc.documentElement.dataset.theme = theme.id;
  doc.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme.themeColor);
}

/** Saves the choice and applies it. A storage failure still applies the theme for this page load. */
export function setTheme(
  id: ThemeId,
  storage: ThemeStorage | null = browserStorage(),
  doc: ThemeDocument | null = browserDocument(),
): void {
  try {
    storage?.setItem(THEME_STORAGE_KEY, id);
  } catch {
    // quota or disabled storage: keep going
  }
  applyTheme(id, doc);
}

/** Applies the saved theme; main.tsx calls it before React renders (theme-init.js has usually done it already). */
export function initTheme(storage: ThemeStorage | null = browserStorage(), doc: ThemeDocument | null = browserDocument()): ThemeId {
  const id = readTheme(storage);
  applyTheme(id, doc);
  return id;
}
