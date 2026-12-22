export interface ExportableMessage {
  role: "user" | "assistant" | "system";
  text: string;
  attachedChips?: Array<{ label: string }>;
  targetHint?: string;
}

/**
 * Formats a multi-turn chat conversation into clean SiYuan-compatible Markdown
 * suitable for saving as a standalone document.
 */
export function formatConversationAsMarkdown(
  title: string,
  messages: readonly ExportableMessage[],
): string {
  const turns = messages.filter(
    (m) => (m.role === "user" || m.role === "assistant") && m.text.trim().length > 0,
  );
  if (turns.length === 0) {
    return "";
  }

  const lines: string[] = [];
  const safeTitle = title.trim() || "Antigravity 对话记录";
  const now = new Date();
  const stamp =
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")} ` +
    `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

  lines.push(`> 导出自 Antigravity 智能助手 · ${safeTitle} · ${stamp}`);
  lines.push("");

  let round = 0;
  for (const msg of turns) {
    if (msg.role === "user") {
      round += 1;
      lines.push(`## 提问 ${round}`);
      lines.push("");
      if (msg.attachedChips && msg.attachedChips.length > 0) {
        const refs = msg.attachedChips
          .map((c) => c.label.replace(/^[📄🧱❝]\s*/u, "").trim())
          .filter(Boolean)
          .map((s) => `\`${s}\``)
          .join("、");
        if (refs) {
          lines.push(`> 上下文：${refs}`);
          lines.push("");
        }
      }
      lines.push(msg.text.trim());
      lines.push("");
    } else {
      lines.push(`### 回答 ${Math.max(1, round)}`);
      lines.push("");
      lines.push(msg.text.trim());
      lines.push("");
      lines.push("---");
      lines.push("");
    }
  }

  // Remove trailing separator if present
  while (lines.length > 0 && (lines[lines.length - 1] === "" || lines[lines.length - 1] === "---")) {
    lines.pop();
  }
  return lines.join("\n");
}
