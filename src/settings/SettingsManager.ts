import type { Plugin } from "siyuan";
import {
  DEFAULT_DESKTOP_NOTIFICATION_MODE,
  DEFAULT_PERMISSION_POLICY,
  DEFAULT_SEND_SHORTCUT,
  DEFAULT_WIDE_MAX_WIDTH,
  type DesktopNotificationMode,
  normalizeCustomInstructions,
  normalizeDesktopNotificationMode,
  normalizePermissionPolicy,
  normalizeSendShortcut,
  normalizeWideMaxWidth,
  normalizeWorkspaceDirList,
  type PermissionPolicyMode,
  type SendShortcutMode,
  type WideMaxWidthMode,
} from "./preferences";
import {
  DEFAULT_PROCESS_DISPLAY_MODE,
  normalizeProcessDisplayMode,
  type ProcessDisplayMode,
} from "./processDisplay";
import {
  type CustomQuickPrompt,
  normalizeCustomQuickPrompts,
} from "../ui/quickPrompts";
import { DEFAULT_TYPOGRAPHY_SETTINGS, type TypographySettings } from "./typography";

export interface PluginSettings extends TypographySettings {
  agyPath: string;
  workingDir: string;
  defaultWorkspaceDirs: string[];
  recentWorkspaceDirs: string[];
  autoConnect: boolean;
  /** @deprecated Migrated into permissionPolicy; kept synced for backwards compatibility. */
  autoApproveReadOnlySiYuanMcp: boolean;
  permissionPolicy: PermissionPolicyMode;
  sendShortcut: SendShortcutMode;
  desktopNotifications: DesktopNotificationMode;
  wideMaxWidth: WideMaxWidthMode;
  customInstructions: string;
  customQuickPrompts: CustomQuickPrompt[];
  processDisplayMode: ProcessDisplayMode;
  preferredModel: string;
  preferredThoughtLevel: string;
  preferredMode: string;
}

export const DEFAULT_SETTINGS: PluginSettings = {
  agyPath: "",
  workingDir: "",
  defaultWorkspaceDirs: [],
  recentWorkspaceDirs: [],
  autoConnect: true,
  autoApproveReadOnlySiYuanMcp: true,
  permissionPolicy: DEFAULT_PERMISSION_POLICY,
  sendShortcut: DEFAULT_SEND_SHORTCUT,
  desktopNotifications: DEFAULT_DESKTOP_NOTIFICATION_MODE,
  wideMaxWidth: DEFAULT_WIDE_MAX_WIDTH,
  customInstructions: "",
  customQuickPrompts: [],
  processDisplayMode: DEFAULT_PROCESS_DISPLAY_MODE,
  preferredModel: "",
  preferredThoughtLevel: "",
  preferredMode: "",
  ...DEFAULT_TYPOGRAPHY_SETTINGS,
};

const STORAGE_NAME = "settings.json";
type SettingsListener = (settings: PluginSettings) => void;

export class SettingsManager {
  private settings: PluginSettings = { ...DEFAULT_SETTINGS };
  private listeners = new Set<SettingsListener>();

  constructor(private readonly plugin: Plugin) {}

  subscribe(listener: SettingsListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snapshot = this.get();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  async load(): Promise<PluginSettings> {
    try {
      const stored = await this.plugin.loadData(STORAGE_NAME);
      if (stored && typeof stored === "object") {
        const raw = stored as Partial<PluginSettings>;
        const policy = normalizePermissionPolicy(
          raw.permissionPolicy,
          raw.autoApproveReadOnlySiYuanMcp,
        );
        const migratedDefaultDirs = Array.isArray(raw.defaultWorkspaceDirs)
          ? normalizeWorkspaceDirList(raw.defaultWorkspaceDirs)
          : typeof raw.workingDir === "string" && raw.workingDir.trim()
            ? normalizeWorkspaceDirList([raw.workingDir.trim()])
            : [];
        const recentDirs = normalizeWorkspaceDirList(
          [...(Array.isArray(raw.recentWorkspaceDirs) ? raw.recentWorkspaceDirs : []), ...migratedDefaultDirs],
          8,
        );
        this.settings = {
          ...DEFAULT_SETTINGS,
          ...raw,
          workingDir: migratedDefaultDirs[0] || "",
          defaultWorkspaceDirs: migratedDefaultDirs,
          recentWorkspaceDirs: recentDirs,
          permissionPolicy: policy,
          autoApproveReadOnlySiYuanMcp: policy !== "ask_all",
          sendShortcut: normalizeSendShortcut(raw.sendShortcut),
          desktopNotifications: normalizeDesktopNotificationMode(raw.desktopNotifications),
          wideMaxWidth: normalizeWideMaxWidth(raw.wideMaxWidth),
          customInstructions: normalizeCustomInstructions(raw.customInstructions),
          customQuickPrompts: normalizeCustomQuickPrompts(raw.customQuickPrompts),
          processDisplayMode: normalizeProcessDisplayMode(raw.processDisplayMode),
        };
      }
    } catch {
      this.settings = { ...DEFAULT_SETTINGS };
    }
    this.emit();
    return this.get();
  }

  get(): PluginSettings {
    return { ...this.settings };
  }

  async update(partial: Partial<PluginSettings>): Promise<PluginSettings> {
    const nextPolicy =
      partial.permissionPolicy !== undefined
        ? normalizePermissionPolicy(partial.permissionPolicy)
        : partial.autoApproveReadOnlySiYuanMcp !== undefined
          ? normalizePermissionPolicy(undefined, partial.autoApproveReadOnlySiYuanMcp)
          : this.settings.permissionPolicy;

    const nextDefaultDirs =
      partial.defaultWorkspaceDirs !== undefined
        ? normalizeWorkspaceDirList(partial.defaultWorkspaceDirs)
        : partial.workingDir !== undefined
          ? partial.workingDir.trim()
            ? normalizeWorkspaceDirList([
                partial.workingDir.trim(),
                ...this.settings.defaultWorkspaceDirs.slice(1),
              ])
            : []
          : this.settings.defaultWorkspaceDirs;
    const nextRecentDirs =
      partial.recentWorkspaceDirs !== undefined
        ? normalizeWorkspaceDirList(partial.recentWorkspaceDirs, 8)
        : normalizeWorkspaceDirList([...nextDefaultDirs, ...this.settings.recentWorkspaceDirs], 8);

    this.settings = {
      ...this.settings,
      ...partial,
      workingDir: nextDefaultDirs[0] || "",
      defaultWorkspaceDirs: nextDefaultDirs,
      recentWorkspaceDirs: nextRecentDirs,
      permissionPolicy: nextPolicy,
      autoApproveReadOnlySiYuanMcp: nextPolicy !== "ask_all",
      sendShortcut: normalizeSendShortcut(partial.sendShortcut ?? this.settings.sendShortcut),
      desktopNotifications: normalizeDesktopNotificationMode(
        partial.desktopNotifications ?? this.settings.desktopNotifications,
      ),
      wideMaxWidth: normalizeWideMaxWidth(partial.wideMaxWidth ?? this.settings.wideMaxWidth),
      customInstructions: normalizeCustomInstructions(
        partial.customInstructions ?? this.settings.customInstructions,
      ),
      customQuickPrompts: normalizeCustomQuickPrompts(
        partial.customQuickPrompts ?? this.settings.customQuickPrompts,
      ),
      processDisplayMode: normalizeProcessDisplayMode(
        partial.processDisplayMode ?? this.settings.processDisplayMode,
      ),
    };
    await this.plugin.saveData(STORAGE_NAME, this.settings);
    this.emit();
    return this.get();
  }

  async resetTypography(): Promise<PluginSettings> {
    return this.update({ ...DEFAULT_TYPOGRAPHY_SETTINGS });
  }
}
