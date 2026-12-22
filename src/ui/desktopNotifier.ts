import type { DesktopNotificationMode } from "../settings/preferences.ts";

export type DesktopNotifyEventKind = "completed" | "permission" | "elicitation" | "error";

export interface AcpNotificationEvent {
  kind: DesktopNotifyEventKind;
  sessionId?: string;
  durationMs?: number;
  headline?: string;
  detail?: string;
}

export interface ShouldNotifyInput {
  mode: DesktopNotificationMode;
  kind: DesktopNotifyEventKind;
  windowFocused: boolean;
  isBackgroundSession: boolean;
  durationMs?: number;
}

export const COMPLETED_MIN_DURATION_MS = 5000;

/**
 * Pure policy deciding whether an Agent event should fire an OS desktop notification:
 * - Never fires when mode === "off".
 * - In "background_only" (default): fires only when the SiYuan window is unfocused/hidden OR
 *   the event comes from a non-active concurrent background session.
 * - For "completed" in "background_only" foreground-session-unfocused case, suppresses trivial
 *   instant replies (<5s), while background-session completions and all blocking events
 *   (permission / elicitation / error) notify immediately.
 */
export function shouldDispatchDesktopNotification(input: ShouldNotifyInput): boolean {
  if (input.mode === "off") return false;
  if (input.mode === "always") return true;

  const userAwayFromSession = !input.windowFocused || input.isBackgroundSession;
  if (!userAwayFromSession) return false;

  if (input.kind === "completed") {
    if (input.isBackgroundSession) return true;
    return (input.durationMs ?? 0) >= COMPLETED_MIN_DURATION_MS;
  }

  return true;
}

export function formatDesktopNotificationContent(params: {
  kind: DesktopNotifyEventKind;
  sessionTitle?: string;
  headline?: string;
  detail?: string;
}): { title: string; body: string } {
  const cleanTitle = (params.sessionTitle || "").trim();
  const prefix =
    cleanTitle && cleanTitle !== "Antigravity" && cleanTitle !== "新对话"
      ? `「${truncateText(cleanTitle, 24)}」`
      : "";

  const headline = truncateText(params.headline || "", 48);
  const detail = truncateText(stripMarkdownNoise(params.detail || ""), 96);

  if (params.kind === "permission") {
    const body = [prefix, headline || "等待权限确认", detail].filter(Boolean).join(" ");
    return {
      title: "Antigravity · 等待确认",
      body: body || "有工具调用等待确认",
    };
  }

  if (params.kind === "elicitation") {
    const body = [prefix, headline, detail].filter(Boolean).join(" ");
    return {
      title: "Antigravity · 需要回复",
      body: body || "有待确认的问题",
    };
  }

  if (params.kind === "error") {
    const body = [prefix, detail || headline || "任务执行异常"].filter(Boolean).join(" ");
    return {
      title: "Antigravity · 执行出错",
      body,
    };
  }

  const body = detail ? `${prefix}${detail}` : `${prefix}回答已生成`;
  return {
    title: "Antigravity · 已完成",
    body,
  };
}

function stripMarkdownNoise(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " [代码] ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[#>*_~]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
}

export class DesktopNotifier {
  private readonly getMode: () => DesktopNotificationMode;
  private readonly getActiveSessionId: () => string | null;
  private readonly getSessionTitle: (sessionId?: string) => string;
  private readonly onActivateSession: (sessionId?: string) => void;

  constructor(
    getMode: () => DesktopNotificationMode,
    getActiveSessionId: () => string | null,
    getSessionTitle: (sessionId?: string) => string,
    onActivateSession: (sessionId?: string) => void,
  ) {
    this.getMode = getMode;
    this.getActiveSessionId = getActiveSessionId;
    this.getSessionTitle = getSessionTitle;
    this.onActivateSession = onActivateSession;
  }

  notifyEvent(ev: AcpNotificationEvent): void {
    const mode = this.getMode();
    const activeSid = this.getActiveSessionId();
    const isBackgroundSession = Boolean(ev.sessionId && activeSid && ev.sessionId !== activeSid);
    const windowFocused =
      typeof document !== "undefined" ? document.hasFocus() && !document.hidden : false;

    if (
      !shouldDispatchDesktopNotification({
        mode,
        kind: ev.kind,
        windowFocused,
        isBackgroundSession,
        durationMs: ev.durationMs,
      })
    ) {
      return;
    }

    const { title, body } = formatDesktopNotificationContent({
      kind: ev.kind,
      sessionTitle: this.getSessionTitle(ev.sessionId),
      headline: ev.headline,
      detail: ev.detail,
    });

    void this.dispatchOsNotification(title, body, () => {
      this.onActivateSession(ev.sessionId);
    });
  }

  async sendTestNotification(): Promise<{ ok: boolean; reason?: string }> {
    return this.dispatchOsNotification(
      "Antigravity",
      "桌面通知已开启",
      () => {
        this.onActivateSession(undefined);
      },
    );
  }

  private resolveIconUrl(): string | undefined {
    try {
      if (typeof window !== "undefined" && window.location?.href) {
        return new URL("/plugins/siyuan-antigravity/notify-icon.png", window.location.href).href;
      }
    } catch {
      // ignore
    }
    return undefined;
  }

  private async dispatchOsNotification(
    title: string,
    body: string,
    onClick: () => void,
  ): Promise<{ ok: boolean; reason?: string }> {
    if (typeof window === "undefined" || typeof window.Notification === "undefined") {
      return { ok: false, reason: "当前环境不支持桌面通知接口" };
    }

    try {
      let perm = window.Notification.permission;
      if (perm === "default" && typeof window.Notification.requestPermission === "function") {
        perm = await window.Notification.requestPermission();
      }
      if (perm === "denied") {
        return { ok: false, reason: "系统已拒绝通知权限，请在操作系统通知设置中放行思源笔记" };
      }

      const icon = this.resolveIconUrl();
      const notification = new window.Notification(title, {
        body,
        icon,
        silent: false,
      });
      notification.onclick = () => {
        try {
          window.focus();
        } catch {
          // ignore
        }
        onClick();
        notification.close();
      };
      return { ok: true };
    } catch (err: any) {
      return { ok: false, reason: err?.message || String(err) };
    }
  }
}
