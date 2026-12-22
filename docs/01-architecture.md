# 技术架构设计（Architecture）

## 1. 项目目标

在 **思源笔记（SiYuan Note）桌面端** 中实现一个原生风格的侧边栏插件 **`siyuan-antigravity`**，使体验贴近 **VS Code Antigravity 扩展**：

- **免 Gemini API Key**：通过官方 **ACP（Agent Client Protocol）** 接入本机 `agy acp`，直接复用 Google 账号 OAuth 登录态与 Antigravity 订阅额度。
- **思源深度联动**：
  - 支持将思源中任意一个或多个 **内容块（Block）**（含可选子块）或 **当前文档** 附加为上下文标签（Chip）发送给 Antigravity；
  - 支持指定 **目标笔记本与父文档路径**，让 Antigravity 直接通过思源内置 MCP 生成符合思源格式的文档（含双链 `((block-id "文本"))`、Kramdown 语法、块属性等），或由插件辅助一键插入当前文档；
  - 支持点击回复中的 `siyuan://blocks/<id>` 链接直接跳转定位。
- **完整 Agent 交互**：流式正文渲染、可折叠思考过程（Thinking）、工具调用卡片（Tool Calls）、工具权限审批弹窗（Allow / Deny）、模型与思考强度切换、执行模式切换、多会话新建与恢复。

---

## 2. 系统架构图

```mermaid
flowchart LR
    subgraph SiYuan["思源笔记桌面端 (Electron)"]
        UI["右侧 Dock 聊天面板\n(消息流 / Thinking / Tool / 审批 / 上下文标签)"]
        Hooks["块标菜单 & 快捷键\n(click-blockicon / addCommand)"]
        Bridge["SiYuanBridge\n(内核 HTTP API: getBlockKramdown / lsNotebooks / openTab)"]
        Ctx["ContextManager\n(块上下文 / 当前文档 / 目标输出路径)"]
        ACP["AcpClientService\n(@agentclientprotocol/sdk + child_process)"]
    end

    subgraph Local["本机 Antigravity 运行时"]
        AGY["agy acp (stdio JSON-RPC / NDJSON)\n复用 Google OAuth 登录态"]
        MCPClient["内置 MCP 客户端\n(~/.gemini/config/plugins/siyuan)"]
    end

    subgraph Kernel["思源本地内核 (127.0.0.1:6806)"]
        MCPServer["内置 MCP 服务 (/mcp)"]
        CoreAPI["思源内核 API (/api/*)"]
    end

    Hooks --> Bridge
    Bridge --> CoreAPI
    Bridge --> Ctx
    UI <--> Ctx
    UI <--> ACP
    ACP <-->|"stdin / stdout (NDJSON)"| AGY
    AGY --> MCPClient
    MCPClient <-->|"Streamable HTTP + Token"| MCPServer
```

---

## 3. 核心模块划分

| 模块 | 路径 | 职责 |
| --- | --- | --- |
| **入口与生命周期** | `src/index.ts` | 注册思源 `Dock` 侧栏、块图标菜单（`click-blockicon`）、快捷键、插件设置弹窗；管理 `onload` / `onunload` 清理 |
| **ACP 通信服务** | `src/acp/AcpClientService.ts` | 在 Electron 中通过 `window.require("child_process")` 启动 `agy acp`；基于 `@agentclientprotocol/sdk` 完成初始化、会话管理、流式事件分发、模型/思考强度/模式切换、权限审批回调 |
| **会话状态归约器** | `src/acp/SessionStore.ts` | 将 ACP 协议流式事件（正文 chunk、思考 chunk、工具调用创建与更新、权限请求、错误）归约为可测试、可渲染的结构化消息状态树 |
| **思源桥接层** | `src/siyuan/SiYuanBridge.ts` | 封装思源内核 API：获取块 Kramdown、获取子块、获取当前文档内容与路径、列出笔记本与文档树、创建文档/追加块、打开指定块链接 |
| **上下文与提示词构造** | `src/context/ContextManager.ts` | 管理已附加的块（Block Chip）、当前文档、目标输出目录，并在发送前组装结构化提示词（含 Block ID、文档路径、Kramdown 源码及思源格式约定） |
| **侧栏 UI 视图** | `src/ui/ChatDockView.ts` + `src/styles/index.css` | 使用思源原生 CSS 变量（`--b3-theme-*`）构建自适应明/暗主题的侧边栏界面、Markdown 渲染、代码复制、块链接跳转与审批卡片 |
| **设置与持久化** | `src/settings/SettingsManager.ts` | 通过思源插件 `loadData` / `saveData` 存储 `agy` 路径、工作目录、默认模式、连接行为等用户配置 |

---

## 4. 关键技术决策与安全边界

1. **为什么走 `agy acp` 而不是 `google-antigravity` Python SDK？**
   - 官方 Python SDK 仅支持 `GEMINI_API_KEY` / Vertex ADC / 本地模型，不支持个人 Google 账号订阅登录；
   - `agy acp` 是 Google 官方面向第三方编辑器开放的标准协议，直接复用本机 `agy` 的 Google OAuth 登录态与所有已安装插件（包括 `siyuan-antigravity-plugin`）。
2. **为什么不让 Agent 直接操作思源 `data/` 磁盘文件？**
   - 思源官方严禁外部进程直接写 `data/` 下的 `.sy` 文件，否则会导致索引损坏与云同步冲突。
   - 因此插件拉起 `agy acp` 时默认将 `cwd` 设为一个安全工作目录（如独立临时/工作目录，而非思源 `data/`），并引导 Agent 始终通过思源内置 MCP 服务（`http://127.0.0.1:6806/mcp`）安全读写笔记。
3. **Electron 与跨平台防护**
   - 仅在检测到 Electron 桌面端环境（`typeof window !== "undefined" && typeof window.require === "function"`）时启动本地 `agy acp` 子进程；在 Web/移动端优雅提示仅支持桌面端（后续可扩展为连接本地 WebSocket Bridge）。
4. **凭据隔离**
   - 插件**不存储**任何 Google 凭据或思源 API Token；Google 登录由 `agy` 系统密钥环管理，思源 MCP 鉴权由 `siyuan-antigravity-plugin` 管理，插件自身与思源前端同源通信直接走思源内置 `fetchPost`（无需额外 Token）。
