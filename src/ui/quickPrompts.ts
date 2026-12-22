export interface QuickPromptItem {
  id: string;
  title: string;
  description: string;
  prompt: string;
  showOnWelcome?: boolean;
  suggestTargetDir?: boolean;
  isCustom?: boolean;
}

export interface CustomQuickPrompt {
  id: string;
  title: string;
  prompt: string;
}

export const MAX_CUSTOM_QUICK_PROMPTS = 30;

export const QUICK_PROMPTS: QuickPromptItem[] = [
  {
    id: "generate-doc",
    title: "生成思源文档到指定目录",
    description: "将当前对话或附加上下文整理为思源格式文档并写入目标目录",
    prompt:
      "请把我们上面的讨论和提供的上下文，整理成一篇结构清晰、可直接阅读的思源格式文档（含公式与双链引用），并创建到我指定的目标目录中。",
    showOnWelcome: true,
    suggestTargetDir: true,
  },
  {
    id: "summarize-chat",
    title: "总结当前对话要点",
    description: "提炼本轮讨论的关键结论、推导脉络与后续行动项",
    prompt: "请总结我们目前为止的对话内容，提炼核心结论、关键细节与下一步建议。",
    showOnWelcome: false,
  },
  {
    id: "refine-blocks",
    title: "精读并改进附加块",
    description: "分析选中的思源内容块，提炼要点并给出修改建议",
    prompt: "请精读我附加的思源内容块，提炼核心要点、指出可改进之处，并给出更清晰的结构化改写版本。",
    showOnWelcome: true,
  },
  {
    id: "search-related",
    title: "检索思源关联笔记",
    description: "在思源知识库中查找与当前主题相关的已有笔记",
    prompt: "请结合当前讨论的主题，在我的思源笔记库中检索相关的已有笔记和内容块，列出要点并附上思源双链。",
    showOnWelcome: false,
  },
  {
    id: "list-notebooks",
    title: "列出思源笔记本",
    description: "查看工作空间中的全部笔记本及近期文档概览",
    prompt: "列出我思源工作空间里所有的笔记本，并简要统计各自最近的文档。",
    showOnWelcome: true,
  },
];

const BUILTIN_IDS = new Set(QUICK_PROMPTS.map((p) => p.id));

export function isBuiltinQuickPromptId(id: string): boolean {
  return BUILTIN_IDS.has(id);
}

export function normalizeCustomQuickPrompts(raw: unknown): CustomQuickPrompt[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: CustomQuickPrompt[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const title = typeof obj.title === "string" ? obj.title.trim().slice(0, 60) : "";
    const prompt = typeof obj.prompt === "string" ? obj.prompt.trim().slice(0, 4000) : "";
    if (!title || !prompt) continue;

    let id = typeof obj.id === "string" ? obj.id.trim() : "";
    if (!id || BUILTIN_IDS.has(id) || seen.has(id)) {
      id = `custom_${result.length + 1}_${title.slice(0, 8)}`;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    result.push({ id, title, prompt });
    if (result.length >= MAX_CUSTOM_QUICK_PROMPTS) break;
  }

  return result;
}

export function mergeQuickPrompts(
  customPrompts: readonly CustomQuickPrompt[] = [],
): QuickPromptItem[] {
  const builtins: QuickPromptItem[] = QUICK_PROMPTS.map((p) => ({
    ...p,
    isCustom: false,
  }));
  const customs: QuickPromptItem[] = customPrompts.map((c) => ({
    id: c.id,
    title: c.title,
    description: "",
    prompt: c.prompt,
    isCustom: true,
  }));
  return [...builtins, ...customs];
}

export function addCustomQuickPrompt(
  current: readonly CustomQuickPrompt[],
  input: { title: string; prompt: string },
): CustomQuickPrompt[] {
  const title = input.title.trim().slice(0, 60);
  const prompt = input.prompt.trim().slice(0, 4000);
  if (!title || !prompt) return [...current];
  if (current.length >= MAX_CUSTOM_QUICK_PROMPTS) return [...current];
  const id = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  return [...current, { id, title, prompt }];
}

export function updateCustomQuickPrompt(
  current: readonly CustomQuickPrompt[],
  id: string,
  input: { title: string; prompt: string },
): CustomQuickPrompt[] {
  if (isBuiltinQuickPromptId(id)) return [...current];
  const title = input.title.trim().slice(0, 60);
  const prompt = input.prompt.trim().slice(0, 4000);
  if (!title || !prompt) return [...current];
  return current.map((c) => (c.id === id ? { ...c, title, prompt } : c));
}

export function deleteCustomQuickPrompt(
  current: readonly CustomQuickPrompt[],
  id: string,
): CustomQuickPrompt[] {
  if (isBuiltinQuickPromptId(id)) return [...current];
  return current.filter((c) => c.id !== id);
}
