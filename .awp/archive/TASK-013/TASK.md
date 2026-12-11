# 当前任务

- ID：TASK-013
- 状态：已完成
- 目标与范围：新增不依赖 Node.js、不依赖 Git 的跨平台普适一键初始化脚本（`.agents/skills/awp/scripts/init.sh`、`init.ps1` 与 `scripts/remote-init.sh`、`remote-init.ps1`），更新 `README.md` 顶部一键入口与 `docs/QUICK_START.md`，在三平台 CI 纳入纯 Shell / 纯 PowerShell 无 Node 降级初始化实测，并发布 `v0.4.1`。
- 验收条件及验证方式：
  1. 零 Node.js 初始化：`init.ps1 -NoNode` 与 `init.sh --no-node` 均可排他无损生成符合协议的工作区（UTF-8 无 BOM、默认 `autopilot: true`、3 行 `CLAUDE.md` 薄指针），且产物通过 `check.mjs`（0 错误 0 警告）、二次重跑不覆盖既有文件。
  2. 远程一键入口与文档：`scripts/remote-init.sh` 与 `scripts/remote-init.ps1` 语法正确，支持 `curl | sh` 与 `irm | iex` 直接在当前目录一键初始化；`README.md` 与 `docs/QUICK_START.md` 优先突出零依赖入口。
  3. 自动化与发布验证：`npm test`（13/13）全绿、`check.mjs --target .` 0 错误 0 警告、`cli.mjs doctor`（`v0.4.1`）全 `in-sync`、`v0.4.1` 推送至 GitHub 且三平台 CI（含无 Node 初始化实测）全绿。
