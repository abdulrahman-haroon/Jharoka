import assert from "node:assert";
import { clustered, edgesOf, families, neighbours, stemOf } from "../src/features/links.ts";

assert.deepEqual(stemOf("Shop_Eu_FE"), ["shop", "eu"]);
assert.deepEqual(stemOf("Acme.Portal"), ["acme"]);
assert.deepEqual(stemOf("Portal"), ["portal"]);
assert.deepEqual(stemOf("Billing_FE"), ["billing"]);

const names = ["Shop_FE", "Shop_BE", "Shop_Eu_FE", "Billing_FE", "Billing_BE", "Eu_FE", "Portal", "Acme.Portal", "auth-gate", "AUTH-JWT", "NX"];
const fam = families(names);
assert.equal(fam.get("Shop_FE"), fam.get("Shop_Eu_FE"));
assert.equal(fam.get("Shop_FE"), fam.get("Shop_BE"));
assert.equal(fam.get("Billing_FE"), fam.get("Billing_BE"));
assert.notEqual(fam.get("Shop_FE"), fam.get("Billing_FE"));
for (const alone of ["Eu_FE", "Portal", "Acme.Portal", "auth-gate", "AUTH-JWT", "NX"]) assert.equal(fam.has(alone), false, alone);

const edges = edgesOf(names, [["auth-gate", "auth-jwt"], ["Nope", "NX"], ["NX", "NX"]]);
assert.equal(edges.filter((e) => e.kind === "family").length, 3 + 1);
assert.deepEqual(edges.filter((e) => e.kind === "yours").map((e) => [e.a, e.b]), [["auth-gate", "AUTH-JWT"]]);
assert.deepEqual(neighbours(edges, "AUTH-JWT"), ["auth-gate"]);
assert.deepEqual(edgesOf(names, [["Shop_FE", "Shop_BE"]]).filter((e) => e.kind === "yours"), []);

const big = ["App_FE", "App_BE", "App_API", "App_WEB", "App_UI", "App_Admin"].map((name) => ({ name }));
assert.equal(edgesOf(big.map((b) => b.name), []).length, 5);
const five = ["Shop", "Shop_FE", "Shop_BE", "Shop_API", "Shop_Admin", "Shop_Mobile"];
assert.equal(edgesOf(five, []).length, 5);

const order = clustered(["A", "Shop_FE", "B", "Shop_BE", "C", "Shop_Eu_FE"].map((name) => ({ name })), families(["A", "Shop_FE", "B", "Shop_BE", "C", "Shop_Eu_FE"]));
assert.deepEqual(order.map((o) => o.name), ["A", "Shop_FE", "Shop_BE", "Shop_Eu_FE", "B", "C"]);
console.log("links ok");
