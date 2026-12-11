---
name: awp
description: "Maintains a file-based Agent Workspace Protocol (.awp/) workspace with zero-touch Autopilot mode and manages local custom skill directories across coding agents. Use when initializing or adopting AWP (初始化/接入项目), toggling autopilot or loading minimal context (自动托管/上下文恢复), starting tasks (开始任务), saving progress and memory (保存进度), handing off (交接任务), resuming tasks (继续任务), accepting and archiving tasks (验收任务), checking consistency (检查项目), or binding local skill directories, loading, searching, wrapping, checking, syncing, importing, and bundling skills (绑定技能目录/加载技能/搜索/包装/检查/同步/引入/打包技能)."
---

# AWP (Agent Workspace Protocol)

接手或操作工作区前，先定位项目根，按最小冷启动预算读取 `AGENTS.md`、`.awp/workspace.json`、`.awp/TASK.md`、`.awp/HANDOFF.md` 与 `.awp/memory/INDEX.md`（也可运行 [context.mjs](scripts/context.mjs)）。**禁止全量展开 `.awp/memory/*.md` 正文**，仅命中索引「何时读取」时按需单点读取；涉及方向与阶段时补读 `PROJECT.md` / `PLAN.md` 或 [协议正文](references/PROTOCOL.md)。

## 无感自动托管（Autopilot）

当 `.awp/workspace.json` 的 `autopilot` 不为 `false`（默认开启）时，用户无需提及 AWP，全程自动按以下规则运行（详见 [工作流细则](references/WORKFLOWS.md)）：
- **主动询问接力**：新对话或切换智能体若存在未完成任务且用户开场为打招呼、问现状或宽泛表述，先用 2~3 行简报当前进度与下一步并主动询问继续还是开新任务；直接给具体指令则结合工作树实况判断续接或简短确认切换。
- **L0 零写入**：纯问答、只读查看或无新结论 → 不改 `.awp/`，保持静默；
- **L1 轻量落盘**：实质推进（新需求/改代码/决策/验收） → 动代码前先拆 `- [ ]` 执行清单落盘 `TASK.md` 与初始 `HANDOFF.md`，按清单逐项勾选 `- [x]` 并刷新检查点以防中途中断，末尾附 1 行 `[AWP]` 状态；
- **L2 克制记忆**：仅跨任务可复用结论写入 `.awp/memory/` 并登记 `INDEX.md`。通过 `cli.mjs autopilot <on|off|status>` 随时切换；
- **技能自动路由（默认项目内管理）**：对话中提到安装、加载、搜索、引入、同步或管理技能（无需提及 AWP）时，自动调用 `awp skill` / [skill.mjs](scripts/skill.mjs) 链路处理；安装/引入默认落盘到当前项目 `.agents/skills/<name>/`，禁止未指定时只装客户端私有全局目录或因全局已有同名技能而跳过项目内安装。

## 工作区指令路由

| 用户指令 / 命令 | 核心操作 | 参考或脚本 |
| --- | --- | --- |
| 初始化项目 / 接入当前项目 | 排他建立或补齐 `.awp/`、`.agents/skills/`、含自动托管规则的 `AGENTS.md` 与 `CLAUDE.md` 薄指针（支持 `--no-autopilot` / `--no-claude-md` / `--merge-agents`） | [init.mjs](scripts/init.mjs) / [无损接入](references/INITIALIZE.md) |
| 恢复最小上下文 / 开关托管 | 输出 `TASK`、`HANDOFF`、`memory/INDEX.md` 与工作树差异摘要；查看或切换 `autopilot` 开关 | [context.mjs](scripts/context.mjs) / [cli.mjs](scripts/cli.mjs) |
| 开始任务 / 保存进度 / 交接 / 继续 | 归档旧任务、对齐方向建新任务、写五字段精简交接或对照工作树恢复 | [工作流细则](references/WORKFLOWS.md) |
| 验收任务 / 检查项目 | 复跑验收并归档重算链接，或校验 Schema、`autopilot`、无 BOM、大小写与相对链接 | [archive.mjs](scripts/archive.mjs) / [check.mjs](scripts/check.mjs) |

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
