import { Dialog } from "siyuan";
import { escapeHtml } from "./markdownRenderer";

export interface ConfirmDialogOptions {
  title: string;
  /** Safe HTML message content */
  contentHtml: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Use danger styling (solid error red) for high-risk or destructive confirmations */
  danger?: boolean;
  onConfirm: () => void;
  onCancel?: () => void;
}

/**
 * Unified theme-aware confirmation dialog built on SiYuan's `Dialog`.
 * Avoids SiYuan's built-in `confirm()` button classes (`.b3-button--cancel` / `.b3-button--text`),
 * which many third-party SiYuan themes render with washed-out low-contrast fills, and avoids
 * the off-center `?` header layout.
 */
export function openConfirmDialog(options: ConfirmDialogOptions): void {
  const confirmLabel = options.confirmLabel || "确认";
  const cancelLabel = options.cancelLabel || "取消";
  const confirmCls = options.danger
    ? "agy-art-btn agy-art-btn-danger"
    : "agy-art-btn agy-art-btn-primary";

  let settled = false;

  const dialog = new Dialog({
    title: options.title,
    width: "420px",
    content: `
      <div class="agy-dialog-body agy-confirm-dialog">
        <div class="agy-confirm-body">${options.contentHtml}</div>
        <div class="agy-confirm-footer">
          <button type="button" class="agy-art-btn agy-confirm-cancel">${escapeHtml(cancelLabel)}</button>
          <button type="button" class="${confirmCls} agy-confirm-ok">${escapeHtml(confirmLabel)}</button>
        </div>
      </div>
    `,
    destroyCallback: () => {
      if (!settled) {
        settled = true;
        options.onCancel?.();
      }
    },
  });

  const cancelBtn = dialog.element.querySelector<HTMLButtonElement>(".agy-confirm-cancel");
  const okBtn = dialog.element.querySelector<HTMLButtonElement>(".agy-confirm-ok");

  cancelBtn?.addEventListener("click", () => {
    if (settled) return;
    settled = true;
    dialog.destroy();
    options.onCancel?.();
  });

  okBtn?.addEventListener("click", () => {
    if (settled) return;
    settled = true;
    dialog.destroy();
    options.onConfirm();
  });

  // Focus Cancel by default on danger dialogs to prevent accidental Enter confirmation,
  // and focus Confirm on routine dialogs for quick keyboard confirmation.
  requestAnimationFrame(() => {
    if (options.danger) {
      cancelBtn?.focus();
    } else {
      okBtn?.focus();
    }
  });
}
