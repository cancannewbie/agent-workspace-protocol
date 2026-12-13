# 任务交接

- 任务 ID：TASK-029
- 实际进度与相关文件：已完成「瘦宿主 · 胖全局 · 用户级零侵入 MCP/Hooks · 核壳解耦」架构改造与兼容性加固（`AWP v1.3.0`）：更新 [workspace.schema.json](../schemas/workspace.schema.json)（`guardMode`）、[_shared.mjs](../.agents/skills/awp/scripts/_shared.mjs)（`readJsonFileSafe`、`zeroFootprint`）、[init.mjs](../.agents/skills/awp/scripts/init.mjs)（修复 `!pre.ok` 崩溃、支持 `--zero-footprint` / `--mcp-scope`）、[check.mjs](../.agents/skills/awp/scripts/check.mjs)（受管边界隔离与 `--all-docs`）、[mcp.mjs](../.agents/skills/awp/scripts/mcp.mjs) / [hooks.mjs](../.agents/skills/awp/scripts/hooks.mjs)（`--scope user`、相对路径默认、精准探测、JSONC 零破坏、`guardMode: "advisory"`）、[archive.mjs](../.agents/skills/awp/scripts/archive.mjs) / [context.mjs](../.agents/skills/awp/scripts/context.mjs) 核壳解耦、[remote-init.sh](../scripts/remote-init.sh) / [remote-init.ps1](../scripts/remote-init.ps1) 瘦宿主默认，以及配套文档与 `T27` / `T37` 测试。
- 验证及结果：详见 [本地验收结果](../docs/ACCEPTANCE.md)。`npm test`（`37/37` PASS，退出码 `0`）、`npm run awp:check`（0 错误 0 警告）、`install.mjs --force` + `cli.mjs doctor`（`v1.3.0`，33 个文件全部 `in-sync`）、`npm pack --dry-run`（61 个发行文件）通过，PowerShell 语法解析 0 错误；未执行 `git commit`/`git push`，`.openidea/` 未触碰。
- 未完成项及阻塞：无。
- 下一步：按需检查工作区改动后执行提交或发布，或开启下一任务前先归档 `TASK-029`。
