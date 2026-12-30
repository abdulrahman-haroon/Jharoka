import assert from "node:assert";
import { arrange, moveTo, previousTab } from "../src/features/tabOrder.ts";
import { initials } from "../src/features/projectMark.ts";

assert.deepEqual(arrange(["a", "b", "new"], ["b", "a"], []), ["b", "a", "new"]);
assert.deepEqual(arrange(["a", "b", "c"], ["a", "b", "c"], ["c"]), ["c", "a", "b"]);
assert.deepEqual(moveTo(["a", "b", "c"], "a", "c"), ["b", "c", "a"]);
assert.deepEqual(moveTo(["a", "b", "c"], "c", "a"), ["c", "a", "b"]);
assert.deepEqual(moveTo(["a", "b"], "a", "home"), ["a", "b"]);
assert.deepEqual(["AgentPulse", "Shop_FE", "billing-core", "site", "Acme.Portal"].map(initials), ["AP", "SF", "BC", "SI", "AP"]);
assert.equal(previousTab(["a", "c", "b"], ["a", "c"], "b"), "c");
assert.equal(previousTab(["page:home", "b"], ["a", "b"], "b"), "page:home");
assert.equal(previousTab([], ["a", "b", "c"], "b"), "a");
assert.equal(previousTab([], ["a"], "a"), undefined);
console.log("tabs ok");
