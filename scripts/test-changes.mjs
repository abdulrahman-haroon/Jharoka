import assert from "node:assert/strict";
import { changedLabel, summarize } from "../src/features/changes.ts";

const patch = "diff --git a/src/a.ts b/src/a.ts\nindex 1..2\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1,2 @@\n-one\n+two\n+three";
const project = (name, changes, mine = []) => ({ name, role: "", own: name === "Shop_FE", open: true, mine, changes });
const list = summarize([
  project("Shop_FE", { patch, untracked: ["new.md"] }, ["SRC/a.ts"]),
  project("Billing_BE", { patch: "", untracked: [] }),
  project("Acme.Portal", null),
]);

assert.deepEqual(list[0].files, [{ path: "src/a.ts", add: 2, del: 1, body: "@@ -1 +1,2 @@\n-one\n+two\n+three", fresh: false, mine: true }, { path: "new.md", add: 0, del: 0, body: "", fresh: true, mine: false }]);
assert.deepEqual([list[0].add, list[0].del, list[1].git, list[2].git], [2, 1, true, false]);
assert.deepEqual(changedLabel(list), { text: "1 project changed", add: 2, del: 1 });
assert.equal(changedLabel(list.slice(0, 1)).text, "2 files changed");
assert.equal(changedLabel(list.slice(1)), null);
console.log("changes: ok");
