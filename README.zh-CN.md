# ask

[English](README.md) | **简体中文**

一个面向编码智能体的技能，把设计访谈变成一次本地浏览器流程：用问题卡片追问主题，写出设计文档，用类似 Word 的批注方式评审该文档，并且只有在你明确确认评审过的文档之后，才开始实现。

ask 是 [grill-with-ui](https://github.com/jasonku09/grill-with-ui)（MIT）的衍生项目；见[来源与致谢](#来源与致谢)。

![一次进行中的追问：某个问题上的推荐被接受，另一个问题的讨论线程里提出了一个疑问，两者随一次发送一起送达；智能体的回复和下一轮问题到达；深入探索给出的优缺点表；可视化给出的设计原型；以及根据一条反馈重画后的原型](docs/demo.gif)

## 来源与致谢

ask 是基于 jasonku09 的 **[grill-with-ui](https://github.com/jasonku09/grill-with-ui)** 的衍生作品，按 MIT 许可证分发。访谈引擎、浏览器页面、设计文档和测试框架均源自该项目。

这个分支把技能重命名为 `ask`，并新增了：

- 完成之后的文档评审页（`/doc`），支持类似 Word 的批注、带编号的锚点和点击滚动定位；
- 每轮评审的状态机，以及显式的 **确认文档并开始执行** 确认；
- `doc-comments` 和 `start-development` 动作、它们的服务端路由，以及浏览器测试。

ask 与原项目作者无关联，也未获其背书。原始版权声明保留在 [LICENSE](LICENSE) 中，原始设计历史保留在 `docs/` 和 `design/` 下。

## 工作流程

```
/ask <topic>
  │
  ├─ 1. 访谈      问题、推荐、讨论线程、可视化
  ├─ 2. 完成      写入 docs/<slug>-design.md；页面服务器和监听器保持运行
  ├─ 3. 评审      /doc → 选中文本 → 添加批注 → 提交
  │                 AI 只修改文档并继续监听
  │                 重新加载新版本，再次评审（可重复）
  └─ 4. 确认      点击 确认文档并开始执行
                    → start-development 动作 → AI 按已确认的文档实现
```

三条规则把各阶段隔开：

- **批注只修改文档。** 一次 `doc-comments` 发送永远不会开始编码，即使每条批注都很小，或者之后批注列表为空。
- **确认按钮按评审轮次锁定。** 提交批注后，它保持禁用，直到加载了修改后的文档版本，这样用户总会在批准前先复查改动。
- **只有显式确认才会开始开发。** 页面上的 **确认文档并开始执行** 按钮发送 `start-development`；在终端里显式请求也可以。它也是唯一会结束评审监听器的动作：每一轮批注都会回到等待状态。沉默、空的批注轮次，或者一份看起来已经写完的文档，都不算确认。

确认之后，设计文档就是事实来源。智能体实现它指定的范围，运行项目的测试，并报告改了什么。

## 安装

这个技能就是一个普通的 [Agent Skills](https://agentskills.io) 文件夹（`SKILL.md` 加上两个页面、两个渲染器和一个服务器脚本）。把文件夹放到你的智能体查找技能的目录下，命名为 `ask`。用符号链接可以让 `git pull` 成为更新方式；直接复制文件夹也可以。唯一要求是 Node 20 或更新版本。

```sh
git clone https://github.com/panzhishouhu/ask.git ~/Projects/ask
ln -s ~/Projects/ask ~/.claude/skills/ask   # Claude Code（Cursor 也会读取）
ln -s ~/Projects/ask ~/.agents/skills/ask   # Codex、Gemini CLI、Cursor、Copilot
```

每个智能体查找技能的位置，以及就位后如何启动：

| 智能体 | 用户级目录 | 项目级目录 | 启动一次追问 |
|---|---|---|---|
| Claude Code | `~/.claude/skills/` | `.claude/skills/` | `/ask <topic>` |
| Codex（CLI、IDE） | `~/.agents/skills/` | `.agents/skills/` | `$ask <topic>` |
| Gemini CLI | `~/.gemini/skills/` 或 `~/.agents/skills/` | `.gemini/skills/` 或 `.agents/skills/` | 说 "ask: <topic>"；接受激活提示 |
| Cursor | `~/.cursor/skills/` 或 `~/.agents/skills/`（也支持 `~/.claude/skills/`） | `.cursor/skills/` 或 `.agents/skills/` | 在 Agent 对话中输入 `/ask <topic>` |
| GitHub Copilot（CLI、VS Code、JetBrains） | `~/.copilot/skills/` 或 `~/.agents/skills/` | `.github/skills/`、`.claude/skills/` 或 `.agents/skills/` | 说 "ask: <topic>" |
| 其他任何读取 `SKILL.md` 的智能体 | 其技能目录 | | 说 "ask: <topic>" |

智能体运行时需要：

- **一个 shell 工具和 Node 20+。** Claude Code 每次发送都会由它的常驻 Monitor 工具唤醒。没有该工具的智能体使用 **wait 模式**：`serve --detach` 启动页面服务器，前台 `wait` 循环接收发送。启动方式、harness 回退和回合边界要求见 [Wait 模式](SKILL.md#wait-mode-agents-without-a-monitor-tool)。
- **可选一个子智能体工具**，用于可视化。没有的话，智能体在自己的回合内直接绘制。

## 使用

在任何项目中：

```
/ask <topic you want grilled>
```

智能体会在你的浏览器中打开页面，同时打印 URL，以防无法打开浏览器（无头或远程机器）。

### 回答问题

点击一个选项（推荐项有描边），或者输入自由文本。标记为“可选一个或多个”的卡片接受任意数量的选项，每次点击切换一个。在右侧面板发起讨论；需要时可以在一张卡片上使用 **暂缓** 和 **重新打开**。暂存的动作和输入的草稿在刷新后仍会保留。

**发送 N 条给智能体**（⌘↩）会把暂存动作，连同任何问题讨论区或视觉反馈框中留下的文本一起发送，包括你已导航离开的问题。这些备注计入发送总数，也能单独让发送可用。自由文本回答只有在暂存后（**暂存文本**，或者在其框内按 ⌘↩）才会发送；在那之前，它留在框内、不计入发送，页脚会用警告指出该问题。如果发送失败，携带的备注会保持暂存状态且可移除。

问题标题旁的 **深入探索** 会在你点击的那一刻发给智能体；智能体完成后，该问题选项的优缺点表会出现在讨论面板中。

新问题会说明自己值得多少关注：一个**重要度级别**（略读、检查、仔细决定、你来定）加一行理由；页头的 **级别** 负责解释。问题列表在每一轮内把“仔细决定”和“你来定”排在前面，并且只给这两类加标签。每个选项下面有一行小标签，从用户体验、技术正确性、风险和成本四个维度评分（绿色为好，黄色为参半，红色为差），让取舍一眼可读；只有当这些维度明显不适合主题时，智能体才会在开始时换用自己的维度。“你来定”类问题关乎品味，所以只显示智能体的 **我的倾向**，不显示评分标签。没有级别的问题不显示标签；当没有任何问题带级别时，**级别** 会隐藏。

### 可视化

页头的 **可视化** 会要求智能体给出当前设计的一张图：主题是 UI 时给出可交互的 HTML 原型，否则给出架构图或流程图。当主题是对现有应用的改动时，原型会画在它实际要改的真实页面内，并使用应用自身的风格。尚未决定的部分按推荐绘制，并标记为“假定”。

你在那里添加的反馈会随下一次发送一起送出并触发重画；与某个已回答问题相矛盾的备注会重新打开该问题，而不是悄悄改掉你的答案。普通回答和问题讨论不会重新生成视觉图，也不会延迟下一轮。当决策改变了它所展示的内容时，它会被标记为 **已过期**；点击 **重新生成** 以纳入最新决策。每次重画都有一个版本号和一行变更说明。

**使用子智能体** 默认勾选：智能体把任务交给一个子智能体，让数百行标记不进入访谈的上下文。绘制在后台进行，所以绘制期间发送仍然可用。追问结束后取消勾选，即可让智能体在自己的回合内直接绘制，速度更快，代价是标记会进入它的上下文。追问完成后复选框会隐藏。完成时会把最终视觉图整理并复制到设计文档旁边，路径为 `docs/<topic>-visual.html`。

### 完成

**完成追问** 会立即发送（先经过一次内联确认），包含与发送相同的待处理项。智能体把设计文档写到页头所示路径（默认是项目中的 `docs/<topic>-design.md`），并保持 **页面服务器和监听循环继续运行**，以便在 `/doc` 评审文档。

文档是一份自包含的开发计划——摘要、术语、背景、实现计划、风险和开放问题。当计划会改动代码时，实现计划以 **代码地图** 开头：受影响的调用链，附签名、位置和“修改/新增”标记。决策塑造计划，但不会在计划中复述：没有决策日志，没有评分表，也没有被否决选项的章节。

### 评审文档

文档存在后，页头（以及完成横幅）会出现 **打开设计文档** 按钮。它打开 `/doc`，把 markdown——标题、列表、表格、代码围栏和调用栈代码地图——渲染成可读页面。

- 选中文本即可添加批注；可在右侧面板编辑或删除批注。
- 每条批注在正文和面板中编号相同。点击卡片上的编号，文档会把该段落滚动到文档区域顶端向下 20% 的位置。
- 批注保存在此浏览器中（按会话），刷新后仍在。
- 当磁盘上的文件发生变化时，查看器会提供 **加载最新版本**。
- **提交批注给 AI** 会把草稿作为一条 `doc-comments` 动作发送，携带每条批注的章节、引用、周边上下文和字符偏移。

提交批注 **不会** 开始开发：智能体只修改文档。**确认文档并开始执行** 按钮在一轮批注后锁定，并保持锁定，直到加载了修改后的文档版本；刷新、复查改动，然后添加下一轮或确认。

评审期间智能体一直留在监听循环中，所以提交批注不需要手动恢复。只有页面上的 **确认文档并开始执行** 动作会结束该循环；每一轮批注、页面刷新、空批注列表和等待超时都会让智能体继续监听。如果它被停止、崩溃或回合提前结束，动作会排队：运行 `/ask review` 重新接上已完成的会话，重放排队的动作、修改文档，并保持页面服务器运行。

### 确认并开始开发

评审完成且没有剩余草稿批注后，点击 **确认文档并开始执行**。页面发送：

```json
{ "actions": [{ "type": "start-development", "doc": "docs/<topic>-design.md" }] }
```

只有到这时，智能体才会实现已确认的文档；这也是唯一会结束评审监听器的信号。点击后按钮显示 **已提交执行指令**，添加或提交批注会被关闭。如果智能体被停止，动作会排队，下一次 `/ask review` 会重放它。

### 恢复与队列状态

要接上一个未完成的追问，在同一项目中运行：

```
/ask resume
```

如果智能体崩溃或被关闭，期间进行的发送会在恢复时重放，而你仍打开着的页面标签会自行重连。恢复不会打开第二个标签页；如果你关掉了自己的标签页，请打开智能体打印的 URL。

一个未完成且可访问的页面会显示 **没有智能体在监听 · 发送会排队直到它恢复**，当监听器信息确认不活跃且智能体未被标记为工作时，还会显示一个空心琥珀色圆点。此时一次发送会显示 **已发送 #N · 已排队直到有智能体监听**。当监听器信息不可用时，该警告会隐藏；仅凭它不出现并不能保证有智能体在监听。

## 评审协议

评审页和智能体通过普通发送通道交换两种动作：

```json
{ "type": "doc-comments", "doc": "docs/x-design.md", "comments": [
  { "id": "c1", "section": "3. Data model", "quote": "selected text",
    "prefix": "text just before", "suffix": "text just after",
    "start": 1234, "end": 1250, "comment": "what to change",
    "createdAt": "ISO" } ] }
```

- `section` —— 最近的标题；`quote` —— 选中的渲染文本；`prefix`/`suffix` —— 约 60 个字符的上下文；`start`/`end` —— 渲染文档中的字符偏移。
- 智能体定位该段落，只修改源文件中那一部分，其余内容保持不变。即使没有文字变化，它也会写入文件，以便查看器解锁下一轮。
- `doc-comments` 永不改变问题、答案或 `finished`，也永不开始编码。

```json
{ "type": "start-development", "doc": "docs/x-design.md" }
```

- `start-development` 是唯一会从评审页启动实现的动作。
- 智能体实现文档的范围，运行项目的测试，并报告改了什么、验证了什么。

确认按钮在浏览器中按以下状态门控：

| 状态 | 按钮 |
|---|---|
| 存在草稿批注 | 禁用（有未提交的批注） |
| 批注已提交，等待修改后的文档 | 禁用 —— **等待文档更新后再确认** |
| 已加载修改后的文档，无草稿 | 启用 —— **确认文档并开始执行** |
| 已发送确认 | 禁用 —— **已提交执行指令**；批注输入关闭 |

## 文件

会话状态存放在你的仓库之外，所以无需往 gitignore 里加任何东西：

```
~/.ask/
  ui.json        全局 UI 偏好，所有追问共享（主题）
  sessions/<project-key>/<YYYYMMDD-HHMMSS>/
    state.json     只由智能体通过 `patch` 写入（问题、推荐、线程、状态）
    events.jsonl   只由页面追加，每次发送一行
    server.json    运行中服务器的 url、端口和 pid
    listener.json  运行中的 `wait` 写入的心跳
    serve.log      `serve --detach` 的服务器输出
    visual.html    原型或图表，通过 /visual 提供
```

`<project-key>` 是项目的 git 公共根目录，斜杠会转成短横线，因此一个仓库的每个 worktree 看到同一批会话；不在 git 中时它就是工作目录。`ASK_HOME` 可覆盖 `~/.ask`。

在本仓库中：`server.mjs`（服务器和 CLI）、`page.html`（访谈页）、`doc.html`（文档评审页）、`markdown.mjs` + `markdown-doc.mjs`（行内和块级 markdown，包括 `callstack` 代码地图渲染器）、`SKILL.md`（智能体遵循的提示词）、`test/`，以及 `design/` + `docs/design.md`（它的设计过程）。文档路由是 `/doc`（渲染后的评审页）、`/doc/raw`（源 markdown）和 `/doc/meta`（是否存在及 mtime）。`design/record-demo.mjs` 通过驱动真实页面来重录上面的 GIF；它需要 Playwright 和 `ffmpeg`。

## 服务器命令

```
node server.mjs new      --topic T [--doc P]                  创建会话，打印其目录
node server.mjs serve    --session DIR [--port N] [--host ADDR | --lan] [--open | --open-command P] [--detach]
                                                          提供页面；每次发送打印一行
                                                          （--detach：后台运行，输出到 serve.log）
node server.mjs sessions [--all]                               列出本项目的会话
node server.mjs pending  --session DIR                         打印 agent.handled 之后的发送
node server.mjs wait     --session DIR [--after N] [--timeout S]  阻塞直到下一次发送（超时退出码 3）
node server.mjs url      --session DIR [--timeout S] [--all]   打印运行中服务器的 url（--all 额外给出局域网 URL）
node server.mjs patch    --session DIR [--file P]              把 JSON 补丁（stdin 或 P）应用到 state.json
```

`patch` 按 `SKILL.md` 中“Patching state.json”的规则合并。错误的补丁会以非零退出且不改动文件；正确的补丁打印一行简短摘要，绝不打印状态。

## 网络与安全

默认只监听回环地址。当你从同一网络中的另一台机器回答时，传入 `--lan`：服务器会监听局域网接口，`url` 会在 localhost 旁打印局域网地址。不加 `--lan` 就不会打开局域网套接字，因此追问绝不会意外超出本机。局域网模式会为每次 serve 生成随机令牌并放入局域网 URL（`http://<ip>:<port>/?t=<token>`）；来自非回环地址的每个请求都需要它，包括 `/`、`/doc`、`/state`、`/visual`、`/events` 和 `/send`。请把局域网 URL 当作密码：任何拿到它的人都能读取会话并向智能体发送。令牌在每次 serve 时都会更新。

`--open` 会在服务器开始监听后，在浏览器中打开实时页面。技能在启动追问时会传入它；恢复时不传（你打开的标签页会重连），使用 `--lan` 时也不传（你从另一台机器回答）。它是尽力而为的：没有可用的打开器时，一行提示会写到 stderr，服务器继续运行，stdout 仍像往常一样输出 ready 行与后续发送行。`--open-command P` 会用 URL 作为参数运行 `P`，而不是使用操作系统的默认打开器。

`--detach` 在后台运行同一个服务器，输出写入 `serve.log`，在开始监听后打印一次 ready 行并退出。其他所有标志都会传给后台服务器，所以 `--open` 会由后台服务器打开一次页面。如果该会话已有服务器在运行，会以 `"already": true` 报告，而不会重复启动，也不会打开任何页面。

默认情况下 `serve` 监听 127.0.0.1。每个路由都要求 Host 头匹配 `127.0.0.1:<port>`、`localhost:<port>` 或 `[::1]:<port>`（大小写不敏感），或者匹配服务器打印过的某个 URL 的主机（局域网 URL，或 `--host` 地址）；其他值会收到 403。这可以防止 DNS 重绑定读取会话。在局域网模式下，来自非回环地址且携带有效令牌的请求可以使用任意 Host，因此页面以 `http://<name>.local:<port>/?t=<token>` 打开也能正常工作；回环请求永远得不到这种豁免。端口是必需的：避免使用 `--port 80`，因为浏览器会把这个默认端口从 Host 中省略，从而被拒绝。curl 等本地客户端仍然受信任：不带 Origin 头的 POST 在通过 Host 检查后会被允许。

`/visual` 会以 `Content-Security-Policy: sandbox allow-scripts` 发送：其中的脚本以不透明源运行，即使单独在标签页中打开也是如此。它们无法读取追问的会话响应，也无法提交被接受的发送。`/send` 和 `/theme` 上超过 1 MB 的 POST 体会以 413 拒绝。

## 测试

```sh
node --test test/server.test.mjs
PLAYWRIGHT_PKG=/path/to/node_modules/@playwright/test/index.mjs node test/page.e2e.mjs
PLAYWRIGHT_PKG=/path/to/node_modules/@playwright/test/index.mjs node test/manual-visual.e2e.mjs
PLAYWRIGHT_PKG=/path/to/node_modules/@playwright/test/index.mjs node test/subagent-toggle.e2e.mjs
PLAYWRIGHT_PKG=/path/to/node_modules/@playwright/test/index.mjs node test/listener.e2e.mjs
PLAYWRIGHT_PKG=/path/to/node_modules/@playwright/test/index.mjs node test/doc-review.e2e.mjs
```

浏览器检查需要 Playwright 和 Chromium；把 `PLAYWRIGHT_PKG` 指向现有安装，或者在仓库旁边安装 `@playwright/test` 后运行。它们会在一个临时会话上启动真实服务器：

- `page.e2e.mjs` —— 暂存、刷新、发送、工作状态、服务器重启、完成状态。
- `manual-visual.e2e.mjs` —— 显式重新生成和沙箱隔离。
- `subagent-toggle.e2e.mjs` —— 两种绘制模式、发送时的选择、持久化。
- `listener.e2e.mjs` —— “没有智能体在监听”的出现、清除和再次出现。
- `doc-review.e2e.mjs` —— 从访谈页打开文档、渲染块级 markdown、用鼠标选中文本、添加/编辑/提交批注、检查 `doc-comments` 负载、刷新、跟随文档更新、验证确认按钮的锁定/解锁状态、发送 `start-development`，并在确认后阻止批注。

设置 `ASK_EVIDENCE_DIR` 可以保存这些检查的截图和发送证据。

## 许可证与署名

MIT。本项目是 jasonku09 的 [grill-with-ui](https://github.com/jasonku09/grill-with-ui) 的衍生作品；见[来源与致谢](#来源与致谢)。原始版权声明保留在 [LICENSE](LICENSE) 中。
