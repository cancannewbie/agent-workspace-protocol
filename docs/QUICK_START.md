# 五分钟接入与跨平台迁移

## 一、在任意机器安装（Windows / macOS / Linux）

### 方式 1：从仓库一键安装（支持有或无 Node.js）

- **macOS / Linux**：
  ```sh
  sh scripts/install.sh --force
  ```
- **Windows PowerShell**：
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Force
  ```
- **跨平台 Node.js / npm 全局命令（可选）**：
  ```sh
  node .agents/skills/awp/scripts/install.mjs --force
  # 如希望全局直接使用 `awp` 命令（需 Node.js >= 18）：
  npm link
  ```

安装脚本会自动识别并同步到 `$HOME/.agents/skills/awp`、`$CODEX_HOME/skills`（或 `~/.codex/skills`）及 `$CLAUDE_CONFIG_DIR/skills`（或 `~/.claude/skills`）。即使新机器只存在 `~/.codex` / `~/.claude` 而尚未创建 `skills/`，也会自动补建；若未检测到客户端目录，则保底安装到 `~/.agents/skills/awp`。

### 方式 2：离线或内网机器（便携包迁移）

在一台机器上生成完全脱离本仓库的离线便携包，复制到任意新机器即可一键安装：

```sh
node .agents/skills/awp/scripts/cli.mjs bundle --out ./awp-portable
```

将 `awp-portable/` 拷至目标机器后运行 `./install.sh --force`（macOS/Linux）或 `.\install.ps1 -Force`（Windows）；目标机器即使没有安装 Node.js 也会自动降级为纯脚本复制。

### 方式 3：随项目自包含迁移（零机器前置配置）

初始化项目时带上 `--copy-skill`，把 `.agents/skills/awp/` 随业务代码一起提交到 Git 仓库。任何新机器克隆项目后，智能体即可直接从项目内目录发现并执行 AWP，无需提前做机器级安装：

```sh
node .agents/skills/awp/scripts/cli.mjs init --target <项目目录> --copy-skill
```

### 常用维护与环境变量

- **环境变量定制**：支持 `CODEX_HOME`、`CLAUDE_CONFIG_DIR` 与 `AWP_SKILL_TARGETS`（多路径用逗号或系统路径分隔符分隔）。
- **显式筛选/自定义目标**：`--clients agents,codex,claude,cursor,gemini,all` 或 `--targets <目录1,目录2>`。
- **健康检查与卸载**：`node .agents/skills/awp/scripts/cli.mjs doctor` 检查全局副本是否与源一致；`--uninstall` 仅卸载 `awp`，不影响其他技能。

## 二、常用 8 条自然语言指令

| 指令 | 执行效果 |
| --- | --- |
| 使用 AWP 初始化项目 | 建立统一工作空间（`.awp/`、`.agents/skills/`、`AGENTS.md`） |
| 使用 AWP 接入当前项目 | 无损补充缺失协议文件，保留既有 `AGENTS.md` 并给出入口合并建议 |
| 使用 AWP 开始任务 | 检查旧任务归档，建立新任务 ID、目标及可验证验收条件 |
| 使用 AWP 保存进度 | 更新 `HANDOFF.md` 关键进展，并沉淀可复用经验到 `.awp/memory/` |
| 使用 AWP 交接任务 | 生成精简且可独立恢复的五字段交接文档 |
| 使用 AWP 继续任务 | 读取核心文件并核对工作树现状，从下一步恢复执行 |
| 使用 AWP 验收任务 | 独立复跑验证成果，标记完成并按需归档至 `.awp/archive/` |
| 使用 AWP 检查项目 | 校验目录、Schema、UTF-8 无 BOM、磁盘大小写、ID 一致性与全部相对链接 |

## 三、纯提示词降级方案（未安装全局 Skill 且无脚本权限）

如果目标客户端未自动发现全局或项目内 Skill，在首条消息中指定 Skill 路径（如项目内 `.agents/skills/awp/SKILL.md` 或你本地克隆的 `agent-workspace-protocol/.agents/skills/awp/SKILL.md`）：

> 请读取 `.agents/skills/awp/SKILL.md`。使用 AWP 接入当前项目。
> 从现有说明提取已确认的目标与约束，其余填“待确认”。仅创建缺失文件，保留已有内容。报告新增、保留、冲突和待确认项。

手工操作按 [无损接入步骤](../.agents/skills/awp/references/INITIALIZE.md) 使用 [最小模板](../.agents/skills/awp/templates/minimal/)。已有 `AGENTS.md` 如需追加入口，将其作为一次明确的后续编辑。可先看 [报销汇总示例](../examples/expense-report/README.md)。
