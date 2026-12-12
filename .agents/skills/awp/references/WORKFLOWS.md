# AWP 八大工作流执行细则

本文件配合 [协议正文](PROTOCOL.md) 与 [最小模板](../templates/minimal/)，约束 8 类常见指令的落地标准，确保不同智能体客户端输出一致、可复核的结果。

## 1. 初始化项目 / 接入当前项目

- 优先运行 `node ../scripts/init.mjs --target <目标根>`（如需把本 Skill 随项目分发，追加 `--copy-skill`；若暂不启用自动托管可加 `--no-autopilot`；若不生成 `CLAUDE.md` 薄指针可加 `--no-claude-md`）。无 Node.js 时可使用 [init.sh](../scripts/init.sh) / [init.ps1](../scripts/init.ps1) 或按 [无损接入](INITIALIZE.md) 逐项排他创建。
- **已有记录自动升级（不清理历史）**：若目标目录已存在合法 `.awp/workspace.json`，再次运行初始化脚本（含远程一键初始化脚本）会自动识别为版本升级模式（`upgrade`），完整保留全部既有任务、交接、记忆与归档记录，仅原地升级 `AGENTS.md` 中的 `无感自动托管（Autopilot）` 区块并增量更新已存在的 `.agents/skills/awp/`（已是最新则零写入）。
- 已有 `AGENTS.md` 或 `CLAUDE.md` 必须原字节保留。若检测到 `AGENTS.md` 缺少 `.awp/workspace.json`、`TASK.md`、`HANDOFF.md` 入口提示，可传 `--merge-agents` 幂等追加，或输出以下单独合并建议供用户确认（不静默改写原文件）：

```markdown
## AWP 入口

本项目采用 AWP。入口：[workspace.json](.awp/workspace.json) · [TASK](.awp/TASK.md) · [HANDOFF](.awp/HANDOFF.md) · [记忆索引](.awp/memory/INDEX.md) · 技能目录 `.agents/skills/`。

### 无感自动托管（Autopilot）
当 `.awp/workspace.json` 中 `autopilot` 不为 `false` 时，用户无需提及 AWP，全程自动遵循以下规则（`false` 时退回手动模式）：
1. **自动接力与主动询问（不读全量记忆）**：新对话或切换智能体时，先静默读 `workspace.json`、`TASK.md`、`HANDOFF.md` 与 `memory/INDEX.md`（禁止批量读 `.awp/memory/*.md` 正文或 `.awp/archive/`，仅命中索引「何时读取」时单点按需读取；涉及方向与阶段时补读 [PROJECT](.awp/PROJECT.md) 与 [PLAN](.awp/PLAN.md)）。若存在未完成任务且用户开场为打招呼、问现状或宽泛表述，先用 2~3 行简报当前进度与下一步并**主动询问是否继续当前任务还是开启新任务**；若用户直接给出具体指令，则结合工作树实况判断续接或先简短确认切换。
2. **写前拆清单与阶段落盘（抗中途中断）**：纯问答/只读查看/无新结论时零写入；接到自然语言实质需求时，**改动业务代码前先将目标拆解为可勾选执行清单（`- [ ]`）与验收条件落盘到 `TASK.md` 及初始 `HANDOFF.md`**（简单改动 1~2 项即可，无需等待审批），随后严格按清单逐项执行，每完成一项即勾选 `- [x]` 并刷新精简 5 要素 `HANDOFF.md`（每项 1~2 行，禁流水账），防止中途额度耗尽丢失进度；跨任务可复用约定与结论自动写入 `.awp/memory/` 并登记索引。
3. **自动流转与安全闸门**：验收全部通过后自动标记完成，新任务开始前先归档已完成任务；遇不可逆高危操作（删库、强推、改鉴权/线上配置或 `workspace.json` `safetyGates` 指定项）须先向用户确认，高风险改动前建议用 `awp checkpoint create` 留隐形快照；有写入时在回复末尾附 1 行轻量状态（如 `[AWP] TASK-001 进行中 · 已更新交接`），无写入则保持静默。
4. **技能自动路由（默认项目内管理）**：当用户在对话中提到**安装**、加载、搜索、引入、同步或管理技能（无需提及 AWP）时，优先通过 AWP 技能管理链路（`awp skill add/load/search/wrap/sync` 或 `.agents/skills/awp/scripts/skill.mjs`）处理；**安装/引入技能（含本地目录或压缩包）默认一律落盘到当前项目 `.agents/skills/<name>/`**，**禁止**在用户未明确要求“全局安装”时只安装到 `~/.codex/skills/`、`~/.claude/skills/` 等客户端私有全局目录，也**不得**因全局目录已有同名技能而跳过项目内安装，确保多智能体切换可共享。
```

## 2. 开始任务（AWP-002 / AWP-003）

1. 先核对 `.awp/TASK.md` 与 `.awp/HANDOFF.md`：若上一任务状态为 `已完成` 且尚未归档，先运行 [archive.mjs](../scripts/archive.mjs) 将旧任务与交接快照移入 `.awp/archive/<TASK_ID>/`。
2. 读取 `.awp/PROJECT.md` 与 `.awp/PLAN.md` 确认目标与非目标范围对齐；如新需求与已确认方向冲突，禁止静默改写方向文档，先记录待决事项并向用户确认。
3. 分配唯一任务 ID（建议项目前缀，与规范号 `AWP-00x` 区分），将 `.awp/TASK.md` 状态设为 `进行中`，为每条验收条件写明可执行命令与预期输出/退出码。
4. 同步更新 `.awp/HANDOFF.md` 的 `- 任务 ID：<ID>`，保证两文件 ID 严格一致。

## 3. 保存进度（含共享记忆更新 · AWP-004）

1. 在 `.awp/HANDOFF.md` 记录已完成动作、相关文件、已运行的验证命令与实测结果（无实测写`未验证`），以及一个可立即执行的下一步。
2. 审视本轮是否产生了可复用的长期知识（架构决策、已验证的排障结论、长期工程约束）。若有：
   - 优先写入 `.awp/memory/<topic>.md`（正文记录结论、依据与适用范围），或在结论简短时直接链接到既有规范文档；
   - 在 `.awp/memory/INDEX.md` 新增索引条目，格式：`- [主题](相对路径) · 何时读取`。
   - 严禁把一次性临时进度、未经验证的猜测或敏感凭据写入 `.awp/memory/`；过期条目须标明状态并链接替代结论。

## 4. 交接任务（精简规范）

- 目标是让下一位执行者不看聊天记录也能立即开工。严格保持 5 个核心字段：
  - `- 任务 ID：<与 TASK.md 完全一致>`
  - `- 实际进度与相关文件：<含工作树路径、改动文件及精简摘要>`
  - `- 验证及结果：<命令 + stdout/stderr/退出码；未跑的明确标未验证>`
  - `- 未完成项及阻塞：<未完项与解除条件，无则写无>`
  - `- 下一步：<单个清晰、可直接执行的动作>`
- 链接规范：只使用标准相对路径（如 `[report.mjs](../report.mjs)`），禁止带行号后缀（如 `report.mjs:4-6` 会导致断链）；禁止擅自创建 `work/`、`outputs/` 等非协议约定的附加目录。

## 5. 继续任务

1. 依次读取 `AGENTS.md`、`.awp/workspace.json`、`.awp/TASK.md`、`.awp/HANDOFF.md`，核对 `TASK.md` 与 `HANDOFF.md` 任务 ID 是否一致。
2. 若任务 ID 不一致，**暂停写入任务状态**，先向用户报告两个来源的冲突内容；若交接描述与工作树实际文件或测试结果不符，以可复核的工作树实测为准并记录偏差。
3. 确认状态与前提无误后，从 `HANDOFF.md` 的「下一步」继续执行。

## 6. 验收任务与归档（AWP-006 / AWP-003）

1. 逐项独立复跑 `.awp/TASK.md` 中的全部验收命令，确认输出、stderr 与退出码均符合预期。
2. 在 `.awp/HANDOFF.md` 记录实测依据（日期、运行环境、命令与实测输出）。
3. 全部必需验收项通过后，将 `.awp/TASK.md` 状态改为 `已完成`。
4. 如需立即归档并回到空闲态以便后续开启新任务，运行：
   - 仅保存快照：`node ../scripts/archive.mjs --target <项目根>`
   - 保存快照并重置为核心空闲态（`ID：无`）：`node ../scripts/archive.mjs --target <项目根> --reset`

## 7. 检查项目

运行 `node ../scripts/check.mjs --target <项目根>`（或 `node ../scripts/cli.mjs check --target <项目根>`，无脚本时按同等清单手工核查）：
1. 7 个核心文件与 `.agents/skills/` 目录存在、类型正确、无符号链接/重解析点，且**磁盘实际文件名大小写与协议完全一致**（防止在 Windows/macOS 下隐藏的大小写偏差迁移至 Linux 后失效）；
2. `.awp/workspace.json` 可解析且满足 `protocol === "awp"`、`protocolVersion === "0.1.0"`、`projectId` 匹配 `^[a-z0-9]+(?:-[a-z0-9]+)*$`；
3. 核心文件使用 UTF-8 无 BOM 编码；
4. `.awp/TASK.md` 与 `.awp/HANDOFF.md` 的任务 ID 严格一致，状态合法；
5. 根 `AGENTS.md` 是否包含 AWP 入口提示（缺失仅作警告提示）；
6. 全项目所有 Markdown 文件（代码块外）的相对链接均可解析到真实目标，且目标大小写与磁盘一致。

## 8. 跨机器与无 Node.js 环境安装（AWP-005）

- 技能发现遵循“项目内 `.agents/skills/` > 机器级全局目录 > 显式路径/便携包”三层优先级。
- 任意在线或离线机器可通过 [install.sh](../scripts/install.sh)（macOS/Linux）或 [install.ps1](../scripts/install.ps1)（Windows）安装；未安装 Node.js 时会自动降级为纯 Shell / PowerShell 复制。
- 通过 `node ../scripts/cli.mjs bundle --out <目录>` 可导出不依赖源仓库的独立便携包；通过 `node ../scripts/cli.mjs doctor` 可核验本机全局副本是否与源包一致。

## 9. 自定义技能与本地目录管理（AWP-005）

使用 [skill.mjs](../scripts/skill.mjs)（或 `awp skill ...`）管理你本地存放的任意技能目录（配置保存在用户级 `~/.awp/config.json`，不会向业务项目写入任何本机绝对路径）：

1. **绑定本地技能目录**：
   - `awp skill source add <本地目录>`：登记单个技能目录、扁平技能库或最多 3 层的多级分类目录（支持 `AWP_SKILL_SOURCES` 环境变量）；
   - `awp skill source list` / `remove <目录>` / `prune`（清理失效路径，绝不删除磁盘原目录）。
2. **加载技能（三种常见场景）**：
   - **当前会话加载**：`awp skill load <名称|本地路径>`，按“直接路径 > `--source` > 项目 `.agents/skills/` > 已绑定本地源 > 全局客户端”优先级输出 `SKILL.md` 正文与附带资源；如遇到无 `SKILL.md` 的裸目录会以退出码 `2` 引导先 `wrap`；如有多源同名冲突会提醒 `shadowed` 并支持 `--source` 消歧；未命中时返回模糊候选。
   - **引入业务项目（含 `.zip` 压缩包）**：`awp skill add <名称|本地路径|压缩包.zip> --target <项目根>`，无损排他复制到项目 `.agents/skills/<name>/`（内置 Zip Slip 路径穿越校验，且不会因全局目录已有同名而跳过项目内安装）；
   - **隐形 Git 时间胶囊**：高风险改动或切换智能体前运行 `awp checkpoint create --target <项目根> --label <说明>` 在 `refs/awp/checkpoints/` 创建不污染 `git log` 与 `stash` 的隐形快照；出错时运行 `awp checkpoint restore` 1 秒无损回滚（回滚前自动备份当前现场）。
   - **抗强杀事件内核、死胡同账本与零信任熔断（`v0.6.0`）**：
     - `awp task start|plan|step|complete` 维护结构化 `.awp/state.json` 与只追加 `.awp/journal.jsonl` 并自动渲染 `TASK.md` / `HANDOFF.md`；
     - `awp deadend add --approach ... --reason ...` 沉淀已否决路径到 `.awp/dead-ends.jsonl`，冷启动 `awp context` 时置顶提醒禁止重踩；
     - `awp verify --cmd ... --step S1` 真实执行命令并绑定工作树指纹签发 `attested` 证据（代码变动自动标 `stale`），若修改超出 `filesWhitelist` 或连续失败超限自动触发 `escalation` 熔断挂起（`awp verify resolve` 解卡；`awp verify lock` 人工锁定禁止模型覆盖）。
   - **代码锚定记忆代谢、个人大脑与跨仓联邦（`v0.7.0`）**：
     - `awp memory save|audit|confirm|retire|recall` 让记忆绑定代码文件/符号锚点与路径 glob 触发器，锚点代码被删改时自动标 `suspect`，触碰相关文件路径时精准按需召回；
     - `awp profile init|show|set` 与 `awp radar [register|list|prune]` 维护跨项目复用的个人偏好/全局红线及本机多项目进度雷达；
     - `workspace.json` 支持 `links` 关联多仓库（`awp context --with-links` 只读联调摘要）与 `--local-state`（将瞬态状态排除到 `.git/info/exclude`，不污染团队仓库）。
   - **单文件 MCP Server 与客户端生命周期 Hooks（`v1.0.0`）**：
     - `awp mcp serve`（及 `awp mcp install|status|uninstall|config`）暴露 7 个零依赖硬工具（`awp_resume`、`awp_checkpoint`、`awp_verify`、`awp_deadend_record`、`awp_memory_manage`、`awp_skill_install`、`awp_skill_load`）并支持无损写入项目级 `.codex/config.toml`、`.mcp.json` 与 `.cursor/mcp.json`，关机重启后重进项目开对话即自动拉起；
     - `awp hooks install|status|uninstall|run` 支持一键挂接 Claude Code 与 Cursor 的 `SessionStart` / `Stop` 钩子，会话退出或中断时自动记录 `journal.jsonl`、创建隐形快照并刷新 `HANDOFF.md`。
   - **同步到各客户端**：`awp skill sync [名称]`（按 SHA-256 仅更新有变化的副本）或 `install <名称|路径>|--all --force`。
3. **搜索、包装与规范体检**：
   - `search <关键词>` 跨项目、已绑定源与全局目录模糊查找；
   - `wrap <裸目录>` 保留原文件不动，排他生成标准 `SKILL.md`；
   - `check [名称|路径]` 校验命名、`SKILL.md` 大小写、UTF-8 无 BOM、`name === 目录名`、`description` ≤ 1024 字符、断链与硬编码路径警告。
4. **一致核验与离线便携包**：
   - `doctor [名称|路径]` 逐文件比对 SHA-256；`bundle <名称|路径>|--all --out <目录>` 导出含纯 `install.sh` / `install.ps1`（零 Node.js 依赖）的离线包。

## 10. 无感自动托管（Autopilot）与冷启动上下文

1. **零提及全程自动托管与三档价值闸门**：
   - **主动询问接力**：新对话或切换智能体读取最小上下文后，若存在未完成任务且用户开场为打招呼、问现状或宽泛表述，先用 2~3 行简报当前进度与下一步并主动询问继续还是开启新任务；若用户直接给具体指令，则结合工作树实况判断续接或先简短确认切换；
   - **L0 零写入**：纯寒暄、简单概念问答、只读查代码且无状态变化 → 绝不写入 `.awp/`，不打扰正文。
   - **L1 轻量落盘**：实质推进（新需求、改代码、关键决策、排障结论、运行验收） → 无需用户提及 AWP，**改动业务代码前先拆可勾选执行清单（`- [ ]`）落盘 `TASK.md` 与初始 `HANDOFF.md`，按清单逐项勾选 `- [x]` 并刷新检查点**，精简五要素 `HANDOFF.md`（每项 1~2 行，禁贴大段 diff 或对话流水账），仅在有写入时于回复末尾附 1 行 `[AWP] <ID> <状态> · <摘要>`。
   - **L2 克制记忆**：仅跨任务可复用结论自动写入 `.awp/memory/<topic>.md` 并登记 `INDEX.md`。
2. **最小冷启动上下文（`awp context`）**：
   - 运行 `node ../scripts/cli.mjs context --target <项目根> [--json]` 一次提取 `workspace.json` 状态、`TASK.md`、`HANDOFF.md`、`memory/INDEX.md` 与 Git 工作树变更摘要；
   - **硬性约束**：绝不批量展开 `.awp/memory/*.md` 正文或 `.awp/archive/`，仅当命中索引「何时读取」时单点按需读取。
3. **技能自动路由（无需提及 AWP，默认项目内管理）**：
   - 只要用户在对话中提到安装、加载、搜索、引入、同步或管理技能，即使未提及 AWP，也优先自动通过 `awp skill add/load/search/wrap/sync`（或 `.agents/skills/awp/scripts/skill.mjs`）执行；安装/引入技能（含本地目录或压缩包）默认落盘到项目 `.agents/skills/<name>/`，禁止在未明确要求全局安装时只装到客户端私有全局目录或因全局已有同名而跳过项目内安装；无脚本环境时按项目 `.agents/skills/` 与全局技能目录优先级手工读取或复制。
4. **开关控制与自适应入口**：
   - `awp autopilot status | on | off [--target <项目根>]` 随时查看或切换，缺省或 `true` 均自动托管，`false` 时退回纯手工触发；
   - `AGENTS.md` 为唯一规则源，`CLAUDE.md` 仅作 `@AGENTS.md` 薄指针，避免多客户端重复维护。
