# ask

**English** | [简体中文](README.zh-CN.md)

A skill for coding agents that turns a design interview into a local browser workflow:
grill the topic with question cards, write the design document, review that document with
Word-style annotations, and start implementation only after you explicitly confirm the
reviewed doc.

ask is a derivative of [grill-with-ui](https://github.com/jasonku09/grill-with-ui) (MIT);
see [Origin and acknowledgements](#origin-and-acknowledgements).

![A grill in progress: a recommendation accepted on one question, a question asked in
another one's discussion thread, both shipped with one Send, the agent's reply and next round
of questions arriving, a pros and cons table from Explore deeper, a prototype of the design
from Visualize, and that prototype redrawn after one note of feedback](docs/demo.gif)

## Origin and acknowledgements

ask is a derivative work based on
**[grill-with-ui](https://github.com/jasonku09/grill-with-ui)** by jasonku09, distributed
under the MIT license. The interview engine, browser page, design documents, and test
harness originate from that project.

This fork renames the skill to `ask` and adds:

- the post-finish document review view in the single shell (opened from **设计文档**, direct `/doc` links 302-redirect to `/?view=doc`) with Word-style annotations, numbered
  anchors, and click-to-scroll;
- the per-round review state machine and the explicit
  **Confirm document and start implementation** confirmation;
- the `doc-comments` and `start-development` actions, their server routes, and browser tests.

ask is not affiliated with or endorsed by the original author. The original copyright
notice is retained in [LICENSE](LICENSE), and the original design history is kept under
`docs/` and `design/`.

## Workflow

```
/ask <topic>
  │
  ├─ 1. Interview   questions, recommendations, threads, Visualize
  ├─ 2. Finish      writes docs/<slug>-design.md; page server and listener stay up
  ├─ 3. Review      设计文档 tab (/doc → 302 → /?view=doc) → select text → annotate → submit
  │                 AI revises clear annotations only and grills ambiguous ones
  │                 (grill-me style: recommendation first, then one question at a time)
  │                 reload the new version, review again (repeat as needed)
  └─ 4. Confirm     click Confirm document and start implementation
                    → start-development action → stop the ask background server
                    → AI implements the approved doc
```

Three rules keep the phases apart:

- **Annotations only revise the document.** A `doc-comments` send never starts coding, even
  if every comment is small or the annotation list is empty afterwards; unclear annotations
  produce interactive review questions instead of guesses.
- **The confirm button locks per review round.** After submitting annotations it stays
  disabled until a revised document version is loaded and no review question is open, so the
  user always resolves ambiguities and reviews the changes before approving.
- **Only an explicit confirmation starts development.** The page's
  **Confirm document and start implementation** button sends `start-development`; an explicit
  request in the terminal works too. It is also the only action that ends the review
  listener and stops the ask background server: every annotation round and review answer
  returns to waiting. Silence, an empty annotation round, or a finished-looking document does not.

The design doc is the source of truth after confirmation. The agent implements the scope it
names, runs the project's tests, and reports what changed.

## Install

The skill is a plain [Agent Skills](https://agentskills.io) folder (`SKILL.md` plus two
pages, two renderers and one server script). Put the folder where your agent looks for
skills under the name `ask`. A symlink keeps `git pull` as the update path; copying the
folder works too. Node 20 or newer is the only requirement.

```sh
git clone https://github.com/panzhishouhu/ask.git ~/Projects/ask
ln -s ~/Projects/ask ~/.claude/skills/ask   # Claude Code (Cursor reads it too)
ln -s ~/Projects/ask ~/.agents/skills/ask   # Codex, Gemini CLI, Cursor, Copilot
```

Where each agent looks, and how to start once it is there:

| Agent | User-level folder | Project-level folder | Start a grill |
|---|---|---|---|
| Claude Code | `~/.claude/skills/` | `.claude/skills/` | `/ask <topic>` |
| Codex (CLI, IDE) | `~/.agents/skills/` | `.agents/skills/` | `$ask <topic>` |
| Gemini CLI | `~/.gemini/skills/` or `~/.agents/skills/` | `.gemini/skills/` or `.agents/skills/` | say "ask: <topic>"; accept the activation prompt |
| Cursor | `~/.cursor/skills/` or `~/.agents/skills/` (also `~/.claude/skills/`) | `.cursor/skills/` or `.agents/skills/` | `/ask <topic>` in Agent chat |
| GitHub Copilot (CLI, VS Code, JetBrains) | `~/.copilot/skills/` or `~/.agents/skills/` | `.github/skills/`, `.claude/skills/`, or `.agents/skills/` | say "ask: <topic>" |
| Any other agent that reads `SKILL.md` | its skills folder | | say "ask: <topic>" |

What the agent needs at run time:

- **A shell tool and Node 20+.** Claude Code is woken per Send by its persistent Monitor
  tool. Agents without one use **wait mode**: `serve --detach` starts the page server and a
  foreground `wait` loop receives sends. Follow
  [Wait mode](SKILL.md#wait-mode-agents-without-a-monitor-tool) for startup, harness
  fallback, and turn-boundary requirements.
- **Optionally a subagent tool**, for Visualize. Without one, the agent draws inline.

## Use

In any project:

```
/ask <topic you want grilled>
```

The agent opens the page in your browser and prints its URL too, in case no browser could be
opened (a headless or remote machine).

### Answer questions

Click an option (the recommended one is outlined) or write free text. A card marked
"Pick one or more" takes any number of options, and each click toggles one. Start a
discussion in the right-hand panel; use **Defer** and **Reopen** on a card when you want to.
Staged actions and unsubmitted drafts in text boxes survive a reload.

Text boxes **never join Send automatically**. After typing, click the box's explicit submit button — **提交回答** (Submit answer) under the free-answer box, **提交讨论** (Submit discussion) in the discussion composer, or **提交反馈** (Submit feedback) in the visual feedback box — or press **Ctrl/⌘ + Enter inside that box**. That moves the text into the pending-staged list and clears the textarea: staged answers appear as a **待发送文本：“…”** line on the card, and submitted discussion/feedback appears as a **待发送补充 / 待发送反馈** bubble in the right panel (removable with ×, or via the footer chips).

**发送 (N)** (the **Send** button in the bottom-right corner) ships only items you explicitly staged — option/defer/reopen clicks and submitted text/notes across questions and visual feedback. Unsubmitted text left in a box is never sent by **发送 (N)** or **Finish**; it stays in its textarea until you submit it explicitly. Staged items clear only after the server accepts the Send; if sending fails, they stay staged for retry.

The **深入分析** (Explore) button next to a question's title goes to the agent the moment you click it; the pros and cons table for that question's options appears in the discussion panel when the agent is done.

New questions say how much attention they deserve: a Chinese **importance level** (可略读 / 检查一下 / 仔细决定 / 你来定) with a one-line reason; **级别与评分** in the header explains the levels with a rating legend. The question list puts careful and yours first within each round and labels only those two. Under each option a row of chips pairs a short axis label with a word rating (e.g. 体验好 / 风险差) in addition to green/yellow/red tints, so ratings never rely on color alone; the agent swaps in its own axes at the start only when those clearly do not fit the topic. A yours question is taste, so it shows the agent's **我的倾向** (lean) and no chips. The level pill, **级别与评分**, and the **术语** (terms) button hide when a session has no levels or terms.

### Visualize

**Visualize** in the header asks the agent for one picture of the design so far: an
interactive HTML prototype when the topic is a UI, an architecture or flow diagram
otherwise. When the topic is a change to an existing app, the prototype is drawn inside the
real page it changes, with the app's own look. Undecided parts are drawn from the
recommendations and marked "assumed".

Feedback you add there ships with your next Send and redraws it; a note that contradicts an
answered question reopens that question rather than silently changing your answer. Ordinary
answers and question discussions do not regenerate the visual or delay the next round.
When decisions change what it shows, it is marked stale (内容已过期); click **重新生成** to
include the latest decisions. Each redraw has a version number and a one-line change note.

The **使用子智能体绘制** (Use subagent) checkbox lives inside the header gear (⚙) menu and is
checked by default: the agent briefs a subagent so hundreds of lines of markup stay out of
the interview's context. The draw runs in the background, so Send keeps working while it
is drawn. Once the grilling is done, untick it to let the agent draw inline in its own
turn, which is faster at the cost of the markup landing in its context. The gear menu
hides when the grill is finished. Finish reconciles and copies the final visual next to
the design doc as `docs/<topic>-visual.html`.

### Finish

**完成访谈** (Finish interview) sends (after an inline confirm dialog), including the same pending items
as Send. The agent writes the design doc to the path shown in the header (default
`docs/<topic>-design.md` in your project) and keeps **the page server and the listening
loop running** so the document can be reviewed in the page.

The document is a self-contained development plan — summary, terms, background,
implementation plan (organized by **change unit**), risks and open questions. When the
plan changes code, each change unit must carry three hard requirements:

1. **Interface examples**: every changed/added interface shows concrete **request
   (入参) and response (出参) examples** in fenced code blocks (success plus changed
   error/boundary cases) alongside a field-diff table — never just DTO names or URLs.
2. **Code call trees**: `callstack` trees (signatures, verified `file:line`, and
   changed/new badges) sit **inside each change unit** — there is **no standalone
   "代码地图 / Code map" chapter** or flat file+line-number inventory list, since the
   detailed call trees already live in the design itself.
3. **Sequence & state diagrams**: `mermaid` fences for logic `sequenceDiagram` flows
   (including branch/error/timeout paths) and, whenever status lifecycles change, a
   `stateDiagram-v2` diagram plus a state transition table.

Two writing conventions also apply: **Chinese-first prose without Chinese-English mixing**
(headings, descriptions, table prose and diagram labels/state names are written in Chinese;
only exact code identifiers such as API paths, field names and signatures stay verbatim in
inline code or fences), and **bolded enum values** (`**…**` on enum values, statuses, modes and
error codes in prose and tables — `**中文名**（\`原值\`）` at first definition, bold Chinese state
names reused in transition tables and matched in `stateDiagram-v2`). Review-round edits keep
the same wording and bolding conventions.

Decisions shape the plan but are not restated in it: there is no decision log, no
ratings table, and no rejected-options section.

### Review the document

Once the interview finishes, a clean **review overview** card takes over the main area (hiding the discussion aside and the duplicate green banner; the unified footer stays as the review action bar), with **审阅设计文档 →** (Review design doc), an optional visual button, and read-only history access.

Everything lives in **one single-shell page** (`page.html`, no document iframe):

- Persistent **访谈问答 / 问答记录** and **设计文档** tabs sit in the header next to the topic; switching tabs (or pressing Esc in the document view when no overlay is open, or clicking browser **Back**) swaps the middle canvas and the left rail in place. DOM nodes are kept alive, so question scroll, draft text and document scroll survive view switches. Browser **Back/Forward** works between views, and the URL carries `#doc` or `?view=doc` (preserving any `t` LAN token).
- Direct links to `/doc` **302-redirect** to `/?view=doc` (preserving `t`). In-place document refreshes read JSON from **`/doc/fragment`** rather than reloading a separate page.
- In the **设计文档** view the left rail becomes the **table of contents** (h1–h4 with active-section highlight; on desktop always shown, on narrow screens opened from **☰ 目录**). The header **更多** menu holds raw-markdown and reload actions.
- The right rail keeps **AI 待你回答** (open review questions from `review.questions`) visible **across views**: you can read or answer a review follow-up even while looking at interview questions, and its **关联 QN** button jumps straight to the linked interview question. Once you jumped from a review card, **回到文档段落 / 回到文档对应段落** brings you back to the remembered document scroll position.
- The bottom bar shows **one primary interview/review action set at a time**: **发送 (N)** for interview items; **提交 N 条批注给 AI** when draft annotations exist; otherwise **确认文档并开始执行** (with a hint line explaining any lock reason).

Markdown — headings, lists, tables, code fences, call-stack trees and Mermaid diagrams — renders as a readable page with these behaviors. `mermaid` fences (`sequenceDiagram`, `stateDiagram-v2`, etc.) are rendered as SVG in the browser using a **locally vendored, offline Mermaid bundle** (`vendor/mermaid.min.js`, MIT license in `vendor/LICENSE.mermaid`, served from `/vendor/mermaid.min.js` and lazy-loaded only when diagrams exist); the raw source stays in a collapsible **Mermaid 源码** block for text-selection annotations, syntax errors fall back cleanly to the source code, and **放大** opens a full-screen view (Esc restores). Switching light/dark theme re-renders the SVGs to match:

- A left-hand **table of contents** lists h1–h4 headings with active-section highlighting; on desktop it is always visible (no dead toggle button). On narrow screens it opens from **☰ 目录**.
- The top bar stays minimal: back, title/path, listener status pill, narrow-screen TOC button, and a **更多** menu holding raw-markdown and refresh actions.
- Select text to add an annotation; draft cards can be edited or deleted. **Submitted cards have no edit/delete buttons.** Clicking a card's number or quote locates the passage without re-opening the selection toolbar, and unanchored cards show **锚点已失效**.
- Annotations are kept in this browser (per session) across reloads.
- When the file changes on disk, the page **reloads it in place automatically** if nothing is half-typed (preserving scroll position and showing a toast). When a composer or inline edit is open, it offers **加载最新版本**, which reloads in place while preserving your typed text.
- **提交 N 条批注给 AI** (Submit annotations) sends the drafts as one `doc-comments` action carrying each comment's section, quote, surrounding context and character offsets.
- Clear annotations are applied directly. For ambiguous annotations the agent follows the **grill-me** method: it gives a recommended answer first, then asks in an **AI 追问** panel (clickable options, quote click-to-highlight-locate, or free reply with Ctrl/⌘ + Enter). The confirm button stays locked until open questions, pending replies, and reopened interview questions clear.

#### Reconciling a settled interview answer (explicit reopen)

Interview answers and the document can disagree (for example, Q2 chose dynamic weights while a later document annotation suggests fixed weights). After Finish every question is read-only **by default**, so nothing silently rewrites a settled decision:

1. On a read-only interview card (or via a review question's **关联 QN** button) click **重新讨论此问题** and press **发送给 AI**. The page sends `{ "q": "q2", "type": "reopen" }`.
2. The agent sets that question to `status: "reopened"`, deletes its old `answer` (`answer: null` in the patch), and **leaves `finished` set**. Only reopened questions unlock their options, text box and discussion composer — every other answered question stays read-only.
3. While any question has `status: "reopened"`, **确认文档并开始执行** stays disabled with the reason shown.
4. The user picks a new answer (or types one) and sends `answer`. The agent updates `questions[].answer` (`status: "answered"`) **and edits the matching passage of the design document in the same turn**, saving it so mtime advances and the document view reloads the new version. The question becomes read-only again and confirmation unlocks once nothing else is pending.

Submitting annotations does **not** start development: the agent only revises the document
and grills unclear annotations. **确认文档并开始执行** locks after an annotation round
and stays locked until a revised document version is loaded and no review question or
pending answer remains.

The agent stays in the listening loop through the review, so submitting annotations or
answers does not need a manual resume. Only the page's **确认文档并开始执行** action ends that loop; every annotation round, review answer, page refresh,
empty annotation list, and wait timeout keeps the agent listening. If it was stopped,
crashed, or its turn ended early, the actions queue: run `/ask review` to pick the finished
session back up, replay the queued actions, revise the document, and keep the page server up.

### Confirm and start development

When the review is done and no draft annotations remain, click **确认文档并开始执行**
and confirm in the two-step modal. The page sends:

```json
{ "actions": [{ "type": "start-development", "doc": "docs/<topic>-design.md" }] }
```

Only then does the agent implement the confirmed document. This is the only signal that ends
the review listener and **immediately stops the ask background server** (the detached page
server started by `serve --detach` and any `wait` listener), via `server.mjs stop`. After sending the button reads **已提交执行指令**, and adding or submitting annotations is closed. If the agent was stopped, the action queues and the next `/ask review` replays it.

### Local demo mode (`--demo-ai`)

To click through the full loop without a real agent listening, start `serve` with `--demo-ai` (works with `--detach`). A built-in simulator consumes new sends: it briefly marks `agent.status` as `working`, updates the document/questions, and advances `agent.handled`, while status pills show **演示模式**. `doc-answer` marks the review question answered and appends a confirmation note near its quote; `doc-comments` appends a revision note to the referenced passage **while keeping the original quoted text** so existing anchors still resolve (and a very short/vague comment can spawn one sample follow-up when none is open). `reopen` sets that question to `reopened` and clears its answer without touching `finished`, and a subsequent `answer` on it also appends a sync note to the document so mtime advances. `start-development` only records a confirmation timestamp — it never starts real development or stops the server. Events already in `events.jsonl` at startup are treated as history (`handled` is aligned to `lastSeq`), so pre-seeded demo questions stay open for a visitor to click.

### Resume and queue status

To pick up an unfinished grill, in the same project:

```
/ask resume
```

If the agent crashed or was closed, sends made in the meantime are replayed on resume, and
the page tab you still have open reconnects on its own. Resume does not open a second tab; if
you closed yours, open the URL the agent prints.

An unfinished, reachable page shows **AI 未监听 · 发送将排队等待恢复** ("No agent is
listening · sends will queue") with a hollow amber dot when listener information confirms
inactivity and the agent is not marked as working. A send then reads **已发送 #N · 排队等待 AI**.
The warning is hidden when listener information is unavailable; its absence alone does not
guarantee that an agent is listening.

## Review protocol

The document review view and the agent exchange these actions through the normal Send channel (plus ordinary `reopen` / `answer` actions for post-finish interview reconciliation):

```json
{ "type": "doc-comments", "doc": "docs/x-design.md", "comments": [
  { "id": "c1", "section": "3. Data model", "quote": "selected text",
    "prefix": "text just before", "suffix": "text just after",
    "start": 1234, "end": 1250, "comment": "what to change",
    "createdAt": "ISO" } ] }
```

- `section` — nearest heading; `quote` — the selected rendered text; `prefix`/`suffix` —
  about 60 characters of context; `start`/`end` — character offsets in the rendered
  document.
- The agent locates the passage. When the marked content and requested change are clear, it
  edits only that part of the source and keeps everything else. It writes the file even when
  no text changed so the viewer can unlock the next round.
- When an annotation is unclear, the agent posts one grill-me-style review question into
  `state.review.questions` (recommendation first, then the question), instead of guessing.
- `doc-comments` by itself never changes interview questions, answers, or `finished`, and never
  starts coding. Post-finish changes to a settled interview answer go through explicit `reopen`
  (sets `status: "reopened"`, `answer: null`, keeps `finished`) followed by `answer` (updates the
  interview answer and syncs the document passage in the same turn).

The agent publishes a review question by patching `state.review.questions` (optionally with `"q": "q2"` to link an interview question); the single-shell page polls `/state` and sends the user's reply as:

```json
{ "type": "doc-answer", "id": "rq1", "answer": "the user's answer" }
```

- Only one question is `open` at a time; the agent applies the resolved change, marks it
  `answered`, and raises the next unclear annotation if any.
- `doc-answer` never starts coding.

```json
{ "type": "start-development", "doc": "docs/x-design.md" }
```

- `start-development` is the only action that starts implementation from the review page.
- The agent stops the ask background server right away (`server.mjs stop`), implements the
  document's scope, runs the project's tests, and reports what changed and what was verified.

The confirm button is gated in the browser:

| State | Button |
|---|---|
| Draft annotations exist | Primary button switches to **提交 N 条批注给 AI** (Submit N comments); confirm button hidden, hint explains drafts must be sent first |
| Annotations submitted, waiting for the revised doc | Disabled — hint says AI is revising and the new version will load automatically, or **等待文档更新…** |
| AI review question open or reply pending | Disabled — hint shows how many review questions remain or that the AI is processing the reply |
| Interview question reopened after Finish | Disabled — hint reports reopened question count until re-answered and synced to the doc |
| Revised document loaded, no drafts, no open question | Enabled — **确认文档并开始执行** (opens a two-step confirmation dialog) |
| Confirmation sent | Disabled — **已提交执行指令**; annotation input closed, ask server stopped (server stays up in `--demo-ai` mode) |

## Files

Session state lives outside your repo, so there is nothing to gitignore:

```
~/.ask/
  ui.json        global UI prefs shared by every grill (theme)
  sessions/<project-key>/<YYYYMMDD-HHMMSS>/
    state.json     written only by the agent, through `patch` (questions, recommendations, threads, status, review.questions)
    events.jsonl   appended only by the page, one line per Send
    server.json    url, port and pid of the running server
    listener.json  heartbeat written by a running `wait`
    serve.log      server output from `serve --detach`
    visual.html    the prototype or diagram, served at /visual
```

`<project-key>` is the git common root of the project with slashes turned into dashes, so
every worktree of a repo sees the same sessions; outside git it is the working directory.
`ASK_HOME` overrides `~/.ask`.

In this repo: `server.mjs` (the server and CLI), `page.html` (the unified interview +
document-review shell), `markdown.mjs` + `markdown-doc.mjs` (inline and block
markdown, including the `callstack` call-tree and `mermaid` diagram blocks), `vendor/`
(the offline Mermaid UMD bundle and its MIT license), `SKILL.md` (the prompt the agent
follows), `test/`, and `design/` + `docs/design.md` (how it was designed). The document
routes are `/` (single shell with server-injected `BOOT` document HTML/path/mtime/session),
`/vendor/mermaid.min.js` (vendored offline Mermaid script), `/doc` (302 redirect to `/?view=doc`, preserving `t`), `/doc/fragment` (JSON `{ session,
exists, path, title, mtimeMs, html }` for in-place reloads), `/doc/raw` (source markdown) and
`/doc/meta` (existence and mtime). `doc.html` has been retired and removed. `design/record-demo.mjs` re-records the GIF above by driving the real
page; it needs Playwright and `ffmpeg`.

## Server commands

```
node server.mjs new      --topic T [--doc P]                  create a session, print its folder
node server.mjs serve    --session DIR [--port N] [--host ADDR | --lan] [--open | --open-command P] [--detach] [--demo-ai]
                                                          serve the page; print one line per Send
                                                          (--detach: in the background, output in serve.log; --demo-ai: built-in mock AI loop)
node server.mjs sessions [--all]                               list this project's sessions
node server.mjs pending  --session DIR                         print sends past agent.handled
node server.mjs wait     --session DIR [--after N] [--timeout S]  block until the next send (exit 3 on timeout)
node server.mjs url      --session DIR [--timeout S] [--all]   print the running server's url (--all adds the LAN URL)
node server.mjs stop     --session DIR                         stop the running server for this session (verifies pid and session), clear listener.json
node server.mjs patch    --session DIR [--file P]              apply a JSON patch (stdin or P) to state.json
```

`patch` merges by the rules in `SKILL.md` ("Patching state.json"). A bad patch exits
non-zero and leaves the file untouched; a good one prints one short summary line, never the
state.

## Network and security

Loopback is the default. Pass `--lan` when you answer from a second machine on the same
network: the server listens on the LAN interface and `url` prints the LAN address next to
localhost. Without `--lan` no LAN socket opens, so a grill never reaches beyond its own
machine by accident. LAN mode mints a random per-serve token and puts it in the LAN URL
(`http://<ip>:<port>/?t=<token>`); every request from a non-loopback address needs it,
including `/`, `/doc`, `/state`, `/visual`, `/events`, and `/send`. Treat the LAN URL like a
password: anyone with it can read the session and send to the agent. The token is fresh on
every serve.

`--open` opens the live page in a browser once the server is listening. The skill passes it
when it starts a grill, not on resume (your open tab reconnects) and not with `--lan` (you
answer from the other machine). It is best effort: without a usable opener a one-line note
goes to stderr, the server keeps running, and stdout carries the same ready-then-sends lines
as ever. `--open-command P` runs `P` with the URL as its argument instead of the OS opener.

`--detach` runs the same server in the background with its output in `serve.log`, prints its
ready line once it listens, and exits. Every other flag goes to the background server, so
`--open` opens the page once, from it. A server already running for the session is reported
with `"already": true` instead of doubled, and opens nothing.

By default `serve` listens on 127.0.0.1. Every route requires a Host header matching
`127.0.0.1:<port>`, `localhost:<port>` or `[::1]:<port>` (case-insensitive), or the host of a
URL the server printed (the LAN URL, or the `--host` address); other values receive 403.
This prevents DNS rebinding from reading the session. In LAN mode a request from a
non-loopback address that carries a valid token may use any Host, so the page also works
opened as `http://<name>.local:<port>/?t=<token>`; a loopback request never gets that pass.
The port is required: avoid `--port 80`, since browsers omit that default port from Host and
are refused. Local clients such as curl remain trusted: POSTs without an Origin header are
allowed after the Host check.

`/visual` is sent with `Content-Security-Policy: sandbox allow-scripts`: its scripts run
with an opaque origin, even when opened in a separate tab. They cannot read the grill's
session responses or submit an accepted Send. POST bodies over 1 MB on `/send` and `/theme`
are refused with 413.

## Tests

```sh
node --test test/server.test.mjs
PLAYWRIGHT_PKG=/path/to/node_modules/@playwright/test/index.mjs node test/page.e2e.mjs
PLAYWRIGHT_PKG=/path/to/node_modules/@playwright/test/index.mjs node test/manual-visual.e2e.mjs
PLAYWRIGHT_PKG=/path/to/node_modules/@playwright/test/index.mjs node test/subagent-toggle.e2e.mjs
PLAYWRIGHT_PKG=/path/to/node_modules/@playwright/test/index.mjs node test/listener.e2e.mjs
PLAYWRIGHT_PKG=/path/to/node_modules/@playwright/test/index.mjs node test/doc-review.e2e.mjs
PLAYWRIGHT_PKG=/path/to/node_modules/@playwright/test/index.mjs node test/unified-review.e2e.mjs
```

The browser checks need Playwright with Chromium; point `PLAYWRIGHT_PKG` at an existing
install or run them with `@playwright/test` installed next to the repo. They start a real
server on a throwaway session:

- `page.e2e.mjs` — explicit input-then-submit buttons, unsubmitted text never auto-shipped, reload, send retry, working state, server restart, finished overview.
- `unified-review.e2e.mjs` — single-shell view tabs without a document iframe, cross-view review follow-up queue and linked-question jump, explicit reopen loop keeping `finished` and syncing the doc, anchor-preserving return, single Esc priority, and legacy localStorage draft compatibility.
- `manual-visual.e2e.mjs` — explicit regeneration and sandbox isolation.
- `subagent-toggle.e2e.mjs` — both drawing modes, the choice at Send time, persistence.
- `listener.e2e.mjs` — the "AI 未监听" indicator appearing, clearing, and returning.
- `doc-review.e2e.mjs` — opens the doc from the interview overview, renders block markdown,
  selects text with the mouse, adds/edits/submits annotations, checks the `doc-comments`
  payload, reloads, verifies both auto in-place reload and manual reload preserving unsaved input, verifies the confirm lock/unlock
  states and two-step confirm modal, sends `start-development`, and blocks annotations after confirmation.

Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to point Playwright at an installed Chromium binary when the default browser download is absent.

Set `ASK_EVIDENCE_DIR` to save screenshots and send evidence from these checks.

## License and attribution

MIT. This project is a derivative of
[grill-with-ui](https://github.com/jasonku09/grill-with-ui) by jasonku09; see
[Origin and acknowledgements](#origin-and-acknowledgements). The original copyright notice
is retained in [LICENSE](LICENSE).
