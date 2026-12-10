# AWP v0.1 核心规范索引

AWP（Agent Workspace Protocol）通过六项核心规范保证多智能体、多客户端与多机器协作的一致性。其中 **AWP-002（项目方向）** 与 **AWP-006（交接与验证）** 为最关键的两项：一个确保智能体不偏离项目方向，一个确保智能体切换后不丢失工作进度。

## 六项核心规范总览

| 编号 | 协议规范 | 解决的问题 | 分卷文档 |
| --- | --- | --- | --- |
| AWP-001 | Workspace Specification | 工作空间如何组织 | [AWP-001.md](AWP-001.md) |
| AWP-002 | Project Direction（核心） | 如何确定统一执行方向 | [AWP-002.md](AWP-002.md) |
| AWP-003 | Task Lifecycle | 如何创建、执行、完成任务 | [AWP-003.md](AWP-003.md) |
| AWP-004 | Memory Management | 什么信息值得长期保存 | [AWP-004.md](AWP-004.md) |
| AWP-005 | Skill Management | 如何发现、共享、复用技能 | [AWP-005.md](AWP-005.md) |
| AWP-006 | Handoff & Verification（核心） | 如何交接任务及验证成果 | [AWP-006.md](AWP-006.md) |

## 可携带总纲与校验 Schema

- 随 Skill 分发的完整单页规范总纲：[PROTOCOL.md](../.agents/skills/awp/references/PROTOCOL.md)
- 工作区元数据 Schema：[workspace.schema.json](../schemas/workspace.schema.json)
- 自动化体检工具：[check.mjs](../.agents/skills/awp/scripts/check.mjs)
