import { isElectronDesktop, loadNodeModules, resolveAgyBinary } from "./nodeRuntime.ts";

export type OnboardingIssueKind = "missing_agy" | "auth_required";

export interface AgyLoginStatusResult {
  signedIn: boolean;
  accountEmail?: string;
  authType?: string;
  rawOutput: string;
}

export interface AgyPluginCheckResult {
  siyuanMcpInstalled: boolean;
  siyuanMcpEnabled: boolean;
  pluginCount: number;
}

export interface AgyEnvironmentReport {
  desktopSupported: boolean;
  agyFound: boolean;
  agyBinary: string;
  agyVersion?: string;
  loginStatus: AgyLoginStatusResult;
  pluginCheck: AgyPluginCheckResult;
  checkedAt: number;
}

export interface InteractiveLoginHandle {
  promise: Promise<{ ok: boolean; cancelled?: boolean; message: string }>;
  cancel: () => void;
}

/**
 * Parses `agy login --status` output (pure, unit-testable).
 * Example stdout: `Signed in as user@gmail.com (Google OAuth).`
 */
export function parseAgyLoginStatus(
  stdout: string,
  stderr = "",
  exitCode = 0,
): AgyLoginStatusResult {
  const combined = `${stdout || ""}\n${stderr || ""}`.trim();
  if (exitCode !== 0 || /not signed in|not logged in|unauthenticated|authentication required/i.test(combined)) {
    return {
      signedIn: false,
      rawOutput: combined,
    };
  }
  const emailMatch = combined.match(/Signed in as\s+([^\s()]+@[^\s()]+)(?:\s*\(([^)]+)\))?/i);
  if (emailMatch) {
    return {
      signedIn: true,
      accountEmail: emailMatch[1],
      authType: emailMatch[2]?.trim(),
      rawOutput: combined,
    };
  }
  const typeMatch = combined.match(/\(([^)]+)\)/);
  const looksSignedIn = exitCode === 0 && /signed in|logged in|authenticated|oauth|api key/i.test(combined);
  return {
    signedIn: looksSignedIn,
    authType: typeMatch?.[1]?.trim(),
    rawOutput: combined,
  };
}

/**
 * Parses `agy plugin list --json` output to check whether the official SiYuan MCP plugin is enabled.
 */
export function parseAgyPluginListJson(stdout: string): AgyPluginCheckResult {
  try {
    const parsed = JSON.parse(stdout || "[]");
    if (!Array.isArray(parsed)) {
      return { siyuanMcpInstalled: false, siyuanMcpEnabled: false, pluginCount: 0 };
    }
    const siyuan = parsed.find(
      (p: any) =>
        p &&
        typeof p === "object" &&
        (String(p.name || "").toLowerCase() === "siyuan" ||
          (Array.isArray(p.mcpServers) &&
            p.mcpServers.some((m: unknown) => String(m || "").toLowerCase().includes("siyuan")))),
    );
    return {
      siyuanMcpInstalled: Boolean(siyuan),
      siyuanMcpEnabled: Boolean(siyuan && siyuan.enabled !== false),
      pluginCount: parsed.length,
    };
  } catch {
    return { siyuanMcpInstalled: false, siyuanMcpEnabled: false, pluginCount: 0 };
  }
}

/**
 * Determines whether a connection error maps to an actionable first-run onboarding state.
 */
export function classifyOnboardingIssue(
  err: unknown,
  stderrTail = "",
): OnboardingIssueKind | null {
  const obj = err && typeof err === "object" ? (err as Record<string, any>) : null;
  const code = obj?.code;
  const rawMsg = typeof obj?.message === "string" ? obj.message : String(err ?? "");
  const combined = `${rawMsg}\n${stderrTail}`.trim();

  if (
    code === "ENOENT" ||
    /\bENOENT\b|未找到\s*agy|cannot find|not recognized as an internal or external command|command not found/i.test(
      combined,
    )
  ) {
    return "missing_agy";
  }

  if (
    code === -32000 ||
    /\b(authentication required|unauthenticated|not logged in|not signed in|login required|尚未登录)\b/i.test(
      combined,
    )
  ) {
    return "auth_required";
  }

  return null;
}

function execAgyShort(
  agyBin: string,
  args: string[],
  timeoutMs = 8_000,
): Promise<{ exitCode: number; stdout: string; stderr: string; enoent?: boolean }> {
  const { cp } = loadNodeModules();
  return new Promise((resolve) => {
    cp.execFile(
      agyBin,
      args,
      {
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 512 * 1024,
      },
      (err: any, stdout: string | Buffer, stderr: string | Buffer) => {
        const outStr = String(stdout || "");
        const errStr = String(stderr || "");
        if (err) {
          const isEnoent = err.code === "ENOENT" || /ENOENT/i.test(String(err.message || ""));
          resolve({
            exitCode: typeof err.code === "number" ? err.code : 1,
            stdout: outStr,
            stderr: errStr || String(err.message || ""),
            enoent: isEnoent,
          });
          return;
        }
        resolve({ exitCode: 0, stdout: outStr, stderr: errStr });
      },
    );
  });
}

/**
 * Inspects local `agy` availability, Google login status, and SiYuan MCP plugin status (read-only).
 */
export async function checkAgyEnvironment(configuredAgyPath?: string): Promise<AgyEnvironmentReport> {
  const checkedAt = Date.now();
  if (!isElectronDesktop()) {
    return {
      desktopSupported: false,
      agyFound: false,
      agyBinary: "",
      loginStatus: { signedIn: false, rawOutput: "仅思源桌面端支持本机 agy 检测" },
      pluginCheck: { siyuanMcpInstalled: false, siyuanMcpEnabled: false, pluginCount: 0 },
      checkedAt,
    };
  }

  const agyBin = resolveAgyBinary(configuredAgyPath);
  const [loginRes, pluginRes] = await Promise.all([
    execAgyShort(agyBin, ["login", "--status"], 8_000),
    execAgyShort(agyBin, ["plugin", "list", "--json"], 8_000),
  ]);

  const agyFound = !loginRes.enoent && !pluginRes.enoent;
  const loginStatus = agyFound
    ? parseAgyLoginStatus(loginRes.stdout, loginRes.stderr, loginRes.exitCode)
    : { signedIn: false, rawOutput: "未找到 agy 可执行文件" };
  const pluginCheck = agyFound && pluginRes.exitCode === 0
    ? parseAgyPluginListJson(pluginRes.stdout)
    : { siyuanMcpInstalled: false, siyuanMcpEnabled: false, pluginCount: 0 };

  return {
    desktopSupported: true,
    agyFound,
    agyBinary: agyBin,
    loginStatus,
    pluginCheck,
    checkedAt,
  };
}

/**
 * Spawns `agy login` so the user's system default browser opens Google OAuth sign-in automatically.
 * Returns a cancellable handle; resolves when sign-in succeeds, fails, times out, or is cancelled.
 */
export function startAgyInteractiveLogin(
  configuredAgyPath?: string,
  timeoutMs = 180_000,
): InteractiveLoginHandle {
  if (!isElectronDesktop()) {
    return {
      promise: Promise.resolve({ ok: false, message: "仅思源桌面端支持一键登录。" }),
      cancel: () => {},
    };
  }

  const { cp } = loadNodeModules();
  const agyBin = resolveAgyBinary(configuredAgyPath);
  let cancelled = false;
  let settled = false;
  let proc: ReturnType<typeof cp.spawn> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let resolveFn!: (v: { ok: boolean; cancelled?: boolean; message: string }) => void;

  const finish = (result: { ok: boolean; cancelled?: boolean; message: string }) => {
    if (settled) return;
    settled = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    resolveFn(result);
  };

  const promise = new Promise<{ ok: boolean; cancelled?: boolean; message: string }>((resolve) => {
    resolveFn = resolve;
    try {
      proc = cp.spawn(agyBin, ["login"], {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (err: any) {
      finish({ ok: false, message: `无法启动 ${agyBin} login：${err?.message || err}` });
      return;
    }

    let output = "";
    const appendOut = (chunk: Buffer) => {
      output = (output + chunk.toString("utf8")).slice(-2000);
    };
    proc.stdout?.on("data", appendOut);
    proc.stderr?.on("data", appendOut);

    proc.on("error", (err: any) => {
      if (cancelled) {
        finish({ ok: false, cancelled: true, message: "已取消登录" });
      } else {
        finish({ ok: false, message: `启动登录失败：${err?.message || err}` });
      }
    });

    proc.on("exit", (code: number | null) => {
      if (cancelled) {
        finish({ ok: false, cancelled: true, message: "已取消登录" });
      } else if (code === 0) {
        finish({ ok: true, message: "Google 账号登录成功" });
      } else {
        const tail = output.trim().split(/\r?\n/).slice(-2).join(" ").trim();
        finish({
          ok: false,
          message: tail ? `登录未完成：${tail}` : `登录进程退出 (code=${code ?? "null"})`,
        });
      }
    });

    timer = setTimeout(() => {
      if (!settled) {
        try {
          proc?.kill();
        } catch {
          // ignore
        }
        finish({ ok: false, message: "等待浏览器登录超时（3 分钟），可重试或在终端运行 `agy login`" });
      }
    }, timeoutMs);
  });

  return {
    promise,
    cancel: () => {
      cancelled = true;
      try {
        proc?.kill();
      } catch {
        // ignore
      }
      finish({ ok: false, cancelled: true, message: "已取消登录" });
    },
  };
}

/**
 * Signs out the current local `agy` credentials via `agy logout` (used for account switching).
 */
export async function runAgyLogout(
  configuredAgyPath?: string,
): Promise<{ ok: boolean; message: string }> {
  if (!isElectronDesktop()) {
    return { ok: false, message: "仅思源桌面端支持退出登录。" };
  }
  const agyBin = resolveAgyBinary(configuredAgyPath);
  const res = await execAgyShort(agyBin, ["logout"], 10_000);
  if (res.exitCode === 0) {
    return { ok: true, message: "已退出当前 Google 账号" };
  }
  return {
    ok: false,
    message: (res.stderr || res.stdout || "退出登录失败").trim(),
  };
}
