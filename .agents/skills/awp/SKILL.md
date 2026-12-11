---
name: awp
description: "Maintains a file-based Agent Workspace Protocol (.awp/) workspace and manages local custom skill directories across coding agents. Use when initializing or adopting AWP (初始化/接入项目), starting tasks (开始任务), saving progress and memory (保存进度), handing off (交接任务), resuming tasks (继续任务), accepting and archiving tasks (验收任务), checking consistency (检查项目), or binding local skill directories, loading, searching, wrapping, checking, syncing, importing, and bundling skills (绑定技能目录/加载技能/搜索/包装/检查/同步/引入/打包技能)."
---

# AWP (Agent Workspace Protocol)

接手或操作工作区前，先定位目标项目根，按顺序读取 `AGENTS.md`、`.awp/workspace.json`、`.awp/TASK.md` 与 `.awp/HANDOFF.md`。仅当涉及方向、阶段、长期知识或协议细节时，按需读取 `.awp/PROJECT.md`、`.awp/PLAN.md`、`.awp/memory/INDEX.md` 及 [协议正文](references/PROTOCOL.md)。

## 工作区指令路由

| 用户指令 | 核心操作 | 参考或脚本 |
| --- | --- | --- |
| 初始化项目 / 接入当前项目 | 排他建立或补齐 `.awp/`、`.agents/skills/`，保留既有 `AGENTS.md`（可选 `--merge-agents` / `--with-claude-md`） | [init.mjs](scripts/init.mjs) / [无损接入](references/INITIALIZE.md) |
| 开始任务 | 确认旧任务已归档，对齐方向后在 `TASK.md` 建新任务并同步 `HANDOFF.md` ID | [工作流细则](references/WORKFLOWS.md) |
| 保存进度 | 更新 `HANDOFF.md` 实测进展与下一步，并沉淀长期经验到 `.awp/memory/` | [工作流细则](references/WORKFLOWS.md) |
| 交接任务 / 继续任务 | 写五字段精简交接，或对照 `TASK.md`、`HANDOFF.md` 与工作树现状恢复执行 | [工作流细则](references/WORKFLOWS.md) |
| 验收任务 / 检查项目 | 复跑验收并归档重算链接，或校验 Schema、无 BOM、大小写、ID 与相对链接 | [archive.mjs](scripts/archive.mjs) / [check.mjs](scripts/check.mjs) |

## 本地技能目录与加载管理（AWP-005）

使用统一入口 [skill.mjs](scripts/skill.mjs)（或 `awp skill ...`，详细策略见 [工作流细则](references/WORKFLOWS.md)）：

| 用户指令 | 对应命令 |
| --- | --- |
| 绑定 / 管理本地技能目录 | `node <skill>/scripts/skill.mjs source <add\|list\|remove\|prune> [目录]` |
| **AWP 加载技能**（按名称或直接传路径） | `node <skill>/scripts/skill.mjs load <name\|path> [--source <dir>]` |
| 搜索 / 包装无 SKILL.md 的裸目录 | `node <skill>/scripts/skill.mjs search <关键词>` · `wrap <目录>` |
| 创建 / 盘点 / 体检技能 | `node <skill>/scripts/skill.mjs new <name>` · `list` · `check [name\|path]` |
| 增量同步 / 引入项目 / 一致性 / 便携包 | `sync [name]` · `add <name\|path> --target <项目>` · `doctor` · `bundle` |

## 脚本与降级说明

- 有 Node.js（>= 18）时优先使用 [cli.mjs](scripts/cli.mjs) 或 `scripts/` 下零依赖脚本（另提供无 Node.js 安装脚本 [install.sh](scripts/install.sh) 与 [install.ps1](scripts/install.ps1)）。
- 当 `awp skill load <路径>` 提示缺少 `SKILL.md`（退出码 `2`）时，用 `wrap <路径>` 无损补齐后加载；无 Node.js 时按 [工作流细则](references/WORKFLOWS.md) 手工执行。
