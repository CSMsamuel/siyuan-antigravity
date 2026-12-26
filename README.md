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
- **Workspace Folders, Plan Review & Tiered Permissions**
  Mount local workspace folders per session or stay in SiYuan-only mode; review and comment on `implementation_plan.md` before execution, with 4-tier tool permissions isolated per session.
- **Session Management & Flexible Views**
  Manage conversation history, rewind or regenerate turns, and switch smoothly between the sidebar, fullscreen (`Alt+Shift+F`), and standalone windows.

---

## Workspace Folders & Tool Permissions

Mount one or more local workspace folders per session from the composer toolbar—or choose **No workspace folder** for SiYuan-only mode. Both workspace folders and permission policies are isolated per session:

| Permission Policy | SiYuan Notes (Read) | SiYuan Notes (Write) | Workspace Folder(s) (Read) | Workspace Folder(s) (Write) | Outside Paths / Terminal / Other MCP |
|---|---|---|---|---|---|
| `Ask all` | Prompt | Prompt | Prompt | Prompt | Prompt |
| `Read-only` (default) | Auto-approved | Prompt | Auto-approved when mounted; prompt when none | Prompt | Prompt |
| `Read/Write` | Auto-approved | Auto-approved | Auto-approved when mounted; prompt when none | Auto-approved when mounted; prompt when none | Prompt |
| `Allow all` (high risk) | Auto-approved | Auto-approved | Auto-approved | Auto-approved | Auto-approved |

> Under `Read-only` and `Read/Write`, workspace auto-approval applies only when every target path stays strictly inside the mounted workspace folder(s). Path traversal, symlink escapes, terminal commands (`run_command`), and non-SiYuan MCP tools still require confirmation.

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
