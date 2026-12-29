import assert from "node:assert";
import { addPane, fits, layout, newGridName, readGrids, inGrid } from "../src/features/grids.ts";

assert.deepEqual(fits(2400, 1200), [6, 4]);
assert.deepEqual(fits(200, 100), [1, 1]);
assert.deepEqual(layout(0, null, [6, 4]), { cols: 1, rows: 1, cells: 1 });
assert.deepEqual(layout(4, null, [6, 4]), { cols: 2, rows: 2, cells: 4 });
assert.deepEqual(layout(5, null, [6, 4]), { cols: 3, rows: 2, cells: 6 });
assert.deepEqual(layout(5, null, [2, 2]), { cols: 2, rows: 2, cells: 6 });
assert.deepEqual(layout(2, [4, 3], [3, 2]), { cols: 3, rows: 2, cells: 6 });
assert.deepEqual(layout(8, [2, 2], [6, 4]), { cols: 2, rows: 2, cells: 8 });

const chat = { project: "Shop_FE", task: null, session: "s1", title: "One" };
const grids = [{ id: "a", name: "Group 1", size: null, panes: [{ ...chat, id: "p1" }] }, { id: "b", name: "Group 2", size: null, panes: [] }];
const moved = addPane(grids, "b", { ...chat, id: "p2" });
assert.deepEqual(moved.map((g) => g.panes.map((p) => p.id)), [[], ["p2"]]);
assert.deepEqual(addPane(moved, "b", { ...chat, id: "p3" })[1].panes.length, 1);
assert.ok(inGrid(moved, chat));
assert.ok(!inGrid(moved, { ...chat, session: "s2" }));
assert.equal(newGridName(grids), "Group 3");
assert.deepEqual(readGrids(JSON.stringify(grids)), grids);
assert.deepEqual(readGrids("nope"), []);
assert.deepEqual(readGrids('[{"id":"a","name":"x","size":[0,2],"panes":[{}]}]'), [{ id: "a", name: "x", size: null, panes: [] }]);
console.log("grids ok");
