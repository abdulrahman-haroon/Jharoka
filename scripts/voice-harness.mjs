// Drives the running dev app's voice pipeline with typed sentences, over the WebView2 debug port.
//   AGENTPULSE_VOICE_DRYRUN=1 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222 npm run tauri dev
//   node scripts/voice-harness.mjs "ask claude in <project> to fix the build"
// Set CONFIRM=1 to press Yes on a card that waits. Without AGENTPULSE_VOICE_DRYRUN a confirmed task really starts.
const port = process.env.PORT || 9222;
const sentences = process.argv.slice(2);

async function connect(page) {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
  };
  const evaluate = (expression) => new Promise((resolve) => {
    const i = ++id;
    waiting.set(i, resolve);
    ws.send(JSON.stringify({ id: i, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  return { evaluate, ws };
}

async function windowNamed(name) {
  for (const page of await (await fetch(`http://localhost:${port}/json`)).json()) {
    const c = await connect(page);
    const label = (await c.evaluate("window.__TAURI_INTERNALS__.metadata.currentWindow.label")).result.result.value;
    if (label === name) return c;
    c.ws.close();
  }
  throw new Error(`No "${name}" window. Start the app with the debug port (see the top of this file).`);
}

const main = await windowNamed("main");
export const invoke = (cmd, args = {}) =>
  main.evaluate(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)},${JSON.stringify(args)}).then(v=>JSON.stringify(v??null),e=>"ERR "+e)`).then((r) => {
    const v = r.result.result.value;
    return typeof v === "string" && v.startsWith("ERR ") ? { error: v.slice(4) } : JSON.parse(v);
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function settle() {
  let v;
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    v = await invoke("voice_state");
    if (v.phase !== "working") break;
  }
  return v;
}

for (const sentence of sentences) {
  await invoke("voice_clear");
  console.log(`\n> ${sentence}`);
  await invoke("voice_submit_text", { text: sentence });
  let v = await settle();
  console.log(JSON.stringify({ phase: v.phase, intent: v.intent, note: v.note, hold: v.hold, confirm: v.confirm, outcome: v.outcome, error: v.error, fix: v.fix }, null, 1));
  if (v.hold) {
    for (let i = 0; i < 30 && (v.hold || v.phase === "working"); i++) { await sleep(500); v = await invoke("voice_state"); }
    console.log("after hold:", v.phase, v.outcome || v.error);
  } else if (process.env.CONFIRM && v.confirm) {
    console.log("confirm:", JSON.stringify(await invoke("voice_confirm", {})));
    await sleep(1500);
    v = await invoke("voice_state");
    console.log("result:", v.phase, v.outcome || v.error);
  }
}
process.exit(0);
