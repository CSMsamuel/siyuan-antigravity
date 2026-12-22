import { Marked } from "marked";
import {
  getDiagramDisplayLabel,
  getLoadedHljs,
  normalizeLocalImagePath,
  resolveDiagramKind,
} from "./richMediaLoader.ts";

const CJK_PUNCT_EDGE_RE =
  /^[“”‘’（）【】《》「」『』、，。；：！？—…"'(（[]|[“”‘’（）【】《》「」『』、，。；：！？—…"')）\]]$/;

const cjkStrongExtension = {
  name: "cjkStrong",
  level: "inline" as const,
  start(src: string): number {
    return src.indexOf("**");
  },
  tokenizer(this: any, src: string) {
    const match = /^\*\*(?!\s|\*)([^\n*]+?(?:\*(?!\*)[^\n*]+?)*)(?<!\s)\*\*/.exec(src);
    if (!match) return undefined;
    const inner = match[1];
    if (!CJK_PUNCT_EDGE_RE.test(inner)) return undefined;
    return {
      type: "strong",
      raw: match[0],
      text: inner,
      tokens: this.lexer.inlineTokens(inner),
    };
  },
};

const agyMarked = new Marked({ gfm: true, breaks: true });
agyMarked.use({ extensions: [cjkStrongExtension] });

type CalloutKind = "note" | "tip" | "important" | "warning" | "caution";

const CALLOUT_META: Record<CalloutKind, { label: string; iconSvg: string }> = {
  note: {
    label: "说明",
    iconSvg: `<svg class="agy-svg agy-callout-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`,
  },
  tip: {
    label: "提示",
    iconSvg: `<svg class="agy-svg agy-callout-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/></svg>`,
  },
  important: {
    label: "重要",
    iconSvg: `<svg class="agy-svg agy-callout-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`,
  },
  warning: {
    label: "注意",
    iconSvg: `<svg class="agy-svg agy-callout-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
  },
  caution: {
    label: "警告",
    iconSvg: `<svg class="agy-svg agy-callout-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`,
  },
};

function renderCalloutIfMatched(bodyHtml: string): string | null {
  const m = bodyHtml.match(
    /^\s*<p>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(?:<br\s*\/?>\s*|\r?\n\s*)?([\s\S]*?)<\/p>([\s\S]*)$/i,
  );
  if (!m) return null;
  const kind = m[1].toLowerCase() as CalloutKind;
  const meta = CALLOUT_META[kind];
  if (!meta) return null;

  const firstParaRest = (m[2] || "").trim();
  const trailing = (m[3] || "").trim();
  const innerHtml = [firstParaRest ? `<p>${firstParaRest}</p>` : "", trailing]
    .filter(Boolean)
    .join("\n");

  return (
    `<div class="agy-callout agy-callout-${kind}">` +
    `<div class="agy-callout-title">${meta.iconSvg}<span>${meta.label}</span></div>` +
    (innerHtml ? `<div class="agy-callout-body">${innerHtml}</div>` : "") +
    `</div>`
  );
}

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

function getGlobalKatex(): KatexLike | null {
  if (typeof window !== "undefined" && (window as any).katex?.renderToString) {
    return (window as any).katex as KatexLike;
  }
  return null;
}

const SIYUAN_BLOCK_REF_RE = /\(\((\d{14}-[a-z0-9]{7})(?:\s+(?:"([^"]+)"|'([^']+)'))?\)\)/gi;
const SIYUAN_URI_RE = /^siyuan:\/\/blocks\/(\d{14}-[a-z0-9]{7})(?:[?#].*)?$/i;

interface ProtectedMathToken {
  placeholder: string;
  tex: string;
  displayMode: boolean;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Extracts all SiYuan block IDs referenced in markdown via `((id "label"))` or `siyuan://blocks/id`.
 */
export function extractSiYuanBlockIds(markdown: string): string[] {
  const ids = new Set<string>();
  const refMatches = markdown.matchAll(SIYUAN_BLOCK_REF_RE);
  for (const m of refMatches) {
    if (m[1]) ids.add(m[1]);
  }
  const uriMatches = markdown.matchAll(/siyuan:\/\/blocks\/(\d{14}-[a-z0-9]{7})/gi);
  for (const m of uriMatches) {
    if (m[1]) ids.add(m[1]);
  }
  return [...ids];
}

/**
 * Converts SiYuan double-link references `((block-id "label"))` into standard markdown links
 * pointing to `siyuan://blocks/<block-id>` before markdown rendering.
 */
export function normalizeSiYuanLinks(markdown: string): string {
  return markdown.replace(SIYUAN_BLOCK_REF_RE, (_full, id: string, dbl?: string, sgl?: string) => {
    const label = (dbl || sgl || id).replace(/\]/g, "\\]");
    return `[${label}](siyuan://blocks/${id})`;
  });
}

/**
 * Protects LaTeX math expressions (`$$...$$`, `\[...\]`, `\(...\)`, `$...$`) from Markdown parsing
 * (so underscores/asterisks inside formulas are never turned into `<em>`), while leaving fenced
 * code blocks and inline code spans untouched.
 */
export function protectMathExpressions(markdown: string): {
  text: string;
  tokens: ProtectedMathToken[];
} {
  const codePlaceholders: Array<{ key: string; raw: string }> = [];
  const mathTokens: ProtectedMathToken[] = [];

  // 1. Temporarily stash fenced code blocks and inline code spans
  let working = markdown.replace(/(^|\n)(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n\2[ \t]*(?=\n|$)/g, (m) => {
    const key = `AGYCODEBLOCK${codePlaceholders.length}Z`;
    codePlaceholders.push({ key, raw: m });
    return key;
  });

  working = working.replace(/(`+)([^`\n]+?)\1/g, (m) => {
    const key = `AGYINLINECODE${codePlaceholders.length}Z`;
    codePlaceholders.push({ key, raw: m });
    return key;
  });

  const stashMath = (tex: string, displayMode: boolean): string => {
    const cleanTex = tex.trim();
    if (!cleanTex) return "";
    const placeholder = `AGYMATHTOKEN${mathTokens.length}Z`;
    mathTokens.push({ placeholder, tex: cleanTex, displayMode });
    return displayMode ? `\n\n${placeholder}\n\n` : placeholder;
  };

  // 2. Display math: $$...$$ and \[...\]
  working = working.replace(/(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$/g, (full, body: string) => {
    return body.trim() ? stashMath(body, true) : full;
  });

  working = working.replace(/\\\[([\s\S]+?)\\\]/g, (full, body: string) => {
    return body.trim() ? stashMath(body, true) : full;
  });

  // 3. Inline math: \(...\) and $...$
  working = working.replace(/\\\((.+?)\\\)/g, (full, body: string) => {
    return body.trim() ? stashMath(body, false) : full;
  });

  working = working.replace(
    /(?<!\\|\$)\$(?!\s)((?:\\\$|[^$\n])+?)(?<!\s|\\)\$(?!\d|\$)/g,
    (full, body: string) => {
      // Avoid accidental matches on simple numeric currency pairs like `$5 ... $10`
      if (/^\d+(?:[.,]\d+)?$/.test(body.trim())) {
        return full;
      }
      return stashMath(body, false);
    },
  );

  // 4. Restore code placeholders before handing off to marked
  for (let i = codePlaceholders.length - 1; i >= 0; i--) {
    const { key, raw } = codePlaceholders[i];
    working = working.replace(key, () => raw);
  }

  return { text: working, tokens: mathTokens };
}

export interface RenderMarkdownOptions {
  katex?: KatexLike | null;
}

export interface RenderMarkdownResult {
  html: string;
  hasMath: boolean;
  usedKatex: boolean;
  hasMermaid: boolean;
  hasCode: boolean;
  hasLocalImages: boolean;
}

/**
 * Safely renders assistant Markdown into sanitized HTML with clickable SiYuan block links,
 * copyable + syntax-highlighted fenced code blocks, Mermaid diagrams, local image previews,
 * and protected KaTeX math rendering.
 */
export function renderMarkdownWithMeta(
  markdown: string,
  options: RenderMarkdownOptions = {},
): RenderMarkdownResult {
  if (!markdown) {
    return {
      html: "",
      hasMath: false,
      usedKatex: false,
      hasMermaid: false,
      hasCode: false,
      hasLocalImages: false,
    };
  }

  const normalized = normalizeSiYuanLinks(markdown);
  const { text: protectedText, tokens: mathTokens } = protectMathExpressions(normalized);

  let hasMermaid = false;
  let hasCode = false;
  let hasLocalImages = false;
  const loadedHljs = getLoadedHljs();

  const renderer = new agyMarked.Renderer();

  // Escape any raw HTML in LLM output to prevent XSS inside Electron renderer
  renderer.html = ({ text }) => escapeHtml(text);

  renderer.blockquote = function ({ tokens }) {
    const body = this.parser.parse(tokens);
    const callout = renderCalloutIfMatched(body);
    if (callout) return callout;
    return `<blockquote>\n${body}</blockquote>\n`;
  };

  renderer.image = ({ href, text, title }) => {
    const safeHref = String(href || "").trim();
    const safeAlt = escapeHtml(text || title || "");
    if (/^(https?:|data:image\/)/i.test(safeHref)) {
      return `<span class="agy-md-img-wrap"><img class="agy-md-img" src="${escapeHtml(safeHref)}" alt="${safeAlt}" data-zoom-src="${escapeHtml(safeHref)}" data-zoom-caption="${safeAlt}" loading="lazy" /></span>`;
    }
    const localPath = normalizeLocalImagePath(safeHref);
    if (localPath) {
      hasLocalImages = true;
      return `<div class="agy-local-img-slot" data-local-img-hydrated="0" data-local-img-path="${escapeHtml(localPath)}" data-local-img-alt="${safeAlt}"><span class="agy-local-img-loading">正在加载本地图片：${escapeHtml(text || localPath)}</span></div>`;
    }
    return `<span>${safeAlt || escapeHtml(safeHref)}</span>`;
  };

  renderer.link = function ({ href, title, tokens }) {
    const safeHref = String(href || "").trim();
    const label = this.parser.parseInline(tokens);
    const tipAttr = title ? ` data-tip="${escapeHtml(title)}"` : "";

    const siyuanMatch = safeHref.match(SIYUAN_URI_RE);
    if (siyuanMatch) {
      const blockId = siyuanMatch[1];
      return `<a href="#" class="agy-siyuan-link" data-block-id="${escapeHtml(blockId)}"${tipAttr}>${label}</a>`;
    }

    if (/^(https?:|mailto:)/i.test(safeHref)) {
      return `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer"${tipAttr}>${label}</a>`;
    }
    return `<span>${label}</span>`;
  };

  renderer.code = ({ text, lang }) => {
    const rawLang = (lang || "").trim();
    const lowerLang = rawLang.toLowerCase();
    const safeLang = escapeHtml(rawLang || "text");
    const safeCode = escapeHtml(text);
    const encoded = encodeURIComponent(text);

    const diagramKind = resolveDiagramKind(lowerLang);
    if (diagramKind) {
      hasMermaid = true;
      const diagLabel = escapeHtml(getDiagramDisplayLabel(diagramKind));
      return (
        `<div class="agy-diagram-wrap agy-mermaid-wrap" data-diagram-kind="${diagramKind}">` +
        `<div class="agy-code-header">` +
        `<span class="agy-code-lang">${diagLabel}</span>` +
        `<div class="agy-diagram-actions">` +
        `<button type="button" class="agy-code-copy agy-diagram-zoom">放大</button>` +
        `<button type="button" class="agy-code-copy agy-diagram-toggle">源码</button>` +
        `<button type="button" class="agy-code-copy" data-code="${encoded}">复制</button>` +
        `</div>` +
        `</div>` +
        `<div class="agy-diagram-box agy-diagram-fallback" data-diagram-kind="${diagramKind}" data-diagram-rendered="0" data-diagram-src="${encoded}"><pre class="agy-diagram-pre"><code>${safeCode}</code></pre></div>` +
        `<pre class="agy-diagram-source agy-hidden"><code class="language-${safeLang}">${safeCode}</code></pre>` +
        `</div>`
      );
    }

    hasCode = true;
    let renderedCode = safeCode;
    let codeCls = `language-${safeLang}`;
    let pendingAttr = "";

    if (lowerLang && lowerLang !== "text" && lowerLang !== "plaintext" && lowerLang !== "txt") {
      if (loadedHljs && loadedHljs.getLanguage(lowerLang)) {
        try {
          renderedCode = loadedHljs.highlight(text, {
            language: lowerLang,
            ignoreIllegals: true,
          }).value;
          codeCls += " hljs";
        } catch {
          renderedCode = safeCode;
        }
      } else {
        pendingAttr = ` data-hljs-pending="1" data-lang="${escapeHtml(lowerLang)}"`;
      }
    }

    return (
      `<div class="agy-code-wrap">` +
      `<div class="agy-code-header">` +
      `<span class="agy-code-lang">${safeLang}</span>` +
      `<button type="button" class="agy-code-copy" data-code="${encoded}">复制</button>` +
      `</div>` +
      `<pre><code class="${codeCls}"${pendingAttr}>${renderedCode}</code></pre>` +
      `</div>`
    );
  };

  let html = agyMarked.parse(protectedText, {
    renderer,
    gfm: true,
    breaks: true,
    async: false,
  }) as string;

  const katex = options.katex !== undefined ? options.katex : getGlobalKatex();
  const hasMath = mathTokens.length > 0;
  let usedKatex = false;

  for (const token of mathTokens) {
    let replacement: string;
    if (katex) {
      usedKatex = true;
      try {
        const rendered = katex.renderToString(token.tex, {
          displayMode: token.displayMode,
          throwOnError: false,
          strict: "ignore",
        });
        replacement = token.displayMode
          ? `<div class="agy-math-block">${rendered}</div>`
          : `<span class="agy-math-inline">${rendered}</span>`;
      } catch {
        replacement = renderMathFallback(token);
      }
    } else {
      replacement = renderMathFallback(token);
    }

    if (token.displayMode) {
      html = html.replace(new RegExp(`<p>\\s*${token.placeholder}\\s*</p>`, "g"), () => replacement);
    }
    html = html.replace(token.placeholder, () => replacement);
  }

  return { html, hasMath, usedKatex, hasMermaid, hasCode, hasLocalImages };
}

function renderMathFallback(token: ProtectedMathToken): string {
  const safe = escapeHtml(token.tex);
  return token.displayMode
    ? `<div class="agy-math-block agy-math-fallback"><code>$$${safe}$$</code></div>`
    : `<code class="agy-math-inline agy-math-fallback">$${safe}$</code>`;
}

export function renderMarkdownSafe(markdown: string, options: RenderMarkdownOptions = {}): string {
  return renderMarkdownWithMeta(markdown, options).html;
}
