import { Dialog } from "siyuan";
import type { ArtifactRecord } from "../acp/artifactService";
export { formatArtifactReviewPrompt } from "../acp/artifactService";
import { ICONS } from "./icons";
import { ensureSiYuanKatexLoaded } from "./katexLoader";
import { escapeHtml, renderMarkdownWithMeta } from "./markdownRenderer";
import { MediaLightbox } from "./MediaLightbox";
import {
  type DiagramKind,
  getDiagramDisplayLabel,
  hydrateAllDiagrams,
  hydrateCodeHighlighting,
  hydrateLocalImagePreviews,
} from "./richMediaLoader";

export interface ArtifactDialogOptions {
  artifacts: ArtifactRecord[];
  initialFileName?: string;
  canProceed?: boolean;
  onOpenBlock?: (blockId: string) => void;
  onSaveAsDoc?: (artifact: ArtifactRecord) => void | Promise<void>;
  /** Called when user clicks "批准并执行" (switches out of Plan mode and executes). */
  onProceed?: (artifact: ArtifactRecord, feedback?: string) => void | Promise<void>;
  /** Called when user clicks "提交反馈" (stages feedback into chat composer without sending). */
  onSubmitFeedback?: (artifact: ArtifactRecord, feedback: string) => void | Promise<void>;
}

/**
 * Opens a native SiYuan modal to inspect and review Antigravity Artifacts (such as `implementation_plan.md`)
 * with full Markdown / KaTeX / Diagram rendering, interactive zoom lightbox, text-selection inline quoting,
 * and a VS Code Antigravity-style feedback & Proceed bar.
 */
export function openArtifactDialog(options: ArtifactDialogOptions): void {
  const { artifacts } = options;
  if (!artifacts || artifacts.length === 0) return;

  let activeIdx = 0;
  if (options.initialFileName) {
    const found = artifacts.findIndex(
      (a) => a.fileName.toLowerCase() === options.initialFileName!.toLowerCase(),
    );
    if (found >= 0) activeIdx = found;
  }

  const tabsHtml =
    artifacts.length > 1
      ? `<div class="agy-art-tabs">${artifacts
          .map(
            (a, i) =>
              `<button type="button" class="agy-art-tab${i === activeIdx ? " agy-art-tab-active" : ""}" data-art-idx="${i}">${escapeHtml(a.title)} <span class="agy-art-tab-file">${escapeHtml(a.fileName)}</span></button>`,
          )
          .join("")}</div>`
      : "";

  const dialog = new Dialog({
    title: `${artifacts[activeIdx].title} · ${artifacts[activeIdx].fileName}`,
    content: `
      <div class="agy-art-dialog">
        ${tabsHtml}
        <div class="agy-art-scroll">
          <div class="agy-art-body agy-markdown"></div>
          <button type="button" class="agy-art-quote-pill agy-hidden" data-art-action="quote-selection">
            ${ICONS.edit}<span>引用批注</span>
          </button>
        </div>
        <div class="agy-art-review-box agy-hidden">
          <textarea class="agy-art-feedback-input" rows="2" placeholder="输入反馈或回答（划选正文可引用，Ctrl+Enter 暂存）…"></textarea>
        </div>
        <div class="agy-art-footer">
          <div class="agy-art-footer-left">
            <button type="button" class="agy-art-btn" data-art-action="copy">复制全文</button>
            <button type="button" class="agy-art-btn" data-art-action="save-doc">存为思源文档</button>
          </div>
          <div class="agy-art-footer-right">
            <button type="button" class="agy-art-btn" data-art-action="close">关闭</button>
            <button type="button" class="agy-art-btn agy-art-revise-btn agy-hidden" data-art-action="revise">提交反馈</button>
            <button type="button" class="agy-art-btn agy-art-btn-primary agy-art-proceed-btn agy-hidden" data-art-action="proceed">批准并执行</button>
          </div>
        </div>
        <div class="agy-lightbox agy-hidden"></div>
      </div>
    `,
    width: "min(860px, 92vw)",
    height: "min(84vh, 780px)",
    destroyCallback: () => {
      lightbox.close();
    },
  });

  const root = dialog.element;
  const scrollEl = root.querySelector<HTMLElement>(".agy-art-scroll")!;
  const bodyEl = root.querySelector<HTMLElement>(".agy-art-body")!;
  const quotePillEl = root.querySelector<HTMLButtonElement>(".agy-art-quote-pill")!;
  const reviewBoxEl = root.querySelector<HTMLElement>(".agy-art-review-box")!;
  const feedbackInput = root.querySelector<HTMLTextAreaElement>(".agy-art-feedback-input")!;
  const reviseBtn = root.querySelector<HTMLButtonElement>(".agy-art-revise-btn")!;
  const proceedBtn = root.querySelector<HTMLButtonElement>(".agy-art-proceed-btn")!;
  const titleEl = root.querySelector<HTMLElement>(".b3-dialog__header");
  const lightboxEl = root.querySelector<HTMLElement>(".agy-lightbox")!;
  const lightbox = new MediaLightbox(lightboxEl);

  let pendingSelectedQuote = "";

  const syncReviewButtons = () => {
    const art = artifacts[activeIdx];
    const showProceed = Boolean(options.canProceed && art && art.requestFeedback && options.onProceed);
    const showReviewBox = Boolean(art && (options.onSubmitFeedback || showProceed));
    const hasText = feedbackInput.value.trim().length > 0;

    reviewBoxEl.classList.toggle("agy-hidden", !showReviewBox);
    reviseBtn.classList.toggle("agy-hidden", !(showReviewBox && hasText && options.onSubmitFeedback));
    proceedBtn.classList.toggle("agy-hidden", !showProceed);
  };

  const autoResizeFeedback = () => {
    feedbackInput.style.height = "auto";
    const sh = feedbackInput.scrollHeight;
    feedbackInput.style.height = `${Math.min(Math.max(sh, 44), 140)}px`;
    feedbackInput.style.overflowY = sh > 140 ? "auto" : "hidden";
  };

  const hideQuotePill = () => {
    pendingSelectedQuote = "";
    quotePillEl.classList.add("agy-hidden");
  };

  const renderActive = () => {
    const art = artifacts[activeIdx];
    if (!art) return;
    hideQuotePill();

    if (titleEl) {
      titleEl.textContent = `${art.title} · ${art.fileName}`;
    }

    root.querySelectorAll<HTMLButtonElement>(".agy-art-tab").forEach((tab) => {
      tab.classList.toggle("agy-art-tab-active", Number(tab.dataset.artIdx) === activeIdx);
    });

    const rendered = renderMarkdownWithMeta(art.content);
    bodyEl.innerHTML = rendered.html;
    if (rendered.hasMath && !rendered.usedKatex) {
      void ensureSiYuanKatexLoaded().then((katex) => {
        if (katex && bodyEl.isConnected) {
          bodyEl.innerHTML = renderMarkdownWithMeta(art.content, { katex }).html;
          hydrateLocalImagePreviews(bodyEl);
          void hydrateCodeHighlighting(bodyEl);
          void hydrateAllDiagrams(bodyEl);
        }
      });
    }
    hydrateLocalImagePreviews(bodyEl);
    void hydrateCodeHighlighting(bodyEl);
    void hydrateAllDiagrams(bodyEl);
    syncReviewButtons();
  };

  renderActive();

  // Floating "引用批注" pill when user selects prose inside the plan (VS Code Artifact review feel)
  bodyEl.addEventListener("mouseup", () => {
    if (reviewBoxEl.classList.contains("agy-hidden")) {
      hideQuotePill();
      return;
    }
    const sel = window.getSelection();
    const text = sel?.toString().replace(/\s+/g, " ").trim() || "";
    if (!text || text.length < 2 || !sel || sel.rangeCount === 0) {
      hideQuotePill();
      return;
    }
    const range = sel.getRangeAt(0);
    if (!bodyEl.contains(range.commonAncestorContainer)) {
      hideQuotePill();
      return;
    }
    const rect = range.getBoundingClientRect();
    const scrollRect = scrollEl.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      hideQuotePill();
      return;
    }
    pendingSelectedQuote = text.slice(0, 140);
    const top = Math.max(6, rect.top - scrollRect.top + scrollEl.scrollTop - 34);
    const left = Math.max(
      8,
      Math.min(scrollEl.clientWidth - 110, rect.left - scrollRect.left + rect.width / 2 - 44),
    );
    quotePillEl.style.top = `${Math.round(top)}px`;
    quotePillEl.style.left = `${Math.round(left)}px`;
    quotePillEl.classList.remove("agy-hidden");
  });

  scrollEl.addEventListener("scroll", () => {
    if (!quotePillEl.classList.contains("agy-hidden")) {
      hideQuotePill();
    }
  });

  feedbackInput.addEventListener("input", () => {
    autoResizeFeedback();
    syncReviewButtons();
  });

  feedbackInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) {
      e.preventDefault();
      const art = artifacts[activeIdx];
      if (!art) return;
      const text = feedbackInput.value.trim();
      if (text && options.onSubmitFeedback) {
        dialog.destroy();
        void options.onSubmitFeedback(art, text);
      }
    }
  });

  const openDiagramZoom = (wrap: HTMLElement) => {
    const box = wrap.querySelector<HTMLElement>(".agy-diagram-box");
    if (!box) return;
    const kind = (wrap.dataset.diagramKind || "mermaid") as DiagramKind;
    const label = getDiagramDisplayLabel(kind);
    const svgEl = box.querySelector<SVGSVGElement>("svg");
    if (svgEl) {
      lightbox.open({
        kind: "svg",
        svgEl,
        caption: `${label} · 滚轮缩放 · 拖拽平移 · 双击切换 200%`,
        fileBaseName: kind,
      });
      return;
    }
    const imgEl = box.querySelector<HTMLImageElement>("img");
    if (imgEl && imgEl.src) {
      lightbox.open({
        kind: "image",
        src: imgEl.src,
        caption: `${label} · 滚轮缩放 · 拖拽平移 · 双击切换 200%`,
      });
    }
  };

  root.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;

    const tab = target.closest<HTMLButtonElement>(".agy-art-tab");
    if (tab && tab.dataset.artIdx !== undefined) {
      activeIdx = Number(tab.dataset.artIdx);
      renderActive();
      return;
    }

    const blockLink = target.closest<HTMLElement>(".agy-siyuan-link");
    if (blockLink && blockLink.dataset.blockId) {
      e.preventDefault();
      options.onOpenBlock?.(blockLink.dataset.blockId);
      return;
    }

    const diagramToggle = target.closest<HTMLButtonElement>(".agy-diagram-toggle");
    if (diagramToggle) {
      const wrap = diagramToggle.closest<HTMLElement>(".agy-diagram-wrap");
      if (wrap) {
        const box = wrap.querySelector<HTMLElement>(".agy-diagram-box");
        const srcPre = wrap.querySelector<HTMLElement>(".agy-diagram-source");
        if (box && srcPre) {
          const showingSource = !srcPre.classList.contains("agy-hidden");
          srcPre.classList.toggle("agy-hidden", showingSource);
          box.classList.toggle("agy-hidden", !showingSource);
          diagramToggle.textContent = showingSource ? "源码" : "图表";
        }
      }
      return;
    }

    const diagramZoomBtn = target.closest<HTMLButtonElement>(".agy-diagram-zoom");
    if (diagramZoomBtn) {
      const wrap = diagramZoomBtn.closest<HTMLElement>(".agy-diagram-wrap");
      if (wrap) openDiagramZoom(wrap);
      return;
    }

    const diagramBox = target.closest<HTMLElement>(".agy-diagram-box.agy-diagram-ready");
    if (diagramBox) {
      const selText = window.getSelection()?.toString() || "";
      if (!selText.trim()) {
        const wrap = diagramBox.closest<HTMLElement>(".agy-diagram-wrap");
        if (wrap) {
          openDiagramZoom(wrap);
          return;
        }
      }
    }

    const zoomImg = target.closest<HTMLElement>("[data-zoom-src]");
    if (zoomImg && zoomImg.dataset.zoomSrc) {
      lightbox.open({
        kind: "image",
        src: zoomImg.dataset.zoomSrc,
        caption: zoomImg.dataset.zoomCaption || "",
      });
      return;
    }

    const codeCopy = target.closest<HTMLButtonElement>(".agy-code-copy");
    if (codeCopy && codeCopy.dataset.code) {
      void navigator.clipboard.writeText(decodeURIComponent(codeCopy.dataset.code)).then(() => {
        codeCopy.textContent = "已复制";
        setTimeout(() => {
          if (codeCopy.isConnected) codeCopy.textContent = "复制";
        }, 1500);
      });
      return;
    }

    const actionBtn = target.closest<HTMLButtonElement>("[data-art-action]");
    if (!actionBtn) return;
    const action = actionBtn.dataset.artAction;
    const art = artifacts[activeIdx];
    if (!art) return;

    if (action === "quote-selection") {
      const quoted = pendingSelectedQuote;
      hideQuotePill();
      window.getSelection()?.removeAllRanges();
      if (quoted) {
        const prefix = feedbackInput.value.trim() ? `${feedbackInput.value.trimEnd()}\n` : "";
        feedbackInput.value = `${prefix}关于「${quoted}」：`;
        autoResizeFeedback();
        syncReviewButtons();
        feedbackInput.focus();
        feedbackInput.setSelectionRange(feedbackInput.value.length, feedbackInput.value.length);
      }
      return;
    }

    if (action === "close") {
      dialog.destroy();
    } else if (action === "copy") {
      void navigator.clipboard.writeText(art.content).then(() => {
        actionBtn.innerHTML = `${ICONS.check} 已复制`;
        setTimeout(() => {
          if (actionBtn.isConnected) actionBtn.textContent = "复制全文";
        }, 1500);
      });
    } else if (action === "save-doc") {
      dialog.destroy();
      void options.onSaveAsDoc?.(art);
    } else if (action === "revise") {
      const text = feedbackInput.value.trim();
      if (!text) return;
      dialog.destroy();
      void options.onSubmitFeedback?.(art, text);
    } else if (action === "proceed") {
      const text = feedbackInput.value.trim();
      dialog.destroy();
      void options.onProceed?.(art, text || undefined);
    }
  });
}
