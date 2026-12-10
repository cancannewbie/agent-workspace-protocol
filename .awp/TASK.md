# 当前任务

- ID：TASK-007
- 状态：已完成
- 目标与范围：完成 `https://github.com/cancannewbie/agent-workspace-protocol` 的开源发布前收口：新增 MIT `LICENSE`、完善 `package.json` 元信息、新增 `CHANGELOG.md` 与三平台 GitHub Actions CI、脱敏全仓本机绝对路径、补录 Codex 一句话盲测结果、升级 `README.md`，并在本地整理为干净的 `v0.1.0` 提交与标签。
- 验收条件及验证方式：
  1. 开源元数据与三平台 CI：`LICENSE`（MIT）、`CHANGELOG.md`、`.github/workflows/ci.yml`（覆盖 `ubuntu-latest` / `macos-latest` / `windows-latest` + 无 Node.js 降级测试）及 `package.json` 完整配置齐全；`npm pack --dry-run` 正常纳入 `LICENSE` 与 `CHANGELOG.md`。
  2. 全仓脱敏与盲测收口：全仓检索除测试检测正则外 0 处本机用户名或盘符绝对路径残留；`docs/ACCEPTANCE.md` 补录 Codex（`codex-cli 0.174.0`）纯一句话盲测结果；`README.md` 完整呈现六项规范、8 条指令、多平台安装及导航。
  3. 测试与本地 Git 收口：`npm test` 10/10 全绿、`cli.mjs doctor` 全 `in-sync`、`git status` 干净且本地 `main` 分支具备规范化换行的 `v0.1.0` 提交与标签。
