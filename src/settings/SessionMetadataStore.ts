import type { Plugin } from "siyuan";

export interface TurnTimestampEntry {
  userAt?: number;
  assistantAt?: number;
}

export interface PersistedPrefixMessage {
  role: "user" | "assistant";
  text: string;
  createdAt: number;
  completedAt?: number;
  attachedChips?: Array<{ blockId: string; label: string; kind: "block" | "document" | "selection" }>;
  attachedFiles?: Array<{ name: string; path?: string; ext?: string; sizeBytes?: number }>;
  targetHint?: string;
}

export interface SessionMetadataState {
  customTitles: Record<string, string>;
  pinnedIds: string[];
  turnTimestamps: Record<string, TurnTimestampEntry[]>;
  /** Kept conversation prefix messages carried across Rewind/Regenerate so reloads never lose pre-rewind turns. */
  rewindPrefixes: Record<string, PersistedPrefixMessage[]>;
  /** Per-session mounted local workspace folders (empty/omitted means pure SiYuan isolated mode). */
  workspaceDirs: Record<string, string[]>;
}

const DEFAULT_META: SessionMetadataState = {
  customTitles: {},
  pinnedIds: [],
  turnTimestamps: {},
  rewindPrefixes: {},
  workspaceDirs: {},
};

const STORAGE_NAME = "session-meta.json";
type MetaListener = (state: SessionMetadataState) => void;

/**
 * Pure metadata core (unit-testable without SiYuan runtime).
 */
export class SessionMetadataCore {
  private state: SessionMetadataState = {
    customTitles: {},
    pinnedIds: [],
    turnTimestamps: {},
    rewindPrefixes: {},
    workspaceDirs: {},
  };

  loadSnapshot(raw: unknown): void {
    if (!raw || typeof raw !== "object") {
      this.state = {
        customTitles: {},
        pinnedIds: [],
        turnTimestamps: {},
        rewindPrefixes: {},
        workspaceDirs: {},
      };
      return;
    }
    const obj = raw as Record<string, unknown>;
    const customTitles: Record<string, string> = {};
    if (obj.customTitles && typeof obj.customTitles === "object") {
      for (const [k, v] of Object.entries(obj.customTitles as Record<string, unknown>)) {
        if (typeof v === "string" && v.trim()) {
          customTitles[k] = v.trim();
        }
      }
    }
    const pinnedIds = Array.isArray(obj.pinnedIds)
      ? [...new Set(obj.pinnedIds.filter((id): id is string => typeof id === "string" && id.length > 0))]
      : [];
    const turnTimestamps: Record<string, TurnTimestampEntry[]> = {};
    if (obj.turnTimestamps && typeof obj.turnTimestamps === "object") {
      for (const [sid, list] of Object.entries(obj.turnTimestamps as Record<string, unknown>)) {
        if (!Array.isArray(list) || !sid) continue;
        const cleaned = list
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
          .map((item) => ({
            userAt:
              typeof item.userAt === "number" && Number.isFinite(item.userAt) && item.userAt > 0
                ? item.userAt
                : undefined,
            assistantAt:
              typeof item.assistantAt === "number" &&
              Number.isFinite(item.assistantAt) &&
              item.assistantAt > 0
                ? item.assistantAt
                : undefined,
          }));
        if (cleaned.length > 0) {
          turnTimestamps[sid] = cleaned;
        }
      }
    }
    const rewindPrefixes: Record<string, PersistedPrefixMessage[]> = {};
    if (obj.rewindPrefixes && typeof obj.rewindPrefixes === "object") {
      for (const [sid, list] of Object.entries(obj.rewindPrefixes as Record<string, unknown>)) {
        if (!Array.isArray(list) || !sid) continue;
        const cleaned = list
          .filter(
            (item): item is Record<string, unknown> =>
              Boolean(item && typeof item === "object") &&
              (item.role === "user" || item.role === "assistant") &&
              typeof item.text === "string",
          )
          .map((item) => ({
            role: item.role as "user" | "assistant",
            text: String(item.text),
            createdAt: typeof item.createdAt === "number" && item.createdAt > 0 ? item.createdAt : 0,
            completedAt:
              typeof item.completedAt === "number" && item.completedAt > 0
                ? item.completedAt
                : undefined,
            attachedChips: Array.isArray(item.attachedChips)
              ? (item.attachedChips as PersistedPrefixMessage["attachedChips"])
              : undefined,
            attachedFiles: Array.isArray(item.attachedFiles)
              ? (item.attachedFiles as PersistedPrefixMessage["attachedFiles"])
              : undefined,
            targetHint: typeof item.targetHint === "string" ? item.targetHint : undefined,
          }));
        if (cleaned.length > 0) {
          rewindPrefixes[sid] = cleaned;
        }
      }
    }
    const workspaceDirs: Record<string, string[]> = {};
    if (obj.workspaceDirs && typeof obj.workspaceDirs === "object") {
      for (const [sid, list] of Object.entries(obj.workspaceDirs as Record<string, unknown>)) {
        if (!Array.isArray(list) || !sid) continue;
        const cleaned = [
          ...new Set(
            list.filter((d): d is string => typeof d === "string" && d.trim().length > 0).map((d) => d.trim()),
          ),
        ];
        if (cleaned.length > 0) {
          workspaceDirs[sid] = cleaned;
        }
      }
    }
    this.state = { customTitles, pinnedIds, turnTimestamps, rewindPrefixes, workspaceDirs };
  }

  getSnapshot(): SessionMetadataState {
    const turnTimestamps: Record<string, TurnTimestampEntry[]> = {};
    for (const [sid, list] of Object.entries(this.state.turnTimestamps)) {
      turnTimestamps[sid] = list.map((e) => ({ ...e }));
    }
    const rewindPrefixes: Record<string, PersistedPrefixMessage[]> = {};
    for (const [sid, list] of Object.entries(this.state.rewindPrefixes)) {
      rewindPrefixes[sid] = list.map((m) => ({ ...m }));
    }
    const workspaceDirs: Record<string, string[]> = {};
    for (const [sid, list] of Object.entries(this.state.workspaceDirs)) {
      workspaceDirs[sid] = [...list];
    }
    return {
      customTitles: { ...this.state.customTitles },
      pinnedIds: [...this.state.pinnedIds],
      turnTimestamps,
      rewindPrefixes,
      workspaceDirs,
    };
  }

  getCustomTitle(sessionId: string): string | undefined {
    return this.state.customTitles[sessionId];
  }

  getDisplayTitle(sessionId: string | null, fallbackTitle?: string): string {
    if (sessionId && this.state.customTitles[sessionId]) {
      return this.state.customTitles[sessionId];
    }
    return (fallbackTitle || "").trim() || "新对话";
  }

  setCustomTitle(sessionId: string, title: string): void {
    const clean = title.trim();
    const nextTitles = { ...this.state.customTitles };
    if (clean) {
      nextTitles[sessionId] = clean;
    } else {
      delete nextTitles[sessionId];
    }
    this.state = {
      ...this.state,
      customTitles: nextTitles,
    };
  }

  isPinned(sessionId: string): boolean {
    return this.state.pinnedIds.includes(sessionId);
  }

  togglePin(sessionId: string): boolean {
    const exists = this.state.pinnedIds.includes(sessionId);
    const pinnedIds = exists
      ? this.state.pinnedIds.filter((id) => id !== sessionId)
      : [sessionId, ...this.state.pinnedIds];
    this.state = {
      ...this.state,
      pinnedIds,
    };
    return !exists;
  }

  removeSession(sessionId: string): void {
    const nextTitles = { ...this.state.customTitles };
    delete nextTitles[sessionId];
    const nextTs = { ...this.state.turnTimestamps };
    delete nextTs[sessionId];
    const nextPrefixes = { ...this.state.rewindPrefixes };
    delete nextPrefixes[sessionId];
    const nextWorkspaces = { ...this.state.workspaceDirs };
    delete nextWorkspaces[sessionId];
    this.state = {
      customTitles: nextTitles,
      pinnedIds: this.state.pinnedIds.filter((id) => id !== sessionId),
      turnTimestamps: nextTs,
      rewindPrefixes: nextPrefixes,
      workspaceDirs: nextWorkspaces,
    };
  }

  getWorkspaceDirs(sessionId: string): string[] {
    const list = this.state.workspaceDirs[sessionId];
    return list ? [...list] : [];
  }

  setWorkspaceDirs(sessionId: string, dirs: string[]): void {
    if (!sessionId) return;
    const nextWorkspaces = { ...this.state.workspaceDirs };
    const cleaned = [...new Set(dirs.map((d) => d.trim()).filter(Boolean))];
    if (cleaned.length > 0) {
      nextWorkspaces[sessionId] = cleaned;
    } else {
      delete nextWorkspaces[sessionId];
    }
    this.state = {
      ...this.state,
      workspaceDirs: nextWorkspaces,
    };
  }

  getRewindPrefix(sessionId: string): PersistedPrefixMessage[] {
    const list = this.state.rewindPrefixes[sessionId];
    return list ? list.map((m) => ({ ...m })) : [];
  }

  setRewindPrefix(sessionId: string, messages: PersistedPrefixMessage[]): void {
    if (!sessionId) return;
    const nextPrefixes = { ...this.state.rewindPrefixes };
    if (messages.length > 0) {
      nextPrefixes[sessionId] = messages.map((m) => ({ ...m }));
    } else {
      delete nextPrefixes[sessionId];
    }
    this.state = {
      ...this.state,
      rewindPrefixes: nextPrefixes,
    };
  }

  getTurnTimestamps(sessionId: string): TurnTimestampEntry[] {
    const list = this.state.turnTimestamps[sessionId];
    return list ? list.map((e) => ({ ...e })) : [];
  }

  setTurnTimestamps(sessionId: string, entries: TurnTimestampEntry[]): void {
    if (!sessionId) return;
    const nextTs = { ...this.state.turnTimestamps };
    const cleaned = entries.filter((e) => (e.userAt && e.userAt > 0) || (e.assistantAt && e.assistantAt > 0));
    if (cleaned.length > 0) {
      nextTs[sessionId] = cleaned.map((e) => ({
        userAt: e.userAt && e.userAt > 0 ? e.userAt : undefined,
        assistantAt: e.assistantAt && e.assistantAt > 0 ? e.assistantAt : undefined,
      }));
    } else {
      delete nextTs[sessionId];
    }
    this.state = {
      ...this.state,
      turnTimestamps: nextTs,
    };
  }

  migrateSession(oldSessionId: string, newSessionId: string): boolean {
    if (!oldSessionId || !newSessionId || oldSessionId === newSessionId) return false;
    let changed = false;
    const nextTitles = { ...this.state.customTitles };
    if (nextTitles[oldSessionId]) {
      if (!nextTitles[newSessionId]) {
        nextTitles[newSessionId] = nextTitles[oldSessionId];
      }
      delete nextTitles[oldSessionId];
      changed = true;
    }
    let nextPinned = this.state.pinnedIds;
    if (nextPinned.includes(oldSessionId)) {
      nextPinned = [
        ...new Set(nextPinned.map((id) => (id === oldSessionId ? newSessionId : id))),
      ];
      changed = true;
    }
    const nextTs = { ...this.state.turnTimestamps };
    if (nextTs[oldSessionId]) {
      if (!nextTs[newSessionId]) {
        nextTs[newSessionId] = nextTs[oldSessionId];
      }
      delete nextTs[oldSessionId];
      changed = true;
    }
    const nextPrefixes = { ...this.state.rewindPrefixes };
    if (nextPrefixes[oldSessionId]) {
      if (!nextPrefixes[newSessionId]) {
        nextPrefixes[newSessionId] = nextPrefixes[oldSessionId];
      }
      delete nextPrefixes[oldSessionId];
      changed = true;
    }
    const nextWorkspaces = { ...this.state.workspaceDirs };
    if (nextWorkspaces[oldSessionId]) {
      if (!nextWorkspaces[newSessionId]) {
        nextWorkspaces[newSessionId] = nextWorkspaces[oldSessionId];
      }
      delete nextWorkspaces[oldSessionId];
      changed = true;
    }
    if (changed) {
      this.state = {
        customTitles: nextTitles,
        pinnedIds: nextPinned,
        turnTimestamps: nextTs,
        rewindPrefixes: nextPrefixes,
        workspaceDirs: nextWorkspaces,
      };
    }
    return changed;
  }

  sortSessions<T extends { sessionId: string; updatedAt?: string }>(sessions: T[]): T[] {
    const pinnedSet = new Set(this.state.pinnedIds);
    return [...sessions].sort((a, b) => {
      const aPin = pinnedSet.has(a.sessionId) ? 1 : 0;
      const bPin = pinnedSet.has(b.sessionId) ? 1 : 0;
      if (aPin !== bPin) return bPin - aPin;
      const aTime = a.updatedAt ? Date.parse(a.updatedAt) : 0;
      const bTime = b.updatedAt ? Date.parse(b.updatedAt) : 0;
      return bTime - aTime;
    });
  }
}

export class SessionMetadataStore {
  private readonly core = new SessionMetadataCore();
  private readonly plugin: Plugin;
  private listeners = new Set<MetaListener>();

  constructor(plugin: Plugin) {
    this.plugin = plugin;
  }

  subscribe(listener: MetaListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.core.getSnapshot();
    for (const l of this.listeners) {
      l(snap);
    }
  }

  async load(): Promise<SessionMetadataState> {
    try {
      const data = await this.plugin.loadData(STORAGE_NAME);
      this.core.loadSnapshot(data ?? DEFAULT_META);
    } catch {
      this.core.loadSnapshot(DEFAULT_META);
    }
    this.emit();
    return this.core.getSnapshot();
  }

  private async persist(): Promise<void> {
    const snap = this.core.getSnapshot();
    await this.plugin.saveData(STORAGE_NAME, snap);
    this.emit();
  }

  getCustomTitle(sessionId: string): string | undefined {
    return this.core.getCustomTitle(sessionId);
  }

  getDisplayTitle(sessionId: string | null, fallbackTitle?: string): string {
    return this.core.getDisplayTitle(sessionId, fallbackTitle);
  }

  isPinned(sessionId: string): boolean {
    return this.core.isPinned(sessionId);
  }

  sortSessions<T extends { sessionId: string; updatedAt?: string }>(sessions: T[]): T[] {
    return this.core.sortSessions(sessions);
  }

  async setCustomTitle(sessionId: string, title: string): Promise<void> {
    this.core.setCustomTitle(sessionId, title);
    await this.persist();
  }

  async togglePin(sessionId: string): Promise<boolean> {
    const pinned = this.core.togglePin(sessionId);
    await this.persist();
    return pinned;
  }

  async removeSession(sessionId: string): Promise<void> {
    this.core.removeSession(sessionId);
    await this.persist();
  }

  async migrateSession(oldSessionId: string, newSessionId: string): Promise<void> {
    if (this.core.migrateSession(oldSessionId, newSessionId)) {
      await this.persist();
    }
  }

  getTurnTimestamps(sessionId: string): TurnTimestampEntry[] {
    return this.core.getTurnTimestamps(sessionId);
  }

  async setTurnTimestamps(sessionId: string, entries: TurnTimestampEntry[]): Promise<void> {
    this.core.setTurnTimestamps(sessionId, entries);
    await this.persist();
  }

  getRewindPrefix(sessionId: string): PersistedPrefixMessage[] {
    return this.core.getRewindPrefix(sessionId);
  }

  async setRewindPrefix(sessionId: string, messages: PersistedPrefixMessage[]): Promise<void> {
    this.core.setRewindPrefix(sessionId, messages);
    await this.persist();
  }

  getWorkspaceDirs(sessionId: string): string[] {
    return this.core.getWorkspaceDirs(sessionId);
  }

  async setWorkspaceDirs(sessionId: string, dirs: string[]): Promise<void> {
    this.core.setWorkspaceDirs(sessionId, dirs);
    await this.persist();
  }
}
