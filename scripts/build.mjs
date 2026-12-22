import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";

const rootDir = process.cwd();
const distDir = path.join(rootDir, "dist");
const isWatch = process.argv.includes("--watch");

function copyStaticAssets() {
  fs.mkdirSync(distDir, { recursive: true });
  const filesToCopy = ["plugin.json", "README.md", "README_zh_CN.md", "icon.png", "notify-icon.png", "preview.png"];
  for (const file of filesToCopy) {
    const src = path.join(rootDir, file);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(distDir, file));
    }
  }
  const i18nSrc = path.join(rootDir, "src", "i18n");
  const i18nDest = path.join(distDir, "i18n");
  if (fs.existsSync(i18nSrc)) {
    fs.mkdirSync(i18nDest, { recursive: true });
    for (const file of fs.readdirSync(i18nSrc)) {
      fs.copyFileSync(path.join(i18nSrc, file), path.join(i18nDest, file));
    }
  }
}

const jsOptions = {
  entryPoints: [path.join(rootDir, "src", "index.ts")],
  bundle: true,
  outfile: path.join(distDir, "index.js"),
  format: "cjs",
  platform: "browser",
  target: ["chrome120"],
  external: ["siyuan"],
  sourcemap: isWatch ? "inline" : false,
  minify: !isWatch,
  logLevel: "info",
};

const cssOptions = {
  entryPoints: [path.join(rootDir, "src", "styles", "index.css")],
  bundle: true,
  outfile: path.join(distDir, "index.css"),
  minify: !isWatch,
  logLevel: "info",
};

async function main() {
  copyStaticAssets();
  if (isWatch) {
    const jsCtx = await esbuild.context(jsOptions);
    const cssCtx = await esbuild.context(cssOptions);
    await Promise.all([jsCtx.watch(), cssCtx.watch()]);
    console.log("[build] Watching src/ for changes...");
  } else {
    await Promise.all([esbuild.build(jsOptions), esbuild.build(cssOptions)]);
    copyStaticAssets();
    console.log(`[build] Production bundle ready in ${distDir}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
