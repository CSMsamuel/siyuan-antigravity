export interface RawAcpConfigOption {
  id: string;
  name: string;
  category?: string;
  type: string;
  currentValue: string;
  options: Array<{ value: string; name: string; description?: string }>;
}

export interface LocalizedConfigChoice {
  value: string;
  label: string;
}

export interface LocalizedComposerOption {
  id: string;
  tooltip: string;
  currentValue: string;
  choices: LocalizedConfigChoice[];
}

const MODE_LABELS: Record<string, string> = {
  default: "Default",
  plan: "Plan",
};

const MODE_DESCRIPTIONS: Record<string, string> = {
  default: "默认模式：直接对话与执行",
  plan: "规划模式：先出方案再执行",
};

/**
 * Adapts ACP `configOptions` for the SiYuan sidebar composer bar:
 * - Preserves compact English labels (model names, Low/Medium/High/Extra, Default/Plan)
 * - Uses concise Chinese tooltips
 * - Filters out `accept-edits` (local code-repo file auto-approval, irrelevant to SiYuan MCP).
 */
export function localizeComposerConfigOptions(
  options: readonly RawAcpConfigOption[],
): LocalizedComposerOption[] {
  const order = ["model", "thought_level", "mode"];
  const sorted = [...options].sort((a, b) => {
    const ia = order.indexOf(a.id);
    const ib = order.indexOf(b.id);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  const result: LocalizedComposerOption[] = [];

  for (const opt of sorted) {
    if (opt.id === "model") {
      result.push({
        id: opt.id,
        tooltip: "切换模型",
        currentValue: opt.currentValue,
        choices: opt.options.map((c) => ({ value: c.value, label: c.name })),
      });
      continue;
    }

    if (opt.id === "thought_level") {
      result.push({
        id: opt.id,
        tooltip: "思考强度",
        currentValue: opt.currentValue,
        choices: opt.options.map((c) => ({ value: c.value, label: c.name })),
      });
      continue;
    }

    if (opt.id === "mode") {
      const filtered = opt.options.filter((c) => c.value !== "accept-edits");
      const effectiveChoices = filtered.length > 0 ? filtered : opt.options;
      const mappedCurrent =
        opt.currentValue === "accept-edits" &&
        effectiveChoices.some((c) => c.value === "default")
          ? "default"
          : opt.currentValue;

      result.push({
        id: opt.id,
        tooltip: MODE_DESCRIPTIONS[mappedCurrent] || "切换对话模式",
        currentValue: mappedCurrent,
        choices: effectiveChoices.map((c) => ({
          value: c.value,
          label: MODE_LABELS[c.value] || c.name,
        })),
      });
      continue;
    }

    result.push({
      id: opt.id,
      tooltip: opt.name,
      currentValue: opt.currentValue,
      choices: opt.options.map((c) => ({ value: c.value, label: c.name })),
    });
  }

  return result;
}

export interface ComposerControlState {
  model: {
    currentValue: string;
    currentLabel: string;
    choices: LocalizedConfigChoice[];
  } | null;
  thoughtLevel: {
    currentValue: string;
    currentLabel: string;
    choices: LocalizedConfigChoice[];
  } | null;
  mode: {
    currentValue: string;
    currentLabel: string;
    isPlan: boolean;
    tooltip: string;
    choices: Array<{ value: string; label: string; description: string }>;
  } | null;
}

/**
 * Builds the structured state for the VS Code Antigravity-style compact composer bar:
 * - Single unified Model + dynamic Thinking Level selector (handles 0, 2, 3, or 4+ effort levels)
 * - Compact Mode icon state (Default / Plan)
 */
export function buildComposerControlState(
  options: readonly RawAcpConfigOption[],
): ComposerControlState {
  const localized = localizeComposerConfigOptions(options);
  const modelOpt = localized.find((o) => o.id === "model");
  const thoughtOpt = localized.find((o) => o.id === "thought_level");
  const modeOpt = localized.find((o) => o.id === "mode");

  const model =
    modelOpt && modelOpt.choices.length > 0
      ? {
          currentValue: modelOpt.currentValue,
          currentLabel:
            modelOpt.choices.find((c) => c.value === modelOpt.currentValue)?.label ||
            modelOpt.currentValue ||
            "Model",
          choices: modelOpt.choices,
        }
      : null;

  const thoughtLevel =
    thoughtOpt && thoughtOpt.choices.length > 0
      ? {
          currentValue: thoughtOpt.currentValue,
          currentLabel:
            thoughtOpt.choices.find((c) => c.value === thoughtOpt.currentValue)?.label ||
            thoughtOpt.currentValue,
          choices: thoughtOpt.choices,
        }
      : null;

  const mode =
    modeOpt && modeOpt.choices.length > 0
      ? {
          currentValue: modeOpt.currentValue,
          currentLabel:
            modeOpt.choices.find((c) => c.value === modeOpt.currentValue)?.label ||
            modeOpt.currentValue,
          isPlan: modeOpt.currentValue === "plan",
          tooltip: MODE_DESCRIPTIONS[modeOpt.currentValue] || "切换对话模式",
          choices: modeOpt.choices.map((c) => ({
            value: c.value,
            label: c.label,
            description:
              c.value === "plan"
                ? "先出计划，确认后执行"
                : c.value === "default"
                  ? "直接对话与执行"
                  : "",
          })),
        }
      : null;

  return { model, thoughtLevel, mode };
}
