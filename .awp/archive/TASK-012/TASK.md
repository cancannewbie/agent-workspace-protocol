# 当前任务

- ID：TASK-012
- 状态：已完成
- 目标与范围：实现 AWP 无感自动托管模式（Autopilot）：保持 `protocolVersion: "0.1.0"` 向后兼容，新增 `autopilot` 默认开启开关与 `awp autopilot` 控制、三档克制落盘规则、SSOT `AGENTS.md` + `CLAUDE.md` 薄指针自适应多客户端、`awp context` 最小冷启动上下文恢复（禁止展开全量记忆正文），同步升级文档至 `v0.4.0`、补充 `T13` 自动化验收测试并发布至 GitHub。
- 验收条件及验证方式：
  1. Schema 与脚本能力：`schemas/workspace.schema.json`、`init.mjs`、`check.mjs`、`cli.mjs` 与新增 `context.mjs` 完整支持 `autopilot` 开关、薄指针自适应及最小冷启动上下文（不展开 `.awp/memory/*.md` 正文）。
  2. 文档与模板一致性：根目录 `AGENTS.md` / `CLAUDE.md`、模板、协议规范（`PROTOCOL.md` / `specification/`）、`SKILL.md`、`README.md`、`docs/QUICK_START.md` 与 `CHANGELOG.md` 同步升级至 `0.4.0`。
  3. 自动化与发布验证：`npm test`（`T01`~`T13`）全绿、`check.mjs --target .` 0 错误 0 警告、`cli.mjs doctor`（`v0.4.0`）全 `in-sync`、全仓脱敏 0 泄漏、`v0.4.0` 发布至 GitHub 且 CI 全绿。
