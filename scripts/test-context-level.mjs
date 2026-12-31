import assert from "node:assert/strict";
import { contextLevel } from "../src/features/contextLevel.ts";

assert.equal(contextLevel(149_999), "ok");
assert.equal(contextLevel(160_000), "long");
assert.equal(contextLevel(250_000), "handoff");
assert.equal(contextLevel(120_000, 60), "long");
assert.equal(contextLevel(150_000, 75), "handoff");
console.log("context level ok");
