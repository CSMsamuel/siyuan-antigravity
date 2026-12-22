export type FileCategory = "document" | "spreadsheet" | "code" | "audio" | "video" | "other";

export interface AttachedLocalFileContext {
  id: string;
  name: string;
  path?: string;
  ext: string;
  mimeType: string;
  sizeBytes: number;
  category: FileCategory;
  /** Optional inline UTF-8 content fallback when no local filesystem path is exposed. */
  inlineText?: string;
  truncated?: boolean;
}

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp", "heic", "heif"]);
const DOC_EXTS = new Set(["pdf", "doc", "docx", "ppt", "pptx", "odt", "odp", "rtf", "epub"]);
const SHEET_EXTS = new Set(["xls", "xlsx", "ods", "csv", "tsv"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "m4a", "aac", "ogg", "opus", "flac"]);
const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "mkv", "avi"]);
const TEXT_EXTS = new Set([
  "txt",
  "md",
  "markdown",
  "json",
  "yaml",
  "yml",
  "toml",
  "xml",
  "html",
  "htm",
  "css",
  "scss",
  "less",
  "js",
  "jsx",
  "ts",
  "tsx",
  "mjs",
  "cjs",
  "py",
  "rb",
  "go",
  "rs",
  "java",
  "kt",
  "c",
  "h",
  "cpp",
  "hpp",
  "cs",
  "php",
  "sh",
  "bash",
  "zsh",
  "ps1",
  "sql",
  "tex",
  "bib",
  "ini",
  "conf",
  "env",
  "log",
  "csv",
  "tsv",
  "svg",
]);

export function getFileExtension(name: string): string {
  const clean = (name || "").trim();
  const idx = clean.lastIndexOf(".");
  if (idx <= 0 || idx === clean.length - 1) return "";
  return clean.slice(idx + 1).toLowerCase();
}

export function isImageAttachment(name: string, mimeType = ""): boolean {
  if (/^image\/(?!svg\+xml)/i.test(mimeType)) return true;
  return IMAGE_EXTS.has(getFileExtension(name));
}

export function isTextReadableFile(name: string, mimeType = ""): boolean {
  if (/^(text\/|application\/(json|xml|javascript|typescript|x-yaml))/i.test(mimeType)) {
    return true;
  }
  return TEXT_EXTS.has(getFileExtension(name));
}

export function classifyFileCategory(name: string, mimeType = ""): FileCategory {
  const ext = getFileExtension(name);
  if (DOC_EXTS.has(ext) || /pdf|wordprocessing|presentation/i.test(mimeType)) return "document";
  if (SHEET_EXTS.has(ext) || /spreadsheet|excel|csv/i.test(mimeType)) return "spreadsheet";
  if (AUDIO_EXTS.has(ext) || /^audio\//i.test(mimeType)) return "audio";
  if (VIDEO_EXTS.has(ext) || /^video\//i.test(mimeType)) return "video";
  if (TEXT_EXTS.has(ext) || /^text\//i.test(mimeType)) return "code";
  return "other";
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Extracts the absolute local filesystem path from a File object inside SiYuan Desktop (Electron),
 * supporting both legacy `File.path` and Electron 32+ `electron.webUtils.getPathForFile(file)`.
 */
export function extractElectronFilePath(file: File): string | undefined {
  const direct = (file as any)?.path;
  if (typeof direct === "string" && direct.trim()) {
    return direct.trim();
  }
  try {
    const req =
      typeof window !== "undefined" && typeof (window as any).require === "function"
        ? (window as any).require
        : null;
    const webUtils = req?.("electron")?.webUtils;
    if (typeof webUtils?.getPathForFile === "function") {
      const resolved = webUtils.getPathForFile(file);
      if (typeof resolved === "string" && resolved.trim()) {
        return resolved.trim();
      }
    }
  } catch {
    // ignore if unavailable in browser/web mode
  }
  return undefined;
}

/**
 * Builds an explicit `<attached_local_files>` prompt block so Antigravity can inspect attached
 * PDFs, Office docs, spreadsheets, audio/video, and code files directly via `read_file`.
 */
export function buildAttachedFilesPromptBlock(files: readonly AttachedLocalFileContext[]): string {
  if (!files || files.length === 0) return "";

  const entries = files.map((f, i) => {
    const metaLines = [
      `[File ${i + 1}]`,
      `name: ${f.name}`,
      f.ext ? `ext: .${f.ext}` : "",
      f.mimeType ? `mime_type: ${f.mimeType}` : "",
      f.sizeBytes > 0 ? `size: ${formatFileSize(f.sizeBytes)}` : "",
      f.path ? `local_path: ${f.path}` : "",
    ].filter(Boolean);

    if (f.inlineText) {
      return `${metaLines.join("\n")}\n--- content${f.truncated ? " (truncated)" : ""} ---\n${f.inlineText}\n--- end ---`;
    }
    return metaLines.join("\n");
  });

  return (
    `<attached_local_files>\n` +
    `用户在本次提问中附带了以下本地文件。对于带有 local_path 的文件（包括 PDF、Word/PPT、Excel/CSV、代码、文本、音视频等），请直接使用 read_file 工具按该绝对路径读取和分析，无需向用户重复询问路径。\n\n` +
    `${entries.join("\n\n")}\n` +
    `</attached_local_files>`
  );
}
