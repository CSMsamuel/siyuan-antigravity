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
        this.settings = {
          ...DEFAULT_SETTINGS,
          ...raw,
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

    this.settings = {
      ...this.settings,
      ...partial,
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
