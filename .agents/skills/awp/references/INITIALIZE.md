# 无损接入

> 若环境支持 Node.js，可直接运行 `node ../scripts/init.mjs --target <目标项目根> [--copy-skill]` 执行同等语义的排他接入；无 Node.js 时按以下步骤手工执行。

1. 确定目标项目根及本 Skill 所在位置。读取目标根已有 AGENTS.md 和现有 AWP 元数据。按 [版本规则](PROTOCOL.md)判断可否写入。元数据缺失但 .awp 中已有文件时，依据本次接入的旧资料确认归属。若是已知由同次初始化中断产生的目录，按下一步补齐。
2. 使用 [最小模板](../templates/minimal/) 枚举根 AGENTS.md、.awp 下六个文件和 .agents/skills/ 目录，并默认排他生成极简 `CLAUDE.md` 薄指针（仅引用 `@AGENTS.md`，不复制规则正文；如不需生成可传 `--no-claude-md`）。先创建工作区元数据（默认 `"autopilot": true`，传 `--no-autopilot` 设为 `false`），降低中断后归属不明的概率。根据目标项目已有资料填已知信息，其余保留“待确认”。将 JSON 模板的 projectId 替换成目标项目稳定 ID。
3. 逐路径只创建缺失项。文件写入使用排他创建语义，例如 Windows 的 FileMode.CreateNew，避免检查与写入之间覆盖别人刚建的文件。处理指向外部的链接、路径类型冲突和大小写冲突时跳过受影响分支。已有 `AGENTS.md` 或 `CLAUDE.md` 保持原样；若其中缺少入口或指针，报告差异并提供 `--merge-agents` 幂等追加选项。
4. 如需随项目分发 Skill，从本包复制整个 awp 目录到 .agents/skills/awp。若位置已存在则保留现有包并报告差异。源与目标相同则跳过；枚举工作区模板与复制 Skill 是两项操作。
5. 若目标项目已存在合法的 `.awp/workspace.json`（已有工作区记录），重跑初始化自动进入**版本升级模式（`upgrade`）**：绝不清理或覆盖既有记录（`workspace.json`、`PROJECT.md`、`PLAN.md`、`TASK.md`、`HANDOFF.md`、`.awp/memory/*`、`.awp/archive/*`），仅按需补齐缺失文件、原地升级 `AGENTS.md` 中的 `无感自动托管（Autopilot）` 规则区块并按哈希增量更新项目内 `.agents/skills/awp/`（若已存在或传了 `--copy-skill`）。已是最新版本时保持零写入。
6. 报告新增、升级、保留、冲突和待确认项。核对版本、目录、链接、任务和交接 ID。重跑时保持未变更文件字节和时间戳不变。
