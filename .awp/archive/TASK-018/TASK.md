# 当前任务

- ID：TASK-018
- 状态：已完成
- 目标与范围：将 Autopilot 第 4 条收紧为「技能自动路由（默认项目内管理）」，明确覆盖「安装技能」触发词并禁止默认仅装到客户端私有全局目录（也不得因全局已有同名技能而跳过项目 `.agents/skills/<name>/`），同步全部规则源、文档、测试与本机全局副本，完成后提交并推送至 `origin main`。
- 执行清单：
  - [x] 更新所有规则源中的 Autopilot 第 4 条
  - [x] 同步 `SKILL.md`、`PROTOCOL.md`、`AWP-006.md` 与 `QUICK_START.md`
  - [x] 在 `tests/run-all.mjs` 的 `T13` 补充第 4 条规则断言
  - [x] 运行 `npm test`、`check.mjs`、`cli.mjs install --force`、`doctor` 并推送到 `origin main`
- 验收条件及验证方式：
  1. 模板、`_shared.mjs`、根目录 `AGENTS.md` 与全部文档均同步包含 `默认项目内管理` 与 `跳过项目内安装` 约束。
  2. `npm test`（14/14）全部通过，`check.mjs --target .` 0 错误 0 警告。
  3. `cli.mjs install --force` 与 `doctor` 全部 `in-sync`，改动提交并推送到 `origin main`。
