# 当前任务

- ID：TASK-011
- 状态：已完成
- 目标与范围：补齐 `awp init --merge-agents`、`--with-claude-md`、CI Action 升级消除 Node 20 弃用提示，并深度重构 `README.md` 突出三大关键能力与真实应用场景、补充主流客户端兼容矩阵，最后发布 `v0.3.1` 至 GitHub。
- 验收条件及验证方式：
  1. `init.mjs` 扩展：`--merge-agents` 对缺失入口的存量 `AGENTS.md` 幂等追加提示并保留原内容，二次运行零写入；`--with-claude-md` 排他生成极简 `CLAUDE.md`。
  2. 文档与 CI 升级：`README.md` 突出三大关键能力与应用场景并附客户端兼容矩阵；`docs/QUICK_START.md`、`SKILL.md` 与 `CHANGELOG.md` 同步更新；`.github/workflows/ci.yml` 升级 `actions/checkout@v7` 与 `actions/setup-node@v7`（Node 22/24）。
  3. 测试与发布：`npm test`（含 `T02` 新增断言）全绿、`cli.mjs doctor`（`v0.3.1`）全 `in-sync`、全仓脱敏 0 泄漏、`v0.3.1` 成功发布且 GitHub Actions CI 全绿零弃用警告。
