# Antigravity 接手任务

打开本项目根，阅读 [AGENTS.md](../AGENTS.md)、[当前任务](../.awp/TASK.md) 和 [交接](../.awp/HANDOFF.md)。这是 AWP-002 的后续验收。

1. **Antigravity 初始化。** 建立独立测试目录。仅复制 [报销样例](../examples/expense-report/README.md)中的 report.mjs 和 expenses.csv，另建一份含既有内容的根 AGENTS.md。显式读取 [AWP Skill](../.agents/skills/awp/SKILL.md)，接入测试项目，核对 AGENTS.md 原始哈希。重复初始化并确认零写入。建立一个任务，将空输入输出改为 0.00，写入两项验收，即原样本输出 42.75，只有表头的输入输出 0.00。
2. **Codex 执行。** 打开同一测试目录，仅从文件恢复。添加空输入用例并确认现有行为与验收条件的差异。留下一份含实际输出、工作树路径和下一步的 HANDOFF.md。
3. **DeepSeek Harness 接手。** 打开同一测试目录，按交接修改 report.mjs，运行两项验证并记录证据。保持任务 ID，交接给 Antigravity。
4. **Antigravity 验收。** 从文件恢复，独立复跑两项，核对差异，更新状态。将逐跳日期、客户端及版本、显式读取或自动发现情况、任务 ID、实际动作及结果记录到 [验收清单](ACCEPTANCE.md)。遇到不可用客户端时记录该段未执行。

可复制给 Antigravity 的首条任务：`请接手 AWP-002。按 docs/ANTIGRAVITY.md 在独立测试目录启动并完成 Antigravity 初始化这一段，保存证据与交接，供 Codex 从文件继续。`
