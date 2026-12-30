// Unit tests for markdown-doc.mjs call trees and Mermaid diagram fences. No DOM, no server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderDoc, mermaidKind } from "../markdown-doc.mjs";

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

test("mermaidKind labels sequence diagrams, state machines and other diagrams", () => {
  assert.equal(mermaidKind("sequenceDiagram\nA->>B: hi"), "时序图");
  assert.equal(mermaidKind("%% comment\nstateDiagram-v2\n[*] --> A"), "状态机图");
  assert.equal(mermaidKind("flowchart LR\nA-->B"), "流程图");
});

test("mermaid fence renders a diagram figure with escaped source and collapsible annotation copy", () => {
  const src = "sequenceDiagram\n    A->>B: check <ok> & \"go\"\n    B-->>A: done";
  const html = renderDoc("```mermaid\n" + src + "\n```");
  assert.match(html, /^<figure class="mermaid-fig" data-mm-id="mmd-1" data-mm-kind="时序图">/);
  assert.match(html, /<pre class="mermaid-fallback"><code class="language-mermaid">sequenceDiagram\n    A-&gt;&gt;B: check &lt;ok&gt; &amp; &quot;go&quot;/);
  assert.match(html, /<details class="mermaid-src"><summary>Mermaid 源码<\/summary>/);
  assert.ok(html.includes("A-&gt;&gt;B"));
  assert.ok(!html.includes("->>"), "arrow inside raw source must stay HTML-escaped");
});

test("multiple mermaid diagrams get unique ids and correct kind captions", () => {
  const md = "```mermaid\nsequenceDiagram\nA->>B: x\n```\n\n```mermaid\nstateDiagram-v2\n[*] --> S\n```";
  const html = renderDoc(md);
  assert.equal((html.match(/class="mermaid-fig"/g) || []).length, 2);
  assert.ok(html.includes('data-mm-id="mmd-1"') && html.includes('data-mm-id="mmd-2"'));
  assert.ok(html.includes('data-mm-kind="时序图"') && html.includes('data-mm-kind="状态机图"'));
});
