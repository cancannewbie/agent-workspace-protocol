#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  RUNTIME_VERSION,
  collectSkillManifest,
  compareManifests,
  copySkillPackageItems,
  lstatSafe,
  parseArgs,
  readFileBufferChecked,
  writeUtf8NoBom,
} from "./_shared.mjs";
import { SKILL_ROOT, detectClientTargets } from "./install.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_VERSION = RUNTIME_VERSION;

function printHelp() {
  console.log(`AWP CLI v${CLI_VERSION} (零依赖跨平台入口)

用法:
  awp <command> [options]

命令:
  init       无损初始化或升级工作区 (转发 init.mjs，支持 --local-state)
  adapt      一键投影多客户端薄指针 (CLAUDE.md / .cursor/rules/awp.mdc / copilot-instructions.md)
  mcp        启动单文件零依赖 MCP Server 或生成配置 ([serve | config])
  hooks      安装或运行客户端生命周期 Hooks (install | status | uninstall | run)
  task       抗强杀事件内核 (start | plan | step | complete | sync | status | render)
  deadend    负向记忆 / 已否决路径账本 (add | list)
  verify     零信任真实命令证据签发与熔断解卡 (run | lock | resolve)
  memory     代码锚定记忆自动代谢与精准召回 (save | append | patch | audit | confirm | retire | recall | consolidate)
  evolve     协议自进化与动态边界引擎 (signal | reflect | status | list | approve | reject | rollback | ack)
  profile    用户级个人大脑偏好与全局红线 (~/.awp/profile.json)
  radar      本机跨项目活跃任务雷达 (~/.awp/registry.json)
  checkpoint 隐形 Git 时间胶囊 (create | list | restore | prune)
  context    输出最小冷启动上下文（含熔断、死胡同、过期证据/记忆与可选 --with-links）
  autopilot  查看或切换无感自动托管开关 (status | on | off)
  check      校验工作区结构、Schema、ID 一致性、大小写与相对链接 (转发 check.mjs)
  archive    归档当前已完成任务并重算相对链接 (转发 archive.mjs)
  install    同步全局 AWP Skill 到各客户端目录 (转发 install.mjs)
  skill      管理本地技能目录与加载技能 (source/load/search/wrap/sync/new/list/check/install/add/doctor/bundle)
  update     启动无感检测与自动更新 (status | check | apply | on | off)
  doctor     检查跨平台运行环境与全局 AWP Skill 副本一致性
  bundle     导出脱离源仓库的独立离线便携包目录
  --help     显示此帮助信息
  --version  显示版本号`);
}

function forwardScript(scriptName, args) {
  const scriptPath = path.join(__dirname, scriptName);
  const res = spawnSync(process.execPath, [scriptPath, ...args], { stdio: "inherit" });
  if (res.error) {
    console.error(`ERROR: 执行 ${scriptName} 失败: ${res.error.message}`);
    process.exit(1);
  }
  process.exit(res.status ?? 0);
}

function runDoctor(args) {
  const { opts } = parseArgs(args, new Set(["home"]));
  const homeDir = path.resolve(opts.home || os.homedir());
  const sourceManifest = collectSkillManifest(SKILL_ROOT);
  const detected = detectClientTargets({ homeDir, env: process.env, clientsArg: "all" });

  const clients = detected.map((c) => {
    const dest = path.join(c.skillsDir, "awp");
    const stat = lstatSafe(dest);
    if (!stat) {
      return {
        client: c.name,
        label: c.label,
        skillsDir: c.skillsDir,
        dest,
        status: "not-installed",
        diffs: [],
      };
    }
    const destManifest = collectSkillManifest(dest);
    const cmp = compareManifests(sourceManifest, destManifest);
    return {
      client: c.name,
      label: c.label,
      skillsDir: c.skillsDir,
      dest,
      status: cmp.equal ? "in-sync" : "out-of-sync",
      diffs: cmp.diffs,
    };
  });

  const report = {
    ok: true,
    cliVersion: CLI_VERSION,
    nodeVersion: process.version,
    platform: `${process.platform}-${process.arch}`,
    homeDir,
    sourceSkillRoot: SKILL_ROOT,
    sourceFileCount: sourceManifest.size,
    clients,
  };

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`AWP Doctor v${CLI_VERSION}`);
  console.log(`- 平台: ${report.platform}, Node.js: ${report.nodeVersion}`);
  console.log(`- 用户目录: ${report.homeDir}`);
  console.log(`- Skill 源: ${report.sourceSkillRoot} (${report.sourceFileCount} files)`);
  for (const c of clients) {
    const extra = c.diffs.length > 0 ? ` (${c.diffs.join(", ")})` : "";
    console.log(`- [${c.client}] ${c.status}${extra} -> ${c.dest}`);
  }
}

function runBundle(args) {
  const { opts } = parseArgs(args, new Set(["out"]));
  if (!opts.out) {
    console.error("ERROR: 请指定输出目录，例如: awp bundle --out ./awp-portable");
    process.exit(1);
  }
  const outDir = path.resolve(opts.out);
  if (fs.existsSync(outDir)) {
    const entries = fs.readdirSync(outDir);
    if (entries.length > 0 && !opts.force) {
      console.error(`ERROR: 输出目录非空，请换新目录或传 --force: ${outDir}`);
      process.exit(1);
    }
    if (opts.force) {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  }

  fs.mkdirSync(outDir, { recursive: true });
  const bundleAwpDir = path.join(outDir, "awp");
  copySkillPackageItems(SKILL_ROOT, bundleAwpDir);

  const installSh = [
    "#!/usr/bin/env sh",
    "set -eu",
    'SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)',
    'exec sh "$SCRIPT_DIR/awp/scripts/install.sh" "$@"',
    "",
  ].join("\n");
  const shPath = path.join(outDir, "install.sh");
  fs.writeFileSync(shPath, Buffer.from(installSh, "utf8"));
  try {
    fs.chmodSync(shPath, 0o755);
    const innerSh = path.join(bundleAwpDir, "scripts", "install.sh");
    if (fs.existsSync(innerSh)) fs.chmodSync(innerSh, 0o755);
  } catch {
    // Windows chmod noop
  }

  const installPs1 = [
    '$script = Join-Path $PSScriptRoot "awp\\scripts\\install.ps1"',
    "& $script @args",
    "exit $LASTEXITCODE",
    "",
  ].join("\r\n");
  fs.writeFileSync(path.join(outDir, "install.ps1"), Buffer.from(installPs1, "utf8"));

  const bundleReadme = [
    "# AWP 离线便携包",
    "",
    "本目录不依赖源仓库、不依赖外部 npm 包，可复制到任意 macOS / Linux / Windows 机器使用。",
    "",
    "## 一键全局安装（有/无 Node.js 均可）",
    "",
    "- macOS / Linux：`sh install.sh --force`（无 Node.js 环境会自动降级为纯 Shell 复制）",
    "- Windows PowerShell：`powershell -ExecutionPolicy Bypass -File install.ps1 -Force`（无 Node.js 时可加 `-NoNode` 或自动降级）",
    "- 跨平台 Node.js：`node awp/scripts/install.mjs --force`",
    "",
    "## 直接接入或检查项目（需 Node.js >= 18）",
    "",
    "- 初始化/接入：`node awp/scripts/cli.mjs init --target <项目路径> [--copy-skill]`",
    "- 最小冷启动上下文：`node awp/scripts/cli.mjs context --target <项目路径>`",
    "- 自动托管开关：`node awp/scripts/cli.mjs autopilot <status|on|off> --target <项目路径>`",
    "- 项目体检：`node awp/scripts/cli.mjs check --target <项目路径>`",
    "- 验收归档：`node awp/scripts/cli.mjs archive --target <项目路径> [--reset]`",
    "- 环境诊断：`node awp/scripts/cli.mjs doctor`",
    "",
  ].join("\n");
  fs.writeFileSync(path.join(outDir, "README.md"), Buffer.from(bundleReadme, "utf8"));

  if (opts.json) {
    console.log(JSON.stringify({ ok: true, outDir, files: ["awp/", "install.sh", "install.ps1", "README.md"] }, null, 2));
  } else {
    console.log(`已生成 AWP 离线便携包: ${outDir}`);
    console.log("- 包含: awp/、install.sh、install.ps1、README.md");
  }
}

function runAutopilot(args) {
  const { opts, positional } = parseArgs(args, new Set(["target"]));
  const action = (positional[0] || "status").toLowerCase();
  if (!["status", "on", "off"].includes(action)) {
    console.error(`ERROR: 未知 autopilot 操作 "${action}"，可用值: status | on | off`);
    process.exit(1);
  }

  const targetRoot = path.resolve(opts.target || process.cwd());
  const wsPath = path.join(targetRoot, ".awp", "workspace.json");
  const wsStat = lstatSafe(wsPath);
  if (!wsStat || wsStat.isSymbolicLink() || !wsStat.isFile()) {
    console.error(`ERROR: 未找到合法的 .awp/workspace.json: ${wsPath}`);
    process.exit(1);
  }

  let ws;
  try {
    ws = JSON.parse(readFileBufferChecked(wsPath).text);
  } catch (err) {
    console.error(`ERROR: .awp/workspace.json 解析失败: ${err.message}`);
    process.exit(1);
  }

  if (ws.autopilot !== undefined && typeof ws.autopilot !== "boolean") {
    console.error(`ERROR: workspace.json autopilot 必须为布尔值，当前为 ${typeof ws.autopilot}`);
    process.exit(1);
  }

  if (action === "on" || action === "off") {
    ws.autopilot = action === "on";
    writeUtf8NoBom(wsPath, `${JSON.stringify(ws, null, 2)}\n`);
  }

  const explicit = typeof ws.autopilot === "boolean";
  const enabled = ws.autopilot !== false;
  const payload = {
    ok: true,
    target: targetRoot,
    action,
    autopilot: enabled,
    explicit,
  };

  if (opts.json) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  const stateLabel = enabled ? "开启 (on)" : "关闭 (off)";
  const sourceLabel = explicit ? "显式配置" : "默认开启（未显式配置）";
  if (action === "status") {
    console.log(`AWP Autopilot 状态: ${stateLabel} [${sourceLabel}] -> ${wsPath}`);
  } else {
    console.log(`已将 AWP Autopilot 设为: ${stateLabel} -> ${wsPath}`);
  }
}

function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];
  if (!cmd || cmd === "--help" || cmd === "-h" || cmd === "help") {
    printHelp();
    return;
  }
  if (cmd === "--version" || cmd === "-v") {
    console.log(CLI_VERSION);
    return;
  }

  const rest = args.slice(1);
  if (cmd === "init") return forwardScript("init.mjs", rest);
  if (cmd === "adapt") {
    const hasAdaptersFlag = rest.some((a) => a === "--adapters" || a.startsWith("--adapters="));
    const adaptArgs = hasAdaptersFlag ? rest : ["--adapters", "all", ...rest];
    return forwardScript("init.mjs", adaptArgs);
  }
  if (cmd === "checkpoint") return forwardScript("checkpoint.mjs", rest);
  if (cmd === "mcp") return forwardScript("mcp.mjs", rest);
  if (cmd === "hooks") return forwardScript("hooks.mjs", rest);
  if (cmd === "task") return forwardScript("state.mjs", ["task", ...rest]);
  if (cmd === "deadend") return forwardScript("state.mjs", ["deadend", ...rest]);
  if (cmd === "verify") return forwardScript("verify.mjs", rest);
  if (cmd === "memory") return forwardScript("memory.mjs", rest);
  if (cmd === "evolve") return forwardScript("evolve.mjs", rest);
  if (cmd === "profile") return forwardScript("profile.mjs", ["profile", ...rest]);
  if (cmd === "radar") return forwardScript("profile.mjs", ["radar", ...rest]);
  if (cmd === "context") return forwardScript("context.mjs", rest);
  if (cmd === "autopilot") return runAutopilot(rest);
  if (cmd === "check") return forwardScript("check.mjs", rest);
  if (cmd === "archive") return forwardScript("archive.mjs", rest);
  if (cmd === "install") return forwardScript("install.mjs", rest);
  if (cmd === "skill") return forwardScript("skill.mjs", rest);
  if (cmd === "update") return forwardScript("update.mjs", rest);
  if (cmd === "doctor") return runDoctor(rest);
  if (cmd === "bundle") return runBundle(rest);

  console.error(`ERROR: 未知子命令 "${cmd}"，运行 awp --help 查看可用命令。`);
  process.exit(1);
}

main();
