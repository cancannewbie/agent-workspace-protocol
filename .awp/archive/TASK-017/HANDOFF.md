# 任务交接

- 任务 ID：TASK-017
- 实际进度与相关文件：已归档 `TASK-016` 至 [.awp/archive/TASK-016/](../TASK-016/)，完成写前拆清单与逐项勾选落盘规则同步，更新 [templates/minimal/.awp/TASK.md](../../../.agents/skills/awp/templates/minimal/.awp/TASK.md)、[templates/minimal/AGENTS.md](../../../.agents/skills/awp/templates/minimal/AGENTS.md)、[_shared.mjs](../../../.agents/skills/awp/scripts/_shared.mjs)、[AGENTS.md](../../../AGENTS.md)、[WORKFLOWS.md](../../../.agents/skills/awp/references/WORKFLOWS.md)、[SKILL.md](../../../.agents/skills/awp/SKILL.md)、[PROTOCOL.md](../../../.agents/skills/awp/references/PROTOCOL.md)、[AWP-006.md](../../../specification/AWP-006.md)、[QUICK_START.md](../../../docs/QUICK_START.md) 与 [run-all.mjs](../../../tests/run-all.mjs)。
- 验证及结果：`npm test`（14/14 PASS）、`node .agents/skills/awp/scripts/check.mjs --target .`（0 错误 0 警告，396 links）、`cli.mjs install --force` 与 `doctor`（`agents`/`codex`/`claude` 均 `in-sync`）。
- 未完成项及阻塞：无。
- 下一步：已在真实测试项目中验证无损升级、写前拆清单与中途中断接替链路。
