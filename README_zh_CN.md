# Antigravity 智能助手

[English](./README.md) | **简体中文**

在 **思源笔记桌面端** 原生使用 **Google Antigravity** ——通过官方 **Agent Client Protocol (ACP)** 连接本机 `agy`，**无需填写 Gemini API Key**，直接复用本机 Google 账号与订阅额度，并与思源笔记块、目录及官方 MCP 协同工作。

> **说明**
> 本插件主要由 AI 辅助制作，目前仅在 **Windows 思源桌面端** 完成实际测试（macOS / Linux 尚未实机验证），未经过全面回归测试。项目由作者不定期维护，不保证长期稳定更新；如遇问题欢迎提交 Issue 反馈。

---

## 核心功能

- **免 API Key，复用 Google 账号与额度**
  通过本机 `agy` 直接连接 Google Antigravity（支持个人版、Google AI Pro / Ultra、Workspace 等订阅）；内置一键 Google 浏览器登录引导、顶栏实时额度与剩余上下文查看，以及模型、思考强度与对话模式（`Default` / `Plan`）切换。
- **思源上下文传入**
  支持块标右键（当前块 / 含子块 / 多选）、划词发送、直接拖块入框、附加当前文档或本地文件，以及 `Ctrl+V` 纯内存粘贴截图（不写入思源 `data/assets/` 资源库）。
- **直接生成与归档思源文档**
  支持选择目标笔记本与多级目录，直接让 AI 生成规范思源文档；单条回复支持复制、重新生成、追加到当前文档或存为新文档，并支持整场对话导出与思源双链点击跳转。
- **Plan Mode 计划审阅与分级权限控制**
  支持查看与批注 `implementation_plan.md` 执行计划后再决定执行；按会话提供 4 级工具权限策略（`Read-only` / `Ask all` / `SiYuan R/W` / `Allow all`），兼顾自动化效率与数据安全。
- **多会话与灵活视图**
  支持历史会话管理、对话回退重编，以及侧边栏、全屏（`Alt+Shift+F`）和独立新窗口切换。

---

## 安装与连接指南

仅支持 **思源笔记桌面端（`>= 3.8.5`）**。

1. **安装本机 `agy`**
   安装 **VS Code 的 Google Antigravity 扩展**或独立 **Antigravity CLI**（通常位于 `~/.gemini/bin/`，插件会自动探测；也可在插件设置中手动指定路径）。
2. **登录 Google 账号**
   若本机已登录，打开侧边栏即可自动连接；若尚未登录，按欢迎页引导点击 **「一键使用 Google 登录」**（或在终端执行 `agy login`）完成授权后自动连接。可在插件设置 → **「账号与环境自检」** 中查看状态或切换账号。
3. **（推荐）启用思源官方 Antigravity MCP 插件**
   在 Antigravity 中安装并配置 [`siyuan-note/siyuan-antigravity-plugin`](https://github.com/siyuan-note/siyuan-antigravity-plugin) 后，AI 即可直接检索、阅读并写入你的思源笔记。

---

## 常用快捷键

| 快捷键 | 功能 |
|---|---|
| `Alt + Shift + A` | 附加当前打开的思源文档 |
| `Alt + Shift + S` | 附加编辑器中选中的文本 |
| `Alt + Shift + F` | 切换全屏显示 |
| `Enter` / `Ctrl + Enter` | 发送消息（可在设置中切换） |
| `Esc` | 停止生成 / 关闭浮层 / 退出全屏 |
| `/` | 呼出斜杠命令菜单（如 `/plan`、`/artifact`） |

---

## 开源协议

[MIT License](./LICENSE)
