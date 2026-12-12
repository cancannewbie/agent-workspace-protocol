# 项目入口

本项目采用 AWP。入口：[workspace.json](.awp/workspace.json) · [TASK](.awp/TASK.md) · [HANDOFF](.awp/HANDOFF.md) · [记忆索引](.awp/memory/INDEX.md) · 技能目录 `.agents/skills/`。

本项目的 [AWP Skill](.agents/skills/awp/SKILL.md) 在项目内可直接读取。更改协议时同步核对模板、Schema 和示例，按[验收清单](docs/ACCEPTANCE.md)记录证据。

## 无感自动托管（Autopilot）
当 `.awp/workspace.json` 中 `autopilot` 不为 `false` 时，用户无需提及 AWP，全程自动遵循以下规则（`false` 时退回手动模式）：
1. **自动接力与主动询问（不读全量记忆）**：新对话或切换智能体时，先静默读 `workspace.json`、`TASK.md`、`HANDOFF.md` 与 `memory/INDEX.md`（禁止批量读 `.awp/memory/*.md` 正文或 `.awp/archive/`，仅命中索引「何时读取」时单点按需读取；涉及方向与阶段时补读 [PROJECT](.awp/PROJECT.md) 与 [PLAN](.awp/PLAN.md)）。若存在未完成任务且用户开场为打招呼、问现状或宽泛表述，先用 2~3 行简报当前进度与下一步并**主动询问是否继续当前任务还是开启新任务**；若用户直接给出具体指令，则结合工作树实况判断续接或先简短确认切换。
2. **写前拆清单与阶段落盘（抗中途中断）**：纯问答/只读查看/无新结论时零写入；接到自然语言实质需求时，**改动业务代码前先将目标拆解为可勾选执行清单（`- [ ]`）与验收条件落盘到 `TASK.md` 及初始 `HANDOFF.md`**（简单改动 1~2 项即可，无需等待审批），随后严格按清单逐项执行，每完成一项即勾选 `- [x]` 并刷新精简 5 要素 `HANDOFF.md`（每项 1~2 行，禁流水账），防止中途额度耗尽丢失进度；跨任务可复用约定与结论自动写入 `.awp/memory/` 并登记索引。
3. **自动流转与安全闸门**：验收全部通过后自动标记完成，新任务开始前先归档已完成任务；遇不可逆高危操作（删库、强推、改鉴权/线上配置或 `workspace.json` `safetyGates` 指定项）须先向用户确认，高风险改动前建议用 `awp checkpoint create` 留隐形快照；有写入时在回复末尾附 1 行轻量状态（如 `[AWP] TASK-001 进行中 · 已更新交接`），无写入则保持静默。
4. **技能自动路由（默认项目内管理）**：当用户在对话中提到**安装**、加载、搜索、引入、同步或管理技能（无需提及 AWP）时，优先通过 AWP 技能管理链路（`awp skill add/load/search/wrap/sync` 或 `.agents/skills/awp/scripts/skill.mjs`）处理；**安装/引入技能（含本地目录或压缩包）默认一律落盘到当前项目 `.agents/skills/<name>/`**，**禁止**在用户未明确要求“全局安装”时只安装到 `~/.codex/skills/`、`~/.claude/skills/` 等客户端私有全局目录，也**不得**因全局目录已有同名技能而跳过项目内安装，确保多智能体切换可共享。
