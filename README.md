# Agent Workspace Protocol (AWP) v0.1

**AWP** 是一个基于项目内纯文本文件（Markdown + JSON）的跨智能体协作协议：不绑定客户端、不依赖数据库或后台进程，让 **Codex / Claude Code / Antigravity / DeepSeek Harness** 等任意具备文件读写能力的编程智能体在同一工作区中无损接力，不偏离方向、不丢失进度。

## 为什么需要 AWP？

- **方向防偏离**：所有智能体先对齐项目目标、非目标与约束，不擅自扩张范围或改写既定架构。
- **接力零丢失**：跨会话、跨客户端、跨机器切换时，仅凭项目内交接与实测证据恢复执行。
- **无损接入存量项目**：绝不静默覆写原有 `AGENTS.md` 或已有文件，重跑初始化保证零写入。
- **零依赖跨平台**：随 Skill 附带零外部依赖 Node.js CLI 与纯脚本降级安装器，覆盖 Windows / macOS / Linux。

---

## 直接从 GitHub 安装（任意机器）

### 方式 1：推荐 · 通过 npm / npx 从 GitHub 安装全局 `awp` CLI + Skill（需 Node.js >= 18）

```sh
# 1. 全局安装 `awp` 命令
npm install -g github:cancannewbie/agent-workspace-protocol

# 2. 将 AWP Skill 同步到本机各客户端（.agents / .codex / .claude 等）
awp install --force
```

不想全局安装 CLI？可直接一次性运行并安装 Skill：

```sh
npx --yes github:cancannewbie/agent-workspace-protocol install --force
```

### 方式 2：免 Git、免 Node.js · 一行远程命令直接安装 Skill

- **macOS / Linux**：
  ```sh
  curl -fsSL https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-install.sh | sh
  ```
- **Windows PowerShell**：
  ```powershell
  irm https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-install.ps1 | iex
  ```

安装器会自动识别 `~/.agents/skills`、`$CODEX_HOME/skills`（或 `~/.codex/skills`）、`$CLAUDE_CONFIG_DIR/skills`（或 `~/.claude/skills`），并支持 `AWP_SKILL_TARGETS` 自定义多路径。若只存在 `~/.codex` / `~/.claude` 而尚未创建 `skills/`，会自动补建；若未检测到特定客户端目录，则保底安装至 `~/.agents/skills/awp`。

### 方式 3：开发者克隆仓库 / 离线便携包 / 随项目分发

- **从源码克隆安装（本地开发或跑测试）**：
  ```sh
  git clone https://github.com/cancannewbie/agent-workspace-protocol.git
  cd agent-workspace-protocol
  npm link && awp install --force   # 或运行: sh scripts/install.sh --force / powershell -File scripts\install.ps1 -Force
  ```
- **导出离线便携包（内网 / 无网机器使用，无 Node.js 自动降级）**：
  ```sh
  awp bundle --out ./awp-portable
  # 拷到目标机器后运行: sh install.sh --force （或 .\install.ps1 -Force）
  ```
- **随项目自包含分发（克隆你的业务仓库即自带 Skill，零机器前置安装）**：
  ```sh
  awp init --target <你的项目目录> --copy-skill
  ```

---

## 六项核心规范

| 编号 | 协议规范 | 解决的问题 | 文档 |
| --- | --- | --- | --- |
| **AWP-001** | Workspace Specification | 工作空间如何组织 | [AWP-001.md](specification/AWP-001.md) |
| **AWP-002** | **Project Direction（核心）** | 如何确定统一执行方向 | [AWP-002.md](specification/AWP-002.md) |
| **AWP-003** | Task Lifecycle | 如何创建、执行、完成任务 | [AWP-003.md](specification/AWP-003.md) |
| **AWP-004** | Memory Management | 什么信息值得长期保存 | [AWP-004.md](specification/AWP-004.md) |
| **AWP-005** | Skill Management | 如何发现、共享、复用技能 | [AWP-005.md](specification/AWP-005.md) |
| **AWP-006** | **Handoff & Verification（核心）** | 如何交接任务及验证成果 | [AWP-006.md](specification/AWP-006.md) |

> 其中最重要的是 **AWP-002** 和 **AWP-006**：一个确保智能体不偏离项目方向，一个确保智能体切换后不丢失工作进度。完整单页可携带总纲见 [PROTOCOL.md](.agents/skills/awp/references/PROTOCOL.md)。

---

## 常用 8 条自然语言指令

完成上述安装后，在任意客户端中打开任意项目，直接发送短指令即可触发对应工作流：

| 指令 | 执行效果 |
| --- | --- |
| `使用 AWP 初始化项目` | 建立统一工作空间（`.awp/`、`.agents/skills/`、`AGENTS.md`） |
| `使用 AWP 接入当前项目` | 无损补充缺失协议文件，保留既有 `AGENTS.md` 并给出入口合并建议 |
| `使用 AWP 开始任务` | 检查旧任务归档，对齐方向后建立任务 ID 与可验证验收条件 |
| `使用 AWP 保存进度` | 更新 `HANDOFF.md` 关键进展，并沉淀可复用经验到 `.awp/memory/` |
| `使用 AWP 交接任务` | 生成精简且可独立恢复的五字段交接文档 |
| `使用 AWP 继续任务` | 读取核心文件并核对工作树现状，从下一步恢复执行 |
| `使用 AWP 验收任务` | 独立复跑验证成果，标记完成并按需归档至 `.awp/archive/` |
| `使用 AWP 检查项目` | 校验目录、Schema、UTF-8 无 BOM、磁盘大小写、ID 一致性与全部相对链接 |

---

## 管理你自己创建的自定义技能（AWP-005）

安装好全局 `awp` 命令后，可直接用来创建、体检、跨客户端同步或打包你自己的技能（未全局安装时，也可在克隆目录内用 `node .agents/skills/awp/scripts/cli.mjs` 替代 `awp`）：

```sh
awp skill new my-skill --with-scripts              # 创建规范技能骨架
awp skill list                                     # 盘点项目与本机全部客户端技能
awp skill check --source <你的技能目录>              # 校验 frontmatter/大小写/断链
awp skill install --all --source <目录> --force     # 同步至多客户端全局目录
awp skill doctor --source <你的技能目录>             # 核验全局副本 SHA-256 一致性
awp skill add my-skill --target <业务项目>           # 无损引入到业务项目
awp skill bundle --all --source <目录> --out ./my-skills-bundle  # 导出无 Node.js 离线便携包
```

---

## 仓库开发与自测

```sh
npm test            # 运行 T01~T11 全套跨平台自动化验收
npm run awp:check   # 校验当前工作区结构、Schema、ID 一致性、大小写与相对链接
npm run awp:doctor  # 核验全局 Skill 副本与源包是否 byte-for-byte 一致
```

---

## 文档导航

- [五分钟接入与跨平台迁移](docs/QUICK_START.md)
- [六项核心规范索引](specification/README.md) · [workspace.json Schema](schemas/workspace.schema.json)
- [统一 AWP Skill](.agents/skills/awp/SKILL.md) · [八大工作流细则](.agents/skills/awp/references/WORKFLOWS.md) · [最小模板](.agents/skills/awp/templates/minimal/)
- [报销汇总示例](examples/expense-report/README.md)
- [协议验收记录](docs/ACCEPTANCE.md) · [可复现用例](tests/SCENARIOS.md) · [路线图](docs/ROADMAP.md)
- [变更日志](CHANGELOG.md) · [MIT 许可协议](LICENSE)

本项目自身使用 AWP 维护，从 [AGENTS.md](AGENTS.md) 进入。
