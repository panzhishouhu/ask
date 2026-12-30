// End-to-end check of the post-finish document review view in the unified page.html shell:/n// view tab, block markdown rendering, text-selection annotations,
// editing, the doc-comments submit payload (quote/section/offsets), event
// persistence/replay, annotations surviving reload, the "document updated"
// bar, and the narrow layout. Needs Playwright with Chromium:
//   PLAYWRIGHT_PKG=/path/to/node_modules/playwright/index.mjs node test/doc-review.e2e.mjs
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = await import(process.env.PLAYWRIGHT_PKG || "@playwright/test");
const here = dirname(fileURLToPath(import.meta.url));
const SERVER = join(here, "..", "server.mjs");
const home = mkdtempSync(join(tmpdir(), "ask-doc-home-"));
const project = mkdtempSync(join(tmpdir(), "ask-doc-proj-"));
const env = { ...process.env, ASK_HOME: home };
const docRel = "docs/design.md";
const docFile = join(project, "docs", "design.md");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DOC_V1 = `# 会话记录与文档评审设计

这是给人看的开发设计文档。**提交批注**后，AI 会按位置修改文档。

## 1. 背景

用户在完成访谈后需要复查生成的设计文档。

## 2. 数据模型

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | string | 批注编号 |
| quote | string | 被选中的原文 |

## 3. 交互流程

E2E 批注锚点文本。

- 选中文字后出现“添加批注”
  - 保存到浏览器本地
- 点击提交后发送给 AI

\`\`\`js
const action = { type: "doc-comments" };
\`\`\`
` + "\n## 5. 附录\n\n" + Array.from({ length: 16 }, (_, i) => `第 ${i + 1} 段补充说明：用于验证长文档中的滚动与批注定位。`).join("\n\n") + "\n";

mkdirSync(join(project, "docs"), { recursive: true });
writeFileSync(docFile, DOC_V1);

const { session } = JSON.parse(execFileSync(process.execPath, [SERVER, "new", "--topic", "文档评审 E2E", "--doc", docRel], { encoding: "utf8", env, cwd: project }));
const stateFile = join(session, "state.json");
const state = JSON.parse(readFileSync(stateFile, "utf8"));
state.finished = { doc: docRel, at: new Date().toISOString() };
state.agent = { status: "waiting", since: new Date().toISOString(), handled: 0 };
writeFileSync(stateFile, JSON.stringify(state, null, 2));

function startServe() {
  const child = spawn(process.execPath, [SERVER, "serve", "--session", session], { env, stdio: ["ignore", "pipe", "inherit"] });
  let buf = ""; const lines = []; const waiters = [];
  child.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { lines.push(buf.slice(0, i)); buf = buf.slice(i + 1); waiters.splice(0).forEach((w) => w()); } });
  const nth = (n) => new Promise((res) => { const c = () => (lines.length >= n ? res(lines[n - 1]) : waiters.push(c)); c(); });
  const stop = () => new Promise((res) => { if (child.exitCode !== null || child.signalCode !== null) return res(); child.on("exit", res); child.kill(); });
  return { child, lines, nth, stop };
}
const srv = startServe();
const base = JSON.parse(await srv.nth(1)).url;

const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok }); if (!ok) console.log("FAIL", name, extra); };
const evidence = process.env.ASK_EVIDENCE_DIR;
if (evidence) mkdirSync(evidence, { recursive: true });
const shotPath = (name) => join(evidence || tmpdir(), name);

const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));
process.on("uncaughtException", async (err) => { console.error(err); try { await browser.close(); } catch {} try { await srv.stop(); } catch {} process.exit(1); });
// Single shell: the document is rendered in this same page (no document iframe).
const getDocFrame = async () => page;
await page.goto(base, { waitUntil: "domcontentloaded" });
await page.waitForSelector("#landing-open-doc", { timeout: 30000 });
check("main page overview shows design-doc entry points", await page.isVisible("#doc-open") && await page.isVisible("#landing-open-doc"));
check("finished overview replaces banner and aside", await page.evaluate(() => document.body.classList.contains("finish-landing")) && !(await page.isVisible("#banner")));
await page.screenshot({ path: shotPath("ask-main-doc-button.png") });

await page.click("#landing-open-doc");
await page.waitForSelector("#doc-view:not([hidden])");
let dpage = await getDocFrame();
check("no new browser tab opens", context.pages().length === 1, String(context.pages().length));
check("doc view opens in the same single shell without a doc iframe, URL carries #doc", dpage === page && !page.frames().some((f) => f.url() && new URL(f.url()).pathname === "/doc") && await page.evaluate(() => !document.getElementById("doc-frame") && location.hash === "#doc" && document.body.classList.contains("doc-open")), page.url());
await dpage.waitForSelector("#doc-content h1");
check("desktop TOC toggle button hidden", await dpage.evaluate(() => getComputedStyle(document.getElementById("toc-toggle")).display === "none"));
check("single right-panel scroll container", await dpage.evaluate(() => document.getElementById("ask-box")?.parentElement?.id === "ann-scroll" || document.getElementById("ann-list").parentElement.id === "ann-scroll"));
check("h1 rendered", (await dpage.textContent("#doc-content h1")).includes("会话记录与文档评审设计"));
check("h2 rendered", await dpage.isVisible("#doc-content h2:has-text('2. 数据模型')"));
check("table rendered", (await dpage.locator("#doc-content table tr").count()) >= 3);
check("fenced code rendered", await dpage.isVisible("#doc-content pre code"));
check("nested list rendered", (await dpage.locator("#doc-content li li").count()) >= 1);
check("no template placeholders left", !(await dpage.content()).includes("__DOC_"));

// Real mouse drag over the anchor paragraph, like a user selecting text.
const para = dpage.locator("#doc-content p", { hasText: "E2E 批注锚点文本" }).first();
const box = await para.boundingBox();
await page.mouse.move(box.x + 2, box.y + box.height / 2);
await page.mouse.down();
await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 10 });
await page.mouse.up();
await dpage.waitForSelector("#sel-toolbar:not([hidden])", { timeout: 5000 });
check("selection shows the floating add-annotation button", await dpage.isVisible("#sel-btn"));
await dpage.click("#sel-btn");
await dpage.waitForSelector("#composer:not([hidden])");
const quoteText = (await dpage.textContent("#composer-quote")).trim();
check("composer shows the selected quote", quoteText.includes("E2E 批注锚点文本"), quoteText);
check("composer shows the section", (await dpage.textContent("#composer-meta")).includes("3. 交互流程"));
await dpage.fill("#ann-text", "请把这句话改成更明确的描述，并补充失败分支。");
await dpage.click("#ann-save");
await dpage.waitForSelector("#ann-list .ann-card");
check("annotation card added", (await dpage.textContent("#ann-list")).includes("补充失败分支"));
check("submit button shows the draft count", (await dpage.textContent("#submit-anns")).includes("1 条"));
check("annotation is highlighted", await dpage.evaluate(() => !!(window.CSS && CSS.highlights && CSS.highlights.has("ann") && CSS.highlights.get("ann").size > 0)));

// A second annotation proves the numbering and click-to-center pairing.
const para2 = dpage.locator("#doc-content p", { hasText: "用户在完成访谈后需要复查" }).first();
const box2 = await para2.boundingBox();
await page.mouse.move(box2.x + 2, box2.y + box2.height / 2);
await page.mouse.down();
await page.mouse.move(box2.x + box2.width - 2, box2.y + box2.height / 2, { steps: 10 });
await page.mouse.up();
await dpage.waitForSelector("#sel-toolbar:not([hidden])", { timeout: 5000 });
await dpage.click("#sel-btn");
await dpage.waitForSelector("#composer:not([hidden])");
await dpage.fill("#ann-text", "请补充相关链接。");
await dpage.click("#ann-save");
await dpage.waitForFunction(() => document.querySelectorAll("#ann-list .ann-card").length === 2);
check("second annotation added", (await dpage.textContent("#ann-list")).includes("补充相关链接"));
check("submit button counts both drafts", (await dpage.textContent("#submit-anns")).includes("2 条"));
check("confirm hidden and disabled while drafts exist", await dpage.isDisabled("#approve-doc") && await dpage.isHidden("#approve-doc") && (await dpage.textContent("#review-hint")).includes("草稿批注"));
await dpage.waitForFunction(() => document.querySelectorAll(".doc-ann-num").length === 2, null, { timeout: 4000 });
check("document badges match the sidebar numbers", JSON.stringify(await dpage.$$eval(".doc-ann-num", (els) => els.map((e) => e.textContent))) === '["1","2"]');
check("sidebar cards show matching numbers", JSON.stringify(await dpage.$$eval("#ann-list .ann-num", (els) => els.map((e) => e.textContent))) === '["1","2"]');
check("no connector line layer is rendered", (await dpage.locator("#ann-lines").count()) === 0);

// Left-hand table of contents: one entry per heading, click jumps inside the doc.
const tocCount = await dpage.locator("#toc-list .toc-link").count();
const headingCount = await dpage.locator("#doc-content h1,#doc-content h2,#doc-content h3,#doc-content h4").count();
check("TOC lists every heading", tocCount > 0 && tocCount === headingCount, `${tocCount}/${headingCount}`);
const beforeScroll = await dpage.evaluate(() => document.getElementById("doc-scroll").scrollTop);
await dpage.click("#toc-list .toc-link:last-child");
await dpage.waitForFunction((y) => document.getElementById("doc-scroll").scrollTop > y, beforeScroll);
check("TOC click scrolls to the heading", true);

// Edit before submitting.
await dpage.click('#ann-list [data-act="edit"]');
await dpage.waitForSelector("textarea[data-edit]");
await dpage.fill("textarea[data-edit]", "请改成：点击后立即提交给 AI，并说明失败重试。");
await dpage.click('#ann-list [data-act="save-edit"]');
check("annotation can be edited", (await dpage.textContent("#ann-list")).includes("立即提交给 AI"));
await page.screenshot({ path: shotPath("ask-doc-review.png"), fullPage: true });

// Submit and inspect the exact payload the AI receives.
const reqP = page.waitForRequest((r) => r.url().endsWith("/send") && r.method() === "POST");
const resP = page.waitForResponse((r) => r.url().endsWith("/send") && r.request().method() === "POST");
await dpage.click("#submit-anns");
const req = await reqP;
const resp = await resP;
const payload = req.postDataJSON();
check("submit accepted", resp.status() === 200);
check("action type is doc-comments", payload.actions[0].type === "doc-comments");
check("payload names the doc", payload.actions[0].doc === docRel, payload.actions[0].doc);
const c0 = payload.actions[0].comments[0];
const c1 = payload.actions[0].comments[1];
check("payload carries both annotations", payload.actions[0].comments.length === 2);
check("second annotation travels too", c1 && c1.comment.includes("补充相关链接"));
check("payload keeps the comment", c0.comment.includes("立即提交给 AI"));
check("payload keeps the quote", c0.quote.includes("E2E 批注锚点文本"), c0.quote);
check("payload keeps the section", c0.section === "3. 交互流程", c0.section);
check("payload carries character offsets", Number.isFinite(c0.start) && Number.isFinite(c0.end) && c0.end > c0.start);
check("payload carries surrounding context", typeof c0.prefix === "string" && typeof c0.suffix === "string");
await dpage.waitForFunction(() => document.querySelectorAll("#ann-list .ann-card .badge.submitted").length === 2);
check("both cards flip to submitted", true);

const evLine = JSON.parse(await srv.nth(2));
check("server prints the doc-comments event", evLine.type === "send" && evLine.actions[0].type === "doc-comments");
const fileLines = readFileSync(join(session, "events.jsonl"), "utf8").trim().split("\n");
const lastEv = JSON.parse(fileLines[fileLines.length - 1]);
check("event is persisted", lastEv.actions[0].comments[0].comment.includes("立即提交"));
check("both annotations are persisted", lastEv.actions[0].comments.length === 2);
const pending = execFileSync(process.execPath, [SERVER, "pending", "--session", session], { encoding: "utf8", env }).trim().split("\n").filter(Boolean);
check("pending replays the doc-comments send", pending.length === 1 && JSON.parse(pending[0]).actions[0].type === "doc-comments");
check("submitted cards have no edit/delete buttons", (await dpage.locator('#ann-list [data-act="edit"]').count()) === 0);
check("confirm is locked after submitting annotations, reason in hint", await dpage.isDisabled("#approve-doc") && (await dpage.textContent("#review-hint")).includes("等待文档更新"));
check("submitting annotations sends no development action", srv.lines.length === 2, String(srv.lines.length));
await page.screenshot({ path: shotPath("ask-doc-awaiting-review.png") });

// Annotations live in localStorage, so a reload keeps them and re-anchors.
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForSelector("#doc-view:not([hidden])");
dpage = await getDocFrame();
await dpage.waitForSelector("#ann-list .ann-card");
await dpage.waitForFunction(() => document.querySelectorAll("#ann-list .ann-card").length === 2);
check("annotations persist after reload", (await dpage.textContent("#ann-list")).includes("立即提交给 AI"));
check("numbers persist after reload", JSON.stringify(await dpage.$$eval("#ann-list .ann-num", (els) => els.map((e) => e.textContent))) === '["1","2"]');
check("highlight re-anchors after reload", await dpage.evaluate(() => CSS.highlights.has("ann") && CSS.highlights.get("ann").size >= 2));
await dpage.waitForFunction(() => document.querySelectorAll(".doc-ann-num").length === 2, null, { timeout: 4000 });

// Clicking a card number scrolls the document so that passage sits 20% down from the top.
await dpage.evaluate(() => document.getElementById("doc-scroll").scrollTo(0, 0));
await dpage.waitForTimeout(120);
const numberId = await dpage.getAttribute("#ann-list .ann-num", "data-id");
await dpage.click("#ann-list .ann-num");
let centerInfo = {};
try {
  await dpage.waitForFunction((id) => {
    const view = document.getElementById("doc-scroll");
    const badge = document.querySelector('.doc-ann-num[data-id="' + id + '"]');
    if (!badge) return false;
    const vr = view.getBoundingClientRect(), br = badge.getBoundingClientRect();
    return view.scrollTop > 0 && Math.abs((br.top + br.height / 2) - (vr.top + view.clientHeight * 0.2)) < 30;
  }, numberId, { timeout: 4000 });
  centerInfo = await dpage.evaluate((id) => {
    const view = document.getElementById("doc-scroll");
    const badge = document.querySelector('.doc-ann-num[data-id="' + id + '"]');
    const vr = view.getBoundingClientRect(), br = badge.getBoundingClientRect();
    return { scrollTop: Math.round(view.scrollTop), offset: Math.round((br.top + br.height / 2) - (vr.top + view.clientHeight * 0.2)) };
  }, numberId);
  check("clicking a card number puts the passage at 20% from the top", true, JSON.stringify(centerInfo));
} catch (e) {
  check("clicking a card number puts the passage at 20% from the top", false, JSON.stringify(centerInfo) + " " + String(e));
}

// Badges are recomputed as the document scrolls.
const badgeTopBefore = await dpage.$$eval(".doc-ann-num", (els) => els.map((e) => parseFloat(e.style.top)));
await dpage.evaluate(() => document.getElementById("doc-scroll").scrollBy(0, 120));
await dpage.waitForTimeout(150);
const badgeTopAfter = await dpage.$$eval(".doc-ann-num", (els) => els.map((e) => parseFloat(e.style.top)));
check("badges follow document scrolling", badgeTopAfter.some((t, i) => badgeTopBefore[i] !== undefined && Math.abs(t - badgeTopBefore[i]) > 40), JSON.stringify({ badgeTopBefore, badgeTopAfter }));

// A doc edit on disk is noticed without restarting serve. Simulate the agent
// applying the comment: locate the quote in the source, replace it, save.
// Open a composer with unsaved text first: update must then offer the manual bar,
// and loading in place must preserve both the input text and scroll position.
const paraDirty = dpage.locator("#doc-content p", { hasText: "E2E 批注锚点文本" }).first();
const boxDirty = await paraDirty.boundingBox();
await page.mouse.move(boxDirty.x + 2, boxDirty.y + boxDirty.height / 2);
await page.mouse.down();
await page.mouse.move(boxDirty.x + boxDirty.width - 2, boxDirty.y + boxDirty.height / 2, { steps: 10 });
await page.mouse.up();
await dpage.waitForSelector("#sel-toolbar:not([hidden])", { timeout: 8000 });
await dpage.click("#sel-btn");
await dpage.waitForSelector("#composer:not([hidden])");
await dpage.fill("#ann-text", "正在输入但未保存的批注草稿");
await sleep(50);
const source = readFileSync(docFile, "utf8");
check("anchor quote is locatable in the markdown source", source.includes(c0.quote), c0.quote);
const revised = source.replace(c0.quote, "点击后立即提交给 AI，失败时自动重试。");
check("the annotation can be applied to the source", revised !== source);
writeFileSync(docFile, revised + "\n## 6. 新增章节\n\n文档更新检测。\n");
await dpage.waitForSelector("#doc-updated.show", { timeout: 15000 });
check("update bar appears when composer has unsaved input", true);
await dpage.click("#reload-doc");
await dpage.waitForSelector("#doc-content h2:has-text('6. 新增章节')");
check("reload shows the agent's edit", await dpage.isVisible("#doc-content p:has-text('点击后立即提交给 AI')"));
check("annotations survive the doc update", (await dpage.textContent("#ann-list")).includes("立即提交"));
check("in-place reload preserves unsaved composer text", (await dpage.inputValue("#ann-text")) === "正在输入但未保存的批注草稿");
await dpage.click("#ann-cancel");

// Also verify clean auto-reload when no input is open: change file again with composer closed.
writeFileSync(docFile, readFileSync(docFile, "utf8") + "\n自动加载标记段落。\n");
await dpage.waitForSelector("#doc-content p:has-text('自动加载标记段落。')", { timeout: 15000 });
check("clean document change auto-reloads in place without manual bar", await dpage.isHidden("#doc-updated") || !(await dpage.evaluate(() => document.getElementById("doc-updated").classList.contains("show"))));

// The revised document is loaded now: confirmation unlocks and sends start-development.
await dpage.waitForFunction(() => !document.querySelector("#approve-doc").disabled, null, { timeout: 4000 });
check("confirm unlocks after the revised document is loaded", await dpage.isEnabled("#approve-doc"));
const appReqP = page.waitForRequest((r) => r.url().endsWith("/send") && r.method() === "POST" && (r.postData() || "").includes("start-development"));
const appResP = page.waitForResponse((r) => r.url().endsWith("/send") && r.request().method() === "POST");
await dpage.click("#approve-doc");
check("approve opens confirmation modal first (no immediate send)", await dpage.isVisible("#approve-modal"));
await dpage.click("#approve-confirm");
const appReq = await appReqP;
const appRes = await appResP;
const appPayload = appReq.postDataJSON();
check("confirm sends a start-development action", appRes.status() === 200 && appPayload.actions[0].type === "start-development" && appPayload.actions[0].doc === docRel, JSON.stringify(appPayload));
await dpage.waitForFunction(() => document.querySelector("#approve-doc").disabled && document.querySelector("#approve-doc").textContent.includes("已提交"));
check("confirm locks after sending", true);
check("annotation submission is closed after confirmation", await dpage.isDisabled("#submit-anns"));
const appEv = JSON.parse(await srv.nth(3));
check("server prints the start-development event", appEv.actions[0].type === "start-development");
const fileLinesAfter = readFileSync(join(session, "events.jsonl"), "utf8").trim().split("\n");
check("start-development is persisted", JSON.parse(fileLinesAfter[fileLinesAfter.length - 1]).actions[0].type === "start-development");
await page.screenshot({ path: shotPath("ask-doc-approved.png") });

// Selecting text after confirmation no longer offers a new annotation.
const paraAfter = dpage.locator("#doc-content p", { hasText: "点击后立即提交给 AI" }).first();
const boxAfter = await paraAfter.boundingBox();
await page.mouse.move(boxAfter.x + 2, boxAfter.y + boxAfter.height / 2);
await page.mouse.down();
await page.mouse.move(boxAfter.x + boxAfter.width - 2, boxAfter.y + boxAfter.height / 2, { steps: 8 });
await page.mouse.up();
await dpage.waitForTimeout(200);
check("annotations cannot be added after confirmation", await dpage.isHidden("#sel-toolbar"));

// The back arrow returns to the interview in the same tab (no new page).
await page.click("#tab-questions");
await page.waitForFunction(() => document.getElementById("doc-view").hidden);
check("view tab returns to the interview in the same tab and shell", context.pages().length === 1 && await page.locator("iframe#doc-frame").count() === 0);
await page.click("#doc-open");
await page.waitForSelector("#doc-view:not([hidden])");
dpage = await getDocFrame();
await dpage.waitForSelector("#doc-content h1");

// Narrow layout: one column, no horizontal scrolling.
const narrow = await context.newPage();
await narrow.setViewportSize({ width: 820, height: 900 });
await narrow.goto(base + "doc", { waitUntil: "domcontentloaded" });
await narrow.waitForSelector("#doc-content h1");
const overflow = await narrow.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
check("narrow layout has no horizontal overflow", overflow <= 1, String(overflow));
check("annotation panel is still reachable on narrow screens", await narrow.isVisible("#ann-panel"));
check("anchor layer is hidden on narrow screens", await narrow.evaluate(() => getComputedStyle(document.getElementById("ann-overlay")).display === "none"));
await narrow.click("#toc-toggle");
check("narrow TOC drawer opens with backdrop", await narrow.isVisible("#toc-panel") && await narrow.isVisible("#toc-backdrop"));
await narrow.click("#toc-backdrop", { position: { x: 400, y: 400 } });
check("backdrop click closes the TOC drawer", await narrow.isHidden("#toc-panel"));
await narrow.screenshot({ path: shotPath("ask-doc-review-narrow.png"), fullPage: true });

const realErrors = pageErrors.filter((e) => !/favicon/i.test(e));
check("no uncaught page errors", realErrors.length === 0, realErrors.join("\n"));

// /ask review: a finished session is findable with --all, queued doc-comments are
// still in pending when the server is down, and serve can be restarted for review.
await srv.stop();
const sessionRows = execFileSync(process.execPath, [SERVER, "sessions", "--all"], { encoding: "utf8", env, cwd: project })
  .trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
check("review finds the finished session", sessionRows.some((r) => r.session === session && r.finished));
let urlWhenDown = "";
try { urlWhenDown = execFileSync(process.execPath, [SERVER, "url", "--session", session], { encoding: "utf8", env }).trim(); } catch { /* no server */ }
check("url reports no server after it stops", urlWhenDown === "", urlWhenDown);
const pendingAfterStop = execFileSync(process.execPath, [SERVER, "pending", "--session", session], { encoding: "utf8", env })
  .trim().split("\n").filter(Boolean);
const pendingTypesAfter = pendingAfterStop.map((l) => JSON.parse(l).actions[0].type);
check("pending keeps review and development actions", pendingAfterStop.length === 2 && pendingTypesAfter.includes("doc-comments") && pendingTypesAfter.includes("start-development"), pendingTypesAfter.join(","));
const srv2 = startServe();
const ready2 = JSON.parse(await srv2.nth(1));
const docRedir = await fetch(ready2.url + "doc", { redirect: "manual" });
check("serve restarts: /doc 302-redirects to /?view=doc and fragment still serves", docRedir.status === 302 && (docRedir.headers.get("location") || "").startsWith("/?view=doc") && (await fetch(ready2.url + "doc/fragment")).status === 200);
await srv2.stop();

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`doc review e2e: ${results.length - failed.length}/${results.length} checks passed${failed.length ? " — FAILED: " + failed.map((f) => f.name).join("; ") : ""}`);
process.exit(failed.length ? 1 : 0);
