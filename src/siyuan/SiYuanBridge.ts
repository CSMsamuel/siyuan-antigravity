import { fetchSyncPost, getActiveEditor, openTab, type Plugin } from "siyuan";
import type { AttachedBlockContext } from "../context/ContextManager";
import {
  buildFullDocHpath,
  normalizeParentHpath,
  validateDocTitle,
} from "./docPath";
import { extractSiYuanDroppedBlockIds } from "./dragDropParser";

export interface SiYuanNotebook {
  id: string;
  name: string;
  icon: string;
  closed: boolean;
}

export interface SiYuanDocItem {
  id: string;
  name: string;
  path: string;
  hpath: string;
  subFileCount: number;
}

const MAX_CONTEXT_CHARS = 60_000;
const MAX_CHILD_BLOCKS = 40;

export class SiYuanBridge {
  constructor(private readonly plugin: Plugin) {}

  async listNotebooks(includeClosed = false): Promise<SiYuanNotebook[]> {
    const res = await fetchSyncPost("/api/notebook/lsNotebooks", {});
    if (res.code !== 0 || !res.data?.notebooks) {
      throw new Error(res.msg || "获取思源笔记本列表失败");
    }
    const list: SiYuanNotebook[] = res.data.notebooks.map((n: any) => ({
      id: String(n.id),
      name: String(n.name),
      icon: String(n.icon || ""),
      closed: Boolean(n.closed),
    }));
    return includeClosed ? list : list.filter((n) => !n.closed);
  }

  async listDocsByPath(notebookId: string, dirPath = "/"): Promise<SiYuanDocItem[]> {
    const res = await fetchSyncPost("/api/filetree/listDocsByPath", {
      notebook: notebookId,
      path: dirPath,
    });
    if (res.code !== 0 || !res.data?.files) {
      return [];
    }
    const files = res.data.files as any[];
    const results = await Promise.all(
      files.map(async (f) => {
        const id = String(f.id);
        const rawName = String(f.name || "").replace(/\.sy$/i, "");
        const hpath = await this.getHPathById(id).catch(() => `/${rawName}`);
        return {
          id,
          name: rawName,
          path: String(f.path || ""),
          hpath,
          subFileCount: Number(f.subFileCount || 0),
        };
      }),
    );
    return results;
  }

  /**
   * Lists ALL multi-level documents inside a notebook in one fast SQL query,
   * falling back to bounded recursive `listDocsByPath` traversal if SQL returns nothing.
   */
  async listAllDocsInNotebook(notebookId: string): Promise<SiYuanDocItem[]> {
    const safeBox = notebookId.replace(/'/g, "''");
    try {
      const sqlRes = await fetchSyncPost("/api/query/sql", {
        stmt: `SELECT id, hpath, path, content FROM blocks WHERE type = 'd' AND box = '${safeBox}' ORDER BY hpath ASC LIMIT 1200`,
      });
      if (sqlRes.code === 0 && Array.isArray(sqlRes.data) && sqlRes.data.length > 0) {
        const items: SiYuanDocItem[] = sqlRes.data
          .map((row: any) => {
            const id = String(row.id || "");
            const hpath = String(row.hpath || "").trim();
            const syPath = String(row.path || "").trim();
            const content = String(row.content || "").trim();
            const fallbackName = hpath.split("/").filter(Boolean).pop() || id;
            return {
              id,
              name: content || fallbackName,
              path: syPath,
              hpath: hpath.startsWith("/") ? hpath : `/${hpath}`,
              subFileCount: 0,
            };
          })
          .filter((d) => Boolean(d.id));

        // Derive direct child count from internal `.sy` storage paths
        const childCounts = new Map<string, number>();
        for (const item of items) {
          const clean = item.path.replace(/^\/+/, "").replace(/\.sy$/i, "");
          const parts = clean.split("/").filter(Boolean);
          if (parts.length >= 2) {
            const parentId = parts[parts.length - 2];
            childCounts.set(parentId, (childCounts.get(parentId) || 0) + 1);
          }
        }
        for (const item of items) {
          item.subFileCount = childCounts.get(item.id) || 0;
        }
        return items;
      }
    } catch {
      // Fall through to recursive listDocsByPath
    }

    // Recursive fallback (bounded to depth 5 and 300 docs)
    const collected: SiYuanDocItem[] = [];
    const visited = new Set<string>();
    const walk = async (dirPath: string, depth: number) => {
      if (depth > 5 || collected.length >= 300) return;
      const children = await this.listDocsByPath(notebookId, dirPath).catch(() => []);
      for (const child of children) {
        if (visited.has(child.id)) continue;
        visited.add(child.id);
        collected.push(child);
        if (child.subFileCount > 0 && child.path && collected.length < 300) {
          await walk(child.path, depth + 1);
        }
      }
    };
    await walk("/", 0);
    return collected;
  }

  async getIdsByHPath(notebookId: string, hpath: string): Promise<string[]> {
    const cleanPath = hpath.startsWith("/") ? hpath : `/${hpath}`;
    try {
      const res = await fetchSyncPost("/api/filetree/getIDsByHPath", {
        notebook: notebookId,
        path: cleanPath,
      });
      if (res.code === 0 && Array.isArray(res.data)) {
        return res.data.map((id: any) => String(id)).filter(Boolean);
      }
    } catch {
      // ignore
    }
    return [];
  }

  async getActiveDocumentLocation(): Promise<{
    notebookId: string;
    hpath: string;
    docId: string;
  } | null> {
    const active = this.getActiveDocumentInfo();
    if (!active?.rootId) return null;
    try {
      const [infoRes, hpath] = await Promise.all([
        fetchSyncPost("/api/block/getBlockInfo", { id: active.rootId }),
        this.getHPathById(active.rootId),
      ]);
      const box = infoRes.code === 0 && infoRes.data ? String((infoRes.data as any).box || "") : "";
      if (!box) return null;
      return {
        notebookId: box,
        hpath: hpath || "/",
        docId: active.rootId,
      };
    } catch {
      return null;
    }
  }

  async getHPathById(blockId: string): Promise<string> {
    const res = await fetchSyncPost("/api/filetree/getHPathByID", { id: blockId });
    if (res.code === 0 && typeof res.data === "string") {
      return res.data;
    }
    return "/";
  }

  async getBlockContext(blockId: string, includeChildren = false): Promise<AttachedBlockContext> {
    const [kramdownRes, infoRes, hpath, notebooks] = await Promise.all([
      fetchSyncPost("/api/block/getBlockKramdown", { id: blockId }),
      fetchSyncPost("/api/block/getBlockInfo", { id: blockId }),
      this.getHPathById(blockId),
      this.listNotebooks(true).catch(() => [] as SiYuanNotebook[]),
    ]);

    if (kramdownRes.code !== 0 || !kramdownRes.data) {
      throw new Error(kramdownRes.msg || `读取块 ${blockId} 失败`);
    }

    let kramdown = String(kramdownRes.data.kramdown || "");
    const info: Record<string, any> = infoRes.code === 0 && infoRes.data ? infoRes.data : {};
    const notebookId = String(info.box || "");
    const notebookName = notebooks.find((n) => n.id === notebookId)?.name || notebookId || "未知笔记本";
    const rootTitle = String(info.rootTitle || "未命名文档");
    const isDocument = info.rootID === blockId;

    if (includeChildren && !isDocument) {
      const childBlocksRes = await fetchSyncPost("/api/block/getChildBlocks", { id: blockId });
      if (childBlocksRes.code === 0 && Array.isArray(childBlocksRes.data) && childBlocksRes.data.length > 0) {
        const extraParts: string[] = [];
        for (const child of childBlocksRes.data.slice(0, MAX_CHILD_BLOCKS)) {
          const cid = String(child?.id || "");
          if (!cid || kramdown.includes(cid)) continue;
          const ck = await fetchSyncPost("/api/block/getBlockKramdown", { id: cid });
          if (ck.code === 0 && ck.data?.kramdown) {
            extraParts.push(String(ck.data.kramdown));
          }
        }
        if (extraParts.length > 0) {
          kramdown = `${kramdown}\n\n${extraParts.join("\n\n")}`;
        }
      }
    }

    if (kramdown.length > MAX_CONTEXT_CHARS) {
      kramdown = `${kramdown.slice(0, MAX_CONTEXT_CHARS)}\n\n...[内容过长已截断，总长 ${kramdown.length} 字符；如需完整阅读请用思源 MCP 工具按块读取]`;
    }

    return {
      blockId,
      kind: isDocument ? "document" : "block",
      title: rootTitle,
      snippet: makeSnippet(kramdown, rootTitle),
      kramdown,
      notebookId,
      notebookName,
      hpath,
      includeChildren,
    };
  }

  async getCurrentDocumentContext(): Promise<AttachedBlockContext | null> {
    const editor = getActiveEditor(false);
    const rootId = editor?.protyle?.block?.rootID;
    if (!rootId) {
      return null;
    }

    const [exportRes, infoRes, notebooks] = await Promise.all([
      fetchSyncPost("/api/export/exportMdContent", { id: rootId }),
      fetchSyncPost("/api/block/getBlockInfo", { id: rootId }),
      this.listNotebooks(true).catch(() => [] as SiYuanNotebook[]),
    ]);

    if (exportRes.code !== 0 || !exportRes.data) {
      return this.getBlockContext(rootId, true);
    }

    const info: Record<string, any> = infoRes.code === 0 && infoRes.data ? infoRes.data : {};
    const notebookId = String(info.box || "");
    const notebookName = notebooks.find((n) => n.id === notebookId)?.name || notebookId || "未知笔记本";
    const hpath = String(exportRes.data.hPath || (await this.getHPathById(rootId)));
    const title = String(info.rootTitle || hpath.split("/").filter(Boolean).pop() || "当前文档");
    let content = String(exportRes.data.content || "");

    if (content.length > MAX_CONTEXT_CHARS) {
      content = `${content.slice(0, MAX_CONTEXT_CHARS)}\n\n...[文档过长已截断，总长 ${content.length} 字符]`;
    }

    return {
      blockId: rootId,
      kind: "document",
      title,
      snippet: title,
      kramdown: content,
      notebookId,
      notebookName,
      hpath,
      includeChildren: true,
    };
  }

  getActiveDocumentInfo(): { rootId: string; currentBlockId?: string } | null {
    const editor = getActiveEditor(false);
    const rootId = editor?.protyle?.block?.rootID;
    if (!rootId) return null;
    const currentBlockId = editor?.protyle?.block?.id || rootId;
    return { rootId, currentBlockId };
  }

  /**
   * Builds a precise selection context from highlighted text inside a SiYuan Protyle editor.
   */
  async getSelectionContext(
    explicitText?: string,
    explicitBlockId?: string,
  ): Promise<AttachedBlockContext | null> {
    let selectedText = (explicitText || "").trim();
    let blockId = explicitBlockId || "";

    if (!selectedText && typeof window !== "undefined") {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
        selectedText = sel.toString().trim();
        if (!blockId) {
          const anchorEl =
            sel.anchorNode instanceof HTMLElement
              ? sel.anchorNode
              : sel.anchorNode?.parentElement;
          const nodeEl = anchorEl?.closest<HTMLElement>("[data-node-id]");
          blockId = nodeEl?.getAttribute("data-node-id") || "";
        }
      }
    }

    if (!selectedText) return null;

    if (!blockId) {
      const active = this.getActiveDocumentInfo();
      blockId = active?.currentBlockId || active?.rootId || "";
    }

    let notebookId = "";
    let notebookName = "思源选区";
    let rootTitle = "选中文本";
    let hpath = "/";

    if (blockId) {
      const [infoRes, resolvedHpath, notebooks] = await Promise.all([
        fetchSyncPost("/api/block/getBlockInfo", { id: blockId }).catch(() => ({ code: -1, data: null })),
        this.getHPathById(blockId).catch(() => "/"),
        this.listNotebooks(true).catch(() => [] as SiYuanNotebook[]),
      ]);
      const info: Record<string, any> = infoRes.code === 0 && infoRes.data ? infoRes.data : {};
      notebookId = String(info.box || "");
      notebookName = notebooks.find((n) => n.id === notebookId)?.name || notebookId || "思源笔记";
      rootTitle = String(info.rootTitle || "选中文本");
      hpath = resolvedHpath;
    }

    const clipped =
      selectedText.length > MAX_CONTEXT_CHARS
        ? `${selectedText.slice(0, MAX_CONTEXT_CHARS)}\n\n...[选中内容过长已截断]`
        : selectedText;

    return {
      blockId: blockId || `sel-${Date.now()}`,
      kind: "selection",
      title: rootTitle,
      snippet: makeSnippet(clipped, "选中文本"),
      kramdown: clipped,
      notebookId,
      notebookName,
      hpath,
      includeChildren: false,
    };
  }

  /**
   * Extracts ONLY the exact SiYuan block/doc ID(s) dropped onto the composer.
   */
  extractDroppedBlockIds(e: DragEvent): string[] {
    const dragElement = (window as any)?.siyuan?.dragElement as HTMLElement | undefined;
    return extractSiYuanDroppedBlockIds({
      dragElement,
      dataTransfer: e.dataTransfer,
    });
  }

  async createDocument(notebookId: string, hpath: string, markdown: string): Promise<string> {
    const cleanPath = hpath.startsWith("/") ? hpath : `/${hpath}`;
    const res = await fetchSyncPost("/api/filetree/createDocWithMd", {
      notebook: notebookId,
      path: cleanPath,
      markdown,
    });
    if (res.code !== 0 || !res.data) {
      throw new Error(res.msg || "创建思源文档失败");
    }
    return String(res.data);
  }

  /**
   * Validates notebook status, normalizes multi-level parent path & title, avoids silent
   * overwrite/drop on duplicate hpath by auto-suffixing `(2)`, and creates the SiYuan doc.
   */
  async createDocumentSafely(params: {
    notebookId: string;
    parentHpath: string;
    title: string;
    markdown: string;
  }): Promise<{ docId: string; finalHpath: string; renamed: boolean }> {
    const openNotebooks = await this.listNotebooks(false);
    if (!openNotebooks.some((nb) => nb.id === params.notebookId)) {
      throw new Error("目标笔记本已关闭或不存在，请先在思源中打开该笔记本。");
    }

    const parentRes = normalizeParentHpath(params.parentHpath);
    if (!parentRes.ok) {
      throw new Error(parentRes.error);
    }
    const titleRes = validateDocTitle(params.title, true);
    if (!titleRes.ok) {
      throw new Error(titleRes.error);
    }

    let finalTitle = titleRes.title;
    let finalHpath = buildFullDocHpath(parentRes.hpath, finalTitle);
    let renamed = false;

    // Prevent SiYuan's idempotent createDocWithMd from silently returning an existing doc
    // without saving the user's new Markdown content.
    const existingAtTarget = await this.getIdsByHPath(params.notebookId, finalHpath);
    if (existingAtTarget.length > 0) {
      for (let n = 2; n <= 99; n++) {
        const candidateTitle = `${titleRes.title} (${n})`;
        const candidatePath = buildFullDocHpath(parentRes.hpath, candidateTitle);
        const exists = await this.getIdsByHPath(params.notebookId, candidatePath);
        if (exists.length === 0) {
          finalTitle = candidateTitle;
          finalHpath = candidatePath;
          renamed = true;
          break;
        }
      }
      if (!renamed) {
        finalTitle = `${titleRes.title} (${Date.now().toString().slice(-4)})`;
        finalHpath = buildFullDocHpath(parentRes.hpath, finalTitle);
        renamed = true;
      }
    }

    const docId = await this.createDocument(params.notebookId, finalHpath, params.markdown);
    return { docId, finalHpath, renamed };
  }

  async appendMarkdownToActiveDoc(markdown: string): Promise<string> {
    const active = this.getActiveDocumentInfo();
    if (!active) {
      throw new Error("当前没有打开的思源文档，请先打开目标文档。");
    }
    const res = await fetchSyncPost("/api/block/appendBlock", {
      dataType: "markdown",
      data: markdown,
      parentID: active.rootId,
    });
    if (res.code !== 0) {
      throw new Error(res.msg || "追加内容到当前文档失败");
    }
    return active.rootId;
  }

  openBlock(blockId: string): void {
    openTab({
      app: this.plugin.app,
      doc: {
        id: blockId,
        zoomIn: false,
      },
    });
  }
}

function makeSnippet(kramdown: string, fallback: string): string {
  const plain = kramdown
    .replace(/\{:\s*[^}]+\}/g, " ") // strip SiYuan IAL attributes like {: id="..." updated="..."}
    .replace(/[#>*`~\[\]()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return fallback;
  return plain.length > 26 ? `${plain.slice(0, 26)}…` : plain;
}
