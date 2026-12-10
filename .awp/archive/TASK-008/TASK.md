# 当前任务

- ID：TASK-008
- 状态：已完成
- 目标与范围：将 AWP 的技能管理能力扩展为管理用户自己创建的任意自定义技能（对齐 `AWP-005`）：在 `.agents/skills/awp/scripts/skill.mjs` 与 `cli.mjs` 提供零依赖、跨平台的 `awp skill` 子命令（`new` / `list` / `check` / `install` / `uninstall` / `add` / `doctor` / `bundle`），升级 `SKILL.md` 与文档路由，并扩充自动化测试 `T11`。
- 验收条件及验证方式：
  1. 通用技能全生命周期子命令：`skill.mjs` 与 `awp skill` 支持 `new`、`list`、`check`、`install`、`uninstall`、`add`、`doctor`、`bundle`（生成零 Node.js 依赖的 `install.sh` / `install.ps1` 多技能离线便携包），全程无外部依赖且兼容 Windows / macOS / Linux。
  2. 文档与路由升级：`SKILL.md` 不超过 100 行且包含自定义技能管理路由表；`WORKFLOWS.md`、`specification/AWP-005.md`、`docs/QUICK_START.md` 与 `README.md` 同步更新且 0 断链。
  3. 自动化与实测验收：`npm test`（含新增 `T11`）11/11 全绿、`cli.mjs doctor` 全 `in-sync`、`cli.mjs skill list` 成功盘点本机已有技能、`npm pack --dry-run` 通过且全仓脱敏 0 泄漏。
