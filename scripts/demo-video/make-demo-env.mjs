// Builds a made-up workspace for the demo video: git projects spread over three GitHub accounts
// (SSH profile names personal, acme and studio), Claude Code logs with real-looking conversations,
// and a few uncommitted changes. Nothing here is anyone's real work.
//
//   node scripts/demo-video/make-demo-env.mjs <folder>
//   then start the app with:
//     AGENTPULSE_DATA_DIR=<folder>/data WEBVIEW2_USER_DATA_FOLDER=<folder>/webview
//     CLAUDE_CONFIG_DIR=<folder>/claude CODEX_HOME=<folder>/codex COPILOT_HOME=<folder>/copilot
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2];
if (!root) {
  console.error("usage: node scripts/demo-video/make-demo-env.mjs <folder>");
  process.exit(1);
}
rmSync(root, { recursive: true, force: true });
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const now = Date.now();
let n = 0;
let seed = 7;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const int = (a, b) => a + Math.floor(rand() * (b - a + 1));
const uuid = () => "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g, () => Math.floor(rand() * 16).toString(16));

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Demo", "-c", "user.email=demo@example.com", ...args], { cwd, stdio: "ignore" });

const PROJECTS = [
  { name: "budget-planner", alias: "personal", owner: "mira-demo", ago: 2 * 60 * MIN },
  { name: "garden-journal", alias: "personal", owner: "mira-demo", ago: 3 * DAY },
  { name: "recipe-box", alias: "personal", owner: "mira-demo", ago: 9 * DAY },
  { name: "harbor-web", alias: "acme", owner: "acme-corp", ago: 6 * MIN },
  { name: "harbor-api", alias: "acme", owner: "acme-corp", ago: 1 * DAY },
  { name: "billing-service", alias: "acme", owner: "acme-corp", ago: 4 * DAY },
  { name: "brand-site", alias: "studio", owner: "studio-fern", ago: 2 * DAY },
  { name: "motion-kit", alias: "studio", owner: "studio-fern", ago: 12 * DAY },
];
const dirOf = (name) => join(root, "projects", name);
const encode = (p) => p.replace(/[:\\/]/g, "-");

function repo(p) {
  const dir = dirOf(p.name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "remote", "add", "origin", `git@${p.alias}:${p.owner}/${p.name}.git`);
  writeFileSync(join(dir, "README.md"), `# ${p.name}\n`);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "initial commit");
  return dir;
}
for (const p of PROJECTS) repo(p);

// harbor-web gets a believable work-in-progress so the Changes tab has something to show.
const hw = dirOf("harbor-web");
const files = {
  "src/Services/BookingService.cs": ["public class BookingService\n{\n    public decimal Total(Booking b) => b.Nights * b.Rate;\n}\n", "public class BookingService\n{\n    public decimal Total(Booking b) => Math.Round(b.Nights * b.Rate * (1 + VatPercent / 100m), 2);\n\n    private const decimal VatPercent = 15m;\n    public bool CanCancel(Rate r) => r.IsRefundable && r.CancelUntil > DateTime.UtcNow;\n}\n"],
  "src/Services/RateService.cs": ["public class RateService\n{\n    public Rate Find(int id) => Rates.Get(id);\n}\n", "public class RateService\n{\n    public Rate Find(int id) => Rates.Get(id);\n    public IReadOnlyList<Rate> Refundable(int hotel) => Rates.ForHotel(hotel).Where(r => r.IsRefundable).ToList();\n}\n"],
  "src/Pages/Search.cshtml": ["<h1>Search</h1>\n<partial name=\"_Results\" />\n", "<h1>Search</h1>\n<partial name=\"_Filters\" />\n<partial name=\"_Results\" />\n"],
  "src/Pages/Booking.cshtml": ["<h1>Your booking</h1>\n<p>@Model.Summary</p>\n", "<h1>Your booking</h1>\n<p>@Model.Summary</p>\n<button class=\"cancel\" hidden=\"@(!Model.CanCancel)\">Cancel booking</button>\n"],
  "src/wwwroot/js/booking.js": ["export function init() {}\n", "export function init() {\n  document.querySelectorAll('.cancel').forEach((b) => b.addEventListener('click', confirmCancel));\n}\nfunction confirmCancel(e) {\n  if (!confirm('Cancel this booking?')) e.preventDefault();\n}\n"],
  "src/wwwroot/css/booking.css": [".booking { padding: 16px; }\n", ".booking { padding: 16px; }\n.cancel { margin-top: 12px; color: #b42318; }\n.cancel[hidden] { display: none; }\n"],
  "tests/BookingServiceTests.cs": ["public class BookingServiceTests { }\n", "public class BookingServiceTests\n{\n    [Fact] public void RefundableRateCanBeCancelled() { }\n    [Fact] public void NonRefundableRateCannotBeCancelled() { }\n}\n"],
  "docs/cancellation.md": ["", "# Cancellation\n\nOnly refundable rates show the cancel button.\n"],
};
for (const [f, [before]] of Object.entries(files)) {
  mkdirSync(join(hw, f, ".."), { recursive: true });
  writeFileSync(join(hw, f), before);
}
git(hw, "add", "-A");
git(hw, "commit", "-q", "-m", "baseline");
for (const [f, [, after]] of Object.entries(files)) writeFileSync(join(hw, f), after);

// ---- Claude Code logs ----
const claude = join(root, "claude");
const ts = (t) => new Date(t).toISOString();

function session({ project, title, entrypoint = "claude-vscode", end, turns }) {
  const id = uuid();
  const cwd = dirOf(project);
  const dir = join(claude, "projects", encode(cwd));
  mkdirSync(dir, { recursive: true });
  const lines = [];
  let t = end - turns.length * 2.2 * MIN;
  const base = { sessionId: id, cwd, entrypoint };
  const usage = () => ({ input_tokens: int(5, 60), output_tokens: int(200, 1400), cache_read_input_tokens: int(20_000, 70_000), cache_creation_input_tokens: int(500, 4_000), cache_creation: { ephemeral_5m_input_tokens: int(500, 4_000), ephemeral_1h_input_tokens: 0 } });
  let tool = 0;
  const pendingResults = [];
  for (const turn of turns) {
    if (turn.you) {
      lines.push({ type: "user", timestamp: ts(t), ...base, message: { role: "user", content: turn.you } });
      t += 4_000;
      continue;
    }
    const content = [];
    if (turn.say) content.push({ type: "text", text: turn.say });
    for (const u of turn.tools ?? []) content.push({ type: "tool_use", id: `toolu_demo${++tool}`, name: u[0], input: u[1] });
    n += 1;
    lines.push({ type: "assistant", timestamp: ts(t), requestId: `req_demo${n}`, ...base, message: { id: `msg_demo${n}`, model: "claude-sonnet-5-5", stop_reason: turn.tools ? "tool_use" : "end_turn", content, usage: usage() } });
    for (let i = 0; i < (turn.tools ?? []).length; i++) {
      t += 6_000;
      lines.push({ type: "user", timestamp: ts(t), ...base, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_demo${tool - (turn.tools.length - 1 - i)}`, content: "ok" }] } });
    }
    t += int(30_000, 90_000);
  }
  lines.push({ type: "ai-title", aiTitle: title, sessionId: id });
  const file = join(dir, `${id}.jsonl`);
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  utimesSync(file, new Date(end), new Date(end));
  return id;
}

const ids = {};
ids.web = session({
  project: "harbor-web",
  title: "Hide the cancel button on non-refundable rates",
  end: now - 6 * MIN,
  turns: [
    { you: "Guests can cancel any booking, even non-refundable ones. Only refundable rates should show the cancel button. Check the room list and the booking page, then add tests." },
    { say: "I'll start with where the rate is read, then follow it to the page.", tools: [["Grep", { pattern: "IsRefundable", path: "src" }], ["Read", { file_path: "src/Services/RateService.cs" }]] },
    { say: "The rate already knows whether it is refundable. The booking service just never asks.", tools: [["Read", { file_path: "src/Services/BookingService.cs" }], ["Read", { file_path: "src/Pages/Booking.cshtml" }]] },
    { say: "Adding a check to the service and hiding the button when it fails.", tools: [["Edit", { file_path: "src/Services/BookingService.cs", old_string: "Total(Booking b)", new_string: "CanCancel(Rate r)" }], ["Edit", { file_path: "src/Pages/Booking.cshtml", old_string: "<p>", new_string: "<button class=cancel>" }]] },
    { say: "Now the confirmation prompt and the styling.", tools: [["Edit", { file_path: "src/wwwroot/js/booking.js", old_string: "init() {}", new_string: "init() { ... }" }], ["Edit", { file_path: "src/wwwroot/css/booking.css", old_string: ".booking", new_string: ".cancel" }]] },
    { say: "Writing the two tests and running them.", tools: [["Write", { file_path: "tests/BookingServiceTests.cs", content: "..." }], ["Bash", { command: "dotnet test tests --nologo", description: "Run the tests" }]] },
    { say: "Done. Only refundable rates show the cancel button now, on the room list and on the booking page. Both new tests pass: a refundable rate can be cancelled, a non-refundable one cannot. I did not touch the payment flow." },
  ],
});
ids.budget = session({
  project: "budget-planner",
  title: "Add a dark mode toggle",
  end: now - 2 * 60 * MIN,
  turns: [
    { you: "Add a dark mode toggle to the settings page and remember the choice." },
    { say: "Looking at how the theme is applied today.", tools: [["Grep", { pattern: "theme", path: "src" }]] },
    { say: "Added the toggle and saved the choice in local storage. It follows the system setting until you pick one." },
  ],
});
const OLD = [
  ["garden-journal", "Sort entries by date", 3 * DAY],
  ["recipe-box", "Import recipes from a text file", 9 * DAY],
  ["harbor-api", "Add rate limiting to the public API", 1 * DAY],
  ["billing-service", "Fix rounding in invoice totals", 4 * DAY],
  ["brand-site", "Tighten the hero section copy", 2 * DAY],
  ["motion-kit", "Document the easing presets", 12 * DAY],
];
for (const [project, title, ago] of OLD) {
  ids[project] = session({ project, title, end: now - ago, turns: [{ you: title }, { say: "Working on it.", tools: [["Read", { file_path: "README.md" }]] }, { say: "Finished." }] });
}
// A little history so the usage charts have shape.
for (let d = 20; d >= 1; d--) {
  const p = PROJECTS[int(0, PROJECTS.length - 1)];
  session({ project: p.name, title: `Housekeeping ${d}`, end: now - d * DAY - int(0, 8) * 60 * MIN, turns: [{ you: "Small cleanup" }, { say: "Cleaning up.", tools: [["Read", { file_path: "README.md" }]] }, { say: "Done." }] });
}
const reset = (ms) => Math.floor((now + ms) / 1000);
function codex(project, prompt, reply, ago) {
  const id = uuid();
  const end = now - ago;
  const at = (s) => ts(end - s * 1000);
  const dir = join(root, "codex", "sessions", ...at(0).slice(0, 10).split("-"));
  mkdirSync(dir, { recursive: true });
  const usage = { input_tokens: 42_000, cached_input_tokens: 30_000, output_tokens: 1_900, total_tokens: 43_900 };
  const lines = [
    { timestamp: at(90), type: "session_meta", payload: { id, cwd: dirOf(project), originator: "codex_cli_rs" } },
    { timestamp: at(89), type: "turn_context", payload: { cwd: dirOf(project), model: "gpt-5-codex" } },
    { timestamp: at(88), type: "event_msg", payload: { type: "user_message", message: prompt } },
    { timestamp: at(20), type: "event_msg", payload: { type: "agent_message", message: reply } },
    { timestamp: at(10), type: "event_msg", payload: { type: "token_count", info: { total_token_usage: usage, last_token_usage: usage }, rate_limits: { primary: { used_percent: 18, window_minutes: 300, resets_at: reset(2.4 * 60 * MIN) }, secondary: { used_percent: 31, window_minutes: 10080, resets_at: reset(5 * DAY) } } } },
    { timestamp: at(5), type: "event_msg", payload: { type: "task_complete" } },
  ];
  const file = join(dir, `rollout-${at(90).slice(0, 19).replaceAll(":", "-")}-${id}.jsonl`);
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  utimesSync(file, new Date(end), new Date(end));
}
codex("harbor-api", "Add request logging to the booking endpoints", "Logging added to both endpoints, without guest details.", 25 * MIN);
codex("motion-kit", "Add a spring easing preset", "Added the preset and an example.", 50 * MIN);
mkdirSync(join(root, "codex"), { recursive: true });
mkdirSync(join(root, "copilot"), { recursive: true });
mkdirSync(join(root, "data"), { recursive: true });
const hook = { type: "command", command: 'powershell -NoProfile -ExecutionPolicy Bypass -File "C:/Demo/hooks/notify.ps1"' };
const events = ["SessionStart", "UserPromptSubmit", "Notification", "PermissionRequest", "Stop", "SessionEnd"];
writeFileSync(join(claude, "settings.json"), JSON.stringify({ hooks: Object.fromEntries(events.map((e) => [e, [{ hooks: [hook] }]])) }, null, 2));
const save = (name, value) => writeFileSync(join(root, "data", name), JSON.stringify(value));
save("project-roots.json", [join(root, "projects")]);
save("settings.json", { approvals: { enabled: true } });
save("claude-limits.json", { ts: ts(now), rate_limits: { five_hour: { used_percentage: 46, resets_at: reset(2.7 * 60 * MIN) }, seven_day: { used_percentage: 22, resets_at: reset(5 * DAY) } } });
save("demo-ids.json", ids);
console.log(`Demo workspace written to ${root}`);
