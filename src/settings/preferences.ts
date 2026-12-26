export type SendShortcutMode = "enter" | "ctrl_enter";

export const DEFAULT_SEND_SHORTCUT: SendShortcutMode = "enter";

export interface SendShortcutOption {
  value: SendShortcutMode;
  label: string;
  description: string;
}

export const SEND_SHORTCUT_OPTIONS: readonly SendShortcutOption[] = [
  {
    value: "enter",
    label: "Enter 发送",
    description: "Shift+Enter 换行",
  },
  {
    value: "ctrl_enter",
    label: "Ctrl+Enter 发送",
    description: "Enter 换行，Ctrl/⌘+Enter 发送",
  },
];

export function normalizeSendShortcut(value: unknown): SendShortcutMode {
  return value === "ctrl_enter" ? "ctrl_enter" : "enter";
}

export type PermissionPolicyMode =
  | "ask_all"
  | "siyuan_readonly"
  | "siyuan_readwrite"
  | "allow_all";

export const DEFAULT_PERMISSION_POLICY: PermissionPolicyMode = "siyuan_readonly";

export interface PermissionPolicyOption {
  value: PermissionPolicyMode;
  label: string;
  shortLabel: string;
  description: string;
  highRisk?: boolean;
}

export const PERMISSION_POLICY_OPTIONS: readonly PermissionPolicyOption[] = [
  {
    value: "ask_all",
    label: "全部逐次确认（严格）",
    shortLabel: "Ask all",
    description: "全部工具调用逐次确认",
  },
  {
    value: "siyuan_readonly",
    label: "仅思源只读放行（推荐）",
    shortLabel: "Read-only",
    description: "思源只读放行，写入需确认",
  },
  {
    value: "siyuan_readwrite",
    label: "读写全放行",
    shortLabel: "Read/Write",
    description: "思源读写放行，终端仍确认",
  },
  {
    value: "allow_all",
    label: "全部工具放行（高危）",
    shortLabel: "Allow all",
    description: "高危：放行全部工具（含终端）",
    highRisk: true,
  },
];

export function normalizePermissionPolicy(
  value: unknown,
  legacyAutoApproveReadOnly?: unknown,
): PermissionPolicyMode {
  if (
    value === "ask_all" ||
    value === "siyuan_readonly" ||
    value === "siyuan_readwrite" ||
    value === "allow_all"
  ) {
    return value;
  }
  if (legacyAutoApproveReadOnly === false) {
    return "ask_all";
  }
  return DEFAULT_PERMISSION_POLICY;
}

/**
 * Returns the context-aware display metadata for a permission policy.
 * Descriptions adapt cleanly depending on whether local workspace folder(s) are mounted.
 */
export function getPermissionPolicyDisplay(
  mode: PermissionPolicyMode,
  hasWorkspaces: boolean,
): PermissionPolicyOption {
  const base =
    PERMISSION_POLICY_OPTIONS.find((o) => o.value === mode) ||
    PERMISSION_POLICY_OPTIONS.find((o) => o.value === DEFAULT_PERMISSION_POLICY)!;
  if (mode === "siyuan_readonly" && hasWorkspaces) {
    return {
      ...base,
      label: "思源与工作区只读放行（推荐）",
      shortLabel: "Read-only",
      description: "思源与工作区只读放行，写入需确认",
    };
  }
  if (mode === "siyuan_readwrite" && hasWorkspaces) {
    return {
      ...base,
      label: "思源与工作区读写全放行",
      shortLabel: "Read/Write",
      description: "思源与工作区读写放行，终端仍确认",
    };
  }
  return base;
}

export function normalizeWorkspaceDirList(value: unknown, maxItems = 12): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = /^[a-zA-Z]:[/\\]/.test(trimmed)
      ? trimmed.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase()
      : trimmed.replace(/\/+$/, "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function normalizeCustomInstructions(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, 4000);
}

export type DesktopNotificationMode = "background_only" | "always" | "off";

export const DEFAULT_DESKTOP_NOTIFICATION_MODE: DesktopNotificationMode = "background_only";

export interface DesktopNotificationOption {
  value: DesktopNotificationMode;
  label: string;
  description: string;
}

export const DESKTOP_NOTIFICATION_OPTIONS: readonly DesktopNotificationOption[] = [
  {
    value: "background_only",
    label: "仅后台或失焦时",
    description: "窗口失焦或后台会话完成、待确认或报错时通知",
  },
  {
    value: "always",
    label: "始终通知",
    description: "任务完成、待确认或报错时始终通知",
  },
  {
    value: "off",
    label: "关闭",
    description: "",
  },
];

export function normalizeDesktopNotificationMode(value: unknown): DesktopNotificationMode {
  if (value === "always" || value === "off" || value === "background_only") {
    return value;
  }
  return DEFAULT_DESKTOP_NOTIFICATION_MODE;
}

export type WideMaxWidthMode = "820" | "960" | "1120" | "1360" | "full";

export const DEFAULT_WIDE_MAX_WIDTH: WideMaxWidthMode = "960";

export interface WideMaxWidthOption {
  value: WideMaxWidthMode;
  label: string;
  cssValue: string;
  description: string;
}

export const WIDE_MAX_WIDTH_OPTIONS: readonly WideMaxWidthOption[] = [
  {
    value: "820",
    label: "紧凑 (820px)",
    cssValue: "820px",
    description: "适用于全屏与独立新窗口",
  },
  {
    value: "960",
    label: "标准 (960px)",
    cssValue: "960px",
    description: "适用于全屏与独立新窗口",
  },
  {
    value: "1120",
    label: "宽屏 (1120px)",
    cssValue: "1120px",
    description: "适用于全屏与独立新窗口",
  },
  {
    value: "1360",
    label: "超宽 (1360px)",
    cssValue: "1360px",
    description: "适用于全屏与独立新窗口",
  },
  {
    value: "full",
    label: "铺满 (100%)",
    cssValue: "100%",
    description: "适用于全屏与独立新窗口",
  },
];

export function normalizeWideMaxWidth(value: unknown): WideMaxWidthMode {
  if (
    value === "820" ||
    value === "960" ||
    value === "1120" ||
    value === "1360" ||
    value === "full"
  ) {
    return value;
  }
  return DEFAULT_WIDE_MAX_WIDTH;
}

export function resolveWideMaxWidthCss(mode: WideMaxWidthMode): string {
  return WIDE_MAX_WIDTH_OPTIONS.find((o) => o.value === mode)?.cssValue || "960px";
}
