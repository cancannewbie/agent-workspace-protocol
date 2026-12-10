# 当前任务

- ID：TASK-009
- 状态：已完成
- 目标与范围：新增零 Git / 零 Node.js 依赖的 GitHub 远程一键安装脚本（`scripts/remote-install.sh` 与 `scripts/remote-install.ps1`），将 `README.md` 与 `docs/QUICK_START.md` 重构为直接从 GitHub 安装优先，升级版本并发布 `v0.2.0` 到 GitHub，再从 GitHub 端到端实测远程安装可用。
- 验收条件及验证方式：
  1. GitHub 远程一键脚本：`scripts/remote-install.sh` 通过 `bash -n` 校验且纯 LF；`scripts/remote-install.ps1` 兼容 `irm ... | iex` 及环境变量配置（`AWP_REPO`/`AWP_REF`/`AWP_HOME`/`AWP_CLIENTS`/`AWP_TARGETS`/`AWP_NO_NODE`）。
  2. 文档与版本更新：`README.md` 与 `docs/QUICK_START.md` 优先展示 GitHub 直装（`npm install -g github:...`、`npx`、`curl | sh`、`irm | iex`），再给出 `git clone` 与离线便携包方案；`package.json`、`cli.mjs` 与 `CHANGELOG.md` 升级至 `0.2.0`（`protocolVersion` 仍保持 `0.1.0`）。
  3. 测试与端到端发布实测：`npm test` 11/11 全绿、`cli.mjs doctor` 全 `in-sync`、`npm pack --dry-run` 正常、`v0.2.0` 成功推送与发布，并真实执行 `irm https://raw.githubusercontent.com/cancannewbie/agent-workspace-protocol/main/scripts/remote-install.ps1 | iex` 安装到隔离临时目录验收通过。
