import * as acp from "@agentclientprotocol/sdk";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { PersistedPrefixMessage } from "../settings/SessionMetadataStore";
import type { SettingsManager } from "../settings/SettingsManager";
import {
  type AgyEnvironmentReport,
  checkAgyEnvironment,
  classifyOnboardingIssue,
  type InteractiveLoginHandle,
  runAgyLogout,
  startAgyInteractiveLogin,
} from "./authService";
import {
  canSafelyAutoRetryTurn,
  classifyAcpError,
  computeBackoffDelayMs,
  formatReconnectStatusNotice,
  formatRetryCountdownNotice,
  isRetryableErrorCategory,
  RECONNECT_POLICY,
  TURN_RETRY_POLICY,
} from "./networkResilience";
import {
  getIsolatedTempWorkingDir,
  isElectronDesktop,
  isExistingDirectory,
  loadNodeModules,
  nodeStdioToWebStreams,
  resolveAgyBinary,
  resolveRealPathSafe,
  resolveSafeWorkingDir,
} from "./nodeRuntime";
import type { AcpNotificationEvent } from "../ui/desktopNotifier";
import {
  describePermissionToolCall,
  isSiYuanMcpCall,
  normalizeFsPath,
  normalizeWorkspaceDirs,
  shouldAutoApproveToolCall,
} from "./permissionPolicy";
import {
  type AcpConfigOption,
  type AttachedChipSummary,
  type AttachedFileSummary,
  type AttachedImagePayload,
  type AttachedImageSummary,
  type ChatMessage,
  type ElicitationResponsePayload,
  parseElicitationSchema,
  type SessionPermissionPolicy,
  SessionStore,
  type SessionSummary,
} from "./SessionStore";

export class AcpClientService {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private connection: acp.ClientConnection | null = null;
  private stderrBuffer = "";
  private connectingPromise: Promise<void> | null = null;
  private supportsSystemPromptAppend = false;
  private supportsAdditionalDirectories = false;
  /** Sessions whose workspace folder list changed mid-conversation and needs context sync on next prompt. */
  private dirtyWorkspaceContextSessions = new Set<string>();
  /**
   * Fallback history seed only used if an older ACP backend doesn't support `systemPrompt.append`.
   */
  private pendingHistorySeed: string | null = null;
  private lastInjectedCustomInstructions = new Map<string, string>();
  private cancelRequestedSessions = new Set<string>();
  /**
   * Maps a rewound/regenerated new sessionId -> the superseded pre-rewind sessionId so we can
   * cleanly migrate metadata and remove the orphan superseded session once the new prompt succeeds.
   */
  private pendingSupersededSessions = new Map<string, string>();
  /** Superseded session IDs deferred until the current agy acp child exits and releases Windows SQLite locks. */
  private deferredCleanupIds = new Set<string>();
  /** Maps announced subagent child sessionId -> parent sessionId so child updates/permissions stay visible. */
  private childToParentSession = new Map<string, string>();
  /** Network resilience & auto-reconnect state */
  private intentionalDisconnect = false;
  private disposed = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private waitingForOnline = false;
  private sessionToRestoreOnReconnect: { sessionId: string; title?: string } | null = null;
  private activeRetryAborters = new Map<string, () => void>();
  private onlineWaitResolvers = new Set<() => void>();
  private activeLoginHandle: InteractiveLoginHandle | null = null;
  private readonly handleBrowserOnline = (): void => {
    const waiters = [...this.onlineWaitResolvers];
    this.onlineWaitResolvers.clear();
    for (const wake of waiters) wake();

    if (this.disposed || this.intentionalDisconnect) return;
    const state = this.store.getState().connectionState;
    if (this.waitingForOnline || state === "error") {
      this.waitingForOnline = false;
      this.reconnectAttempt = 0;
      this.clearReconnectTimer();
      this.scheduleAutoReconnect(true);
    }
  };
  private readonly handleBrowserOffline = (): void => {
    if (this.disposed || this.intentionalDisconnect) return;
    if (this.reconnectTimer !== null) {
      this.clearReconnectTimer();
      this.waitingForOnline = true;
      this.store.setConnectionState(
        "error",
        formatReconnectStatusNotice({
          attempt: Math.max(1, this.reconnectAttempt),
          maxAttempts: RECONNECT_POLICY.maxAttempts,
          delayMs: 0,
          waitingForOnline: true,
        }),
      );
    }
  };
  private onSessionReplaced?: (oldSessionId: string, newSessionId: string) => void | Promise<void>;
  private onNotificationEvent?: (event: AcpNotificationEvent) => void;
  private timestampPersistence?: {
    load: (sessionId: string) => Array<{ userAt?: number; assistantAt?: number }>;
    save: (
      sessionId: string,
      entries: Array<{ userAt?: number; assistantAt?: number }>,
    ) => void | Promise<void>;
    loadPrefix: (sessionId: string) => PersistedPrefixMessage[];
    savePrefix: (sessionId: string, messages: PersistedPrefixMessage[]) => void | Promise<void>;
  };
  private workspacePersistence?: {
    load: (sessionId: string) => string[];
    save: (sessionId: string, dirs: string[]) => void | Promise<void>;
  };

  constructor(
    private readonly settingsManager: SettingsManager,
    public readonly store: SessionStore,
  ) {
    this.store.setDefaultPermissionPolicy(this.getSafeDefaultPermissionPolicy());
    this.store.setDefaultWorkspaceDirs(
      normalizeWorkspaceDirs(this.settingsManager.get().defaultWorkspaceDirs),
    );
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("online", this.handleBrowserOnline);
      window.addEventListener("offline", this.handleBrowserOffline);
    }
  }

  setWorkspacePersistence(persistence: {
    load: (sessionId: string) => string[];
    save: (sessionId: string, dirs: string[]) => void | Promise<void>;
  }): void {
    this.workspacePersistence = persistence;
  }

  setOnNotificationEvent(handler: (event: AcpNotificationEvent) => void): void {
    this.onNotificationEvent = handler;
  }

  setTimestampPersistence(persistence: {
    load: (sessionId: string) => Array<{ userAt?: number; assistantAt?: number }>;
    save: (
      sessionId: string,
      entries: Array<{ userAt?: number; assistantAt?: number }>,
    ) => void | Promise<void>;
    loadPrefix: (sessionId: string) => PersistedPrefixMessage[];
    savePrefix: (sessionId: string, messages: PersistedPrefixMessage[]) => void | Promise<void>;
  }): void {
    this.timestampPersistence = persistence;
  }

  private persistSessionTimestamps(sessionId: string): void {
    if (!this.timestampPersistence || !sessionId) return;
    const entries = this.store.exportTurnTimestamps(sessionId);
    void Promise.resolve(this.timestampPersistence.save(sessionId, entries)).catch(() => {});
  }

  private getSafeDefaultPermissionPolicy(): SessionPermissionPolicy {
    const p = this.settingsManager.get().permissionPolicy;
    // Never silently start a brand-new or freshly loaded session in YOLO `allow_all` mode
    return p === "allow_all" ? "siyuan_readonly" : p;
  }

  /**
   * Updates the permission policy strictly for the target (active) session without mutating
   * any other concurrent or background sessions. For non-high-risk policies, also updates
   * the default used for future newly created sessions.
   */
  async setSessionPermissionPolicy(
    policy: SessionPermissionPolicy,
    explicitSessionId?: string,
  ): Promise<void> {
    const targetSid = explicitSessionId || this.store.getState().sessionId || undefined;
    this.store.setSessionPermissionPolicy(policy, targetSid);
    if (policy !== "allow_all") {
      this.store.setDefaultPermissionPolicy(policy);
      await this.settingsManager.update({ permissionPolicy: policy });
    }
  }

  /**
   * Updates mounted workspace folder(s) strictly for the target session (empty list = no workspace folder /
   * isolated SiYuan-only mode) without affecting any other concurrent or background sessions.
   * Also persists the choice as the default for newly created sessions.
   *
   * If the active session has no messages yet and is connected, silently recreates the empty ACP session
   * so `cwd` and `additionalDirectories` bind natively right from turn 1.
   */
  async setSessionWorkspaceDirs(
    dirs: readonly string[],
    explicitSessionId?: string,
  ): Promise<{ appliedMode: "session_recreated" | "active_updated"; workspaceDirs: string[] }> {
    const normalized = normalizeWorkspaceDirs(dirs);
    const activeState = this.store.getState();
    const targetSid = explicitSessionId || activeState.sessionId || undefined;
    const isTargetingActive = !explicitSessionId || explicitSessionId === activeState.sessionId;

    this.store.setSessionWorkspaceDirs(normalized, targetSid);
    this.store.setDefaultWorkspaceDirs(normalized);
    await this.settingsManager.update({ defaultWorkspaceDirs: normalized });

    if (targetSid) {
      void Promise.resolve(this.workspacePersistence?.save(targetSid, normalized)).catch(() => {});
    }

    if (
      isTargetingActive &&
      this.connection &&
      activeState.connectionState === "connected" &&
      !activeState.isRunning &&
      activeState.messages.length === 0
    ) {
      const oldSid = activeState.sessionId;
      const keepPolicy = activeState.permissionPolicy;
      const newSid = await this.createNewSession({
        resetMessages: true,
        workspaceDirs: normalized,
        preservePolicy: keepPolicy,
      });
      if (oldSid && oldSid !== newSid) {
        this.store.removeCachedSession(oldSid);
      }
      return { appliedMode: "session_recreated", workspaceDirs: normalized };
    }

    if (targetSid) {
      this.dirtyWorkspaceContextSessions.add(targetSid);
    }
    return { appliedMode: "active_updated", workspaceDirs: normalized };
  }

  private isIsolatedTempPath(dirPath?: string): boolean {
    if (!dirPath || !isElectronDesktop()) return false;
    try {
      const iso = normalizeFsPath(getIsolatedTempWorkingDir()).toLowerCase();
      const target = normalizeFsPath(dirPath).toLowerCase();
      return Boolean(iso && target && iso === target);
    } catch {
      return false;
    }
  }

  setOnSessionReplaced(
    handler: (oldSessionId: string, newSessionId: string) => void | Promise<void>,
  ): void {
    this.onSessionReplaced = handler;
  }

  isDesktopSupported(): boolean {
    return isElectronDesktop();
  }

  async checkEnvironment(): Promise<AgyEnvironmentReport> {
    const report = await checkAgyEnvironment(this.settingsManager.get().agyPath);
    this.store.setAccountEmail(report.loginStatus.signedIn ? report.loginStatus.accountEmail ?? null : null);
    if (!report.agyFound && report.desktopSupported) {
      this.store.setOnboardingIssue("missing_agy");
    } else if (report.agyFound && !report.loginStatus.signedIn) {
      this.store.setOnboardingIssue("auth_required");
    } else if (report.agyFound && report.loginStatus.signedIn) {
      this.store.setOnboardingIssue(null);
    }
    return report;
  }

  async loginWithGoogleAndConnect(): Promise<{ ok: boolean; cancelled?: boolean; message: string }> {
    this.cancelInteractiveLogin();
    const handle = startAgyInteractiveLogin(this.settingsManager.get().agyPath);
    this.activeLoginHandle = handle;
    try {
      const res = await handle.promise;
      if (this.activeLoginHandle === handle) {
        this.activeLoginHandle = null;
      }
      if (res.ok) {
        this.store.setOnboardingIssue(null);
        await this.connect();
        void this.checkEnvironment();
      }
      return res;
    } catch (err: any) {
      if (this.activeLoginHandle === handle) {
        this.activeLoginHandle = null;
      }
      return { ok: false, message: err?.message || String(err) };
    }
  }

  cancelInteractiveLogin(): void {
    if (this.activeLoginHandle) {
      const h = this.activeLoginHandle;
      this.activeLoginHandle = null;
      h.cancel();
    }
  }

  async logoutAccount(): Promise<{ ok: boolean; message: string }> {
    this.cancelInteractiveLogin();
    this.disconnect();
    const res = await runAgyLogout(this.settingsManager.get().agyPath);
    if (res.ok) {
      this.store.setAccountEmail(null);
      this.store.setOnboardingIssue("auth_required");
    }
    return res;
  }

  async connect(options: { preserveSessionId?: string; preserveSessionTitle?: string } = {}): Promise<void> {
    if (this.connection && this.store.getState().connectionState === "connected") {
      return;
    }
    this.clearReconnectTimer();
    this.intentionalDisconnect = false;
    this.waitingForOnline = false;
    this.reconnectAttempt = 0;

    if (options.preserveSessionId) {
      this.sessionToRestoreOnReconnect = {
        sessionId: options.preserveSessionId,
        title: options.preserveSessionTitle,
      };
    } else if (!this.sessionToRestoreOnReconnect) {
      const cur = this.store.getState();
      if (cur.sessionId && cur.messages.length > 0) {
        this.sessionToRestoreOnReconnect = {
          sessionId: cur.sessionId,
          title: cur.sessionTitle,
        };
      }
    }

    if (this.connectingPromise) {
      return this.connectingPromise;
    }
    this.connectingPromise = this.doConnect().finally(() => {
      this.connectingPromise = null;
    });
    return this.connectingPromise;
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private isBrowserOffline(): boolean {
    return typeof navigator !== "undefined" && navigator.onLine === false;
  }

  private scheduleAutoReconnect(immediate = false, causeDetail?: string): void {
    if (this.disposed || this.intentionalDisconnect) return;
    if (this.connection && this.store.getState().connectionState === "connected") return;
    if (this.connectingPromise) return;

    this.clearReconnectTimer();

    if (this.isBrowserOffline()) {
      this.waitingForOnline = true;
      this.store.setConnectionState(
        "error",
        formatReconnectStatusNotice({
          attempt: Math.max(1, this.reconnectAttempt + 1),
          maxAttempts: RECONNECT_POLICY.maxAttempts,
          delayMs: 0,
          waitingForOnline: true,
        }),
      );
      return;
    }

    if (this.reconnectAttempt >= RECONNECT_POLICY.maxAttempts) {
      const suffix = causeDetail ? `（${causeDetail}）` : "";
      this.store.setConnectionState(
        "error",
        `自动重连 ${RECONNECT_POLICY.maxAttempts} 次均未成功，请检查网络或代理后点击「立即重连」${suffix}`,
      );
      return;
    }

    this.reconnectAttempt += 1;
    const attempt = this.reconnectAttempt;
    const delayMs = immediate ? 0 : computeBackoffDelayMs(RECONNECT_POLICY, attempt);

    if (delayMs > 0) {
      this.store.setConnectionState(
        "error",
        formatReconnectStatusNotice({
          attempt,
          maxAttempts: RECONNECT_POLICY.maxAttempts,
          delayMs,
        }),
      );
    }

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.attemptAutoReconnect();
    }, delayMs);
  }

  private async attemptAutoReconnect(): Promise<void> {
    if (this.disposed || this.intentionalDisconnect) return;
    if (this.connectingPromise) return;
    try {
      this.connectingPromise = this.doConnect().finally(() => {
        this.connectingPromise = null;
      });
      await this.connectingPromise;
      this.reconnectAttempt = 0;
      this.waitingForOnline = false;
    } catch (err: any) {
      const category = classifyAcpError(err, this.stderrBuffer);
      const rawMsg = err?.message || String(err);
      // Do not keep retrying fatal local configuration or authentication errors
      if (category === "auth" || /ENOENT/i.test(rawMsg)) {
        this.reconnectAttempt = 0;
        return;
      }
      this.scheduleAutoReconnect(false, rawMsg);
    }
  }

  private async waitForDelayOrAbort(sessionId: string, delayMs: number): Promise<boolean> {
    if (delayMs <= 0) return !this.cancelRequestedSessions.has(sessionId);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (proceed: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.activeRetryAborters.get(sessionId) === abort) {
          this.activeRetryAborters.delete(sessionId);
        }
        resolve(proceed);
      };
      const abort = () => done(false);
      this.activeRetryAborters.set(sessionId, abort);
      const timer = setTimeout(() => done(true), delayMs);
    });
  }

  private async waitForOnlineOrAbort(sessionId: string, timeoutMs: number): Promise<boolean> {
    if (!this.isBrowserOffline()) return !this.cancelRequestedSessions.has(sessionId);
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (proceed: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.onlineWaitResolvers.delete(onOnline);
        if (this.activeRetryAborters.get(sessionId) === abort) {
          this.activeRetryAborters.delete(sessionId);
        }
        resolve(proceed);
      };
      const onOnline = () => done(true);
      const abort = () => done(false);
      this.onlineWaitResolvers.add(onOnline);
      this.activeRetryAborters.set(sessionId, abort);
      const timer = setTimeout(() => done(!this.isBrowserOffline()), timeoutMs);
    });
  }

  private async doConnect(): Promise<void> {
    if (!isElectronDesktop()) {
      this.store.setConnectionState(
        "error",
        "当前非思源桌面端（Electron）环境，无法直接启动本机 agy acp 进程。",
      );
      return;
    }

    const restoreTarget = this.sessionToRestoreOnReconnect;
    this.teardownTransportOnly();
    this.intentionalDisconnect = false;
    await this.flushDeferredCleanups();
    this.store.setConnectionState("connecting", null);
    this.stderrBuffer = "";

    try {
      const settings = this.settingsManager.get();
      const { cp } = loadNodeModules();
      const agyBin = resolveAgyBinary(settings.agyPath);
      const safeCwd = resolveSafeWorkingDir(settings.workingDir);

      const proc = cp.spawn(agyBin, ["acp"], {
        cwd: safeCwd,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      this.proc = proc;

      proc.stderr.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        this.stderrBuffer = (this.stderrBuffer + text).slice(-4000);
      });

      proc.on("error", (err) => {
        if (this.proc === proc) {
          this.store.cancelAllPendingPermissions();
          this.store.cancelAllPendingElicitations();
          const issue = classifyOnboardingIssue(err, this.stderrBuffer);
          if (issue) this.store.setOnboardingIssue(issue);
          this.store.setConnectionState(
            "error",
            `启动 ${agyBin} 失败：${err.message}。请在插件设置中确认 agy 路径。`,
          );
        }
      });

      proc.on("exit", (code, signal) => {
        if (this.proc === proc) {
          this.proc = null;
          this.connection = null;
          this.store.cancelAllPendingPermissions();
          this.store.cancelAllPendingElicitations();
          const current = this.store.getState().connectionState;
          if (!this.intentionalDisconnect && !this.disposed && current !== "disconnected") {
            const active = this.store.getState();
            if (active.sessionId && active.messages.length > 0) {
              this.sessionToRestoreOnReconnect = {
                sessionId: active.sessionId,
                title: active.sessionTitle,
              };
            }
            const reason = this.stderrBuffer.trim().split("\n").slice(-3).join(" | ");
            const exitDetail = `agy acp 进程已退出 (code=${code ?? "null"}, signal=${signal ?? "null"})${reason ? `: ${reason}` : ""}`;
            // Only schedule automatic reconnect if we are not already mid-connect (doConnect handles its own catch)
            if (!this.connectingPromise) {
              this.scheduleAutoReconnect(false, exitDetail);
            } else {
              this.store.setConnectionState("error", exitDetail);
            }
          }
        }
      });

      const { output, input } = nodeStdioToWebStreams(proc);
      const stream = acp.ndJsonStream(output, input);

      const app = acp
        .client({ name: "siyuan-antigravity" })
        .onRequest("session/request_permission", async ({ params }) => {
          return this.handlePermissionRequest(params);
        })
        .onRequest("elicitation/create", async ({ params }) => {
          return this.handleElicitationRequest(params);
        })
        .onNotification("session/update", ({ params }) => {
          const rawSid = params.sessionId;
          const update = params.update as Record<string, any>;
          if (update?.sessionUpdate === "subagent_update") {
            const childId = String(
              update.sessionId ?? update.subagentSessionId ?? update.id ?? "",
            ).trim();
            if (childId && rawSid && childId !== rawSid) {
              this.childToParentSession.set(childId, rawSid);
            }
          }
          const sid = rawSid ? this.resolveParentSessionId(rawSid) : undefined;
          if (sid && this.cancelRequestedSessions.has(sid)) {
            return;
          }
          // Always route to the notification's own session bucket so background sessions
          // keep streaming uninterrupted while the user views another history session.
          this.store.applySessionUpdate(update, sid);
        });

      const connection = app.connect(stream);
      this.connection = connection;

      const initRes: any = await connection.agent.request("initialize", {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientCapabilities: {
          plan: {},
          subagents: {},
          elicitation: {
            form: {},
          },
        },
        clientInfo: {
          name: "siyuan-antigravity",
          version: "1.0.0",
        },
      });

      this.supportsSystemPromptAppend = Boolean(
        initRes?.agentCapabilities?._meta?.antigravity?.systemPrompt?.append,
      );
      this.supportsAdditionalDirectories = Boolean(
        initRes?.agentCapabilities?.sessionCapabilities?.additionalDirectories ||
          initRes?.agentCapabilities?.session_capabilities?.additionalDirectories,
      );

      const agentInfo = initRes?.agentInfo;
      this.store.setAgentInfo(
        agentInfo?.name || "Antigravity",
        agentInfo?.version || "",
      );

      if (restoreTarget?.sessionId) {
        this.sessionToRestoreOnReconnect = null;
        try {
          // Force a clean ACP session/load on the freshly spawned process
          this.store.removeCachedSession(restoreTarget.sessionId);
          await this.loadSession(restoreTarget.sessionId, restoreTarget.title);
        } catch {
          await this.createNewSession();
        }
      } else {
        await this.createNewSession();
      }

      this.reconnectAttempt = 0;
      this.waitingForOnline = false;
      this.store.setOnboardingIssue(null);
      this.store.setConnectionState("connected", null);
      void this.refreshSessions();
      void this.checkEnvironment().catch(() => {});
    } catch (err: any) {
      this.teardownTransportOnly();
      const issue = classifyOnboardingIssue(err, this.stderrBuffer);
      if (issue) {
        this.store.setOnboardingIssue(issue);
      }
      const msg = formatConnectionError(err, this.stderrBuffer);
      this.store.setConnectionState("error", msg);
      throw err;
    }
  }

  private teardownTransportOnly(): void {
    this.childToParentSession.clear();
    this.store.cancelAllPendingPermissions();
    this.store.cancelAllPendingElicitations();
    const conn = this.connection;
    this.connection = null;
    if (conn) {
      try {
        conn.close();
      } catch {
        // ignore
      }
    }
    const proc = this.proc;
    this.proc = null;
    if (proc) {
      try {
        proc.kill();
      } catch {
        // ignore
      }
    }
  }

  disconnect(): void {
    this.intentionalDisconnect = true;
    this.clearReconnectTimer();
    this.waitingForOnline = false;
    this.reconnectAttempt = 0;
    this.sessionToRestoreOnReconnect = null;
    for (const abort of this.activeRetryAborters.values()) abort();
    this.activeRetryAborters.clear();
    this.cancelRequestedSessions.clear();
    this.pendingSupersededSessions.clear();
    this.store.clearQueuedPrompts();
    this.teardownTransportOnly();
    this.store.setConnectionState("disconnected", null);
  }

  /**
   * Stops the active `agy acp` child process and waits until it actually exits so
   * Windows releases SQLite `.db` file handles before disk cleanup runs.
   */
  private async stopProcessAndWait(timeoutMs = 3000): Promise<void> {
    const proc = this.proc;
    this.disconnect();
    if (!proc || proc.exitCode !== null || proc.killed) {
      await new Promise((r) => setTimeout(r, 120));
      return;
    }
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        setTimeout(resolve, 120);
      };
      const timer = setTimeout(() => {
        try {
          proc.kill("SIGKILL");
        } catch {
          // ignore
        }
        done();
      }, timeoutMs);
      proc.once("exit", done);
      proc.once("close", done);
    });
  }

  private async runAgyConversationsClean(
    ids: string[],
  ): Promise<{ ok: boolean; locked: boolean; detail: string }> {
    if (!isElectronDesktop() || ids.length === 0) {
      return { ok: true, locked: false, detail: "" };
    }
    const { cp } = loadNodeModules();
    const agyBin = resolveAgyBinary(this.settingsManager.get().agyPath);
    return new Promise((resolve) => {
      cp.execFile(
        agyBin,
        ["conversations", "clean", "-y", ...ids],
        { windowsHide: true, timeout: 20_000, maxBuffer: 1024 * 1024 },
        (err, stdout, stderr) => {
          const combined = `${stdout || ""}\n${stderr || ""}`.trim();
          const locked =
            /being used by another process|EBUSY|EPERM|resource busy|database is locked/i.test(
              combined,
            );
          if (!err && !locked) {
            resolve({ ok: true, locked: false, detail: combined });
            return;
          }
          if (/0 conversation|no .*match|not found/i.test(combined) && !locked) {
            resolve({ ok: true, locked: false, detail: combined });
            return;
          }
          resolve({
            ok: false,
            locked,
            detail: (stderr || stdout || err?.message || "未知错误").trim(),
          });
        },
      );
    });
  }

  private async flushDeferredCleanups(): Promise<void> {
    if (this.deferredCleanupIds.size === 0 || !isElectronDesktop()) return;
    const ids = [...this.deferredCleanupIds];
    const res = await this.runAgyConversationsClean(ids);
    if (res.ok) {
      for (const id of ids) {
        this.deferredCleanupIds.delete(id);
      }
    }
  }

  async createNewSession(
    options: {
      resetMessages?: boolean;
      preserveTitle?: boolean;
      historySeed?: string | null;
      workspaceDirs?: string[];
      preservePolicy?: SessionPermissionPolicy;
    } = {},
  ): Promise<string> {
    if (!this.connection) {
      throw new Error("服务尚未连接");
    }
    const resetMessages = options.resetMessages ?? true;
    const prevState = this.store.getState();
    const settings = this.settingsManager.get();
    const rawWorkspaces =
      options.workspaceDirs !== undefined
        ? options.workspaceDirs
        : resetMessages
          ? settings.defaultWorkspaceDirs
          : prevState.workspaceDirs;
    const normalizedWorkspaces = normalizeWorkspaceDirs(rawWorkspaces);
    const validWorkspaces = isElectronDesktop()
      ? normalizedWorkspaces.filter((d) => isExistingDirectory(d))
      : normalizedWorkspaces;
    const effectiveCwd =
      validWorkspaces.length > 0 ? validWorkspaces[0] : resolveSafeWorkingDir();
    const extraDirs = validWorkspaces.slice(1);
    const customInst = settings.customInstructions.trim();

    const appendParts: string[] = [
      "当前会话运行在思源笔记（SiYuan Note）桌面端插件侧栏中，已接入 siyuan_workspace MCP 工具。" +
        "当用户要求整理、总结、撰写笔记或研究报告时，优先在对话中直接呈现或通过 siyuan_workspace 写入思源笔记（除非用户明确要求操作本地磁盘文件）；" +
        "若在 Plan 模式下生成了 implementation_plan.md 等成果物文档，前端插件会自动展示卡片并支持 /artifact 审阅与一键批准执行。",
    ];
    if (validWorkspaces.length > 0) {
      appendParts.push(
        `当前会话已挂载本地工作文件夹：${validWorkspaces.join("、")}。当用户要求阅读、检索或修改这些目录中的文件时，可直接操作这些工作文件夹，同时继续支持通过 siyuan_workspace 与思源笔记协同。`,
      );
    }
    if (customInst) {
      appendParts.push(
        `以下是用户在思源 Antigravity 插件设置中配置的个人长期偏好，请在本次对话中遵循：\n${customInst}`,
      );
    }
    if (options.historySeed) {
      appendParts.push(options.historySeed);
    }

    const sessionNewParams: Record<string, unknown> = {
      cwd: effectiveCwd,
      mcpServers: [],
    };
    if (this.supportsAdditionalDirectories && extraDirs.length > 0) {
      sessionNewParams.additionalDirectories = extraDirs;
    }
    if (this.supportsSystemPromptAppend && appendParts.length > 0) {
      sessionNewParams._meta = {
        antigravity: {
          systemPrompt: {
            append: appendParts.join("\n\n"),
          },
        },
      };
    }

    const res: any = await this.connection.agent.request("session/new", sessionNewParams);

    const configOptions = normalizeConfigOptions(res?.configOptions);
    const tier = res?._meta?.antigravity?.tier?.name || "";

    if (this.supportsSystemPromptAppend) {
      this.pendingHistorySeed = null;
      if (customInst) {
        this.lastInjectedCustomInstructions.set(res.sessionId, customInst);
      }
    } else if (resetMessages) {
      this.pendingHistorySeed = null;
    } else if (options.historySeed) {
      this.pendingHistorySeed = options.historySeed;
    }

    const initialPolicy =
      options.preservePolicy ??
      (resetMessages ? this.getSafeDefaultPermissionPolicy() : prevState.permissionPolicy);

    this.dirtyWorkspaceContextSessions.delete(res.sessionId);
    this.store.setSessionInitialized({
      sessionId: res.sessionId,
      configOptions,
      accountTier: tier,
      resetMessages,
      title: options.preserveTitle ? prevState.sessionTitle : "新对话",
      permissionPolicy: initialPolicy,
      workspaceDirs: validWorkspaces,
    });
    void Promise.resolve(this.workspacePersistence?.save(res.sessionId, validWorkspaces)).catch(
      () => {},
    );

    if (resetMessages) {
      await this.applyPreferredConfigOptions(res.sessionId, configOptions);
    } else {
      // Preserve the exact model / thinking level / mode of the rewound session
      await this.applyInheritedConfigOptions(res.sessionId, configOptions, prevState.configOptions);
    }
    return res.sessionId;
  }

  private async applyInheritedConfigOptions(
    sessionId: string,
    available: AcpConfigOption[],
    previous: AcpConfigOption[],
  ): Promise<void> {
    for (const configId of ["model", "thought_level", "mode"]) {
      const prevVal = previous.find((o) => o.id === configId)?.currentValue;
      if (!prevVal) continue;
      const opt = available.find((o) => o.id === configId);
      if (opt && opt.currentValue !== prevVal && opt.options.some((c) => c.value === prevVal)) {
        try {
          await this.setConfigOption(configId, prevVal, false, sessionId);
        } catch {
          // ignore if unavailable
        }
      }
    }
  }

  private async applyPreferredConfigOptions(
    sessionId: string,
    options: AcpConfigOption[],
  ): Promise<void> {
    const settings = this.settingsManager.get();
    const preferredMode =
      settings.preferredMode === "accept-edits" ? "default" : settings.preferredMode;
    const desired: Array<[string, string]> = [
      ["model", settings.preferredModel],
      ["thought_level", settings.preferredThoughtLevel],
      ["mode", preferredMode],
    ];
    for (const [configId, value] of desired) {
      if (!value) continue;
      const opt = options.find((o) => o.id === configId);
      if (opt && opt.currentValue !== value && opt.options.some((c) => c.value === value)) {
        try {
          await this.setConfigOption(configId, value, false, sessionId);
        } catch {
          // ignore if model/option changed across account updates
        }
      }
    }
  }

  async refreshSessions(): Promise<SessionSummary[]> {
    if (!this.connection) return [];
    try {
      const res: any = await this.connection.agent.request("session/list", {});
      const list: SessionSummary[] = Array.isArray(res?.sessions)
        ? res.sessions.map((s: any) => ({
            sessionId: String(s.sessionId || s.id || ""),
            title: s.title ? String(s.title) : undefined,
            updatedAt: s.updatedAt ? String(s.updatedAt) : undefined,
            cwd: s.cwd ? String(s.cwd) : undefined,
            additionalDirectories: Array.isArray(s.additionalDirectories)
              ? s.additionalDirectories.map((d: any) => String(d)).filter(Boolean)
              : undefined,
          }))
        : [];
      this.store.setSavedSessions(
        list.filter((s) => s.sessionId && !this.deferredCleanupIds.has(s.sessionId)),
      );
      return list;
    } catch {
      return [];
    }
  }

  async loadSession(sessionId: string, title?: string): Promise<void> {
    if (!this.connection) {
      throw new Error("服务尚未连接");
    }

    // If this session is ALREADY loaded or actively running in memory, switch instantly
    // without calling `session/load` and without interrupting any running background session.
    if (this.store.hasSession(sessionId)) {
      this.store.switchToSession(sessionId);
      return;
    }

    const savedSummary = this.store
      .getState()
      .savedSessions.find((s) => s.sessionId === sessionId);
    const persistedWorkspaces = normalizeWorkspaceDirs(this.workspacePersistence?.load(sessionId));
    const summaryWorkspaces = normalizeWorkspaceDirs([
      ...(savedSummary?.cwd && !this.isIsolatedTempPath(savedSummary.cwd) ? [savedSummary.cwd] : []),
      ...(savedSummary?.additionalDirectories || []),
    ]);
    const restoredWorkspaces =
      persistedWorkspaces.length > 0 ? persistedWorkspaces : summaryWorkspaces;
    const validRestored = isElectronDesktop()
      ? restoredWorkspaces.filter((d) => isExistingDirectory(d))
      : restoredWorkspaces;

    const loadCwdCandidate = savedSummary?.cwd || validRestored[0];
    const effectiveLoadCwd =
      loadCwdCandidate && (!isElectronDesktop() || isExistingDirectory(loadCwdCandidate))
        ? loadCwdCandidate
        : resolveSafeWorkingDir();
    const loadExtraDirs = validRestored.filter(
      (d) => normalizeFsPath(d).toLowerCase() !== normalizeFsPath(effectiveLoadCwd).toLowerCase(),
    );

    this.pendingHistorySeed = null;
    this.store.setSessionInitialized({
      sessionId,
      resetMessages: true,
      title: title || "加载中...",
      permissionPolicy: this.getSafeDefaultPermissionPolicy(),
      workspaceDirs: validRestored,
    });
    this.store.setSessionLoadingHistory(true, sessionId);

    const savedTimestamps = this.timestampPersistence?.load(sessionId);
    const savedPrefix = this.timestampPersistence?.loadPrefix(sessionId);
    try {
      const loadParams: Record<string, unknown> = {
        sessionId,
        cwd: effectiveLoadCwd,
        mcpServers: [],
      };
      if (this.supportsAdditionalDirectories && loadExtraDirs.length > 0) {
        loadParams.additionalDirectories = loadExtraDirs;
      }
      const res: any = await this.connection.agent.request("session/load", loadParams);
      this.store.finalizeLoadedSession(sessionId, savedTimestamps, savedPrefix);
      if (res?.configOptions) {
        this.store.setConfigOptions(normalizeConfigOptions(res.configOptions), sessionId);
      }
    } catch (err: any) {
      this.store.finalizeLoadedSession(sessionId, savedTimestamps, savedPrefix);
      this.store.addSystemNotice(`加载历史会话失败：${err?.message || String(err)}`, sessionId);
    }
  }

  /**
   * Permanently deletes one or more saved conversations on disk via `agy conversations clean -y <ids...>`.
   * On Windows, SQLite `.db` files opened by the running `agy acp` process remain locked even after
   * `session/close`. When a lock is detected and no other background turn is running, this method
   * cleanly restarts `agy acp` to release the file lock, deletes the conversations, and reconnects.
   */
  async deleteSessions(sessionIds: string[], options: { silent?: boolean } = {}): Promise<void> {
    const validIds = [...new Set(sessionIds.map((s) => s.trim()).filter(Boolean))];
    if (validIds.length === 0) return;

    const initialState = this.store.getState();
    const currentId = initialState.sessionId;
    const currentTitle = initialState.sessionTitle;
    const deletingCurrent = Boolean(!options.silent && currentId && validIds.includes(currentId));

    if (deletingCurrent && currentId) {
      if (this.store.isSessionRunning(currentId)) {
        await this.cancelTurn(currentId);
      }
      if (this.connection && this.store.getState().connectionState === "connected") {
        await this.createNewSession();
      }
    }

    // Best-effort `session/close` before disk cleanup
    if (this.connection) {
      for (const id of validIds) {
        try {
          await this.connection.agent.request("session/close", { sessionId: id });
        } catch {
          // ignore if session wasn't open or backend doesn't require close
        }
      }
    }

    for (const id of validIds) {
      if (id !== this.store.getState().sessionId) {
        this.store.removeCachedSession(id);
      }
    }

    if (isElectronDesktop()) {
      const firstTry = await this.runAgyConversationsClean(validIds);
      if (!firstTry.ok) {
        if (firstTry.locked) {
          if (options.silent) {
            for (const id of validIds) {
              this.deferredCleanupIds.add(id);
            }
          } else {
            const runningOthers = this.store
              .getState()
              .runningSessionIds.filter((id) => !validIds.includes(id));
            if (runningOthers.length > 0) {
              throw new Error(
                "该会话文件正被当前后台运行中的对话占用，请等待其他后台任务完成后再删除。",
              );
            }

            // Release Windows SQLite file handles by cycling the local `agy acp` child process
            const preserveSessionId =
              !deletingCurrent && currentId && !validIds.includes(currentId) ? currentId : null;
            await this.stopProcessAndWait();

            const allToDelete = [...new Set([...validIds, ...this.deferredCleanupIds])];
            const retryRes = await this.runAgyConversationsClean(allToDelete);
            if (retryRes.ok) {
              for (const id of allToDelete) {
                this.deferredCleanupIds.delete(id);
              }
            }

            await this.connect();
            if (preserveSessionId) {
              await this.loadSession(preserveSessionId, currentTitle);
            }

            if (!retryRes.ok) {
              throw new Error(`删除历史会话失败：${retryRes.detail}`);
            }
          }
        } else if (!options.silent) {
          throw new Error(`删除历史会话失败：${firstTry.detail}`);
        }
      }
    }

    const removedSet = new Set(validIds);
    this.store.setSavedSessions(
      this.store.getState().savedSessions.filter((s) => !removedSet.has(s.sessionId)),
    );
    await this.refreshSessions();
  }

  async setConfigOption(
    configId: string,
    value: string,
    persist = true,
    explicitSessionId?: string,
  ): Promise<void> {
    const sessionId = explicitSessionId || this.store.getState().sessionId;
    if (!this.connection || !sessionId) return;

    const prevValue = this.store
      .getSessionConfigOptions(sessionId)
      .find((o) => o.id === configId)?.currentValue;
    // Optimistically reflect selection in that exact session's bucket only
    if (prevValue !== value) {
      this.store.updateConfigOptionValue(configId, value, sessionId);
    }

    try {
      const res: any = await this.connection.agent.request("session/set_config_option", {
        sessionId,
        configId,
        value,
      });

      if (Array.isArray(res?.configOptions)) {
        this.store.setConfigOptions(normalizeConfigOptions(res.configOptions), sessionId);
      } else {
        this.store.updateConfigOptionValue(configId, value, sessionId);
      }

      if (persist) {
        if (configId === "model") {
          await this.settingsManager.update({ preferredModel: value });
        } else if (configId === "thought_level") {
          await this.settingsManager.update({ preferredThoughtLevel: value });
        } else if (configId === "mode") {
          await this.settingsManager.update({ preferredMode: value });
        }
      }
    } catch (err) {
      if (prevValue !== undefined && prevValue !== value) {
        this.store.updateConfigOptionValue(configId, prevValue, sessionId);
      }
      throw err;
    }
  }

  private resolveParentSessionId(sessionId: string): string {
    let cur = sessionId;
    const seen = new Set<string>();
    while (this.childToParentSession.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = this.childToParentSession.get(cur)!;
    }
    return cur;
  }

  async sendPrompt(params: {
    displayUserText: string;
    fullPromptText: string;
    attachedChips?: AttachedChipSummary[];
    attachedFiles?: AttachedFileSummary[];
    targetHint?: string;
    images?: AttachedImagePayload[];
    sessionId?: string;
  }): Promise<void> {
    if (!this.connection || this.store.getState().connectionState !== "connected") {
      await this.connect();
    }
    const sessionId = params.sessionId || this.store.getState().sessionId;
    if (!this.connection || !sessionId) {
      throw new Error("未建立有效会话，请重试连接。");
    }

    const imageSummaries: AttachedImageSummary[] | undefined =
      params.images && params.images.length > 0
        ? params.images.map((i) => ({ name: i.name, dataUrl: i.dataUrl }))
        : undefined;

    this.store.beginUserTurn(
      params.displayUserText,
      params.attachedChips,
      params.targetHint,
      imageSummaries,
      params.fullPromptText,
      params.images,
      sessionId,
      params.attachedFiles,
    );
    this.persistSessionTimestamps(sessionId);

    const promptBlocks: acp.ContentBlock[] = [];
    if (params.images && params.images.length > 0) {
      for (const img of params.images) {
        promptBlocks.push({
          type: "image",
          data: img.base64Data,
          mimeType: img.mimeType,
        });
      }
    }

    const customInst = this.settingsManager.get().customInstructions.trim();
    const promptSegments: string[] = [];
    // Only inject custom instructions into user prompt if server lacks native systemPrompt.append
    // OR if the user edited custom instructions mid-session after session/new.
    if (customInst && this.lastInjectedCustomInstructions.get(sessionId) !== customInst) {
      promptSegments.push(
        `<user_custom_instructions>\n` +
          `以下是用户在思源 Antigravity 插件设置中配置的个人长期偏好，请在本次及后续回答中遵循：\n` +
          `${customInst}\n` +
          `</user_custom_instructions>`,
      );
      this.lastInjectedCustomInstructions.set(sessionId, customInst);
    }
    if (this.dirtyWorkspaceContextSessions.has(sessionId)) {
      this.dirtyWorkspaceContextSessions.delete(sessionId);
      const activeWorkspaces = this.store.getSessionWorkspaceDirs(sessionId);
      if (activeWorkspaces.length > 0) {
        promptSegments.push(
          `<session_workspace_folders>\n` +
            `用户已更新当前会话的工作文件夹为：${activeWorkspaces.join("、")}。后续如涉及本地文件读写，请以这些目录为准。\n` +
            `</session_workspace_folders>`,
        );
      } else {
        promptSegments.push(
          `<session_workspace_folders>\n` +
            `用户已取消挂载本地工作文件夹，当前会话恢复为仅思源笔记模式。\n` +
            `</session_workspace_folders>`,
        );
      }
    }
    if (this.pendingHistorySeed) {
      promptSegments.push(this.pendingHistorySeed);
      this.pendingHistorySeed = null;
    }
    if (params.fullPromptText) {
      promptSegments.push(params.fullPromptText);
    }
    const effectivePromptText = promptSegments.join("\n\n");

    if (effectivePromptText) {
      promptBlocks.push({
        type: "text",
        text: effectivePromptText,
      });
    }

    this.cancelRequestedSessions.delete(sessionId);
    const turnStartedAt = Date.now();
    let retryAttempt = 0;

    try {
      let res: any;
      while (true) {
        if (retryAttempt > 0) {
          if (!this.connection || this.store.getState().connectionState !== "connected") {
            const curTitle = this.store.getState().sessionTitle;
            await this.connect({ preserveSessionId: sessionId, preserveSessionTitle: curTitle });
          }
          if (!this.connection) {
            throw new Error("连接已中断，无法继续重试。");
          }
          this.store.resetActiveAssistantForRetry(sessionId);
        }

        try {
          res = await this.connection.agent.request("session/prompt", {
            sessionId,
            prompt: promptBlocks,
          });
          break;
        } catch (attemptErr: any) {
          if (this.cancelRequestedSessions.has(sessionId)) {
            throw attemptErr;
          }
          const category = classifyAcpError(attemptErr, this.stderrBuffer);
          const activeAssistant = this.store.getActiveAssistantMessage(sessionId);
          const canRetry =
            isRetryableErrorCategory(category) &&
            retryAttempt < TURN_RETRY_POLICY.maxAttempts &&
            canSafelyAutoRetryTurn(activeAssistant);

          if (!canRetry) {
            throw attemptErr;
          }

          retryAttempt += 1;
          this.store.cancelAllPendingPermissions(sessionId);
          this.store.cancelAllPendingElicitations(sessionId);

          if (this.isBrowserOffline()) {
            this.store.setFocusStatus(
              formatRetryCountdownNotice({
                category,
                attempt: retryAttempt,
                maxAttempts: TURN_RETRY_POLICY.maxAttempts,
                delayMs: 0,
                waitingForOnline: true,
              }),
              sessionId,
            );
            const resumedOnline = await this.waitForOnlineOrAbort(
              sessionId,
              TURN_RETRY_POLICY.offlineWaitTimeoutMs,
            );
            if (!resumedOnline || this.cancelRequestedSessions.has(sessionId)) {
              throw attemptErr;
            }
          }

          const delayMs = computeBackoffDelayMs(TURN_RETRY_POLICY, retryAttempt);
          this.store.setFocusStatus(
            formatRetryCountdownNotice({
              category,
              attempt: retryAttempt,
              maxAttempts: TURN_RETRY_POLICY.maxAttempts,
              delayMs,
            }),
            sessionId,
          );
          const proceed = await this.waitForDelayOrAbort(sessionId, delayMs);
          if (!proceed || this.cancelRequestedSessions.has(sessionId)) {
            throw attemptErr;
          }
          this.store.setFocusStatus(
            `正在进行第 ${retryAttempt}/${TURN_RETRY_POLICY.maxAttempts} 次自动重试…`,
            sessionId,
          );
        }
      }

      const stopReason = String(res?.stopReason || "end_turn");
      const wasCancelled =
        stopReason === "cancelled" || this.cancelRequestedSessions.has(sessionId);
      this.cancelRequestedSessions.delete(sessionId);
      const durationMs = Math.max(0, Date.now() - turnStartedAt);

      if (wasCancelled) {
        this.store.finishActiveTurn("cancelled", undefined, sessionId);
      } else {
        this.store.finishActiveTurn("completed", undefined, sessionId);
        this.onNotificationEvent?.({
          kind: "completed",
          sessionId,
          durationMs,
          detail: this.store.getLatestAssistantPreview(sessionId),
        });
      }
      this.persistSessionTimestamps(sessionId);

      // Only migrate & clean up the superseded pre-rewind session when the new turn COMPLETED
      // cleanly — NEVER delete the original session if the rewound turn was cancelled!
      const supersededId = this.pendingSupersededSessions.get(sessionId);
      if (!wasCancelled && supersededId && supersededId !== sessionId) {
        this.pendingSupersededSessions.delete(sessionId);
        void Promise.resolve(this.onSessionReplaced?.(supersededId, sessionId))
          .catch(() => {})
          .finally(() => {
            void this.deleteSessions([supersededId], { silent: true }).catch(() => {});
          });
      } else {
        void this.refreshSessions();
      }

      // Auto-drain next queued follow-up prompt for THIS session if turn completed normally
      if (!wasCancelled) {
        const nextQueued = this.store.shiftQueuedPrompt(sessionId);
        if (nextQueued) {
          await this.sendPrompt({
            displayUserText: nextQueued.displayUserText,
            fullPromptText: nextQueued.fullPromptText,
            attachedChips: nextQueued.attachedChips,
            attachedFiles: nextQueued.attachedFiles,
            targetHint: nextQueued.targetHint,
            images: nextQueued.images,
            sessionId,
          });
        }
      }
    } catch (err: any) {
      const wasCancelled = this.cancelRequestedSessions.has(sessionId);
      this.cancelRequestedSessions.delete(sessionId);
      this.store.cancelAllPendingPermissions(sessionId);
      this.store.cancelAllPendingElicitations(sessionId);
      if (wasCancelled) {
        this.store.finishActiveTurn("cancelled", undefined, sessionId);
      } else {
        const errMsg = formatConnectionError(err, this.stderrBuffer, retryAttempt);
        this.store.finishActiveTurn("error", errMsg, sessionId);
        this.onNotificationEvent?.({
          kind: "error",
          sessionId,
          durationMs: Math.max(0, Date.now() - turnStartedAt),
          detail: errMsg,
        });
      }
      this.persistSessionTimestamps(sessionId);
    }
  }

  /**
   * Queues a follow-up message while the agent is currently running, so pressing Enter
   * during a long task smoothly schedules the follow-up instead of cancelling the active turn.
   */
  queueFollowUpPrompt(params: {
    displayUserText: string;
    fullPromptText: string;
    attachedChips?: AttachedChipSummary[];
    attachedFiles?: AttachedFileSummary[];
    targetHint?: string;
    images?: AttachedImagePayload[];
  }): string {
    return this.store.enqueueQueuedPrompt(params);
  }

  /**
   * Rewinds the conversation right before `userMessageId`, discarding that turn and any later turns.
   * Passes the kept history prefix cleanly via native `_meta.antigravity.systemPrompt.append`
   * (never polluting user messages!) and schedules cleanup of the superseded session once resent.
   */
  async rewindToUserMessage(userMessageId: string): Promise<ChatMessage | null> {
    const prevSessionId = this.store.getState().sessionId;
    if (prevSessionId && this.store.isSessionRunning(prevSessionId)) {
      await this.cancelTurn(prevSessionId);
    }
    const { target, keptMessages } = this.store.truncateBeforeMessage(userMessageId);
    if (!target || target.role !== "user") {
      return null;
    }

    const historySeed = buildHistorySeedFromMessages(keptMessages);
    if (this.connection && this.store.getState().connectionState === "connected") {
      const rootOldId = prevSessionId
        ? this.pendingSupersededSessions.get(prevSessionId) || prevSessionId
        : null;
      const newSessionId = await this.createNewSession({
        resetMessages: false,
        preserveTitle: keptMessages.length > 0,
        historySeed,
      });
      if (rootOldId && rootOldId !== newSessionId) {
        this.pendingSupersededSessions.set(newSessionId, rootOldId);
      }
      // Persist kept pre-rewind messages keyed by newSessionId so reloading SiYuan
      // NEVER loses turns that ACP only received through systemPrompt.append!
      if (this.timestampPersistence && keptMessages.length > 0) {
        const serializablePrefix: PersistedPrefixMessage[] = keptMessages
          .filter((m): m is ChatMessage & { role: "user" | "assistant" } =>
            (m.role === "user" || m.role === "assistant") && Boolean(m.text.trim()),
          )
          .map((m) => ({
            role: m.role,
            text: m.text,
            createdAt: m.createdAt || 0,
            completedAt: m.completedAt,
            attachedChips: m.attachedChips,
            attachedFiles: m.attachedFiles,
            targetHint: m.targetHint,
          }));
        if (serializablePrefix.length > 0) {
          void Promise.resolve(
            this.timestampPersistence.savePrefix(newSessionId, serializablePrefix),
          ).catch(() => {});
        }
      }
      if (prevSessionId && prevSessionId !== newSessionId) {
        this.pendingSupersededSessions.delete(prevSessionId);
        this.store.removeCachedSession(prevSessionId);
      }
    } else {
      this.pendingHistorySeed = historySeed;
    }
    return target;
  }

  /**
   * Regenerates an assistant reply by rewinding to its paired user message and resending it immediately.
   */
  async regenerateAssistantMessage(assistantMessageId: string): Promise<void> {
    const { userMessage } = this.store.findPairedUserMessage(assistantMessageId);
    if (!userMessage) {
      throw new Error("未找到该回答对应的提问");
    }
    const rewound = await this.rewindToUserMessage(userMessage.id);
    if (!rewound) return;

    await this.sendPrompt({
      displayUserText: rewound.text,
      fullPromptText: rewound.fullPromptText || rewound.text,
      attachedChips: rewound.attachedChips,
      attachedFiles: rewound.attachedFiles,
      targetHint: rewound.targetHint,
      images: rewound.attachedImagePayloads,
    });
  }

  async cancelTurn(targetSessionId?: string): Promise<void> {
    const sessionId = targetSessionId || this.store.getState().sessionId;
    if (sessionId) {
      this.cancelRequestedSessions.add(sessionId);
      const abortRetry = this.activeRetryAborters.get(sessionId);
      if (abortRetry) {
        this.activeRetryAborters.delete(sessionId);
        abortRetry();
      }
      this.store.cancelAllPendingPermissions(sessionId);
      this.store.cancelAllPendingElicitations(sessionId);
      this.store.finishActiveTurn("cancelled", undefined, sessionId);
    } else {
      this.store.finishActiveTurn("cancelled");
    }
    if (!this.connection || !sessionId) return;
    try {
      await this.connection.agent.notify("session/cancel", { sessionId });
    } catch {
      // ignore
    }
  }

  private async handleElicitationRequest(
    params: acp.CreateElicitationRequest,
  ): Promise<acp.CreateElicitationResponse> {
    const raw = params as any;
    const message = String(raw?.message || "Antigravity 需要你的确认或选择");
    const parsed = parseElicitationSchema(raw?.requestedSchema);
    const rawSid =
      typeof raw?.sessionId === "string" && raw.sessionId
        ? raw.sessionId
        : this.store.getState().sessionId || undefined;
    const sessionId = rawSid ? this.resolveParentSessionId(rawSid) : undefined;

    this.onNotificationEvent?.({
      kind: "elicitation",
      sessionId,
      headline: parsed.title,
      detail: message,
    });

    const response = await new Promise<ElicitationResponsePayload>((resolve) => {
      this.store.enqueueElicitation({
        sessionId,
        message,
        title: parsed.title,
        fields: parsed.fields,
        resolve,
      });
    });

    if (response.action === "accept") {
      return {
        action: "accept",
        content: response.content ?? {},
      } as acp.CreateElicitationResponse;
    }
    return {
      action: response.action,
    } as acp.CreateElicitationResponse;
  }

  approveSiYuanWritesForSession(permId: string, allowOptionId: string): void {
    const activeSid = this.store.getState().sessionId || undefined;
    this.store.setSessionAllowSiYuanWrites(true, activeSid);
    this.store.resolvePermission(permId, allowOptionId);
    const remaining = this.store
      .getState()
      .pendingPermissions.filter((p) => p.isSiYuanMcp && p.allowOptionId);
    for (const p of remaining) {
      this.store.resolvePermission(p.id, p.allowOptionId!);
    }
  }

  private async handlePermissionRequest(
    params: acp.RequestPermissionRequest,
  ): Promise<acp.RequestPermissionResponse> {
    const options = Array.isArray(params.options)
      ? params.options.map((o) => ({
          optionId: o.optionId,
          name: o.name,
          kind: o.kind,
        }))
      : [];

    const toolCall = (params as any).toolCall;
    const allowOption =
      options.find((o) => o.kind === "allow_once" || o.kind === "allow_always") || options[0];

    const isSiYuan = isSiYuanMcpCall(toolCall);

    const routedSessionId = params.sessionId
      ? this.resolveParentSessionId(params.sessionId)
      : params.sessionId;
    const sessionPolicy = this.store.getSessionPermissionPolicy(routedSessionId);
    const sessionWorkspaces = this.store.getSessionWorkspaceDirs(routedSessionId);

    // Evaluate this session's isolated permission policy + per-session SiYuan write grant + mounted workspaces
    if (
      allowOption &&
      shouldAutoApproveToolCall(
        sessionPolicy,
        toolCall,
        this.store.getSessionAllowSiYuanWrites(routedSessionId),
        sessionWorkspaces,
        { resolveRealPath: resolveRealPathSafe },
      )
    ) {
      return {
        outcome: {
          outcome: "selected",
          optionId: allowOption.optionId,
        },
      };
    }

    const { headline, summary, badge, detail } = describePermissionToolCall(toolCall);

    this.onNotificationEvent?.({
      kind: "permission",
      sessionId: routedSessionId,
      headline,
      detail: summary,
    });

    const chosenOptionId = await new Promise<string | null>((resolve) => {
      this.store.enqueuePermission({
        sessionId: routedSessionId,
        headline,
        summary,
        badge,
        detail,
        isSiYuanMcp: isSiYuan,
        allowOptionId: allowOption?.optionId,
        options,
        resolve,
      });
    });

    if (!chosenOptionId) {
      return { outcome: { outcome: "cancelled" } };
    }
    return {
      outcome: {
        outcome: "selected",
        optionId: chosenOptionId,
      },
    };
  }

  dispose(): void {
    this.disposed = true;
    this.cancelInteractiveLogin();
    if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("online", this.handleBrowserOnline);
      window.removeEventListener("offline", this.handleBrowserOffline);
    }
    const waiters = [...this.onlineWaitResolvers];
    this.onlineWaitResolvers.clear();
    for (const wake of waiters) wake();
    const pending = [...this.deferredCleanupIds];
    this.deferredCleanupIds.clear();
    this.disconnect();
    if (pending.length > 0 && isElectronDesktop()) {
      setTimeout(() => {
        void this.runAgyConversationsClean(pending);
      }, 300);
    }
  }
}

function normalizeConfigOptions(raw: any): AcpConfigOption[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item: any) => ({
    id: String(item.id || ""),
    name: String(item.name || item.id || ""),
    category: item.category ? String(item.category) : undefined,
    type: String(item.type || "select"),
    currentValue: String(item.currentValue || ""),
    options: Array.isArray(item.options)
      ? item.options.map((o: any) => ({
          value: String(o.value ?? ""),
          name: String(o.name ?? o.value ?? ""),
          description: o.description ? String(o.description) : undefined,
        }))
      : [],
  }));
}

function buildHistorySeedFromMessages(messages: ChatMessage[]): string | null {
  const turns = messages.filter((m) => (m.role === "user" || m.role === "assistant") && m.text.trim());
  if (turns.length === 0) return null;

  const MAX_TOTAL = 24_000;
  const parts: string[] = [];
  let totalLen = 0;

  for (const m of turns) {
    const roleLabel = m.role === "user" ? "User" : "Assistant";
    const content = m.text.length > 4000 ? `${m.text.slice(0, 4000)}...[已截断]` : m.text;
    const entry = `[${roleLabel}]\n${content}`;
    if (totalLen + entry.length > MAX_TOTAL) break;
    parts.push(entry);
    totalLen += entry.length;
  }

  if (parts.length === 0) return null;
  return (
    `<previous_conversation_history>\n` +
    `以下是回退之前已经保留的历史对话，请在此上下文基础上继续回答用户最新的提问：\n\n` +
    `${parts.join("\n\n")}\n` +
    `</previous_conversation_history>`
  );
}

function formatConnectionError(err: any, stderrTail: string, retriedAttempts = 0): string {
  const code = err?.code;
  const rawMsg = err?.message || String(err);
  if (code === -32000 || /authentication required/i.test(rawMsg)) {
    return "尚未登录 Google Antigravity 账号：请先在终端运行 `agy` 完成 Google 登录，然后点击「重新连接」。";
  }
  if (/ENOENT/i.test(rawMsg)) {
    return "未找到 agy 可执行文件，请在插件设置中填写正确的 agy.exe 路径（通常在 ~/.gemini/bin/agy.exe）。";
  }
  const category = classifyAcpError(err, stderrTail);
  const retryTag = retriedAttempts > 0 ? `（已自动重试 ${retriedAttempts} 次仍失败）` : "";
  const extra = stderrTail.trim() ? `\n${stderrTail.trim().split("\n").slice(-2).join("\n")}` : "";
  if (category === "transient_network") {
    return `网络连接异常${retryTag}：${rawMsg}${extra}`;
  }
  if (category === "transient_upstream") {
    return `服务端暂时繁忙或限流${retryTag}：${rawMsg}${extra}`;
  }
  return `${rawMsg}${extra}`;
}
