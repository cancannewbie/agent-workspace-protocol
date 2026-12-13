# 当前任务

- ID：TASK-027
- 状态：已完成
- 目标与范围：推进 AWP 至 `v1.2.0`（阶段 1：`AWP-010` 自进化与动态边界意识 MVP）——实现 `.awp/evolution/` 信号账本、双层目录风险热力图与 14 天自然衰减、`L1/L2` 动态拦截与 `ack` 防死锁、不可变宪章校验、提案审批落盘与可逆回滚、跨项目个人习惯双路自动识别，完成全链路埋点与 MCP/Hooks/Context/Archive 联动，并新增 `T32~T35` 端到端测试（`35/35` 全绿）。仅在本地完成代码、文档与验收，不执行 `git commit`、`git push` 或远端发布。
- 执行清单：
  - [x] Step 2：扩展 `profile.mjs`、`_shared.mjs` 并新建 `schemas/evolution.schema.json`
  - [x] Step 3：实现核心自进化引擎 `.agents/skills/awp/scripts/evolve.mjs`
  - [x] Step 4：完成全链路自动埋点及 `cli`/`checkpoint`/`verify`/`state`/`hooks`/`context`/`archive`/`check`/`mcp` 联动
  - [x] Step 5：对齐 `v1.2.0` 版本号、`specification/AWP-010.md` 与全景文档
  - [x] Step 6：新增 `T32~T35` 端到端测试并运行 `npm test`（`35/35`）与 `check.mjs`（0 错误 0 警告）
- 验收条件及验证方式：
  1. `npm test` 输出 `全部 35/35 项 AWP 自动化验收测试通过。`（退出码 `0`）。
  2. `node .agents/skills/awp/scripts/check.mjs --target .` 0 错误 0 警告（退出码 `0`）。
  3. `node .agents/skills/awp/scripts/cli.mjs --version` 输出 `1.2.0`。
  4. `node .agents/skills/awp/scripts/cli.mjs evolve status --target .` 正常输出零异常。
