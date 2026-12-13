# Changelog

## [1.3.0] - 2026-12-13

### Changed & Fixed (瘦宿主 · 胖全局 · 核壳解耦与 100% 无痛兼容)

- **瘦宿主 · 胖全局远程一键引导**：[remote-init.sh](scripts/remote-init.sh) 与 [remote-init.ps1](scripts/remote-init.ps1) 默认将运行时装入本机全局（`install`），业务项目仅留纯文本 `.awp/` + 精简入口（不再默认拷入 JS 代码，如需自包含随仓分发可传 `--vendor` / `--copy-skill`），并在用户级（`--scope user`）注册 MCP 与 Hooks；新增 `--zero-footprint`（别名 `--stealth`）通过 `.git/info/exclude` 隐藏 `.awp/` 与新建入口实现团队仓库零 Git 痕迹接入。
- **修复 `init.mjs` 只读拒绝崩溃并强化相对路径**：移除 [init.mjs](.agents/skills/awp/scripts/init.mjs) `!pre.ok` 分支内的错位 `mcpMode` 代码消除 `ReferenceError`；项目级调用 `mcp.mjs install` 默认传 `--relative`（优先写入跨机便携相对路径）。
- **`check.mjs` 受管边界隔离**：[check.mjs](.agents/skills/awp/scripts/check.mjs) 扩展跳过 `dist/`/`build/`/虚环境/`target/`/`vendor/` 等产物目录，默认仅校验 `.awp/`、`.agents/skills/` 及受管入口 Markdown，避免越界审判宿主业务文档；全仓扫描可通过 `--all-docs` 开启。
- **用户级零侵入 MCP / Hooks & JSONC 零破坏保护**：
  - [mcp.mjs](.agents/skills/awp/scripts/mcp.mjs) 与 [hooks.mjs](.agents/skills/awp/scripts/hooks.mjs) 新增 `--scope user | project`；项目级 `auto` 探测仅在已存在客户端配置/目录时生效（不再对干净项目凭空创建 `.codex/` 或 `.mcp.json`）；
  - [_shared.mjs](.agents/skills/awp/scripts/_shared.mjs) 新增 `readJsonFileSafe`，遇带注释/尾逗号的 JSONC 配置文件安全返回 `skipped-jsonc` 且原文件一字节不改；
  - [workspace.schema.json](schemas/workspace.schema.json) 与 [hooks.mjs](.agents/skills/awp/scripts/hooks.mjs) 新增 `guardMode: "enforce" | "advisory"` 支持（`advisory` 模式下 L2/白名单仅记日志提示而不硬阻断编辑）。
- **核壳解耦**：[archive.mjs](.agents/skills/awp/scripts/archive.mjs) 改为动态可选加载 `evolve.mjs`（删除进化插件后仍可独立归档）；[context.mjs](.agents/skills/awp/scripts/context.mjs) 对各扩展模块做异常隔离并支持 `--no-auto-update`。新增自动化验收测试 `T37`（`37/37`）。

## [1.2.0] - 2026-12-12

### Added

- **自进化与动态边界引擎（`AWP-010` / `awp evolve`）**：
  - 新增 [.agents/skills/awp/scripts/evolve.mjs](.agents/skills/awp/scripts/evolve.mjs) 与 [schemas/evolution.schema.json](schemas/evolution.schema.json)，在 `.awp/evolution/` 维护只追加学习信号账本（`signals.jsonl`）、双层目录风险热力图（`metrics.json`，`[0, 10]` 分 + `14` 天自然半衰期）、临时放行令牌（`acks.json`）与提案池（`proposals.jsonl`）。
  - 全链路硬信号自动埋点：[checkpoint.mjs](.agents/skills/awp/scripts/checkpoint.mjs)（`restore` +3）、[verify.mjs](.agents/skills/awp/scripts/verify.mjs)（`escalation` +3、`fail` +1、`pass` -1）、[state.mjs](.agents/skills/awp/scripts/state.mjs)（`deadend` +2）、[hooks.mjs](.agents/skills/awp/scripts/hooks.mjs)（`pre-tool` 拦截 +2）。
  - 动态边界联动：[hooks.mjs](.agents/skills/awp/scripts/hooks.mjs) `PreToolUse` 接入风险热力图（`L1` 警示+自动快照兜底，`L2` 拦截并支持 `awp evolve ack` 防死锁）；[context.mjs](.agents/skills/awp/scripts/context.mjs) 与 `SessionStart` 精简展示高风险区与待审提案；[archive.mjs](.agents/skills/awp/scripts/archive.mjs) 归档时静默 `reflectEvolution`。
  - 不可变宪章校验（`validateAgainstConstitution`）：硬拦截弱化边界（C1）、改写内核或 `PROJECT.md`（C2）、密钥泄漏/超 `300` 字符/`AGENTS.md` 进化区超 `12` 条上限（C3）及无证据提案（C4）。
  - **跨项目个人习惯双路自动识别**：通过 `~/.awp/habit-ledger.jsonl` 跨 `≥ 2` 项目复现或未绑定业务文件的全局意图表达，自动标记 `scopeLevel: "global-profile"`，无额外参数 `approve` 即自动同步至 `~/.awp/profile.json`（`rollback` 精准撤回，`reject` 写入抑制签名）。
  - MCP 与文档同步：[mcp.mjs](.agents/skills/awp/scripts/mcp.mjs) 升级至 `v1.2.0` 并新增 `awp_evolve` 工具与 `awp://evolution` 资源；新增规范 [AWP-010.md](specification/AWP-010.md) 与自动化验收测试 `T32~T35`（`35/35`）。
- **启动自动检测与后台无感更新（`awp update`）**：
  - 新增 [.agents/skills/awp/scripts/update.mjs](.agents/skills/awp/scripts/update.mjs) 并在 [cli.mjs](.agents/skills/awp/scripts/cli.mjs)、[hooks.mjs](.agents/skills/awp/scripts/hooks.mjs)（`SessionStart`）、[context.mjs](.agents/skills/awp/scripts/context.mjs) 与 [mcp.mjs](.agents/skills/awp/scripts/mcp.mjs)（`initialize`/`awp_resume`）接入冷启动非阻塞后台检测与无损升级（6 小时冷却、`update.lock` 排他锁、源仓库防自覆盖、断网静默、一次性轻量升级提示）；
  - 在 [workspace.schema.json](schemas/workspace.schema.json)、[init.mjs](.agents/skills/awp/scripts/init.mjs) 与 [check.mjs](.agents/skills/awp/scripts/check.mjs) 新增 `autoUpdate` 开关支持，新增 `T36` 端到端测试（`36/36`）。

## [1.1.0] - 2026-12-12

### Added & Fixed

- **闭环漏洞加固（状态内核 + 归档轮转）**：
  - [state.mjs](.agents/skills/awp/scripts/state.mjs) 与 [state.schema.json](schemas/state.schema.json) 新增 `renderedHashes` 双真相源防覆盖保护（Hook 自动刷新检测到外部手改 `TASK.md`/`HANDOFF.md` 时跳过覆盖并写入 `render.drift_detected`）及 `awp task sync` 漂移检测命令；
  - 步骤切换为 `in_progress` 时自动锁定 `baselineHashes`，[verify.mjs](.agents/skills/awp/scripts/verify.mjs) 仅校验本步骤实际新增/修改的文件，消除跨步骤未提交文件导致的 `filesWhitelist` 误报；
  - `awp task complete` 默认阻断存在 `stale` 或未解决 `failed` 验证的伪完成（`--strict` 进一步校验全部步骤 `done` 与有效 `attested` 证据，仅 `--force` 可显式覆盖）；
  - [archive.mjs](.agents/skills/awp/scripts/archive.mjs) `--reset` 时自动轮转 `.awp/journal.jsonl` 并清理当前任务局部死胡同，仅保留 `taskId: "global"` 跨任务防坑条目。
- **Hooks 四阶段全量接管与跨机相对路径**：
  - [hooks.mjs](.agents/skills/awp/scripts/hooks.mjs) 优先写入项目内相对路径 `.agents/skills/awp/scripts/hooks.mjs`（跨机/跨 OS 通用）；`SessionStart` 注入真实精简现场与死胡同红线（含 `hookSpecificOutput`）；`Stop` 对比 `codeTreeHash` 在代码树未变时跳过冗余快照；
  - 新增 `PreCompact`（上下文压缩前抢救快照与恢复摘要）与 `PreToolUse`（基于 `filesWhitelist` 与 `safetyGates` 事前拦截越界写入与高危命令，退出码 `2`）。
- **Claude 级记忆引擎与上下文预算分层**：
  - [memory.mjs](.agents/skills/awp/scripts/memory.mjs) 支持记忆分类 `type`（`decision | feedback | pitfall | reference | user`）与 `anchorMode: smart|strict`（`#symbol` 记忆仅在文件/符号缺失时告警，消除无关改行误报）；新增原子增量编辑 `append` / `patch`、`recall` 正文相关性评分与 `--budget` 硬截断，以及 `awp memory consolidate` 定期整理与死胡同升华；
  - [context.mjs](.agents/skills/awp/scripts/context.mjs) 对 `INDEX.md` 施加 200 行冷启动硬截断，输出 Prompt Cache 友好的 `sections.static` / `sections.dynamic` 分层与 `--cache-friendly` 模式；[check.mjs](.agents/skills/awp/scripts/check.mjs) 增加 `INDEX.md` 超 200 行预算告警。
- **单文件 MCP Server 进程内直调 + `resources` / `prompts`**：
  - [mcp.mjs](.agents/skills/awp/scripts/mcp.mjs) 将 `awp_resume`、`awp_checkpoint`、`awp_deadend_record`、`awp_memory_manage` 改为进程内直调，消除子进程冷启动延迟；新增暴露 5 个 `resources/*`（`awp://context`、`awp://task`、`awp://handoff`、`awp://memory/index`、`awp://deadends`）与 3 个 `prompts/*`（`awp_resume_session`、`awp_handoff_summary`、`awp_memory_consolidate`）。
- **版本对齐与全套验收**：升级 `package.json`、`cli.mjs` 与 `mcp.mjs` 至 `v1.1.0`，同步更新 `PROTOCOL.md`、`AWP-004`/`007`/`008`/`009`、`README.md` 与 `tests/run-all.mjs`（新增 `T28~T31`，总计 `31/31`）。

## [1.0.0] - 2026-12-12

### Added

- **单文件零依赖 MCP Server（`awp mcp`）**：
  - 新增 [.agents/skills/awp/scripts/mcp.mjs](.agents/skills/awp/scripts/mcp.mjs)，支持 stdio JSON-RPC 2.0（同时兼容换行分隔与 `Content-Length` 帧），暴露 7 个硬原语工具：`awp_resume`、`awp_checkpoint`、`awp_verify`、`awp_deadend_record`、`awp_memory_manage`、`awp_skill_install`（默认强制安装至项目 `.agents/skills/<name>/`）与 `awp_skill_load`，并提供 `awp mcp config --client codex|claude|cursor|generic`。
- **客户端生命周期 Hooks 自动兜底（`awp hooks`）**：
  - 新增 [.agents/skills/awp/scripts/hooks.mjs](.agents/skills/awp/scripts/hooks.mjs)，支持 `SessionStart` 最小冷启动与 `Stop`/`PostTool` 崩溃自动记录 `journal.jsonl`、创建隐形 Git 快照与刷新 `HANDOFF.md`，支持向 `.claude/settings.json` 与 `.cursor/hooks.json` 无损安装/状态检查/卸载。
- **规范定版 `AWP-007` ~ `AWP-009`**：
  - 新增 [AWP-007.md](specification/AWP-007.md)、[AWP-008.md](specification/AWP-008.md) 与 [AWP-009.md](specification/AWP-009.md)，升级 [specification/README.md](specification/README.md) 索引；新增 `T24` 与 `T25` 自动化端到端测试。
- **一条命令全套启动与 Node.js 官方 LTS 自动检测**：
  - 升级 [remote-init.sh](scripts/remote-init.sh)、[remote-init.ps1](scripts/remote-init.ps1)、[init.mjs](.agents/skills/awp/scripts/init.mjs)（新增 `--auto-hooks` / `--hooks` / `--auto-mcp` / `--mcp`）、[mcp.mjs](.agents/skills/awp/scripts/mcp.mjs)（新增 `install` / `status` / `uninstall` 无损写入 `.codex/config.toml`、`.mcp.json`、`.cursor/mcp.json`）、[init.sh](.agents/skills/awp/scripts/init.sh) 与 [init.ps1](.agents/skills/awp/scripts/init.ps1)：有 Node.js >= 18 时一条命令自动完成工作区、薄指针、项目内 Skill/MCP、Hooks 与项目级 MCP 自动配置（关机重启重新进项目开对话即可自动拉起）；未安装或低于 v18 时自动降级并提示安装官方 LTS 版本（`https://nodejs.org/`）。

## [0.7.0] - 2026-12-12

### Added

- **代码锚定记忆自动代谢**：
  - 新增 [.agents/skills/awp/scripts/memory.mjs](.agents/skills/awp/scripts/memory.mjs)（`awp memory save|audit|confirm|retire|recall`），记忆正文支持轻量 YAML frontmatter（`anchors`、`triggers`、`anchorHashes`、`status`），代码锚点删除或被修改时自动标为 `suspect`，支持基于路径 glob 精准召回与过期淘汰保留（防断链）。
- **用户级个人大脑与跨项目雷达**：
  - 新增 [.agents/skills/awp/scripts/profile.mjs](.agents/skills/awp/scripts/profile.mjs)（`awp profile` 与 `awp radar`），管理 `~/.awp/profile.json`（偏好与全局红线）及 `~/.awp/registry.json`（本机活跃任务雷达）。
- **跨仓联邦与团队/个人状态分层**：
  - [workspace.schema.json](schemas/workspace.schema.json)、[init.mjs](.agents/skills/awp/scripts/init.mjs)（新增 `--local-state`）与 [context.mjs](.agents/skills/awp/scripts/context.mjs)（新增 `--with-links`）支持通过 `links` 只读拉取关联仓库摘要，并通过 `.git/info/exclude` 排除团队仓库中的瞬态断点文件。

## [0.6.0] - 2026-12-12

### Added

- **抗强杀事件内核与视图渲染**：
  - 新增 [.agents/skills/awp/scripts/state.mjs](.agents/skills/awp/scripts/state.mjs) 与 [schemas/state.schema.json](schemas/state.schema.json)，通过 `awp task <start|plan|step|complete|status|render>` 维护 `.awp/state.json` 与只追加事务日志 `.awp/journal.jsonl`，自动确定性渲染 `TASK.md` 与精简 5 要素 `HANDOFF.md`；[archive.mjs](.agents/skills/awp/scripts/archive.mjs) 与 [check.mjs](.agents/skills/awp/scripts/check.mjs) 同步支持快照归档与一致性校验。
- **负向记忆 / 死胡同账本（Dead-End Ledger）**：
  - 新增 `awp deadend <add|list>` 将已否决方案与客观报错原因落盘至 `.awp/dead-ends.jsonl`，并在 [context.mjs](.agents/skills/awp/scripts/context.mjs) 冷启动时置顶高亮，防止接力智能体重踩前任死胡同。
- **零信任证据签发与异构熔断升维**：
  - 新增 [.agents/skills/awp/scripts/verify.mjs](.agents/skills/awp/scripts/verify.mjs)（`awp verify [run|lock|resolve]`）及 [_shared.mjs](.agents/skills/awp/scripts/_shared.mjs) 代码树指纹 `computeCodeTreeHash`，绑定命令 `exitCode + stdoutHash + treeHash` 签发 `attested` 证据，代码变更自动降级为 `stale`；支持 `human-locked` 防覆盖、微任务 `filesWhitelist` 越界检测及连续失败自动触发 `escalation` 熔断挂起。

## [0.5.0] - 2026-12-12

### Added

- **多客户端薄指针投影（Adapter Matrix）**：
  - `awp init` 与 `init.sh`/`init.ps1` 新增 `--adapters <auto|all|none|claude,cursor,copilot>`，并在 [cli.mjs](.agents/skills/awp/scripts/cli.mjs) 新增一键 `awp adapt` 子命令，基于单一规则源 `AGENTS.md` 自动排他投影 `CLAUDE.md`、`.cursor/rules/awp.mdc` 与 `.github/copilot-instructions.md`。
- **`.zip` 技能直装项目内**：
  - 在 [_shared.mjs](.agents/skills/awp/scripts/_shared.mjs) 实现零依赖 `extractZipSafe`（含 Zip Slip 路径穿越与符号链接拦截），[skill.mjs](.agents/skills/awp/scripts/skill.mjs) `add` 原生支持 `.zip` 压缩包直接安装进项目 `.agents/skills/<name>/`。
- **隐形 Git 时间胶囊与安全硬停门**：
  - 新增 [.agents/skills/awp/scripts/checkpoint.mjs](.agents/skills/awp/scripts/checkpoint.mjs) 与 `awp checkpoint <create|list|restore|prune>`，使用独立临时索引与私有 `refs/awp/checkpoints/*` 保存工作树快照，零污染 `git log` 与 `git stash list`；
  - [workspace.schema.json](schemas/workspace.schema.json) 与 [check.mjs](.agents/skills/awp/scripts/check.mjs) 新增可选 `safetyGates` 校验，Autopilot 第 3 条补充不可逆操作确认与快照提示。

## [0.4.1] - 2026-12-11

### Added

- **零 Node.js 跨平台一键初始化**：
  - 新增 [.agents/skills/awp/scripts/init.sh](.agents/skills/awp/scripts/init.sh)（POSIX `sh`）与 [.agents/skills/awp/scripts/init.ps1](.agents/skills/awp/scripts/init.ps1)（Windows PowerShell），存在 Node.js >= 18 时自动转发 `init.mjs`，无 Node.js 时纯原生原子排他创建 UTF-8 无 BOM 工作区与 `CLAUDE.md` 薄指针。
  - 新增 [scripts/remote-init.sh](scripts/remote-init.sh)（`curl | sh`）与 [scripts/remote-init.ps1](scripts/remote-init.ps1)（`irm | iex`），无需 Git、无需 Node.js 即可在任意项目根目录一条命令完成初始化。
  - 更新 [README.md](README.md) 顶部一键使用命令与 [.github/workflows/ci.yml](.github/workflows/ci.yml) 三平台纯脚本无 Node 初始化校验。

## [0.4.0] - 2026-12-11

### Added

- **无感自动托管模式（AWP Autopilot）**：
  - [workspace.schema.json](schemas/workspace.schema.json) 与最小模板新增可选布尔字段 `autopilot`（默认 `true`，保持 `protocolVersion: "0.1.0"` 完全向后兼容），支持初始化参数 `--no-autopilot` 与命令行 `awp autopilot <status|on|off>` 随时开关。
  - [AGENTS.md](.agents/skills/awp/templates/minimal/AGENTS.md) 升级为三档克制落盘协议（L0 纯问答零写入、L1 实质推进静默维护精简五要素交接并附 1 行 `[AWP]` 状态、L2 跨任务硬知识才入记忆）。
- **自适应薄指针（免多客户端单独维护）**：`awp init` 默认排他生成仅 3 行的 `CLAUDE.md` 薄指针引用 `@AGENTS.md`（可用 `--no-claude-md` 跳过），避免规则在多入口之间复制漂移；存量文件仍原字节保留，传 `--merge-agents` 可幂等补齐。
- **最小冷启动上下文命令（`awp context`）**：新增 [context.mjs](.agents/skills/awp/scripts/context.mjs)，一次输出 `workspace.json`、`TASK.md`、`HANDOFF.md`、`memory/INDEX.md` 索引与 Git 工作树变更摘要，**硬性禁止全量展开 `.awp/memory/*.md` 正文**；新增 `T13` 自动化验收测试。

## [0.3.1] - 2026-12-11

### Added

- **存量入口一键收口**：`awp init` 新增可选幂等参数 `--merge-agents`（保留既有 `AGENTS.md` 内容并在末尾追加 AWP 入口，二次运行零写入）与 `--with-claude-md`（排他生成极简 `CLAUDE.md` 指向 `AGENTS.md` 与 `.awp/`）。

### Fixed

- **Git 空目录跟踪修复**：在示例与最小模板补齐 `.agents/skills/.gitkeep`，并让 `init.mjs` 在初始化空 `.agents/skills/` 时自动排他创建 `.gitkeep`，确保项目提交到 Git 后不丢失技能目录。
- **CI 矩阵与 Action 升级**：[.github/workflows/ci.yml](.github/workflows/ci.yml) 升级至 `actions/checkout@v7` 与 `actions/setup-node@v7`（Node `22`/`24`），消除 Node 20 弃用提示并避免 macOS arm64 并发排队超时。

### Changed

- **突出关键能力的文档重构**：全面升级 [README.md](README.md) 与 [QUICK_START.md](docs/QUICK_START.md)，突出展示“跨客户端无损接力 / 本地技能目录管理 / 存量无损接入与体检”三大核心场景，新增主流客户端兼容矩阵与 GitHub 状态徽章。

## [0.3.0] - 2026-12-10

### Added

- **本地技能目录绑定与加载（`awp skill source / load / search / wrap / sync`）**：
  - 支持通过 `awp skill source add <dir>` 将任意本地目录（单技能、标准技能库、最多 3 层嵌套分类目录）登记至用户级 `~/.awp/config.json`（不向业务项目写入本机路径），并支持 `AWP_SKILL_SOURCES` 环境变量与 `source list / remove / prune`。
  - 新增 `awp skill load <name|path>`（支持名称命中、直接传路径、同名阴影提醒、未命中模糊候选与无 `SKILL.md` 裸目录退出码 `2` 提示）、`search <keyword>`、`wrap <dir>`（无损生成标准 `SKILL.md`）以及 `sync`（按 SHA-256 增量同步至全局客户端或 `--to-project` 项目）。
  - 既有 `list`/`check`/`install`/`add`/`doctor`/`bundle` 全部支持直接传路径与自动读取已绑定本地源，新增 `T12` 自动化验收用例。

## [0.2.0] - 2026-12-10

### Added

- **自定义技能全生命周期管理（`awp skill`）**：新增 [skill.mjs](.agents/skills/awp/scripts/skill.mjs) 与 `T11` 自动化用例，支持 `new`、`list`、`check`、`install`、`uninstall`、`add`、`doctor`、`bundle` 八个子命令，可创建、体检、跨客户端同步、无损引入项目并导出含纯脚本安装器的离线多技能便携包。
- **GitHub 一键远程安装器**：新增零 Git / 零 Node.js 依赖的 [remote-install.sh](scripts/remote-install.sh)（`curl | sh`）与 [remote-install.ps1](scripts/remote-install.ps1)（`irm | iex`），支持从 GitHub 直接拉取并自动同步到本机全部客户端。

### Changed

- 重构 [README.md](README.md) 与 [QUICK_START.md](docs/QUICK_START.md)，优先提供直接从 GitHub 安装（`npm install -g github:...`、`npx`、`curl | sh`、`irm | iex`），再补充本地克隆与离线便携包用法。

## [0.1.0] - 2026-12-10

### Added

- **六项核心协议规范**：建立 `AWP-001`（Workspace Specification）、`AWP-002`（Project Direction · 核心）、`AWP-003`（Task Lifecycle）、`AWP-004`（Memory Management）、`AWP-005`（Skill Management）、`AWP-006`（Handoff & Verification · 核心），提供可独立携带单页总纲 [PROTOCOL.md](.agents/skills/awp/references/PROTOCOL.md) 与 [specification/](specification/README.md) 分卷规范。
- **统一 AWP Skill**：[SKILL.md](.agents/skills/awp/SKILL.md) 支持中英双语触发词与 8 条自然语言指令（初始化、接入、开始任务、保存进度、交接任务、继续任务、验收任务、检查项目），附 [WORKFLOWS.md](.agents/skills/awp/references/WORKFLOWS.md)、[INITIALIZE.md](.agents/skills/awp/references/INITIALIZE.md) 与 [最小模板](.agents/skills/awp/templates/minimal/)。
- **零依赖跨平台脚本与统一 CLI**：内置 `init.mjs`、`check.mjs`、`archive.mjs`、`install.mjs` 与 `cli.mjs`（支持 `init` / `check` / `archive` / `install` / `doctor` / `bundle`），含原子临时文件 + `linkSync` 排他落盘与跨平台磁盘大小写严格校验。
- **无 Node.js 降级安装器与离线便携包**：提供 [install.sh](scripts/install.sh)（POSIX `sh`）、[install.ps1](scripts/install.ps1)（PowerShell）与 `cli.mjs bundle` 独立便携包导出。
- **可运行示例与自动化测试套件**：提供 [examples/expense-report](examples/expense-report/README.md) 与零依赖跨平台测试套件 [tests/run-all.mjs](tests/run-all.mjs)（`npm test` 覆盖 `T01`~`T10`），并完成 Antigravity / Codex / DeepSeek Harness 跨客户端实测及 Codex 纯一句话盲测。
