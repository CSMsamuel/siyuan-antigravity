export interface PermissionToolCallLike {
  name?: string;
  title?: string;
  kind?: string;
  rawInput?: Record<string, unknown>;
  locations?: Array<{ path?: string }>;
}

const WINDOWS_DRIVE_RE = /^[a-zA-Z]:(?:[/\\]|$)/;
const UNC_PREFIX_RE = /^(\\\\|\/\/)/;

function isWindowsStylePath(p: string): boolean {
  return WINDOWS_DRIVE_RE.test(p) || UNC_PREFIX_RE.test(p);
}

/**
 * Pure cross-platform path normalizer (supports both Windows drive/UNC and POSIX paths
 * without requiring Node's `path` module in browser/test realms).
 */
export function normalizeFsPath(rawPath: string, baseDir?: string): string {
  const trimmed = (rawPath || "").trim();
  if (!trimmed) return "";

  const isWin = isWindowsStylePath(trimmed) || (Boolean(baseDir) && isWindowsStylePath(baseDir!));
  const sep = isWin ? "\\" : "/";

  let combined = trimmed;
  const isAbs = isWindowsStylePath(trimmed) || trimmed.startsWith("/");
  if (!isAbs && baseDir && baseDir.trim()) {
    const cleanBase = baseDir.trim().replace(/[\\/]+$/, "");
    combined = `${cleanBase}${sep}${trimmed}`;
  }

  // Normalize separators
  let s = combined.replace(/[\\/]+/g, "/");

  let prefix = "";
  if (WINDOWS_DRIVE_RE.test(s)) {
    prefix = `${s[0].toUpperCase()}:/`;
    s = s.slice(2).replace(/^\/+/, "");
  } else if (s.startsWith("//")) {
    // UNC path //server/share/...
    const parts = s.slice(2).split("/");
    const server = parts.shift() || "";
    const share = parts.shift() || "";
    prefix = `//${server}/${share}/`;
    s = parts.join("/");
  } else if (s.startsWith("/")) {
    prefix = "/";
    s = s.slice(1);
  }

  const stack: string[] = [];
  for (const part of s.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (stack.length > 0 && stack[stack.length - 1] !== "..") {
        stack.pop();
      } else if (!prefix) {
        stack.push("..");
      }
      continue;
    }
    stack.push(part);
  }

  const joined = prefix + stack.join("/");
  const clean = joined.length > prefix.length ? joined.replace(/\/+$/, "") : joined;
  return isWin ? clean.replace(/\//g, "\\") : clean;
}

/**
 * Deduplicates and normalizes a list of workspace folder paths.
 */
export function normalizeWorkspaceDirs(dirs?: readonly string[] | null): string[] {
  if (!Array.isArray(dirs) || dirs.length === 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of dirs) {
    if (typeof item !== "string") continue;
    const norm = normalizeFsPath(item);
    if (!norm) continue;
    const key = isWindowsStylePath(norm) ? norm.toLowerCase() : norm;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(norm);
  }
  return out;
}

/**
 * Extracts a concise display name for a workspace folder path (basename or drive/root).
 */
export function formatWorkspaceFolderName(dirPath: string): string {
  const norm = normalizeFsPath(dirPath);
  if (!norm) return "";
  const stripped = norm.replace(/[\\/]+$/, "");
  if (!stripped) return norm;
  if (/^[a-zA-Z]:$/.test(stripped)) return `${stripped}\\`;
  const parts = stripped.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || norm;
}

export interface WorkspacePathCheckOptions {
  /** Optional realpath resolver (e.g. fs.realpathSync) to block symlink escape outside workspace. */
  resolveRealPath?: (p: string) => string;
}

/**
 * Returns true iff `targetPath` resolves strictly inside (or equal to) `workspaceDir`.
 * Rejects `..` escapes, sibling-prefix tricks (`D:\proj` vs `D:\proj-evil`), drive mismatches,
 * and (when `resolveRealPath` is supplied) symlink targets pointing outside the workspace.
 */
export function isPathWithinWorkspace(
  targetPath: string,
  workspaceDir: string,
  options?: WorkspacePathCheckOptions & { defaultBaseDir?: string },
): boolean {
  const rawTarget = (targetPath || "").trim();
  const rawRoot = (workspaceDir || "").trim();
  if (!rawTarget || !rawRoot) return false;

  const baseForRelative = options?.defaultBaseDir || rawRoot;
  let normRoot = normalizeFsPath(rawRoot);
  let normTarget = normalizeFsPath(rawTarget, baseForRelative);
  if (!normRoot || !normTarget) return false;

  // Must be an absolute path after normalization (relative path with unresolvable base is rejected)
  const targetIsAbs = isWindowsStylePath(normTarget) || normTarget.startsWith("/");
  const rootIsAbs = isWindowsStylePath(normRoot) || normRoot.startsWith("/");
  if (!targetIsAbs || !rootIsAbs) return false;

  if (options?.resolveRealPath) {
    try {
      const realRoot = options.resolveRealPath(normRoot);
      const realTarget = options.resolveRealPath(normTarget);
      if (realRoot) normRoot = normalizeFsPath(realRoot);
      if (realTarget) normTarget = normalizeFsPath(realTarget);
    } catch {
      return false;
    }
  }

  const winMode = isWindowsStylePath(normRoot) || isWindowsStylePath(normTarget);
  const cmpRoot = (winMode ? normRoot.toLowerCase() : normRoot).replace(/\\/g, "/");
  const cmpTarget = (winMode ? normTarget.toLowerCase() : normTarget).replace(/\\/g, "/");

  if (cmpTarget === cmpRoot) return true;
  const rootWithSlash = cmpRoot.endsWith("/") ? cmpRoot : `${cmpRoot}/`;
  return cmpTarget.startsWith(rootWithSlash);
}

/**
 * Returns true iff `targetPath` resolves strictly inside at least one workspace folder.
 */
export function isPathWithinAnyWorkspace(
  targetPath: string,
  workspaceDirs: readonly string[],
  options?: WorkspacePathCheckOptions,
): boolean {
  const roots = normalizeWorkspaceDirs(workspaceDirs);
  if (roots.length === 0) return false;
  const defaultBaseDir = roots[0];
  return roots.some((root) =>
    isPathWithinWorkspace(targetPath, root, { ...options, defaultBaseDir }),
  );
}

const WORKSPACE_FS_READONLY_TOOL_NAMES = new Set([
  "read_file",
  "view_file",
  "view_file_outline",
  "view_code_item",
  "list_dir",
  "list_directory",
  "find_by_name",
  "grep_search",
  "glob",
  "file_search",
]);

const WORKSPACE_FS_WRITE_TOOL_NAMES = new Set([
  "write_file",
  "write_to_file",
  "edit_file",
  "replace_file_content",
  "multi_replace_file_content",
  "create_file",
  "delete_file",
  "remove_file",
  "move_file",
  "rename_file",
  "make_directory",
  "mkdir",
]);

const WORKSPACE_FS_TOOL_NAMES = new Set([
  ...WORKSPACE_FS_READONLY_TOOL_NAMES,
  ...WORKSPACE_FS_WRITE_TOOL_NAMES,
]);

const NEVER_WORKSPACE_AUTO_TOOLS = new Set([
  "call_mcp_tool",
  "run_command",
  "shell",
  "bash",
  "terminal",
  "execute_command",
  "invoke_subagent",
  "define_subagent",
  "manage_subagents",
  "run_workflow",
  "swarm",
  "schedule",
  "search_web",
  "web_fetch",
  "read_url_content",
]);

const SINGLE_PATH_KEYS = [
  "Path",
  "path",
  "TargetFile",
  "targetFile",
  "FilePath",
  "filePath",
  "AbsolutePath",
  "absolutePath",
  "DirectoryPath",
  "directoryPath",
  "SearchDirectory",
  "searchDirectory",
  "SearchPath",
  "searchPath",
  "SourcePath",
  "sourcePath",
  "DestinationPath",
  "destinationPath",
  "OldPath",
  "oldPath",
  "NewPath",
  "newPath",
  "From",
  "from",
  "To",
  "to",
  "File",
  "file",
  "Dir",
  "dir",
  "Directory",
  "directory",
];

const ARRAY_PATH_KEYS = ["Paths", "paths", "Files", "files", "TargetFiles", "targetFiles"];

/**
 * Extracts all candidate filesystem paths targeted by a tool call.
 */
export function extractToolCallTargetPaths(toolCall?: PermissionToolCallLike | null): string[] {
  if (!toolCall) return [];
  const found: string[] = [];
  const raw = toolCall.rawInput;
  if (raw && typeof raw === "object") {
    for (const key of SINGLE_PATH_KEYS) {
      const val = raw[key];
      if (typeof val === "string" && val.trim()) {
        found.push(val.trim());
      }
    }
    for (const key of ARRAY_PATH_KEYS) {
      const val = raw[key];
      if (Array.isArray(val)) {
        for (const entry of val) {
          if (typeof entry === "string" && entry.trim()) {
            found.push(entry.trim());
          }
        }
      }
    }
  }
  if (Array.isArray(toolCall.locations)) {
    for (const loc of toolCall.locations) {
      if (loc && typeof loc.path === "string" && loc.path.trim()) {
        found.push(loc.path.trim());
      }
    }
  }
  return [...new Set(found)];
}

/**
 * Returns true ONLY when the tool call is a read-only local filesystem inspection/search
 * operation whose EVERY target path resolves strictly inside the session's `workspaceDirs`.
 * Blocks all writes, edits, deletes, moves, terminal commands, external MCP, and empty paths.
 */
export function isWorkspaceReadOnlyToolCall(
  toolCall: PermissionToolCallLike | null | undefined,
  workspaceDirs?: readonly string[] | null,
  options?: WorkspacePathCheckOptions,
): boolean {
  if (!toolCall) return false;
  const roots = normalizeWorkspaceDirs(workspaceDirs);
  if (roots.length === 0) return false;

  const toolName = (toolCall.name || "").toLowerCase().trim();
  if (NEVER_WORKSPACE_AUTO_TOOLS.has(toolName) || WORKSPACE_FS_WRITE_TOOL_NAMES.has(toolName)) {
    return false;
  }
  if (
    toolName.includes("shell") ||
    toolName.includes("bash") ||
    toolName.includes("command") ||
    toolName.includes("terminal") ||
    toolName.includes("mcp") ||
    toolName.includes("write") ||
    toolName.includes("edit") ||
    toolName.includes("replace") ||
    toolName.includes("delete") ||
    toolName.includes("remove") ||
    toolName.includes("move") ||
    toolName.includes("rename") ||
    toolName.includes("create") ||
    toolName.includes("mkdir")
  ) {
    return false;
  }

  const kind = (toolCall.kind || "").toLowerCase().trim();
  if (kind === "edit" || kind === "delete" || kind === "move" || kind === "execute") {
    return false;
  }

  const isKnownReadTool = WORKSPACE_FS_READONLY_TOOL_NAMES.has(toolName) || kind === "read";
  if (!isKnownReadTool) return false;

  const targetPaths = extractToolCallTargetPaths(toolCall);
  if (targetPaths.length === 0) return false;

  return targetPaths.every((p) => isPathWithinAnyWorkspace(p, roots, options));
}

/**
 * Returns true ONLY when the tool call is a local filesystem read/write/edit/search/delete/move
 * operation whose EVERY target path resolves strictly inside the session's `workspaceDirs`.
 * Always returns false for terminal commands, external MCP calls, web/subagent tools, or empty paths.
 */
export function isWorkspaceFilesystemToolCall(
  toolCall: PermissionToolCallLike | null | undefined,
  workspaceDirs?: readonly string[] | null,
  options?: WorkspacePathCheckOptions,
): boolean {
  if (!toolCall) return false;
  const roots = normalizeWorkspaceDirs(workspaceDirs);
  if (roots.length === 0) return false;

  const toolName = (toolCall.name || "").toLowerCase().trim();
  if (NEVER_WORKSPACE_AUTO_TOOLS.has(toolName)) return false;
  if (
    toolName.includes("shell") ||
    toolName.includes("bash") ||
    toolName.includes("command") ||
    toolName.includes("terminal") ||
    toolName.includes("mcp")
  ) {
    return false;
  }

  const kind = (toolCall.kind || "").toLowerCase().trim();
  const isKnownFsTool =
    WORKSPACE_FS_TOOL_NAMES.has(toolName) ||
    kind === "read" ||
    kind === "edit" ||
    kind === "delete" ||
    kind === "move";
  if (!isKnownFsTool) return false;

  const targetPaths = extractToolCallTargetPaths(toolCall);
  if (targetPaths.length === 0) return false;

  return targetPaths.every((p) => isPathWithinAnyWorkspace(p, roots, options));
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
 * permission policy, optional per-session SiYuan write grant, and optional mounted workspace dirs.
 *
 * - `siyuan_readonly` (`Read-only`): auto-approves SiYuan read-only MCP calls AND (when
 *   `workspaceDirs` is non-empty) read-only local filesystem calls strictly within `workspaceDirs`.
 * - `siyuan_readwrite` (`Read/Write`): auto-approves SiYuan MCP calls AND (when
 *   `workspaceDirs` is non-empty) local filesystem R/W calls strictly within `workspaceDirs`.
 *   Terminal commands, outside paths, and external MCP still prompt.
 */
export function shouldAutoApproveToolCall(
  policy: PermissionPolicyModeLike,
  toolCall: PermissionToolCallLike | null | undefined,
  sessionAllowSiYuanWrites = false,
  workspaceDirs: readonly string[] = [],
  options?: WorkspacePathCheckOptions,
): boolean {
  if (policy === "allow_all") {
    return true;
  }
  const isSiYuan = isSiYuanMcpCall(toolCall);
  if (isSiYuan && sessionAllowSiYuanWrites) {
    return true;
  }
  if (policy === "siyuan_readwrite") {
    if (isSiYuan) return true;
    return isWorkspaceFilesystemToolCall(toolCall, workspaceDirs, options);
  }
  if (policy === "siyuan_readonly") {
    if (isReadOnlySiYuanMcpCall(toolCall)) return true;
    return isWorkspaceReadOnlyToolCall(toolCall, workspaceDirs, options);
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
  if (toolName.includes("write") || toolName.includes("edit") || toolName.includes("replace") || toolName === "create_file") {
    const targetPath = extractToolCallTargetPaths(toolCall)[0] || "";
    return {
      headline: "写入或修改本地文件",
      summary: targetPath.trim(),
      badge: toolCall.name || "file",
      detail: raw ? JSON.stringify(raw, null, 2) : "",
    };
  }
  if (toolName === "delete_file" || toolName === "remove_file" || toolCall.kind === "delete") {
    const targetPath = extractToolCallTargetPaths(toolCall)[0] || "";
    return {
      headline: "删除本地文件",
      summary: targetPath.trim(),
      badge: toolCall.name || "file",
      detail: raw ? JSON.stringify(raw, null, 2) : "",
    };
  }
  if (toolName === "move_file" || toolName === "rename_file" || toolCall.kind === "move") {
    const paths = extractToolCallTargetPaths(toolCall);
    return {
      headline: "移动或重命名本地文件",
      summary: paths.join(" → "),
      badge: toolCall.name || "file",
      detail: raw ? JSON.stringify(raw, null, 2) : "",
    };
  }
  if (toolName === "read_file" || toolName === "view_file" || toolCall.kind === "read") {
    const targetPath = extractToolCallTargetPaths(toolCall)[0] || "";
    return {
      headline: "读取本地文件",
      summary: targetPath.trim(),
      badge: toolCall.name || "read",
      detail: raw ? JSON.stringify(raw, null, 2) : "",
    };
  }
  if (
    toolName === "list_dir" ||
    toolName === "list_directory" ||
    toolName === "find_by_name" ||
    toolName === "grep_search" ||
    toolName === "glob"
  ) {
    const targetPath = extractToolCallTargetPaths(toolCall)[0] || "";
    return {
      headline: "检索本地目录",
      summary: targetPath.trim(),
      badge: toolCall.name || "search",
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
