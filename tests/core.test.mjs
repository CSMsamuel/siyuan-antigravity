import test from "node:test";
import assert from "node:assert/strict";
import {
  SessionStore,
  parseElicitationSchema,
  sanitizeReplayedUserText,
} from "../src/acp/SessionStore.ts";
import {
  detectTurnArtifactHints,
  formatArtifactReviewPrompt,
  formatArtifactTitle,
  isPlanAllCompleted,
  stageArtifactFeedbackDraft,
} from "../src/acp/artifactService.ts";
import {
  addCustomQuickPrompt,
  deleteCustomQuickPrompt,
  mergeQuickPrompts,
  normalizeCustomQuickPrompts,
  QUICK_PROMPTS,
  updateCustomQuickPrompt,
} from "../src/ui/quickPrompts.ts";
import {
  classifyOnboardingIssue,
  parseAgyLoginStatus,
  parseAgyPluginListJson,
} from "../src/acp/authService.ts";
import {
  canSafelyAutoRetryTurn,
  classifyAcpError,
  computeBackoffDelayMs,
  formatReconnectStatusNotice,
  formatRetryCountdownNotice,
  isRetryableErrorCategory,
  RECONNECT_POLICY,
  TURN_RETRY_POLICY,
} from "../src/acp/networkResilience.ts";
import {
  formatWorkspaceFolderName,
  isPathWithinAnyWorkspace,
  isPathWithinWorkspace,
  isReadOnlySiYuanMcpCall,
  isSiYuanMcpCall,
  isWorkspaceFilesystemToolCall,
  isWorkspaceReadOnlyToolCall,
  describePermissionToolCall,
  localizePermissionOptionLabel,
  normalizeWorkspaceDirs,
  shouldAutoApproveToolCall,
} from "../src/acp/permissionPolicy.ts";
import {
  getPermissionPolicyDisplay,
  normalizeCustomInstructions,
  normalizeDesktopNotificationMode,
  normalizePermissionPolicy,
  normalizeSendShortcut,
  normalizeWideMaxWidth,
  resolveWideMaxWidthCss,
} from "../src/settings/preferences.ts";
import {
  formatDesktopNotificationContent,
  shouldDispatchDesktopNotification,
} from "../src/ui/desktopNotifier.ts";
import {
  buildDocHierarchy,
  normalizeParentHpath,
  planDocCreation,
  resolveUniqueTitle,
  validateDocTitle,
} from "../src/siyuan/docPath.ts";
import { extractSiYuanDroppedBlockIds } from "../src/siyuan/dragDropParser.ts";
import {
  buildComposerControlState,
  localizeComposerConfigOptions,
} from "../src/ui/composerConfig.ts";
import { formatConversationAsMarkdown } from "../src/ui/conversationExport.ts";
import { ContextManager } from "../src/context/ContextManager.ts";
import {
  buildAttachedFilesPromptBlock,
  classifyFileCategory,
  formatFileSize,
  isImageAttachment,
} from "../src/context/fileAttachments.ts";
import {
  extractGeneratedLocalImagePaths,
  normalizeLocalImagePath,
  resolveDiagramKind,
  sanitizeSvgMarkup,
} from "../src/ui/richMediaLoader.ts";
import {
  extractSiYuanBlockIds,
  normalizeSiYuanLinks,
  protectMathExpressions,
  renderMarkdownSafe,
  renderMarkdownWithMeta,
} from "../src/ui/markdownRenderer.ts";
import {
  formatContextUsage,
  parseAgyUsageJson,
} from "../src/acp/quotaFormat.ts";
import {
  DEFAULT_TYPOGRAPHY_SETTINGS,
  normalizeFontSizeInput,
  resolveTypographyVars,
} from "../src/settings/typography.ts";
import {
  DEFAULT_PROCESS_DISPLAY_MODE,
  normalizeProcessDisplayMode,
  shouldDefaultOpenThought,
  shouldDefaultOpenToolGroup,
  summarizeProcessBundle,
} from "../src/settings/processDisplay.ts";
import { SessionMetadataCore } from "../src/settings/SessionMetadataStore.ts";
import { formatToolStep } from "../src/ui/toolStepFormatter.ts";

test("SessionStore reduces streaming thought, tool_call, tool_call_update, usage, and message chunks", () => {
  const store = new SessionStore();
  store.setConnectionState("connected");
  store.setSessionInitialized({
    sessionId: "sess-1",
    accountTier: "Google AI Pro",
    resetMessages: true,
  });

  store.beginUserTurn("总结这个块");
  assert.equal(store.getState().isRunning, true);
  assert.equal(store.getState().messages.length, 2);

  store.applySessionUpdate({
    sessionUpdate: "agent_thought_chunk",
    content: { type: "text", text: "先读取笔记本信息。" },
  });
  store.applySessionUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "tc-1",
    title: "MCP Tool notebook",
    name: "call_mcp_tool",
    status: "in_progress",
    rawInput: { ServerName: "siyuan_workspace", ToolName: "notebook", Arguments: { action: "list" } },
  });
  store.applySessionUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "tc-1",
    status: "completed",
    rawOutput: "Notebooks (9)",
  });
  store.applySessionUpdate({
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "共有 9 个笔记本。" },
  });
  store.applySessionUpdate({
    sessionUpdate: "usage_update",
    used: 12000,
    size: 1000000,
  });
  store.applySessionUpdate({
    sessionUpdate: "session_info_update",
    title: "思源笔记本统计",
  });
  store.finishActiveTurn("completed");

  const st = store.getState();
  assert.equal(st.isRunning, false);
  assert.equal(st.sessionTitle, "思源笔记本统计");
  assert.deepEqual(st.usage, { used: 12000, size: 1000000 });
  const assistant = st.messages[1];
  assert.equal(assistant.thoughtText, "先读取笔记本信息。");
  assert.equal(assistant.text, "共有 9 个笔记本。");
  assert.equal(assistant.toolCalls.length, 1);
  assert.equal(assistant.toolCalls[0].status, "completed");
  assert.equal(assistant.toolCalls[0].rawOutput, "Notebooks (9)");
});

test("SessionStore enqueues and resolves permission requests cleanly", async () => {
  const store = new SessionStore();
  let resolvedOption = "";
  const permId = store.enqueuePermission({
    sessionId: "sess-1",
    headline: "MCP: siyuan_workspace → document.create",
    detail: "{}",
    options: [
      { optionId: "allow", name: "Allow", kind: "allow_once" },
      { optionId: "deny", name: "Deny", kind: "reject_once" },
    ],
    resolve: (opt) => {
      resolvedOption = String(opt);
    },
  });

  assert.equal(store.getState().pendingPermissions.length, 1);
  store.resolvePermission(permId, "allow");
  assert.equal(store.getState().pendingPermissions.length, 0);
  assert.equal(resolvedOption, "allow");
});

test("permissionPolicy auto-approves read-only SiYuan MCP calls and blocks writes/shell", () => {
  assert.equal(
    isReadOnlySiYuanMcpCall({
      name: "call_mcp_tool",
      rawInput: {
        ServerName: "siyuan_workspace",
        ToolName: "block",
        Arguments: { action: "get_kramdown", id: "20261220180000-abcdefg" },
      },
    }),
    true,
  );

  assert.equal(
    isReadOnlySiYuanMcpCall({
      name: "call_mcp_tool",
      rawInput: {
        ServerName: "siyuan_workspace",
        ToolName: "sql",
        Arguments: { stmt: "SELECT * FROM blocks LIMIT 5" },
      },
    }),
    true,
  );

  // Must NOT auto-approve write/delete/non-SELECT SQL/shell
  assert.equal(
    isReadOnlySiYuanMcpCall({
      name: "call_mcp_tool",
      rawInput: {
        ServerName: "siyuan_workspace",
        ToolName: "document",
        Arguments: { action: "create", path: "/test" },
      },
    }),
    false,
  );

  assert.equal(
    isReadOnlySiYuanMcpCall({
      name: "call_mcp_tool",
      rawInput: {
        ServerName: "siyuan_workspace",
        ToolName: "sql",
        Arguments: { stmt: "SELECT 1; DELETE FROM blocks" },
      },
    }),
    false,
  );

  assert.equal(
    isReadOnlySiYuanMcpCall({
      name: "run_command",
      rawInput: { CommandLine: "rm -rf /" },
    }),
    false,
  );

  const desc = describePermissionToolCall({
    name: "call_mcp_tool",
    rawInput: {
      ServerName: "siyuan_workspace",
      ToolName: "document",
      Arguments: { action: "create", title: "新文档" },
    },
  });
  assert.equal(desc.headline, "创建思源文档");
  assert.equal(desc.badge, "document.create");
  assert.equal(desc.summary, "标题：新文档");

  // Localized permission button labels
  const twoOpts = [
    { optionId: "a", name: "Allow", kind: "allow_once" },
    { optionId: "r", name: "Reject", kind: "reject_once" },
  ];
  assert.equal(localizePermissionOptionLabel(twoOpts[0], twoOpts), "允许");
  assert.equal(localizePermissionOptionLabel(twoOpts[1], twoOpts), "拒绝");
  const multiOpts = [
    { optionId: "a1", name: "Allow once", kind: "allow_once" },
    { optionId: "a2", name: "Allow always", kind: "allow_always" },
    { optionId: "r1", name: "Reject", kind: "reject_once" },
  ];
  assert.equal(localizePermissionOptionLabel(multiOpts[0], multiOpts), "允许一次");
  assert.equal(localizePermissionOptionLabel(multiOpts[1], multiOpts), "始终允许");
  assert.equal(localizePermissionOptionLabel(multiOpts[2], multiOpts), "拒绝");
});

test("ContextManager deduplicates blocks and builds structured prompt with target directory", () => {
  const cm = new ContextManager();
  cm.addBlock({
    blockId: "20261220180000-abc1234",
    kind: "block",
    title: "测试文档",
    snippet: "核心公式推导",
    kramdown: "## 核心公式推导\n$E=mc^2$",
    notebookId: "nb-1",
    notebookName: "知识笔记",
    hpath: "/物理/相对论",
    includeChildren: false,
  });
  // Upgrading same blockId with includeChildren=true replaces rather than duplicates
  cm.addBlock({
    blockId: "20261220180000-abc1234",
    kind: "block",
    title: "测试文档",
    snippet: "核心公式推导",
    kramdown: "## 核心公式推导\n$E=mc^2$\n子块说明",
    notebookId: "nb-1",
    notebookName: "知识笔记",
    hpath: "/物理/相对论",
    includeChildren: true,
  });
  assert.equal(cm.getBlocks().length, 1);

  cm.setTargetDestination({
    notebookId: "nb-1",
    notebookName: "知识笔记",
    parentHpath: "/物理/归档",
    suggestedTitle: "相对论摘要",
  });

  const built = cm.buildPrompt("请整理成思源文档");
  assert.equal(built.attachedChips.length, 1);
  assert.equal(built.targetHint, "知识笔记/物理/归档");
  assert.match(built.fullPrompt, /<siyuan_attached_context>/);
  assert.match(built.fullPrompt, /20261220180000-abc1234/);
  assert.match(built.fullPrompt, /<siyuan_target_destination>/);
  assert.match(built.fullPrompt, /\/物理\/归档/);
  assert.match(built.fullPrompt, /请整理成思源文档$/);
});

test("markdownRenderer converts SiYuan double-links & escapes raw HTML XSS safely", () => {
  const src = `参考 ((20261220180000-abc1234 "相对论笔记")) 和 [另一块](siyuan://blocks/20261220180001-xyz9876) <script>alert(1)</script>`;
  const ids = extractSiYuanBlockIds(src);
  assert.deepEqual(ids, ["20261220180000-abc1234", "20261220180001-xyz9876"]);

  const normalized = normalizeSiYuanLinks(src);
  assert.match(normalized, /\[相对论笔记\]\(siyuan:\/\/blocks\/20261220180000-abc1234\)/);

  const html = renderMarkdownSafe(src);
  assert.match(html, /data-block-id="20261220180000-abc1234"/);
  assert.match(html, /data-block-id="20261220180001-xyz9876"/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
});

test("quotaService parses agy usage --json and formats context window accurately", () => {
  const sampleJson = JSON.stringify({
    status: "SUCCESS",
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              {
                id: "gemini-weekly",
                name: "Weekly Limit Remaining",
                window: "weekly",
                remaining_fraction: 0.958,
                reset_time: "2026-12-27T08:49:23Z",
              },
              {
                id: "gemini-5h",
                name: "Five Hour Limit Remaining",
                window: "5h",
                remaining_fraction: 0.852,
                reset_time: "2026-12-20T13:49:23Z",
              },
            ],
          },
        ],
      },
    },
  });

  const snapshot = parseAgyUsageJson(sampleJson, 12345);
  assert.equal(snapshot.fetchedAt, 12345);
  assert.equal(snapshot.groups.length, 1);
  assert.equal(snapshot.groups[0].name, "Gemini Models");
  assert.equal(snapshot.groups[0].buckets.length, 2);
  assert.equal(Math.round(snapshot.groups[0].buckets[1].remainingFraction * 100), 85);

  const zeroCtx = formatContextUsage({ used: 0, size: 1048576 });
  assert.equal(zeroCtx?.shortLabel, "上下文 0%");

  const tinyCtx = formatContextUsage({ used: 3200, size: 1048576 });
  assert.equal(tinyCtx?.shortLabel, "上下文 <1%");
  assert.match(tinyCtx?.tooltip || "", /3\.2k \/ 1\.0M tokens/);

  const normalCtx = formatContextUsage({ used: 125000, size: 1000000 });
  assert.equal(normalCtx?.shortLabel, "上下文 13%");
});

test("typography resolves defaults following SiYuan main editor and respects custom overrides", () => {
  // Default follows main editor
  const followMain = resolveTypographyVars(DEFAULT_TYPOGRAPHY_SETTINGS, {
    fontFamily: "LXGW WenKai",
    fontSize: 16,
  });
  assert.match(followMain.outputFont, /"LXGW WenKai"/);
  assert.equal(followMain.outputSize, "16px");
  assert.match(followMain.inputFont, /"LXGW WenKai"/);
  assert.equal(followMain.inputSize, "16px");

  // Independent overrides for output & input
  const custom = resolveTypographyVars(
    {
      outputFontFamily: "Inter",
      outputFontSize: 17,
      inputFontFamily: "Consolas",
      inputFontSize: 13,
    },
    { fontFamily: "LXGW WenKai", fontSize: 16 },
  );
  assert.match(custom.outputFont, /^Inter,/);
  assert.equal(custom.outputSize, "17px");
  assert.match(custom.inputFont, /^Consolas,/);
  assert.equal(custom.inputSize, "13px");

  // Clamping & normalization
  assert.equal(normalizeFontSizeInput(""), 0);
  assert.equal(normalizeFontSizeInput("0"), 0);
  assert.equal(normalizeFontSizeInput("8"), 11);
  assert.equal(normalizeFontSizeInput("40"), 28);
  assert.equal(normalizeFontSizeInput("15.4"), 15);
});

test("markdownRenderer protects LaTeX underscores from italics, renders via KaTeX, and preserves code spans", () => {
  const md = [
    "行内公式 $x_i + x_j = y_{i,j}$ 和括号 \\(a_1 * b_2\\)，价格 $5 到 $10 不变。",
    "",
    "$$\\min_{x \\in \\mathbb{R}^n} f(x_1, x_2)$$",
    "",
    "代码块内不渲染：`$x_i$` 和",
    "```bash",
    "echo $HOME $USER_NAME",
    "```",
  ].join("\n");

  const protectedRes = protectMathExpressions(md);
  assert.equal(protectedRes.tokens.length, 3);
  assert.equal(protectedRes.tokens[0].displayMode, true);
  assert.equal(protectedRes.tokens[1].displayMode, false);
  assert.equal(protectedRes.tokens[2].displayMode, false);

  // Without KaTeX loaded: underscores inside math must NOT become <em>
  const fallback = renderMarkdownWithMeta(md, { katex: null });
  assert.equal(fallback.hasMath, true);
  assert.equal(fallback.usedKatex, false);
  assert.doesNotMatch(fallback.html, /<em>/);
  assert.match(fallback.html, /x_i \+ x_j = y_\{i,j\}/);
  assert.match(fallback.html, /\$5 到 \$10/);
  assert.match(fallback.html, /echo \$HOME \$USER_NAME/);

  // With KaTeX mock: renders display and inline math cleanly
  const mockKatex = {
    renderToString(tex, opts) {
      return `<katex data-display="${opts?.displayMode ? "1" : "0"}">${tex}</katex>`;
    },
  };
  const withKatex = renderMarkdownWithMeta(md, { katex: mockKatex });
  assert.equal(withKatex.hasMath, true);
  assert.equal(withKatex.usedKatex, true);
  assert.match(withKatex.html, /class="agy-math-block".*data-display="1"/);
  assert.match(withKatex.html, /class="agy-math-inline".*data-display="0"/);
});

test("SessionStore resets sessionAllowSiYuanWrites on new session and ContextManager manages images", () => {
  const store = new SessionStore();
  store.setSessionAllowSiYuanWrites(true);
  assert.equal(store.getState().sessionAllowSiYuanWrites, true);
  store.setSessionInitialized({ sessionId: "sess-2", resetMessages: true });
  assert.equal(store.getState().sessionAllowSiYuanWrites, false);

  assert.equal(
    isSiYuanMcpCall({
      name: "call_mcp_tool",
      rawInput: { ServerName: "siyuan_workspace", ToolName: "document", Arguments: { action: "create" } },
    }),
    true,
  );
  assert.equal(
    isSiYuanMcpCall({
      name: "run_command",
      rawInput: { CommandLine: "echo hi" },
    }),
    false,
  );

  const cm = new ContextManager();
  const img = cm.addImage({
    name: "formula.png",
    mimeType: "image/png",
    base64Data: "AAAA",
    dataUrl: "data:image/png;base64,AAAA",
    sizeBytes: 1024,
  });
  assert.equal(cm.getImages().length, 1);
  cm.removeImage(img.id);
  assert.equal(cm.getImages().length, 0);
});

test("SessionMetadataCore manages custom titles, pinning sort order, and cleanup", () => {
  const meta = new SessionMetadataCore();
  meta.setCustomTitle("s1", "凸优化推导笔记");
  assert.equal(meta.getDisplayTitle("s1", "Auto AI Title"), "凸优化推导笔记");
  assert.equal(meta.getDisplayTitle("s2", "Auto AI Title"), "Auto AI Title");

  // Clearing custom title restores AI fallback title
  meta.setCustomTitle("s1", "   ");
  assert.equal(meta.getDisplayTitle("s1", "Auto AI Title"), "Auto AI Title");

  meta.togglePin("s2");
  assert.equal(meta.isPinned("s2"), true);

  const sorted = meta.sortSessions([
    { sessionId: "s1", updatedAt: "2026-12-20T12:00:00Z" },
    { sessionId: "s2", updatedAt: "2026-12-20T10:00:00Z" },
    { sessionId: "s3", updatedAt: "2026-12-20T13:00:00Z" },
  ]);
  assert.deepEqual(
    sorted.map((s) => s.sessionId),
    ["s2", "s3", "s1"],
  );

  meta.removeSession("s2");
  assert.equal(meta.isPinned("s2"), false);
});

test("formatToolStep formats SiYuan MCP and file reads into clean Chinese stage labels", () => {
  const s1 = formatToolStep({
    toolCallId: "t1",
    title: "MCP Tool search",
    name: "call_mcp_tool",
    status: "completed",
    rawInput: {
      ServerName: "siyuan_workspace",
      ToolName: "search",
      Arguments: { action: "fulltext", query: "拉格朗日对偶" },
    },
  });
  assert.equal(s1.label, "全文检索思源笔记");
  assert.equal(s1.detailBadge, "拉格朗日对偶");

  const s2 = formatToolStep({
    toolCallId: "t2",
    title: "File C:\\Users\\demo\\.gemini\\config\\plugins\\siyuan\\skills\\siyuan\\SKILL.md",
    name: "read_file",
    kind: "read",
    status: "completed",
    rawInput: { Path: "C:\\Users\\demo\\.gemini\\config\\plugins\\siyuan\\skills\\siyuan\\SKILL.md" },
  });
  assert.equal(s2.label, "读取参考资料");
  assert.equal(s2.detailBadge, "SKILL.md");
});

test("SessionStore supports paired user lookup for regenerate and clean truncation for rewind", () => {
  const store = new SessionStore();
  store.setSessionInitialized({ sessionId: "sess-r", resetMessages: true });

  store.beginUserTurn("第一问", undefined, undefined, undefined, "FULL_1");
  store.applySessionUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "第一答" } });
  store.finishActiveTurn("completed");

  store.beginUserTurn("第二问", undefined, undefined, undefined, "FULL_2");
  store.applySessionUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "第二答" } });
  store.finishActiveTurn("completed");

  const msgs = store.getState().messages;
  assert.equal(msgs.length, 4);

  // Paired lookup on first assistant knows there are subsequent turns
  const p1 = store.findPairedUserMessage(msgs[1].id);
  assert.equal(p1.userMessage?.text, "第一问");
  assert.equal(p1.userMessage?.fullPromptText, "FULL_1");
  assert.equal(p1.hasSubsequentTurns, true);

  // Paired lookup on latest assistant has no subsequent turns
  const p2 = store.findPairedUserMessage(msgs[3].id);
  assert.equal(p2.userMessage?.text, "第二问");
  assert.equal(p2.hasSubsequentTurns, false);

  // Rewind to second user keeps turn 1 and returns turn 2
  const res = store.truncateBeforeMessage(msgs[2].id);
  assert.equal(res.target?.text, "第二问");
  assert.equal(res.keptMessages.length, 2);
  assert.equal(res.removedCount, 2);
  assert.equal(store.getState().messages.length, 2);
});

test("SessionStore preserves chronological interleaved segments, plan checklist, compaction, notices, and queue", () => {
  const store = new SessionStore();
  store.setSessionInitialized({ sessionId: "sess-seg", resetMessages: true });
  store.beginUserTurn("整理笔记并写入");

  // Stage 1: thought -> tool -> stage text -> tool 2 -> final text
  store.applySessionUpdate({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "先搜笔记" } });
  store.applySessionUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "t1",
    title: "search",
    status: "in_progress",
  });
  store.applySessionUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "t1",
    status: "completed",
  });
  store.applySessionUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "已找到 2 篇笔记。" } });
  store.applySessionUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "t2",
    title: "create_doc",
    status: "completed",
  });
  store.applySessionUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "已创建新文档。" } });

  const asst = store.getState().messages[1];
  assert.deepEqual(
    (asst.segments || []).map((s) => s.kind),
    ["thought", "tools", "text", "tools", "text"],
  );
  assert.equal(asst.text, "已找到 2 篇笔记。\n\n已创建新文档。");

  // Plan updates
  store.applySessionUpdate({
    sessionUpdate: "plan_update",
    plan: {
      type: "items",
      planId: "p1",
      entries: [
        { content: "检索笔记", status: "completed" },
        { content: "写入文档", status: "in_progress" },
      ],
    },
  });
  assert.equal(store.getState().activePlan?.entries.length, 2);
  assert.equal(store.getState().activePlan?.entries[1].status, "in_progress");

  store.applySessionUpdate({ sessionUpdate: "plan_removed", planId: "p1" });
  assert.equal(store.getState().activePlan, null);

  // Compaction & Notice
  store.applySessionUpdate({ sessionUpdate: "compaction_update", status: "in_progress" });
  assert.match(store.getState().compactionNotice || "", /压缩/);
  store.applySessionUpdate({ sessionUpdate: "compaction_update", status: "completed" });
  assert.equal(store.getState().compactionNotice, null);
  assert.ok(store.getState().messages.some((m) => m.role === "system" && m.text.includes("压缩")));

  // Queue follow-up
  const qid = store.enqueueQueuedPrompt({ displayUserText: "顺便加个目录", fullPromptText: "顺便加个目录" });
  assert.equal(store.getState().queuedPrompts.length, 1);
  const shifted = store.shiftQueuedPrompt();
  assert.equal(shifted?.id, qid);
  assert.equal(store.getState().queuedPrompts.length, 0);
});

test("parseElicitationSchema handles single-select, multi-select, boolean, number, and text fields", () => {
  const parsed = parseElicitationSchema({
    title: "确认生成方式",
    required: ["target", "formats"],
    properties: {
      target: {
        type: "string",
        title: "保存位置",
        oneOf: [
          { const: "new_doc", title: "新建文档", description: "写入指定目录" },
          { const: "append", title: "追加当前文档" },
        ],
      },
      formats: {
        type: "array",
        title: "包含模块",
        items: {
          anyOf: [
            { const: "summary", title: "摘要" },
            { const: "refs", title: "双链引用" },
          ],
        },
      },
      confirmOverwrite: { type: "boolean", title: "覆盖旧内容", default: false },
      maxItems: { type: "integer", title: "最大条数", default: 5 },
      note: { type: "string", title: "补充说明" },
    },
  });

  assert.equal(parsed.title, "确认生成方式");
  assert.equal(parsed.fields.length, 5);
  assert.equal(parsed.fields[0].type, "single_select");
  assert.equal(parsed.fields[0].choices?.length, 2);
  assert.equal(parsed.fields[0].required, true);
  assert.equal(parsed.fields[1].type, "multi_select");
  assert.equal(parsed.fields[2].type, "boolean");
  assert.equal(parsed.fields[3].type, "number");
  assert.equal(parsed.fields[3].isInteger, true);
  assert.equal(parsed.fields[4].type, "text");
});

test("processDisplay defaults to collapsed thinking chains and summarizes compact latest bundles", () => {
  assert.equal(DEFAULT_PROCESS_DISPLAY_MODE, "collapsed");
  assert.equal(normalizeProcessDisplayMode("invalid"), "collapsed");
  assert.equal(normalizeProcessDisplayMode("latest"), "latest");
  assert.equal(normalizeProcessDisplayMode("expanded"), "expanded");
  assert.equal(normalizeProcessDisplayMode("hidden"), "hidden");

  assert.equal(shouldDefaultOpenThought("collapsed"), false);
  assert.equal(shouldDefaultOpenToolGroup("collapsed"), false);
  assert.equal(shouldDefaultOpenThought("latest"), false);
  assert.equal(shouldDefaultOpenThought("expanded"), true);
  assert.equal(shouldDefaultOpenToolGroup("expanded"), true);
  assert.equal(shouldDefaultOpenThought("hidden"), false);

  const runningThought = summarizeProcessBundle({
    thoughtCount: 1,
    totalThoughtChars: 160,
    totalTools: 0,
    doneTools: 0,
    failedTools: 0,
    isStreaming: true,
    latestKind: "thought",
    latestThoughtChars: 160,
  });
  assert.equal(runningThought.status, "running");
  assert.equal(runningThought.label, "正在思考");
  assert.equal(runningThought.meta, "160 字");

  const runningTool = summarizeProcessBundle({
    thoughtCount: 1,
    totalThoughtChars: 160,
    totalTools: 3,
    doneTools: 1,
    failedTools: 0,
    isStreaming: true,
    latestKind: "tools",
    latestActiveToolLabel: "搜索思源笔记",
  });
  assert.equal(runningTool.status, "running");
  assert.equal(runningTool.label, "正在执行 · 搜索思源笔记");
  assert.equal(runningTool.meta, "1/3 步");

  const finished = summarizeProcessBundle({
    thoughtCount: 2,
    totalThoughtChars: 520,
    totalTools: 3,
    doneTools: 3,
    failedTools: 0,
    isStreaming: false,
    latestKind: "tools",
  });
  assert.equal(finished.status, "ok");
  assert.equal(finished.label, "思考与执行过程");
  assert.equal(finished.meta, "2 段思考 · 3 个步骤");

  const withErr = summarizeProcessBundle({
    thoughtCount: 1,
    totalThoughtChars: 200,
    totalTools: 2,
    doneTools: 2,
    failedTools: 1,
    isStreaming: false,
    latestKind: "tools",
  });
  assert.equal(withErr.status, "error");
  assert.match(withErr.label, /1 项异常/);
});

test("4-tier permission policy, preferences migration, and conversation export work cleanly", () => {
  const syRead = {
    name: "call_mcp_tool",
    rawInput: { ServerName: "siyuan_workspace", ToolName: "search", Arguments: { action: "fulltext" } },
  };
  const syWrite = {
    name: "call_mcp_tool",
    rawInput: { ServerName: "siyuan_workspace", ToolName: "document", Arguments: { action: "create" } },
  };
  const shellCmd = {
    name: "run_command",
    rawInput: { CommandLine: "dir" },
  };

  // ask_all
  assert.equal(shouldAutoApproveToolCall("ask_all", syRead), false);
  assert.equal(shouldAutoApproveToolCall("ask_all", syWrite), false);
  assert.equal(shouldAutoApproveToolCall("ask_all", shellCmd), false);

  // siyuan_readonly (default)
  assert.equal(shouldAutoApproveToolCall("siyuan_readonly", syRead), true);
  assert.equal(shouldAutoApproveToolCall("siyuan_readonly", syWrite), false);
  assert.equal(shouldAutoApproveToolCall("siyuan_readonly", syWrite, true), true);
  assert.equal(shouldAutoApproveToolCall("siyuan_readonly", shellCmd, true), false);

  // siyuan_readwrite (SiYuan MCP only; shell still gated)
  assert.equal(shouldAutoApproveToolCall("siyuan_readwrite", syRead), true);
  assert.equal(shouldAutoApproveToolCall("siyuan_readwrite", syWrite), true);
  assert.equal(shouldAutoApproveToolCall("siyuan_readwrite", shellCmd), false);

  // allow_all (YOLO high-risk)
  assert.equal(shouldAutoApproveToolCall("allow_all", syRead), true);
  assert.equal(shouldAutoApproveToolCall("allow_all", syWrite), true);
  assert.equal(shouldAutoApproveToolCall("allow_all", shellCmd), true);

  // Legacy migration & preference normalization
  assert.equal(normalizePermissionPolicy(undefined, false), "ask_all");
  assert.equal(normalizePermissionPolicy(undefined, true), "siyuan_readonly");
  assert.equal(normalizePermissionPolicy("siyuan_readwrite", false), "siyuan_readwrite");
  assert.equal(normalizeSendShortcut("ctrl_enter"), "ctrl_enter");
  assert.equal(normalizeSendShortcut("anything"), "enter");
  assert.equal(normalizeCustomInstructions("  默认中文  "), "默认中文");

  // Full conversation export
  const md = formatConversationAsMarkdown("凸优化讨论", [
    { role: "system", text: "上下文已压缩" },
    { role: "user", text: "什么是 KKT 条件？", attachedChips: [{ label: "📄 数学笔记" }] },
    { role: "assistant", text: "KKT 条件是非线性规划的一阶必要条件。" },
  ]);
  assert.match(md, /导出自 Antigravity 智能助手 · 凸优化讨论/);
  assert.match(md, /## 提问 1/);
  assert.match(md, /上下文：`数学笔记`/);
  assert.match(md, /### 回答 1/);
  assert.doesNotMatch(md, /上下文已压缩/);
});

test("localizeComposerConfigOptions localizes tooltips, hides accept-edits, and preserves intensity labels", () => {
  const localized = localizeComposerConfigOptions([
    {
      id: "mode",
      name: "Mode",
      type: "select",
      currentValue: "accept-edits",
      options: [
        { value: "default", name: "Default" },
        { value: "accept-edits", name: "Accept edits" },
        { value: "plan", name: "Plan" },
      ],
    },
    {
      id: "thought_level",
      name: "Thinking Level",
      type: "select",
      currentValue: "high",
      options: [
        { value: "low", name: "Low" },
        { value: "high", name: "High" },
      ],
    },
    {
      id: "model",
      name: "Model",
      type: "select",
      currentValue: "gemini-4-neon",
      options: [{ value: "gemini-4-neon", name: "Gemini Neon" }],
    },
  ]);

  assert.deepEqual(
    localized.map((o) => o.id),
    ["model", "thought_level", "mode"],
  );
  assert.equal(localized[0].tooltip, "切换模型");
  assert.equal(localized[0].choices[0].label, "Gemini Neon");
  assert.equal(localized[1].tooltip, "思考强度");
  assert.deepEqual(
    localized[1].choices.map((c) => c.label),
    ["Low", "High"],
  );
  // accept-edits is filtered out and mapped cleanly to default ("Default")
  assert.equal(localized[2].currentValue, "default");
  assert.deepEqual(
    localized[2].choices,
    [
      { value: "default", label: "Default" },
      { value: "plan", label: "Plan" },
    ],
  );
  assert.equal(localized[2].tooltip, "默认模式：直接对话与执行");
});

test("extractSiYuanDroppedBlockIds returns ONLY the exact dragged block(s), never whole-document HTML", () => {
  const makeNode = (id, children = [], classes = []) => ({
    getAttribute: (name) => (name === "data-node-id" ? id : null),
    classList: { contains: (c) => classes.includes(c) },
    querySelectorAll: () => children,
    contains: (other) => children.includes(other),
  });

  // 1. Protyle gutter drag: dragElement is entire .protyle-wysiwyg with many blocks,
  //    and getData(gutterType) is entire document innerHTML! Must return ONLY selectIds from type key.
  const otherA = makeNode("20261221000001-aaaaaaa");
  const otherB = makeNode("20261221000002-bbbbbbb");
  const target = makeNode("20261221000003-ccccccc");
  const wysiwygRoot = makeNode(null, [otherA, otherB, target], ["protyle-wysiwyg"]);
  const gutterType = "application/siyuan-gutternodeparagraph\u200b\u200b20261221000003-ccccccc\u200bd:\\notes";
  const singleGutter = extractSiYuanDroppedBlockIds({
    dragElement: wysiwygRoot,
    dataTransfer: {
      types: [gutterType, "text/html"],
      getData: () =>
        `<div data-node-id="20261221000001-aaaaaaa">A</div><div data-node-id="20261221000002-bbbbbbb">B</div><div data-node-id="20261221000003-ccccccc">C</div>`,
    },
  });
  assert.deepEqual(singleGutter, ["20261221000003-ccccccc"]);

  // 2. Protyle gutter multi-select drag: returns exact 2 selected IDs
  const multiGutter = extractSiYuanDroppedBlockIds({
    dragElement: wysiwygRoot,
    dataTransfer: {
      types: ["application/siyuan-gutternodeparagraph\u200b\u200b20261221000002-bbbbbbb,20261221000003-ccccccc"],
      getData: () => `<div data-node-id="20261221000001-aaaaaaa">Whole doc HTML</div>`,
    },
  });
  assert.deepEqual(multiGutter, ["20261221000002-bbbbbbb", "20261221000003-ccccccc"]);

  // 3. File tree doc drag: dragElement is <li data-node-id="docId"> with child subdocs — must return ONLY docId
  const subDoc = makeNode("20261221000009-subdoc1");
  const docLi = makeNode("20261221000008-maindoc", [subDoc]);
  const treeDrop = extractSiYuanDroppedBlockIds({
    dragElement: docLi,
    dataTransfer: { types: ["application/siyuan-file"], getData: () => "" },
  });
  assert.deepEqual(treeDrop, ["20261221000008-maindoc"]);

  // 4. Plain text fallback with ((block-ref)) — never scrapes text/html
  const plainRef = extractSiYuanDroppedBlockIds({
    dragElement: null,
    dataTransfer: {
      types: ["text/plain", "text/html"],
      getData: (t) =>
        t === "text/plain"
          ? '参考 ((20261221000010-ref1234 "定理1"))'
          : '<span data-node-id="20261221000099-garbage">x</span>',
    },
  });
  assert.deepEqual(plainRef, ["20261221000010-ref1234"]);
});

test("SessionStore finalizes replayed history turns and supports cancelling during thinking", () => {
  const store = new SessionStore();
  store.setSessionInitialized({ sessionId: "hist-1", resetMessages: true });

  // Simulate session/load replay of 2 turns
  store.applySessionUpdate({
    sessionUpdate: "user_message_chunk",
    content: { type: "text", text: "第一轮提问" },
  });
  store.applySessionUpdate({
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "第一轮回答" },
  });
  store.applySessionUpdate({
    sessionUpdate: "user_message_chunk",
    content: { type: "text", text: "第二轮提问" },
  });
  store.applySessionUpdate({
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "第二轮回答" },
  });
  store.finalizeLoadedSession();

  const loadedMsgs = store.getState().messages;
  assert.equal(loadedMsgs.length, 4);
  assert.equal(loadedMsgs[1].status, "completed");
  assert.equal(loadedMsgs[3].status, "completed");
  assert.ok(loadedMsgs[3].completedAt && loadedMsgs[3].completedAt > 0);

  // Cancel while still thinking (zero answer text)
  store.beginUserTurn("请推导一下");
  store.applySessionUpdate({
    sessionUpdate: "agent_thought_chunk",
    content: { type: "text", text: "思考中..." },
  });
  store.finishActiveTurn("cancelled");

  const last = store.getState().messages[store.getState().messages.length - 1];
  assert.equal(last.role, "assistant");
  assert.equal(last.status, "cancelled");
  assert.equal(last.text.trim(), "");
  assert.equal(last.thoughtText, "思考中...");
  assert.ok(last.completedAt && last.completedAt > 0);
});

test("docPath normalizes multi-level paths, rejects invalid titles/segments, builds hierarchy, and deduplicates", () => {
  // Valid normalization (backslashes, edge spaces, trailing slashes)
  assert.deepEqual(normalizeParentHpath(""), { ok: true, hpath: "/", segments: [] });
  assert.deepEqual(normalizeParentHpath("  科研\\数学\\实分析/ "), {
    ok: true,
    hpath: "/科研/数学/实分析",
    segments: ["科研", "数学", "实分析"],
  });

  // Invalid parent paths
  assert.equal(normalizeParentHpath("/a//b").ok, false);
  assert.equal(normalizeParentHpath("/a/   /b").ok, false);
  assert.equal(normalizeParentHpath("/a/../b").ok, false);
  assert.equal(normalizeParentHpath("/a/./b").ok, false);
  assert.equal(normalizeParentHpath("/a\nb").ok, false);
  assert.equal(normalizeParentHpath("/1/2/3/4/5/6/7/8/9/10/11").ok, false);

  // Title validation (must disallow slashes so createDocWithMd never splits title into folders)
  assert.equal(validateDocTitle("", true).ok, false);
  assert.equal(validateDocTitle("", false).ok, true);
  assert.equal(validateDocTitle("2026/12/21 总结", true).ok, false);
  assert.equal(validateDocTitle("A\\B", true).ok, false);
  assert.equal(validateDocTitle("..", true).ok, false);
  assert.deepEqual(validateDocTitle("  测度论笔记  ", true), { ok: true, title: "测度论笔记" });

  // Hierarchy builder from .sy storage paths (multi-level nesting)
  const tree = buildDocHierarchy([
    { id: "idA", name: "数学", path: "/idA.sy", hpath: "/数学" },
    { id: "idB", name: "分析", path: "/idA/idB.sy", hpath: "/数学/分析" },
    { id: "idC", name: "测度论", path: "/idA/idB/idC.sy", hpath: "/数学/分析/测度论" },
  ]);
  assert.equal(tree.length, 1);
  assert.equal(tree[0].children.length, 1);
  assert.equal(tree[0].children[0].children.length, 1);
  assert.equal(tree[0].children[0].children[0].depth, 2);

  // Path planning: partial existing ancestor + auto-create 2 missing levels
  const planAuto = planDocCreation({
    parentHpathRaw: "/数学/代数/群论",
    titleRaw: "Sylow 定理",
    requireTitle: true,
    existingDocs: [
      { id: "idA", hpath: "/数学" },
      { id: "idB", hpath: "/数学/分析" },
    ],
  });
  assert.equal(planAuto.valid, true);
  assert.equal(planAuto.parentStatus, "auto_create");
  assert.equal(planAuto.existingPrefix, "/数学");
  assert.deepEqual(planAuto.missingSegments, ["代数", "群论"]);
  assert.equal(planAuto.fullHpath, "/数学/代数/群论/Sylow 定理");

  // Same-name collision detection & unique suffix generation
  const planDup = planDocCreation({
    parentHpathRaw: "/数学",
    titleRaw: "分析",
    requireTitle: true,
    existingDocs: [
      { id: "idA", hpath: "/数学" },
      { id: "idB", hpath: "/数学/分析" },
    ],
  });
  assert.equal(planDup.valid, true);
  assert.equal(planDup.hasSameNameDoc, true);

  const uniq = resolveUniqueTitle("/数学", "分析", new Set(["/数学/分析", "/数学/分析 (2)"]));
  assert.equal(uniq.renamed, true);
  assert.equal(uniq.title, "分析 (3)");
  assert.equal(uniq.fullHpath, "/数学/分析 (3)");
});

test("SessionStore isolates concurrent background sessions, sanitizes legacy rewind prompts, and migrates metadata", () => {
  const store = new SessionStore();

  // Start session A and begin a running turn
  store.setSessionInitialized({ sessionId: "sess-A", resetMessages: true, title: "任务 A" });
  store.beginUserTurn("分析整个工作空间", undefined, undefined, undefined, undefined, undefined, "sess-A");
  store.applySessionUpdate(
    { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "A 正在思考..." } },
    "sess-A",
  );
  assert.equal(store.getState().sessionId, "sess-A");
  assert.equal(store.getState().isRunning, true);
  assert.deepEqual(store.getState().runningSessionIds, ["sess-A"]);

  // Switch to session B while A is still running — MUST NOT interrupt A!
  store.setSessionInitialized({ sessionId: "sess-B", resetMessages: true, title: "历史 B" });
  store.applySessionUpdate(
    {
      sessionUpdate: "user_message_chunk",
      content: {
        type: "text",
        text: "<previous_conversation_history>\n[User]\n旧问题\n</previous_conversation_history>\n\n请继续",
      },
    },
    "sess-B",
  );
  store.applySessionUpdate(
    { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "历史 B 的回答" } },
    "sess-B",
  );
  store.finalizeLoadedSession("sess-B");

  // While viewing B, A continues receiving updates & finishes in the background!
  store.applySessionUpdate(
    { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "A 的完整回答" } },
    "sess-A",
  );
  assert.equal(store.getState().sessionId, "sess-B");
  assert.equal(store.getState().isRunning, false);
  assert.deepEqual(store.getState().runningSessionIds, ["sess-A"]);
  // Replayed legacy XML tag in B is cleanly stripped
  assert.equal(store.getState().messages[0].text, "请继续");
  assert.equal(store.getState().messages[1].text, "历史 B 的回答");

  store.finishActiveTurn("completed", undefined, "sess-A");
  assert.deepEqual(store.getState().runningSessionIds, []);

  // Switching back to A restores A's full accumulated result instantaneously
  assert.equal(store.switchToSession("sess-A"), true);
  assert.equal(store.getState().sessionId, "sess-A");
  assert.equal(store.getState().messages[1].text, "A 的完整回答");
  assert.equal(store.getState().messages[1].status, "completed");

  // Legacy sanitizer helper
  assert.equal(
    sanitizeReplayedUserText(
      "<user_custom_instructions>\n规则\n</user_custom_instructions>\n\n<previous_conversation_history>\n旧内容\n</previous_conversation_history>\n\n实际提问",
    ),
    "实际提问",
  );

  // Metadata migration on rewind replacement
  const meta = new SessionMetadataCore();
  meta.setCustomTitle("old-1", "我的自定义标题");
  meta.togglePin("old-1");
  assert.equal(meta.migrateSession("old-1", "new-2"), true);
  assert.equal(meta.getCustomTitle("old-1"), undefined);
  assert.equal(meta.getCustomTitle("new-2"), "我的自定义标题");
  assert.equal(meta.isPinned("old-1"), false);
  assert.equal(meta.isPinned("new-2"), true);
});

test("v0.6.0 P0: SessionStore handles update_steps, subagent background wait, mode sync, and prompt suggestions", () => {
  const store = new SessionStore();
  store.setSessionInitialized({
    sessionId: "p0-sess",
    resetMessages: true,
    configOptions: [
      {
        id: "mode",
        name: "Mode",
        type: "select",
        currentValue: "default",
        options: [
          { value: "default", name: "Default" },
          { value: "plan", name: "Plan" },
        ],
      },
    ],
  });

  store.beginUserTurn("并行调研两个模块");

  // 1. update_steps tool call mirrors into activePlan with full status normalization (done/skipped/failed/in_progress)
  store.applySessionUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "tc-steps",
    name: "update_steps",
    title: "Update steps",
    status: "completed",
    rawInput: {
      steps: [
        { title: "检查目录结构", status: "done" },
        { title: "并行调研子模块 A", status: "in_progress" },
        { title: "并行调研子模块 B", status: "in_progress" },
        { title: "可选步骤", status: "skipped" },
        { title: "异常验证", status: "failed" },
      ],
    },
  });

  const plan = store.getState().activePlan;
  assert.ok(plan);
  assert.deepEqual(
    plan.entries.map((e) => [e.content, e.status]),
    [
      ["检查目录结构", "completed"],
      ["并行调研子模块 A", "in_progress"],
      ["并行调研子模块 B", "in_progress"],
      ["可选步骤", "skipped"],
      ["异常验证", "failed"],
    ],
  );

  // 2. Parallel invoke_subagent calls populate live backgroundWait notice
  store.applySessionUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "tc-sub-1",
    name: "invoke_subagent",
    title: "Run invoke_subagent",
    status: "completed",
    rawInput: { TypeName: "research", Role: "Codebase Researcher", Prompt: "Scan src/" },
  });
  store.applySessionUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "tc-sub-2",
    name: "invoke_subagent",
    title: "Run invoke_subagent",
    status: "completed",
    rawInput: { TypeName: "browser", Role: "UI Verifier", Prompt: "Check UI" },
  });

  const bg = store.getState().backgroundWait;
  assert.ok(bg);
  assert.equal(bg.kind, "subagent");
  assert.match(bg.label, /2 个子代理/);
  assert.deepEqual(bg.items, ["Codebase Researcher (research)", "UI Verifier (browser)"]);

  // 3. current_mode_update syncs mode dropdown automatically
  store.applySessionUpdate({
    sessionUpdate: "current_mode_update",
    currentModeId: "plan",
  });
  assert.equal(
    store.getState().configOptions.find((o) => o.id === "mode")?.currentValue,
    "plan",
  );

  // 4. prompt_suggestions_update populates follow-up chips and clears on next turn
  store.applySessionUpdate({
    sessionUpdate: "prompt_suggestions_update",
    suggestions: ["把结果写入思源文档", { text: "继续分析性能瓶颈" }],
  });
  store.finishActiveTurn("completed");
  assert.equal(store.getState().backgroundWait, null);
  assert.deepEqual(store.getState().promptSuggestions, ["把结果写入思源文档", "继续分析性能瓶颈"]);

  store.beginUserTurn("下一轮");
  assert.deepEqual(store.getState().promptSuggestions, []);
});

test("v0.6.0 P0: toolStepFormatter & permissionPolicy format subagents, workflows, and background tasks", () => {
  assert.deepEqual(
    formatToolStep({
      toolCallId: "1",
      name: "invoke_subagent",
      title: "Run invoke_subagent",
      status: "in_progress",
      rawInput: { Role: "Paper Auditor", TypeName: "research", Prompt: "Check citations" },
    }),
    { label: "委派子代理 · Paper Auditor", detailBadge: "research" },
  );
  assert.deepEqual(
    formatToolStep({
      toolCallId: "2",
      name: "run_workflow",
      title: "Run run_workflow",
      status: "completed",
      rawInput: { Description: "Parallel code review" },
    }),
    { label: "运行多代理工作流", detailBadge: "Parallel code review" },
  );
  assert.deepEqual(
    formatToolStep({
      toolCallId: "3",
      name: "update_steps",
      title: "update_steps",
      status: "completed",
      rawInput: { steps: [{ title: "A", status: "done" }, { title: "B", status: "in_progress" }] },
    }),
    { label: "更新任务清单", detailBadge: "1/2" },
  );

  const perm = describePermissionToolCall({
    name: "invoke_subagent",
    rawInput: { Role: "Browser Tester", TypeName: "browser" },
  });
  assert.equal(perm.headline, "启动子代理执行子任务");
  assert.equal(perm.summary, "Browser Tester (browser)");
});

test("v0.6.0 P0: local file attachments, Mermaid blocks, code highlighting markers, and local image previews", () => {
  // 1. Local file classification & prompt injection
  assert.equal(isImageAttachment("shot.png", "image/png"), true);
  assert.equal(isImageAttachment("paper.pdf", "application/pdf"), false);
  assert.equal(classifyFileCategory("paper.pdf", "application/pdf"), "document");
  assert.equal(classifyFileCategory("budget.xlsx", ""), "spreadsheet");
  assert.equal(classifyFileCategory("meeting.mp3", "audio/mpeg"), "audio");
  assert.equal(formatFileSize(1536), "1.5 KB");

  const cm = new ContextManager();
  cm.addFile({
    name: "paper.pdf",
    path: "D:\\Docs\\paper.pdf",
    ext: "pdf",
    mimeType: "application/pdf",
    sizeBytes: 2_400_000,
    category: "document",
  });
  // Deduplicate by exact path
  cm.addFile({
    name: "paper.pdf",
    path: "D:\\Docs\\paper.pdf",
    ext: "pdf",
    mimeType: "application/pdf",
    sizeBytes: 2_400_000,
    category: "document",
  });
  assert.equal(cm.getFiles().length, 1);

  const built = cm.buildPrompt("总结核心方法");
  assert.equal(built.attachedFiles.length, 1);
  assert.match(built.fullPrompt, /<attached_local_files>/);
  assert.match(built.fullPrompt, /local_path: D:\\Docs\\paper\.pdf/);
  assert.match(
    buildAttachedFilesPromptBlock(cm.getFiles()),
    /read_file/,
  );

  // 2. Mermaid + syntax highlight + local image markdown rendering
  const md = [
    "```mermaid",
    "flowchart LR",
    "  A --> B",
    "```",
    "",
    "```ts",
    "const x: number = 42;",
    "```",
    "",
    "![图表](file:///C:/Users/demo/chart.png)",
  ].join("\n");

  const rendered = renderMarkdownWithMeta(md);
  assert.equal(rendered.hasMermaid, true);
  assert.equal(rendered.hasCode, true);
  assert.equal(rendered.hasLocalImages, true);
  assert.match(rendered.html, /class="agy-diagram-wrap agy-mermaid-wrap"/);
  assert.match(rendered.html, /class="agy-code-copy agy-diagram-zoom"/);
  assert.match(rendered.html, /class="agy-code-copy agy-diagram-toggle"/);
  assert.match(rendered.html, /data-hljs-pending="1" data-lang="ts"/);
  assert.match(rendered.html, /data-local-img-path="C:\/Users\/demo\/chart\.png"/);

  // 2b. All SiYuan diagram kinds & SVG XSS sanitization
  assert.equal(resolveDiagramKind("mermaid"), "mermaid");
  assert.equal(resolveDiagramKind("graphviz"), "graphviz");
  assert.equal(resolveDiagramKind("dot"), "graphviz");
  assert.equal(resolveDiagramKind("echarts"), "echarts");
  assert.equal(resolveDiagramKind("flowchart"), "flowchart");
  assert.equal(resolveDiagramKind("abc"), "abc");
  assert.equal(resolveDiagramKind("plantuml"), "plantuml");
  assert.equal(resolveDiagramKind("svg"), "svg");
  assert.equal(resolveDiagramKind("typescript"), null);

  const safeSvg = sanitizeSvgMarkup(
    `<svg viewBox="0 0 10 10" onload="alert(1)"><script>evil()</script><circle cx="5" cy="5" r="4" onclick="x()"/></svg>`,
  );
  assert.ok(safeSvg);
  assert.doesNotMatch(safeSvg, /<script|onload|onclick/i);
  assert.match(safeSvg, /<circle/);
  assert.equal(sanitizeSvgMarkup("<div>not svg</div>"), null);

  // 3. Local image path normalization & tool output extraction (deduplicated against markdown)
  assert.equal(normalizeLocalImagePath("file:///C:/Users/Test/a%20b.png"), "C:/Users/Test/a b.png");
  assert.equal(normalizeLocalImagePath("https://example.com/a.png"), null);
  assert.equal(normalizeLocalImagePath("C:\\tmp\\doc.pdf"), null);

  const extracted = extractGeneratedLocalImagePaths(
    "见 ![已嵌图](file:///C:/out/one.png)",
    [
      {
        toolCallId: "img1",
        name: "generate_image",
        title: "generate_image",
        status: "completed",
        rawOutput: "Saved to C:\\out\\one.png and C:\\out\\two.webp",
      },
    ],
  );
  assert.deepEqual(extracted, ["C:\\out\\two.webp"]);
});

test("v0.6.2: buildComposerControlState dynamically adapts to models with varying or zero thinking levels", () => {
  const full = buildComposerControlState([
    {
      id: "model",
      name: "Model",
      type: "select",
      currentValue: "gemini-4-neon",
      options: [
        { value: "gemini-4-neon", name: "Gemini Neon" },
        { value: "claude-opus-5-5", name: "Claude Opus 5.5" },
      ],
    },
    {
      id: "thought_level",
      name: "Thinking Level",
      type: "select",
      currentValue: "high",
      options: [
        { value: "low", name: "Low" },
        { value: "high", name: "High" },
      ],
    },
    {
      id: "mode",
      name: "Mode",
      type: "select",
      currentValue: "plan",
      options: [
        { value: "default", name: "Default" },
        { value: "accept-edits", name: "Accept edits" },
        { value: "plan", name: "Plan" },
      ],
    },
  ]);

  assert.equal(full.model?.currentLabel, "Gemini Neon");
  assert.equal(full.thoughtLevel?.currentLabel, "High");
  assert.equal(full.thoughtLevel?.choices.length, 2);
  assert.equal(full.mode?.isPlan, true);
  assert.equal(full.mode?.choices.length, 2);

  // Model without thinking level options omits thoughtLevel cleanly
  const noEffort = buildComposerControlState([
    {
      id: "model",
      name: "Model",
      type: "select",
      currentValue: "fast-model",
      options: [{ value: "fast-model", name: "Fast Model" }],
    },
  ]);
  assert.equal(noEffort.model?.currentLabel, "Fast Model");
  assert.equal(noEffort.thoughtLevel, null);
  assert.equal(noEffort.mode, null);
});

test("v0.6.3: concurrent sessions fully isolate model, thought_level, mode, and permissionPolicy", () => {
  const store = new SessionStore();
  store.setDefaultPermissionPolicy("siyuan_readonly");

  const baseOpts = [
    {
      id: "model",
      name: "Model",
      type: "select",
      currentValue: "gemini-4-neon",
      options: [
        { value: "gemini-4-neon", name: "Gemini Neon" },
        { value: "claude-opus-5-5", name: "Claude Opus 5.5" },
      ],
    },
    {
      id: "thought_level",
      name: "Thinking Level",
      type: "select",
      currentValue: "high",
      options: [
        { value: "low", name: "Low" },
        { value: "high", name: "High" },
      ],
    },
    {
      id: "mode",
      name: "Mode",
      type: "select",
      currentValue: "default",
      options: [
        { value: "default", name: "Default" },
        { value: "plan", name: "Plan" },
      ],
    },
  ];

  // Session A starts with Gemini Neon / High / Default / Read-only
  store.setSessionInitialized({
    sessionId: "iso-A",
    resetMessages: true,
    configOptions: baseOpts,
    permissionPolicy: "siyuan_readonly",
  });
  store.beginUserTurn("后台运行任务 A", undefined, undefined, undefined, undefined, undefined, "iso-A");

  // Session B switches to Claude Opus 5.5 / Low / Plan / Allow all
  store.setSessionInitialized({
    sessionId: "iso-B",
    resetMessages: true,
    configOptions: baseOpts,
    permissionPolicy: "siyuan_readonly",
  });
  store.updateConfigOptionValue("model", "claude-opus-5-5", "iso-B");
  store.updateConfigOptionValue("thought_level", "low", "iso-B");
  store.updateConfigOptionValue("mode", "plan", "iso-B");
  store.setSessionPermissionPolicy("allow_all", "iso-B");

  // Verify B has its own settings
  assert.equal(store.getState().sessionId, "iso-B");
  assert.equal(store.getState().permissionPolicy, "allow_all");
  assert.equal(store.getSessionConfigOptions("iso-B").find((o) => o.id === "model")?.currentValue, "claude-opus-5-5");
  assert.equal(store.getSessionConfigOptions("iso-B").find((o) => o.id === "mode")?.currentValue, "plan");

  // Verify A is 100% untouched while running in background!
  assert.equal(store.getSessionPermissionPolicy("iso-A"), "siyuan_readonly");
  assert.equal(store.getSessionConfigOptions("iso-A").find((o) => o.id === "model")?.currentValue, "gemini-4-neon");
  assert.equal(store.getSessionConfigOptions("iso-A").find((o) => o.id === "thought_level")?.currentValue, "high");
  assert.equal(store.getSessionConfigOptions("iso-A").find((o) => o.id === "mode")?.currentValue, "default");

  // Switching back to A reflects A's isolated state in projected UI state
  store.switchToSession("iso-A");
  assert.equal(store.getState().permissionPolicy, "siyuan_readonly");
  assert.equal(store.getState().configOptions.find((o) => o.id === "model")?.currentValue, "gemini-4-neon");
  assert.equal(store.getState().configOptions.find((o) => o.id === "mode")?.currentValue, "default");

  // Default policy clamps `allow_all` so brand-new Session C never silently inherits high-risk mode
  store.setDefaultPermissionPolicy("allow_all");
  store.setSessionInitialized({ sessionId: "iso-C", resetMessages: true, configOptions: baseOpts });
  assert.equal(store.getState().permissionPolicy, "siyuan_readonly");
});

test("v0.6.4: desktop notification policy respects focus, background sessions, duration threshold, and formatting", () => {
  assert.equal(normalizeDesktopNotificationMode("always"), "always");
  assert.equal(normalizeDesktopNotificationMode("off"), "off");
  assert.equal(normalizeDesktopNotificationMode("invalid"), "background_only");

  // Off never notifies
  assert.equal(
    shouldDispatchDesktopNotification({
      mode: "off",
      kind: "permission",
      windowFocused: false,
      isBackgroundSession: true,
      durationMs: 30_000,
    }),
    false,
  );

  // background_only: focused foreground session stays quiet
  assert.equal(
    shouldDispatchDesktopNotification({
      mode: "background_only",
      kind: "completed",
      windowFocused: true,
      isBackgroundSession: false,
      durationMs: 60_000,
    }),
    false,
  );
  assert.equal(
    shouldDispatchDesktopNotification({
      mode: "background_only",
      kind: "permission",
      windowFocused: true,
      isBackgroundSession: false,
    }),
    false,
  );

  // background_only: unfocused foreground completion requires >= 5s; short instant reply suppressed
  assert.equal(
    shouldDispatchDesktopNotification({
      mode: "background_only",
      kind: "completed",
      windowFocused: false,
      isBackgroundSession: false,
      durationMs: 2500,
    }),
    false,
  );
  assert.equal(
    shouldDispatchDesktopNotification({
      mode: "background_only",
      kind: "completed",
      windowFocused: false,
      isBackgroundSession: false,
      durationMs: 8000,
    }),
    true,
  );

  // background_only: concurrent background session ALWAYS notifies even while window is focused
  assert.equal(
    shouldDispatchDesktopNotification({
      mode: "background_only",
      kind: "completed",
      windowFocused: true,
      isBackgroundSession: true,
      durationMs: 1200,
    }),
    true,
  );

  // background_only: blocking permission / elicitation / error notify immediately when unfocused
  assert.equal(
    shouldDispatchDesktopNotification({
      mode: "background_only",
      kind: "permission",
      windowFocused: false,
      isBackgroundSession: false,
    }),
    true,
  );
  assert.equal(
    shouldDispatchDesktopNotification({
      mode: "background_only",
      kind: "elicitation",
      windowFocused: true,
      isBackgroundSession: true,
    }),
    true,
  );

  // always mode always notifies
  assert.equal(
    shouldDispatchDesktopNotification({
      mode: "always",
      kind: "completed",
      windowFocused: true,
      isBackgroundSession: false,
      durationMs: 500,
    }),
    true,
  );

  // Clean Chinese formatting strips markdown noise
  const doneMsg = formatDesktopNotificationContent({
    kind: "completed",
    sessionTitle: "论文精读",
    detail: "## 总结\n已整理完 **核心公式** 与 `代码`。",
  });
  assert.equal(doneMsg.title, "Antigravity · 已完成");
  assert.match(doneMsg.body, /「论文精读」/);
  assert.match(doneMsg.body, /核心公式/);
  assert.doesNotMatch(doneMsg.body, /##|\*\*/);

  const permMsg = formatDesktopNotificationContent({
    kind: "permission",
    sessionTitle: "新对话",
    headline: "创建思源文档",
    detail: "路径：/研究/报告",
  });
  assert.equal(permMsg.title, "Antigravity · 等待确认");
  assert.doesNotMatch(permMsg.body, /新对话/);
  assert.match(permMsg.body, /创建思源文档/);
});

test("v0.6.5: completed plan auto-clears on next turn, incomplete plan persists, dismiss works, and Artifact hints detect plans", () => {
  const store = new SessionStore();
  store.setSessionInitialized({ sessionId: "plan-life", resetMessages: true });

  // 1. Completed plan stays visible right after turn ends, then auto-clears on next user turn
  store.beginUserTurn("做一套计划");
  store.applySessionUpdate({
    sessionUpdate: "plan",
    entries: [
      { content: "步骤 1", status: "completed" },
      { content: "步骤 2", status: "completed" },
    ],
  });
  store.finishActiveTurn("completed");
  assert.equal(isPlanAllCompleted(store.getState().activePlan), true);
  assert.ok(store.getState().activePlan);

  store.beginUserTurn("聊个新话题");
  assert.equal(store.getState().activePlan, null);

  // 2. Incomplete plan persists into next turn until replaced or manually dismissed
  store.applySessionUpdate({
    sessionUpdate: "plan",
    entries: [
      { content: "步骤 A", status: "completed" },
      { content: "步骤 B", status: "in_progress" },
    ],
  });
  store.finishActiveTurn("cancelled");
  assert.equal(isPlanAllCompleted(store.getState().activePlan), false);

  store.beginUserTurn("继续把步骤 B 做完");
  assert.ok(store.getState().activePlan);

  store.dismissActivePlan();
  assert.equal(store.getState().activePlan, null);

  // 3. Artifact detection from tool_call & prose mentions
  const fromTool = detectTurnArtifactHints("已写好计划", [
    {
      toolCallId: "wf1",
      name: "write_file",
      title: "write_file",
      status: "completed",
      rawInput: {
        Path: "C:\\Users\\demo\\.gemini\\antigravity-cli\\brain\\sess-1\\implementation_plan.md",
        ArtifactMetadata: { Summary: "研究与撰写计划", RequestFeedback: true, UserFacing: true },
      },
    },
  ]);
  assert.equal(fromTool.length, 1);
  assert.equal(fromTool[0].fileName, "implementation_plan.md");
  assert.equal(fromTool[0].requestFeedback, true);

  const fromProse = detectTurnArtifactHints("执行计划已创建，可通过 /artifact 查看。");
  assert.equal(fromProse.length, 1);
  assert.equal(fromProse[0].fileName, "implementation_plan.md");

  assert.equal(formatArtifactTitle("implementation_plan.md"), "执行计划");
  assert.equal(formatArtifactTitle("report.md", "# 2026年12月AI数学进展\n正文"), "2026年12月AI数学进展");
});

test("v0.6.5a: markdownRenderer renders GitHub alerts ([!IMPORTANT]/[!NOTE]/etc.) and CJK punctuation-adjacent bold", () => {
  const alertMd = [
    "> [!IMPORTANT]",
    "> **严格的时间边界**",
    ">",
    "> 1. 第一条",
    "> 2. 第二条",
    "",
    "> [!NOTE]",
    "> 请确认以下选项。",
    "",
    "> 普通引用保持原样",
  ].join("\n");

  const html = renderMarkdownSafe(alertMd);
  assert.match(html, /class="agy-callout agy-callout-important"/);
  assert.match(html, /<span>重要<\/span>/);
  assert.doesNotMatch(html, /\[!IMPORTANT\]/);
  assert.match(html, /class="agy-callout agy-callout-note"/);
  assert.match(html, /<span>说明<\/span>/);
  assert.doesNotMatch(html, /\[!NOTE\]/);
  assert.match(html, /<blockquote>[\s\S]*普通引用保持原样[\s\S]*<\/blockquote>/);

  // CJK punctuation-adjacent bold cases that standard CommonMark rejects
  const cjkMd = [
    "研究所的**王虹（Hong Wang）**与不列颠",
    "仅在**“前置背景 / 12 月核验续集”**中简要交代",
    "默认采用**“数学实质与证明思路并重”**（面向读者），还是更偏重**科普/行业事件速览**？",
  ].join("\n\n");
  const cjkHtml = renderMarkdownSafe(cjkMd);
  assert.match(cjkHtml, /<strong>王虹（Hong Wang）<\/strong>/);
  assert.match(cjkHtml, /<strong>“前置背景 \/ 12 月核验续集”<\/strong>/);
  assert.match(cjkHtml, /<strong>“数学实质与证明思路并重”<\/strong>/);
  assert.match(cjkHtml, /<strong>科普\/行业事件速览<\/strong>/);
  assert.doesNotMatch(cjkHtml, /\*\*/);
});

test("v0.6.6: history replay restores persisted per-turn timestamps and never fabricates Date.now()", () => {
  const meta = new SessionMetadataCore();
  const t1User = Date.parse("2026-12-21T10:00:00Z");
  const t1Asst = Date.parse("2026-12-21T10:01:30Z");
  meta.setTurnTimestamps("s-hist", [{ userAt: t1User, assistantAt: t1Asst }]);
  assert.deepEqual(meta.getTurnTimestamps("s-hist"), [{ userAt: t1User, assistantAt: t1Asst }]);

  // Replay session WITH saved timestamps -> exact restoration
  const store = new SessionStore();
  store.setSessionInitialized({ sessionId: "s-hist", resetMessages: true });
  store.setSessionLoadingHistory(true, "s-hist");
  store.applySessionUpdate({ sessionUpdate: "user_message_chunk", content: { type: "text", text: "旧提问" } }, "s-hist");
  store.applySessionUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "旧回答" } }, "s-hist");
  // While loading, timestamps stay 0 (never Date.now())
  assert.equal(store.getState().messages[0].createdAt, 0);
  assert.equal(store.getState().messages[1].createdAt, 0);

  store.finalizeLoadedSession("s-hist", meta.getTurnTimestamps("s-hist"));
  assert.equal(store.getState().messages[0].createdAt, t1User);
  assert.equal(store.getState().messages[1].completedAt, t1Asst);

  // Replay external/unrecorded session WITHOUT saved timestamps -> stays 0 (never fakes "now")
  store.setSessionInitialized({ sessionId: "s-ext", resetMessages: true });
  store.setSessionLoadingHistory(true, "s-ext");
  store.applySessionUpdate({ sessionUpdate: "user_message_chunk", content: { type: "text", text: "外部提问" } }, "s-ext");
  store.applySessionUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "外部回答" } }, "s-ext");
  store.finalizeLoadedSession("s-ext", []);
  assert.equal(store.getState().messages[0].createdAt, 0);
  assert.equal(store.getState().messages[1].createdAt, 0);
  assert.equal(store.getState().messages[1].completedAt, undefined);

  // Migration on rewind & cleanup on delete
  assert.equal(meta.migrateSession("s-hist", "s-hist-rewound"), true);
  assert.deepEqual(meta.getTurnTimestamps("s-hist"), []);
  assert.deepEqual(meta.getTurnTimestamps("s-hist-rewound"), [{ userAt: t1User, assistantAt: t1Asst }]);
  meta.removeSession("s-hist-rewound");
  assert.deepEqual(meta.getTurnTimestamps("s-hist-rewound"), []);
});

test("v0.6.7: formatArtifactReviewPrompt builds clean default approval, guided execution, and revision prompts", () => {
  const art = { title: "执行计划", fileName: "implementation_plan.md" };
  assert.match(
    formatArtifactReviewPrompt({ artifact: art, action: "proceed" }),
    /已审阅并批准「执行计划（implementation_plan\.md）」，请直接按默认方案开始正式执行。/,
  );
  assert.match(
    formatArtifactReviewPrompt({ artifact: art, action: "proceed", feedback: "1 选深度，3 写入思源" }),
    /无需再次修改计划书，请直接按以下回答与偏好开始正式执行：\n\n1 选深度，3 写入思源/,
  );
  assert.match(
    formatArtifactReviewPrompt({ artifact: art, action: "revise", feedback: "关于「时间范围」：改为只看12月" }),
    /暂不开始正式执行，请仅根据以下反馈与修改意见修订「执行计划（implementation_plan\.md）」.*：\n\n关于「时间范围」：改为只看12月/,
  );
});

test("v0.6.8: rewind prefix persistence prevents pre-rewind history loss on reload, and wideMaxWidth resolves cleanly", () => {
  const meta = new SessionMetadataCore();
  const t1 = Date.parse("2026-12-21T10:00:00Z");
  const t2 = Date.parse("2026-12-21T10:02:00Z");
  meta.setRewindPrefix("rw-new", [
    { role: "user", text: "第一轮原提问", createdAt: t1 },
    { role: "assistant", text: "第一轮计划书回复", createdAt: t2, completedAt: t2 },
  ]);

  // Simulate reloading the rewound session where ACP only replays turn 2
  const store = new SessionStore();
  store.setSessionInitialized({ sessionId: "rw-new", resetMessages: true });
  store.setSessionLoadingHistory(true, "rw-new");
  store.applySessionUpdate(
    { sessionUpdate: "user_message_chunk", content: { type: "text", text: "第二轮执行指令" } },
    "rw-new",
  );
  store.applySessionUpdate(
    { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "第二轮执行结果" } },
    "rw-new",
  );
  store.finalizeLoadedSession("rw-new", [], meta.getRewindPrefix("rw-new"));

  const msgs = store.getState().messages;
  assert.equal(msgs.length, 4);
  assert.equal(msgs[0].text, "第一轮原提问");
  assert.equal(msgs[0].createdAt, t1);
  assert.equal(msgs[1].text, "第一轮计划书回复");
  assert.equal(msgs[2].text, "第二轮执行指令");
  assert.equal(msgs[3].text, "第二轮执行结果");

  // Rewind prefix migrates on chained rewinds and cleans up on delete
  assert.equal(meta.migrateSession("rw-new", "rw-newer"), true);
  assert.equal(meta.getRewindPrefix("rw-new").length, 0);
  assert.equal(meta.getRewindPrefix("rw-newer").length, 2);
  meta.removeSession("rw-newer");
  assert.equal(meta.getRewindPrefix("rw-newer").length, 0);

  // Wide max-width normalization & CSS resolution
  assert.equal(normalizeWideMaxWidth("1120"), "1120");
  assert.equal(normalizeWideMaxWidth("full"), "full");
  assert.equal(normalizeWideMaxWidth("invalid"), "960");
  assert.equal(resolveWideMaxWidthCss("960"), "960px");
  assert.equal(resolveWideMaxWidthCss("full"), "100%");
});

test("v0.6.9: detectTurnArtifactHints extracts exact filePath from brain file:/// links for cross-rewind artifacts", () => {
  const md =
    "执行计划已创建：[implementation_plan.md](file:///C:/Users/demo/.gemini/antigravity-cli/brain/e78ff9d3-151f-42ad-8da2-c889354a36a2/implementation_plan.md)（您也可以通过 `/artifact` 查看完整内容）。";
  const hints = detectTurnArtifactHints(md, []);
  assert.equal(hints.length, 1);
  assert.equal(hints[0].fileName, "implementation_plan.md");
  assert.equal(
    hints[0].filePath,
    "C:/Users/demo/.gemini/antigravity-cli/brain/e78ff9d3-151f-42ad-8da2-c889354a36a2/implementation_plan.md",
  );
  assert.equal(hints[0].requestFeedback, true);
});

test("v0.6.10: stageArtifactFeedbackDraft stages comments into composer without sending and deduplicates headers", () => {
  const art = { title: "执行计划", fileName: "implementation_plan.md" };
  const first = stageArtifactFeedbackDraft("", art, "1. 速览 2. 严格");
  assert.equal(first, "关于「执行计划（implementation_plan.md）」的反馈：\n1. 速览 2. 严格");

  // Second staging from the same artifact appends cleanly without duplicating the header
  const second = stageArtifactFeedbackDraft(first, art, "3. 不需要存入思源");
  assert.equal(
    second,
    "关于「执行计划（implementation_plan.md）」的反馈：\n1. 速览 2. 严格\n3. 不需要存入思源",
  );

  // Appending to an unrelated existing draft separates cleanly with a blank line
  const appended = stageArtifactFeedbackDraft("先补充一点背景", art, "请聚焦 12 月");
  assert.equal(
    appended,
    "先补充一点背景\n\n关于「执行计划（implementation_plan.md）」的反馈：\n请聚焦 12 月",
  );
});

test("v0.6.11: networkResilience computes bounded exponential backoff with jitter for reconnect and turn retries", () => {
  assert.equal(RECONNECT_POLICY.maxAttempts, 8);
  assert.equal(TURN_RETRY_POLICY.maxAttempts, 5);

  // Neutral rng=0.5 => exact base schedule
  assert.equal(computeBackoffDelayMs(RECONNECT_POLICY, 1, () => 0.5), 2_000);
  assert.equal(computeBackoffDelayMs(RECONNECT_POLICY, 4, () => 0.5), 15_000);
  assert.equal(computeBackoffDelayMs(RECONNECT_POLICY, 7, () => 0.5), 60_000);
  assert.equal(computeBackoffDelayMs(RECONNECT_POLICY, 12, () => 0.5), 60_000);

  // ±20% jitter bounds respected and capped at maxDelayMs
  assert.equal(computeBackoffDelayMs(TURN_RETRY_POLICY, 2, () => 0), 4_000);
  assert.equal(computeBackoffDelayMs(TURN_RETRY_POLICY, 2, () => 1), 6_000);
  assert.equal(computeBackoffDelayMs(TURN_RETRY_POLICY, 5, () => 1), 30_000);

  assert.match(
    formatReconnectStatusNotice({ attempt: 3, maxAttempts: 8, delayMs: 8_000 }),
    /将在 8 秒后自动重连（第 3\/8 次）/,
  );
  assert.match(
    formatReconnectStatusNotice({ attempt: 1, maxAttempts: 8, delayMs: 0, waitingForOnline: true }),
    /等待网络恢复后自动重连/,
  );
  assert.match(
    formatRetryCountdownNotice({
      category: "transient_upstream",
      attempt: 2,
      maxAttempts: 5,
      delayMs: 5_000,
    }),
    /服务暂时繁忙，将在 5 秒后自动重试（第 2\/5 次）/,
  );
});

test("v0.6.11: networkResilience classifies retryable vs fatal errors and enforces tool/output safety gate", () => {
  assert.equal(classifyAcpError(new Error("fetch failed: ECONNRESET")), "transient_network");
  assert.equal(classifyAcpError(new Error("proxy connection timed out")), "transient_network");
  assert.equal(classifyAcpError(new Error("HTTP 429 Too Many Requests")), "transient_upstream");
  assert.equal(classifyAcpError(new Error("503 Service Unavailable")), "transient_upstream");
  assert.equal(classifyAcpError({ code: -32000, message: "Authentication required" }), "auth");
  assert.equal(classifyAcpError({ name: "AbortError", message: "aborted" }), "cancelled");
  assert.equal(classifyAcpError(new Error("400 Invalid argument: bad schema")), "non_retryable");

  assert.equal(isRetryableErrorCategory("transient_network"), true);
  assert.equal(isRetryableErrorCategory("transient_upstream"), true);
  assert.equal(isRetryableErrorCategory("auth"), false);
  assert.equal(isRetryableErrorCategory("cancelled"), false);
  assert.equal(isRetryableErrorCategory("non_retryable"), false);

  // Safety gate: allow auto-retry ONLY when no tools ran and no visible answer was streamed
  assert.equal(canSafelyAutoRetryTurn({ toolCalls: [], text: "" }), true);
  assert.equal(canSafelyAutoRetryTurn({ toolCalls: [], text: "   \n" }), true);
  assert.equal(canSafelyAutoRetryTurn({ toolCalls: [], text: "已经输出一半的内容" }), false);
  assert.equal(
    canSafelyAutoRetryTurn({
      toolCalls: [{ toolCallId: "t1", title: "创建文档", status: "completed" }],
      text: "",
    }),
    false,
  );
});

test("v0.7.0: authService parses agy login --status, plugin list JSON, and onboarding issues accurately", () => {
  const signedIn = parseAgyLoginStatus("Signed in as alice@example.com (Google OAuth).\n", "", 0);
  assert.equal(signedIn.signedIn, true);
  assert.equal(signedIn.accountEmail, "alice@example.com");
  assert.equal(signedIn.authType, "Google OAuth");

  const signedOut = parseAgyLoginStatus("Not signed in.", "", 1);
  assert.equal(signedOut.signedIn, false);
  assert.equal(signedOut.accountEmail, undefined);

  const pluginsWithSiYuan = parseAgyPluginListJson(
    JSON.stringify([
      { name: "gdrive", enabled: true },
      { name: "siyuan", enabled: true, mcpServers: ["workspace"] },
    ]),
  );
  assert.equal(pluginsWithSiYuan.siyuanMcpInstalled, true);
  assert.equal(pluginsWithSiYuan.siyuanMcpEnabled, true);
  assert.equal(pluginsWithSiYuan.pluginCount, 2);

  const pluginsWithout = parseAgyPluginListJson(JSON.stringify([{ name: "gdrive", enabled: true }]));
  assert.equal(pluginsWithout.siyuanMcpInstalled, false);
  assert.equal(pluginsWithout.siyuanMcpEnabled, false);

  assert.equal(classifyOnboardingIssue({ code: "ENOENT", message: "spawn agy ENOENT" }), "missing_agy");
  assert.equal(classifyOnboardingIssue({ code: -32000, message: "Authentication required" }), "auth_required");
  assert.equal(classifyOnboardingIssue(new Error("503 Service Unavailable")), null);
});

test("v0.7.0: custom quick prompts support add/update/delete while protecting built-in presets", () => {
  let list = normalizeCustomQuickPrompts([
    { id: "generate-doc", title: "碰撞ID", prompt: "不应覆盖内置ID" },
    { id: "c1", title: "  学术润色  ", prompt: "  请润色为学术英文  " },
    { id: "empty", title: "", prompt: "忽略" },
  ]);
  assert.equal(list.length, 2);
  assert.notEqual(list[0].id, "generate-doc");
  assert.equal(list[1].title, "学术润色");

  list = addCustomQuickPrompt(list, { title: "周报提炼", prompt: "整理本周工作要点" });
  assert.equal(list.length, 3);
  const addedId = list[2].id;

  list = updateCustomQuickPrompt(list, addedId, { title: "周报汇总", prompt: "汇总本周进展" });
  assert.equal(list[2].title, "周报汇总");

  // Built-in preset ID cannot be deleted or modified
  const afterAttemptBuiltinDel = deleteCustomQuickPrompt(list, QUICK_PROMPTS[0].id);
  assert.equal(afterAttemptBuiltinDel.length, 3);

  const afterCustomDel = deleteCustomQuickPrompt(list, addedId);
  assert.equal(afterCustomDel.length, 2);

  const merged = mergeQuickPrompts(afterCustomDel);
  assert.equal(merged.length, QUICK_PROMPTS.length + 2);
  assert.equal(merged[0].isCustom, false);
  assert.equal(merged[merged.length - 1].isCustom, true);
});

test("v1.0.1: workspace path containment blocks traversal, sibling-prefix, drive mismatch, and symlink escapes", () => {
  const roots = normalizeWorkspaceDirs(["D:\\work\\repo\\", "d:/work/repo", "D:\\work\\docs"]);
  assert.deepEqual(roots, ["D:\\work\\repo", "D:\\work\\docs"]);
  assert.equal(formatWorkspaceFolderName("D:\\work\\repo\\"), "repo");
  assert.equal(formatWorkspaceFolderName("C:\\"), "C:\\");

  // Inside workspace (Windows case-insensitive, mixed slashes, relative path)
  assert.equal(isPathWithinWorkspace("d:/work/repo/src/index.ts", "D:\\work\\repo"), true);
  assert.equal(isPathWithinWorkspace("D:\\work\\repo", "D:\\work\\repo"), true);
  assert.equal(isPathWithinAnyWorkspace("src/app.ts", roots), true);
  assert.equal(isPathWithinAnyWorkspace("D:\\work\\docs\\notes.md", roots), true);

  // Escapes: sibling prefix, parent traversal, drive mismatch
  assert.equal(isPathWithinWorkspace("D:\\work\\repo-evil\\secret.txt", "D:\\work\\repo"), false);
  assert.equal(isPathWithinWorkspace("D:\\work\\repo\\..\\secret.txt", "D:\\work\\repo"), false);
  assert.equal(isPathWithinWorkspace("..\\secret.txt", "D:\\work\\repo"), false);
  assert.equal(isPathWithinWorkspace("C:\\work\\repo\\a.txt", "D:\\work\\repo"), false);

  // POSIX paths
  assert.equal(isPathWithinWorkspace("/home/demo/proj/a/b.ts", "/home/demo/proj"), true);
  assert.equal(isPathWithinWorkspace("/home/demo/proj2/a.ts", "/home/demo/proj"), false);
  assert.equal(isPathWithinWorkspace("/home/demo/proj/../etc/passwd", "/home/demo/proj"), false);

  // Symlink escape detection via resolveRealPath
  const fakeRealPath = (p) =>
    p.toLowerCase().includes("linked-out") ? "C:\\Users\\demo\\secrets\\key.txt" : p;
  assert.equal(
    isPathWithinWorkspace("D:\\work\\repo\\linked-out\\key.txt", "D:\\work\\repo", {
      resolveRealPath: fakeRealPath,
    }),
    false,
  );
});

test("v1.0.1: Read-only and Read/Write dynamically scope to mounted workspaces and degrade strictly when empty", () => {
  const ws = ["D:\\work\\project"];
  const readInside = {
    name: "read_file",
    kind: "read",
    rawInput: { Path: "D:\\work\\project\\src\\app.ts" },
  };
  const grepInside = {
    name: "grep_search",
    kind: "search",
    rawInput: { SearchPath: "D:\\work\\project\\src" },
  };
  const readOutside = {
    name: "read_file",
    kind: "read",
    rawInput: { Path: "D:\\work\\other\\secret.txt" },
  };
  const writeInside = {
    name: "write_file",
    kind: "edit",
    rawInput: { Path: "D:\\work\\project\\README.md", Content: "hi" },
  };
  const writeOutside = {
    name: "write_file",
    kind: "edit",
    rawInput: { Path: "D:\\work\\other\\hack.md", Content: "no" },
  };
  const moveEscape = {
    name: "move_file",
    kind: "move",
    rawInput: { SourcePath: "D:\\work\\project\\a.md", DestinationPath: "D:\\work\\outside\\a.md" },
  };
  const shellInside = {
    name: "run_command",
    kind: "execute",
    rawInput: { CommandLine: "dir", Cwd: "D:\\work\\project" },
  };
  const externalMcp = {
    name: "call_mcp_tool",
    kind: "read",
    rawInput: { ServerName: "other_mcp", ToolName: "read", Arguments: { path: "D:\\work\\project\\a.md" } },
  };
  const siyuanWrite = {
    name: "call_mcp_tool",
    rawInput: { ServerName: "siyuan_workspace", ToolName: "document", Arguments: { action: "create" } },
  };
  const noPathFs = {
    name: "write_file",
    kind: "edit",
    rawInput: { Content: "missing path" },
  };

  // Without workspace folders -> strictly SiYuan-only (no local workspace auto-approval)
  assert.equal(shouldAutoApproveToolCall("siyuan_readwrite", siyuanWrite, false, []), true);
  assert.equal(shouldAutoApproveToolCall("siyuan_readwrite", writeInside, false, []), false);
  assert.equal(shouldAutoApproveToolCall("siyuan_readonly", readInside, false, []), false);
  assert.equal(isWorkspaceFilesystemToolCall(writeInside, []), false);
  assert.equal(isWorkspaceReadOnlyToolCall(readInside, []), false);

  // Read-only with workspace folders -> approves inside-workspace reads ONLY; blocks writes/outside/shell/MCP
  assert.equal(shouldAutoApproveToolCall("siyuan_readonly", readInside, false, ws), true);
  assert.equal(shouldAutoApproveToolCall("siyuan_readonly", grepInside, false, ws), true);
  assert.equal(shouldAutoApproveToolCall("siyuan_readonly", readOutside, false, ws), false);
  assert.equal(shouldAutoApproveToolCall("siyuan_readonly", writeInside, false, ws), false);
  assert.equal(shouldAutoApproveToolCall("siyuan_readonly", shellInside, false, ws), false);
  assert.equal(shouldAutoApproveToolCall("siyuan_readonly", externalMcp, false, ws), false);

  // Read/Write with workspace folders -> approves SiYuan + inside-workspace R/W ONLY
  assert.equal(shouldAutoApproveToolCall("siyuan_readwrite", siyuanWrite, false, ws), true);
  assert.equal(shouldAutoApproveToolCall("siyuan_readwrite", readInside, false, ws), true);
  assert.equal(shouldAutoApproveToolCall("siyuan_readwrite", writeInside, false, ws), true);
  assert.equal(shouldAutoApproveToolCall("siyuan_readwrite", writeOutside, false, ws), false);
  assert.equal(shouldAutoApproveToolCall("siyuan_readwrite", moveEscape, false, ws), false);
  assert.equal(shouldAutoApproveToolCall("siyuan_readwrite", shellInside, false, ws), false);
  assert.equal(shouldAutoApproveToolCall("siyuan_readwrite", externalMcp, false, ws), false);
  assert.equal(shouldAutoApproveToolCall("siyuan_readwrite", noPathFs, false, ws), false);

  // Ask all always prompts
  assert.equal(shouldAutoApproveToolCall("ask_all", readInside, false, ws), false);
  assert.equal(shouldAutoApproveToolCall("ask_all", writeInside, false, ws), false);

  // Dynamic policy labels & descriptions
  assert.equal(getPermissionPolicyDisplay("siyuan_readwrite", false).shortLabel, "Read/Write");
  assert.equal(getPermissionPolicyDisplay("siyuan_readwrite", true).shortLabel, "Read/Write");
  assert.match(getPermissionPolicyDisplay("siyuan_readwrite", false).description, /思源读写/);
  assert.match(getPermissionPolicyDisplay("siyuan_readwrite", true).description, /思源与工作区读写/);
  assert.equal(getPermissionPolicyDisplay("siyuan_readonly", false).shortLabel, "Read-only");
  assert.match(getPermissionPolicyDisplay("siyuan_readonly", false).description, /思源只读/);
  assert.match(getPermissionPolicyDisplay("siyuan_readonly", true).description, /思源与工作区只读/);
});

test("v1.0.1: per-session workspaceDirs stay isolated across concurrent sessions and persist in metadata", () => {
  const store = new SessionStore();
  store.setDefaultWorkspaceDirs(["D:\\work\\default-proj"]);

  store.setSessionInitialized({ sessionId: "s-ws-a", resetMessages: true });
  assert.deepEqual(store.getState().workspaceDirs, ["D:\\work\\default-proj"]);

  // Mount a second folder strictly on session A
  store.setSessionWorkspaceDirs(["D:\\work\\default-proj", "D:\\work\\extra"], "s-ws-a");
  assert.deepEqual(store.getSessionWorkspaceDirs("s-ws-a"), [
    "D:\\work\\default-proj",
    "D:\\work\\extra",
  ]);

  // Create session B with no workspace folder ("不使用工作文件夹")
  store.setSessionInitialized({ sessionId: "s-ws-b", resetMessages: true, workspaceDirs: [] });
  assert.deepEqual(store.getState().workspaceDirs, []);
  // Session A remains untouched
  assert.deepEqual(store.getSessionWorkspaceDirs("s-ws-a"), [
    "D:\\work\\default-proj",
    "D:\\work\\extra",
  ]);

  // Rewind preserves session workspaces
  store.switchToSession("s-ws-a");
  store.setSessionInitialized({ sessionId: "s-ws-a2", resetMessages: false });
  assert.deepEqual(store.getState().workspaceDirs, ["D:\\work\\default-proj", "D:\\work\\extra"]);

  // Metadata core persistence, migration, and removal
  const meta = new SessionMetadataCore();
  meta.setWorkspaceDirs("s-ws-a", ["D:\\work\\default-proj", "D:\\work\\extra"]);
  const snap = meta.getSnapshot();
  const meta2 = new SessionMetadataCore();
  meta2.loadSnapshot(snap);
  assert.deepEqual(meta2.getWorkspaceDirs("s-ws-a"), ["D:\\work\\default-proj", "D:\\work\\extra"]);
  assert.equal(meta2.migrateSession("s-ws-a", "s-ws-a2"), true);
  assert.deepEqual(meta2.getWorkspaceDirs("s-ws-a"), []);
  assert.deepEqual(meta2.getWorkspaceDirs("s-ws-a2"), ["D:\\work\\default-proj", "D:\\work\\extra"]);
  meta2.removeSession("s-ws-a2");
  assert.deepEqual(meta2.getWorkspaceDirs("s-ws-a2"), []);

  // Sanitizer strips mid-session workspace sync tags on history replay
  assert.equal(
    sanitizeReplayedUserText(
      "<session_workspace_folders>\n更新工作文件夹\n</session_workspace_folders>\n\n帮我看一下 src",
    ),
    "帮我看一下 src",
  );
});
