import assert from "node:assert";
import { HOME, MAX_SCALE, MIN_SCALE, limit, panBy, toWorld, zoomAt } from "../src/features/zoom.ts";

const size = { w: 800, h: 600 };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} !~ ${b}`);

const anchor = { x: 200, y: 150 };
const zoomed = zoomAt(HOME, 2, anchor, size);
near(zoomed.scale, 2);
const before = toWorld(HOME, anchor);
const after = toWorld(zoomed, anchor);
near(before.x, after.x);
near(before.y, after.y);

assert.equal(zoomAt(HOME, 100, anchor, size).scale, MAX_SCALE);
assert.equal(zoomAt(HOME, 0.001, anchor, size).scale, MIN_SCALE);
assert.deepEqual(zoomAt(zoomed, 0.5, anchor, size), HOME);
assert.deepEqual(limit({ scale: 1.004, x: 90, y: -40 }, size), HOME);

const far = panBy(zoomed, -100000, 100000, size);
assert.ok(far.x >= size.w * 0.25 - size.w * 2 && far.y <= size.h * 0.75);
assert.deepEqual(panBy(zoomed, 10, -5, size), { scale: 2, x: zoomed.x + 10, y: zoomed.y - 5 });

console.log("zoom ok");
