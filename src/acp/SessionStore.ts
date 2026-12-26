import { isPlanAllCompleted } from "./artifactService.ts";
import type { OnboardingIssueKind } from "./authService.ts";

export type ConnectionState = "disconnected" | "connecting" | "connected" | "error";

export type SessionPermissionPolicy =
  | "ask_all"
  | "siyuan_readonly"
  | "siyuan_readwrite"
  | "allow_all";

export interface AcpConfigOptionChoice {
  value: string;
  name: string;
  description?: string;
}

export interface AcpConfigOption {
  id: string;
  name: string;
  category?: string;
  type: string;
  currentValue: string;
  options: AcpConfigOptionChoice[];
}

export interface ToolCallItem {
  toolCallId: string;
  title: string;
  name?: string;
  kind?: string;
  status: string;
  rawInput?: unknown;
  rawOutput?: unknown;
}

export type AssistantSegment =
  | { kind: "thought"; id: string; text: string }
  | { kind: "tools"; id: string; toolCallIds: string[] }
  | { kind: "text"; id: string; text: string };

export interface AttachedChipSummary {
  blockId: string;
  label: string;
  kind: "block" | "document" | "selection";
}

export interface AttachedFileSummary {
  name: string;
  path?: string;
  ext?: string;
  sizeBytes?: number;
}

export interface SubagentItem {
  id: string;
  role: string;
  typeName?: string;
  status: "running" | "waiting" | "completed" | "failed" | "stopped" | "killed";
  taskPreview?: string;
}

export interface BackgroundWaitState {
  kind: "subagent" | "workflow" | "command" | "schedule";
  label: string;
  items: string[];
}

export interface AttachedImageSummary {
  name: string;
  dataUrl: string;
}

export interface AttachedImagePayload {
  name: string;
  mimeType: string;
  base64Data: string;
  dataUrl: string;
  sizeBytes?: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  /** Exact full prompt text sent to ACP (including injected SiYuan context) for clean regenerate/rewind */
  fullPromptText?: string;
  thoughtText: string;
  toolCalls: ToolCallItem[];
  /** Chronologically ordered segments for accurate interleaved Thought -> Tools -> Stage Text -> Tools -> Answer */
  segments?: AssistantSegment[];
  attachedChips?: AttachedChipSummary[];
  attachedFiles?: AttachedFileSummary[];
  attachedImages?: AttachedImageSummary[];
  attachedImagePayloads?: AttachedImagePayload[];
  targetHint?: string;
  status: "streaming" | "completed" | "cancelled" | "error";
  errorMessage?: string;
  createdAt: number;
  completedAt?: number;
}

export interface PermissionOption {
  optionId: string;
  name: string;
  kind?: string;
}

export interface PendingPermission {
  id: string;
  sessionId: string;
  headline: string;
  summary?: string;
  badge?: string;
  detail: string;
  isSiYuanMcp?: boolean;
  allowOptionId?: string;
  options: PermissionOption[];
  resolve: (optionId: string | null) => void;
}

export interface ElicitationChoice {
  value: string;
  title: string;
  description?: string;
}

export interface ElicitationField {
  key: string;
  type: "single_select" | "multi_select" | "text" | "number" | "boolean";
  title: string;
  description?: string;
  required: boolean;
  defaultValue?: string | number | boolean | string[];
  choices?: ElicitationChoice[];
  isInteger?: boolean;
}

export interface ElicitationResponsePayload {
  action: "accept" | "decline" | "cancel";
  content?: Record<string, string | number | boolean | string[]>;
}

export interface PendingElicitation {
  id: string;
  sessionId?: string;
  message: string;
  title?: string;
  fields: ElicitationField[];
  resolve: (result: ElicitationResponsePayload) => void;
}

export interface PlanEntryItem {
  content: string;
  status: "pending" | "in_progress" | "completed" | string;
  priority?: string;
}

export interface ActivePlan {
  planId: string;
  entries: PlanEntryItem[];
  markdown?: string;
}

export interface QueuedPromptItem {
  id: string;
  displayUserText: string;
  fullPromptText: string;
  attachedChips?: AttachedChipSummary[];
  attachedFiles?: AttachedFileSummary[];
  targetHint?: string;
  images?: AttachedImagePayload[];
}

export interface SessionSummary {
  sessionId: string;
  title?: string;
  updatedAt?: string;
  cwd?: string;
  additionalDirectories?: string[];
}

export interface SessionState {
  connectionState: ConnectionState;
  connectionError: string | null;
  agentName: string;
  agentVersion: string;
  accountTier: string;
  accountEmail: string | null;
  onboardingIssue: OnboardingIssueKind | null;
  sessionId: string | null;
  sessionTitle: string;
  isRunning: boolean;
  usage: { used: number; size: number } | null;
  activePlan: ActivePlan | null;
  compactionNotice: string | null;
  focusStatus: string | null;
  subagents: SubagentItem[];
  backgroundWait: BackgroundWaitState | null;
  promptSuggestions: string[];
  configOptions: AcpConfigOption[];
  availableCommands: Array<{ name: string; description: string }>;
  messages: ChatMessage[];
  pendingPermissions: PendingPermission[];
  pendingElicitations: PendingElicitation[];
  queuedPrompts: QueuedPromptItem[];
  savedSessions: SessionSummary[];
  permissionPolicy: SessionPermissionPolicy;
  sessionAllowSiYuanWrites: boolean;
  workspaceDirs: string[];
  runningSessionIds: string[];
  pendingAttentionSessionIds: string[];
  cachedSessionTitles: Record<string, string>;
}

interface SessionBucket {
  sessionId: string | null;
  sessionTitle: string;
  isRunning: boolean;
  isLoadingHistory: boolean;
  usage: { used: number; size: number } | null;
  activePlan: ActivePlan | null;
  compactionNotice: string | null;
  focusStatus: string | null;
  subagents: SubagentItem[];
  backgroundWait: BackgroundWaitState | null;
  promptSuggestions: string[];
  configOptions: AcpConfigOption[];
  availableCommands: Array<{ name: string; description: string }>;
  messages: ChatMessage[];
  activeAssistantId: string | null;
  pendingPermissions: PendingPermission[];
  pendingElicitations: PendingElicitation[];
  queuedPrompts: QueuedPromptItem[];
  permissionPolicy: SessionPermissionPolicy;
  sessionAllowSiYuanWrites: boolean;
  workspaceDirs: string[];
}

function cloneConfigOptions(opts?: readonly AcpConfigOption[]): AcpConfigOption[] {
  if (!opts || opts.length === 0) return [];
  return opts.map((o) => ({
    ...o,
    options: o.options.map((c) => ({ ...c })),
  }));
}

function createEmptyBucket(
  sessionId: string | null,
  defaults?: {
    title?: string;
    configOptions?: AcpConfigOption[];
    availableCommands?: Array<{ name: string; description: string }>;
    permissionPolicy?: SessionPermissionPolicy;
    workspaceDirs?: string[];
  },
): SessionBucket {
  return {
    sessionId,
    sessionTitle: defaults?.title ?? "新对话",
    isRunning: false,
    isLoadingHistory: false,
    usage: null,
    activePlan: null,
    compactionNotice: null,
    focusStatus: null,
    subagents: [],
    backgroundWait: null,
    promptSuggestions: [],
    configOptions: cloneConfigOptions(defaults?.configOptions),
    availableCommands: defaults?.availableCommands ? [...defaults.availableCommands] : [],
    messages: [],
    activeAssistantId: null,
    pendingPermissions: [],
    pendingElicitations: [],
    queuedPrompts: [],
    permissionPolicy: defaults?.permissionPolicy ?? "siyuan_readonly",
    sessionAllowSiYuanWrites: false,
    workspaceDirs: defaults?.workspaceDirs ? [...defaults.workspaceDirs] : [],
  };
}

/**
 * Strips legacy internal wrapper tags (`<previous_conversation_history>`, `<user_custom_instructions>`,
 * `<session_workspace_folders>`) from replayed `user_message_chunk` payloads so user bubbles stay clean.
 */
export function sanitizeReplayedUserText(raw: string): string {
  if (!raw) return "";
  const cleaned = raw
    .replace(/<previous_conversation_history>[\s\S]*?<\/previous_conversation_history>\s*/gi, "")
    .replace(/<user_custom_instructions>[\s\S]*?<\/user_custom_instructions>\s*/gi, "")
    .replace(/<session_workspace_folders>[\s\S]*?<\/session_workspace_folders>\s*/gi, "")
    .trim();
  return cleaned || raw.trim();
}

type Listener = (state: SessionState) => void;

export class SessionStore {
  private connectionState: ConnectionState = "disconnected";
  private connectionError: string | null = null;
  private agentName = "Antigravity";
  private agentVersion = "";
  private accountTier = "";
  private accountEmail: string | null = null;
  private onboardingIssue: OnboardingIssueKind | null = null;
  private savedSessions: SessionSummary[] = [];
  private globalConfigOptions: AcpConfigOption[] = [];
  private globalAvailableCommands: Array<{ name: string; description: string }> = [];
  private defaultPermissionPolicy: SessionPermissionPolicy = "siyuan_readonly";
  private defaultWorkspaceDirs: string[] = [];

  private activeSessionId: string | null = null;
  private sessions = new Map<string, SessionBucket>();
  private defaultBucket: SessionBucket = createEmptyBucket(null);
  private cachedState: SessionState;

  private listeners = new Set<Listener>();
  private idCounter = 0;

  constructor() {
    this.cachedState = this.buildProjectedState();
  }

  private getActiveBucket(): SessionBucket {
    if (this.activeSessionId) {
      const existing = this.sessions.get(this.activeSessionId);
      if (existing) return existing;
    }
    return this.defaultBucket;
  }

  private resolveBucket(targetSessionId?: string | null): SessionBucket {
    if (targetSessionId && (this.activeSessionId !== null || this.sessions.has(targetSessionId))) {
      let bucket = this.sessions.get(targetSessionId);
      if (!bucket) {
        bucket = createEmptyBucket(targetSessionId, {
          configOptions: this.globalConfigOptions,
          availableCommands: this.globalAvailableCommands,
          permissionPolicy: this.defaultPermissionPolicy,
          workspaceDirs: this.defaultWorkspaceDirs,
        });
        this.sessions.set(targetSessionId, bucket);
      }
      return bucket;
    }
    return this.getActiveBucket();
  }

  private isBucketActive(bucket: SessionBucket): boolean {
    if (this.activeSessionId) {
      return bucket.sessionId === this.activeSessionId;
    }
    return bucket === this.defaultBucket;
  }

  private buildProjectedState(): SessionState {
    const active = this.getActiveBucket();
    const runningSessionIds: string[] = [];
    const pendingAttentionSessionIds: string[] = [];
    const cachedSessionTitles: Record<string, string> = {};

    for (const [sid, bucket] of this.sessions) {
      if (bucket.isRunning) runningSessionIds.push(sid);
      if (bucket.pendingPermissions.length > 0 || bucket.pendingElicitations.length > 0) {
        pendingAttentionSessionIds.push(sid);
      }
      if (bucket.sessionTitle) {
        cachedSessionTitles[sid] = bucket.sessionTitle;
      }
    }

    return {
      connectionState: this.connectionState,
      connectionError: this.connectionError,
      agentName: this.agentName,
      agentVersion: this.agentVersion,
      accountTier: this.accountTier,
      accountEmail: this.accountEmail,
      onboardingIssue: this.onboardingIssue,
      sessionId: active.sessionId,
      sessionTitle: active.sessionTitle,
      isRunning: active.isRunning,
      usage: active.usage,
      activePlan: active.activePlan,
      compactionNotice: active.compactionNotice,
      focusStatus: active.focusStatus,
      subagents: active.subagents,
      backgroundWait: active.backgroundWait,
      promptSuggestions: active.promptSuggestions,
      configOptions:
        active.configOptions.length > 0 ? active.configOptions : this.globalConfigOptions,
      availableCommands:
        active.availableCommands.length > 0
          ? active.availableCommands
          : this.globalAvailableCommands,
      messages: active.messages,
      pendingPermissions: active.pendingPermissions,
      pendingElicitations: active.pendingElicitations,
      queuedPrompts: active.queuedPrompts,
      savedSessions: this.savedSessions,
      permissionPolicy: active.permissionPolicy,
      sessionAllowSiYuanWrites: active.sessionAllowSiYuanWrites,
      workspaceDirs: [...active.workspaceDirs],
      runningSessionIds,
      pendingAttentionSessionIds,
      cachedSessionTitles,
    };
  }

  getState(): SessionState {
    return this.cachedState;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    this.cachedState = this.buildProjectedState();
    for (const listener of this.listeners) {
      listener(this.cachedState);
    }
  }

  private nextId(prefix: string): string {
    this.idCounter += 1;
    return `${prefix}_${Date.now()}_${this.idCounter}`;
  }

  hasSession(sessionId: string): boolean {
    return this.sessions.has(sessionId);
  }

  isSessionRunning(sessionId: string): boolean {
    return Boolean(this.sessions.get(sessionId)?.isRunning);
  }

  getSessionAllowSiYuanWrites(sessionId?: string | null): boolean {
    return this.resolveBucket(sessionId).sessionAllowSiYuanWrites;
  }

  setDefaultPermissionPolicy(policy: SessionPermissionPolicy): void {
    this.defaultPermissionPolicy = policy === "allow_all" ? "siyuan_readonly" : policy;
    if (this.activeSessionId === null) {
      this.defaultBucket.permissionPolicy = this.defaultPermissionPolicy;
      this.emit();
    }
  }

  getSessionPermissionPolicy(sessionId?: string | null): SessionPermissionPolicy {
    return this.resolveBucket(sessionId).permissionPolicy;
  }

  setSessionPermissionPolicy(policy: SessionPermissionPolicy, targetSessionId?: string): void {
    const bucket = this.resolveBucket(targetSessionId);
    if (bucket.permissionPolicy === policy) return;
    bucket.permissionPolicy = policy;
    if (this.isBucketActive(bucket)) {
      this.emit();
    }
  }

  setDefaultWorkspaceDirs(dirs: readonly string[]): void {
    this.defaultWorkspaceDirs = [...dirs];
    if (this.activeSessionId === null) {
      this.defaultBucket.workspaceDirs = [...dirs];
      this.emit();
    }
  }

  getSessionWorkspaceDirs(sessionId?: string | null): string[] {
    return [...this.resolveBucket(sessionId).workspaceDirs];
  }

  setSessionWorkspaceDirs(dirs: readonly string[], targetSessionId?: string): void {
    const bucket = this.resolveBucket(targetSessionId);
    const next = [...dirs];
    if (
      bucket.workspaceDirs.length === next.length &&
      bucket.workspaceDirs.every((v, idx) => v === next[idx])
    ) {
      return;
    }
    bucket.workspaceDirs = next;
    if (this.isBucketActive(bucket)) {
      this.emit();
    }
  }

  getSessionConfigOptions(sessionId?: string | null): AcpConfigOption[] {
    const bucket = this.resolveBucket(sessionId);
    return bucket.configOptions.length > 0 ? bucket.configOptions : this.globalConfigOptions;
  }

  getLatestAssistantPreview(sessionId?: string | null): string {
    const msgs = this.resolveBucket(sessionId).messages;
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === "assistant" && msgs[i].text.trim()) {
        return msgs[i].text.trim().slice(0, 200);
      }
    }
    return "";
  }

  getActiveAssistantMessage(targetSessionId?: string | null): ChatMessage | null {
    const bucket = this.resolveBucket(targetSessionId);
    if (!bucket.activeAssistantId) return null;
    return bucket.messages.find((m) => m.id === bucket.activeAssistantId) ?? null;
  }

  setFocusStatus(status: string | null, targetSessionId?: string | null): void {
    const bucket = this.resolveBucket(targetSessionId);
    const next = status && status.trim() ? status.trim() : null;
    if (bucket.focusStatus === next) return;
    bucket.focusStatus = next;
    if (this.isBucketActive(bucket)) {
      this.emit();
    }
  }

  resetActiveAssistantForRetry(targetSessionId?: string | null): void {
    const bucket = this.resolveBucket(targetSessionId);
    if (!bucket.activeAssistantId) return;
    const targetId = bucket.activeAssistantId;
    bucket.messages = bucket.messages.map((m) =>
      m.id === targetId
        ? {
            ...m,
            text: "",
            thoughtText: "",
            toolCalls: [],
            segments: [],
            errorMessage: undefined,
            status: "streaming" as const,
          }
        : m,
    );
    bucket.focusStatus = null;
    bucket.backgroundWait = null;
    if (this.isBucketActive(bucket)) {
      this.emit();
    }
  }

  setSessionLoadingHistory(loading: boolean, targetSessionId?: string): void {
    const bucket = this.resolveBucket(targetSessionId);
    bucket.isLoadingHistory = loading;
  }

  /**
   * Exports per-turn real timestamps for persistence in `SessionMetadataStore`,
   * because ACP `session/load` replay chunks do not include message timestamps.
   */
  exportTurnTimestamps(targetSessionId?: string): Array<{ userAt?: number; assistantAt?: number }> {
    const msgs = this.resolveBucket(targetSessionId).messages;
    const turns: Array<{ userAt?: number; assistantAt?: number }> = [];
    let current: { userAt?: number; assistantAt?: number } | null = null;

    for (const m of msgs) {
      if (m.role === "user") {
        current = { userAt: m.createdAt > 0 ? m.createdAt : undefined };
        turns.push(current);
      } else if (m.role === "assistant") {
        const ts =
          m.completedAt && m.completedAt > 0
            ? m.completedAt
            : m.createdAt > 0
              ? m.createdAt
              : undefined;
        if (current) {
          current.assistantAt = ts;
        } else {
          turns.push({ assistantAt: ts });
        }
      }
    }
    return turns;
  }

  switchToSession(sessionId: string): boolean {
    if (!this.sessions.has(sessionId)) return false;
    if (this.activeSessionId !== sessionId) {
      this.activeSessionId = sessionId;
      this.emit();
    }
    return true;
  }

  removeCachedSession(sessionId: string): void {
    const bucket = this.sessions.get(sessionId);
    if (!bucket) return;
    this.sessions.delete(sessionId);
    if (this.activeSessionId === sessionId) {
      this.activeSessionId = null;
    }
    this.emit();
  }

  setConnectionState(connectionState: ConnectionState, connectionError: string | null = null): void {
    this.connectionState = connectionState;
    this.connectionError = connectionError;
    if (connectionState === "connected") {
      this.onboardingIssue = null;
    }
    if (connectionState !== "connected") {
      for (const bucket of this.sessions.values()) {
        bucket.isRunning = false;
        bucket.compactionNotice = null;
        bucket.focusStatus = null;
        bucket.backgroundWait = null;
      }
      this.defaultBucket.isRunning = false;
      this.defaultBucket.compactionNotice = null;
      this.defaultBucket.focusStatus = null;
      this.defaultBucket.backgroundWait = null;
    }
    this.emit();
  }

  setAgentInfo(agentName: string, agentVersion = ""): void {
    this.agentName = agentName;
    this.agentVersion = agentVersion;
    this.emit();
  }

  setOnboardingIssue(issue: OnboardingIssueKind | null): void {
    if (this.onboardingIssue === issue) return;
    this.onboardingIssue = issue;
    this.emit();
  }

  setAccountEmail(email: string | null): void {
    const clean = email && email.trim() ? email.trim() : null;
    if (this.accountEmail === clean) return;
    this.accountEmail = clean;
    this.emit();
  }

  setSessionInitialized(params: {
    sessionId: string;
    configOptions?: AcpConfigOption[];
    accountTier?: string;
    resetMessages?: boolean;
    title?: string;
    permissionPolicy?: SessionPermissionPolicy;
    workspaceDirs?: string[];
  }): void {
    const prevActive = this.getActiveBucket();
    if (params.configOptions && this.globalConfigOptions.length === 0) {
      this.globalConfigOptions = cloneConfigOptions(params.configOptions);
    }
    if (params.accountTier !== undefined) {
      this.accountTier = params.accountTier;
    }

    let target: SessionBucket;
    if (params.resetMessages) {
      target = createEmptyBucket(params.sessionId, {
        title: params.title ?? "新对话",
        configOptions: params.configOptions ?? this.globalConfigOptions,
        availableCommands: this.globalAvailableCommands,
        permissionPolicy: params.permissionPolicy ?? this.defaultPermissionPolicy,
        workspaceDirs: params.workspaceDirs ?? this.defaultWorkspaceDirs,
      });
    } else {
      // Carry over kept messages, title, per-session policy, and workspaces when rewinding
      target = {
        ...prevActive,
        sessionId: params.sessionId,
        sessionTitle: params.title ?? prevActive.sessionTitle,
        configOptions: cloneConfigOptions(params.configOptions ?? prevActive.configOptions),
        permissionPolicy: params.permissionPolicy ?? prevActive.permissionPolicy,
        workspaceDirs: params.workspaceDirs ? [...params.workspaceDirs] : [...prevActive.workspaceDirs],
        activeAssistantId: null,
        isRunning: false,
        compactionNotice: null,
        focusStatus: null,
        backgroundWait: null,
        promptSuggestions: [],
      };
    }

    this.sessions.set(params.sessionId, target);
    this.activeSessionId = params.sessionId;
    this.emit();
  }

  setSessionAllowSiYuanWrites(allowed: boolean, targetSessionId?: string): void {
    const bucket = this.resolveBucket(targetSessionId);
    if (bucket.sessionAllowSiYuanWrites === allowed) return;
    bucket.sessionAllowSiYuanWrites = allowed;
    if (this.isBucketActive(bucket)) {
      this.emit();
    }
  }

  dismissActivePlan(targetSessionId?: string): void {
    const bucket = this.resolveBucket(targetSessionId);
    if (!bucket.activePlan) return;
    bucket.activePlan = null;
    if (this.isBucketActive(bucket)) {
      this.emit();
    }
  }

  setConfigOptions(configOptions: AcpConfigOption[], targetSessionId?: string): void {
    const cloned = cloneConfigOptions(configOptions);
    if (this.globalConfigOptions.length === 0) {
      this.globalConfigOptions = cloneConfigOptions(cloned);
    }
    const bucket = this.resolveBucket(targetSessionId);
    bucket.configOptions = cloned;
    if (this.isBucketActive(bucket)) {
      this.emit();
    }
  }

  updateConfigOptionValue(configId: string, value: string, targetSessionId?: string): void {
    const bucket = this.resolveBucket(targetSessionId);
    const source =
      bucket.configOptions.length > 0 ? bucket.configOptions : cloneConfigOptions(this.globalConfigOptions);
    bucket.configOptions = source.map((opt) =>
      opt.id === configId ? { ...opt, currentValue: value } : opt,
    );
    if (this.isBucketActive(bucket)) {
      this.emit();
    }
  }

  setSavedSessions(sessions: SessionSummary[]): void {
    this.savedSessions = sessions;
    this.emit();
  }

  beginUserTurn(
    userText: string,
    attachedChips?: AttachedChipSummary[],
    targetHint?: string,
    attachedImages?: AttachedImageSummary[],
    fullPromptText?: string,
    attachedImagePayloads?: AttachedImagePayload[],
    targetSessionId?: string,
    attachedFiles?: AttachedFileSummary[],
  ): string {
    const bucket = this.resolveBucket(targetSessionId);
    const now = Date.now();
    const userMsg: ChatMessage = {
      id: this.nextId("user"),
      role: "user",
      text: userText,
      fullPromptText: fullPromptText ?? userText,
      thoughtText: "",
      toolCalls: [],
      attachedChips,
      attachedFiles,
      attachedImages,
      attachedImagePayloads,
      targetHint,
      status: "completed",
      createdAt: now,
    };
    const assistantMsg: ChatMessage = {
      id: this.nextId("asst"),
      role: "assistant",
      text: "",
      thoughtText: "",
      toolCalls: [],
      segments: [],
      status: "streaming",
      createdAt: now,
    };
    bucket.activeAssistantId = assistantMsg.id;
    bucket.isRunning = true;
    bucket.focusStatus = null;
    bucket.backgroundWait = null;
    bucket.promptSuggestions = [];
    bucket.subagents = [];
    // Clear previous turn's fully completed plan checklist automatically when starting a new turn;
    // keep incomplete plans in case the user is continuing an interrupted multi-step task.
    if (isPlanAllCompleted(bucket.activePlan)) {
      bucket.activePlan = null;
    }
    bucket.messages = [...bucket.messages, userMsg, assistantMsg];
    this.emit();
    return assistantMsg.id;
  }

  addSystemNotice(text: string, targetSessionId?: string): void {
    const bucket = this.resolveBucket(targetSessionId);
    const msg: ChatMessage = {
      id: this.nextId("sys"),
      role: "system",
      text,
      thoughtText: "",
      toolCalls: [],
      status: "completed",
      createdAt: Date.now(),
    };
    bucket.messages = [...bucket.messages, msg];
    if (this.isBucketActive(bucket)) {
      this.emit();
    }
  }

  enqueueQueuedPrompt(item: Omit<QueuedPromptItem, "id">, targetSessionId?: string): string {
    const bucket = this.resolveBucket(targetSessionId);
    const id = this.nextId("queue");
    bucket.queuedPrompts = [...bucket.queuedPrompts, { ...item, id }];
    if (this.isBucketActive(bucket)) {
      this.emit();
    }
    return id;
  }

  removeQueuedPrompt(id: string, targetSessionId?: string): void {
    const bucket = this.resolveBucket(targetSessionId);
    const next = bucket.queuedPrompts.filter((q) => q.id !== id);
    if (next.length === bucket.queuedPrompts.length) return;
    bucket.queuedPrompts = next;
    if (this.isBucketActive(bucket)) {
      this.emit();
    }
  }

  shiftQueuedPrompt(targetSessionId?: string): QueuedPromptItem | null {
    const bucket = this.resolveBucket(targetSessionId);
    if (bucket.queuedPrompts.length === 0) return null;
    const [first, ...rest] = bucket.queuedPrompts;
    bucket.queuedPrompts = rest;
    if (this.isBucketActive(bucket)) {
      this.emit();
    }
    return first;
  }

  clearQueuedPrompts(targetSessionId?: string): void {
    if (targetSessionId) {
      const bucket = this.sessions.get(targetSessionId);
      if (!bucket || bucket.queuedPrompts.length === 0) return;
      bucket.queuedPrompts = [];
      if (this.isBucketActive(bucket)) this.emit();
      return;
    }
    let changed = false;
    for (const bucket of this.sessions.values()) {
      if (bucket.queuedPrompts.length > 0) {
        bucket.queuedPrompts = [];
        changed = true;
      }
    }
    if (this.defaultBucket.queuedPrompts.length > 0) {
      this.defaultBucket.queuedPrompts = [];
      changed = true;
    }
    if (changed) this.emit();
  }

  private ensureActiveAssistantMessage(bucket: SessionBucket): string {
    if (bucket.activeAssistantId) {
      const exists = bucket.messages.some((m) => m.id === bucket.activeAssistantId);
      if (exists) return bucket.activeAssistantId;
    }
    const assistantMsg: ChatMessage = {
      id: this.nextId("asst"),
      role: "assistant",
      text: "",
      thoughtText: "",
      toolCalls: [],
      segments: [],
      status: "streaming",
      // Never stamp replayed history messages with Date.now(); real timestamps are hydrated on finalize
      createdAt: bucket.isLoadingHistory ? 0 : Date.now(),
    };
    bucket.activeAssistantId = assistantMsg.id;
    bucket.messages = [...bucket.messages, assistantMsg];
    return assistantMsg.id;
  }

  private mutateActiveAssistant(
    bucket: SessionBucket,
    updater: (msg: ChatMessage) => ChatMessage,
  ): void {
    const targetId = this.ensureActiveAssistantMessage(bucket);
    bucket.messages = bucket.messages.map((m) => (m.id === targetId ? updater(m) : m));
  }

  /**
   * Pure reducer for incoming ACP `session/update` notifications, isolated per sessionId
   * so background sessions continue streaming cleanly while viewing other conversations.
   */
  applySessionUpdate(update: Record<string, any>, targetSessionId?: string): void {
    if (!update || typeof update !== "object") return;
    const kind = String(update.sessionUpdate || "");
    const bucket = this.resolveBucket(targetSessionId);
    const active = this.isBucketActive(bucket);

    switch (kind) {
      case "agent_message_chunk": {
        const chunkText = extractTextFromContent(update.content);
        if (chunkText) {
          this.mutateActiveAssistant(bucket, (msg) => {
            const segs = [...(msg.segments || [])];
            const last = segs[segs.length - 1];
            let nextText: string;
            if (last && last.kind === "text") {
              segs[segs.length - 1] = { ...last, text: last.text + chunkText };
              nextText = msg.text + chunkText;
            } else {
              segs.push({ kind: "text", id: this.nextId("seg_txt"), text: chunkText });
              nextText = msg.text ? `${msg.text.trimEnd()}\n\n${chunkText}` : chunkText;
            }
            return {
              ...msg,
              text: nextText,
              segments: segs,
            };
          });
          if (active) this.emit();
        }
        break;
      }

      case "agent_thought_chunk": {
        const thoughtText = extractTextFromContent(update.content);
        if (thoughtText) {
          this.mutateActiveAssistant(bucket, (msg) => {
            const segs = [...(msg.segments || [])];
            const last = segs[segs.length - 1];
            if (last && last.kind === "thought") {
              segs[segs.length - 1] = { ...last, text: last.text + thoughtText };
            } else {
              segs.push({ kind: "thought", id: this.nextId("seg_thk"), text: thoughtText });
            }
            return {
              ...msg,
              thoughtText: msg.thoughtText + thoughtText,
              segments: segs,
            };
          });
          if (active) this.emit();
        }
        break;
      }

      case "user_message_chunk": {
        const userText = extractTextFromContent(update.content);
        if (userText) {
          const prevAsstId = bucket.activeAssistantId;
          bucket.activeAssistantId = null;
          const baseMessages = prevAsstId
            ? bucket.messages.map((m) =>
                m.id === prevAsstId && m.status === "streaming"
                  ? { ...m, status: "completed" as const, completedAt: m.completedAt || m.createdAt }
                  : m,
              )
            : bucket.messages;

          const last = baseMessages[baseMessages.length - 1];
          if (last && last.role === "user" && !bucket.isRunning) {
            const nextFull = (last.fullPromptText ?? last.text) + userText;
            const nextVisible = sanitizeReplayedUserText(nextFull);
            bucket.messages = baseMessages.map((m, i) =>
              i === baseMessages.length - 1
                ? { ...m, text: nextVisible, fullPromptText: nextFull }
                : m,
            );
          } else {
            const visible = sanitizeReplayedUserText(userText);
            const rawTs = extractUpdateTimestamp(update);
            bucket.messages = [
              ...baseMessages,
              {
                id: this.nextId("user"),
                role: "user",
                text: visible,
                fullPromptText: userText,
                thoughtText: "",
                toolCalls: [],
                status: "completed",
                createdAt: rawTs ?? (bucket.isLoadingHistory ? 0 : Date.now()),
              },
            ];
          }
          if (active) this.emit();
        }
        break;
      }

      case "tool_call":
      case "tool_call_update": {
        const toolCallId = String(update.toolCallId || this.nextId("tool"));
        this.mutateActiveAssistant(bucket, (msg) => {
          const idx = msg.toolCalls.findIndex((t) => t.toolCallId === toolCallId);
          const nextItem: ToolCallItem = {
            toolCallId,
            title: String(update.title ?? (idx >= 0 ? msg.toolCalls[idx].title : update.name ?? "Tool")),
            name: update.name ?? (idx >= 0 ? msg.toolCalls[idx].name : undefined),
            kind: update.kind ?? (idx >= 0 ? msg.toolCalls[idx].kind : undefined),
            status: String(update.status ?? (idx >= 0 ? msg.toolCalls[idx].status : "in_progress")),
            rawInput:
              update.rawInput !== undefined
                ? update.rawInput
                : idx >= 0
                  ? msg.toolCalls[idx].rawInput
                  : undefined,
            rawOutput:
              update.rawOutput !== undefined
                ? update.rawOutput
                : extractToolContentText(update.content) ??
                  (idx >= 0 ? msg.toolCalls[idx].rawOutput : undefined),
          };
          const toolCalls =
            idx >= 0
              ? msg.toolCalls.map((t, i) => (i === idx ? nextItem : t))
              : [...msg.toolCalls, nextItem];

          const segs = [...(msg.segments || [])];
          const alreadyInSeg = segs.some(
            (s) => s.kind === "tools" && s.toolCallIds.includes(toolCallId),
          );
          if (!alreadyInSeg) {
            const last = segs[segs.length - 1];
            if (last && last.kind === "tools") {
              segs[segs.length - 1] = {
                ...last,
                toolCallIds: [...last.toolCallIds, toolCallId],
              };
            } else {
              segs.push({
                kind: "tools",
                id: this.nextId("seg_tls"),
                toolCallIds: [toolCallId],
              });
            }
          }

          return { ...msg, toolCalls, segments: segs };
        });

        // Mirror `update_steps` / `update_focus` tool calls into live UI status cards
        const toolName = String(update.name || "").toLowerCase();
        const rawIn =
          update.rawInput && typeof update.rawInput === "object"
            ? (update.rawInput as Record<string, any>)
            : undefined;
        if (toolName === "update_steps" && Array.isArray(rawIn?.steps)) {
          const entries = normalizePlanEntries(rawIn.steps);
          bucket.activePlan = entries.length > 0 ? { planId: "update_steps", entries } : null;
        } else if (toolName === "update_focus" && typeof rawIn?.focus === "string") {
          bucket.focusStatus = rawIn.focus.trim() || null;
        }

        // Recompute live background-wait indicator (subagents / workflows / background commands)
        this.refreshBackgroundWait(bucket);

        if (active) this.emit();
        break;
      }

      case "plan": {
        const entries = normalizePlanEntries(update.entries);
        bucket.activePlan = entries.length > 0 ? { planId: "default", entries } : null;
        if (active) this.emit();
        break;
      }

      case "plan_update": {
        const plan = update.plan;
        if (plan && typeof plan === "object") {
          const planId = String(plan.planId || "default");
          if (plan.type === "items" || Array.isArray(plan.entries)) {
            const entries = normalizePlanEntries(plan.entries);
            bucket.activePlan = entries.length > 0 ? { planId, entries } : null;
            if (active) this.emit();
          } else if (plan.type === "markdown") {
            const md = String(plan.markdown ?? plan.content ?? "").trim();
            bucket.activePlan = md ? { planId, entries: [], markdown: md } : null;
            if (active) this.emit();
          }
        }
        break;
      }

      case "plan_removed": {
        const planId = String(update.planId || "");
        if (bucket.activePlan && (!planId || bucket.activePlan.planId === planId)) {
          bucket.activePlan = null;
          if (active) this.emit();
        }
        break;
      }

      case "compaction_update": {
        const status = String(update.status || "").toLowerCase();
        if (status === "in_progress" || status === "running" || status === "started" || status === "pending") {
          bucket.compactionNotice = "正在压缩对话上下文…";
          if (active) this.emit();
        } else if (status === "completed" || status === "done" || status === "succeeded") {
          bucket.compactionNotice = null;
          this.addSystemNotice("上下文已自动压缩为检查点，已释放更多对话空间。", bucket.sessionId || undefined);
        } else if (status === "failed" || status === "error") {
          const err = update.error ? `：${String(update.error)}` : "";
          bucket.compactionNotice = null;
          this.addSystemNotice(`上下文压缩失败${err}`, bucket.sessionId || undefined);
        } else {
          bucket.compactionNotice = null;
          if (active) this.emit();
        }
        break;
      }

      case "notice": {
        const title = String(update.title || "").trim();
        const desc = typeof update.description === "string" ? update.description.trim() : "";
        const text = title && desc ? `${title}：${desc}` : title || desc;
        if (text) {
          this.addSystemNotice(text, bucket.sessionId || undefined);
        }
        break;
      }

      case "usage_update": {
        if (typeof update.used === "number" && typeof update.size === "number") {
          bucket.usage = { used: update.used, size: update.size };
          if (active) this.emit();
        }
        break;
      }

      case "session_info_update": {
        if (typeof update.title === "string" && update.title.trim()) {
          bucket.sessionTitle = update.title.trim();
          this.emit();
        }
        break;
      }

      case "available_commands_update": {
        if (Array.isArray(update.availableCommands)) {
          const cmds = update.availableCommands.map((c: any) => ({
            name: String(c.name || ""),
            description: String(c.description || ""),
          }));
          this.globalAvailableCommands = cmds;
          bucket.availableCommands = cmds;
          if (active) this.emit();
        }
        break;
      }

      case "config_option_update": {
        if (Array.isArray(update.configOptions)) {
          const cloned = cloneConfigOptions(update.configOptions);
          if (this.globalConfigOptions.length === 0) {
            this.globalConfigOptions = cloneConfigOptions(cloned);
          }
          bucket.configOptions = cloned;
          if (active) this.emit();
        }
        break;
      }

      case "current_mode_update": {
        const modeId = String(
          update.currentModeId ?? update.modeId ?? update.mode ?? "",
        ).trim();
        if (modeId) {
          this.updateConfigOptionValue("mode", modeId, bucket.sessionId || undefined);
        }
        break;
      }

      case "subagent_update": {
        const childId = String(
          update.sessionId ?? update.subagentSessionId ?? update.id ?? "",
        ).trim();
        if (childId) {
          const role = String(
            update.role ?? update.title ?? update.name ?? "子代理",
          ).trim();
          const typeName =
            typeof update.typeName === "string"
              ? update.typeName
              : typeof update.type === "string"
                ? update.type
                : undefined;
          const rawState = String(update.state ?? update.status ?? "running").toLowerCase();
          const status: SubagentItem["status"] =
            rawState === "completed" || rawState === "done" || rawState === "finished"
              ? "completed"
              : rawState === "failed" || rawState === "error"
                ? "failed"
                : rawState === "killed"
                  ? "killed"
                  : rawState === "stopped"
                    ? "stopped"
                    : rawState === "waiting" || rawState === "idle"
                      ? "waiting"
                      : "running";
          const taskPreview =
            typeof update.prompt === "string"
              ? update.prompt.slice(0, 80)
              : typeof update.description === "string"
                ? update.description.slice(0, 80)
                : undefined;

          const existingIdx = bucket.subagents.findIndex((s) => s.id === childId);
          const nextItem: SubagentItem = {
            id: childId,
            role,
            typeName,
            status,
            taskPreview:
              taskPreview ??
              (existingIdx >= 0 ? bucket.subagents[existingIdx].taskPreview : undefined),
          };
          bucket.subagents =
            existingIdx >= 0
              ? bucket.subagents.map((s, i) => (i === existingIdx ? nextItem : s))
              : [...bucket.subagents, nextItem];
          this.refreshBackgroundWait(bucket);
          if (active) this.emit();
        }
        break;
      }

      case "prompt_suggestions_update": {
        const rawList = update.suggestions ?? update.promptSuggestions;
        if (Array.isArray(rawList)) {
          bucket.promptSuggestions = rawList
            .map((item: any) =>
              typeof item === "string"
                ? item.trim()
                : typeof item?.text === "string"
                  ? item.text.trim()
                  : typeof item?.prompt === "string"
                    ? item.prompt.trim()
                    : "",
            )
            .filter(Boolean)
            .slice(0, 4);
          if (active) this.emit();
        }
        break;
      }

      case "compaction_summary_chunk": {
        const txt = extractTextFromContent(update.content ?? update.text);
        if (txt && !bucket.compactionNotice) {
          bucket.compactionNotice = "正在整理压缩摘要…";
          if (active) this.emit();
        }
        break;
      }

      default:
        break;
    }
  }

  private refreshBackgroundWait(bucket: SessionBucket): void {
    if (!bucket.isRunning) {
      bucket.backgroundWait = null;
      return;
    }

    const liveRunningSubagents = bucket.subagents.filter((s) => s.status === "running");
    if (liveRunningSubagents.length > 0) {
      bucket.backgroundWait = {
        kind: "subagent",
        label:
          liveRunningSubagents.length > 1
            ? `正在等待 ${liveRunningSubagents.length} 个后台子代理运行完成`
            : "在完整回答前等待后台子代理运行",
        items: liveRunningSubagents.map((s) =>
          s.typeName ? `${s.role} (${s.typeName})` : s.role,
        ),
      };
      return;
    }

    const activeMsg = bucket.activeAssistantId
      ? bucket.messages.find((m) => m.id === bucket.activeAssistantId)
      : undefined;
    if (!activeMsg || activeMsg.toolCalls.length === 0) {
      bucket.backgroundWait = null;
      return;
    }

    const activeSubagentTools = activeMsg.toolCalls.filter(
      (t) => t.name === "invoke_subagent" && t.status !== "failed" && t.status !== "error",
    );
    const activeWorkflowTools = activeMsg.toolCalls.filter(
      (t) =>
        (t.name === "run_workflow" || t.name === "swarm") &&
        t.status !== "failed" &&
        t.status !== "error",
    );
    const bgCommands = activeMsg.toolCalls.filter((t) => {
      if (t.name !== "run_command" || t.status === "failed" || t.status === "error") return false;
      const out = typeof t.rawOutput === "string" ? t.rawOutput : "";
      return (
        t.status === "in_progress" ||
        t.status === "pending" ||
        /running as a background task|background task/i.test(out)
      );
    });
    const activeSchedules = activeMsg.toolCalls.filter(
      (t) => t.name === "schedule" && t.status !== "failed" && t.status !== "error",
    );

    const lastTool = activeMsg.toolCalls[activeMsg.toolCalls.length - 1];
    const lastIsAsync =
      lastTool &&
      (lastTool.name === "invoke_subagent" ||
        lastTool.name === "run_workflow" ||
        lastTool.name === "swarm" ||
        lastTool.name === "schedule" ||
        bgCommands.some((c) => c.toolCallId === lastTool.toolCallId));

    if (
      activeSubagentTools.length > 0 &&
      (lastIsAsync || activeSubagentTools.some((t) => t.status === "in_progress"))
    ) {
      const items = activeSubagentTools.map((t) => {
        const raw = t.rawInput as Record<string, any> | undefined;
        const role = typeof raw?.Role === "string" ? raw.Role.trim() : "";
        const typeName = typeof raw?.TypeName === "string" ? raw.TypeName.trim() : "";
        if (role && typeName) return `${role} (${typeName})`;
        return role || typeName || "子代理";
      });
      bucket.backgroundWait = {
        kind: "subagent",
        label:
          items.length > 1
            ? `正在等待 ${items.length} 个子代理并行运行完成`
            : "在完整回答前等待后台子代理运行",
        items: items.slice(-4),
      };
      return;
    }

    if (activeWorkflowTools.length > 0 && lastIsAsync) {
      const items = activeWorkflowTools.map((t) => {
        const raw = t.rawInput as Record<string, any> | undefined;
        return String(raw?.Description || raw?.title || raw?.name || "多代理工作流").slice(0, 36);
      });
      bucket.backgroundWait = {
        kind: "workflow",
        label: "正在等待多代理工作流执行完成",
        items: items.slice(-3),
      };
      return;
    }

    if (bgCommands.length > 0 && lastIsAsync) {
      const items = bgCommands.map((t) => {
        const raw = t.rawInput as Record<string, any> | undefined;
        return String(raw?.toolSummary || raw?.CommandLine || "后台进程").slice(0, 40);
      });
      bucket.backgroundWait = {
        kind: "command",
        label: "在完整回答前等待后台进程运行",
        items: items.slice(-3),
      };
      return;
    }

    if (activeSchedules.length > 0 && lastIsAsync) {
      bucket.backgroundWait = {
        kind: "schedule",
        label: "等待定时/后台任务唤醒",
        items: [],
      };
      return;
    }

    bucket.backgroundWait = null;
  }

  /**
   * Marks any replayed streaming messages as completed once `session/load` finishes,
   * and restores persisted real per-turn timestamps (never fabricating "now" for old messages).
   */
  finalizeLoadedSession(
    targetSessionId?: string,
    savedTimestamps?: ReadonlyArray<{ userAt?: number; assistantAt?: number }>,
    savedPrefixMessages?: ReadonlyArray<{
      role: "user" | "assistant";
      text: string;
      createdAt: number;
      completedAt?: number;
      attachedChips?: AttachedChipSummary[];
      attachedFiles?: AttachedFileSummary[];
      targetHint?: string;
    }>,
  ): void {
    const bucket = this.resolveBucket(targetSessionId);
    const wasLoading = bucket.isLoadingHistory;
    bucket.isLoadingHistory = false;
    bucket.activeAssistantId = null;

    const hasStreaming = bucket.messages.some((m) => m.status === "streaming");
    const hasSavedTs = Boolean(savedTimestamps && savedTimestamps.length > 0);
    const hasPrefix = Boolean(savedPrefixMessages && savedPrefixMessages.length > 0);
    if (!hasStreaming && !bucket.isRunning && !hasSavedTs && !hasPrefix && !wasLoading) return;

    bucket.isRunning = false;
    bucket.compactionNotice = null;
    bucket.focusStatus = null;
    bucket.backgroundWait = null;

    // Prepend persisted pre-rewind prefix messages (which ACP only holds in systemPrompt.append)
    const prefixMsgs: ChatMessage[] = hasPrefix
      ? savedPrefixMessages!.map((pm) => ({
          id: this.nextId(pm.role === "user" ? "user" : "asst"),
          role: pm.role,
          text: pm.text,
          fullPromptText: pm.role === "user" ? pm.text : undefined,
          thoughtText: "",
          toolCalls: [],
          segments:
            pm.role === "assistant" && pm.text
              ? [{ kind: "text", id: this.nextId("seg_txt"), text: pm.text }]
              : undefined,
          attachedChips: pm.attachedChips,
          attachedFiles: pm.attachedFiles,
          targetHint: pm.targetHint,
          status: "completed" as const,
          createdAt: pm.createdAt || 0,
          completedAt: pm.completedAt,
        }))
      : [];

    const combined = prefixMsgs.length > 0 ? [...prefixMsgs, ...bucket.messages] : bucket.messages;

    let turnIdx = -1;
    bucket.messages = combined.map((m) => {
      if (m.role === "user") {
        turnIdx += 1;
        const savedUserAt = savedTimestamps?.[turnIdx]?.userAt;
        const nextCreated = m.createdAt > 0 ? m.createdAt : savedUserAt ?? 0;
        return nextCreated !== m.createdAt ? { ...m, createdAt: nextCreated } : m;
      }
      if (m.role === "assistant") {
        const savedAsstAt =
          turnIdx >= 0 ? savedTimestamps?.[turnIdx]?.assistantAt : undefined;
        const nextCreated = m.createdAt > 0 ? m.createdAt : savedAsstAt ?? 0;
        const nextCompleted =
          m.completedAt && m.completedAt > 0
            ? m.completedAt
            : savedAsstAt ?? (m.createdAt > 0 ? m.createdAt : undefined);
        return {
          ...m,
          status: m.status === "streaming" ? ("completed" as const) : m.status,
          createdAt: nextCreated,
          completedAt: nextCompleted,
        };
      }
      return m;
    });
    this.emit();
  }

  finishActiveTurn(
    status: "completed" | "cancelled" | "error",
    errorMessage?: string,
    targetSessionId?: string,
  ): void {
    const bucket = this.resolveBucket(targetSessionId);
    if (bucket.activeAssistantId) {
      const targetId = bucket.activeAssistantId;
      bucket.messages = bucket.messages.map((m) =>
        m.id === targetId
          ? {
              ...m,
              status,
              errorMessage,
              completedAt: Date.now(),
            }
          : m,
      );
    }
    bucket.isRunning = false;
    bucket.compactionNotice = null;
    bucket.focusStatus = null;
    bucket.backgroundWait = null;
    bucket.activeAssistantId = null;
    this.emit();
  }

  enqueuePermission(item: Omit<PendingPermission, "id">): string {
    const bucket = this.resolveBucket(item.sessionId || undefined);
    const id = this.nextId("perm");
    bucket.pendingPermissions = [...bucket.pendingPermissions, { ...item, id }];
    this.emit();
    return id;
  }

  resolvePermission(id: string, optionId: string | null): void {
    const allBuckets = [this.defaultBucket, ...this.sessions.values()];
    for (const bucket of allBuckets) {
      const target = bucket.pendingPermissions.find((p) => p.id === id);
      if (target) {
        bucket.pendingPermissions = bucket.pendingPermissions.filter((p) => p.id !== id);
        this.emit();
        target.resolve(optionId);
        return;
      }
    }
  }

  cancelAllPendingPermissions(targetSessionId?: string): void {
    const targets = targetSessionId
      ? [this.sessions.get(targetSessionId)].filter((b): b is SessionBucket => Boolean(b))
      : [this.defaultBucket, ...this.sessions.values()];

    const removed: PendingPermission[] = [];
    for (const bucket of targets) {
      if (bucket.pendingPermissions.length > 0) {
        removed.push(...bucket.pendingPermissions);
        bucket.pendingPermissions = [];
      }
    }
    if (removed.length === 0) return;
    this.emit();
    for (const p of removed) {
      p.resolve(null);
    }
  }

  enqueueElicitation(item: Omit<PendingElicitation, "id">): string {
    const bucket = this.resolveBucket(item.sessionId);
    const id = this.nextId("elicit");
    bucket.pendingElicitations = [...bucket.pendingElicitations, { ...item, id }];
    this.emit();
    return id;
  }

  resolveElicitation(id: string, payload: ElicitationResponsePayload): void {
    const allBuckets = [this.defaultBucket, ...this.sessions.values()];
    for (const bucket of allBuckets) {
      const target = bucket.pendingElicitations.find((e) => e.id === id);
      if (target) {
        bucket.pendingElicitations = bucket.pendingElicitations.filter((e) => e.id !== id);
        this.emit();
        target.resolve(payload);
        return;
      }
    }
  }

  cancelAllPendingElicitations(targetSessionId?: string): void {
    const targets = targetSessionId
      ? [this.sessions.get(targetSessionId)].filter((b): b is SessionBucket => Boolean(b))
      : [this.defaultBucket, ...this.sessions.values()];

    const removed: PendingElicitation[] = [];
    for (const bucket of targets) {
      if (bucket.pendingElicitations.length > 0) {
        removed.push(...bucket.pendingElicitations);
        bucket.pendingElicitations = [];
      }
    }
    if (removed.length === 0) return;
    this.emit();
    for (const e of removed) {
      e.resolve({ action: "cancel" });
    }
  }

  truncateBeforeMessage(
    messageId: string,
    targetSessionId?: string,
  ): {
    target: ChatMessage | null;
    keptMessages: ChatMessage[];
    removedCount: number;
  } {
    const bucket = this.resolveBucket(targetSessionId);
    const idx = bucket.messages.findIndex((m) => m.id === messageId);
    if (idx < 0) {
      return { target: null, keptMessages: bucket.messages, removedCount: 0 };
    }
    const target = bucket.messages[idx];
    const keptMessages = bucket.messages.slice(0, idx);
    const removedCount = bucket.messages.length - idx;
    bucket.activeAssistantId = null;
    bucket.isRunning = false;
    bucket.activePlan = null;
    bucket.messages = keptMessages;
    this.emit();
    return { target, keptMessages, removedCount };
  }

  findPairedUserMessage(
    assistantMessageId: string,
    targetSessionId?: string,
  ): {
    userMessage: ChatMessage | null;
    userIndex: number;
    hasSubsequentTurns: boolean;
  } {
    const msgs = this.resolveBucket(targetSessionId).messages;
    const asstIdx = msgs.findIndex((m) => m.id === assistantMessageId && m.role === "assistant");
    if (asstIdx < 0) {
      return { userMessage: null, userIndex: -1, hasSubsequentTurns: false };
    }
    let userIdx = -1;
    for (let i = asstIdx - 1; i >= 0; i--) {
      if (msgs[i].role === "user") {
        userIdx = i;
        break;
      }
    }
    if (userIdx < 0) {
      return { userMessage: null, userIndex: -1, hasSubsequentTurns: false };
    }
    const hasSubsequentTurns = msgs
      .slice(asstIdx + 1)
      .some((m) => m.role === "user" || m.role === "assistant");
    return {
      userMessage: msgs[userIdx],
      userIndex: userIdx,
      hasSubsequentTurns,
    };
  }
}

/**
 * Normalizes an ACP `elicitation/create` `requestedSchema` into UI-renderable form fields.
 */
export function parseElicitationSchema(schema: any): {
  title?: string;
  fields: ElicitationField[];
} {
  if (!schema || typeof schema !== "object") {
    return { fields: [] };
  }
  const properties = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
  const requiredSet = new Set<string>(Array.isArray(schema.required) ? schema.required : []);
  const fields: ElicitationField[] = [];

  for (const [key, rawProp] of Object.entries<any>(properties)) {
    if (!rawProp || typeof rawProp !== "object") continue;
    const propType = String(rawProp.type || "string");
    const title = String(rawProp.title || key);
    const description = typeof rawProp.description === "string" ? rawProp.description : undefined;
    const required = requiredSet.has(key);

    if (propType === "array") {
      const items = rawProp.items || {};
      let choices: ElicitationChoice[] = [];
      if (Array.isArray(items.anyOf)) {
        choices = items.anyOf.map((o: any) => ({
          value: String(o.const ?? o.value ?? ""),
          title: String(o.title ?? o.const ?? ""),
          description: typeof o.description === "string" ? o.description : undefined,
        }));
      } else if (Array.isArray(items.enum)) {
        choices = items.enum.map((v: any) => ({ value: String(v), title: String(v) }));
      }
      fields.push({
        key,
        type: "multi_select",
        title,
        description,
        required,
        defaultValue: Array.isArray(rawProp.default) ? rawProp.default.map(String) : [],
        choices,
      });
    } else if (propType === "boolean") {
      fields.push({
        key,
        type: "boolean",
        title,
        description,
        required,
        defaultValue: Boolean(rawProp.default),
      });
    } else if (propType === "number" || propType === "integer") {
      fields.push({
        key,
        type: "number",
        title,
        description,
        required,
        defaultValue: typeof rawProp.default === "number" ? rawProp.default : undefined,
        isInteger: propType === "integer",
      });
    } else {
      let choices: ElicitationChoice[] | undefined;
      if (Array.isArray(rawProp.oneOf) && rawProp.oneOf.length > 0) {
        choices = rawProp.oneOf.map((o: any) => ({
          value: String(o.const ?? o.value ?? ""),
          title: String(o.title ?? o.const ?? ""),
          description: typeof o.description === "string" ? o.description : undefined,
        }));
      } else if (Array.isArray(rawProp.enum) && rawProp.enum.length > 0) {
        choices = rawProp.enum.map((v: any) => ({ value: String(v), title: String(v) }));
      }
      fields.push({
        key,
        type: choices ? "single_select" : "text",
        title,
        description,
        required,
        defaultValue: typeof rawProp.default === "string" ? rawProp.default : undefined,
        choices,
      });
    }
  }

  return {
    title: typeof schema.title === "string" ? schema.title : undefined,
    fields,
  };
}

function normalizePlanEntries(raw: any): PlanEntryItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (e: any) =>
        e &&
        typeof e === "object" &&
        (typeof e.content === "string" || typeof e.title === "string"),
    )
    .map((e: any) => {
      const rawStatus = String(e.status || "pending").toLowerCase();
      const status =
        rawStatus === "done" || rawStatus === "completed"
          ? "completed"
          : rawStatus === "in_progress" || rawStatus === "running"
            ? "in_progress"
            : rawStatus === "skipped"
              ? "skipped"
              : rawStatus === "failed" || rawStatus === "error"
                ? "failed"
                : "pending";
      return {
        content: String(e.content ?? e.title ?? "").trim(),
        status,
        priority: e.priority ? String(e.priority) : undefined,
      };
    })
    .filter((e) => e.content.length > 0);
}

function extractUpdateTimestamp(update: Record<string, any>): number | null {
  const raw = update?.timestamp ?? update?.createdAt ?? update?._meta?.timestamp;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return raw < 1e12 ? raw * 1000 : raw;
  }
  if (typeof raw === "string" && raw.trim()) {
    const parsed = Date.parse(raw);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function extractTextFromContent(content: any): string {
  if (!content) return "";
  if (typeof content === "string") return content;
  if (content.type === "text" && typeof content.text === "string") {
    return content.text;
  }
  if (Array.isArray(content)) {
    return content.map(extractTextFromContent).join("");
  }
  return "";
}

function extractToolContentText(content: any): string | undefined {
  if (!Array.isArray(content) || content.length === 0) return undefined;
  const parts: string[] = [];
  for (const item of content) {
    if (
      item?.type === "content" &&
      item.content?.type === "text" &&
      typeof item.content.text === "string"
    ) {
      parts.push(item.content.text);
    } else if (item?.type === "text" && typeof item.text === "string") {
      parts.push(item.text);
    } else if (item?.type === "diff") {
      parts.push(`[Diff] ${item.path || ""}`);
    }
  }
  return parts.length > 0 ? parts.join("\n") : undefined;
}
