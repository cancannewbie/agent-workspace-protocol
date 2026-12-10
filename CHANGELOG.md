# Changelog

## [0.1.0] - 2026-12-10

### Added

- **六项核心协议规范**：建立 `AWP-001`（Workspace Specification）、`AWP-002`（Project Direction · 核心）、`AWP-003`（Task Lifecycle）、`AWP-004`（Memory Management）、`AWP-005`（Skill Management）、`AWP-006`（Handoff & Verification · 核心），提供可独立携带单页总纲 [PROTOCOL.md](.agents/skills/awp/references/PROTOCOL.md) 与 [specification/](specification/README.md) 分卷规范。
- **统一 AWP Skill**：[SKILL.md](.agents/skills/awp/SKILL.md) 支持中英双语触发词与 8 条自然语言指令（初始化、接入、开始任务、保存进度、交接任务、继续任务、验收任务、检查项目），附 [WORKFLOWS.md](.agents/skills/awp/references/WORKFLOWS.md)、[INITIALIZE.md](.agents/skills/awp/references/INITIALIZE.md) 与 [最小模板](.agents/skills/awp/templates/minimal/)。
- **零依赖跨平台脚本与统一 CLI**：内置 `init.mjs`、`check.mjs`、`archive.mjs`、`install.mjs` 与 `cli.mjs`（支持 `init` / `check` / `archive` / `install` / `doctor` / `bundle`），含原子临时文件 + `linkSync` 排他落盘与跨平台磁盘大小写严格校验。
- **无 Node.js 降级安装器与离线便携包**：提供 [install.sh](scripts/install.sh)（POSIX `sh`）、[install.ps1](scripts/install.ps1)（PowerShell）与 `cli.mjs bundle` 独立便携包导出。
- **可运行示例与自动化测试套件**：提供 [examples/expense-report](examples/expense-report/README.md) 与零依赖跨平台测试套件 [tests/run-all.mjs](tests/run-all.mjs)（`npm test` 覆盖 `T01`~`T10`），并完成 Antigravity / Codex / DeepSeek Harness 跨客户端实测及 Codex 纯一句话盲测。
