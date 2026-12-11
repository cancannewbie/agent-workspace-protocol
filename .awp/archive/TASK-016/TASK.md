# 当前任务

- ID：TASK-016
- 状态：已完成
- 目标与范围：为 AWP 无感自动托管（Autopilot）补充「写前建档与阶段落盘（抗中途中断/额度耗尽）」规则，同步所有规则源、文档、测试断言与本机全局副本，并提交推送到 `origin main`。
- 验收条件及验证方式：
  1. 模板 [AGENTS.md](../../../.agents/skills/awp/templates/minimal/AGENTS.md)、[_shared.mjs](../../../.agents/skills/awp/scripts/_shared.mjs) 中 `AUTOPILOT_RULE_LINES`、根目录 [AGENTS.md](../../../AGENTS.md) 与 [WORKFLOWS.md](../../../.agents/skills/awp/references/WORKFLOWS.md)、[SKILL.md](../../../.agents/skills/awp/SKILL.md)、[PROTOCOL.md](../../../.agents/skills/awp/references/PROTOCOL.md)、[AWP-006.md](../../../specification/AWP-006.md)、[QUICK_START.md](../../../docs/QUICK_START.md) 均同步包含写前建档与阶段落盘规则。
  2. `npm test`（14/14）全部通过（含 `T13` 对 `写前建档` 与 `改动业务代码前先落盘` 断言）。
  3. `node .agents/skills/awp/scripts/check.mjs --target .` 0 错误 0 警告，`cli.mjs install --force` 与 `doctor` 全部 `in-sync`，并推送到 `origin main`。
