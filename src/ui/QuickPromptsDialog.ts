import { Dialog } from "siyuan";
import type { SettingsManager } from "../settings/SettingsManager";
import { ICONS } from "./icons";
import { escapeHtml } from "./markdownRenderer";
import {
  addCustomQuickPrompt,
  deleteCustomQuickPrompt,
  MAX_CUSTOM_QUICK_PROMPTS,
  QUICK_PROMPTS,
  updateCustomQuickPrompt,
} from "./quickPrompts";
import { showToast } from "./toast";

/**
 * Minimalist quick-prompts manager dialog:
 * - Clean flat list by default (custom rows reveal edit/delete icons on hover; built-in rows have none)
 * - Focused editor view on "+ 新建指令" or "编辑" so forms and lists never crowd each other
 */
export function openQuickPromptsDialog(settingsManager: SettingsManager): void {
  let mode: "list" | "edit" = "list";
  let editingId: string | null = null;
  let draftTitle = "";
  let draftPrompt = "";

  const dialog = new Dialog({
    title: "快捷指令",
    width: "480px",
    content: `<div class="agy-dialog-body agy-qp-dialog"></div>`,
  });

  const bodyEl = dialog.element.querySelector<HTMLElement>(".agy-qp-dialog")!;

  const render = (): void => {
    if (mode === "edit") {
      bodyEl.innerHTML = `
        <div class="agy-qp-editor">
          <input
            type="text"
            class="agy-qp-input agy-qp-title-input"
            maxlength="60"
            value="${escapeHtml(draftTitle)}"
            placeholder="指令名称"
          />
          <textarea
            class="agy-qp-textarea agy-qp-prompt-input"
            rows="4"
            placeholder="提示词内容"
          >${escapeHtml(draftPrompt)}</textarea>
          <div class="agy-qp-footer">
            <button type="button" class="agy-art-btn" data-qp-action="cancel-edit">取消</button>
            <button type="button" class="agy-art-btn agy-art-btn-primary" data-qp-action="save-edit">保存</button>
          </div>
        </div>
      `;
      const titleInput = bodyEl.querySelector<HTMLInputElement>(".agy-qp-title-input");
      requestAnimationFrame(() => titleInput?.focus());
      return;
    }

    const customs = settingsManager.get().customQuickPrompts;
    const customRowsHtml = customs
      .map(
        (c) => `
        <div class="agy-qp-row agy-qp-row-custom" data-qp-id="${escapeHtml(c.id)}">
          <span class="agy-qp-icon">${ICONS.edit}</span>
          <div class="agy-qp-row-body">
            <div class="agy-qp-row-title">${escapeHtml(c.title)}</div>
            <div class="agy-qp-row-preview">${escapeHtml(c.prompt)}</div>
          </div>
          <div class="agy-qp-row-ops">
            <button type="button" class="agy-sess-op-btn" data-qp-action="edit" data-qp-id="${escapeHtml(c.id)}" aria-label="编辑">${ICONS.edit}</button>
            <button type="button" class="agy-sess-op-btn agy-sess-op-del" data-qp-action="delete" data-qp-id="${escapeHtml(c.id)}" aria-label="删除">${ICONS.trash}</button>
          </div>
        </div>
      `,
      )
      .join("");

    const sepHtml = customs.length > 0 ? `<div class="agy-qp-sep"></div>` : "";

    const builtinRowsHtml = QUICK_PROMPTS.map(
      (p) => `
        <div class="agy-qp-row agy-qp-row-builtin">
          <span class="agy-qp-icon">${ICONS.bolt}</span>
          <div class="agy-qp-row-body">
            <div class="agy-qp-row-title">${escapeHtml(p.title)}</div>
            <div class="agy-qp-row-preview">${escapeHtml(p.prompt)}</div>
          </div>
        </div>
      `,
    ).join("");

    bodyEl.innerHTML = `
      <div class="agy-qp-list">
        ${customRowsHtml}
        ${sepHtml}
        ${builtinRowsHtml}
      </div>
      <div class="agy-qp-footer">
        <button type="button" class="agy-art-btn" data-qp-action="close">关闭</button>
        <button type="button" class="agy-art-btn agy-art-btn-primary" data-qp-action="new">${ICONS.plus}<span>新建指令</span></button>
      </div>
    `;
  };

  render();

  bodyEl.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-qp-action]");
    if (!btn) return;
    const action = btn.dataset.qpAction;

    if (action === "close") {
      dialog.destroy();
      return;
    }

    if (action === "new") {
      if (settingsManager.get().customQuickPrompts.length >= MAX_CUSTOM_QUICK_PROMPTS) {
        showToast(`最多添加 ${MAX_CUSTOM_QUICK_PROMPTS} 条自定义指令`, 2500, "warn");
        return;
      }
      mode = "edit";
      editingId = null;
      draftTitle = "";
      draftPrompt = "";
      render();
      return;
    }

    if (action === "edit") {
      const id = btn.dataset.qpId;
      const target = settingsManager.get().customQuickPrompts.find((c) => c.id === id);
      if (!target) return;
      mode = "edit";
      editingId = target.id;
      draftTitle = target.title;
      draftPrompt = target.prompt;
      render();
      return;
    }

    if (action === "delete") {
      const id = btn.dataset.qpId;
      if (!id) return;
      const next = deleteCustomQuickPrompt(settingsManager.get().customQuickPrompts, id);
      void settingsManager.update({ customQuickPrompts: next }).then(() => render());
      return;
    }

    if (action === "cancel-edit") {
      mode = "list";
      editingId = null;
      render();
      return;
    }

    if (action === "save-edit") {
      const titleInput = bodyEl.querySelector<HTMLInputElement>(".agy-qp-title-input");
      const promptInput = bodyEl.querySelector<HTMLTextAreaElement>(".agy-qp-prompt-input");
      const title = titleInput?.value.trim() || "";
      const prompt = promptInput?.value.trim() || "";
      if (!title) {
        showToast("请输入指令名称", 2200, "warn");
        titleInput?.focus();
        return;
      }
      if (!prompt) {
        showToast("请输入提示词内容", 2200, "warn");
        promptInput?.focus();
        return;
      }
      const current = settingsManager.get().customQuickPrompts;
      const next = editingId
        ? updateCustomQuickPrompt(current, editingId, { title, prompt })
        : addCustomQuickPrompt(current, { title, prompt });
      void settingsManager.update({ customQuickPrompts: next }).then(() => {
        mode = "list";
        editingId = null;
        render();
      });
    }
  });

  bodyEl.addEventListener("keydown", (e) => {
    if (mode !== "edit") return;
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) {
      e.preventDefault();
      bodyEl.querySelector<HTMLButtonElement>('[data-qp-action="save-edit"]')?.click();
    }
  });
}
