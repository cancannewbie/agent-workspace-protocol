# 当前任务

- ID：TASK-028
- 状态：已完成
- 目标与范围：新增启动自动检测版本与后台无感自动更新功能（并入 `v1.2.0`）——统一 `RUNTIME_VERSION`，扩展 `workspace.schema.json`（`autoUpdate`），实现 `.agents/skills/awp/scripts/update.mjs`（远程/本地/HTTP 源检测、排他锁、6 小时冷却、源仓库防自覆盖、零阻塞脱离式后台升级、一次性升级提示），接入 `cli`/`hooks`/`context`/`mcp`，同步文档并新增 `T36` 端到端测试（`36/36` 全绿）。仅在本地完成代码、文档与验收，不执行 `git commit`、`git push` 或远端发布。
- 执行清单：
  - [x] Step 2：统一 `RUNTIME_VERSION`，扩展 `workspace.schema.json`、`init.mjs` 与 `check.mjs`
  - [x] Step 3：实现核心无感更新引擎 `.agents/skills/awp/scripts/update.mjs`
  - [x] Step 4：接入 `cli.mjs`、`hooks.mjs`、`context.mjs` 与 `mcp.mjs` 冷启动触发与通知消费
  - [x] Step 5：同步 `AWP-009.md`、`README.md`、`CHANGELOG.md`、`tests/SCENARIOS.md` 与 `docs/ACCEPTANCE.md`
  - [x] Step 6：在 `tests/run-all.mjs` 加隔离保护并新增 `T36` 测试，全量通过 `36/36` 与 `check.mjs`
- 验收条件及验证方式：
  1. `npm test` 输出 `全部 36/36 项 AWP 自动化验收测试通过。`（退出码 `0`）。
  2. `node .agents/skills/awp/scripts/check.mjs --target .` 0 错误 0 警告（退出码 `0`）。
  3. `node .agents/skills/awp/scripts/cli.mjs --version` 输出 `1.2.0`。
  4. `node .agents/skills/awp/scripts/cli.mjs update status` 正常输出当前版本与自动更新状态。
