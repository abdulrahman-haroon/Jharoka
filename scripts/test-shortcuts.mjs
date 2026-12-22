import assert from "node:assert";
import { DEFAULT_SHORTCUTS, MAX_SHORTCUTS, moveShortcut, normalizeShortcuts, toggleShortcut } from "../src/features/shortcuts.ts";

const valid = ["home", "cockpit", "live", "insights", "history", "setup", "graph", "report", "github", "review", "recap", "sessions"];
assert.deepEqual(normalizeShortcuts(null, valid), DEFAULT_SHORTCUTS);
assert.deepEqual(normalizeShortcuts("nope", valid), DEFAULT_SHORTCUTS);
assert.deepEqual(normalizeShortcuts(["live", "live", "home", "bogus", 3, "cockpit"], valid), ["live", "cockpit"]);
assert.deepEqual(normalizeShortcuts([], valid), []);
assert.equal(normalizeShortcuts(valid, valid).length, MAX_SHORTCUTS);
assert.deepEqual(toggleShortcut(["live"], "cockpit", valid), ["live", "cockpit"]);
assert.deepEqual(toggleShortcut(["live", "cockpit"], "live", valid), ["cockpit"]);
const full = valid.filter((id) => id !== "home").slice(0, MAX_SHORTCUTS);
assert.deepEqual(toggleShortcut(full, "sessions", valid), full);
assert.deepEqual(moveShortcut(["a", "b", "c"], "b", -1), ["b", "a", "c"]);
assert.deepEqual(moveShortcut(["a", "b", "c"], "a", -1), ["a", "b", "c"]);
assert.deepEqual(moveShortcut(["a", "b", "c"], "c", 1), ["a", "b", "c"]);
assert.deepEqual(moveShortcut(["a", "b"], "zzz", 1), ["a", "b"]);
console.log("shortcuts ok");
