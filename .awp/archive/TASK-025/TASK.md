# 当前任务

- ID：TASK-025
- 状态：已完成
- 目标与范围：全面升级 `README.md` 至 `v1.0.0` 全景文档，复核全仓链接与 `27/27` 自动化验收测试，提交推送至 `origin main`，并发布 `v1.0.0` Git Tag 与 GitHub Release。
- 执行清单：
  - [x] 升级 `README.md` 为 `v1.0.0` 全景文档（保留有效相对链接与 UTF-8 无 BOM）
  - [x] 运行 `check.mjs --target .` 与 `npm test`（27/27）验证无断链且全部通过
  - [x] 提交推送 `main` 并发布 `v1.0.0` Tag 与 GitHub Release
- 验收条件及验证方式：
  1. `node .agents/skills/awp/scripts/check.mjs --target .` 0 错误 0 警告。
  2. `npm test` 27/27 全部通过。
  3. `gh release view v1.0.0` 确认 Release 成功发布且标记为 Latest。
