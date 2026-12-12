# Agent Workspace Protocol (AWP)

[![AWP CI](https://github.com/cancannewbie/agent-workspace-protocol/actions/workflows/ci.yml/badge.svg)](https://github.com/cancannewbie/agent-workspace-protocol/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/cancannewbie/agent-workspace-protocol)](https://github.com/cancannewbie/agent-workspace-protocol/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**AWP** 是一套基于项目内纯文本文件（Markdown + JSON）的跨智能体协作协议：不依赖数据库、后台服务或特定 IDE，让 **Antigravity / Codex / Claude Code / DeepSeek Harness / Cursor** 等任意编程智能体在同一工作区中无损接力、统一管理本地技能，并在切换会话或机器后零失真恢复进度。

---

## ⚡ 一键使用（只看这里就够了）

在你的项目根目录执行**这一条命令**即可全套就绪（已装 Node.js >= 18 时自动启用完整工作区、薄指针、项目内 Skill/MCP、Hooks 并自动写入项目级 MCP 配置——**以后无论是否关机重启，重新进入项目开对话都会自动拉起 `awp-mcp`**；未安装时会自动完成基础初始化并提示安装 Node.js 官方 LTS 版本 `https://nodejs.org/`）：

- **macOS / Linux**：
  ```sh
  curl -fsSL https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-init.sh | sh
  ```
- **Windows PowerShell**：
  ```powershell
  irm https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-init.ps1 | iex
  ```

完成后照常和任意智能体对话即可：任务、交接、记忆会自动维护，开新对话或切换智能体会自动接续，不用记任何指令；已存在 AWP 记录的项目重跑同一条命令会自动进入无损版本升级模式。
（已有 Node.js >= 18 时也可用 `npx --yes github:cancannewbie/agent-workspace-protocol init`；想暂停自动托管直接对智能体说“暂停 AWP 自动托管”或把 `.awp/workspace.json` 的 `"autopilot"` 设为 `false`。）

> 下面的内容都是进阶说明，按需查阅即可。

---

## 四大关键能力与真实应用场景

### 1. 初始化即无感托管（Autopilot）：对话中全自动接力，且克制不啰嗦
- **典型场景**：初始化一次后，日常只顾写代码或聊需求，不需要反复手敲“开始任务 / 保存进度 / 交接任务”；开新对话或切换另一款智能体时自动接续进度，同时**不重读全量记忆文件**撑爆上下文。
- **核心机制**：
  - **默认开启、随时可开关**：`.awp/workspace.json` 默认启用 `"autopilot": true`（保留 `protocolVersion: "0.1.0"` 完全向后兼容），可随时通过 `awp autopilot off | on | status` 切换。
  - **硬工具 + 生命周期 Hooks 双轨增强（`v1.0.0`）**：除开箱即用的 `AGENTS.md` 纯文本托管外，提供零依赖单文件 `awp mcp serve`（暴露 `awp_resume` / `awp_checkpoint` / `awp_verify` / `awp_deadend_record` / `awp_memory_manage` / `awp_skill_install` / `awp_skill_load`）与 `awp hooks install`（`SessionStart`/`Stop` 自动追加事件日志与隐形快照兜底），支持 `awp adapt` 一键投影 `CLAUDE.md`、`.cursor/rules/awp.mdc`、`.github/copilot-instructions.md` 薄指针。
  - **三档价值闸门（绝不写流水账）**：纯问答与只读查看**零写入**；实质推进（新需求/改代码/决策/验收）静默维护 `TASK.md` 与精简五要素 `HANDOFF.md`（每项 1~2 行，末尾仅附 1 行 `[AWP]` 状态）；仅跨任务硬知识沉淀到 `.awp/memory/`。
  - **自适应免单独维护**：根目录 `AGENTS.md` 作为单一规则源，初始化默认排他生成 3 行 `CLAUDE.md` 薄指针（仅引用 `@AGENTS.md`，可用 `--no-claude-md` 关闭），切换 Antigravity / Codex / Claude Code / Cursor 无需分别维护多套规则。
  - **最小上下文恢复（`awp context`）**：新会话冷启动只读 `TASK.md`、`HANDOFF.md`、`memory/INDEX.md` 索引及工作树变更，**禁止全量展开 `.awp/memory/*.md` 正文**，仅命中索引「何时读取」时单点加载。

### 2. 跨客户端无损接力：换了工具也能直接干，不偏航不丢进度
- **典型场景**：用 **Antigravity** 拆解需求建好任务 → 切到 **Codex** 补用例写代码 → 转给 **DeepSeek Harness** / **Claude Code** 修复测试 → 最后回到 **Antigravity** 独立复跑验收并归档。
- **核心保障**：
  - **方向防偏离（`AWP-002`）**：`.awp/PROJECT.md` 与 `.awp/PLAN.md` 锁定目标、**非目标**与工程约束，智能体开新任务或做取舍前强制对齐，冲突时先确认再改写。
  - **交接即实证（`AWP-006`）**：`.awp/HANDOFF.md` 固定五要素（任务 ID、实际进度、实测命令输出/退出码、未完与阻塞、唯一可执行下一步），没有实跑证据的一律标「未验证」。
  - **长期知识沉淀（`AWP-004`）**：把踩坑结论与架构约束记入 `.awp/memory/`，按需索引加载，不污染上下文。

### 3. 本地技能目录统一管理：你的技能，一句话跨端加载与同步
- **典型场景**：本地攒了一堆提示词、脚本或半成品技能文件夹，想让不同客户端随时按名称加载、改完一处自动同步所有端、或打包带到离线机器。
- **开箱即用**：
  - **用户级目录绑定**：`awp skill source add <你的本地目录>` 将配置保存在 `~/.awp/config.json`（不向业务项目写入任何本机路径），智能发现**单技能目录**、**扁平技能库**及**最多 3 层分类目录**。
  - **一句话直接加载**：发送 `使用 AWP 加载技能 <名称或路径>`（或运行 `awp skill load <名称|路径>`），直接返回 `SKILL.md` 正文与附带脚本/文档索引；若遇到无 `SKILL.md` 的裸目录会提示用 `awp skill wrap <目录>` 一键无损包装。
  - **增量同步与离线便携**：本地改完技能后运行 `awp skill sync` 按 SHA-256 仅更新发生变化的客户端副本；运行 `awp skill bundle --all --out ./my-skills-bundle` 导出含纯 Shell / PowerShell 安装器的零 Node.js 离线包。

### 4. 存量项目无损接入 & 确定性体检：零覆盖风险，防跨平台踩坑
- **典型场景**：向一个已有代码、已有 `AGENTS.md` 的老项目接入 AWP，且团队成员同时使用 Windows / macOS / Linux。
- **开箱即用**：
  - **安全排他接入**：`awp init` 仅补齐缺失文件并默认排他生成 `CLAUDE.md` 薄指针，既有文件原字节保留；确认要合入入口时可加 `--merge-agents`（幂等追加无感托管规则），如需关闭自动托管或跳过薄指针可传 `--no-autopilot` / `--no-claude-md`。
  - **跨平台一键体检**：`awp check` 自动核对 `.awp/workspace.json` Schema、UTF-8 无 BOM、任务/交接 ID 一致性、符号链接/重解析点隔离、全项目 Markdown 断链，以及**磁盘真实文件名大小写**（提前拦截 Windows/macOS 下隐藏的大小写错误，防止迁移到 Linux 后失效）。

---

## 一分钟从 GitHub 安装（支持 Windows / macOS / Linux）

### 方式 1：推荐 · npm / npx 直接从 GitHub 安装全局 `awp` CLI + Skill（需 Node.js >= 18）

```sh
npm install -g github:cancannewbie/agent-workspace-protocol
awp install --force
```

免全局安装一次性同步 Skill：`npx --yes github:cancannewbie/agent-workspace-protocol install --force`

### 方式 2：免 Git、免 Node.js · 一行远程脚本安装 Skill

- **macOS / Linux**：
  ```sh
  curl -fsSL https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-install.sh | sh
  ```
- **Windows PowerShell**：
  ```powershell
  irm https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-install.ps1 | iex
  ```

安装器会自动识别 `~/.agents/skills`、`$CODEX_HOME/skills`（或 `~/.codex/skills`）、`$CLAUDE_CONFIG_DIR/skills`（或 `~/.claude/skills`），并支持 `AWP_SKILL_TARGETS` 自定义多路径。

### 方式 3：随项目自包含分发 / 离线便携包 / 克隆源码

- **随业务仓库零配置分发**（新机器克隆你的项目即自带 AWP，无需提前装全局环境）：
  ```sh
  awp init --target <项目目录> --copy-skill --merge-agents --with-claude-md
  ```
- **导出 AWP 离线便携包**（拷到无网机器运行 `sh install.sh --force` 或 `.\install.ps1 -Force`）：
  ```sh
  awp bundle --out ./awp-portable
  ```
- **开发者克隆源码**：`git clone https://github.com/cancannewbie/agent-workspace-protocol.git` 后在根目录运行 `npm link && awp install --force`。

---

## 常用自然语言指令 & 本地技能命令速查

### 工作区托管控制与日常指令

```sh
awp init --target <项目目录> --copy-skill   # 一次初始化，默认开启 autopilot 并生成 CLAUDE.md 薄指针
awp autopilot status | on | off             # 随时查看或开关无感自动托管（或对话说“暂停/开启 AWP 自动托管”）
awp context                                 # 提取最小冷启动上下文（含 INDEX.md 与工作树状态，不展开记忆正文）
```

如需显式控制某一步骤，仍可在任意智能体中直接使用 8 条自然语言指令：

| 指令 | 执行效果 |
| --- | --- |
| `使用 AWP 初始化项目` / `接入当前项目` | 建立或无损补齐 `.awp/`、`.agents/skills/` 与入口，保留既有 `AGENTS.md` |
| `使用 AWP 开始任务` | 检查旧任务归档，对齐方向后建立任务 ID 与可验证验收条件 |
| `使用 AWP 保存进度` | 更新 `HANDOFF.md` 实测进展，并沉淀长期经验到 `.awp/memory/` |
| `使用 AWP 交接任务` / `继续任务` | 输出五字段精简交接，或从工作树实况与交接恢复执行 |
| `使用 AWP 验收任务` | 独立复跑验证成果，标记完成并归档至 `.awp/archive/`（自动重算相对链接） |
| `使用 AWP 检查项目` | 校验目录、Schema、UTF-8 无 BOM、磁盘大小写、ID 一致性与全部相对链接 |

### 本地技能目录常用命令（`awp skill`）

```sh
awp skill source add <你的本地技能目录>         # 绑定本地技能目录（支持嵌套分类，存 ~/.awp/config.json）
awp skill load <技能名或本地路径>               # 加载技能正文与资源（或对智能体说“使用 AWP 加载技能 ...”）
awp skill wrap <无 SKILL.md 的裸目录>          # 无损补齐标准 SKILL.md，不改动原有脚本/文档
awp skill search <关键词>                       # 跨项目、绑定源与全局目录模糊搜索技能
awp skill sync                                  # 本地改完后按 SHA-256 增量同步到各客户端（加 --to-project 入项目）
awp skill add <技能名或路径> --target <项目>     # 无损排他引入到某个业务项目
awp skill bundle --all --out ./my-skills-bundle # 导出无 Node.js 离线多技能便携包
```

---

## 主流客户端兼容矩阵

| 客户端 | 项目入口文件 | 技能目录 | 建议初始化参数 |
| --- | --- | --- | --- |
| **Antigravity** | `AGENTS.md` | `.agents/skills/` · `~/.agents/skills/` | `awp init --copy-skill`（默认已开启 Autopilot） |
| **Codex** | `AGENTS.md` | `.agents/skills/` · `$CODEX_HOME/skills`（`~/.codex/skills`） | `awp init --merge-agents` |
| **Claude Code** | `CLAUDE.md`（薄指针）→ `AGENTS.md` | `.agents/skills/` · `$CLAUDE_CONFIG_DIR/skills`（`~/.claude/skills`） | `awp init`（默认自动生成薄指针，无需重复维护） |
| **DeepSeek Harness** | `AGENTS.md` / 显式提示 | `.agents/skills/` | `awp init --copy-skill` |
| **Cursor / Gemini CLI** | `AGENTS.md` | `~/.cursor/skills/` · `~/.gemini/skills/` | `awp install --clients all --force` |

---

## 六项核心规范（v0.1.0 契约）

| 编号 | 协议规范 | 解决的问题 | 规范分卷 |
| --- | --- | --- | --- |
| **AWP-001** | Workspace Specification | 工作空间如何组织 | [AWP-001.md](specification/AWP-001.md) |
| **AWP-002** | **Project Direction（核心）** | 如何确定统一执行方向 | [AWP-002.md](specification/AWP-002.md) |
| **AWP-003** | Task Lifecycle | 如何创建、执行、完成任务 | [AWP-003.md](specification/AWP-003.md) |
| **AWP-004** | Memory Management | 什么信息值得长期保存 | [AWP-004.md](specification/AWP-004.md) |
| **AWP-005** | Skill Management | 如何发现、共享、复用技能 | [AWP-005.md](specification/AWP-005.md) |
| **AWP-006** | **Handoff & Verification（核心）** | 如何交接任务及验证成果 | [AWP-006.md](specification/AWP-006.md) |

> 完整单页可携带总纲见 [PROTOCOL.md](.agents/skills/awp/references/PROTOCOL.md)，工作区校验 Schema 见 [workspace.schema.json](schemas/workspace.schema.json)。

---

## 仓库自测与文档导航

```sh
npm test            # 运行 T01~T13 全套跨平台自动化验收
npm run awp:context # 查看当前最小冷启动上下文（不含全量记忆正文）
npm run awp:check   # 校验当前工作区结构、Schema、ID 一致性、大小写与相对链接
npm run awp:doctor  # 核验本机全局 Skill 副本与源包是否完全一致
```

- [五分钟接入与跨平台迁移](docs/QUICK_START.md) · [八大工作流细则](.agents/skills/awp/references/WORKFLOWS.md) · [最小模板](.agents/skills/awp/templates/minimal/)
- [报销汇总示例](examples/expense-report/README.md) · [协议验收记录](docs/ACCEPTANCE.md) · [可复现用例](tests/SCENARIOS.md) · [路线图](docs/ROADMAP.md)
- [变更日志](CHANGELOG.md) · [MIT 许可协议](LICENSE) · 本项目自身使用 [AGENTS.md](AGENTS.md) 进入维护。
