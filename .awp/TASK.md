# 当前任务

- ID：TASK-017
- 状态：已完成
- 目标与范围：将「写前拆清单与阶段落盘（可勾选 `- [ ]` / `- [x]` 执行清单）」更新到 AWP 全部规则源、`TASK.md` 最小模板、文档、测试与全局副本，完成验证后提交并推送至 `origin main`。
- 执行清单：
  - [x] 更新 `TASK.md` 最小模板与所有规则源中的 Autopilot 第 2 条
  - [x] 同步 `SKILL.md`、`PROTOCOL.md`、`AWP-006.md` 与 `QUICK_START.md`
  - [x] 更新 `tests/run-all.mjs` 中的 `T13` 自动化测试断言
  - [x] 执行 `npm test`、`check.mjs`、`cli.mjs install --force`、`doctor` 并推送到 `origin main`
- 验收条件及验证方式：
  1. `templates/minimal/.awp/TASK.md` 包含 `- 执行清单：待确认`，且全部规则源与文档均包含 `写前拆清单`、`可勾选执行清单`。
  2. `npm test`（14/14）全部通过，`check.mjs --target .` 0 错误 0 警告。
  3. `cli.mjs install --force` 与 `doctor` 全部 `in-sync`，改动提交并推送到 `origin main`。
