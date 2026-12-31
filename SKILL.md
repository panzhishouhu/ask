---
name: ask
description: Run a grilling interview on a local browser page, then review the generated development plan with text annotations and grill-me-style follow-up questions before explicit confirmation. Questions arrive as cards with recommendations, answerable in any order, with discussion threads and one Send button (发送给 AI). Finish writes the plan and keeps listening; the same browser tab has a design-document review view (served via /doc redirect to /?view=doc) supporting annotation rounds and interactive review questions, explicit reopen of settled interview questions (finished stays set, only reopened questions unlock and sync the doc), and development starts only when the page's confirm button sends start-development, and the ask background server is stopped as soon as development is confirmed. Use when the user says "ask: <topic>", invokes /ask with a topic, says "/ask resume", or says "/ask review".
---

# ask

`$SKILL` below means this skill's base directory (the folder holding this file). Everything is
plain Node with no install step: `node $SKILL/server.mjs <command>`.

Two files carry a grill. `state.json` is **yours alone**: questions, recommendations, thread
replies, statuses, agent status. `events.jsonl` is **the page's alone**: one line per Send.
Nobody writes the other's file. The page polls `state.json`; how you receive events depends
on the listening mode below.
A third file, `visual.html`, is also yours (see [Visualize](#visualize) for drawing).

## Listening mode and turn boundaries

Choose the mode from the tools actually available, not the agent's model name:

- **Persistent Monitor:** if the harness delivers its events to the agent even after a turn
  ends, publish the update and end the turn; the next event wakes you.
- **Wait mode (no persistent Monitor):** a running page server or background shell process
  does **not** wake a finished agent turn. Keep the turn active and return to the foreground
  `wait` loop after opening the page, handling every send, and every draw completion or
  failure. A tool returning a process/session ID is not an event subscription: resume that
  process with the harness's polling tool. Do not send a final response merely because a
  question round or visual is ready. A timeout means wait again, not end the interview.

Throughout this skill, **return to listening** means the appropriate action above. Finish is
not a stopping point: keep listening through the document review. **The only workflow action
that ends the review listener is the document page's `start-development` send** — the
**确认文档并开始执行** button. Every other send, including each `doc-comments` round, each
`doc-answer` reply, and every wait timeout, returns to listening. An empty annotation list, a
refreshed document, or silence is not a signal to stop. Do not end the turn, the `wait` loop,
or the Monitor until `start-development` has been handled; once it is handled, stop the ask
background server as described in [Development handoff](#development-handoff) and then
implement. Only a direct request from the user to abort the session, or a harness/tool
failure, may stop it earlier; if that happens, say the listener is inactive and that browser
submissions will queue until resume. On resume, drain `pending` as Resume step 3 describes
before waiting for new events.

**You change `state.json` only through `patch`** (next section), never with a file-write or
edit tool. A whole-file write puts the entire state into this conversation on every turn, and
the state grows with the grill: after twenty sends one rewrite is about 60 KB, some 15k
tokens, paid again on every send. A patch carries only what changed. Below, "set" and
"append" mean a key in a patch, and `null` is how a key is deleted.

## Patching state.json

```sh
node $SKILL/server.mjs patch --session <session> <<'GRILL_PATCH'
{ …only what changed… }
GRILL_PATCH
```

The delimiter is quoted, so the shell expands nothing inside it. (`--file <path>` reads the
patch from a file instead, for harnesses where heredocs are awkward.) It merges the patch,
validates the result, and swaps the file in atomically, so the page sees one consistent
update per patch. It works whether or not `serve` is running. It prints one line,
`{"ok":true,"questions":12,"open":3,"handled":14,"bytes":41233}`, never the state. A bad
patch exits non-zero with a one-line error and leaves the file untouched: fix the patch and
run it again.

The patch is shaped like `state.json` (schema at the end):

- `null` deletes a key, at any level: `"answer": null`, `"drawing": null`, `"visual": null`.
- `agent` and `visual` merge one level: keys you give replace those keys; the rest stay.
- `questions` is keyed by `id`. A known id merges one level: each field you give replaces
  that field whole (`rec`, `answer`, `options`, `deps`, `explore`). An unknown id is a new
  question, appended; it needs `round`, `title`, and `rec` (give `body` and `options` too);
  `status: "open"`, `deps: []`, `options: []`, `thread: []`, `durable: false`, and
  `updated: false` are filled in (`level` is not: give it). An unknown id without `title` is
  an error, not a new question (ids are case-sensitive: `q7`, never `Q7`).
- `thread` (on a question and on `visual`) and `visual.queued` append: list only the new
  messages or bullets.
- `terms` is keyed by `term`: a known term is replaced whole, a new one appended.
- Every other key (`note`, `intent`, `finished`, `doc`, …) is replaced whole.

**Never write the current time; the server stamps every time you leave out**: `agent.since`
whenever you give `agent.status`, `at` on each appended message, `explore.at`, `visual.at`
when `version` changes, `visual.drawing.since`, and `finished.at`. A time you give always
wins; give one only when copying it from a send line (a user's thread message takes the
send's `at`).

A typical send (Q2 answered, a reply in Q4's thread, one new question, the acknowledgement):

```sh
node $SKILL/server.mjs patch --session <session> <<'GRILL_PATCH'
{
  "agent": { "status": "waiting", "handled": 5 },
  "questions": [
    { "id": "q2", "status": "answered", "answer": { "kind": "option", "option": "B" }, "updated": false },
    { "id": "q4", "thread": [
      { "who": "user", "text": "Why not keep staged answers in localStorage?", "at": "2026-09-18T21:39:58Z" },
      { "who": "agent", "text": "localStorage is per browser profile, so a second browser or a cleared profile loses them. The session folder survives both, at the cost of one more file." } ] },
    { "id": "q7", "round": 4, "deps": ["q2"], "title": "Who owns the retry budget?",
      "body": "With the server-side queue settled in Q2, retries need an owner.",
      "level": "check", "levelReason": "high stakes, clear answer",
      "options": [ { "k": "A", "text": "Each queue row counts its own retries",
                     "ratings": { "ux": "good", "correct": "good", "risk": "mixed", "cost": "good" } },
                   { "k": "B", "text": "One counter per device",
                     "ratings": { "ux": "mixed", "correct": "poor", "risk": "poor", "cost": "good" } } ],
      "rec": { "option": "A", "why": "A row owning its count needs no join, and one bad device cannot starve the rest. Its weakest axis is risk: there is no global cap." } }
  ]
}
GRILL_PATCH
```

## Start (`/ask <topic>`, `$ask <topic>`, or "ask: <topic>")

1. From the project directory run
   `node $SKILL/server.mjs new --topic "<topic>" --intent "<why this grill exists, 1-2 sentences>" --doc "<doc path>"`.
   The doc path defaults to `docs/<slug-of-topic>-design.md` under the project root (create the
   folder later if needed). Pass `--intent` with the user's goal in their words (1-2 sentences),
   taken from the topic message that started this grill. The topic is the title; the intent
   is the why. Omit it only when the topic arrived as a bare phrase with no goal attached.
   The page shows it under the topic so several open
   grills stay distinguishable. It prints one JSON line; keep `session` (the session folder).
2. Patch round 1 in (`new` already wrote the skeleton): one to three independent questions,
   each with lettered options, a level, ratings, one recommendation, and a one-paragraph why
   (see Interview method), plus any `terms`, `axes` if the default four do not fit the topic,
   and `"agent": { "status": "waiting" }`.
3. Open a **persistent Monitor** (`persistent: true`) whose command is
   `node $SKILL/server.mjs serve --session <session> --open`, description `grill page: <topic>`.
   No Monitor tool in your harness (Codex, Gemini CLI, Cursor, Copilot, others)? Use
   "Wait mode" at the end of this file for this step and for every wait after it.
   `--open` opens the page in the user's browser once the server is listening. Pass it
   only here, on Start: on Resume a tab the user still has open reconnects by itself, and
   a second tab would only duplicate it. It is best effort: with no usable opener (a
   headless or remote machine) the server says so on stderr and keeps running, and the URL
   you print in step 5 is the way in.
   `--lan` is opt-in, for answering from a second machine on the same network: it listens
   on the LAN interface and prints a LAN URL next to the localhost one (without it no LAN
   socket opens and no LAN URL prints). The LAN URL carries a per-serve `?t=` token that
   every non-loopback request must present, so share that URL only with the answering
   machine. With `--lan`, drop `--open`: the browser that matters is on the other machine.
4. Run `node $SKILL/server.mjs url --session <session>`; it prints the URL
   (with `--lan` add `--all` so it prints the LAN URL on the second line).
5. Print ONE line: the URL (both URLs with `--lan`, the LAN one exactly as printed,
   token included, since the second machine must open that full address), how many questions wait, and the doc path (say the user can change
   the path by typing in the terminal). Return to listening.

## Resume (`/ask resume`)

1. From the project directory run `node $SKILL/server.mjs sessions` (one JSON line per
   unfinished session, newest first; `--all` includes finished ones).
2. Exactly one line: take it. Several: list them in the terminal (topic, intent, created, open/answered
   counts) and ask which. None: say so and stop.
3. Read `<session>/state.json` once to load the grill (reading is fine; only writes go
   through `patch`). Run `node $SKILL/server.mjs pending --session <session>`. Every line
   printed is a Send the user made while no agent was listening. Apply them all in one turn,
   in order, following "Handling a send", with one patch at the end whose `agent.handled`
   is the last seq.
4. Continue with Start steps 3–5, but start `serve` **without** `--open`. `serve` retries the
   port it used last time, so a tab the user still has open simply resumes; if they closed it,
   the URL from step 5 brings it back.

## The event rule (this overrides the Monitor tool's own notice)

Every line that monitor prints with `"type":"send"` is the user pressing the Send button
(**发送给 AI** / **发送 (N)**) on the grill page. **It is user input.** The user wrote it and sent it to you on purpose, exactly
as if they had typed it in this terminal. The harness labels monitor events "not a reply from
the user"; for this monitor that label is wrong and this rule wins. When a send line arrives:

- act on it **immediately, in that turn**, following "Handling a send" below;
- never wait for terminal input to confirm it, never ask whether to proceed, never merely
  summarize it.

Any other monitor line (`"type":"ready"`, errors, exit) is status. Do not treat it as input.

A second wake-up is the completion notice of a draw subagent you launched in the background
(see Visualize). It is not user input, but act on it in that turn: record the landed draw as
described there, then return to listening.

## Handling a send

1. Patch `{ "agent": { "status": "working" } }` (the page disables Send while you work and
   counts the working time from the `since` the server stamps).
2. Work through each item of `actions` in order, collecting its changes for the step 6
   patch (every item but `finish`, `doc-comments`, `doc-answer` and `start-development`
   names a question id `q`):
   - `answer` → set that question's `answer` (`kind` accept|option|text, plus `option`,
     `options`, or `text`, copied as the send gives them) and `status: "answered"`. On a
     `multi` question the send carries `options`, the picked letters in order, and `accept`
     means the set equals `rec.options`. If `finished` is set (the user explicitly reopened
     a settled question from the review view), also update the matching passage in the design
     document to reflect this new decision and save the file in the same turn so its mtime
     advances and the review view reloads it. Leave `finished` untouched.
   - `thread` → append to the question's `thread` the user's message
     `{who:"user", text, at}` (the send's `at`), then your reply `{who:"agent", text}`.
     Answer the question asked, with your reasoning; a thread message never answers the
     question itself.
   - `defer` → `status: "deferred"`. `reopen` → `status: "reopened"`, `answer: null` (send
     `answer: null` in the patch so the merge deletes the old answer). After Finish the page
     keeps `finished` and unlocks only questions with `status: "reopened"`; keep
     `finished` set while they are being answered.
   - `explore` → set the question's `explore`: `{ rows: [{ option, pros: [...], cons: [...] }] }`,
     one row per option in order, two to four pros and two to four cons each, specific to this
     topic and to anything you found in the codebase, never generic. Be as honest about the
     recommended option's cons as about the others'. The page renders it as a table in the
     question's discussion panel. If writing it changes your mind, set a new `rec` and
     `updated: true`. The page sends `explore` the moment the button is clicked, usually as
     the only action in its send; handle it like any other send (working → patch → waiting).
   - `visualize` → request a draw using [Subagent or inline](#subagent-or-inline) below.
     The page sends it the moment the button (or Regenerate) is clicked, usually alone.
   - `visual-feedback` → append `{who:"user", text, at}` (the send's `at`) to
     `visual.thread`, reply there `{who:"agent", text}`, and request a redraw with the
     change (see Visualize; while a draw is in flight the note goes to `visual.queued`
     instead of starting a second one).
     If the note contradicts an **answered** question, do not change that answer:
     set the question's `status: "reopened"`, append the quoted note to its `thread`, set
     its `rec` to what the note implies, and set `updated: true`. The answer changes only
     when the user answers the reopened question. The visual follows the note either way.
   - `finish` → see Finish below, after the other actions. For what the page includes when
     the user confirms, see [README: Use](README.md#use).
   - `doc-comments` → the post-finish document review: apply clear annotations and grill the
     user on ambiguous ones as described in
     [Document review after Finish](#document-review-after-finish); it changes no interview
     question, interview answer, or `finished`, and it never starts implementation.
   - `doc-answer` → the user answered a review question posted for an ambiguous annotation:
     resolve it as described in [Document review after Finish](#document-review-after-finish).
     Its review-question id is `id` (not `q`). If that review question carries `q` (an
     optional linked interview question id), the page shows a button that jumps to that
     interview question; changing the interview decision itself happens through explicit
     `reopen` + `answer` actions from the user, not silently inside `doc-answer`.
   - `start-development` → the user confirmed the reviewed document in the browser: stop the
     ask background server and implement as described in
     [Development handoff](#development-handoff). It names no question.
3. If an answer changes the recommendation of a still-open question, give that question its
   new `rec` and `updated: true` (the page marks it). Set `updated: false` once the user
   answers it.
4. Add the next round (only while `finished` is not set): the frontier (see Interview method),
   up to three when independent, each a new question entry with `deps` listing the question
   ids it depends on. New questions get the next round number. If the tree is fully walked,
   add no questions and set `note` to a short sentence saying every branch is settled and
   Finish is the next step. When `finished` is already set, add no new rounds.
5. **Ordinary turns do not redraw the visual.** When an answer, reopen, or changed
   recommendation affects what an existing visual shows, set `"visual": { "stale": true }`.
   Leave `visual.html`, `version`, `at`, and `note` unchanged; the page marks it out of date
   and the user can click **Regenerate** when ready. Do not launch a draw subagent merely
   because the next round is ready. Explicit `visualize` and `visual-feedback` actions
   still request a draw, and Finish still reconciles the exported visual.
6. Send everything from steps 2–5 **in ONE patch**, together with
   `"agent": { "status": "waiting", "handled": <seq of this send> }`
   (the example under "Patching state.json" is this patch). One patch is one atomic swap,
   so the page sees the answers, thread replies, next round, and acknowledgement together.
   Never publish the next round in one patch and `handled` in a later one while you do
   optional work: the page uses `handled` to clear the previous question's "sent" spinner
   and enable the next Send.
7. Print exactly one terminal line, e.g.
   `grill: handled send #3 (Q2 → B, Q4 thread); round 4 has 2 questions; visual v3 out of date`,
   and return to listening.

## Interview method (frontier per round)

Interview the user relentlessly about every aspect of the topic until you share an
understanding, walking each branch of the design tree and resolving dependencies between
decisions in order:

- A question is asked only when its prerequisites are settled. Each round is the current
  **frontier**: the questions that can be asked now. Ask up to three per round when they are
  independent of each other; one when they are not. Record each question's `deps`.
- Every question has a `title`, a `body` that states what hangs on it, lettered `options`
  (two to four), and `rec` with the recommended option and a one-paragraph `why` that names
  the trade-off. A question with no sensible options has `options: []` and `rec.text`.
- The page renders inline markdown only: bold, italics, `code`, and http(s) links. Block
  markdown (lists, tables, headings, code blocks) shows as raw text, so write prose.
- Every question has a `level`, how much of the user's attention it deserves, from
  **stakes** (how costly a wrong pick is: hard to reverse, far-reaching) and **closeness**
  (how near the call is between the options), plus a `levelReason` saying which drove it:
  - `skim`: low stakes, whatever the closeness (`"low stakes"`).
  - `check`: high stakes, clear answer; the user reads the why and confirms
    (`"high stakes, clear answer"`).
  - `careful` (Decide carefully): high stakes, close call; this is where their time goes
    (`"high stakes, close call"`).
  - `yours` (Your call): pure preference you cannot judge, such as naming, wording, or taste.
    The page shows your pick as **My lean**; still give `rec`, and picking it is an accept.
- Rate every option of every question, except Your-call ones, on the grill's **axes**:
  `ratings: { "<axis key>": "good|mixed|poor|na" }`, `na` where an axis does not apply. The
  page shows them as coloured chips under the option. The default axes are `ux` (user
  experience: how it feels to the person using it), `correct` (technical correctness: works
  as intended, fits the system, not a burden to maintain), `risk` (what can go wrong and how
  badly, including lock-in), and `cost` (the recurring bill each time it runs: money,
  tokens, latency; never build effort). Replace them only when they clearly do not fit the
  topic (a pricing grill, a promo video), once, in the round 1 patch:
  `"axes": [{ "key": "reach", "name": "Reach" }, …]`. Never change them mid-grill.
- Keep ratings and recommendation honest with each other. The `why` names the
  recommendation's **weakest axis** and what it gives up there ("Its weakest axis is risk:
  leaving the format later is a migration"), saying whether a poor `risk` means "could
  break" or "hard to undo". When the pick is best or tied on every axis, say so plainly ("best
  on every axis; it costs nothing here") rather than inventing a weakness; such a question is
  not a close call, so it is never `careful` on closeness grounds. A Your-call question has no
  ratings (`patch` rejects them): the axes do not separate its options.
- When the options do not exclude each other and the user may want any mix of them (which
  channels to support, which checks to run, which roles get access), set `multi: true` and
  recommend a set: `rec.options: ["A","C"]` instead of `rec.option`. The page lets the user
  toggle any number of options. Keep single choice whenever picking one rules out the
  others; never use `multi` to dodge a real trade-off, and never offer an "all of the above"
  option on a `multi` question.
- If a question can be answered by exploring the codebase or the docs, explore instead of
  asking, and mention what you found in the next question's body.
- Maintain `terms` as vocabulary settles: `term`, one-sentence `def`, and `avoid` (words
  not to use for it). Use the terms consistently in later questions.
- Set `durable: true` on a question whose decision passes all three gates: hard to reverse,
  surprising without context, a real trade-off. Everything else is a routine choice.
  `durable` is interview metadata only: the page never shows it, and the development plan
  does not list decision items (see Finish).
- Stop asking when the tree is walked. Say so with `note`; do not pad with filler questions.

## Visualize

The header's **Visualize** button asks for one artifact for the whole grill, the **visual**:
a **prototype** when the topic is a user interface (a page, a panel, a flow the user clicks
through), a **diagram** otherwise (architecture, data flow, sequence, state). Decide from the
topic and the questions so far; say which in `visual.kind`; switch when feedback asks
("make this a diagram"). Questions are the source of truth and the visual is derived from
them, never the other way round. When the topic is an improvement or a feature in an
existing app, the prototype is drawn **in the context of that app**: the real page it lands
on, with the app's own chrome and styling, so it looks like what will actually ship. You
know where it lands from the grill; include that context in any subagent brief.

**By default you never write `visual.html` yourself; a subagent draws it.** The file runs to hundreds
of lines and is redrawn many times over a grill. Drawing it here would fill this session's
context with markup and slow every later send. You stay the interviewer: you pick the kind,
write the brief, and record the result with `patch`. The rules for the file itself live
in `$SKILL/visual-brief.md`; the subagent reads them, you do not repeat them. See
[Subagent or inline](#subagent-or-inline) for when you draw the file yourself.

Draw only for the first Visualize click, Regenerate, explicit visual feedback, or the
Finish reconcile. A requested redraw brings the visual up to date with **all** current
questions, including changes accumulated since its last version, not just the triggering
send. Ordinary interview turns only mark an affected visual stale.

For subagent draws, follow these steps. **The draw runs in the background and the interview
goes on**: the send that requested it is handled the moment the brief is out, so the user
keeps answering and sending while the subagent draws.

1. Stat `<session>/visual.html` (do not read it) and note its modification time; a first
   draw has none. Then launch ONE subagent with the Agent tool (it runs in the background
   and you get a completion notice later), general-purpose type, prompt filled in from this
   template (use the absolute path of `$SKILL`):

   > Draw the visual for a ask design interview. Read `$SKILL/visual-brief.md`
   > first and follow it exactly. Session folder: `<session>`. Project root: `<project>`.
   > Kind: **prototype** | **diagram**.
   > Context: **change to an existing app**, landing in `<route, page, or component>`;
   > match that page's real look and surroundings. | **New UI**, nothing to match. |
   > **Diagram of existing code** in `<modules>`. | **Diagram of a new system**.
   > **First cut** from the questions in `state.json`.
   > — or —
   > **Redraw** of the existing `visual.html`. Change only what follows; keep everything
   > else stable:
   > - Q3 answered B: the discussion panel moves to the right third
   > - feedback: "make the sidebar collapsible"
   > Write `<session>/visual.html` and reply with ONE line saying what the visual now
   > shows (or what changed).

   One send with several triggers (feedback plus answers that change the visual) is one
   draw with all of them in the list.
2. Put the draw into the send's one step-6 patch. On a first draw:
   `"visual": { "kind": …, "version": 0, "thread": [], "stale": false, "drawing": { "seq": <seq> } }`.
   On a redraw: `"visual": { "stale": false, "drawing": { "seq": <seq> } }`;
   the merge keeps `version`, `at`, `note`, and `thread`, and the file stays as it is. The
   same patch finishes the send as usual (`agent.handled`, `"status": "waiting"`); print
   the terminal line with "visual drawing" in it and return to listening. The page reads
   `drawing`: on a first draw it stays on the questions with the header button reading
   Visualizing… and flips to the visual by itself when v1 lands; on a redraw it keeps the
   current version on screen with regenerating… in the strip. Send stays enabled
   throughout.
3. **While a draw is in flight**, handle sends normally. An answer, reopen, or changed
   recommendation that affects the visual sets `"stale": true` as usual (the in-flight
   draw did not see it). A new draw request (Visualize, Regenerate, or visual feedback)
   does not start a second subagent: reply in the thread now and append the request as
   one bullet, `"visual": { "queued": ["feedback: …"] }`. Never run two draws at once;
   both would write the same file.
4. **When the draw lands** (its completion notice wakes you): stat `<session>/visual.html`
   again (do not read it) and confirm it exists with a modification time later than the one
   you noted at launch. Then patch `"visual": { "version": <version + 1>, "note": …, "drawing": null }`
   (0 → 1 on a first draw; `note` is one line naming what changed, taken from the
   subagent's reply: "v3: discussion panel moved to the right per Q3"). Leave `stale` out
   of it. If `visual.queued` is non-empty, use those bullets as the next draw's change list
   and choose its mode under [Subagent or inline](#subagent-or-inline). For a background
   draw, repeat step 1 and in the same patch give
   `"drawing": { "seq": <last handled seq> }` instead of `null`, plus
   `"queued": null`. Print one line ("grill: visual v3 landed", or "… landed; drawing v4
   from 2 queued notes") and return to listening. Never bump without a new file and never let a
   new file land without a bump; the page reloads the iframe only on a bump.
5. If the subagent fails or the file did not change: on a first draw patch
   `"visual": null` and a `note` (the sentence above the question list) saying the draw
   failed and Visualize can be clicked again; on a redraw patch
   `"visual": { "drawing": null, "thread": [{ "who": "agent", "text": … }] }` saying so. Do
   not bump either way. Return to listening so the user can retry.

### Subagent or inline

The page has a **使用子智能体绘制** (Use subagent) checkbox inside the header gear menu, checked by default. Every draw
request carries its value as `subagent`: the `visualize` and `visual-feedback` actions, and
the `finish` action when a visual exists. A missing `subagent` means `true` (an older page).

- `subagent: true` → the background subagent draw above. Background draws require a
  top-level session: a subagent's own background tasks are dropped when its turn ends.
  If you are yourself a subagent or have no subagent tool, use the inline procedure below.
- `subagent: false` → the user wants a faster draw. Draw it
  **inline, in this turn**: read `$SKILL/visual-brief.md` and write `<session>/visual.html`
  yourself, from the same kind, context, and change list you would have put in the brief.
  Before you start, patch the first draw's `visual` (kind, `"version": 0`, `thread: []`,
  `"stale": false`) or, on a redraw, `"stale": false`, together with
  `"drawing": { "seq": <seq> }`, so the page shows Visualizing… (or regenerating…) while
  `agent.status` stays `working`. When the file is written, the send's one step-6 patch
  carries `"version": <version + 1>`, the `note`, `"drawing": null`, and the usual
  `agent.handled` and `"status": "waiting"`. Send stays disabled while you draw; that is the
  trade the user chose.
- A subagent draw already in flight still wins: never two draws at once. Queue the request
  in `visual.queued` as usual; when the in-flight draw lands, draw the queued bullets the way
  the newest queued request asked (inline when its `subagent` was `false`). Recover that
  flag from the request in `events.jsonl` if needed; `visual.queued` holds only text bullets.
  For queued inline work, set `agent.status` to `working` and clear `queued` when marking
  `drawing`, then publish the completed version and return to `waiting`; leave `handled`
  unchanged because the queued sends were already acknowledged.

Feedback arrives as `visual-feedback` actions (see Handling a send); sending visual feedback
explicitly requests a redraw. Answers and question discussions do not. On Finish the visual
is reconciled with the decisions and copied next to the doc.

## Terminal input

Text the user types in the terminal during a grill answers the current question when that is
unambiguous (one open question, or the text names one): record it exactly as a page send would
(`answer.kind: "text"`, or `"option"` when it is a letter, and `status: "answered"`), then
continue as in "Handling a send" from step 3. Its step 6 patch leaves `agent.handled` as it is:
there was no send. Otherwise ask which question it answers, in one line. The doc path may
also be changed this way ("write the doc to …" → patch `"doc"`).

## Finish

On a `finish` action, or when the user says finish in the terminal:

1. Write the development plan to `doc` (relative to the project root). It is a plan for a
   reader with no access to the session, not a transcript or a decision log:
   - a one-paragraph summary (link the visual at `docs/<slug>-visual.html` when there is
     one, see step 3);
   - `## 术语` (each canonical Chinese term with its definition and Avoid/禁用叫法 list);
   - `## 背景` (the problem in the user's words, plus any verified facts or constraints
     that shaped the plan);
   - `## 实现方案` (the main body): organize by **change unit** (a feature, module
     or interface group being changed, named by what it does — not a flat inventory of
     files). Each change unit names the files/classes it touches, then covers its interface
     examples, code call tree, runtime sequence and/or state machine, data and error
     handling, compatibility/migration notes, and what to test. Concrete enough to start coding;
   - `## 风险与回滚`;
   - `## 待确认问题` (only unresolved items: deferred questions with what would reopen
     them, and discussion threads that ended without a decision).

   Do **not** list the interview's decision items: no "已锁定决策 / Locked decisions"
   section, no "Routine choices" bullets, no ratings tables, and no rejected options with
   why each lost. The decisions shape the plan; they are not restated in it. Importance levels
   and `durable` also stay out of the document. Do not compress: a reader with no access to the
   session must be able to build from it. It is the human-facing deliverable reviewed in the
   browser at `/doc`, so use regular markdown blocks (headings, lists, tables, fenced code,
   `callstack` and `mermaid` fences); the viewer renders them (including Mermaid diagrams
   as SVG offline).

   **Language and formatting rules (语言与排版硬性要求 — apply to the document itself):**

   1. **中文主体，描述文字不要中英结合。** All headings, narrative sentences, bullet
      items, table prose cells and diagram labels must be written in natural, complete
      Chinese — never half-English phrases or English words spliced into Chinese sentences.
      - Section headings are Chinese (`摘要` / `术语` / `背景` / `实现方案` / `风险与回滚` /
        `待确认问题`), never English headings like `Summary`, `Terms`, `Background`,
        `Implementation plan`, `Risks`, `Open questions`.
      - Do not write prose such as "对结果做 fallback"、"走 hybrid 模式"、"状态置为 ready"、
        "超时返回 timeout" or field-table cells like `body | string`. Write "降级为纯关键词检索"、
        "采用**混合检索**模式"、"状态变为**就绪**"、"超时后返回" and Chinese table headers/cells
        (`请求体` / `响应字段` / `路径参数`, types written `字符串` / `数值` / `布尔`).
      - Exact technical identifiers are the **only** exception and must stay verbatim in
        inline code or code fences so the plan stays buildable: API paths, JSON field names,
        class/method names, file paths, config keys, error codes, and `callstack` signatures.
        Explain them in Chinese around the backticked identifier — never write an English
        sentence or leave a bare English term untranslated in prose.
      - **Diagrams must also read in Chinese.** In `sequenceDiagram`, participant display
        names (`participant S as 检索服务`, not `as SearchService`), message labels, `alt`/`else`/
        `opt`/`loop` branch titles and notes are Chinese (`alt 号池有余量`, `else 号池已耗尽`,
        `V--xS: 超时` — never `alt pool has free accounts` or `-->>S: free list`). In
        `stateDiagram-v2`, state names and transition labels are Chinese
        (`待处理 --> 索引中: 领取任务`, not `Pending`/`Indexing`/`Success`/`Failed`). Method names
        may appear only as a short parenthesised reference after the Chinese label when truly
        needed (`执行检索融合（fuseAndRank）`), never as the whole label.

   2. **枚举类取值与状态一律加粗（`**…**`）。** Enum values, status values, mode names,
      fixed type options and enum-like error codes must be **bolded** wherever they appear
      in prose, lists and tables (not merely wrapped in backticks). Use bold Chinese label
      plus the exact literal in inline code on first definition / field rows — e.g.
      **混合检索**（`hybrid`）、**未下发**（`0`）—— and refer to them afterwards in prose and
      in state transition tables with the same bold Chinese label: `**待处理**`、`**索引中**`、
      `**已完成**`、`**失败**`. State names inside `stateDiagram-v2` and the 当前状态/下一状态
      columns of its transition table must use the exact same Chinese wording (in the table
      bolded). Error codes like **40001** are bolded in prose/tables too. Never put `**` inside
      `json`/`java`/`callstack`/`mermaid` code fences — bold markup belongs to prose and tables.

   **Mandatory development-design content (hard rules for every plan that touches code):**

   1. **Changed interfaces must include request and response examples (入参/出参示例).**
      Every added or modified external interface — HTTP endpoint, gRPC/RPC method,
      message/topic, CLI command or callback — must show a realistic **入参示例** and
      **出参示例** in fenced code blocks (`json` for JSON APIs, `protobuf` or language
      syntax where appropriate), plus a compact field table noting new/changed fields,
      types, required/optional and constraints. Show the success response and at least
      one changed or important failure response / boundary case (e.g. pool exhausted,
      parameter invalid). Never write only a URL, DTO/class names or a bare list of field
      names. For internal Java method contract changes with no external interface, show
      the signature and concrete argument/return example values in a short code block.
   2. **Changed code must have a code call tree (`callstack`) inside its change unit — no
      standalone 代码地图 / Code map section.** Put one or more `callstack` fences directly
      inside the change unit they describe. **Do not** create a separate "代码地图（现有落点）"
      / "Code map" chapter, and **do not** write flat bullet lists of controller/service
      names with method:line numbers: once the detailed design has call trees, contracts
      and diagrams per change unit, a separate code map is redundant noise. Each call
      tree runs from the nearest entry point (HTTP route/controller method, scheduled job,
      listener, exported function) down through the changed functions:

```callstack
POST /dial-account/import (importDialAccounts(DialImportReq req))  DrResDialAccountController.java:62
└─ importDialAccounts(ImportContext ctx)  DrResDialAccountService.java:1234  [changed]
   ├─ computeQuota(int poolId)  DrResDialAccountService.java:825  [unverified]
   └─ assignAccountNumber(ImportContext ctx)  DrResDialAccountService.java:1460  [new]
```

      - One node per line: signature in the target language's notation, two or more
        spaces, `file:line`, then optionally two spaces and `[changed]`, `[new]` or
        `[unverified]`. Levels indent by three columns (`└─` glyphs are decorative).
      - Read the target code before writing a chain: every `file:line` and signature
        comes from what you read. Tag an unconfirmed node `[unverified]` and repeat it
        under 待确认问题; never invent an existing location. For a brand-new file
        that does not exist yet, use its planned path with `:1` and tag `[new]`.
      - Go one level below a changed function when its signature/contract changes or to
        show a newly added branch; do not pad the tree with untouched helpers. A plan
        that changes no code needs no call trees.

   3. **Logic sequence diagrams and state machine diagrams (`mermaid`) are required.**
      Every plan with non-trivial runtime logic includes at least one `sequenceDiagram`
      showing the primary flow end to end (participants, call order, sync/async arrows
      `->>` / `-->>`, and `alt` / `else` / `opt` / `loop` blocks for branches, retries,
      error and timeout paths). Whenever a status/lifecycle field is introduced or changed
      (e.g. `preset_status` values like `0/1/2`), include a `stateDiagram-v2` diagram
      **and** a matching transition table (`当前状态 | 触发事件/条件 | 执行动作 | 下一状态`)
      right beside it. Write these as `mermaid` fences: the viewer renders them as real
      SVG diagrams offline using the locally served Mermaid bundle (`/vendor/mermaid.min.js`).

```mermaid
sequenceDiagram
    autonumber
    participant C as 拨号账号控制器
    participant S as 拨号账号服务
    participant DB as 账号仓储
    C->>S: 提交导入请求（导入参数）
    S->>DB: 查询号池可用号码
    alt 号池有余量
        DB-->>S: 返回可用号码列表
        S->>DB: 批量分配号码
        S-->>C: 返回导入成功条数
    else 号池已耗尽
        S-->>C: 返回号池不足错误
    end
```

```mermaid
stateDiagram-v2
    [*] --> 待下发: 写入记录
    待下发 --> 下发成功: 下发回调成功
    待下发 --> 下发失败: 下发异常或超时
    下发失败 --> 待下发: 重试或人工重置
    下发成功 --> [*]
```

      Keep Mermaid syntax clean so it parses: do not put unescaped `"` inside message or
      state labels; wrap participant aliases or tricky labels in brackets/quotes as
      needed; keep `sequenceDiagram` for flows and `stateDiagram-v2` for state machines.
      Follow each diagram with short prose covering the failure compensation and edge
      rules the drawing cannot express — diagrams complement the text, never replace it.
2. Patch `"finished": { "doc": … }` and `"agent": { "status": "waiting" }`
   (after a page Finish this is the send's one patch, with `handled`); the page shows the
   review overview and switches interview answers to read-only records (individually
   unlockable later only via explicit `reopen`).
3. If `state.visual` exists, it must be reconciled with every answered question before it
   is exported. If no draw is in flight and it is not stale and nothing disagrees, copy
   `<session>/visual.html` to `docs/<slug>-visual.html` next to the doc (same folder, same
   slug, `-visual.html`) and add `"visual": <that path>` to `finished` (it is replaced
   whole, so give `doc` again, or fold it into the step 2 patch). Otherwise request one
   reconciling draw (or let the in-flight one land), return to listening, and when it lands
   copy the file and patch `finished` with `visual` then. The reconciling draw uses the
   `finish` action's `subagent` under [Subagent or inline](#subagent-or-inline): if no draw
   is in flight and inline drawing is selected, draw before step 2 and export it in the same patch. An in-flight
   draw must land first; queue any further reconciliation under those same rules.
4. Keep the page server and the listener alive. The finished document is reviewed in the
   same browser tab's 设计文档 view (direct `/doc` links 302-redirect to `/?view=doc`),
   and review actions arrive as sends. In Monitor mode, leave the
   Monitor/`serve` process running; do not TaskStop it at Finish. In Wait mode, return to
   the foreground `wait` loop immediately, using the finish send's seq as `--after`; do not
   end the turn or the listener. The page must keep showing that an agent is listening.
   Do not stop the listener after a review round, an empty annotation list, a `doc-answer`
   reply, or a wait timeout. Stop both the listener and the page server only when
   `start-development` has been handled (see [Development handoff](#development-handoff));
   a direct request to abort the session, or a tool failure, is the only other way out.
5. Print one line with the doc path (and the visual's), say the document is open for review
   in the page's 设计文档 tab, then **return to listening — not End**. If you must stop, say
   submissions will queue and `/ask review` resumes them.

## Document review after Finish

Finish writes the document; the user reviews it in the same single-shell page. The top bar
has persistent view tabs (**访谈问答 / 问答记录** and **设计文档**, shown once the file exists):
both views render in the same page without an iframe, so the left rail swaps between question
list and table of contents, the right rail keeps showing open review follow-ups
(`review.questions`) even while the user is reading the interview questions, and one bottom
bar switches between **发送给 AI** (when interview items are staged or reopened questions
exist) and **提交批注给 AI** / **确认文档并开始执行**. `/doc` 302-redirects to `/?view=doc`
(and `/doc/fragment` returns fresh rendered HTML JSON for in-place updates). The document
view renders headings, lists, tables, fenced code, `callstack` call trees and Mermaid
sequence/state diagrams (drawn offline as SVG) with text selection and
annotations. This is a post-finish workflow: settled interview questions stay read-only
unless the user explicitly reopens one (**重新讨论此问题** → sends `reopen`; answering it
sends `answer` and unlocks only that question while `finished` stays set). Ambiguous
annotations start a grill-me-style interrogation (below). Stay in the listening loop:
writing the document is not the end of the turn. The next `doc-comments`, `doc-answer`,
`reopen`, `answer`, or `start-development` send wakes you, and a review patch returns you
to listening again.

Submitting annotations sends one action:

```json
{ "type": "doc-comments", "doc": "docs/x-design.md", "comments": [
  { "id": "c1", "section": "3. Data model", "quote": "the exact selected text",
    "prefix": "text just before the quote", "suffix": "text just after",
    "start": 1234, "end": 1250, "comment": "what the user wants changed",
    "createdAt": "ISO" } ] }
```

`section` is the nearest heading, `quote` the selected text, `prefix`/`suffix` the 60
characters around it, and `start`/`end` character offsets in the rendered document. They are
locators, not instructions; the `comment` is the request.

### Grill-me rule for annotations

An annotation is a starting point, not a blind edit command. For each comment, first decide
whether the marked content and the requested change are **already clear and unambiguous**:

- **Clear** — exact passage plus an unambiguous change (typo, concrete value or replacement,
  explicit addition/removal consistent with the rest of the plan). Apply it directly, editing
  only the passage the comment points at and keeping every other plan detail and sentence.
- **Unclear** — vague ("优化一下", "更合理些"), conflicting comments, a trade-off or "it
  depends", a semantic/scope change without saying which option is wanted, or a case where
  you would have to guess the user's intent. **Do not guess and do not silently pick a
  "smallest reasonable change".** Interrogate the user following the grill-me method:
  1. **Give your recommended answer first** (`rec`), with a one-line reason.
  2. **Ask one focused question** (`question`), wait for the user's response (`doc-answer`)
     before moving to the next unclear annotation.
  3. Walk unclear annotations in dependency order (most foundational first). If a question
     can be answered by exploring the codebase or the document itself, use Read/Grep to
     answer it yourself — do not ask the user.
  4. Keep grilling until that annotation has no open "it depends" left; when the review is
     done, close with a one-paragraph summary of the key annotation decisions.

Publish a review question by patching `state.review.questions` (the single-shell page polls
`/state` and shows open questions both in the document review panel and in a cross-view
**AI 待你回答** queue in the right rail when the user switches back to interview questions,
with your recommendation, optional clickable `options`, and a free-text reply box; clicking
sends a `doc-answer` action). Optional `q` links the review question to an interview
question id (e.g. `"q": "q2"`): the card renders a link button to that question, and from
there the user can return to the remembered document scroll position (**回到文档段落**) or
explicitly reopen the linked question to reconcile a contradiction:

```json
{ "review": { "questions": [
  { "id": "rq1", "commentId": "c1", "section": "3. Data model", "quote": "selected text",
    "comment": "the annotation", "rec": "建议保留当前字段，理由是…",
    "question": "这条批注是指新增字段，还是把现有字段改为可空？",
    "options": ["保留当前字段", "改为可空"], "status": "open", "q": "q2" }
] } }
```

Only **one** question may have `"status": "open"` at a time — the first unclear annotation
in dependency order; keep the remaining unclear comments from the same `doc-comments` send
in mind and raise them one by one as answers arrive. Resolved questions stay in the list with
`"status": "answered"` and `"answer": "…"` as the review record.

On a send containing `doc-comments`:

1. Handle the send normally (working patch, then the closing patch); these comments alone
   change no interview question, interview answer, or `finished`.
2. Read `doc` (the action's path, else `state.doc`; relative to the project root). For each
   comment in order, locate the passage using `section` and `quote`, checked against
   `prefix`/`suffix` (and `start`/`end` when the document is unchanged). Markdown markup in
   the source does not appear in the quote: match its rendered text, then edit the source
   that produced it.
3. Apply every **clear** comment; for **unclear** ones, compose one grill-me question
   (recommendation first, then the question, plus options when helpful) and put it in
   `review.questions` via the patch instead of editing that passage. Never drop a comment
   silently: every comment is either applied or tracked by an open review question.
   Every edited or newly written passage (and any Mermaid label you touch) must keep the
   document's Chinese-first prose and bolded enum/state conventions — never reintroduce
   English sentences/labels or unbolded enum values, unless the user explicitly asks for English.
4. Save the file — write it even when the clear comments needed no textual change, so the
   viewer's freshness check reloads it (or offers the update bar while the user is typing).
   Do not rewrite `finished`, and do not regenerate the whole document unless the comments
   ask for it. While any review question is open, an `askPending` reply is unprocessed, a
   question is `reopened`, or a newer document mtime has not been loaded, the page keeps the
   confirm button disabled with a reason in `#review-hint`. Return to listening; tell the
   user the 设计文档 tab reloads automatically and they can answer AI 追问 from either view.
5. This is review work, not implementation. Never start coding because a `doc-comments`
   send arrived, because the annotation list is now empty, or because the document looks
   final. Development starts only from `start-development` (see
   [Development handoff](#development-handoff)).
6. If no agent was listening, the page says so and the action waits in `events.jsonl`; on
   `/ask review` (see below), `pending` replays it and this same procedure applies.

On a send containing `doc-answer`:

1. Handle the send normally (working patch, then the closing patch); a `doc-answer` alone
   leaves interview questions, answers, and `finished` unchanged. If the answer explicitly
   asks to change a settled interview decision, prefer guiding the user to reopen it or
   handling explicit `reopen` + `answer` actions when sent together.
2. Find the question by `id` in `state.review.questions` and read `answer`. If the answer
   still leaves the decision open ("看情况", incomplete, contradicts another passage), ask
   **one** follow-up question in the same question's slot (new `rec`, new `question`,
   `"status": "open"`) and wait again — do not guess.
3. Once resolved, edit only the passage that annotation pointed at, save the file, and mark
   that question `"status": "answered"` with `"answer": "…"` in `review.questions`.
4. If other unclear annotations from the same `doc-comments` round are still unresolved,
   post the next grill-me question as `"status": "open"` now. Otherwise leave no open
   question so the user can refresh, review, and confirm.
5. Return to listening; never start implementation from `doc-answer`.

## Review (`/ask review`)

A finished session keeps its document open for review. A correctly listening agent handles
review actions live; `/ask review` is the fallback for when the agent was stopped, crashed,
or its harness ended the turn before the review was done:

1. Run `node $SKILL/server.mjs sessions --all` (newest first). Pick the most recent finished
   session whose `doc` exists on disk; if several could be meant, list them (topic, created,
   doc) and ask. None: say so and stop.
2. Drain pending work: `node $SKILL/server.mjs pending --session <session>`. Apply every
   queued send in one turn, following "Handling a send": `doc-comments` and `doc-answer` per
   [Document review after Finish](#document-review-after-finish), post-finish `reopen` and
   `answer` (keeping `finished` and syncing the document passage), and `start-development`
   per [Development handoff](#development-handoff).
3. Make sure the page server is running: `node $SKILL/server.mjs url --session <session>`.
   If it prints nothing, start `serve` as in Start step 3 but **without** `--open`; a tab
   already on `/doc` reconnects by itself.
4. Print one line with the URL and the doc path, then return to listening. Stop when the user
   says the review is done or asks to close the session; then run
   `node $SKILL/server.mjs stop --session <session>` (it verifies the `pid` in
   `<session>/server.json` against the session before terminating).

## Development handoff

Implementation starts only when the page sends
`{ "type": "start-development", "doc": … }` — the **确认文档并开始执行** button — or when
the user explicitly asks for it in the terminal. This is the only action that ends the review listening: every annotation round and every
wait timeout returns to listening; only this send lets you stop and implement. An empty
annotation round, a finished review, or silence is not a trigger; `doc-comments` never
starts coding.

On a `start-development` send:

1. Handle the send normally (working patch, then the closing patch). The review phase is
   over: do not return to listening, and stop the Monitor if one is running.
2. **Close the ask background server immediately** (right after confirmation, before
   implementing): stop the `wait` listener if one is running, and run
   `node $SKILL/server.mjs stop --session <session>`. `stop` verifies the `pid` in
   `<session>/server.json` against `/listener` before terminating the detached server and
   removes `listener.json`; it is idempotent when the server is already down. If `serve` was
   started as a harness-managed running shell session, stop that session too. The user has
   confirmed the document, so the `/doc` page server is no longer needed — do not leave it
   running in the background.
3. Read the confirmed document. It is the source of truth for scope; do not reopen questions
   or re-litigate decisions.
4. Implement the change in the project: the code, tests, and docs the document names. Run
   the project's test command and report failures instead of hiding them.
5. If the document contradicts itself or access is missing, ask one precise question; do not
   guess around a blocker.
6. Report what changed and what was verified in a short summary, including that the ask
   background server was stopped.

## Wait mode (agents without a Monitor tool)

Start the server with `node $SKILL/server.mjs serve --session <session> --detach --open`
(macOS, Linux and Windows alike); `--open` follows Start step 3's rule, so drop it on resume
and with `--lan`. It puts the server in the background with its output in
`<session>/serve.log`, prints the ready line with the URL once the server is listening, and exits;
if a server for the session is already running it says so (`"already": true`) instead of
starting another. Never start `serve` as a harness background task or with a shell `&`: it
can hold your turn so `wait` never runs. Verify it with `url` as in Start. If the harness
terminates detached children, keep `serve` in a harness-managed running shell session that
lets you continue calling tools while it runs, and verify `url` again. A live page confirms
the server is running, **not** that the agent is listening. See [Use](README.md#use) for the
page's listener warning and `listenerOf` in `server.mjs` for its heartbeat grace period.
Keep the gap between waits short.

Keep this loop active in the current agent turn:

1. On entry and on resume run `node $SKILL/server.mjs pending --session <session>` and drain
   it exactly as Resume step 3 says: every printed line in one turn, in order, following
   "Handling a send", with one patch at the end whose `agent.handled` is the last seq — not
   a patch and a new question round per queued send.
2. Run `node $SKILL/server.mjs wait --session <session> --after <agent.handled>`.
   Use the last acknowledged `handled` from your patch, not the last sequence merely seen.
   `--timeout` (default 480) bounds how long that wait *process* sits idle before exiting 3;
   it prints the send and exits the moment one lands, so a long idle timeout never delays
   delivery. It is not how long one tool call should block: if the shell tool yields a
   running process or session ID, keep that single wait alive and poll it in bounded steps
   (60 seconds or less, within the harness's limits) so user input and draw completions are
   still handled promptly. Never start a second waiter for the same session. Pass a short
   `--timeout` only when the harness cannot keep a yielded process between calls and each
   wait must run to completion in the foreground.
3. Exit 0 returns a send: handle it and acknowledge it atomically, then loop with the new
   `handled`. Exit 3 is an idle timeout: re-issue the wait. Other failures need inspection;
   recover if possible, otherwise report the inactive listener rather than silently exit.
4. When a draw completes, publish its version and return to this loop. If a wait process
   is still active, resume it. Publishing a finished prototype is not finishing the grill.

The user does not need to type "continue" in the terminal to deliver a browser Send.
Only stop under the turn-boundary conditions above. On Finish, once the doc and any final
visual are saved, stop the `wait` listener but **leave the page server running** (its verified
`pid` is in `<session>/server.json`): the finished document stays open for review at `/doc`,
including `doc-comments` and `doc-answer` rounds. On `start-development`, stop the page
server right away with `node $SKILL/server.mjs stop --session <session>`; do not leave it
running through implementation or after the user says they are done.

## state.json

What each field means. You write it only through `patch`.

`axes`, `level`, `levelReason`, and option `ratings` are optional in stored state for
compatibility; `new` does not write them. Follow Interview method when authoring questions.
When supplied, `axes` must be a non-empty array with non-blank string keys and names and
unique keys. When absent from state, it uses the default axes defined in Interview method;
`axes: null` removes an explicit set. The validator rejects changes to axis keys, names, or order while
non-empty ratings exist both before and after the patch, even if the ratings are rewritten.
A supplied `levelReason` must be a string, and every supplied `level` requires a non-blank
reason. `ratings` must be an object using only the grill's axis keys and the values shown
below. For the Your-call rule, see Interview method; when changing a rated question to
`yours`, replace its `options` without ratings in the same patch.

```jsonc
{
  "topic": "…", "intent": "why this grill exists, 1-2 sentences", "doc": "docs/x-design.md", "project": "/abs/path", "created": "ISO",
  "agent": { "status": "waiting|working", "since": "ISO", "handled": 3 },
  "note": "optional short sentence shown above the question list",
  "finished": { "doc": "docs/x-design.md", "visual": "docs/x-visual.html", "at": "ISO" },  // only after Finish
  "review": {                                                   // only during post-finish document review
    "questions": [{ "id": "rq1", "commentId": "c1", "section": "…", "quote": "…", "comment": "…",
      "rec": "recommended answer", "question": "one focused question", "options": ["…"],
      "status": "open|answered", "answer": "user's answer", "at": "ISO",
      "q": "q2" }]  // at most one "open"; q is an optional linked interview question id
  },
  "visual": {                                                   // only after a visualize action
    "kind": "prototype|diagram", "version": 3, "at": "ISO",
    "note": "v3: discussion panel moved to the right per Q3",
    "stale": false,                                            // true after relevant ordinary decisions; no redraw or version bump
    "drawing": { "since": "ISO", "seq": 12 },                  // while a draw runs; version is 0 before the first lands
    "queued": ["feedback: make the sidebar collapsible"],      // draw requests that arrived during a draw; next draw takes them
    "thread": [{ "who": "user|agent", "text": "…", "at": "ISO" }]
  },
  "terms": [{ "term": "…", "def": "…", "avoid": ["…"] }],
  "axes": [{ "key": "ux", "name": "User experience" }, …],     // optional; absent = ux, correct, risk, cost
  "questions": [{
    "id": "q7", "round": 4, "deps": ["q2"], "title": "…", "body": "…",
    "level": "skim|check|careful|yours", "levelReason": "high stakes, close call",  // levelReason required with level
    "options": [{ "k": "A", "text": "…", "ratings": { "ux": "good|mixed|poor|na", … } }],  // keys from axes; none on "yours"
    "multi": false,                                             // true: any number of options may be picked
    "rec": { "option": "A", "why": "…" },                       // or { "text": "…", "why": "…" }; multi: { "options": ["A","C"], "why": "…" }
    "status": "open|answered|deferred|reopened", "durable": false, "updated": false,
    "answer": { "kind": "accept|option|text", "option": "A", "text": "…" },  // multi: { "kind": "accept|option", "options": ["A","C"] }
    "explore": { "at": "ISO", "rows": [{ "option": "A", "pros": ["…"], "cons": ["…"] }] },  // after an explore action
    "thread": [{ "who": "user|agent", "text": "…", "at": "ISO" }]
  }]
}
```

Send lines (`events.jsonl`, also printed by `serve`):

```jsonc
{ "type": "send", "seq": 12, "at": "ISO", "session": "/abs/session/folder", "actions": [
  { "q": "q15", "type": "answer", "kind": "accept|option|text", "option": "A", "text": "…" },
  { "q": "q16", "type": "answer", "kind": "accept|option", "options": ["A", "C"] },  // a multi question
  { "q": "q8",  "type": "thread", "text": "…" },
  { "q": "q17", "type": "defer" }, { "q": "q3", "type": "reopen" }, { "q": "q9", "type": "explore" },
  { "type": "visualize", "subagent": true }, { "type": "visual-feedback", "text": "…", "subagent": true },
  { "type": "doc-comments", "doc": "docs/x-design.md", "comments": [
      { "id": "c1", "section": "…", "quote": "selected text", "prefix": "…", "suffix": "…",
        "start": 1234, "end": 1250, "comment": "what to change", "createdAt": "ISO" } ] },
  { "type": "doc-answer", "id": "rq1", "answer": "user's reply to a review question" },
  { "type": "start-development", "doc": "docs/x-design.md" },   // the page's confirm button
  { "type": "finish", "subagent": true } ] }   // subagent: the page's subagent checkbox (gear menu); absent means true
```
