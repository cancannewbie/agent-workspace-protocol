# Agent Workspace Protocol (AWP)

[![AWP CI](https://github.com/cancannewbie/agent-workspace-protocol/actions/workflows/ci.yml/badge.svg)](https://github.com/cancannewbie/agent-workspace-protocol/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/cancannewbie/agent-workspace-protocol)](https://github.com/cancannewbie/agent-workspace-protocol/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**AWP v1.3.0** 是一套 **零外部依赖、瘦宿主无痛接入** 的跨智能体协作协议与可自进化本地运行时：把“重运行时与 MCP/Hooks”留在用户全局一次装好，把“业务项目”还原成最薄、最纯粹的纯文本协作面（`protocolVersion: "0.1.0"` 向后兼容），让 **Antigravity / Codex / Claude Code / DeepSeek Harness / Cursor / GitHub Copilot** 在任何语言与工具链仓库中真正做到 **零污染接入、零绝对路径泄漏、切换无感、越用越稳**。

---

## ⚡ 一键使用（只看这里就够了）

在目标项目根目录执行**这一条命令**即可无痛接入（已存在 AWP 记录的项目重跑同一条命令自动进入**无损版本升级模式**，完整保留所有历史任务/交接/记忆/归档）：

- **macOS / Linux**：
  ```sh
  curl -fsSL https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-init.sh | sh
  ```
- **Windows PowerShell**：
  ```powershell
  irm https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-init.ps1 | iex
  ```

### 默认行为（瘦宿主 · 胖全局 · 零侵入）

- **已安装 Node.js >= 18**：一条命令自动完成：
  1. 将完整运行时与技能同步到本机全局 `~/.agents/skills/awp/`（以及检测到的客户端全局技能目录），**不向业务仓库塞入上万行 JS 代码**（如需随仓自包含可显式加 `--vendor` / `-Vendor`）；
  2. 在项目内仅初始化纯文本 `.awp/` 与根目录 `AGENTS.md`（默认 `"autopilot": true`）及多客户端薄指针（`CLAUDE.md`，检测到 `.cursor/` / `.github/` 时按需补齐）；
  3. 在**用户级（`--scope user`）**为检测到的本机客户端无损挂载生命周期 Hooks 与 `awp-mcp`（遇到含注释的 JSONC 自动安全跳过，**绝不向业务仓库写入本机绝对路径或冗余 `.mcp.json`**；无 `.awp/` 的非 AWP 项目自动静默放行）。
  4. 个人在团队存量仓库静默使用时，可加 `--zero-footprint` / `-ZeroFootprint`，通过 `.git/info/exclude` 隐藏 `.awp/` 与新建入口，保证 `git status` 100% 干净。
- **未安装 Node.js（或版本 < 18）**：自动输出 **Node.js 官方 LTS 版本（`https://nodejs.org/`）** 安装指引，同时以零依赖纯脚本完成基础工作区初始化（装好官方 LTS 后重跑同一条命令即自动无损升级补齐全部 `v1.3.0` 能力）。

> 已有 Node.js >= 18 时也可用 `npx --yes github:cancannewbie/agent-workspace-protocol init`（加 `--zero-footprint` 个人零痕迹，或 `--copy-skill --auto-hooks --auto-mcp` 随仓分发）；想暂停自动托管直接把 `.awp/workspace.json` 的 `"autopilot"` 设为 `false` 或运行 `awp autopilot off`。

---

## 核心能力与真实应用场景（v1.2.0）

### 1. 一条命令全套启动 & 无感自动托管（Autopilot）& 冷启动无感更新
- **写前拆清单与阶段落盘（抗中途中断）**：接到自然语言需求时，智能体在改动业务代码前先拆成可勾选执行清单（`- [ ]`）落盘 `TASK.md` 与初始 `HANDOFF.md`，每完成一项立即勾选 `- [x]` 并刷新检查点；纯问答与只读查看保持零写入。
- **切换主动询问接力**：开启新对话或切换智能体时先最小冷启动读取 `workspace.json`、`TASK.md`、`HANDOFF.md` 与 `memory/INDEX.md`（不展开全量记忆正文），若存在未完成任务且开场宽泛则先简报并主动询问是否续接。
- **启动自动检测 & 后台无感升级**：在 `SessionStart`、`awp context` 或 MCP 启动时自动后台检查版本更新（6 小时冷却、源仓库防自覆盖、断网静默不阻塞）；发现新版本时后台无损升级项目内 `.agents/skills/awp/` 与全局 Skill 副本，100% 保留既有任务/交接/记忆/进化记录（可用 `awp update off` 或 `AWP_AUTO_UPDATE=0` 关闭）。

### 2. 单文件零依赖 MCP Server & 四阶段生命周期 Hooks（硬接管兜底）
- **7 Tools + 5 Resources + 3 Prompts（`awp mcp serve`）**：通过 stdio JSON-RPC 2.0 进程内直调暴露 `awp_resume`、`awp_checkpoint`、`awp_verify`、`awp_deadend_record`、`awp_memory_manage`、`awp_skill_install` 与 `awp_skill_load`，并提供 `awp://context` 等 5 个只读 Resource 与 3 个标准化 Prompt。
- **四阶段 Hooks 自动注入与事前拦截（`awp hooks`）**：优先写入跨机通用的相对路径；`SessionStart` 注入真实精简现场与死胡同红线；`Stop` 对比 `codeTreeHash` 智能去重并防止覆盖外部手改；`PreCompact` 在压缩前抢救快照；`PreToolUse` 在改文件/执行命令前拦截白名单越界与 `safetyGates` 高危操作。

### 3. 抗强杀事件内核、死胡同账本、零信任证据与步骤级熔断
- **抗强杀事件日志与双源防覆盖（`awp task`）**：结构化 `.awp/state.json` + 只追加 `.awp/journal.jsonl` 渲染 `TASK.md`/`HANDOFF.md`，记录 `renderedHashes` 防覆盖外部手改（`awp task sync`）；`task complete` 默认阻断 `stale` 伪完成，`archive --reset` 自动轮转日志。
- **负向记忆 / 死胡同账本（`awp deadend`）**：记录“试过但失败的方案 + 客观报错 + 禁止再试条件”到 `.awp/dead-ends.jsonl`，冷启动置顶高亮提醒，支持 `--global` 跨任务保留。
- **零信任证据与步骤级基线白名单（`awp verify`）**：绑定 `exitCode + stdoutHash + codeTreeHash` 签发 `attested` 证据，代码变更自动降级 `stale`；步骤进入 `in_progress` 自动锁定 `baselineHashes`，避免跨步骤未提交文件误报越界。

### 4. 隐形 Git 时间胶囊 & Claude 级记忆代谢引擎
- **隐形 Git 快照（`awp checkpoint`）**：使用独立临时索引与私有 `refs/awp/checkpoints/*` 保存/回滚完整工作区现场，**零污染 `git log` 与 `git stash list`**（回滚前自动保留 `pre-restore-backup`）。
- **分类记忆、预算召回与定期整理（`awp memory`）**：支持 `type` 分类（`decision/feedback/pitfall/reference/user`）与 `smart` 符号锚点防误报；支持 `append`/`patch` 增量更新、`recall --budget` 硬截断、`INDEX.md` 200 行硬上限、`--cache-friendly` 分层以及 `consolidate` 整理与死胡同升华。

### 5. 项目内技能统一管理（含 `.zip` 原生直装）
- **默认项目内落盘**：`awp skill add <name|dir|file.zip>` 原生支持目录与 `.zip` 压缩包（内置 Zip Slip 路径穿越与符号链接安全拦截），强制安装到当前项目 `.agents/skills/<name>/`，**不因全局已有同名技能而跳过**，确保切换任意客户端立即可用。
- **本地源绑定与同步**：`awp skill source add` 绑定本地多形态技能库（存 `~/.awp/config.json`），支持 `load` / `wrap` / `search` / `sync` / `bundle`。

### 6. 个人大脑、跨项目雷达、跨仓联邦与团队分层
- **个人大脑与跨项目雷达（`awp profile` / `awp radar`）**：用户级 `~/.awp/profile.json` 沉淀个人偏好与全局红线，跨项目自动继承；`~/.awp/registry.json` 一眼巡检本机所有项目停在哪一步。
- **跨仓联邦与状态分层**：`workspace.json` 支持 `links` 关联上下游仓库（`awp context --with-links` 只读拉取联调摘要），团队仓库支持 `--local-state`（写入 `.git/info/exclude` 排除瞬态断点，不污染团队 PR）。

---

## 安装方式与常用命令速查

### 全局安装或离线便携包（可选）

- **npm / npx（需 Node.js >= 18）**：
  ```sh
  npm install -g github:cancannewbie/agent-workspace-protocol
  awp install --force
  ```
- **免 Node.js 远程安装全局 Skill**：
  ```sh
  curl -fsSL https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-install.sh | sh
  ```
  ```powershell
  irm https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-install.ps1 | iex
  ```
- **离线便携包**：`awp bundle --out ./awp-portable`（拷到无网机器运行 `sh install.sh --force` 或 `.\install.ps1 -Force`）。

### 全命令速查（`awp <command>`）

| 类别 | 核心命令 | 作用 |
| --- | --- | --- |
| **启动与适配** | `init` / `adapt` / `autopilot` | 初始化或无损升级工作区、投影多客户端薄指针、开关无感托管 |
| **MCP 与钩子** | `mcp [serve\|install\|status\|uninstall\|config]` · `hooks` | 启停零依赖 MCP Server、写入项目级重启自动拉起配置、挂载/运行 Hooks |
| **自进化与边界** | `evolve [signal\|reflect\|status\|list\|approve\|reject\|rollback\|ack]` | 记录学习信号、计算风险热力图、宪章校验提案与跨项目习惯自动同步 |
| **事件与校验** | `task` · `deadend` · `verify` · `context` | 维护事件日志、记录死胡同、签发代码树证据、提取最小冷启动现场 |
| **快照与记忆** | `checkpoint` · `memory` · `check` · `archive` | 隐形 Git 快照回滚、代码锚定记忆代谢、全项目体检、归档重算链接 |
| **技能与个人** | `skill` · `profile` · `radar` · `update` · `doctor` · `bundle` | 技能直装/绑定/同步、个人偏好红线、跨项目雷达、无感自动更新、体检与便携包 |

---

## 主流客户端兼容矩阵

| 客户端 | 入口投影 | MCP 自动配置 | 生命周期 Hooks | 技能发现目录 |
| --- | --- | --- | --- | --- |
| **Codex** | `AGENTS.md` | `.codex/config.toml` | Skill + Autopilot + MCP | `.agents/skills/` · `$CODEX_HOME/skills` |
| **Claude Code** | `CLAUDE.md` → `AGENTS.md` | `.mcp.json` | `.claude/settings.json`（`SessionStart`/`Stop`/`PreCompact`/`PreToolUse`） | `.agents/skills/` · `$CLAUDE_CONFIG_DIR/skills` |
| **Cursor** | `.cursor/rules/awp.mdc` | `.cursor/mcp.json` | `.cursor/hooks.json`（`sessionStart`/`stop`） | `.agents/skills/` · `~/.cursor/skills/` |
| **GitHub Copilot** | `.github/copilot-instructions.md` | `.mcp.json` / 兼容扩展 | `AGENTS.md` + MCP | `.agents/skills/` |
| **Antigravity / DeepSeek Harness** | `AGENTS.md` | `awp mcp config --client generic` | MCP + Autopilot | `.agents/skills/` · `~/.agents/skills/` |

---

## 十项核心规范（AWP-001 ~ AWP-010）

| 编号 | 协议规范 | 解决的问题 | 规范分卷 |
| --- | --- | --- | --- |
| **AWP-001** | Workspace Specification | 工作空间如何组织与无损初始化/升级 | [AWP-001.md](specification/AWP-001.md) |
| **AWP-002** | **Project Direction（核心）** | 如何确定统一执行方向与防偏离 | [AWP-002.md](specification/AWP-002.md) |
| **AWP-003** | Task Lifecycle | 单一活跃任务状态机与归档 | [AWP-003.md](specification/AWP-003.md) |
| **AWP-004** | Memory Management | 长期记忆索引与按需读取预算 | [AWP-004.md](specification/AWP-004.md) |
| **AWP-005** | Skill Management | 跨端发现、共享、`.zip` 直装与本地目录 | [AWP-005.md](specification/AWP-005.md) |
| **AWP-006** | **Handoff & Verification（核心）** | 五要素交接、独立复跑与 Autopilot | [AWP-006.md](specification/AWP-006.md) |
| **AWP-007** | Event Kernel & Checkpoints | 抗强杀事件日志、零信任证据与隐形快照 | [AWP-007.md](specification/AWP-007.md) |
| **AWP-008** | Dead-End, Escalation & Memory Decay | 死胡同账本、异构熔断与记忆代谢 | [AWP-008.md](specification/AWP-008.md) |
| **AWP-009** | MCP, Hooks & Federation | 单文件 MCP Server、Hooks 与跨仓联邦 | [AWP-009.md](specification/AWP-009.md) |
| **AWP-010** | Self-Evolution & Dynamic Boundaries | 自进化、动态风险边界、不可变宪章与跨项目习惯识别 | [AWP-010.md](specification/AWP-010.md) |

> 完整单页可携带总纲见 [PROTOCOL.md](.agents/skills/awp/references/PROTOCOL.md)，Schema 约束见 [workspace.schema.json](schemas/workspace.schema.json)、[state.schema.json](schemas/state.schema.json) 与 [evolution.schema.json](schemas/evolution.schema.json)。

---

## 仓库自测与文档导航

```sh
npm test            # 运行 T01~T36 全套跨平台自动化验收
npm run awp:context # 查看当前最小冷启动上下文（不含全量记忆正文）
npm run awp:check   # 校验当前工作区结构、Schema、ID 一致性、大小写与相对链接
npm run awp:doctor  # 核验本机全局 Skill 副本与源包是否完全一致
```

- [五分钟接入与跨平台迁移](docs/QUICK_START.md) · [八大工作流细则](.agents/skills/awp/references/WORKFLOWS.md) · [最小模板](.agents/skills/awp/templates/minimal/)
- [报销汇总示例](examples/expense-report/README.md) · [协议验收记录](docs/ACCEPTANCE.md) · [可复现用例](tests/SCENARIOS.md) · [路线图](docs/ROADMAP.md)
- [变更日志](CHANGELOG.md) · [MIT 许可协议](LICENSE) · 本项目自身使用 [AGENTS.md](AGENTS.md) 进入维护。
