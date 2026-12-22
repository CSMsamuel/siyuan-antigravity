import { showMessage } from "siyuan";
import { ICONS } from "./icons";
import { escapeHtml } from "./markdownRenderer";

export type PluginToastKind = "info" | "warn" | "error";

/**
 * Displays a clean SiYuan snackbar notification without triggering SiYuan's kernel-crash
 * `"error"` template (which appends `v3.x.x` and can misalign `.b3-snackbar__error` icons in themes).
 */
export function showToast(
  message: string,
  timeout = 3000,
  kind: PluginToastKind = "info",
): void {
  const safe = escapeHtml(String(message || "").trim());
  if (!safe) return;

  if (kind === "warn") {
    showMessage(
      `<span class="agy-toast agy-toast-warn"><span class="agy-toast-icon">${ICONS.alertTriangle}</span><span class="agy-toast-text">${safe}</span></span>`,
      timeout,
      "info",
    );
    return;
  }

  if (kind === "error") {
    showMessage(
      `<span class="agy-toast agy-toast-error"><span class="agy-toast-icon">${ICONS.alertCircle}</span><span class="agy-toast-text">${safe}</span></span>`,
      timeout,
      "info",
    );
    return;
  }

  showMessage(safe, timeout, "info");
}
