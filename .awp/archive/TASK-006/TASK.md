# 当前任务

- ID：TASK-006
- 状态：已完成
- 目标与范围：加固并发原子排他落盘，建立零依赖跨平台自动化验收套件（`tests/run-all.mjs`、`npm test`），准备多客户端纯一句话盲测现场，完成 `npm pack` 校验与 `v0.1.0` 本地 Git 仓库初始化。
- 验收条件及验证方式：
  1. 并发原子排他加固：`_shared.mjs` 的 `writeFileExclusive` 优先采用同目录临时文件 + `fs.linkSync` 原子落盘（失败回退 `open('wx')`），并发 3 进程初始化同一目录无半写入错误且 `check.mjs` 通过；全局副本通过 `cli.mjs doctor` 全部 `in-sync`。
  2. 一键自动化验收：`npm test`（`node tests/run-all.mjs`）10 项验收（T01~T10）全绿通过，退出码 `0`。
  3. 盲测现场与发布收口：独立盲测目录 `awp-blind-test` 通过 `check.mjs`（0 错误 0 警告）；`npm pack --dry-run` 通过；本地 Git 初始化为 `main` 分支并完成 `v0.1.0` 提交与标签（工作区干净）。
