import {
  buildAttachedFilesPromptBlock,
  type AttachedLocalFileContext,
} from "./fileAttachments.ts";

export type { AttachedLocalFileContext } from "./fileAttachments.ts";

export interface AttachedBlockContext {
  blockId: string;
  kind: "block" | "document" | "selection";
  title: string;
  snippet: string;
  kramdown: string;
  notebookId: string;
  notebookName: string;
  hpath: string;
  includeChildren: boolean;
}

export interface TargetDestination {
  notebookId: string;
  notebookName: string;
  parentHpath: string;
  suggestedTitle?: string;
}

export interface AttachedImageContext {
  id: string;
  name: string;
  mimeType: string;
  base64Data: string;
  dataUrl: string;
  sizeBytes: number;
}

type Listener = () => void;

export class ContextManager {
  private blocks: AttachedBlockContext[] = [];
  private images: AttachedImageContext[] = [];
  private files: AttachedLocalFileContext[] = [];
  private targetDestination: TargetDestination | null = null;
  private listeners = new Set<Listener>();
  private imageSeq = 0;
  private fileSeq = 0;

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const l of this.listeners) {
      l();
    }
  }

  getBlocks(): AttachedBlockContext[] {
    return [...this.blocks];
  }

  getImages(): AttachedImageContext[] {
    return [...this.images];
  }

  getFiles(): AttachedLocalFileContext[] {
    return [...this.files];
  }

  addFile(file: Omit<AttachedLocalFileContext, "id">): AttachedLocalFileContext {
    // Deduplicate by exact local path if present
    if (file.path) {
      const existing = this.files.findIndex((f) => f.path === file.path);
      if (existing >= 0) {
        const updated: AttachedLocalFileContext = { ...file, id: this.files[existing].id };
        this.files[existing] = updated;
        this.emit();
        return updated;
      }
    }
    this.fileSeq += 1;
    const item: AttachedLocalFileContext = {
      ...file,
      id: `file_${Date.now()}_${this.fileSeq}`,
    };
    this.files.push(item);
    this.emit();
    return item;
  }

  removeFile(id: string): void {
    const next = this.files.filter((f) => f.id !== id);
    if (next.length !== this.files.length) {
      this.files = next;
      this.emit();
    }
  }

  clearFiles(): void {
    if (this.files.length > 0) {
      this.files = [];
      this.emit();
    }
  }

  addImage(img: Omit<AttachedImageContext, "id">): AttachedImageContext {
    this.imageSeq += 1;
    const item: AttachedImageContext = {
      ...img,
      id: `img_${Date.now()}_${this.imageSeq}`,
    };
    this.images.push(item);
    this.emit();
    return item;
  }

  removeImage(id: string): void {
    const next = this.images.filter((i) => i.id !== id);
    if (next.length !== this.images.length) {
      this.images = next;
      this.emit();
    }
  }

  clearImages(): void {
    if (this.images.length > 0) {
      this.images = [];
      this.emit();
    }
  }

  getTargetDestination(): TargetDestination | null {
    return this.targetDestination ? { ...this.targetDestination } : null;
  }

  addBlock(ctx: AttachedBlockContext): void {
    // Allow multiple distinct selections from the same block, deduplicate full blocks/docs by blockId
    if (ctx.kind === "selection") {
      const dup = this.blocks.findIndex(
        (b) => b.kind === "selection" && b.blockId === ctx.blockId && b.kramdown === ctx.kramdown,
      );
      if (dup >= 0) {
        this.blocks[dup] = ctx;
      } else {
        this.blocks.push(ctx);
      }
      this.emit();
      return;
    }
    const idx = this.blocks.findIndex((b) => b.blockId === ctx.blockId && b.kind !== "selection");
    if (idx >= 0) {
      this.blocks[idx] = ctx;
    } else {
      this.blocks.push(ctx);
    }
    this.emit();
  }

  removeBlockAt(blockId: string, kind?: AttachedBlockContext["kind"]): void {
    const next = this.blocks.filter((b) =>
      kind ? !(b.blockId === blockId && b.kind === kind) : b.blockId !== blockId,
    );
    if (next.length !== this.blocks.length) {
      this.blocks = next;
      this.emit();
    }
  }

  removeBlockAtIndex(index: number): void {
    if (index >= 0 && index < this.blocks.length) {
      this.blocks.splice(index, 1);
      this.emit();
    }
  }

  removeBlock(blockId: string): void {
    const next = this.blocks.filter((b) => b.blockId !== blockId);
    if (next.length !== this.blocks.length) {
      this.blocks = next;
      this.emit();
    }
  }

  clearBlocks(): void {
    if (this.blocks.length > 0) {
      this.blocks = [];
      this.emit();
    }
  }

  setTargetDestination(dest: TargetDestination | null): void {
    this.targetDestination = dest;
    this.emit();
  }

  /**
   * Builds the full prompt sent to Antigravity ACP, injecting attached SiYuan blocks
   * and any target output directory instructions cleanly.
   */
  buildPrompt(userPrompt: string): {
    fullPrompt: string;
    attachedChips: Array<{ blockId: string; label: string; kind: "block" | "document" | "selection" }>;
    attachedFiles: Array<{ name: string; path?: string; ext?: string; sizeBytes?: number }>;
    targetHint?: string;
  } {
    const sections: string[] = [];
    const attachedChips = this.blocks.map((b) => ({
      blockId: b.blockId,
      label:
        b.kind === "document"
          ? `📄 ${b.title}`
          : b.kind === "selection"
            ? `❝ ${b.snippet}`
            : `🧱 ${b.snippet}`,
      kind: b.kind,
    }));
    const attachedFiles = this.files.map((f) => ({
      name: f.name,
      path: f.path,
      ext: f.ext || undefined,
      sizeBytes: f.sizeBytes,
    }));

    if (this.blocks.length > 0) {
      const items = this.blocks
        .map((b, i) => {
          const header = [
            `[Context ${i + 1}]`,
            `kind: ${b.kind}`,
            `block_id: ${b.blockId}`,
            `notebook: ${b.notebookName} (${b.notebookId})`,
            `hpath: ${b.hpath}`,
            `include_children: ${b.includeChildren}`,
          ].join("\n");
          return `${header}\n--- kramdown ---\n${b.kramdown}\n--- end ---`;
        })
        .join("\n\n");

      sections.push(
        `<siyuan_attached_context>\n` +
          `用户在思源笔记中主动附带了以下内容块/文档作为本次对话上下文。引用这些块时，请使用思源双链格式 ((block_id "简短锚文本")) 或链接 [标题](siyuan://blocks/block_id)。\n\n` +
          `${items}\n` +
          `</siyuan_attached_context>`,
      );
    }

    if (this.files.length > 0) {
      sections.push(buildAttachedFilesPromptBlock(this.files));
    }

    let targetHint: string | undefined;
    if (this.targetDestination) {
      const dest = this.targetDestination;
      const cleanParent = dest.parentHpath.startsWith("/") ? dest.parentHpath : `/${dest.parentHpath}`;
      targetHint = `${dest.notebookName}${cleanParent}`;
      sections.push(
        `<siyuan_target_destination>\n` +
          `用户指定了本次生成思源文档的目标目录：\n` +
          `- notebook_id: ${dest.notebookId}\n` +
          `- notebook_name: ${dest.notebookName}\n` +
          `- parent_hpath: ${cleanParent}\n` +
          (dest.suggestedTitle ? `- suggested_title: ${dest.suggestedTitle}\n` : "") +
          `若用户的指令要求生成/保存文档，请直接通过 siyuan_workspace MCP 工具在该目标路径下创建思源格式（标准 Markdown / Kramdown，支持双链与公式）的文档，并在回复中给出新文档的 siyuan://blocks/<doc_id> 链接。\n` +
          `</siyuan_target_destination>`,
      );
    }

    sections.push(userPrompt.trim());
    return {
      fullPrompt: sections.join("\n\n"),
      attachedChips,
      attachedFiles,
      targetHint,
    };
  }
}
