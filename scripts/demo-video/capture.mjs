// Takes the screenshots for the demo video from a running demo build of the app (see make-demo-env.mjs),
// over the WebView2 debug port, at 2x, in the dark theme. Local paths are rewritten in the page first.
//   AGENTPULSE_VOICE_DRYRUN=1 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333 \
//     AGENTPULSE_DATA_DIR=... (see make-demo-env.mjs) target/debug/agentpulse.exe
//   node scripts/demo-video/capture.mjs <out-folder>
// The demo data folder needs: project-roots.json, settings.json {"approvals":{"enabled":true}}, a fresh
// PermissionRequest line in events.jsonl and a claude-limits.json; localStorage agentpulse.mode=dark.
import { chromium } from "playwright-core";
import { writeFileSync, mkdirSync } from "node:fs";
const OUT = process.argv[2];
if (!OUT) { console.error("usage: capture.mjs <out-folder>"); process.exit(1); }
mkdirSync(OUT, { recursive: true });
async function open() {
  const b = await chromium.connectOverCDP("http://localhost:" + (process.env.PORT || 9333));
  const out = {};
  for (const p of b.contexts().flatMap(c => c.pages())) out[await p.evaluate(() => window.__TAURI_INTERNALS__.metadata.currentWindow.label)] = p;
  return out;
}
const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function clear(p) {
  for (let i = 0; i < 3; i++) {
    const b = p.locator(".ob-scrim button", { hasText: /^(Not now|Close)$/ }).first();
    if (await b.count()) { await b.click().catch(()=>{}); await wait(500); } else break;
  }
}

let pgs = await open(); const p = pgs.main, w = pgs.widget;
p.setDefaultTimeout(6000);
const dpr = async (pg, W, H) => { const c = await pg.context().newCDPSession(pg); await c.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false }); return c; };
const snap = async (pg, path) => { const [W, H] = await pg.evaluate(() => [innerWidth, innerHeight]); const c = await pg.context().newCDPSession(pg); const r = await c.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: W, height: H, scale: 2 }, captureBeyondViewport: false }); writeFileSync(path, Buffer.from(r.data, "base64")); await c.detach(); };
const fix = async (pg) => { await pg.addStyleTag({ content: ".ob-bar{display:none!important}" }).catch(()=>{});
  await pg.evaluate(() => { const re = /[A-Za-z]:[\\/][^\s"']*?[\\/]demo[\\/]projects[\\/]/g; const walk = (n) => { if (n.nodeType === 3) n.nodeValue = n.nodeValue.replace(re, "C:/dev/").replace(/Users[\\/][^\\/\s]+/g, "Users/user"); else n.childNodes.forEach(walk); }; walk(document.body); }); };
const shot = async (name, pg = p) => { await fix(pg); await wait(300); await snap(pg, `${OUT}/${name}.png`); console.log("shot", name); };
const menu = async (name) => { await clear(p); await p.keyboard.press("Escape"); await p.locator("button.sh-menu").first().click(); await wait(400); await p.locator(".nd-item").filter({ hasText: new RegExp(`^\\s*${name}`) }).first().click(); await wait(2200); };
await clear(p);
await menu("Home"); await shot("home");
await w.evaluate(() => 0); await shot("widget", w);
await menu("Cockpit");
await p.locator("button", { hasText: /^HW$/ }).first().click().catch(()=>{}); await wait(800);
await p.locator("text=Hide the cancel button on n").first().click(); await wait(2500); await shot("chat");
for (const [n, f] of [["Overview","overview"],["Insights","insights"],["Sessions","sessions"],["Graph","graph"],["Projects","projects"],["Recap","recap"],["Compare","compare"],["Report","report"]]) { await menu(n); await shot(f); }
// voice card
await menu("Home");
await p.locator("input[placeholder^='Ask Claude'], textarea[placeholder^='Ask Claude']").first().fill("Ask Claude in harbor-web to add a dark mode toggle to the settings page and remember the choice");
await p.locator("button", { hasText: /^Send$/ }).first().click(); await wait(3500);
pgs = await open();
if (pgs.voice) { await snap(pgs.voice, `${OUT}/voice.png`); console.log("voice"); }
await p.locator("button", { hasText: /^Cancel$/ }).first().click().catch(()=>{}); await wait(500);
// wizard (dark)
await menu("Settings"); await p.locator("button", { hasText: /^Open the guide$/ }).first().click(); await wait(1500);
for (let i = 1; i <= 8; i++) {
  await wait(900);
  if (i === 1 || i === 3 || i === 5 || i === 7) { await snap(p, `${OUT}/wiz${i}.png`); console.log("wiz", i); }
  await p.locator(".ob-scrim button", { hasText: /^(Get started|Next)$/ }).first().click().catch(()=>{});
}
await clear(p);
process.exit(0);
