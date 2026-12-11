# 项目入口

本项目采用 AWP。入口：[workspace.json](.awp/workspace.json) · [TASK](.awp/TASK.md) · [HANDOFF](.awp/HANDOFF.md) · [记忆索引](.awp/memory/INDEX.md) · 技能目录 `.agents/skills/`。

本项目的 [AWP Skill](.agents/skills/awp/SKILL.md) 在项目内可直接读取。更改协议时同步核对模板、Schema 和示例，按[验收清单](docs/ACCEPTANCE.md)记录证据。

## 无感自动托管（Autopilot）
当 `.awp/workspace.json` 中 `autopilot` 不为 `false` 时自动执行（`false` 时退回手动模式）：
1. **自动接力（不读全量记忆）**：新对话先静默读 `workspace.json`、`TASK.md`、`HANDOFF.md` 与 `memory/INDEX.md`；禁止批量读取 `.awp/memory/*.md` 正文或 `.awp/archive/`，仅当当前任务命中索引「何时读取」时按需单点读取；涉及方向与阶段时补读 [PROJECT](.awp/PROJECT.md) 与 [PLAN](.awp/PLAN.md)。若工作树有未写入交接的改动，以代码实况为准续接。
2. **克制落盘**：纯问答/只读查看/无新结论时零写入；有实质推进（新需求、代码修改、关键决策、验收）时静默维护 `TASK.md` 与精简 5 要素 `HANDOFF.md`（每项 1~2 行，禁流水账）；仅跨任务可复用结论写入 `.awp/memory/` 并登记索引。
3. **自动流转**：验收全部通过后自动标记完成，新任务开始前先归档已完成任务；有写入时在回复末尾附 1 行轻量状态（如 `[AWP] TASK-001 进行中 · 已更新交接`），无写入则保持静默。
