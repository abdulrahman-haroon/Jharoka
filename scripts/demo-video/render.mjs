// Renders the demo video frames from scene.html with a headless Chromium (playwright-core).
//   node scripts/demo-video/render.mjs <assets-folder> <frames-folder> [fps] [only-times,comma,separated]
// Needs: npm i playwright-core (outside the repo is fine) and a Chromium: set CHROME to its path.
import { chromium } from "playwright-core";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";

const [assets, out, fpsArg, only] = process.argv.slice(2);
if (!assets || !out) { console.error("usage: render.mjs <assets> <frames> [fps] [times]"); process.exit(1); }
const fps = Number(fpsArg) || 30;
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ["--allow-file-access-from-files", "--force-color-profile=srgb"] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const scene = pathToFileURL(resolve(import.meta.dirname, "scene.html")).href + "?assets=" + encodeURIComponent(pathToFileURL(resolve(assets)).href);
await page.addInitScript((rects) => { window.RECTS = rects; }, JSON.parse(readFileSync(join(assets, "rects.json"), "utf8")));
await page.goto(scene);
await page.evaluate(() => document.fonts.ready);
await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 30000 });
const total = await page.evaluate(() => window.TOTAL);
if (only) {
  for (const t of only.split(",").map(Number)) { await page.evaluate((t) => window.setT(t), t); await page.screenshot({ path: join(out, `t${String(t).replace(".", "_")}.png`) }); }
} else {
  const n = Math.round(total * fps);
  for (let i = 0; i < n; i++) {
    await page.evaluate((t) => window.setT(t), i / fps);
    await page.screenshot({ path: join(out, `f${String(i).padStart(5, "0")}.jpg`), type: "jpeg", quality: 92 });
    if (i % 150 === 0) console.log(`frame ${i}/${n}`);
  }
}
await browser.close();
