import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";

const [root, out, exe] = process.argv.slice(2).map((a) => a && resolve(a));
if (!root || !out || !exe) { console.error("usage: capture.mjs <demo-folder> <out-folder> <debug-exe>"); process.exit(1); }
mkdirSync(out, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const port = 9333;
const dir = (name) => { const p = join(root, name); mkdirSync(p, { recursive: true }); return p; };
const app = spawn(exe, [], {
  stdio: "ignore",
  env: {
    ...process.env,
    AGENTPULSE_VOICE_DRYRUN: "1",
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
    WEBVIEW2_USER_DATA_FOLDER: dir("webview"),
    AGENTPULSE_DATA_DIR: dir("data"),
    CLAUDE_CONFIG_DIR: dir("claude"),
    CODEX_HOME: dir("codex"),
    COPILOT_HOME: dir("copilot"),
    LOCALAPPDATA: dir("local"),
    APPDATA: dir("roaming"),
  },
});

const rects = {};
try {
  let browser;
  for (let i = 0; !browser && i < 60; i++) browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => wait(1000));
  await wait(6000);
  const windows = {};
  for (const p of browser.contexts().flatMap((c) => c.pages())) windows[await p.evaluate(() => window.__TAURI_INTERNALS__.metadata.currentWindow.label)] = p;
  const { main, widget } = windows;
  const open = () => [main, widget];
  main.setDefaultTimeout(8000);
  await main.setViewportSize({ width: 1600, height: 900 });

  const scrub = (page) => page.evaluate(() => {
    const walk = (n) => {
      if (n.nodeType === 3) {
        const next = n.nodeValue.replace(/[A-Za-z]:[\\/][^\s"'·]*?[\\/]demo[\\/]projects[\\/]/g, "C:/dev/").replace(/[A-Za-z]:[\\/][^\s"'·]*jharoka-video[^\s"'·]*/g, "C:/dev").replace(/Users[\\/][^\\/\s]+/g, "Users/user");
        if (next !== n.nodeValue) n.nodeValue = next;
      } else n.childNodes.forEach(walk);
    };
    walk(document.body);
    document.querySelectorAll(".ob-bar").forEach((e) => (e.style.display = "none"));
  });
  const shot = async (name, page = main, targets = {}) => {
    await wait(500);
    await scrub(page);
    rects[name] = {};
    for (const [key, selector] of Object.entries(targets)) {
      const box = await page.locator(selector).first().boundingBox().catch(() => null);
      if (box) rects[name][key] = [box.x, box.y, box.width, box.height].map(Math.round);
      else console.log("missing target", name, key);
    }
    const [width, height] = await page.evaluate(() => [innerWidth, innerHeight]);
    const cdp = await page.context().newCDPSession(page);
    const png = await cdp.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width, height, scale: 2 } });
    writeFileSync(join(out, `${name}.png`), Buffer.from(png.data, "base64"));
    await cdp.detach();
    console.log("shot", name);
  };
  const go = async (label) => { await main.keyboard.press("Escape"); const nav = main.locator(`.ide-nav[aria-label="${label}"]`); if (await nav.count()) await nav.click(); else { await main.keyboard.press("Control+k"); await main.keyboard.type(label); await main.keyboard.press("Enter"); } await wait(2500); };
  const theme = async (mode) => { for (const p of open()) await p.evaluate((m) => localStorage.setItem("agentpulse.mode", m), mode); for (const p of open()) await p.reload(); await wait(6000); };

  await main.evaluate(() => localStorage.setItem("agentpulse.setup", JSON.stringify({ seen: true, notifications: "no", voice: "no", speak: "no" })));
  await theme("dark");
  for (let i = 0; i < 3; i++) await main.locator(".ob-scrim button", { hasText: /^(Not now|Close)$/ }).first().click({ timeout: 1000 }).catch(() => {});

  const ids = JSON.parse(readFileSync(join(root, "data", "demo-ids.json"), "utf8"));
  const event = (o) => appendFileSync(join(root, "data", "events.jsonl"), JSON.stringify({ ts: new Date().toISOString(), message: "", ...o }) + "\n");
  event({ event: "UserPromptSubmit", session_id: ids["harbor-api"], project: "harbor-api" });
  event({ event: "PermissionRequest", session_id: ids.budget, project: "budget-planner", request_id: "0f8c2b1e-4d3a-4c6b-9a51-7e2d9b1c4a10", tool_name: "Bash", tool_input: "npm test -- --run theme", wait: 300 });
  await wait(4000);

  await go("Home");
  await shot("home", main, { side: ".ide-side-scroll", tasks: ".wl-ask", status: ".ide-status" });
  await widget.evaluate(() => window.__TAURI_INTERNALS__.invoke("plugin:window|show")).catch(() => {});
  await shot("widget", widget, { approval: ".approval" });

  await go("Workspace");
  await main.locator(".ck-projects").getByText("harbor-web", { exact: true }).first().click();
  await wait(1500);
  await main.getByText("Hide the cancel button on non-refundable rates").first().click();
  await wait(3000);
  await shot("chat", main, { tree: ".ck-projects", tabs: ".ide-tabs", status: ".ide-status" });
  await main.getByRole("tab", { name: /^Changes/ }).first().click().catch(() => console.log("missing changes tab"));
  await wait(2500);
  await shot("changes");

  await main.keyboard.press("Control+k");
  await wait(800);
  await main.keyboard.type("harbor", { delay: 30 });
  await shot("search", main, { box: ".pal-search" });
  await main.keyboard.press("Escape");

  await go("Home");
  await main.locator(".wl-ask .mp-btn").first().click();
  await shot("models");
  await main.keyboard.press("Escape");

  for (const [label, name] of [["Overview", "overview"], ["Insights", "insights"], ["Sessions", "sessions"], ["Recap", "recap"], ["Report", "report"], ["Projects", "projects"], ["Graph", "graph"], ["Compare", "compare"], ["New project", "newproject"]]) {
    await go(label);
    if (name === "compare") {
      await main.locator(".compare-task textarea").fill("Add a dark mode toggle to the settings page and remember the choice.");
      await main.locator(".pills .pill", { hasText: "Copilot" }).click();
    }
    await shot(name);
  }

  await main.evaluate(() => window.__TAURI_INTERNALS__.invoke("voice_submit_text", { text: "Ask Claude in harbor-web to add a dark mode toggle to the settings page" }));
  let voice;
  for (let i = 0; !voice && i < 20; i++) {
    await wait(500);
    for (const p of browser.contexts().flatMap((c) => c.pages())) if (p !== main && p !== widget && (await p.locator(".vcard").count())) voice = p;
  }
  if (voice) {
    await wait(1200);
    await shot("voice", voice, { card: ".vcard" });
    await voice.evaluate(() => window.__TAURI_INTERNALS__.invoke("voice_clear")).catch(() => {});
  } else console.log("missing voice card");

  await theme("light");
  await go("Home");
  await shot("home-light");
  await shot("widget-light", widget);
  writeFileSync(join(out, "rects.json"), JSON.stringify(rects));
} finally {
  app.kill();
}
process.exit(0);
