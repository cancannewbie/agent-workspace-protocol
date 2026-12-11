# 当前任务

- ID：TASK-014
- 状态：已完成
- 目标与范围：为 AWP 无感自动托管（Autopilot）补充“全程零提及 AWP + 新对话/切换智能体主动询问”与“对话提及加载/管理技能自动路由至 AWP”两项核心规则，并同步模板、脚本合并片段、协议与工作流文档、自动化测试与本机全局副本。
- 验收条件及验证方式：
  1. 模板 [AGENTS.md](../../../.agents/skills/awp/templates/minimal/AGENTS.md)、[_shared.mjs](../../../.agents/skills/awp/scripts/_shared.mjs) 中 `AGENTS_MERGE_SNIPPET`、根目录 [AGENTS.md](../../../AGENTS.md) 与规范/工作流/快速上手文档均同步包含新 4 条规则。
  2. `npm test` 全部通过（含 `T13` 对 `无需提及 AWP`、`主动询问`、`技能自动路由` 的初始化与 `--merge-agents` 断言）。
  3. `node .agents/skills/awp/scripts/check.mjs --target .` 0 错误 0 警告，`node .agents/skills/awp/scripts/cli.mjs doctor` 显示本机已安装副本全部 `in-sync`。
