// Block markdown renderer for the design-document review view in the unified shell (page.html).
// Zero dependencies, no build step. Escapes first, then adds safe tags.
// Only headings, lists, tables, blockquotes, fenced code, callstack call trees,
// mermaid diagrams (rendered to SVG client-side from the vendored offline bundle)
// and rules are recognised; inline formatting is delegated to markdown.mjs.
import { esc, md } from "./markdown.mjs";

const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([A-Za-z0-9_+.-]*)\s*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const UL = /^(\s*)([-*+])\s+(.*)$/;
const OL = /^(\s*)(\d+)[.)]\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;

// ```callstack fences: one node per line, `label  file:line  [tag]`, levels
// indented by three columns (`└─`-style glyphs are decorative). Anything that
// does not parse falls back to a plain code block.
const CS_PREFIX = /^[\s│├└─]*/;
const CS_FIELDS = /^(.*?)(?:\s{2,}(\S+:\d+))(?:\s{2,}\[(changed|new|unverified)\])?\s*$/;
const CS_TAGS = { changed: "chg", new: "new", unverified: "unv" };

function parseCallstack(lines) {
  const root = { children: [] };
  const stack = [{ depth: -1, children: root.children }];
  for (const raw of lines) {
    if (!raw.trim()) continue;
    const line = raw.replace(/\t/g, "  ");
    const prefix = CS_PREFIX.exec(line)[0];
    const fields = CS_FIELDS.exec(line.slice(prefix.length));
    const depth = Math.floor(prefix.length / 3);
    if (!fields || !fields[1].trim() || !fields[2]) return null;
    while (stack.length > 1 && stack[stack.length - 1].depth >= depth) stack.pop();
    if (depth > stack[stack.length - 1].depth + 1) return null;
    const node = { label: fields[1].trim(), loc: fields[2], tag: fields[3], children: [] };
    stack[stack.length - 1].children.push(node);
    stack.push({ depth, children: node.children });
  }
  return root.children.length ? root.children : null;
}

function renderCallstackNodes(nodes) {
  return `<ul>${nodes.map((n) => {
    const cls = n.tag ? ` ${CS_TAGS[n.tag]}` : "";
    const badge = n.tag ? `<span class="cs-badge${cls}">${n.tag}</span>` : "";
    const children = n.children.length ? renderCallstackNodes(n.children) : "";
    return `<li><div class="cs-node${cls}"><span class="cs-sig">${esc(n.label)}</span><span class="cs-loc">${esc(n.loc)}</span>${badge}</div>${children}</li>`;
  }).join("")}</ul>`;
}

const splitRow = (row) => {
  let s = row.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s.split("|").map((c) => c.trim());
};

function cellAlign(marker) {
  const left = marker.startsWith(":");
  const right = marker.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  if (left) return "left";
  return "";
}

function renderTable(header, sep, rows) {
  const aligns = splitRow(sep).map(cellAlign);
  const th = splitRow(header).map((c, i) => `<th${aligns[i] ? ` style="text-align:${aligns[i]}"` : ""}>${md(c)}</th>`).join("");
  const body = rows.length
    ? `<tbody>${rows.map((r) => `<tr>${splitRow(r).map((c, i) => `<td${aligns[i] ? ` style="text-align:${aligns[i]}"` : ""}>${md(c)}</td>`).join("")}</tr>`).join("")}</tbody>`
    : "";
  return `<table><thead><tr>${th}</tr></thead>${body}</table>`;
}

function listTree(items) {
  const roots = [];
  if (!items.length) return roots;
  const base = Math.min(...items.map((it) => it.indent));
  const stack = [{ indent: base, arr: roots }];
  for (const it of items) {
    while (stack.length > 1 && it.indent < stack[stack.length - 1].indent) stack.pop();
    let top = stack[stack.length - 1];
    if (it.indent > top.indent) {
      const parent = top.arr[top.arr.length - 1];
      if (parent) {
        stack.push({ indent: it.indent, arr: parent.children });
        top = stack[stack.length - 1];
      }
    }
    top.arr.push(it);
  }
  return roots;
}

function renderList(nodes) {
  let html = "";
  let i = 0;
  while (i < nodes.length) {
    const ordered = nodes[i].ordered;
    const group = [];
    while (i < nodes.length && nodes[i].ordered === ordered) group.push(nodes[i++]);
    const tag = ordered ? "ol" : "ul";
    html += `<${tag}>${group.map((it) => `<li>${md(it.text)}${it.children.length ? renderList(it.children) : ""}</li>`).join("")}</${tag}>`;
  }
  return html;
}

// Diagram label shown above a ```mermaid block before its SVG is drawn.
export function mermaidKind(src) {
  const head = String(src ?? "").split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("%%")) || "";
  if (/^sequenceDiagram\b/i.test(head)) return "时序图";
  if (/^stateDiagram(-v2)?\b/i.test(head)) return "状态机图";
  if (/^(flowchart|graph)\b/i.test(head)) return "流程图";
  return "图";
}

export function renderDoc(source) {
  const lines = String(source ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  let i = 0;
  let mermaidIdx = 0;
  // YAML front matter is metadata, not part of the human-facing document.
  if (lines[0] === "---") {
    const close = lines.indexOf("---", 1);
    if (close > 0) i = close + 1;
  }
  const out = [];
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1][0];
      const lang = fence[2];
      const code = [];
      i++;
      while (i < lines.length && !new RegExp(`^\\s{0,3}${marker === "`" ? "`" : "~"}{${fence[1].length},}\\s*$`).test(lines[i])) {
        code.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      if (lang.toLowerCase() === "callstack") {
        const nodes = parseCallstack(code);
        out.push(nodes
          ? `<div class="callstack">${renderCallstackNodes(nodes)}</div>`
          : `<pre><code class="language-callstack">${esc(code.join("\n"))}</code></pre>`);
        continue;
      }
      if (lang.toLowerCase() === "mermaid") {
        const src = code.join("\n");
        const kind = mermaidKind(src);
        const id = "mmd-" + (++mermaidIdx);
        const codeHtml = `<pre><code class="language-mermaid">${esc(src)}</code></pre>`;
        // The source stays in a collapsed <details> so text selection and annotation
        // offsets stay stable before/after SVG rendering, and re-renders read from it.
        // Until (or unless) Mermaid draws an SVG, the canvas itself shows a plain code block.
        out.push(
          `<figure class="mermaid-fig" data-mm-id="${id}" data-mm-kind="${esc(kind)}">` +
          `<figcaption class="mermaid-cap"><span class="mermaid-kind">${esc(kind)}</span><span class="mermaid-tools"><button type="button" class="mermaid-src-toggle">源码</button><button type="button" class="mermaid-zoom">放大</button></span></figcaption>` +
          `<div class="mermaid-canvas">${codeHtml.replace("<pre>", '<pre class="mermaid-fallback">')}</div>` +
          `<details class="mermaid-src"><summary>Mermaid 源码</summary>${codeHtml}</details>` +
          `</figure>`
        );
        continue;
      }
      out.push(`<pre><code${lang ? ` class="language-${esc(lang)}"` : ""}>${esc(code.join("\n"))}</code></pre>`);
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      const level = heading[1].length;
      out.push(`<h${level}>${md(heading[2])}</h${level}>`);
      i++;
      continue;
    }

    if (RULE.test(line)) { out.push("<hr>"); i++; continue; }

    const next = lines[i + 1];
    if (line.includes("|") && next !== undefined && TABLE_SEP.test(next)) {
      const header = line;
      const sep = next;
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) { rows.push(lines[i]); i++; }
      out.push(renderTable(header, sep, rows));
      continue;
    }

    if (QUOTE.test(line)) {
      const inner = [];
      while (i < lines.length && (QUOTE.test(lines[i]) || !lines[i].trim())) {
        const m = QUOTE.exec(lines[i]);
        inner.push(m ? m[1] : "");
        i++;
      }
      out.push(`<blockquote>${renderDoc(inner.join("\n"))}</blockquote>`);
      continue;
    }

    if (UL.test(line) || OL.test(line)) {
      const items = [];
      while (i < lines.length) {
        let m = UL.exec(lines[i]);
        let ordered = false;
        if (!m) { m = OL.exec(lines[i]); ordered = true; }
        if (!m) break;
        const indent = m[1].replace(/\t/g, "  ").length;
        let text = m[3];
        i++;
        // A wrapped list item continues on more-indented, non-item lines.
        while (i < lines.length && lines[i].trim() && !UL.test(lines[i]) && !OL.test(lines[i]) && /^\s{2,}/.test(lines[i])) {
          text += " " + lines[i].trim();
          i++;
        }
        items.push({ indent, ordered, text, children: [] });
      }
      out.push(renderList(listTree(items)));
      continue;
    }

    // Paragraph: run until a blank line or the start of another block.
    const para = [line];
    i++;
    while (i < lines.length && lines[i].trim()) {
      const l = lines[i];
      const n2 = lines[i + 1];
      if (FENCE.test(l) || HEADING.test(l) || RULE.test(l) || QUOTE.test(l) || UL.test(l) || OL.test(l)) break;
      if (l.includes("|") && n2 !== undefined && TABLE_SEP.test(n2)) break;
      para.push(l);
      i++;
    }
    out.push(`<p>${md(para.join("\n"))}</p>`);
  }
  return out.join("\n");
}

export function docTitle(source, fallback = "Design document") {
  const m = /^\s{0,3}#\s+(.+?)\s*#*\s*$/m.exec(String(source ?? ""));
  if (!m) return fallback;
  return m[1].replace(/[*_`]/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim() || fallback;
}
