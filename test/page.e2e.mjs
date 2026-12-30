// End-to-end check of page.html against a real `serve`. Needs Playwright with Chromium:
//   PLAYWRIGHT_PKG=/path/to/node_modules/@playwright/test/index.mjs node test/page.e2e.mjs
// or, with @playwright/test installed next to this repo, just `node test/page.e2e.mjs`.
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const { chromium } = await import(process.env.PLAYWRIGHT_PKG || "@playwright/test");
const here = dirname(fileURLToPath(import.meta.url));
const SERVER = join(here, "..", "server.mjs");
const home = mkdtempSync(join(tmpdir(), "grill-e2e-home-"));
const env = { ...process.env, ASK_HOME: home };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const launchBrowser = (extra = {}) => chromium.launch({ ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}), ...extra });

const { session } = JSON.parse(execFileSync(process.execPath, [SERVER, "new", "--topic", "E2E topic", "--doc", "docs/e2e-design.md"], { encoding: "utf8", env, cwd: mkdtempSync(join(tmpdir(), "grill-e2e-proj-")) }));
const stateFile = join(session, "state.json");
const base = JSON.parse(readFileSync(stateFile, "utf8"));
const now = new Date().toISOString();
const fixture = () => ({
  ...base,
  agent: { status: "waiting", since: now, handled: 0 },
  terms: [{ term: "Send", def: "One press of Send to Agent.", avoid: ["submit", "reply"] }],
  questions: [
    { id: "q1", round: 1, deps: [], title: "Root question", body: "Answered earlier. Retries go through `retry_queue`; see [the guide](https://example.com/guide), not [the visual](/visual) or [elsewhere](//evil.example).", options: [{ k: "A", text: "First" }, { k: "B", text: "Second" }], rec: { option: "A", why: "Because." }, status: "answered", durable: true, updated: false, answer: { kind: "option", option: "B" }, thread: [{ who: "user", text: "Why not B?", at: now }, { who: "agent", text: "B is fine too.", at: now }] },
    { id: "q2", round: 2, deps: ["q1"], title: "Deferred one", body: "Parked.", options: [{ k: "A", text: "Yes" }], rec: { option: "A", why: "Sure." }, status: "deferred", durable: false, updated: false, thread: [] },
    { id: "q3", round: 3, deps: ["q1"], title: "Current open question", body: "Pick one.", options: [{ k: "A", text: "Alpha" }, { k: "B", text: "Beta" }, { k: "C", text: "Gamma" }], rec: { option: "B", why: "Beta balances both." }, status: "open", durable: false, updated: true, thread: [] },
    { id: "q4", round: 3, deps: ["q2"], title: "Free-text question", body: "No options here.", options: [], rec: { text: "Something short", why: "Keeps it simple." }, status: "open", durable: false, updated: false, thread: [] },
  ],
});
const writeState = (s) => writeFileSync(stateFile, JSON.stringify(s, null, 2));
writeState(fixture());

function startServe() {
  const child = spawn(process.execPath, [SERVER, "serve", "--session", session], { env, stdio: ["ignore", "pipe", "inherit"] });
  let buf = ""; const lines = []; const waiters = [];
  child.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { lines.push(buf.slice(0, i)); buf = buf.slice(i + 1); waiters.splice(0).forEach((w) => w()); } });
  const nth = (n) => new Promise((res) => { const c = () => (lines.length >= n ? res(lines[n - 1]) : waiters.push(c)); c(); });
  const stop = () => new Promise((res) => { if (child.exitCode !== null) return res(); child.on("exit", res); child.kill(); });
  return { child, lines, nth, stop };
}
let srv = startServe();
const ready = JSON.parse(await srv.nth(1));
const url = ready.url;

const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(30000);
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(String(e)));
const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok, extra }); if (!ok) console.log("FAIL", name, extra); };
const evidence = process.env.ASK_EVIDENCE_DIR;
if (evidence) mkdirSync(evidence, { recursive: true });
const capture = async (name) => { if (evidence) await page.screenshot({ path: join(evidence, name), fullPage: true }); };

// Next stdout send line after `count` lines were already logged — independent of absolute index.
async function nextSend(count) {
  for (let i = 0; i < 600 && srv.lines.length <= count; i++) await sleep(50);
  return JSON.parse(srv.lines[srv.lines.length - 1]);
}
const countLines = () => srv.lines.length;
const clickOpt = async (k) => page.locator(`.opt[data-opt="${k}"]`).click();
const goQ = async (q) => page.locator(`.item[data-q="${q}"]`).click();
const openVisMenu = async () => { const vm = page.locator("#vis-menu"); if ((await vm.getAttribute("open")) === null) await vm.locator("summary").click(); };

const contrast = (theme, fg, bg) => page.evaluate(([theme, fg, bg]) => {
  const root = document.documentElement, was = root.dataset.theme; root.dataset.theme = theme;
  const lum = ([sel, prop]) => {
    const x = document.createElement("canvas").getContext("2d"); x.fillStyle = getComputedStyle(document.querySelector(sel))[prop]; x.fillRect(0, 0, 1, 1);
    const [r, g, b] = [...x.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const a = lum(fg), b = lum(bg); root.dataset.theme = was;
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}, [theme, fg, bg]);
const readable = async (fg, bg, min) => { const r = [await contrast("light", fg, bg), await contrast("dark", fg, bg)]; return { ok: r.every((x) => x >= min), extra: `light ${r[0].toFixed(2)}:1, dark ${r[1].toFixed(2)}:1, need ${min}:1` }; };

let s, cr, sentSeq = {};
try {
  await page.goto(url);
  await page.locator(".item").first().waitFor();
  // Legacy fixture (no axes, levels, ratings).
  check("old session: no level pill, no rating chips, no sidebar level words, Levels button hidden", await page.locator(".imp").count() === 0
    && await page.locator(".chips").count() === 0 && await page.locator(".sword").count() === 0 && await page.locator("#levels-toggle").isHidden());
  check("old session: the sidebar keeps the question order", JSON.stringify(await page.locator("nav .item .id").allTextContents()) === '["Q1","Q2","Q3","Q4"]');
  check("legacy recommendation tag and reason render in Chinese", (await page.locator(".opt.rec .tag").textContent()) === "推荐" && (await page.locator(".why b").textContent()) === "为什么选 B？");
  check("terms button visible when terms exist", await page.locator("#terms-toggle").isVisible());
  await capture("levels-legacy.png");
  await goQ("q1");
  check("durable stays out of the card", !(await page.locator(".crumb").textContent()).includes("durable"));
  await goQ("q3");

  if (!process.argv.includes("--importance-only")) {
    check("default selection = first open question in the current round", (await page.locator(".item.selected .id").textContent()) === "Q3");
    check("updated marker on q3", await page.locator(".item.updated .id", { hasText: "Q3" }).count() === 1);
    check("crumb shows recommendation updated in Chinese", (await page.locator(".crumb .upd").textContent()) === "推荐已更新");
    check("send disabled with nothing staged or typed", await page.locator("#send").isDisabled());
    check("no separate Accept button", await page.locator("#accept").count() === 0);
    check("explore button sits next to the title in Chinese", await page.locator(".title-row #explore").count() === 1 && (await page.locator("#explore").textContent()) === "深入分析");
    check("system fonts only", (await page.content()).includes("fonts.googleapis") === false);
    const geo = await page.evaluate(() => { const r = (sel) => document.querySelector(sel).getBoundingClientRect(); return { main: r("main"), footer: r("footer"), h: innerHeight }; });
    check("layout fills the viewport", Math.abs(geo.footer.bottom - geo.h) < 2 && Math.abs(geo.main.bottom - geo.footer.top) < 2 && geo.main.height > 600, JSON.stringify(geo));
    check("no intent line when session has none", await page.locator("#intent.show").count() === 0);
    check("tab title is topic-only without intent", (await page.title()) === "ask · E2E topic");
    const withIntent = fixture(); withIntent.intent = "Decide how sessions remember a user across tabs"; writeState(withIntent);
    await page.waitForFunction(() => document.getElementById("intent").classList.contains("show"));
    check("tab title carries the intent", (await page.title()) === "ask · E2E topic — Decide how sessions remember a user across tabs");
    writeState(fixture());
    await page.waitForFunction(() => !document.getElementById("intent").classList.contains("show"));
    check("clearing intent hides the line again", await page.locator("#intent.show").count() === 0);
    const long = fixture();
    long.intent = "Decide whether guests check out without an account. If not, settle where the account gets created. Returns and support need an account either way, so the follow-up settles ownership and the retry path stays idempotent across both flows.";
    writeState(long);
    await page.waitForFunction(() => document.getElementById("intent").classList.contains("clamped"));
    await page.locator("#intent.show").click();
    await page.waitForFunction(() => document.getElementById("intent").classList.contains("open"));
    check("click expands and collapses the full intent", (await page.locator("#intent.show.open").textContent()) === long.intent);
    await page.locator("#intent.show").click();
    await page.waitForFunction(() => !document.getElementById("intent").classList.contains("open"));
    writeState(fixture());
    await page.waitForFunction(() => !document.getElementById("intent").classList.contains("show"));

    await page.locator("#terms-toggle").click();
    check("terms panel shows term and Chinese avoid label", (await page.locator("#terms").textContent()).includes("避免：submit, reply"));
    await page.locator("h1").click();

    // Theme cycle: system -> light -> dark -> system.
    const mode = () => page.locator("#theme-toggle").getAttribute("data-mode");
    const isDark = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor.match(/\d+/g).slice(0, 3).reduce((n, v) => n + Number(v), 0) < 384);
    const cycle = async () => { const r = page.waitForResponse((x) => x.url().endsWith("/theme") && x.request().method() === "POST"); await page.locator("#theme-toggle").click(); return (await r).status(); };
    await page.emulateMedia({ colorScheme: "dark" });
    check("theme: system follows a dark OS", (await mode()) === "system" && await isDark());
    await page.emulateMedia({ colorScheme: "light" });
    check("theme: system follows a light OS", !(await isDark()));
    await page.emulateMedia({ colorScheme: "dark" });
    check("theme: first click forces light", (await cycle()) === 200 && (await mode()) === "light" && !(await isDark()));
    await page.emulateMedia({ colorScheme: "light" });
    check("theme: second click forces dark", (await cycle()) === 200 && (await mode()) === "dark" && await isDark());
    await page.reload();
    await page.locator(".item").first().waitFor();
    check("theme: dark survives reload and lang is zh-CN", (await mode()) === "dark" && await isDark() && (await (await fetch(url)).text()).includes('<html lang="zh-CN" data-theme="dark">'));
    check("theme: third click returns to system", (await cycle()) === 200 && (await mode()) === "system" && !(await isDark()));
    await goQ("q1");
    cr = await readable([".opt.chosen .check path", "stroke"], [".opt.chosen .check circle", "fill"], 3);
    check("theme: tick contrast", cr.ok, cr.extra);
    cr = await readable([".card .body code", "color"], [".card .body code", "backgroundColor"], 4.5);
    check("markdown: code spans readable", await page.locator(".card .body code").count() === 1 && cr.ok, cr.extra);
    const mdLinks = await page.locator(".card .body a").evaluateAll((as) => as.map((a) => [a.getAttribute("href"), a.target, a.rel]));
    check("markdown: only absolute https links render", JSON.stringify(mdLinks) === JSON.stringify([["https://example.com/guide", "_blank", "noopener noreferrer"]]), JSON.stringify(mdLinks));
    await goQ("q3");

    // Explicit input-then-submit: text never joins Send until its submit button is clicked.
    await clickOpt("B"); // rec is B -> kind accept
    check("staging option B stages accept, dims other options", await page.locator(".card.picked").count() === 1 && await page.locator(".opt.staged[data-opt='B']").count() === 1);
    check("explicit submit buttons exist for free answer and thread", await page.locator("#submit-answer").count() === 1 && await page.locator("#submit-thread").count() === 1);
    await page.locator("#thread-in").fill("Would Alpha be simpler?");
    check("typed thread text alone does NOT count toward Send", (await page.locator("#send").textContent()) === "发送 (1)" && await page.locator("aside .msg.staged").count() === 0);
    await page.locator("#submit-thread").click();
    check("clicking 提交讨论 stages thread bubble and counts 2, clears textarea", (await page.locator("#send").textContent()) === "发送 (2)" && await page.locator("aside .msg.staged").count() === 1 && (await page.locator("#thread-in").inputValue()) === "");
    cr = await readable(["#send", "color"], ["#send", "backgroundColor"], 4.5);
    check("theme: primary send button readable", await page.locator("#send").isEnabled() && cr.ok, cr.extra);

    // Free-text answer on q4 also requires clicking 提交回答; staged answer removable via footer chip.
    await goQ("q4");
    await page.locator("#free").fill("Short and sweet");
    check("typed free answer alone does NOT count toward Send", (await page.locator("#send").textContent()) === "发送 (2)" && await page.locator(".staged-line").count() === 0);
    await page.locator("#submit-answer").click();
    check("clicking 提交回答 stages text answer on card and clears box", (await page.locator("#send").textContent()) === "发送 (3)" && (await page.locator(".staged-line").textContent()).includes("Short and sweet") && (await page.locator("#free").inputValue()) === "");
    await page.locator('[data-rm-staged="q4"]').click();
    check("removing staged free answer from footer chip restores count", (await page.locator("#send").textContent()) === "发送 (2)");
    await goQ("q3");

    // Explore sends immediately (seq 1).
    let before = countLines();
    await page.locator("#explore").click();
    const exploreEv = await nextSend(before);
    sentSeq.explore = exploreEv.seq;
    check("explore sends immediately as its own event", JSON.stringify(exploreEv.actions) === JSON.stringify([{ q: "q3", type: "explore" }]), JSON.stringify(exploreEv.actions));
    await page.waitForFunction(() => document.getElementById("explore").textContent.includes("分析中…"));
    check("explore button disabled while exploring; submitted thread unaffected", await page.locator("#explore").isDisabled() && (await page.locator(".msg.staged").textContent()).includes("Would Alpha be simpler?"));
    check("footer shows the explore send as sent", (await page.locator("#staged-list").textContent()).includes(`已发送 #${sentSeq.explore}`));
    check("nav shows staged mark", (await page.locator(".item.selected .mark").textContent()) === "待发送");
    await page.locator("#free").fill("draft text that should survive reload");

    await page.reload();
    await page.locator(".item").first().waitFor();
    check("staged items survive reload while unsubmitted text stays uncounted", (await page.locator("#send").textContent()) === "发送 (2)" && (await page.locator("#explore").textContent()).includes("分析中…"));
    check("unsubmitted draft text survives reload in textarea", (await page.locator("#free").inputValue()) === "draft text that should survive reload");
    check("send disabled while explore send unacknowledged", await page.locator("#send").isDisabled());
    check("unsubmitted text has no footer staged chip", (await page.locator("[data-rm-draft]").count()) === 0);

    const s0 = fixture(); s0.agent = { status: "waiting", since: new Date().toISOString(), handled: sentSeq.explore };
    s0.questions[2].explore = { at: now, rows: [{ option: "A", pros: ["Fast"], cons: ["Rigid"] }, { option: "B", pros: ["Balanced", "Safe"], cons: ["Slower"] }, { option: "C", pros: ["Rich"], cons: ["Complex", "Costly"] }] };
    writeState(s0);
    await page.waitForFunction(() => document.getElementById("explore").textContent.includes("重新深入分析"));
    check("explore handled: button offers re-explore and send enabled", await page.locator("#send").isEnabled());

    // Deps link, answered card, reopen staged and cleared.
    await page.locator(".crumb a[data-go='q1']").click();
    check("deps link navigates to q1", (await page.locator(".item.selected .id").textContent()) === "Q1");
    check("chosen option B has green check", await page.locator(".opt.chosen").count() === 1 && (await page.locator(".opt.chosen .k").textContent()) === "B");
    check("q1 thread has 2 messages", await page.locator("aside .msg").count() === 2);
    await page.locator("#reopen").click();
    check("reopen staged on q1", (await page.locator(".staged-line").textContent()).includes("重新打开"));
    await page.locator("#clear-staged").click();
    check("clear removes the staged reopen", await page.locator(".staged-line").count() === 0);

    // Defer on q4.
    await goQ("q4");
    check("free-text question has no option list", await page.locator(".opt").count() === 0);
    check("free-text question shows suggested text", (await page.locator(".why").textContent()).includes("建议：") && (await page.locator(".why").textContent()).includes("Something short"));
    await page.locator("#defer").click();
    check("send label counts staged defer + answer + staged thread only (3)", (await page.locator("#send").textContent()) === "发送 (3)");

    check("header Visualize button before any visual", await page.locator("header #visualize").isVisible() && (await page.locator("#visualize").textContent()) === "可视化");
    check("subagent toggle tucked inside gear menu, checked by default", await page.locator("#use-subagent").isHidden() && await page.locator("#use-subagent").isChecked());
    await openVisMenu();
    check("gear menu opens with Chinese subagent explanation", await page.locator("#use-subagent").isVisible() && (await page.locator("#subagent-info").textContent()).includes("子智能体"));
    await page.keyboard.press("Escape");
    check("Escape closes gear menu", await page.locator("#use-subagent").isHidden());

    // Discussion scroll preservation.
    await goQ("q1");
    const msgs = page.locator("aside .msgs");
    const scrollPos = () => msgs.evaluate((el) => ({ top: el.scrollTop, room: el.scrollHeight - el.clientHeight }));
    const beforeTable = await scrollPos();
    s0.questions[0].explore = { at: now, rows: Array.from({ length: 12 }, (_, i) => ({
      option: String.fromCharCode(65 + i), pros: [`Pro ${i + 1} detail that wraps over lines`], cons: [`Con ${i + 1} detail that also wraps`],
    })) };
    writeState(s0);
    await page.waitForFunction(() => document.querySelectorAll("aside .msgs table.procon tbody tr").length === 12, null, { timeout: 15000 });
    const tablePos = await scrollPos();
    check("explore table landing in short thread keeps scroll at top", beforeTable.room === 0 && tablePos.room > 100 && tablePos.top === 0, JSON.stringify({ beforeTable, tablePos }));

    await goQ("q4");
    const beforeReply = await scrollPos();
    s0.questions[3].thread = [{ who: "agent", text: Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a long reply.`).join("\n"), at: now }];
    writeState(s0);
    await page.waitForFunction(() => document.querySelectorAll("aside .msgs .msg").length === 1, null, { timeout: 15000 });
    const replyPos = await scrollPos();
    check("long reply landing in short thread leaves scroll at top", beforeReply.room === 0 && replyPos.top === 0);

    s0.questions[0].thread = s0.questions[0].thread.concat(Array.from({ length: 22 }, (_, i) =>
      ({ who: i % 2 ? "agent" : "user", text: `Back and forth ${i + 1}. Long enough to wrap a couple of lines.`, at: now })));
    writeState(s0);
    await goQ("q1");
    await page.waitForFunction(() => document.querySelectorAll("aside .msgs .msg").length === 24, null, { timeout: 15000 });
    await msgs.evaluate((el) => (el.scrollTop = el.scrollHeight));
    const wasAtBottom = await scrollPos();
    before = countLines();
    await page.locator("#send").click();
    const ev = await nextSend(before);
    sentSeq.main = ev.seq;
    await page.waitForFunction((sq) => document.getElementById("staged-list").textContent.includes("已发送 #" + sq), sentSeq.main);
    const pos = await scrollPos();
    check("send keeps thread that was at bottom at bottom", wasAtBottom.top > 100 && pos.room - pos.top <= 40, JSON.stringify(pos));
    check("send event has 3 actions with expected shapes", ev.actions.length === 3 && JSON.stringify(ev.actions.map((a) => `${a.q}:${a.type}${a.kind ? ":" + a.kind : ""}${a.option ? ":" + a.option : ""}`).sort()) === JSON.stringify(["q3:answer:accept:B", "q3:thread", "q4:defer"]), JSON.stringify(ev.actions));
    check("staged items cleared after send", (await page.locator("#send").textContent()) === "发送给 AI");
    await goQ("q3");
    check("unsubmitted free text is NOT sent and remains in textarea", (await page.locator("#free").inputValue()) === "draft text that should survive reload" && ev.actions.every((a) => a.text !== "draft text that should survive reload"));

    // Pending indicators until handled.
    await goQ("q4");
    check("pending defer shown on q4 card", (await page.locator(".pending-line").textContent()).includes("暂缓"));
    await goQ("q3");
    check("pending answer spinner on sent option", await page.locator(".opt.pending[data-opt='B'] .check .spin").count() === 1);
    check("pending thread shown as sending", (await page.locator("aside .msg.pending").count()) === 1 && (await page.locator("aside .msg.pending .who").textContent()).includes("发送中"));
    check("footer sent note carries spinner", await page.locator("#staged-list .sent .spin").count() === 1);

    // Agent working and >5 min working grace.
    s = fixture(); s.agent = { status: "working", since: new Date().toISOString(), handled: 0 }; writeState(s);
    await page.waitForFunction(() => document.getElementById("agent-status").textContent.includes("AI 处理中"));
    check("send disabled while working, header progress bar shown", await page.locator("#send").isDisabled() && await page.locator("header.working #progress").isVisible());
    s = fixture(); s.agent = { status: "working", since: new Date(Date.now() - 6 * 60 * 1000).toISOString(), handled: sentSeq.main }; writeState(s);
    await goQ("q3"); await clickOpt("B");
    await page.waitForFunction(() => !document.getElementById("send").disabled);
    check("send re-enabled after 5 min working with Chinese note", (await page.locator("#send-why").textContent()).includes("不在监听"));

    // Handled catches up -> next round selection, finish not flashing.
    s = fixture(); s.agent = { status: "waiting", since: new Date().toISOString(), handled: sentSeq.main };
    s.questions[2].status = "answered"; s.questions[2].answer = { kind: "accept", option: "B" };
    s.questions[2].explore = { at: now, rows: [{ option: "A", pros: ["Fast"], cons: ["Rigid"] }, { option: "B", pros: ["Balanced"], cons: ["Slower"] }] };
    s.questions[3].status = "answered"; s.questions[3].answer = { kind: "text", text: "Short and sweet" };
    s.questions.push({ id: "q5", round: 4, deps: ["q3"], title: "Next round question", body: "New.", options: [{ k: "A", text: "Go" }], rec: { option: "A", why: "Go." }, status: "open", durable: false, updated: false, thread: [] });
    s.note = "Round 4 note.";
    writeState(s);
    await page.waitForFunction(() => document.querySelector("nav .round.current")?.textContent.includes("第 4 轮"));
    check("sent note and pending marks cleared once handled", !(await page.locator("#staged-list").textContent()).includes("已发送 #") && await page.locator(".mark.pending").count() === 0);
    check("agent note shown above list", (await page.locator("nav .note").textContent()).includes("Round 4"));
    check("finish does not flash while a question is open", await page.locator("#finish.ready").count() === 0);
    await goQ("q3");
    check("explore button offers re-explore after table lands", (await page.locator("#explore").textContent()) === "重新深入分析" && await page.locator("#explore").isEnabled());

    // Background visualize flow.
    before = countLines();
    await page.locator("#visualize").click();
    const visEv = await nextSend(before);
    sentSeq.vis = visEv.seq;
    check("visualize sends immediately as its own event", visEv.actions.length === 1 && visEv.actions[0].type === "visualize" && visEv.actions[0].subagent === true);
    await page.waitForFunction(() => document.getElementById("visualize").textContent.includes("绘制中…"));
    check("visualize button disabled with spinner while drawing", await page.locator("#visualize").isDisabled() && await page.locator("#visualize .spin").count() === 1);
    s = fixture(); s.agent = { status: "waiting", since: new Date().toISOString(), handled: sentSeq.vis };
    s.questions[2].status = "answered"; s.questions[2].answer = { kind: "accept", option: "B" };
    s.questions[3].status = "answered"; s.questions[3].answer = { kind: "text", text: "Short and sweet" };
    s.visual = { kind: "prototype", version: 0, thread: [], stale: false, drawing: { since: new Date().toISOString(), seq: sentSeq.vis } };
    writeState(s);
    await page.waitForFunction(() => !document.getElementById("staged-list").textContent.includes("已发送 #") , null, { timeout: 15000 });
    check("first draw in background keeps questions view", await page.locator("body.visualize").count() === 0 && await page.locator("#visualize").isDisabled());
    await goQ("q3"); await page.locator("#clear-staged").click().catch(() => {});
    await goQ("q4");
    await page.locator("#thread-in").fill("Meanwhile, a question");
    check("unsubmitted thread during background draw not staged", (await page.locator("#send").textContent()) === "发送给 AI");
    await page.locator("#submit-thread").click();
    check("submit-thread stages and enables send during draw (1)", await page.locator("#send").isEnabled() && (await page.locator("#send").textContent()) === "发送 (1)");
    before = countLines();
    await page.locator("#send").click();
    const midEv = await nextSend(before);
    sentSeq.mid = midEv.seq;
    check("mid-draw send carries typed thread action", midEv.actions.length === 1 && midEv.actions[0].type === "thread" && midEv.actions[0].text === "Meanwhile, a question", JSON.stringify(midEv.actions));
    check("visualize button stays busy during mid-draw send", await page.locator("#visualize").isDisabled());
    s.agent = { status: "waiting", since: new Date().toISOString(), handled: sentSeq.mid };
    s.questions[3].thread = [{ who: "user", text: "Meanwhile, a question", at: now }, { who: "agent", text: "Answered while drawing.", at: now }];
    writeState(s);
    await page.waitForFunction(() => document.querySelector("aside")?.textContent.includes("Answered while drawing."), null, { timeout: 15000 });
    check("mid-draw reply appears and visual still drawing", await page.locator("#visualize").isDisabled());

    s.visual.drawing = { since: new Date(Date.now() - 11 * 60 * 1000).toISOString(), seq: sentSeq.vis }; writeState(s);
    await page.waitForFunction(() => !document.getElementById("visualize").disabled, null, { timeout: 15000 });
    check("stuck first draw re-enables Visualize with Chinese note", (await page.locator("#visualize").textContent()) === "可视化" && ((await page.locator("#visualize").getAttribute("title")) || "").includes("10 分钟"));

    writeFileSync(join(session, "visual.html"), "<!doctype html><title>proto</title><h1 id='proto-heading'>Prototype v1 heading</h1>");
    s.visual = { kind: "prototype", version: 1, at: new Date().toISOString(), note: "v1: first cut", thread: [], stale: false };
    writeState(s);
    await page.waitForFunction(() => document.body.classList.contains("visualize"), null, { timeout: 15000 });
    check("view flips to visual automatically", await page.locator("nav").isHidden() && await page.locator("main").isHidden() && await page.locator("#visual-frame").isVisible());
    check("iframe sandbox has no same-origin and src carries version", (await page.locator("#visual-frame").getAttribute("src")).includes("v=1") && (await page.locator("#visual-frame").getAttribute("sandbox")) === "allow-scripts");
    check("strip shows Chinese kind label and note", (await page.locator("#visual-strip").textContent()).includes("原型") && (await page.locator("#visual-strip").textContent()).includes("v1: first cut"));
    check("header button toggles to question list", (await page.locator("#visualize").textContent()) === "问题列表");
    check("right panel is visual feedback in Chinese", (await page.locator("aside .head h3").textContent()).includes("可视化反馈"));

    await page.locator("#feedback-in").fill("Make the list narrower");
    check("typed feedback does NOT auto-count before submit", (await page.locator("#send").textContent()) === "发送给 AI");
    await page.locator("#submit-feedback").click();
    check("submit-feedback stages feedback chip and counts 1", (await page.locator("#staged-list").textContent()).includes("可视化反馈") && (await page.locator("#send").textContent()) === "发送 (1)" && (await page.locator("#feedback-in").inputValue()) === "");
    await openVisMenu();
    await page.locator("#use-subagent").uncheck();
    await page.keyboard.press("Escape");
    await page.reload();
    await page.waitForFunction(() => document.body.classList.contains("visualize"), null, { timeout: 15000 });
    check("visualize view and staged feedback survive reload", (await page.locator("#send").textContent()) === "发送 (1)" && (await page.locator("#feedback-in").inputValue()) === "");
    await openVisMenu();
    check("subagent choice persists unchecked after reload", !(await page.locator("#use-subagent").isChecked()));
    await page.keyboard.press("Escape");
    before = countLines();
    await page.locator("#send").click();
    const fbEv = await nextSend(before);
    sentSeq.fb = fbEv.seq;
    check("send carries visual-feedback with Send-time subagent flag", fbEv.actions.some((a) => a.type === "visual-feedback" && a.text === "Make the list narrower" && a.subagent === false), JSON.stringify(fbEv.actions));
    check("pending feedback shown as sending", await page.locator("aside .msg.pending").count() === 1);

    const v1at = s.visual.at;
    s.agent = { status: "waiting", since: new Date().toISOString(), handled: sentSeq.fb };
    s.visual = { kind: "prototype", version: 1, at: v1at, note: "v1: first cut", thread: [{ who: "user", text: "Make the list narrower", at: now }, { who: "agent", text: "Redrawing with a narrower list.", at: now }], stale: false, drawing: { since: new Date().toISOString(), seq: sentSeq.fb } };
    writeState(s);
    await page.waitForFunction(() => document.querySelectorAll("aside .msg").length === 2 && !document.querySelector("aside .msg.pending"), null, { timeout: 15000 });
    check("background redraw keeps iframe v1 and shows Chinese redraw label", (await page.locator("#visual-frame").getAttribute("src")).includes("v=1") && (await page.locator("#visual-strip").textContent()).includes("重新绘制中…") && await page.locator("#regen").count() === 0);

    await page.locator("#feedback-in").fill("And bigger type");
    await page.locator("#submit-feedback").click();
    check("feedback composer and staged feedback work during redraw", await page.locator("#send").isEnabled() && (await page.locator("#send").textContent()) === "发送 (1)");
    await page.locator('[data-rm-vfb]').click();
    check("staged feedback removable from footer chip", (await page.locator("#send").textContent()) === "发送给 AI");

    s.visual.drawing = { since: new Date(Date.now() - 11 * 60 * 1000).toISOString(), seq: sentSeq.fb }; writeState(s);
    await page.waitForFunction(() => !!document.getElementById("regen"), null, { timeout: 15000 });
    check("stuck redraw brings Regenerate with note", ((await page.locator("#regen").getAttribute("title")) || "").includes("10 分钟"));
    s.visual = { kind: "prototype", version: 2, at: new Date().toISOString(), note: "v2: narrower list", thread: s.visual.thread, stale: false };
    writeState(s);
    await page.waitForFunction(() => (document.getElementById("visual-frame").getAttribute("src") || "").includes("v=2"), null, { timeout: 15000 });
    await page.locator("#visualize").click();
    check("toggling back restores question card", await page.locator("body.visualize").count() === 0 && (await page.locator("#visualize").textContent()).includes("可视化 · v2"));

    // Finish flow with explicitly submitted note.
    await page.waitForFunction(() => document.getElementById("finish").classList.contains("ready"), null, { timeout: 15000 });
    await goQ("q3");
    await page.locator("#thread-in").fill("final note");
    await page.locator("#submit-thread").click();
    await page.locator("#finish").click();
    check("inline finish confirm shown", await page.locator("#finish-yes").count() === 1 && await page.locator("#finish-no").count() === 1);
    await page.locator("#finish-no").click();
    check("cancel keeps finish button", await page.locator("#finish").count() === 1);
    await page.locator("#finish").click();
    before = countLines();
    await page.locator("#finish-yes").click();
    const finEv = await nextSend(before);
    sentSeq.fin = finEv.seq;
    check("finish ships staged note first and finish action last", finEv.actions.length === 2 && finEv.actions[0].type === "thread" && finEv.actions[0].text === "final note" && finEv.actions[1].type === "finish" && finEv.actions[1].subagent === false, JSON.stringify(finEv.actions));
    await page.waitForFunction(() => document.getElementById("finish")?.textContent.includes("正在完成"), null, { timeout: 15000 });
    check("finish button shows in-progress spinner", await page.locator("#finish").isDisabled() && await page.locator("#finish .spin").count() === 1);

    // Server gone banner and reconnect.
    await srv.stop();
    await page.waitForFunction(() => document.getElementById("banner").classList.contains("show"), null, { timeout: 15000 });
    check("server-gone banner in Chinese", (await page.locator("#banner").textContent()).includes("服务器连接已断开"));
    srv = startServe();
    await srv.nth(1);
    await page.waitForFunction(() => !document.getElementById("banner").classList.contains("show"), null, { timeout: 15000 });
    check("banner clears on reconnect", true);

    // Finished landing overview.
    s = fixture(); s.agent = { status: "waiting", since: new Date().toISOString(), handled: sentSeq.fin };
    s.questions[2].status = "answered"; s.questions[2].answer = { kind: "accept", option: "B" };
    s.questions[3].status = "answered"; s.questions[3].answer = { kind: "text", text: "Short and sweet" };
    s.visual = { kind: "prototype", version: 2, at: new Date().toISOString(), note: "v2: narrower list", thread: [] };
    s.finished = { doc: "docs/e2e-design.md", visual: "docs/e2e-visual.html", at: new Date().toISOString() }; writeState(s);
    await page.waitForFunction(() => document.body.classList.contains("finish-landing"), null, { timeout: 15000 });
    check("finished overview card names doc, hides banner and aside and keeps unified review footer", (await page.locator(".finish-card").textContent()).includes("docs/e2e-design.md")
      && !(await page.locator("#banner").isVisible()) && await page.locator("aside").isHidden() && await page.locator("footer").isVisible());
    await page.locator("#visualize").click();
    check("finished: visual viewable, composer and gear hidden", await page.locator("body.visualize").count() === 1 && await page.locator("#feedback-in").count() === 0 && await page.locator("#vis-menu").isHidden());
    await page.locator("#visualize").click();
    await page.locator("#landing-show-questions").click();
    check("read-only history card has overview back-link and no editors", await page.locator("#finish-home-link").isVisible() && await page.locator("#free").count() === 0 && await page.locator("#thread-in").count() === 0);
  }

  // Multi-select staging and payload.
  s = fixture(); s.agent = { status: "waiting", since: new Date().toISOString(), handled: sentSeq.fin };
  s.questions.push({ id: "q5", round: 4, deps: [], title: "Which channels?", body: "Any mix.", multi: true,
    options: [{ k: "A", text: "Email" }, { k: "B", text: "SMS" }, { k: "C", text: "Push" }],
    rec: { options: ["A", "C"], why: "Both are free to send." }, status: "open", durable: false, updated: false, thread: [] },
  { id: "q6", round: 4, deps: [], title: "Answered multi", body: "Done.", multi: true,
    options: [{ k: "A", text: "One" }, { k: "B", text: "Two" }, { k: "C", text: "Three" }],
    rec: { options: ["A"], why: "Fine." }, status: "answered", answer: { kind: "option", options: ["A", "B"] }, durable: false, updated: false, thread: [] });
  writeState(s);
  await page.reload();
  await page.locator(".item").first().waitFor();
  await goQ("q5");
  check("multi: hint and recommended set shown", await page.locator(".multi-hint").count() === 1 && await page.locator(".opt.rec").count() === 2 && (await page.locator(".why b").textContent()) === "为什么选 A + C？");
  await clickOpt("A"); await clickOpt("B");
  check("multi: two clicks stage option A + B", await page.locator(".opt.staged").count() === 2 && (await page.locator(".staged-line").textContent()).includes("待发送：选择 A + B") && (await page.locator("#staged-list").textContent()).includes("Q5 → A + B"));
  await clickOpt("B"); await clickOpt("C");
  check("multi: toggling to recommended set stages accept", (await page.locator(".staged-line").textContent()).includes("待发送：接受推荐 A + C"));
  await clickOpt("A"); await clickOpt("C");
  check("multi: emptied set unstages answer", await page.locator(".staged-line").count() === 0 && await page.locator(".item .mark.staged").count() === 0);
  await page.locator("#accept-rec").click();
  check("multi: accept link stages recommended set", (await page.locator(".staged-line").textContent()).includes("待发送：接受推荐 A + C"));
  await goQ("q6");
  await clickOpt("C");
  check("multi: changing answer starts from recorded set", await page.locator(".opt.staged").count() === 3);
  let before = countLines();
  await page.locator("#send").click();
  const multiEv = await nextSend(before);
  sentSeq.multi = multiEv.seq;
  const a5 = multiEv.actions.find((a) => a.q === "q5"), a6 = multiEv.actions.find((a) => a.q === "q6");
  check("multi: send carries option sets", a5 && a5.kind === "accept" && JSON.stringify(a5.options) === '["A","C"]' && a6 && a6.kind === "option" && JSON.stringify(a6.options) === '["A","B","C"]', JSON.stringify(multiEv.actions));
  await page.waitForFunction(() => document.getElementById("send").textContent === "发送给 AI");

  // Explicit submit: text only joins Send via its submit button; failed Send keeps staged items for retry.
  s.agent = { status: "waiting", since: new Date().toISOString(), handled: sentSeq.multi };
  s.visual = { kind: "prototype", version: 2, at: new Date().toISOString(), note: "v2: narrower list", thread: [] };
  writeState(s);
  await page.waitForFunction(() => !document.getElementById("staged-list").textContent.includes("已发送 #"), null, { timeout: 15000 });
  await goQ("q4");
  await page.locator("#free").fill("Typed free answer");
  check("unsubmitted free answer alone does NOT enable Send", await page.locator("#send").isDisabled() && (await page.locator("#send").textContent()) === "发送给 AI");
  await page.locator("#submit-answer").click();
  check("submit-answer stages free answer and clears box", (await page.locator("#send").textContent()) === "发送 (1)" && (await page.locator("#free").inputValue()) === "");
  await goQ("q3");
  await page.locator("#thread-in").fill("Typed on Q3 thread");
  await page.locator("#submit-thread").click();
  await goQ("q5");
  await page.locator("#thread-in").fill("Typed on Q5 thread");
  await page.locator("#submit-thread").click();
  await page.locator("#visualize").click();
  await page.locator("#feedback-in").fill("Typed visual note");
  await page.locator("#submit-feedback").click();
  check("explicitly submitted answers and notes across questions and visual count (4)", (await page.locator("#send").textContent()) === "发送 (4)", await page.locator("#send").textContent());
  await page.locator("#visualize").click();
  await capture("typed-drafts-footer.png");

  const rejectSend = (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: false, error: "deliberate rejection" }) });
  await page.route("**/send", rejectSend);
  await page.locator("#send").click();
  await page.waitForFunction(() => document.getElementById("send-why").textContent.includes("deliberate rejection"));
  await goQ("q4");
  check("failed Send keeps staged free answer in staged-line for retry", (await page.locator(".staged-line").textContent()).includes("Typed free answer") && (await page.locator("#send").textContent()) === "发送 (4)");
  await goQ("q3");
  check("failed Send keeps staged thread bubble for retry", await page.locator("aside .msg.staged").count() === 1 && (await page.locator("aside .msg.staged").textContent()).includes("Typed on Q3 thread"));
  await page.reload();
  await page.locator(".item").first().waitFor();
  await goQ("q3");
  check("staged items persist across reload even after failure", await page.locator("aside .msg.staged").count() === 1 && (await page.locator("#send").textContent()) === "发送 (4)");
  await page.unroute("**/send", rejectSend);

  before = countLines();
  await page.locator("#send").click();
  const typedEv = await nextSend(before);
  sentSeq.typed = typedEv.seq;
  const typedShape = typedEv.actions.map((a) => a.type === "visual-feedback" ? `visual:${a.type}:${a.text}` : `${a.q}:${a.type}:${a.kind === "text" ? "text:" + a.text : a.text || ""}`).sort();
  check("send ships all staged answers and notes together", typedShape.length === 4 && typedShape.includes("q4:answer:text:Typed free answer") && typedShape.includes("q3:thread:Typed on Q3 thread") && typedShape.includes("q5:thread:Typed on Q5 thread") && typedShape.includes("visual:visual-feedback:Typed visual note"), JSON.stringify(typedEv.actions));
  await goQ("q4");
  check("staged free answer shows pending answer and empty textarea after successful send", (await page.locator("#free").inputValue()) === "" && await page.locator(".opt.pending.text-answer").count() === 1);
  await goQ("q3");
  check("staged thread bubble becomes pending message after send", (await page.locator("#thread-in").inputValue()) === "" && (await page.locator("aside .msg.pending").textContent()).includes("Typed on Q3 thread"));

  // Finish: only explicitly submitted thread ships; unsubmitted text stays in its box.
  s.agent = { status: "waiting", since: new Date().toISOString(), handled: typedEv.seq };
  writeState(s);
  await page.waitForFunction(() => !document.getElementById("finish").disabled, null, { timeout: 15000 });
  await page.locator("#thread-in").fill("Typed before finishing");
  await page.locator("#submit-thread").click();
  await page.locator("#thread-in").fill("Left unsubmitted during finish");
  await page.route("**/send", rejectSend);
  await page.locator("#finish").click(); await page.locator("#finish-yes").click();
  await page.waitForFunction(() => document.getElementById("send-why").textContent.includes("deliberate rejection"));
  check("failed Finish preserves staged bubble and unsubmitted text separately", (await page.locator("#thread-in").inputValue()) === "Left unsubmitted during finish" && (await page.locator("aside .msg.staged").textContent()).includes("Typed before finishing"));
  await page.unroute("**/send", rejectSend);
  before = countLines();
  await page.locator("#finish").click(); await page.locator("#finish-yes").click();
  const typedFin = await nextSend(before);
  sentSeq.typedFin = typedFin.seq;
  check("finish carries only submitted discussion before finish action", typedFin.actions.length === 2 && typedFin.actions[0].q === "q3" && typedFin.actions[0].type === "thread" && typedFin.actions[0].text === "Typed before finishing" && typedFin.actions[1].type === "finish", JSON.stringify(typedFin.actions));

  // Importance levels + rating chips.
  const R = (ux, correct, risk, cost) => ({ ux, correct, risk, cost });
  const lq = (id, extra) => ({ id, round: 4, deps: [], title: `Levelled ${id}`, body: "b", status: "open", durable: false, updated: false, thread: [],
    options: [{ k: "A", text: "Alpha" }, { k: "B", text: "Beta" }], rec: { option: "A", why: "Alpha. Its weakest axis is cost." }, ...extra });
  s = fixture(); s.agent = { status: "waiting", since: new Date().toISOString(), handled: sentSeq.typedFin };
  s.questions.push(
    lq("q7", { level: "skim", levelReason: "low stakes", options: [{ k: "A", text: "Top right", ratings: R("good", "good", "good", "good") }, { k: "B", text: "Bottom", ratings: R("mixed", "good", "good", "good") }] }),
    lq("q8", { level: "check", levelReason: "high stakes, clear answer", durable: true }),
    lq("q9", { level: "careful", levelReason: "high stakes, close call", title: "Where do sync conflicts get resolved?",
      options: [{ k: "A", text: "Last write wins", ratings: R("poor", "mixed", "poor", "good") }, { k: "B", text: "Merge paragraphs", ratings: R("good", "good", "mixed", "na") }, { k: "C", text: "Keep both" }],
      rec: { option: "B", why: "Nobody loses words." } }),
    lq("q10", { level: "yours", levelReason: "taste; no axis separates the options",
      options: [{ k: "A", text: "Not synced" }, { k: "B", text: "Local only" }, { k: "C", text: "Waiting to sync" }],
      rec: { option: "B", why: "Says where the note is." } }),
    lq("q11", {}),
    lq("q12", { level: "check", levelReason: "high stakes, clear answer", multi: true,
      options: [{ k: "A", text: "Email", ratings: R("good", "good", "good", "good") }, { k: "B", text: "SMS", ratings: R("good", "mixed", "mixed", "poor") }, { k: "C", text: "Push", ratings: R("mixed", "good", "good", "good") }],
      rec: { options: ["A", "C"], why: "Both are free to send." } }),
  );
  writeState(s);
  await page.reload();
  await page.locator('.item[data-q="q9"]').waitFor();
  check("levels: sidebar order puts careful/yours first", JSON.stringify(await page.locator("nav .item .id").allTextContents()) === '["Q1","Q2","Q3","Q4","Q9","Q10","Q8","Q11","Q12","Q7"]');
  check("levels: sidebar level words are Chinese", JSON.stringify(await page.locator("nav .sword").allTextContents()) === '["仔细决定","你来定"]');
  check("levels: sidebar tooltip names Chinese level and reason", (await page.locator('.item[data-q="q9"]').getAttribute("title")) === "仔细决定 · high stakes, close call");
  await page.locator("#levels-toggle").click();
  const lvText = await page.locator("#levels").textContent();
  check("levels: popover explains four Chinese levels", await page.locator("#levels .lv-row").count() === 4 && ["仔细决定", "你来定", "检查一下", "可略读"].every((w) => lvText.includes(w)));
  await page.keyboard.press("Escape");

  await page.locator('.item[data-q="q9"]').click();
  check("levels: card pill in Chinese", (await page.locator(".imp b").textContent()) === "仔细决定");
  const chipsOf = (k) => page.locator(`.opt[data-opt="${k}"] .chips .chip`);
  check("chips: dual-encoded Chinese short labels and g/x/p classes", JSON.stringify(await chipsOf("A").allTextContents()) === '["体验差","正确性中","风险差","成本好"]'
    && JSON.stringify(await chipsOf("A").evaluateAll((els) => els.map((e) => e.className))) === '["chip p","chip x","chip p","chip g"]');
  check("chips: tooltip is Chinese label + rating", (await chipsOf("A").nth(2).getAttribute("title")) === "风险：差" && (await chipsOf("B").first().getAttribute("title")) === "体验：好");
  check("chips: na omitted and unrated row absent", JSON.stringify(await chipsOf("B").allTextContents()) === '["体验好","正确性好","风险中"]' && await page.locator('.opt[data-opt="C"] .chips').count() === 0);
  check("chips: green/yellow/red tints differ", new Set(await page.locator(".chips .chip").evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor))).size === 3);
  check("levels: non-yours tag says Chinese 推荐", (await page.locator(".opt.rec .tag").textContent()) === "推荐" && await page.locator(".opt.lean").count() === 0);

  await goQ("q10");
  check("your call: Chinese lean tag and reason", await page.locator(".imp.yours").count() === 1 && (await page.locator(".opt.lean .tag").textContent()) === "我的倾向" && (await page.locator(".why b").textContent()) === "倾向 B。");
  await page.locator(".opt.lean").click();
  check("your call: picking lean stages accept", (await page.locator(".staged-line").textContent()).includes("待发送：接受推荐 B"));
  await page.locator("#clear-staged").click();

  await goQ("q12");
  await clickOpt("B");
  check("multi: clicking single option B stages option B", (await page.locator(".staged-line").textContent()).includes("待发送：选项 B"));
  await page.locator("#clear-staged").click();

  const colorIn = (theme, sel, prop) => page.evaluate(([theme, sel, prop]) => {
    const r = document.documentElement, was = r.dataset.theme; r.dataset.theme = theme;
    const v = getComputedStyle(document.querySelector(sel))[prop]; r.dataset.theme = was; return v;
  }, [theme, sel, prop]);
  await goQ("q9");
  const accDark = await colorIn("dark", ".opt.rec", "borderTopColor"), accLight = await colorIn("light", ".opt.rec", "borderTopColor");
  check("dark mode: accent border pairs unchanged", accDark === "rgb(217, 209, 195)" && accLight === "rgb(154, 58, 38)", `${accDark} / ${accLight}`);
  for (const [sel] of [[".chip.g"], [".chip.x"], [".chip.p"]]) {
    cr = await readable([sel, "color"], [sel, "backgroundColor"], 4.5);
    check(`dark mode: ${sel} text readable`, cr.ok, cr.extra);
  }

  const patchState = (patch) => execFileSync(process.execPath, [SERVER, "patch", "--session", session], { env, encoding: "utf8", input: JSON.stringify(patch) });
  await page.locator('.item[data-q="q9"]').click();
  await page.locator('.opt.rec .chip').first().click();
  await goQ("q10");
  await page.locator(".opt.lean").click();
  await goQ("q12");
  await clickOpt("A"); await clickOpt("C");
  check("ratings send: 3 staged answers counted", (await page.locator("#send").textContent()) === "发送 (3)");
  before = countLines();
  await page.locator("#send").click();
  const ratingsEv = await nextSend(before);
  check("ratings send: exact single, lean and multi accepts persisted", ratingsEv.actions.length === 3
    && ratingsEv.actions[0].kind === "accept" && ratingsEv.actions[0].option === "B"
    && ratingsEv.actions[2].kind === "accept" && JSON.stringify(ratingsEv.actions[2].options) === '["A","C"]', JSON.stringify(ratingsEv.actions));
  patchState({ agent: { status: "waiting", handled: ratingsEv.seq }, questions: ratingsEv.actions.map(({ q, type, ...answer }) => ({ id: q, status: "answered", answer })) });
  await page.waitForFunction(() => document.querySelector('.item[data-q="q12"] .mark.answered'), null, { timeout: 15000 });
  await goQ("q12");
  check("ratings acknowledged: choices shown as chosen", await page.locator('.opt.chosen').count() >= 2);

  s.agent.handled = ratingsEv.seq;
  s.axes = [{ key: "reach", name: "Reach" }, { key: "spend", name: "Ad spend" }];
  s.questions.push(lq("q13", { round: 5, level: "careful", levelReason: "high stakes", options: [{ k: "A", text: "Email", ratings: { reach: "mixed", spend: "good" } }, { k: "B", text: "Ads", ratings: { reach: "good", spend: "poor" } }] }));
  writeState(s);
  await page.locator('.item[data-q="q13"]').click();
  check("axes: custom axis names + Chinese rating word", JSON.stringify(await chipsOf("A").allTextContents()) === '["Reach中","Ad spend好"]' && (await chipsOf("B").nth(1).getAttribute("title")) === "Ad spend：差");

  const selectionCase = async (name, questions, expected) => {
    writeState({ ...fixture(), questions });
    await page.reload();
    await page.locator(".item.selected").waitFor();
    check(name, await page.locator(".item.selected").getAttribute("data-q") === expected);
  };
  const settled = lq("q20", { round: 5, status: "answered" });
  await selectionCase("selection: settled current round falls back to sidebar order", [settled, lq("q1", { level: "skim" }), lq("q2", { level: "careful" })], "q2");
  await selectionCase("selection: answered levels still trigger natural ordering", [lq("q10", {}), lq("q2", {}), lq("q1", { status: "answered", level: "careful" })], "q2");
  await selectionCase("selection: unlevelled rounds retain original order", [lq("q10", {}), lq("q2", {})], "q10");

  const real = errors.filter((e) => !e.includes("ERR_CONNECTION_REFUSED"));
  check("no console or page errors (besides deliberate server-gone fetches)", real.length === 0, real.join(" | "));
} finally {
  await browser.close();
  await srv.stop();
}

// LAN token check.
const lanIp = Object.values(networkInterfaces()).flat().find((a) => a && a.family === "IPv4" && !a.internal);
if (!lanIp) console.log("page e2e: LAN checks skipped (no LAN IPv4 interface)");
else {
  const { session: lanSession } = JSON.parse(execFileSync(process.execPath, [SERVER, "new", "--topic", "LAN topic"], { encoding: "utf8", env, cwd: mkdtempSync(join(tmpdir(), "grill-e2e-lan-")) }));
  const lanState = { ...fixture(), topic: "LAN topic", visual: { kind: "diagram", version: 1, at: now, note: "v1", thread: [], stale: false } };
  writeFileSync(join(lanSession, "state.json"), JSON.stringify(lanState, null, 2));
  writeFileSync(join(lanSession, "visual.html"), "<!doctype html><h1 id='lan-visual'>LAN visual</h1>");
  const lanSrv = spawn(process.execPath, [SERVER, "serve", "--session", lanSession, "--lan"], { env, stdio: ["ignore", "pipe", "inherit"] });
  let lbuf = ""; const llines = []; const lwait = [];
  lanSrv.stdout.on("data", (d) => { lbuf += d; let i; while ((i = lbuf.indexOf("\n")) >= 0) { llines.push(lbuf.slice(0, i)); lbuf = lbuf.slice(i + 1); lwait.splice(0).forEach((w) => w()); } });
  const lnth = (n) => new Promise((res) => { const c = () => (llines.length >= n ? res(llines[n - 1]) : lwait.push(c)); c(); });
  const lanBrowser = await launchBrowser({ args: [`--host-resolver-rules=MAP grill-e2e.local ${lanIp.address}`] });
  try {
    const lanReady = JSON.parse(await lnth(1));
    const token = new URL(lanReady.lanUrl).searchParams.get("t");
    const dotLocal = `http://grill-e2e.local:${new URL(lanReady.lanUrl).port}/?t=${token}`;
    const lp = await lanBrowser.newPage({ viewport: { width: 1440, height: 900 } });
    lp.setDefaultTimeout(30000);
    const seen = []; const refused = [];
    lp.on("request", (r) => { if (r.url().startsWith(`http://grill-e2e.local:${new URL(lanReady.lanUrl).port}/`)) seen.push(r.url()); });
    lp.on("response", (r) => { if (r.status() === 403) refused.push(`${r.request().method()} ${r.url()}`); });
    await lp.goto(dotLocal);
    await lp.locator(".item").first().waitFor();
    const themed = lp.waitForResponse((r) => r.url().includes("/theme"));
    await lp.locator("#theme-toggle").click();
    check("lan: POST /theme passes from .local origin", (await themed).status() === 200);
    await lp.locator("#visualize").click();
    await lp.locator("#visual-frame").waitFor({ state: "visible" });
    check("lan: visual iframe loads with token", (await lp.frameLocator("#visual-frame").locator("#lan-visual").textContent()) === "LAN visual");
    await lp.locator('#visualize').click();
    await lp.locator('.item[data-q="q3"]').click();
    await lp.locator(".opt.rec").click();
    await lp.locator("#thread-in").fill("Typed over the LAN");
    await lp.locator("#submit-thread").click();
    const lnBefore = llines.length;
    await lp.locator("#send").click();
    for (let i = 0; i < 200 && llines.length <= lnBefore; i++) await sleep(50);
    const lanSend = llines.length > lnBefore ? JSON.parse(llines.at(-1)) : { actions: [] };
    check("lan: Send with typed note lands with token", lanSend.actions.some((a) => a.type === "thread" && a.text === "Typed over the LAN"), JSON.stringify(lanSend.actions));
    await lp.waitForTimeout(1200);
    check("lan: no request lacked token or was refused", seen.length > 0 && seen.every((u) => new URL(u).searchParams.get("t") === token) && refused.length === 0, `${seen.length} seen, refused=${refused.join(",")}`);
  } finally {
    await lanBrowser.close();
    await new Promise((res) => { if (lanSrv.exitCode !== null) return res(); lanSrv.on("exit", res); lanSrv.kill(); });
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`page e2e: ${results.length - failed.length}/${results.length} checks passed${failed.length ? " — FAILED: " + failed.map((f) => f.name).join("; ") : ""}`);
process.exit(failed.length ? 1 : 0);
