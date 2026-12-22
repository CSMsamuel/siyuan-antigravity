# 开发与本地构建部署指南

本文件面向插件开发者（用户侧商店说明请见根目录 `README_zh_CN.md` 与 `README.md`）。

## UI / UX 设计原则（必须遵循）

1. **Avoid unnecessary secondary labels and descriptions. Let the layout do the explaining.**
   - 能通过布局、对齐、分组、图标和控件状态直接传达含义的地方，不加多余的副标题、二级标签、角标或重复解释文案。
   - 例如：列表与编辑表单避免同时堆叠在一个弹窗内；只读预设无需强加「预设」徽章或「内置预设」大标题，直接通过无编辑/删除操作与分割线传达层级；下拉按钮和输入框浮层不写「（点击切换）」「点击查看」等冗余动词。
2. **中英文文案克制与一致**
   - 主体界面保持简洁清晰的中文表达；仅在行业通用专有名词或既定英文控件处使用英文（如 `Antigravity`、`agy`、`Google`、`MCP`、`Default / Plan`、`Low / Medium / High`、`Read-only / Ask all / SiYuan R/W / Allow all`、`PDF / Markdown / LaTeX / Enter / tokens`），避免向普通用户暴露 `ACP`、`Artifact`、`OAuth` 等底层术语。
3. **视觉体系统一**
   - 全部界面图标采用无填充单色描边 SVG（不改动侧边栏星芒主图标），所有弹窗、列表与按钮严格复用统一的字体、圆角、分割线与 SiYuan 主题色变量（兼容浅/深色及第三方主题）。
   - 不使用浏览器原生 `title=` 提示（统一使用主题自适应 `.agy-tooltip`），输入框底栏图标提示优先显示在图标下方，避免遮挡输入内容。
   - 不直接调用思源 `showMessage(..., "error")`（避免附带内核版本号与主题图标错位），统一使用 `src/ui/toast.ts` 的 `showToast`。

## 常用命令

```bash
# 1. 安装依赖
npm install

# 2. 类型检查与单元测试
npm run typecheck
npm test

# 3. 生产打包（产物输出至 dist/）
npm run build

# 4. 打包思源商店标准发布包 package.zip
npm run pack

# 5. 部署到本机思源工作空间插件目录
npm run deploy
# 可通过 SIYUAN_WORKSPACE 环境变量或本地 .deploy.local.json 指定思源工作空间路径

# 6. ACP 协议联通性冒烟测试
npm run smoke:acp
```

## 文档索引

- 架构设计：[01-architecture.md](./01-architecture.md)
- 开发计划与里程碑：[02-dev-plan.md](./02-dev-plan.md)
- 开发日志：[03-dev-log.md](./03-dev-log.md)
