# 当前任务

- ID：TASK-029
- 状态：已完成
- 目标与范围：落地「瘦宿主 · 胖全局 · 用户级零侵入 MCP/Hooks · 核壳解耦」架构（`v1.3.0`）：扩展 `workspace.schema.json` `guardMode` 与 `_shared.mjs` 安全底座（JSONC 防破坏读取 + `--zero-footprint`）；修复 `init.mjs` 只读拒绝 `ReferenceError` 并接入 `--zero-footprint` 与 `--mcp-scope`；隔离 `check.mjs` 默认仅扫描受管边界（`--all-docs` 全仓）；升级 `mcp.mjs` / `hooks.mjs`（默认相对路径、精准探测、JSONC 安全跳过、`--scope user` 与 `guardMode: "advisory"`）；解耦 `archive.mjs` 与 `context.mjs`；升级远程引导脚本为瘦宿主默认；补齐 `T27` 相对路径断言与 `T37` 验收并完成本地全量验证（不执行 `git commit` / `git push`，不触碰 `.openidea/`）。
- 执行清单：
  - [x] Step 1：归档 `TASK-028` 并开启 `TASK-029`
  - [x] Step 2：扩展 `workspace.schema.json`、`package.json` 与 `_shared.mjs`（`RUNTIME_VERSION = "1.3.0"`、`readJsonFileSafe`、`zeroFootprint`）
  - [x] Step 3：修复 `init.mjs` 崩溃 Bug、接入 `--zero-footprint` 与隔离 `check.mjs` 受管边界
  - [x] Step 4：升级 `mcp.mjs` 与 `hooks.mjs`（`--scope user`、默认相对路径、精准探测、JSONC 保护、`guardMode`）
  - [x] Step 5：解耦 `archive.mjs`（动态导入 `evolve.mjs`）与 `context.mjs`（纯只读异常隔离 + `--no-auto-update`）
  - [x] Step 6：升级 `remote-init.sh`/`remote-init.ps1` 为瘦宿主胖全局默认，同步 `README.md`、`QUICK_START.md`、`CHANGELOG.md`、`SCENARIOS.md`
  - [x] Step 7：更新 `T27`、新增 `T37` 并完成全量 `npm test`（`37/37`）、`npm run awp:check`、`cli.mjs doctor`、`npm pack --dry-run` 与 `ACCEPTANCE.md`
- 验收条件及验证方式：
  1. `npm test` 输出 `全部 37/37 项 AWP 自动化验收测试通过。`（退出码 `0`）。
  2. `npm run awp:check`（`check.mjs --target . --all-docs`）0 错误 0 警告（退出码 `0`）。
  3. `node .agents/skills/awp/scripts/cli.mjs --version` 输出 `1.3.0`，且 `install.mjs --force` + `cli.mjs doctor` 全部已安装客户端 `in-sync`。
  4. `npm pack --dry-run` 正常，未执行 `git commit` / `git push` 且未修改 `.openidea/`。
