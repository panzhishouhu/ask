// End-to-end checks for Mermaid sequence/state diagrams, call trees and API examples in
// the unified document review view. Runs fully offline (asserts zero external requests).
//   PLAYWRIGHT_PKG=file:///.../playwright/index.mjs node test/doc-diagrams.e2e.mjs
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = await import(process.env.PLAYWRIGHT_PKG || "@playwright/test");
const here = dirname(fileURLToPath(import.meta.url));
const SERVER = join(here, "..", "server.mjs");
const home = mkdtempSync(join(tmpdir(), "ask-mm-home-"));
const project = mkdtempSync(join(tmpdir(), "ask-mm-proj-"));
const env = { ...process.env, ASK_HOME: home };
const docRel = "docs/design.md";
const docFile = join(project, "docs", "design.md");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DOC = `# 拨号账号功能重新设计

本方案说明导入分配与下发补偿逻辑。

## 1. 接口变更示例

\`\`\`json
// 入参示例
{ "poolKey": "POOL_A", "count": 100, "operator": "ops01" }
\`\`\`

\`\`\`json
// 出参示例（成功）
{ "code": 0, "assignedCount": 100 }
\`\`\`

## 2. 变更代码调用树

\`\`\`callstack
POST /dial-account/import (importDialAccounts(DialImportReq req))  DrResDialAccountController.java:62
└─ importDialAccounts(ImportContext ctx)  DrResDialAccountService.java:1234  [changed]
   └─ assignAccountNumber(ImportContext ctx)  DrResDialAccountService.java:1460  [new]
\`\`\`

## 3. 逻辑时序图

\`\`\`mermaid
sequenceDiagram
    autonumber
    participant C as Controller
    participant S as AccountService
    participant DB as AccountRepo
    C->>S: importDialAccounts(req)
    S->>DB: queryAvailable(poolKey)
    alt 号池有余量
        DB-->>S: freeAccounts
        S->>DB: batchAssign
        S-->>C: ImportResp(count)
    else 号池耗尽
        S-->>C: NO_AVAILABLE_ACCOUNT
    end
\`\`\`

## 4. 状态机图

\`\`\`mermaid
stateDiagram-v2
    [*] --> Pending: 写入记录
    Pending --> Success: 下发成功
    Pending --> Failed: 下发失败
    Failed --> Pending: 重试
\`\`\`

## 5. 异常兜底示例

\`\`\`mermaid
thisIsNotAValidDiagramType
    broken [ syntax without valid header
\`\`\`
`;

mkdirSync(join(project, "docs"), { recursive: true });
writeFileSync(docFile, DOC);

const { session } = JSON.parse(execFileSync(process.execPath, [SERVER, "new", "--topic", "开发设计图示例", "--doc", docRel], { encoding: "utf8", env, cwd: project }));
const stateFile = join(session, "state.json");
const st = JSON.parse(readFileSync(stateFile, "utf8"));
st.project = project;
st.doc = docRel;
st.agent = { status: "waiting", since: new Date().toISOString(), handled: 0 };
st.finished = { doc: docRel, at: new Date().toISOString() };
writeFileSync(stateFile, JSON.stringify(st, null, 2));

const child = spawn(process.execPath, [SERVER, "serve", "--session", session], { env, stdio: ["ignore", "pipe", "inherit"] });
let buf = ""; const lines = []; const waiters = [];
child.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { lines.push(buf.slice(0, i)); buf = buf.slice(i + 1); waiters.splice(0).forEach((w) => w()); } });
const nth = (n) => new Promise((res) => { const c = () => (lines.length >= n ? res(lines[n - 1]) : waiters.push(c)); c(); });
const stop = () => new Promise((res) => { if (child.exitCode !== null || child.signalCode !== null) return res(); child.on("exit", res); child.kill(); });
const base = JSON.parse(await nth(1)).url;

const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok }); console.log(ok ? "ok" : "FAIL", name, ok ? "" : extra); };

const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const pageErrors = [];
const externalRequests = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));
page.on("request", (r) => {
  try { const u = new URL(r.url()); if (u.hostname !== "127.0.0.1" && u.hostname !== "localhost") externalRequests.push(r.url()); } catch {}
});

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#landing-open-doc, #doc-open:not([hidden])", { timeout: 30000 });

  // Lazy load: on the interview view, Mermaid must not be loaded yet.
  check("mermaid bundle is lazy-loaded (not loaded on interview view)", await page.evaluate(() => typeof window.mermaid === "undefined"));

  await page.click("#doc-open");
  await page.waitForSelector(".mermaid-fig:not(.mm-err) .mermaid-canvas svg", { timeout: 30000 });
  await page.waitForFunction(() => document.querySelectorAll(".mermaid-canvas svg").length === 2, null, { timeout: 30000 });

  const seqInfo = await page.evaluate(() => {
    const figs = [...document.querySelectorAll(".mermaid-fig")];
    return {
      titles: figs.map((f) => f.dataset.mmKind),
      firstSvgText: figs[0].querySelector(".mermaid-canvas svg")?.textContent || "",
      stateSvgText: figs[1].querySelector(".mermaid-canvas svg")?.textContent || "",
      sourceDetails: figs[0].querySelectorAll("details.mermaid-src pre code").length,
    };
  });
  check("sequenceDiagram renders real SVG with participant and branch labels", seqInfo.firstSvgText.includes("AccountService") && seqInfo.firstSvgText.includes("NO_AVAILABLE_ACCOUNT"), seqInfo.firstSvgText.slice(0, 120));
  check("stateDiagram-v2 renders real SVG with state names", seqInfo.stateSvgText.includes("Pending") && seqInfo.stateSvgText.includes("Success"));
  check("figure captions label 时序图 and 状态机图, raw source kept in details", seqInfo.titles[0] === "时序图" && seqInfo.titles[1] === "状态机图" && seqInfo.sourceDetails === 1);

  check("invalid mermaid falls back to visible source + error banner without page errors or body bomb",
    await page.evaluate(() => {
      const errFig = [...document.querySelectorAll(".mermaid-fig")][2];
      return errFig.classList.contains("mm-err") &&
        errFig.querySelector(".mermaid-errmsg") !== null &&
        errFig.querySelector(".mermaid-canvas pre.mermaid-fallback").textContent.includes("thisIsNotAValidDiagramType") &&
        errFig.querySelector(".mermaid-canvas svg") === null;
    }));

  check("callstack call tree renders chip tree with changed/new badges",
    await page.evaluate(() => document.querySelectorAll("#doc-content .callstack .cs-node").length === 3 &&
      document.querySelectorAll("#doc-content .callstack .cs-badge.new").length === 1));

  // Fullscreen zoom toggle + Esc priority.
  await page.locator(".mermaid-fig .mermaid-zoom").first().click();
  check("放大 opens fullscreen overlay", await page.evaluate(() => document.querySelectorAll(".mermaid-fig.mm-full").length === 1 && document.querySelector(".mermaid-zoom").textContent === "还原"));
  await page.keyboard.press("Escape");
  check("Escape closes zoom without leaving document view", await page.evaluate(() => !document.querySelector(".mermaid-fig.mm-full") && !document.getElementById("doc-view").hidden));

  // Theme switch re-renders SVGs with matching palette (not just dataset flags).
  const actorAndTextFill = () => page.evaluate(() => {
    const svg = document.querySelector(".mermaid-fig .mermaid-canvas svg");
    return {
      actor: getComputedStyle(svg.querySelector("rect.actor")).fill,
      text: getComputedStyle(svg.querySelector(".messageText")).fill,
    };
  });
  for (let i = 0; i < 3 && (await page.evaluate(() => document.documentElement.dataset.theme)) !== "light"; i++) {
    await page.click("#theme-toggle");
    await page.waitForTimeout(120);
  }
  await page.waitForFunction(() => document.documentElement.dataset.theme === "light" && [...document.querySelectorAll(".mermaid-fig:not(.mm-err)")].every((f) => f.dataset.mmTheme === "light"), null, { timeout: 20000 });
  await page.waitForTimeout(150);
  const lightColors = await actorAndTextFill();
  check("light theme uses light actor fill (#efebe3) and dark message text (#1f1c18)",
    lightColors.actor === "rgb(239, 235, 227)" && lightColors.text === "rgb(31, 28, 24)", JSON.stringify(lightColors));

  for (let i = 0; i < 3 && (await page.evaluate(() => document.documentElement.dataset.theme)) !== "dark"; i++) {
    await page.click("#theme-toggle");
    await page.waitForTimeout(120);
  }
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark" && [...document.querySelectorAll(".mermaid-fig:not(.mm-err)")].every((f) => f.dataset.mmTheme === "dark"), null, { timeout: 20000 });
  await page.waitForTimeout(150);
  const darkColors = await actorAndTextFill();
  check("dark theme re-renders with dark actor fill (#2a241d) and light text (#ece7dd)",
    darkColors.actor === "rgb(42, 36, 29)" && darkColors.text === "rgb(236, 231, 221)", JSON.stringify(darkColors));

  // In-place reload picks up a diagram edit and renders the new SVG.
  writeFileSync(docFile, DOC.replace("NO_AVAILABLE_ACCOUNT", "POOL_EXHAUSTED_RETRY") + "\n补充一行说明重试策略。\n");
  await page.evaluate(() => { document.getElementById("more-menu").open = true; });
  await page.click("#refresh-doc");
  await page.waitForFunction(() => [...document.querySelectorAll(".mermaid-canvas svg")].some((s) => s.textContent.includes("POOL_EXHAUSTED_RETRY")), null, { timeout: 20000 });
  check("in-place document refresh renders updated sequence SVG", true);

  check("zero external network requests (fully offline Mermaid + page)", externalRequests.length === 0, externalRequests.join(", "));
  check("no uncaught page errors", pageErrors.length === 0, pageErrors.join("\n"));
} finally {
  await browser.close();
  await stop();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exit(1);
