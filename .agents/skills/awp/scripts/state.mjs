#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  VALID_TASK_STATES,
  appendJsonl,
  computeCodeTreeHash,
  getChangedCodeFiles,
  lstatSafe,
  parseArgs,
  parseTaskAndHandoff,
  readFileBufferChecked,
  readJsonl,
  sha256Buffer,
  sha256Text,
  writeUtf8NoBom,
} from "./_shared.mjs";
import { recordSignal } from "./evolve.mjs";

const VALID_STEP_STATUSES = new Set(["pending", "in_progress", "done", "blocked"]);
const VALID_TIERS = new Set(["high", "standard", "mechanical"]);
const VALID_STEP_TRUST = new Set(["claimed", "attested", "human-locked"]);

export function getStatePath(targetRoot) {
  return path.join(path.resolve(targetRoot), ".awp", "state.json");
}

export function getJournalPath(targetRoot) {
  return path.join(path.resolve(targetRoot), ".awp", "journal.jsonl");
}

export function getDeadEndsPath(targetRoot) {
  return path.join(path.resolve(targetRoot), ".awp", "dead-ends.jsonl");
}

export function loadState(targetRoot) {
  const statePath = getStatePath(targetRoot);
  const stat = lstatSafe(statePath);
  if (!stat || stat.isSymbolicLink() || !stat.isFile()) {
    return null;
  }
  const parsed = JSON.parse(readFileBufferChecked(statePath).text);
  if (!parsed || typeof parsed !== "object") {
    throw new Error(`.awp/state.json 格式无效`);
  }
  return parsed;
}

export function appendJournal(targetRoot, event) {
  const record = {
    ts: new Date().toISOString(),
    ...event,
  };
  appendJsonl(getJournalPath(targetRoot), record);
  return record;
}

export function loadDeadEnds(targetRoot, { taskId = null, includeAll = false } = {}) {
  const rows = readJsonl(getDeadEndsPath(targetRoot));
  if (includeAll || !taskId) {
    return rows;
  }
  return rows.filter((r) => !r.taskId || r.taskId === taskId || r.taskId === "global");
}

export function computeEffectiveVerifications(targetRoot, state, currentTreeHash = null) {
  if (!state || !Array.isArray(state.verifications)) {
    return { currentTreeHash: currentTreeHash || computeCodeTreeHash(targetRoot), items: [], stale: [] };
  }
  const activeTreeHash = currentTreeHash || computeCodeTreeHash(targetRoot);
  const items = state.verifications.map((v) => {
    let effectiveTrust = v.trust || "attested";
    if (v.trust === "attested" && v.treeHash && v.treeHash !== activeTreeHash) {
      effectiveTrust = "stale";
    }
    return {
      ...v,
      effectiveTrust,
      stale: effectiveTrust === "stale",
    };
  });
  const stale = items.filter((v) => v.stale);
  return { currentTreeHash: activeTreeHash, items, stale };
}

export function renderTaskMarkdown(state) {
  const lines = [
    "# 当前任务",
    "",
    `- ID：${state.taskId}`,
    `- 状态：${state.status}`,
    `- 目标与范围：${state.goal}`,
    "- 执行清单：",
  ];

  if (!Array.isArray(state.steps) || state.steps.length === 0) {
    lines.push("  - [ ] 待拆解执行步骤");
  } else {
    for (const step of state.steps) {
      const checked = step.status === "done" ? "x" : " ";
      const meta = [];
      if (step.status === "blocked") meta.push("阻塞");
      if (step.status === "in_progress") meta.push("进行中");
      if (step.tier && step.tier !== "standard") meta.push(`tier=${step.tier}`);
      if (Array.isArray(step.filesWhitelist) && step.filesWhitelist.length > 0) {
        meta.push(`白名单=${step.filesWhitelist.join(",")}`);
      }
      if (step.trust === "human-locked") meta.push("human-locked");
      const suffix = meta.length > 0 ? `（${meta.join("；")}）` : "";
      lines.push(`  - [${checked}] \`${step.id}\` ${step.title}${suffix}`);
    }
  }

  lines.push("- 验收条件及验证方式：");
  if (!Array.isArray(state.acceptance) || state.acceptance.length === 0) {
    lines.push("  1. 按执行清单逐项验证通过并更新交接。");
  } else {
    state.acceptance.forEach((acc, idx) => {
      lines.push(`  ${idx + 1}. ${acc}`);
    });
  }

  return `${lines.join("\n")}\n`;
}

export function renderHandoffMarkdown(targetRoot, state, deadEnds, effectiveResult) {
  const steps = Array.isArray(state.steps) ? state.steps : [];
  const doneCount = steps.filter((s) => s.status === "done").length;
  const changedFiles = getChangedCodeFiles(targetRoot);
  const changedSummary =
    changedFiles.length > 0
      ? `工作树改动 (${changedFiles.length}): ${changedFiles.slice(0, 6).join(", ")}${changedFiles.length > 6 ? " ..." : ""}`
      : "工作树暂无未提交代码改动";
  const progressText = `已完成 ${doneCount}/${steps.length} 项清单；${changedSummary}`;

  const verItems = effectiveResult?.items || [];
  let verifyText = "未验证";
  if (verItems.length > 0) {
    const recent = verItems.slice(-3).map((v) => {
      const tag = v.effectiveTrust || v.trust;
      const scope = v.stepId ? `${v.stepId}:` : "";
      return `${scope}\`${v.cmd}\` exit=${v.exitCode} [${tag}]`;
    });
    verifyText = recent.join("；");
  }

  const pendingSteps = steps.filter((s) => s.status !== "done");
  const blockers = [];
  if (state.escalation && state.escalation.required) {
    blockers.push(`熔断挂起 (${state.escalation.reason} @ ${state.escalation.stepId || state.taskId})`);
  }
  if (deadEnds && deadEnds.length > 0) {
    blockers.push(`已记录 ${deadEnds.length} 条已否决路径（dead-ends）禁止重踩`);
  }
  if (pendingSteps.length > 0) {
    blockers.push(`剩余步骤: ${pendingSteps.map((s) => s.id).join(", ")}`);
  }
  const blockerText = blockers.length > 0 ? blockers.join("；") : "无";

  let nextText;
  if (state.escalation && state.escalation.required) {
    nextText = `先由高阶智能体排查熔断原因（${state.escalation.reason}），解卡后运行 \`awp verify resolve\` 继续执行`;
  } else if (state.status === "已完成") {
    nextText = "全部清单已完成，复核验收后可归档任务";
  } else {
    const nextStep =
      steps.find((s) => s.status === "in_progress") ||
      steps.find((s) => s.status === "blocked") ||
      steps.find((s) => s.status === "pending");
    nextText = nextStep ? `执行 \`${nextStep.id}\` ${nextStep.title}` : "补充执行清单并验证";
  }

  const lines = [
    "# 任务交接",
    "",
    `- 任务 ID：${state.taskId}`,
    `- 实际进度与相关文件：${progressText}`,
    `- 验证及结果：${verifyText}`,
    `- 未完成项及阻塞：${blockerText}`,
    `- 下一步：${nextText}`,
  ];
  return `${lines.join("\n")}\n`;
}

export function detectMarkdownDrift(targetRoot, state) {
  const awpDir = path.join(path.resolve(targetRoot), ".awp");
  const hashes = state?.renderedHashes || null;
  if (!hashes) {
    return { driftDetected: false, driftedFiles: [], hashes: null };
  }
  const driftedFiles = [];
  const taskPath = path.join(awpDir, "TASK.md");
  const handoffPath = path.join(awpDir, "HANDOFF.md");
  if (hashes.taskMd && fs.existsSync(taskPath)) {
    const diskHash = sha256Text(readFileBufferChecked(taskPath).text);
    if (diskHash !== hashes.taskMd) driftedFiles.push(".awp/TASK.md");
  }
  if (hashes.handoffMd && fs.existsSync(handoffPath)) {
    const diskHash = sha256Text(readFileBufferChecked(handoffPath).text);
    if (diskHash !== hashes.handoffMd) driftedFiles.push(".awp/HANDOFF.md");
  }
  return { driftDetected: driftedFiles.length > 0, driftedFiles, hashes };
}

export function captureChangedFilesBaseline(targetRoot) {
  const absRoot = path.resolve(targetRoot);
  const changed = getChangedCodeFiles(absRoot);
  const baseline = {};
  for (const rel of changed) {
    const full = path.resolve(absRoot, ...rel.split("/"));
    const st = lstatSafe(full);
    if (st && !st.isSymbolicLink() && st.isFile()) {
      baseline[rel] = sha256Buffer(fs.readFileSync(full));
    } else {
      baseline[rel] = null;
    }
  }
  return baseline;
}

export function saveStateAndRender(targetRoot, state, { detectDrift = false } = {}) {
  const awpDir = path.join(path.resolve(targetRoot), ".awp");
  if (!fs.existsSync(awpDir)) {
    throw new Error(`目标目录尚未初始化 AWP 工作区: ${targetRoot}`);
  }
  const deadEnds = loadDeadEnds(targetRoot, { taskId: state.taskId });
  const effective = computeEffectiveVerifications(targetRoot, state);
  const taskPath = path.join(awpDir, "TASK.md");
  const handoffPath = path.join(awpDir, "HANDOFF.md");

  let driftedFiles = [];
  if (detectDrift && state.renderedHashes) {
    driftedFiles = detectMarkdownDrift(targetRoot, state).driftedFiles;
  }

  const nextTaskMd = renderTaskMarkdown(state);
  const nextHandoffMd = renderHandoffMarkdown(targetRoot, state, deadEnds, effective);
  const nextHashes = { ...(state.renderedHashes || {}) };

  if (!driftedFiles.includes(".awp/TASK.md")) {
    writeUtf8NoBom(taskPath, nextTaskMd);
    nextHashes.taskMd = sha256Text(nextTaskMd);
  }
  if (!driftedFiles.includes(".awp/HANDOFF.md")) {
    writeUtf8NoBom(handoffPath, nextHandoffMd);
    nextHashes.handoffMd = sha256Text(nextHandoffMd);
  }

  state.renderedHashes = nextHashes;
  state.updatedAt = new Date().toISOString();
  writeUtf8NoBom(getStatePath(targetRoot), `${JSON.stringify(state, null, 2)}\n`);

  if (driftedFiles.length > 0) {
    appendJournal(targetRoot, {
      type: "render.drift_detected",
      taskId: state.taskId,
      driftedFiles,
    });
  }

  return {
    state,
    effective,
    deadEnds,
    driftDetected: driftedFiles.length > 0,
    driftedFiles,
  };
}

function getHeadCommit(targetRoot) {
  const res = spawnSync("git", ["rev-parse", "--verify", "HEAD"], {
    cwd: targetRoot,
    encoding: "utf8",
  });
  if (res.error || res.status !== 0) return null;
  return res.stdout.trim() || null;
}

function splitPipeList(raw) {
  if (!raw || !String(raw).trim()) return [];
  return String(raw)
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizeStepContract(rawStep, index, existingStep = null) {
  const id = String(rawStep.id || `S${index + 1}`).trim();
  const title = String(rawStep.title || "").trim();
  if (!title) {
    throw new Error(`步骤 ${id} 缺少 title`);
  }
  const tier = rawStep.tier ? String(rawStep.tier).trim() : existingStep?.tier || "standard";
  if (!VALID_TIERS.has(tier)) {
    throw new Error(`步骤 ${id} tier 无效 "${tier}"（可选: high | standard | mechanical）`);
  }
  const status = rawStep.status ? String(rawStep.status).trim() : existingStep?.status || "pending";
  if (!VALID_STEP_STATUSES.has(status)) {
    throw new Error(`步骤 ${id} status 无效 "${status}"`);
  }
  const whitelist = Array.isArray(rawStep.filesWhitelist)
    ? rawStep.filesWhitelist.map((s) => String(s).trim().replace(/\\/g, "/")).filter(Boolean)
    : existingStep?.filesWhitelist || [];
  const maxRetries =
    rawStep.maxRetries !== undefined
      ? Number(rawStep.maxRetries)
      : existingStep?.maxRetries || 2;
  if (!Number.isInteger(maxRetries) || maxRetries < 1) {
    throw new Error(`步骤 ${id} maxRetries 必须为 >= 1 的整数`);
  }
  return {
    id,
    title,
    status,
    tier,
    filesWhitelist: whitelist,
    verifyCmd: rawStep.verifyCmd !== undefined ? rawStep.verifyCmd : existingStep?.verifyCmd || null,
    maxRetries,
    failCount: existingStep?.failCount || 0,
    trust: rawStep.trust || existingStep?.trust || "claimed",
    note: rawStep.note !== undefined ? rawStep.note : existingStep?.note || null,
    ownerAgent: rawStep.ownerAgent !== undefined ? rawStep.ownerAgent : existingStep?.ownerAgent || null,
    baselineHashes: rawStep.baselineHashes !== undefined ? rawStep.baselineHashes : existingStep?.baselineHashes || null,
    updatedAt: new Date().toISOString(),
  };
}

export function taskStart(targetRoot, opts = {}) {
  const taskId = String(opts.id || "").trim();
  const goal = String(opts.goal || "").trim();
  if (!taskId || !goal) {
    throw new Error("task start 必须提供 --id <TASK_ID> 与 --goal <目标>");
  }

  const existing = loadState(targetRoot);
  if (existing && existing.taskId !== taskId && existing.status === "进行中" && !opts.force) {
    throw new Error(`当前存在进行中任务 "${existing.taskId}"，请先完成/归档或传 --force 覆盖。`);
  }

  const tier = opts.tier ? String(opts.tier).trim() : "standard";
  if (!VALID_TIERS.has(tier)) {
    throw new Error(`无效 tier "${tier}"（可选: high | standard | mechanical）`);
  }

  const stepTitles = splitPipeList(opts.steps);
  const steps = (stepTitles.length > 0 ? stepTitles : [goal]).map((title, idx) =>
    normalizeStepContract({ id: `S${idx + 1}`, title, tier, ownerAgent: opts.agent || null }, idx),
  );
  const acceptance = splitPipeList(opts.acceptance);

  const state = {
    schemaVersion: 1,
    taskId,
    status: "进行中",
    goal,
    acceptance: acceptance.length > 0 ? acceptance : ["全部执行清单完成且通过验证"],
    baseCommit: getHeadCommit(targetRoot),
    tier,
    ownerAgent: opts.agent || null,
    steps,
    verifications: [],
    escalation: null,
    updatedAt: new Date().toISOString(),
  };

  appendJournal(targetRoot, {
    type: "task.started",
    taskId,
    agent: opts.agent || null,
    goal,
    stepsCount: steps.length,
  });
  const saved = saveStateAndRender(targetRoot, state);
  return { ok: true, state: saved.state };
}

export function taskPlan(targetRoot, opts = {}) {
  const state = loadState(targetRoot);
  if (!state) {
    throw new Error("未找到 .awp/state.json，请先运行 awp task start");
  }
  const rawArg = opts["steps-json"] || opts.stepsJson;
  if (!rawArg) {
    throw new Error("task plan 必须提供 --steps-json <JSON或@文件路径>");
  }
  const jsonText =
    typeof rawArg === "string" && rawArg.startsWith("@")
      ? readFileBufferChecked(path.resolve(targetRoot, rawArg.slice(1))).text
      : rawArg;
  const parsedSteps = typeof jsonText === "string" ? JSON.parse(jsonText) : jsonText;
  if (!Array.isArray(parsedSteps) || parsedSteps.length === 0) {
    throw new Error("--steps-json 必须是非空 JSON 数组");
  }

  const existingMap = new Map((state.steps || []).map((s) => [s.id, s]));
  for (let i = 0; i < parsedSteps.length; i++) {
    const id = String(parsedSteps[i].id || `S${i + 1}`).trim();
    const prev = existingMap.get(id);
    if (prev && prev.trust === "human-locked" && !opts["force-unlock"] && !opts.forceUnlock) {
      throw new Error(`步骤 ${id} 处于 human-locked 保护状态，禁止模型覆盖（需传 --force-unlock）。`);
    }
  }

  state.steps = parsedSteps.map((s, idx) => {
    const id = String(s.id || `S${idx + 1}`).trim();
    return normalizeStepContract(s, idx, existingMap.get(id) || null);
  });

  appendJournal(targetRoot, {
    type: "task.planned",
    taskId: state.taskId,
    agent: opts.agent || null,
    stepsCount: state.steps.length,
  });
  const saved = saveStateAndRender(targetRoot, state);
  return { ok: true, state: saved.state };
}

export function taskStep(targetRoot, opts = {}) {
  const state = loadState(targetRoot);
  if (!state) {
    throw new Error("未找到 .awp/state.json，请先运行 awp task start");
  }
  const stepId = String(opts.id || opts.stepId || "").trim();
  const nextStatus = String(opts.status || "").trim();
  if (!stepId || !nextStatus) {
    throw new Error("task step 必须提供 --id <步骤ID> 与 --status <pending|in_progress|done|blocked>");
  }
  if (!VALID_STEP_STATUSES.has(nextStatus)) {
    throw new Error(`无效步骤状态 "${nextStatus}"`);
  }
  if (opts.trust && !VALID_STEP_TRUST.has(opts.trust)) {
    throw new Error(`无效 trust "${opts.trust}"`);
  }

  const step = (state.steps || []).find((s) => s.id === stepId);
  if (!step) {
    throw new Error(`未找到步骤 "${stepId}"`);
  }
  if (step.trust === "human-locked" && !opts["force-unlock"] && !opts.forceUnlock) {
    throw new Error(`步骤 ${stepId} 已被人工锁定 (human-locked)，禁止模型改写（如确需人工解锁请传 --force-unlock）。`);
  }

  step.status = nextStatus;
  if (nextStatus === "in_progress") {
    step.baselineHashes = captureChangedFilesBaseline(targetRoot);
  }
  if (opts.note !== undefined) step.note = opts.note;
  if (opts.trust) step.trust = opts.trust;
  if (opts.agent) step.ownerAgent = opts.agent;
  step.updatedAt = new Date().toISOString();

  if (nextStatus === "blocked") {
    state.status = "阻塞";
  } else if (state.status === "阻塞" && (!state.escalation || !state.escalation.required)) {
    state.status = "进行中";
  }

  appendJournal(targetRoot, {
    type: "step.updated",
    taskId: state.taskId,
    stepId,
    status: nextStatus,
    trust: step.trust,
    agent: opts.agent || null,
    note: opts.note || null,
  });
  const saved = saveStateAndRender(targetRoot, state);
  return { ok: true, step, state: saved.state };
}

export function taskComplete(targetRoot, opts = {}) {
  const state = loadState(targetRoot);
  if (!state) {
    throw new Error("未找到 .awp/state.json，请先运行 awp task start");
  }
  if (state.escalation && state.escalation.required) {
    throw new Error(`任务处于熔断挂起状态 (${state.escalation.reason})，请先运行 awp verify resolve 解卡。`);
  }

  const force = Boolean(opts.force);
  const strict = Boolean(opts.strict);
  const effective = computeEffectiveVerifications(targetRoot, state);

  if (!force) {
    const items = effective.items || [];
    const freshAttestedCount = items.filter(
      (v) => v.effectiveTrust === "attested" || v.effectiveTrust === "human-locked",
    ).length;
    const lastVer = items.length > 0 ? items[items.length - 1] : null;
    if (lastVer && lastVer.effectiveTrust === "failed") {
      throw new Error(
        `最近一次验证 "${lastVer.cmd}" 未通过 (exit=${lastVer.exitCode})，请修复并重验后再标记完成（或传 --force）。`,
      );
    }
    if (effective.stale.length > 0 && freshAttestedCount === 0) {
      throw new Error(
        `存在 ${effective.stale.length} 条已失效 (stale) 的验证证据且当前代码树尚无有效 attested 验证，请先复跑验证（或传 --force 强制完成）。`,
      );
    }
    if (strict) {
      const incomplete = (state.steps || []).filter((s) => s.status !== "done");
      if (incomplete.length > 0) {
        throw new Error(`严格完成模式要求所有步骤为 done，当前未完成: ${incomplete.map((s) => s.id).join(", ")}`);
      }
      if (freshAttestedCount === 0) {
        throw new Error("严格完成模式要求至少 1 条有效非 stale 的 attested 验证证据。");
      }
    }
  }

  for (const s of state.steps || []) {
    if (s.status !== "done") {
      s.status = "done";
      s.updatedAt = new Date().toISOString();
    }
  }
  state.status = "已完成";
  appendJournal(targetRoot, {
    type: "task.completed",
    taskId: state.taskId,
    agent: opts.agent || null,
    note: opts.note || null,
    forced: force,
  });
  const saved = saveStateAndRender(targetRoot, state);
  return { ok: true, state: saved.state };
}

export function taskSync(targetRoot) {
  const state = loadState(targetRoot);
  if (!state) {
    throw new Error("未找到 .awp/state.json");
  }
  const drift = detectMarkdownDrift(targetRoot, state);
  return {
    ok: true,
    taskId: state.taskId,
    driftDetected: drift.driftDetected,
    driftedFiles: drift.driftedFiles,
    hasBaselineHashes: Boolean(drift.hashes),
  };
}

export function deadendAdd(targetRoot, opts = {}) {
  const approach = String(opts.approach || "").trim();
  const reason = String(opts.reason || "").trim();
  if (!approach || !reason) {
    throw new Error("deadend add 必须提供 --approach <尝试方案> 与 --reason <失败原因>");
  }

  const state = loadState(targetRoot);
  const taskId = opts.global
    ? "global"
    : (() => {
        if (state?.taskId) return state.taskId;
        const taskPath = path.join(targetRoot, ".awp", "TASK.md");
        const handoffPath = path.join(targetRoot, ".awp", "HANDOFF.md");
        const tTxt = fs.existsSync(taskPath) ? readFileBufferChecked(taskPath).text : "";
        const hTxt = fs.existsSync(handoffPath) ? readFileBufferChecked(handoffPath).text : "";
        const parsed = parseTaskAndHandoff(tTxt, hTxt);
        return parsed.taskId && parsed.taskId !== "无" ? parsed.taskId : "global";
      })();

  const files = opts.files
    ? (Array.isArray(opts.files) ? opts.files : String(opts.files).split(","))
        .map((s) => String(s).trim().replace(/\\/g, "/"))
        .filter(Boolean)
    : [];

  const entry = {
    id: `DE-${Date.now().toString(36)}`,
    ts: new Date().toISOString(),
    taskId,
    approach,
    reason,
    evidence: opts.evidence ? String(opts.evidence).trim() : null,
    files,
    avoidRule: opts.avoid ? String(opts.avoid).trim() : `禁止再次尝试方案: ${approach}`,
    agent: opts.agent || null,
  };

  appendJsonl(getDeadEndsPath(targetRoot), entry);
  if (fs.existsSync(path.join(targetRoot, ".awp"))) {
    appendJournal(targetRoot, {
      type: "deadend.recorded",
      taskId,
      deadEndId: entry.id,
      approach,
      agent: opts.agent || null,
    });
  }
  if (state) {
    saveStateAndRender(targetRoot, state, { detectDrift: true });
  }
  try {
    if (fs.existsSync(path.join(targetRoot, ".awp", "workspace.json"))) {
      recordSignal(targetRoot, {
        kind: "deadend.recorded",
        files,
        summary: `${approach} => ${reason}`,
      });
    }
  } catch {
    // Silent signal hook failure
  }
  return { ok: true, entry };
}

export function deadendList(targetRoot, opts = {}) {
  const state = loadState(targetRoot);
  const rows = loadDeadEnds(targetRoot, {
    taskId: state?.taskId || null,
    includeAll: Boolean(opts.all),
  });
  return { ok: true, count: rows.length, deadEnds: rows };
}

function printHelp() {
  console.log(`AWP 状态内核与死胡同账本 (awp task / awp deadend)

用法:
  awp task start    --id ID --goal TEXT [--steps "s1|s2"] [--acceptance "a1|a2"] [--tier high|standard|mechanical]
  awp task plan     --steps-json <JSON|@file> [--force-unlock]
  awp task step     --id S1 --status pending|in_progress|done|blocked [--note TEXT] [--trust claimed|human-locked]
  awp task complete [--note TEXT] [--strict] [--force]
  awp task status   [--target DIR] [--json]
  awp task render   [--target DIR] [--json]
  awp task sync     [--target DIR] [--json]
  awp deadend add   --approach TEXT --reason TEXT [--evidence TEXT] [--files a,b] [--avoid TEXT] [--global]
  awp deadend list  [--all] [--target DIR] [--json]`);
}

function main() {
  const args = process.argv.slice(2);
  const group = args[0];
  const sub = args[1];
  if (!group || group === "--help" || group === "-h" || group === "help") {
    printHelp();
    return;
  }

  const valueFlags = new Set([
    "target",
    "id",
    "goal",
    "steps",
    "acceptance",
    "tier",
    "agent",
    "steps-json",
    "status",
    "note",
    "trust",
    "approach",
    "reason",
    "evidence",
    "files",
    "avoid",
  ]);
  const { opts } = parseArgs(args.slice(2), valueFlags);
  const targetRoot = path.resolve(opts.target || process.cwd());

  try {
    if (group === "task") {
      if (sub === "start") {
        const res = taskStart(targetRoot, opts);
        if (opts.json) console.log(JSON.stringify(res, null, 2));
        else console.log(`已开启任务 ${res.state.taskId}（${res.state.steps.length} 项清单）并渲染 TASK.md / HANDOFF.md`);
        return;
      }
      if (sub === "plan") {
        const res = taskPlan(targetRoot, opts);
        if (opts.json) console.log(JSON.stringify(res, null, 2));
        else console.log(`已更新任务 ${res.state.taskId} 微任务契约（${res.state.steps.length} 项）`);
        return;
      }
      if (sub === "step") {
        const res = taskStep(targetRoot, opts);
        if (opts.json) console.log(JSON.stringify(res, null, 2));
        else console.log(`已更新步骤 ${res.step.id} -> ${res.step.status} [${res.step.trust}]`);
        return;
      }
      if (sub === "complete") {
        const res = taskComplete(targetRoot, opts);
        if (opts.json) console.log(JSON.stringify(res, null, 2));
        else console.log(`已完成任务 ${res.state.taskId} 并更新 TASK.md / HANDOFF.md`);
        return;
      }
      if (sub === "sync") {
        const res = taskSync(targetRoot);
        if (opts.json) console.log(JSON.stringify(res, null, 2));
        else if (res.driftDetected) console.log(`检测到手改漂移 (${res.taskId}): ${res.driftedFiles.join(", ")}（未覆盖，可用 task render 强制刷新）`);
        else console.log(`TASK.md 与 HANDOFF.md 与 state.json 保持同步 (${res.taskId})`);
        return;
      }
      if (sub === "status" || sub === "render") {
        const state = loadState(targetRoot);
        if (!state) throw new Error("未找到 .awp/state.json");
        const out = sub === "render" ? saveStateAndRender(targetRoot, state) : { state, effective: computeEffectiveVerifications(targetRoot, state), deadEnds: loadDeadEnds(targetRoot, { taskId: state.taskId }) };
        if (opts.json) {
          console.log(JSON.stringify({ ok: true, ...out }, null, 2));
        } else {
          console.log(`任务 ${out.state.taskId} (${out.state.status}) - 步骤 ${out.state.steps.length} 项, 证据 ${out.effective.items.length} 条 (stale=${out.effective.stale.length}), deadEnds=${out.deadEnds.length}`);
        }
        return;
      }
      throw new Error(`未知 task 子命令 "${sub || ""}"`);
    }

    if (group === "deadend") {
      if (sub === "add") {
        const res = deadendAdd(targetRoot, opts);
        if (opts.json) console.log(JSON.stringify(res, null, 2));
        else console.log(`已记录已否决路径 ${res.entry.id}: ${res.entry.approach} -> ${res.entry.reason}`);
        return;
      }
      if (sub === "list") {
        const res = deadendList(targetRoot, opts);
        const rows = res.deadEnds;
        if (opts.json) {
          console.log(JSON.stringify(res, null, 2));
        } else {
          console.log(`已否决路径列表 (共 ${rows.length} 条):`);
          for (const d of rows) {
            console.log(`- [${d.id}] ${d.approach} => ${d.reason} (${d.avoidRule})`);
          }
        }
        return;
      }
      throw new Error(`未知 deadend 子命令 "${sub || ""}"`);
    }

    throw new Error(`未知命令组 "${group}"`);
  } catch (err) {
    if (opts.json) {
      console.log(JSON.stringify({ ok: false, error: err.message }, null, 2));
    } else {
      console.error(`ERROR: ${err.message}`);
    }
    process.exit(1);
  }
}

const isEntry =
  process.argv[1] &&
  fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isEntry) {
  main();
}
