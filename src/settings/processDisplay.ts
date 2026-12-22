export type ProcessDisplayMode = "collapsed" | "latest" | "expanded" | "hidden";

export const DEFAULT_PROCESS_DISPLAY_MODE: ProcessDisplayMode = "collapsed";

export interface ProcessDisplayModeOption {
  value: ProcessDisplayMode;
  label: string;
  description: string;
}

export const PROCESS_DISPLAY_MODE_OPTIONS: readonly ProcessDisplayModeOption[] = [
  {
    value: "collapsed",
    label: "显示每步（默认折叠）",
    description: "按顺序列出思考与步骤，默认折叠",
  },
  {
    value: "latest",
    label: "仅显最新一步（聚合）",
    description: "单行展示当前步骤，完成后聚合",
  },
  {
    value: "expanded",
    label: "完整展开",
    description: "默认展开全部思考与步骤",
  },
  {
    value: "hidden",
    label: "隐藏",
    description: "隐藏思考与步骤，仅看最终回答",
  },
];

export function normalizeProcessDisplayMode(value: unknown): ProcessDisplayMode {
  if (
    value === "collapsed" ||
    value === "latest" ||
    value === "expanded" ||
    value === "hidden"
  ) {
    return value;
  }
  return DEFAULT_PROCESS_DISPLAY_MODE;
}

export function shouldDefaultOpenThought(mode: ProcessDisplayMode): boolean {
  return mode === "expanded";
}

export function shouldDefaultOpenToolGroup(mode: ProcessDisplayMode): boolean {
  return mode === "expanded";
}

export interface ProcessBundleSummaryInput {
  thoughtCount: number;
  totalThoughtChars: number;
  totalTools: number;
  doneTools: number;
  failedTools: number;
  isStreaming: boolean;
  latestKind: "thought" | "tools";
  latestThoughtChars?: number;
  latestActiveToolLabel?: string;
  latestLastToolLabel?: string;
}

export interface ProcessBundleSummary {
  label: string;
  meta: string;
  status: "running" | "ok" | "error";
}

export function summarizeProcessBundle(
  input: ProcessBundleSummaryInput,
): ProcessBundleSummary {
  const {
    thoughtCount,
    totalThoughtChars,
    totalTools,
    doneTools,
    failedTools,
    isStreaming,
    latestKind,
    latestThoughtChars = 0,
    latestActiveToolLabel,
    latestLastToolLabel,
  } = input;

  if (isStreaming) {
    if (latestKind === "thought") {
      const metaParts: string[] = [];
      if (latestThoughtChars > 0) metaParts.push(`${latestThoughtChars} 字`);
      if (totalTools > 0) metaParts.push(`已完成 ${doneTools} 步`);
      else if (thoughtCount > 1) metaParts.push(`第 ${thoughtCount} 段`);
      return {
        label: "正在思考",
        meta: metaParts.join(" · "),
        status: "running",
      };
    }

    if (latestActiveToolLabel) {
      return {
        label: `正在执行 · ${latestActiveToolLabel}`,
        meta: totalTools > 1 ? `${doneTools}/${totalTools} 步` : "",
        status: "running",
      };
    }

    return {
      label: latestLastToolLabel
        ? `已完成 · ${latestLastToolLabel}`
        : `已完成 ${totalTools} 个步骤`,
      meta: totalTools > 1 ? `${doneTools}/${totalTools} 步` : "",
      status: failedTools > 0 ? "error" : "running",
    };
  }

  if (thoughtCount > 0 && totalTools > 0) {
    return {
      label: failedTools > 0 ? `思考与执行过程（${failedTools} 项异常）` : "思考与执行过程",
      meta: `${thoughtCount} 段思考 · ${totalTools} 个步骤`,
      status: failedTools > 0 ? "error" : "ok",
    };
  }

  if (thoughtCount > 0) {
    return {
      label: "思考过程",
      meta:
        thoughtCount > 1
          ? `${thoughtCount} 段 · ${totalThoughtChars} 字`
          : `${totalThoughtChars} 字`,
      status: "ok",
    };
  }

  return {
    label:
      failedTools > 0
        ? `已执行 ${totalTools} 个步骤（${failedTools} 项异常）`
        : `已完成 ${totalTools} 个步骤`,
    meta: "",
    status: failedTools > 0 ? "error" : "ok",
  };
}
