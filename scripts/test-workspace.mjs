import assert from "node:assert";
import { BIG_CONTEXT_PCT, baseProject, buckets, layout, bigChats, lastReply, moonsOf, queues, reviewKey, reviewQueue } from "../src/features/workspace.ts";

const NOW = Date.parse("2026-06-15T12:00:00Z");
const ago = (min) => new Date(NOW - min * 60000).toISOString();
const task = (o) => ({ id: "t", project: "shop-api", status: "working", session_id: null, items: [{ kind: "you", text: "Fix totals\nmore" }], pending: [], files: [], cost_usd: 0.5, started: ago(5), context_pct: 30, ...o });
const session = (o) => ({ id: "s", title: "A chat", project: "shop-api", state: "idle", last_active: ago(60), state_since: null, cost: 1, provider: "claude", agents_running: 0, context_pct: null, ...o });
const project = (name, group, last = 0) => ({ name, path: "", source: "found", group, last });

const t = moonsOf([task({ id: "a", status: "waiting" }), task({ id: "b", status: "idle", files: ["x", "y"] }), task({ id: "c", pending: [{}] }), task({ id: "d", status: "error" })], [], NOW);
assert.deepEqual(t.map((m) => m.lane), ["need", "review", "need", "idle"]);
assert.equal(t[0].title, "Fix totals");
assert.equal(t[1].files, 2);

const s = moonsOf(
  [task({ session_id: "covered" })],
  [session({ id: "covered" }), session({ id: "n", state: "needs_you" }), session({ id: "bg", agents_running: 2 }), session({ id: "d", state: "done", last_active: ago(30) }), session({ id: "old", last_active: ago(60 * 30) })],
  NOW,
);
assert.deepEqual(s.map((m) => m.id), ["task:t", "session:n", "session:bg", "session:d"]);
assert.deepEqual(s.slice(1).map((m) => m.lane), ["need", "work", "idle"]);
const seen = task({ id: "seen", status: "idle", started: ago(10) });
assert.deepEqual(moonsOf([seen], [], NOW).map((m) => m.lane), ["review"]);
assert.deepEqual(moonsOf([seen], [], NOW, new Set([reviewKey(seen)])).map((m) => m.lane), ["idle"]);

const c = moonsOf([task({ context_pct: BIG_CONTEXT_PCT }), task({ id: "u", context_pct: BIG_CONTEXT_PCT - 1 }), task({ id: "k", context_pct: null })], [], NOW);
assert.deepEqual(c.map((m) => m.big), [true, false, false]);

const q = queues(moonsOf([task({ id: "n1", status: "waiting", started: ago(2) }), task({ id: "n2", status: "waiting", started: ago(9) }), task({ id: "r1", status: "idle", started: ago(50) }), task({ id: "r2", status: "idle", started: ago(4) })], [], NOW));
assert.deepEqual(q.need.map((m) => m.id), ["task:n2", "task:n1"]);
assert.deepEqual(q.review.map((m) => m.id), ["task:r2", "task:r1"]);

const projects = [project("a", "work", 5), project("b", "work", 9), project("c", "work", 1), project("d", "personal", 3), project("e", "", 2), ...Array.from({ length: 4 }, (_, i) => project(`w${i}`, "work", 100 - i))];
const moons = moonsOf([task({ id: "1", project: "a", status: "idle" }), task({ id: "2", project: "b", status: "waiting" }), ...Array.from({ length: 4 }, (_, i) => task({ id: `w${i}`, project: `w${i}` }))], [], NOW);
const g = buckets(projects, moons, 2);
assert.deepEqual(g.map((x) => x.key), ["personal", "work", "other"]);
const work = g.find((x) => x.key === "work");
assert.deepEqual(work.attention.map((b) => b.name), ["b", "a"]);
assert.deepEqual(work.active.map((b) => b.name), ["w0", "w1"]);
assert.deepEqual(work.quiet.map((b) => b.name), ["w2", "w3", "c"]);
assert.equal(g.find((x) => x.key === "personal").quiet.length, 1);

const done = (o) => task({ status: "idle", items: [{ kind: "you", text: "Go" }, { kind: "agent", text: "  First  " }, { kind: "tool", text: "Edit a" }, { kind: "agent", text: "  Final answer \n" }], ...o });
const rq = [done({ id: "old", started: ago(90) }), done({ id: "new", started: ago(3) }), done({ id: "seen", started: ago(10) }), task({ id: "busy" }), task({ id: "quiet", status: "idle", items: [{ kind: "you", text: "Go" }] })];
assert.deepEqual(reviewQueue(rq, new Set()).map((x) => x.id), ["new", "seen", "old"]);
const stopped = (o) => done({ status: "stopped", ...o });
assert.deepEqual(reviewQueue([stopped({ id: "plain" }), stopped({ id: "copy", worktree: { branch: "b" } })], new Set()).map((x) => x.id), ["copy"]);
assert.deepEqual(reviewQueue(rq, new Set([reviewKey(rq[2])])).map((x) => x.id), ["new", "old"]);
const grown = { ...rq[2], items: [...rq[2].items, { kind: "agent", text: "More" }] };
assert.equal(reviewQueue([grown], new Set([reviewKey(rq[2])])).length, 1);
assert.notEqual(reviewKey(done({ id: "same", started: ago(5) })), reviewKey(done({ id: "same", started: ago(500) })));
assert.equal(lastReply(rq[0]), "Final answer");
assert.equal(lastReply(task({ items: [] })), "");

const heavy = moonsOf([task({ id: "x", context_pct: 80, session_id: "sx" }), task({ id: "y", context_pct: 95, session_id: "sy" }), task({ id: "z", context_pct: 90, session_id: null }), task({ id: "w", context_pct: 10, session_id: "sw" })], [session({ id: "q", context_pct: 78 })], NOW);
assert.deepEqual(bigChats(heavy).map((m) => m.id), ["task:y", "task:x", "session:q"]);
assert.equal(bigChats(heavy, 1).length, 1);
assert.deepEqual(bigChats([]), []);

assert.equal(baseProject("shop-api-jharoka-0a1b2c3d-chat"), "shop-api");
assert.equal(baseProject("shop-api"), "shop-api");
assert.equal(baseProject("a-jharoka-xyz-chat"), "a-jharoka-xyz-chat");

const frame = { cx: 400, cy: 300, rIn: 140, rOut: 230 };
const dist = (p) => Math.hypot(p.x - frame.cx, p.y - frame.cy);
const one = layout(buckets([project("a", "work", 3), project("b", "work", 2), project("c", "work", 1)], moonsOf([task({ id: "1", project: "a", status: "waiting" }), task({ id: "2", project: "b" })], [], NOW)), frame);
assert.deepEqual(one.placed.map((p) => [p.name, p.ring]), [["a", "inner"], ["b", "outer"], ["c", "outer"]]);
assert.ok(one.placed.every((p) => Math.abs(dist(p) - (p.ring === "inner" ? frame.rIn : frame.rOut)) < 1e-6));
assert.equal(one.chips.length, 0);

const two = layout(buckets([project("a", "alpha", 3), project("b", "alpha", 2), project("c", "beta", 1), project("d", "beta", 4)], []), frame);
const side = (key) => two.placed.filter((p) => p.group === key).map((p) => Math.sign(p.x - frame.cx));
assert.deepEqual([...new Set(side("alpha"))], [1]);
assert.deepEqual([...new Set(side("beta"))], [-1]);

const many = Array.from({ length: 40 }, (_, i) => project(`p${i}`, "work", 100 - i));
const crowded = layout(buckets(many, []), frame);
assert.equal(crowded.chips.length, 1);
assert.ok(crowded.placed.length > 6);
assert.equal(crowded.placed.length + crowded.chips[0].names.length, 40);
assert.deepEqual(crowded.placed.slice(0, 3).map((p) => p.name), ["p0", "p1", "p2"]);
assert.equal(new Set([...crowded.placed.map((p) => p.name), ...crowded.chips[0].names]).size, 40);

const tight = layout(buckets([project("a", "work"), project("b", "work")], []), { ...frame, rOut: 20 });
assert.equal(tight.placed.length + tight.chips.reduce((n, c) => n + c.names.length, 0), 2);
assert.deepEqual(layout([], frame), { placed: [], chips: [] });

console.log("workspace model ok");
