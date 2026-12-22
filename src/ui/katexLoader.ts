export interface KatexLike {
  renderToString(
    tex: string,
    options?: {
      displayMode?: boolean;
      throwOnError?: boolean;
      strict?: boolean | string;
    },
  ): string;
}

const KATEX_CSS_PATH = "/stage/protyle/js/katex/katex.min.css";
const KATEX_JS_PATH = "/stage/protyle/js/katex/katex.min.js";

let loadPromise: Promise<KatexLike | null> | null = null;

export function getLoadedKatex(): KatexLike | null {
  if (typeof window !== "undefined" && (window as any).katex?.renderToString) {
    return (window as any).katex as KatexLike;
  }
  return null;
}

/**
 * Lazily loads SiYuan's built-in KaTeX stylesheet & script from the local SiYuan origin
 * (zero extra bundle size, 100% offline, matches SiYuan's own math fonts).
 */
export function ensureSiYuanKatexLoaded(): Promise<KatexLike | null> {
  const existing = getLoadedKatex();
  if (existing) {
    ensureKatexStylesheet();
    return Promise.resolve(existing);
  }
  if (typeof document === "undefined") {
    return Promise.resolve(null);
  }
  if (loadPromise) {
    return loadPromise;
  }

  ensureKatexStylesheet();

  loadPromise = new Promise<KatexLike | null>((resolve) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src*="${KATEX_JS_PATH}"]`,
    );
    if (existingScript) {
      if (getLoadedKatex()) {
        resolve(getLoadedKatex());
        return;
      }
      existingScript.addEventListener("load", () => resolve(getLoadedKatex()), { once: true });
      existingScript.addEventListener("error", () => resolve(null), { once: true });
      return;
    }

    const script = document.createElement("script");
    script.src = KATEX_JS_PATH;
    script.async = true;
    script.onload = () => resolve(getLoadedKatex());
    script.onerror = () => {
      loadPromise = null;
      resolve(null);
    };
    document.head.appendChild(script);
  });

  return loadPromise;
}

function ensureKatexStylesheet(): void {
  if (typeof document === "undefined") return;
  if (document.querySelector(`link[href*="${KATEX_CSS_PATH}"]`)) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = KATEX_CSS_PATH;
  document.head.appendChild(link);
}
