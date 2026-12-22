/**
 * Stage 2 Smoke Test: Verify real `agy acp` stdio JSON-RPC communication
 * using `@agentclientprotocol/sdk` without GEMINI_API_KEY (using cached Google OAuth).
 */
import * as acp from "@agentclientprotocol/sdk";
import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import path from "node:path";
import os from "node:os";
import fs from "node:fs";

function resolveAgyBinary() {
  const defaultBin = path.join(os.homedir(), ".gemini", "bin", process.platform === "win32" ? "agy.exe" : "agy");
  if (fs.existsSync(defaultBin)) return defaultBin;
  return process.platform === "win32" ? "agy.exe" : "agy";
}

async function main() {
  const agyBin = resolveAgyBinary();
  const safeCwd = path.join(os.tmpdir(), "siyuan-antigravity-smoke");
  fs.mkdirSync(safeCwd, { recursive: true });

  console.log(`[smoke] Spawning: ${agyBin} acp`);
  console.log(`[smoke] CWD: ${safeCwd}`);

  const proc = spawn(agyBin, ["acp"], {
    cwd: safeCwd,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });

  proc.stderr.on("data", (chunk) => {
    process.stderr.write(`[agy stderr] ${chunk.toString("utf8")}`);
  });

  const output = Writable.toWeb(proc.stdin);
  const input = Readable.toWeb(proc.stdout);
  const stream = acp.ndJsonStream(output, input);

  const seenUpdateTypes = new Set();
  const updateSamples = {};
  let textReply = "";

  const app = acp.client({ name: "siyuan-antigravity-smoke" })
    .onRequest("session/request_permission", async ({ params }) => {
      console.log("\n[smoke] Received permission request:", JSON.stringify(params, null, 2));
      const allowOption =
        params.options?.find((o) => o.kind === "allow_once" || o.kind === "allow_always") ||
        params.options?.[0];
      return {
        outcome: allowOption
          ? { outcome: "selected", optionId: allowOption.optionId }
          : { outcome: "cancelled" },
      };
    })
    .onNotification("session/update", ({ params }) => {
      const update = params.update;
      const type = update?.sessionUpdate ?? "unknown";
      seenUpdateTypes.add(type);
      if (!updateSamples[type]) {
        updateSamples[type] = update;
      }
      if (type === "agent_message_chunk" && update.content?.type === "text") {
        textReply += update.content.text;
        process.stdout.write(update.content.text);
      } else if (type === "tool_call") {
        console.log(`\n[smoke] tool_call: ${update.title || update.toolCallId} (${update.status || ""})`);
      }
    });

  const connection = app.connect(stream);

  try {
    console.log("[smoke] Sending initialize...");
    const initRes = await connection.agent.request("initialize", {
      protocolVersion: acp.PROTOCOL_VERSION,
      clientCapabilities: {},
      clientInfo: { name: "siyuan-antigravity-smoke", version: "0.1.0" },
    });
    console.log("[smoke] initialize response:", JSON.stringify(initRes, null, 2));

    console.log("[smoke] Sending session/new...");
    const sessionRes = await connection.agent.request("session/new", {
      cwd: safeCwd,
      mcpServers: [],
    });
    console.log("[smoke] session/new response:", JSON.stringify(sessionRes, null, 2));

    console.log("[smoke] Sending session/list (checking support)...");
    try {
      const listRes = await connection.agent.request("session/list", {});
      console.log("[smoke] session/list count:", listRes?.sessions?.length ?? 0);
    } catch (err) {
      console.log("[smoke] session/list error:", err?.message || err);
    }

    console.log("\n[smoke] Sending prompt to test SiYuan MCP connectivity...");
    const promptRes = await connection.agent.request("session/prompt", {
      sessionId: sessionRes.sessionId,
      prompt: [
        {
          type: "text",
          text: "请调用思源 MCP 工具获取思源当前版本和笔记本数量，用一句话简洁回复即可。",
        },
      ],
    });

    console.log("\n\n[smoke] session/prompt response:", JSON.stringify(promptRes, null, 2));
    console.log("[smoke] Seen sessionUpdate types:", [...seenUpdateTypes]);
    console.log("[smoke] Update payload samples:", JSON.stringify(updateSamples, null, 2));
  } finally {
    connection.close();
    proc.kill();
  }
}

main().catch((err) => {
  console.error("[smoke] FAILED:", err);
  process.exit(1);
});
