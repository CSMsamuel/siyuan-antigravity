export interface PermissionToolCallLike {
  name?: string;
  title?: string;
  kind?: string;
  rawInput?: Record<string, unknown>;
}

const READ_ONLY_SIYUAN_ACTIONS: Record<string, Set<string>> = {
  system: new Set(["version", "current_time", "workspace"]),
  workspace: new Set(["info", "list"]),
  notebook: new Set(["list"]),
  search: new Set([
    "fulltext",
    "query",
    "search",
    "blocks",
    "docs",
    "headings",
    "tags",
    "assets",
    "kramdown",
  ]),
  block: new Set([
    "get_kramdown",
    "get_children",
    "get_child_blocks",
    "get_info",
    "get_breadcrumb",
    "get_dom",
    "get_markdown",
    "get_tail_children",
    "get_tree_stat",
  ]),
  document: new Set([
    "get_info",
    "get_path",
    "get_hpath",
    "get_ids",
    "list",
    "tree",
    "get_tree",
    "get_content",
    "export_md",
  ]),
  outline: new Set(["get", "list"]),
  ref: new Set(["get", "list", "backlinks", "get_backlinks"]),
  attr: new Set(["get"]),
  tag: new Set(["list"]),
  bookmark: new Set(["list"]),
  database: new Set(["get", "list", "query", "view"]),
  history: new Set(["list", "get"]),
  export: new Set(["md", "markdown", "get"]),
  flashcard_get_stats: new Set(["*"]),
  flashcard_list_review_sets: new Set(["*"]),
  flashcard_get_review_set: new Set(["*"]),
  flashcard_query_cards: new Set(["*"]),
};

/**
 * Returns true if the requested tool call targets the connected SiYuan MCP server.
 */
export function isSiYuanMcpCall(toolCall?: PermissionToolCallLike | null): boolean {
  if (!toolCall || toolCall.name !== "call_mcp_tool") {
    return false;
  }
  const raw = toolCall.rawInput;
  if (!raw || typeof raw !== "object") {
    return false;
  }
  const serverName = String(raw.ServerName ?? raw.serverName ?? "").toLowerCase();
  return serverName === "siyuan_workspace" || serverName === "siyuan";
}

/**
 * Returns true ONLY when the requested tool call is a clearly read-only SiYuan MCP query.
 * All writes, updates, deletions, file operations, and shell commands return false so the user is prompted.
 */
export function isReadOnlySiYuanMcpCall(toolCall?: PermissionToolCallLike | null): boolean {
  if (!isSiYuanMcpCall(toolCall)) {
    return false;
  }
  const raw = toolCall!.rawInput!;

  const toolName = String(raw.ToolName ?? raw.toolName ?? "").toLowerCase();
  const args = (raw.Arguments ?? raw.arguments ?? {}) as Record<string, unknown>;
  const action = String(args.action ?? "").toLowerCase();

  // Special check for SQL tool: only allow pure SELECT queries
  if (toolName === "sql") {
    const stmt = String(args.stmt ?? args.sql ?? args.query ?? "").trim();
    return /^select\b/i.test(stmt) && !/;\s*(insert|update|delete|drop|alter|create|replace)\b/i.test(stmt);
  }

  const allowedActions = READ_ONLY_SIYUAN_ACTIONS[toolName];
  if (!allowedActions) {
    return false;
  }
  if (allowedActions.has("*")) {
    return true;
  }
  return action.length > 0 && allowedActions.has(action);
}

export type PermissionPolicyModeLike =
  | "ask_all"
  | "siyuan_readonly"
  | "siyuan_readwrite"
  | "allow_all";

/**
 * Evaluates whether a permission request should be auto-approved under the active
 * permission policy and optional per-session SiYuan write grant.
 */
export function shouldAutoApproveToolCall(
  policy: PermissionPolicyModeLike,
  toolCall: PermissionToolCallLike | null | undefined,
  sessionAllowSiYuanWrites = false,
): boolean {
  if (policy === "allow_all") {
    return true;
  }
  const isSiYuan = isSiYuanMcpCall(toolCall);
  if (isSiYuan && sessionAllowSiYuanWrites) {
    return true;
  }
  if (policy === "siyuan_readwrite") {
    return isSiYuan;
  }
  if (policy === "siyuan_readonly") {
    return isReadOnlySiYuanMcpCall(toolCall);
  }
  return false;
}

export interface PermissionOptionLike {
  optionId?: string;
  name?: string;
  kind?: string;
}

/**
 * Localizes ACP permission option labels into natural Chinese.
 */
export function localizePermissionOptionLabel(
  opt: PermissionOptionLike,
  allOptions: readonly PermissionOptionLike[] = [],
): string {
  const kind = (opt.kind || "").toLowerCase();
  const hasMultipleAllows =
    allOptions.filter((o) => o.kind === "allow_once" || o.kind === "allow_always").length > 1;
  const hasMultipleRejects =
    allOptions.filter((o) => o.kind === "reject_once" || o.kind === "reject_always").length > 1;

  if (kind === "allow_once") return hasMultipleAllows ? "允许一次" : "允许";
  if (kind === "allow_always") return "始终允许";
  if (kind === "reject_once") return hasMultipleRejects ? "拒绝一次" : "拒绝";
  if (kind === "reject_always") return "始终拒绝";

  const raw = (opt.name || "").trim();
  const lower = raw.toLowerCase();
  if (/^allow(\s+once)?$/.test(lower) || lower === "approve" || lower === "yes") {
    return hasMultipleAllows ? "允许一次" : "允许";
  }
  if (/^allow\s+always|always\s+allow/.test(lower)) return "始终允许";
  if (/^(reject|deny)(\s+once)?$/.test(lower) || lower === "no") {
    return hasMultipleRejects ? "拒绝一次" : "拒绝";
  }
  if (/^(reject|deny)\s+always|always\s+(reject|deny)/.test(lower)) return "始终拒绝";
  if (lower === "cancel") return "取消";
  return raw || "确认";
}

const SIYUAN_PERM_LABELS: Record<string, string> = {
  "document.create": "创建思源文档",
  "document.create_with_md": "创建思源文档",
  "document.rename": "重命名思源文档",
  "document.remove": "删除思源文档",
  "document.delete": "删除思源文档",
  "document.move": "移动思源文档",
  "block.insert": "插入思源内容块",
  "block.prepend": "在开头插入内容块",
  "block.append": "追加思源内容块",
  "block.update": "修改思源内容块",
  "block.delete": "删除思源内容块",
  "block.move": "移动思源内容块",
  "attr.set": "修改块属性",
  "tag.rename": "重命名标签",
  "tag.remove": "删除标签",
  "notebook.create": "创建笔记本",
  "notebook.remove": "删除笔记本",
  "notebook.rename": "重命名笔记本",
  "file.put": "写入思源工作区文件",
  "file.remove": "删除思源工作区文件",
  "sql": "执行思源 SQL 查询",
};

/**
 * Formats a concise, human-readable Chinese summary of a permission request for UI display.
 */
export function describePermissionToolCall(toolCall?: PermissionToolCallLike | null): {
  headline: string;
  summary: string;
  badge: string;
  detail: string;
} {
  if (!toolCall) {
    return { headline: "工具调用确认", summary: "", badge: "", detail: "" };
  }
  const raw = toolCall.rawInput;
  if (toolCall.name === "call_mcp_tool" && raw) {
    const server = String(raw.ServerName ?? raw.serverName ?? "mcp");
    const tool = String(raw.ToolName ?? raw.toolName ?? "tool");
    const args = (raw.Arguments ?? raw.arguments ?? {}) as Record<string, unknown>;
    const action = typeof args?.action === "string" ? args.action : "";
    const key = action ? `${tool.toLowerCase()}.${action.toLowerCase()}` : tool.toLowerCase();
    const isSiYuan = isSiYuanMcpCall(toolCall);

    const headline =
      (isSiYuan && SIYUAN_PERM_LABELS[key]) ||
      (isSiYuan ? `调用思源工具` : `调用外部工具 (${server})`);
    const badge = action ? `${tool}.${action}` : tool;

    const summaryParts: string[] = [];
    if (typeof args.path === "string" && args.path.trim()) summaryParts.push(`路径：${args.path.trim()}`);
    if (typeof args.hpath === "string" && args.hpath.trim()) summaryParts.push(`路径：${args.hpath.trim()}`);
    if (typeof args.title === "string" && args.title.trim()) summaryParts.push(`标题：${args.title.trim()}`);
    if (typeof args.id === "string" && args.id.trim()) summaryParts.push(`块 ID：${args.id.trim()}`);
    if (typeof args.parentID === "string" && args.parentID.trim()) summaryParts.push(`目标块：${args.parentID.trim()}`);
    if (typeof args.query === "string" && args.query.trim()) summaryParts.push(`查询：${args.query.trim()}`);
    if (typeof args.stmt === "string" && args.stmt.trim()) summaryParts.push(args.stmt.trim().slice(0, 120));

    return {
      headline,
      summary: summaryParts.join(" · "),
      badge,
      detail: JSON.stringify(args, null, 2),
    };
  }

  const toolName = (toolCall.name || "").toLowerCase();
  if (toolName === "run_command" || toolName.includes("shell") || toolName.includes("bash")) {
    const cmd =
      typeof raw?.CommandLine === "string"
        ? raw.CommandLine
        : typeof raw?.command === "string"
          ? raw.command
          : "";
    return {
      headline: "执行本机终端命令",
      summary: cmd.trim().slice(0, 180),
      badge: toolCall.name || "terminal",
      detail: raw ? JSON.stringify(raw, null, 2) : "",
    };
  }
  if (toolName.includes("write") || toolName.includes("edit") || toolName.includes("replace")) {
    const targetPath =
      typeof raw?.TargetFile === "string"
        ? raw.TargetFile
        : typeof raw?.Path === "string"
          ? raw.Path
          : typeof raw?.path === "string"
            ? raw.path
            : "";
    return {
      headline: "写入或修改本地文件",
      summary: targetPath.trim(),
      badge: toolCall.name || "file",
      detail: raw ? JSON.stringify(raw, null, 2) : "",
    };
  }

  if (toolName === "invoke_subagent") {
    const role = typeof raw?.Role === "string" ? raw.Role.trim() : "";
    const typeName = typeof raw?.TypeName === "string" ? raw.TypeName.trim() : "";
    return {
      headline: "启动子代理执行子任务",
      summary: [role, typeName ? `(${typeName})` : ""].filter(Boolean).join(" "),
      badge: "invoke_subagent",
      detail: raw ? JSON.stringify(raw, null, 2) : "",
    };
  }
  if (toolName === "run_workflow" || toolName === "swarm") {
    const desc =
      typeof raw?.Description === "string"
        ? raw.Description
        : typeof raw?.brief === "string"
          ? raw.brief
          : "";
    return {
      headline: toolName === "swarm" ? "启动多代理协作（Swarm）" : "运行多代理工作流",
      summary: desc.trim().slice(0, 160),
      badge: toolCall.name || toolName,
      detail: raw ? JSON.stringify(raw, null, 2) : "",
    };
  }
  if (toolName === "schedule") {
    const prompt = typeof raw?.Prompt === "string" ? raw.Prompt : "";
    return {
      headline: "创建定时/后台计划任务",
      summary: prompt.trim().slice(0, 160),
      badge: "schedule",
      detail: raw ? JSON.stringify(raw, null, 2) : "",
    };
  }

  return {
    headline: toolCall.title || toolCall.name || "工具调用确认",
    summary: "",
    badge: toolCall.name && toolCall.title && toolCall.name !== toolCall.title ? toolCall.name : "",
    detail: raw ? JSON.stringify(raw, null, 2) : "",
  };
}
