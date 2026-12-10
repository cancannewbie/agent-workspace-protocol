# 当前任务

- ID：AWP-004
- 状态：已完成
- 目标与范围：消除本机/单平台耦合，使 AWP 协议与统一 Skill 可无缝迁移至任意 Windows / macOS / Linux 机器（支持有/无 Node.js、Git 仓库直装、离线便携包导出迁移与随项目 `--copy-skill` 自包含迁移），并在 `check.mjs` 补齐磁盘文件名大小写严格校验。
- 验收条件及验证方式：
  1. 跨平台安装器与环境变量适配：`install.mjs` 支持 `--home`、`--clients`、`--targets`、`--list`、`--uninstall`、`--force`、`--dry-run`，自动识别 `CODEX_HOME`、`CLAUDE_CONFIG_DIR`、`AWP_SKILL_TARGETS` 及主流客户端目录（含父目录存在但 `skills/` 尚未创建的场景）。
  2. 无 Node.js 机器降级与统一 CLI / 离线便携包：提供 `scripts/install.sh`（macOS/Linux）、`scripts/install.ps1`（Windows）、根目录 `package.json`（含 `bin: { "awp": ... }`，零外部依赖）以及 `.agents/skills/awp/scripts/cli.mjs`（支持 `init`/`check`/`archive`/`install`/`doctor`/`bundle`）。
  3. 跨平台大小写严格校验：`check.mjs` 检查所有受管核心文件/目录及相对链接目标在磁盘上的实际大小写（避免 Windows/macOS 下隐藏的大小写错误迁移至 Linux 后失效）。
  4. 脱离本仓库的模拟新机器迁移实测：在模拟空白 `$HOME`、多客户端 `$HOME`、自定义环境变量及离线便携包目录中全套实测通过；便携包与核心文档零本机路径硬编码。
