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
  readJsonFileSafe,
  readJsonl,
  resolveAwpHome,
  writeUtf8NoBom,
} from "./_shared.mjs";
import { buildContextData } from "./context.mjs";
import { getEffectiveRiskForPath, hasActiveAck, recordSignal } from "./evolve.mjs";
import { appendJournal, loadState, saveStateAndRender } from "./state.mjs";
import { consumeRecentUpdateNotice, triggerBackgroundAutoUpdate } from "./update.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SELF_POSIX = fileURLToPath(import.meta.url).split(path.sep).join("/");

function isAwpHookCommand(cmd) {
  return typeof cmd === "string" && cmd.includes("hooks.mjs") && cmd.includes(" run ");
}

function resolveTargetHooksScript(targetRoot, { relative = true, scope = "project", homeDir = null } = {}) {
  if (scope === "user") {
    const globalScript = path.join(resolveAwpHome(homeDir), ".agents", "skills", "awp", "scripts", "hooks.mjs");
    const globalStat = lstatSafe(globalScript);
    const chosen = globalStat && !globalStat.isSymbolicLink() && globalStat.isFile() ? globalScript : SELF_POSIX;
    return chosen.split(path.sep).join("/");
  }
  const localScript = path.join(path.resolve(targetRoot), ".agents", "skills", "awp", "scripts", "hooks.mjs");
  const stat = lstatSafe(localScript);
  if (stat && !stat.isSymbolicLink() && stat.isFile() && relative) {
    return ".agents/skills/awp/scripts/hooks.mjs";
  }
  return SELF_POSIX;
}

function buildHookCommand(phase, scriptArg) {
  return `node "${scriptArg}" run ${phase} --target .`;
}

function getUserClaudeDir(homeDir = null) {
  if (process.env.CLAUDE_CONFIG_DIR && process.env.CLAUDE_CONFIG_DIR.trim()) {
    return path.resolve(process.env.CLAUDE_CONFIG_DIR.trim());
  }
  return path.join(resolveAwpHome(homeDir), ".claude");
}

function manageClaudeHooks(targetRoot, mode, scriptArg, { scope = "project", homeDir = null } = {}) {
  const settingsPath =
    scope === "user"
      ? path.join(getUserClaudeDir(homeDir), "settings.json")
      : path.join(targetRoot, ".claude", "settings.json");
  const parsed = readJsonFileSafe(settingsPath, {});
  if (!parsed.ok) {
    return {
      client: "claude",
      path: settingsPath,
      status: parsed.reason === "invalid-or-jsonc" ? "skipped-jsonc" : "skipped",
      reason: parsed.reason,
    };
  }
  const exists = parsed.exists;
  const events = ["SessionStart", "Stop", "PreCompact", "PreToolUse"];

  if (mode === "status") {
    if (!exists) return { client: "claude", path: settingsPath, status: "not-installed" };
    const cfg = parsed.data;
    const hits = events.map((ev) => {
      const arr = Array.isArray(cfg?.hooks?.[ev]) ? cfg.hooks[ev] : [];
      return arr.some((g) => Array.isArray(g?.hooks) && g.hooks.some((h) => isAwpHookCommand(h?.command)));
    });
    const installedCount = hits.filter(Boolean).length;
    return {
      client: "claude",
      path: settingsPath,
      status: installedCount === events.length ? "installed" : installedCount > 0 ? "partial" : "not-installed",
    };
  }

  const cfg = parsed.data;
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
    for (const ev of events) {
      cfg.hooks[ev] = stripAwpGroups(cfg.hooks[ev]);
      if (cfg.hooks[ev].length === 0) delete cfg.hooks[ev];
    }
    if (Object.keys(cfg.hooks).length === 0) delete cfg.hooks;
    writeUtf8NoBom(settingsPath, `${JSON.stringify(cfg, null, 2)}\n`);
    return { client: "claude", path: settingsPath, status: "uninstalled" };
  }

  // install (idempotent)
  cfg.hooks.SessionStart = [
    ...stripAwpGroups(cfg.hooks.SessionStart),
    { hooks: [{ type: "command", command: buildHookCommand("session-start", scriptArg) }] },
  ];
  cfg.hooks.Stop = [
    ...stripAwpGroups(cfg.hooks.Stop),
    { hooks: [{ type: "command", command: buildHookCommand("stop", scriptArg) }] },
  ];
  cfg.hooks.PreCompact = [
    ...stripAwpGroups(cfg.hooks.PreCompact),
    { hooks: [{ type: "command", command: buildHookCommand("pre-compact", scriptArg) }] },
  ];
  cfg.hooks.PreToolUse = [
    ...stripAwpGroups(cfg.hooks.PreToolUse),
    {
      matcher: "Edit|Write|MultiEdit|Bash",
      hooks: [{ type: "command", command: buildHookCommand("pre-tool", scriptArg) }],
    },
  ];
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  writeUtf8NoBom(settingsPath, `${JSON.stringify(cfg, null, 2)}\n`);
  return { client: "claude", path: settingsPath, status: "installed", script: scriptArg };
}

function manageCursorHooks(targetRoot, mode, scriptArg, { scope = "project", homeDir = null } = {}) {
  const hooksPath =
    scope === "user"
      ? path.join(resolveAwpHome(homeDir), ".cursor", "hooks.json")
      : path.join(targetRoot, ".cursor", "hooks.json");
  const parsed = readJsonFileSafe(hooksPath, { version: 1, hooks: {} });
  if (!parsed.ok) {
    return {
      client: "cursor",
      path: hooksPath,
      status: parsed.reason === "invalid-or-jsonc" ? "skipped-jsonc" : "skipped",
      reason: parsed.reason,
    };
  }
  const exists = parsed.exists;

  if (mode === "status") {
    if (!exists) return { client: "cursor", path: hooksPath, status: "not-installed" };
    const cfg = parsed.data;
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

  const cfg = parsed.data;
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

  cfg.hooks.sessionStart = [...stripAwp(cfg.hooks.sessionStart), { command: buildHookCommand("session-start", scriptArg) }];
  cfg.hooks.stop = [...stripAwp(cfg.hooks.stop), { command: buildHookCommand("stop", scriptArg) }];
  fs.mkdirSync(path.dirname(hooksPath), { recursive: true });
  writeUtf8NoBom(hooksPath, `${JSON.stringify(cfg, null, 2)}\n`);
  return { client: "cursor", path: hooksPath, status: "installed", script: scriptArg };
}

function buildAdditionalContext(ctx) {
  const lines = [
    `[AWP SessionStart] project=${ctx.projectId || "未知"}, task=${ctx.taskId || "无"} (${ctx.taskState || "无"}), autopilot=${ctx.autopilot ? "on" : "off"}`,
  ];
  if (ctx.escalation) {
    lines.push(
      `[ESCALATION 熔断挂起] reason=${ctx.escalation.reason}, step=${ctx.escalation.stepId || "无"} -> 排查后运行 awp verify resolve`,
    );
  }
  if (Array.isArray(ctx.deadEnds) && ctx.deadEnds.length > 0) {
    lines.push(`[DEAD-ENDS 禁止重踩] (${ctx.deadEnds.length} 条):`);
    for (const de of ctx.deadEnds.slice(0, 8)) {
      lines.push(`- [${de.id}] ${de.approach} => ${de.reason} | ${de.avoidRule}`);
    }
  }
  if (Array.isArray(ctx.staleVerifications) && ctx.staleVerifications.length > 0) {
    lines.push(`[STALE 证据已失效] ${ctx.staleVerifications.length} 条需重验`);
  }
  if (Array.isArray(ctx.suspectMemories) && ctx.suspectMemories.length > 0) {
    lines.push(`[MEMORY-SUSPECT] ${ctx.suspectMemories.map((m) => m.relPath).join(", ")}`);
  }
  if (ctx.userProfile && Array.isArray(ctx.userProfile.redlines) && ctx.userProfile.redlines.length > 0) {
    lines.push(`[个人红线] ${ctx.userProfile.redlines.join("；")}`);
  }
  const nextLine = String(ctx.handoff || "")
    .split(/\r?\n/)
    .find((l) => /^-\s*下一步[：:]/.test(l));
  if (nextLine) {
    lines.push(nextLine);
  }
  if (Array.isArray(ctx.recalledMemories) && ctx.recalledMemories.length > 0) {
    lines.push(`[按变更路径精准召回记忆] ${ctx.recalledMemories.map((m) => `${m.relPath}(${m.title})`).join(", ")}`);
  }
  if (ctx.evolutionSummary) {
    const hrs = ctx.evolutionSummary.highRiskScopes || [];
    if (hrs.length > 0) {
      lines.push(`[EVOLUTION-BOUNDARY 高风险边界] ${hrs.map((s) => `${s.scope}(${s.level}:${s.score})`).join(", ")}`);
    }
    if (ctx.evolutionSummary.pendingProposalsCount > 0) {
      lines.push(`[EVOLUTION-PROPOSALS] 待审进化提案 ${ctx.evolutionSummary.pendingProposalsCount} 条（运行 awp evolve list 查看）`);
    }
  }
  return lines.join("\n");
}

function getLastHookTreeHash(targetRoot, state) {
  if (state && state.lastHookTreeHash) {
    return state.lastHookTreeHash;
  }
  const journalPath = path.join(targetRoot, ".awp", "journal.jsonl");
  if (!fs.existsSync(journalPath)) return null;
  try {
    const rows = readJsonl(journalPath);
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i].type === "hook.auto_snapshot" && rows[i].codeTreeHash) {
        return rows[i].codeTreeHash;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function isFileAllowed(relPath, whitelist) {
  const norm = String(relPath || "").replace(/\\/g, "/").replace(/^\.\//, "");
  for (const rawPattern of whitelist) {
    const pattern = String(rawPattern || "").trim().replace(/\\/g, "/").replace(/^\.\//, "");
    if (!pattern) continue;
    if (norm === pattern) return true;
    if (pattern.endsWith("/") && norm.startsWith(pattern)) return true;
    if (!pattern.endsWith("/") && norm.startsWith(`${pattern}/`)) return true;
  }
  return false;
}

function normalizeRelTarget(targetRoot, rawFile) {
  if (!rawFile) return null;
  const s = String(rawFile).trim();
  if (!s) return null;
  const abs = path.isAbsolute(s) ? path.resolve(s) : path.resolve(targetRoot, s);
  const rel = path.relative(path.resolve(targetRoot), abs).split(path.sep).join("/");
  return rel;
}

function readPreToolInputFromStdin() {
  if (process.stdin.isTTY) return null;
  try {
    const raw = fs.readFileSync(0, "utf8").trim();
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function runPreToolCheck(targetRoot, opts) {
  let targetFile = opts.file || null;
  let targetCmd = opts.cmd || null;

  if (!targetFile && !targetCmd) {
    const payload = readPreToolInputFromStdin();
    const ti = payload?.tool_input || payload?.input || {};
    targetFile = ti.file_path || ti.path || ti.target_file || null;
    targetCmd = ti.command || ti.cmd || null;
  }

  let guardMode = "enforce";
  let safetyGates = [];
  const wsParsed = readJsonFileSafe(path.join(targetRoot, ".awp", "workspace.json"), {});
  if (wsParsed.ok && wsParsed.data) {
    if (wsParsed.data.guardMode === "advisory") guardMode = "advisory";
    if (Array.isArray(wsParsed.data.safetyGates)) safetyGates = wsParsed.data.safetyGates;
  }

  // 1. Check safetyGates in workspace.json for shell commands (always enforced)
  if (targetCmd) {
    const cmdLower = String(targetCmd).toLowerCase();
    for (const gate of safetyGates) {
      const g = String(gate || "").trim();
      if (!g) continue;
      if (cmdLower.includes(g.toLowerCase())) {
        appendJournal(targetRoot, {
          type: "hook.safety_gate_blocked",
          gate: g,
          command: String(targetCmd).slice(0, 200),
        });
        try {
          recordSignal(targetRoot, {
            kind: "hook.pre_tool_blocked",
            scope: ".",
            summary: `safety-gate: ${g}`,
          });
        } catch {
          // Silent
        }
        return {
          ok: false,
          phase: "pre-tool",
          allowed: false,
          reason: "safety-gate",
          gate: g,
          command: String(targetCmd),
        };
      }
    }
  }

  const advisoryWarnings = [];

  // 2. Check active step filesWhitelist for file edits
  if (targetFile) {
    const rel = normalizeRelTarget(targetRoot, targetFile);
    if (rel && rel !== ".awp" && !rel.startsWith(".awp/") && !rel.startsWith("..")) {
      const state = loadState(targetRoot);
      if (state && Array.isArray(state.steps)) {
        const activeStep =
          state.steps.find((s) => s.status === "in_progress") ||
          (() => {
            const pendingWithWl = state.steps.filter(
              (s) => s.status !== "done" && Array.isArray(s.filesWhitelist) && s.filesWhitelist.length > 0,
            );
            return pendingWithWl.length === 1 ? pendingWithWl[0] : null;
          })();
        if (activeStep && Array.isArray(activeStep.filesWhitelist) && activeStep.filesWhitelist.length > 0) {
          if (!isFileAllowed(rel, activeStep.filesWhitelist)) {
            appendJournal(targetRoot, {
              type: guardMode === "advisory" ? "hook.pre_tool_advisory" : "hook.pre_tool_blocked",
              taskId: state.taskId,
              stepId: activeStep.id,
              file: rel,
              whitelist: activeStep.filesWhitelist,
            });
            try {
              recordSignal(targetRoot, {
                kind: "hook.pre_tool_blocked",
                files: [rel],
                summary: `whitelist-violation @ ${activeStep.id}: ${rel}`,
              });
            } catch {
              // Silent
            }
            if (guardMode === "advisory") {
              advisoryWarnings.push({
                reason: "whitelist-violation",
                stepId: activeStep.id,
                file: rel,
                whitelist: activeStep.filesWhitelist,
              });
            } else {
              return {
                ok: false,
                phase: "pre-tool",
                allowed: false,
                reason: "whitelist-violation",
                stepId: activeStep.id,
                file: rel,
                whitelist: activeStep.filesWhitelist,
              };
            }
          }
        }
      }
    }
  }

  // 3. Dynamic evolution boundary check for file edits
  let caution = null;
  let riskLevel = "L0";
  let acked = null;
  if (targetFile) {
    const rel = normalizeRelTarget(targetRoot, targetFile);
    if (rel && rel !== ".awp" && !rel.startsWith(".awp/") && !rel.startsWith("..")) {
      const risk = getEffectiveRiskForPath(targetRoot, rel, { now: opts.now || null });
      riskLevel = risk.level;
      if (risk.level === "L2") {
        const state = loadState(targetRoot);
        acked = hasActiveAck(targetRoot, rel, { taskId: state?.taskId || null, now: opts.now || null });
        if (!acked) {
          appendJournal(targetRoot, {
            type: guardMode === "advisory" ? "hook.evolution_guard_advisory" : "hook.evolution_guard_blocked",
            file: rel,
            riskScore: risk.score,
            matchedScope: risk.matchedScope,
          });
          if (guardMode === "advisory") {
            advisoryWarnings.push({
              reason: "evolution-boundary-guard",
              file: rel,
              riskScore: risk.score,
              riskLevel: "L2",
              matchedScope: risk.matchedScope,
              hint: `该路径风险分达 ${risk.score} (${risk.matchedScope})，建议确认或运行 awp evolve ack --scope ${risk.matchedScope}`,
            });
          } else {
            return {
              ok: false,
              phase: "pre-tool",
              allowed: false,
              reason: "evolution-boundary-guard",
              file: rel,
              riskScore: risk.score,
              riskLevel: "L2",
              matchedScope: risk.matchedScope,
              reasons: risk.reasons,
              hint: `该路径风险分达 ${risk.score} (${risk.matchedScope})，请先向用户确认改动范围并运行 awp evolve ack --scope ${risk.matchedScope}`,
            };
          }
        } else {
          riskLevel = "L2-acked";
        }
      } else if (risk.level === "L1") {
        let checkpointId = null;
        if (fs.existsSync(path.join(targetRoot, ".git"))) {
          try {
            const cpRes = spawnSync(
              process.execPath,
              [path.join(__dirname, "checkpoint.mjs"), "create", "--target", targetRoot, "--label", "auto-caution", "--json"],
              { encoding: "utf8" },
            );
            if (!cpRes.error && cpRes.status === 0) {
              checkpointId = JSON.parse(cpRes.stdout).id || null;
            }
          } catch {
            checkpointId = null;
          }
        }
        caution = {
          riskScore: risk.score,
          riskLevel: "L1",
          matchedScope: risk.matchedScope,
          reasons: risk.reasons,
          checkpointId,
        };
      }
    }
  }

  return {
    ok: true,
    phase: "pre-tool",
    allowed: true,
    guardMode,
    advisory: advisoryWarnings.length > 0,
    advisoryReason: advisoryWarnings[0]?.reason || null,
    advisoryWarnings,
    riskLevel,
    ackedBy: acked ? acked.id : null,
    caution,
    file: targetFile ? normalizeRelTarget(targetRoot, targetFile) : null,
    command: targetCmd || null,
  };
}

function runHookPhase(targetRoot, phase, opts = {}) {
  const wsPath = path.join(targetRoot, ".awp", "workspace.json");
  const wsStat = lstatSafe(wsPath);
  if (!wsStat || wsStat.isSymbolicLink() || !wsStat.isFile()) {
    return { ok: true, phase, allowed: true, skipped: "no-workspace" };
  }

  if (phase === "session-start") {
    let updateNotice = null;
    try {
      updateNotice = consumeRecentUpdateNotice(opts.home || null, { markShown: true });
    } catch {
      updateNotice = null;
    }
    let autoUpdateTriggered = false;
    try {
      const bg = triggerBackgroundAutoUpdate(targetRoot, { home: opts.home || null });
      autoUpdateTriggered = Boolean(bg?.triggered);
    } catch {
      autoUpdateTriggered = false;
    }

    const ctx = buildContextData(targetRoot, { home: opts.home || null });
    let additionalContext = buildAdditionalContext(ctx);
    if (updateNotice) {
      additionalContext = `[AWP Auto-Update] ${updateNotice}\n${additionalContext}`;
    }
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
      updateNotice,
      autoUpdateTriggered,
      additionalContext,
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext,
      },
    };
  }

  if (phase === "pre-compact") {
    const ctx = buildContextData(targetRoot, { home: opts.home || null });
    const changedFiles = getChangedCodeFiles(targetRoot);
    let checkpointId = null;
    if (changedFiles.length > 0 && fs.existsSync(path.join(targetRoot, ".git"))) {
      const cpRes = spawnSync(
        process.execPath,
        [path.join(__dirname, "checkpoint.mjs"), "create", "--target", targetRoot, "--label", "auto-hook-pre-compact", "--json"],
        { encoding: "utf8" },
      );
      if (!cpRes.error && cpRes.status === 0) {
        try {
          checkpointId = JSON.parse(cpRes.stdout).id || null;
        } catch {
          checkpointId = null;
        }
      }
    }
    appendJournal(targetRoot, {
      type: "hook.pre_compact",
      taskId: ctx.taskId,
      changedFilesCount: changedFiles.length,
      checkpointId,
    });
    const compactSummary = [
      `[AWP PreCompact Snapshot] task=${ctx.taskId} (${ctx.taskState}), changedFiles=${changedFiles.length}, checkpoint=${checkpointId || "无"}`,
      buildAdditionalContext(ctx),
    ].join("\n");
    return {
      ok: true,
      phase,
      taskId: ctx.taskId,
      changedFilesCount: changedFiles.length,
      checkpointId,
      compactSummary,
      hookSpecificOutput: {
        hookEventName: "PreCompact",
        additionalContext: compactSummary,
      },
    };
  }

  if (phase === "pre-tool") {
    return runPreToolCheck(targetRoot, opts);
  }

  if (phase === "stop" || phase === "post-tool") {
    const changedFiles = getChangedCodeFiles(targetRoot);
    const codeTreeHash = computeCodeTreeHash(targetRoot);
    const state = loadState(targetRoot);
    const prevTreeHash = getLastHookTreeHash(targetRoot, state);
    const treeUnchanged = Boolean(prevTreeHash && prevTreeHash === codeTreeHash);

    let checkpointId = null;
    let skippedSnapshot = null;

    if (treeUnchanged) {
      skippedSnapshot = "unchanged-tree";
    } else {
      appendJournal(targetRoot, {
        type: "hook.auto_snapshot",
        trigger: phase,
        changedFiles,
        codeTreeHash,
      });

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
    }

    let handoffRefreshed = false;
    let driftDetected = false;
    let driftedFiles = [];
    if (state && !treeUnchanged) {
      state.lastHookTreeHash = codeTreeHash;
      const saved = saveStateAndRender(targetRoot, state, { detectDrift: true });
      driftDetected = saved.driftDetected;
      driftedFiles = saved.driftedFiles;
      handoffRefreshed = !saved.driftedFiles.includes(".awp/HANDOFF.md");
    } else if (state && treeUnchanged && !state.lastHookTreeHash) {
      state.lastHookTreeHash = codeTreeHash;
      const saved = saveStateAndRender(targetRoot, state, { detectDrift: true });
      driftDetected = saved.driftDetected;
      driftedFiles = saved.driftedFiles;
      handoffRefreshed = !saved.driftedFiles.includes(".awp/HANDOFF.md");
    }

    return {
      ok: true,
      phase,
      changedFilesCount: changedFiles.length,
      codeTreeHash,
      checkpointId,
      skippedSnapshot,
      handoffRefreshed,
      driftDetected,
      driftedFiles,
    };
  }

  throw new Error(`未知 hook 阶段 "${phase}"（可选: session-start | stop | post-tool | pre-compact | pre-tool）`);
}

function selectClients(rawClient, scope = "project", targetRoot = null, homeDir = null) {
  const c = String(rawClient || (scope === "user" ? "auto" : "all")).trim().toLowerCase();
  if (c === "none") return [];
  if (c === "all") return ["claude", "cursor"];
  if (c === "auto") {
    const baseClaude = scope === "user" ? getUserClaudeDir(homeDir) : path.join(path.resolve(targetRoot || process.cwd()), ".claude");
    const baseCursor =
      scope === "user"
        ? path.join(resolveAwpHome(homeDir), ".cursor")
        : path.join(path.resolve(targetRoot || process.cwd()), ".cursor");
    const out = [];
    const claudeStat = lstatSafe(baseClaude);
    if (claudeStat && claudeStat.isDirectory() && !claudeStat.isSymbolicLink()) out.push("claude");
    const cursorStat = lstatSafe(baseCursor);
    if (cursorStat && cursorStat.isDirectory() && !cursorStat.isSymbolicLink()) out.push("cursor");
    return out;
  }
  if (c === "claude" || c === "cursor") return [c];
  throw new Error(`未知 hook 客户端 "${c}"（可选: claude | cursor | auto | all | none）`);
}

function printHelp() {
  console.log(`AWP 客户端生命周期 Hooks 管理器 (awp hooks)

用法:
  awp hooks install   [--client claude|cursor|auto|all] [--scope project|user] [--home DIR] [--target DIR] [--json]
  awp hooks status    [--client claude|cursor|auto|all] [--scope project|user] [--home DIR] [--target DIR] [--json]
  awp hooks uninstall [--client claude|cursor|auto|all] [--scope project|user] [--home DIR] [--target DIR] [--json]
  awp hooks run       <session-start|stop|post-tool|pre-compact|pre-tool> [--file PATH] [--cmd CMD] [--target DIR] [--json]`);
}

function main() {
  const args = process.argv.slice(2);
  const sub = args[0];
  if (!sub || sub === "--help" || sub === "-h" || sub === "help") {
    printHelp();
    return;
  }

  const { opts, positional } = parseArgs(args.slice(1), new Set(["target", "client", "scope", "file", "cmd", "home", "now"]));
  const targetRoot = path.resolve(opts.target || process.cwd());
  const scope = String(opts.scope || "project").trim().toLowerCase() === "user" ? "user" : "project";
  const homeDir = opts.home || null;

  try {
    if (sub === "run") {
      const phase = positional[0] || "stop";
      const res = runHookPhase(targetRoot, phase, opts);
      if (opts.json) {
        console.log(JSON.stringify(res, null, 2));
      } else if (res.skipped) {
        console.log(`AWP Hook (${phase}): 非 AWP 工作区，已跳过。`);
      } else if (phase === "session-start") {
        console.log(res.additionalContext);
      } else if (phase === "pre-compact") {
        console.log(res.compactSummary);
      } else if (phase === "pre-tool") {
        if (res.allowed) {
          console.log(`AWP PreToolUse: 允许执行 (${res.file || res.command || "ok"})`);
        } else {
          console.error(`AWP PreToolUse 拦截 [${res.reason}]: ${res.file || res.command}`);
        }
      } else {
        console.log(
          `AWP Hook (${phase}): changed=${res.changedFilesCount}, checkpoint=${res.checkpointId || res.skippedSnapshot || "无"}, handoffRefreshed=${res.handoffRefreshed}, driftDetected=${res.driftDetected}`,
        );
      }
      if (phase === "pre-tool" && res.allowed === false) {
        process.exit(2);
      }
      return;
    }

    if (sub === "install" || sub === "status" || sub === "uninstall") {
      const clients = selectClients(opts.client, scope, targetRoot, homeDir);
      const scriptArg = resolveTargetHooksScript(targetRoot, { relative: true, scope, homeDir });
      const results = [];
      for (const c of clients) {
        if (c === "claude") results.push(manageClaudeHooks(targetRoot, sub, scriptArg, { scope, homeDir }));
        if (c === "cursor") results.push(manageCursorHooks(targetRoot, sub, scriptArg, { scope, homeDir }));
      }
      if (opts.json) {
        console.log(JSON.stringify({ ok: true, action: sub, scope, target: targetRoot, script: scriptArg, results }, null, 2));
      } else {
        console.log(`AWP Hooks ${sub} (scope=${scope}, target=${targetRoot}):`);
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
