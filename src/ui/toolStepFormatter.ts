import type { ToolCallItem } from "../acp/SessionStore";

const SIYUAN_TOOL_LABELS: Record<string, Record<string, string>> = {
  notebook: {
    list: "列出思源笔记本",
    create: "新建思源笔记本",
    rename: "重命名笔记本",
    open: "打开笔记本",
    close: "关闭笔记本",
  },
  document: {
    create: "创建思源文档",
    create_with_md: "创建思源文档",
    rename: "重命名文档",
    remove: "删除文档",
    delete: "删除文档",
    move: "移动文档",
    list: "浏览文档目录",
    tree: "获取文档树",
    get_tree: "获取文档树",
    get_hpath: "获取文档路径",
    get_path: "获取文档路径",
    get_info: "获取文档信息",
    get_ids: "查找文档 ID",
    get_content: "读取文档内容",
    export_md: "导出文档 Markdown",
  },
  block: {
    get_kramdown: "读取思源块内容",
    get_markdown: "读取思源块 Markdown",
    get_dom: "读取思源块结构",
    get_children: "读取子块列表",
    get_child_blocks: "读取子块列表",
    get_tail_children: "读取末尾子块",
    get_breadcrumb: "读取块面包屑路径",
    get_tree_stat: "统计块结构信息",
    get_info: "获取块信息",
    insert: "插入思源块",
    append: "追加思源块",
    prepend: "前置插入块",
    update: "更新思源块",
    delete: "删除思源块",
    move: "移动思源块",
  },
  search: {
    fulltext: "全文检索思源笔记",
    query: "检索思源笔记",
    search: "检索思源笔记",
    blocks: "搜索思源内容块",
    docs: "搜索思源文档",
    headings: "搜索文档标题",
    tags: "搜索笔记标签",
    assets: "搜索资源文件",
    kramdown: "检索块源码",
  },
  sql: {
    query: "执行思源 SQL 查询",
  },
  workspace: {
    info: "获取思源工作空间",
    list: "列出思源工作空间",
  },
  system: {
    version: "查询思源版本",
    workspace: "获取思源工作空间",
    current_time: "获取思源时间",
  },
  outline: {
    get: "获取文档大纲",
    list: "获取文档大纲",
  },
  ref: {
    get: "查询块引用与反链",
    list: "查询块引用列表",
    backlinks: "查询反向链接",
    get_backlinks: "查询反向链接",
  },
  attr: {
    get: "读取块属性",
    set: "设置块属性",
  },
  tag: {
    list: "列出笔记标签",
    rename: "重命名标签",
    remove: "删除标签",
  },
  bookmark: {
    list: "列出书签",
  },
  database: {
    get: "读取数据库视图",
    list: "列出数据库",
    query: "查询数据库",
  },
  history: {
    list: "查看数据历史",
    get: "读取历史快照",
  },
  export: {
    md: "导出 Markdown",
    markdown: "导出 Markdown",
  },
};

export interface FormattedToolStep {
  label: string;
  detailBadge?: string;
}

/**
 * Formats raw ACP tool_call payloads into clean, readable stage labels for the timeline UI.
 */
export function formatToolStep(tool: ToolCallItem): FormattedToolStep {
  const raw = tool.rawInput as Record<string, any> | undefined;

  if (tool.name === "call_mcp_tool" && raw && typeof raw === "object") {
    const server = String(raw.ServerName ?? raw.serverName ?? "");
    const toolName = String(raw.ToolName ?? raw.toolName ?? "");
    const args = (raw.Arguments ?? raw.arguments ?? {}) as Record<string, any>;
    const action = typeof args.action === "string" ? args.action : "";

    if (server.toLowerCase() === "siyuan_workspace" || server.toLowerCase() === "siyuan") {
      const mapped = SIYUAN_TOOL_LABELS[toolName.toLowerCase()]?.[action.toLowerCase()];
      const label = mapped || `思源 · ${toolName}${action ? `.${action}` : ""}`;
      const hint =
        typeof args.query === "string"
          ? args.query
          : typeof args.keyword === "string"
            ? args.keyword
            : typeof args.path === "string"
              ? args.path
              : typeof args.title === "string"
                ? args.title
                : undefined;
      return {
        label,
        detailBadge: hint ? truncate(hint, 28) : undefined,
      };
    }

    return {
      label: `MCP · ${toolName}${action ? `.${action}` : ""}`,
      detailBadge: server || undefined,
    };
  }

  if (tool.name === "read_file" || tool.kind === "read") {
    const filePath =
      typeof raw?.Path === "string"
        ? raw.Path
        : typeof raw?.path === "string"
          ? raw.path
          : tool.title.replace(/^File\s+/i, "");
    const baseName = filePath.split(/[/\\]/).filter(Boolean).pop() || filePath;
    return {
      label: "读取参考资料",
      detailBadge: truncate(baseName, 32),
    };
  }

  if (tool.name === "search_web") {
    const q = typeof raw?.query === "string" ? raw.query : "";
    return {
      label: "联网搜索",
      detailBadge: q ? truncate(q, 32) : undefined,
    };
  }

  if (tool.name === "run_command") {
    const cmd = typeof raw?.CommandLine === "string" ? raw.CommandLine : "";
    return {
      label: "执行终端命令",
      detailBadge: cmd ? truncate(cmd, 32) : undefined,
    };
  }

  if (tool.name === "write_file" || tool.name === "edit_file") {
    const p = typeof raw?.Path === "string" ? raw.Path : "";
    const baseName = p.split(/[/\\]/).filter(Boolean).pop() || p;
    return {
      label: tool.name === "write_file" ? "写入文件" : "编辑文件",
      detailBadge: baseName ? truncate(baseName, 32) : undefined,
    };
  }

  if (tool.name === "web_fetch" || tool.name === "read_url_content") {
    const u = typeof raw?.url === "string" ? raw.url : typeof raw?.Url === "string" ? raw.Url : "";
    return {
      label: "读取网页内容",
      detailBadge: u ? truncate(u, 32) : undefined,
    };
  }

  if (tool.name === "invoke_subagent") {
    const role = typeof raw?.Role === "string" ? raw.Role.trim() : "";
    const typeName = typeof raw?.TypeName === "string" ? raw.TypeName.trim() : "";
    const prompt = typeof raw?.Prompt === "string" ? raw.Prompt.trim() : "";
    const label = role
      ? `委派子代理 · ${truncate(role, 26)}`
      : typeName
        ? `委派子代理 · ${typeName}`
        : "委派子代理";
    const badge =
      typeName && role
        ? typeName
        : prompt
          ? truncate(prompt, 30)
          : undefined;
    return { label, detailBadge: badge };
  }

  if (tool.name === "define_subagent") {
    const name = typeof raw?.Name === "string" ? raw.Name.trim() : "";
    return {
      label: "定义子代理角色",
      detailBadge: name ? truncate(name, 28) : undefined,
    };
  }

  if (tool.name === "manage_subagents") {
    const action = typeof raw?.Action === "string" ? raw.Action.trim() : "";
    return {
      label: "管理子代理",
      detailBadge: action || undefined,
    };
  }

  if (tool.name === "send_message") {
    const msg = typeof raw?.Message === "string" ? raw.Message.trim() : "";
    return {
      label: "向子代理发送消息",
      detailBadge: msg ? truncate(msg, 30) : undefined,
    };
  }

  if (tool.name === "run_workflow") {
    const desc = typeof raw?.Description === "string" ? raw.Description.trim() : "";
    return {
      label: "运行多代理工作流",
      detailBadge: desc ? truncate(desc, 30) : undefined,
    };
  }

  if (tool.name === "swarm") {
    const action = typeof raw?.action === "string" ? raw.action.trim() : "";
    const name = typeof raw?.name === "string" ? raw.name.trim() : "";
    const title = typeof raw?.title === "string" ? raw.title.trim() : "";
    return {
      label: "多代理协作 Swarm",
      detailBadge: truncate(title || name || action, 28) || undefined,
    };
  }

  if (tool.name === "manage_task") {
    const action = typeof raw?.Action === "string" ? raw.Action.trim() : "";
    return {
      label: "管理后台任务",
      detailBadge: action || undefined,
    };
  }

  if (tool.name === "schedule") {
    const prompt = typeof raw?.Prompt === "string" ? raw.Prompt.trim() : "";
    return {
      label: "设置定时/后台任务",
      detailBadge: prompt ? truncate(prompt, 28) : undefined,
    };
  }

  if (tool.name === "update_steps") {
    const steps = Array.isArray(raw?.steps) ? raw.steps : [];
    const done = steps.filter(
      (s: any) => s?.status === "done" || s?.status === "completed",
    ).length;
    return {
      label: "更新任务清单",
      detailBadge: steps.length > 0 ? `${done}/${steps.length}` : undefined,
    };
  }

  if (tool.name === "update_focus") {
    const focus = typeof raw?.focus === "string" ? raw.focus.trim() : "";
    return {
      label: "切换当前工作阶段",
      detailBadge: focus ? truncate(focus, 32) : undefined,
    };
  }

  if (tool.name === "ask_question") {
    const count = Array.isArray(raw?.questions) ? raw.questions.length : 0;
    return {
      label: "向用户发起确认",
      detailBadge: count > 0 ? `${count} 个问题` : undefined,
    };
  }

  if (tool.name === "generate_image") {
    const prompt = typeof raw?.Prompt === "string" ? raw.Prompt.trim() : "";
    return {
      label: "生成图片",
      detailBadge: prompt ? truncate(prompt, 30) : undefined,
    };
  }

  return {
    label: truncate(tool.title || tool.name || "执行步骤", 48),
  };
}

export function formatMessageTime(ts?: number): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return `${hh}:${mi}`;
  }
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  if (d.getFullYear() === now.getFullYear()) {
    return `${mm}-${dd} ${hh}:${mi}`;
  }
  return `${d.getFullYear()}-${mm}-${dd} ${hh}:${mi}`;
}

export function formatRelativeSessionTime(isoString?: string): string {
  if (!isoString) return "";
  const ts = Date.parse(isoString);
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${mm}/${dd} ${hh}:${mi}`;
}

function truncate(s: string, max: number): string {
  const clean = s.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}
