# 开发日志（Development Log）

本文档按时间顺序记录每一步调研、实现、测试结果及关键设计变更，便于全程追踪项目状态。

---

## 2026-12-20

### [Stage 1] 环境确认与前期准备
- **完成内容**：
  1. 确认本机环境：
     - OS：Windows
     - Node.js：`v24.15.0` / npm：`11.12.1`
     - `agy.exe`：已由 VS Code Antigravity 扩展自动安装于 `~\.gemini\bin\agy.exe`（v1.6.1），并已加入用户环境变量 `Path`。
     - 思源笔记版本：`3.9.1-beta.7`，工作空间路径：`<SiYuanWorkspace>`。
  2. 已安装并连通思源官方 Antigravity 插件（`siyuan-note/siyuan-antigravity-plugin`），实测 `siyuan_workspace` MCP 正常返回版本号与 9 个笔记本列表。
  3. 查阅 `siyuan-note/plugin-sample` 规范，确认思源前端插件要求：
     - 入口打包格式：`commonjs2`（`index.js`）
     - 外部依赖：`siyuan` 必须声明为 external，由思源宿主运行时注入
     - 清单文件：`plugin.json`、`i18n/zh_CN.json`、`i18n/en_US.json`、`index.css`、`icon.png`、`README.md`
  4. 初始化项目文档体系：`docs/01-architecture.md`、`docs/02-dev-plan.md`、`docs/03-dev-log.md`、`package.json`、`.gitignore`。
- **下一步**：进入 Stage 2，安装 `@agentclientprotocol/sdk` 并编写 `scripts/acp-smoke-test.mjs` 实测 `agy acp` 协议细节。

### [Stage 2] `agy acp` 通信原型实测成功
- **验证脚本**：`scripts/acp-smoke-test.mjs`（`npm run smoke:acp`）
- **实测结果**：
  1. 使用 `@agentclientprotocol/sdk` `v2.15.0` 的 `acp.client()` + `acp.ndJsonStream()` 与 `~\.gemini\bin\agy.exe acp` 通信一次性跑通（耗时 20s，退出码 0）。
  2. **认证方式确认**：未设置任何 `GEMINI_API_KEY`，`agy acp` 自动复用本机 Google 账号 OAuth 凭据（返回 `_meta.antigravity.tier.name = "Google AI Pro"`）。
  3. **会话与配置能力确认**：
     - `initialize` 声明支持 `session/list`、`session/load`、`session/resume`、`session/fork`、`session/close`、`image`/`audio` 附件及 `_meta.antigravity.systemPrompt.append`。
     - `session/new` 返回 `configOptions`，包含 `model`、`thought_level`（`low`/`medium`/`high`/`xhigh`）、`mode`（`default`/`accept-edits`/`plan`），可通过 `session/set_config_option` 动态切换。
  4. **流式事件类型确认**：
     - `agent_thought_chunk`：流式思考内容
     - `agent_message_chunk`：流式正式回复文本
     - `tool_call` / `tool_call_update`：工具调用名称、状态（`in_progress`/`completed`）、输入参数与输出内容
     - `usage_update`：上下文窗口用量（`used` / `size`）
     - `session_info_update`：自动生成的对话标题（`title`）
     - `available_commands_update`：可用斜杠命令与 Skill 列表
  5. **权限审批回调确认**：当 Agent 调用 `call_mcp_tool`（如 `siyuan_workspace` 的 `system`/`notebook`）时，会触发 `session/request_permission`，附带 `toolCall.rawInput` 与 `options`（`allow` / `deny`）。据此决定在插件中同时提供「内联权限审批卡片」与可选的「自动批准只读思源 MCP 操作」开关，兼顾安全与流畅度。
- **下一步**：进入 Stage 3，搭建思源插件工程结构、构建脚本与核心模块（`AcpClientService`、`SessionStore`、`SiYuanBridge`、`ContextManager`、`SettingsManager`）。

### [Stage 3 & Stage 4] 思源插件核心架构与 UI 全部实现
- **新增与完成的工程文件**：
  - 清单与国际化：`plugin.json`、`src/i18n/zh_CN.json`、`src/i18n/en_US.json`、`icon.png`（由 `scripts/generate-icon.mjs` 生成）
  - 构建与部署：`tsconfig.json`、`scripts/build.mjs`（esbuild 输出 CJS + CSS + 静态资源拷贝）、`scripts/deploy.mjs`
  - 核心后台模块：
    - `src/settings/SettingsManager.ts`：设置读写与默认值
    - `src/acp/nodeRuntime.ts`：Electron `window.require` 动态加载与原生 Web Streams 桥接（避免 Electron 渲染进程中 Node WebStream 与 Chromium WebStream 跨领域不兼容）
    - `src/acp/permissionPolicy.ts`：思源只读 MCP 工具安全判定（严格限制为只读 action 与纯 `SELECT` SQL，拦截一切写入/删除/Shell 命令）
    - `src/acp/SessionStore.ts`：ACP 流式事件归约器与权限队列状态管理
    - `src/acp/AcpClientService.ts`：`agy acp` 生命周期、会话管理、配置切换与权限审批
    - `src/context/ContextManager.ts`：内容块/文档上下文 Chip 管理与结构化 Prompt 构造
    - `src/siyuan/SiYuanBridge.ts`：思源内核 API 封装（块 Kramdown/子块读取、当前文档导出、笔记本与目录树读取、文档创建/追加、块跳转）
  - 前端 UI 与插件入口：
    - `src/ui/markdownRenderer.ts`：基于 `marked` 的安全渲染器（转义原始 HTML 防 XSS，支持 `((block-id "文本"))` 与 `siyuan://blocks/...` 转为可点击跳转链接，支持代码块复制）
    - `src/ui/TargetDirDialog.ts`：思源原生弹窗选择目标笔记本与父文档路径
    - `src/ui/ChatDockView.ts` + `src/styles/index.css`：自适应思源明暗主题的右侧 Dock 聊天界面
    - `src/index.ts`：思源插件主入口（注册右侧 Dock、块标菜单、文档标题菜单、快捷键与原生设置窗口）

### [Stage 5] 自动化测试、生产打包与本地部署
- **质量验证结果**：
  1. `npm run typecheck`（`tsc --noEmit`）：0 错误通过。
  2. `npm test`（`tests/core.test.mjs`）：5/5 全部通过，覆盖 `SessionStore` 流式归约与权限队列、`permissionPolicy` 只读/写安全边界、`ContextManager` 去重与 Prompt 构造、`markdownRenderer` 思源双链解析与 XSS 防护。
  3. `npm run build`：成功生成 `dist/index.js`（239.6 KB）与 `dist/index.css`（10.0 KB），并通过模拟思源宿主 `new Function("require", "module", "exports", code)` 校验 `module.exports.default` 正常导出插件类。
  4. `npm run deploy`：已将完整插件产物部署到 `<SiYuanWorkspace>\data\plugins\siyuan-antigravity`。
- **待用户实测**：在思源桌面端启用插件后，验证侧栏自动连接 `agy acp`、块标菜单传块与指定目录生成思源文档的端到端体验，根据反馈继续迭代。

### [迭代 v0.1.1] 额度余量快查浮层、上下文展示优化与思源原生字体/字号联动
- **变更背景**：根据用户实测反馈，解决三个体验问题：（1）`ctx 0%` 含义不直观；（2）缺少类 VS Code 的账号额度余量查看入口；（3）侧栏字体/字号与思源主编辑器脱离。
- **核心改动**：
  1. 新增 `src/acp/quotaService.ts`：封装 `agy usage --json`（零 token 消耗、不污染对话），解析各模型分组（Gemini / Claude & GPT）的 5 小时与每周剩余额度及重置时间；优化上下文占比显示（`0 < pct < 1%` 显示 `上下文 <1%`，悬停查看精确 token 数）。
  2. 更新 `src/ui/ChatDockView.ts`：
     - 顶栏新增 `◔` 额度按钮，同时点击套餐/上下文状态文字也可展开 **额度余量浮层**（展示当前上下文窗口进度条 + 各模型组 5h/每周余量进度条 + 本地重置时间 + 刷新按钮）。
     - 新增 `syncSiYuanTypography()`：自动读取思源 `window.siyuan.config.editor.fontFamily` 与 `fontSize`（按约 92% 比例适配窄侧栏并限制在 `13px–18px`），同步到 `--agy-prose-font` 与 `--agy-prose-size`。
  3. 优化 `src/styles/index.css`：全面绑定思源 `--b3-font-family`、`--b3-font-family-protyle`、`--b3-font-family-code`、`--b3-border-radius` 与 `--b3-protyle-code-background`，补齐表格、引用块、分割线和标题层级排版，保持克制轻量。
  4. 新增单元测试验证 `parseAgyUsageJson` 与 `formatContextUsage`。

### [迭代 v0.1.2] 独立字体/字号自定义、类 VS Code 全屏显示与独立新窗口支持
- **核心改动**：
  1. **输入/输出界面独立字体与字号配置**（`src/settings/typography.ts`、`src/settings/SettingsManager.ts`、`src/index.ts`）：
     - 新增 4 项配置：`outputFontFamily`、`outputFontSize`、`inputFontFamily`、`inputFontSize`，默认全部为留空 / `0`（自动跟随思源主界面编辑器字体与字号），设置项描述动态显示当前思源主界面默认值。
     - 新增 **「恢复默认（跟随主界面）」** 按钮，点击即可一键清空并重置为跟随思源主界面。
     - `SettingsManager` 新增订阅机制，保存或恢复默认后侧栏与独立窗口实时刷新样式，无需重启思源。
  2. **类 VS Code 全屏显示模式**（`src/ui/ChatDockView.ts`、`src/styles/index.css`）：
     - 顶栏新增 **`⤢` 全屏 / `⤡` 退出全屏** 按钮及快捷键 `Alt+Shift+F`（非生成中也可按 `Esc` 退出）。
     - 通过将活动 DOM 移入挂载于 `document.body` 的 `.agy-fullscreen-host`（`top` 自动避让思源顶部 `#toolbar` 窗口栏，`z-index: 120` 低于思源弹窗 `200+`），完全遮盖其他打开的文档实现专注全屏，同时保留窗口控制栏与设置/目录弹窗正常显示，且不中断正在进行的流式回复。
     - 全屏及独立窗口下对话与输入框自动居中（`max-width: 920px`），宽屏阅读更舒适。
  3. **在独立新窗口中打开**（`src/index.ts`）：
     - 注册思源自定义页签（`addTab`），顶栏新增 **`⧉` 在新窗口中打开** 按钮，通过官方 `openTab` + `openWindow` 在独立 Electron 窗口中打开 Antigravity，并携带当前 `sessionId` 自动加载续接当前对话。
  4. 新增 `typography` 单元测试，全部测试通过。
- **补充修复（v0.1.2a）**：重写 `openSetting()` 每次打开插件设置弹窗时重新读取 `window.siyuan.config.editor`（字体/字号），使说明中的 `（当前：xxxx）` 实时反映最新主界面设置；同时监听 `switch-protyle` 与窗口 `focus` 自动同步侧栏与独立窗口字号。

### [迭代 v0.2.0] 全面质量与体验优化（P0 + P1 + P2）
- **P0 核心修复**：
  1. **增量 DOM 渲染 + `requestAnimationFrame` 合帧**（`src/ui/ChatDockView.ts`）：按消息 ID 与 5 个独立子槽（思考/工具/正文/状态/操作栏）增量更新，彻底解决流式输出时全量重写导致折叠卡片自动合上、历史消息文本选区被打断以及长对话闪烁的问题，并记录用户手动展开/折叠状态。
  2. **数学公式防破坏与思源内置 KaTeX 渲染**（`src/ui/markdownRenderer.ts`、`src/ui/katexLoader.ts`）：解析 Markdown 前保护 `$$...$$`、`\[...\]`、`\(...\)`、`$...$`（避免 `$x_i + x_j$` 下划线被破坏成斜体，同时跳过代码块与 `$5/$10` 货币数字），并按需离线加载思源本地 `/stage/protyle/js/katex/` 渲染精美公式（零额外打包体积）。
  3. **浮层交互完善**：额度面板、历史会话、斜杠命令浮层支持点击外部自动收起；`Esc` 按优先级依次关闭斜杠菜单 → 顶栏浮层 → 停止生成 → 退出全屏。
- **P1 功能增强**：
  4. **多模态图片粘贴（`Ctrl + V`）**：支持直接粘贴公式/论文图表截图（单张上限 8MB），输入框上方显示缩略图标签并按 ACP `ImageContent` 协议发给 Antigravity。
  5. **斜杠命令补全菜单（`/`）**：输入框键入 `/` 弹出可用命令候选列表，支持上下键、`Tab`/`Enter` 选择。
  6. **会话级思源写入放行**：思源 MCP 写入审批卡片新增「本会话均允许思源写入」按钮（仅限当前对话有效，新建会话自动重置，顶栏快捷栏可随时一键撤销；非思源工具仍严格逐次弹窗确认）。
- **P2 轻量细节打磨**：
  7. 独立新窗口自动隐藏不适用的「+ 当前文档」与「追加到当前文档」按钮；
  8. 空输入时禁用发送按钮防误触，流式等待时区分「思考中 / 正在执行工具 / 正在生成回复」脉冲指示；
  9. 优化窄侧栏下公式块与工具调用横向滚动溢出保护。
- **验证**：9/9 单元测试通过，`tsc --noEmit` 0 错误，重新打包并部署到 `<SiYuanWorkspace>\data\plugins\siyuan-antigravity`。

### [迭代 v0.2.1] 欢迎页自适应排版、会话重命名与完整历史管理、思维链/阶段步骤重构
- **实测调研**：验证 `agy.exe 1.6.1 acp` 暂未开放 `session/set_title` / `session/delete`，但官方 CLI `agy.exe conversations clean -y <id...>` 支持精准从磁盘永久删除历史会话。
- **核心改动**：
  1. **欢迎页自适应字体与字号**（`src/styles/index.css`）：`.agy-welcome` 及其标题、副标题、提示与快捷提问按钮全部继承 `--agy-output-font` 并按 `em` 随 `--agy-output-size` 等比例缩放。
  2. **手动修改会话标题**（`src/settings/SessionMetadataStore.ts`、`src/ui/ChatDockView.ts`）：支持双击顶栏标题或点击标题旁 `✎` 图标自定义会话名（持久化于插件存储，优先级高于 AI 自动标题，留空可恢复自动标题）。
  3. **完整历史会话管理**（`src/acp/AcpClientService.ts`、`src/ui/ChatDockView.ts`）：历史浮层升级为完整管理面板，支持关键词实时搜索、置顶/取消置顶、单条重命名、单条永久删除（调用 `agy conversations clean -y`，若删除当前会话会自动切至新会话）及带二次确认的批量清空。
  4. **思维链与阶段性输出样式重构**（`src/ui/toolStepFormatter.ts`、`src/styles/index.css`）：去掉笨重的嵌套矩形框，改为无边框极简左侧引导线 + 时间线圆点风格，全面绑定 `--agy-output-font` / `--agy-output-size`（等比例随用户设置缩放），并将生硬的原始 MCP/文件工具名转换为可读中文阶段标签。
- **验证**：11/11 单元测试通过，`tsc --noEmit` 0 错误，重新打包部署至思源插件目录。
- **补充修复（v0.2.1a）**：修复 `/` 斜杠命令菜单键盘上下键切换时重绘 `innerHTML` 导致滚动条回顶且未跟随的问题，改为仅切换 `.agy-slash-active` 类并调用 `scrollIntoView({ block: "nearest" })`，同时将候选展示上限从 12 提升至 50。
- **补充增强（v0.2.1b）**：抽离共享快捷指令库 `src/ui/quickPrompts.ts`，在输入框上方快捷栏新增 **`⚡ 快捷指令`** 浮层入口，聊到任意轮次都可随时一键调用「生成思源文档到指定目录」「总结当前对话要点」「检索思源关联笔记」等常用 Prompt；若点选「生成思源文档到指定目录」且尚未选定目录，会自动先弹出目标目录选择框，选好后自动填入指令等待确认发送（不覆盖已有输入）。

### [迭代 v0.3.0] 类 VS Code Antigravity 现代极简界面重构
- **设计目标**：大幅降低界面视觉噪音，减少明面按钮数量，向 VS Code Antigravity 的现代克制风格靠拢（零功能删减）。
- **核心改动**：
  1. **统一极细线条 SVG 图标系统**（`src/ui/icons.ts`）：全面替换顶栏、输入栏、历史列表、操作栏中风格不一的 Unicode 符号与彩色 emoji，统一为 15px 单色线条 SVG，明暗主题下观感一致。
  2. **顶栏大幅精简**（`src/ui/ChatDockView.ts`）：明面按钮从 7 个精简为 3 个（`新建对话`、`历史会话`、`更多 ⋯`）；全屏显示、新窗口打开、查看额度余量、重命名对话、重连与插件设置全部收纳进 `⋯` 下拉菜单（进入全屏后顶栏自动出现「退出全屏」图标；点击套餐/上下文状态文字仍可直接打开额度面板，双击标题仍可直接改名）。
  3. **一体化圆角输入卡片**（`src/styles/index.css`）：将上下文标签、无边框透明输入框、底部三个轻量化幽灵图标（附加当前文档 / 目标目录 / 快捷指令）、无边框模型/思考强度/模式选择器及圆形 `↑` 发送 / `■` 停止按钮整合进同一张圆角卡片内。
  4. **对话流去框化与极简欢迎页**：移除 AI 回复外层矩形方框，直接在主画布自然延展；回复操作按钮改为低干扰淡显、悬停高亮；欢迎页改为居中极简排布并保持随输出字体/字号自适应。
- **验证**：11/11 单元测试通过，`tsc --noEmit` 0 错误，重新打包部署至 `<SiYuanWorkspace>\data\plugins\siyuan-antigravity`。
- **补充视觉微调（v0.3.0a）**：
  - 修复思源全局 `svg { fill: currentColor; }` 覆盖线性图标导致变成深色实心填充的问题：在 `src/styles/index.css` 中显式声明 `.agy-dock .agy-svg, .agy-dock .agy-svg * { fill: none !important; }`，并将 `more` 与 `stop` 也统一为无填充线条样式（侧边栏 Dock 图标保持原样不动）。
  - 重制 `icon.png`（`scripts/generate-icon.mjs`，256×256 4×4 超采样抗锯齿）：由亮蓝底改为更克制高级的深邃石墨圆角底 + 细腻高光描边 + 与侧边栏呼应的极简白色星芒。

### [迭代 v0.3.1] 回答全文复制/重新生成、提问复制/回退、右上端问答快速导航滑动条
- **核心改动**：
  1. **回答操作栏增强**（`src/ui/ChatDockView.ts`）：支持 **全文复制**（完整原始 Markdown 含公式/代码块）与 **重新生成**（最新回答一键直接重算；若重算更早的历史回答则先弹窗确认再干净截断重发，保留原上下文与图片）。
  2. **提问操作栏增强**（`src/acp/SessionStore.ts`、`src/acp/AcpClientService.ts`、`src/ui/ChatDockView.ts`）：鼠标悬停任意提问卡片显示 **复制** 与 **回退** 按钮；点击「回退」将移除该提问及之后轮次，自动开启纯净 ACP 会话并按需续接前置对话历史（防止丢弃轮次污染模型记忆），同时将该提问文本及附带截图回填至输入框方便修改重发。
  3. **消息区右上端「按问题-回答」快速滑动条**（`src/ui/ChatDockView.ts`、`src/styles/index.css`）：在消息画布右上角常驻极简刻度条（仅当存在提问时出现），随滚动实时高亮当前所在问答轮次；鼠标悬停展开「问答导航」目录，点击任意刻度或目录项平滑跳转至对应问题并触发柔和定位闪烁。
- **验证**：12/12 单元测试通过，`tsc --noEmit` 0 错误，重新打包部署至 `<SiYuanWorkspace>\data\plugins\siyuan-antigravity`。

### [迭代 v0.4.0] 多任务协议完整对齐、交互式问答卡片、划词/拖拽与双三角展开符修复
- **核心改动**：
  1. **ACP 交互式问答卡片（`elicitation/create`）**（`src/acp/AcpClientService.ts`、`src/acp/SessionStore.ts`、`src/ui/ChatDockView.ts`）：在 `initialize` 声明 `elicitation: { form: {} }`，当 AI 提出单选/多选/布尔/数值/文本表单问题时，输入框上方渲染原生风格交互卡片，支持直接点选提交、跳过或取消。
  2. **多任务进度清单（`plan` / `plan_update`）与动态旋转加载环**（`src/ui/icons.ts`、`src/ui/ChatDockView.ts`、`src/styles/index.css`）：声明 `plan: {}`，接管实时步骤清单并在输入框上方展示可折叠任务进度条；所有进行中的思考、工具步骤、任务清单项与压缩状态统一使用平滑旋转的极细无填充 SVG 加载环（`agy-spin`）；多步工具调用自动归组折叠并显示进度（如 `正在执行 · 1/3 步` → `已完成 3 个步骤`）。
  3. **运行中按 `Enter` 安全排队**：彻底消除运行中按回车误取消任务的陷阱——运行中发送文字自动进入后续队列并在当前任务结束后自动续发，可随时取消排队；仅点击停止按钮 `■` 或按 `Esc` 中断生成。
  4. **按时间顺序交错片段流（Segments）**：助手消息由固定三段重构为时间序片段流（`thought` / `tools` / `text`），精准呈现多阶段交错输出且不破坏全量复制与局部增量渲染。
  5. **上下文压缩与系统通知（`compaction_update` / `notice`）**：实时展示压缩中旋转状态条及完成/异常提示。
  6. **思源划词发送 & 拖拽块入框**（`src/siyuan/SiYuanBridge.ts`、`src/index.ts`、`src/ui/ChatDockView.ts`）：编辑器右键菜单（`open-menu-content`）与快捷键 `Alt+Shift+S` 支持只发送鼠标选中的文本片段；支持直接拖入思源块到输入卡片（高亮虚线反馈）自动转为 `@块` 上下文。
  7. **修复双三角展开符问题**（`src/styles/index.css`）：显式屏蔽所有浏览器及思源主题注入的 `details > summary::marker / ::-webkit-details-marker / ::before / ::after`，保证每个折叠栏仅显示唯一一个极细线性旋转箭头。
- **验证**：14/14 单元测试通过，`tsc --noEmit` 0 错误，生产打包并部署至 `<SiYuanWorkspace>\data\plugins\siyuan-antigravity`。
- **补充视觉微调（v0.4.0a）**：
  - **清理问答导航悬停多重浮层**：移除 `.agy-turn-nav` 与 `.agy-turn-tick` 上的 `aria-label`（思源全局脚本会拦截任意 `aria-label` 弹出黑底 `#tooltip`）和原生 `title`，悬停刻度条时仅干净展开「问答导航」目录面板。
  - **全部悬停提示跟随思源外观（明暗自适应）**（`src/ui/ChatDockView.ts`、`src/styles/index.css`）：将插件内所有按钮、上下文标签、模型选择器、额度分组、图片缩略图与排队取消按钮的原生 `title` 统一迁移为 `data-tip`，由轻量主题感知浮层 `.agy-tooltip` 接管渲染（复用 `var(--b3-theme-surface)` / `var(--b3-theme-on-background)` / `var(--agy-hairline)`，支持自动视口防裁剪，且滚动、点击或移出面板时即时收起），彻底消除浅色模式下出现黑底提示框的问题。

### [迭代 v0.4.1] 中间过程与思维链显示模式设置（默认不展开）
- **核心改动**：
  1. **新增过程展示策略模块**（`src/settings/processDisplay.ts`、`src/settings/SettingsManager.ts`）：支持 4 种主流 AI 交互界面模式并持久化到 `settings.json`：
     - `collapsed`（默认）：**完整显示每一步（默认折叠）** — 按时间顺序列出每段思维链与工具步骤，流式思考中与完成后均默认不自动展开，点击任意项随时展开。
     - `latest`：**仅显示最新一步（单行聚合）** — 借鉴 Gemini / ChatGPT 紧凑交互，运行中单行动态追踪最新思考或工具步骤，完成后收拢为单个可点击展开的「思考与执行过程」摘要栏。
     - `expanded`：**完整展开全部过程** — 默认展开全部思维链与工具时间线，便于实时观察完整推理。
     - `hidden`：**隐藏中间过程（仅看回答）** — 仅在正文出现前保留极简等待提示，专注阅读最终回复。
  2. **插件设置项与实时热切换**（`src/index.ts`、`src/ui/ChatDockView.ts`、`src/styles/index.css`）：在插件设置顶栏新增「中间过程与思维链显示模式」下拉选项，保存后当前对话内所有历史及进行中消息立即无刷新重排生效。
- **验证**：15/15 单元测试通过，`tsc --noEmit` 0 错误，生产打包并部署至 `<SiYuanWorkspace>\data\plugins\siyuan-antigravity`。

### [迭代 v0.5.0] 主流 AI 偏好补齐、消息弹窗大瘦身、设置页与商店页导引重构
- **核心改动**：
  1. **补齐主流 AI 交互偏好**（`src/settings/preferences.ts`、`src/settings/SettingsManager.ts`、`src/acp/AcpClientService.ts`、`src/ui/ChatDockView.ts`）：
     - **发送快捷键切换**：支持 `Enter 发送 / Shift+Enter 换行`（默认）与 `Ctrl+Enter 发送 / Enter 换行`，输入框占位提示与发送按钮浮层实时同步。
     - **自定义偏好指令（Custom Instructions）**：设置页支持持久化多行指令，新会话首轮自动静默注入（对话气泡保持干净），中途修改后下一轮即时更新生效。
     - **4 级工具调用权限策略**（`src/acp/permissionPolicy.ts`）：将原单一开关升级为「思源只读自动放行，写入逐次确认（默认）」「全部逐次确认（严格）」「思源笔记全部操作自动放行（读写免确认）」「放行全部工具权限（高危，含本机终端与文件）」；开启高危项需二次确认并在输入框上方常驻红色警示标签，支持一键切回默认安全策略，且向下兼容旧 `settings.json`。
     - **整场对话一键归档为思源文档**（`src/ui/conversationExport.ts`）：在顶栏 `⋯` 菜单新增「导出整场对话为文档」，将多轮问答格式化为规范 Markdown 写入所选目录。
  2. **大幅削减冗余 `showMessage` 弹窗**（`src/ui/ChatDockView.ts`、`src/index.ts`）：
     - 提问/回答「复制」改为按钮原地绿色 `✓ 已复制` 反馈（与代码块复制一致，零弹窗）；
     - 移除附加文档、拖块、划词/右键传块、设定目标目录、运行中排队、重命名、回退、刷新会话列表及切换会话写入状态时的 12+ 处冗余 `info` 弹窗，仅保留错误提示、跨面板文档写入成功与破坏性二次确认。
  3. **设置页与商店页（集市）文字导引重构**（`src/index.ts`、`src/i18n/`、`plugin.json`、`README_zh_CN.md`、`README.md`、`scripts/build.mjs`）：
     - 去除设置页底层术语，为思维链模式、快捷键、权限策略增加随下拉实时切换的简明说明，并在 CLI 路径设置项中实时显示 `agy` 自动探测结果（`detectAgyBinaryStatus`）；
     - `plugin.json` 升级至 `0.5.0`，移除指向无关仓库的错误 URL，拆分为独立中英文用户向商店说明（`README_zh_CN.md` / `README.md`），剔除本机开发路径与死链（开发命令迁至 `docs/04-development.md`）。
- **验证**：全部单元测试通过，`tsc --noEmit` 0 错误，生产打包并部署至 `<SiYuanWorkspace>\data\plugins\siyuan-antigravity`。
- **补充交互重构（v0.5.0a）**：
  - **工具权限策略迁至输入框底部工具栏**（`src/ui/ChatDockView.ts`、`src/index.ts`、`src/settings/preferences.ts`）：从设置页移除重复项，改为直接在输入框下方实时切换（`思源只读放行` / `全部逐次确认` / `思源读写放行` / `全部放行(高危)`）；选高危项时先弹二次风险确认，开启后在底部栏以警示红高亮显示。
  - **输入框底部栏中文化与精简模式**（`src/ui/composerConfig.ts`、`src/acp/AcpClientService.ts`）：隐藏对思源无意义的 `accept-edits`（该模式仅针对代码仓库本地文件），仅保留并中文化为「`标准模式` / `规划模式`」；保留模型原名与思考强度英文档位（`Low / Medium / High / Extra`），所有悬停提示统一中文化。
  - **修复设置页下拉框文字超宽截断**（`src/settings/preferences.ts`、`src/settings/processDisplay.ts`）：精简所有下拉选项标签至 6–11 字以内，完整解释留在左侧自动换行的动态描述中。
- **补充修复（v0.5.0b）**：
  - **输入框底部选项统一为简洁英文 + 精简中文悬停提示**（`src/ui/composerConfig.ts`、`src/settings/preferences.ts`）：模式保留 `Default / Plan`（继续隐藏无意义的 `accept-edits`），权限策略使用简短英文 `Read-only / Ask all / SiYuan R/W / Allow all`；缩短全部悬停说明，思考强度悬停简化为纯 `思考强度`。
  - **修复拖入单个思源块却带入整篇文档多个块的 Bug**（`src/siyuan/dragDropParser.ts`、`src/siyuan/SiYuanBridge.ts`）：思源 Protyle 拖拽块标时，`window.siyuan.dragElement` 实际指向整篇文档容器 `protyle.wysiwyg.element`，且 `dataTransfer.getData(gutterType)` 存的是整篇文档 HTML；真正的被拖块 ID 编码在 `dataTransfer.types` 的 MIME 键名 `application/siyuan-gutter<type>\u200b<subtype>\u200b<selectIds>` 中。改为按优先级精准解析 MIME 键名 / 顶层选中节点，彻底禁止递归抓取整篇文档和 `text/html`。
  - **消除底部下拉选项切换闪烁 & 重塑顶栏现代排版**（`src/ui/ChatDockView.ts`、`src/acp/AcpClientService.ts`、`src/styles/index.css`）：底部栏改为按键就地增量更新 `<select>`（不再重建 `innerHTML`）并配合 `setConfigOption` 乐观更新与排版 CSS 变量去重，彻底消除切换闪烁；顶栏升级为单行 40px 现代精简布局，会话标题改随 `--agy-output-font` + `500` 中等字重与柔和悬停胶囊，状态点与上下文百分比收拢进右侧圆角状态胶囊。
  - **上下文进度条统一为剩余比例语义 & 修复长步骤流式滚动条卡顿/抢焦**（`src/ui/ChatDockView.ts`、`src/styles/index.css`、`src/ui/icons.ts`）：上下文卡片改为「当前对话剩余上下文」并采用与其他额度一致的绿/黄/红余量语义（不再误用思源红色主题主色）；修复 `.agy-messages` 缺失 `min-height: 0` / `overflow-anchor: none`、`.agy-turn-nav` 遮挡滚动条顶部、以及流式渲染期间 `scrollTop` 抢夺鼠标拖拽滚动条的问题，并新增右下角轻量「滚动到底部 ↓」按钮。
  - **修复高危权限确认框误显「删除」按钮 & 重塑内联权限审批卡片**（`src/ui/ChatDockView.ts`、`src/acp/permissionPolicy.ts`、`src/styles/index.css`）：修正 `confirm()` 误传 `isDelete = true` 导致按钮变成「删除」的问题，明确显示「确认」；重构权限审批卡片以统一 `--agy-output-font` / `--agy-output-size` 排版与极简细线风格，将操作标题与按钮全部中文化（`创建思源文档` / `修改思源内容块`、`拒绝` / `本会话允许写入` / `允许`），并将原始 JSON 参数收进可折叠的「查看详细参数」。
  - **全量细节体检与收口修复（v0.5.0c）**（`src/styles/index.css`、`src/ui/markdownRenderer.ts`、`src/ui/TargetDirDialog.ts`、`src/ui/toolStepFormatter.ts`、`src/context/ContextManager.ts`、`src/ui/ChatDockView.ts`）：
    - 统一交互问答卡片（`.agy-elicit-card`）、任务进度条（`.agy-plan-card`）、压缩提示与排队条的字体字号为 `--agy-output-font` / `--agy-output-size` 及细线风格，去除问答卡片在浅色主题下发粉/发红的边框，柔和化欢迎页与对话框字重并清理死样式；
    - 移除 Markdown 链接残留的最后一个原生 `title=`（改用主题感知 `data-tip`）与双链前的彩色 `🔗` emoji；
    - 目标目录弹窗支持 `Enter` 快捷提交（兼容中文输入法）并修复快速切换笔记本时的异步竞态；
    - 补全 `toolStepFormatter.ts` 中常见思源 MCP 与内置工具的中文步骤名；
    - 修复同块多段划词上下文删除其一时误删同块全部标签的问题（改按索引精确移除）并在 `destroy()` 中清理 `configSelects`。
    - 提问卡片操作栏（`复制 / 回退`）改为绝对定位悬浮胶囊（贴于卡片右下边缘），彻底消除未悬停时卡片底部多出一行空白的问题，悬停亦不遮挡正文或引起布局抖动。
    - 参考思源自带智能体侧栏重塑问答消息排版（`src/ui/ChatDockView.ts`、`src/styles/index.css`、`src/acp/SessionStore.ts`、`src/ui/toolStepFormatter.ts`）：提问气泡改为右对齐（`max-width: 86%`），气泡下整行均为悬停感应热区，移入气泡或下方行即淡出「提问时间 + 复制 / 回退」极简图标；回答底部同样采用悬停淡出「复制 / 重新生成 / 追加 / 存为文档 + 回答时间」统一风格。
    - 修复历史会话回放与思考中中断时回答悬停操作栏不显示的 Bug（`src/acp/SessionStore.ts`、`src/acp/AcpClientService.ts`、`src/ui/ChatDockView.ts`）：`session/load` 回放结束及跨轮次时正确将历史助手消息置为 `completed`；点击停止中断时立即收敛为 `cancelled` 状态并屏蔽后续残余流分片；所有非流式回答均显示悬停操作栏与时间，且无正文内容时自动隐藏复制/追加/存为文档按钮、仅保留「重新生成」与时间。

### [迭代 v0.5.1] 多级子目录树选择、路径合法性校验与防覆盖安全建档
- **核心改动**：
  1. **路径校验与多级树规划模块**（`src/siyuan/docPath.ts`）：统一标准化 Windows 反斜杠 `\`、首尾空格与尾斜杠；严格拦截空层级（`//`）、`.` / `..` 路径穿越、控制字符/换行、过深层级（>10 级）、超长片段（>128 字符）及标题内含斜杠 `/` 或 `\`（避免标题被误拆成子目录）；基于思源内部 `.sy` 存储路径构建精确多级文档树。
  2. **全量多级目录查询与防静默覆盖建档**（`src/siyuan/SiYuanBridge.ts`、`src/ui/ChatDockView.ts`）：新增 `listAllDocsInNotebook`（单次 SQL 拉取全笔记本多级文档，失败自动回退有界递归 `listDocsByPath`）、`getActiveDocumentLocation` 与 `createDocumentSafely`（校验目标笔记本处于打开状态，创建前通过 `getIDsByHPath` 检测重名并自动顺延 `标题 (2)`，防止思源幂等接口静默丢弃新内容）。
  3. **交互式多级目录选择器弹窗**（`src/ui/TargetDirDialog.ts`、`src/styles/index.css`）：由单级下拉框升级为可展开/折叠的**多级缩进目录树 + 实时多级路径关键词搜索 + 「定位当前文档」一键跳转 + 实时路径预览与边界警告栏**（明确提示自动新建的父目录层级、同名路径歧义、重名自动顺延或非法原因）。
- **验证**：20/20 单元测试通过，`tsc --noEmit` 0 错误，生产打包并部署至 `<SiYuanWorkspace>\data\plugins\siyuan-antigravity`。

### [迭代 v0.5.2] 彻底修复回退泄露内部提示词/产生重复会话 & 多会话并发后台运行
- **核心改动**：
  1. **原生 `systemPrompt.append` 替代用户消息拼接 + 自动清理旧会话**（`src/acp/AcpClientService.ts`、`src/settings/SessionMetadataStore.ts`、`src/acp/SessionStore.ts`、`src/index.ts`）：
     - 利用实测确认支持的 ACP 能力 `_meta.antigravity.systemPrompt.append`，将回退保留的历史上下文与自定义偏好指令直接注入系统提示词，不再污染用户消息正文，历史会话回放时彻底不再出现 `<previous_conversation_history>` 等内部标签；
     - 对历史磁盘上已保存的旧会话增加 `sanitizeReplayedUserText` 回放兜底清理，打开旧记录同样干净；
     - 回退/重新生成并重新发送成功后，自动迁移自定义标题与置顶状态并静默清理被替代的旧会话，历史列表不再产生重复记录（若回退后未发送即放弃，原会话保持完好不丢失）。
  2. **多会话状态隔离与真并发后台运行**（`src/acp/SessionStore.ts`、`src/acp/AcpClientService.ts`、`src/ui/ChatDockView.ts`、`src/styles/index.css`）：
     - `SessionStore` 重构为按 `sessionId` 隔离的会话状态桶（`Map<string, SessionBucket>`），`session/update`、权限审批、交互问答、队列和停止中断全部按 `sessionId` 精确路由；
     - 运行中切换到其他历史会话或新建对话**不再中断当前正在执行的任务**；切回已缓存/运行中的会话时零延迟直切回实时流，无需重新 `session/load`；
     - 顶栏历史按钮与历史会话列表新增后台「运行中」旋转标记与「待确认」提醒徽章。
- **验证**：21/21 单元测试通过，`tsc --noEmit` 0 错误，生产打包并部署至 `<SiYuanWorkspace>\data\plugins\siyuan-antigravity`。

## 2026-12-21

### [调研报告] 5 端功能全面对比分析
- 新增 [docs/05-feature-comparison-report.md](./05-feature-comparison-report.md)：从认证额度、Agent 编排、上下文与多模态、富媒体渲染、对话交互、权限安全与窗口形态 7 大维度，将本插件与 `agy` CLI、VS Code Antigravity、Gemini 网页端及思源内置智能体侧栏全面对照，形成 P0 / P1 / P2 升级路线图。

### [迭代 v0.6.0] P0 原生能力完整承接与多模态富媒体升级
- **核心改动**：
  1. **任务清单全状态、并行子代理/工作流与后台等待可视化 + ACP 协议事件补齐**（`src/acp/SessionStore.ts`、`src/acp/AcpClientService.ts`、`src/ui/toolStepFormatter.ts`、`src/acp/permissionPolicy.ts`、`src/ui/ChatDockView.ts`）：
     - `initialize` 补齐 `subagents: {}` 能力声明，新增子会话到父会话映射路由，确保子代理事件与权限确认不会丢失在隐藏桶中；
     - `SessionStore` 全面兼容 `update_steps` 与 `plan_update` 的 `title`/`content` 与 `pending`/`in_progress`/`done`/`completed`/`skipped`/`failed` 状态，`.agy-plan-bar` 直观展示并行项数、跳过态与失败态；
     - 完整接入 `subagent_update`、`current_mode_update`（AI 切换模式自动同步底栏）、`prompt_suggestions_update`（回答末尾可点击追问芯片）、`compaction_summary_chunk` 与 `update_focus`；
     - 新增动态「后台等待状态条」（`.agy-bg-wait-bar`），当主代理派发 `invoke_subagent` / `run_workflow` / `swarm` / 后台 `run_command` / `schedule` 挂起等待回调时，明确显示正在等待的后台子代理角色或后台进程，不再误以为卡住；
     - `toolStepFormatter` 与 `permissionPolicy` 全面中文化子代理、工作流、Swarm、定时/后台任务与图片生成步骤。
  2. **通用本地文件附件与桌面端拖放支持**（`src/context/fileAttachments.ts`、`src/context/ContextManager.ts`、`src/ui/ChatDockView.ts`）：
     - 输入框工具栏新增「附加本地文件」按钮，拖放区同时兼容思源块拖放与系统本地文件拖放（PDF / Word / PPT / Excel / CSV / 代码 / 音视频 / 图片）；
     - 桌面端自动提取本地绝对路径（兼容 `File.path` 与 Electron `webUtils.getPathForFile`）并注入 `<attached_local_files>`，让 Antigravity 通过 `read_file` 原生多模态解析，非桌面端小文本文件自动内联降级。
  3. **Mermaid 图表渲染、代码语法高亮与本地/生成图片内联预览**（`src/ui/richMediaLoader.ts`、`src/ui/markdownRenderer.ts`、`src/ui/ChatDockView.ts`、`src/styles/index.css`）：
     - 零体积膨胀：按需复用思源内置离线 `/stage/protyle/js/mermaid/mermaid.min.js` 与 `/stage/protyle/js/highlight.js/highlight.min.js`，并在 `.agy-dock .agy-markdown` 内严格隔离明暗主题语法高亮配色（绝不污染思源编辑器全局主题）；
     - Mermaid 代码块支持图表渲染、流式防抖、源码/图表一键切换及容错回退；
     - 支持 Markdown 本地图片路径及 `generate_image` / `image-generator` 输出图片的内联缩略图预览、一键复制图片到剪贴板与点击放大灯箱（Lightbox）。
- **验证**：`npm run typecheck`、`npm test`（24/24 全部通过）、`npm run build`、`npm run deploy` 全部通过。

### [迭代 v0.6.1] 修复 Windows 历史会话文件锁无法删除 & 思源全图表类型支持与交互式缩放浏览
- **根因诊断与修复**：
  1. **修复回退/已打开历史会话在 Windows 上无法删除的 Bug**（`src/acp/AcpClientService.ts`）：
     - 实测确认：在 Windows 上，`agy acp` 进程打开过（`session/new` 或 `session/load`）的会话 SQLite `.db` 文件即使调用 `session/close` 后仍会被当前 `agy acp` 子进程持有文件句柄，导致 `agy conversations clean` 报错 `The process cannot access the file because it is being used by another process`（包括之前回退自动清理的旧会话与手动点击删除的会话）。
     - `deleteSessions` 新增：先尝试 `session/close` + `agy conversations clean`；若检测到 Windows 文件占用且当前无其他后台运行中的任务，则自动短暂重启 `agy acp` 子进程释放 `.db` 句柄、完成彻底删除后无缝重连并恢复当前所在会话；若为静默清理（回退替代旧会话）遇到占用，则加入 `deferredCleanupIds` 立即从列表隐藏并在下次重连或退出时彻底清理。
  2. **思源全套本地图表渲染支持**（`src/ui/richMediaLoader.ts`、`src/ui/markdownRenderer.ts`）：
     - 除 Mermaid 外，同步按需复用思源本地离线脚本支持 **Graphviz（`graphviz`/`dot`）、ECharts（`echarts` SVG 矢量渲染）、Flowchart.js（`flowchart`）、ABC 乐谱（`abc`）、PlantUML（`plantuml`/`puml`）以及安全过滤后的原生 `svg`**，统一提供「放大 / 源码 / 复制」工具栏与流式容错回退。
  3. **交互式缩放平移灯箱（图片 + 全部图表统一体验）**（`src/ui/MediaLightbox.ts`、`src/ui/ChatDockView.ts`、`src/styles/index.css`）：
     - 单击任意已渲染图表区域（或点击图表右上角「放大」）及任意图片，均可打开统一的全屏交互预览器；
     - 支持**鼠标滚轮以指针为中心平滑缩放（25%–600%）、鼠标拖拽平移、双击切换 200%/适应窗口、键盘快捷键（`+`/`-`/`0`/`Esc`）、一键复制高清 2x PNG 到剪贴板与导出矢量 SVG**。
- **验证**：`npm run typecheck`、`npm test`、`npm run build`、`npm run deploy` 全部通过。

### [迭代 v0.6.2] 重塑极简单行输入框工具栏（类 VS Code Antigravity 窄栏自适应）
- **变更背景**：窄侧栏下原 4 个独立动作图标 + 4 个原生 `<select>` 下拉框容易折成 3 行，原生 `<select>` 按最长选项撑出大片留白、折行后孤立竖线 `|` 残留，且过长占位符被截断半行并出现多余灰色滚动条。
- **核心改动**（`src/ui/composerConfig.ts`、`src/ui/icons.ts`、`src/ui/ChatDockView.ts`、`src/styles/index.css`）：
  1. **左侧收拢为单一 `+` 按钮**：点击弹出主题适配菜单，整合「附加当前思源文档 / 附加本地文件 / 指定生成思源目录」与「快捷指令」列表。
  2. **统一「模型 + 动态思考强度」选择器（对标 VS Code Antigravity）**：底栏仅保留一个贴合文字宽度的 `Gemini Neon · High ▾` 紧凑胶囊；点开浮层顶部按当前模型实际支持的挡位（0/2/3/4 档均动态适配）渲染分段思考强度条，下方列出全部可选模型。
  3. **模式与权限策略全面图标化**：
     - 对话模式改为列表图标（`Plan` 激活时高亮主题色），点击弹出 `Default / Plan` 菜单；
     - 工具权限改为盾牌/锁图标（`Read-only` 中性盾、`Ask all` 锁图标、`SiYuan R/W` 主题色勾盾、`Allow all` 警示红盾），点击弹出 4 档带中文说明的策略菜单。
  4. **单行极简布局 + 占位符与滚动条修复**：精简单行占位文案，`textarea` 空态/短文本隐藏滚动条（超过 180px 才出现）；整条底栏仅占 ~265px，窄侧栏也能保持干净的单行排布，彻底告别原生 `<select>` 留白与折行错位。
- **验证**：`npm run typecheck`、`npm test`（25/25 全部通过）、`npm run build`、`npm run deploy` 全部通过。
- **交互微调（v0.6.2a）**：调整「模型 + 思考强度」浮层的交互顺序与关闭时机——模型列表置于上方、思考强度分段条置于下方；点击切换模型后**保持浮层打开**并实时刷新该模型对应的思考强度挡位（若该模型无多档思考强度才自动关闭），点选思考强度后即完成并关闭，避免选模型后被迫二次打开菜单。

### [迭代 v0.6.3] 多会话配置与权限策略彻底隔离 & 欢迎页严格居中
- **核心改动**：
  1. **修复欢迎页偏左问题**（`src/styles/index.css`）：显示欢迎页时使用对称内边距并关闭右侧 `scrollbar-gutter: stable` 预留槽，实现严格居中。
  2. **多会话模型、思考强度、模式与权限策略完全隔离**（`src/acp/SessionStore.ts`、`src/acp/AcpClientService.ts`、`src/ui/ChatDockView.ts`）：
     - 将 `permissionPolicy` 从全局设置迁移至每个会话桶（`SessionBucket.permissionPolicy`），后台权限审批严格按请求所属 `sessionId` 的策略判定，绝不串扰；
     - 高危 `Allow all` 严格限定为**仅对当前会话生效**，绝不会污染其他并发会话或新建会话；非高危策略切换仅更新当前会话及后续新建会话默认值，不影响已打开或运行中的其他会话；
     - `configOptions` 按会话桶深拷贝隔离，不再被某一个会话的 `config_option_update` 覆写全局模板；`setConfigOption` 乐观更新与回滚均精确定位目标 `sessionId`；回退重建会话时继承被回退会话自身的模型/思考强度/模式/权限而非全局默认值。
- **验证**：`npm run typecheck`、`npm test`（26/26 全部通过）、`npm run build`、`npm run deploy` 全部通过。

### [迭代 v0.6.4] 系统级桌面消息通知（类 VS Code Antigravity 后台提醒）
- **核心改动**（`src/ui/desktopNotifier.ts`、`src/settings/preferences.ts`、`src/settings/SettingsManager.ts`、`src/acp/AcpClientService.ts`、`src/acp/SessionStore.ts`、`src/index.ts`、`src/styles/index.css`）：
  1. **覆盖 4 类关键 Agent 事件**：任务完成（附去除 Markdown 噪声后的回复摘要）、等待权限审批、AI 发起交互提问（`ask_question` / `elicitation`）与任务执行出错。
  2. **智能防打扰策略**：默认「仅后台或失焦时（推荐）」——窗口聚焦且正观看当前对话时不打扰；窗口失焦或后台并发会话触发时自动推送 Windows 原生系统通知（其中前后台失焦时的普通任务完成设 ≥5 秒耗时防抖，后台会话完成及权限审批/交互提问/报错均立即通知）。
  3. **点击通知直达会话**：点击系统通知自动将思源窗口拉回前台、展开侧栏并切换到对应的 `sessionId` 会话。
  4. **设置页可控与一键测试**：新增「桌面系统通知」三档模式（`仅后台或失焦时` / `始终通知` / `关闭`）及「测试」按钮，方便确认系统通知状态。
- **验证**：`npm run typecheck`、`npm test`（27/27 全部通过）、`npm run build`、`npm run deploy` 全部通过。

### [迭代 v0.6.5] Plan Mode / Artifact 原生闭环、`/artifact` 阅读器与任务进度条生命周期完善
- **核心改动**：
  1. **Artifact 解析与内联执行计划卡片**（`src/acp/artifactService.ts`、`src/ui/ArtifactDialog.ts`、`src/ui/ChatDockView.ts`、`src/styles/index.css`）：
     - 自动识别当前会话在 `~/.gemini/antigravity-cli/brain/<sessionId>/` 中生成的 `implementation_plan.md` 等成果物及其 `.metadata.json`，在回复下方渲染紧凑内联卡片（展示标题、文件名、摘要与「待确认」角标）；
     - 提供 **「查看全文」**（原生思源大弹窗阅读器，支持多 Artifact 标签页、完整 Markdown / KaTeX 公式 / 全套图表渲染与复制）、**「存为思源文档」** 及 **「批准并开始执行」**（自动由 `Plan` 切回 `Default` 并发送确认执行）；
     - 内置客户端 `/artifact` 斜杠命令（菜单可选、输入回车直开阅读器，不消耗额外模型轮次）。
  2. **思源环境轻提示注入系统提示词**（`src/acp/AcpClientService.ts`）：在 `session/new` 时通过 `_meta.antigravity.systemPrompt.append` 附带简短环境说明，告知模型当前运行在思源笔记桌面端侧栏且前端已支持 Artifact 展示与思源写入，不污染用户消息。
  3. **任务进度条生命周期优化**（`src/acp/SessionStore.ts`、`src/ui/ChatDockView.ts`）：已全部完成的进度条在下一轮新提问时自动清空（未完成任务保留），且非运行态/完成态在右侧提供轻量 `×` 手动关闭按钮。
  4. **修复行内公式多余竖向滚动条**（`src/styles/index.css`）：将 `.agy-math-inline` 改为 `display: inline; overflow: visible;`。
- **验证**：`npm run typecheck`、`npm test`（28/28 全部通过）、`npm run build`、`npm run deploy` 全部通过。
- **渲染补充修复（v0.6.5a）**（`src/ui/markdownRenderer.ts`、`src/styles/index.css`）：
  - 原生支持 GitHub 风格提示块（`> [!NOTE]` / `[!TIP]` / `[!IMPORTANT]` / `[!WARNING]` / `[!CAUTION]`），在聊天流与 Artifact 阅读弹窗中均渲染为带图标、语义左彩条与明暗主题适配底色的现代 Callout 卡片；
  - 顺带修复 CommonMark 严格规则下中文全角标点紧邻 `**加粗**`（如 `**“前置背景”**中`、`**王虹（Hong Wang）**与`）无法正常加粗的问题，并将基础 CSS 变量同步挂载到 `.agy-art-dialog` 确保弹窗样式完整一致。

### [迭代 v0.6.6] 修复重载插件后历史问答时间全部变成当前时间的问题
- **根因**：经实测 `agy acp` 的 `session/load` 历史回放仅下发 `user_message_chunk` / `agent_message_chunk` 正文而不含逐条消息时间戳（仅 `session/list` 带会话级 `updatedAt`），此前 `SessionStore` 在回放时直接写入 `Date.now()`，导致重载后历史消息全被标为当前时间。
- **修复**（`src/settings/SessionMetadataStore.ts`、`src/acp/SessionStore.ts`、`src/acp/AcpClientService.ts`、`src/index.ts`、`src/ui/ChatDockView.ts`）：
  - 在 `session-meta.json` 新增 `turnTimestamps` 持久化记录本插件内每轮真实的提问与回答时间，并在回退迁移与删除会话时同步维护；
  - `session/load` 回放期间不再伪造 `Date.now()`：有持久化记录（或后端携带时间戳）的历史会话精准还原真实时间，未记录过的早期/外部会话留空不显示虚假时间。
- **验证**：`npm run typecheck`、`npm test`（30/30 全部通过）、`npm run build`、`npm run deploy` 全部通过。

### [迭代 v0.6.7] 类 VS Code Antigravity 的 Artifact 审阅批注与图表缩放闭环
- **核心改动**（`src/ui/ArtifactDialog.ts`、`src/acp/artifactService.ts`、`src/ui/ChatDockView.ts`、`src/styles/index.css`）：
  1. **Artifact 阅读弹窗内置「边看边回复 / 批注」输入区**：查看 `implementation_plan.md` 等计划书时可直接对照 `Open Questions` 填写回答或偏好；
     - 留空点击 **「批准并开始执行」**：自动切回 `Default` 模式按默认方案执行；
     - 填写意见后提供双路径：**「提交修改意见」**（保持 `Plan` 模式让 AI 先修订计划）与 **「带意见开始执行」**（切回 `Default` 模式并携带你的回答立即开工，支持 `Ctrl+Enter` 快捷提交）。
  2. **划词悬浮「引用批注」**：在计划书正文里划选任意句子，即浮现「引用批注」胶囊按钮，点击自动把 `关于「所选原句」：` 填入底部回复框，复刻 VS Code Antigravity 逐段批注体验。
  3. **弹窗内图表交互对齐**：接通 `MediaLightbox` 缩放平移灯箱与「源码 / 图表」切换，在计划书阅读弹窗内点击 Mermaid 等图表或「放大」按钮即可全屏缩放查看与复制 PNG。
- **验证**：`npm run typecheck`、`npm test`（31/31 全部通过）、`npm run build`、`npm run deploy` 全部通过。
- **补充修复（v0.6.7a）**：明确区分「仅修改计划」与「带意见开始执行」的双重边界——点击「仅修改计划」时强制保持/切入 `Plan` 模式并发送明确的“暂不执行、仅修订计划书后再审阅”指令；点击「带意见开始执行」时强制切回 `Default` 模式并明确“无需再改计划，直接开始正式执行”。

### [迭代 v0.6.8] 修复回退会话重载丢前缀历史、全屏模式遮挡全部思源弹窗 & 全屏最大宽度设置项
- **根因诊断与修复**：
  1. **修复回退/重新生成会话重载后丢失前序对话记录的严重 Bug**（`src/settings/SessionMetadataStore.ts`、`src/acp/SessionStore.ts`、`src/acp/AcpClientService.ts`、`src/index.ts`）：
     - 根因：回退新建会话时将前序保留对话通过 `systemPrompt.append` 注入模型上下文并删除了旧会话，而 `agy` 磁盘 `session/load` 只回放新会话的聊天消息（不回放 `systemPrompt.append`），且此前中断（cancel）新回合时也误删了旧会话，导致重载后回退前的历史轮次丢失。
     - 修复：在 `session-meta.json` 新增 `rewindPrefixes` 持久化保留回退前的前序问答，重载回放时自动无损拼回并还原时间戳；同时严格限制仅在新回合**正常完成**（`!wasCancelled`）后才清理被替代的旧会话，防止中断导致数据丢失。
  2. **彻底修复全屏模式下遮挡思源全部原生弹窗的问题**（`src/ui/ChatDockView.ts`、`src/styles/index.css`）：
     - 根因：实测思源桌面端全局弹窗层级计数器 `window.siyuan.zIndex` 从 `10` 起步递增（`openInputDialog` / `confirm` / `Setting` / `TargetDirDialog` / `ArtifactDialog` / `showMessage` 初始层级仅 `11~20`），而 `.agy-fullscreen-host` 硬编码了 `z-index: 120`，导致全屏下遮挡所有思源原生对话框与消息条。
     - 修复：进入全屏时动态从 `++window.siyuan.zIndex` 分配层级，确保覆盖思源侧栏/编辑器（z-index 6–9）的同时，此后弹出的**全部思源弹窗、确认框、重命名框、设置页、目录选择器、Artifact 弹窗与 Toast 提示**均自然位于全屏层之上；并补充在全屏下点击思源双链或打开新建文档时自动退出全屏直达正文。
  3. **新增「全屏 / 新窗口内容最大宽度」设置项**（`src/settings/preferences.ts`、`src/settings/SettingsManager.ts`、`src/index.ts`、`src/ui/ChatDockView.ts`、`src/styles/index.css`）：
     - 提供 5 档可选宽度：`紧凑 (820px)` / `标准 (960px，推荐，新默认)` / `宽屏 (1120px)` / `超宽 (1360px)` / `铺满窗口 (100%)`，实时热生效。
- **验证**：`npm run typecheck`、`npm test`（32/32 全部通过）、`npm run build`、`npm run deploy` 全部通过。

### [迭代 v0.6.9] 恢复旧回退会话丢失的历史记录 & 修复重命名对话框标题居中偏斜
- **历史记录恢复**：
  - 从本机磁盘保留的原始会话日志（`~\.gemini\antigravity-cli\brain\e78ff9d3-151f-42ad-8da2-c889354a36a2\.system_generated\logs\transcript_full.jsonl`）完整提取了 `v0.6.8` 之前因回退丢失的 3 轮完整对话（含真实时间戳与计划书链接），写入 `session-meta.json` 的 `rewindPrefixes["0524baa2-847c-4817-affd-ba519d6f2d37"]` 与 `turnTimestamps`，使「Executing Implementation Plan With Preferences」会话 4 轮完整记录与原始时间全部还原。
  - 增强 `detectTurnArtifactHints`（`src/acp/artifactService.ts`）直接解析 Markdown 中的 `file:///.../brain/<id>/*.md` 链接路径，确保跨回退恢复的前序轮次上的 `implementation_plan.md` 计划书卡片也能直接打开原计划书文件。
- **重命名对话框标题居中修复**（`src/ui/ChatDockView.ts`）：
  - 根因：思源内置 `openInputDialog` 默认强制注入左上角 `titleIcon: "iconEdit"`（`18px` 图标 + `8px` 间距），在居中标题栏的思源主题下会将 `.b3-dialog__title-text` 向右推移 `13px`，导致标题明显偏右不居中。
  - 修复：改用与目录选择器/Artifact 弹窗一致的 `new Dialog({ title: "重命名对话", ... })`，纯文本标题无多余图标占位，居中/左对齐主题下均完全对称，同时统一术语为「重命名对话」。
- **验证**：`npm run typecheck`、`npm test`（33/33 全部通过）、`npm run build`、`npm run deploy` 全部通过。

### [迭代 v0.6.10] 优化 Artifact 计划书审阅交互：「提交反馈」暂存输入框不立即触发运行 & 按钮文案统一
- **核心改动**（`src/acp/artifactService.ts`、`src/ui/ArtifactDialog.ts`、`src/ui/ChatDockView.ts`）：
  1. **按钮文案统一**：将计划书审阅弹窗与内联卡片按钮统一命名为 **「提交反馈」** 与 **「批准并执行」**，语义更通用自然。
  2. **「提交反馈」改为安全暂存到聊天输入框（不立即发送）**：点击「提交反馈」或按 `Ctrl+Enter` 时，通过 `stageArtifactFeedbackDraft` 将整理好的反馈内容写入主聊天输入框并自动聚焦（多次暂存同一计划书的反馈会自动去重合并标题，不覆盖已有草稿），由用户继续补充、附块或确认后再手动发送。
  3. **「批准并执行」保持一键开工**：明确区分于「提交反馈」，点击后自动切回 `Default` 模式并携带所填回答/偏好直接开始执行。
  4. **统一弹窗底栏按钮视觉体系**（`src/ui/ArtifactDialog.ts`、`src/styles/index.css`）：将底栏 5 个按钮统一为 `.agy-art-btn`（等高圆角描边）+ 主操作 `.agy-art-btn-primary`（主题主色填充），消除混用思源 `b3-button--outline` / `--cancel` / `--text` 在部分主题下风格割裂的问题。
- **验证**：`npm run typecheck`、`npm test`（34/34 全部通过）、`npm run build`、`npm run deploy` 全部通过。

### [迭代 v0.6.11] 参考主流 AI Agent 实践完善网络稳定性、退避重连与安全自动重试机制
- **新增模块**（`src/acp/networkResilience.ts`）：
  1. **进程/连接层指数退避自动重连（`RECONNECT_POLICY`）**：`agy acp` 意外中断时自动按 `2s → 4s → 8s → 15s → 30s → 45s → 60s → 60s`（共 **8 次**，含 ±20% 随机抖动，总覆盖约 3.7 分钟）自动重连，并在重连成功后自动 `session/load` 恢复断线前正在进行的会话。
  2. **断网感知与联网自动唤醒**：监听浏览器 `offline` / `online` 事件；彻底断网时暂停消耗重连次数并提示「等待网络恢复后自动重连」，网络恢复瞬间清零计数并立即拉起连接。
  3. **单轮瞬态错误安全自动重试（`TURN_RETRY_POLICY`）**：针对网络波动/代理超时/429 限流/5xx 服务端繁忙，在 `2s → 5s → 10s → 20s → 30s`（最多 **5 次** 自动重试，含 ±20% 抖动与断网等待）内自动重试，并通过状态栏实时展示倒计时（点击停止按钮立即中止倒计时）；严格受**幂等安全门禁（`canSafelyAutoRetryTurn`）**保护——仅在尚未调用任何工具且尚未输出正文时自动重试，防止已写入思源或执行命令的轮次被盲目重复执行；鉴权/参数错误绝不盲目重试。
  4. **前端一键恢复入口**（`src/ui/ChatDockView.ts`、`src/styles/index.css`）：连接异常横幅内置「立即重连」按钮（跳过等待立即重连），错误消息卡片内置一键「重试」按钮。
- **验证**：`npm run typecheck`、`npm test`（36/36 全部通过）、`npm run build`、`npm run deploy` 全部通过。

### [迭代 v0.6.12] 会话标题改为原地点击行内编辑（移除重命名弹窗）
- **核心改动**（`src/ui/ChatDockView.ts`、`src/styles/index.css`）：
  1. **顶部标题栏点击即编辑**：单击顶部会话标题（或通过 `···` 菜单点击「重命名当前对话」）直接原地切换为行内输入框（自动聚焦并全选），`Enter` / 失焦保存、`Esc` 取消（不触发退出全屏）、留空恢复 AI 自动标题。
  2. **历史会话列表行内编辑**：在历史会话下拉列表中点击某条会话的编辑图标，直接在该行原地展开输入框重命名，不再弹出模态对话框；编辑期间屏蔽后台刷新对输入框的覆盖，避免打断输入。
  3. **行内编辑预填与全选优化**：点击任意会话标题（包括「新对话」）均直接预填当前显示标题并立即全选高亮，与历史列表行内编辑体验完全一致；若未作改动直接失焦/回车，不会把默认的「新对话」或 AI 标题误锁为自定义标题。
  4. **修复图表/图片灯箱放大时右上角误触思源窗口最小化/最大化/关闭按钮的问题**（`src/ui/MediaLightbox.ts`、`src/styles/index.css`）：打开灯箱时自动将浮层 Portal 挂载到 `document.body` 根层叠上下文（并声明 `-webkit-app-region: no-drag`），彻底脱离侧栏/弹窗的局部低层叠上下文，真正覆盖思源顶部窗口控制栏（`.toolbar__window`，`z-index: 502`）；关闭时自动还原 DOM 位置。
  5. **统一全插件消息提示组件，修复思源 `showMessage(..., "error")` 图标重叠与附带内核版本号的问题**（`src/ui/toast.ts`、`src/ui/ChatDockView.ts`、`src/ui/TargetDirDialog.ts`、`src/styles/index.css`）：全面排查全插件 28 处 `showMessage` 调用，改为统一走 `showToast(msg, ms, "info" | "warn" | "error")`（底层统一使用思源 `"info"` 通道并自带规范间距的描边图标），彻底消除思源 `"error"` 通道自动拼接 `v3.9.1-beta.9` 内核版本号以及在 Neo 等主题下红色警告三角遮挡首字的异常排版。
- **验证**：`npm run typecheck`、`npm test`（36/36 全部通过）、`npm run build`、`npm run deploy` 全部通过。

### [迭代 v0.7.0] 首次连接/账号一键登录引导 & 思源商店公开发布就绪
- **账号与环境连接自动化**（`src/acp/authService.ts`、`src/acp/SessionStore.ts`、`src/acp/AcpClientService.ts`、`src/ui/ChatDockView.ts`、`src/index.ts`、`src/styles/index.css`）：
  1. **新增 `authService.ts`**：封装 `agy login --status` 登录态解析、`agy plugin list --json` 思源官方 MCP 插件检测、`agy login` 可取消式一键浏览器 Google OAuth 登录、`agy logout` 切换账号及首次连接错误归类（`missing_agy` / `auth_required`）。
  2. **欢迎页自适应新手引导卡片**：已登录正常使用时零干扰；若未检测到 `agy` 或尚未登录 Google 账号，欢迎页自动呈现对应引导卡片，支持 **「一键使用 Google 登录」**（自动打开浏览器授权并在完成后自动连接）、复制 `agy login` 命令、打开设置指定路径与重连。
  3. **设置页「账号与环境自检」面板**：打开设置即自动检测 `agy CLI`、Google 登录邮箱及思源官方 MCP 三项状态，并提供一键「重新检测」与「Google 登录 / 切换账号」按钮；顶栏额度浮层同步展示当前登录邮箱；同时清理 `src/index.ts` 中最后 7 处原生 `showMessage` 为统一的 `showToast`。
- **思源商店（`siyuan-note/bazaar`）发版规范补齐**：
  1. 补齐 `MIT LICENSE`、更新 `plugin.json`（`author: "CSMsamuel"`、`url: "https://github.com/CSMsamuel/siyuan-antigravity"`、`version: "0.7.0"`）、重采样 `icon.png` 至集市推荐规格 `160×160`。
  2. 新增 `scripts/pack.mjs`（`npm run pack`）生成根目录合规的 `package.zip`（含清单与体积校验）及 `.github/workflows/release.yml` 自动发版工作流。
  3. `scripts/deploy.mjs` 改为读取 `SIYUAN_WORKSPACE` 环境变量或本地忽略的 `.deploy.local.json`，并对 `docs/` 本机路径完成脱敏；全面更新中英文 `README_zh_CN.md` / `README.md`，加入 AI 辅助开发、测试范围、随缘维护与鼓励 Fork 自维护声明及完整首次登录指南。
- **验证**：`npm run typecheck`、`npm test`（37/37 全部通过）、`npm run build`、`npm run pack`、`npm run deploy` 全部通过。
