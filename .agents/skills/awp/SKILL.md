---
name: awp
description: "Maintains a file-based Agent Workspace Protocol (.awp/) workspace and manages custom skills across coding agents. Use when initializing or adopting AWP (初始化/接入项目), starting tasks (开始任务), saving progress and memory (保存进度), handing off (交接任务), resuming tasks (继续任务), accepting and archiving tasks (验收任务), checking consistency (检查项目), or creating, checking, syncing, importing, and bundling custom skills (创建/盘点/检查/同步/引入/打包自定义技能)."
---

# AWP (Agent Workspace Protocol)

接手或操作工作区前，先定位目标项目根，按顺序读取 `AGENTS.md`、`.awp/workspace.json`、`.awp/TASK.md` 与 `.awp/HANDOFF.md`。仅当涉及方向、阶段、长期知识或协议细节时，按需读取 `.awp/PROJECT.md`、`.awp/PLAN.md`、`.awp/memory/INDEX.md` 及 [协议正文](references/PROTOCOL.md)。

## 工作区指令路由

| 用户指令 | 核心操作 | 参考或脚本 |
| --- | --- | --- |
| 初始化项目 | 从空/新目录建立 `.awp/`、`.agents/skills/` 与入口 `AGENTS.md` | [init.mjs](scripts/init.mjs) / [无损接入](references/INITIALIZE.md) |
| 接入当前项目 | 排他补齐缺失协议文件，保留已有 `AGENTS.md` 并给出入口合并建议 | [init.mjs](scripts/init.mjs) / [无损接入](references/INITIALIZE.md) |
| 开始任务 | 确认旧任务已归档，对齐方向后在 `TASK.md` 建新任务并同步 `HANDOFF.md` ID | [工作流细则](references/WORKFLOWS.md) |
| 保存进度 | 更新 `HANDOFF.md` 当前进展、实测验证与下一步，并沉淀经验到 `.awp/memory/` | [工作流细则](references/WORKFLOWS.md) |
| 交接任务 | 按精简五字段写入可独立恢复的 `HANDOFF.md`（禁止非法行号链接或额外目录） | [工作流细则](references/WORKFLOWS.md) |
| 继续任务 | 对照 `TASK.md`、`HANDOFF.md` 与工作树现状解决偏差，从下一步恢复执行 | [工作流细则](references/WORKFLOWS.md) |
| 验收任务 | 逐项核对证据并标记「已完成」，使用归档脚本快照至 `.awp/archive/` 并重算链接 | [archive.mjs](scripts/archive.mjs) / [工作流细则](references/WORKFLOWS.md) |
| 检查项目 | 校验目录、Schema、UTF-8 无 BOM、磁盘大小写、ID 一致性及全部相对链接 | [check.mjs](scripts/check.mjs) / [工作流细则](references/WORKFLOWS.md) |

## 自定义技能管理（AWP-005）

使用统一入口 [skill.mjs](scripts/skill.mjs)（或 `awp skill ...`）管理你自己创建的技能（操作流程详见 [工作流细则](references/WORKFLOWS.md)）：

| 用户指令 | 对应命令 |
| --- | --- |
| 创建自定义技能 | `node <skill>/scripts/skill.mjs new <name> [--with-scripts] [--source <dir>]` |
| 盘点技能 / 检查技能规范 | `node <skill>/scripts/skill.mjs list` · `check [name] [--source <dir>]` |
| 同步到各客户端 / 卸载 | `node <skill>/scripts/skill.mjs install <name>|--all --force` · `uninstall <name>` |
| 引入自定义技能到项目 | `node <skill>/scripts/skill.mjs add <name> --target <项目根> [--source <dir>]` |
| 核验一致性 / 导出便携包 | `node <skill>/scripts/skill.mjs doctor [name]` · `bundle <name>|--all --out <dir>` |

## 脚本与降级说明

- 有 Node.js（>= 18）时优先使用 [cli.mjs](scripts/cli.mjs) 或 `scripts/` 下零依赖脚本（另提供无 Node.js 安装脚本 [install.sh](scripts/install.sh) 与 [install.ps1](scripts/install.ps1)）。
- 无 Node.js 或受限于只读脚本策略时，严格按 [无损接入](references/INITIALIZE.md)、[工作流细则](references/WORKFLOWS.md) 与 [最小模板](templates/minimal/) 手工执行同语义操作。
