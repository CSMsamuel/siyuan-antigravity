import fs from "node:fs";
import path from "node:path";

const rootDir = process.cwd();
const distDir = path.join(rootDir, "dist");
const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "plugin.json"), "utf8"));

function resolveWorkspacePath() {
  if (process.env.SIYUAN_WORKSPACE && process.env.SIYUAN_WORKSPACE.trim()) {
    return process.env.SIYUAN_WORKSPACE.trim();
  }
  const localCfgPath = path.join(rootDir, ".deploy.local.json");
  if (fs.existsSync(localCfgPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(localCfgPath, "utf8"));
      if (typeof cfg?.workspace === "string" && cfg.workspace.trim()) {
        return cfg.workspace.trim();
      }
    } catch {
      // ignore invalid local config
    }
  }
  return "";
}

const workspace = resolveWorkspacePath();
if (!workspace) {
  console.error("[deploy] SiYuan workspace path not configured.");
  console.error('[deploy] Set SIYUAN_WORKSPACE env var or create a gitignored .deploy.local.json with {"workspace": "<path>"}.');
  process.exit(1);
}

const targetDir = path.join(workspace, "data", "plugins", manifest.name);

if (!fs.existsSync(distDir)) {
  console.error("[deploy] dist/ not found. Run `npm run build` first.");
  process.exit(1);
}

if (!fs.existsSync(path.join(workspace, "data"))) {
  console.error(`[deploy] SiYuan workspace data/ not found at: ${workspace}`);
  console.error("[deploy] Check SIYUAN_WORKSPACE or .deploy.local.json.");
  process.exit(1);
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

copyDir(distDir, targetDir);
console.log(`[deploy] Deployed ${manifest.name}@${manifest.version} -> ${targetDir}`);
