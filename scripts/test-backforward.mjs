import assert from "node:assert";
import { emptyTrail, landed, move, visit } from "../src/features/backForward.ts";

let t = emptyTrail();
for (const key of ["home", "chat", "insights", "insights"]) t = visit(t, key, key);
assert.equal(t.list.length, 3);
t = move(t, -1);
assert.equal(t.list[t.at].key, "chat");
t = move(t, 1);
assert.equal(t.list[t.at].key, "insights");
assert.equal(move(t, 1), t);
t = visit(move(t, -1), "code", "code");
assert.deepEqual(t.list.map((e) => e.key), ["home", "chat", "code"]);
t = landed(move(t, -1), "chat2", "chat2");
assert.deepEqual([t.list[t.at].key, t.list.length], ["chat2", 3]);
assert.equal(move(emptyTrail(), -1).at, -1);
