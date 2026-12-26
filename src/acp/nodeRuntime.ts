import type { ChildProcessWithoutNullStreams } from "node:child_process";

interface NodeModules {
  cp: typeof import("node:child_process");
  fs: typeof import("node:fs");
  path: typeof import("node:path");
  os: typeof import("node:os");
}

function getWindowRequire(): ((id: string) => any) | null {
  if (typeof window !== "undefined" && typeof (window as any).require === "function") {
    return (window as any).require;
  }
  return null;
}

export function isElectronDesktop(): boolean {
  return getWindowRequire() !== null;
}

export function loadNodeModules(): NodeModules {
  const req = getWindowRequire();
  if (!req) {
    throw new Error("Node.js runtime unavailable: this plugin requires SiYuan Desktop (Electron).");
  }
  return {
    cp: req("child_process"),
    fs: req("fs"),
    path: req("path"),
    os: req("os"),
  };
}

export function resolveAgyBinary(customPath?: string): string {
  const { fs, path, os } = loadNodeModules();
  const trimmed = (customPath || "").trim();
  if (trimmed) {
    return trimmed;
  }
  const exeName = process.platform === "win32" ? "agy.exe" : "agy";
  const candidate = path.join(os.homedir(), ".gemini", "bin", exeName);
  if (fs.existsSync(candidate)) {
    return candidate;
  }
  return exeName;
}

export function detectAgyBinaryStatus(customPath?: string): {
  resolvedPath: string;
  foundOnDisk: boolean;
  source: "custom" | "default_dir" | "path_fallback" | "unavailable";
} {
  if (!isElectronDesktop()) {
    return { resolvedPath: "", foundOnDisk: false, source: "unavailable" };
  }
  try {
    const { fs, path, os } = loadNodeModules();
    const trimmed = (customPath || "").trim();
    if (trimmed) {
      return {
        resolvedPath: trimmed,
        foundOnDisk: fs.existsSync(trimmed),
        source: "custom",
      };
    }
    const exeName = process.platform === "win32" ? "agy.exe" : "agy";
    const candidate = path.join(os.homedir(), ".gemini", "bin", exeName);
    if (fs.existsSync(candidate)) {
      return { resolvedPath: candidate, foundOnDisk: true, source: "default_dir" };
    }
    const pathDirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
    for (const dir of pathDirs) {
      const full = path.join(dir, exeName);
      if (fs.existsSync(full)) {
        return { resolvedPath: full, foundOnDisk: true, source: "path_fallback" };
      }
    }
    return { resolvedPath: exeName, foundOnDisk: false, source: "path_fallback" };
  } catch {
    return { resolvedPath: "", foundOnDisk: false, source: "unavailable" };
  }
}

export function getIsolatedTempWorkingDir(): string {
  const { path, os } = loadNodeModules();
  return path.join(os.tmpdir(), "siyuan-antigravity-workspace");
}

export function resolveSafeWorkingDir(customDir?: string): string {
  const { fs } = loadNodeModules();
  const trimmed = (customDir || "").trim();
  const target = trimmed || getIsolatedTempWorkingDir();
  fs.mkdirSync(target, { recursive: true });
  return target;
}

export function isExistingDirectory(dirPath: string): boolean {
  if (!dirPath || !dirPath.trim() || !isElectronDesktop()) return false;
  try {
    const { fs } = loadNodeModules();
    return fs.statSync(dirPath.trim()).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Resolves symlinks along the longest existing ancestor of `targetPath` so symlink escapes
 * are detected even when `targetPath` itself does not exist yet (e.g. `write_file`).
 */
export function resolveRealPathSafe(targetPath: string): string {
  if (!targetPath || !isElectronDesktop()) return targetPath;
  try {
    const { fs, path } = loadNodeModules();
    const resolved = path.resolve(targetPath);
    const trailing: string[] = [];
    let cur = resolved;
    while (true) {
      try {
        const real = typeof fs.realpathSync.native === "function"
          ? fs.realpathSync.native(cur)
          : fs.realpathSync(cur);
        return trailing.length > 0 ? path.join(real, ...trailing.reverse()) : real;
      } catch {
        const parent = path.dirname(cur);
        if (parent === cur) {
          return resolved;
        }
        trailing.push(path.basename(cur));
        cur = parent;
      }
    }
  } catch {
    return targetPath;
  }
}

/**
 * Opens the native OS directory picker in SiYuan Electron Desktop.
 * Returns the chosen absolute folder path, `null` when cancelled, or throws if unsupported.
 */
export async function pickLocalDirectory(defaultPath?: string): Promise<string | null> {
  const req = getWindowRequire();
  if (!req) {
    throw new Error("仅思源桌面端支持选择本机文件夹");
  }
  const dialogOptions: Record<string, unknown> = {
    title: "选择工作文件夹",
    properties: ["openDirectory", "createDirectory"],
  };
  if (defaultPath && defaultPath.trim() && isExistingDirectory(defaultPath)) {
    dialogOptions.defaultPath = defaultPath.trim();
  }

  // 1. Primary path: SiYuan Desktop's built-in `siyuan-get` -> `showOpenDialog` IPC handler
  try {
    const electron = req("electron");
    if (electron?.ipcRenderer && typeof electron.ipcRenderer.invoke === "function") {
      const res = await electron.ipcRenderer.invoke("siyuan-get", {
        cmd: "showOpenDialog",
        ...dialogOptions,
      });
      if (res && typeof res === "object") {
        if (res.canceled) return null;
        if (Array.isArray(res.filePaths) && typeof res.filePaths[0] === "string" && res.filePaths[0]) {
          return res.filePaths[0];
        }
        return null;
      }
    }
  } catch {
    // fallback to @electron/remote below
  }

  // 2. Fallback: @electron/remote dialog (supported by SiYuan Electron main)
  try {
    const remote = req("@electron/remote");
    if (remote?.dialog && typeof remote.dialog.showOpenDialog === "function") {
      const res = await remote.dialog.showOpenDialog(dialogOptions);
      if (res?.canceled) return null;
      if (Array.isArray(res?.filePaths) && typeof res.filePaths[0] === "string" && res.filePaths[0]) {
        return res.filePaths[0];
      }
      return null;
    }
  } catch {
    // fall through
  }

  throw new Error("无法调起系统文件夹选择窗口，请在插件设置中手动填写路径");
}

/**
 * Bridges a Node ChildProcess stdin/stdout into native Web Streams
 * so Chromium/Electron renderer and @agentclientprotocol/sdk share the exact same stream realm.
 */
export function nodeStdioToWebStreams(proc: ChildProcessWithoutNullStreams): {
  output: WritableStream<Uint8Array>;
  input: ReadableStream<Uint8Array>;
} {
  const output = new WritableStream<Uint8Array>({
    write(chunk) {
      return new Promise<void>((resolve, reject) => {
        if (!proc.stdin || proc.stdin.destroyed) {
          reject(new Error("agy acp stdin is closed"));
          return;
        }
        const ok = proc.stdin.write(chunk, (err) => {
          if (err) reject(err);
        });
        if (ok) {
          resolve();
        } else {
          proc.stdin.once("drain", () => resolve());
        }
      });
    },
    close() {
      if (proc.stdin && !proc.stdin.destroyed) {
        proc.stdin.end();
      }
    },
    abort() {
      if (proc.stdin && !proc.stdin.destroyed) {
        proc.stdin.destroy();
      }
    },
  });

  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const safeClose = () => {
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            // already closed
          }
        }
      };

      proc.stdout.on("data", (chunk: Buffer | Uint8Array) => {
        if (!closed) {
          controller.enqueue(
            chunk instanceof Uint8Array
              ? new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
              : new Uint8Array(chunk),
          );
        }
      });
      proc.stdout.on("end", safeClose);
      proc.stdout.on("close", safeClose);
      proc.stdout.on("error", (err) => {
        if (!closed) {
          closed = true;
          controller.error(err);
        }
      });
    },
    cancel() {
      if (proc.stdout && !proc.stdout.destroyed) {
        proc.stdout.destroy();
      }
    },
  });

  return { output, input };
}
