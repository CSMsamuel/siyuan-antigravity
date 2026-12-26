# Antigravity for SiYuan

**English** | [简体中文](./README_zh_CN.md)

Use **Google Antigravity** natively inside **SiYuan Note Desktop** via the official **Agent Client Protocol (ACP)** — **no Gemini API key required**. It reuses your local `agy` Google sign-in and subscription quota while integrating directly with SiYuan blocks, notebooks, and the official SiYuan MCP plugin.

> **Notice**
> This plugin was primarily built with AI assistance and has only been tested on **Windows SiYuan Desktop** so far (macOS / Linux have not been tested on physical machines), without exhaustive regression testing. It is maintained on a best-effort basis with no guarantee of long-term active updates. Bug reports and feedback are welcome via GitHub Issues.

---

## Core Features

- **Zero API Key · Google Account & Quota**
  Connects to local `agy` reusing your Google OAuth credentials (Personal, Google AI Pro / Ultra, Workspace, etc.). Includes one-click Google sign-in onboarding, live quota and context window inspection, and per-session Model, Thinking Level, and Mode (`Default` / `Plan`) switching.
- **SiYuan Context Attachment**
  Send context via block menu (block / with children / multi-select), text selection, block drag-and-drop, active document, local files, or in-memory `Ctrl+V` screenshots (never saved to SiYuan `data/assets/`).
- **Direct Document Generation & Export**
  Pick a target notebook and multi-level folder path to let Antigravity write structured SiYuan notes directly; copy, regenerate, append to the current document, save as a new document, export full conversations, and jump to `((block-id))` references.
- **Plan Review & Tiered Tool Permissions**
  Review and comment on `implementation_plan.md` before execution, and isolate 4-tier tool permissions per session (`Read-only`, `Ask all`, `SiYuan R/W`, `Allow all`).
- **Session Management & Flexible Views**
  Manage conversation history, rewind or regenerate turns, and switch smoothly between the sidebar, fullscreen (`Alt+Shift+F`), and standalone windows.

---

## Setup & Sign-In

Requires **SiYuan Note Desktop (`>= 3.8.5`)**.

1. **Install `agy` locally**
   Install the **VS Code Google Antigravity extension** or standalone **Antigravity CLI** (typically located in `~/.gemini/bin/` and auto-detected; custom paths can be configured in Plugin Settings).
2. **Sign in with Google**
   If already signed in on your machine, the sidebar connects automatically. Otherwise, click **One-Click Google Sign-In** on the welcome card (or run `agy login` in a terminal). You can check environment status or switch accounts anytime under **Plugin Settings → Account & Environment Check**.
3. **(Recommended) Enable the Official SiYuan MCP Plugin**
   Install [`siyuan-note/siyuan-antigravity-plugin`](https://github.com/siyuan-note/siyuan-antigravity-plugin) in Antigravity so the agent can directly search, read, and write your SiYuan notes.

---

## Shortcuts

| Shortcut | Action |
|---|---|
| `Alt + Shift + A` | Attach current SiYuan document |
| `Alt + Shift + S` | Attach selected text |
| `Alt + Shift + F` | Toggle fullscreen |
| `Enter` / `Ctrl + Enter` | Send message (configurable in Settings) |
| `Esc` | Stop generation / close popover / exit fullscreen |
| `/` | Open slash command menu (`/plan`, `/artifact`, etc.) |

---

## License

[MIT License](./LICENSE)
