# 功能全面对比分析报告（Feature Comparison Report）

> **评估基准版本**：`siyuan-antigravity` `v0.5.2`（基于本机 `agy.exe 1.6.1` ACP 协议实测）  
> **对标对象**：`agy` CLI（含 `--hub`）、VS Code Antigravity、Gemini 网页端、思源内置智能体侧栏  
> **生成日期**：2026-12-21  
> **核心目的**：在启动下一阶段升级前，系统盘点本插件与四大主流形态之间的**真实能力边界、体验差距与独有优势**，避免「只补局部、遗漏全局」，同时明确哪些应做、哪些保持精简边界。

---

## 一、核心结论摘要（Executive Summary）

1. **底层 Agent 能力零阉割**：经对本机 `agy acp` 实测，本插件启动会话后模型可获取与原版 Antigravity **完全一致的完整工具集**（`read_file` / `write_file` / `edit_file` / `run_command` / `manage_task` / `schedule` / `search_web` / `ask_question` / `update_steps` / `define_subagent` / `invoke_subagent` / `manage_subagents` / `send_message` / `run_workflow` / `swarm` / `call_mcp_tool` / `list_resources` / `read_resource`），且完整继承本机 Google OAuth 账号、全部 Skills、Slash 命令与 MCP 服务器。
2. **「感觉不如原版全面」的真正原因在前端承接层**：大约 70% 的观感差距并非协议或后端不支持，而是前端 UI 对 Antigravity 原生高级事件（如任务清单全状态、并行子代理、后台异步等待提示、模式联动、推荐追问、Mermaid/生成图预览、通用文件上传、会话分支 `session/fork`）的承接尚未完整。
3. **本插件已经拥有显著的差异化主场优势**：在**免 API Key 直连本地 Google OAuth**、**思源块/子块/整文档/拖放精准注入**、**多级目录树防覆盖安全建档**、**思源双链跳转**、**截图粘贴不污染资源库**、**思维链 4 档可控显示**以及**与思源明暗主题/字体字号原生融合**方面，已同时超越通用客户端与思源内置 AI。

---

## 二、全维度功能对比矩阵

图例：`✅ 完整支持` ｜ `🟡 部分支持 / 较基础` ｜ `⚙️ 后端支持但前端未专门承接` ｜ `❌ 不支持` ｜ `➖ 不适用`

### 1. 认证、模型与额度治理

| 功能维度 | 本插件 (`v0.5.2`) | `agy` CLI | VS Code Antigravity | Gemini 网页端 | 思源内置智能体 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| 免 API Key 复用 Google OAuth | ✅ | ✅ | ✅ | ✅ | ❌（需自备 API Key / BYOK） |
| 第三方 / 本地模型（Ollama 等） | ❌（由 agy 决定） | ❌ | ❌ | ❌ | ✅ |
| 多模型热切换（Gemini 4 系列 / Orchestrator / Claude 5.5） | ✅ | ✅ | ✅ | 🟡（仅 Gemini 系） | ✅（取决于配置的 Key） |
| 思考强度调节（Low / Medium / High / Extra） | ✅ | ✅（含 `none`/`max`） | ✅ | 🟡（仅固定模型档位） | 🟡（视供应商支持） |
| 执行模式切换（Default / Plan） | ✅（隐藏 `accept-edits`） | ✅（含 `accept-edits`/`auto`） | ✅ | ❌ | ❌ |
| 账号额度余量可视化（模型配额 + 重置倒计时） | ✅（顶部弹窗） | ✅（`agy usage`） | ✅（状态栏/面板） | ❌（仅模糊限流提示） | ❌ |
| 当前对话上下文窗口余量监控 | ✅（剩余百分比 + 色阶） | ✅ | ✅ | ❌ | 🟡（部分版本有 token 统计） |
| 登录/登出账号管理 UI | 🟡（引导终端 `agy` 登录） | ✅（`login`/`logout`） | ✅（图形化 OAuth） | ✅ | ➖ |

> **关键发现**：认证与额度监控已做到与 VS Code / CLI 接近齐平；主要细微差异是 `agy acp` 实际支持 `auth/logout`，且若未登录时目前依赖用户切终端运行 `agy`，缺少一键触发登录指引。

---

### 2. Agent 自主执行、多任务与多代理编排

| 功能维度 | 本插件 (`v0.5.2`) | `agy` CLI | VS Code Antigravity | Gemini 网页端 | 思源内置智能体 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| 工具调用链（文件 / 终端 / 搜索 / MCP） | ✅ | ✅ | ✅ | 🟡（内置搜索/Deep Research） | ✅（聚焦思源工具 + MCP） |
| 任务清单串行/并行进度（`update_steps` / `plan_update`） | 🟡（仅认 `completed`/`in_progress`，缺 `done`/`skipped`/`failed` 及 `update_steps` 兜底） | ✅ | ✅（显眼任务进度卡片） | ❌ | ❌ |
| 子代理派发（`invoke_subagent`：`research`/`browser`/`image-generator`/`self`/自定义） | ⚙️（后端原生可用，前端仅显示 `Run invoke_subagent`） | ✅ | ✅（独立子代理任务卡片与状态） | ❌ | ❌ |
| 多代理工作流 / 群组协作（`run_workflow` / `swarm`） | ⚙️（后端可用，前端无专属展示） | ✅ | ✅（含 Swarm 面板与总览） | ❌ | ❌ |
| 「等待后台进程/子代理完成」状态提示 | ⚙️（后端会自动等待唤醒，但前端仅泛泛显示“正在思考…”） | ✅ | ✅（明确展示等待中的后台任务） | ❌ | ❌ |
| 后台任务与定时任务（`manage_task` / `schedule`） | ⚙️（后端支持，前端无列表与取消入口） | ✅ | ✅ | 🟡（部分地区定时指令） | ❌ |
| Slash 命令与 Skills 生态（`/plan` `/compact` `/goal` `/boost` `/teamwork` `/browser` 等） | ✅（自动同步 `availableCommands` + 键盘选择） | ✅ | ✅ | ❌ | 🟡（自定义提示词模板） |
| 浏览器自动化代理（Browser Subagent） | ⚙️（后端可拉起 Chrome，但无嵌入画面回放） | ✅ | ✅（含操作截图/录屏 Artifacts） | ❌ | ❌ |
| 联网搜索与网页读取 | ✅ | ✅ | ✅ | ✅ | 🟡（需配置工具/MCP） |

> **关键发现**：这是**观感差距最大的一块**。后端能力 100% 都在，但因为前端对 `update_steps`、子代理、工作流、后台等待和 `subagent_update` 缺少专门的 UI 映射，用户很难像在 VS Code 里一样“一眼看清多个并行 task 的生老病死”。

---

### 3. 上下文输入与多模态能力

| 功能维度 | 本插件 (`v0.5.2`) | `agy` CLI | VS Code Antigravity | Gemini 网页端 | 思源内置智能体 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| 思源特定块 / 子块 / 整文档一键发送 | ✅（右键菜单 + 块图标 + 快捷键） | ❌ | ❌ | ❌ | ✅ |
| 思源块直接拖放进输入框 | ✅（支持单块与多选块精准解析） | ❌ | ❌ | ❌ | ✅ |
| 编辑器选中文本快捷问 AI / 局部改写 | 🟡（右键「发送选中内容到 Antigravity」，无原地行内替换） | ❌ | ✅（行内 Inline Edit） | ❌ | ✅（支持改写/续写/润色并替换或插入） |
| 输入框 `@` 模糊搜索引用文档/块/文件 | ❌ | ✅（`@` 文件补全） | ✅（`@` 文件/符号/文档） | 🟡（`@` Google Workspace 扩展） | 🟡（部分支持引用当前/检索） |
| 剪贴板截图粘贴（多图） | ✅（且不触发思源保存到 `data/assets/`） | 🟡（终端依赖剪贴板工具） | ✅ | ✅ | 🟡（部分场景受思源资源逻辑影响） |
| 通用本地文件上传/拖放（PDF / DOCX / XLSX / CSV / 代码 / 音频） | ❌（目前仅支持图片粘贴/选图） | ✅（路径引用 / `read_file`） | ✅（拖放任意文件） | ✅（支持 PDF/音视频/表格/代码包） | 🟡（以思源内文档为主） |
| 语音输入 / 语音对话 | ❌ | 🟡（`mic-serve`） | 🟡 | ✅（Gemini Live / 语音输入） | ❌ |
| 添加额外本地工作目录（`--add-dir`） | ❌（仅单个 `workingDir` 设置） | ✅（可重复 `--add-dir`） | ✅（多根工作区） | 🟡（GitHub 仓库 / Drive 文件夹） | ❌ |

> **关键发现**：我们在「思源块级上下文」上非常强，但在**通用文件拖放/上传**（如把一篇本地 PDF、表格或音频直接丢给 Antigravity 分析）和**输入框 `@` 快速检索引用思源文档**方面有明显短板；此外「选中文字后一键原地润色/插入下方」也是笔记场景里思源内置 AI 的高频爽点。

---

### 4. 内容渲染、富媒体与成果物交付

| 功能维度 | 本插件 (`v0.5.2`) | `agy` CLI | VS Code Antigravity | Gemini 网页端 | 思源内置智能体 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Markdown 渲染（表格/任务列表/引用/嵌套列表） | ✅ | ✅（终端渲染） | ✅ | ✅ | ✅ |
| LaTeX 数学公式（KaTeX 行内 + 块级） | ✅（复用思源本地 KaTeX） | ❌（纯文本） | ✅ | ✅ | ✅ |
| 代码块一键复制 & 语言标签 | ✅ | ✅ | ✅ | ✅ | ✅ |
| 代码块语法高亮（着色） | ❌（目前仅等宽暗底，无词法着色） | ✅ | ✅ | ✅ | ✅ |
| **Mermaid 流程图 / 时序图 / 架构图渲染** | ❌（仅显示源码代码块） | ❌ | ✅（原生渲染） | 🟡（Canvas 可渲染） | ✅（思源原生支持 Mermaid） |
| **AI 生成图片 / 本地图片路径内联预览** | ❌（`image-generator` 生成后仅显示文件路径） | ❌ | ✅（内联缩略图与放大预览） | ✅（Imagen / Nano Banana 内联出图） | 🟡（若返回图片 URL 可显示） |
| Artifacts 成果物独立审阅 / Canvas 协同编辑 | ❌ | 🟡（写入文件） | ✅（Artifacts 面板 + 批注反馈） | ✅（Canvas 双栏实时编辑） | 🟡（直接写回思源文档即天然 Canvas） |
| Generative UI / MCP App 交互组件渲染 | ❌ | ❌ | ✅（HTML Widget & MCP App 侧栏） | ✅（动态图表/交互卡片） | ❌ |
| 思源双链 `((id))` & `siyuan://blocks/` 可点击跳转 | ✅ | ❌ | ❌ | ❌ | ✅ |
| 一键追加到当前思源文档 | ✅ | ❌ | ❌ | ❌ | ✅ |
| 指定多级子目录安全存为思源新文档（防重名覆盖） | ✅（树形弹窗 + 搜索 + 定位当前文档） | ❌ | ❌ | ❌ | 🟡（基础建档，无防静默覆盖校验） |
| 导出整场对话为思源文档 | ✅ | 🟡（复制/日志） | 🟡 | ✅（导出至 Google Docs） | 🟡 |

> **关键发现**：在思源这种强笔记/知识库场景下，**Mermaid 图表渲染**、**代码块语法高亮**和**AI 生成图片的内联显示（甚至一键转存到思源文档）**投入很小但体验跃升极大。

---

### 5. 对话流交互与会话管理

| 功能维度 | 本插件 (`v0.5.2`) | `agy` CLI | VS Code Antigravity | Gemini 网页端 | 思源内置智能体 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| 思维链与工具过程 4 档显示模式（默认折叠 / 仅最新 / 展开 / 隐藏） | ✅（实时热切换） | 🟡（固定风格） | 🟡（默认折叠，档位较少） | 🟡（仅折叠/展开思考） | 🟡（简单折叠） |
| 单轮消息复制 / 重新生成 / 干净回退重问 | ✅（`systemPrompt.append` 无污染） | ✅ | ✅ | ✅（含编辑重发与多草稿） | ✅ |
| **对话分支（Fork：保留原线同时从某轮分叉）** | ❌（`agy acp` 已支持 `session/fork`，前端未接入） | ✅ | ✅ | ❌ | ❌ |
| 问答对快速导航条（右侧滑块） | ✅（含当前轮高亮与主题悬浮提示） | ❌ | ✅ | ❌ | ✅ |
| 运行中排队发送下一条追问（Queue） | ✅（可随时移除） | ✅ | ✅ | ❌（需等本轮结束） | ❌ |
| 多会话后台并发运行（切历史不中断） | ✅（含“运行中/待确认”徽标与红点提示） | ✅（`agentview`） | ✅ | ✅ | 🟡 |
| 历史会话搜索 / 重命名 / 删除 | ✅（同步清理子代理磁盘数据） | ✅（`conversations`） | ✅ | ✅ | ✅ |
| 历史会话置顶 / 星标 / 分组归档 | ❌ | 🟡（CLI/API 支持） | ✅（Pin / Star / Tag） | ✅（Pin 置顶） | ❌ |
| 回答后推荐下一步追问（Prompt Suggestions） | ❌（ACP 有 `prompt_suggestions_update`，未接入） | 🟡 | ✅ | ✅（推荐追问芯片） | ❌ |
| 上下文手动/自动压缩（`/compact` + 压缩进度提示） | ✅（支持 `/compact` 与状态条，缺摘要预览） | ✅ | ✅ | ❌（无感截断） | 🟡 |
| 跨会话运行总览（Agent View） | 🟡（需点开历史抽屉查看徽标） | ✅（`agy agentview`） | ✅（独立会话总览视图） | ❌ | ❌ |

> **关键发现**：我们在「多会话并发 + 干净回退 + 4 档过程显示 + 消息排队 + 问答导航」上已经非常扎实；补上 **`session/fork` 对话分支**、**历史置顶/星标** 和 **`prompt_suggestions_update` 推荐追问** 后，会话交互体验就能直接对标甚至超过网页端。

---

### 6. 人机协同（Human-in-the-Loop）与权限安全

| 功能维度 | 本插件 (`v0.5.2`) | `agy` CLI | VS Code Antigravity | Gemini 网页端 | 思源内置智能体 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| 权限策略分层 | ✅（4 档：`Read-only` / `Ask all` / `SiYuan R/W` / `Allow all`，底栏直切） | ✅（默认询问 / `--dangerously-skip-permissions`） | ✅（多档审批 + 规则白名单） | ➖ | 🟡（偏宽松或统一确认） |
| 单会话临时放行思源写入 | ✅（「本会话允许写入」一键放行） | 🟡（Allow always） | ✅ | ➖ | ❌ |
| AI 主动向用户提问（`ask_question` / `elicitation` 表单） | ✅（支持单选/多选/文本/数字/开关） | ✅ | ✅ | ❌（仅纯文字追问） | ❌ |
| **写操作 Diff 对比预览 & 逐块审阅回滚** | ❌（审批卡仅展示工具名与可折叠 JSON 参数） | ✅（终端 Diff） | ✅（编辑器内联 Accept/Reject Diff） | ➖ | ✅（支持逐块检查与历史快照回滚） |
| 沙箱终端限制（`--sandbox`） | ❌（`agy acp` 支持 `--sandbox` 参数，设置页未暴露开关） | ✅ | ✅ | ➖ | ➖ |
| AI 切入/退出模式自动同步（`current_mode_update`） | ❌（前端未监听该事件） | ✅ | ✅ | ➖ | ➖ |

> **关键发现**：我们的 4 档权限 + 中文化审批卡已经很实用，但当 AI 修改笔记块或本地文件时，审批卡只看原始 JSON 不够直观；若补上**可读的修改内容预览（Diff/正文摘要）**，安全性与信任感会大幅提升。同时设置页可按需提供可选的 `--sandbox` 终端沙箱开关。

---

### 7. 个性化配置、窗口形态与生态管理

| 功能维度 | 本插件 (`v0.5.2`) | `agy` CLI | VS Code Antigravity | Gemini 网页端 | 思源内置智能体 |
| :--- | :---: | :---: | :---: | :---: | :---: |
| 全局自定义指令（Custom Instructions） | ✅（原生走 `systemPrompt.append`） | ✅（Rules / AGENTS.md） | ✅（Rules / Skills） | ✅（Saved Info / 长期记忆） | ✅（自定义系统提示词） |
| 自定义快捷 Prompt / 角色预设（Gems） | 🟡（仅 4 个内置思源快捷动作，不可自定义增删） | ✅（自定义 Skills / Agents） | ✅（自定义 Skills / Agents） | ✅（Gems 专属助手） | ✅（自定义提示词列表） |
| 输入/输出字体与字号跟随主界面 + 独立微调 | ✅（含实时探测与恢复默认） | ➖（跟随终端） | 🟡（跟随 VS Code） | ❌ | 🟡（跟随思源，不可单独微调） |
| 发送快捷键切换（Enter / Ctrl+Enter） | ✅ | ✅ | ✅ | 🟡 | ✅ |
| 窗口形态（侧栏 Dock / 沉浸全屏 / 独立新窗口） | ✅（三形态完整支持） | 🟡（终端 / `--hub` Web UI） | ✅（侧栏 / 编辑器 Tab / 独立窗） | 🟡（浏览器页签） | 🟡（侧栏为主） |
| 插件 / Skills / MCP 状态查看面板 | ❌（仅探测 `agy` 路径与版本） | ✅（`agy mcp/plugin/agents`） | ✅（Plugins Manager 图形界面） | 🟡（Extensions 开关） | ✅（内置工具/MCP 设置页） |
| 跨端支持（移动端 / 浏览器 / 远程控制） | ❌（仅思源桌面端 Electron） | ✅（`remote-control` / `--hub`） | 🟡（桌面端 + Remote-SSH） | ✅（全平台 Web / App） | ✅（全端可用，依赖 HTTP API） |

---

## 三、本插件的独有优势（已领先于对标产品的部分）

在讨论补齐短板之前，必须明确我们已经建立起来的**核心护城河**——后续迭代绝不能为了堆功能而破坏这些优势：

1. **零额外付费 / 免 API Key + 满血 Antigravity 生态**：与思源内置智能体最大的区别在于，不用单独购买维护多套 API Key，直接复用本机 Google Antigravity 订阅配额（涵盖 Gemini 4 全系、Orchestrator、Claude 5.5）以及本机所有 MCP/Skills。
2. **最深度、最安全的思源块级双向工作流**：
   - 输入侧：块菜单、文档菜单、选区菜单、单/多块精准拖放、截图粘贴不污染资源库；
   - 输出侧：双链点击直达、一键追加当前文档、多级目录树弹窗 + 重名防静默覆盖安全建档、整场对话导出。
3. **极度克制且贴合思源审美的交互体验**：
   - 无填充细线图标、全主题跟随的自定义悬浮提示（无系统黑底 Tooltip）、字体字号实时同步思源主界面、4 档思维链显示可控、4 档权限策略底栏直切且零闪烁。
4. **真正的非阻塞多会话并发**：在思源里后台跑一个长任务时，可以自由切去翻看或新建其他会话，顶部和历史抽屉有清晰状态角标。

---

## 四、后续升级建议路线图（按投入产出比分级）

建议分三批推进，**优先做 P0**（彻底消除“感觉不如 VS Code 原版”的核心体验断层），P1 按你的使用频率挑选，P2 保持轻量克制：

### P0｜核心能力承接补齐（强烈推荐优先实施）
1. **任务清单、子代理与后台等待可视化升级**
   - `SessionStore` + `ChatDockView` 完整支持 `update_steps` 与 `plan_update` 的全部状态（`pending` / `in_progress` / `done` / `completed` / `skipped` / `failed`），让串行与并行 task 进度一眼可见；
   - `toolStepFormatter` 与过程卡片专门解析 `invoke_subagent`、`define_subagent`、`manage_subagents`、`send_message`、`run_workflow`、`manage_task`、`schedule`、`swarm`，清晰展示**子代理角色（Role）、类型（research/browser/self 等）与任务摘要**；
   - 新增**「正在等待后台子代理 / 后台任务完成…」动态状态条**，彻底消除等待唤醒时的“假卡死感”；
   - 接入 ACP 剩余标准协议事件：`subagents: {}` 能力声明、`subagent_update`、`current_mode_update`（AI 切换模式时自动同步底栏下拉框）、`prompt_suggestions_update`（回答末尾展示可一键点击的推荐追问芯片）。
2. **通用本地文件附件支持（PDF / 文档 / 表格 / 代码 / 音频）**
   - 在输入框工具栏与拖放区支持附加本地任意文件（图片继续走 base64 视觉块；文本/代码/PDF/音频等通过路径上下文或 ACP 内容块传递给 `agy`，让 Antigravity 用 `read_file` 原生多模态解析，完全解锁论文 PDF、Excel 表格、音视频分析能力）。
3. **Mermaid 图表渲染 + 代码语法高亮 + AI 生成图片内联预览**
   - 在回答区域直接渲染 ` ```mermaid ` 图表（支持复用思源内置 Mermaid 引擎或轻量加载）；
   - 为代码块接入轻量语法高亮（适配明暗主题）；
   - 当工具输出或回答包含本地生成的图片（如 `image-generator` 输出）时，支持在聊天气泡中内联显示缩略图与一键复制到剪贴板/插入思源文档。

### P1｜高频笔记工作流增强（推荐按需选择）
4. **对话分支（`session/fork`）**：在任意消息上除「回退」外增加「从此处分支」，复用 `agy acp` 原生 `session/fork` 能力，探索不同思路不丢失原对话。
5. **输入框 `@` 快捷搜索引用思源文档/块**：输入 `@` 弹出思源文档模糊检索浮层，选中即插入 Context Chip（无需先去目录树打开文档再点附加）。
6. **编辑器选区 AI 快捷动作闭环**：选中思源正文后，除「发送到侧栏」外，可补充快捷指令（总结/润色/翻译/解释）并支持一键「替换原选区 / 插入选区下方」。
7. **历史会话置顶（Pin）与可自定义快捷 Prompt 预设**：把常用历史置顶，并允许用户在设置中维护自己的常用指令/角色模板（类似精简版 Gems）。
8. **写操作权限审批可读 Diff / 正文摘要预览**：当审批 `block.update` / `document.create` / `edit_file` 时，展示更清晰的内容变更预览而非仅原始 JSON。

### P2｜进阶治理与可选能力
9. **环境与生态只读诊断面板**：在设置页直观查看当前 `agy` 已加载的 MCP 服务器列表、账号登录状态、一键检查/重连。
10. **多工作目录（`--add-dir`）与终端沙箱（`--sandbox`）可选开关**：适合同时拿思源笔记和本地代码仓联合协作的用户。
11. **语音输入**：借助桌面端音频采集/浏览器语音能力实现语音转文字输入。

### 明确不建议强行复刻的边界项
- **不做重型 IDE 编辑器 / Git 冲突解决器 / 嵌入浏览器录屏播放器**：思源的主场是知识库与写作，代码级 Diff 与浏览器自动化由 `agy` 后端原生调用即可，避免插件体积失控、破坏轻盈感。
- **不自建 BYOK API Key 引擎**：与思源内置智能体形成清晰分工，本插件专注把「免 Key 本地 Google Antigravity + 思源深度协同」做到极致。

---

## 五、参考实测依据

- 本插件源码盘点：`src/acp/AcpClientService.ts`、`src/acp/SessionStore.ts`、`src/acp/permissionPolicy.ts`、`src/ui/ChatDockView.ts`、`src/ui/markdownRenderer.ts`、`src/ui/toolStepFormatter.ts`、`src/settings/SettingsManager.ts`
- 本机实测：`agy.exe 1.6.1`（`agy --help`、`agy acp --help`、`initialize` 能力探测、`session/new` 暴露工具与 `availableCommands` 实测、`invoke_subagent` 完整回合实测）
- ACP 协议定义：`@agentclientprotocol/sdk` v1/v2 `ClientCapabilities` 与 `SessionUpdate` Schema
