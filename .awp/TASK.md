# 当前任务

- ID：TASK-026
- 状态：已完成
- 目标与范围：推进 AWP 至 `v1.1.0`——完成闭环加固（双源防覆盖、步骤级白名单基线、`task complete` 伪完成拦截、归档日志轮转）、Hooks 升级（跨机相对路径、智能去重、`PreCompact`/`PreToolUse`、真实上下文注入）、Claude 级记忆与上下文预算引擎、单文件 MCP 进程内直调及 `resources`/`prompts` 扩展，同步更新规范/文档并新增 `T28~T31` 验收测试（`31/31` 全绿）。仅在本地完成代码、文档与验收，不执行 `git push` 或远端发布。
- 执行清单：
  - [x] Step 2：加固状态内核（`state.mjs`、`verify.mjs`、`archive.mjs`、`schemas/state.schema.json`）
  - [x] Step 3：升级生命周期 Hooks（`hooks.mjs`、`init.mjs` 兼容核验）
  - [x] Step 4：升级记忆引擎与冷启动预算分层（`memory.mjs`、`context.mjs`、`check.mjs`）
  - [x] Step 5：升级 MCP Server 进程内直调及 `resources` / `prompts`（`mcp.mjs`）
  - [x] Step 6：对齐 `v1.1.0` 版本号、规范分卷与全景文档
  - [x] Step 7：新增 `T28~T31` 端到端测试并运行 `npm test`（`31/31`）与 `check.mjs`（0 错误 0 警告）
- 验收条件及验证方式：
  1. `npm test` 输出 `全部 31/31 项 AWP 自动化验收测试通过。`（退出码 `0`）。
  2. `node .agents/skills/awp/scripts/check.mjs --target .` 0 错误 0 警告（退出码 `0`）。
  3. `node .agents/skills/awp/scripts/cli.mjs --version` 输出 `1.1.0`。
  4. `node .agents/skills/awp/scripts/context.mjs --target . --cache-friendly` 正常输出分层上下文。
