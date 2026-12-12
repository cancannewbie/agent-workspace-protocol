# 当前任务

- ID：TASK-019
- 状态：已完成
- 目标与范围：执行 AWP 下一代演进计划 Phase 1（`v0.5.0`）：多客户端薄指针自动适配（Adapter Matrix：`--adapters` / `awp adapt`）、`.zip` 技能直装项目内（含 Zip Slip 安全校验）、隐形 Git 时间胶囊（`awp checkpoint`）与安全闸门提示。
- 执行清单：
  - [x] 更新 `_shared.mjs`（薄指针常量、零依赖 ZIP 解压校验工具、第 3 条安全闸门文案）与模板/根 `AGENTS.md`
  - [x] 升级 `init.mjs`、`init.ps1`、`init.sh` 支持 `--adapters` 与 `safetyGates` 校验，升级 `cli.mjs`（`v0.5.0`、`adapt`、`checkpoint`）与 `package.json`
  - [x] 升级 `skill.mjs` 的 `cmdAdd` 原生支持 `.zip` 技能直装项目内（无损排他 + `--force`）
  - [x] 新增 `checkpoint.mjs`（`create`/`list`/`restore`/`prune`）
  - [x] 更新 `workspace.schema.json`、`check.mjs`、`SKILL.md`、`WORKFLOWS.md`、`QUICK_START.md`、`CHANGELOG.md`、`.awp/PLAN.md`
  - [x] 在 `tests/run-all.mjs` 新增 `T15`、`T16`、`T17`，跑通 `npm test`（17/17）、`check.mjs`、`install --force`、`doctor` 并推送到 `origin main`
- 验收条件及验证方式：
  1. `npm test` 全量 `17/17` 通过（含 `T15` 多客户端适配、`T16` `.zip` 直装与 Zip Slip 防护、`T17` 隐形 Git 快照不污染 `git log`/`stash` 且精确回滚）。
  2. `node .agents/skills/awp/scripts/check.mjs --target .` 0 错误 0 警告。
  3. `node .agents/skills/awp/scripts/cli.mjs install --force` 与 `doctor` 全部 `in-sync`（`v0.5.0`），改动提交并推送至 `origin main`。
