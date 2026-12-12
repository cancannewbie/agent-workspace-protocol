#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  getChangedCodeFiles,
  lstatSafe,
  parseArgs,
  parseTaskAndHandoff,
  readFileBufferChecked,
} from "./_shared.mjs";
import { auditMemories, recallMemories } from "./memory.mjs";
import { inspectWorkspaceSummary, readUserProfile } from "./profile.mjs";
import { computeEffectiveVerifications, loadDeadEnds, loadState } from "./state.mjs";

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

function main() {
  const { opts } = parseArgs(process.argv.slice(2), new Set(["target", "home"]));
  const targetRoot = path.resolve(opts.target || process.cwd());

  const wsPath = path.join(targetRoot, ".awp", "workspace.json");
  const wsStat = lstatSafe(wsPath);
  if (!wsStat || wsStat.isSymbolicLink() || !wsStat.isFile()) {
    console.error(`ERROR: 未找到合法的 .awp/workspace.json: ${wsPath}`);
    process.exit(1);
  }

  let workspace;
  try {
    workspace = JSON.parse(readFileBufferChecked(wsPath).text);
  } catch (err) {
    console.error(`ERROR: .awp/workspace.json 解析失败: ${err.message}`);
    process.exit(1);
  }

  const autopilotEnabled = workspace.autopilot !== false;
  const taskFile = readOptionalText(path.join(targetRoot, ".awp", "TASK.md"));
  const handoffFile = readOptionalText(path.join(targetRoot, ".awp", "HANDOFF.md"));
  const indexFile = readOptionalText(path.join(targetRoot, ".awp", "memory", "INDEX.md"));

  const parsedIds = parseTaskAndHandoff(taskFile.text, handoffFile.text);
  const memoryBodyFilesCount = countMemoryBodyFiles(path.join(targetRoot, ".awp", "memory"));
  const git = inspectGitWorktree(targetRoot);

  let stateObj = null;
  try {
    stateObj = loadState(targetRoot);
  } catch {
    stateObj = null;
  }
  const activeTaskId = stateObj?.taskId || (parsedIds.taskId && parsedIds.taskId !== "无" ? parsedIds.taskId : null);
  let deadEnds = [];
  try {
    deadEnds = loadDeadEnds(targetRoot, { taskId: activeTaskId });
  } catch {
    deadEnds = [];
  }
  const effectiveVer = stateObj ? computeEffectiveVerifications(targetRoot, stateObj) : null;
  const staleVerifications = effectiveVer ? effectiveVer.stale : [];
  const escalation = stateObj?.escalation?.required ? stateObj.escalation : null;

  let suspectMemories = [];
  let recalledMemories = [];
  try {
    suspectMemories = auditMemories(targetRoot, { update: false }).suspect;
    const changedCode = getChangedCodeFiles(targetRoot);
    if (changedCode.length > 0) {
      recalledMemories = recallMemories(targetRoot, { files: changedCode });
    }
  } catch {
    suspectMemories = [];
    recalledMemories = [];
  }

  let userProfile = null;
  try {
    userProfile = readUserProfile(opts.home || null);
  } catch {
    userProfile = null;
  }

  const linkedWorkspaces = [];
  if (opts["with-links"] && Array.isArray(workspace.links)) {
    for (const lk of workspace.links) {
      if (!lk || !lk.path) continue;
      const absLink = path.resolve(targetRoot, lk.path);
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

  const payload = {
    ok: true,
    target: targetRoot,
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
    memoryIndex: indexFile.text,
    memoryBodyFilesCount,
    memoryBodiesLoaded: false,
    suspectMemories,
    recalledMemories,
    deadEnds,
    escalation,
    staleVerifications,
    stateSummary,
    userProfile,
    linkedWorkspaces,
    git,
  };

  if (opts.json) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  console.log(`AWP Context (${payload.projectId || "未知"})`);
  if (escalation) {
    console.log(
      `[ESCALATION 熔断挂起 · 需高阶智能体介入] reason=${escalation.reason}, step=${escalation.stepId || "无"} -> 排查后运行 awp verify resolve`,
    );
  }
  if (deadEnds.length > 0) {
    console.log(`[DEAD-ENDS 已否决路径 · 禁止重踩] (共 ${deadEnds.length} 条):`);
    for (const de of deadEnds) {
      console.log(`  * [${de.id}] 方案="${de.approach}" => 失败原因: ${de.reason} | ${de.avoidRule}`);
    }
  }
  if (staleVerifications.length > 0) {
    console.log(`[STALE 证据已失效 · 代码已变更需重验] (${staleVerifications.length} 条):`);
    for (const sv of staleVerifications) {
      console.log(`  * ${sv.stepId || "任务"}: \`${sv.cmd}\` (原 tree=${String(sv.treeHash || "").slice(0, 8)} 已过期)`);
    }
  }
  if (suspectMemories.length > 0) {
    console.log(`[MEMORY-SUSPECT 记忆疑似过期 · 锚定代码已变更] (${suspectMemories.length} 条):`);
    for (const sm of suspectMemories) {
      console.log(`  * ${sm.relPath}: ${sm.issues.map((i) => `${i.anchor}(${i.reason})`).join(", ")}`);
    }
  }
  console.log(
    `- autopilot: ${autopilotEnabled ? "on" : "off"}${payload.autopilotExplicit ? "" : " (default)"}, task: ${payload.taskId || "未知"} (${payload.taskState || "未知"}), handoff: ${payload.handoffId || "未知"}`,
  );
  console.log(
    `- memoryBodiesLoaded: false (共 ${memoryBodyFilesCount} 个记忆正文文件未展开，仅读取 INDEX.md；按需单点读取)`,
  );
  if (git.available) {
    const gitSummary = git.dirty
      ? `dirty (${git.totalChanged} 项变更: ${git.changedFiles.slice(0, 8).join("; ")}${git.totalChanged > 8 ? " ..." : ""})`
      : "clean";
    console.log(`- git (${git.branch || "HEAD"}): ${gitSummary}`);
  } else {
    console.log("- git: unavailable");
  }
  console.log("\n--- .awp/TASK.md ---");
  console.log(taskFile.text.trimEnd() || "(缺失)");
  console.log("\n--- .awp/HANDOFF.md ---");
  console.log(handoffFile.text.trimEnd() || "(缺失)");
  console.log("\n--- .awp/memory/INDEX.md ---");
  console.log(indexFile.text.trimEnd() || "(缺失)");
  if (recalledMemories.length > 0) {
    console.log(`\n--- 按变更路径精准召回记忆 (${recalledMemories.length}) ---`);
    for (const rm of recalledMemories) {
      console.log(`* ${rm.relPath} [${rm.matchedBy.join(", ")}]:\n${rm.body}`);
    }
  }
  if (userProfile && (userProfile.preferences.length > 0 || userProfile.redlines.length > 0)) {
    console.log(`\n--- 个人大脑偏好 (${userProfile.language}) ---`);
    if (userProfile.preferences.length > 0) console.log(`- 偏好: ${userProfile.preferences.join("；")}`);
    if (userProfile.redlines.length > 0) console.log(`- 红线: ${userProfile.redlines.join("；")}`);
  }
  if (linkedWorkspaces.length > 0) {
    console.log(`\n--- 关联仓库摘要 (${linkedWorkspaces.length}) ---`);
    for (const lw of linkedWorkspaces) {
      console.log(`- [${lw.id}${lw.role ? `:${lw.role}` : ""}] ${lw.exists ? `${lw.taskId} (${lw.taskState})` : "MISSING"} -> ${lw.path}`);
    }
  }
}

main();
