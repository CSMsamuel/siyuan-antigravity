import type { AcpClientService } from "../acp/AcpClientService";
import {
  type ArtifactRecord,
  detectTurnArtifactHints,
  formatArtifactReviewPrompt,
  isPlanAllCompleted,
  listSessionArtifacts,
  readArtifactByPath,
  stageArtifactFeedbackDraft,
} from "../acp/artifactService";
import { isExistingDirectory, pickLocalDirectory } from "../acp/nodeRuntime";
import {
  formatWorkspaceFolderName,
  localizePermissionOptionLabel,
  normalizeFsPath,
  normalizeWorkspaceDirs,
} from "../acp/permissionPolicy";
import {
  type AccountQuotaSnapshot,
  fetchAccountQuota,
  formatCompactTokens,
  formatContextUsage,
  formatResetTimeLocal,
} from "../acp/quotaService";
import type {
  AcpConfigOption,
  ActivePlan,
  AssistantSegment,
  BackgroundWaitState,
  ChatMessage,
  ElicitationField,
  PendingElicitation,
  PendingPermission,
  QueuedPromptItem,
  SessionState,
  ToolCallItem,
} from "../acp/SessionStore";
import type { ContextManager } from "../context/ContextManager";
import {
  classifyFileCategory,
  extractElectronFilePath,
  formatFileSize,
  getFileExtension,
  isImageAttachment,
  isTextReadableFile,
} from "../context/fileAttachments";
import {
  getPermissionPolicyDisplay,
  normalizePermissionPolicy,
  normalizeSendShortcut,
  PERMISSION_POLICY_OPTIONS,
  resolveWideMaxWidthCss,
} from "../settings/preferences";
import {
  normalizeProcessDisplayMode,
  type ProcessDisplayMode,
  shouldDefaultOpenThought,
  shouldDefaultOpenToolGroup,
  summarizeProcessBundle,
} from "../settings/processDisplay";
import type { SessionMetadataStore } from "../settings/SessionMetadataStore";
import type { SettingsManager } from "../settings/SettingsManager";
import { resolveTypographyVars } from "../settings/typography";
import type { SiYuanBridge } from "../siyuan/SiYuanBridge";
import { openArtifactDialog } from "./ArtifactDialog";
import { openConfirmDialog } from "./confirmDialog";
import { buildComposerControlState } from "./composerConfig";
import { formatConversationAsMarkdown } from "./conversationExport";
import { ICONS, siYuanIcon } from "./icons";
import { ensureSiYuanKatexLoaded } from "./katexLoader";
import { escapeHtml, renderMarkdownWithMeta } from "./markdownRenderer";
import { MediaLightbox } from "./MediaLightbox";
import { mergeQuickPrompts, QUICK_PROMPTS } from "./quickPrompts";
import { openQuickPromptsDialog } from "./QuickPromptsDialog";
import {
  type DiagramKind,
  extractGeneratedLocalImagePaths,
  getDiagramDisplayLabel,
  hydrateAllDiagrams,
  hydrateCodeHighlighting,
  hydrateLocalImagePreviews,
  readLocalImageAsDataUrl,
} from "./richMediaLoader";
import { openTargetDirDialog } from "./TargetDirDialog";
import { showToast } from "./toast";
import { formatMessageTime, formatRelativeSessionTime, formatToolStep } from "./toolStepFormatter";

export interface ChatDockCallbacks {
  onOpenSettings: () => void;
  onOpenInNewWindow?: () => void;
}

export interface ChatDockOptions {
  mode?: "dock" | "window";
  autoConnectDelayMs?: number;
  initialSessionId?: string;
  initialSessionTitle?: string;
}

interface SegmentDomEntry {
  el: HTMLElement;
  sig: string;
  hasMath: boolean;
}

interface AssistantMessageSlots {
  el: HTMLElement;
  segmentsSlot: HTMLElement;
  generatedImagesSlot: HTMLElement;
  artifactsSlot: HTMLElement;
  statusSlot: HTMLElement;
  actionsSlot: HTMLElement;
  segmentEntries: Map<string, SegmentDomEntry>;
  bundleEl: HTMLElement | null;
  bundleSig: string;
  placeholderEl: HTMLElement | null;
  placeholderSig: string;
  generatedImagesSig: string;
  artifactsSig: string;
  statusSig: string;
  actionsSig: string;
}

interface SimpleMessageSlot {
  el: HTMLElement;
  sig: string;
}

const MAX_PASTED_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_INLINE_TEXT_FILE_BYTES = 256 * 1024;

export class ChatDockView {
  private unsubStore: (() => void) | null = null;
  private unsubContext: (() => void) | null = null;
  private unsubSettings: (() => void) | null = null;
  private unsubSessionMeta: (() => void) | null = null;

  private openSessionMenu = false;
  private sessionSearchQuery = "";
  private openQuotaMenu = false;
  private openMoreMenu = false;
  private openComposerMenu: "plus" | "model" | "mode" | "workspace" | "perm" | null = null;
  private slashMatches: Array<{ name: string; description: string }> = [];
  private slashSelectedIdx = 0;

  private isFullscreen = false;
  private fullscreenHostEl: HTMLElement | null = null;
  private quotaLoading = false;
  private quotaError: string | null = null;
  private quotaSnapshot: AccountQuotaSnapshot | null = null;
  private shouldStickToBottom = true;
  private isUserDraggingScrollbar = false;
  private programmaticScroll = false;
  private destroyed = false;
  private autoConnectTimer: ReturnType<typeof setTimeout> | null = null;

  private renderRafId: number | null = null;
  private scrollSpyRafId: number | null = null;
  private scrollIdleTimer: ReturnType<typeof setTimeout> | null = null;
  private isScrollingMessages = false;
  private scrollBottomBtnHidden = true;
  private turnOffsets: Array<{ id: string; top: number }> = [];
  private turnOffsetsDirty = true;
  private turnNavItems = new Map<string, { tick: HTMLElement | null; row: HTMLElement | null }>();
  private renderedActiveTurnId: string | null = null;
  private messagesResizeObserver: ResizeObserver | null = null;
  private fastHydrateTimer: ReturnType<typeof setTimeout> | null = null;
  private richHydrateTimer: ReturnType<typeof setTimeout> | null = null;
  private katexLoadRequested = false;
  private activeTurnUserId: string | null = null;
  private turnNavSig = "";

  private renderedAssistant = new Map<string, AssistantMessageSlots>();
  private renderedSimple = new Map<string, SimpleMessageSlot>();
  private userDetailsOpen = new Map<string, boolean>();
  private lastConfigBarSig = "";
  private lastTypographySig = "";
  private lastRenderedSessionId: string | null = null;
  private lastProcessDisplayMode: ProcessDisplayMode = "collapsed";
  private showingWelcome = false;
  private welcomeRenderKey = "";
  private loginInProgress = false;

  private boundGlobalKeydown: ((e: KeyboardEvent) => void) | null = null;
  private boundGlobalMousedown: ((e: MouseEvent) => void) | null = null;
  private boundGlobalPointerUp: (() => void) | null = null;
  private tooltipEl: HTMLElement | null = null;
  private tooltipTimer: ReturnType<typeof setTimeout> | null = null;
  private tooltipVisible = false;

  private dockEl!: HTMLElement;
  private fullscreenBtnEl: HTMLButtonElement | null = null;
  private headerEl!: HTMLElement;
  private headerStatusEl!: HTMLElement;
  private headerTitleEl!: HTMLElement;
  private editingHeaderTitleSessionId: string | null = null;
  private editingPopoverSessionId: string | null = null;
  private headerMetaEl!: HTMLElement;
  private headerMetaTextEl!: HTMLElement;
  private sessionsBtnEl!: HTMLButtonElement;
  private morePopoverEl!: HTMLElement;
  private sessionPopoverEl!: HTMLElement;
  private sessionSearchInputEl!: HTMLInputElement;
  private sessionListEl!: HTMLElement;
  private sessionCountEl!: HTMLElement;
  private quotaPopoverEl!: HTMLElement;
  private errorBannerEl!: HTMLElement;
  private messagesEl!: HTMLElement;
  private messagesInnerEl!: HTMLElement;
  private turnNavEl!: HTMLElement;
  private turnNavCloseTimer: ReturnType<typeof setTimeout> | null = null;
  private scrollBottomBtnEl!: HTMLButtonElement;
  private planBarEl!: HTMLElement;
  private bgWaitBarEl!: HTMLElement;
  private compactionBarEl!: HTMLElement;
  private suggestionsBarEl!: HTMLElement;
  private elicitationsEl!: HTMLElement;
  private permissionsEl!: HTMLElement;
  private queueBarEl!: HTMLElement;
  private composerCardEl!: HTMLElement;
  private contextBarEl!: HTMLElement;
  private fileInputEl!: HTMLInputElement;
  private composerPopoverEl!: HTMLElement;
  private slashPopoverEl!: HTMLElement;
  private textareaEl!: HTMLTextAreaElement;
  private configBarEl!: HTMLElement;
  private sendBtnEl!: HTMLButtonElement;
  private lightboxEl!: HTMLElement;
  private lightbox!: MediaLightbox;
  private readonly mode: "dock" | "window";

  constructor(
    private readonly rootEl: HTMLElement,
    private readonly acpService: AcpClientService,
    private readonly contextManager: ContextManager,
    private readonly bridge: SiYuanBridge,
    private readonly settingsManager: SettingsManager,
    private readonly sessionMetaStore: SessionMetadataStore,
    private readonly callbacks: ChatDockCallbacks,
    private readonly options: ChatDockOptions = {},
  ) {
    this.mode = options.mode || "dock";
    this.lastProcessDisplayMode = normalizeProcessDisplayMode(
      this.settingsManager.get().processDisplayMode,
    );
    this.mount();
    this.syncSiYuanTypography();
    this.syncInputShortcutHint();

    this.unsubStore = this.acpService.store.subscribe(() => this.scheduleRender());
    this.unsubContext = this.contextManager.subscribe(() => {
      this.renderContextBar();
      this.updateSendButtonState(this.acpService.store.getState());
    });
    this.unsubSettings = this.settingsManager.subscribe((next) => {
      this.syncSiYuanTypography();
      this.syncInputShortcutHint();
      this.renderContextBar();
      const st = this.acpService.store.getState();
      this.renderConfigBar(st.configOptions, st.isRunning);
      const nextMode = normalizeProcessDisplayMode(next.processDisplayMode);
      if (nextMode !== this.lastProcessDisplayMode) {
        this.lastProcessDisplayMode = nextMode;
        this.resetRenderedAssistantProcesses();
        this.scheduleRender();
      }
    });
    this.unsubSessionMeta = this.sessionMetaStore.subscribe(() => this.scheduleRender());

    this.renderStateNow(this.acpService.store.getState());
    this.renderContextBar();

    const shouldAutoConnect =
      (this.settingsManager.get().autoConnect || Boolean(this.options.initialSessionId)) &&
      this.acpService.isDesktopSupported();

    if (shouldAutoConnect) {
      const delay = this.options.autoConnectDelayMs ?? 0;
      const runConnect = async () => {
        if (this.destroyed || !this.dockEl.isConnected) return;
        try {
          await this.acpService.connect();
          if (
            !this.destroyed &&
            this.options.initialSessionId &&
            this.acpService.store.getState().sessionId !== this.options.initialSessionId
          ) {
            await this.acpService.loadSession(
              this.options.initialSessionId,
              this.options.initialSessionTitle,
            );
          }
        } catch {
          // error banner displays connection failure cleanly
        }
      };
      if (delay > 0) {
        this.autoConnectTimer = setTimeout(() => {
          this.autoConnectTimer = null;
          void runConnect();
        }, delay);
      } else {
        void runConnect();
      }
    }
  }

  private getSiYuanLabel(key: string, fallback: string): string {
    const val = (window as any)?.siyuan?.languages?.[key];
    return typeof val === "string" && val.trim() ? val : fallback;
  }

  private renderFullscreenButtonState(): void {
    if (!this.fullscreenBtnEl) return;
    this.fullscreenBtnEl.innerHTML = this.isFullscreen
      ? siYuanIcon("iconFullscreenExit", ICONS.minimize, 16)
      : siYuanIcon("iconFullscreen", ICONS.maximize, 16);
    this.fullscreenBtnEl.dataset.tip = this.isFullscreen
      ? this.getSiYuanLabel("restore", "向下还原")
      : this.getSiYuanLabel("max", "最大化");
    this.fullscreenBtnEl.setAttribute("aria-pressed", this.isFullscreen ? "true" : "false");
  }

  private mount(): void {
    const isWindow = this.mode === "window";
    const fullscreenLabel = this.getSiYuanLabel("max", "最大化");
    const moreLabel = this.getSiYuanLabel("more", "更多");

    // Ensure host dock/tab container constrains height cleanly so .agy-messages scrolls reliably
    this.rootEl.style.height = "100%";
    this.rootEl.style.minHeight = "0";
    this.rootEl.style.overflow = "hidden";
    this.rootEl.style.display = "flex";
    this.rootEl.style.flexDirection = "column";

    this.rootEl.innerHTML = `
      <div class="agy-dock${isWindow ? " agy-dock-wide" : ""}">
        <header class="agy-header">
          <div class="agy-header-left">
            <button type="button" class="agy-session-title" data-tip="重命名对话">Antigravity</button>
          </div>
          <div class="agy-header-actions">
            <button type="button" class="agy-header-pill" data-action="toggle-quota" data-tip="额度与上下文">
              <span class="agy-status-dot"></span>
              <span class="agy-header-pill-text">未连接</span>
            </button>
            <button type="button" class="agy-icon-btn" data-action="new" data-tip="新建对话">${ICONS.plus}</button>
            <button type="button" class="agy-icon-btn" data-action="sessions" data-tip="历史会话">${ICONS.history}</button>
            ${
              isWindow
                ? ""
                : `<button type="button" class="agy-icon-btn" data-action="toggle-fullscreen" aria-pressed="false" data-tip="${escapeHtml(fullscreenLabel)}">${siYuanIcon("iconFullscreen", ICONS.maximize, 16)}</button>`
            }
            <button type="button" class="agy-icon-btn" data-action="more" data-tip="${escapeHtml(moreLabel)}">${siYuanIcon("iconMore", ICONS.more, 16)}</button>
          </div>

          <div class="agy-more-popover agy-hidden"></div>

          <div class="agy-session-popover agy-hidden">
            <div class="agy-session-pop-head">
              <span class="agy-session-pop-count">历史会话</span>
              <div class="agy-session-pop-btns">
                <button type="button" class="agy-mini-btn" data-sess-head="new">新建</button>
                <button type="button" class="agy-mini-btn" data-sess-head="refresh">刷新</button>
                <button type="button" class="agy-mini-btn agy-mini-danger" data-sess-head="clear-all">清空</button>
              </div>
            </div>
            <div class="agy-session-search-wrap">
              <input type="text" class="agy-session-search" placeholder="搜索历史会话…" />
            </div>
            <div class="agy-session-list"></div>
          </div>

          <div class="agy-quota-popover agy-hidden"></div>
        </header>

        <div class="agy-error-banner agy-hidden"></div>

        <div class="agy-messages-stage">
          <div class="agy-messages">
            <div class="agy-messages-inner"></div>
          </div>
          <nav class="agy-turn-nav agy-hidden"></nav>
          <button type="button" class="agy-scroll-bottom-btn agy-hidden" data-tip="滚动到底部">${ICONS.arrowDown}</button>
        </div>

        <div class="agy-compaction-bar agy-hidden"></div>
        <div class="agy-bg-wait-bar agy-hidden"></div>
        <div class="agy-plan-bar agy-hidden"></div>
        <div class="agy-suggestions-bar agy-hidden"></div>
        <div class="agy-elicitations agy-hidden"></div>
        <div class="agy-permissions agy-hidden"></div>
        <div class="agy-queue-bar agy-hidden"></div>

        <div class="agy-composer">
          <div class="agy-composer-inner">
            <div class="agy-composer-popover agy-hidden"></div>
            <div class="agy-slash-popover agy-hidden"></div>
            <input type="file" class="agy-file-input agy-hidden" multiple />
            <div class="agy-composer-card">
              <div class="agy-context-bar agy-hidden"></div>
              <textarea class="agy-textarea" rows="1" placeholder="向 Antigravity 提问，输入 / 呼出命令…"></textarea>
              <div class="agy-composer-toolbar">
                <div class="agy-toolbar-left">
                  <button type="button" class="agy-tool-ghost-btn agy-plus-btn" data-composer-menu="plus" data-tip="添加内容">${ICONS.plus}</button>
                  <div class="agy-config-bar"></div>
                </div>
                <button type="button" class="agy-send-btn" data-action="send" data-tip="发送 (Enter)" disabled>${ICONS.arrowUp}</button>
              </div>
            </div>
          </div>
        </div>
        <div class="agy-lightbox agy-hidden"></div>
        <div class="agy-tooltip agy-hidden"></div>
      </div>
    `;

    this.dockEl = this.rootEl.querySelector(".agy-dock")!;
    this.tooltipEl = this.rootEl.querySelector(".agy-tooltip");
    this.headerEl = this.rootEl.querySelector(".agy-header")!;
    this.fullscreenBtnEl = this.rootEl.querySelector('[data-action="toggle-fullscreen"]');
    this.headerStatusEl = this.rootEl.querySelector(".agy-status-dot")!;
    this.headerTitleEl = this.rootEl.querySelector(".agy-session-title")!;
    this.headerMetaEl = this.rootEl.querySelector(".agy-header-pill")!;
    this.headerMetaTextEl = this.rootEl.querySelector(".agy-header-pill-text")!;
    this.sessionsBtnEl = this.rootEl.querySelector('[data-action="sessions"]')!;
    this.morePopoverEl = this.rootEl.querySelector(".agy-more-popover")!;
    this.sessionPopoverEl = this.rootEl.querySelector(".agy-session-popover")!;
    this.sessionSearchInputEl = this.rootEl.querySelector(".agy-session-search")!;
    this.sessionListEl = this.rootEl.querySelector(".agy-session-list")!;
    this.sessionCountEl = this.rootEl.querySelector(".agy-session-pop-count")!;
    this.quotaPopoverEl = this.rootEl.querySelector(".agy-quota-popover")!;
    this.errorBannerEl = this.rootEl.querySelector(".agy-error-banner")!;
    this.messagesEl = this.rootEl.querySelector(".agy-messages")!;
    this.messagesInnerEl = this.rootEl.querySelector(".agy-messages-inner")!;
    this.turnNavEl = this.rootEl.querySelector(".agy-turn-nav")!;
    this.scrollBottomBtnEl = this.rootEl.querySelector(".agy-scroll-bottom-btn")!;
    this.compactionBarEl = this.rootEl.querySelector(".agy-compaction-bar")!;
    this.bgWaitBarEl = this.rootEl.querySelector(".agy-bg-wait-bar")!;
    this.planBarEl = this.rootEl.querySelector(".agy-plan-bar")!;
    this.suggestionsBarEl = this.rootEl.querySelector(".agy-suggestions-bar")!;
    this.elicitationsEl = this.rootEl.querySelector(".agy-elicitations")!;
    this.permissionsEl = this.rootEl.querySelector(".agy-permissions")!;
    this.queueBarEl = this.rootEl.querySelector(".agy-queue-bar")!;
    this.composerCardEl = this.rootEl.querySelector(".agy-composer-card")!;
    this.contextBarEl = this.rootEl.querySelector(".agy-context-bar")!;
    this.fileInputEl = this.rootEl.querySelector(".agy-file-input")!;
    this.composerPopoverEl = this.rootEl.querySelector(".agy-composer-popover")!;
    this.slashPopoverEl = this.rootEl.querySelector(".agy-slash-popover")!;
    this.textareaEl = this.rootEl.querySelector(".agy-textarea")!;
    this.configBarEl = this.rootEl.querySelector(".agy-config-bar")!;
    this.sendBtnEl = this.rootEl.querySelector(".agy-send-btn")!;
    this.lightboxEl = this.rootEl.querySelector(".agy-lightbox")!;
    this.lightbox = new MediaLightbox(this.lightboxEl);

    this.bindEvents();
  }

  private bindEvents(): void {
    // Pause programmatic auto-scroll while user drags the scrollbar thumb or scrolls up via wheel
    this.messagesEl.addEventListener("pointerdown", (e) => {
      const rect = this.messagesEl.getBoundingClientRect();
      // Pointer on the vertical scrollbar track (right of clientWidth)
      if (e.clientX >= rect.left + this.messagesEl.clientWidth - 2) {
        this.isUserDraggingScrollbar = true;
        this.shouldStickToBottom = false;
      }
    });
    this.boundGlobalPointerUp = () => {
      if (!this.isUserDraggingScrollbar) return;
      this.isUserDraggingScrollbar = false;
      const distFromBottom =
        this.messagesEl.scrollHeight - this.messagesEl.scrollTop - this.messagesEl.clientHeight;
      this.shouldStickToBottom = distFromBottom < 36;
      this.updateScrollBottomButton();
    };
    window.addEventListener("pointerup", this.boundGlobalPointerUp);
    window.addEventListener("pointercancel", this.boundGlobalPointerUp);

    this.messagesEl.addEventListener(
      "wheel",
      (e) => {
        if (e.deltaY < 0) {
          this.shouldStickToBottom = false;
        }
      },
      { passive: true },
    );

    if (typeof ResizeObserver !== "undefined") {
      this.messagesResizeObserver = new ResizeObserver(() => {
        this.turnOffsetsDirty = true;
      });
      this.messagesResizeObserver.observe(this.messagesInnerEl);
    }

    this.messagesEl.addEventListener(
      "scroll",
      () => {
        this.isScrollingMessages = true;
        if (this.scrollIdleTimer) {
          clearTimeout(this.scrollIdleTimer);
        }
        this.scrollIdleTimer = setTimeout(() => {
          this.scrollIdleTimer = null;
          this.isScrollingMessages = false;
          if (!this.destroyed) {
            this.updateActiveTurnFromScroll(this.messagesEl.scrollTop);
          }
        }, 120);
        if (this.tooltipTimer || this.tooltipVisible) {
          this.hideTooltip();
        }
        this.scheduleScrollSync();
      },
      { passive: true },
    );

    this.scrollBottomBtnEl.addEventListener("click", () => {
      this.shouldStickToBottom = true;
      this.isUserDraggingScrollbar = false;
      this.messagesEl.scrollTo({ top: this.messagesEl.scrollHeight, behavior: "smooth" });
      this.setScrollBottomBtnHidden(true);
    });

    // Top-right Q&A quick navigator hover-intent bridge & clicks
    this.turnNavEl.addEventListener("mouseenter", () => {
      if (this.turnNavCloseTimer) {
        clearTimeout(this.turnNavCloseTimer);
        this.turnNavCloseTimer = null;
      }
      this.turnNavEl.classList.add("agy-turn-nav-open");
    });
    this.turnNavEl.addEventListener("mouseleave", () => {
      if (this.turnNavCloseTimer) {
        clearTimeout(this.turnNavCloseTimer);
      }
      this.turnNavCloseTimer = setTimeout(() => {
        this.turnNavCloseTimer = null;
        this.turnNavEl.classList.remove("agy-turn-nav-open");
      }, 220);
    });
    this.turnNavEl.addEventListener("click", (e) => {
      const item = (e.target as HTMLElement).closest<HTMLElement>("[data-turn-target]");
      if (!item || !item.dataset.turnTarget) return;
      this.scrollToTurn(item.dataset.turnTarget);
      if (item.closest(".agy-turn-panel")) {
        this.closeTurnNav();
      }
    });

    // Theme-aware floating tooltip for all [data-tip] controls (follows SiYuan Light/Dark appearance)
    this.dockEl.addEventListener("mouseover", (e) => {
      const rawTarget = e.target as HTMLElement | null;
      if (this.isScrollingMessages && rawTarget && this.messagesEl.contains(rawTarget)) {
        return;
      }
      const target = rawTarget?.closest<HTMLElement>("[data-tip]");
      if (!target || !target.dataset.tip) {
        if (this.tooltipTimer || this.tooltipVisible) {
          this.hideTooltip();
        }
        return;
      }
      this.scheduleTooltip(target, target.dataset.tip);
    });
    this.dockEl.addEventListener("mouseout", (e) => {
      if (!this.tooltipTimer && !this.tooltipVisible) return;
      const from = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-tip]");
      const to = (e.relatedTarget as HTMLElement | null)?.closest<HTMLElement>("[data-tip]");
      if (from && from !== to) {
        this.hideTooltip();
      }
    });
    this.dockEl.addEventListener("mouseleave", () => this.hideTooltip());
    this.dockEl.addEventListener("mousedown", () => this.hideTooltip());

    // Track user-toggled <details> open states (messages + plan bar)
    this.dockEl.addEventListener(
      "toggle",
      (e) => {
        const el = e.target as HTMLDetailsElement;
        if (el?.tagName === "DETAILS" && el.dataset.detailKey) {
          this.userDetailsOpen.set(el.dataset.detailKey, el.open);
        }
      },
      true,
    );

    // Interactive AI Question / Elicitation form submission & cancel
    this.elicitationsEl.addEventListener("submit", (e) => {
      e.preventDefault();
      const form = e.target as HTMLFormElement;
      const elicitId = form?.dataset?.elicitId;
      if (!elicitId) return;
      this.submitElicitationForm(form, elicitId);
    });
    this.elicitationsEl.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-elicit-action]");
      if (!btn) return;
      const action = btn.dataset.elicitAction;
      const elicitId = btn.dataset.elicitId!;
      if (action === "decline") {
        this.acpService.store.resolveElicitation(elicitId, { action: "decline" });
      } else if (action === "cancel") {
        this.acpService.store.resolveElicitation(elicitId, { action: "cancel" });
      }
    });

    // Queued follow-up prompt removal
    this.queueBarEl.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-remove-queue]");
      if (!btn || !btn.dataset.removeQueue) return;
      this.acpService.store.removeQueuedPrompt(btn.dataset.removeQueue);
    });

    this.planBarEl.addEventListener("click", (e) => {
      const dismissBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-dismiss-plan]");
      if (!dismissBtn) return;
      e.preventDefault();
      e.stopPropagation();
      this.acpService.store.dismissActivePlan();
    });

    // Drag & drop SiYuan blocks OR local OS files straight onto the composer card
    this.composerCardEl.addEventListener("dragover", (e) => {
      e.preventDefault();
      this.composerCardEl.classList.add("agy-composer-dropzone");
    });
    this.composerCardEl.addEventListener("dragleave", (e) => {
      if (!this.composerCardEl.contains(e.relatedTarget as Node | null)) {
        this.composerCardEl.classList.remove("agy-composer-dropzone");
      }
    });
    this.composerCardEl.addEventListener("drop", (e) => {
      this.composerCardEl.classList.remove("agy-composer-dropzone");
      const blockIds = this.bridge.extractDroppedBlockIds(e);
      if (blockIds.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        void this.handleDropBlocks(blockIds);
        return;
      }
      const droppedFiles = e.dataTransfer?.files;
      if (droppedFiles && droppedFiles.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        void this.handleAttachLocalFiles(Array.from(droppedFiles));
      }
    });

    this.fileInputEl.addEventListener("change", () => {
      const files = this.fileInputEl.files ? Array.from(this.fileInputEl.files) : [];
      this.fileInputEl.value = "";
      if (files.length > 0) {
        void this.handleAttachLocalFiles(files);
      }
    });

    this.suggestionsBarEl.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-suggestion-text]");
      if (!btn || !btn.dataset.suggestionText) return;
      this.textareaEl.value = btn.dataset.suggestionText;
      this.autoResizeTextarea();
      this.updateSendButtonState(this.acpService.store.getState());
      void this.handleSubmitFromTextarea();
    });

    this.boundGlobalMousedown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;

      if (this.openSessionMenu || this.openQuotaMenu || this.openMoreMenu) {
        if (!this.headerEl.contains(target)) {
          this.closeHeaderPopovers();
        }
      }

      if (this.slashMatches.length > 0) {
        if (!this.slashPopoverEl.contains(target) && !this.textareaEl.contains(target)) {
          this.closeSlashMenu();
        }
      }

      if (this.openComposerMenu) {
        const composerInner = this.rootEl.querySelector(".agy-composer-inner");
        if (!this.composerPopoverEl.contains(target) && !(composerInner && composerInner.contains(target) && (target as HTMLElement).closest?.("[data-composer-menu]"))) {
          this.closeComposerMenu();
        }
      }

      if (this.turnNavEl.classList.contains("agy-turn-nav-open") && !this.turnNavEl.contains(target)) {
        this.closeTurnNav();
      }
    };
    document.addEventListener("mousedown", this.boundGlobalMousedown);

    this.boundGlobalKeydown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      if (this.lightbox?.isOpen()) {
        e.preventDefault();
        this.lightbox.close();
        return;
      }
      if (document.querySelector(".b3-dialog--open")) return;
      if (this.editingHeaderTitleSessionId || this.editingPopoverSessionId) return;

      if (this.slashMatches.length > 0) {
        e.preventDefault();
        this.closeSlashMenu();
        return;
      }
      if (this.openComposerMenu) {
        e.preventDefault();
        this.closeComposerMenu();
        return;
      }
      if (this.openQuotaMenu || this.openSessionMenu || this.openMoreMenu) {
        e.preventDefault();
        this.closeHeaderPopovers();
        return;
      }
      if (
        this.acpService.store.getState().isRunning &&
        this.dockEl.contains(document.activeElement)
      ) {
        e.preventDefault();
        void this.acpService.cancelTurn();
        return;
      }
      if (this.isFullscreen && !this.acpService.store.getState().isRunning) {
        e.preventDefault();
        this.setFullscreen(false);
      }
    };
    window.addEventListener("keydown", this.boundGlobalKeydown);

    this.headerMetaEl.addEventListener("click", () => {
      this.toggleQuotaPopover();
    });

    this.headerTitleEl.addEventListener("click", () => {
      const st = this.acpService.store.getState();
      if (st.sessionId) {
        this.hideTooltip();
        this.startHeaderTitleInlineEdit(st.sessionId, st.sessionTitle);
      }
    });

    this.sessionSearchInputEl.addEventListener("input", () => {
      this.sessionSearchQuery = this.sessionSearchInputEl.value.trim().toLowerCase();
      this.renderSessionPopover(this.acpService.store.getState());
    });

    // Header actions (New / History / Fullscreen / More)
    this.rootEl.querySelector(".agy-header-actions")!.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-action]");
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === "toggle-fullscreen") {
        this.closeHeaderPopovers();
        this.hideTooltip();
        this.toggleFullscreen();
      } else if (action === "new") {
        this.closeHeaderPopovers();
        void this.handleNewSession();
      } else if (action === "sessions") {
        const next = !this.openSessionMenu;
        this.closeHeaderPopovers();
        this.openSessionMenu = next;
        if (next) {
          void this.acpService.refreshSessions();
        }
        this.renderSessionPopover(this.acpService.store.getState());
        if (next) setTimeout(() => this.sessionSearchInputEl.focus(), 30);
      } else if (action === "more") {
        const next = !this.openMoreMenu;
        this.closeHeaderPopovers();
        this.openMoreMenu = next;
        this.renderMorePopover();
      }
    });

    // More menu popover clicks
    this.morePopoverEl.addEventListener("click", (e) => {
      const item = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-more-action]");
      if (!item) return;
      const action = item.dataset.moreAction;
      this.closeHeaderPopovers();
      if (action === "fullscreen") {
        this.toggleFullscreen();
      } else if (action === "new-window") {
        if (this.isFullscreen) this.setFullscreen(false);
        this.callbacks.onOpenInNewWindow?.();
      } else if (action === "quota") {
        this.toggleQuotaPopover();
      } else if (action === "rename") {
        const st = this.acpService.store.getState();
        if (st.sessionId) {
          this.startHeaderTitleInlineEdit(st.sessionId, st.sessionTitle);
        } else {
          showToast("当前尚未建立会话", 2000, "info");
        }
      } else if (action === "export-chat") {
        void this.handleExportConversationAsDoc();
      } else if (action === "reconnect") {
        void this.acpService.connect().catch(() => {});
      } else if (action === "settings") {
        this.callbacks.onOpenSettings();
      }
    });

    // Connection error banner instant-reconnect click
    this.errorBannerEl.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-banner-action]");
      if (btn?.dataset.bannerAction === "reconnect") {
        void this.acpService.connect().catch(() => {});
      }
    });

    // Quota popover clicks
    this.quotaPopoverEl.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-quota-action]");
      if (!btn) return;
      if (btn.dataset.quotaAction === "refresh") {
        void this.refreshQuota();
      } else if (btn.dataset.quotaAction === "close") {
        this.openQuotaMenu = false;
        this.renderQuotaPopover(this.acpService.store.getState());
      }
    });

    // Session popover clicks
    this.sessionPopoverEl.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;

      const headBtn = target.closest<HTMLButtonElement>("[data-sess-head]");
      if (headBtn) {
        const action = headBtn.dataset.sessHead;
        if (action === "new") {
          this.closeHeaderPopovers();
          void this.handleNewSession();
        } else if (action === "refresh") {
          void this.acpService.refreshSessions();
        } else if (action === "clear-all") {
          this.handleBatchClearSessions();
        }
        return;
      }

      const rowActionBtn = target.closest<HTMLButtonElement>("[data-sess-action]");
      if (rowActionBtn) {
        e.stopPropagation();
        const action = rowActionBtn.dataset.sessAction;
        const sid = rowActionBtn.dataset.sessionId!;
        const fallbackTitle = rowActionBtn.dataset.sessionFallback || "";
        if (action === "pin") {
          void this.sessionMetaStore.togglePin(sid);
        } else if (action === "rename") {
          const rowEl = rowActionBtn.closest<HTMLElement>(".agy-session-item");
          if (rowEl) {
            this.startSessionRowInlineEdit(rowEl, sid, fallbackTitle);
          }
        } else if (action === "delete") {
          this.handleDeleteSingleSession(sid, fallbackTitle);
        }
        return;
      }

      if (target.closest(".agy-session-inline-input")) {
        e.stopPropagation();
        return;
      }

      const item = target.closest<HTMLElement>("[data-session-id]");
      if (!item) return;
      const sid = item.dataset.sessionId!;
      const title = item.dataset.sessionTitle || "";
      this.closeHeaderPopovers();
      void this.acpService.loadSession(sid, title);
    });

    // Composer toolbar trigger buttons (+ menu, unified model+effort pill, mode, workspace, permission)
    this.rootEl.querySelector(".agy-toolbar-left")!.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-composer-menu]");
      if (!btn || btn.disabled) return;
      this.hideTooltip();
      const menu = btn.dataset.composerMenu as "plus" | "model" | "mode" | "workspace" | "perm";
      this.toggleComposerMenu(menu);
    });

    // Unified composer popover clicks
    this.composerPopoverEl.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;

      const plusAct = target.closest<HTMLElement>("[data-plus-action]");
      if (plusAct) {
        const action = plusAct.dataset.plusAction;
        this.closeComposerMenu();
        if (action === "attach-doc") {
          void this.handleAttachCurrentDoc();
        } else if (action === "attach-file") {
          this.fileInputEl.click();
        } else if (action === "set-target") {
          void this.handleSelectTargetDir();
        } else if (action === "manage-prompts") {
          openQuickPromptsDialog(this.settingsManager);
        }
        return;
      }

      const promptItem = target.closest<HTMLElement>("[data-prompt-id]");
      if (promptItem && promptItem.dataset.promptId) {
        void this.applyQuickPrompt(promptItem.dataset.promptId);
        return;
      }

      const cfgChoice = target.closest<HTMLButtonElement>("[data-set-config-id]");
      if (cfgChoice && cfgChoice.dataset.setConfigId && cfgChoice.dataset.setConfigVal !== undefined) {
        const configId = cfgChoice.dataset.setConfigId;
        const val = cfgChoice.dataset.setConfigVal;
        if (configId === "mode" || configId === "thought_level") {
          this.closeComposerMenu();
        }
        void this.acpService
          .setConfigOption(configId, val)
          .then(() => {
            if (configId === "model" && this.openComposerMenu === "model") {
              const nextCtrl = buildComposerControlState(
                this.acpService.store.getState().configOptions,
              );
              // If the chosen model has no thinking-level choices, close automatically;
              // otherwise keep open so the user can pick that model's thinking level right away.
              if (!nextCtrl.thoughtLevel || nextCtrl.thoughtLevel.choices.length <= 1) {
                this.closeComposerMenu();
              } else {
                this.renderComposerPopover(this.acpService.store.getState());
              }
            }
          })
          .catch((err) => {
            showToast(`切换选项失败：${err?.message || err}`, 4000, "error");
          });
        return;
      }

      const wsAction = target.closest<HTMLElement>("[data-workspace-action]");
      if (wsAction) {
        const action = wsAction.dataset.workspaceAction;
        if (action === "clear") {
          this.closeComposerMenu();
          void this.acpService.setSessionWorkspaceDirs([]).catch((err) => {
            showToast(`更新工作文件夹失败：${err?.message || err}`, 4000, "error");
          });
        } else if (action === "pick") {
          void this.handlePickWorkspaceFolder();
        }
        return;
      }

      const removeWsBtn = target.closest<HTMLElement>("[data-remove-workspace-idx]");
      if (removeWsBtn) {
        const idx = Number.parseInt(removeWsBtn.dataset.removeWorkspaceIdx || "-1", 10);
        const cur = this.acpService.store.getState().workspaceDirs;
        if (!Number.isNaN(idx) && idx >= 0 && idx < cur.length) {
          const next = cur.filter((_, i) => i !== idx);
          void this.acpService
            .setSessionWorkspaceDirs(next)
            .then(() => {
              if (this.openComposerMenu === "workspace") {
                this.renderComposerPopover(this.acpService.store.getState());
              }
            })
            .catch((err) => {
              showToast(`移除工作文件夹失败：${err?.message || err}`, 4000, "error");
            });
        }
        return;
      }

      const addRecentWs = target.closest<HTMLElement>("[data-add-workspace-dir]");
      if (addRecentWs && addRecentWs.dataset.addWorkspaceDir) {
        const dir = addRecentWs.dataset.addWorkspaceDir;
        if (!isExistingDirectory(dir)) {
          showToast("该目录已不存在，请重新选择文件夹", 3200, "warn");
          return;
        }
        const cur = this.acpService.store.getState().workspaceDirs;
        const next = normalizeWorkspaceDirs([...cur, dir]);
        this.closeComposerMenu();
        void this.acpService.setSessionWorkspaceDirs(next).catch((err) => {
          showToast(`添加工作文件夹失败：${err?.message || err}`, 4000, "error");
        });
        return;
      }

      const permChoice = target.closest<HTMLButtonElement>("[data-set-perm]");
      if (permChoice && permChoice.dataset.setPerm) {
        const curState = this.acpService.store.getState();
        const prevPolicy = curState.permissionPolicy;
        const nextPolicy = normalizePermissionPolicy(permChoice.dataset.setPerm);
        this.closeComposerMenu();
        if (nextPolicy === "allow_all" && prevPolicy !== "allow_all") {
          openConfirmDialog({
            title: "确认开启「Allow all（高危）」",
            contentHtml:
              "开启后，<strong>仅当前对话</strong>中 AI 调用本机终端命令、磁盘文件读写及其他外部 MCP 将跳过弹窗直接执行（不影响其他并发或新建对话）。<br/><br/>日常整理笔记与工作区文件建议选择「Read/Write」。确定仅为当前会话放行全部工具权限吗？",
            confirmLabel: "确认",
            danger: true,
            onConfirm: () => {
              void this.acpService.setSessionPermissionPolicy("allow_all");
            },
          });
          return;
        }
        void this.acpService.setSessionPermissionPolicy(nextPolicy);
      }
    });

    // Context chip interactions (block, image, target dir, session write badge)
    this.contextBarEl.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      const removeBlockIdx = target.closest<HTMLElement>("[data-remove-block-idx]");
      if (removeBlockIdx) {
        const idx = Number.parseInt(removeBlockIdx.dataset.removeBlockIdx || "-1", 10);
        if (!Number.isNaN(idx) && idx >= 0) {
          this.contextManager.removeBlockAtIndex(idx);
        }
        return;
      }
      const removeImg = target.closest<HTMLElement>("[data-remove-image]");
      if (removeImg) {
        this.contextManager.removeImage(removeImg.dataset.removeImage!);
        return;
      }
      const removeFile = target.closest<HTMLElement>("[data-remove-file]");
      if (removeFile) {
        this.contextManager.removeFile(removeFile.dataset.removeFile!);
        return;
      }
      if (target.closest("[data-clear-target]")) {
        this.contextManager.setTargetDestination(null);
        return;
      }
      if (target.closest("[data-revoke-session-writes]")) {
        this.acpService.store.setSessionAllowSiYuanWrites(false);
        return;
      }
      const jumpChip = target.closest<HTMLElement>("[data-jump-block]");
      if (jumpChip) {
        this.openSiYuanBlock(jumpChip.dataset.jumpBlock!);
      }
    });

    // Message area clicks
    this.messagesEl.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;

      const onboardBtn = target.closest<HTMLButtonElement>("[data-onboard-action]");
      if (onboardBtn) {
        const action = onboardBtn.dataset.onboardAction;
        if (action === "login") {
          void this.handleInteractiveGoogleLogin();
        } else if (action === "cancel-login") {
          this.acpService.cancelInteractiveLogin();
          this.loginInProgress = false;
          this.welcomeRenderKey = "";
          this.renderMessagesIncremental(this.acpService.store.getState());
        } else if (action === "copy-login-cmd") {
          void navigator.clipboard.writeText("agy login").then(() => {
            showToast("已复制终端登录命令：agy login", 2200, "info");
          });
        } else if (action === "retry-connect") {
          void this.acpService.connect().catch(() => {});
        } else if (action === "open-settings") {
          this.callbacks.onOpenSettings();
        }
        return;
      }

      const blockLink = target.closest<HTMLElement>(".agy-siyuan-link");
      if (blockLink && blockLink.dataset.blockId) {
        e.preventDefault();
        this.openSiYuanBlock(blockLink.dataset.blockId);
        return;
      }

      const diagramToggle = target.closest<HTMLButtonElement>(".agy-diagram-toggle");
      if (diagramToggle) {
        const wrap = diagramToggle.closest<HTMLElement>(".agy-diagram-wrap");
        if (wrap) {
          const box = wrap.querySelector<HTMLElement>(".agy-diagram-box");
          const srcPre = wrap.querySelector<HTMLElement>(".agy-diagram-source");
          if (box && srcPre) {
            const showingSource = !srcPre.classList.contains("agy-hidden");
            srcPre.classList.toggle("agy-hidden", showingSource);
            box.classList.toggle("agy-hidden", !showingSource);
            diagramToggle.textContent = showingSource ? "源码" : "图表";
          }
        }
        return;
      }

      const diagramZoomBtn = target.closest<HTMLButtonElement>(".agy-diagram-zoom");
      if (diagramZoomBtn) {
        const wrap = diagramZoomBtn.closest<HTMLElement>(".agy-diagram-wrap");
        if (wrap) {
          this.openDiagramLightbox(wrap);
        }
        return;
      }

      const diagramBox = target.closest<HTMLElement>(".agy-diagram-box.agy-diagram-ready");
      if (diagramBox) {
        const selText = window.getSelection()?.toString() || "";
        if (!selText.trim()) {
          const wrap = diagramBox.closest<HTMLElement>(".agy-diagram-wrap");
          if (wrap) {
            this.openDiagramLightbox(wrap);
            return;
          }
        }
      }

      const copyLocalImgBtn = target.closest<HTMLButtonElement>("[data-copy-local-img]");
      if (copyLocalImgBtn && copyLocalImgBtn.dataset.copyLocalImg) {
        void this.handleCopyLocalImage(copyLocalImgBtn.dataset.copyLocalImg, copyLocalImgBtn);
        return;
      }

      const zoomImg = target.closest<HTMLElement>("[data-zoom-src]");
      if (zoomImg && zoomImg.dataset.zoomSrc) {
        this.lightbox.open({
          kind: "image",
          src: zoomImg.dataset.zoomSrc,
          caption: zoomImg.dataset.zoomCaption || "",
        });
        return;
      }

      const codeCopy = target.closest<HTMLButtonElement>(".agy-code-copy");
      if (codeCopy && codeCopy.dataset.code) {
        const raw = decodeURIComponent(codeCopy.dataset.code);
        void navigator.clipboard.writeText(raw).then(() => {
          codeCopy.textContent = "已复制";
          setTimeout(() => {
            codeCopy.textContent = "复制";
          }, 1500);
        });
        return;
      }

      const msgAction = target.closest<HTMLButtonElement>("[data-msg-action]");
      if (msgAction) {
        const action = msgAction.dataset.msgAction;
        const msgId = msgAction.dataset.msgId;
        const msg = this.acpService.store.getState().messages.find((m) => m.id === msgId);
        if (!msg) return;
        if (action === "copy") {
          void navigator.clipboard.writeText(msg.text).then(() => {
            const origHtml = msgAction.innerHTML;
            const iconOnly = msgAction.classList.contains("agy-action-icon-btn");
            msgAction.innerHTML = iconOnly ? ICONS.check : `${ICONS.check}<span>已复制</span>`;
            msgAction.classList.add("agy-action-copied");
            setTimeout(() => {
              if (!this.destroyed && msgAction.isConnected) {
                msgAction.innerHTML = origHtml;
                msgAction.classList.remove("agy-action-copied");
              }
            }, 1500);
          });
        } else if (action === "regenerate") {
          void this.handleRegenerateAssistant(msg.id);
        } else if (action === "rewind") {
          void this.handleRewindToUser(msg.id);
        } else if (action === "append") {
          void this.bridge
            .appendMarkdownToActiveDoc(msg.text)
            .then(() => showToast("已追加到当前思源文档末尾", 2500, "info"))
            .catch((err) => {
              const errMsg = err?.message || "追加失败";
              const kind = /当前没有打开/.test(errMsg) ? "warn" : "error";
              showToast(errMsg, 3500, kind);
            });
        } else if (action === "save-doc") {
          void this.handleSaveReplyAsDoc(msg.text);
        }
        return;
      }

      const artAction = target.closest<HTMLButtonElement>("[data-artifact-action]");
      if (artAction) {
        const action = artAction.dataset.artifactAction;
        const fileName = artAction.dataset.artifactFile || "";
        const filePath = artAction.dataset.artifactPath || "";
        if (action === "view") {
          this.openSessionArtifactViewer(fileName || undefined, filePath || undefined);
        } else if (action === "save-doc") {
          const art = this.resolveArtifactRecord(fileName, filePath);
          if (art) {
            void this.handleSaveReplyAsDoc(art.content, art.title);
          } else {
            showToast("未找到对应的计划文件", 2500, "warn");
          }
        } else if (action === "proceed") {
          const art = this.resolveArtifactRecord(fileName, filePath);
          void this.handleProceedFromArtifact(art || undefined);
        }
        return;
      }

      const starterBtn = target.closest<HTMLButtonElement>("[data-starter-id]");
      if (starterBtn && starterBtn.dataset.starterId) {
        void this.applyQuickPrompt(starterBtn.dataset.starterId);
      }
    });

    // Permission card clicks
    this.permissionsEl.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-perm-id]");
      if (!btn) return;
      const permId = btn.dataset.permId!;
      const optionId = btn.dataset.optionId || null;
      if (btn.dataset.permScope === "session-siyuan" && optionId) {
        this.acpService.approveSiYuanWritesForSession(permId, optionId);
      } else {
        this.acpService.store.resolvePermission(permId, optionId);
      }
    });

    this.slashPopoverEl.addEventListener("click", (e) => {
      const item = (e.target as HTMLElement).closest<HTMLElement>("[data-slash-cmd]");
      if (!item || !item.dataset.slashCmd) return;
      this.applySlashCommand(item.dataset.slashCmd);
    });

    this.textareaEl.addEventListener("input", () => {
      this.autoResizeTextarea();
      this.updateSlashMenu();
      this.updateSendButtonState(this.acpService.store.getState());
    });

    this.textareaEl.addEventListener("paste", (e) => {
      this.handlePaste(e);
    });

    this.textareaEl.addEventListener("keydown", (e) => {
      if (this.slashMatches.length > 0 && !e.isComposing) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          this.slashSelectedIdx = (this.slashSelectedIdx + 1) % this.slashMatches.length;
          this.updateSlashSelection();
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          this.slashSelectedIdx =
            (this.slashSelectedIdx - 1 + this.slashMatches.length) % this.slashMatches.length;
          this.updateSlashSelection();
          return;
        }
        if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
          e.preventDefault();
          const chosen = this.slashMatches[this.slashSelectedIdx];
          if (chosen) {
            this.applySlashCommand(chosen.name);
          }
          return;
        }
      }

      const shortcut = normalizeSendShortcut(this.settingsManager.get().sendShortcut);
      const shouldSend =
        shortcut === "ctrl_enter"
          ? e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing
          : e.key === "Enter" && !e.shiftKey && !e.isComposing;

      if (shouldSend) {
        e.preventDefault();
        // While running, send shortcut NEVER accidentally cancels: if there is text/image, queue it cleanly!
        void this.handleSubmitFromTextarea();
      }
    });

    this.sendBtnEl.addEventListener("click", () => {
      const state = this.acpService.store.getState();
      if (state.isRunning) {
        void this.acpService.cancelTurn();
      } else {
        void this.handleSubmitFromTextarea();
      }
    });
  }

  private closeHeaderPopovers(): void {
    if (!this.openQuotaMenu && !this.openSessionMenu && !this.openMoreMenu) return;
    this.openQuotaMenu = false;
    this.openSessionMenu = false;
    this.openMoreMenu = false;
    const st = this.acpService.store.getState();
    this.renderMorePopover();
    this.renderQuotaPopover(st);
    this.renderSessionPopover(st);
  }

  private renderMorePopover(): void {
    if (!this.openMoreMenu) {
      this.morePopoverEl.classList.add("agy-hidden");
      return;
    }
    const isWindow = this.mode === "window";
    const newWinItem =
      !isWindow && this.callbacks.onOpenInNewWindow
        ? `<button type="button" class="agy-menu-item" data-more-action="new-window">
             ${ICONS.externalWindow}
             <span>在新窗口中打开</span>
           </button>`
        : "";

    this.morePopoverEl.innerHTML = `
      ${newWinItem}
      <button type="button" class="agy-menu-item" data-more-action="export-chat">
        ${ICONS.saveDoc}
        <span>导出对话为文档</span>
      </button>
      <div class="agy-menu-sep"></div>
      <button type="button" class="agy-menu-item" data-more-action="reconnect">
        ${ICONS.refresh}
        <span>重新连接</span>
      </button>
      <button type="button" class="agy-menu-item" data-more-action="settings">
        ${ICONS.settings}
        <span>插件设置</span>
      </button>
    `;
    this.morePopoverEl.classList.remove("agy-hidden");
  }

  private closeSlashMenu(): void {
    if (this.slashMatches.length === 0) return;
    this.slashMatches = [];
    this.slashSelectedIdx = 0;
    this.slashPopoverEl.classList.add("agy-hidden");
    this.slashPopoverEl.innerHTML = "";
  }

  private closeComposerMenu(): void {
    if (!this.openComposerMenu) return;
    this.openComposerMenu = null;
    this.composerPopoverEl.classList.add("agy-hidden");
    this.composerPopoverEl.innerHTML = "";
    this.syncComposerMenuActiveBtn();
  }

  private toggleComposerMenu(menu: "plus" | "model" | "mode" | "workspace" | "perm"): void {
    this.closeSlashMenu();
    if (this.openComposerMenu === menu) {
      this.closeComposerMenu();
      return;
    }
    this.openComposerMenu = menu;
    this.renderComposerPopover(this.acpService.store.getState());
    this.syncComposerMenuActiveBtn();
  }

  private syncComposerMenuActiveBtn(): void {
    this.rootEl
      .querySelectorAll<HTMLButtonElement>("[data-composer-menu]")
      .forEach((btn) => {
        btn.classList.toggle(
          "agy-composer-trigger-open",
          Boolean(this.openComposerMenu && btn.dataset.composerMenu === this.openComposerMenu),
        );
      });
  }

  private renderComposerPopover(state: SessionState): void {
    if (!this.openComposerMenu) {
      this.composerPopoverEl.classList.add("agy-hidden");
      return;
    }

    const menu = this.openComposerMenu;
    this.composerPopoverEl.className = `agy-composer-popover agy-cpop-${menu}`;

    if (menu === "plus") {
      const dest = this.contextManager.getTargetDestination();
      const docItem =
        this.mode === "window"
          ? ""
          : `<button type="button" class="agy-cpop-item" data-plus-action="attach-doc">
               <span class="agy-cpop-icon">${ICONS.filePlus}</span>
               <span class="agy-cpop-body">
                 <span class="agy-cpop-title">附加当前思源文档</span>
               </span>
             </button>`;
      const targetDescHtml = dest
        ? `<span class="agy-cpop-desc">${escapeHtml(`${dest.notebookName}${dest.parentHpath}`)}</span>`
        : "";

      this.composerPopoverEl.innerHTML = `
        <div class="agy-cpop-group">
          ${docItem}
          <button type="button" class="agy-cpop-item" data-plus-action="attach-file">
            <span class="agy-cpop-icon">${ICONS.paperclip}</span>
            <span class="agy-cpop-body">
              <span class="agy-cpop-title">附加本地文件</span>
              <span class="agy-cpop-desc">PDF、文档、代码或图片</span>
            </span>
          </button>
          <button type="button" class="agy-cpop-item" data-plus-action="set-target">
            <span class="agy-cpop-icon">${ICONS.folder}</span>
            <span class="agy-cpop-body">
              <span class="agy-cpop-title">指定生成目录</span>
              ${targetDescHtml}
            </span>
          </button>
        </div>
        <div class="agy-menu-sep"></div>
        <div class="agy-cpop-section-row">
          <span class="agy-cpop-section-head">${ICONS.bolt}<span>快捷指令</span></span>
          <button type="button" class="agy-cpop-manage-btn" data-plus-action="manage-prompts">管理</button>
        </div>
        <div class="agy-cpop-group agy-cpop-prompts-scroll">
          ${mergeQuickPrompts(this.settingsManager.get().customQuickPrompts)
            .map(
              (p) => `
                <button type="button" class="agy-cpop-item agy-cpop-item-compact" data-prompt-id="${escapeHtml(p.id)}">
                  <span class="agy-cpop-icon agy-cpop-prompt-icon">${p.isCustom ? ICONS.edit : ICONS.bolt}</span>
                  <span class="agy-cpop-body">
                    <span class="agy-cpop-title">${escapeHtml(p.title)}</span>
                  </span>
                  ${p.isCustom ? `<span class="agy-cpop-custom-tag">自定义</span>` : ""}
                </button>
              `,
            )
            .join("")}
        </div>
      `;
      return;
    }

    if (menu === "model") {
      const ctrl = buildComposerControlState(state.configOptions);
      const modelsHtml =
        ctrl.model && ctrl.model.choices.length > 0
          ? `<div class="agy-cpop-group agy-cpop-scroll">
               ${ctrl.model.choices
                 .map((c) => {
                   const active = c.value === ctrl.model!.currentValue;
                   return `
                     <button type="button" class="agy-cpop-item agy-cpop-choice${active ? " agy-cpop-choice-active" : ""}" data-set-config-id="model" data-set-config-val="${escapeHtml(c.value)}"${state.isRunning ? " disabled" : ""}>
                       <span class="agy-cpop-title">${escapeHtml(c.label)}</span>
                       <span class="agy-cpop-check">${active ? ICONS.check : ""}</span>
                     </button>
                   `;
                 })
                 .join("")}
             </div>`
          : `<div class="agy-popover-empty">连接后可选择模型</div>`;

      const effortHtml =
        ctrl.thoughtLevel && ctrl.thoughtLevel.choices.length > 0
          ? `<div class="agy-menu-sep"></div>
             <div class="agy-cpop-effort-wrap">
               <div class="agy-cpop-section-head"><span>思考强度</span></div>
               <div class="agy-effort-seg">
                 ${ctrl.thoughtLevel.choices
                   .map((c) => {
                     const active = c.value === ctrl.thoughtLevel!.currentValue;
                     return `<button type="button" class="agy-effort-pill${active ? " agy-effort-pill-active" : ""}" data-set-config-id="thought_level" data-set-config-val="${escapeHtml(c.value)}"${state.isRunning ? " disabled" : ""}>${escapeHtml(c.label)}</button>`;
                   })
                   .join("")}
               </div>
             </div>`
          : "";

      this.composerPopoverEl.innerHTML = `${modelsHtml}${effortHtml}`;
      return;
    }

    if (menu === "mode") {
      const ctrl = buildComposerControlState(state.configOptions);
      if (!ctrl.mode) {
        this.closeComposerMenu();
        return;
      }
      this.composerPopoverEl.innerHTML = `
        <div class="agy-cpop-group">
          ${ctrl.mode.choices
            .map((c) => {
              const active = c.value === ctrl.mode!.currentValue;
              return `
                <button type="button" class="agy-cpop-item agy-cpop-choice${active ? " agy-cpop-choice-active" : ""}" data-set-config-id="mode" data-set-config-val="${escapeHtml(c.value)}"${state.isRunning ? " disabled" : ""}>
                  <span class="agy-cpop-body">
                    <span class="agy-cpop-title">${escapeHtml(c.label)}</span>
                    ${c.description ? `<span class="agy-cpop-desc">${escapeHtml(c.description)}</span>` : ""}
                  </span>
                  <span class="agy-cpop-check">${active ? ICONS.check : ""}</span>
                </button>
              `;
            })
            .join("")}
        </div>
      `;
      return;
    }

    if (menu === "workspace") {
      const dirs = state.workspaceDirs;

      if (dirs.length === 0) {
        const recentCandidates = this.settingsManager.get().recentWorkspaceDirs.slice(0, 4);
        const recentHtml =
          recentCandidates.length > 0
            ? `<div class="agy-menu-sep"></div>
               <div class="agy-cpop-section-head"><span>最近</span></div>
               <div class="agy-cpop-group">
                 ${recentCandidates
                   .map((dir) => {
                     const name = formatWorkspaceFolderName(dir);
                     return `
                       <button type="button" class="agy-cpop-item agy-cpop-item-compact" data-add-workspace-dir="${escapeHtml(dir)}" data-tip="${escapeHtml(dir)}">
                         <span class="agy-cpop-icon">${ICONS.folder}</span>
                         <span class="agy-cpop-title">${escapeHtml(name)}</span>
                       </button>
                     `;
                   })
                   .join("")}
               </div>`
            : "";

        this.composerPopoverEl.innerHTML = `
          <div class="agy-cpop-group">
            <button type="button" class="agy-cpop-item" data-workspace-action="pick">
              <span class="agy-cpop-icon">${ICONS.folderPlus}</span>
              <span class="agy-cpop-title">添加工作文件夹…</span>
            </button>
          </div>
          ${recentHtml}
        `;
        return;
      }

      const mountedRowsHtml = dirs
        .map((dir, idx) => {
          const name = formatWorkspaceFolderName(dir);
          return `
            <div class="agy-cpop-ws-row" data-tip="${escapeHtml(dir)}">
              <span class="agy-cpop-icon agy-cpop-ws-active-icon">${ICONS.folderOpen}</span>
              <span class="agy-cpop-title">${escapeHtml(name)}</span>
              <button type="button" class="agy-cpop-ws-remove" data-remove-workspace-idx="${idx}" data-tip="移除">${ICONS.close}</button>
            </div>
          `;
        })
        .join("");

      this.composerPopoverEl.innerHTML = `
        <div class="agy-cpop-group">
          ${mountedRowsHtml}
          <button type="button" class="agy-cpop-item" data-workspace-action="pick">
            <span class="agy-cpop-icon">${ICONS.folderPlus}</span>
            <span class="agy-cpop-title">添加工作文件夹…</span>
          </button>
        </div>
        <div class="agy-menu-sep"></div>
        <div class="agy-cpop-group">
          <button type="button" class="agy-cpop-item" data-workspace-action="clear">
            <span class="agy-cpop-icon">${ICONS.folderOff}</span>
            <span class="agy-cpop-title">不使用工作文件夹</span>
          </button>
        </div>
      `;
      return;
    }

    if (menu === "perm") {
      const curPolicy = state.permissionPolicy;
      const hasWorkspaces = state.workspaceDirs.length > 0;
      this.composerPopoverEl.innerHTML = `
        <div class="agy-cpop-group">
          ${PERMISSION_POLICY_OPTIONS.map((rawOpt) => {
            const opt = getPermissionPolicyDisplay(rawOpt.value, hasWorkspaces);
            const active = opt.value === curPolicy;
            const icon =
              opt.value === "allow_all"
                ? ICONS.shieldAlert
                : opt.value === "siyuan_readwrite"
                  ? ICONS.shieldCheck
                  : opt.value === "ask_all"
                    ? ICONS.lock
                    : ICONS.shield;
            return `
              <button type="button" class="agy-cpop-item agy-cpop-choice${active ? " agy-cpop-choice-active" : ""}${opt.highRisk ? " agy-cpop-choice-danger" : ""}" data-set-perm="${escapeHtml(opt.value)}">
                <span class="agy-cpop-icon">${icon}</span>
                <span class="agy-cpop-body">
                  <span class="agy-cpop-title">${escapeHtml(opt.shortLabel)}</span>
                  <span class="agy-cpop-desc">${escapeHtml(opt.description)}</span>
                </span>
                <span class="agy-cpop-check">${active ? ICONS.check : ""}</span>
              </button>
            `;
          }).join("")}
        </div>
      `;
    }
  }

  private async handlePickWorkspaceFolder(): Promise<void> {
    const cur = this.acpService.store.getState().workspaceDirs;
    this.closeComposerMenu();
    try {
      const chosen = await pickLocalDirectory(cur[cur.length - 1]);
      if (!chosen) return;
      const normChosen = normalizeFsPath(chosen);
      const alreadyMounted = cur.some(
        (d) => normalizeFsPath(d).toLowerCase() === normChosen.toLowerCase(),
      );
      if (alreadyMounted) {
        showToast("该工作文件夹已在当前会话中", 2000, "info");
        return;
      }
      const next = normalizeWorkspaceDirs([...cur, chosen]);
      await this.acpService.setSessionWorkspaceDirs(next);
    } catch (err: any) {
      showToast(err?.message || "选择工作文件夹失败", 3500, "warn");
    }
  }

  private async applyQuickPrompt(promptId: string): Promise<void> {
    const allPrompts = mergeQuickPrompts(this.settingsManager.get().customQuickPrompts);
    const item = allPrompts.find((p) => p.id === promptId);
    if (!item) return;
    this.closeComposerMenu();

    if (item.suggestTargetDir && !this.contextManager.getTargetDestination()) {
      await this.handleSelectTargetDir();
    }

    const existing = this.textareaEl.value.trim();
    this.textareaEl.value = existing ? `${existing}\n${item.prompt}` : item.prompt;
    this.autoResizeTextarea();
    this.updateSendButtonState(this.acpService.store.getState());
    this.textareaEl.focus();
  }

  private updateSlashMenu(): void {
    const val = this.textareaEl.value;
    const match = val.match(/^\/([^\s]*)$/);
    if (!match) {
      this.closeSlashMenu();
      return;
    }

    const query = match[1].toLowerCase();
    const state = this.acpService.store.getState();
    const baseCommands =
      state.availableCommands.length > 0
        ? state.availableCommands
        : [
            { name: "usage", description: "查看当前会话 token 用量与账号额度" },
            { name: "compact", description: "压缩当前对话上下文" },
            { name: "plan", description: "进入规划模式" },
            { name: "siyuan", description: "调用思源笔记操作规范" },
          ];
    const hasArtifactCmd = baseCommands.some((c) => c.name.toLowerCase() === "artifact");
    const sourceCommands = hasArtifactCmd
      ? baseCommands
      : [
          { name: "artifact", description: "查看当前会话生成的执行计划与成果物文档" },
          ...baseCommands,
        ];

    const filtered = sourceCommands
      .filter((c) => c.name.toLowerCase().includes(query))
      .slice(0, 50);

    if (filtered.length === 0) {
      this.closeSlashMenu();
      return;
    }

    this.slashMatches = filtered;
    this.slashSelectedIdx = Math.min(this.slashSelectedIdx, filtered.length - 1);
    this.renderSlashPopover();
  }

  private renderSlashPopover(): void {
    if (this.slashMatches.length === 0) {
      this.slashPopoverEl.classList.add("agy-hidden");
      return;
    }
    this.slashPopoverEl.classList.remove("agy-hidden");
    this.slashPopoverEl.innerHTML = this.slashMatches
      .map((cmd, idx) => {
        const active = idx === this.slashSelectedIdx ? " agy-slash-active" : "";
        const desc = cmd.description.replace(/\s+/g, " ").trim();
        return `
          <div class="agy-slash-item${active}" data-slash-idx="${idx}" data-slash-cmd="${escapeHtml(cmd.name)}">
            <span class="agy-slash-name">/${escapeHtml(cmd.name)}</span>
            <span class="agy-slash-desc">${escapeHtml(desc.slice(0, 72))}</span>
          </div>
        `;
      })
      .join("");
    this.scrollActiveSlashItemIntoView();
  }

  private updateSlashSelection(): void {
    const items = this.slashPopoverEl.querySelectorAll<HTMLElement>(".agy-slash-item");
    items.forEach((el, idx) => {
      el.classList.toggle("agy-slash-active", idx === this.slashSelectedIdx);
    });
    this.scrollActiveSlashItemIntoView();
  }

  private scrollActiveSlashItemIntoView(): void {
    const activeEl = this.slashPopoverEl.querySelector<HTMLElement>(".agy-slash-active");
    if (activeEl) {
      activeEl.scrollIntoView({ block: "nearest" });
    }
  }

  private applySlashCommand(name: string): void {
    if (name.toLowerCase() === "artifact") {
      this.textareaEl.value = "";
      this.closeSlashMenu();
      this.autoResizeTextarea();
      this.updateSendButtonState(this.acpService.store.getState());
      this.openSessionArtifactViewer();
      return;
    }
    this.textareaEl.value = `/${name} `;
    this.closeSlashMenu();
    this.autoResizeTextarea();
    this.updateSendButtonState(this.acpService.store.getState());
    this.textareaEl.focus();
  }

  private handlePaste(e: ClipboardEvent): void {
    const items = e.clipboardData?.items;
    if (!items) return;

    const imageFiles: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }

    if (imageFiles.length === 0) return;

    e.stopPropagation();

    const hasText = Boolean(e.clipboardData?.getData("text/plain"));
    if (!hasText) {
      e.preventDefault();
    }

    for (const file of imageFiles) {
      if (file.size > MAX_PASTED_IMAGE_BYTES) {
        showToast(`图片 ${file.name || "截图"} 超过 8MB 限制，已跳过`, 3500, "warn");
        continue;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === "string" ? reader.result : "";
        const commaIdx = dataUrl.indexOf(",");
        if (commaIdx < 0) return;
        const base64Data = dataUrl.slice(commaIdx + 1);
        const mimeType = file.type || "image/png";
        const ext = mimeType.split("/")[1] || "png";
        const name = file.name && file.name !== "image.png" ? file.name : `截图.${ext}`;
        this.contextManager.addImage({
          name,
          mimeType,
          base64Data,
          dataUrl,
          sizeBytes: file.size,
        });
      };
      reader.readAsDataURL(file);
    }
  }

  private scheduleRender(): void {
    if (this.destroyed || this.renderRafId !== null) return;
    this.renderRafId = window.requestAnimationFrame(() => {
      this.renderRafId = null;
      if (!this.destroyed) {
        this.renderStateNow(this.acpService.store.getState());
      }
    });
  }

  public focusInput(): void {
    this.textareaEl.focus();
  }

  public toggleFullscreen(): void {
    if (this.mode === "window") return;
    this.setFullscreen(!this.isFullscreen);
  }

  public setFullscreen(enable: boolean): void {
    if (this.mode === "window" || this.isFullscreen === enable) return;
    this.isFullscreen = enable;

    if (enable) {
      const host = document.createElement("div");
      host.className = "agy-fullscreen-host";
      const toolbarEl = document.getElementById("toolbar");
      const topOffset = toolbarEl ? Math.round(toolbarEl.getBoundingClientRect().height) : 0;
      host.style.top = `${topOffset}px`;
      // Allocate from SiYuan's own `window.siyuan.zIndex` counter so the overlay sits ABOVE
      // docks/editors (z-index 6-9) while EVERY subsequent SiYuan Dialog, confirm, input dialog,
      // Setting modal, Artifact viewer, menu, and toast automatically gets ++zIndex above it!
      const sy = (window as any)?.siyuan;
      const hostZ = sy && typeof sy.zIndex === "number" ? ++sy.zIndex : 10;
      host.style.zIndex = String(hostZ);
      document.body.appendChild(host);
      host.appendChild(this.dockEl);
      this.dockEl.classList.add("agy-dock-fullscreen", "agy-dock-wide");
      this.fullscreenHostEl = host;
    } else {
      this.dockEl.classList.remove("agy-dock-fullscreen", "agy-dock-wide");
      this.rootEl.appendChild(this.dockEl);
      this.fullscreenHostEl?.remove();
      this.fullscreenHostEl = null;
    }
    this.renderFullscreenButtonState();
    this.focusInput();
  }

  public syncSiYuanTypography(): void {
    const settings = this.settingsManager.get();
    const syConfig = (window as any)?.siyuan?.config?.editor;
    const resolved = resolveTypographyVars(settings, {
      fontFamily: typeof syConfig?.fontFamily === "string" ? syConfig.fontFamily : undefined,
      fontSize: typeof syConfig?.fontSize === "number" ? syConfig.fontSize : undefined,
    });
    const wideMaxWidth = resolveWideMaxWidthCss(settings.wideMaxWidth);
    const sig = `${resolved.outputFont}|${resolved.outputSize}|${resolved.inputFont}|${resolved.inputSize}|${wideMaxWidth}`;
    if (this.lastTypographySig === sig) return;
    this.lastTypographySig = sig;
    this.dockEl.style.setProperty("--agy-output-font", resolved.outputFont);
    this.dockEl.style.setProperty("--agy-output-size", resolved.outputSize);
    this.dockEl.style.setProperty("--agy-input-font", resolved.inputFont);
    this.dockEl.style.setProperty("--agy-input-size", resolved.inputSize);
    this.dockEl.style.setProperty("--agy-wide-max-width", wideMaxWidth);
  }

  private toggleQuotaPopover(): void {
    const next = !this.openQuotaMenu;
    this.closeHeaderPopovers();
    this.openQuotaMenu = next;
    const state = this.acpService.store.getState();
    this.renderQuotaPopover(state);
    if (this.openQuotaMenu && !this.quotaLoading) {
      const isStale = !this.quotaSnapshot || Date.now() - this.quotaSnapshot.fetchedAt > 30_000;
      if (isStale) {
        void this.refreshQuota();
      }
    }
  }

  private async refreshQuota(): Promise<void> {
    if (this.quotaLoading) return;
    this.quotaLoading = true;
    this.quotaError = null;
    this.renderQuotaPopover(this.acpService.store.getState());
    try {
      this.quotaSnapshot = await fetchAccountQuota(this.settingsManager);
    } catch (err: any) {
      this.quotaError = err?.message || String(err);
    } finally {
      this.quotaLoading = false;
      this.renderQuotaPopover(this.acpService.store.getState());
    }
  }

  private autoResizeTextarea(): void {
    this.textareaEl.style.height = "auto";
    const sh = this.textareaEl.scrollHeight;
    const nextHeight = Math.min(Math.max(sh, 32), 180);
    this.textareaEl.style.height = `${nextHeight}px`;
    this.textareaEl.style.overflowY = sh > 180 ? "auto" : "hidden";
  }

  private async handleNewSession(): Promise<void> {
    try {
      if (this.acpService.store.getState().connectionState !== "connected") {
        await this.acpService.connect();
      } else {
        await this.acpService.createNewSession();
      }
    } catch (err: any) {
      showToast(`新建对话失败：${err?.message || err}`, 4000, "error");
    }
  }

  private async handleAttachCurrentDoc(): Promise<void> {
    try {
      const ctx = await this.bridge.getCurrentDocumentContext();
      if (!ctx) {
        showToast("当前没有打开的思源文档，请先打开目标文档。", 3000, "warn");
        return;
      }
      this.contextManager.addBlock(ctx);
      this.focusInput();
    } catch (err: any) {
      showToast(`读取当前文档失败：${err?.message || err}`, 4000, "error");
    }
  }

  private async handleSelectTargetDir(): Promise<void> {
    const dest = await openTargetDirDialog(this.bridge, {
      title: "指定 Antigravity 生成思源文档的目标目录",
      confirmLabel: "设为目标目录",
      initial: this.contextManager.getTargetDestination(),
      requireTitle: false,
    });
    if (dest) {
      this.contextManager.setTargetDestination(dest);
    }
  }

  private async handleExportConversationAsDoc(): Promise<void> {
    const state = this.acpService.store.getState();
    const displayTitle = this.sessionMetaStore.getDisplayTitle(
      state.sessionId,
      state.sessionTitle,
    );
    const md = formatConversationAsMarkdown(displayTitle, state.messages);
    if (!md) {
      showToast("当前对话还没有可导出的问答内容", 2200, "info");
      return;
    }
    const rawDefaultTitle =
      displayTitle && displayTitle !== "Antigravity" && displayTitle !== "新对话"
        ? displayTitle
        : `Antigravity 对话 ${new Date().toISOString().slice(0, 10)}`;
    const defaultTitle = rawDefaultTitle.replace(/[\\/]+/g, " - ").replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, 80);
    const dest = await openTargetDirDialog(this.bridge, {
      title: "导出整场对话为思源文档",
      confirmLabel: "导出文档",
      initial: this.contextManager.getTargetDestination(),
      requireTitle: true,
      defaultDocTitle: defaultTitle,
    });
    if (!dest || !dest.suggestedTitle) return;

    try {
      const { docId, finalHpath, renamed } = await this.bridge.createDocumentSafely({
        notebookId: dest.notebookId,
        parentHpath: dest.parentHpath,
        title: dest.suggestedTitle,
        markdown: md,
      });
      showToast(
        renamed
          ? `检测到同名文档，已导出为：${finalHpath}`
          : `已导出对话到：${finalHpath}`,
        3200,
        "info",
      );
      this.openSiYuanBlock(docId);
    } catch (err: any) {
      showToast(`导出对话失败：${err?.message || err}`, 4000, "error");
    }
  }

  private openSiYuanBlock(blockId: string): void {
    if (this.isFullscreen) {
      this.setFullscreen(false);
    }
    this.bridge.openBlock(blockId);
  }

  private async handleSaveReplyAsDoc(markdown: string, defaultTitleOverride?: string): Promise<void> {
    const dest = await openTargetDirDialog(this.bridge, {
      title: "保存为思源文档",
      confirmLabel: "创建文档",
      initial: this.contextManager.getTargetDestination(),
      requireTitle: true,
      defaultDocTitle:
        defaultTitleOverride || `Antigravity 笔记 ${new Date().toISOString().slice(0, 10)}`,
    });
    if (!dest || !dest.suggestedTitle) return;

    try {
      const { docId, finalHpath, renamed } = await this.bridge.createDocumentSafely({
        notebookId: dest.notebookId,
        parentHpath: dest.parentHpath,
        title: dest.suggestedTitle,
        markdown,
      });
      showToast(
        renamed
          ? `检测到同名文档，已保存为：${finalHpath}`
          : `已创建文档：${finalHpath}`,
        3200,
        "info",
      );
      this.openSiYuanBlock(docId);
    } catch (err: any) {
      showToast(`创建文档失败：${err?.message || err}`, 4000, "error");
    }
  }

  private async handleRewindToUser(userMsgId: string): Promise<void> {
    const state = this.acpService.store.getState();
    const idx = state.messages.findIndex((m) => m.id === userMsgId && m.role === "user");
    if (idx < 0) return;

    const laterUserCount = state.messages.slice(idx + 1).filter((m) => m.role === "user").length;
    const doRewind = async () => {
      try {
        const target = await this.acpService.rewindToUserMessage(userMsgId);
        if (!target) return;
        this.textareaEl.value = target.text === "[图片]" ? "" : target.text;
        this.contextManager.clearImages();
        if (target.attachedImagePayloads && target.attachedImagePayloads.length > 0) {
          for (const img of target.attachedImagePayloads) {
            this.contextManager.addImage({
              name: img.name,
              mimeType: img.mimeType,
              base64Data: img.base64Data,
              dataUrl: img.dataUrl,
              sizeBytes: img.sizeBytes ?? Math.round((img.base64Data.length * 3) / 4),
            });
          }
        }
        this.autoResizeTextarea();
        this.updateSendButtonState(this.acpService.store.getState());
        this.textareaEl.focus();
      } catch (err: any) {
        showToast(`回退失败：${err?.message || err}`, 4000, "error");
      }
    };

    if (laterUserCount > 0) {
      openConfirmDialog({
        title: "回退到当前提问",
        contentHtml: `回退后将移除该提问及其后的 ${laterUserCount} 轮后续对话，并将此提问放回输入框重新编辑。确定继续吗？`,
        confirmLabel: "确认",
        onConfirm: () => {
          void doRewind();
        },
      });
    } else {
      await doRewind();
    }
  }

  private async handleRegenerateAssistant(assistantMsgId: string): Promise<void> {
    const { userMessage, hasSubsequentTurns } =
      this.acpService.store.findPairedUserMessage(assistantMsgId);
    if (!userMessage) {
      showToast("未找到该回答对应的提问", 3000, "warn");
      return;
    }

    const doRegenerate = async () => {
      this.shouldStickToBottom = true;
      try {
        await this.acpService.regenerateAssistantMessage(assistantMsgId);
      } catch (err: any) {
        showToast(`重新生成失败：${err?.message || err}`, 4000, "error");
      }
    };

    if (hasSubsequentTurns) {
      openConfirmDialog({
        title: "重新生成回答",
        contentHtml: "重新生成该历史回答将移除其后的后续对话轮次，确定继续吗？",
        confirmLabel: "确认",
        onConfirm: () => {
          void doRegenerate();
        },
      });
    } else {
      await doRegenerate();
    }
  }

  private scheduleScrollSync(): void {
    if (this.destroyed || this.scrollSpyRafId !== null) return;
    this.scrollSpyRafId = window.requestAnimationFrame(() => {
      this.scrollSpyRafId = null;
      if (this.destroyed) return;
      const scrollTop = this.messagesEl.scrollTop;
      const distFromBottom =
        this.messagesEl.scrollHeight - scrollTop - this.messagesEl.clientHeight;
      if (!this.programmaticScroll && !this.isUserDraggingScrollbar) {
        this.shouldStickToBottom = distFromBottom < 36;
      }
      this.setScrollBottomBtnHidden(distFromBottom <= 120);
      this.updateActiveTurnFromScroll(scrollTop);
    });
  }

  private rebuildTurnOffsets(scrollTop: number): void {
    this.turnOffsets = [];
    this.turnOffsetsDirty = false;
    if (this.renderedSimple.size === 0) return;

    let containerTop: number | null = null;
    for (const [id, slot] of this.renderedSimple) {
      const el = slot.el;
      if (!el.classList.contains("agy-msg-user")) continue;
      if (containerTop === null) {
        containerTop = this.messagesEl.getBoundingClientRect().top;
      }
      const top = el.getBoundingClientRect().top - containerTop + scrollTop;
      this.turnOffsets.push({ id, top });
    }
  }

  private updateActiveTurnFromScroll(scrollTop: number): void {
    if (this.renderedSimple.size === 0) return;
    if (this.turnOffsetsDirty) {
      this.rebuildTurnOffsets(scrollTop);
    }
    if (this.turnOffsets.length === 0) return;

    const threshold = scrollTop + 80;
    let activeId = this.turnOffsets[0].id;
    for (let i = 1; i < this.turnOffsets.length; i++) {
      if (this.turnOffsets[i].top <= threshold) {
        activeId = this.turnOffsets[i].id;
      } else {
        break;
      }
    }

    if (activeId !== this.activeTurnUserId) {
      this.activeTurnUserId = activeId;
      this.syncTurnNavActiveHighlight();
    }
  }

  private scrollToTurn(userMsgId: string): void {
    const targetEl = this.messagesInnerEl.querySelector<HTMLElement>(
      `.agy-msg-user[data-msg-id="${CSS.escape(userMsgId)}"]`,
    );
    if (!targetEl) return;
    this.shouldStickToBottom = false;
    targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
    this.activeTurnUserId = userMsgId;
    this.syncTurnNavActiveHighlight();

    targetEl.classList.remove("agy-msg-flash");
    void targetEl.offsetWidth;
    targetEl.classList.add("agy-msg-flash");
  }

  private renderTurnNavigator(state: SessionState): void {
    const userTurns = state.messages.filter((m) => m.role === "user");
    if (userTurns.length === 0) {
      this.closeTurnNav();
      if (this.turnNavSig !== "") {
        this.turnNavSig = "";
        this.activeTurnUserId = null;
        this.renderedActiveTurnId = null;
        this.turnNavItems.clear();
        this.turnOffsets = [];
        this.turnOffsetsDirty = true;
        this.turnNavEl.classList.add("agy-hidden");
        this.turnNavEl.innerHTML = "";
      }
      return;
    }

    const sig = userTurns.map((m) => `${m.id}:${m.text.slice(0, 36)}`).join("|");
    if (this.turnNavSig === sig) {
      this.syncTurnNavActiveHighlight();
      return;
    }
    this.turnNavSig = sig;
    if (!this.activeTurnUserId || !userTurns.some((u) => u.id === this.activeTurnUserId)) {
      this.activeTurnUserId = userTurns[userTurns.length - 1].id;
    }

    const ticksHtml = userTurns
      .map((u) => {
        const active = u.id === this.activeTurnUserId ? " agy-turn-active" : "";
        return `<button type="button" class="agy-turn-tick${active}" data-turn-target="${escapeHtml(u.id)}"></button>`;
      })
      .join("");

    const listHtml = userTurns
      .map((u, idx) => {
        const preview = u.text.replace(/\s+/g, " ").trim().slice(0, 38) || "提问";
        const num = String(idx + 1).padStart(2, "0");
        const active = u.id === this.activeTurnUserId ? " agy-turn-active" : "";
        return `
          <button type="button" class="agy-turn-row${active}" data-turn-target="${escapeHtml(u.id)}">
            <span class="agy-turn-num">${num}</span>
            <span class="agy-turn-text">${escapeHtml(preview)}</span>
          </button>
        `;
      })
      .join("");

    this.turnNavEl.innerHTML = `
      <div class="agy-turn-rail">${ticksHtml}</div>
      <div class="agy-turn-panel">
        <div class="agy-turn-panel-head">问答导航 · ${userTurns.length} 轮</div>
        <div class="agy-turn-panel-list">${listHtml}</div>
      </div>
    `;
    this.turnNavItems.clear();
    this.turnNavEl.querySelectorAll<HTMLElement>(".agy-turn-tick[data-turn-target]").forEach((el) => {
      const id = el.dataset.turnTarget!;
      const entry = this.turnNavItems.get(id) || { tick: null, row: null };
      entry.tick = el;
      this.turnNavItems.set(id, entry);
    });
    this.turnNavEl.querySelectorAll<HTMLElement>(".agy-turn-row[data-turn-target]").forEach((el) => {
      const id = el.dataset.turnTarget!;
      const entry = this.turnNavItems.get(id) || { tick: null, row: null };
      entry.row = el;
      this.turnNavItems.set(id, entry);
    });
    this.renderedActiveTurnId = this.activeTurnUserId;
    this.turnOffsetsDirty = true;
    this.turnNavEl.classList.remove("agy-hidden");
  }

  private syncTurnNavActiveHighlight(): void {
    if (!this.activeTurnUserId || this.activeTurnUserId === this.renderedActiveTurnId) return;
    if (this.renderedActiveTurnId) {
      const prev = this.turnNavItems.get(this.renderedActiveTurnId);
      prev?.tick?.classList.remove("agy-turn-active");
      prev?.row?.classList.remove("agy-turn-active");
    }
    const next = this.turnNavItems.get(this.activeTurnUserId);
    next?.tick?.classList.add("agy-turn-active");
    next?.row?.classList.add("agy-turn-active");
    this.renderedActiveTurnId = this.activeTurnUserId;
  }

  private async handleDropBlocks(blockIds: string[]): Promise<void> {
    let added = 0;
    for (const id of blockIds.slice(0, 12)) {
      try {
        const ctx = await this.bridge.getBlockContext(id, false);
        this.contextManager.addBlock(ctx);
        added += 1;
      } catch {
        // ignore invalid or inaccessible IDs
      }
    }
    if (added > 0) {
      this.focusInput();
    }
  }

  private async handleAttachLocalFiles(files: File[]): Promise<void> {
    let attachedCount = 0;
    for (const file of files) {
      if (isImageAttachment(file.name, file.type)) {
        if (file.size > MAX_PASTED_IMAGE_BYTES) {
          showToast(`图片 ${file.name} 超过 8MB 限制，已跳过`, 3500, "warn");
          continue;
        }
        await new Promise<void>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => {
            const dataUrl = typeof reader.result === "string" ? reader.result : "";
            const commaIdx = dataUrl.indexOf(",");
            if (commaIdx >= 0) {
              const base64Data = dataUrl.slice(commaIdx + 1);
              const mimeType = file.type || "image/png";
              this.contextManager.addImage({
                name: file.name || "图片.png",
                mimeType,
                base64Data,
                dataUrl,
                sizeBytes: file.size,
              });
              attachedCount += 1;
            }
            resolve();
          };
          reader.onerror = () => resolve();
          reader.readAsDataURL(file);
        });
        continue;
      }

      const diskPath = extractElectronFilePath(file);
      const ext = getFileExtension(file.name);
      const category = classifyFileCategory(file.name, file.type);
      let inlineText: string | undefined;
      let truncated = false;

      if (!diskPath) {
        if (isTextReadableFile(file.name, file.type) && file.size <= MAX_INLINE_TEXT_FILE_BYTES) {
          try {
            const txt = await file.text();
            if (txt.length > 40_000) {
              inlineText = txt.slice(0, 40_000);
              truncated = true;
            } else {
              inlineText = txt;
            }
          } catch {
            // ignore read errors
          }
        } else {
          showToast(
            `无法获取本地路径：${file.name}（请在桌面端附加非文本文件）`,
            3500,
            "warn",
          );
          continue;
        }
      }

      this.contextManager.addFile({
        name: file.name,
        path: diskPath,
        ext,
        mimeType: file.type || "",
        sizeBytes: file.size,
        category,
        inlineText,
        truncated,
      });
      attachedCount += 1;
    }

    if (attachedCount > 0) {
      this.focusInput();
    }
  }

  private openDiagramLightbox(wrap: HTMLElement): void {
    const box = wrap.querySelector<HTMLElement>(".agy-diagram-box");
    if (!box) return;
    const kind = (wrap.dataset.diagramKind || "mermaid") as DiagramKind;
    const label = getDiagramDisplayLabel(kind);

    const svgEl = box.querySelector<SVGSVGElement>("svg");
    if (svgEl) {
      this.hideTooltip();
      this.lightbox.open({
        kind: "svg",
        svgEl,
        caption: `${label} · 滚轮缩放 · 拖拽平移 · 双击切换 200%`,
        fileBaseName: kind,
      });
      return;
    }

    const imgEl = box.querySelector<HTMLImageElement>("img");
    if (imgEl && imgEl.src) {
      this.hideTooltip();
      this.lightbox.open({
        kind: "image",
        src: imgEl.src,
        caption: `${label} · 滚轮缩放 · 拖拽平移 · 双击切换 200%`,
      });
      return;
    }

    showToast("图表尚未渲染完成或源码存在语法错误，请切换到「源码」检查", 2600, "warn");
  }

  private async handleCopyLocalImage(filePath: string, btn: HTMLButtonElement): Promise<void> {
    try {
      const req =
        typeof window !== "undefined" && typeof (window as any).require === "function"
          ? (window as any).require
          : null;
      const electron = req?.("electron");
      if (electron?.clipboard && electron?.nativeImage) {
        const img = electron.nativeImage.createFromPath(filePath);
        if (!img.isEmpty()) {
          electron.clipboard.writeImage(img);
          btn.textContent = "已复制";
          setTimeout(() => {
            if (btn.isConnected) btn.textContent = "复制图片";
          }, 1500);
          return;
        }
      }
      const dataUrl = readLocalImageAsDataUrl(filePath);
      if (dataUrl && typeof ClipboardItem !== "undefined") {
        const resp = await fetch(dataUrl);
        const blob = await resp.blob();
        await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
        btn.textContent = "已复制";
        setTimeout(() => {
          if (btn.isConnected) btn.textContent = "复制图片";
        }, 1500);
      }
    } catch {
      showToast("复制图片失败", 2500, "error");
    }
  }

  private resolveArtifactRecord(fileName?: string, filePath?: string): ArtifactRecord | null {
    if (filePath) {
      const direct = readArtifactByPath(filePath);
      if (direct) return direct;
    }
    const sid = this.acpService.store.getState().sessionId;
    const all = listSessionArtifacts(sid);
    if (all.length === 0) return null;
    if (fileName) {
      const exact = all.find((a) => a.fileName.toLowerCase() === fileName.toLowerCase());
      if (exact) return exact;
    }
    return all[0];
  }

  private openSessionArtifactViewer(initialFileName?: string, explicitPath?: string): void {
    const state = this.acpService.store.getState();
    let artifacts = listSessionArtifacts(state.sessionId);
    if (explicitPath) {
      const direct = readArtifactByPath(explicitPath);
      if (direct && !artifacts.some((a) => a.filePath === direct.filePath)) {
        artifacts = [direct, ...artifacts];
      }
    }
    if (artifacts.length === 0) {
      showToast("当前会话尚未生成执行计划", 2500, "info");
      return;
    }
    openArtifactDialog({
      artifacts,
      initialFileName,
      canProceed: !state.isRunning,
      onOpenBlock: (blockId) => this.openSiYuanBlock(blockId),
      onSaveAsDoc: (art) => this.handleSaveReplyAsDoc(art.content, art.title),
      onProceed: (art, feedback) => this.handleProceedFromArtifact(art, feedback),
      onSubmitFeedback: (art, feedback) => this.handleStageFeedbackFromArtifact(art, feedback),
    });
  }

  private async handleProceedFromArtifact(
    artifact?: ArtifactRecord,
    feedback?: string,
  ): Promise<void> {
    const state = this.acpService.store.getState();
    if (state.isRunning) return;
    const modeOpt = state.configOptions.find((o) => o.id === "mode");
    if (modeOpt && modeOpt.currentValue === "plan") {
      try {
        await this.acpService.setConfigOption("mode", "default", false);
      } catch {
        // continue sending approval even if mode switch fails
      }
    }
    const text = formatArtifactReviewPrompt({
      artifact,
      action: "proceed",
      feedback,
    });
    this.shouldStickToBottom = true;
    try {
      await this.acpService.sendPrompt({
        displayUserText: text,
        fullPromptText: text,
      });
    } catch (err: any) {
      showToast(`发送执行确认失败：${err?.message || err}`, 4000, "error");
    }
  }

  private handleStageFeedbackFromArtifact(
    artifact: ArtifactRecord,
    feedback: string,
  ): void {
    const clean = feedback.trim();
    if (!clean) return;
    this.textareaEl.value = stageArtifactFeedbackDraft(
      this.textareaEl.value,
      artifact,
      clean,
    );
    this.autoResizeTextarea();
    this.updateSendButtonState(this.acpService.store.getState());
    requestAnimationFrame(() => {
      this.textareaEl.focus();
      const len = this.textareaEl.value.length;
      this.textareaEl.setSelectionRange(len, len);
    });
    showToast("已暂存到输入框，可继续编辑后发送", 2200, "info");
  }

  private async handleSubmitFromTextarea(): Promise<void> {
    const state = this.acpService.store.getState();
    const userText = this.textareaEl.value.trim();
    const images = this.contextManager.getImages();
    const files = this.contextManager.getFiles();
    if (!userText && images.length === 0 && files.length === 0) return;

    // Intercept client-side `/artifact` command so users can inspect generated plans immediately
    const artifactCmdMatch = userText.match(/^\/artifact(?:\s+(\S+))?$/i);
    if (artifactCmdMatch && images.length === 0 && files.length === 0) {
      this.textareaEl.value = "";
      this.closeSlashMenu();
      this.autoResizeTextarea();
      this.updateSendButtonState(state);
      this.openSessionArtifactViewer(artifactCmdMatch[1] || undefined);
      return;
    }

    const effectiveText =
      userText ||
      (files.length > 0 && images.length === 0
        ? "请阅读并分析我附带的本地文件。"
        : "请阅读我附带的图片/文件内容并解答。");
    const { fullPrompt, attachedChips, attachedFiles, targetHint } =
      this.contextManager.buildPrompt(effectiveText);
    const payload = {
      displayUserText: userText || (files.length > 0 ? "[文件]" : "[图片]"),
      fullPromptText: fullPrompt,
      attachedChips,
      attachedFiles: attachedFiles.length > 0 ? attachedFiles : undefined,
      targetHint,
      images: images.map((img) => ({
        name: img.name,
        mimeType: img.mimeType,
        base64Data: img.base64Data,
        dataUrl: img.dataUrl,
        sizeBytes: img.sizeBytes,
      })),
    };

    this.textareaEl.value = "";
    this.closeSlashMenu();
    this.autoResizeTextarea();
    this.contextManager.clearBlocks();
    this.contextManager.clearImages();
    this.contextManager.clearFiles();

    if (state.isRunning) {
      this.acpService.queueFollowUpPrompt(payload);
      return;
    }

    this.shouldStickToBottom = true;
    try {
      await this.acpService.sendPrompt(payload);
    } catch (err: any) {
      showToast(`发送失败：${err?.message || err}`, 4000, "error");
    }
  }

  private submitElicitationForm(form: HTMLFormElement, elicitId: string): void {
    const pending = this.acpService.store
      .getState()
      .pendingElicitations.find((e) => e.id === elicitId);
    if (!pending) return;

    const content: Record<string, string | number | boolean | string[]> = {};
    for (const field of pending.fields) {
      if (field.type === "multi_select") {
        const checked = Array.from(
          form.querySelectorAll<HTMLInputElement>(`input[name="${CSS.escape(field.key)}"]:checked`),
        ).map((el) => el.value);
        if (field.required && checked.length === 0) {
          showToast(`请至少为「${field.title}」选择一项`, 2600, "warn");
          return;
        }
        content[field.key] = checked;
      } else if (field.type === "single_select") {
        const selected = form.querySelector<HTMLInputElement>(
          `input[name="${CSS.escape(field.key)}"]:checked`,
        );
        const val = selected?.value || "";
        if (field.required && !val) {
          showToast(`请为「${field.title}」选择一个选项`, 2600, "warn");
          return;
        }
        if (val) content[field.key] = val;
      } else if (field.type === "boolean") {
        const cb = form.querySelector<HTMLInputElement>(`input[name="${CSS.escape(field.key)}"]`);
        content[field.key] = Boolean(cb?.checked);
      } else if (field.type === "number") {
        const input = form.querySelector<HTMLInputElement>(`input[name="${CSS.escape(field.key)}"]`);
        const raw = (input?.value || "").trim();
        if (field.required && !raw) {
          showToast(`请填写「${field.title}」`, 2600, "warn");
          input?.focus();
          return;
        }
        if (raw) {
          const num = field.isInteger ? parseInt(raw, 10) : Number(raw);
          if (Number.isNaN(num)) {
            showToast(`「${field.title}」请输入有效数字`, 2600, "warn");
            input?.focus();
            return;
          }
          content[field.key] = num;
        }
      } else {
        const input = form.querySelector<HTMLInputElement | HTMLTextAreaElement>(
          `[name="${CSS.escape(field.key)}"]`,
        );
        const val = (input?.value || "").trim();
        if (field.required && !val) {
          showToast(`请填写「${field.title}」`, 2600, "warn");
          input?.focus();
          return;
        }
        if (val) content[field.key] = val;
      }
    }

    this.acpService.store.resolveElicitation(elicitId, {
      action: "accept",
      content,
    });
  }

  private startHeaderTitleInlineEdit(sessionId: string, fallbackTitle: string): void {
    const parent = this.headerTitleEl.parentElement;
    if (!parent) return;

    // If already editing, focus and select existing input
    const existing = parent.querySelector<HTMLInputElement>(".agy-session-title-input");
    if (existing) {
      existing.focus();
      existing.select();
      return;
    }

    const hadCustomTitle = Boolean(this.sessionMetaStore.getCustomTitle(sessionId));
    const current = this.sessionMetaStore.getDisplayTitle(sessionId, fallbackTitle);

    this.editingHeaderTitleSessionId = sessionId;
    this.headerTitleEl.classList.add("agy-hidden");

    const input = document.createElement("input");
    input.type = "text";
    input.className = "agy-session-title-input";
    input.value = current;
    input.placeholder = "留空恢复 AI 标题";
    parent.appendChild(input);

    let finished = false;
    const finish = (commit: boolean): void => {
      if (finished) return;
      finished = true;
      const nextVal = input.value.trim();
      input.remove();
      this.headerTitleEl.classList.remove("agy-hidden");
      this.editingHeaderTitleSessionId = null;
      if (commit) {
        // If user made no change to an auto/default title (e.g. "新对话"), don't lock it as custom
        if (!hadCustomTitle && nextVal === current) {
          return;
        }
        void this.sessionMetaStore.setCustomTitle(sessionId, nextVal);
      }
    };

    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        finish(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      }
    });
    input.addEventListener("blur", () => finish(true));

    input.focus();
    input.select();
    requestAnimationFrame(() => {
      if (!input.isConnected) return;
      input.focus();
      input.setSelectionRange(0, input.value.length);
    });
  }

  private startSessionRowInlineEdit(
    rowEl: HTMLElement,
    sessionId: string,
    fallbackTitle: string,
  ): void {
    const titleWrap = rowEl.querySelector<HTMLElement>(".agy-session-item-title");
    const textSpan = rowEl.querySelector<HTMLElement>(".agy-session-title-text");
    if (!titleWrap || !textSpan) return;

    // Commit any existing row edit before opening another
    const prevInput = this.sessionListEl.querySelector<HTMLInputElement>(
      ".agy-session-inline-input",
    );
    if (prevInput) {
      prevInput.blur();
    }

    const hadCustomTitle = Boolean(this.sessionMetaStore.getCustomTitle(sessionId));
    const current = this.sessionMetaStore.getDisplayTitle(sessionId, fallbackTitle);

    this.editingPopoverSessionId = sessionId;
    textSpan.classList.add("agy-hidden");

    const input = document.createElement("input");
    input.type = "text";
    input.className = "agy-session-inline-input";
    input.value = current;
    input.placeholder = "留空恢复 AI 标题";
    textSpan.insertAdjacentElement("afterend", input);

    let finished = false;
    const finish = (commit: boolean): void => {
      if (finished) return;
      finished = true;
      const nextVal = input.value.trim();
      input.remove();
      textSpan.classList.remove("agy-hidden");
      if (this.editingPopoverSessionId === sessionId) {
        this.editingPopoverSessionId = null;
      }
      if (commit && (hadCustomTitle || nextVal !== current)) {
        void this.sessionMetaStore.setCustomTitle(sessionId, nextVal);
      } else {
        this.renderSessionPopover(this.acpService.store.getState());
      }
    };

    input.addEventListener("click", (e) => e.stopPropagation());
    input.addEventListener("mousedown", (e) => e.stopPropagation());
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        finish(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish(false);
      }
    });
    input.addEventListener("blur", () => finish(true));

    input.focus();
    input.select();
    requestAnimationFrame(() => {
      if (!input.isConnected) return;
      input.focus();
      input.setSelectionRange(0, input.value.length);
    });
  }

  private handleDeleteSingleSession(sessionId: string, fallbackTitle: string): void {
    const title = this.sessionMetaStore.getDisplayTitle(sessionId, fallbackTitle);
    openConfirmDialog({
      title: "删除历史会话",
      contentHtml: `确定永久删除会话「${escapeHtml(title)}」吗？此操作将清理本机磁盘上的对话记录，无法撤销。`,
      confirmLabel: "删除",
      danger: true,
      onConfirm: () => {
        void this.acpService
          .deleteSessions([sessionId])
          .then(async () => {
            await this.sessionMetaStore.removeSession(sessionId);
            showToast(`已删除会话「${title}」`, 2200, "info");
          })
          .catch((err) => {
            showToast(err?.message || "删除会话失败", 4000, "error");
          });
      },
    });
  }

  private handleBatchClearSessions(): void {
    const state = this.acpService.store.getState();
    const targets = this.getFilteredSortedSessions(state);
    if (targets.length === 0) {
      showToast("当前列表中没有可删除的会话", 2000, "info");
      return;
    }
    const label = this.sessionSearchQuery
      ? `确定永久删除当前筛选出的 ${targets.length} 条历史会话吗？此操作不可撤销。`
      : `确定永久清空全部 ${targets.length} 条历史会话吗？此操作将清理磁盘对话记录，不可撤销。`;
    openConfirmDialog({
      title: "批量删除历史会话",
      contentHtml: label,
      confirmLabel: "删除",
      danger: true,
      onConfirm: () => {
        const ids = targets.map((s) => s.sessionId);
        void this.acpService
          .deleteSessions(ids)
          .then(async () => {
            for (const id of ids) {
              await this.sessionMetaStore.removeSession(id);
            }
            this.sessionSearchQuery = "";
            this.sessionSearchInputEl.value = "";
            showToast(`已删除 ${ids.length} 条历史会话`, 2500, "info");
          })
          .catch((err) => {
            showToast(err?.message || "批量删除失败", 4000, "error");
          });
      },
    });
  }

  private getFilteredSortedSessions(state: SessionState) {
    const merged = [...state.savedSessions];
    const existingIds = new Set(merged.map((s) => s.sessionId));
    const liveIds = new Set([
      ...state.runningSessionIds,
      ...state.pendingAttentionSessionIds,
    ]);
    for (const sid of liveIds) {
      if (!existingIds.has(sid)) {
        merged.unshift({
          sessionId: sid,
          title: state.cachedSessionTitles[sid] || "新对话",
          updatedAt: new Date().toISOString(),
        });
        existingIds.add(sid);
      }
    }

    const sorted = this.sessionMetaStore.sortSessions(merged);
    if (!this.sessionSearchQuery) return sorted;
    return sorted.filter((s) => {
      const display = this.sessionMetaStore.getDisplayTitle(s.sessionId, s.title).toLowerCase();
      return (
        display.includes(this.sessionSearchQuery) ||
        s.sessionId.toLowerCase().includes(this.sessionSearchQuery)
      );
    });
  }

  private renderStateNow(state: SessionState): void {
    if (state.sessionId !== this.lastRenderedSessionId) {
      this.lastRenderedSessionId = state.sessionId;
      this.shouldStickToBottom = true;
      this.turnNavSig = "";
    }

    const bgRunning = state.runningSessionIds.filter((id) => id !== state.sessionId).length;
    const bgAttention = state.pendingAttentionSessionIds.filter((id) => id !== state.sessionId).length;
    this.sessionsBtnEl.classList.toggle("agy-icon-btn-bg-running", bgRunning > 0 && bgAttention === 0);
    this.sessionsBtnEl.classList.toggle("agy-icon-btn-bg-attention", bgAttention > 0);
    const sessionsTip =
      bgAttention > 0
        ? `历史会话（${bgAttention} 个后台对话待确认）`
        : bgRunning > 0
          ? `历史会话（${bgRunning} 个后台对话运行中）`
          : "历史会话";
    if (this.sessionsBtnEl.dataset.tip !== sessionsTip) {
      this.sessionsBtnEl.dataset.tip = sessionsTip;
    }

    const displayTitle = this.sessionMetaStore.getDisplayTitle(
      state.sessionId,
      state.sessionTitle,
    );
    if (this.headerTitleEl.textContent !== displayTitle) {
      this.headerTitleEl.textContent = displayTitle;
    }
    const isPlaceholderTitle =
      !state.sessionId || displayTitle === "Antigravity" || displayTitle === "新对话";
    this.headerTitleEl.classList.toggle("agy-session-title-muted", isPlaceholderTitle);

    const statusCls = `agy-status-dot agy-status-${state.connectionState}`;
    if (this.headerStatusEl.className !== statusCls) {
      this.headerStatusEl.className = statusCls;
    }

    let pillText = "未连接";
    let pillTip = "额度与上下文";
    if (state.connectionState === "connecting") {
      pillText = "连接中";
      pillTip = "正在连接 Antigravity…";
    } else if (state.connectionState === "connected") {
      const ctxInfo = formatContextUsage(state.usage);
      const tierPrefix = state.accountTier ? `${state.accountTier}` : "额度与上下文";
      if (ctxInfo) {
        pillText = ctxInfo.shortLabel.replace(/^上下文\s*/, "");
        pillTip = state.accountTier ? `${ctxInfo.tooltip}\n${state.accountTier}` : ctxInfo.tooltip;
      } else {
        pillText = "额度";
        pillTip = tierPrefix;
      }
    } else if (state.connectionState === "error") {
      pillText = "异常";
      pillTip = "连接异常";
    }
    if (this.headerMetaTextEl.textContent !== pillText) {
      this.headerMetaTextEl.textContent = pillText;
    }
    if (this.headerMetaEl.dataset.tip !== pillTip) {
      this.headerMetaEl.dataset.tip = pillTip;
    }

    if (state.connectionError) {
      this.errorBannerEl.classList.remove("agy-hidden");
      if (this.errorBannerEl.dataset.errText !== state.connectionError) {
        this.errorBannerEl.dataset.errText = state.connectionError;
        this.errorBannerEl.innerHTML = `
          <span class="agy-error-banner-text">${escapeHtml(state.connectionError)}</span>
          <button type="button" class="agy-error-retry-btn" data-banner-action="reconnect">立即重连</button>
        `;
      }
    } else {
      this.errorBannerEl.classList.add("agy-hidden");
      if (this.errorBannerEl.dataset.errText) {
        this.errorBannerEl.dataset.errText = "";
        this.errorBannerEl.innerHTML = "";
      }
    }

    this.renderSessionPopover(state);
    this.renderQuotaPopover(state);
    this.renderContextBar();
    this.renderMessagesIncremental(state);
    this.renderTurnNavigator(state);
    this.renderCompactionBar(state.compactionNotice);
    this.renderBackgroundWaitBar(state.backgroundWait, state.focusStatus, state.isRunning);
    this.renderPlanBar(state.activePlan, state.isRunning);
    this.renderSuggestionsBar(state.promptSuggestions, state.isRunning);
    this.renderElicitations(state.pendingElicitations);
    this.renderPermissions(state.pendingPermissions);
    this.renderQueueBar(state.queuedPrompts);
    this.renderConfigBar(state.configOptions, state.isRunning);
    this.updateSendButtonState(state);
  }

  private syncInputShortcutHint(): void {
    const shortcut = normalizeSendShortcut(this.settingsManager.get().sendShortcut);
    this.textareaEl.placeholder =
      shortcut === "ctrl_enter"
        ? "向 Antigravity 提问，Ctrl+Enter 发送…"
        : "向 Antigravity 提问，输入 / 呼出命令…";
    this.updateSendButtonState(this.acpService.store.getState());
  }

  private updateSendButtonState(state: SessionState): void {
    if (state.isRunning) {
      this.sendBtnEl.innerHTML = ICONS.stop;
      this.sendBtnEl.dataset.tip = "停止生成 (Esc)";
      this.sendBtnEl.classList.add("agy-stop-btn");
      this.sendBtnEl.disabled = false;
    } else {
      const shortcut = normalizeSendShortcut(this.settingsManager.get().sendShortcut);
      this.sendBtnEl.innerHTML = ICONS.arrowUp;
      this.sendBtnEl.dataset.tip = shortcut === "ctrl_enter" ? "发送 (Ctrl+Enter)" : "发送 (Enter)";
      this.sendBtnEl.classList.remove("agy-stop-btn");
      const hasInput =
        this.textareaEl.value.trim().length > 0 ||
        this.contextManager.getImages().length > 0 ||
        this.contextManager.getFiles().length > 0;
      this.sendBtnEl.disabled = !hasInput;
    }
  }

  private closeTurnNav(): void {
    if (this.turnNavCloseTimer) {
      clearTimeout(this.turnNavCloseTimer);
      this.turnNavCloseTimer = null;
    }
    this.turnNavEl?.classList.remove("agy-turn-nav-open");
  }

  private scheduleTooltip(anchor: HTMLElement, text: string): void {
    if (this.tooltipTimer) {
      clearTimeout(this.tooltipTimer);
      this.tooltipTimer = null;
    }
    this.tooltipTimer = setTimeout(() => {
      this.tooltipTimer = null;
      if (this.destroyed || !this.tooltipEl || !anchor.isConnected) return;
      this.tooltipEl.textContent = text;
      this.tooltipEl.classList.remove("agy-hidden");
      this.tooltipVisible = true;

      const rect = anchor.getBoundingClientRect();
      const tipRect = this.tooltipEl.getBoundingClientRect();
      const gap = 6;

      let left = rect.left + rect.width / 2 - tipRect.width / 2;
      left = Math.max(8, Math.min(window.innerWidth - tipRect.width - 8, left));

      const preferBelow =
        anchor.dataset.tipPos === "bottom" ||
        Boolean(anchor.closest(".agy-composer-toolbar")) ||
        Boolean(anchor.closest(".agy-header"));
      let top: number;
      if (preferBelow) {
        // Stay cleanly below the icon glyph without inflating composer bottom padding
        top = Math.min(rect.bottom + 2, window.innerHeight - tipRect.height - 2);
        top = Math.max(4, top);
      } else {
        top = rect.top - tipRect.height - gap;
        if (top < 8) {
          top = rect.bottom + gap;
        }
      }

      this.tooltipEl.style.left = `${Math.round(left)}px`;
      this.tooltipEl.style.top = `${Math.round(top)}px`;
    }, 280);
  }

  private hideTooltip(): void {
    if (this.tooltipTimer) {
      clearTimeout(this.tooltipTimer);
      this.tooltipTimer = null;
    }
    if (this.tooltipVisible) {
      this.tooltipVisible = false;
      this.tooltipEl?.classList.add("agy-hidden");
    }
  }

  private renderSessionPopover(state: SessionState): void {
    if (!this.openSessionMenu) {
      this.editingPopoverSessionId = null;
      this.sessionPopoverEl.classList.add("agy-hidden");
      return;
    }
    this.sessionPopoverEl.classList.remove("agy-hidden");
    // Preserve active inline rename input inside the popover while background state updates arrive
    if (
      this.editingPopoverSessionId &&
      this.sessionListEl.querySelector(".agy-session-inline-input")
    ) {
      return;
    }
    const filtered = this.getFilteredSortedSessions(state);
    this.sessionCountEl.textContent = `历史会话 (${filtered.length}/${state.savedSessions.length})`;

    if (filtered.length === 0) {
      this.sessionListEl.innerHTML = `<div class="agy-popover-empty">${
        this.sessionSearchQuery ? "未找到匹配的会话" : "暂无历史对话"
      }</div>`;
      return;
    }

    const runningSet = new Set(state.runningSessionIds);
    const attentionSet = new Set(state.pendingAttentionSessionIds);

    this.sessionListEl.innerHTML = filtered
      .slice(0, 50)
      .map((s) => {
        const active = s.sessionId === state.sessionId ? " agy-session-active" : "";
        const pinned = this.sessionMetaStore.isPinned(s.sessionId);
        const isRunning = runningSet.has(s.sessionId);
        const needsAttention = attentionSet.has(s.sessionId);
        const displayTitle = this.sessionMetaStore.getDisplayTitle(
          s.sessionId,
          state.cachedSessionTitles[s.sessionId] || s.title || s.sessionId.slice(0, 12),
        );
        const relTime = formatRelativeSessionTime(s.updatedAt);
        const safeId = escapeHtml(s.sessionId);
        const safeTitle = escapeHtml(displayTitle);
        const safeFallback = escapeHtml(s.title || "");
        const stateTagHtml = needsAttention
          ? `<span class="agy-sess-badge agy-sess-badge-attn">待确认</span>`
          : isRunning
            ? `<span class="agy-sess-badge agy-sess-badge-run">${ICONS.spinner}<span>运行中</span></span>`
            : "";
        return `
          <div class="agy-session-item${active}" data-session-id="${safeId}" data-session-title="${safeTitle}">
            <div class="agy-session-item-main">
              <div class="agy-session-item-title">${pinned ? `<span class="agy-pin-mark">${ICONS.pin}</span>` : ""}<span class="agy-session-title-text">${safeTitle}</span>${stateTagHtml}</div>
              ${relTime ? `<div class="agy-session-item-time">${escapeHtml(relTime)}</div>` : ""}
            </div>
            <div class="agy-session-item-ops">
              <button type="button" class="agy-sess-op-btn${pinned ? " agy-sess-op-pinned" : ""}" data-sess-action="pin" data-session-id="${safeId}" data-session-fallback="${safeFallback}" data-tip="${pinned ? "取消置顶" : "置顶"}">${ICONS.pin}</button>
              <button type="button" class="agy-sess-op-btn" data-sess-action="rename" data-session-id="${safeId}" data-session-fallback="${safeFallback}" data-tip="重命名">${ICONS.edit}</button>
              <button type="button" class="agy-sess-op-btn agy-sess-op-del" data-sess-action="delete" data-session-id="${safeId}" data-session-fallback="${safeFallback}" data-tip="删除会话">${ICONS.trash}</button>
            </div>
          </div>
        `;
      })
      .join("");
  }

  private renderQuotaPopover(state: SessionState): void {
    if (!this.openQuotaMenu) {
      this.quotaPopoverEl.classList.add("agy-hidden");
      return;
    }
    this.quotaPopoverEl.classList.remove("agy-hidden");

    const ctxInfo = formatContextUsage(state.usage);
    let ctxHtml = "";
    if (state.usage && state.usage.size > 0) {
      const remainingTokens = Math.max(0, state.usage.size - state.usage.used);
      const usedPct = ctxInfo?.percent ?? 0;
      const remainingWidth = Math.max(0, Math.min(100, 100 - usedPct));
      const remainingRounded = Math.round(remainingWidth);
      const remainingLabel =
        state.usage.used > 0 && remainingRounded >= 100
          ? ">99%"
          : `${Math.max(0, Math.min(100, remainingRounded))}%`;
      const ctxTone =
        remainingWidth <= 15
          ? "agy-quota-low"
          : remainingWidth <= 40
            ? "agy-quota-mid"
            : "agy-quota-ok";
      ctxHtml = `<div class="agy-quota-section">
           <div class="agy-quota-section-title">当前对话剩余上下文</div>
           <div class="agy-quota-row">
             <span>剩余 ${escapeHtml(formatCompactTokens(remainingTokens))} / ${escapeHtml(formatCompactTokens(state.usage.size))} tokens</span>
             <span class="agy-quota-pct">${escapeHtml(remainingLabel)}</span>
           </div>
           <div class="agy-quota-bar"><div class="agy-quota-fill ${ctxTone}" style="width:${remainingWidth.toFixed(1)}%"></div></div>
         </div>`;
    }

    let groupsHtml = "";
    if (this.quotaLoading && !this.quotaSnapshot) {
      groupsHtml = `<div class="agy-popover-empty">正在查询账号额度余量…</div>`;
    } else if (this.quotaError) {
      groupsHtml = `<div class="agy-quota-error">${escapeHtml(this.quotaError)}</div>`;
    } else if (this.quotaSnapshot && this.quotaSnapshot.groups.length > 0) {
      groupsHtml = this.quotaSnapshot.groups
        .map((group) => {
          const bucketsHtml = group.buckets
            .map((b) => {
              const pct = Math.round(b.remainingFraction * 100);
              const label =
                b.window === "5h"
                  ? "5 小时余量"
                  : b.window === "weekly"
                    ? "每周余量"
                    : b.name;
              const resetText = formatResetTimeLocal(b.resetTime);
              const tone =
                pct <= 15 ? "agy-quota-low" : pct <= 40 ? "agy-quota-mid" : "agy-quota-ok";
              return `
                <div class="agy-quota-bucket">
                  <div class="agy-quota-row">
                    <span>${escapeHtml(label)}</span>
                    <span class="agy-quota-pct">${pct}%</span>
                  </div>
                  <div class="agy-quota-bar"><div class="agy-quota-fill ${tone}" style="width:${pct}%"></div></div>
                  ${resetText ? `<div class="agy-quota-reset">${escapeHtml(resetText)}</div>` : ""}
                </div>
              `;
            })
            .join("");
          const descTip = group.description ? ` data-tip="${escapeHtml(group.description)}"` : "";
          return `
            <div class="agy-quota-section">
              <div class="agy-quota-section-title"${descTip}>${escapeHtml(group.name)}</div>
              ${bucketsHtml}
            </div>
          `;
        })
        .join("");
    } else {
      groupsHtml = `<div class="agy-popover-empty">点击「刷新」获取最新余量</div>`;
    }

    this.quotaPopoverEl.innerHTML = `
      <div class="agy-quota-head">
        <div class="agy-quota-head-info">
          <span>${escapeHtml(state.accountTier || "Antigravity 额度")}</span>
          ${state.accountEmail ? `<span class="agy-quota-account">${escapeHtml(state.accountEmail)}</span>` : ""}
        </div>
        <div class="agy-quota-head-btns">
          <button type="button" class="agy-mini-btn" data-quota-action="refresh"${this.quotaLoading ? " disabled" : ""}>${this.quotaLoading ? "刷新中…" : "刷新"}</button>
          <button type="button" class="agy-mini-btn" data-quota-action="close">${ICONS.close}</button>
        </div>
      </div>
      ${ctxHtml}
      ${groupsHtml}
    `;
  }

  private async handleInteractiveGoogleLogin(): Promise<void> {
    if (this.loginInProgress) return;
    this.loginInProgress = true;
    this.welcomeRenderKey = "";
    this.renderMessagesIncremental(this.acpService.store.getState());
    showToast("正在打开浏览器进行 Google 登录，请在浏览器完成授权…", 4000, "info");
    try {
      const res = await this.acpService.loginWithGoogleAndConnect();
      if (res.ok) {
        showToast("Google 账号登录成功，已自动连接 Antigravity", 3000, "info");
      } else if (res.cancelled) {
        showToast("已取消登录", 2000, "info");
      } else {
        showToast(res.message || "登录未完成，请重试或在终端运行 agy login", 4500, "warn");
      }
    } finally {
      this.loginInProgress = false;
      this.welcomeRenderKey = "";
      this.renderMessagesIncremental(this.acpService.store.getState());
    }
  }

  private renderWelcomeOnboardingHtml(state: SessionState): string {
    if (state.onboardingIssue === "missing_agy") {
      return `
        <div class="agy-onboarding-card">
          <div class="agy-onboard-title">未检测到本机 <code>agy</code></div>
          <ol class="agy-onboard-steps">
            <li>安装 VS Code Antigravity 扩展或 Antigravity CLI（通常位于 <code>~/.gemini/bin/</code>）</li>
            <li>如已安装但未自动检测到，可在设置中填写 <code>agy</code> 路径</li>
          </ol>
          <div class="agy-onboard-actions">
            <button type="button" class="agy-art-btn agy-art-btn-primary" data-onboard-action="retry-connect">重新检测</button>
            <button type="button" class="agy-art-btn" data-onboard-action="open-settings">打开设置</button>
          </div>
        </div>
      `;
    }

    if (state.onboardingIssue === "auth_required") {
      if (this.loginInProgress) {
        return `
          <div class="agy-onboarding-card">
            <div class="agy-onboard-title">${ICONS.spinner}<span>等待浏览器完成 Google 登录…</span></div>
            <div class="agy-onboard-desc">授权完成后将自动连接。</div>
            <div class="agy-onboard-actions">
              <button type="button" class="agy-art-btn" data-onboard-action="cancel-login">取消</button>
              <button type="button" class="agy-art-btn" data-onboard-action="copy-login-cmd">复制 agy login</button>
            </div>
          </div>
        `;
      }
      return `
        <div class="agy-onboarding-card">
          <div class="agy-onboard-title">登录 Google 账号</div>
          <div class="agy-onboard-desc">将打开浏览器完成登录，授权后自动连接（免 API Key）。</div>
          <div class="agy-onboard-actions">
            <button type="button" class="agy-art-btn agy-art-btn-primary" data-onboard-action="login">使用 Google 登录</button>
            <button type="button" class="agy-art-btn" data-onboard-action="retry-connect">重新连接</button>
            <button type="button" class="agy-art-btn" data-onboard-action="copy-login-cmd">复制命令</button>
          </div>
        </div>
      `;
    }

    return "";
  }

  private renderMessagesIncremental(state: SessionState): void {
    if (state.messages.length === 0) {
      const nextWelcomeKey = `${state.onboardingIssue || "ready"}|${this.loginInProgress ? "1" : "0"}`;
      if (!this.showingWelcome || this.welcomeRenderKey !== nextWelcomeKey) {
        this.renderedAssistant.clear();
        this.renderedSimple.clear();
        this.userDetailsOpen.clear();
        this.showingWelcome = true;
        this.welcomeRenderKey = nextWelcomeKey;
        this.messagesEl.classList.add("agy-messages-welcome");
        const onboardingHtml = this.renderWelcomeOnboardingHtml(state);
        const startersHtml = onboardingHtml
          ? onboardingHtml
          : `<div class="agy-starters">
              ${QUICK_PROMPTS.filter((p) => p.showOnWelcome)
                .map(
                  (p) =>
                    `<button type="button" class="agy-starter-btn" data-starter-id="${escapeHtml(p.id)}">
                       <span class="agy-starter-title">${escapeHtml(p.title)}</span>
                       <span class="agy-starter-arrow">${ICONS.chevron}</span>
                     </button>`,
                )
                .join("")}
            </div>`;
        this.messagesInnerEl.innerHTML = `
          <div class="agy-welcome">
            <div class="agy-welcome-mark">${ICONS.sparkle}</div>
            <div class="agy-welcome-title">Antigravity</div>
            <div class="agy-welcome-sub">右键任意块标可附加内容块 · 输入 <code>/</code> 呼出命令 · <code>Ctrl+V</code> 粘贴截图</div>
            ${startersHtml}
          </div>
        `;
      }
      return;
    }

    if (this.showingWelcome) {
      this.showingWelcome = false;
      this.welcomeRenderKey = "";
      this.messagesEl.classList.remove("agy-messages-welcome");
      this.messagesInnerEl.innerHTML = "";
    }

    const activeIds = new Set(state.messages.map((m) => m.id));
    let contentChanged = false;
    for (const [id, slot] of this.renderedAssistant) {
      if (!activeIds.has(id)) {
        slot.el.remove();
        this.renderedAssistant.delete(id);
        contentChanged = true;
      }
    }
    for (const [id, slot] of this.renderedSimple) {
      if (!activeIds.has(id)) {
        slot.el.remove();
        this.renderedSimple.delete(id);
        contentChanged = true;
      }
    }

    let needKatexLoad = false;

    for (const msg of state.messages) {
      if (msg.role === "assistant") {
        let slots = this.renderedAssistant.get(msg.id);
        if (!slots) {
          slots = this.createAssistantSlots(msg.id);
          this.renderedAssistant.set(msg.id, slots);
          this.messagesInnerEl.appendChild(slots.el);
          contentChanged = true;
        }
        const res = this.updateAssistantSlots(slots, msg, state);
        if (res.needKatexLoad) needKatexLoad = true;
        if (res.mutated) contentChanged = true;
      } else {
        const sig = `${msg.role}|${msg.text}|${msg.createdAt}|${msg.attachedChips?.length ?? 0}|${msg.attachedFiles?.length ?? 0}|${msg.attachedImages?.length ?? 0}|${msg.targetHint ?? ""}`;
        const existing = this.renderedSimple.get(msg.id);
        if (!existing) {
          const el = this.createSimpleMessageEl(msg);
          this.renderedSimple.set(msg.id, { el, sig });
          this.messagesInnerEl.appendChild(el);
          contentChanged = true;
        } else if (existing.sig !== sig) {
          const nextEl = this.createSimpleMessageEl(msg);
          existing.el.replaceWith(nextEl);
          this.renderedSimple.set(msg.id, { el: nextEl, sig });
          contentChanged = true;
        }
      }
    }

    if (needKatexLoad && !this.katexLoadRequested) {
      this.katexLoadRequested = true;
      void ensureSiYuanKatexLoaded().then((katex) => {
        if (katex && !this.destroyed) {
          this.rerenderMathMessages();
        }
      });
    }

    if (contentChanged) {
      this.turnOffsetsDirty = true;
      this.scheduleRichMediaHydration(state.isRunning);
      if (this.shouldStickToBottom && !this.isUserDraggingScrollbar) {
        this.scrollMessagesToBottom();
      } else {
        this.updateScrollBottomButton();
      }
    }
  }

  private scheduleRichMediaHydration(isStreaming: boolean): void {
    if (this.fastHydrateTimer) {
      clearTimeout(this.fastHydrateTimer);
      this.fastHydrateTimer = null;
    }
    const runFastHydrate = () => {
      this.fastHydrateTimer = null;
      if (this.destroyed) return;
      hydrateLocalImagePreviews(this.messagesInnerEl);
      void hydrateCodeHighlighting(this.messagesInnerEl);
    };
    if (isStreaming) {
      this.fastHydrateTimer = setTimeout(runFastHydrate, 180);
    } else {
      runFastHydrate();
    }

    if (this.richHydrateTimer) {
      clearTimeout(this.richHydrateTimer);
      this.richHydrateTimer = null;
    }
    const runDiagrams = () => {
      this.richHydrateTimer = null;
      if (this.destroyed) return;
      void hydrateAllDiagrams(this.messagesInnerEl);
    };
    if (isStreaming) {
      this.richHydrateTimer = setTimeout(runDiagrams, 450);
    } else {
      runDiagrams();
    }
  }

  private setScrollBottomBtnHidden(hidden: boolean): void {
    if (this.scrollBottomBtnHidden === hidden) return;
    this.scrollBottomBtnHidden = hidden;
    this.scrollBottomBtnEl.classList.toggle("agy-hidden", hidden);
  }

  private scrollMessagesToBottom(): void {
    if (this.isUserDraggingScrollbar) return;
    this.programmaticScroll = true;
    this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
    this.setScrollBottomBtnHidden(true);
    window.requestAnimationFrame(() => {
      this.programmaticScroll = false;
    });
  }

  private updateScrollBottomButton(): void {
    const distFromBottom =
      this.messagesEl.scrollHeight - this.messagesEl.scrollTop - this.messagesEl.clientHeight;
    this.setScrollBottomBtnHidden(distFromBottom <= 120);
  }

  private rerenderMathMessages(): void {
    const state = this.acpService.store.getState();
    for (const msg of state.messages) {
      if (msg.role !== "assistant") continue;
      const slots = this.renderedAssistant.get(msg.id);
      if (!slots) continue;
      let dirty = false;
      for (const entry of slots.segmentEntries.values()) {
        if (entry.hasMath) {
          entry.sig = "";
          dirty = true;
        }
      }
      if (dirty) {
        this.updateAssistantSlots(slots, msg);
      }
    }
  }

  private createSimpleMessageEl(msg: ChatMessage): HTMLElement {
    const wrapper = document.createElement("div");
    wrapper.dataset.msgId = msg.id;

    if (msg.role === "system") {
      wrapper.className = "agy-msg agy-msg-system";
      wrapper.textContent = msg.text;
      return wrapper;
    }

    wrapper.className = "agy-msg agy-msg-user";
    const chipsHtml =
      msg.attachedChips && msg.attachedChips.length > 0
        ? `<div class="agy-msg-chips">${msg.attachedChips
            .map(
              (c) =>
                `<a href="#" class="agy-siyuan-link agy-msg-chip" data-block-id="${escapeHtml(c.blockId)}">${escapeHtml(c.label.replace(/^[📄🧱❝]\s*/u, ""))}</a>`,
            )
            .join("")}</div>`
        : "";
    const filesHtml =
      msg.attachedFiles && msg.attachedFiles.length > 0
        ? `<div class="agy-msg-files">${msg.attachedFiles
            .map((f) => {
              const sz = formatFileSize(f.sizeBytes);
              return `<span class="agy-msg-file-chip" data-tip="${escapeHtml(f.path || f.name)}">${ICONS.fileText}<span>${escapeHtml(f.name)}</span>${sz ? `<span class="agy-file-size">${escapeHtml(sz)}</span>` : ""}</span>`;
            })
            .join("")}</div>`
        : "";
    const imagesHtml =
      msg.attachedImages && msg.attachedImages.length > 0
        ? `<div class="agy-msg-images">${msg.attachedImages
            .map(
              (img) =>
                `<img class="agy-msg-thumb" src="${escapeHtml(img.dataUrl)}" alt="${escapeHtml(img.name)}" data-zoom-src="${escapeHtml(img.dataUrl)}" data-zoom-caption="${escapeHtml(img.name)}" data-tip="${escapeHtml(img.name)}" />`,
            )
            .join("")}</div>`
        : "";
    const targetHtml = msg.targetHint
      ? `<div class="agy-msg-target">${ICONS.folder} <span>${escapeHtml(msg.targetHint)}</span></div>`
      : "";

    const timeText = formatMessageTime(msg.createdAt);
    const timeHtml = timeText
      ? `<span class="agy-msg-time">${escapeHtml(timeText)}</span>`
      : "";

    wrapper.innerHTML = `
      <div class="agy-user-bubble">
        ${chipsHtml}
        ${filesHtml}
        ${imagesHtml}
        ${targetHtml}
        <div class="agy-msg-user-text">${escapeHtml(msg.text)}</div>
      </div>
      <div class="agy-user-actions">
        ${timeHtml}
        <button type="button" class="agy-action-icon-btn" data-msg-action="copy" data-msg-id="${escapeHtml(msg.id)}" data-tip="复制提问">${ICONS.copy}</button>
        <button type="button" class="agy-action-icon-btn" data-msg-action="rewind" data-msg-id="${escapeHtml(msg.id)}" data-tip="回退到此提问">${ICONS.rewind}</button>
      </div>
    `;
    return wrapper;
  }

  private createAssistantSlots(msgId: string): AssistantMessageSlots {
    const el = document.createElement("div");
    el.className = "agy-msg agy-msg-assistant";
    el.dataset.msgId = msgId;

    const segmentsSlot = document.createElement("div");
    segmentsSlot.className = "agy-segments";

    const generatedImagesSlot = document.createElement("div");
    generatedImagesSlot.className = "agy-generated-images agy-hidden";

    const artifactsSlot = document.createElement("div");
    artifactsSlot.className = "agy-artifacts-slot agy-hidden";

    const statusSlot = document.createElement("div");
    statusSlot.className = "agy-slot-status agy-hidden";

    const actionsSlot = document.createElement("div");
    actionsSlot.className = "agy-slot-actions agy-hidden";

    el.append(segmentsSlot, generatedImagesSlot, artifactsSlot, statusSlot, actionsSlot);
    return {
      el,
      segmentsSlot,
      generatedImagesSlot,
      artifactsSlot,
      statusSlot,
      actionsSlot,
      segmentEntries: new Map(),
      bundleEl: null,
      bundleSig: "",
      placeholderEl: null,
      placeholderSig: "",
      generatedImagesSig: "",
      artifactsSig: "",
      statusSig: "",
      actionsSig: "",
    };
  }

  private resetRenderedAssistantProcesses(): void {
    for (const key of Array.from(this.userDetailsOpen.keys())) {
      if (
        key.startsWith("thought:") ||
        key.startsWith("toolgroup:") ||
        key.startsWith("bundle:")
      ) {
        this.userDetailsOpen.delete(key);
      }
    }
    for (const slots of this.renderedAssistant.values()) {
      slots.segmentsSlot.innerHTML = "";
      slots.segmentEntries.clear();
      slots.bundleEl = null;
      slots.bundleSig = "";
      slots.placeholderEl = null;
      slots.placeholderSig = "";
    }
  }

  private renderToolRowsHtml(msgId: string, tools: ToolCallItem[]): string {
    return tools
      .map((t) => {
        const detailKey = `tool:${msgId}:${t.toolCallId}`;
        const isOpen = this.userDetailsOpen.get(detailKey) === true;
        const formatted = formatToolStep(t);
        const isRunning = t.status === "in_progress" || t.status === "pending";
        const isFailed = t.status === "failed" || t.status === "error";
        const stepIcon = isRunning
          ? `<span class="agy-step-status-icon agy-status-icon-run">${ICONS.spinner}</span>`
          : isFailed
            ? `<span class="agy-step-status-icon agy-status-icon-err">${ICONS.alertX}</span>`
            : `<span class="agy-step-status-icon agy-status-icon-ok">${ICONS.check}</span>`;

        const inputStr = t.rawInput ? JSON.stringify(t.rawInput, null, 2) : "";
        const outputStr =
          typeof t.rawOutput === "string"
            ? t.rawOutput.slice(0, 1200)
            : t.rawOutput
              ? JSON.stringify(t.rawOutput, null, 2).slice(0, 1200)
              : "";
        const badgeHtml = formatted.detailBadge
          ? `<span class="agy-step-badge">${escapeHtml(formatted.detailBadge)}</span>`
          : "";
        return `
          <details class="agy-step-item" data-detail-key="${escapeHtml(detailKey)}"${isOpen ? " open" : ""}>
            <summary class="agy-step-summary">
              ${stepIcon}
              <span class="agy-step-label">${escapeHtml(formatted.label)}</span>
              ${badgeHtml}
              <span class="agy-chevron agy-step-chevron">${ICONS.chevron}</span>
            </summary>
            <div class="agy-step-detail">
              ${inputStr ? `<div class="agy-step-io-label">参数</div><pre class="agy-step-io">${escapeHtml(inputStr)}</pre>` : ""}
              ${outputStr ? `<div class="agy-step-io-label">结果</div><pre class="agy-step-io">${escapeHtml(outputStr)}</pre>` : ""}
            </div>
          </details>
        `;
      })
      .join("");
  }

  private updateProcessBundle(
    slots: AssistantMessageSlots,
    msg: ChatMessage,
    processSegments: AssistantSegment[],
    toolMap: Map<string, ToolCallItem>,
    isProcessStreaming: boolean,
  ): boolean {
    if (processSegments.length === 0) {
      if (slots.bundleEl) {
        slots.bundleEl.remove();
        slots.bundleEl = null;
        slots.bundleSig = "";
        return true;
      }
      return false;
    }

    let thoughtCount = 0;
    let totalThoughtChars = 0;
    let totalTools = 0;
    let doneTools = 0;
    let failedTools = 0;
    let latestKind: "thought" | "tools" = "thought";
    let latestThoughtChars = 0;
    let latestActiveToolLabel: string | undefined;
    let latestLastToolLabel: string | undefined;

    const sigParts: string[] = [isProcessStreaming ? "1" : "0"];
    for (const seg of processSegments) {
      if (seg.kind === "thought") {
        thoughtCount += 1;
        totalThoughtChars += seg.text.length;
        latestKind = "thought";
        latestThoughtChars = seg.text.length;
        sigParts.push(`thk:${seg.id}:${seg.text.length}`);
      } else if (seg.kind === "tools") {
        latestKind = "tools";
        latestActiveToolLabel = undefined;
        latestLastToolLabel = undefined;
        const tools = seg.toolCallIds
          .map((id) => toolMap.get(id))
          .filter((t): t is ToolCallItem => Boolean(t));
        for (const t of tools) {
          totalTools += 1;
          const isRun = t.status === "in_progress" || t.status === "pending";
          const isErr = t.status === "failed" || t.status === "error";
          if (!isRun) doneTools += 1;
          if (isErr) failedTools += 1;
          const lbl = formatToolStep(t).label;
          if (isRun && !latestActiveToolLabel) latestActiveToolLabel = lbl;
          latestLastToolLabel = lbl;
          sigParts.push(
            `tl:${t.toolCallId}:${t.status}:${t.title}:${typeof t.rawOutput === "string" ? t.rawOutput.length : t.rawOutput ? 1 : 0}`,
          );
        }
      }
    }

    const summary = summarizeProcessBundle({
      thoughtCount,
      totalThoughtChars,
      totalTools,
      doneTools,
      failedTools,
      isStreaming: isProcessStreaming,
      latestKind,
      latestThoughtChars,
      latestActiveToolLabel,
      latestLastToolLabel,
    });

    const sig = `${summary.status}|${summary.label}|${summary.meta}|${sigParts.join(",")}`;
    if (!slots.bundleEl) {
      const el = document.createElement("div");
      el.className = "agy-seg-bundle";
      slots.bundleEl = el;
      slots.segmentsSlot.prepend(el);
    } else if (slots.segmentsSlot.firstChild !== slots.bundleEl) {
      slots.segmentsSlot.prepend(slots.bundleEl);
    }

    if (slots.bundleSig === sig) return false;
    slots.bundleSig = sig;

    const bundleKey = `bundle:${msg.id}`;
    let details = slots.bundleEl.querySelector<HTMLDetailsElement>("details.agy-process-bundle");
    if (!details) {
      const isOpen = this.userDetailsOpen.get(bundleKey) === true;
      slots.bundleEl.innerHTML = `
        <details class="agy-process-bundle" data-detail-key="${escapeHtml(bundleKey)}"${isOpen ? " open" : ""}>
          <summary class="agy-bundle-summary">
            <span class="agy-chevron">${ICONS.chevron}</span>
            <span class="agy-bundle-icon"></span>
            <span class="agy-bundle-label"></span>
            <span class="agy-bundle-meta"></span>
          </summary>
          <div class="agy-bundle-body"></div>
        </details>
      `;
      details = slots.bundleEl.querySelector<HTMLDetailsElement>("details.agy-process-bundle")!;
    }

    const iconEl = details.querySelector(".agy-bundle-icon")!;
    iconEl.innerHTML =
      summary.status === "running"
        ? `<span class="agy-step-status-icon agy-status-icon-run">${ICONS.spinner}</span>`
        : summary.status === "error"
          ? `<span class="agy-step-status-icon agy-status-icon-err">${ICONS.alertX}</span>`
          : `<span class="agy-step-status-icon agy-status-icon-ok">${ICONS.check}</span>`;

    details.querySelector(".agy-bundle-label")!.textContent = summary.label;
    const metaEl = details.querySelector<HTMLElement>(".agy-bundle-meta")!;
    metaEl.textContent = summary.meta;
    metaEl.classList.toggle("agy-hidden", !summary.meta);

    const bodyHtml = processSegments
      .map((seg) => {
        if (seg.kind === "thought") {
          return `
            <div class="agy-bundle-thought">
              <div class="agy-bundle-thought-head">思考过程 · ${seg.text.length} 字</div>
              <div class="agy-bundle-thought-text">${escapeHtml(seg.text)}</div>
            </div>
          `;
        }
        if (seg.kind === "tools") {
          const tools = seg.toolCallIds
            .map((id) => toolMap.get(id))
            .filter((t): t is ToolCallItem => Boolean(t));
          if (tools.length === 0) return "";
          return `<div class="agy-steps-timeline agy-bundle-timeline">${this.renderToolRowsHtml(msg.id, tools)}</div>`;
        }
        return "";
      })
      .join("");

    details.querySelector(".agy-bundle-body")!.innerHTML = bodyHtml;
    return true;
  }

  private getEffectiveSegments(msg: ChatMessage): AssistantSegment[] {
    if (msg.segments && msg.segments.length > 0) {
      return msg.segments;
    }
    const fallback: AssistantSegment[] = [];
    if (msg.thoughtText) {
      fallback.push({ kind: "thought", id: `${msg.id}_thk`, text: msg.thoughtText });
    }
    if (msg.toolCalls.length > 0) {
      fallback.push({
        kind: "tools",
        id: `${msg.id}_tls`,
        toolCallIds: msg.toolCalls.map((t) => t.toolCallId),
      });
    }
    if (msg.text) {
      fallback.push({ kind: "text", id: `${msg.id}_txt`, text: msg.text });
    }
    return fallback;
  }

  private updateAssistantSlots(
    slots: AssistantMessageSlots,
    msg: ChatMessage,
    state?: SessionState,
  ): { needKatexLoad: boolean; mutated: boolean } {
    const mode = this.lastProcessDisplayMode;
    const segments = this.getEffectiveSegments(msg);
    const toolMap = new Map<string, ToolCallItem>(msg.toolCalls.map((t) => [t.toolCallId, t]));
    const visibleSegments =
      mode === "collapsed" || mode === "expanded"
        ? segments
        : segments.filter((s) => s.kind === "text");
    const processSegments =
      mode === "latest" ? segments.filter((s) => s.kind !== "text") : [];
    const activeSegIds = new Set(visibleSegments.map((s) => s.id));
    let needKatexLoad = false;
    let mutated = false;

    for (const [id, entry] of slots.segmentEntries) {
      if (!activeSegIds.has(id)) {
        entry.el.remove();
        slots.segmentEntries.delete(id);
        mutated = true;
      }
    }

    const lastSeg = segments.length > 0 ? segments[segments.length - 1] : null;
    const activeToolRunning = msg.toolCalls.some(
      (t) => t.status === "in_progress" || t.status === "pending",
    );

    if (mode === "latest") {
      const isProcessStreaming =
        msg.status === "streaming" && (activeToolRunning || lastSeg?.kind !== "text");
      if (this.updateProcessBundle(slots, msg, processSegments, toolMap, isProcessStreaming)) {
        mutated = true;
      }
    } else if (slots.bundleEl) {
      slots.bundleEl.remove();
      slots.bundleEl = null;
      slots.bundleSig = "";
      mutated = true;
    }

    for (let i = 0; i < visibleSegments.length; i++) {
      const seg = visibleSegments[i];
      const isLastSeg = i === visibleSegments.length - 1;
      let entry = slots.segmentEntries.get(seg.id);

      if (seg.kind === "thought") {
        const thoughtActive = msg.status === "streaming" && isLastSeg;
        const sig = `thk|${mode}|${seg.text.length}|${thoughtActive ? 1 : 0}`;
        if (!entry) {
          const el = document.createElement("div");
          el.className = "agy-seg-thought";
          entry = { el, sig: "", hasMath: false };
          slots.segmentEntries.set(seg.id, entry);
          slots.segmentsSlot.appendChild(el);
        }
        if (entry.sig !== sig) {
          entry.sig = sig;
          mutated = true;
          const detailKey = `thought:${msg.id}:${seg.id}`;
          let details = entry.el.querySelector<HTMLDetailsElement>("details");
          if (!details) {
            const defaultOpen = this.userDetailsOpen.has(detailKey)
              ? Boolean(this.userDetailsOpen.get(detailKey))
              : shouldDefaultOpenThought(mode);
            entry.el.innerHTML = `
              <details class="agy-thought" data-detail-key="${escapeHtml(detailKey)}"${defaultOpen ? " open" : ""}>
                <summary class="agy-thought-summary">
                  <span class="agy-chevron">${ICONS.chevron}</span>
                  <span class="agy-thought-spin">${ICONS.spinner}</span>
                  <span class="agy-thought-label"></span>
                  <span class="agy-thought-meta"></span>
                </summary>
                <div class="agy-thought-body"></div>
              </details>
            `;
            details = entry.el.querySelector<HTMLDetailsElement>("details")!;
          }
          details.classList.toggle("agy-thought-streaming", thoughtActive);
          details.querySelector(".agy-thought-label")!.textContent = thoughtActive
            ? "正在思考"
            : "思考过程";
          details.querySelector(".agy-thought-meta")!.textContent = `${seg.text.length} 字`;
          details.querySelector(".agy-thought-body")!.textContent = seg.text;
        }
      } else if (seg.kind === "tools") {
        const tools = seg.toolCallIds
          .map((id) => toolMap.get(id))
          .filter((t): t is ToolCallItem => Boolean(t));
        const runningCount = tools.filter(
          (t) => t.status === "in_progress" || t.status === "pending",
        ).length;
        const failedCount = tools.filter(
          (t) => t.status === "failed" || t.status === "error",
        ).length;
        const doneCount = tools.length - runningCount;
        const groupActive = runningCount > 0;
        const sig =
          `tls|${mode}|${groupActive ? 1 : 0}|` +
          tools
            .map(
              (t) =>
                `${t.toolCallId}:${t.status}:${t.title}:${typeof t.rawOutput === "string" ? t.rawOutput.length : t.rawOutput ? 1 : 0}`,
            )
            .join(",");

        if (!entry) {
          const el = document.createElement("div");
          el.className = "agy-seg-tools";
          entry = { el, sig: "", hasMath: false };
          slots.segmentEntries.set(seg.id, entry);
          slots.segmentsSlot.appendChild(el);
        }
        if (entry.sig !== sig) {
          entry.sig = sig;
          mutated = true;
          const groupKey = `toolgroup:${msg.id}:${seg.id}`;
          const defaultOpen = this.userDetailsOpen.has(groupKey)
            ? Boolean(this.userDetailsOpen.get(groupKey))
            : shouldDefaultOpenToolGroup(mode);

          const statusIcon = groupActive
            ? `<span class="agy-step-status-icon agy-status-icon-run">${ICONS.spinner}</span>`
            : failedCount > 0
              ? `<span class="agy-step-status-icon agy-status-icon-err">${ICONS.alertX}</span>`
              : `<span class="agy-step-status-icon agy-status-icon-ok">${ICONS.check}</span>`;

          const activeTool = tools.find((t) => t.status === "in_progress" || t.status === "pending");
          const groupTitle = groupActive
            ? `正在执行 · ${formatToolStep(activeTool!).label} (${doneCount}/${tools.length})`
            : failedCount > 0
              ? `已执行 ${tools.length} 个步骤（${failedCount} 项异常）`
              : `已完成 ${tools.length} 个步骤`;

          const rowsHtml = this.renderToolRowsHtml(msg.id, tools);

          entry.el.innerHTML = `
            <details class="agy-step-group" data-detail-key="${escapeHtml(groupKey)}"${defaultOpen ? " open" : ""}>
              <summary class="agy-step-group-summary">
                <span class="agy-chevron">${ICONS.chevron}</span>
                ${statusIcon}
                <span class="agy-step-group-title">${escapeHtml(groupTitle)}</span>
              </summary>
              <div class="agy-steps-timeline">${rowsHtml}</div>
            </details>
          `;
        }
      } else {
        // Text segment (KaTeX-safe Markdown)
        const sig = `txt|${seg.text}`;
        if (!entry) {
          const el = document.createElement("div");
          el.className = "agy-seg-text";
          entry = { el, sig: "", hasMath: false };
          slots.segmentEntries.set(seg.id, entry);
          slots.segmentsSlot.appendChild(el);
        }
        if (entry.sig !== sig) {
          entry.sig = sig;
          mutated = true;
          const rendered = renderMarkdownWithMeta(seg.text);
          entry.hasMath = rendered.hasMath;
          if (rendered.hasMath && !rendered.usedKatex) {
            needKatexLoad = true;
          }
          entry.el.innerHTML = `<div class="agy-markdown">${rendered.html}</div>`;
        }
      }
    }

    // Streaming waiting hint or hidden-process fallback note
    const hasInlineStreamingIndicator =
      (mode === "latest" && processSegments.length > 0) ||
      ((mode === "collapsed" || mode === "expanded") &&
        (lastSeg?.kind === "thought" || (lastSeg?.kind === "tools" && activeToolRunning)));
    const showStreamingPlaceholder =
      msg.status === "streaming" &&
      (segments.length === 0 || (lastSeg?.kind !== "text" && !hasInlineStreamingIndicator));
    const showHiddenDoneNote =
      mode === "hidden" &&
      msg.status === "completed" &&
      msg.text.length === 0 &&
      (msg.thoughtText.length > 0 || msg.toolCalls.length > 0);

    const placeholderText = showStreamingPlaceholder
      ? state?.backgroundWait?.label
        ? state.backgroundWait.label
        : state?.focusStatus
          ? state.focusStatus
          : activeToolRunning
            ? "正在执行步骤…"
            : msg.thoughtText
              ? "正在组织回复…"
              : "正在思考…"
      : showHiddenDoneNote
        ? "已完成操作（中间过程已隐藏）"
        : "";
    const placeholderSig = showStreamingPlaceholder
      ? `run|${placeholderText}`
      : showHiddenDoneNote
        ? `note|${placeholderText}`
        : "";

    if (slots.placeholderSig !== placeholderSig) {
      slots.placeholderSig = placeholderSig;
      mutated = true;
      if (!placeholderSig) {
        slots.placeholderEl?.remove();
        slots.placeholderEl = null;
      } else {
        if (!slots.placeholderEl) {
          slots.placeholderEl = document.createElement("div");
        }
        slots.placeholderEl.className = showStreamingPlaceholder
          ? "agy-streaming-hint"
          : "agy-hidden-process-note";
        slots.placeholderEl.innerHTML = showStreamingPlaceholder
          ? `${ICONS.spinner}<span>${escapeHtml(placeholderText)}</span>`
          : `<span>${escapeHtml(placeholderText)}</span>`;
        slots.segmentsSlot.appendChild(slots.placeholderEl);
      }
    } else if (slots.placeholderEl && slots.segmentsSlot.lastChild !== slots.placeholderEl) {
      slots.segmentsSlot.appendChild(slots.placeholderEl);
    }

    // 3b. Generated local image previews from `generate_image` / `image-generator` tool outputs
    const generatedPaths = extractGeneratedLocalImagePaths(msg.text, msg.toolCalls);
    const genSig = generatedPaths.join("|");
    if (slots.generatedImagesSig !== genSig) {
      slots.generatedImagesSig = genSig;
      mutated = true;
      if (generatedPaths.length === 0) {
        slots.generatedImagesSlot.classList.add("agy-hidden");
        slots.generatedImagesSlot.innerHTML = "";
      } else {
        slots.generatedImagesSlot.classList.remove("agy-hidden");
        slots.generatedImagesSlot.innerHTML = generatedPaths
          .map((p) => {
            const baseName = p.split(/[/\\]/).filter(Boolean).pop() || p;
            return `<div class="agy-local-img-slot" data-local-img-hydrated="0" data-local-img-path="${escapeHtml(p)}" data-local-img-alt="${escapeHtml(baseName)}"><span class="agy-local-img-loading">正在加载生成图片：${escapeHtml(baseName)}</span></div>`;
          })
          .join("");
      }
    }

    // 3c. Inline Artifact cards (e.g. `implementation_plan.md` from Plan Mode)
    const hints = detectTurnArtifactHints(msg.text, msg.toolCalls);
    const isLatestAssistant = Boolean(
      state &&
        state.messages.filter((m) => m.role === "assistant").slice(-1)[0]?.id === msg.id,
    );
    const resolvedArtifacts: ArtifactRecord[] = [];
    if (hints.length > 0 && state?.sessionId) {
      const diskArtifacts = listSessionArtifacts(state.sessionId);
      const seenPaths = new Set<string>();
      for (const h of hints) {
        const matched =
          (h.filePath ? readArtifactByPath(h.filePath) : null) ||
          diskArtifacts.find((a) => a.fileName.toLowerCase() === h.fileName.toLowerCase());
        if (matched && !seenPaths.has(matched.filePath)) {
          seenPaths.add(matched.filePath);
          resolvedArtifacts.push(matched);
        }
      }
    }
    const canProceedNow = Boolean(
      isLatestAssistant && msg.status !== "streaming" && !state?.isRunning,
    );
    const artifactsSig = `${canProceedNow ? 1 : 0}|${resolvedArtifacts
      .map((a) => `${a.filePath}:${a.updatedAt || ""}:${a.requestFeedback ? 1 : 0}`)
      .join(",")}`;
    if (slots.artifactsSig !== artifactsSig) {
      slots.artifactsSig = artifactsSig;
      mutated = true;
      if (resolvedArtifacts.length === 0) {
        slots.artifactsSlot.classList.add("agy-hidden");
        slots.artifactsSlot.innerHTML = "";
      } else {
        slots.artifactsSlot.classList.remove("agy-hidden");
        slots.artifactsSlot.innerHTML = resolvedArtifacts
          .map((art) => {
            const showProceed = canProceedNow && art.requestFeedback;
            const summaryHtml = art.summary
              ? `<div class="agy-artifact-summary">${escapeHtml(art.summary)}</div>`
              : "";
            return `
              <div class="agy-artifact-card">
                <div class="agy-artifact-head">
                  <span class="agy-artifact-icon">${ICONS.fileText}</span>
                  <span class="agy-artifact-title">${escapeHtml(art.title)}</span>
                  <span class="agy-artifact-file">${escapeHtml(art.fileName)}</span>
                  ${showProceed ? `<span class="agy-artifact-badge">待确认</span>` : ""}
                </div>
                ${summaryHtml}
                <div class="agy-artifact-actions">
                  <button type="button" class="agy-artifact-btn" data-artifact-action="view" data-artifact-file="${escapeHtml(art.fileName)}" data-artifact-path="${escapeHtml(art.filePath)}">查看全文</button>
                  <button type="button" class="agy-artifact-btn" data-artifact-action="save-doc" data-artifact-file="${escapeHtml(art.fileName)}" data-artifact-path="${escapeHtml(art.filePath)}">存为思源文档</button>
                  ${showProceed ? `<button type="button" class="agy-artifact-btn agy-artifact-btn-primary" data-artifact-action="proceed" data-artifact-file="${escapeHtml(art.fileName)}" data-artifact-path="${escapeHtml(art.filePath)}">批准并执行</button>` : ""}
                </div>
              </div>
            `;
          })
          .join("");
      }
    }

    // 4. Status note slot
    const statusSig = `${msg.status}|${msg.errorMessage || ""}`;
    if (slots.statusSig !== statusSig) {
      slots.statusSig = statusSig;
      mutated = true;
      if (msg.status === "error") {
        slots.statusSlot.classList.remove("agy-hidden");
        slots.statusSlot.innerHTML = `
          <div class="agy-msg-error">
            <span class="agy-msg-error-text">${escapeHtml(msg.errorMessage || "请求失败")}</span>
            <button type="button" class="agy-error-retry-btn" data-msg-action="regenerate" data-msg-id="${escapeHtml(msg.id)}">重试</button>
          </div>
        `;
      } else if (msg.status === "cancelled") {
        slots.statusSlot.classList.remove("agy-hidden");
        slots.statusSlot.innerHTML = `<div class="agy-msg-cancelled">已中断生成</div>`;
      } else {
        slots.statusSlot.classList.add("agy-hidden");
        slots.statusSlot.innerHTML = "";
      }
    }

    // 5. Actions toolbar (hover-revealed icon strip + completion time)
    // Show for EVERY non-streaming assistant turn (including cancelled during thinking / errors):
    // Copy / Append / Save only appear when actual answer text exists; Regenerate + time always appear.
    const showActions = msg.status !== "streaming";
    const hasText = msg.text.trim().length > 0;
    const replyTime = formatMessageTime(msg.completedAt || msg.createdAt);
    const actionsSig = `${showActions ? 1 : 0}|${hasText ? 1 : 0}|${replyTime}`;
    if (slots.actionsSig !== actionsSig) {
      slots.actionsSig = actionsSig;
      mutated = true;
      if (showActions) {
        slots.actionsSlot.classList.remove("agy-hidden");
        const copyBtn = hasText
          ? `<button type="button" class="agy-action-icon-btn" data-msg-action="copy" data-msg-id="${escapeHtml(msg.id)}" data-tip="复制 Markdown">${ICONS.copy}</button>`
          : "";
        const regenBtn = `<button type="button" class="agy-action-icon-btn" data-msg-action="regenerate" data-msg-id="${escapeHtml(msg.id)}" data-tip="重新生成">${ICONS.regenerate}</button>`;
        const appendBtn =
          hasText && this.mode !== "window"
            ? `<button type="button" class="agy-action-icon-btn" data-msg-action="append" data-msg-id="${escapeHtml(msg.id)}" data-tip="追加到当前文档">${ICONS.appendDoc}</button>`
            : "";
        const saveBtn = hasText
          ? `<button type="button" class="agy-action-icon-btn" data-msg-action="save-doc" data-msg-id="${escapeHtml(msg.id)}" data-tip="存为思源新文档">${ICONS.saveDoc}</button>`
          : "";
        const timeHtml = replyTime
          ? `<span class="agy-msg-time">${escapeHtml(replyTime)}</span>`
          : "";
        slots.actionsSlot.innerHTML = `
          <div class="agy-msg-actions">
            ${copyBtn}
            ${regenBtn}
            ${appendBtn}
            ${saveBtn}
            ${timeHtml}
          </div>
        `;
      } else {
        slots.actionsSlot.classList.add("agy-hidden");
        slots.actionsSlot.innerHTML = "";
      }
    }

    return { needKatexLoad, mutated };
  }

  private renderCompactionBar(notice: string | null): void {
    const sig = notice || "";
    if (this.compactionBarEl.dataset.sig === sig) return;
    this.compactionBarEl.dataset.sig = sig;
    if (!notice) {
      this.compactionBarEl.classList.add("agy-hidden");
      this.compactionBarEl.innerHTML = "";
      return;
    }
    this.compactionBarEl.classList.remove("agy-hidden");
    this.compactionBarEl.innerHTML = `<div class="agy-compaction-pill">${ICONS.spinner}<span>${escapeHtml(notice)}</span></div>`;
  }

  private renderBackgroundWaitBar(
    bgWait: BackgroundWaitState | null,
    focusStatus: string | null,
    isRunning: boolean,
  ): void {
    const active = isRunning && (bgWait !== null || Boolean(focusStatus));
    const sig = active
      ? bgWait
        ? `bg|${bgWait.kind}|${bgWait.label}|${bgWait.items.join(",")}`
        : `focus|${focusStatus}`
      : "";
    if (this.bgWaitBarEl.dataset.sig === sig) return;
    this.bgWaitBarEl.dataset.sig = sig;

    if (!active) {
      this.bgWaitBarEl.classList.add("agy-hidden");
      this.bgWaitBarEl.innerHTML = "";
      return;
    }

    this.bgWaitBarEl.classList.remove("agy-hidden");
    if (bgWait) {
      const itemsHtml =
        bgWait.items.length > 0
          ? `<div class="agy-bg-wait-items">${bgWait.items
              .map((it) => `<span class="agy-bg-wait-tag">${ICONS.cpu}<span>${escapeHtml(it)}</span></span>`)
              .join("")}</div>`
          : "";
      this.bgWaitBarEl.innerHTML = `
        <div class="agy-bg-wait-pill">
          <div class="agy-bg-wait-head">
            <span class="agy-step-status-icon agy-status-icon-run">${ICONS.spinner}</span>
            <span class="agy-bg-wait-label">${escapeHtml(bgWait.label)}</span>
          </div>
          ${itemsHtml}
        </div>
      `;
    } else if (focusStatus) {
      this.bgWaitBarEl.innerHTML = `
        <div class="agy-bg-wait-pill agy-bg-wait-compact">
          <span class="agy-step-status-icon agy-status-icon-run">${ICONS.spinner}</span>
          <span class="agy-bg-wait-label">${escapeHtml(focusStatus)}</span>
        </div>
      `;
    }
  }

  private renderSuggestionsBar(suggestions: string[], isRunning: boolean): void {
    const visible = !isRunning && suggestions.length > 0;
    const sig = visible ? suggestions.join("|") : "";
    if (this.suggestionsBarEl.dataset.sig === sig) return;
    this.suggestionsBarEl.dataset.sig = sig;

    if (!visible) {
      this.suggestionsBarEl.classList.add("agy-hidden");
      this.suggestionsBarEl.innerHTML = "";
      return;
    }

    this.suggestionsBarEl.classList.remove("agy-hidden");
    this.suggestionsBarEl.innerHTML = `
      <div class="agy-suggestions-row">
        ${suggestions
          .map(
            (text) =>
              `<button type="button" class="agy-suggestion-chip" data-suggestion-text="${escapeHtml(text)}">${escapeHtml(text)}</button>`,
          )
          .join("")}
      </div>
    `;
  }

  private renderPlanBar(plan: ActivePlan | null, isRunning: boolean): void {
    const sig = plan
      ? `${plan.planId}|${isRunning ? 1 : 0}|${plan.markdown || ""}|${plan.entries.map((e) => `${e.status}:${e.content}`).join(",")}`
      : "";
    if (this.planBarEl.dataset.sig === sig) return;
    this.planBarEl.dataset.sig = sig;

    if (!plan || (plan.entries.length === 0 && !plan.markdown)) {
      this.planBarEl.classList.add("agy-hidden");
      this.planBarEl.innerHTML = "";
      return;
    }

    const total = plan.entries.length;
    const done = plan.entries.filter(
      (e) => e.status === "completed" || e.status === "done" || e.status === "skipped",
    ).length;
    const runningCount = plan.entries.filter((e) => e.status === "in_progress").length;
    const failedCount = plan.entries.filter((e) => e.status === "failed").length;
    const inProgress = runningCount > 0;
    const detailKey = `plan:${plan.planId}`;
    const defaultOpen = this.userDetailsOpen.has(detailKey)
      ? Boolean(this.userDetailsOpen.get(detailKey))
      : isRunning || inProgress || done < total;

    const headIcon = inProgress || (isRunning && done < total)
      ? `<span class="agy-step-status-icon agy-status-icon-run">${ICONS.spinner}</span>`
      : failedCount > 0
        ? `<span class="agy-step-status-icon agy-status-icon-err">${ICONS.alertX}</span>`
        : total > 0 && done === total
          ? `<span class="agy-step-status-icon agy-status-icon-ok">${ICONS.check}</span>`
          : ICONS.listChecks;

    const parallelSuffix =
      runningCount > 1
        ? ` · ${runningCount} 项并行中`
        : failedCount > 0
          ? ` · ${failedCount} 项失败`
          : "";
    const headText =
      total > 0 ? `任务进度 · ${done} / ${total}${parallelSuffix}` : "执行计划";

    const bodyHtml =
      total > 0
        ? `<div class="agy-plan-list">${plan.entries
            .map((e) => {
              const icon =
                e.status === "in_progress"
                  ? `<span class="agy-step-status-icon agy-status-icon-run">${ICONS.spinner}</span>`
                  : e.status === "completed" || e.status === "done"
                    ? `<span class="agy-step-status-icon agy-status-icon-ok">${ICONS.check}</span>`
                    : e.status === "failed"
                      ? `<span class="agy-step-status-icon agy-status-icon-err">${ICONS.alertX}</span>`
                      : e.status === "skipped"
                        ? `<span class="agy-step-status-icon agy-status-icon-pending">${ICONS.minusCircle}</span>`
                        : `<span class="agy-step-status-icon agy-status-icon-pending">${ICONS.circle}</span>`;
              const cls =
                e.status === "completed" || e.status === "done"
                  ? " agy-plan-done"
                  : e.status === "in_progress"
                    ? " agy-plan-active"
                    : e.status === "skipped"
                      ? " agy-plan-skipped"
                      : e.status === "failed"
                        ? " agy-plan-failed"
                        : "";
              return `<div class="agy-plan-entry${cls}">${icon}<span>${escapeHtml(e.content)}</span></div>`;
            })
            .join("")}</div>`
        : `<div class="agy-plan-md agy-markdown">${renderMarkdownWithMeta(plan.markdown || "").html}</div>`;

    const allDone = isPlanAllCompleted(plan);
    const showDismiss = !isRunning || allDone;

    this.planBarEl.classList.remove("agy-hidden");
    this.planBarEl.innerHTML = `
      <details class="agy-plan-card" data-detail-key="${escapeHtml(detailKey)}"${defaultOpen ? " open" : ""}>
        <summary class="agy-plan-summary">
          <span class="agy-chevron">${ICONS.chevron}</span>
          ${headIcon}
          <span class="agy-plan-head-text">${escapeHtml(headText)}</span>
          ${showDismiss ? `<button type="button" class="agy-plan-dismiss" data-dismiss-plan="1" data-tip="关闭进度条">${ICONS.close}</button>` : ""}
        </summary>
        ${bodyHtml}
      </details>
    `;
  }

  private renderElicitations(pending: PendingElicitation[]): void {
    const sig = pending.map((e) => e.id).join("|");
    if (this.elicitationsEl.dataset.sig === sig) return;
    this.elicitationsEl.dataset.sig = sig;

    if (pending.length === 0) {
      this.elicitationsEl.classList.add("agy-hidden");
      this.elicitationsEl.innerHTML = "";
      return;
    }

    this.elicitationsEl.classList.remove("agy-hidden");
    this.elicitationsEl.innerHTML = pending
      .map((item) => {
        const fieldsHtml = item.fields.map((f) => renderElicitationField(f)).join("");
        return `
          <form class="agy-elicit-card" data-elicit-id="${escapeHtml(item.id)}">
            <div class="agy-elicit-title">${escapeHtml(item.title || "Antigravity 需要你的确认")}</div>
            <div class="agy-elicit-msg">${escapeHtml(item.message)}</div>
            ${fieldsHtml ? `<div class="agy-elicit-fields">${fieldsHtml}</div>` : ""}
            <div class="agy-perm-actions">
              <button type="button" class="agy-perm-btn agy-perm-deny" data-elicit-action="decline" data-elicit-id="${escapeHtml(item.id)}">跳过</button>
              <button type="button" class="agy-perm-btn agy-perm-deny" data-elicit-action="cancel" data-elicit-id="${escapeHtml(item.id)}">取消</button>
              <button type="submit" class="agy-perm-btn agy-perm-allow">提交回答</button>
            </div>
          </form>
        `;
      })
      .join("");
  }

  private renderQueueBar(queued: QueuedPromptItem[]): void {
    const sig = queued.map((q) => q.id).join("|");
    if (this.queueBarEl.dataset.sig === sig) return;
    this.queueBarEl.dataset.sig = sig;

    if (queued.length === 0) {
      this.queueBarEl.classList.add("agy-hidden");
      this.queueBarEl.innerHTML = "";
      return;
    }

    this.queueBarEl.classList.remove("agy-hidden");
    this.queueBarEl.innerHTML = queued
      .map((q, idx) => {
        const preview = q.displayUserText.replace(/\s+/g, " ").trim().slice(0, 64);
        return `
          <div class="agy-queue-pill">
            <span class="agy-queue-tag">已排队 ${idx + 1}</span>
            <span class="agy-queue-text">${escapeHtml(preview)}</span>
            <button type="button" class="agy-ctx-chip-x" data-remove-queue="${escapeHtml(q.id)}" data-tip="取消排队">${ICONS.close}</button>
          </div>
        `;
      })
      .join("");
  }

  private renderPermissions(pending: PendingPermission[]): void {
    const sig = pending.map((p) => p.id).join("|");
    if (this.permissionsEl.dataset.sig === sig) return;
    this.permissionsEl.dataset.sig = sig;

    if (pending.length === 0) {
      this.permissionsEl.classList.add("agy-hidden");
      this.permissionsEl.innerHTML = "";
      return;
    }

    this.permissionsEl.classList.remove("agy-hidden");
    this.permissionsEl.innerHTML = pending
      .map((p) => {
        const denyBtns: string[] = [];
        const allowBtns: string[] = [];
        for (const opt of p.options) {
          const isAllow = opt.kind === "allow_once" || opt.kind === "allow_always";
          const cls = isAllow ? "agy-perm-btn agy-perm-allow" : "agy-perm-btn agy-perm-deny";
          const label = localizePermissionOptionLabel(opt, p.options);
          const html = `<button type="button" class="${cls}" data-perm-id="${escapeHtml(p.id)}" data-option-id="${escapeHtml(opt.optionId)}">${escapeHtml(label)}</button>`;
          if (isAllow) {
            allowBtns.push(html);
          } else {
            denyBtns.push(html);
          }
        }

        const sessionAllowBtn =
          p.isSiYuanMcp && p.allowOptionId
            ? `<button type="button" class="agy-perm-btn agy-perm-session" data-perm-id="${escapeHtml(p.id)}" data-option-id="${escapeHtml(p.allowOptionId)}" data-perm-scope="session-siyuan" data-tip="仅本次对话自动放行思源写入，新建对话后恢复确认">本会话允许写入</button>`
            : "";

        const badgeHtml = p.badge
          ? `<span class="agy-perm-badge">${escapeHtml(p.badge)}</span>`
          : "";
        const summaryHtml = p.summary
          ? `<div class="agy-perm-summary">${escapeHtml(p.summary)}</div>`
          : "";
        const detailHtml = p.detail
          ? `<details class="agy-perm-raw">
               <summary class="agy-perm-raw-summary">
                 <span class="agy-chevron">${ICONS.chevron}</span>
                 <span>查看详细参数</span>
               </summary>
               <pre class="agy-perm-detail">${escapeHtml(p.detail.slice(0, 1200))}</pre>
             </details>`
          : "";

        return `
          <div class="agy-perm-card">
            <div class="agy-perm-head">
              <span class="agy-perm-icon">${ICONS.unlock}</span>
              <span class="agy-perm-title">${escapeHtml(p.headline)}</span>
              ${badgeHtml}
            </div>
            ${summaryHtml}
            ${detailHtml}
            <div class="agy-perm-actions">${denyBtns.join("")}${sessionAllowBtn}${allowBtns.join("")}</div>
          </div>
        `;
      })
      .join("");
  }

  private renderContextBar(): void {
    const blocks = this.contextManager.getBlocks();
    const images = this.contextManager.getImages();
    const files = this.contextManager.getFiles();
    const dest = this.contextManager.getTargetDestination();
    const activeState = this.acpService.store.getState();
    const policy = activeState.permissionPolicy;
    const sessionWrites =
      activeState.sessionAllowSiYuanWrites &&
      policy !== "siyuan_readwrite" &&
      policy !== "allow_all";

    const sig = `${blocks.map((b) => `${b.blockId}:${b.kind}:${b.includeChildren}:${b.snippet}`).join(",")}|${images.map((i) => i.id).join(",")}|${files.map((f) => f.id).join(",")}|${dest ? dest.notebookId + dest.parentHpath + (dest.suggestedTitle || "") : ""}|${sessionWrites ? 1 : 0}`;
    if (this.contextBarEl.dataset.sig === sig) return;
    this.contextBarEl.dataset.sig = sig;

    if (blocks.length === 0 && images.length === 0 && files.length === 0 && !dest && !sessionWrites) {
      this.contextBarEl.innerHTML = "";
      this.contextBarEl.classList.add("agy-hidden");
      return;
    }
    this.contextBarEl.classList.remove("agy-hidden");

    const blockChips = blocks
      .map((b, idx) => {
        const suffix = b.kind === "block" && b.includeChildren ? " +子块" : "";
        const label = b.kind === "document" ? b.title : b.snippet;
        const prefix = b.kind === "selection" ? "❝" : "@";
        return `
          <span class="agy-ctx-chip" data-tip="${escapeHtml(`${b.notebookName}${b.hpath} (${b.blockId})`)}">
            <span class="agy-ctx-chip-prefix">${prefix}</span>
            <span class="agy-ctx-chip-label" data-jump-block="${escapeHtml(b.blockId)}">${escapeHtml(label)}${suffix}</span>
            <button type="button" class="agy-ctx-chip-x" data-remove-block-idx="${idx}" data-tip="移除">${ICONS.close}</button>
          </span>
        `;
      })
      .join("");

    const fileChips = files
      .map((f) => {
        const sz = formatFileSize(f.sizeBytes);
        const tip = [f.path || f.name, sz].filter(Boolean).join(" · ");
        return `
          <span class="agy-ctx-chip agy-file-chip" data-tip="${escapeHtml(tip)}">
            ${ICONS.fileText}
            <span class="agy-ctx-chip-label">${escapeHtml(f.name)}</span>
            ${sz ? `<span class="agy-file-size">${escapeHtml(sz)}</span>` : ""}
            <button type="button" class="agy-ctx-chip-x" data-remove-file="${escapeHtml(f.id)}" data-tip="移除文件">${ICONS.close}</button>
          </span>
        `;
      })
      .join("");

    const imageChips = images
      .map((img) => {
        const kb = Math.max(1, Math.round(img.sizeBytes / 1024));
        return `
          <span class="agy-ctx-chip agy-img-chip" data-tip="${escapeHtml(`${img.name} (${kb} KB)`)}">
            <img class="agy-img-chip-thumb" src="${escapeHtml(img.dataUrl)}" alt="" />
            <span class="agy-ctx-chip-label">${escapeHtml(img.name)}</span>
            <button type="button" class="agy-ctx-chip-x" data-remove-image="${escapeHtml(img.id)}" data-tip="移除图片">${ICONS.close}</button>
          </span>
        `;
      })
      .join("");

    const targetChip = dest
      ? `<span class="agy-ctx-chip agy-ctx-accent" data-tip="AI 将优先在此目录生成思源文档">
           ${ICONS.folder}
           <span class="agy-ctx-chip-label">${escapeHtml(dest.notebookName)}${escapeHtml(dest.parentHpath)}${dest.suggestedTitle ? ` / ${escapeHtml(dest.suggestedTitle)}` : ""}</span>
           <button type="button" class="agy-ctx-chip-x" data-clear-target="1" data-tip="清除目标目录">${ICONS.close}</button>
         </span>`
      : "";

    const sessionWriteChip = sessionWrites
      ? `<span class="agy-ctx-chip agy-ctx-accent" data-tip="本会话已放行思源写入">
           ${ICONS.unlock}
           <span class="agy-ctx-chip-label">本会话允许思源写入</span>
           <button type="button" class="agy-ctx-chip-x" data-revoke-session-writes="1" data-tip="恢复确认">${ICONS.close}</button>
         </span>`
      : "";

    this.contextBarEl.innerHTML = blockChips + fileChips + imageChips + targetChip + sessionWriteChip;
  }

  private renderConfigBar(options: AcpConfigOption[], disabled: boolean): void {
    const state = this.acpService.store.getState();
    const policy = state.permissionPolicy;
    const workspaceDirs = state.workspaceDirs;
    const hasWorkspaces = workspaceDirs.length > 0;
    const policyMeta = getPermissionPolicyDisplay(policy, hasWorkspaces);
    const ctrl = buildComposerControlState(options);

    const modelLabel = ctrl.model?.currentLabel || "";
    const effortLabel = ctrl.thoughtLevel?.currentLabel || "";
    const modeLabel = ctrl.mode?.currentLabel || "";
    const isPlan = Boolean(ctrl.mode?.isPlan);

    const sig = [
      modelLabel,
      effortLabel,
      ctrl.thoughtLevel?.choices.length ?? 0,
      modeLabel,
      isPlan ? 1 : 0,
      workspaceDirs.join(","),
      policy,
      disabled ? 1 : 0,
      this.openComposerMenu || "",
    ].join("|");

    if (this.lastConfigBarSig !== sig) {
      this.lastConfigBarSig = sig;

      const modelBtnHtml = ctrl.model
        ? `<button type="button" class="agy-model-pill${this.openComposerMenu === "model" ? " agy-composer-trigger-open" : ""}" data-composer-menu="model" data-tip="${effortLabel ? "模型与思考强度" : "切换模型"}"${disabled ? " disabled" : ""}>
             <span class="agy-model-name">${escapeHtml(modelLabel)}</span>
             ${effortLabel ? `<span class="agy-model-dot">·</span><span class="agy-model-effort">${escapeHtml(effortLabel)}</span>` : ""}
             <span class="agy-model-caret">${ICONS.chevronDown}</span>
           </button>`
        : "";

      const modeBtnHtml = ctrl.mode
        ? `<button type="button" class="agy-tool-ghost-btn agy-cfg-icon-btn${isPlan ? " agy-cfg-icon-active" : ""}${this.openComposerMenu === "mode" ? " agy-composer-trigger-open" : ""}" data-composer-menu="mode" data-tip="${escapeHtml(
            `${ctrl.mode.currentLabel} · ${isPlan ? "先出计划再执行" : "直接对话与执行"}`,
          )}"${disabled ? " disabled" : ""}>${ICONS.listChecks}</button>`
        : "";

      const wsTip = hasWorkspaces
        ? workspaceDirs.length === 1
          ? `工作文件夹 · ${formatWorkspaceFolderName(workspaceDirs[0])}`
          : `工作文件夹 · ${formatWorkspaceFolderName(workspaceDirs[0])} 等 ${workspaceDirs.length} 个`
        : "工作文件夹 · 未使用";
      const wsCountHtml =
        workspaceDirs.length > 1
          ? `<span class="agy-cfg-count">${workspaceDirs.length}</span>`
          : "";
      const wsBtnHtml = `<button type="button" class="agy-tool-ghost-btn agy-cfg-icon-btn${hasWorkspaces ? " agy-cfg-icon-active" : ""}${this.openComposerMenu === "workspace" ? " agy-composer-trigger-open" : ""}" data-composer-menu="workspace" data-tip="${escapeHtml(wsTip)}">${hasWorkspaces ? ICONS.folderOpen : ICONS.folderOff}${wsCountHtml}</button>`;

      const permIcon =
        policy === "allow_all"
          ? ICONS.shieldAlert
          : policy === "siyuan_readwrite"
            ? ICONS.shieldCheck
            : policy === "ask_all"
              ? ICONS.lock
              : ICONS.shield;
      const permToneCls =
        policy === "allow_all"
          ? " agy-cfg-icon-danger"
          : policy === "siyuan_readwrite"
            ? " agy-cfg-icon-active"
            : "";

      const permBtnHtml = `<button type="button" class="agy-tool-ghost-btn agy-cfg-icon-btn${permToneCls}${this.openComposerMenu === "perm" ? " agy-composer-trigger-open" : ""}" data-composer-menu="perm" data-tip="${escapeHtml(
        `${policyMeta.shortLabel} · ${policyMeta.description}`,
      )}">${permIcon}</button>`;

      this.configBarEl.innerHTML = modelBtnHtml + modeBtnHtml + wsBtnHtml + permBtnHtml;
    }

    if (this.openComposerMenu && this.openComposerMenu !== "plus") {
      this.renderComposerPopover(this.acpService.store.getState());
    }
  }

  destroy(): void {
    this.destroyed = true;
    if (this.renderRafId !== null) {
      window.cancelAnimationFrame(this.renderRafId);
      this.renderRafId = null;
    }
    if (this.scrollSpyRafId !== null) {
      window.cancelAnimationFrame(this.scrollSpyRafId);
      this.scrollSpyRafId = null;
    }
    if (this.scrollIdleTimer) {
      clearTimeout(this.scrollIdleTimer);
      this.scrollIdleTimer = null;
    }
    if (this.fastHydrateTimer) {
      clearTimeout(this.fastHydrateTimer);
      this.fastHydrateTimer = null;
    }
    if (this.richHydrateTimer) {
      clearTimeout(this.richHydrateTimer);
      this.richHydrateTimer = null;
    }
    if (this.messagesResizeObserver) {
      this.messagesResizeObserver.disconnect();
      this.messagesResizeObserver = null;
    }
    this.turnNavItems.clear();
    this.turnOffsets = [];
    this.hideTooltip();
    this.closeTurnNav();
    this.lightbox?.close();
    if (this.autoConnectTimer) {
      clearTimeout(this.autoConnectTimer);
      this.autoConnectTimer = null;
    }
    if (this.boundGlobalKeydown) {
      window.removeEventListener("keydown", this.boundGlobalKeydown);
      this.boundGlobalKeydown = null;
    }
    if (this.boundGlobalMousedown) {
      document.removeEventListener("mousedown", this.boundGlobalMousedown);
      this.boundGlobalMousedown = null;
    }
    if (this.boundGlobalPointerUp) {
      window.removeEventListener("pointerup", this.boundGlobalPointerUp);
      window.removeEventListener("pointercancel", this.boundGlobalPointerUp);
      this.boundGlobalPointerUp = null;
    }
    if (this.isFullscreen) {
      this.setFullscreen(false);
    }
    this.unsubStore?.();
    this.unsubContext?.();
    this.unsubSettings?.();
    this.unsubSessionMeta?.();
    this.unsubStore = null;
    this.unsubContext = null;
    this.unsubSettings = null;
    this.unsubSessionMeta = null;
    this.renderedAssistant.clear();
    this.renderedSimple.clear();
    this.userDetailsOpen.clear();
    this.lastConfigBarSig = "";
  }
}

function renderElicitationField(field: ElicitationField): string {
  const safeKey = escapeHtml(field.key);
  const reqMark = field.required ? `<span class="agy-elicit-req">*</span>` : "";
  const descHtml = field.description
    ? `<div class="agy-elicit-desc">${escapeHtml(field.description)}</div>`
    : "";

  if (field.type === "single_select" && field.choices) {
    const defVal = typeof field.defaultValue === "string" ? field.defaultValue : field.choices[0]?.value || "";
    const opts = field.choices
      .map((c) => {
        const checked = c.value === defVal ? " checked" : "";
        return `
          <label class="agy-elicit-option">
            <input type="radio" name="${safeKey}" value="${escapeHtml(c.value)}"${checked} />
            <span class="agy-elicit-opt-body">
              <span class="agy-elicit-opt-title">${escapeHtml(c.title)}</span>
              ${c.description ? `<span class="agy-elicit-opt-desc">${escapeHtml(c.description)}</span>` : ""}
            </span>
          </label>
        `;
      })
      .join("");
    return `<div class="agy-elicit-field"><div class="agy-elicit-label">${escapeHtml(field.title)}${reqMark}</div>${descHtml}<div class="agy-elicit-options">${opts}</div></div>`;
  }

  if (field.type === "multi_select" && field.choices) {
    const defaults = new Set(Array.isArray(field.defaultValue) ? field.defaultValue : []);
    const opts = field.choices
      .map((c) => {
        const checked = defaults.has(c.value) ? " checked" : "";
        return `
          <label class="agy-elicit-option">
            <input type="checkbox" name="${safeKey}" value="${escapeHtml(c.value)}"${checked} />
            <span class="agy-elicit-opt-body">
              <span class="agy-elicit-opt-title">${escapeHtml(c.title)}</span>
              ${c.description ? `<span class="agy-elicit-opt-desc">${escapeHtml(c.description)}</span>` : ""}
            </span>
          </label>
        `;
      })
      .join("");
    return `<div class="agy-elicit-field"><div class="agy-elicit-label">${escapeHtml(field.title)}${reqMark}</div>${descHtml}<div class="agy-elicit-options">${opts}</div></div>`;
  }

  if (field.type === "boolean") {
    const checked = field.defaultValue === true ? " checked" : "";
    return `
      <div class="agy-elicit-field">
        <label class="agy-elicit-option">
          <input type="checkbox" name="${safeKey}"${checked} />
          <span class="agy-elicit-opt-body">
            <span class="agy-elicit-opt-title">${escapeHtml(field.title)}${reqMark}</span>
            ${field.description ? `<span class="agy-elicit-opt-desc">${escapeHtml(field.description)}</span>` : ""}
          </span>
        </label>
      </div>
    `;
  }

  if (field.type === "number") {
    const val = typeof field.defaultValue === "number" ? String(field.defaultValue) : "";
    return `
      <div class="agy-elicit-field">
        <div class="agy-elicit-label">${escapeHtml(field.title)}${reqMark}</div>
        ${descHtml}
        <input type="number" class="agy-elicit-input" name="${safeKey}" value="${escapeHtml(val)}" step="${field.isInteger ? "1" : "any"}" />
      </div>
    `;
  }

  const val = typeof field.defaultValue === "string" ? field.defaultValue : "";
  return `
    <div class="agy-elicit-field">
      <div class="agy-elicit-label">${escapeHtml(field.title)}${reqMark}</div>
      ${descHtml}
      <input type="text" class="agy-elicit-input" name="${safeKey}" value="${escapeHtml(val)}" placeholder="请输入…" />
    </div>
  `;
}
