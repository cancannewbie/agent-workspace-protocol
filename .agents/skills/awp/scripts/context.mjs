#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  getChangedCodeFiles,
  lstatSafe,
  parseArgs,
  parseTaskAndHandoff,
  readFileBufferChecked,
} from "./_shared.mjs";
import { auditMemories, recallMemoriesWithBudget } from "./memory.mjs";
import { getEvolutionStatus } from "./evolve.mjs";
import { inspectWorkspaceSummary, readUserProfile } from "./profile.mjs";
import { computeEffectiveVerifications, loadDeadEnds, loadState } from "./state.mjs";
import { consumeRecentUpdateNotice, triggerBackgroundAutoUpdate } from "./update.mjs";

const INDEX_MAX_LINES = 200;
const DEFAULT_MEMORY_BUDGET = 4000;

function readOptionalText(filePath) {
  const stat = lstatSafe(filePath);
  if (!stat || stat.isSymbolicLink() || !stat.isFile()) {
    return { exists: false, text: "" };
  }
  return { exists: true, text: readFileBufferChecked(filePath).text };
}

function countMemoryBodyFiles(memoryDir) {
  const stat = lstatSafe(memoryDir);
  if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) {
    return 0;
  }
  let count = 0;
  for (const entry of fs.readdirSync(memoryDir, { withFileTypes: true })) {
    if (entry.name === "INDEX.md") continue;
    if (!entry.name.toLowerCase().endsWith(".md")) continue;
    const subStat = lstatSafe(path.join(memoryDir, entry.name));
    if (subStat && !subStat.isSymbolicLink() && subStat.isFile()) {
      count++;
    }
  }
  return count;
}

function inspectGitWorktree(targetRoot) {
  const res = spawnSync("git", ["status", "--short", "--branch"], {
    cwd: targetRoot,
    encoding: "utf8",
  });
  if (res.error || res.status !== 0) {
    return {
      available: false,
      branch: null,
      dirty: false,
      changedFiles: [],
      totalChanged: 0,
    };
  }

  const lines = String(res.stdout || "")
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+$/, ""))
    .filter(Boolean);
  let branch = null;
  const changed = [];
  for (const line of lines) {
    if (line.startsWith("## ")) {
      branch = line.slice(3).trim();
      continue;
    }
    changed.push(line);
  }

  return {
    available: true,
    branch,
    dirty: changed.length > 0,
    changedFiles: changed.slice(0, 30),
    totalChanged: changed.length,
  };
}

function capIndexLines(indexText, maxLines = INDEX_MAX_LINES) {
  const normalized = String(indexText || "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length <= maxLines) {
    return { text: indexText, totalLines: lines.length, truncated: false };
  }
  const head = lines.slice(0, maxLines).join("\n").trimEnd();
  return {
    text: `${head}\n<!-- INDEX truncated: showing first ${maxLines}/${lines.length} lines -->\n`,
    totalLines: lines.length,
    truncated: true,
  };
}

export function buildContextData(targetRoot, opts = {}) {
  const absTarget = path.resolve(targetRoot);
  const wsPath = path.join(absTarget, ".awp", "workspace.json");
  const wsStat = lstatSafe(wsPath);
  if (!wsStat || wsStat.isSymbolicLink() || !wsStat.isFile()) {
    throw new Error(`未找到合法的 .awp/workspace.json: ${wsPath}`);
  }

  let workspace;
  try {
    workspace = JSON.parse(readFileBufferChecked(wsPath).text);
  } catch (err) {
    throw new Error(`.awp/workspace.json 解析失败: ${err.message}`);
  }

  const autopilotEnabled = workspace.autopilot !== false;
  const taskFile = readOptionalText(path.join(absTarget, ".awp", "TASK.md"));
  const handoffFile = readOptionalText(path.join(absTarget, ".awp", "HANDOFF.md"));
  const indexFile = readOptionalText(path.join(absTarget, ".awp", "memory", "INDEX.md"));
  const cappedIndex = capIndexLines(indexFile.text, INDEX_MAX_LINES);

  const parsedIds = parseTaskAndHandoff(taskFile.text, handoffFile.text);
  const memoryBodyFilesCount = countMemoryBodyFiles(path.join(absTarget, ".awp", "memory"));
  const git = inspectGitWorktree(absTarget);

  let stateObj = null;
  try {
    stateObj = loadState(absTarget);
  } catch {
    stateObj = null;
  }
  const activeTaskId = stateObj?.taskId || (parsedIds.taskId && parsedIds.taskId !== "无" ? parsedIds.taskId : null);
  let deadEnds = [];
  try {
    deadEnds = loadDeadEnds(absTarget, { taskId: activeTaskId });
  } catch {
    deadEnds = [];
  }
  let effectiveVer = null;
  try {
    effectiveVer = stateObj ? computeEffectiveVerifications(absTarget, stateObj) : null;
  } catch {
    effectiveVer = null;
  }
  const staleVerifications = effectiveVer ? effectiveVer.stale : [];
  const escalation = stateObj?.escalation?.required ? stateObj.escalation : null;

  let suspectMemories = [];
  let recalledMemories = [];
  let recalledTruncated = false;
  const memoryBudget = opts.memoryBudget ? Number(opts.memoryBudget) : DEFAULT_MEMORY_BUDGET;
  try {
    suspectMemories = auditMemories(absTarget, { update: false }).suspect;
    const changedCode = getChangedCodeFiles(absTarget);
    if (changedCode.length > 0) {
      const rec = recallMemoriesWithBudget(absTarget, { files: changedCode, maxChars: memoryBudget });
      recalledMemories = rec.matched;
      recalledTruncated = rec.truncated;
    }
  } catch {
    suspectMemories = [];
    recalledMemories = [];
    recalledTruncated = false;
  }

  let userProfile = null;
  try {
    userProfile = readUserProfile(opts.home || null);
  } catch {
    userProfile = null;
  }

  const linkedWorkspaces = [];
  if ((opts["with-links"] || opts.withLinks) && Array.isArray(workspace.links)) {
    for (const lk of workspace.links) {
      if (!lk || !lk.path) continue;
      const absLink = path.resolve(absTarget, lk.path);
      linkedWorkspaces.push({
        id: lk.id,
        role: lk.role || null,
        ...inspectWorkspaceSummary(absLink),
      });
    }
  }

  const stateSummary = stateObj
    ? {
        taskId: stateObj.taskId,
        status: stateObj.status,
        tier: stateObj.tier || "standard",
        totalSteps: (stateObj.steps || []).length,
        doneSteps: (stateObj.steps || []).filter((s) => s.status === "done").length,
        verificationsCount: (stateObj.verifications || []).length,
        staleCount: staleVerifications.length,
      }
    : null;

  let evolutionSummary = null;
  try {
    const evoDir = path.join(absTarget, ".awp", "evolution");
    if (fs.existsSync(evoDir)) {
      const evo = getEvolutionStatus(absTarget, { home: opts.home || null });
      if (evo.highRiskScopes.length > 0 || evo.pendingProposalsCount > 0) {
        evolutionSummary = {
          highRiskScopes: evo.highRiskScopes,
          pendingProposalsCount: evo.pendingProposalsCount,
          activeProposalsCount: evo.activeProposalsCount,
        };
      }
    }
  } catch {
    evolutionSummary = null;
  }

  const sections = {
    static: {
      projectId: workspace.projectId || null,
      protocolVersion: workspace.protocolVersion || null,
      autopilot: autopilotEnabled,
      localState: workspace.localState || "tracked",
      userProfile,
      memoryIndex: cappedIndex.text,
    },
    dynamic: {
      taskId: parsedIds.taskId,
      taskState: parsedIds.taskState,
      handoffId: parsedIds.handoffId,
      task: taskFile.text,
      handoff: handoffFile.text,
      escalation,
      deadEnds,
      staleVerifications,
      suspectMemories,
      recalledMemories,
      evolutionSummary,
      git,
      linkedWorkspaces,
    },
  };

  let updateNotice = null;
  try {
    updateNotice = consumeRecentUpdateNotice(opts.home || null, { markShown: false });
  } catch {
    updateNotice = null;
  }

  return {
    ok: true,
    target: absTarget,
    projectId: workspace.projectId || null,
    protocolVersion: workspace.protocolVersion || null,
    localState: workspace.localState || "tracked",
    autopilot: autopilotEnabled,
    autopilotExplicit: typeof workspace.autopilot === "boolean",
    taskId: parsedIds.taskId,
    taskState: parsedIds.taskState,
    handoffId: parsedIds.handoffId,
    task: taskFile.text,
    handoff: handoffFile.text,
    memoryIndex: cappedIndex.text,
    memoryIndexLines: cappedIndex.totalLines,
    memoryIndexTruncated: cappedIndex.truncated,
    memoryBodyFilesCount,
    memoryBodiesLoaded: false,
    suspectMemories,
    recalledMemories,
    recalledTruncated,
    deadEnds,
    escalation,
    staleVerifications,
    evolutionSummary,
    updateNotice,
    stateSummary,
    userProfile,
    linkedWorkspaces,
    git,
    sections,
  };
}

function formatContextText(payload, { cacheFriendly = false } = {}) {
  const lines = [];
  if (cacheFriendly) {
    lines.push("=== [STATIC PREFIX · Prompt Cache Friendly] ===");
    lines.push(
      `AWP Project: ${payload.projectId || "未知"} (protocol=${payload.protocolVersion}, autopilot=${payload.autopilot ? "on" : "off"}, localState=${payload.localState})`,
    );
    if (payload.userProfile && (payload.userProfile.preferences.length > 0 || payload.userProfile.redlines.length > 0)) {
      lines.push(`个人大脑偏好 (${payload.userProfile.language}):`);
      if (payload.userProfile.preferences.length > 0) lines.push(`- 偏好: ${payload.userProfile.preferences.join("；")}`);
      if (payload.userProfile.redlines.length > 0) lines.push(`- 红线: ${payload.userProfile.redlines.join("；")}`);
    }
    lines.push("\n--- .awp/memory/INDEX.md ---");
    lines.push(payload.memoryIndex.trimEnd() || "(缺失)");
    lines.push("\n=== [DYNAMIC SUFFIX · Session State] ===");
  } else {
    lines.push(`AWP Context (${payload.projectId || "未知"})`);
  }

  if (payload.updateNotice) {
    lines.push(`[AWP Auto-Update] ${payload.updateNotice}`);
  }
  if (payload.escalation) {
    lines.push(
      `[ESCALATION 熔断挂起 · 需高阶智能体介入] reason=${payload.escalation.reason}, step=${payload.escalation.stepId || "无"} -> 排查后运行 awp verify resolve`,
    );
  }
  if (payload.deadEnds.length > 0) {
    lines.push(`[DEAD-ENDS 已否决路径 · 禁止重踩] (共 ${payload.deadEnds.length} 条):`);
    for (const de of payload.deadEnds) {
      lines.push(`  * [${de.id}] 方案="${de.approach}" => 失败原因: ${de.reason} | ${de.avoidRule}`);
    }
  }
  if (payload.staleVerifications.length > 0) {
    lines.push(`[STALE 证据已失效 · 代码已变更需重验] (${payload.staleVerifications.length} 条):`);
    for (const sv of payload.staleVerifications) {
      lines.push(`  * ${sv.stepId || "任务"}: \`${sv.cmd}\` (原 tree=${String(sv.treeHash || "").slice(0, 8)} 已过期)`);
    }
  }
  if (payload.suspectMemories.length > 0) {
    lines.push(`[MEMORY-SUSPECT 记忆疑似过期 · 锚定代码已变更] (${payload.suspectMemories.length} 条):`);
    for (const sm of payload.suspectMemories) {
      lines.push(`  * ${sm.relPath}: ${sm.issues.map((i) => `${i.anchor}(${i.reason})`).join(", ")}`);
    }
  }
  if (payload.evolutionSummary) {
    if (payload.evolutionSummary.highRiskScopes.length > 0) {
      lines.push(
        `[EVOLUTION 高风险目录] ${payload.evolutionSummary.highRiskScopes.map((s) => `${s.scope}(${s.level}:${s.score})`).join(", ")}`,
      );
    }
    if (payload.evolutionSummary.pendingProposalsCount > 0) {
      lines.push(
        `[EVOLUTION 待审提案] 共 ${payload.evolutionSummary.pendingProposalsCount} 条（运行 awp evolve list 审阅）`,
      );
    }
  }

  lines.push(
    `- autopilot: ${payload.autopilot ? "on" : "off"}${payload.autopilotExplicit ? "" : " (default)"}, task: ${payload.taskId || "未知"} (${payload.taskState || "未知"}), handoff: ${payload.handoffId || "未知"}`,
  );
  lines.push(
    `- memoryBodiesLoaded: false (共 ${payload.memoryBodyFilesCount} 个记忆正文文件未展开，仅读取 INDEX.md${payload.memoryIndexTruncated ? ` [已截断至前 ${INDEX_MAX_LINES}/${payload.memoryIndexLines} 行]` : ""}；按需单点读取)`,
  );
  if (payload.git.available) {
    const gitSummary = payload.git.dirty
      ? `dirty (${payload.git.totalChanged} 项变更: ${payload.git.changedFiles.slice(0, 8).join("; ")}${payload.git.totalChanged > 8 ? " ..." : ""})`
      : "clean";
    lines.push(`- git (${payload.git.branch || "HEAD"}): ${gitSummary}`);
  } else {
    lines.push("- git: unavailable");
  }
  lines.push("\n--- .awp/TASK.md ---");
  lines.push(payload.task.trimEnd() || "(缺失)");
  lines.push("\n--- .awp/HANDOFF.md ---");
  lines.push(payload.handoff.trimEnd() || "(缺失)");
  if (!cacheFriendly) {
    lines.push("\n--- .awp/memory/INDEX.md ---");
    lines.push(payload.memoryIndex.trimEnd() || "(缺失)");
  }
  if (payload.recalledMemories.length > 0) {
    lines.push(`\n--- 按变更路径精准召回记忆 (${payload.recalledMemories.length}${payload.recalledTruncated ? ", 已按预算截断" : ""}) ---`);
    for (const rm of payload.recalledMemories) {
      lines.push(`* ${rm.relPath} [${rm.matchedBy.join(", ")}]:\n${rm.body}`);
    }
  }
  if (!cacheFriendly && payload.userProfile && (payload.userProfile.preferences.length > 0 || payload.userProfile.redlines.length > 0)) {
    lines.push(`\n--- 个人大脑偏好 (${payload.userProfile.language}) ---`);
    if (payload.userProfile.preferences.length > 0) lines.push(`- 偏好: ${payload.userProfile.preferences.join("；")}`);
    if (payload.userProfile.redlines.length > 0) lines.push(`- 红线: ${payload.userProfile.redlines.join("；")}`);
  }
  if (payload.linkedWorkspaces.length > 0) {
    lines.push(`\n--- 关联仓库摘要 (${payload.linkedWorkspaces.length}) ---`);
    for (const lw of payload.linkedWorkspaces) {
      lines.push(`- [${lw.id}${lw.role ? `:${lw.role}` : ""}] ${lw.exists ? `${lw.taskId} (${lw.taskState})` : "MISSING"} -> ${lw.path}`);
    }
  }
  return lines.join("\n");
}

function main() {
  const { opts } = parseArgs(process.argv.slice(2), new Set(["target", "home", "memory-budget"]));
  const targetRoot = path.resolve(opts.target || process.cwd());

  let payload;
  try {
    payload = buildContextData(targetRoot, {
      home: opts.home || null,
      withLinks: Boolean(opts["with-links"]),
      memoryBudget: opts["memory-budget"] ? Number(opts["memory-budget"]) : DEFAULT_MEMORY_BUDGET,
    });
    if (!opts["no-auto-update"]) {
      if (payload.updateNotice) {
        consumeRecentUpdateNotice(opts.home || null, { markShown: true });
      }
      triggerBackgroundAutoUpdate(targetRoot, { home: opts.home || null });
    }
  } catch (err) {
    if (opts.json) {
      console.log(JSON.stringify({ ok: false, error: err.message }, null, 2));
    } else {
      console.error(`ERROR: ${err.message}`);
    }
    process.exit(1);
  }

  if (opts.json) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  console.log(formatContextText(payload, { cacheFriendly: Boolean(opts["cache-friendly"]) }));
}

const isEntry =
  process.argv[1] &&
  fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isEntry) {
  main();
}
