import { Dialog } from "siyuan";
import type { TargetDestination } from "../context/ContextManager";
import {
  buildDocHierarchy,
  type DocTreeNode,
  normalizeParentHpath,
  planDocCreation,
} from "../siyuan/docPath";
import type { SiYuanBridge, SiYuanDocItem, SiYuanNotebook } from "../siyuan/SiYuanBridge";
import { ICONS } from "./icons";
import { escapeHtml } from "./markdownRenderer";
import { showToast } from "./toast";

export interface TargetDirDialogOptions {
  title: string;
  confirmLabel: string;
  initial?: TargetDestination | null;
  requireTitle?: boolean;
  defaultDocTitle?: string;
}

/**
 * Opens a SiYuan native Dialog with multi-level directory tree browsing, live path search,
 * 1-click "locate current doc", and real-time multi-level path & title validation.
 */
export async function openTargetDirDialog(
  bridge: SiYuanBridge,
  options: TargetDirDialogOptions,
): Promise<TargetDestination | null> {
  let notebooks: SiYuanNotebook[] = [];
  try {
    notebooks = await bridge.listNotebooks(false);
  } catch (err: any) {
    showToast(err?.message || "获取笔记本列表失败", 4000, "error");
    return null;
  }

  if (notebooks.length === 0) {
    showToast("当前没有已打开的思源笔记本", 3500, "warn");
    return null;
  }

  const activeDocLoc = await bridge.getActiveDocumentLocation().catch(() => null);
  const canLocateActive = Boolean(
    activeDocLoc && notebooks.some((n) => n.id === activeDocLoc.notebookId),
  );

  const initialNotebookId =
    options.initial?.notebookId && notebooks.some((n) => n.id === options.initial?.notebookId)
      ? options.initial.notebookId
      : canLocateActive
        ? activeDocLoc!.notebookId
        : notebooks[0].id;
  const initialParentHpath = options.initial?.parentHpath || "/";
  const initialDocTitle = options.initial?.suggestedTitle || options.defaultDocTitle || "";

  return new Promise<TargetDestination | null>((resolve) => {
    let resolved = false;
    const finish = (val: TargetDestination | null) => {
      if (!resolved) {
        resolved = true;
        resolve(val);
      }
    };

    const notebookOptionsHtml = notebooks
      .map(
        (nb) =>
          `<option value="${escapeHtml(nb.id)}"${nb.id === initialNotebookId ? " selected" : ""}>${escapeHtml(nb.name)}</option>`,
      )
      .join("");

    const locateBtnHtml = canLocateActive
      ? `<button type="button" class="b3-button b3-button--outline agy-target-locate-btn">定位当前文档</button>`
      : "";

    const dialog = new Dialog({
      title: options.title,
      width: "500px",
      content: `
        <div class="agy-dialog-body">
          <div class="agy-field">
            <span class="agy-field-label">目标笔记本</span>
            <div class="agy-target-nb-row">
              <select class="b3-select agy-target-nb">${notebookOptionsHtml}</select>
              ${locateBtnHtml}
            </div>
          </div>

          <div class="agy-field">
            <span class="agy-field-label">选择目录</span>
            <input type="text" class="b3-text-field agy-target-search" placeholder="筛选目录…" />
            <div class="agy-dir-tree"></div>
          </div>

          <label class="agy-field">
            <span class="agy-field-label">目录路径</span>
            <input type="text" class="b3-text-field agy-target-hpath" value="${escapeHtml(initialParentHpath)}" placeholder="/例如/数学/实分析" />
          </label>

          <label class="agy-field">
            <span class="agy-field-label">${options.requireTitle ? "文档标题" : "文档标题（可选）"}</span>
            <input type="text" class="b3-text-field agy-target-title" value="${escapeHtml(initialDocTitle)}" placeholder="例如：会议纪要总结" />
          </label>

          <div class="agy-path-preview"></div>

          <div class="agy-dialog-actions">
            <button type="button" class="agy-art-btn agy-btn-cancel">取消</button>
            <button type="button" class="agy-art-btn agy-art-btn-primary agy-btn-ok">${escapeHtml(options.confirmLabel)}</button>
          </div>
        </div>
      `,
      destroyCallback: () => finish(null),
    });

    const nbSelect = dialog.element.querySelector<HTMLSelectElement>(".agy-target-nb")!;
    const locateBtn = dialog.element.querySelector<HTMLButtonElement>(".agy-target-locate-btn");
    const searchInput = dialog.element.querySelector<HTMLInputElement>(".agy-target-search")!;
    const treeEl = dialog.element.querySelector<HTMLElement>(".agy-dir-tree")!;
    const hpathInput = dialog.element.querySelector<HTMLInputElement>(".agy-target-hpath")!;
    const titleInput = dialog.element.querySelector<HTMLInputElement>(".agy-target-title")!;
    const previewEl = dialog.element.querySelector<HTMLElement>(".agy-path-preview")!;
    const cancelBtn = dialog.element.querySelector<HTMLButtonElement>(".agy-btn-cancel")!;
    const okBtn = dialog.element.querySelector<HTMLButtonElement>(".agy-btn-ok")!;

    let currentDocs: SiYuanDocItem[] = [];
    let currentTree: DocTreeNode[] = [];
    const expandedIds = new Set<string>();
    let loadSeq = 0;

    const getSelectedNotebookName = () =>
      notebooks.find((n) => n.id === nbSelect.value)?.name || nbSelect.value;

    const expandAncestorsForHpath = (targetHpath: string) => {
      const norm = normalizeParentHpath(targetHpath);
      if (!norm.ok || norm.segments.length === 0) return;
      const byHpath = new Map<string, DocTreeNode>();
      const byId = new Map<string, DocTreeNode>();
      const indexNodes = (nodes: DocTreeNode[]) => {
        for (const n of nodes) {
          byId.set(n.id, n);
          if (!byHpath.has(n.hpath)) byHpath.set(n.hpath, n);
          indexNodes(n.children);
        }
      };
      indexNodes(currentTree);

      // Walk prefixes from deepest to root to expand ancestor chain
      for (let i = norm.segments.length; i >= 1; i--) {
        const prefix = `/${norm.segments.slice(0, i).join("/")}`;
        let node = byHpath.get(prefix);
        while (node?.parentId) {
          expandedIds.add(node.parentId);
          node = byId.get(node.parentId);
        }
      }
    };

    const updatePreview = () => {
      const plan = planDocCreation({
        parentHpathRaw: hpathInput.value,
        titleRaw: titleInput.value,
        requireTitle: Boolean(options.requireTitle),
        existingDocs: currentDocs,
      });

      const nbName = getSelectedNotebookName();
      okBtn.disabled = !plan.valid;

      if (!plan.valid) {
        previewEl.className = "agy-path-preview agy-path-preview-error";
        previewEl.innerHTML = `<div class="agy-path-preview-note">${escapeHtml(plan.error || "路径不合法")}</div>`;
        return plan;
      }

      const displaySegments =
        plan.fullHpath === "/"
          ? [nbName, "（根目录）"]
          : [nbName, ...plan.fullHpath.split("/").filter(Boolean)];
      const pathLine = `<div class="agy-path-preview-main">目标位置：${escapeHtml(displaySegments.join(" / "))}</div>`;

      const notes: string[] = [];
      let tone = "agy-path-preview-ok";

      if (plan.parentStatus === "auto_create" && plan.missingSegments.length > 0) {
        const baseLabel = plan.existingPrefix === "/" ? "根目录" : `「${plan.existingPrefix}」`;
        notes.push(
          `目录 ${baseLabel} 下将自动按层级新建 ${plan.missingSegments.length} 级父目录：${plan.missingSegments.join(" / ")}`,
        );
      } else if (plan.parentStatus === "ambiguous") {
        tone = "agy-path-preview-warn";
        notes.push(
          `注意：当前笔记本存在 ${plan.ambiguousCount} 个同名路径「${plan.normalizedParentHpath}」，建议核对或改名以避免歧义。`,
        );
      }

      if (plan.hasSameNameDoc) {
        tone = "agy-path-preview-warn";
        notes.push(
          `该目录下已存在同名文档，保存时将自动命名为「${plan.normalizedTitle} (2)」以避免覆盖冲突。`,
        );
      }

      previewEl.className = `agy-path-preview ${tone}`;
      previewEl.innerHTML =
        pathLine +
        notes.map((n) => `<div class="agy-path-preview-note">${escapeHtml(n)}</div>`).join("");
      return plan;
    };

    const renderTree = () => {
      const normParent = normalizeParentHpath(hpathInput.value);
      const selectedHpath = normParent.ok ? normParent.hpath : "";
      const q = searchInput.value.trim().toLowerCase();

      const rows: string[] = [];

      if (!q) {
        const rootActive = selectedHpath === "/" ? " agy-dir-row-active" : "";
        rows.push(`
          <div class="agy-dir-row${rootActive}" data-dir-hpath="/" style="padding-left:8px;">
            <span class="agy-dir-toggle-spacer"></span>
            <span class="agy-dir-name">/（笔记本根目录）</span>
          </div>
        `);

        const renderNodes = (nodes: DocTreeNode[]) => {
          for (const node of nodes) {
            const hasChildren = node.children.length > 0;
            const isExpanded = expandedIds.has(node.id);
            const isActive = selectedHpath === node.hpath ? " agy-dir-row-active" : "";
            const indent = 8 + node.depth * 16;
            const toggleHtml = hasChildren
              ? `<button type="button" class="agy-dir-toggle${isExpanded ? " agy-dir-toggle-open" : ""}" data-toggle-id="${escapeHtml(node.id)}">${ICONS.chevron}</button>`
              : `<span class="agy-dir-toggle-spacer"></span>`;
            const countHtml =
              hasChildren && !isExpanded
                ? `<span class="agy-dir-count">${node.children.length}</span>`
                : "";
            rows.push(`
              <div class="agy-dir-row${isActive}" data-dir-hpath="${escapeHtml(node.hpath)}" style="padding-left:${indent}px;">
                ${toggleHtml}
                <span class="agy-dir-name">${escapeHtml(node.name)}</span>
                ${countHtml}
              </div>
            `);
            if (hasChildren && isExpanded) {
              renderNodes(node.children);
            }
          }
        };
        renderNodes(currentTree);
      } else {
        const matches = currentDocs
          .filter(
            (d) => d.hpath.toLowerCase().includes(q) || d.name.toLowerCase().includes(q),
          )
          .slice(0, 100);
        if (matches.length === 0) {
          rows.push(`<div class="agy-dir-empty">未找到包含「${escapeHtml(searchInput.value.trim())}」的已有目录；你可直接在下方手动输入新路径</div>`);
        } else {
          for (const d of matches) {
            const isActive = selectedHpath === d.hpath ? " agy-dir-row-active" : "";
            rows.push(`
              <div class="agy-dir-row${isActive}" data-dir-hpath="${escapeHtml(d.hpath)}" style="padding-left:10px;">
                <span class="agy-dir-name agy-dir-path-full">${escapeHtml(d.hpath)}</span>
              </div>
            `);
          }
        }
      }

      treeEl.innerHTML = rows.join("");
    };

    const loadNotebookDocs = async (notebookId: string) => {
      const seq = ++loadSeq;
      treeEl.innerHTML = `<div class="agy-dir-empty">正在加载多级目录…</div>`;
      const docs = await bridge.listAllDocsInNotebook(notebookId).catch(() => []);
      if (seq !== loadSeq || resolved) return;
      currentDocs = docs;
      currentTree = buildDocHierarchy(docs);
      expandedIds.clear();
      expandAncestorsForHpath(hpathInput.value);
      renderTree();
      updatePreview();
    };

    void loadNotebookDocs(initialNotebookId);

    nbSelect.addEventListener("change", () => {
      hpathInput.value = "/";
      searchInput.value = "";
      void loadNotebookDocs(nbSelect.value);
    });

    locateBtn?.addEventListener("click", () => {
      if (!activeDocLoc) return;
      const nbChanged = nbSelect.value !== activeDocLoc.notebookId;
      nbSelect.value = activeDocLoc.notebookId;
      hpathInput.value = activeDocLoc.hpath || "/";
      searchInput.value = "";
      if (nbChanged) {
        void loadNotebookDocs(activeDocLoc.notebookId);
      } else {
        expandAncestorsForHpath(hpathInput.value);
        renderTree();
        updatePreview();
      }
    });

    searchInput.addEventListener("input", () => {
      renderTree();
    });

    treeEl.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      const toggleBtn = target.closest<HTMLButtonElement>("[data-toggle-id]");
      if (toggleBtn && toggleBtn.dataset.toggleId) {
        e.stopPropagation();
        const id = toggleBtn.dataset.toggleId;
        if (expandedIds.has(id)) {
          expandedIds.delete(id);
        } else {
          expandedIds.add(id);
        }
        renderTree();
        return;
      }

      const row = target.closest<HTMLElement>("[data-dir-hpath]");
      if (!row || !row.dataset.dirHpath) return;
      hpathInput.value = row.dataset.dirHpath;
      renderTree();
      updatePreview();
    });

    hpathInput.addEventListener("input", () => {
      expandAncestorsForHpath(hpathInput.value);
      renderTree();
      updatePreview();
    });

    titleInput.addEventListener("input", () => {
      updatePreview();
    });

    cancelBtn.addEventListener("click", () => {
      finish(null);
      dialog.destroy();
    });

    const submit = () => {
      const plan = updatePreview();
      if (!plan.valid) {
        showToast(plan.error || "请检查目录路径与文档标题", 3000, "warn");
        if (plan.error?.includes("标题")) {
          titleInput.focus();
        } else {
          hpathInput.focus();
        }
        return;
      }

      const nbId = nbSelect.value;
      const nbName = getSelectedNotebookName();
      finish({
        notebookId: nbId,
        notebookName: nbName,
        parentHpath: plan.normalizedParentHpath,
        suggestedTitle: plan.normalizedTitle || undefined,
      });
      dialog.destroy();
    };

    okBtn.addEventListener("click", submit);

    const onInputKeydown = (e: KeyboardEvent) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        submit();
      }
    };
    hpathInput.addEventListener("keydown", onInputKeydown);
    titleInput.addEventListener("keydown", onInputKeydown);
  });
}
