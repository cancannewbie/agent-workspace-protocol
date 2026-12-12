# 任务交接

- 任务 ID：TASK-018
- 实际进度与相关文件：已归档 `TASK-017` 至 [.awp/archive/TASK-017/](../TASK-017/)，收紧 Autopilot 第 4 条为默认项目内管理技能（覆盖「安装」并禁止未指定时仅装全局或因全局已有同名而跳过），同步更新 [templates/minimal/AGENTS.md](../../../.agents/skills/awp/templates/minimal/AGENTS.md)、[_shared.mjs](../../../.agents/skills/awp/scripts/_shared.mjs)、[AGENTS.md](../../../AGENTS.md)、[WORKFLOWS.md](../../../.agents/skills/awp/references/WORKFLOWS.md)、[SKILL.md](../../../.agents/skills/awp/SKILL.md)、[PROTOCOL.md](../../../.agents/skills/awp/references/PROTOCOL.md)、[AWP-006.md](../../../specification/AWP-006.md)、[QUICK_START.md](../../../docs/QUICK_START.md) 与 [run-all.mjs](../../../tests/run-all.mjs)。
- 验证及结果：`npm test`（14/14 PASS）、`node .agents/skills/awp/scripts/check.mjs --target .`（0 错误 0 警告，406 links）、`cli.mjs install --force` 与 `doctor`（`agents`/`codex`/`claude` 均 `in-sync`）。
- 未完成项及阻塞：无。
- 下一步：在测试目录升级 `AGENTS.md` 后复测“安装这项技能”是否默认落盘到 `.agents/skills/<name>/`。
