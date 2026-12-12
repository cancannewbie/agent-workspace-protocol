# 当前任务

- ID：TASK-022
- 状态：已完成
- 目标与范围：执行 AWP 下一代演进计划最终阶段 Phase 4（`v1.0.0`）：单文件零依赖 MCP Server（`mcp.mjs`）、客户端生命周期 Hooks（`hooks.mjs`）、规范分卷 `AWP-007`~`AWP-009` 定版与 `T24`~`T25` 端到端测试。
- 执行清单：
  - [x] 新建 `mcp.mjs`（stdio JSON-RPC 2.0 MCP Server + 7 个硬原语 + `config` 生成）
  - [x] 新建 `hooks.mjs`（`session-start`/`stop`/`post-tool` 自动兜底 + Claude/Cursor Hook 安装/状态/卸载）
  - [x] 升级 `cli.mjs` 与 `package.json` 至 `1.0.0`
  - [x] 新建 `AWP-007.md`~`AWP-009.md` 并同步更新 `specification/README.md`、`SKILL.md`、`WORKFLOWS.md`、`QUICK_START.md`、`README.md`、`CHANGELOG.md`、`.awp/PLAN.md`
  - [x] 在 `tests/run-all.mjs` 新增 `T24`~`T25`，跑通 `npm test`（25/25）、`check.mjs`、`npm pack --dry-run`、`install --force`、`doctor` 并推送到 `origin main`
- 验收条件及验证方式：
  1. `npm test` 全量 `25/25` 通过（含 `T24` MCP stdio 7 工具全链路与 `T25` Hooks 模拟强杀自动恢复）。
  2. `node .agents/skills/awp/scripts/check.mjs --target .` 0 错误 0 警告，`npm pack --dry-run` 退出码 0。
  3. `node .agents/skills/awp/scripts/cli.mjs install --force` 与 `doctor` 全部 `in-sync`（`v1.0.0`），改动提交并推送至 `origin main`。
