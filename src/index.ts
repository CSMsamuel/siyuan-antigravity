import { getFrontend, openTab, openWindow, Plugin, Setting } from "siyuan";
import { AcpClientService } from "./acp/AcpClientService";
import { detectAgyBinaryStatus, pickLocalDirectory } from "./acp/nodeRuntime";
import { SessionStore } from "./acp/SessionStore";
import { ContextManager } from "./context/ContextManager";
import {
  DESKTOP_NOTIFICATION_OPTIONS,
  normalizeCustomInstructions,
  normalizeDesktopNotificationMode,
  normalizeSendShortcut,
  normalizeWideMaxWidth,
  SEND_SHORTCUT_OPTIONS,
  WIDE_MAX_WIDTH_OPTIONS,
} from "./settings/preferences";
import {
  normalizeProcessDisplayMode,
  PROCESS_DISPLAY_MODE_OPTIONS,
} from "./settings/processDisplay";
import { SessionMetadataStore } from "./settings/SessionMetadataStore";
import { SettingsManager } from "./settings/SettingsManager";
import { normalizeFontSizeInput } from "./settings/typography";
import { SiYuanBridge } from "./siyuan/SiYuanBridge";
import { ChatDockView } from "./ui/ChatDockView";
import { DesktopNotifier } from "./ui/desktopNotifier";
import { openQuickPromptsDialog } from "./ui/QuickPromptsDialog";
import { showToast } from "./ui/toast";

const DOCK_TYPE = "siyuan_antigravity_dock";
const TAB_TYPE = "siyuan_antigravity_tab";
const ICON_ID = "iconAntigravity";

const ICON_SVG = `<symbol id="${ICON_ID}" viewBox="0 0 24 24">
  <path fill="currentColor" d="M12 2L14.6 9.4L22 12L14.6 14.6L12 22L9.4 14.6L2 12L9.4 9.4L12 2Z"/>
</symbol>`;

export default class SiYuanAntigravityPlugin extends Plugin {
  private settingsManager!: SettingsManager;
  private sessionMetaStore!: SessionMetadataStore;
  private store!: SessionStore;
  private acpService!: AcpClientService;
  private bridge!: SiYuanBridge;
  private contextManager!: ContextManager;
  private desktopNotifier!: DesktopNotifier;
  private dockView: ChatDockView | null = null;
  private tabViews = new Map<HTMLElement, { view: ChatDockView; service?: AcpClientService }>();

  private boundBlockIconHandler?: (e: CustomEvent<any>) => void;
  private boundDocTitleHandler?: (e: CustomEvent<any>) => void;
  private boundContentMenuHandler?: (e: CustomEvent<any>) => void;
  private boundProtyleSyncHandler?: () => void;

  async onload(): Promise<void> {
    this.addIcons(ICON_SVG);

    this.settingsManager = new SettingsManager(this);
    await this.settingsManager.load();

    this.sessionMetaStore = new SessionMetadataStore(this);
    await this.sessionMetaStore.load();

    this.store = new SessionStore();
    this.acpService = new AcpClientService(this.settingsManager, this.store);
    this.acpService.setOnSessionReplaced((oldId, newId) =>
      this.sessionMetaStore.migrateSession(oldId, newId),
    );
    this.acpService.setTimestampPersistence({
      load: (sid) => this.sessionMetaStore.getTurnTimestamps(sid),
      save: (sid, entries) => this.sessionMetaStore.setTurnTimestamps(sid, entries),
      loadPrefix: (sid) => this.sessionMetaStore.getRewindPrefix(sid),
      savePrefix: (sid, msgs) => this.sessionMetaStore.setRewindPrefix(sid, msgs),
    });
    this.acpService.setWorkspacePersistence({
      load: (sid) => this.sessionMetaStore.getWorkspaceDirs(sid),
      save: (sid, dirs) => this.sessionMetaStore.setWorkspaceDirs(sid, dirs),
    });
    this.desktopNotifier = new DesktopNotifier(
      () => this.settingsManager.get().desktopNotifications,
      () => this.store.getState().sessionId,
      (sid) => {
        const st = this.store.getState();
        const fallback = (sid && st.cachedSessionTitles[sid]) || st.sessionTitle;
        return this.sessionMetaStore.getDisplayTitle(sid ?? null, fallback);
      },
      (sid) => {
        this.revealDock();
        if (sid && this.store.hasSession(sid)) {
          this.store.switchToSession(sid);
        }
      },
    );
    this.acpService.setOnNotificationEvent((ev) => this.desktopNotifier.notifyEvent(ev));
    this.bridge = new SiYuanBridge(this);
    this.contextManager = new ContextManager();

    this.initSettingDialog();
    this.registerWindowTab();
    if (getFrontend() !== "desktop-window") {
      this.registerDock();
    }
    this.registerMenuHooks();
    this.registerCommands();
  }

  onunload(): void {
    if (this.boundBlockIconHandler) {
      this.eventBus.off("click-blockicon", this.boundBlockIconHandler);
    }
    if (this.boundDocTitleHandler) {
      this.eventBus.off("click-editortitleicon", this.boundDocTitleHandler);
    }
    if (this.boundContentMenuHandler) {
      this.eventBus.off("open-menu-content", this.boundContentMenuHandler);
    }
    if (this.boundProtyleSyncHandler) {
      this.eventBus.off("switch-protyle", this.boundProtyleSyncHandler);
      window.removeEventListener("focus", this.boundProtyleSyncHandler);
    }
    this.dockView?.destroy();
    this.dockView = null;

    for (const entry of this.tabViews.values()) {
      entry.view.destroy();
      entry.service?.dispose();
    }
    this.tabViews.clear();

    this.acpService?.dispose();
  }

  openSetting(): void {
    // Re-read SiYuan's live main editor font & fontSize every time settings opens
    this.initSettingDialog();
    this.syncAllViewsTypography();
    super.openSetting();
  }

  private syncAllViewsTypography(): void {
    this.dockView?.syncSiYuanTypography();
    for (const entry of this.tabViews.values()) {
      entry.view.syncSiYuanTypography();
    }
  }

  private registerDock(): void {
    const self = this;
    this.addDock({
      config: {
        position: "RightTop",
        size: { width: 380, height: 0 },
        icon: ICON_ID,
        title: this.i18n.dockTitle || "Antigravity",
      },
      data: {},
      type: DOCK_TYPE,
      init() {
        self.dockView?.destroy();
        self.dockView = new ChatDockView(
          this.element as HTMLElement,
          self.acpService,
          self.contextManager,
          self.bridge,
          self.settingsManager,
          self.sessionMetaStore,
          {
            onOpenSettings: () => self.openSetting(),
            onOpenInNewWindow: () => void self.openInNewWindow(),
          },
          { mode: "dock" },
        );
      },
      destroy() {
        self.dockView?.destroy();
        self.dockView = null;
      },
    });
  }

  private registerWindowTab(): void {
    const self = this;
    this.addTab({
      type: TAB_TYPE,
      init() {
        const el = this.element as HTMLElement;
        const data = (this.data || {}) as { sessionId?: string; sessionTitle?: string };
        const isStandaloneWindow = getFrontend() === "desktop-window";

        // In a standalone Electron window, reuse the plugin's primary AcpClientService;
        // if opened as a normal tab inside the main window, isolate an independent session service.
        const service = isStandaloneWindow
          ? self.acpService
          : new AcpClientService(self.settingsManager, new SessionStore());
        if (!isStandaloneWindow) {
          service.setOnSessionReplaced((oldId, newId) =>
            self.sessionMetaStore.migrateSession(oldId, newId),
          );
          service.setTimestampPersistence({
            load: (sid) => self.sessionMetaStore.getTurnTimestamps(sid),
            save: (sid, entries) => self.sessionMetaStore.setTurnTimestamps(sid, entries),
            loadPrefix: (sid) => self.sessionMetaStore.getRewindPrefix(sid),
            savePrefix: (sid, msgs) => self.sessionMetaStore.setRewindPrefix(sid, msgs),
          });
          service.setWorkspacePersistence({
            load: (sid) => self.sessionMetaStore.getWorkspaceDirs(sid),
            save: (sid, dirs) => self.sessionMetaStore.setWorkspaceDirs(sid, dirs),
          });
        }

        const view = new ChatDockView(
          el,
          service,
          self.contextManager,
          self.bridge,
          self.settingsManager,
          self.sessionMetaStore,
          {
            onOpenSettings: () => self.openSetting(),
          },
          {
            mode: "window",
            autoConnectDelayMs: isStandaloneWindow ? 0 : 250,
            initialSessionId: data.sessionId,
            initialSessionTitle: data.sessionTitle,
          },
        );

        self.tabViews.set(el, {
          view,
          service: isStandaloneWindow ? undefined : service,
        });
      },
      destroy() {
        const el = this.element as HTMLElement;
        const entry = self.tabViews.get(el);
        if (entry) {
          entry.view.destroy();
          entry.service?.dispose();
          self.tabViews.delete(el);
        }
      },
    });
  }

  private async openInNewWindow(): Promise<void> {
    if (getFrontend() !== "desktop") {
      showToast("仅思源桌面端主窗口支持在新窗口中打开", 3000, "warn");
      return;
    }
    const state = this.acpService.store.getState();
    const displayTitle = this.sessionMetaStore.getDisplayTitle(
      state.sessionId,
      state.sessionTitle,
    );
    const tab = await openTab({
      app: this.app,
      custom: {
        id: `${this.name}${TAB_TYPE}`,
        icon: ICON_ID,
        title: displayTitle,
        data: {
          sessionId: state.sessionId || undefined,
          sessionTitle: displayTitle,
        },
      },
      openNewTab: true,
    });

    if (tab) {
      openWindow({
        tab,
        width: 980,
        height: 760,
      });
    } else {
      showToast("创建独立窗口失败，请重试", 3000, "error");
    }
  }

  private registerMenuHooks(): void {
    this.boundBlockIconHandler = (event: CustomEvent<any>) => {
      const detail = event.detail;
      const blockElements: HTMLElement[] = detail?.blockElements || [];
      const blockIds = blockElements
        .map((el) => el.getAttribute("data-node-id"))
        .filter((id): id is string => Boolean(id));

      if (blockIds.length === 0 || !detail?.menu) return;

      detail.menu.addItem({
        icon: ICON_ID,
        label: this.i18n.sendBlockToAgy || "发送到 Antigravity（当前块）",
        click: () => {
          void this.attachBlocksAndReveal(blockIds, false);
        },
      });

      detail.menu.addItem({
        icon: ICON_ID,
        label: this.i18n.sendBlockWithChildrenToAgy || "发送到 Antigravity（含子块）",
        click: () => {
          void this.attachBlocksAndReveal(blockIds, true);
        },
      });
    };

    this.boundDocTitleHandler = (event: CustomEvent<any>) => {
      const detail = event.detail;
      const rootId: string | undefined = detail?.protyle?.block?.rootID;
      if (!rootId || !detail?.menu) return;

      detail.menu.addItem({
        icon: ICON_ID,
        label: this.i18n.sendDocToAgy || "发送当前文档到 Antigravity",
        click: () => {
          void this.attachDocumentAndReveal(rootId);
        },
      });
    };

    this.boundContentMenuHandler = (event: CustomEvent<any>) => {
      const detail = event.detail;
      if (!detail?.menu) return;
      const range: Range | undefined = detail.range;
      const selectedText = range ? range.toString().trim() : window.getSelection()?.toString().trim() || "";
      if (!selectedText) return;
      const blockEl = detail.element as HTMLElement | undefined;
      const blockId =
        blockEl?.getAttribute?.("data-node-id") ||
        blockEl?.closest?.<HTMLElement>("[data-node-id]")?.getAttribute("data-node-id") ||
        undefined;

      detail.menu.addItem({
        icon: ICON_ID,
        label: this.i18n.sendSelectionToAgy || "发送选中文本到 Antigravity",
        click: () => {
          void this.attachSelectionAndReveal(selectedText, blockId);
        },
      });
    };

    this.eventBus.on("click-blockicon", this.boundBlockIconHandler);
    this.eventBus.on("click-editortitleicon", this.boundDocTitleHandler);
    this.eventBus.on("open-menu-content", this.boundContentMenuHandler);

    this.boundProtyleSyncHandler = () => this.syncAllViewsTypography();
    this.eventBus.on("switch-protyle", this.boundProtyleSyncHandler);
    window.addEventListener("focus", this.boundProtyleSyncHandler);
  }

  private registerCommands(): void {
    this.addCommand({
      langKey: "sendDocToAgy",
      hotkey: "⌥⇧A",
      callback: () => {
        void this.attachCurrentDocAndReveal();
      },
    });

    this.addCommand({
      langKey: "sendSelectionToAgy",
      hotkey: "⌥⇧S",
      callback: () => {
        void this.attachSelectionAndReveal();
      },
    });

    this.addCommand({
      langKey: "toggleFullscreen",
      hotkey: "⌥⇧F",
      callback: () => {
        this.revealDock();
        this.dockView?.toggleFullscreen();
      },
    });

    this.addCommand({
      langKey: "openInNewWindow",
      hotkey: "",
      callback: () => {
        void this.openInNewWindow();
      },
    });
  }

  private async attachBlocksAndReveal(blockIds: string[], includeChildren: boolean): Promise<void> {
    let added = 0;
    for (const id of blockIds) {
      try {
        const ctx = await this.bridge.getBlockContext(id, includeChildren);
        this.contextManager.addBlock(ctx);
        added += 1;
      } catch (err: any) {
        showToast(`读取块 ${id} 失败：${err?.message || err}`, 4000, "error");
      }
    }
    if (added > 0) {
      this.revealDock();
    }
  }

  private async attachDocumentAndReveal(rootId: string): Promise<void> {
    try {
      const ctx = await this.bridge.getBlockContext(rootId, true);
      this.contextManager.addBlock({ ...ctx, kind: "document" });
      this.revealDock();
    } catch (err: any) {
      showToast(`读取文档失败：${err?.message || err}`, 4000, "error");
    }
  }

  private async attachCurrentDocAndReveal(): Promise<void> {
    try {
      const ctx = await this.bridge.getCurrentDocumentContext();
      if (!ctx) {
        showToast("当前没有打开的思源文档，请先打开目标文档。", 3000, "warn");
        return;
      }
      this.contextManager.addBlock(ctx);
      this.revealDock();
    } catch (err: any) {
      showToast(`读取当前文档失败：${err?.message || err}`, 4000, "error");
    }
  }

  private async attachSelectionAndReveal(
    explicitText?: string,
    explicitBlockId?: string,
  ): Promise<void> {
    try {
      const ctx = await this.bridge.getSelectionContext(explicitText, explicitBlockId);
      if (!ctx) {
        showToast("请先在思源文档中选中一段文字", 2500, "warn");
        return;
      }
      this.contextManager.addBlock(ctx);
      this.revealDock();
    } catch (err: any) {
      showToast(`读取选中文本失败：${err?.message || err}`, 4000, "error");
    }
  }

  private revealDock(): void {
    const dockBtn = document.querySelector<HTMLElement>(
      `.dock__item[data-type="${this.name}${DOCK_TYPE}"]`,
    );
    if (dockBtn && !dockBtn.classList.contains("dock__item--active")) {
      dockBtn.click();
    }
    setTimeout(() => this.dockView?.focusInput(), 80);
  }

  private getMainEditorDefaultsSummary(): { fontLabel: string; sizeLabel: string } {
    const syEditor = (window as any)?.siyuan?.config?.editor;
    const font = typeof syEditor?.fontFamily === "string" && syEditor.fontFamily.trim()
      ? syEditor.fontFamily.trim()
      : "系统默认字体";
    const size = typeof syEditor?.fontSize === "number" && syEditor.fontSize > 0
      ? `${syEditor.fontSize}px`
      : "15px";
    return { fontLabel: font, sizeLabel: size };
  }

  private initSettingDialog(): void {
    const current = this.settingsManager.get();

    const syncSelectDesc = (selectEl: HTMLSelectElement, text: string): void => {
      const descEl = selectEl
        .closest(".b3-label")
        ?.querySelector<HTMLElement>(".b3-label__text");
      if (descEl) {
        descEl.textContent = text;
      }
    };

    const processModeSelect = document.createElement("select");
    processModeSelect.className = "b3-select fn__flex-center fn__size200";
    for (const opt of PROCESS_DISPLAY_MODE_OPTIONS) {
      const optionEl = document.createElement("option");
      optionEl.value = opt.value;
      optionEl.textContent = opt.label;
      processModeSelect.appendChild(optionEl);
    }
    const getProcessModeDesc = (val: string) =>
      PROCESS_DISPLAY_MODE_OPTIONS.find((o) => o.value === val)?.description ||
      PROCESS_DISPLAY_MODE_OPTIONS[0].description;
    processModeSelect.addEventListener("change", () => {
      syncSelectDesc(processModeSelect, getProcessModeDesc(processModeSelect.value));
    });

    const sendShortcutSelect = document.createElement("select");
    sendShortcutSelect.className = "b3-select fn__flex-center fn__size200";
    for (const opt of SEND_SHORTCUT_OPTIONS) {
      const optionEl = document.createElement("option");
      optionEl.value = opt.value;
      optionEl.textContent = opt.label;
      sendShortcutSelect.appendChild(optionEl);
    }
    const getShortcutDesc = (val: string) =>
      SEND_SHORTCUT_OPTIONS.find((o) => o.value === val)?.description ||
      SEND_SHORTCUT_OPTIONS[0].description;
    sendShortcutSelect.addEventListener("change", () => {
      syncSelectDesc(sendShortcutSelect, getShortcutDesc(sendShortcutSelect.value));
    });

    const notifyWrap = document.createElement("div");
    notifyWrap.className = "agy-setting-inline-row fn__flex-center fn__size200";
    const notifySelect = document.createElement("select");
    notifySelect.className = "b3-select";
    for (const opt of DESKTOP_NOTIFICATION_OPTIONS) {
      const optionEl = document.createElement("option");
      optionEl.value = opt.value;
      optionEl.textContent = opt.label;
      notifySelect.appendChild(optionEl);
    }
    const getNotifyDesc = (val: string) =>
      DESKTOP_NOTIFICATION_OPTIONS.find((o) => o.value === val)?.description ||
      DESKTOP_NOTIFICATION_OPTIONS[0].description;
    notifySelect.addEventListener("change", () => {
      syncSelectDesc(notifySelect, getNotifyDesc(notifySelect.value));
    });
    const testNotifyBtn = document.createElement("button");
    testNotifyBtn.type = "button";
    testNotifyBtn.className = "b3-button b3-button--outline agy-setting-inline-btn";
    testNotifyBtn.textContent = "测试";
    testNotifyBtn.addEventListener("click", () => {
      void this.desktopNotifier.sendTestNotification().then((res) => {
        if (!res.ok) {
          showToast(res.reason || "无法发送系统通知", 4000, "warn");
        } else {
          testNotifyBtn.textContent = "已发送";
          setTimeout(() => {
            if (testNotifyBtn.isConnected) testNotifyBtn.textContent = "测试";
          }, 1600);
        }
      });
    });
    notifyWrap.append(notifySelect, testNotifyBtn);

    const customInstructionsTextarea = document.createElement("textarea");
    customInstructionsTextarea.className = "b3-text-field agy-setting-textarea";
    customInstructionsTextarea.rows = 3;
    customInstructionsTextarea.placeholder = "例如：默认使用简体中文；公式采用规范 LaTeX";

    const manageQuickPromptsBtn = document.createElement("button");
    manageQuickPromptsBtn.type = "button";
    manageQuickPromptsBtn.className = "b3-button b3-button--outline fn__flex-center fn__size200";
    manageQuickPromptsBtn.textContent = "管理快捷指令";
    manageQuickPromptsBtn.addEventListener("click", () => {
      openQuickPromptsDialog(this.settingsManager);
    });

    const wideWidthSelect = document.createElement("select");
    wideWidthSelect.className = "b3-select fn__flex-center fn__size200";
    for (const opt of WIDE_MAX_WIDTH_OPTIONS) {
      const optionEl = document.createElement("option");
      optionEl.value = opt.value;
      optionEl.textContent = opt.label;
      wideWidthSelect.appendChild(optionEl);
    }
    const getWideWidthDesc = (val: string) =>
      WIDE_MAX_WIDTH_OPTIONS.find((o) => o.value === val)?.description ||
      WIDE_MAX_WIDTH_OPTIONS[1].description;
    wideWidthSelect.addEventListener("change", () => {
      syncSelectDesc(wideWidthSelect, getWideWidthDesc(wideWidthSelect.value));
    });

    const outputFontInput = document.createElement("input");
    outputFontInput.className = "b3-text-field fn__flex-center fn__size200";
    outputFontInput.placeholder = "跟随主界面";

    const outputSizeInput = document.createElement("input");
    outputSizeInput.type = "number";
    outputSizeInput.min = "0";
    outputSizeInput.max = "28";
    outputSizeInput.step = "1";
    outputSizeInput.className = "b3-text-field fn__flex-center fn__size200";
    outputSizeInput.placeholder = "跟随主界面";

    const inputFontInput = document.createElement("input");
    inputFontInput.className = "b3-text-field fn__flex-center fn__size200";
    inputFontInput.placeholder = "跟随主界面";

    const inputSizeInput = document.createElement("input");
    inputSizeInput.type = "number";
    inputSizeInput.min = "0";
    inputSizeInput.max = "28";
    inputSizeInput.step = "1";
    inputSizeInput.className = "b3-text-field fn__flex-center fn__size200";
    inputSizeInput.placeholder = "跟随主界面";

    const resetTypographyBtn = document.createElement("button");
    resetTypographyBtn.type = "button";
    resetTypographyBtn.className = "b3-button b3-button--outline fn__flex-center fn__size200";
    resetTypographyBtn.textContent = "恢复默认";
    resetTypographyBtn.addEventListener("click", () => {
      outputFontInput.value = "";
      outputSizeInput.value = "";
      inputFontInput.value = "";
      inputSizeInput.value = "";
      void this.settingsManager.resetTypography().then(() => {
        resetTypographyBtn.textContent = "已恢复默认";
        setTimeout(() => {
          resetTypographyBtn.textContent = "恢复默认";
        }, 1600);
      });
    });

    const autoConnectSwitch = document.createElement("input");
    autoConnectSwitch.type = "checkbox";
    autoConnectSwitch.className = "b3-switch fn__flex-center";

    const agyPathInput = document.createElement("input");
    agyPathInput.className = "b3-text-field fn__flex-center fn__size200";
    agyPathInput.placeholder = "留空自动检测";

    // Environment & Google account diagnostics bar
    const envWrap = document.createElement("div");
    envWrap.className = "agy-setting-env-wrap";
    const envStatusEl = document.createElement("div");
    envStatusEl.className = "agy-setting-env-status";
    envStatusEl.textContent = "正在检测…";
    const envBtns = document.createElement("div");
    envBtns.className = "agy-setting-env-btns";
    const checkEnvBtn = document.createElement("button");
    checkEnvBtn.type = "button";
    checkEnvBtn.className = "b3-button b3-button--outline";
    checkEnvBtn.textContent = "检测环境";
    const authActionBtn = document.createElement("button");
    authActionBtn.type = "button";
    authActionBtn.className = "b3-button b3-button--outline";
    authActionBtn.textContent = "Google 登录";
    let lastSignedIn = false;

    const runEnvCheck = async () => {
      checkEnvBtn.disabled = true;
      checkEnvBtn.textContent = "检测中…";
      try {
        const rep = await this.acpService.checkEnvironment();
        lastSignedIn = rep.loginStatus.signedIn;
        authActionBtn.textContent = lastSignedIn ? "切换账号" : "Google 登录";
        authActionBtn.disabled = !rep.agyFound;

        const agyLine = rep.agyFound
          ? `agy：已检测（${rep.agyBinary}）`
          : `agy：未检测到，请在上方填写完整路径`;
        const loginLine = !rep.agyFound
          ? "Google 账号：待检测"
          : rep.loginStatus.signedIn
            ? `Google 账号：已登录${rep.loginStatus.accountEmail ? `（${rep.loginStatus.accountEmail}）` : ""}`
            : "Google 账号：未登录";
        const mcpLine = !rep.agyFound
          ? "思源 MCP：待检测"
          : rep.pluginCheck.siyuanMcpEnabled
            ? "思源 MCP：已启用"
            : "思源 MCP：未检测到（可选，安装 siyuan-note/siyuan-antigravity-plugin 启用）";
        envStatusEl.textContent = `${agyLine}\n${loginLine}\n${mcpLine}`;
      } catch (err: any) {
        envStatusEl.textContent = `环境检测失败：${err?.message || err}`;
      } finally {
        checkEnvBtn.disabled = false;
        checkEnvBtn.textContent = "重新检测";
      }
    };

    checkEnvBtn.addEventListener("click", () => {
      void runEnvCheck();
    });

    authActionBtn.addEventListener("click", () => {
      void (async () => {
        authActionBtn.disabled = true;
        try {
          if (lastSignedIn) {
            authActionBtn.textContent = "切换中…";
            await this.acpService.logoutAccount();
          } else {
            authActionBtn.textContent = "等待授权…";
          }
          showToast("正在打开浏览器进行 Google 授权登录…", 4000, "info");
          const res = await this.acpService.loginWithGoogleAndConnect();
          if (res.ok) {
            showToast("Google 账号登录成功，已自动连接", 3000, "info");
          } else if (!res.cancelled) {
            showToast(res.message || "登录未完成，请重试或在终端运行 agy login", 4500, "warn");
          }
          await runEnvCheck();
        } finally {
          authActionBtn.disabled = false;
          authActionBtn.textContent = lastSignedIn ? "切换账号" : "Google 登录";
        }
      })();
    });

    envBtns.append(checkEnvBtn, authActionBtn);
    envWrap.append(envStatusEl, envBtns);

    const cwdWrap = document.createElement("div");
    cwdWrap.className = "agy-setting-inline-row fn__flex-center fn__size200";

    const cwdInput = document.createElement("input");
    cwdInput.className = "b3-text-field";
    cwdInput.placeholder = "留空不使用";

    const pickCwdBtn = document.createElement("button");
    pickCwdBtn.type = "button";
    pickCwdBtn.className = "b3-button b3-button--outline agy-setting-inline-btn";
    pickCwdBtn.textContent = "选择";
    pickCwdBtn.addEventListener("click", () => {
      void pickLocalDirectory(cwdInput.value.trim() || undefined)
        .then((dir) => {
          if (dir) cwdInput.value = dir;
        })
        .catch((err) => {
          showToast(err?.message || "无法选择文件夹", 3200, "warn");
        });
    });

    cwdWrap.append(cwdInput, pickCwdBtn);

    const defaults = this.getMainEditorDefaultsSummary();
    const agyStatus = detectAgyBinaryStatus(current.agyPath);
    const agyDetectedSummary =
      agyStatus.source === "unavailable"
        ? "仅支持桌面端"
        : agyStatus.foundOnDisk
          ? `已自动检测：${agyStatus.resolvedPath}`
          : `未自动检测到，请填写完整路径（通常在 ~/.gemini/bin/）`;

    this.setting = new Setting({
      confirmCallback: () => {
        void this.settingsManager
          .update({
            processDisplayMode: normalizeProcessDisplayMode(processModeSelect.value),
            sendShortcut: normalizeSendShortcut(sendShortcutSelect.value),
            desktopNotifications: normalizeDesktopNotificationMode(notifySelect.value),
            wideMaxWidth: normalizeWideMaxWidth(wideWidthSelect.value),
            customInstructions: normalizeCustomInstructions(customInstructionsTextarea.value),
            agyPath: agyPathInput.value.trim(),
            workingDir: cwdInput.value.trim(),
            autoConnect: autoConnectSwitch.checked,
            outputFontFamily: outputFontInput.value.trim(),
            outputFontSize: normalizeFontSizeInput(outputSizeInput.value),
            inputFontFamily: inputFontInput.value.trim(),
            inputFontSize: normalizeFontSizeInput(inputSizeInput.value),
          })
          .then((saved) => {
            this.acpService.store.setDefaultWorkspaceDirs(saved.defaultWorkspaceDirs);
            showToast("设置已保存并实时生效", 2000, "info");
          });
      },
    });

    const addSectionHeader = (label: string, isFirst = false): void => {
      const marker = document.createElement("div");
      marker.className = `agy-setting-section-title${isFirst ? " agy-setting-section-first" : ""}`;
      marker.textContent = label;
      this.setting.addItem({
        title: "",
        description: "",
        direction: "row",
        createActionElement: () => marker,
      });
    };

    // 1. 对话与交互
    addSectionHeader("对话与交互", true);

    this.setting.addItem({
      title: this.i18n.processDisplayMode || "思维链显示",
      description: getProcessModeDesc(current.processDisplayMode),
      createActionElement: () => {
        processModeSelect.value = this.settingsManager.get().processDisplayMode;
        return processModeSelect;
      },
    });

    this.setting.addItem({
      title: this.i18n.sendShortcut || "发送快捷键",
      description: getShortcutDesc(current.sendShortcut),
      createActionElement: () => {
        sendShortcutSelect.value = this.settingsManager.get().sendShortcut;
        return sendShortcutSelect;
      },
    });

    this.setting.addItem({
      title: "桌面系统通知",
      description: getNotifyDesc(current.desktopNotifications),
      createActionElement: () => {
        notifySelect.value = this.settingsManager.get().desktopNotifications;
        return notifyWrap;
      },
    });

    this.setting.addItem({
      title: this.i18n.customInstructions || "自定义偏好指令",
      description:
        this.i18n.customInstructionsDesc || "新建对话首轮自动附带，留空不注入",
      direction: "row",
      createActionElement: () => {
        customInstructionsTextarea.value = this.settingsManager.get().customInstructions;
        return customInstructionsTextarea;
      },
    });

    this.setting.addItem({
      title: "快捷指令",
      description: "",
      createActionElement: () => manageQuickPromptsBtn,
    });

    // 2. 界面与排版
    addSectionHeader("界面与排版");

    this.setting.addItem({
      title: "宽屏内容宽度",
      description: getWideWidthDesc(current.wideMaxWidth),
      createActionElement: () => {
        wideWidthSelect.value = this.settingsManager.get().wideMaxWidth;
        return wideWidthSelect;
      },
    });

    this.setting.addItem({
      title: "输出字体",
      description: `当前：${defaults.fontLabel}`,
      createActionElement: () => {
        outputFontInput.value = this.settingsManager.get().outputFontFamily;
        return outputFontInput;
      },
    });

    this.setting.addItem({
      title: "输出字号",
      description: `当前：${defaults.sizeLabel}（11–28）`,
      createActionElement: () => {
        const val = this.settingsManager.get().outputFontSize;
        outputSizeInput.value = val > 0 ? String(val) : "";
        return outputSizeInput;
      },
    });

    this.setting.addItem({
      title: "输入字体",
      description: `当前：${defaults.fontLabel}`,
      createActionElement: () => {
        inputFontInput.value = this.settingsManager.get().inputFontFamily;
        return inputFontInput;
      },
    });

    this.setting.addItem({
      title: "输入字号",
      description: `当前：${defaults.sizeLabel}（11–28）`,
      createActionElement: () => {
        const val = this.settingsManager.get().inputFontSize;
        inputSizeInput.value = val > 0 ? String(val) : "";
        return inputSizeInput;
      },
    });

    this.setting.addItem({
      title: "重置字体与字号",
      description: "",
      createActionElement: () => resetTypographyBtn,
    });

    // 3. 连接与账号
    addSectionHeader("连接与账号");

    this.setting.addItem({
      title: "账号与环境",
      description: "",
      direction: "row",
      createActionElement: () => {
        void runEnvCheck();
        return envWrap;
      },
    });

    this.setting.addItem({
      title: this.i18n.autoConnect || "打开面板时自动连接",
      description: this.i18n.autoConnectDesc || "",
      createActionElement: () => {
        autoConnectSwitch.checked = this.settingsManager.get().autoConnect;
        return autoConnectSwitch;
      },
    });

    this.setting.addItem({
      title: this.i18n.agyPath || "agy 路径",
      description: agyDetectedSummary,
      createActionElement: () => {
        agyPathInput.value = this.settingsManager.get().agyPath;
        return agyPathInput;
      },
    });

    this.setting.addItem({
      title: this.i18n.workingDir || "默认工作文件夹",
      description:
        this.i18n.workingDirDesc || "留空则默认不使用工作文件夹；可在输入框工具栏按对话切换",
      createActionElement: () => {
        cwdInput.value = this.settingsManager.get().workingDir;
        return cwdWrap;
      },
    });
  }
}
