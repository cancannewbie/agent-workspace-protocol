# 当前任务

- ID：TASK-024
- 状态：已完成
- 目标与范围：实现项目级 MCP 配置无损自动安装（`awp mcp install|status|uninstall`）并接入一条命令全套启动（`init.mjs --auto-mcp`、`init.ps1`/`init.sh`、`scripts/remote-init.ps1`/`remote-init.sh` 默认开启），确保执行一次一条命令后关机重启重新进入项目开对话即可自动拉起 `awp-mcp`。
- 执行清单：
  - [x] 扩展 `mcp.mjs` 支持 `install`、`status`、`uninstall`（`.codex/config.toml`、`.mcp.json`、`.cursor/mcp.json`）
  - [x] 接入 `init.mjs`、`init.ps1`、`init.sh` 与 `scripts/remote-init.ps1`、`scripts/remote-init.sh`（默认 `--auto-mcp`）
  - [x] 同步更新 `README.md`、`docs/QUICK_START.md`、`SKILL.md`、`WORKFLOWS.md` 与 `CHANGELOG.md`
  - [x] 在 `tests/run-all.mjs` 新增 `T27`，跑通 `npm test`（27/27）、PowerShell 语法检查、`check.mjs`、`install --force`、`doctor` 并推送到 `origin main`
- 验收条件及验证方式：
  1. `npm test` 全量 `27/27` 通过（含 `T27` 无损安装、模拟重启拉起 `awp-mcp`、二次重跑零写入与精准卸载）。
  2. `node .agents/skills/awp/scripts/check.mjs --target .` 0 错误 0 警告，PowerShell 静态语法解析通过。
  3. `cli.mjs install --force` 与 `doctor` 全部 `in-sync`，改动提交并推送至 `origin main`。
