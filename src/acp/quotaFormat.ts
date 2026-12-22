export interface QuotaBucket {
  id: string;
  name: string;
  window: string;
  remainingFraction: number;
  resetTime?: string;
  description?: string;
}

export interface QuotaGroup {
  name: string;
  description?: string;
  buckets: QuotaBucket[];
}

export interface AccountQuotaSnapshot {
  fetchedAt: number;
  groups: QuotaGroup[];
}

/**
 * Parses `agy usage --json` stdout into a structured AccountQuotaSnapshot.
 */
export function parseAgyUsageJson(stdout: string, now = Date.now()): AccountQuotaSnapshot {
  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new Error("agy usage 未返回内容");
  }
  const parsed = JSON.parse(trimmed);
  if (parsed?.status && parsed.status !== "SUCCESS") {
    throw new Error(parsed.error || `agy usage 返回状态异常: ${parsed.status}`);
  }
  const rawGroups = parsed?.command?.data?.groups;
  if (!Array.isArray(rawGroups)) {
    throw new Error("未在 agy usage 输出中找到额度分组数据");
  }

  const groups: QuotaGroup[] = rawGroups.map((g: any) => ({
    name: String(g?.name || "Models"),
    description: g?.description ? String(g.description) : undefined,
    buckets: Array.isArray(g?.buckets)
      ? g.buckets.map((b: any) => ({
          id: String(b?.id || ""),
          name: String(b?.name || b?.window || ""),
          window: String(b?.window || ""),
          remainingFraction:
            typeof b?.remaining_fraction === "number"
              ? Math.max(0, Math.min(1, b.remaining_fraction))
              : 0,
          resetTime: b?.reset_time ? String(b.reset_time) : undefined,
          description: b?.description ? String(b.description) : undefined,
        }))
      : [],
  }));

  return {
    fetchedAt: now,
    groups,
  };
}

/**
 * Formats context window usage concisely (avoids misleading `0%` when tokens > 0).
 */
export function formatContextUsage(usage: { used: number; size: number } | null): {
  shortLabel: string;
  tooltip: string;
  percent: number;
} | null {
  if (!usage || usage.size <= 0) return null;
  const rawPct = (usage.used / usage.size) * 100;
  const clampedPct = Math.min(100, Math.max(0, rawPct));

  let shortLabel: string;
  if (usage.used === 0) {
    shortLabel = "上下文 0%";
  } else if (clampedPct < 1) {
    shortLabel = "上下文 <1%";
  } else {
    shortLabel = `上下文 ${Math.round(clampedPct)}%`;
  }

  const usedStr = formatCompactTokens(usage.used);
  const sizeStr = formatCompactTokens(usage.size);
  const pctStr =
    clampedPct < 1 && usage.used > 0 ? clampedPct.toFixed(2) : Math.round(clampedPct).toString();

  return {
    shortLabel,
    tooltip: `当前对话上下文窗口用量：${usedStr} / ${sizeStr} tokens (${pctStr}%)`,
    percent: clampedPct,
  };
}

export function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function formatResetTimeLocal(isoString?: string): string {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "";

  const now = new Date();
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (sameDay) {
    return `今日 ${hh}:${mm} 重置`;
  }
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${month}/${day} ${hh}:${mm} 重置`;
}
