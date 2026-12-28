import assert from "node:assert";
import { byDay, changeTotals, proof } from "../src/features/timeline.ts";

const file = { path: "a", status: "M", add: 3, del: 1 };
const check = (passed, stale = false) => ({ check: { label: "npm test", passed, stale }, files: [file] });
assert.deepEqual(proof(check(true)), { tone: "ok", text: "npm test passed" });
assert.deepEqual(proof(check(false)), { tone: "bad", text: "npm test failed" });
assert.equal(proof(check(true, true)).tone, "none");
assert.equal(proof(check(null)).text, "Ran npm test, result unclear");
assert.equal(proof({ check: null, files: [] }).text, "Nothing to check");
assert.deepEqual(changeTotals([file, file]), { add: 6, del: 2 });
const now = new Date(2026, 11, 28, 12).getTime();
const days = byDay([{ at: now }, { at: now - 3_600_000 }, { at: now - 86_400_000 }], now);
assert.deepEqual(days.map((d) => [d.day, d.rows.length]), [["Today", 2], ["Yesterday", 1]]);
console.log("timeline ok");
