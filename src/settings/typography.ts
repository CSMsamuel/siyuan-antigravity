export interface TypographySettings {
  outputFontFamily: string;
  outputFontSize: number;
  inputFontFamily: string;
  inputFontSize: number;
}

export interface SiYuanEditorTypography {
  fontFamily?: string;
  fontSize?: number;
}

export interface ResolvedTypographyVars {
  outputFont: string;
  outputSize: string;
  inputFont: string;
  inputSize: string;
}

export const DEFAULT_TYPOGRAPHY_SETTINGS: TypographySettings = {
  outputFontFamily: "",
  outputFontSize: 0,
  inputFontFamily: "",
  inputFontSize: 0,
};

export const MIN_FONT_SIZE = 11;
export const MAX_FONT_SIZE = 28;
const FALLBACK_PROSE_FONT = "var(--b3-font-family-protyle, var(--b3-font-family))";
const FALLBACK_FONT_SIZE = 15;

export function normalizeFontSizeInput(raw: string | number | undefined | null): number {
  if (raw === undefined || raw === null || raw === "") return 0;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, Math.round(n)));
}

function buildFontStack(customFont: string, editorFont?: string): string {
  const cleanCustom = customFont.trim();
  if (cleanCustom) {
    return `${cleanCustom}, ${FALLBACK_PROSE_FONT}`;
  }
  const cleanEditor = (editorFont || "").trim();
  if (cleanEditor) {
    const safeEditor = cleanEditor.includes(",") || cleanEditor.includes('"')
      ? cleanEditor
      : `"${cleanEditor}"`;
    return `${safeEditor}, ${FALLBACK_PROSE_FONT}`;
  }
  return FALLBACK_PROSE_FONT;
}

function resolveFontSizePx(customSize: number, editorSize?: number): string {
  if (Number.isFinite(customSize) && customSize > 0) {
    const clamped = Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, Math.round(customSize)));
    return `${clamped}px`;
  }
  if (typeof editorSize === "number" && Number.isFinite(editorSize) && editorSize >= 10 && editorSize <= 32) {
    return `${Math.round(editorSize)}px`;
  }
  return `${FALLBACK_FONT_SIZE}px`;
}

/**
 * Resolves effective CSS font/size values for output prose and composer textarea.
 * Empty font family or 0 font size automatically inherits SiYuan's main editor settings.
 */
export function resolveTypographyVars(
  settings: TypographySettings,
  editor: SiYuanEditorTypography = {},
): ResolvedTypographyVars {
  return {
    outputFont: buildFontStack(settings.outputFontFamily, editor.fontFamily),
    outputSize: resolveFontSizePx(settings.outputFontSize, editor.fontSize),
    inputFont: buildFontStack(settings.inputFontFamily, editor.fontFamily),
    inputSize: resolveFontSizePx(settings.inputFontSize, editor.fontSize),
  };
}
