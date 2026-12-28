// Run: node scripts/test-markdown.mjs  (Node 22.18+ reads the .ts file directly)
import assert from "node:assert/strict";
import { parseInline, parseMarkdown } from "../src/features/markdownParse.ts";

const text = (nodes) => nodes.map((n) => (n.kind === "text" || n.kind === "code" || n.kind === "link" ? n.text : text(n.children))).join("");
const kinds = (nodes) => nodes.map((n) => n.kind);

assert.deepEqual(kinds(parseInline("a **bold** and *it* and `code`")), ["text", "strong", "text", "em", "text", "code"]);
assert.equal(text(parseInline("**bold *nested* text**")), "bold nested text");
assert.deepEqual(kinds(parseInline("snake_case_name stays plain")), ["text"]);
assert.deepEqual(kinds(parseInline("2 * 3 * 4")), ["text"]);
assert.deepEqual(kinds(parseInline("`a*b*c` is code")), ["code", "text"]);
assert.equal(text(parseInline("escaped \\*stars\\*")), "escaped *stars*");
const link = parseInline("see [the docs](https://example.com/a?b=1) now")[1];
assert.deepEqual([link.kind, link.text, link.url], ["link", "the docs", "https://example.com/a?b=1"]);
assert.equal(parseInline("[x](javascript:alert(1))")[0].url, "");
assert.equal(parseInline("go to https://example.com/path.")[1].url, "https://example.com/path");
assert.equal(text(parseInline("<b>not html</b>")), "<b>not html</b>");

const doc = parseMarkdown("# Title\n\nSome **intro** text\nsecond line.\n\n- one\n  - nested a\n  - nested b\n- two\n\n1. first\n2. second\n\n```rust\nfn main() {}\n```\n\n> quoted\n\n---\n\n| a | b |\n|---|---|\n| 1 | 2 |\n");
assert.deepEqual(doc.map((b) => b.kind), ["h", "p", "list", "list", "code", "quote", "hr", "table"]);
assert.equal(text(doc[1].children), "Some intro text second line.");
assert.equal(doc[2].list.items.length, 2);
assert.equal(doc[2].list.items[0].sub.items.length, 2);
assert.equal(doc[3].list.ordered, true);
assert.deepEqual([doc[4].lang, doc[4].text], ["rust", "fn main() {}"]);
assert.deepEqual([doc[7].head.length, doc[7].rows.length], [2, 1]);

const chat = parseMarkdown("**What's fixed**\n- **Bottom spacing.**\n  - Home: crowded orbit.\n  - Cockpit: more room.\n- **Full names.** Rail expands.\n\n**Things to know**\n- Details only for tasks started here.");
assert.deepEqual(chat.map((b) => b.kind), ["p", "list", "p", "list"]);
assert.equal(chat[1].list.items[0].sub.items.length, 2);
assert.equal(kinds(chat[1].list.items[1].children)[0], "strong");

assert.deepEqual(parseMarkdown("```\nunclosed fence\nstill code").map((b) => b.kind), ["code"]);
assert.deepEqual(parseMarkdown(""), []);
assert.deepEqual(parseMarkdown("\n\n   \n"), []);
assert.equal(parseMarkdown("a | b\nplain text").length, 1);
assert.equal(parseMarkdown("Windows\r\nline\r\n").length, 1);
const deep = parseMarkdown("> ".repeat(40) + "x");
assert.equal(deep[0].kind, "quote");
const wide = parseMarkdown(Array.from({ length: 4000 }, (_, i) => `- item ${i}`).join("\n"));
assert.equal(wide[0].list.items.length, 4000);

assert.equal(parseInline("see [brain/a.md](brain/a.md)")[1].path, "brain/a.md");
assert.equal(parseInline("see [code](src/a.ts#L4-L9)")[1].path, "src/a.ts");
assert.equal(parseInline("shot at C:\\Temp\\my shots\\.x\\1.png now")[1].path, "C:\\Temp\\my shots\\.x\\1.png");
assert.equal(parseInline("[x](\\\\server\\a.png)")[0].path, undefined);
assert.equal(parseInline("[x](javascript:alert(1))")[0].path, undefined);

console.log("markdown ok");
