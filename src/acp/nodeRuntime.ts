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

export function resolveSafeWorkingDir(customDir?: string): string {
  const { fs, path, os } = loadNodeModules();
  const trimmed = (customDir || "").trim();
  const target = trimmed || path.join(os.tmpdir(), "siyuan-antigravity-workspace");
  fs.mkdirSync(target, { recursive: true });
  return target;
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
