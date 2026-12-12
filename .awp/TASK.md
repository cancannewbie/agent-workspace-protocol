# 当前任务

- ID：TASK-021
- 状态：已完成
- 目标与范围：执行 AWP 下一代演进计划 Phase 3（`v0.7.0`）：代码锚定记忆自动代谢（`memory.mjs`）、个人大脑与跨项目雷达（`profile.mjs`）、跨仓联邦（`workspace.json` `links`）与团队/个人状态分层（`localState: "local-only"`）。
- 执行清单：
  - [x] 扩展 `workspace.schema.json`、`_shared.mjs`、`check.mjs` 与 `init.mjs`（`--local-state` 与 `.git/info/exclude` 排除）
  - [x] 新建 `memory.mjs`（`awp memory save|audit|confirm|retire|recall` 与代码锚定代谢）
  - [x] 新建 `profile.mjs`（`awp profile` 与 `awp radar`）
  - [x] 升级 `context.mjs`、`cli.mjs` 与 `package.json`（`v0.7.0`）
  - [x] 同步 `SKILL.md`、`WORKFLOWS.md`、`QUICK_START.md`、`CHANGELOG.md`、`.awp/PLAN.md`
  - [x] 在 `tests/run-all.mjs` 新增 `T22`~`T23`，跑通 `npm test`（23/23）、`check.mjs`、`install --force`、`doctor` 并推送到 `origin main`
- 验收条件及验证方式：
  1. `npm test` 全量 `23/23` 通过（含 `T22` 记忆锚点变 `suspect` 与按路径召回、`T23` 个人大脑/雷达/跨仓只读拉取与 `local-only` 排除）。
  2. `node .agents/skills/awp/scripts/check.mjs --target .` 0 错误 0 警告。
  3. `node .agents/skills/awp/scripts/cli.mjs install --force` 与 `doctor` 全部 `in-sync`（`v0.7.0`），改动提交并推送至 `origin main`。
