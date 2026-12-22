/**
 * Packs dist/ into a SiYuan Bazaar-compliant `package.zip` at repo root
 * (files placed directly at zip root with zero nested folder) and validates manifest/assets.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const rootDir = process.cwd();
const distDir = path.join(rootDir, "dist");
const outZip = path.join(rootDir, "package.zip");

if (!fs.existsSync(distDir)) {
  console.error("[pack] dist/ not found. Run `npm run build` first.");
  process.exit(1);
}

const manifestPath = path.join(distDir, "plugin.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

// Validate required Bazaar files
const requiredFiles = ["plugin.json", "index.js", "index.css", "README.md", "icon.png"];
for (const file of requiredFiles) {
  const p = path.join(distDir, file);
  if (!fs.existsSync(p)) {
    console.error(`[pack] Missing required file in dist/: ${file}`);
    process.exit(1);
  }
}

if (!manifest.url || !/^https?:\/\//.test(manifest.url)) {
  console.warn("[pack] Warning: plugin.json `url` is missing or not an HTTP(S) URL.");
}

const iconSize = fs.statSync(path.join(distDir, "icon.png")).size;
if (iconSize > 64 * 1024) {
  console.error(`[pack] icon.png exceeds SiYuan Bazaar 64 KiB limit (${iconSize} bytes).`);
  process.exit(1);
}

const previewPath = path.join(distDir, "preview.png");
if (fs.existsSync(previewPath)) {
  const previewSize = fs.statSync(previewPath).size;
  if (previewSize > 512 * 1024) {
    console.error(`[pack] preview.png exceeds SiYuan Bazaar 512 KiB limit (${previewSize} bytes).`);
    process.exit(1);
  }
} else {
  console.warn("[pack] Note: preview.png not found (optional, recommended 1024x768 <= 512 KiB for Bazaar).");
}

if (fs.existsSync(outZip)) {
  fs.unlinkSync(outZip);
}

if (process.platform === "win32") {
  execFileSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      `Compress-Archive -Path '${distDir.replace(/'/g, "''")}\\*' -DestinationPath '${outZip.replace(/'/g, "''")}' -Force`,
    ],
    { stdio: "inherit" },
  );
} else {
  execFileSync("zip", ["-r", outZip, "."], { cwd: distDir, stdio: "inherit" });
}

const zipBytes = fs.statSync(outZip).size;
console.log(
  `[pack] Created ${path.basename(outZip)} for ${manifest.name}@${manifest.version} (${(zipBytes / 1024).toFixed(1)} KiB)`,
);
