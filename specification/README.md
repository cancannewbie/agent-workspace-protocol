# AWP 核心规范索引

AWP（Agent Workspace Protocol）通过十项核心规范保证多智能体、多客户端与多机器协作的一致性、确定性与自进化能力。其中 **AWP-002（项目方向）**、**AWP-006（交接与验证）**、**AWP-007~009（事件内核、防踩坑代谢与 MCP/Hooks 硬接管）** 与 **AWP-010（自进化与动态边界）** 共同构成可持续演进的跨端协作底座。

## 十项核心规范总览

| 编号 | 协议规范 | 解决的问题 | 分卷文档 |
| --- | --- | --- | --- |
| AWP-001 | Workspace Specification | 工作空间如何组织 | [AWP-001.md](AWP-001.md) |
| AWP-002 | Project Direction（核心） | 如何确定统一执行方向 | [AWP-002.md](AWP-002.md) |
| AWP-003 | Task Lifecycle | 如何创建、执行、完成任务 | [AWP-003.md](AWP-003.md) |
| AWP-004 | Memory Management | 什么信息值得长期保存 | [AWP-004.md](AWP-004.md) |
| AWP-005 | Skill Management | 如何发现、共享、复用技能 | [AWP-005.md](AWP-005.md) |
| AWP-006 | Handoff & Verification（核心） | 如何交接任务及验证成果 | [AWP-006.md](AWP-006.md) |
| AWP-007 | Event Kernel & Checkpoints | 抗强杀事件日志、零信任证据与隐形快照 | [AWP-007.md](AWP-007.md) |
| AWP-008 | Dead-End, Escalation & Memory Decay | 死胡同账本、异构熔断与代码锚定记忆代谢 | [AWP-008.md](AWP-008.md) |
| AWP-009 | MCP, Hooks & Federation | 单文件 MCP Server、生命周期钩子与跨仓联邦 | [AWP-009.md](AWP-009.md) |
| AWP-010 | Self-Evolution & Dynamic Boundaries | 自进化、动态风险边界、不可变宪章与跨项目习惯识别 | [AWP-010.md](AWP-010.md) |

## 可携带总纲与校验 Schema

- 随 Skill 分发的完整单页规范总纲：[PROTOCOL.md](../.agents/skills/awp/references/PROTOCOL.md)
- 工作区元数据 Schema：[workspace.schema.json](../schemas/workspace.schema.json)
- 任务事件内核 Schema：[state.schema.json](../schemas/state.schema.json)
- 自进化内核 Schema：[evolution.schema.json](../schemas/evolution.schema.json)
- 自动化体检工具：[check.mjs](../.agents/skills/awp/scripts/check.mjs)
