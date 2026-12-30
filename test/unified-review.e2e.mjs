// End-to-end checks for the unified single-shell interview + document review workflow:
// view tabs without a document iframe, cross-view review-question queue, linked question
// jump and anchor-preserving return, explicit post-finish reopen keeping `finished` and
// syncing the document, Esc priority, and legacy localStorage / `t` token compatibility.
//   PLAYWRIGHT_PKG=file:///.../playwright/index.mjs node test/unified-review.e2e.mjs
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = await import(process.env.PLAYWRIGHT_PKG || "@playwright/test");
const here = dirname(fileURLToPath(import.meta.url));
const SERVER = join(here, "..", "server.mjs");
const home = mkdtempSync(join(tmpdir(), "ask-uni-home-"));
const project = mkdtempSync(join(tmpdir(), "ask-uni-proj-"));
const env = { ...process.env, ASK_HOME: home };
const docRel = "docs/design.md";
const docFile = join(project, "docs", "design.md");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DOC_V1 = `# 统一审阅测试文档

开头段落说明整体目标。

## 1. 背景

背景段落，描述访谈已经完成的上下文。

## 2. 权重策略

当前方案采用**固定权重作为默认策略**，所有场景统一处理。

## 3. 附录

` + Array.from({ length: 40 }, (_, i) => `补充段落 ${i + 1}：用于撑高文档以验证滚动锚点恢复能力。`).join("\n\n") + "\n";

mkdirSync(join(project, "docs"), { recursive: true });
writeFileSync(docFile, DOC_V1);

const { session } = JSON.parse(execFileSync(process.execPath, [SERVER, "new", "--topic", "统一审阅 E2E", "--doc", docRel], { encoding: "utf8", env, cwd: project }));
const stateFile = join(session, "state.json");

const baseState = () => {
  const st = JSON.parse(readFileSync(stateFile, "utf8"));
  st.project = project;
  st.doc = docRel;
  st.agent = { status: "waiting", since: new Date().toISOString(), handled: 0 };
  st.finished = { doc: docRel, at: new Date().toISOString() };
  st.questions = [
    { id: "q1", round: 1, deps: [], title: "存储方案", body: "选择本地存储。", options: [{ k: "A", text: "SQLite" }, { k: "B", text: "文件" }], rec: { option: "A", why: "简单" }, status: "answered", answer: { kind: "accept", option: "A" }, thread: [] },
    { id: "q2", round: 1, deps: [], title: "权重计算方式", body: "决定权重是动态计算还是固定。", options: [{ k: "A", text: "动态权重" }, { k: "B", text: "固定权重" }, { k: "C", text: "分场景混合" }], rec: { option: "A", why: "更贴合内容变化" }, status: "answered", answer: { kind: "option", option: "C" }, thread: [] },
  ];
  st.review = { questions: [
    { id: "rq1", commentId: "c0", section: "2. 权重策略", quote: "固定权重作为默认策略", comment: "这段权重描述可能和访谈冲突", rec: "动态权重", question: "最终权重策略按哪种口径写进文档？", options: ["动态权重", "固定权重"], status: "open", q: "q2" },
  ] };
  return st;
};
writeFileSync(stateFile, JSON.stringify(baseState(), null, 2));

const writeState = (st) => writeFileSync(stateFile, JSON.stringify(st, null, 2));
const readState = () => JSON.parse(readFileSync(stateFile, "utf8"));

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
const check = (name, ok, extra = "") => { results.push({ name, ok }); console.log(ok ? "ok" : "FAIL", name, ok ? "" : extra); };

const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const SESSION = session;
await context.addInitScript(({ sessionId }) => {
  try {
  if (window.self !== window.top) return;
  const key = "ask:doc-anns:" + sessionId;
  if (!localStorage.getItem(key)) {
    localStorage.setItem(key, JSON.stringify([{
      id: "c-pre", quote: "固定权重作为默认策略", prefix: "", suffix: "",
      section: "2. 权重策略", comment: "预先存在的本地批注草稿", status: "draft", createdAt: new Date().toISOString(),
    }]));
  }
  } catch {}
}, { sessionId: SESSION });

const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#landing-open-doc", { timeout: 30000 });
  await page.waitForFunction(() => document.getElementById("doc-open") && !document.getElementById("doc-open").hidden);

  check("single shell has tabs and no #doc-frame iframe", await page.evaluate(() =>
    !!document.getElementById("tab-questions") && !!document.getElementById("view-tabs") &&
    !document.getElementById("doc-frame") && document.querySelectorAll("iframe").length === 1));
  check("localStorage draft annotation from legacy key is loaded (count 1)", (await page.textContent("#ann-count")) === "1");
  check("doc tab badge counts open review ask + draft annotation (2)", (await page.textContent("#doc-tab-badge")) === "2");

  // One poll loop only: ~4.5s should issue 3-6 /state polls, not two timers' worth.
  let statePolls = 0;
  const countState = (r) => { try { if (new URL(r.url()).pathname === "/state") statePolls++; } catch {} };
  page.on("request", countState);
  await sleep(4600);
  page.off("request", countState);
  check("single unified poll loop drives state polling", statePolls >= 2 && statePolls <= 7, String(statePolls));

  // Open doc view.
  await page.click("#landing-open-doc");
  await page.waitForSelector("#doc-view:not([hidden])");
  check("doc view shows TOC left and review panel right, questions canvas hidden", await page.evaluate(() =>
    !document.getElementById("toc-panel").hidden && document.getElementById("questions-nav").hidden &&
    document.getElementById("questions-canvas").hidden && location.hash === "#doc"));
  await page.click('#ann-list [data-act="del"]');
  check("deleting pre-seeded draft annotation works", (await page.locator("#ann-list .ann-card").count()) === 0);
  check("approve disabled with open review question", await page.isDisabled("#approve-doc"));

  // Scroll doc, then jump to linked interview question from review card.
  await page.evaluate(() => { document.getElementById("doc-scroll").scrollTop = 380; });
  await sleep(100);
  const savedScroll = await page.evaluate(() => document.getElementById("doc-scroll").scrollTop);
  check("document can scroll in its own container", savedScroll > 100, String(savedScroll));

  await page.click('#ask-list .ask-link-btn[data-act="ask-go-q"][data-q="q2"]');
  await page.waitForSelector("#questions-canvas:not([hidden])");
  check("linked button jumps to Q2 inside the same shell", await page.locator("#questions-canvas .card h2").textContent() === "权重计算方式");
  check("cross-view pending review queue follows to interview view", await page.isVisible("#aside-pending") && (await page.locator("#pending-ask-list .ask-card").count()) === 1);
  check("return-to-doc links appear after linked jump", await page.isVisible("#back-to-doc") && await page.isVisible("#pending-back-doc"));

  // Answer a review question right from the non-doc pending zone.
  const ansP = page.waitForRequest((r) => r.url().endsWith("/send") && r.method() === "POST");
  const ansResP = page.waitForResponse((r) => r.url().endsWith("/send") && r.request().method() === "POST");
  await page.click('#pending-ask-list [data-act="ask-answer"][data-answer="动态权重"]');
  const [ansReq, ansRes] = await Promise.all([ansP, ansResP]);
  const ansSeq = (await ansRes.json()).seq;
  const ansBody = ansReq.postDataJSON();
  check("answering from pending zone posts doc-answer with review id", ansBody.actions[0].type === "doc-answer" && ansBody.actions[0].id === "rq1" && ansBody.actions[0].answer === "动态权重", JSON.stringify(ansBody));
  check("answered review card shows immediate pending feedback", (await page.textContent("#pending-ask-list")).includes("已回复"));

  // Simulate agent processing rq1 and adding a second open review question linked to q2.
  const st1 = readState();
  st1.agent = { status: "waiting", since: new Date().toISOString(), handled: ansSeq };
  st1.review.questions[0] = { ...st1.review.questions[0], status: "answered", answer: "动态权重" };
  st1.review.questions.push({
    id: "rq2", commentId: "c-next", section: "2. 权重策略", quote: "固定权重作为默认策略", comment: "是否重开 Q2 对齐口径", rec: "重开 Q2", question: "需要同步修改 Q2 的访谈答案吗？", options: ["去修改 Q2"], status: "open", q: "q2",
  });
  writeFileSync(docFile, readFileSync(docFile, "utf8").replace("固定权重作为默认策略", "按访谈口径同步权重") + "\n\n同步说明：已处理第一条追问。\n");
  writeState(st1);
  await page.waitForFunction(() => document.getElementById("pending-ask-list").textContent.includes("需要同步修改 Q2") && document.querySelectorAll("#pending-ask-list .ask-card").length === 1, null, { timeout: 15000 });
  check("agent resolving rq1 and posting rq2 updates pending zone", (await page.textContent("#pending-ask-list")).includes("需要同步修改 Q2"));

  // Q2 is a settled answered question after finish: read-only, with explicit reopen entry.
  check("finished keeps settled Q2 read-only with reopen link", await page.locator("#questions-canvas article.locked").count() === 1 && await page.locator("#free").count() === 0 && await page.isVisible("#reopen"));

  // Click reopen -> staged -> send.
  await page.click("#reopen");
  check("reopen is staged and unified Send button becomes visible and enabled", await page.isVisible("#send") && await page.isEnabled("#send") && (await page.textContent("#staged-list")).includes("重开"));
  const roP = page.waitForRequest((r) => r.url().endsWith("/send") && r.method() === "POST");
  const roResP = page.waitForResponse((r) => r.url().endsWith("/send") && r.request().method() === "POST");
  await page.click("#send");
  const [roReq, roRes] = await Promise.all([roP, roResP]);
  check("reopen send carries { q, type: reopen }", JSON.stringify(roReq.postDataJSON().actions[0]) === JSON.stringify({ q: "q2", type: "reopen" }), JSON.stringify(roReq.postDataJSON()));

  // Agent patches status: reopened and deletes answer, keeping finished.
  const seqAfterRo = (await roRes.json()).seq;
  const st2 = readState();
  st2.agent = { status: "waiting", since: new Date().toISOString(), handled: seqAfterRo };
  st2.questions = st2.questions.map((q) => q.id === "q2" ? { ...q, status: "reopened", answer: undefined } : q);
  // Explicitly strip answer key.
  st2.questions = st2.questions.map((q) => { if (q.id === "q2") delete q.answer; return q; });
  writeState(st2);
  await page.waitForSelector("#free", { timeout: 15000 });
  check("reopened question unlocks editor while other finished questions stay locked", await page.isEnabled("#free") && (await page.locator("#questions-canvas article.locked").count()) === 0);

  // Confirm stays disabled for reopened questions (check in doc view, then browser Back).
  await page.click("#doc-open");
  await page.waitForSelector("#doc-view:not([hidden])");
  check("approve disabled while an interview question is reopened, hint explains why", await page.isDisabled("#approve-doc") && (await page.textContent("#review-hint")).includes("重新打开"));
  await page.goBack();
  await page.waitForSelector("#questions-canvas:not([hidden])");
  check("browser Back returns to the reopened question editor", await page.isVisible("#free"));

  // Answer reopened Q2: choose option A and send.
  await page.click('#questions-canvas .opt[data-opt="A"]');
  const reAnsP = page.waitForRequest((r) => r.url().endsWith("/send") && r.method() === "POST");
  const reAnsResP = page.waitForResponse((r) => r.url().endsWith("/send") && r.request().method() === "POST");
  await page.click("#send");
  const [reAnsReq, reAnsRes] = await Promise.all([reAnsP, reAnsResP]);
  check("answering reopened question sends an answer action", reAnsReq.postDataJSON().actions.some((a) => a.q === "q2" && a.type === "answer"), JSON.stringify(reAnsReq.postDataJSON()));

  const seqAfterAns = (await reAnsRes.json()).seq;
  const st3 = readState();
  st3.agent = { status: "waiting", since: new Date().toISOString(), handled: seqAfterAns };
  st3.questions = st3.questions.map((q) => q.id === "q2" ? { ...q, status: "answered", answer: { kind: "option", option: "A" } } : q);
  writeFileSync(docFile, readFileSync(docFile, "utf8") + "\n\n动态权重方案已同步到本节。\n");
  writeState(st3);
  await page.waitForSelector("#questions-canvas article.locked", { timeout: 15000 });
  check("after re-answer the question locks again (finished preserved)", await page.locator("#free").count() === 0);

  // Return to doc via anchor link: scroll position preserved and new doc version auto-reloaded.
  await page.click("#back-to-doc");
  await page.waitForSelector("#doc-view:not([hidden])");
  await page.waitForFunction(() => document.getElementById("doc-content").textContent.includes("动态权重方案已同步到本节"), null, { timeout: 15000 });
  const restoredScroll = await page.evaluate(() => document.getElementById("doc-scroll").scrollTop);
  check("back-to-doc restores remembered document scroll position", Math.abs(restoredScroll - savedScroll) < 60, `${restoredScroll} vs ${savedScroll}`);

  // Esc priority: with composer open Esc closes composer only; next Esc leaves doc view.

  // Simulate rq2 answered by agent so open asks clear, then open approve modal and close via Esc.
  const st4 = readState();
  st4.review.questions = st4.review.questions.map((q) => q.status === "open" ? { ...q, status: "answered", answer: "已同步" } : q);
  writeState(st4);
  await page.waitForFunction(() => { const b = document.querySelector("#approve-doc"); return b && !b.hidden && !b.disabled; }, null, { timeout: 15000 });
  await page.click("#approve-doc");
  check("approve modal opens", await page.isVisible("#approve-modal"));
  await page.keyboard.press("Escape");
  check("Esc closes approve modal first and stays in doc view", await page.isHidden("#approve-modal") && await page.evaluate(() => !document.getElementById("doc-view").hidden));

  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.getElementById("doc-view").hidden, null, { timeout: 5000 });
  check("second Esc (with no overlay) switches back to interview view", await page.evaluate(() => document.getElementById("doc-view").hidden));

  // Token preservation in view URLs when a `t` query parameter is present.
  await page.goto(base.replace(/\/$/, "") + "/?t=tok123&view=doc", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#doc-view:not([hidden])", { timeout: 30000 });
  await page.click("#tab-questions");
  await page.click("#doc-open");
  check("switching views preserves ?t= token in URL", new URL(page.url()).searchParams.get("t") === "tok123", page.url());

  check("no uncaught page errors", pageErrors.length === 0, pageErrors.join("\n"));
} finally {
  await browser.close();
  await srv.stop();
}

const failed = results.filter((r) => !r.ok);
console.log(`unified review e2e: ${results.length - failed.length}/${results.length} checks passed${failed.length ? " — FAILED: " + failed.map((f) => f.name).join("; ") : ""}`);
process.exit(failed.length ? 1 : 0);
