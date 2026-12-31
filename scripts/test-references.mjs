import assert from "node:assert/strict";
import { chipsFor, linkedKeys, matching, roleChoices } from "../src/features/references.ts";

const e = (key, role = "", name = key) => ({ key, name, path: `C:\\work\\${name}`, role, extra: false });
const all = [e("Shop_FE", "Front end"), e("Billing_BE", "Back end"), e("Acme.Portal", "Admin"), e("Docs", "Docs site")];
const links = [["Shop_FE", "Billing_BE"], ["acme.portal", "shop_fe"], ["Docs", "Billing_BE"]];

assert.deepEqual(linkedKeys(links, "Shop_FE"), ["Billing_BE", "acme.portal"]);
assert.deepEqual(linkedKeys(links, "Billing_BE"), ["Shop_FE", "Docs"]);

const chips = chipsFor(all, linkedKeys(links, "Shop_FE"), "Shop_FE", ["Billing_BE", "Shop_FE"], ["Docs"]);
assert.deepEqual(chips.map((c) => [c.entry.key, c.state]), [["Billing_BE", "on"], ["Acme.Portal", "off"], ["Docs", "chat"]]);

assert.deepEqual(matching(all, "shop_fe", "back bill").map((x) => x.key), ["Billing_BE"]);
assert.equal(matching(all, "Shop_FE", "").length, 3);

assert.deepEqual(roleChoices(all, "").options.slice(-2), ["Shared library", "Docs site"]);
assert.equal(roleChoices(all, "").add, null);
assert.deepEqual(roleChoices(all, "docs site"), { options: ["Docs site"], add: null });
assert.equal(roleChoices(all, " Worker ").add, "Worker");
assert.equal(roleChoices(all, "x".repeat(31)).add, null);
console.log("references ok");
