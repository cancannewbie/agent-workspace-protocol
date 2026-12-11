# 任务交接

- 任务 ID：TASK-014
- 实际进度与相关文件：已归档 `TASK-013` 至 [.awp/archive/TASK-013/](../TASK-013/)，并同步更新 [templates/minimal/AGENTS.md](../../../.agents/skills/awp/templates/minimal/AGENTS.md)、[_shared.mjs](../../../.agents/skills/awp/scripts/_shared.mjs)、[AGENTS.md](../../../AGENTS.md)、[SKILL.md](../../../.agents/skills/awp/SKILL.md)、[WORKFLOWS.md](../../../.agents/skills/awp/references/WORKFLOWS.md)、[PROTOCOL.md](../../../.agents/skills/awp/references/PROTOCOL.md)、[AWP-006.md](../../../specification/AWP-006.md)、[QUICK_START.md](../../../docs/QUICK_START.md) 与 [run-all.mjs](../../../tests/run-all.mjs)。
- 验证及结果：`npm test`（13/13 PASS，退出码 0）、`node .agents/skills/awp/scripts/check.mjs --target .`（0 错误 0 警告，350 links）、`cli.mjs install --force` 与 `cli.mjs doctor`（`agents`/`codex`/`claude` 均 `in-sync`）。
- 未完成项及阻塞：无。
- 下一步：在独立测试项目中验证全程零提及 AWP 的跨端接力与技能自动路由效果，按需提交并发布。
