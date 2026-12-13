# 实施计划

1. 形成 v0.1 规范、模板、Skill 和示例，以结构、链接和可运行结果验收。
2. 在独立测试项目完成跨客户端轮转，以逐次交接和可核验结果验收。见 [Antigravity 接手任务](../docs/ANTIGRAVITY.md)。
3. 升级统一 Skill 覆盖 8 条自然语言指令并内置零依赖脚本，打通全局技能安装。
4. 补齐跨平台任意机器迁移能力（环境变量适配、无 Node.js 降级脚本、离线便携包、统一 CLI 与磁盘大小写严格校验）并完成模拟新机器实测。
5. 对齐六项核心规范体系（`AWP-001`~`AWP-006`），重构协议总纲并补全 `specification/` 分卷文档。
6. 建立跨平台一键自动化验收套件（`npm test`）、完成并发排他加固、准备多客户端一句话盲测现场并初始化 `v0.1.0` 本地 Git 仓库。
7. 完成 MIT 开源许可、三平台 GitHub Actions CI、`CHANGELOG.md`、`README.md` 升级与全仓路径脱敏，达成 GitHub 公开推送就绪。
8. 实现用 AWP 管理用户自定义技能的全生命周期能力（`awp skill new / list / check / install / uninstall / add / doctor / bundle`）。
9. 新增 GitHub 远程一键直装脚本（`remote-install.sh`、`remote-install.ps1`），重构 `README.md` 与 `docs/QUICK_START.md` 为 GitHub 直接安装优先并发布 `v0.2.0`。
10. 支持用户级本地技能源注册（`~/.awp/config.json`）、多形态目录发现、`awp skill load / search / wrap / sync` 与全边界验证（发布 `v0.3.0`）。
11. 补齐小收口（`--merge-agents`、`--with-claude-md`、CI 升级到 `checkout@v7`/`setup-node@v7` 消除弃用告警），重构 `README.md` 突出三大关键能力与应用场景，并发布 `v0.3.1`。
12. 实现无感自动托管模式（`autopilot` 默认开启与开关控制、三档克制落盘规则、`CLAUDE.md` 薄指针自适应、`awp context` 最小冷启动上下文命令与 `T13` 验证），发布 `v0.4.0`。
13. 新增不依赖 Node.js 的跨平台一键初始化脚本（`init.sh` / `init.ps1` / `remote-init.sh` / `remote-init.ps1`），优化 `README.md` 顶部普适一键入口并纳入 CI 验证，发布 `v0.4.1`。
14. **AWP 下一代演进路线（`v0.5.0` → `v1.0.0`）**：
    - Phase 1（`v0.5.0`，已完成）：多客户端薄指针自动投影（`--adapters` / `awp adapt`）、`.zip` 技能直装项目内、隐形 Git 时间胶囊（`awp checkpoint`）与安全闸门；
    - Phase 2（`v0.6.0`，已完成）：抗强杀事件内核（`state.json` + `journal.jsonl`）、死胡同账本（`dead-ends.jsonl`）、零信任证据签发与异构模型熔断升维；
    - Phase 3（`v0.7.0`，已完成）：代码锚定记忆自动代谢、个人大脑（`~/.awp/`）、跨仓联邦与团队/个人状态分层；
    - Phase 4（`v1.0.0`，已完成）：单文件零依赖 MCP Server 与客户端生命周期 Hooks 自动接管，定版 `AWP-007`~`AWP-009` 并发布 `v1.0.0`。
15. **AWP v1.1.0（已完成）**：闭环漏洞加固（双源防覆盖、步骤级白名单基线、`task complete` 伪完成拦截、归档日志轮转）、Hooks 四阶段全量接管与跨机相对路径、Claude 级记忆分类/预算/整理与 Prompt Cache 分层、MCP 进程内直调及 `resources`/`prompts` 扩展，通过 `T28~T31` 验收（`31/31`）。
16. **AWP v1.2.0（已完成 · 阶段 1 自进化 MVP）**：定版 `AWP-010`，实现 `.awp/evolution/` 快慢双回路学习、双层目录风险热力图与 14 天衰减、`L1/L2` 动态拦截与 `ack` 防死锁、不可变宪章校验、提案审批/回滚及跨项目个人习惯双路自动识别，通过 `T32~T35` 验收（`35/35`）；同步完成启动无感后台自动更新与 `T36` 验收（`36/36`）。
17. **AWP v1.3.0（当前版本 · 瘦宿主与 100% 无痛兼容加固）**：落地「瘦宿主 · 胖全局 · 用户级零侵入 MCP/Hooks · 核壳解耦」架构，修复 `init.mjs` 只读拒绝崩溃、支持 `--zero-footprint` 零 Git 痕迹接入、隔离 `check.mjs` 受管边界（默认不审判宿主业务文档）、默认相对路径与用户级 `--scope user`、JSONC 零破坏保护、`guardMode: "advisory"` 与动态插件解耦，通过 `T37` 验收（`37/37`）。
18. **下一代演进路线（`v1.4+`）**：记忆效用打分与预算淘汰（阶段 2）、重复流程自动封装 Skill 与 Git Worktree 多任务并发隔离。
