// Unit tests for markdown-doc.mjs callstack code maps. No DOM, no server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderDoc } from "../markdown-doc.mjs";

const fence = (body) => "```callstack\n" + body + "\n```";

test("callstack renders a nested chip tree with locations", () => {
  const html = renderDoc(fence([
    "GET /doc  server.mjs:406",
    "└─ docTarget()  server.mjs:357",
    "   └─ renderDoc(source)  markdown-doc.mjs:73",
  ].join("\n")));
  assert.match(html, /^<div class="callstack">/);
  assert.match(html, /cs-sig">GET \/doc</);
  assert.match(html, /cs-loc">server\.mjs:406</);
  assert.equal((html.match(/<ul>/g) || []).length, 3);
  const order = ["GET /doc", "docTarget()", "renderDoc(source)"].map((s) => html.indexOf(s));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test("callstack renders changed, new and unverified badges", () => {
  const html = renderDoc(fence([
    "a()  x.mjs:1  [changed]",
    "└─ b()  x.mjs:2  [new]",
    "   └─ c()  x.mjs:3  [unverified]",
  ].join("\n")));
  assert.match(html, /cs-node chg/);
  assert.match(html, /cs-badge chg">changed</);
  assert.match(html, /cs-node new/);
  assert.match(html, /cs-badge new">new</);
  assert.match(html, /cs-node unv/);
  assert.match(html, /cs-badge unv">unverified</);
});

test("callstack escapes labels and locations", () => {
  const html = renderDoc(fence("<img onerror=1>  a<b>.mjs:1"));
  assert.match(html, /&lt;img onerror=1&gt;/);
  assert.match(html, /a&lt;b&gt;\.mjs:1/);
  assert.doesNotMatch(html, /<img/);
});

test("a node without file:line falls back to a code block", () => {
  const html = renderDoc(fence("just a label"));
  assert.equal(html, '<pre><code class="language-callstack">just a label</code></pre>');
});

test("a level jump falls back to a code block", () => {
  const html = renderDoc(fence("a()  x.mjs:1\n      b()  x.mjs:2"));
  assert.match(html, /<pre><code class="language-callstack">/);
});

test("other fences keep rendering as plain code blocks", () => {
  const html = renderDoc("```js\nconst a = 1;\n```");
  assert.equal(html, '<pre><code class="language-js">const a = 1;</code></pre>');
});
