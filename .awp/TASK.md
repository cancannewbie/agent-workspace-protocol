# 当前任务

- ID：TASK-010
- 状态：已完成
- 目标与范围：围绕“提供本地技能目录并用 AWP 命令加载/管理技能”的真实工作流，增强 `awp skill`（`source`、`load`、`search`、`wrap`、`sync` 及全命令路径/绑定源自动识别）与 `SKILL.md` 路由，覆盖单技能目录、标准技能库、多层分类目录、无 `SKILL.md` 裸目录、同名阴影冲突、模糊检索、失效源清理与跨项目隐私隔离，完成后通过 `T12` 并发布 `v0.3.0`。
- 验收条件及验证方式：
  1. 用户级配置与多形态发现：`_shared.mjs` 提供 `~/.awp/config.json` 读写（绝不污染业务项目）与 `discoverSkillsInDir`（单技能/标准库/多层嵌套最多 3 层）。
  2. 全流程命令增强：`skill.mjs` 实现 `source add/list/remove/prune`、`load <name|path>`（含裸目录退出码 `2` 引导 `wrap`、未命中模糊候选退出码 `1`、同名阴影提醒）、`search`、`wrap`、`sync`，且 `list`/`check`/`install`/`add`/`doctor`/`bundle` 全面支持直接传路径与自动读取绑定源。
  3. 测试与发布：`SKILL.md` ≤ 60 行；`npm test`（含 `T12`）12/12 全绿；`cli.mjs doctor` 全 `in-sync`；全仓脱敏 0 泄漏；发布 `v0.3.0` 至 GitHub。
