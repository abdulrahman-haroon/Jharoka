import assert from "node:assert";
import { search } from "../src/features/palette.ts";

const e = (id, group, title, sub = "", words = "") => ({ id, group, title, sub, words });
const all = [
  e("p1", "Projects", "billing-core"),
  e("p2", "Projects", "shop-web", "idle"),
  e("g1", "Pages", "GitHub", "Pull requests and issues"),
  e("c1", "Chats", "Fix totals", "shop-web", "rounding in the invoice"),
  ...Array.from({ length: 9 }, (_, i) => e(`x${i}`, "Chats", `note ${i}`)),
];
const groups = ["Projects", "Chats", "Pages"];
const ids = (q) => search(all, q, groups).map((x) => x.id);

assert.deepEqual(ids("shop"), ["p2", "c1"]);
assert.deepEqual(ids("invoice rounding"), ["c1"]);
assert.deepEqual(ids("pull"), ["g1"]);
assert.deepEqual(ids("zzz"), []);
assert.deepEqual(ids("github"), ["g1"]);
assert.equal(search([...all, e("c2", "Chats", "github login")], "GitHub", groups)[0].id, "g1");
assert.equal(ids("note").length, 6);
assert.equal(ids("").filter((i) => i.startsWith("x") || i === "c1").length, 6);
console.log("palette ok");
