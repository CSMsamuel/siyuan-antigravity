import type { ActivePlan, ToolCallItem } from "./SessionStore.ts";
import { isElectronDesktop, loadNodeModules } from "./nodeRuntime.ts";

export interface ArtifactRecord {
  fileName: string;
  filePath: string;
  title: string;
  summary: string;
  updatedAt?: string;
  requestFeedback: boolean;
  userFacing: boolean;
  content: string;
}

export interface DetectedArtifactHint {
  fileName: string;
  filePath?: string;
  summary?: string;
  requestFeedback?: boolean;
}

/**
 * Formats the user's Artifact review reply (either approving execution with optional
 * answers/preferences, or requesting plan revisions before execution).
 */
export function formatArtifactReviewPrompt(params: {
  artifact?: Pick<ArtifactRecord, "title" | "fileName">;
  action: "proceed" | "revise";
  feedback?: string;
}): string {
  const label = params.artifact
    ? `「${params.artifact.title}（${params.artifact.fileName}）」`
    : "当前执行计划";
  const cleanFeedback = (params.feedback || "").trim();

  if (params.action === "revise") {
    return (
      `暂不开始正式执行，请仅根据以下反馈与修改意见修订${label}，` +
      `更新计划文档后再次交给我审阅确认：\n\n${cleanFeedback}`
    );
  }

  if (cleanFeedback) {
    return (
      `已审阅并批准${label}，无需再次修改计划书，请直接按以下回答与偏好开始正式执行：\n\n${cleanFeedback}`
    );
  }

  return `已审阅并批准${label}，请直接按默认方案开始正式执行。`;
}

/**
 * Merges newly submitted Artifact feedback into the chat composer draft without sending it,
 * deduplicating the Artifact header when the user stages multiple rounds of comments.
 */
export function stageArtifactFeedbackDraft(
  existingDraft: string,
  artifact: Pick<ArtifactRecord, "title" | "fileName"> | undefined,
  feedback: string,
): string {
  const cleanFeedback = (feedback || "").trim();
  if (!cleanFeedback) return existingDraft;

  const label = artifact
    ? `「${artifact.title}（${artifact.fileName}）」`
    : "当前执行计划";
  const header = `关于${label}的反馈：`;
  const existing = (existingDraft || "").trimEnd();

  if (!existing) {
    return `${header}\n${cleanFeedback}`;
  }
  if (existing.includes(header)) {
    return `${existing}\n${cleanFeedback}`;
  }
  return `${existing}\n\n${header}\n${cleanFeedback}`;
}

/**
 * Returns true if the active plan checklist has at least one item and every item
 * is finished (`completed`, `done`, or `skipped`).
 */
export function isPlanAllCompleted(plan: ActivePlan | null | undefined): boolean {
  if (!plan || plan.entries.length === 0) return false;
  return plan.entries.every(
    (e) => e.status === "completed" || e.status === "done" || e.status === "skipped",
  );
}

/**
 * Maps common Antigravity artifact filenames to friendly Chinese titles.
 */
export function formatArtifactTitle(fileName: string, content?: string): string {
  const lower = (fileName || "").toLowerCase();
  if (lower === "implementation_plan.md") return "执行计划";
  if (lower === "walkthrough.md") return "完成总结";
  if (lower === "task.md") return "任务清单";
  if (content) {
    const h1 = content.match(/^\s*#\s+(.+?)\s*$/m);
    if (h1 && h1[1]) {
      return h1[1].replace(/[*_`]/g, "").trim().slice(0, 48);
    }
  }
  return fileName.replace(/\.md$/i, "") || "成果物文档";
}

/**
 * Pure detector inspecting a turn's tool calls and prose to detect any Artifact files
 * (such as `implementation_plan.md`) created or referenced during that turn.
 */
export function detectTurnArtifactHints(
  markdown: string,
  toolCalls: readonly ToolCallItem[] = [],
): DetectedArtifactHint[] {
  const byName = new Map<string, DetectedArtifactHint>();

  for (const t of toolCalls) {
    if (t.name !== "write_file" && t.name !== "edit_file") continue;
    const raw = t.rawInput as Record<string, any> | undefined;
    if (!raw || typeof raw !== "object") continue;
    const rawPath = String(raw.Path ?? raw.path ?? raw.TargetFile ?? "").trim();
    const meta = raw.ArtifactMetadata as Record<string, any> | undefined;
    const isBrainArtifact =
      Boolean(meta) ||
      /[\\/]brain[\\/][^\\/]+[\\/][^\\/]+\.md$/i.test(rawPath);
    if (!isBrainArtifact || !rawPath) continue;

    const fileName = rawPath.split(/[/\\]/).filter(Boolean).pop() || "artifact.md";
    const key = fileName.toLowerCase();
    const prev = byName.get(key);
    byName.set(key, {
      fileName,
      filePath: rawPath,
      summary:
        typeof meta?.Summary === "string"
          ? meta.Summary.trim()
          : prev?.summary,
      requestFeedback:
        typeof meta?.RequestFeedback === "boolean"
          ? meta.RequestFeedback
          : prev?.requestFeedback ?? fileName.toLowerCase() === "implementation_plan.md",
    });
  }

  // Also detect prose links (`file:///.../brain/<id>/implementation_plan.md`) and mentions
  if (markdown) {
    const fileUrlRe = /file:\/\/\/([^\s)"'<>]+?[\\/]brain[\\/][^\\/\s)"'<>]+[\\/][^\\/\s)"'<>]+\.md)/gi;
    for (const m of markdown.matchAll(fileUrlRe)) {
      let decoded = m[1];
      try {
        decoded = decodeURIComponent(decoded);
      } catch {
        // keep raw path
      }
      const fsPath = /^[a-zA-Z]:[\\/]/.test(decoded) ? decoded : `/${decoded}`;
      const fileName = fsPath.split(/[/\\]/).filter(Boolean).pop() || "artifact.md";
      const key = fileName.toLowerCase();
      const prev = byName.get(key);
      if (!prev || !prev.filePath) {
        byName.set(key, {
          fileName,
          filePath: fsPath,
          summary: prev?.summary,
          requestFeedback: prev?.requestFeedback ?? key === "implementation_plan.md",
        });
      }
    }

    const planMention = /\b(implementation_plan\.md|walkthrough\.md)\b/gi;
    for (const m of markdown.matchAll(planMention)) {
      const fileName = m[1];
      const key = fileName.toLowerCase();
      if (!byName.has(key)) {
        byName.set(key, {
          fileName,
          requestFeedback: key === "implementation_plan.md",
        });
      }
    }
    if (/\/artifact\b/i.test(markdown) && byName.size === 0) {
      byName.set("implementation_plan.md", {
        fileName: "implementation_plan.md",
        requestFeedback: true,
      });
    }
  }

  return [...byName.values()];
}

/**
 * Lists all Markdown artifacts saved by `agy` for a given session ID under
 * `~/.gemini/antigravity-cli/brain/<sessionId>/` (or `~/.gemini/antigravity/brain/<sessionId>/`).
 */
export function listSessionArtifacts(sessionId: string | null | undefined): ArtifactRecord[] {
  if (!sessionId || !isElectronDesktop()) return [];
  const safeId = sessionId.trim();
  if (!safeId || /[\\/]|\.\./.test(safeId)) return [];

  try {
    const { fs, path, os } = loadNodeModules();
    const home = os.homedir();
    const candidateDirs = [
      path.join(home, ".gemini", "antigravity-cli", "brain", safeId),
      path.join(home, ".gemini", "antigravity", "brain", safeId),
    ];

    const records: ArtifactRecord[] = [];
    const seenNames = new Set<string>();

    for (const dir of candidateDirs) {
      if (!fs.existsSync(dir)) continue;
      let entries: string[] = [];
      try {
        entries = fs.readdirSync(dir);
      } catch {
        continue;
      }

      for (const name of entries) {
        if (!/\.md$/i.test(name) || name.startsWith(".")) continue;
        const lower = name.toLowerCase();
        if (seenNames.has(lower)) continue;

        const fullPath = path.join(dir, name);
        const rec = readArtifactFileInternal(fs, fullPath, name);
        if (rec) {
          seenNames.add(lower);
          records.push(rec);
        }
      }
    }

    // Sort: implementation_plan.md first, then most recently updated
    records.sort((a, b) => {
      const aPlan = a.fileName.toLowerCase() === "implementation_plan.md" ? 0 : 1;
      const bPlan = b.fileName.toLowerCase() === "implementation_plan.md" ? 0 : 1;
      if (aPlan !== bPlan) return aPlan - bPlan;
      return (b.updatedAt || "").localeCompare(a.updatedAt || "");
    });

    return records;
  } catch {
    return [];
  }
}

/**
 * Reads a specific artifact Markdown file (and optional companion `.metadata.json`) safely.
 */
export function readArtifactByPath(filePath: string): ArtifactRecord | null {
  if (!filePath || !isElectronDesktop()) return null;
  if (!/[\\/]brain[\\/][^\\/]+[\\/][^\\/]+\.md$/i.test(filePath)) return null;
  try {
    const { fs, path } = loadNodeModules();
    const fileName = path.basename(filePath);
    return readArtifactFileInternal(fs, filePath, fileName);
  } catch {
    return null;
  }
}

function readArtifactFileInternal(
  fs: typeof import("node:fs"),
  fullPath: string,
  fileName: string,
): ArtifactRecord | null {
  try {
    const stat = fs.statSync(fullPath);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) return null;
    const content = fs.readFileSync(fullPath, "utf8");
    let summary = "";
    let updatedAt = stat.mtime.toISOString();
    let requestFeedback = fileName.toLowerCase() === "implementation_plan.md";
    let userFacing = true;

    const metaPath = `${fullPath}.metadata.json`;
    if (fs.existsSync(metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
        if (typeof meta.summary === "string") summary = meta.summary.trim();
        if (typeof meta.updatedAt === "string" && meta.updatedAt) updatedAt = meta.updatedAt;
        if (typeof meta.requestFeedback === "boolean") requestFeedback = meta.requestFeedback;
        if (typeof meta.userFacing === "boolean") userFacing = meta.userFacing;
      } catch {
        // ignore malformed metadata
      }
    }

    if (!summary) {
      const firstPara = content
        .replace(/^\s*#[^\n]*\n+/gm, "")
        .replace(/[#>*`]/g, "")
        .replace(/\s+/g, " ")
        .trim();
      summary = firstPara.slice(0, 140);
    }

    return {
      fileName,
      filePath: fullPath,
      title: formatArtifactTitle(fileName, content),
      summary,
      updatedAt,
      requestFeedback,
      userFacing,
      content,
    };
  } catch {
    return null;
  }
}
