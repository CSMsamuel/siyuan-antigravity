# AGENTS.md

Project guidelines for AI agents working on `siyuan-antigravity`.

## Core UI / UX Design Principles

- **Avoid unnecessary secondary labels and descriptions. Let the layout do the explaining.**
  - Do not add redundant subtitles, secondary badges, helper paragraphs, or repeated action hints (`点击切换`, `点击查看`, etc.) when layout, hierarchy, icons, or control state already communicate intent.
  - Keep dialogs single-purpose and calm: prefer flat hover-interactive lists and focused view switching (e.g. list view ↔ editor view) over stacked CRUD forms + boxed card lists.
  - Place composer bottom-toolbar tooltips **below** the toolbar icons so they never cover the user's typing area.
- **Clean, intentional Chinese/English copy**
  - Keep user-facing UI concise in Chinese. Only retain English for established proper nouns, units, and explicit compact controls (`Antigravity`, `agy`, `Google`, `MCP`, `Default / Plan`, `Low / Medium / High`, `Read-only / Ask all / SiYuan R/W / Allow all`, `Markdown`, `LaTeX`, `PDF`, `tokens`). Avoid exposing internal protocol jargon (`ACP`, `Artifact`, `OAuth`) in everyday user copy.
- **Visual & SiYuan Host Consistency**
  - Use crisp unfilled monochrome stroke SVGs (`src/ui/icons.ts`), preserving the sidebar sparkle icon (`ICON_SVG`).
  - Use `data-tip` + `.agy-tooltip` instead of native `title=` tooltips.
  - Use `showToast` (`src/ui/toast.ts`) instead of raw SiYuan `showMessage(..., "error")`.
  - Respect SiYuan Light/Dark & third-party themes via `--b3-*` CSS variables and dynamic `window.siyuan.zIndex` layering for fullscreen overlays.
  - Never save pasted clipboard screenshots to SiYuan `data/assets/`.
  - Keep `src/` and tracked docs free of personal local paths or API tokens; authenticate strictly through local `agy acp` (no Gemini API key).

## Verification Workflow

Always run before finishing any change:

```bash
npm run typecheck && npm test && npm run build
```

For local SiYuan testing, run `npm run deploy` (reads `SIYUAN_WORKSPACE` or gitignored `.deploy.local.json`). For Bazaar release packaging, run `npm run pack`.
