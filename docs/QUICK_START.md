# 五分钟接入与跨平台迁移

## 一、零依赖一键初始化（推荐，无需 Node.js、无需 Git）

在目标项目根目录执行**这一条命令**即可交互式一步到位接入（运行后出现 `[1/2/3]` 极简选单，直接回车选 `[1]`；无需后续再手动跑任何命令，CI/脚本可传 `--yes` / `-Yes` 或 `--mode 1|2|3` 跳过交互）：
- **本机已安装 Node.js >= 18**：
  - `[1]` 无痛瘦宿主（默认推荐）：运行时装入全局 `~/.agents/skills/awp/`、用户级自动注册 MCP & Hooks、项目仅留纯文本 `.awp/` 与入口；
  - `[2]` 个人零 Git 痕迹模式：同 `[1]` 且通过 `.git/info/exclude` 隐藏，团队仓库 `git status` 100% 干净；
  - `[3]` 随仓自包含模式：拷贝完整工具链进 `.agents/skills/awp/` 并自动写入项目级相对路径 MCP & Hooks；
- **未安装 Node.js（或版本 < 18）**：自动提示安装 Node.js 官方 LTS 版本（`https://nodejs.org/`），同时先以零依赖纯脚本完成基础工作区初始化；装好 LTS 后重跑同一条命令即自动进入**无损版本升级模式**补齐全部能力：

- **macOS / Linux**：
  ```sh
  curl -fsSL https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-init.sh | sh
  ```
- **Windows PowerShell**：
  ```powershell
  irm https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-init.ps1 | iex
  ```

## 二、直接从 GitHub 安装全局 Skill / CLI（任意机器）

### 方式 1：推荐 · npm / npx 直接从 GitHub 安装（需 Node.js >= 18）

```sh
npm install -g github:cancannewbie/agent-workspace-protocol
awp install --force
```

若不想全局安装 CLI，可直接通过 `npx` 一次性同步 Skill：

```sh
npx --yes github:cancannewbie/agent-workspace-protocol install --force
```

### 方式 2：免 Git、免 Node.js · 一行远程脚本安装

- **macOS / Linux**：
  ```sh
  curl -fsSL https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-install.sh | sh
  ```
  支持通过环境变量或管道传参定制版本与目标，例如：
  ```sh
  curl -fsSL https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-install.sh | sh -s -- --ref v0.2.0 --clients all
  ```
- **Windows PowerShell**：
  ```powershell
  irm https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-install.ps1 | iex
  ```
  如需指定版本或自定义目录，可在执行前设置环境变量：`$env:AWP_REF = "v0.2.0"`、`$env:AWP_CLIENTS = "all"`、`$env:AWP_HOME = "<自定义目录>"`。

安装器会自动识别并同步到 `~/.agents/skills/awp`、`$CODEX_HOME/skills`（或 `~/.codex/skills`）及 `$CLAUDE_CONFIG_DIR/skills`（或 `~/.claude/skills`）。即使新机器只存在 `~/.codex` / `~/.claude` 而尚未创建 `skills/`，也会自动补建；若未检测到客户端目录，则保底安装到 `~/.agents/skills/awp`。

### 方式 3：克隆源码安装 / 离线便携包 / 随项目自包含

- **克隆仓库安装**：
  ```sh
  git clone https://github.com/cancannewbie/agent-workspace-protocol.git
  cd agent-workspace-protocol
  sh scripts/install.sh --force   # Windows 运行: powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Force
  ```
- **离线/内网机器便携包**：
  ```sh
  awp bundle --out ./awp-portable
  ```
  将 `awp-portable/` 拷至目标机器后运行 `sh install.sh --force`（macOS/Linux）或 `.\install.ps1 -Force`（Windows），目标机器即使无 Node.js 也会自动降级为纯脚本复制。
- **随项目自包含迁移（零机器前置配置）**：
  ```sh
  awp init --target <项目目录> --copy-skill
  ```
  `awp init` 默认开启无感自动托管（`autopilot: true`）并自动排他生成 `CLAUDE.md` 薄指针（仅引用 `@AGENTS.md`）；如接入**存量项目**且希望将入口合并到已有 `AGENTS.md` / `CLAUDE.md`，可传 `--merge-agents`（如需暂不启用可传 `--no-autopilot` / `--no-claude-md`）：
  ```sh
  awp init --target <项目目录> --copy-skill --merge-agents
  ```
  把 `.agents/skills/awp/` 随业务代码提交进 Git，任意新机器克隆项目即可直接生效。

### 无感自动托管与冷启动上下文

- **单文件 MCP Server 与客户端生命周期 Hooks（`v1.0.0`）**：
  - `awp mcp install --client all --target .`（或 `awp mcp config`）：无损写入项目级 `.codex/config.toml`、`.mcp.json` 与 `.cursor/mcp.json`，关机重启后重进项目开对话客户端即自动按 stdio 拉起 `awp-mcp`（对话结束自动退出，无常驻内存占用）；
  - `awp hooks install --client all --target .`：自动向 `.claude/settings.json` 与 `.cursor/hooks.json` 挂载 `SessionStart` 与 `Stop` 钩子，崩溃或遗忘交接时自动追加事件日志与隐形快照。
- **代码锚定记忆代谢、个人大脑与跨仓联邦（`v0.7.0`）**：
  - `awp memory save|audit|confirm|retire|recall`：将长期记忆绑定代码锚点（文件/符号），代码删改自动标记 `suspect`，修改相关文件时精准按路径召回；
  - `awp profile init|set|show` & `awp radar`：把个人工程偏好/红线留在用户级 `~/.awp/` 跨项目继承，并用 `awp radar` 一览本机所有项目的当前进度；
  - `--local-state` 与 `links`：团队协作仓用 `awp init --local-state` 把个人断点排除在 `.git/info/exclude`，多仓联调通过 `awp context --with-links` 只读拉取关联仓库摘要。
- **抗强杀事件内核、死胡同账本与零信任证据（`v0.6.0`）**：
  - `awp task start|plan|step|complete`：结构化事件日志（`.awp/state.json` + `.awp/journal.jsonl`）自动渲染 `TASK.md` 与 `HANDOFF.md`，中断不丢失现场；
  - `awp deadend add|list`：记录已否决路径（`.awp/dead-ends.jsonl`），切换智能体冷启动时置顶高亮，避免重踩死胡同；
  - `awp verify --cmd ... --step S1`：真实跑命令签发带代码树指纹的 `attested` 证据（改代码自动变 `stale`），并支持文件白名单越界检测与连续失败自动熔断升维（`awp verify lock|resolve`）。
- **多客户端薄指针适配与隐形快照（`v0.5.0`）**：
  - `awp init --adapters all`（或独立运行 `awp adapt --target .`）：基于唯一规则源 `AGENTS.md` 一键生成 `CLAUDE.md`、`.cursor/rules/awp.mdc` 与 `.github/copilot-instructions.md` 薄指针；`auto` 模式下检测到 `.cursor/` 或 `.github/` 目录也会自动补齐；
  - `awp skill add ./my-skill.zip --target .`：直接从 `.zip` 压缩包把技能安装进项目 `.agents/skills/<name>/`（内置路径穿越安全校验）；
  - `awp checkpoint create | list | restore | prune`：不污染 `git log` 与 `stash list` 的隐形 Git 时间胶囊，高风险修改前随时留档、改坏随时无损回滚。
- **开箱即用（零提及全程托管）**：初始化一次后无需再提 AWP，日常对话中智能体会自动按三档价值闸门维护 `TASK.md`、`HANDOFF.md` 与 `memory/INDEX.md`（纯问答零写入、动代码前先拆可勾选执行清单（`- [ ]`）落盘并逐项勾选刷新检查点，额度耗尽或中途中断后新智能体可无损接替，跨任务硬知识才入记忆）；新对话或切换智能体若存在未完成任务且开场宽泛，会主动简报并询问是否继续；对话中提到安装/加载/搜索/管理技能时会自动走 `awp skill` 管理链路，且默认安装到当前项目 `.agents/skills/`（禁止擅自只装全局或因全局已有同名而跳过项目安装）。
- **随时开关**：运行 `awp autopilot status | on | off`（或对话直接说“暂停/开启 AWP 自动托管”）。
- **最小上下文恢复（不重读完整记忆）**：运行 `awp context --target <项目目录>` 一次查看 `TASK`、`HANDOFF`、`memory/INDEX.md` 索引与 Git 工作树变更摘要（绝不批量展开 `.awp/memory/*.md` 正文）。

### 常用维护、环境变量与自定义技能管理

- **环境变量定制**：支持 `CODEX_HOME`、`CLAUDE_CONFIG_DIR` 与 `AWP_SKILL_TARGETS`（多路径用逗号或系统路径分隔符分隔）。
- **显式筛选/自定义目标**：`--clients agents,codex,claude,cursor,gemini,all` 或 `--targets <目录1,目录2>`。
- **健康检查与卸载**：`awp doctor` 检查全局副本是否与源一致；`awp install --uninstall` 仅卸载 `awp`，不影响其他技能。
- **管理你自己的本地技能目录与加载技能（AWP-005）**：
  ```sh
  awp skill source add <你的本地技能目录>    # 绑定本地技能目录（配置存 ~/.awp/config.json）
  awp skill load <技能名或本地路径>          # 加载技能正文与附带资源（会话中可直接说“使用 AWP 加载技能 ...”）
  awp skill wrap <裸目录>                    # 若目录下暂无 SKILL.md，无损一键生成后再加载
  awp skill search <关键词>                  # 跨绑定源、项目与全局模糊搜索技能
  awp skill sync                             # 按 SHA-256 增量同步本地源变更到各客户端（加 --to-project 同步进项目）
  awp skill add <技能名或路径> --target <业务项目>
  awp skill bundle --all --out ./my-skills-bundle
  ```

## 三、常用 8 条自然语言指令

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

## 四、纯提示词降级方案（未安装全局 Skill 且无脚本权限）

如果目标客户端未自动发现全局或项目内 Skill，在首条消息中指定 Skill 路径（如项目内 `.agents/skills/awp/SKILL.md`）：

> 请读取 `.agents/skills/awp/SKILL.md`。使用 AWP 接入当前项目。
> 从现有说明提取已确认的目标与约束，其余填“待确认”。仅创建缺失文件，保留已有内容。报告新增、保留、冲突和待确认项。

手工操作按 [无损接入步骤](../.agents/skills/awp/references/INITIALIZE.md) 使用 [最小模板](../.agents/skills/awp/templates/minimal/)。已有 `AGENTS.md` 如需追加入口，将其作为一次明确的后续编辑。可先看 [报销汇总示例](../examples/expense-report/README.md)。
