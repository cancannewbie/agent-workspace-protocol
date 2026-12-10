# 当前任务

- ID：AWP-003
- 状态：已完成
- 目标与范围：升级 `.agents/skills/awp/` 以完整支持 8 条自然语言指令（含进度与记忆更新、精简交接、验收归档、项目体检），内置零依赖 Node.js 脚本（`init.mjs`、`check.mjs`、`archive.mjs`、`install.mjs`），完成本机全局安装与文档同步。
- 验收条件及验证方式：
  1. Skill 结构与 8 指令覆盖：`SKILL.md` 不超过 100 行、含中英文触发词与 8 条指令路由表，引用 `references/WORKFLOWS.md`、`references/INITIALIZE.md`、`references/PROTOCOL.md` 及 `scripts/`。
  2. 脚本正向与负向实测：在临时目录通过 `init.mjs`、`check.mjs`、`archive.mjs` 验证 T01（全新初始化）、T02（存量无损保留 `AGENTS.md` 哈希 + 重复零写入）、T03（未知版本 `0.2.0` 与无效 JSON 只读拒绝）、T04（普通文件占用 `.awp/memory` 冲突保留）、T05（任务/交接 ID 冲突报错并拒绝归档）、目录 Junction 跳过以及归档后相对链接 0 断链。
  3. 全局安装与主项目体检：`install.mjs --force` 成功同步 `awp` Skill 至 `~/.agents/skills/awp`、`~/.codex/skills/awp`、`~/.claude/skills/awp`；对主项目与 `examples/expense-report` 运行 `check.mjs` 均 0 错误 0 断链。
