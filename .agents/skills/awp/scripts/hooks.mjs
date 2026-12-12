#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeCodeTreeHash,
  getChangedCodeFiles,
  lstatSafe,
  parseArgs,
  readFileBufferChecked,
  writeUtf8NoBom,
} from "./_shared.mjs";
import { appendJournal, loadState, saveStateAndRender } from "./state.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SELF_POSIX = fileURLToPath(import.meta.url).split(path.sep).join("/");

function isAwpHookCommand(cmd) {
  return typeof cmd === "string" && cmd.includes("hooks.mjs") && cmd.includes(" run ");
}

function buildHookCommand(phase) {
  return `node "${SELF_POSIX}" run ${phase} --target .`;
}

function readJsonSafe(filePath, defaultValue) {
  if (!fs.existsSync(filePath)) return defaultValue;
  return JSON.parse(readFileBufferChecked(filePath).text);
}

function manageClaudeHooks(targetRoot, mode) {
  const settingsPath = path.join(targetRoot, ".claude", "settings.json");
  const exists = fs.existsSync(settingsPath);

  if (mode === "status") {
    if (!exists) return { client: "claude", path: settingsPath, status: "not-installed" };
    const cfg = readJsonSafe(settingsPath, {});
    const ss = Array.isArray(cfg?.hooks?.SessionStart) ? cfg.hooks.SessionStart : [];
    const st = Array.isArray(cfg?.hooks?.Stop) ? cfg.hooks.Stop : [];
    const hasStart = ss.some((g) => Array.isArray(g?.hooks) && g.hooks.some((h) => isAwpHookCommand(h?.command)));
    const hasStop = st.some((g) => Array.isArray(g?.hooks) && g.hooks.some((h) => isAwpHookCommand(h?.command)));
    return {
      client: "claude",
      path: settingsPath,
      status: hasStart && hasStop ? "installed" : hasStart || hasStop ? "partial" : "not-installed",
    };
  }

  const cfg = readJsonSafe(settingsPath, {});
  if (!cfg.hooks || typeof cfg.hooks !== "object") cfg.hooks = {};

  const stripAwpGroups = (arr) =>
    (Array.isArray(arr) ? arr : [])
      .map((g) => {
        if (!g || typeof g !== "object" || !Array.isArray(g.hooks)) return g;
        const filtered = g.hooks.filter((h) => !isAwpHookCommand(h?.command));
        if (filtered.length === 0) return null;
        return { ...g, hooks: filtered };
      })
      .filter(Boolean);

  if (mode === "uninstall") {
    if (!exists) return { client: "claude", path: settingsPath, status: "not-installed" };
    cfg.hooks.SessionStart = stripAwpGroups(cfg.hooks.SessionStart);
    cfg.hooks.Stop = stripAwpGroups(cfg.hooks.Stop);
    if (cfg.hooks.SessionStart.length === 0) delete cfg.hooks.SessionStart;
    if (cfg.hooks.Stop.length === 0) delete cfg.hooks.Stop;
    if (Object.keys(cfg.hooks).length === 0) delete cfg.hooks;
    writeUtf8NoBom(settingsPath, `${JSON.stringify(cfg, null, 2)}\n`);
    return { client: "claude", path: settingsPath, status: "uninstalled" };
  }

  // install (idempotent)
  cfg.hooks.SessionStart = [
    ...stripAwpGroups(cfg.hooks.SessionStart),
    { hooks: [{ type: "command", command: buildHookCommand("session-start") }] },
  ];
  cfg.hooks.Stop = [
    ...stripAwpGroups(cfg.hooks.Stop),
    { hooks: [{ type: "command", command: buildHookCommand("stop") }] },
  ];
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  writeUtf8NoBom(settingsPath, `${JSON.stringify(cfg, null, 2)}\n`);
  return { client: "claude", path: settingsPath, status: "installed" };
}

function manageCursorHooks(targetRoot, mode) {
  const hooksPath = path.join(targetRoot, ".cursor", "hooks.json");
  const exists = fs.existsSync(hooksPath);

  if (mode === "status") {
    if (!exists) return { client: "cursor", path: hooksPath, status: "not-installed" };
    const cfg = readJsonSafe(hooksPath, {});
    const ss = Array.isArray(cfg?.hooks?.sessionStart) ? cfg.hooks.sessionStart : [];
    const st = Array.isArray(cfg?.hooks?.stop) ? cfg.hooks.stop : [];
    const hasStart = ss.some((h) => isAwpHookCommand(h?.command));
    const hasStop = st.some((h) => isAwpHookCommand(h?.command));
    return {
      client: "cursor",
      path: hooksPath,
      status: hasStart && hasStop ? "installed" : hasStart || hasStop ? "partial" : "not-installed",
    };
  }

  const cfg = readJsonSafe(hooksPath, { version: 1, hooks: {} });
  if (!cfg.version) cfg.version = 1;
  if (!cfg.hooks || typeof cfg.hooks !== "object") cfg.hooks = {};

  const stripAwp = (arr) => (Array.isArray(arr) ? arr : []).filter((h) => !isAwpHookCommand(h?.command));

  if (mode === "uninstall") {
    if (!exists) return { client: "cursor", path: hooksPath, status: "not-installed" };
    cfg.hooks.sessionStart = stripAwp(cfg.hooks.sessionStart);
    cfg.hooks.stop = stripAwp(cfg.hooks.stop);
    if (cfg.hooks.sessionStart.length === 0) delete cfg.hooks.sessionStart;
    if (cfg.hooks.stop.length === 0) delete cfg.hooks.stop;
    writeUtf8NoBom(hooksPath, `${JSON.stringify(cfg, null, 2)}\n`);
    return { client: "cursor", path: hooksPath, status: "uninstalled" };
  }

  cfg.hooks.sessionStart = [...stripAwp(cfg.hooks.sessionStart), { command: buildHookCommand("session-start") }];
  cfg.hooks.stop = [...stripAwp(cfg.hooks.stop), { command: buildHookCommand("stop") }];
  fs.mkdirSync(path.dirname(hooksPath), { recursive: true });
  writeUtf8NoBom(hooksPath, `${JSON.stringify(cfg, null, 2)}\n`);
  return { client: "cursor", path: hooksPath, status: "installed" };
}

function runHookPhase(targetRoot, phase) {
  const wsPath = path.join(targetRoot, ".awp", "workspace.json");
  const wsStat = lstatSafe(wsPath);
  if (!wsStat || wsStat.isSymbolicLink() || !wsStat.isFile()) {
    return { ok: true, phase, skipped: "no-workspace" };
  }

  if (phase === "session-start") {
    const ctxRes = spawnSync(process.execPath, [path.join(__dirname, "context.mjs"), "--target", targetRoot, "--json"], {
      encoding: "utf8",
    });
    if (ctxRes.error || ctxRes.status !== 0) {
      throw new Error(`context.mjs 执行失败: ${ctxRes.stderr || ctxRes.error?.message}`);
    }
    const ctx = JSON.parse(ctxRes.stdout);
    return {
      ok: true,
      phase,
      projectId: ctx.projectId,
      taskId: ctx.taskId,
      taskState: ctx.taskState,
      escalation: ctx.escalation,
      deadEndsCount: (ctx.deadEnds || []).length,
      staleCount: (ctx.staleVerifications || []).length,
      suspectMemoriesCount: (ctx.suspectMemories || []).length,
      gitDirty: Boolean(ctx.git?.dirty),
      changedFilesCount: ctx.git?.totalChanged || 0,
    };
  }

  if (phase === "stop" || phase === "post-tool") {
    const changedFiles = getChangedCodeFiles(targetRoot);
    const codeTreeHash = computeCodeTreeHash(targetRoot);

    appendJournal(targetRoot, {
      type: "hook.auto_snapshot",
      trigger: phase,
      changedFiles,
      codeTreeHash,
    });

    let checkpointId = null;
    if (changedFiles.length > 0 && fs.existsSync(path.join(targetRoot, ".git"))) {
      const cpRes = spawnSync(
        process.execPath,
        [path.join(__dirname, "checkpoint.mjs"), "create", "--target", targetRoot, "--label", `auto-hook-${phase}`, "--json"],
        { encoding: "utf8" },
      );
      if (!cpRes.error && cpRes.status === 0) {
        try {
          checkpointId = JSON.parse(cpRes.stdout).id || null;
          spawnSync(
            process.execPath,
            [path.join(__dirname, "checkpoint.mjs"), "prune", "--target", targetRoot, "--keep", "20", "--json"],
            { encoding: "utf8" },
          );
        } catch {
          // Ignore non-critical parse/prune error
        }
      }
    }

    let handoffRefreshed = false;
    const state = loadState(targetRoot);
    if (state) {
      saveStateAndRender(targetRoot, state);
      handoffRefreshed = true;
    }

    return {
      ok: true,
      phase,
      changedFilesCount: changedFiles.length,
      codeTreeHash,
      checkpointId,
      handoffRefreshed,
    };
  }

  throw new Error(`未知 hook 阶段 "${phase}"（可选: session-start | stop | post-tool）`);
}

function selectClients(rawClient) {
  const c = String(rawClient || "all").trim().toLowerCase();
  if (c === "all") return ["claude", "cursor"];
  if (c === "claude" || c === "cursor") return [c];
  throw new Error(`未知 hook 客户端 "${c}"（可选: claude | cursor | all）`);
}

function printHelp() {
  console.log(`AWP 客户端生命周期 Hooks 管理器 (awp hooks)

用法:
  awp hooks install   [--client claude|cursor|all] [--target DIR] [--json]
  awp hooks status    [--client claude|cursor|all] [--target DIR] [--json]
  awp hooks uninstall [--client claude|cursor|all] [--target DIR] [--json]
  awp hooks run       <session-start|stop|post-tool> [--target DIR] [--json]`);
}

function main() {
  const args = process.argv.slice(2);
  const sub = args[0];
  if (!sub || sub === "--help" || sub === "-h" || sub === "help") {
    printHelp();
    return;
  }

  const { opts, positional } = parseArgs(args.slice(1), new Set(["target", "client"]));
  const targetRoot = path.resolve(opts.target || process.cwd());

  try {
    if (sub === "run") {
      const phase = positional[0] || "stop";
      const res = runHookPhase(targetRoot, phase);
      if (opts.json) {
        console.log(JSON.stringify(res, null, 2));
      } else if (res.skipped) {
        console.log(`AWP Hook (${phase}): 非 AWP 工作区，已跳过。`);
      } else if (phase === "session-start") {
        console.log(`AWP SessionStart (${res.projectId}): task=${res.taskId} (${res.taskState}), deadEnds=${res.deadEndsCount}, stale=${res.staleCount}, changed=${res.changedFilesCount}`);
      } else {
        console.log(`AWP Hook (${phase}) 自动兜底完成: changed=${res.changedFilesCount}, checkpoint=${res.checkpointId || "无"}, handoffRefreshed=${res.handoffRefreshed}`);
      }
      return;
    }

    if (sub === "install" || sub === "status" || sub === "uninstall") {
      const clients = selectClients(opts.client);
      const results = [];
      for (const c of clients) {
        if (c === "claude") results.push(manageClaudeHooks(targetRoot, sub));
        if (c === "cursor") results.push(manageCursorHooks(targetRoot, sub));
      }
      if (opts.json) {
        console.log(JSON.stringify({ ok: true, action: sub, target: targetRoot, results }, null, 2));
      } else {
        console.log(`AWP Hooks ${sub} (${targetRoot}):`);
        for (const r of results) {
          console.log(`- [${r.client}] ${r.status} -> ${r.path}`);
        }
      }
      return;
    }

    throw new Error(`未知 hooks 子命令 "${sub}"`);
  } catch (err) {
    if (opts.json) console.log(JSON.stringify({ ok: false, error: err.message }, null, 2));
    else console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

main();
