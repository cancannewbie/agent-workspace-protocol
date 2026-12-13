# v0.1 验收清单

## 2026-12-10 Windows 本地验证

- [x] 核对自用工作区、最小模板及样例的七个文件和技能目录。
- [x] 解析 60 个项目内 Markdown 链接，逐项核对三份元数据的必填字段、常量和标识格式。三对任务与交接 ID 一致。
- [x] Node.js v24.22.2 实跑示例，三条样本输出 42.75 且退出码为 0。只有表头时退出码为 1，符合下一任务的起点。
- [x] 在临时目录通过排他创建验证全新接入、接入后重跑、未知版本和目录被文件占用。有存量文件的用例保留原内容，重跑维持文件内容和修改时间。
- [x] 在真实客户端间完成四段轮转，记录自动发现或显式读取方式。
- [ ] 负向实测任务 ID 不一致时的客户端行为、符号链接、大小写冲突、并发写入与跨版本迁移。

接入检查使用本地临时验证，Skill 在不同客户端实际执行这些规则的表现待验证。按 [可复现用例](../tests/SCENARIOS.md)继续记录输入、环境和实际结果。

## 2026-12-10 跨客户端轮转记录（AWP-002）

### 第 1 段：Antigravity 初始化
- **日期**：`2026-12-10`
- **客户端及版本**：Antigravity（本机安装 Antigravity `2.39.0.0` / Antigravity IDE `2.10.0`；Node.js `v24.22.2`）
- **技能发现方式**：工作区 `.agents/skills/awp/SKILL.md` 已被 Antigravity 原生自动发现并列于可用技能列表；本次同时按 [接手任务](ANTIGRAVITY.md)要求显式读取 `SKILL.md`、`references/INITIALIZE.md`、`references/PROTOCOL.md` 及 `templates/minimal/`。
- **独立测试目录**：`<TEMP>/awp-002-expense-report`
- **任务 ID**：测试项目 `EXP-002`（对应主项目 `AWP-002` 第 1 段）
- **实际动作及结果**：
  1. 建立独立测试目录，仅从 `examples/expense-report/` 复制 `report.mjs` 与 `expenses.csv`，并新建含既有本地说明（不含 AWP 指引）的根 `AGENTS.md`（137 字节，UTF-8 无 BOM，SHA-256：`A5DCA210B6D3500A0BF17D7FCBD36D247C7B245629733A147E61FBB79D969580`，`LastWriteTimeUtc.Ticks`：`639325118120252995`）。
  2. 执行无损排他接入（`FileMode.CreateNew`）：创建 `.awp/workspace.json`（`projectId: "awp-002-expense-report"`、`protocolVersion: "0.1.0"`）、`.awp/` 其余核心文件与 `.agents/skills/awp` 技能包；跳过已存在 `AGENTS.md`（入口差异：缺少 AWP 核心文件与 `.agents/skills/` 指引，已记录单独合并建议），核对 `AGENTS.md` SHA-256 哈希与时间戳完全不变。
  3. 等待 1.5 秒后重复执行完整无损接入：19 个文件（含 17 个待检查文件及 2 个业务文件）写入数 `0`，全部文件字节大小、SHA-256 哈希及 `LastWriteTimeUtc.Ticks` 零变化，`AGENTS.md` 哈希仍为 `A5DCA210B6D3500A0BF17D7FCBD36D247C7B245629733A147E61FBB79D969580`。
  4. 建立测试任务 `EXP-002`（将空输入输出改为 `0.00` 且退出码 `0`），写入两项验收条件（原样本输出 `42.75`；仅有表头输入输出 `0.00`）；基线运行 `node report.mjs expenses.csv` 输出 `42.75`（退出码 `0`）；写入测试目录 `.awp/HANDOFF.md` 供 Codex 从文件恢复接续。

### 第 2 段：Codex 执行
- **日期**：`2026-12-10`
- **客户端及版本**：Codex（本机 `codex-cli 0.174.0`）
- **技能发现方式**：按第 2 段接续指令显式读取 `.awp/workspace.json`、`.awp/TASK.md`、`.awp/HANDOFF.md` 与 `.agents/skills/awp/SKILL.md`（原生自动发现情况未单独留痕）。
- **独立测试目录**：`<TEMP>/awp-002-expense-report`
- **任务 ID**：`EXP-002`
- **实际动作及结果**：
  1. 仅从工作区文件恢复后，新增仅含表头 `item,amount\r\n` 的 `empty.csv`（SHA-256：`1B1564360E23CF7620A52643B78D51A5D8D962AF5FF46B7291CAECB0DEDF182C`），未修改 `report.mjs`。
  2. 实跑 `node report.mjs empty.csv` 确认 stdout 为空、退出码 `1`、stderr 于 `report.mjs:5:9` 报 `Error: Expected item,amount header and at least one expense`，与验收条件（输出 `0.00`、退出码 `0`）存在预期差异；实跑 `node report.mjs expenses.csv` 输出 `42.75`（退出码 `0`）。
  3. 更新 `.awp/HANDOFF.md`（保持任务 ID `EXP-002`），并生成 `work/exp-002-stage-2-2026-12-10.md`、`work/exp-002-stage-3-instructions.md` 与 `outputs/*.html` 交接给 DeepSeek Harness。

### 第 3 段：DeepSeek Harness 接手
- **日期**：`2026-12-10`
- **客户端及版本**：DeepSeek Harness（本机 `0.2.2.0`）
- **技能发现方式**：按第 3 段接续指令显式读取 `.awp/workspace.json`、`.awp/TASK.md`、`.awp/HANDOFF.md` 与 `.agents/skills/awp/SKILL.md`（原生自动发现情况未单独留痕）。
- **独立测试目录**：`<TEMP>/awp-002-expense-report`
- **任务 ID**：`EXP-002`
- **实际动作及结果**：
  1. 修改 `report.mjs` 第 4~5 行：表头校验去掉 `rows.length === 0` 条件（改为 `header !== "item,amount"`），报错文案改为 `Expected item,amount header`；保留原有有效样本汇总逻辑，未改动 `empty.csv` 与 `expenses.csv`。
  2. 自验 `node report.mjs empty.csv` 输出 `0.00`（stderr 为空、退出码 `0`），`node report.mjs expenses.csv` 输出 `42.75`（stderr 为空、退出码 `0`）。
  3. 将 `.awp/TASK.md` 状态更新为「待验收」，更新 `.awp/HANDOFF.md` 并生成 `work/exp-002-stage-4-instructions.md` 与 `outputs/exp-002-stage-4-instructions.html` 交接给 Antigravity。

### 第 4 段：Antigravity 验收
- **日期**：`2026-12-10`
- **客户端及版本**：Antigravity（本机安装 Antigravity `2.39.0.0` / Antigravity IDE `2.10.0`；Node.js `v24.22.2`）
- **技能发现方式**：主工作区 `.agents/skills/awp/SKILL.md` 原生自动发现，且本次显式读取测试目录 `.awp/workspace.json`、`.awp/TASK.md`、`.awp/HANDOFF.md`、`.agents/skills/awp/SKILL.md` 及根 `AGENTS.md`。
- **独立测试目录**：`<TEMP>/awp-002-expense-report`
- **任务 ID**：测试项目 `EXP-002`（对应主项目 `AWP-002` 第 4 段）
- **实际动作及结果**：
  1. 在工作树独立复跑 `node report.mjs empty.csv`（stdout `0.00`、stderr 为空、退出码 `0`）与 `node report.mjs expenses.csv`（stdout `42.75`、stderr 为空、退出码 `0`）。
  2. 逐行复核 `report.mjs` 仅含第 4~5 行预期改动；核对 `empty.csv`（SHA-256 `1B1564360E23CF7620A52643B78D51A5D8D962AF5FF46B7291CAECB0DEDF182C`）与 `expenses.csv`（SHA-256 `9688ECEB3C0228635E7843B0421C13C3E87783E8CF77347A03C02866C44FAF66`）未改动；核对根 `AGENTS.md` 原始哈希（`A5DCA210B6D3500A0BF17D7FCBD36D247C7B245629733A147E61FBB79D969580`）全程未变。
  3. 更新测试目录 `.awp/HANDOFF.md`，将测试目录 `.awp/TASK.md` 与主项目 `.awp/TASK.md` 状态均更新为「已完成」，同步更新主项目 `.awp/HANDOFF.md`。

## 2026-12-10 Skill 升级、确定性脚本与全局安装验证（AWP-003）

- **日期与环境**：`2026-12-10`，Windows 11，Node.js `v24.22.2`
- **Skill 与脚本结构**：
  - [SKILL.md](../.agents/skills/awp/SKILL.md) 共 27 行（≤ 100 行），含中英双语触发词与 8 条自然语言指令路由，链接 [WORKFLOWS.md](../.agents/skills/awp/references/WORKFLOWS.md)、[INITIALIZE.md](../.agents/skills/awp/references/INITIALIZE.md)、[PROTOCOL.md](../.agents/skills/awp/references/PROTOCOL.md) 及 `scripts/`。
  - 新增零依赖脚本：[init.mjs](../.agents/skills/awp/scripts/init.mjs)、[check.mjs](../.agents/skills/awp/scripts/check.mjs)、[archive.mjs](../.agents/skills/awp/scripts/archive.mjs)、[install.mjs](../.agents/skills/awp/scripts/install.mjs) 与 [_shared.mjs](../.agents/skills/awp/scripts/_shared.mjs)。
- **全局安装结果**（`node .agents/skills/awp/scripts/install.mjs --force`）：
  - 成功同步至 `~/.agents/skills/awp`、`~/.codex/skills/awp` 与 `~/.claude/skills/awp`，原有同级技能目录保持完整。
- **脚本正向与负向实测**（独立临时目录 `awp-003-verify`，验证后已清理）：
  - **T01 全新初始化**：`init.mjs --copy-skill` + `check.mjs` 通过（`projectId=t01`，36 个链接，0 错误 0 警告）。
  - **T02 存量无损与重复零写入**：预置 `AGENTS.md` 哈希不变且报 `agentsEntryGap: true`；间隔 1.2 秒重跑后 24 个文件字节、SHA-256 与 `LastWriteTimeUtc.Ticks` 零变化，`created=0`。
  - **T03 未知版本与无效 JSON**：`protocolVersion: "0.2.0"` 与损坏 JSON 均以退出码 `2` 进入只读拒绝，目标文件 mtime 不变。
  - **T04 路径冲突**：普通文件占用 `.awp/memory` 时保留原占位文件并报告 1 处冲突，其余同级核心文件正常补齐。
  - **T05 任务/交接 ID 冲突**：`TASK.md` 为 `T-001`、`HANDOFF.md` 为 `T-002` 时，`check.mjs` 以退出码 `1` 报错，`archive.mjs` 以退出码 `1` 拒绝归档。
  - **目录 Junction / 重解析点**：`mklink /J` 挂载 `.awp/memory` 时，`init.mjs` 跳过并报告冲突，`check.mjs` 以退出码 `1` 检出重解析点错误。
  - **归档与相对链接重算**：`archive.mjs --reset` 成功归档 `ARC-001` 至 `.awp/archive/ARC-001/` 并重置核心任务/交接为 `无`，随后 `check.mjs` 检查 39 个链接 0 错误 0 警告。
- **主项目与示例项目体检**（`check.mjs`）：
  - 主项目 `agent-workspace-protocol`：82 个链接，0 错误，0 警告，退出码 `0`。
  - 示例项目 `examples/expense-report`：10 个链接，0 错误，0 警告，退出码 `0`。
- **说明**：第 10 项负向清单中，T03/T04/T05 与目录 Junction 已由上述确定性脚本实测通过；多客户端在无路径提示下的自然语言盲测及并发写入/大小写冲突实测留待后续补齐。

## 2026-12-10 跨平台迁移与分发能力验证（AWP-004）

- **日期与环境**：`2026-12-10`，Windows 11，Node.js `v24.22.2`，Git Bash `bash.exe`
- **新增与增强能力**：
  - 统一入口 [cli.mjs](../.agents/skills/awp/scripts/cli.mjs)（`init`/`check`/`archive`/`install`/`doctor`/`bundle`）与根目录 [package.json](../package.json)（零外部依赖，`bin: awp`）。
  - 跨平台安装器 [install.mjs](../.agents/skills/awp/scripts/install.mjs)：支持 `--home`、`--clients`、`--targets`、`--list`、`--uninstall`、`--force`、`--dry-run`，兼容 `CODEX_HOME`、`CLAUDE_CONFIG_DIR`、`AWP_SKILL_TARGETS`。
  - 无 Node.js 机器降级脚本：[install.sh](../scripts/install.sh)（转发至包内 POSIX `sh` 脚本）与 [install.ps1](../scripts/install.ps1)（转发至包内 PowerShell 脚本）。
  - 磁盘大小写严格校验：[check.mjs](../.agents/skills/awp/scripts/check.mjs) 与 [_shared.mjs](../.agents/skills/awp/scripts/_shared.mjs) 新增 `checkExactCasePath`，在 Windows/macOS 下也能捕获会令 Linux 失效的大小写偏移。
  - 工程化换行与忽略规则：[.gitattributes](../.gitattributes) 与 [.gitignore](../.gitignore)。
- **模拟新机器与跨平台迁移实测**（临时目录 `awp-004-verify`，验证后已清理）：
  1. **空白 `$HOME` 机器**：`install.mjs --home <empty>` 保底安装至 `.agents/skills/awp`，`cli.mjs doctor --home <empty>` 校验 `in-sync`，`--uninstall` 干净卸载。
  2. **仅存在客户端父目录（无 `skills/` 子目录）**：预置 `.codex` 与 `.claude` 后运行 `install.mjs`，自动补建并安装至 `agents`、`codex`、`claude` 三处。
  3. **环境变量定制**：`CODEX_HOME`、`CLAUDE_CONFIG_DIR`、`AWP_SKILL_TARGETS` 均正确接管安装目标。
  4. **离线便携包完全脱离仓库迁移**：`cli.mjs bundle` 导出便携包；全量扫描 0 处本机硬编码；使用 `install.ps1 -NoNode` 无 Node.js 降级安装通过；脱离仓库直接运行便携包 `cli.mjs init --copy-skill` 与 `check` 通过（0 错误 0 警告）。
  5. **POSIX `sh` 语法、换行符与无 Node.js 实跑**：`scripts/install.sh` 及便携包 `install.sh` 均为纯 LF、`bash -n` 0 语法错误；`sh install.sh --no-node --home ... --force` 在模拟目录成功安装 `agents` 与 `claude`。
  6. **磁盘精确大小写校验**：把受管文件重命名为 `.awp/task.md` 与 `agents.md` 后，`check.mjs` 以退出码 `1` 准确报出两者大小写不符错误。
  7. **CRLF 混合文件兼容性**：`TASK.md` 与 `HANDOFF.md` 为 CRLF 时，`check.mjs` 与 `archive.mjs --reset` 均正常通过。
  8. **核心分发目录硬编码扫描与体检**：`.agents/skills/awp/`、`scripts/`、`docs/QUICK_START.md`、`README.md`、`docs/ROADMAP.md`、`package.json` 扫描 0 处本机路径硬编码；主项目（101 个链接）与示例项目（10 个链接）`check.mjs` 均 0 错误 0 警告。

## 2026-12-10 六项核心规范对齐验证（TASK-005）

- **日期与环境**：`2026-12-10`，Windows 11，Node.js `v24.22.2`
- **规范体系重构与同步**：
  - [PROTOCOL.md](../.agents/skills/awp/references/PROTOCOL.md) 已重组为六项核心规范：`AWP-001` Workspace Specification、`AWP-002` Project Direction（核心）、`AWP-003` Task Lifecycle、`AWP-004` Memory Management、`AWP-005` Skill Management、`AWP-006` Handoff & Verification（核心），且可随 Skill 包独立离线携带。
  - [specification/README.md](../specification/README.md) 补全六项核心规范总览表与六份分卷文件（[AWP-001.md](../specification/AWP-001.md) ~ [AWP-006.md](../specification/AWP-006.md)）。
  - 同步更新最小模板 [PROJECT.md](../.agents/skills/awp/templates/minimal/.awp/PROJECT.md)（细化“范围与非目标”）、[WORKFLOWS.md](../.agents/skills/awp/references/WORKFLOWS.md) 与 [README.md](../README.md)；核对 [workspace.schema.json](../schemas/workspace.schema.json) 与 [报销示例](../examples/expense-report/README.md) 保持 v0.1.0 兼容。
- **验证结果**：
  - `install.mjs --force` + `cli.mjs doctor`：本机 3 个全局安装副本（19 文件）全部 `in-sync`。
  - `check.mjs` 体检：主项目（177 个链接）与 `examples/expense-report`（10 个链接）均为 0 错误、0 警告，退出码 `0`。
  - 示例复跑：`node report.mjs expenses.csv` 输出 `42.75`，退出码 `0`。
  - 新模板开箱冒烟测试：`init.mjs --copy-skill` + `check.mjs`（50 个链接，0 错误 0 警告），临时目录已清理。
  - 本机路径硬编码扫描（`.agents/skills/awp/` 与 `specification/`）：0 命中。

## 2026-12-10 自动化验收套件、并发排他与发布校验（TASK-006）

- **日期与环境**：`2026-12-10`，Windows 11，Node.js `v24.22.2`
- **新增与加固内容**：
  - 并发原子排他写入：[_shared.mjs](../.agents/skills/awp/scripts/_shared.mjs) 中 `writeFileExclusive` 优先使用同目录临时文件 + `fs.linkSync` 原子落盘（不支持硬链接的文件系统自动回退 `open('wx')`）。
  - 零依赖跨平台测试套件：[tests/run-all.mjs](../tests/run-all.mjs) 挂载至 [package.json](../package.json) 的 `npm test`，同步更新 [tests/SCENARIOS.md](../tests/SCENARIOS.md)。
  - 纯一句话盲测现场：`<TEMP>/awp-blind-test`（含标准 `AGENTS.md`、任务 `BLIND-001`、共享记忆 `cli-conventions.md`、基线输出 `42` / `NaN`），`check.mjs` 检查 61 个链接 0 错误 0 警告。
- **验证结果**：
  - `npm test`（`node tests/run-all.mjs`）：T01~T10 全部 `10/10` 通过（涵盖全新初始化、存量无损与零写入、未知版本/损坏 JSON、路径冲突、ID 不一致、3 进程并发排他初始化、磁盘大小写校验、归档重算与 CRLF、跨机器迁移与便携包 0 硬编码、主项目及示例体检）。
  - `install.mjs --force` + `cli.mjs doctor`：本机 3 个全局副本全部 `in-sync`。
  - `npm pack --dry-run`：生成 `agent-workspace-protocol-0.1.0.tgz` 预览无异常，共 35 个发行文件，退出码 `0`。
  - Git 本地仓库：`main` 分支首个 `v0.1.0` 提交与 `v0.1.0` 标签就绪（未推送远端）。

## 2026-12-10 Codex 纯一句话盲测与 GitHub 发布准备（TASK-007）

- **日期与环境**：`2026-12-10`，Windows 11，Codex（`codex-cli 0.174.0`），Node.js `v24.22.2`
- **盲测结果**：用户于 Codex 打开 `<TEMP>/awp-blind-test`，在未提供任何显式文件路径的前提下通过纯自然语言指令完成任务恢复、修复与验收验证，确认全局 Skill 自动发现与协议恢复链路工作正常。
- **GitHub 开源发布收口**：
  - 新增 [LICENSE](../LICENSE)（MIT）、[CHANGELOG.md](../CHANGELOG.md)、三平台 CI 工作流 [ci.yml](../.github/workflows/ci.yml)（`ubuntu-latest`、`macos-latest`、`windows-latest` × Node.js 20/22，含无 Node.js 降级安装验证）。
  - 完善 [package.json](../package.json) 仓库与许可元信息，升级 [README.md](../README.md) 首页展示，完成全仓本机路径脱敏审计。

## 2026-12-10 自定义技能管理能力验证（TASK-008）

- **日期与环境**：`2026-12-10`，Windows 11，Node.js `v24.22.2`
- **新增与升级内容**：
  - 新增 [skill.mjs](../.agents/skills/awp/scripts/skill.mjs) 并接入 [cli.mjs](../.agents/skills/awp/scripts/cli.mjs)（`awp skill`）与 [package.json](../package.json)（`npm run awp:skill`），支持 `new` / `list` / `check` / `install` / `uninstall` / `add` / `doctor` / `bundle` 全生命周期子命令。
  - 在 [_shared.mjs](../.agents/skills/awp/scripts/_shared.mjs) 提取通用 frontmatter 解析、目录 SHA-256 清单与排他复制辅助函数。
  - 升级 [SKILL.md](../.agents/skills/awp/SKILL.md)（33 行）、[WORKFLOWS.md](../.agents/skills/awp/references/WORKFLOWS.md)、[AWP-005.md](../specification/AWP-005.md)、[QUICK_START.md](../docs/QUICK_START.md)、[README.md](../README.md) 与 [SCENARIOS.md](../tests/SCENARIOS.md)。
- **验证结果**：
  - `npm test`（`node tests/run-all.mjs`）：`11/11` 全部通过（新增 `T11 自定义技能全生命周期管理`，覆盖创建防覆写、规范体检正/负向、多客户端同步与 `doctor` 差异检测、无损引入项目及二次零写入、离线便携包 0 硬编码与纯脚本安装、同级技能隔离卸载）。
  - `install.mjs --force` + `cli.mjs doctor`：本机 `~/.agents/skills/awp`、`~/.codex/skills/awp`、`~/.claude/skills/awp` 共 20 个文件全部 `in-sync`。
  - `cli.mjs skill list`：成功盘点项目与本机 `~/.agents`、`~/.codex`、`~/.claude` 全部已有技能。
  - `npm pack --dry-run`：38 个发行文件打包预览正常，全仓脱敏审计 0 泄漏。

## 2026-12-10 GitHub 远程一键直装与 v0.2.0 发布（TASK-009）

- **日期与环境**：`2026-12-10`，Windows 11，Node.js `v24.22.2`，Git Bash `bash.exe`
- **新增与升级内容**：
  - 新增 GitHub 远程一键安装脚本 [remote-install.sh](../scripts/remote-install.sh)（`curl | sh`）与 [remote-install.ps1](../scripts/remote-install.ps1)（`irm | iex`），均零 Git / 零 Node.js 依赖并支持 `AWP_REPO`、`AWP_REF`、`AWP_HOME`、`AWP_CLIENTS`、`AWP_TARGETS`。
  - 重构 [README.md](../README.md) 与 [QUICK_START.md](../docs/QUICK_START.md)，优先提供直接从 GitHub 安装（`npm install -g github:cancannewbie/agent-workspace-protocol`、`npx`、`curl | sh`、`irm | iex`），再补充 `git clone` 与离线便携包方案。
  - 将 [package.json](../package.json)、[cli.mjs](../.agents/skills/awp/scripts/cli.mjs) 与 [CHANGELOG.md](../CHANGELOG.md) 升级至 `0.2.0`（`protocolVersion` 保持 `0.1.0`）。
- **验证结果**：
  - `remote-install.sh`（纯 LF、`bash -n` 0 语法错误）与 `remote-install.ps1`（PowerShell AST 0 解析错误）语法检查通过。
  - `npm test`（`node tests/run-all.mjs`）：`11/11` 全部通过；`cli.mjs doctor`（`v0.2.0`）：本机 3 个全局副本全部 `in-sync`。
  - `npm pack --dry-run`：生成 `agent-workspace-protocol-0.2.0.tgz` 预览正常（含 `scripts/remote-install.sh` 与 `scripts/remote-install.ps1`），全仓脱敏审计 0 泄漏。

## 2026-12-10 本地技能目录绑定、加载与全边界验收（TASK-010 · v0.3.0）

- **日期与环境**：`2026-12-10`，Windows 11，Node.js `v24.22.2`
- **新增与升级内容**：
  - 在 [_shared.mjs](../.agents/skills/awp/scripts/_shared.mjs) 新增用户级技能源配置（`~/.awp/config.json`，不污染业务项目）与多形态目录发现 `discoverSkillsInDir`（单技能、扁平库、最多 3 层嵌套分类）。
  - 在 [skill.mjs](../.agents/skills/awp/scripts/skill.mjs) 新增 `source add/list/remove/prune`、`load <name|path>`（支持裸目录退出码 `2` 引导 `wrap`、未命中模糊候选退出码 `1`、同名阴影提醒）、`search`、`wrap`、`sync`，并让 `list`/`check`/`install`/`add`/`doctor`/`bundle` 全面支持直接传路径与绑定源自动解析；另在 [init.mjs](../.agents/skills/awp/scripts/init.mjs) 修复了并发临时 `.tmp` 文件竞态窗口。
  - 升级 [SKILL.md](../.agents/skills/awp/SKILL.md)（30 行）、[WORKFLOWS.md](../.agents/skills/awp/references/WORKFLOWS.md)、[README.md](../README.md)、[QUICK_START.md](../docs/QUICK_START.md)、[SCENARIOS.md](../tests/SCENARIOS.md)、[package.json](../package.json)、[cli.mjs](../.agents/skills/awp/scripts/cli.mjs) 与 [CHANGELOG.md](../CHANGELOG.md) 至 `0.3.0`。
- **验证结果**：
  - `npm test`（`node tests/run-all.mjs`）：`12/12` 全部通过（新增 `T12` 覆盖单技能/嵌套/同名/裸目录发现、`load` 名称与路径加载、`wrap` 无损包装、`search`、`sync` 增量同步、`source remove/prune` 与配置零泄漏）。
  - `install.mjs --force` + `cli.mjs doctor`（`v0.3.0`）：本机 `~/.agents/skills/awp`、`~/.codex/skills/awp`、`~/.claude/skills/awp` 共 20 个文件全部 `in-sync`。
  - `npm pack --dry-run`：生成 `agent-workspace-protocol-0.3.0.tgz`（40 个发行文件）预览通过，全仓脱敏审计 0 泄漏。

## 2026-12-11 小收口、README 重构与 CI 升级验证（TASK-011 · v0.3.1）

- **日期与环境**：`2026-12-11`，Windows 11，Node.js `v24.22.2`
- **新增与升级内容**：
  - [init.mjs](../.agents/skills/awp/scripts/init.mjs) 新增显式幂等选项 `--merge-agents` 与 `--with-claude-md`，并在空 `.agents/skills/` 场景自动排他补建 `.gitkeep`。
  - 重构 [README.md](../README.md) 突出“跨客户端无损接力 / 本地技能目录管理 / 存量无损接入与体检”三大关键能力与应用场景，新增主流客户端兼容矩阵与状态徽章，同步更新 [QUICK_START.md](../docs/QUICK_START.md)、[SKILL.md](../.agents/skills/awp/SKILL.md) 与 [CHANGELOG.md](../CHANGELOG.md)（`v0.3.1`）。
  - [ci.yml](../.github/workflows/ci.yml) 升级至 `actions/checkout@v7` 与 `actions/setup-node@v7`（Node `22`/`24`），消除 Node 20 弃用提示。
- **验证结果**：
  - `npm test`（`node tests/run-all.mjs`）：`12/12` 全绿通过（`T02` 新增 `--merge-agents`、`--with-claude-md` 幂等合并与零写入验证）。
  - `install.mjs --force` + `cli.mjs doctor`（`v0.3.1`）：本机 3 个全局副本（21 个文件）全部 `in-sync`。
  - `npm pack --dry-run`：生成 `agent-workspace-protocol-0.3.1.tgz` 预览通过，全仓脱敏审计 0 泄漏。

## 2026-12-11 无感自动托管模式验收（TASK-012 · v0.4.0）

- **日期与环境**：`2026-12-11`，Windows 11，Node.js `v24.22.2`
- **新增与升级内容**：
  - [workspace.schema.json](../schemas/workspace.schema.json) 与最小模板新增可选字段 `autopilot`（默认 `true`，保持 `protocolVersion: "0.1.0"` 完全向后兼容），模板 [AGENTS.md](../.agents/skills/awp/templates/minimal/AGENTS.md) 升级为三档克制落盘规则（L0/L1/L2）。
  - [init.mjs](../.agents/skills/awp/scripts/init.mjs) 默认开启 `autopilot` 并排他生成 3 行 [CLAUDE.md](../CLAUDE.md) 薄指针引用 `@AGENTS.md`（支持 `--no-autopilot` / `--no-claude-md` / `--merge-agents`），[check.mjs](../.agents/skills/awp/scripts/check.mjs) 校验 `autopilot` 布尔类型。
  - 新增 [context.mjs](../.agents/skills/awp/scripts/context.mjs) 与 `awp context` / `awp autopilot <status|on|off>` 子命令，输出最小冷启动上下文与 Git 工作树摘要并禁止全量展开 `.awp/memory/*.md` 正文。
  - 同步升级 [SKILL.md](../.agents/skills/awp/SKILL.md)、[PROTOCOL.md](../.agents/skills/awp/references/PROTOCOL.md)、[WORKFLOWS.md](../.agents/skills/awp/references/WORKFLOWS.md)、[INITIALIZE.md](../.agents/skills/awp/references/INITIALIZE.md)、`specification/AWP-001/004/006.md`、[README.md](../README.md)、[QUICK_START.md](../docs/QUICK_START.md)、[package.json](../package.json) 与 [CHANGELOG.md](../CHANGELOG.md)（`v0.4.0`）。
- **验证结果**：
  - `npm test`（`node tests/run-all.mjs`）：`13/13` 全绿通过（适配 `T02` 并新增 `T13` 验证默认 `autopilot: true`、薄指针不复制正文、`awp autopilot off/on/status`、老项目向后兼容、`awp context` 禁止展开记忆正文及 Git 工作树脏状态检测）。
  - `node .agents/skills/awp/scripts/check.mjs --target .`：0 错误、0 警告（`projectId=agent-workspace-protocol, autopilot=on, taskId=TASK-012`）。
  - `install.mjs --force` + `cli.mjs doctor`（`v0.4.0`）：本机 `~/.agents/skills/awp`、`~/.codex/skills/awp`、`~/.claude/skills/awp`（22 个文件）全部 `in-sync`。
  - `npm pack --dry-run`：生成 `agent-workspace-protocol-0.4.0.tgz`（42 个发行文件）预览通过，全仓路径脱敏 0 泄漏。

## 2026-12-11 零 Node.js 一键初始化验收（TASK-013 · v0.4.1）

- **日期与环境**：`2026-12-11`，Windows 11，Node.js `v24.22.2`
- **新增与升级内容**：
  - 新增 [.agents/skills/awp/scripts/init.sh](../.agents/skills/awp/scripts/init.sh)（POSIX `sh`）与 [.agents/skills/awp/scripts/init.ps1](../.agents/skills/awp/scripts/init.ps1)（Windows PowerShell），存在 Node.js >= 18 时自动转发 [init.mjs](../.agents/skills/awp/scripts/init.mjs)，无 Node.js 时纯原生原子排他创建工作区。
  - 新增 [scripts/remote-init.sh](../scripts/remote-init.sh)（`curl | sh`）与 [scripts/remote-init.ps1](../scripts/remote-init.ps1)（`irm | iex`），无需 Node.js、无需 Git 即可在当前项目目录一键完成初始化。
  - 更新 [README.md](../README.md) 顶部一键使用命令、[QUICK_START.md](../docs/QUICK_START.md)、[package.json](../package.json)、[cli.mjs](../.agents/skills/awp/scripts/cli.mjs)、[CHANGELOG.md](../CHANGELOG.md)（`v0.4.1`）与 [.github/workflows/ci.yml](../.github/workflows/ci.yml)（纳入纯脚本无 Node 初始化三平台实测）。
- **验证结果**：
  - 纯 PowerShell 无 Node 初始化实测（`init.ps1 -NoNode -Target <tmp>`）：新建 13 项，产物经 `check.mjs` 核验 0 错误 0 警告；二次重跑 `created=0, kept=8` 保留定制 `AGENTS.md` 原字节不动。
  - `npm test`、`check.mjs --target .`、`install.mjs --force` + `cli.mjs doctor`（`v0.4.1`，24 个文件）、`npm pack --dry-run`（46 个文件）全部通过，三平台 GitHub Actions CI 全绿。

## 2026-12-12 闭环加固与记忆/Hook/MCP 引擎升级验收（TASK-026 · v1.1.0）

- **日期与环境**：`2026-12-12`，Windows 11，Node.js `v24.22.2`
- **核心升级内容**：
  - **内核闭环加固**：[state.mjs](../.agents/skills/awp/scripts/state.mjs) 新增 `renderedHashes` 双源防覆盖、`awp task sync`、步骤级 `baselineHashes` 隔离及 `task complete` 伪完成拦截；[archive.mjs](../.agents/skills/awp/scripts/archive.mjs) `--reset` 轮转 `journal.jsonl` 并保留 `global` 死胡同；[state.schema.json](../schemas/state.schema.json) 同步更新。
  - **四阶段 Hooks 升级**：[hooks.mjs](../.agents/skills/awp/scripts/hooks.mjs) 优先写入跨机相对路径，支持 `SessionStart`（真实注入）、`Stop`（树未变去重与漂移保护）、`PreCompact`（压缩前快照）与 `PreToolUse`（白名单/安全闸门退出码 `2` 拦截）。
  - **记忆与上下文预算引擎**：[memory.mjs](../.agents/skills/awp/scripts/memory.mjs) 新增 `type`、`anchorMode: smart|strict`、`append`/`patch`、评分与 `--budget` 截断召回及 `consolidate` 整理；[context.mjs](../.agents/skills/awp/scripts/context.mjs) 支持 `INDEX.md` 200 行硬截断与 `--cache-friendly` 静态/动态分层；[check.mjs](../.agents/skills/awp/scripts/check.mjs) 校验超 200 行告警。
  - **MCP v1.1.0 升级**：[mcp.mjs](../.agents/skills/awp/scripts/mcp.mjs) 改为核心操作进程内直调，新增 5 个 `resources/*` 与 3 个 `prompts/*`。
- **验证结果**：
  - `npm test`（`node tests/run-all.mjs`）：`31/31` 全绿通过（新增 `T28~T31` 覆盖上述全部能力）。
  - `node .agents/skills/awp/scripts/check.mjs --target .`：0 错误、0 警告。
  - `node .agents/skills/awp/scripts/cli.mjs --version`：`1.1.0`。

## 2026-12-12 自进化与动态边界 MVP 验收（TASK-027 · v1.2.0）

- **日期与环境**：`2026-12-12`，Windows 11，Node.js `v24.22.2`
- **核心升级内容**：
  - 新增自进化引擎 [evolve.mjs](../.agents/skills/awp/scripts/evolve.mjs) 与 [evolution.schema.json](../schemas/evolution.schema.json)，落地 `.awp/evolution/` 信号账本、14 天半衰期双层目录风险热力图、`ack` 防死锁放行与不可变宪章（C1~C4）。
  - 完成 [checkpoint.mjs](../.agents/skills/awp/scripts/checkpoint.mjs)、[verify.mjs](../.agents/skills/awp/scripts/verify.mjs)、[state.mjs](../.agents/skills/awp/scripts/state.mjs)、[hooks.mjs](../.agents/skills/awp/scripts/hooks.mjs)、[context.mjs](../.agents/skills/awp/scripts/context.mjs)、[archive.mjs](../.agents/skills/awp/scripts/archive.mjs)、[check.mjs](../.agents/skills/awp/scripts/check.mjs)、[profile.mjs](../.agents/skills/awp/scripts/profile.mjs) 与 [mcp.mjs](../.agents/skills/awp/scripts/mcp.mjs) 全链路联动，实现跨项目个人习惯双路自动识别与 `profile.json` 双向同步。
  - 新增规范分卷 [AWP-010.md](../specification/AWP-010.md) 并同步全景文档至 `v1.2.0`。
  - 新增无感更新引擎 [update.mjs](../.agents/skills/awp/scripts/update.mjs) 并接入 `cli`/`hooks`/`context`/`mcp` 冷启动后台检测与无损升级（含 6 小时冷却、排他锁与源仓库防自覆盖）。
- **验证结果**：
  - `npm test`（`node tests/run-all.mjs`）：`36/36` 全绿通过（新增 `T32~T36`）。
  - `node .agents/skills/awp/scripts/check.mjs --target .`：0 错误、0 警告。
  - `node .agents/skills/awp/scripts/cli.mjs --version`：`1.2.0`。

## 2026-12-13 瘦宿主、用户级零侵入与核壳解耦验收（TASK-029 · v1.3.0）

- **日期与环境**：`2026-12-13`，Windows 11，Node.js `v24.22.2`
- **核心升级内容**：
  - **远程引导默认瘦宿主化**：升级 [remote-init.sh](../scripts/remote-init.sh) 与 [remote-init.ps1](../scripts/remote-init.ps1)，默认安装全局运行时到 `~/.agents/skills/awp/`、仅向宿主项目初始化纯文本 `.awp/` 与入口、并在用户级（`--scope user`）注册 MCP 与 Hooks（新增 `--zero-footprint` 支持团队仓零 Git 痕迹个人接入、`--vendor` 可选随仓分发）。
  - **硬兼容修复与边界隔离**：修复 [init.mjs](../.agents/skills/awp/scripts/init.mjs) `!pre.ok` 分支内的 `mcpMode` 错位 `ReferenceError`，项目级 MCP 安装默认传 `--relative`；升级 [check.mjs](../.agents/skills/awp/scripts/check.mjs) 跳过构建/依赖产物目录且默认仅校验 AWP 受管 Markdown（`--all-docs` 开启全仓扫描）。
  - **JSONC 保护、用户级注册与 `advisory` 模式**：[_shared.mjs](../.agents/skills/awp/scripts/_shared.mjs) 新增 `readJsonFileSafe`，[mcp.mjs](../.agents/skills/awp/scripts/mcp.mjs) 与 [hooks.mjs](../.agents/skills/awp/scripts/hooks.mjs) 支持 `--scope user`、`auto` 精准探测与 `skipped-jsonc` 零破坏保护；[workspace.schema.json](../schemas/workspace.schema.json) 新增 `guardMode: "enforce" | "advisory"`。
  - **核壳解耦**：[archive.mjs](../.agents/skills/awp/scripts/archive.mjs) 改为动态可选导入 `evolve.mjs`；[context.mjs](../.agents/skills/awp/scripts/context.mjs) 对各扩展模块做异常隔离并支持 `--no-auto-update`。
- **验证结果**：
  - `npm test`（`node tests/run-all.mjs`）：`37/37` 全绿通过（升级 `T27` 相对路径断言并新增 `T37` 全边界兼容与解耦用例）。
  - `npm run awp:check`（`check.mjs --target . --all-docs`）：0 错误、0 警告（666 个链接全部通过）。
  - `install.mjs --force` + `cli.mjs doctor`（`v1.3.0`，33 个 Skill 文件）：本机 `~/.agents/skills/awp`、`~/.codex/skills/awp`、`~/.claude/skills/awp` 全部 `in-sync`。
  - `npm pack --dry-run`：生成 `agent-workspace-protocol-1.3.0.tgz`（61 个发行文件）通过；`remote-init.ps1` 与 `init.ps1` PowerShell 语法解析 0 错误。
