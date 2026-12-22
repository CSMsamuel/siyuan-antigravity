import type { ToolCallItem } from "../acp/SessionStore.ts";
import { isElectronDesktop, loadNodeModules } from "../acp/nodeRuntime.ts";

export type DiagramKind =
  | "mermaid"
  | "graphviz"
  | "echarts"
  | "flowchart"
  | "abc"
  | "plantuml"
  | "svg";

export interface MermaidLike {
  initialize(config: Record<string, unknown>): void;
  render(id: string, definition: string): Promise<{ svg: string }> | { svg: string };
}

export interface HljsLike {
  getLanguage(name: string): unknown;
  highlight(code: string, options: { language: string; ignoreIllegals?: boolean }): { value: string };
}

const MERMAID_JS_PATH = "/stage/protyle/js/mermaid/mermaid.min.js";
const HLJS_JS_PATH = "/stage/protyle/js/highlight.js/highlight.min.js";
const GRAPHVIZ_JS_PATH = "/stage/protyle/js/graphviz/viz.js";
const ECHARTS_JS_PATH = "/stage/protyle/js/echarts/echarts.min.js";
const FLOWCHART_JS_PATH = "/stage/protyle/js/flowchart.js/flowchart.min.js";
const ABCJS_JS_PATH = "/stage/protyle/js/abcjs/abcjs-basic-min.js";
const PLANTUML_JS_PATH = "/stage/protyle/js/plantuml/plantuml-encoder.min.js";

const scriptPromises = new Map<string, Promise<any>>();
let vizInstancePromise: Promise<any> | null = null;
let diagramRenderSeq = 0;

const LOCAL_IMAGE_CACHE = new Map<string, string | null>();
const MAX_IMAGE_CACHE_ENTRIES = 40;
const MAX_LOCAL_IMAGE_BYTES = 12 * 1024 * 1024;

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

const DIAGRAM_LABELS: Record<DiagramKind, string> = {
  mermaid: "Mermaid",
  graphviz: "Graphviz",
  echarts: "ECharts",
  flowchart: "Flowchart",
  abc: "ABC 乐谱",
  plantuml: "PlantUML",
  svg: "SVG",
};

/**
 * Maps a fenced code block language tag to a supported diagram kind (matching SiYuan Protyle).
 */
export function resolveDiagramKind(lang: string): DiagramKind | null {
  const lower = (lang || "").trim().toLowerCase();
  if (lower === "mermaid") return "mermaid";
  if (lower === "graphviz" || lower === "dot") return "graphviz";
  if (lower === "echarts") return "echarts";
  if (lower === "flowchart") return "flowchart";
  if (lower === "abc") return "abc";
  if (lower === "plantuml" || lower === "puml") return "plantuml";
  if (lower === "svg") return "svg";
  return null;
}

export function getDiagramDisplayLabel(kind: DiagramKind): string {
  return DIAGRAM_LABELS[kind] || kind;
}

/**
 * Sanitizes raw SVG markup to remove active scripting vectors before inline DOM insertion.
 */
export function sanitizeSvgMarkup(rawSvg: string): string | null {
  const trimmed = (rawSvg || "").trim();
  if (!/^<svg[\s>]/i.test(trimmed) || !/<\/svg>\s*$/i.test(trimmed)) {
    return null;
  }
  return trimmed
    .replace(/<(script|iframe|object|embed|foreignObject)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<(script|iframe|object|embed|foreignObject)\b[^>]*\/?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|xlink:href)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, "");
}

export function getLoadedMermaid(): MermaidLike | null {
  if (typeof window !== "undefined" && typeof (window as any).mermaid?.render === "function") {
    return (window as any).mermaid as MermaidLike;
  }
  return null;
}

export function getLoadedHljs(): HljsLike | null {
  if (typeof window !== "undefined" && typeof (window as any).hljs?.highlight === "function") {
    return (window as any).hljs as HljsLike;
  }
  return null;
}

function getGlobal(name: string): any {
  return typeof window !== "undefined" ? (window as any)[name] ?? null : null;
}

function ensureScriptLoaded<T>(srcPath: string, getter: () => T | null): Promise<T | null> {
  const existing = getter();
  if (existing) return Promise.resolve(existing);
  if (typeof document === "undefined") return Promise.resolve(null);
  const inflight = scriptPromises.get(srcPath);
  if (inflight) return inflight;

  const p = new Promise<T | null>((resolve) => {
    const existingScript = document.querySelector<HTMLScriptElement>(`script[src*="${srcPath}"]`);
    if (existingScript) {
      if (getter()) {
        resolve(getter());
        return;
      }
      existingScript.addEventListener("load", () => resolve(getter()), { once: true });
      existingScript.addEventListener("error", () => {
        scriptPromises.delete(srcPath);
        resolve(null);
      }, { once: true });
      return;
    }

    const script = document.createElement("script");
    script.src = srcPath;
    script.async = true;
    script.onload = () => resolve(getter());
    script.onerror = () => {
      scriptPromises.delete(srcPath);
      resolve(null);
    };
    document.head.appendChild(script);
  });

  scriptPromises.set(srcPath, p);
  return p;
}

export function ensureSiYuanMermaidLoaded(): Promise<MermaidLike | null> {
  return ensureScriptLoaded(MERMAID_JS_PATH, getLoadedMermaid);
}

export function ensureSiYuanHljsLoaded(): Promise<HljsLike | null> {
  return ensureScriptLoaded(HLJS_JS_PATH, getLoadedHljs);
}

async function ensureVizInstance(): Promise<any | null> {
  if (vizInstancePromise) return vizInstancePromise;
  const Viz = await ensureScriptLoaded<any>(GRAPHVIZ_JS_PATH, () => getGlobal("Viz"));
  if (!Viz || typeof Viz.instance !== "function") return null;
  vizInstancePromise = Viz.instance().catch(() => {
    vizInstancePromise = null;
    return null;
  });
  return vizInstancePromise;
}

function ensureEChartsLoaded(): Promise<any | null> {
  return ensureScriptLoaded(ECHARTS_JS_PATH, () => getGlobal("echarts"));
}

function ensureFlowchartLoaded(): Promise<any | null> {
  return ensureScriptLoaded(FLOWCHART_JS_PATH, () => getGlobal("flowchart"));
}

function ensureAbcjsLoaded(): Promise<any | null> {
  return ensureScriptLoaded(ABCJS_JS_PATH, () => getGlobal("ABCJS") || getGlobal("abcjs"));
}

function ensurePlantUmlEncoderLoaded(): Promise<any | null> {
  return ensureScriptLoaded(PLANTUML_JS_PATH, () => getGlobal("plantumlEncoder"));
}

function isSiYuanDarkTheme(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.getAttribute("data-theme-mode") === "dark";
}

function canonicalPathKey(fsPath: string): string {
  return fsPath.replace(/\\/g, "/").toLowerCase();
}

/**
 * Normalizes a local `file:///` URI or OS filesystem path into an OS-native local path.
 * Returns null if the input is not a local image path (e.g. remote http/https URL or non-image).
 */
export function normalizeLocalImagePath(rawHref: string): string | null {
  const trimmed = (rawHref || "").trim().replace(/^["'`]+|["'`]+$/g, "");
  if (!trimmed || /^(https?:|data:|siyuan:)/i.test(trimmed)) {
    return null;
  }

  let fsPath = trimmed;
  if (/^file:\/\//i.test(fsPath)) {
    try {
      fsPath = decodeURIComponent(fsPath.replace(/^file:\/\//i, ""));
    } catch {
      fsPath = fsPath.replace(/^file:\/\//i, "");
    }
    // Windows `file:///C:/foo` -> `C:/foo`
    if (/^\/[a-zA-Z]:[\\/]/.test(fsPath)) {
      fsPath = fsPath.slice(1);
    }
  }

  fsPath = fsPath.replace(/[?#].*$/, "");

  const isWinAbs = /^[a-zA-Z]:[\\/]/.test(fsPath);
  const isPosixAbs = fsPath.startsWith("/") && !fsPath.startsWith("//");
  if (!isWinAbs && !isPosixAbs) {
    return null;
  }

  const extMatch = fsPath.match(/\.([a-z0-9]+)$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : "";
  if (!IMAGE_MIME_BY_EXT[ext]) {
    return null;
  }
  return fsPath;
}

/**
 * Extracts unique local image paths generated by tools (e.g. `image-generator` / `generate_image`)
 * or referenced in assistant text so we can render inline previews cleanly.
 */
export function extractGeneratedLocalImagePaths(
  markdown: string,
  toolCalls: readonly ToolCallItem[] = [],
): string[] {
  const found = new Map<string, string>();
  const alreadyInlineInMarkdown = new Set<string>();

  const mdImgRe = /!\[[^\]]*\]\(([^)]+)\)/g;
  for (const m of markdown.matchAll(mdImgRe)) {
    const norm = normalizeLocalImagePath(m[1] || "");
    if (norm) alreadyInlineInMarkdown.add(canonicalPathKey(norm));
  }

  const scanText = (text: string) => {
    if (!text) return;
    const fileUriRe = /file:\/\/\/[^\s"'`<>()[\]]+\.(?:png|jpe?g|webp|gif)/gi;
    for (const m of text.matchAll(fileUriRe)) {
      const norm = normalizeLocalImagePath(m[0]);
      if (norm) {
        const key = canonicalPathKey(norm);
        if (!alreadyInlineInMarkdown.has(key) && !found.has(key)) {
          found.set(key, norm);
        }
      }
    }
    const winPathRe = /[a-zA-Z]:[\\/][^\s"'`<>|*?()[\]\r\n]+\.(?:png|jpe?g|webp|gif)/gi;
    for (const m of text.matchAll(winPathRe)) {
      const norm = normalizeLocalImagePath(m[0]);
      if (norm) {
        const key = canonicalPathKey(norm);
        if (!alreadyInlineInMarkdown.has(key) && !found.has(key)) {
          found.set(key, norm);
        }
      }
    }
  };

  for (const t of toolCalls) {
    const isImageTool =
      t.name === "generate_image" ||
      (t.name === "invoke_subagent" &&
        String((t.rawInput as any)?.TypeName || "").toLowerCase().includes("image"));
    if (isImageTool) {
      if (typeof t.rawOutput === "string") scanText(t.rawOutput);
      else if (t.rawOutput && typeof t.rawOutput === "object") {
        scanText(JSON.stringify(t.rawOutput));
      }
    }
  }

  return [...found.values()].slice(0, 6);
}

/**
 * Safely reads a local image file on SiYuan Desktop into a cached data URL (bounded size & ext).
 */
export function readLocalImageAsDataUrl(filePath: string): string | null {
  const norm = normalizeLocalImagePath(filePath);
  if (!norm || !isElectronDesktop()) return null;

  const cacheKey = canonicalPathKey(norm);
  if (LOCAL_IMAGE_CACHE.has(cacheKey)) {
    return LOCAL_IMAGE_CACHE.get(cacheKey) ?? null;
  }

  try {
    const { fs } = loadNodeModules();
    if (!fs.existsSync(norm)) {
      setCachedImage(cacheKey, null);
      return null;
    }
    const stat = fs.statSync(norm);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_LOCAL_IMAGE_BYTES) {
      setCachedImage(cacheKey, null);
      return null;
    }
    const ext = norm.slice(norm.lastIndexOf(".") + 1).toLowerCase();
    const mime = IMAGE_MIME_BY_EXT[ext];
    if (!mime) return null;

    const buf = fs.readFileSync(norm);
    const dataUrl = `data:${mime};base64,${buf.toString("base64")}`;
    setCachedImage(cacheKey, dataUrl);
    return dataUrl;
  } catch {
    setCachedImage(cacheKey, null);
    return null;
  }
}

function setCachedImage(key: string, val: string | null): void {
  if (LOCAL_IMAGE_CACHE.size >= MAX_IMAGE_CACHE_ENTRIES) {
    const firstKey = LOCAL_IMAGE_CACHE.keys().next().value;
    if (firstKey !== undefined) LOCAL_IMAGE_CACHE.delete(firstKey);
  }
  LOCAL_IMAGE_CACHE.set(key, val);
}

/**
 * Renders all unrendered `.agy-diagram-box` containers inside `container` using SiYuan's
 * built-in offline diagram libraries (Mermaid, Graphviz, ECharts, Flowchart, ABC, PlantUML, SVG).
 */
export async function hydrateAllDiagrams(container: HTMLElement): Promise<void> {
  const boxes = Array.from(
    container.querySelectorAll<HTMLElement>('.agy-diagram-box[data-diagram-rendered="0"]'),
  );
  if (boxes.length === 0) return;

  for (const box of boxes) {
    if (!box.isConnected) continue;
    const kind = (box.dataset.diagramKind || "") as DiagramKind;
    const encoded = box.dataset.diagramSrc || "";
    if (!kind || !encoded) continue;
    let source = "";
    try {
      source = decodeURIComponent(encoded);
    } catch {
      continue;
    }
    if (!source.trim()) continue;

    try {
      const ok = await renderSingleDiagram(box, kind, source);
      if (!box.isConnected) continue;
      if (ok) {
        box.dataset.diagramRendered = "1";
        box.classList.remove("agy-diagram-fallback");
        box.classList.add("agy-diagram-ready");
      } else {
        box.dataset.diagramRendered = "error";
        box.classList.add("agy-diagram-fallback");
      }
    } catch {
      if (box.isConnected) {
        box.dataset.diagramRendered = "error";
        box.classList.add("agy-diagram-fallback");
      }
    }
  }
}

async function renderSingleDiagram(
  box: HTMLElement,
  kind: DiagramKind,
  source: string,
): Promise<boolean> {
  const isDark = isSiYuanDarkTheme();

  if (kind === "mermaid") {
    const mermaid = await ensureSiYuanMermaidLoaded();
    if (!mermaid) return false;
    try {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: isDark ? "dark" : "default",
        fontFamily: "var(--agy-output-font, var(--b3-font-family))",
      });
    } catch {
      // ignore re-init errors
    }
    diagramRenderSeq += 1;
    const renderId = `agy-mmd-${Date.now()}-${diagramRenderSeq}`;
    try {
      const res = await mermaid.render(renderId, source);
      if (!box.isConnected) return false;
      if (res && typeof res.svg === "string" && res.svg.includes("<svg")) {
        box.innerHTML = res.svg;
        return true;
      }
      return false;
    } catch {
      const stray = document.getElementById(`d${renderId}`) || document.getElementById(renderId);
      if (stray && stray.parentElement === document.body) {
        stray.remove();
      }
      return false;
    }
  }

  if (kind === "graphviz") {
    const viz = await ensureVizInstance();
    if (!viz || typeof viz.renderSVGElement !== "function") return false;
    const svgEl = viz.renderSVGElement(source);
    if (!box.isConnected || !svgEl) return false;
    box.innerHTML = "";
    box.appendChild(svgEl);
    return true;
  }

  if (kind === "echarts") {
    const echarts = await ensureEChartsLoaded();
    if (!echarts || typeof echarts.init !== "function") return false;
    const option = parseEChartsOption(source);
    if (!option) return false;

    const host = document.createElement("div");
    host.className = "agy-echarts-host";
    const width = Math.max(320, Math.min(680, box.clientWidth > 40 ? box.clientWidth - 24 : 480));
    const height = 300;
    host.style.width = `${width}px`;
    host.style.height = `${height}px`;
    box.innerHTML = "";
    box.appendChild(host);

    const chart = echarts.init(host, isDark ? "dark" : undefined, {
      renderer: "svg",
      width,
      height,
    });
    chart.setOption({
      animation: false,
      backgroundColor: "transparent",
      ...option,
    });
    const svgEl = host.querySelector("svg");
    if (!svgEl) {
      chart.dispose();
      return false;
    }
    // Extract standalone crisp SVG and dispose live instance to prevent memory leaks in long chats
    const svgMarkup = svgEl.outerHTML;
    chart.dispose();
    if (!box.isConnected) return false;
    box.innerHTML = svgMarkup;
    return true;
  }

  if (kind === "flowchart") {
    const fc = await ensureFlowchartLoaded();
    if (!fc || typeof fc.parse !== "function") return false;
    const parsed = fc.parse(source);
    if (!parsed || typeof parsed.drawSVG !== "function") return false;
    const host = document.createElement("div");
    box.innerHTML = "";
    box.appendChild(host);
    parsed.drawSVG(host, {
      "font-color": isDark ? "#e5e7eb" : "#1f2937",
      "line-color": isDark ? "#9ca3af" : "#4b5563",
      "element-color": isDark ? "#9ca3af" : "#4b5563",
      fill: isDark ? "#1e293b" : "#ffffff",
      "yes-text": "是",
      "no-text": "否",
    });
    return Boolean(host.querySelector("svg"));
  }

  if (kind === "abc") {
    const abcjs = await ensureAbcjsLoaded();
    if (!abcjs || typeof abcjs.renderAbc !== "function") return false;
    const host = document.createElement("div");
    host.className = "agy-abc-host";
    box.innerHTML = "";
    box.appendChild(host);
    abcjs.renderAbc(host, source, { responsive: "resize" });
    return Boolean(host.querySelector("svg"));
  }

  if (kind === "plantuml") {
    const encoder = await ensurePlantUmlEncoderLoaded();
    if (!encoder || typeof encoder.encode !== "function") return false;
    const encoded = encoder.encode(source);
    if (!encoded) return false;
    const baseServe =
      (typeof window !== "undefined" &&
        typeof (window as any)?.siyuan?.config?.editor?.plantUMLServePath === "string" &&
        (window as any).siyuan.config.editor.plantUMLServePath.trim()) ||
      "https://www.plantuml.com/plantuml/svg/";
    const sep = baseServe.endsWith("/") ? "" : "/";
    const url = `${baseServe}${sep}${encoded}`;
    box.innerHTML = `<img class="agy-diagram-img" src="${escapeAttr(url)}" alt="PlantUML" loading="lazy" />`;
    return true;
  }

  if (kind === "svg") {
    const safeSvg = sanitizeSvgMarkup(source);
    if (!safeSvg) return false;
    box.innerHTML = safeSvg;
    return Boolean(box.querySelector("svg"));
  }

  return false;
}

function parseEChartsOption(source: string): Record<string, unknown> | null {
  const trimmed = source.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** @deprecated Kept for backwards compatibility; delegates to hydrateAllDiagrams. */
export const hydrateMermaidDiagrams = hydrateAllDiagrams;

/**
 * Applies syntax highlighting to unhighlighted code blocks inside `container` using SiYuan's local Highlight.js.
 */
export async function hydrateCodeHighlighting(container: HTMLElement): Promise<void> {
  const blocks = Array.from(
    container.querySelectorAll<HTMLElement>('code[data-hljs-pending="1"]'),
  );
  if (blocks.length === 0) return;

  const hljs = await ensureSiYuanHljsLoaded();
  if (!hljs) return;

  for (const codeEl of blocks) {
    if (!codeEl.isConnected) continue;
    const lang = (codeEl.dataset.lang || "").toLowerCase();
    codeEl.removeAttribute("data-hljs-pending");
    if (!lang || lang === "text" || lang === "plaintext" || lang === "txt") continue;
    try {
      if (hljs.getLanguage(lang)) {
        const raw = codeEl.textContent || "";
        const res = hljs.highlight(raw, { language: lang, ignoreIllegals: true });
        codeEl.innerHTML = res.value;
        codeEl.classList.add("hljs");
      }
    } catch {
      // keep safe plain escaped code on error
    }
  }
}

/**
 * Hydrates local image placeholders inside `container` into actual inline data-URL images in Electron.
 */
export function hydrateLocalImagePreviews(container: HTMLElement): void {
  const placeholders = Array.from(
    container.querySelectorAll<HTMLElement>('.agy-local-img-slot[data-local-img-hydrated="0"]'),
  );
  for (const slot of placeholders) {
    const rawPath = slot.dataset.localImgPath || "";
    const alt = slot.dataset.localImgAlt || "";
    slot.dataset.localImgHydrated = "1";
    const dataUrl = readLocalImageAsDataUrl(rawPath);
    if (!dataUrl) {
      slot.classList.add("agy-local-img-missing");
      continue;
    }
    const baseName = rawPath.split(/[/\\]/).filter(Boolean).pop() || rawPath;
    slot.innerHTML = `
      <img class="agy-md-img agy-local-img-preview" src="${dataUrl}" alt="${escapeAttr(alt || baseName)}" data-zoom-src="${dataUrl}" data-zoom-caption="${escapeAttr(alt || baseName)}" />
      <div class="agy-local-img-caption">
        <span class="agy-local-img-name">${escapeHtmlSimple(alt || baseName)}</span>
        <button type="button" class="agy-local-img-btn" data-copy-local-img="${escapeAttr(rawPath)}">复制图片</button>
      </div>
    `;
    slot.classList.add("agy-local-img-ready");
  }
}

function escapeAttr(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlSimple(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
