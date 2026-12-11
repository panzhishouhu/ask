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

- the post-finish document review page (`/doc`) with Word-style annotations, numbered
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
  ├─ 3. Review      /doc → select text → annotate → submit
  │                 AI revises the doc only and keeps listening
  │                 reload the new version, review again (repeat as needed)
  └─ 4. Confirm     click Confirm document and start implementation
                    → start-development action → AI implements the approved doc
```

Three rules keep the phases apart:

- **Annotations only revise the document.** A `doc-comments` send never starts coding, even
  if every comment is small or the annotation list is empty afterwards.
- **The confirm button locks per review round.** After submitting annotations it stays
  disabled until a revised document version is loaded, so the user always reviews the
  changes before approving.
- **Only an explicit confirmation starts development.** The page's
  **Confirm document and start implementation** button sends `start-development`; an explicit
  request in the terminal works too. It is also the only action that ends the review
  listener: every annotation round returns to waiting.
  Silence, an empty annotation round, or a finished-looking document does not.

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
Staged actions and typed drafts survive a reload.

**Send N to Agent** (⌘↩) ships staged actions together with text left in any question's
discussion or the visual feedback box, including questions you navigated away from. These
notes count toward the Send total and can enable Send on their own. A free-text answer is
sent only once staged (**Stage text**, or ⌘↩ in its box); until then it stays in its box,
does not count toward Send, and the footer names the question in a warning. If sending
fails, carried notes remain staged and removable.

**Explore deeper** next to a question's title goes to the agent the moment you click it; the
pros and cons table for that question's options appears in the discussion panel when the
agent is done.

New questions say how much attention they deserve: an **importance level** (Skim, Check,
Decide carefully, or Your call) with a one-line reason; **Levels** in the header explains
them. The question list puts Decide carefully and Your call first within each round and
labels only those two. Under each option a row of chips rates it on user experience,
technical correctness, risk, and cost (green good, yellow mixed, red poor), so the
trade-offs read at a glance; the agent swaps in its own axes at the start only when those
clearly do not fit the topic. A Your-call question is taste, so it shows the agent's
**My lean** and no chips. Older questions without a level show no pill; **Levels** is hidden
when no question has a level.

### Visualize

**Visualize** in the header asks the agent for one picture of the design so far: an
interactive HTML prototype when the topic is a UI, an architecture or flow diagram
otherwise. When the topic is a change to an existing app, the prototype is drawn inside the
real page it changes, with the app's own look. Undecided parts are drawn from the
recommendations and marked "assumed".

Feedback you add there ships with your next Send and redraws it; a note that contradicts an
answered question reopens that question rather than silently changing your answer. Ordinary
answers and question discussions do not regenerate the visual or delay the next round.
When decisions change what it shows, it is marked **Out of date**; click **Regenerate** to
include the latest decisions. Each redraw has a version number and a one-line change note.

**Use subagent** is checked by default: the agent briefs a subagent so hundreds of lines of
markup stay out of the interview's context. The draw runs in the background, so Send keeps
working while it is drawn. Once the grilling is done, untick it to let the agent draw inline
in its own turn, which is faster at the cost of the markup landing in its context. The
checkbox hides when the grill is finished. Finish reconciles and copies the final visual
next to the design doc as `docs/<topic>-visual.html`.

### Finish

**Finish grill** sends at once (after an inline confirm), including the same pending items
as Send. The agent writes the design doc to the path shown in the header (default
`docs/<topic>-design.md` in your project) and keeps **the page server and the listening
loop running** so the document can be reviewed at `/doc`.

The document is a self-contained development plan — summary, terms, background,
implementation plan, risks and open questions. When the plan changes code, the
implementation plan opens with a **code map**: the affected call chains with signatures,
locations and changed/new markers. Decisions shape the plan but are not restated in it:
there is no decision log, no ratings table, and no rejected-options section.

### Review the document

Once the document exists, an **Open design document** button appears in the header (and in
the finished banner). It opens `/doc`, which renders the markdown — headings, lists, tables,
code fences and call-stack code maps — as a readable page.

- Select text to add an annotation; edit or delete annotations in the right-hand panel.
- Each annotation gets the same number in the text and in the panel. Click a card's number
  and the document scrolls that passage to 20% down from the top of the document area.
- Annotations are kept in this browser (per session) across reloads.
- When the file changes on disk, the viewer offers **Load latest version**.
- **Submit annotations to AI** sends the drafts as one `doc-comments` action carrying each
  comment's section, quote, surrounding context and character offsets.

Submitting annotations does **not** start development: the agent only revises the document.
The **Confirm document and start implementation** button locks after an annotation round
and stays locked until a revised document version is loaded; refresh, review the changes,
and add another round or confirm.

The agent stays in the listening loop through the review, so submitting annotations does not
need a manual resume. Only the page's **Confirm document and start implementation** action
ends that loop; every annotation round, page refresh, empty annotation list, and wait timeout
keeps the agent listening. If it was stopped, crashed, or its turn ended early, the actions
queue: run `/ask review` to pick the finished session back up, replay the queued actions,
revise the document, and keep the page server up.

### Confirm and start development

When the review is done and no draft annotations remain, click
**Confirm document and start implementation**. The page sends:

```json
{ "actions": [{ "type": "start-development", "doc": "docs/<topic>-design.md" }] }
```

Only then does the agent implement the confirmed document, and this is the only signal that
ends the review listener. After the click the button reads **Start command submitted**, and
adding or submitting annotations is closed. If the agent was stopped, the action queues and
the next `/ask review` replays it.

### Resume and queue status

To pick up an unfinished grill, in the same project:

```
/ask resume
```

If the agent crashed or was closed, sends made in the meantime are replayed on resume, and
the page tab you still have open reconnects on its own. Resume does not open a second tab; if
you closed yours, open the URL the agent prints.

An unfinished, reachable page shows **No agent is listening · sends will queue until it
resumes** with a hollow amber dot when listener information confirms inactivity and the
agent is not marked as working. A send then reads **Sent #N · queued until an agent
listens**. The warning is hidden when listener information is unavailable; its absence alone
does not guarantee that an agent is listening.

## Review protocol

The review page and the agent exchange two actions through the normal Send channel:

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
- The agent locates the passage, edits only that part of the source, and keeps everything
  else. It writes the file even when no text changed so the viewer can unlock the next
  round.
- `doc-comments` never changes questions, answers, or `finished`, and never starts coding.

```json
{ "type": "start-development", "doc": "docs/x-design.md" }
```

- `start-development` is the only action that starts implementation from the review page.
- The agent implements the document's scope, runs the project's tests, and reports what
  changed and what was verified.

The confirm button is gated in the browser:

| State | Button |
|---|---|
| Draft annotations exist | Disabled (unsubmitted comments) |
| Annotations submitted, waiting for the revised doc | Disabled — **Waiting for the revised document** |
| Revised document loaded, no drafts | Enabled — **Confirm document and start implementation** |
| Confirmation sent | Disabled — **Start command submitted**; annotation input closed |

## Files

Session state lives outside your repo, so there is nothing to gitignore:

```
~/.ask/
  ui.json        global UI prefs shared by every grill (theme)
  sessions/<project-key>/<YYYYMMDD-HHMMSS>/
    state.json     written only by the agent, through `patch` (questions, recommendations, threads, status)
    events.jsonl   appended only by the page, one line per Send
    server.json    url, port and pid of the running server
    listener.json  heartbeat written by a running `wait`
    serve.log      server output from `serve --detach`
    visual.html    the prototype or diagram, served at /visual
```

`<project-key>` is the git common root of the project with slashes turned into dashes, so
every worktree of a repo sees the same sessions; outside git it is the working directory.
`ASK_HOME` overrides `~/.ask`.

In this repo: `server.mjs` (the server and CLI), `page.html` (the interview page),
`doc.html` (the document-review page), `markdown.mjs` + `markdown-doc.mjs` (inline and block
markdown, including the `callstack` code-map renderer), `SKILL.md` (the prompt the agent
follows), `test/`, and `design/` + `docs/design.md` (how it was designed). The document
routes are `/doc` (rendered review page), `/doc/raw` (source markdown) and `/doc/meta`
(existence and mtime). `design/record-demo.mjs` re-records the GIF above by driving the real
page; it needs Playwright and `ffmpeg`.

## Server commands

```
node server.mjs new      --topic T [--doc P]                  create a session, print its folder
node server.mjs serve    --session DIR [--port N] [--host ADDR | --lan] [--open | --open-command P] [--detach]
                                                          serve the page; print one line per Send
                                                          (--detach: in the background, output in serve.log)
node server.mjs sessions [--all]                               list this project's sessions
node server.mjs pending  --session DIR                         print sends past agent.handled
node server.mjs wait     --session DIR [--after N] [--timeout S]  block until the next send (exit 3 on timeout)
node server.mjs url      --session DIR [--timeout S] [--all]   print the running server's url (--all adds the LAN URL)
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
```

The browser checks need Playwright with Chromium; point `PLAYWRIGHT_PKG` at an existing
install or run them with `@playwright/test` installed next to the repo. They start a real
server on a throwaway session:

- `page.e2e.mjs` — staging, reload, send, working state, server restart, finished state.
- `manual-visual.e2e.mjs` — explicit regeneration and sandbox isolation.
- `subagent-toggle.e2e.mjs` — both drawing modes, the choice at Send time, persistence.
- `listener.e2e.mjs` — "No agent is listening" appearing, clearing, and returning.
- `doc-review.e2e.mjs` — opens the doc from the interview page, renders block markdown,
  selects text with the mouse, adds/edits/submits annotations, checks the `doc-comments`
  payload, reloads, follows document updates, verifies the confirm button's lock/unlock
  states, sends `start-development`, and blocks annotations after confirmation.

Set `ASK_EVIDENCE_DIR` to save screenshots and send evidence from these checks.

## License and attribution

MIT. This project is a derivative of
[grill-with-ui](https://github.com/jasonku09/grill-with-ui) by jasonku09; see
[Origin and acknowledgements](#origin-and-acknowledgements). The original copyright notice
is retained in [LICENSE](LICENSE).
