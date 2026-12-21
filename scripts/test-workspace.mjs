// The workspace model: lanes, queues and buckets. Run: node scripts/test-workspace.mjs  (Node 22.18+ reads .ts directly)
import assert from "node:assert";
import { BIG_CONTEXT_PCT, buckets, moonsOf, queues } from "../src/features/workspace.ts";

const NOW = Date.parse("2026-06-15T12:00:00Z");
const ago = (min) => new Date(NOW - min * 60000).toISOString();
const task = (o) => ({ id: "t", project: "shop-api", status: "working", session_id: null, items: [{ kind: "you", text: "Fix totals\nmore" }], pending: [], files: [], cost_usd: 0.5, started: ago(5), context_pct: 30, ...o });
const session = (o) => ({ id: "s", title: "A chat", project: "shop-api", state: "idle", last_active: ago(60), state_since: null, cost: 1, provider: "claude", agents_running: 0, context_pct: null, ...o });
const project = (name, group, last = 0) => ({ name, path: "", source: "found", group, last });

// Task lanes: a waiting task (or any pending request) needs you; idle = ready to look at.
const t = moonsOf([task({ id: "a", status: "waiting" }), task({ id: "b", status: "idle", files: ["x", "y"] }), task({ id: "c", pending: [{}] }), task({ id: "d", status: "error" })], [], NOW);
assert.deepEqual(t.map((m) => m.lane), ["need", "review", "need", "idle"]);
assert.equal(t[0].title, "Fix totals"); // first line of the first message
assert.equal(t[1].files, 2);

// Session lanes; a session a task already covers is listed once; day-old idle sessions are quiet.
const s = moonsOf(
  [task({ session_id: "covered" })],
  [session({ id: "covered" }), session({ id: "n", state: "needs_you" }), session({ id: "bg", agents_running: 2 }), session({ id: "d", state: "done", last_active: ago(30) }), session({ id: "old", last_active: ago(60 * 30) })],
  NOW,
);
assert.deepEqual(s.map((m) => m.id), ["task:t", "session:n", "session:bg", "session:d"]);
assert.deepEqual(s.slice(1).map((m) => m.lane), ["need", "work", "review"]);

// Big context starts at the warn point.
const c = moonsOf([task({ context_pct: BIG_CONTEXT_PCT }), task({ id: "u", context_pct: BIG_CONTEXT_PCT - 1 }), task({ id: "k", context_pct: null })], [], NOW);
assert.deepEqual(c.map((m) => m.big), [true, false, false]);

// Queues: need = longest waiting first, review = newest first.
const q = queues(moonsOf([task({ id: "n1", status: "waiting", started: ago(2) }), task({ id: "n2", status: "waiting", started: ago(9) }), task({ id: "r1", status: "idle", started: ago(50) }), task({ id: "r2", status: "idle", started: ago(4) })], [], NOW));
assert.deepEqual(q.need.map((m) => m.id), ["task:n2", "task:n1"]);
assert.deepEqual(q.review.map((m) => m.id), ["task:r2", "task:r1"]);

// Buckets: attention (need first) / active / quiet per group; "other" last; the limit folds the rest into quiet.
const projects = [project("a", "work", 5), project("b", "work", 9), project("c", "work", 1), project("d", "personal", 3), project("e", "", 2), ...Array.from({ length: 4 }, (_, i) => project(`w${i}`, "work", 100 - i))];
const moons = moonsOf([task({ id: "1", project: "a", status: "idle" }), task({ id: "2", project: "b", status: "waiting" }), ...Array.from({ length: 4 }, (_, i) => task({ id: `w${i}`, project: `w${i}` }))], [], NOW);
const g = buckets(projects, moons, 2);
assert.deepEqual(g.map((x) => x.key), ["personal", "work", "other"]);
const work = g.find((x) => x.key === "work");
assert.deepEqual(work.attention.map((b) => b.name), ["b", "a"]); // waiting before ready-to-look-at
assert.deepEqual(work.active.map((b) => b.name), ["w0", "w1"]); // most recent first, capped at 2
assert.deepEqual(work.quiet.map((b) => b.name), ["w2", "w3", "c"]); // overflow joins the quiet ones, most recent first
assert.equal(g.find((x) => x.key === "personal").quiet.length, 1);

console.log("workspace model ok");
