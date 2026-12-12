# 当前任务

- ID：TASK-020
- 状态：已完成
- 目标与范围：执行 AWP 下一代演进计划 Phase 2（`v0.6.0`）：抗强杀事件内核（`state.json` + `journal.jsonl`）、死胡同账本（`dead-ends.jsonl`）、零信任证据签发与 stale 自动检测（`verify.mjs`）、异构降维白名单校验与连续失败自动熔断升维。
- 执行清单：
  - [x] 新增 `schemas/state.schema.json` 并在 `_shared.mjs` 增加代码指纹（`computeCodeTreeHash`/`getChangedCodeFiles`）与 JSONL 工具
  - [x] 新建 `state.mjs`（`awp task` 与 `awp deadend` 及 `TASK.md`/`HANDOFF.md` 渲染）
  - [x] 新建 `verify.mjs`（`awp verify` 真实命令证据签发、白名单越界检测、连续失败熔断、`lock`/`resolve`）
  - [x] 升级 `context.mjs`、`check.mjs`、`archive.mjs`、`cli.mjs` 与 `package.json`（`v0.6.0`）
  - [x] 同步 `SKILL.md`、`WORKFLOWS.md`、`QUICK_START.md`、`CHANGELOG.md`、`.awp/PLAN.md`
  - [x] 在 `tests/run-all.mjs` 新增 `T18`~`T21`，跑通 `npm test`（21/21）、`check.mjs`、`install --force`、`doctor` 并推送到 `origin main`
- 验收条件及验证方式：
  1. `npm test` 全量 `21/21` 通过（含 `T18` 事件内核、`T19` 死胡同置顶、`T20` 证据 `stale` 与 `human-locked` 保护、`T21` 白名单越界与连续失败熔断）。
  2. `node .agents/skills/awp/scripts/check.mjs --target .` 0 错误 0 警告。
  3. `node .agents/skills/awp/scripts/cli.mjs install --force` 与 `doctor` 全部 `in-sync`（`v0.6.0`），改动提交并推送至 `origin main`。
