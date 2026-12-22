import type { ChatMessage } from "./SessionStore.ts";

export type AcpErrorCategory =
  | "transient_network"
  | "transient_upstream"
  | "auth"
  | "cancelled"
  | "non_retryable";

export interface RetryScheduleConfig {
  /** Base delay sequence in milliseconds (last value repeats if maxAttempts > baseDelaysMs.length). */
  readonly baseDelaysMs: readonly number[];
  /** Maximum number of retry attempts. */
  readonly maxAttempts: number;
  /** Maximum delay cap in milliseconds. */
  readonly maxDelayMs: number;
  /** Random jitter ratio (±jitterRatio, e.g. 0.2 = ±20%). */
  readonly jitterRatio: number;
  /** Maximum time to pause waiting for browser `online` event before giving up / proceeding (ms). */
  readonly offlineWaitTimeoutMs: number;
}

/**
 * Process/transport auto-reconnect schedule modeled after Claude Code / VS Code AI agents:
 * 8 attempts with exponential backoff up to 60s (~3.7 min total coverage across VPN/proxy restarts,
 * Wi-Fi drops, and system sleep/wake), plus offline-aware pausing.
 */
export const RECONNECT_POLICY: RetryScheduleConfig = {
  baseDelaysMs: [2_000, 4_000, 8_000, 15_000, 30_000, 45_000, 60_000, 60_000],
  maxAttempts: 8,
  maxDelayMs: 60_000,
  jitterRatio: 0.2,
  offlineWaitTimeoutMs: 120_000,
};

/**
 * Safe turn-level retry schedule for transient network / 429 / 5xx failures before any tool
 * side-effects or output streaming occur: 5 retries (6 total tries) over ~67s + offline wait.
 */
export const TURN_RETRY_POLICY: RetryScheduleConfig = {
  baseDelaysMs: [2_000, 5_000, 10_000, 20_000, 30_000],
  maxAttempts: 5,
  maxDelayMs: 30_000,
  jitterRatio: 0.2,
  offlineWaitTimeoutMs: 120_000,
};

/**
 * Computes the backoff delay for a 1-based attempt number (`attempt = 1, 2, ...`) with bounded jitter.
 * Pass a custom `rng` (0..1) in unit tests for deterministic assertions.
 */
export function computeBackoffDelayMs(
  policy: RetryScheduleConfig,
  attempt: number,
  rng: () => number = Math.random,
): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  const idx = Math.min(safeAttempt - 1, policy.baseDelaysMs.length - 1);
  const base = Math.min(policy.baseDelaysMs[idx] ?? 2_000, policy.maxDelayMs);
  if (policy.jitterRatio <= 0) return base;
  const factor = 1 + (rng() * 2 - 1) * policy.jitterRatio;
  return Math.max(500, Math.min(policy.maxDelayMs, Math.round(base * factor)));
}

/**
 * Classifies an ACP / process / upstream error into retryable vs non-retryable categories.
 */
export function classifyAcpError(err: unknown, stderrTail = ""): AcpErrorCategory {
  const obj = err && typeof err === "object" ? (err as Record<string, any>) : null;
  const code = obj?.code;
  const rawMessage = typeof obj?.message === "string" ? obj.message : String(err ?? "");
  const combined = `${rawMessage}\n${stderrTail}`.trim();

  if (
    obj?.name === "AbortError" ||
    /\b(cancelled|canceled|aborted by user|user cancel)/i.test(rawMessage)
  ) {
    return "cancelled";
  }

  if (
    code === -32000 ||
    /\b(authentication required|unauthenticated|unauthorized|401|403|not logged in|login required|invalid[_\s-]?token|credentials?\s+expired)\b/i.test(
      combined,
    )
  ) {
    return "auth";
  }

  // Never retry explicit client-side bad request / invalid argument errors
  if (
    /\b(400|invalid_argument|invalid argument|bad request|context length exceeded|prompt too long|payload too large)\b/i.test(
      combined,
    )
  ) {
    return "non_retryable";
  }

  // Transient network / socket / proxy / transport errors
  if (
    /\b(econnreset|econnrefused|etimedout|enotfound|eai_again|epipe|ehostunreach|enetunreach|err_network|err_internet_disconnected|err_connection|err_proxy|socket hang up|fetch failed|network\s*(error|timeout|unreachable|changed)|connection\s*(reset|closed|refused|lost|dropped|aborted)|stream\s*(closed|ended|reset)|transport\s*closed|broken pipe|timed?\s*out|deadline[_\s-]?exceeded|proxy|tls|ssl|offline|process\s+exited|agy acp 进程已退出)\b/i.test(
      combined,
    )
  ) {
    return "transient_network";
  }

  // Transient upstream server overload / rate limit / 5xx errors
  if (
    /\b(429|500|502|503|504|529|rate[_\s-]?limit|too many requests|overloaded|service unavailable|temporarily unavailable|bad gateway|gateway timeout|internal\s*(server\s*)?error|unavailable|try again later)\b/i.test(
      combined,
    )
  ) {
    return "transient_upstream";
  }

  return "non_retryable";
}

export function isRetryableErrorCategory(category: AcpErrorCategory): boolean {
  return category === "transient_network" || category === "transient_upstream";
}

/**
 * Safety gate for automatic turn retries:
 * Only auto-retry if the assistant has NOT executed any tool calls and has NOT streamed any
 * visible answer text yet — preventing duplicate SiYuan document creations, edits, or commands.
 */
export function canSafelyAutoRetryTurn(
  assistantMsg: Pick<ChatMessage, "toolCalls" | "text"> | null | undefined,
): boolean {
  if (!assistantMsg) return true;
  if (Array.isArray(assistantMsg.toolCalls) && assistantMsg.toolCalls.length > 0) {
    return false;
  }
  if (typeof assistantMsg.text === "string" && assistantMsg.text.trim().length > 0) {
    return false;
  }
  return true;
}

/**
 * Formats a concise Chinese status message for retry countdowns or offline waits.
 */
export function formatRetryCountdownNotice(params: {
  category: AcpErrorCategory;
  attempt: number;
  maxAttempts: number;
  delayMs: number;
  waitingForOnline?: boolean;
}): string {
  if (params.waitingForOnline) {
    return `网络已断开，等待网络恢复后自动重试（第 ${params.attempt}/${params.maxAttempts} 次）…`;
  }
  const secs = Math.max(1, Math.round(params.delayMs / 1000));
  const prefix =
    params.category === "transient_upstream" ? "服务暂时繁忙" : "网络波动";
  return `${prefix}，将在 ${secs} 秒后自动重试（第 ${params.attempt}/${params.maxAttempts} 次）…`;
}

export function formatReconnectStatusNotice(params: {
  attempt: number;
  maxAttempts: number;
  delayMs: number;
  waitingForOnline?: boolean;
}): string {
  if (params.waitingForOnline) {
    return "网络已断开，等待网络恢复后自动重连…";
  }
  const secs = Math.max(1, Math.round(params.delayMs / 1000));
  return `连接意外中断，将在 ${secs} 秒后自动重连（第 ${params.attempt}/${params.maxAttempts} 次）…`;
}
