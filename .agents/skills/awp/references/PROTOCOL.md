# AWP 核心规范总纲（底座 v0.1 / 运行时 v1.2.0）

AWP（Agent Workspace Protocol）通过项目内的纯文本文件（Markdown 与 JSON）与零依赖本地运行时，在多智能体、多客户端与多机器间共享项目方向、任务、记忆、技能、交接证据与自进化规则。文件底座保持 `protocolVersion: "0.1.0"` 100% 向后兼容，运行时由十项核心规范（`AWP-001` ~ `AWP-010`）构成：

| 编号 | 规范名称 | 核心作用 |
| --- | --- | --- |
| AWP-001 | Workspace Specification | 工作空间如何组织与无损初始化/升级 |
| AWP-002 | Project Direction（核心） | 如何确定统一执行方向 |
| AWP-003 | Task Lifecycle | 如何创建、执行、完成任务 |
| AWP-004 | Memory Management | 记忆分类、冷启动预算与按需召回 |
| AWP-005 | Skill Management | 如何发现、共享、`.zip` 直装与复用技能 |
| AWP-006 | Handoff & Verification（核心） | 如何交接任务及独立复核成果 |
| AWP-007 | Event Kernel & Checkpoints | 抗强杀事件日志、零信任证据、双源防覆盖与隐形快照 |
| AWP-008 | Dead-End, Escalation & Memory Decay | 死胡同账本、步骤级基线熔断与记忆代谢整理 |
| AWP-009 | MCP, Hooks & Federation | 单文件 MCP Server（Tools/Resources/Prompts）、生命周期钩子与跨仓联邦 |
| AWP-010 | Self-Evolution & Dynamic Boundaries | 快慢双回路进化、风险热力图、不可变宪章与跨项目习惯自动识别 |

---

## AWP-001 Workspace Specification（工作空间规范）

1. **工作区边界与文件契约**：工作区以目标项目根目录为边界。全部文本统一采用 UTF-8（无 BOM）编码，目录和文件名大小写必须与下表完全一致（Windows/macOS 亦须保持磁盘大小写准确，避免迁移至大小写敏感系统失效），跨文件引用优先使用相对路径：

| 路径 | 职责 |
| --- | --- |
| `AGENTS.md` | 项目入口、默认读取顺序、本地指令与无感自动托管规则（单一规则源） |
| `CLAUDE.md` | 可选多客户端薄指针（仅引用 `@AGENTS.md`，不复制规则正文） |
| `.awp/workspace.json` | 协议标识、协议版本、稳定项目 ID 与可选 `autopilot` 开关（默认 `true`） |
| `.awp/PROJECT.md` | 已确认的项目目标、范围、非目标与约束 |
| `.awp/PLAN.md` | 当前阶段、阶段顺序与阶段验收口径 |
| `.awp/TASK.md` | 单一当前任务的 ID、状态、目标及验收项 |
| `.awp/HANDOFF.md` | 同一任务 ID 的进度、实测结果、阻塞与下一步 |
| `.awp/memory/INDEX.md` | 按用途索引长期记忆条目 |
| `.agents/skills/` | 项目内共享技能目录（可为空或含随项目分发的 Skill） |
| `.awp/archive/` | 可选历史归档目录，存放已完结任务的 `TASK.md` 与 `HANDOFF.md` 快照 |

2. **元数据与版本契约**：`.awp/workspace.json` 必须包含 `protocol`（常量 `"awp"`）、`protocolVersion`（三段十进制版本号，v0.1 实现仅执行 `"0.1.0"`）与 `projectId`（匹配 `^[a-z0-9]+(?:-[a-z0-9]+)*$`，初始化时可由目录名推导，项目改名后保持不变）；可选布尔字段 `autopilot`（缺省视为 `true`，显式设 `false` 时关闭自动托管）。未知业务事实统一标注“待确认”，禁止臆测。
3. **无损初始化与异常保护**：初始化按 [无损接入](INITIALIZE.md) 或 [init.mjs](../scripts/init.mjs) 逐路径排他创建缺失项；相同输入重复初始化必须零写入；已有文件（包括既有 `AGENTS.md`）保持原字节与时间戳不变，入口差异仅报告并提供单独合并建议。遇到未知协议版本、损坏 JSON、无元数据存量 `.awp/`（未确认归属前）均进入只读排查；遇路径类型冲突、符号链接或重解析点时跳过受影响分支并报告。跨版本迁移须获明确授权并先保留可恢复副本。

---

## AWP-002 Project Direction（项目方向规范 · 核心）

1. **核心目标**：确保任何接手项目或开启新任务的智能体都先对齐已确认的项目边界，不擅自扩张范围或推翻既有架构约束。
2. **强制读取顺序**：进入项目先读根 `AGENTS.md`；接续任务时核对 `.awp/workspace.json`，再读 `.awp/TASK.md` 与 `.awp/HANDOFF.md`；**在开启新任务、做范围取舍、设计架构或遇到冲突决策前，必须补读 `.awp/PROJECT.md` 与 `.awp/PLAN.md`**，再按需读取记忆与技能。
3. **方向文档要素**：
   - `.awp/PROJECT.md` 必须明确记录：**目标与用户**、**范围与非目标**（写清什么不在本阶段范围内）、**实施方向与约束**、**依据或待确认事项**。
   - `.awp/PLAN.md` 必须明确记录：**当前阶段**、**阶段顺序与依赖**、**阶段验收与证据**。
4. **防偏离与冲突仲裁**：
   - 每项新任务开启前必须校验其目标是否落在 `PROJECT.md` 范围及 `PLAN.md` 当前阶段内。
   - 当新指令或实现需求与已确认的 `PROJECT.md` 冲突时，**禁止静默修改方向文档**；应将冲突列为待决事项向用户或负责人确认，保留已有结论，并先推进不依赖该决定的安全工作。

---

## AWP-003 Task Lifecycle（任务生命周期规范）

1. **单一活跃任务**：核心 `.awp/TASK.md` 同一时刻只承载一个当前任务，分配唯一任务 ID（建议项目前缀与协议规范号 `AWP-00x` 区分）。
2. **五态状态机**：状态仅允许取值 `无`、`进行中`、`阻塞`、`待验收`、`已完成`。空闲时任务 `ID` 与 `状态` 均为 `无`，`.awp/HANDOFF.md` 的 `任务 ID` 亦同步为 `无`。
3. **生命周期约束**：
   - **开始任务**：先检查上一已完成任务是否已归档；写清可观察、可执行验证命令的验收条件，同步建立同 ID 的 `.awp/HANDOFF.md`。
   - **执行与阻塞**：遇外部依赖或需决策阻碍时将状态改为 `阻塞`，明确写清解除条件。
   - **待验收与完成**：提交验收前切换为 `待验收` 并汇总结果；全部必需验收项有实测依据通过后方可将状态改为 `已完成`。
   - **归档收口**：开启下一任务前须通过 [archive.mjs](../scripts/archive.mjs)（或手工归档）将已完成任务与交接快照保存至 `.awp/archive/<唯一目录>/`，并重算归档文件内的相对链接确保 0 断链。

---

## AWP-004 Memory Management（记忆管理规范）

1. **索引格式与最小读取预算**：`.awp/memory/INDEX.md` 按用途索引长期知识，无条目时写“暂无”。新增条目统一写明：**主题（相对链接）· 何时读取**。独立记忆正文推荐放在 `.awp/memory/<topic>.md`，记录结论、依据与适用范围。新会话冷启动时仅读取 `INDEX.md`，**禁止全量展开 `.awp/memory/*.md` 正文或 `.awp/archive/`**，仅当当前任务命中索引「何时读取」条件时按需单点读取。
2. **准入标准（值得长期保存）**：跨任务复用的架构决策、已验证的根因与排障结论、项目级工程约束、跨环境/跨平台限制。
3. **禁止写入（防止污染记忆）**：一次性任务流水进度（应写 `HANDOFF.md`）、未经验证的猜测、原始对话日志、以及任何密钥/Token/敏感凭据（凭据须保存在项目既定的凭据存储中）。
4. **过期与替代**：当旧记忆被新决策推翻或不再适用时，保留或标记其为“已过期”并链接替代条目，避免直接删除引发历史文档断链。
5. **分类、预算与定期整理（v1.1.0）**：记忆正文支持 `type`（`decision | feedback | pitfall | reference | user`）与 `anchorMode`（`smart | strict`）；支持原子级 `append` / `patch` 增量编辑、`INDEX.md` 冷启动 200 行硬预算与 `recall` 字符预算截断，以及 `awp memory consolidate` 定期整理与死胡同升华。

---

## AWP-005 Skill Management（技能管理规范）

1. **核心目标**：为不同智能体客户端与不同操作系统机器提供统一发现、无损共享与可降级复用的技能包机制。
2. **标准技能包结构**：每个技能位于 `<skillsRoot>/<skill-name>/`，至少包含 `SKILL.md`（带 `name`、`description` 触发词与指令路由表），可按需附带：
   - `references/`（工作流细则、协议规范等按需读取文档）；
   - `templates/`（项目初始化最小模板等）；
   - `scripts/`（零外部依赖的确定性执行与校验脚本，如 [init.mjs](../scripts/init.mjs)、[check.mjs](../scripts/check.mjs)、[archive.mjs](../scripts/archive.mjs)、[install.mjs](../scripts/install.mjs)、[cli.mjs](../scripts/cli.mjs)）。
3. **三层发现优先级**：
   1. **项目级共享目录**（`<project>/.agents/skills/<skill>/`）：随代码仓库提交，任意新机器克隆即可直接生效，优先级高于机器级副本；
   2. **机器级全局目录**：通用共享目录 `~/.agents/skills/` 及各客户端目录（如 `$CODEX_HOME/skills` 或 `~/.codex/skills`、`$CLAUDE_CONFIG_DIR/skills` 或 `~/.claude/skills`、`~/.cursor/skills`、`~/.gemini/skills`，支持环境变量 `AWP_SKILL_TARGETS`）；
   3. **显式路径或离线便携包**：未全局安装时，在提示中指定 `SKILL.md` 路径，或使用离线便携包（`cli.mjs bundle`）迁移安装。
4. **跨平台复用与降级**：有脚本运行时优先通过包内零依赖脚本保障排他写入、大小写校验与归档重算的确定性；在无 Node.js 或受限沙箱环境，须保持可通过纯 Shell / PowerShell 安装脚本（[install.sh](../scripts/install.sh)、[install.ps1](../scripts/install.ps1)）与 [工作流细则](WORKFLOWS.md) 文档同等执行。
5. **共享与冲突保护**：向项目分发 Skill 采用逐文件排他创建，同名已存在时保留原包并报告哈希差异；向全局目录安装或卸载时仅操作目标 `<skill>` 子目录，绝不修改同级其他技能。

---

## AWP-006 Handoff & Verification（交接与验证规范 · 核心）

1. **核心目标**：确保智能体或人员切换后无需依赖聊天历史即可从文件无损恢复工作，且所有宣称完成的结果均经可复核验证。
2. **精简交接五要素**：`.awp/HANDOFF.md` 必须包含且聚焦以下五项：
   - **任务 ID**：与 `.awp/TASK.md` 严格一致；
   - **实际进度与相关文件**：当前工作树路径、已完成与未完成动作、具体变更文件；
   - **验证及结果**：执行过的命令、stdout/stderr/退出码；未执行或无证据的检查一律标注“未验证”；
   - **未完成项及阻塞**：剩余工作与阻塞解除条件，无则写“无”；
   - **下一步**：单个清晰、可直接执行的后续动作。
   交接中仅使用标准可解析相对路径链接，禁止带 `:行号` 后缀造成断链，禁止擅建非协议目录。
3. **独立复跑验证**：交接后的验收方不得仅凭前序口头结论标记完成，须在目标工作树独立复跑全部必需验收命令，核对输出、错误流与退出码，并复核实际代码改动与受保护文件（如既有 `AGENTS.md`、样本输入）完整性。
4. **事实优先与无感自动托管（Autopilot）**：
   - 若交接描述与工作树实际文件或复跑测试结果冲突，**以可复核的工作树现状与实测结果为准**，并在交接中记录偏差；可使用 [context.mjs](../scripts/context.mjs) 一键提取最小冷启动上下文与工作树状态摘要；
   - 若 `.awp/TASK.md` 与 `.awp/HANDOFF.md` 任务 ID 不一致，先排查并恢复一致性，**禁止在冲突未解决前写入任务状态或归档**；
   - 开启 `autopilot`（默认开启，除非 `workspace.json` 为 `false`）时，用户无需提及 AWP，智能体全程自动运行：新对话存在未完成任务且用户未直接下达具体指令时先简报进度并主动询问续接，纯问答/只读查看零写入，实质推进时动代码前先拆 `- [ ]` 清单落盘任务并逐项勾选刷新检查点（抗中途中断）且附 1 行轻量 `[AWP]` 状态，跨任务硬知识自动入记忆；对话提及安装、加载或管理技能时自动路由至 AWP-005 技能管理链路且安装/引入默认落盘至项目 `.agents/skills/<name>/`（禁止擅自仅装全局或跳过项目内安装）；
   - 单一任务同一时刻仅由一个写入者更新核心状态；发生并发编辑竞争时，重新读入双方版本对比保留，经核对后再合并，禁止静默覆盖。

---

## AWP-007 ~ AWP-010（确定性内核、记忆代谢、MCP/Hooks 与自进化）

1. **AWP-007 事件内核与防覆盖**：`.awp/state.json` + `.awp/journal.jsonl` 渲染 `TASK.md`/`HANDOFF.md` 并记录 `renderedHashes`，Hook 自动渲染检测到外部手改漂移时跳过覆盖并告警；`awp task complete` 默认阻断 `stale` 或失败验证未修复的伪完成；`awp archive --reset` 自动轮转 `journal.jsonl` 与任务局部死胡同（保留 `global` 死胡同）；`awp checkpoint` 基于私有 `refs/awp/checkpoints/*` 零污染快照。
2. **AWP-008 死胡同、基线白名单与记忆代谢**：`.awp/dead-ends.jsonl` 冷启动置顶；步骤进入 `in_progress` 自动锁定当前工作树 `baselineHashes`，`verify` 仅按本步骤增量改动判越界；`memory` 支持 `smart` 符号锚点防误报、`append`/`patch`、`recall --budget` 与 `consolidate`。
3. **AWP-009 MCP 与四阶段 Hooks**：[mcp.mjs](../scripts/mcp.mjs) 通过 stdio JSON-RPC 2.0 暴露 8 个工具 + 6 个 `resources` + 3 个 `prompts`；[hooks.mjs](../scripts/hooks.mjs) 优先写入项目内相对路径并支持 `SessionStart`（真实上下文注入）、`Stop`（树未变智能去重）、`PreCompact`（压缩前快照）与 `PreToolUse`（白名单/安全闸门/动态风险边界拦截）。
4. **AWP-010 自进化与动态边界**：[evolve.mjs](../scripts/evolve.mjs) 通过 `.awp/evolution/` 捕获回滚/熔断/死胡同/用户纠偏信号并计算 `14` 天半衰期目录风险热力图（`L0/L1/L2` + `ack` 防死锁）；经不可变宪章（C1~C4）校验后提案落盘至正式载体，并通过跨项目复现（`~/.awp/habit-ledger.jsonl`）与全局意图语义双路自动识别同步至个人大脑（`~/.awp/profile.json`）。
