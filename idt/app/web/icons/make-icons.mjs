// Renders the PWA icons in ../public/icons from icon.svg and icon-maskable.svg.
// No sharp or resvg in this repo, so it rasterises with headless Chrome through playwright-core:
//   npm i --no-save playwright-core && node web/icons/make-icons.mjs
// (needs a local Google Chrome). Re-run after changing either SVG.
import { readFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const out = here("../public/icons/");
const jobs = [
  ["icon.svg", "icon-192.png", 192],
  ["icon.svg", "icon-512.png", 512],
  ["icon-maskable.svg", "icon-maskable-512.png", 512],
  ["icon.svg", "apple-touch-icon.png", 180],
  ["icon.svg", "favicon-32.png", 32],
];

await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
for (const [src, name, size] of jobs) {
  const svg = (await readFile(here(src), "utf8")).replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}"`);
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(`<html><body style="margin:0;background:#07080a">${svg}</body></html>`);
  await page.screenshot({ path: out + name, clip: { x: 0, y: 0, width: size, height: size } });
  await page.close();
  console.log("wrote", name);
}
await browser.close();
