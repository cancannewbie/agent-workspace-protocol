# 当前任务

- ID：TASK-023
- 状态：已完成
- 目标与范围：实现一条命令全套启动（工作区初始化/升级 + 薄指针投影 + 项目内工具/MCP 落盘 + 自动检测挂载 Hooks）以及未安装 Node.js >= 18 时明确提示安装官方 LTS 版本，同步 `init.mjs`、`init.ps1`、`init.sh`、`remote-init.ps1`、`remote-init.sh`、文档与 `T26` 验收测试。
- 执行清单：
  - [x] 升级 `init.mjs` 支持 `--hooks` / `--auto-hooks` 与 `mcpScript` 报告
  - [x] 升级 `init.ps1` 与 `init.sh`：检测 Node.js >= 18 缺失/过旧时输出官方 LTS 安装指引，并支持 `-AutoHooks` / `-LocalState` / `--auto-hooks` / `--local-state`
  - [x] 升级 `scripts/remote-init.ps1` 与 `scripts/remote-init.sh` 为一条命令全套就绪（默认 `--copy-skill` 与 `--auto-hooks`）
  - [x] 更新 `README.md`、`docs/QUICK_START.md` 与 `CHANGELOG.md`
  - [x] 在 `tests/run-all.mjs` 新增 `T26`，跑通 `npm test`（26/26）、`check.mjs`、`install --force`、`doctor` 并推送到 `origin main`
- 验收条件及验证方式：
  1. `npm test` 全量 `26/26` 通过（含 `T26` 一条命令全套装配与 Node.js LTS 提示验证）。
  2. `node .agents/skills/awp/scripts/check.mjs --target .` 0 错误 0 警告，PowerShell/sh 静态语法检查全过。
  3. `cli.mjs install --force` 与 `doctor` 全部 `in-sync`，改动提交并推送至 `origin main`。
