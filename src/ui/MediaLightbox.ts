import { ICONS } from "./icons";
import { escapeHtml } from "./markdownRenderer";

export type LightboxPayload =
  | {
      kind: "image";
      src: string;
      caption?: string;
    }
  | {
      kind: "svg";
      svgEl: SVGSVGElement;
      caption?: string;
      fileBaseName?: string;
    };

const MIN_SCALE = 0.25;
const MAX_SCALE = 6.0;
const ZOOM_STEP = 1.25;

/**
 * Interactive zoom-and-pan lightbox viewer supporting both raster images and vector SVG diagrams
 * (Mermaid, Graphviz, ECharts, Flowchart, ABC, PlantUML, SVG).
 * Supports mouse-wheel zoom, drag-to-pan, double-click zoom toggle, keyboard shortcuts, and PNG/SVG export.
 */
export class MediaLightbox {
  private scale = 1;
  private tx = 0;
  private ty = 0;
  private isDragging = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragOriginTx = 0;
  private dragOriginTy = 0;
  private currentPayload: LightboxPayload | null = null;
  private currentSvgMarkup = "";

  private stageEl: HTMLElement | null = null;
  private canvasEl: HTMLElement | null = null;
  private pctEl: HTMLElement | null = null;

  private boundWheel: ((e: WheelEvent) => void) | null = null;
  private boundPointerMove: ((e: PointerEvent) => void) | null = null;
  private boundPointerUp: (() => void) | null = null;
  private boundKeydown: ((e: KeyboardEvent) => void) | null = null;
  private originalParent: Node | null = null;
  private originalNextSibling: Node | null = null;

  constructor(private readonly hostEl: HTMLElement) {}

  isOpen(): boolean {
    return this.currentPayload !== null && !this.hostEl.classList.contains("agy-hidden");
  }

  open(payload: LightboxPayload): void {
    this.close();
    this.currentPayload = payload;
    this.scale = 1;
    this.tx = 0;
    this.ty = 0;

    const caption = payload.caption?.trim() || "";
    const isSvg = payload.kind === "svg";

    this.hostEl.innerHTML = `
      <div class="agy-lb-viewport">
        <div class="agy-lb-stage">
          <div class="agy-lb-canvas"></div>
        </div>
        <div class="agy-lb-topbar">
          <span class="agy-lb-title">${escapeHtml(caption || (isSvg ? "图表预览" : "图片预览"))}</span>
          <button type="button" class="agy-lb-close" data-lb-action="close" data-tip="关闭 (Esc)">${ICONS.close}</button>
        </div>
        <div class="agy-lb-toolbar">
          <button type="button" class="agy-lb-btn" data-lb-action="zoom-out" data-tip="缩小 (-)">−</button>
          <button type="button" class="agy-lb-pct" data-lb-action="reset" data-tip="重置缩放 (0)">100%</button>
          <button type="button" class="agy-lb-btn" data-lb-action="zoom-in" data-tip="放大 (+)">+</button>
          <span class="agy-lb-sep"></span>
          <button type="button" class="agy-lb-btn agy-lb-btn-text" data-lb-action="copy-png">复制图片</button>
          ${isSvg ? `<button type="button" class="agy-lb-btn agy-lb-btn-text" data-lb-action="download-svg">导出 SVG</button>` : ""}
        </div>
      </div>
    `;

    this.stageEl = this.hostEl.querySelector(".agy-lb-stage");
    this.canvasEl = this.hostEl.querySelector(".agy-lb-canvas");
    this.pctEl = this.hostEl.querySelector(".agy-lb-pct");

    if (this.canvasEl) {
      if (payload.kind === "image") {
        this.currentSvgMarkup = "";
        const img = document.createElement("img");
        img.className = "agy-lb-img";
        img.src = payload.src;
        img.alt = caption;
        img.draggable = false;
        this.canvasEl.appendChild(img);
      } else {
        const cloned = cloneSvgForLightbox(payload.svgEl);
        this.currentSvgMarkup = new XMLSerializer().serializeToString(cloned);
        const card = document.createElement("div");
        card.className = "agy-lb-svg-card";
        card.appendChild(cloned);
        this.canvasEl.appendChild(card);
      }
    }

    // Portal onto document.body so the lightbox escapes parent dock/dialog stacking contexts
    // and genuinely renders above SiYuan's top-right window controls (.toolbar__window, z-index: 502).
    if (typeof document !== "undefined" && document.body && this.hostEl.parentNode !== document.body) {
      this.originalParent = this.hostEl.parentNode;
      this.originalNextSibling = this.hostEl.nextSibling;
      document.body.appendChild(this.hostEl);
    }

    this.hostEl.classList.remove("agy-hidden");
    this.applyTransform();
    this.bindInteractions();
  }

  close(): void {
    this.unbindInteractions();
    this.currentPayload = null;
    this.currentSvgMarkup = "";
    this.stageEl = null;
    this.canvasEl = null;
    this.pctEl = null;
    this.isDragging = false;
    this.hostEl.classList.add("agy-hidden");
    this.hostEl.innerHTML = "";

    if (this.originalParent) {
      const parent = this.originalParent;
      const nextSibling = this.originalNextSibling;
      this.originalParent = null;
      this.originalNextSibling = null;
      if ((parent as HTMLElement).isConnected) {
        if (nextSibling && nextSibling.parentNode === parent) {
          parent.insertBefore(this.hostEl, nextSibling);
        } else {
          parent.appendChild(this.hostEl);
        }
      } else if (this.hostEl.parentNode === document.body) {
        this.hostEl.remove();
      }
    }
  }

  private bindInteractions(): void {
    const viewport = this.hostEl.querySelector<HTMLElement>(".agy-lb-viewport");
    if (!viewport || !this.stageEl) return;

    viewport.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      const btn = target.closest<HTMLButtonElement>("[data-lb-action]");
      if (btn) {
        e.stopPropagation();
        const action = btn.dataset.lbAction;
        if (action === "close") this.close();
        else if (action === "zoom-in") this.zoomBy(ZOOM_STEP);
        else if (action === "zoom-out") this.zoomBy(1 / ZOOM_STEP);
        else if (action === "reset") this.resetView();
        else if (action === "copy-png") void this.handleCopyAsPng(btn);
        else if (action === "download-svg") this.handleDownloadSvg();
        return;
      }
      if (target === viewport || target === this.stageEl) {
        this.close();
      }
    });

    this.stageEl.addEventListener("dblclick", (e) => {
      e.preventDefault();
      if (Math.abs(this.scale - 1) > 0.08) {
        this.resetView();
      } else {
        this.zoomBy(2.0);
      }
    });

    this.stageEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (target.closest(".agy-lb-toolbar") || target.closest(".agy-lb-topbar")) return;
      this.isDragging = true;
      this.dragStartX = e.clientX;
      this.dragStartY = e.clientY;
      this.dragOriginTx = this.tx;
      this.dragOriginTy = this.ty;
      this.stageEl?.classList.add("agy-lb-dragging");
      e.preventDefault();
    });

    this.boundWheel = (e: WheelEvent) => {
      if (!this.isOpen()) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      this.zoomAtPoint(factor, e.clientX, e.clientY);
    };
    viewport.addEventListener("wheel", this.boundWheel, { passive: false });

    this.boundPointerMove = (e: PointerEvent) => {
      if (!this.isDragging) return;
      this.tx = this.dragOriginTx + (e.clientX - this.dragStartX);
      this.ty = this.dragOriginTy + (e.clientY - this.dragStartY);
      this.applyTransform();
    };
    window.addEventListener("pointermove", this.boundPointerMove);

    this.boundPointerUp = () => {
      if (!this.isDragging) return;
      this.isDragging = false;
      this.stageEl?.classList.remove("agy-lb-dragging");
    };
    window.addEventListener("pointerup", this.boundPointerUp);
    window.addEventListener("pointercancel", this.boundPointerUp);

    this.boundKeydown = (e: KeyboardEvent) => {
      if (!this.isOpen()) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        this.zoomBy(ZOOM_STEP);
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        this.zoomBy(1 / ZOOM_STEP);
      } else if (e.key === "0") {
        e.preventDefault();
        this.resetView();
      }
    };
    window.addEventListener("keydown", this.boundKeydown, true);
  }

  private unbindInteractions(): void {
    if (this.boundPointerMove) {
      window.removeEventListener("pointermove", this.boundPointerMove);
      this.boundPointerMove = null;
    }
    if (this.boundPointerUp) {
      window.removeEventListener("pointerup", this.boundPointerUp);
      window.removeEventListener("pointercancel", this.boundPointerUp);
      this.boundPointerUp = null;
    }
    if (this.boundKeydown) {
      window.removeEventListener("keydown", this.boundKeydown, true);
      this.boundKeydown = null;
    }
    this.boundWheel = null;
  }

  private zoomBy(factor: number): void {
    const next = clampScale(this.scale * factor);
    this.scale = next;
    this.applyTransform();
  }

  private zoomAtPoint(factor: number, clientX: number, clientY: number): void {
    const rect = this.stageEl?.getBoundingClientRect();
    const prev = this.scale;
    const next = clampScale(prev * factor);
    if (rect && prev > 0) {
      const cx = clientX - (rect.left + rect.width / 2);
      const cy = clientY - (rect.top + rect.height / 2);
      const ratio = next / prev;
      this.tx = cx - (cx - this.tx) * ratio;
      this.ty = cy - (cy - this.ty) * ratio;
    }
    this.scale = next;
    this.applyTransform();
  }

  private resetView(): void {
    this.scale = 1;
    this.tx = 0;
    this.ty = 0;
    this.applyTransform();
  }

  private applyTransform(): void {
    if (this.canvasEl) {
      this.canvasEl.style.transform = `translate3d(${this.tx.toFixed(1)}px, ${this.ty.toFixed(1)}px, 0) scale(${this.scale.toFixed(3)})`;
    }
    if (this.pctEl) {
      this.pctEl.textContent = `${Math.round(this.scale * 100)}%`;
    }
  }

  private async handleCopyAsPng(btn: HTMLButtonElement): Promise<void> {
    if (!this.currentPayload) return;
    const orig = btn.textContent || "复制图片";
    try {
      let blob: Blob | null = null;
      if (this.currentPayload.kind === "image") {
        const res = await fetch(this.currentPayload.src);
        blob = await res.blob();
      } else if (this.currentSvgMarkup) {
        blob = await rasterizeSvgToPngBlob(this.currentSvgMarkup);
      }
      if (!blob) return;

      const req =
        typeof window !== "undefined" && typeof (window as any).require === "function"
          ? (window as any).require
          : null;
      const electron = req?.("electron");
      if (electron?.clipboard && electron?.nativeImage) {
        const buf = Buffer.from(await blob.arrayBuffer());
        const nativeImg = electron.nativeImage.createFromBuffer(buf);
        if (!nativeImg.isEmpty()) {
          electron.clipboard.writeImage(nativeImg);
          btn.textContent = "已复制";
          setTimeout(() => {
            if (btn.isConnected) btn.textContent = orig;
          }, 1500);
          return;
        }
      }

      if (typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        btn.textContent = "已复制";
        setTimeout(() => {
          if (btn.isConnected) btn.textContent = orig;
        }, 1500);
      }
    } catch {
      btn.textContent = "复制失败";
      setTimeout(() => {
        if (btn.isConnected) btn.textContent = orig;
      }, 1500);
    }
  }

  private handleDownloadSvg(): void {
    if (!this.currentSvgMarkup) return;
    const base =
      (this.currentPayload?.kind === "svg" && this.currentPayload.fileBaseName) || "diagram";
    const blob = new Blob([this.currentSvgMarkup], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${base}.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function clampScale(v: number): number {
  if (!Number.isFinite(v)) return 1;
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, v));
}

function cloneSvgForLightbox(sourceSvg: SVGSVGElement): SVGSVGElement {
  const cloned = sourceSvg.cloneNode(true) as SVGSVGElement;
  if (!cloned.getAttribute("xmlns")) {
    cloned.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  }

  // Ensure proper viewBox so vector scaling works cleanly regardless of original inline sizing
  if (!cloned.getAttribute("viewBox")) {
    const rect = sourceSvg.getBoundingClientRect();
    const w = Math.max(100, Math.round(rect.width || 600));
    const h = Math.max(80, Math.round(rect.height || 400));
    cloned.setAttribute("viewBox", `0 0 ${w} ${h}`);
  }

  const vb = (cloned.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
  const vw = vb.length === 4 && vb[2] > 0 ? vb[2] : 720;
  const vh = vb.length === 4 && vb[3] > 0 ? vb[3] : 480;

  // Scale naturally to a comfortable initial size (up to ~82vw x 74vh, scaling up small SVGs too)
  const maxW = Math.max(400, Math.round(window.innerWidth * 0.8));
  const maxH = Math.max(300, Math.round(window.innerHeight * 0.72));
  const ratio = Math.min(maxW / vw, maxH / vh, 2.2);
  const targetW = Math.max(240, Math.round(vw * ratio));
  const targetH = Math.max(160, Math.round(vh * ratio));

  cloned.removeAttribute("style");
  cloned.setAttribute("width", String(targetW));
  cloned.setAttribute("height", String(targetH));
  cloned.classList.add("agy-lb-svg");
  return cloned;
}

async function rasterizeSvgToPngBlob(svgMarkup: string): Promise<Blob | null> {
  return new Promise((resolve) => {
    const svgBlob = new Blob([svgMarkup], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      try {
        const dpr = 2;
        const w = Math.max(100, img.naturalWidth || img.width || 800);
        const h = Math.max(80, img.naturalHeight || img.height || 600);
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          URL.revokeObjectURL(url);
          resolve(null);
          return;
        }
        const isDark = document.documentElement.getAttribute("data-theme-mode") === "dark";
        ctx.fillStyle = isDark ? "#1e1e1e" : "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(dpr, dpr);
        ctx.drawImage(img, 0, 0, w, h);
        canvas.toBlob((blob) => {
          URL.revokeObjectURL(url);
          resolve(blob);
        }, "image/png");
      } catch {
        URL.revokeObjectURL(url);
        resolve(null);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}
