# 当前任务

- ID：TASK-005
- 状态：已完成
- 目标与范围：按照六项核心规范体系（`AWP-001` Workspace Specification、`AWP-002` Project Direction [核心]、`AWP-003` Task Lifecycle、`AWP-004` Memory Management、`AWP-005` Skill Management、`AWP-006` Handoff & Verification [核心]），重构 [PROTOCOL.md](../../../.agents/skills/awp/references/PROTOCOL.md) 与 `specification/` 分卷规范目录，核对模板、Schema、示例与工作流细则，并同步全局 Skill 副本。
- 验收条件及验证方式：
  1. `PROTOCOL.md` 按 `AWP-001`~`AWP-006` 六项规范重组，补齐 `AWP-005 Skill Management`，重点强化 `AWP-002 Project Direction` 与 `AWP-006 Handoff & Verification`，且保持可随 Skill 包独立离线携带（无外部仓库断链）。
  2. `specification/` 提供 [specification/README.md](../../../specification/README.md) 总览表及 `AWP-001.md`~`AWP-006.md` 六份分卷规范，全部相对链接 0 断链。
  3. 核对 `templates/minimal/`、`schemas/workspace.schema.json`、`examples/expense-report/` 与 `WORKFLOWS.md` 一致性；同步本机全局 Skill 副本并通过 `check.mjs`、`cli.mjs doctor`、示例运行 `42.75` 及新模板开箱测试。
