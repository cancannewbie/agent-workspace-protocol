# 当前任务

- ID：TASK-015
- 状态：已完成
- 目标与范围：在初始化流程（`init.mjs`、`init.ps1`、`init.sh`）中增加已有工作区记录识别与版本升级模式（`upgrade`），保留全部历史记录（`workspace.json`、`PROJECT.md`、`PLAN.md`、`TASK.md`、`HANDOFF.md`、`.awp/memory/*`、`.awp/archive/*`），仅按需补齐缺失项、原地升级 `AGENTS.md` 中的 Autopilot 规则区块并增量更新 `.agents/skills/awp/`。
- 验收条件及验证方式：
  1. `init.mjs`、`init.ps1` 与 `init.sh` 在检测到合法 `.awp/workspace.json` 时自动进入 `upgrade` 模式，绝不清理或覆盖业务记录，重跑已为最新版时保持零写入幂等。
  2. `npm test` 全部通过（含新增 `T14 已有记录自动版本升级（不清理历史记录）` 与 Windows 下 `init.ps1 -NoNode` 实测）。
  3. `node .agents/skills/awp/scripts/check.mjs --target .` 0 错误 0 警告，`node .agents/skills/awp/scripts/cli.mjs install --force` 与 `doctor` 全部 `in-sync`。
