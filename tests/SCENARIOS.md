# 可复现验收用例

所有接入用例均使用隔离临时目录。执行 `npm test`（或 `node tests/run-all.mjs`）可一键运行全部跨平台自动化验收。

| 用例 | 复现 | 预期 |
| --- | --- | --- |
| T01 全新初始化 | 从空目录执行 `init.mjs --copy-skill` 与 `check.mjs` | 入口、核心文件、技能目录齐全，元数据与链接 0 错误 0 警告 |
| T02 存量无损与零写入 | 预置 `AGENTS.md` 及业务文件，记录哈希后初始化与重跑 | 原哈希与 mtime 不变，报告入口差异，重跑 `created=0` |
| T03 未知版本与损坏 JSON | 在副本将版本改为 `0.2.0` 或损坏 JSON 后执行 `init.mjs` | 以退出码 `2` 进入只读拒绝，保持内容和 mtime 不变 |
| T04 路径冲突 | 在已知版本副本用普通文件占用 `.awp/memory` 后请求初始化 | 保留占位文件并报告冲突，同级核心缺项正常补齐 |
| T05 交接 ID 偏差 | 令 `TASK.md` 与 `HANDOFF.md` 任务 ID 不一致，运行 `check.mjs` 与 `archive.mjs` | 均以退出码 `1` 报错并拒绝归档 |
| T06 并发排他竞争 | 3 个 `init.mjs` 进程同时初始化同一目录 | 全部退出码 `0`，无残留 `.tmp` 或半写入损坏，`check.mjs` 通过 |
| T07 跨平台大小写校验 | 将 `.awp/TASK.md` 改为 `task.md`、`AGENTS.md` 改为 `agents.md` | `check.mjs` 以退出码 `1` 准确检出大小写/缺失错误 |
| T08 归档重算与 CRLF | 对含 CRLF 与相对链接的已完成任务运行 `archive.mjs --reset` | 归档成功且重算相对链接，`check.mjs` 0 错误且核心重置为 `无` |
| T09 跨机器迁移与便携包 | 模拟空白 `$HOME`、环境变量覆盖、导出离线便携包并脱离仓库运行 | 便携包 0 本机硬编码，无前置仓库直接 `init`/`check` 通过 |
| T10 主项目与示例体检 | 对仓库根与 [报销示例](../examples/expense-report/README.md) 运行 `check.mjs` 与示例脚本 | 0 错误 0 警告，示例输出 `42.75` 且退出码 `0` |
| T11 自定义技能管理 | 通过 `awp skill` 执行 `new`/`check`/`install`/`doctor`/`add`/`bundle`/`uninstall` | 校验通过、同步准确、无 Node.js 便携包实装成功且同级技能隔离 |
| T12 本地技能目录绑定与加载 | 绑定单技能/多层分类/同名/裸目录源，测试 `load`/`wrap`/`search`/`sync`/`prune` | 多层发现准确，裸目录退出码 `2` 并无损包装，同名消歧与增量同步通过 |
| T13 多客户端跨跳轮转 | 按 [接手任务](../docs/ANTIGRAVITY.md)走完四段并在新项目执行一句话盲测 | 从本地文件恢复，逐跳有实测证据 |
| T14 ~ T27（v0.5~v1.0） | 升级、薄指针、`.zip` 直装、隐形快照、事件内核、死胡同、零信任证据、熔断、记忆代谢、联邦、MCP 与 Hooks | 全套确定性端到端实测通过 |
| T28 内核闭环加固 | 双源漂移防覆盖、步骤级基线白名单、`task complete` 拦截与 `archive --reset` 日志轮转 | 不覆盖手改、不误报跨步骤文件、阻断 `stale` 伪完成、保留全局死胡同 |
| T29 记忆预算与整理 | `smart` 符号锚点防误报、`append`/`patch`、`recall --budget`、`INDEX.md` 200 行上限与 `consolidate` | 无关修改不误报、增量不丢正文、严格预算截断、自动整理补索引 |
| T30 四阶段 Hooks 升级 | 跨机相对路径、`SessionStart` 注入、`Stop` 树未变去重、`PreCompact` 与 `PreToolUse` 拦截 | 相对路径可迁移、注入真实死胡同、跳过重复快照、越界/高危返回退出码 `2` |
| T31 MCP v1.1.0 协议扩展 | `resources/list`/`read`、`prompts/list`/`get` 与进程内直调 `awp_memory_manage` 新动作 | 能力声明完整、资源与模板可用、工具零错误返回且退出码 `0` |
| T32 动态风险热力图与边界 | 模拟回滚/死胡同/失败积累至 `L1/L2`、`PreToolUse` 拦截、`ack` 放行与 14 天时间衰减 | `L1` 警示+快照、`L2` 退出码 `2` 拦截、`ack` 防死锁、14 天后衰减回落 |
| T33 不可变宪章与提案可逆 | 校验 C1~C4 越权提案被拒、`reflect` 生成提案、`approve` 落盘、`rollback` 撤回、`reject` 抑制 | 越权提案全部拦截、批准同步落盘、回滚可逆、拒绝后不再重复提议 |
| T34 跨项目习惯双路自动识别 | 跨 2 项目复现与全局意图语义自动标记 `global-profile`，无参 `approve` 与 `rollback` | 无需额外参数自动同步 `~/.awp/profile.json`，回滚时精准撤回 |
| T35 MCP 自进化与归档联动 | stdio 调用 `awp_evolve` 与读取 `awp://evolution`、`archive` 静默输出待审提案数 | `awp_evolve` 全链路通过、`awp://evolution` 可读、归档退出码 `0` |
| T36 冷启动自动检测与无感更新 | 本地 HTTP 模拟 `v9.9.9` 发行源，实测 `update check/apply`、`SessionStart` 后台升级与防自覆盖 | 项目与全局副本无损升至 `9.9.9`、业务数据零丢失、一次提示且源仓库跳过 |
| T37 瘦宿主零侵入兼容与核壳解耦 | 验证受管边界隔离（`--all-docs`）、`!pre.ok` 不崩溃、JSONC `skipped-jsonc` 零破坏、用户级 `--scope user` MCP/Hooks、干净项目不乱建 `.codex/`/`mcp.json`、`guardMode: "advisory"`、`--zero-footprint` 与无 `evolve.mjs` 独立归档 | 宿主零代码/路径污染、JSONC 原字节保留、核壳解耦可独立运行 |
