# 开发计划与里程碑（Development Plan）

本项目按 5 个阶段推进，每个阶段均有明确的交付物与验收标准，开发进展同步记录于 [03-dev-log.md](./03-dev-log.md)。

---

## 阶段 1：环境调研与工程文档初始化
- [x] 验证本机 Node.js（`v24.15.0`）、npm（`11.12.1`）、`agy.exe`（`1.6.1`）与思源版本（`3.9.1-beta.7`）
- [x] 验证思源内置 MCP（`siyuan_workspace`）连通性与工具集
- [x] 确认思源官方插件规范（`plugin.json`、`commonjs2` 打包、`externals: ["siyuan"]`）
- [x] 初始化项目目录、开发文档（架构设计、开发计划、开发日志）与 `package.json`

## 阶段 2：`agy acp` 真实通信原型验证（Spike）
- [x] 安装 `@agentclientprotocol/sdk`（`v2.15.0`）与开发依赖
- [x] 编写并运行 `scripts/acp-smoke-test.mjs` 实测脚本
- [x] 记录 `agy.exe acp` 真实协议载荷：
  - `initialize` 响应与能力声明（支持 `load`/`resume`/`list`/`fork`/`close`、多模态 `image`/`audio`、`systemPrompt.append`）
  - `newSession` 响应（返回 `configOptions`: `model`、`thought_level`、`mode` 及 `_meta.antigravity.tier`）
  - `sessionUpdate` 实际事件类型（`agent_message_chunk`、`agent_thought_chunk`、`tool_call`、`tool_call_update`、`available_commands_update`、`usage_update`、`session_info_update`）
  - `requestPermission` 实际回调结构（含 `toolCall.rawInput` 与 `options` 列表）
- [x] 实测通过 `agy acp` 免 API Key 发起对话并调用 `siyuan_workspace` MCP 读取思源版本（`3.9.1-beta.7`）与 9 个笔记本
- [x] 将实测协议契约记录到开发日志

## 阶段 3：思源插件核心架构与后台服务实现
- [x] 创建 `plugin.json`、中英文 `i18n`、图标资源（`icon.png`）与 `scripts/build.mjs`（esbuild 打包 CJS + CSS + 拷贝清单）
- [x] 实现 `SettingsManager`（`agy` 路径自动探测、安全 `cwd`、权限策略与模型偏好持久化）
- [x] 实现 `AcpClientService`（Electron `window.require("child_process")` 兼容、原生 Web Streams 桥接、`@agentclientprotocol/sdk` 连接管理、重连、中断、模型/思考强度/模式切换、会话列表与恢复）
- [x] 实现 `SessionStore`（流式状态归约器，纯 TypeScript 可独立单元测试）
- [x] 实现 `SiYuanBridge`（获取块 Kramdown/子块、当前文档、笔记本与目录树、一键写入/创建文档、块链接跳转）
- [x] 实现 `ContextManager`（块 Context Chip 管理、当前文档附加、目标输出路径注入、Prompt 构造）

## 阶段 4：类 VS Code 思源右侧 Dock 侧栏 UI 与交互集成
- [x] 实现侧边栏面板 `ChatDockView`（适配思源明暗主题 CSS 变量）：
  - 顶栏：连接状态点、新建对话、历史会话列表、重连、设置入口、套餐/上下文用量提示
  - 消息流：用户消息（含附加块标签）、安全 Markdown 渲染、代码块一键复制、`siyuan://blocks/...` 与 `((id))` 可点击跳转
  - Agent 过程可视化：折叠式 Thinking 卡片、折叠式 Tool Call 状态卡片（含输入/输出）
  - 权限确认卡片：内联展示 `requestPermission` 选项按钮并回传给 `agy acp`
  - 回复快捷操作：复制 Markdown、追加到当前文档、一键存为新文档（含目录弹窗）
  - 底部输入栏：Context Chip 栏、`+ 当前文档`、`📁 指定输出目录`、模型/思考强度/模式选择器、发送与停止按钮
- [x] 集成思源钩子（`src/index.ts`）：
  - 注册右侧 Dock
  - 注册块图标菜单（`click-blockicon`）：「发送到 Antigravity（当前块）」「发送到 Antigravity（含子块）」
  - 注册文档标题菜单（`click-editortitleicon`）：「发送当前文档到 Antigravity」
  - 注册快捷键命令（`Alt+Shift+A`）
  - 注册思源原生插件设置弹窗

## 阶段 5：自动化测试、打包与部署到思源实测
- [x] 编写并运行单元测试（`tests/core.test.mjs`，5/5 全部通过）
- [x] 通过 `tsc --noEmit` 严格类型检查与思源插件加载器 CJS 导出验证
- [x] 执行生产构建（`npm run build`，`dist/index.js` 239.6kb + `dist/index.css` 10.0kb）
- [x] 执行一键部署脚本（`npm run deploy`），已部署至 `<SiYuanWorkspace>\data\plugins\siyuan-antigravity`
- [x] 完整更新 `README.md` 与 `docs/03-dev-log.md`
