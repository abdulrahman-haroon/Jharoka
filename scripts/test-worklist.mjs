import assert from "node:assert";
import { bars, hourTicks, lastActive, past, selected, stripStart, workingSince, worklist } from "../src/features/worklist.ts";
import { reviewKey } from "../src/features/workspace.ts";

const NOW = new Date(2026, 5, 15, 12, 30).getTime();
const ago = (min) => new Date(NOW - min * 60000).toISOString();
const said = [{ kind: "you", text: "Fix totals" }, { kind: "agent", text: "Done." }];
const task = (o) => ({ id: "t", project: "shop-api", status: "working", session_id: null, items: said, pending: [], files: [], cost_usd: 0.5, started: ago(5), context_pct: 30, worktree: null, ...o });
const session = (o) => ({ id: "s", title: "A chat", project: "billing-core", state: "idle", last_active: ago(60), state_since: null, cost: 1, provider: "claude", agents_running: 0, ...o });
const approval = (o) => ({ request_id: "r", session_title: "A chat", project: "billing-core", ...o });
const list = (input, reviewed = new Set()) => worklist({ tasks: [], sessions: [], approvals: [], unchecked: [], days: {}, ...input }, reviewed, NOW);
const ids = (items) => items.map((i) => i.id);

const done = task({ id: "done", status: "idle" });
const mixed = {
  tasks: [task({ id: "new", status: "waiting", started: ago(2) }), task({ id: "old", status: "waiting", started: ago(9) }), task({ id: "busy" }), done, task({ id: "copy", status: "stopped", worktree: {}, started: ago(20) }), task({ id: "failed", status: "error" })],
  sessions: [session({ id: "finished" }), session({ id: "seen", last_active: ago(90) }), session({ id: "yesterday", last_active: ago(60 * 13) })],
  unchecked: ["finished"],
};
const l = list(mixed);
assert.deepEqual(ids(l.need), ["task:old", "task:new"]);
assert.deepEqual(ids(l.work), ["task:busy"]);
assert.deepEqual(ids(l.review), ["task:done", "task:copy", "session:finished"]);
assert.deepEqual(ids(l.earlier), ["task:failed", "session:seen"]);
assert.ok(ids(list(mixed, new Set([reviewKey(done)])).earlier).includes("task:done"), "a reviewed chat moves to earlier today");

const asked = list({ sessions: [session({ id: "a", state: "needs_you" })], approvals: [approval({})] });
assert.deepEqual(ids(asked.need), ["approval:r"], "an approval replaces its session's own row");
assert.equal(asked.need[0].session, "a");

const entry = (id, section) => ({ item: { id }, section });
const shown = (entries, pick) => selected(entries, pick)?.item.id;
const waiting = [entry("a", "need"), entry("b", "need"), entry("w", "work")];
assert.equal(shown(waiting, null), "a");
assert.equal(shown([entry("late", "need"), ...waiting], { id: "b", section: "need" }), "b", "a new request leaves the pick alone");
assert.equal(shown([entry("a", "need"), entry("b", "work")], { id: "b", section: "need" }), "a", "an answered one gives way to the next");
assert.equal(shown([entry("a", "need"), entry("w", "review")], { id: "w", section: "work" }), "w", "a chat that finishes stays selected");
assert.equal(shown([entry("w", "work")], null), undefined);

const min = (m) => Math.floor((NOW - m * 60000) / 1000);
const days = { s1: [{ from: min(200), to: min(190), kind: "work" }, { from: min(190), to: min(185), kind: "wait" }, { from: min(20), to: min(3), kind: "work" }], empty: [] };
const [busy] = list({ tasks: [task({ session_id: "s1", started: ago(300) })] }).work;
assert.equal(lastActive(busy, days), min(3) * 1000);
assert.equal(workingSince(busy, days), min(20) * 1000);
assert.equal(lastActive(busy, {}), null, "a chat without log lines has no last activity");
assert.equal(workingSince(busy, {}), NOW - 300 * 60000);

assert.equal(stripStart(days, NOW), new Date(2026, 5, 15, 9).getTime());
assert.equal(stripStart({}, NOW), new Date(2026, 5, 15, 11).getTime());
const hour = 3600;
const start = NOW - 4 * hour * 1000;
const at = (h) => start / 1000 + h * hour;
assert.deepEqual(bars([{ from: at(1), to: at(2), kind: "work" }], start, NOW), [{ kind: "work", left: 25, width: 25 }]);
const [tiny] = bars([{ from: at(4), to: at(4), kind: "wait" }], start, NOW);
assert.ok(tiny.width > 0 && tiny.left + tiny.width <= 100, "a moment at the very end stays inside the strip");

assert.deepEqual(hourTicks(start, NOW).map((t) => t.left), [0, 25, 50, 75]);
assert.equal(hourTicks(NOW - 24 * hour * 1000, NOW).length, 8);
const chat = (id, min, o = {}) => ({ id, last_active: ago(min), saved: false, marks: { archived: false }, ...o });
const old = past([chat("week", 3 * 24 * 60), chat("today", 60), chat("yesterday", 24 * 60), chat("shown", 1), chat("gone", 1, { saved: true }), chat("hidden", 1, { marks: { archived: true } })], new Set(["shown"]), 2, NOW);
assert.deepEqual(old.periods.map((p) => [p.label, p.rows.map((r) => r.id)]), [["Earlier today", ["today"]], ["Yesterday", ["yesterday"]]]);
assert.equal(old.left, 1);
console.log("worklist ok");
