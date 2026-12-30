import assert from "node:assert";
import { fixMessage, parseReview } from "../src/features/review.ts";

const head = "Fresh review of the change (Claude Code · Sonnet · Auto effort):";

assert.equal(parseReview("Checks passed."), null);

const two = parseReview(`${head}\n1. \`src/cart/total.ts:42\`: the discount is applied twice\nin one path.\n2. src/api/orders.ts:118 - saveOrder() is not awaited.`);
assert.equal(two.by, "Claude Code · Sonnet · Auto effort");
assert.deepEqual(two.findings, [
  { file: "src/cart/total.ts", line: "42", text: "the discount is applied twice in one path." },
  { file: "src/api/orders.ts", line: "118", text: "saveOrder() is not awaited." },
]);
assert.match(fixMessage(two.findings), /these problems[\s\S]*2\. src\/api\/orders\.ts:118: saveOrder/);

const clean = parseReview(`${head}\nNo problems found.`);
assert.ok(clean.clean && !clean.findings.length && !clean.lead);

const failed = parseReview(`${head}\nThe review could not run: Claude didn't answer in time.`);
assert.ok(!failed.clean && !failed.findings.length);
assert.match(failed.lead, /could not run/);

const bare = parseReview(`${head}\nlib.rs:7: unwrap can panic.`);
assert.deepEqual(bare.findings, [{ file: "lib.rs", line: "7", text: "unwrap can panic." }]);

assert.equal(parseReview(`${head}\n1. The caller is missing.`).findings[0].file, "");
console.log("review ok");
