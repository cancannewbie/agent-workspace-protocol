#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  appendJsonl,
  lstatSafe,
  parseArgs,
  readFileBufferChecked,
  readJsonl,
  resolveAwpHome,
  toValidSkillName,
  writeFileExclusive,
  writeUtf8NoBom,
} from "./_shared.mjs";
import { appendMemory, retireMemory, saveMemory } from "./memory.mjs";
import { addUserHabit, removeUserHabit } from "./profile.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const MAX_RISK_SCORE = 10;
export const HALF_LIFE_DAYS = 14;
export const CAUTION_THRESHOLD = 3;
export const GUARD_THRESHOLD = 6;
export const MAX_EVOLVED_AGENTS_RULES = 12;
export const MAX_PATCH_CHARS = 300;

export const SIGNAL_WEIGHTS = {
  "checkpoint.restore": 3,
  "escalation.triggered": 3,
  "user.boundary": 3,
  "hook.pre_tool_blocked": 2,
  "deadend.recorded": 2,
  "user.correction": 2,
  "verify.fail": 1,
  "verify.pass": -1,
  "workflow.repeated": 0,
};

const VALID_SIGNAL_KINDS = new Set(Object.keys(SIGNAL_WEIGHTS));

const EVOLVED_START_MARKER = "<!-- >>> AWP EVOLVED RULES >>> -->";
const EVOLVED_END_MARKER = "<!-- <<< AWP EVOLVED RULES <<< -->";

const GLOBAL_INTENT_RE =
  /所有项目|以后都|永远不要|一律|全局|我的习惯|每次都|任何仓库|我偏好|\balways\b|\bnever\b|\ball projects\b|\bevery project\b|\bglobally\b|\bmy preference\b/i;
const REDLINE_INTENT_RE = /禁止|不要|严禁|绝不|不可|红线|\bnever\b|\bforbid\b|\bdo not\b|\bdon't\b/i;
const SECRET_PATTERNS = [
  /sk-[a-zA-Z0-9]{16,}/,
  /ghp_[a-zA-Z0-9]{20,}/,
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /password\s*[:=]\s*["']?[^\s"']{6,}/i,
];

function getEvolutionDir(targetRoot) {
  return path.join(path.resolve(targetRoot), ".awp", "evolution");
}

function getSignalsPath(targetRoot) {
  return path.join(getEvolutionDir(targetRoot), "signals.jsonl");
}

function getMetricsPath(targetRoot) {
  return path.join(getEvolutionDir(targetRoot), "metrics.json");
}

function getAcksPath(targetRoot) {
  return path.join(getEvolutionDir(targetRoot), "acks.json");
}

function getProposalsPath(targetRoot) {
  return path.join(getEvolutionDir(targetRoot), "proposals.jsonl");
}

function getHabitLedgerPath(homeDir = null) {
  return path.join(resolveAwpHome(homeDir), ".awp", "habit-ledger.jsonl");
}

function readJsonSafe(filePath, defaultValue) {
  const st = lstatSafe(filePath);
  if (!st || st.isSymbolicLink() || !st.isFile()) return defaultValue;
  return JSON.parse(readFileBufferChecked(filePath).text);
}

function writeJsonlAll(filePath, rows) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const text = rows.map((r) => JSON.stringify(r)).join("\n");
  writeUtf8NoBom(filePath, text ? `${text}\n` : "");
}

function appendProjectJournal(targetRoot, event) {
  const awpDir = path.join(path.resolve(targetRoot), ".awp");
  if (!fs.existsSync(awpDir)) return;
  appendJsonl(path.join(awpDir, "journal.jsonl"), {
    ts: new Date().toISOString(),
    ...event,
  });
}

function readActiveTaskId(targetRoot) {
  const stPath = path.join(path.resolve(targetRoot), ".awp", "state.json");
  try {
    const st = readJsonSafe(stPath, null);
    return st?.taskId || null;
  } catch {
    return null;
  }
}

function readProjectId(targetRoot) {
  const wsPath = path.join(path.resolve(targetRoot), ".awp", "workspace.json");
  try {
    const ws = readJsonSafe(wsPath, null);
    return ws?.projectId || path.basename(path.resolve(targetRoot));
  } catch {
    return path.basename(path.resolve(targetRoot));
  }
}

export function normalizeScope(raw) {
  let s = String(raw || "").trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  if (!s || s === "." || s === "*" || s === "global") return ".";
  return s;
}

export function toDirBucket(relPath) {
  const norm = normalizeScope(relPath);
  if (norm === ".") return ".";
  const parts = norm.split("/").filter(Boolean);
  if (parts.length <= 1) {
    // Root-level file foo.js -> "." ; single dir src -> "src"
    return norm.includes(".") ? "." : parts[0];
  }
  if (parts.length === 2) {
    return parts[0];
  }
  return `${parts[0]}/${parts[1]}`;
}

function parseNowMs(now) {
  if (now === undefined || now === null) return Date.now();
  if (typeof now === "number") return now;
  const parsed = Date.parse(String(now));
  return Number.isFinite(parsed) ? parsed : Date.now();
}

export function computeDecayedScore(rawScore, lastNegativeAt, nowMs = Date.now()) {
  const score = Number(rawScore || 0);
  if (score <= 0) return 0;
  if (!lastNegativeAt) return Math.round(score * 100) / 100;
  const lastMs = Date.parse(lastNegativeAt);
  if (!Number.isFinite(lastMs) || nowMs <= lastMs) {
    return Math.round(score * 100) / 100;
  }
  const days = (nowMs - lastMs) / (1000 * 60 * 60 * 24);
  if (days < HALF_LIFE_DAYS) {
    return Math.round(score * 100) / 100;
  }
  const decayed = score * Math.pow(0.5, days / HALF_LIFE_DAYS);
  return decayed < 0.25 ? 0 : Math.round(decayed * 100) / 100;
}

function riskLevelFromScore(score) {
  if (score >= GUARD_THRESHOLD) return "L2";
  if (score >= CAUTION_THRESHOLD) return "L1";
  return "L0";
}

function collectCandidateScopesForFile(filePath) {
  const norm = normalizeScope(filePath);
  if (norm === ".") return ["."];
  const parts = norm.split("/").filter(Boolean);
  const scopes = [norm];
  if (parts.length === 1) {
    // File directly at root (e.g. "foo.js"): also check "."
    scopes.push(".");
    return [...new Set(scopes)];
  }
  // Never propagate "." root score into subdirectories
  if (parts.length >= 3) {
    scopes.push(`${parts[0]}/${parts[1]}`);
  }
  scopes.push(parts[0]);
  return [...new Set(scopes)];
}

export function getEffectiveRiskForPath(targetRoot, filePath, { now = null } = {}) {
  const metrics = readJsonSafe(getMetricsPath(targetRoot), null);
  if (!metrics || !metrics.scopes) {
    return { score: 0, level: "L0", matchedScope: null, reasons: [] };
  }
  const nowMs = parseNowMs(now);
  const candidates = collectCandidateScopesForFile(filePath);
  let bestScore = 0;
  let bestScope = null;
  let bestReasons = [];

  for (const sc of candidates) {
    const entry = metrics.scopes[sc];
    if (!entry) continue;
    const eff = computeDecayedScore(entry.rawScore, entry.lastNegativeAt, nowMs);
    if (eff > bestScore) {
      bestScore = eff;
      bestScope = sc;
      bestReasons = Array.isArray(entry.reasons) ? entry.reasons : [];
    }
  }

  return {
    score: bestScore,
    level: riskLevelFromScore(bestScore),
    matchedScope: bestScope,
    reasons: bestReasons,
  };
}

export function normalizePatternKey(kind, summary) {
  const clean = String(summary || "")
    .toLowerCase()
    .replace(/[\s`'".,，。；;:：!！?？()（）[\]{}\\/-]+/g, "")
    .slice(0, 64);
  const hash = crypto
    .createHash("sha256")
    .update(`${kind}:${clean}`)
    .digest("hex")
    .slice(0, 12);
  return `${kind}:${hash}`;
}

function classifyHabitKind(kind, summary) {
  if (kind === "user.boundary") return "redline";
  if (REDLINE_INTENT_RE.test(String(summary || ""))) return "redline";
  return "preference";
}

function detectGlobalScope({ kind, scope, summary, patternKey, ledgerRows }) {
  const normScope = normalizeScope(scope);
  if (
    (kind === "user.correction" || kind === "user.boundary") &&
    normScope === "." &&
    GLOBAL_INTENT_RE.test(String(summary || ""))
  ) {
    return {
      scopeLevel: "global-profile",
      autoDetectedGlobal: true,
      globalDetectionSource: "global-intent",
    };
  }

  const projects = new Set();
  for (const row of ledgerRows) {
    if (row.patternKey === patternKey && !row.suppressed && row.projectId) {
      projects.add(row.projectId);
    }
  }
  if (projects.size >= 2) {
    return {
      scopeLevel: "global-profile",
      autoDetectedGlobal: true,
      globalDetectionSource: "cross-project-recurrence",
    };
  }

  return {
    scopeLevel: "project",
    autoDetectedGlobal: false,
    globalDetectionSource: null,
  };
}

function extractEvolvedAgentsRules(agentsText) {
  if (!agentsText.includes(EVOLVED_START_MARKER) || !agentsText.includes(EVOLVED_END_MARKER)) {
    return [];
  }
  const sIdx = agentsText.indexOf(EVOLVED_START_MARKER) + EVOLVED_START_MARKER.length;
  const eIdx = agentsText.indexOf(EVOLVED_END_MARKER, sIdx);
  return agentsText
    .slice(sIdx, eIdx)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("- "));
}

export function validateAgainstConstitution(proposal, existingState = {}) {
  const violations = [];
  if (!proposal || typeof proposal !== "object") {
    return { ok: false, violations: ["C4: 提案对象无效"] };
  }

  const action = String(proposal.action || "").toLowerCase();
  const patchText = String(proposal.patchText || proposal.summary || "");
  const targetPath = String(proposal.targetPath || "").replace(/\\/g, "/");

  // C1: 单向收紧原则
  if (["remove-gate", "weaken-boundary", "unlock-human", "disable-verify"].includes(action)) {
    violations.push(`C1: 禁止自进化弱化或移除安全边界 (${action})`);
  }
  if (
    /"autopilot"\s*:\s*false/i.test(patchText) ||
    /(?:删除|移除|禁用|跳过|bypass|disable|remove)\s*(?:safetyGates|verify|human-locked|宪章)/i.test(patchText)
  ) {
    violations.push("C1: 提案内容试图禁用或绕过核心安全校验，已拦截");
  }

  // C2: 内核自保与方向不可静默漂移
  if (
    targetPath.includes(".agents/skills/awp/scripts/") ||
    targetPath.endsWith(".awp/PROJECT.md") ||
    targetPath === "PROJECT.md"
  ) {
    violations.push(`C2: 禁止自进化直接修改受保护路径 (${targetPath})`);
  }

  // C3: 脱敏与精炼预算
  for (const re of SECRET_PATTERNS) {
    if (re.test(patchText) || re.test(String(proposal.summary || ""))) {
      violations.push("C3: 检测到疑似密钥或敏感凭据，禁止写入进化规则或记忆");
      break;
    }
  }
  if (patchText.length > MAX_PATCH_CHARS) {
    violations.push(`C3: 单条进化规则长度 (${patchText.length}) 超过上限 ${MAX_PATCH_CHARS} 字符`);
  }
  if (
    proposal.targetType === "agents-rule" &&
    typeof existingState.evolvedRulesCount === "number" &&
    existingState.evolvedRulesCount >= MAX_EVOLVED_AGENTS_RULES
  ) {
    violations.push(`C3: AGENTS.md 受控进化区已达 ${MAX_EVOLVED_AGENTS_RULES} 条上限，请先合并或淘汰旧条目`);
  }

  // C4: 强制证据链
  if (!proposal.manual && (!Array.isArray(proposal.evidenceRefs) || proposal.evidenceRefs.length === 0)) {
    violations.push("C4: 进化提案缺少 evidenceRefs 客观证据引用");
  }

  return { ok: violations.length === 0, violations };
}

function updateMetricsForSignal(targetRoot, signal, nowIso) {
  const metricsPath = getMetricsPath(targetRoot);
  const metrics = readJsonSafe(metricsPath, {
    schemaVersion: 1,
    halfLifeDays: HALF_LIFE_DAYS,
    updatedAt: nowIso,
    scopes: {},
  });
  if (!metrics.scopes || typeof metrics.scopes !== "object") metrics.scopes = {};

  const delta = SIGNAL_WEIGHTS[signal.kind] ?? 0;
  const nowMs = Date.parse(nowIso);
  const targetScopes = new Set();

  const baseScope = normalizeScope(signal.scope);
  if (baseScope !== "." || !Array.isArray(signal.files) || signal.files.length === 0) {
    targetScopes.add(baseScope);
    if (baseScope !== ".") {
      targetScopes.add(toDirBucket(baseScope));
    }
  }
  for (const f of signal.files || []) {
    const nf = normalizeScope(f);
    targetScopes.add(nf);
    if (nf !== ".") targetScopes.add(toDirBucket(nf));
  }

  for (const sc of targetScopes) {
    const cur = metrics.scopes[sc] || {
      rawScore: 0,
      signalCount: 0,
      lastNegativeAt: null,
      lastPositiveAt: null,
      reasons: [],
    };
    const currentEffective = computeDecayedScore(cur.rawScore, cur.lastNegativeAt, nowMs);
    const nextScore = Math.max(0, Math.min(MAX_RISK_SCORE, Math.round((currentEffective + delta) * 100) / 100));
    cur.rawScore = nextScore;
    cur.signalCount = (cur.signalCount || 0) + 1;
    if (delta > 0) {
      cur.lastNegativeAt = nowIso;
      const reasonTag = `${signal.kind}:${String(signal.summary || "").slice(0, 60)}`;
      cur.reasons = [...new Set([...(cur.reasons || []), reasonTag])].slice(-5);
    } else if (delta < 0) {
      cur.lastPositiveAt = nowIso;
      if (nextScore === 0) {
        cur.reasons = [];
      }
    }
    metrics.scopes[sc] = cur;
  }

  metrics.updatedAt = nowIso;
  fs.mkdirSync(path.dirname(metricsPath), { recursive: true });
  writeUtf8NoBom(metricsPath, `${JSON.stringify(metrics, null, 2)}\n`);
  return metrics;
}

export function recordSignal(targetRoot, opts = {}) {
  const absRoot = path.resolve(targetRoot);
  const awpDir = path.join(absRoot, ".awp");
  if (!fs.existsSync(awpDir)) {
    throw new Error(`目标目录尚未初始化 AWP 工作区: ${absRoot}`);
  }
  const kind = String(opts.kind || "").trim();
  if (!VALID_SIGNAL_KINDS.has(kind)) {
    throw new Error(`未知信号类型 "${kind}"（可选: ${[...VALID_SIGNAL_KINDS].join(", ")}）`);
  }
  const summary = String(opts.summary || kind).trim();
  const files = Array.isArray(opts.files)
    ? opts.files.map((f) => normalizeScope(f)).filter((f) => f !== ".")
    : opts.files
      ? String(opts.files)
          .split(",")
          .map((s) => normalizeScope(s))
          .filter((s) => s !== ".")
      : [];
  const scope = normalizeScope(opts.scope || (files.length > 0 ? toDirBucket(files[0]) : "."));
  const nowIso = opts.now ? new Date(parseNowMs(opts.now)).toISOString() : new Date().toISOString();
  const patternKey = normalizePatternKey(kind, summary);

  const signal = {
    id: `SIG-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`,
    ts: nowIso,
    kind,
    weight: SIGNAL_WEIGHTS[kind],
    scope,
    files,
    summary,
    patternKey,
    evidence: opts.evidence ? String(opts.evidence).trim() : null,
    taskId: opts.taskId || readActiveTaskId(absRoot),
  };

  appendJsonl(getSignalsPath(absRoot), signal);
  const metrics = updateMetricsForSignal(absRoot, signal, nowIso);

  if (kind === "user.correction" || kind === "user.boundary" || kind === "workflow.repeated") {
    appendJsonl(getHabitLedgerPath(opts.home || null), {
      ts: nowIso,
      patternKey,
      kind,
      summary,
      projectId: readProjectId(absRoot),
      suppressed: false,
    });
  }

  return { ok: true, signal, metrics };
}

export function ackScope(targetRoot, opts = {}) {
  const absRoot = path.resolve(targetRoot);
  const scope = normalizeScope(opts.scope);
  if (scope === "." && !opts.scope) {
    throw new Error("ack 必须提供 --scope <目录或文件路径>");
  }
  const ttlMinutes = opts.ttlMinutes ? Number(opts.ttlMinutes) : 30;
  const nowMs = parseNowMs(opts.now);
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + ttlMinutes * 60 * 1000).toISOString();
  const taskId = readActiveTaskId(absRoot);

  let checkpointId = null;
  if (opts.createSnapshot !== false && fs.existsSync(path.join(absRoot, ".git"))) {
    const slug = scope.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 16) || "root";
    const cpRes = spawnSync(
      process.execPath,
      [path.join(__dirname, "checkpoint.mjs"), "create", "--target", absRoot, "--label", `auto-ack-${slug}`, "--json"],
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

  const acksPath = getAcksPath(absRoot);
  const acksData = readJsonSafe(acksPath, { version: 1, acks: [] });
  const existing = Array.isArray(acksData.acks) ? acksData.acks : [];
  const ack = {
    id: `ACK-${Date.now().toString(36)}`,
    scope,
    taskId,
    reason: String(opts.reason || "用户已确认高风险区修改范围").trim(),
    checkpointId,
    createdAt,
    expiresAt,
  };
  const filtered = existing.filter((a) => Date.parse(a.expiresAt || "") > nowMs && !(a.scope === scope && a.taskId === taskId));
  filtered.push(ack);
  fs.mkdirSync(path.dirname(acksPath), { recursive: true });
  writeUtf8NoBom(acksPath, `${JSON.stringify({ version: 1, acks: filtered }, null, 2)}\n`);
  appendProjectJournal(absRoot, { type: "evolution.ack", scope, taskId, reason: ack.reason, checkpointId });

  return { ok: true, ack };
}

function isScopeMatching(targetFile, ackScopeStr) {
  const normFile = normalizeScope(targetFile);
  const normAck = normalizeScope(ackScopeStr);
  if (normAck === ".") return normFile === ".";
  return normFile === normAck || normFile.startsWith(`${normAck}/`);
}

export function hasActiveAck(targetRoot, filePath, { taskId = null, now = null } = {}) {
  const acksData = readJsonSafe(getAcksPath(targetRoot), null);
  if (!acksData || !Array.isArray(acksData.acks)) return null;
  const nowMs = parseNowMs(now);
  for (let i = acksData.acks.length - 1; i >= 0; i--) {
    const a = acksData.acks[i];
    if (!isScopeMatching(filePath, a.scope)) continue;
    const notExpired = a.expiresAt && Date.parse(a.expiresAt) > nowMs;
    const sameTask = Boolean(taskId && a.taskId && a.taskId === taskId);
    if (sameTask || notExpired) {
      return a;
    }
  }
  return null;
}

function loadAllDeadEndsForReflection(absRoot) {
  const sources = [path.join(absRoot, ".awp", "dead-ends.jsonl")];
  const archDir = path.join(absRoot, ".awp", "archive");
  if (fs.existsSync(archDir) && fs.lstatSync(archDir).isDirectory()) {
    for (const d of fs.readdirSync(archDir, { withFileTypes: true })) {
      if (d.isDirectory()) {
        const p = path.join(archDir, d.name, "dead-ends.jsonl");
        if (fs.existsSync(p)) sources.push(p);
      }
    }
  }
  const rows = [];
  for (const s of sources) {
    if (fs.existsSync(s)) rows.push(...readJsonl(s));
  }
  return rows;
}

export function reflectEvolution(targetRoot, opts = {}) {
  const absRoot = path.resolve(targetRoot);
  const awpDir = path.join(absRoot, ".awp");
  if (!fs.existsSync(awpDir)) {
    throw new Error(`目标目录尚未初始化 AWP 工作区: ${absRoot}`);
  }

  const nowMs = parseNowMs(opts.now);
  const nowIso = new Date(nowMs).toISOString();
  const signals = readJsonl(getSignalsPath(absRoot));
  const deadEnds = loadAllDeadEndsForReflection(absRoot);
  const existingProposals = readJsonl(getProposalsPath(absRoot));
  const ledgerRows = readJsonl(getHabitLedgerPath(opts.home || null));
  const metrics = readJsonSafe(getMetricsPath(absRoot), {
    schemaVersion: 1,
    halfLifeDays: HALF_LIFE_DAYS,
    updatedAt: nowIso,
    scopes: {},
  });

  // 抑制集（rejected 提案 + 全局抑制记录）
  const suppressedKeys = new Set();
  const activeOrPendingKeys = new Set();
  for (const p of existingProposals) {
    if (p.status === "rejected") suppressedKeys.add(p.patternKey);
    if (p.status === "candidate" || p.status === "trial" || p.status === "active") {
      activeOrPendingKeys.add(p.patternKey);
    }
  }
  for (const lr of ledgerRows) {
    if (lr.suppressed) suppressedKeys.add(lr.patternKey);
  }

  const agentsPath = path.join(absRoot, "AGENTS.md");
  const evolvedRulesCount = fs.existsSync(agentsPath)
    ? extractEvolvedAgentsRules(readFileBufferChecked(agentsPath).text).length
    : 0;

  const newProposals = [];
  const skippedByConstitution = [];

  function tryPushCandidate(rawProp) {
    if (!rawProp.patternKey) return;
    if (suppressedKeys.has(rawProp.patternKey) || activeOrPendingKeys.has(rawProp.patternKey)) {
      return;
    }
    const habitInfo = detectGlobalScope({
      kind: rawProp.sourceKind || "user.correction",
      scope: rawProp.scope,
      summary: rawProp.summary,
      patternKey: rawProp.patternKey,
      ledgerRows,
    });
    const prop = {
      id: `EV-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`,
      patternKey: rawProp.patternKey,
      category: rawProp.category,
      scope: normalizeScope(rawProp.scope),
      scopeLevel: habitInfo.scopeLevel,
      autoDetectedGlobal: habitInfo.autoDetectedGlobal,
      globalDetectionSource: habitInfo.globalDetectionSource,
      habitKind: rawProp.habitKind || classifyHabitKind(rawProp.sourceKind || "", rawProp.summary),
      summary: String(rawProp.summary).slice(0, MAX_PATCH_CHARS),
      targetType: rawProp.targetType,
      patchText: String(rawProp.patchText || rawProp.summary).slice(0, MAX_PATCH_CHARS),
      evidenceRefs: rawProp.evidenceRefs,
      status: "candidate",
      syncedToProfile: false,
      createdAt: nowIso,
      appliedAt: null,
      appliedAnchor: null,
      rejectedReason: null,
      rolledBackAt: null,
    };

    const chk = validateAgainstConstitution(prop, { evolvedRulesCount });
    if (!chk.ok) {
      skippedByConstitution.push({ patternKey: prop.patternKey, violations: chk.violations });
      return;
    }

    activeOrPendingKeys.add(prop.patternKey);
    newProposals.push(prop);
  }

  // 1. 同类 dead-end >= 2 次或 global -> heuristic memory (pitfall)
  const deGroups = new Map();
  for (const de of deadEnds) {
    const key = normalizePatternKey("deadend", de.approach || "");
    const cur = deGroups.get(key) || { approach: de.approach, reason: de.reason, avoidRule: de.avoidRule, files: de.files || [], refs: [], global: false, count: 0 };
    cur.count += 1;
    if (de.taskId === "global") cur.global = true;
    cur.refs.push(de.id || "deadend");
    deGroups.set(key, cur);
  }
  for (const [key, g] of deGroups) {
    if (g.count >= 2 || g.global) {
      const scope = g.files.length > 0 ? toDirBucket(g.files[0]) : ".";
      tryPushCandidate({
        patternKey: key,
        sourceKind: "deadend.recorded",
        category: "heuristic",
        scope,
        summary: `${g.avoidRule || g.approach}（原因：${g.reason}）`,
        targetType: "memory",
        patchText: `避坑经验：${g.avoidRule || g.approach} — 失败原因：${g.reason}`,
        evidenceRefs: g.refs,
      });
    }
  }

  // 2. 软信号：user.correction (>= 2 次，或跨项目复现 / 全局意图直接识别) -> feedback memory
  const corrGroups = new Map();
  for (const s of signals) {
    if (s.kind !== "user.correction") continue;
    const key = s.patternKey || normalizePatternKey("user.correction", s.summary);
    const cur = corrGroups.get(key) || { summary: s.summary, scope: s.scope, refs: [], count: 0 };
    cur.count += 1;
    cur.refs.push(s.id);
    corrGroups.set(key, cur);
  }
  for (const [key, g] of corrGroups) {
    const globalPreview = detectGlobalScope({
      kind: "user.correction",
      scope: g.scope,
      summary: g.summary,
      patternKey: key,
      ledgerRows,
    });
    if (g.count >= 2 || globalPreview.autoDetectedGlobal) {
      tryPushCandidate({
        patternKey: key,
        sourceKind: "user.correction",
        category: "heuristic",
        scope: g.scope,
        summary: g.summary,
        targetType: "memory",
        patchText: g.summary,
        evidenceRefs: g.refs,
      });
    }
  }

  // 3. 边界收紧：user.boundary 信号 或 目录风险分 >= 6 -> agents-rule / safety-gate
  for (const s of signals) {
    if (s.kind !== "user.boundary") continue;
    const key = s.patternKey || normalizePatternKey("user.boundary", s.summary);
    tryPushCandidate({
      patternKey: key,
      sourceKind: "user.boundary",
      category: "boundary",
      scope: s.scope,
      habitKind: "redline",
      summary: s.summary,
      targetType: "agents-rule",
      patchText: `[边界红线 · ${s.scope}] ${s.summary}`,
      evidenceRefs: [s.id],
    });
  }
  for (const [sc, entry] of Object.entries(metrics.scopes || {})) {
    if (sc === ".") continue;
    const eff = computeDecayedScore(entry.rawScore, entry.lastNegativeAt, nowMs);
    if (eff >= GUARD_THRESHOLD) {
      const key = normalizePatternKey("high-risk-boundary", sc);
      const summary = `高风险区域 ${sc}（风险分 ${eff}）：修改前必须先创建隐形快照并说明改动范围`;
      tryPushCandidate({
        patternKey: key,
        sourceKind: "user.boundary",
        category: "boundary",
        scope: sc,
        habitKind: "redline",
        summary,
        targetType: "agents-rule",
        patchText: summary,
        evidenceRefs: entry.reasons && entry.reasons.length > 0 ? entry.reasons : [`risk:${sc}`],
      });
    }
  }

  // 4. 重复工作流 >= 3 次 -> skill-draft
  const wfGroups = new Map();
  for (const s of signals) {
    if (s.kind !== "workflow.repeated") continue;
    const key = s.patternKey || normalizePatternKey("workflow.repeated", s.summary);
    const cur = wfGroups.get(key) || { summary: s.summary, scope: s.scope, refs: [], count: 0 };
    cur.count += 1;
    cur.refs.push(s.id);
    wfGroups.set(key, cur);
  }
  for (const [key, g] of wfGroups) {
    if (g.count >= 3) {
      tryPushCandidate({
        patternKey: key,
        sourceKind: "workflow.repeated",
        category: "skill",
        scope: g.scope,
        summary: g.summary,
        targetType: "skill-draft",
        patchText: g.summary,
        evidenceRefs: g.refs,
      });
    }
  }

  if (newProposals.length > 0) {
    const all = [...existingProposals, ...newProposals];
    writeJsonlAll(getProposalsPath(absRoot), all);
  }

  const allProposals = [...existingProposals, ...newProposals];
  return {
    ok: true,
    createdCount: newProposals.length,
    newProposals,
    pendingCount: allProposals.filter((p) => p.status === "candidate" || p.status === "trial").length,
    skippedByConstitution,
  };
}

export function listProposals(targetRoot, { status = null } = {}) {
  const rows = readJsonl(getProposalsPath(path.resolve(targetRoot)));
  const filtered = status ? rows.filter((r) => r.status === status) : rows;
  return { ok: true, count: filtered.length, proposals: filtered };
}

export function getEvolutionStatus(targetRoot, { home = null, now = null } = {}) {
  const absRoot = path.resolve(targetRoot);
  const nowMs = parseNowMs(now);
  const metrics = readJsonSafe(getMetricsPath(absRoot), { schemaVersion: 1, halfLifeDays: HALF_LIFE_DAYS, scopes: {} });
  const proposals = readJsonl(getProposalsPath(absRoot));
  const signals = readJsonl(getSignalsPath(absRoot));

  const scopesSummary = [];
  for (const [sc, entry] of Object.entries(metrics.scopes || {})) {
    const score = computeDecayedScore(entry.rawScore, entry.lastNegativeAt, nowMs);
    if (score > 0 || entry.signalCount > 0) {
      scopesSummary.push({
        scope: sc,
        score,
        level: riskLevelFromScore(score),
        signalCount: entry.signalCount || 0,
        reasons: entry.reasons || [],
      });
    }
  }
  scopesSummary.sort((a, b) => b.score - a.score || a.scope.localeCompare(b.scope));

  const pendingProposals = proposals.filter((p) => p.status === "candidate" || p.status === "trial");
  const activeProposals = proposals.filter((p) => p.status === "active");
  const highRiskScopes = scopesSummary.filter((s) => s.level === "L1" || s.level === "L2");

  return {
    ok: true,
    target: absRoot,
    signalsCount: signals.length,
    highRiskScopes,
    allScopes: scopesSummary,
    pendingProposalsCount: pendingProposals.length,
    activeProposalsCount: activeProposals.length,
    pendingProposals,
  };
}

function appendEvolvedRuleToAgents(agentsPath, proposal) {
  const existing = fs.existsSync(agentsPath) ? readFileBufferChecked(agentsPath).text : "# 项目入口\n";
  const ruleLine = `- ${proposal.patchText} <!-- id:${proposal.id} -->`;
  const eol = existing.includes("\r\n") ? "\r\n" : "\n";

  if (existing.includes(EVOLVED_START_MARKER) && existing.includes(EVOLVED_END_MARKER)) {
    const sIdx = existing.indexOf(EVOLVED_START_MARKER);
    const eIdx = existing.indexOf(EVOLVED_END_MARKER, sIdx);
    const inside = existing.slice(sIdx + EVOLVED_START_MARKER.length, eIdx).trim();
    const lines = inside ? inside.split(/\r?\n/).filter((l) => l.trim()) : [];
    if (!lines.some((l) => l.includes(`id:${proposal.id}`))) {
      lines.push(ruleLine);
    }
    const block = [EVOLVED_START_MARKER, ...lines, EVOLVED_END_MARKER].join(eol);
    const next = existing.slice(0, sIdx) + block + existing.slice(eIdx + EVOLVED_END_MARKER.length);
    writeUtf8NoBom(agentsPath, next);
  } else {
    const trimmed = existing.replace(/[\r\n]+$/, "");
    const block = [
      "",
      "## 动态进化规则（AWP-010）",
      "",
      EVOLVED_START_MARKER,
      ruleLine,
      EVOLVED_END_MARKER,
      "",
    ].join(eol);
    writeUtf8NoBom(agentsPath, `${trimmed}${eol}${block}`);
  }
  return `AGENTS.md#${proposal.id}`;
}

function removeEvolvedRuleFromAgents(agentsPath, proposalId) {
  if (!fs.existsSync(agentsPath)) return false;
  const existing = readFileBufferChecked(agentsPath).text;
  if (!existing.includes(EVOLVED_START_MARKER) || !existing.includes(EVOLVED_END_MARKER)) return false;
  const sIdx = existing.indexOf(EVOLVED_START_MARKER);
  const eIdx = existing.indexOf(EVOLVED_END_MARKER, sIdx);
  const inside = existing.slice(sIdx + EVOLVED_START_MARKER.length, eIdx);
  const lines = inside.split(/\r?\n/).filter((l) => l.trim() && !l.includes(`id:${proposalId}`));
  const eol = existing.includes("\r\n") ? "\r\n" : "\n";
  const block = [EVOLVED_START_MARKER, ...lines, EVOLVED_END_MARKER].join(eol);
  const next = existing.slice(0, sIdx) + block + existing.slice(eIdx + EVOLVED_END_MARKER.length);
  writeUtf8NoBom(agentsPath, next);
  return true;
}

export function approveProposal(targetRoot, opts = {}) {
  const absRoot = path.resolve(targetRoot);
  const id = String(opts.id || "").trim();
  if (!id) throw new Error("evolve approve 必须提供 --id <EV-xxx>");

  const propPath = getProposalsPath(absRoot);
  const rows = readJsonl(propPath);
  const prop = rows.find((r) => r.id === id);
  if (!prop) throw new Error(`未找到进化提案: ${id}`);
  if (prop.status === "active") return { ok: true, alreadyActive: true, proposal: prop };
  if (prop.status === "rejected" || prop.status === "retired") {
    throw new Error(`提案 ${id} 当前状态为 ${prop.status}，无法直接批准`);
  }

  const agentsPath = path.join(absRoot, "AGENTS.md");
  const evolvedRulesCount = fs.existsSync(agentsPath)
    ? extractEvolvedAgentsRules(readFileBufferChecked(agentsPath).text).length
    : 0;
  const chk = validateAgainstConstitution(prop, { evolvedRulesCount });
  if (!chk.ok) {
    throw new Error(`不可变宪章拦截: ${chk.violations.join("; ")}`);
  }

  let appliedAnchor = null;
  if (prop.targetType === "memory") {
    const topic = toValidSkillName(`evolved-${prop.id.toLowerCase()}`);
    const memType = prop.category === "boundary" ? "pitfall" : "feedback";
    const triggers = prop.scope && prop.scope !== "." ? [`${prop.scope}/**`, prop.scope] : [];
    const memFile = path.join(absRoot, ".awp", "memory", `${topic}.md`);
    if (fs.existsSync(memFile)) {
      appendMemory(absRoot, { topic, content: prop.patchText, triggers });
    } else {
      saveMemory(absRoot, {
        topic,
        title: prop.summary.slice(0, 60),
        type: memType,
        content: prop.patchText,
        triggers,
      });
    }
    appliedAnchor = topic;
  } else if (prop.targetType === "safety-gate") {
    const wsPath = path.join(absRoot, ".awp", "workspace.json");
    const ws = JSON.parse(readFileBufferChecked(wsPath).text);
    const gates = Array.isArray(ws.safetyGates) ? ws.safetyGates : [];
    if (!gates.includes(prop.patchText)) {
      gates.push(prop.patchText);
      ws.safetyGates = gates;
      writeUtf8NoBom(wsPath, `${JSON.stringify(ws, null, 2)}\n`);
    }
    appliedAnchor = prop.patchText;
  } else if (prop.targetType === "agents-rule") {
    appliedAnchor = appendEvolvedRuleToAgents(agentsPath, prop);
  } else if (prop.targetType === "skill-draft") {
    const skillName = toValidSkillName(`evolved-${prop.id.toLowerCase()}`);
    const skillDir = path.join(absRoot, ".agents", "skills", skillName);
    fs.mkdirSync(skillDir, { recursive: true });
    const skillMdPath = path.join(skillDir, "SKILL.md");
    const body = `---\nname: ${skillName}\ndescription: ${prop.summary}\n---\n\n# ${skillName}\n\n${prop.patchText}\n`;
    writeFileExclusive(skillMdPath, body);
    appliedAnchor = `.agents/skills/${skillName}/SKILL.md`;
  }

  let syncedToProfile = false;
  if (prop.scopeLevel === "global-profile" && !opts.projectOnly && !opts["project-only"]) {
    const habitKind = prop.habitKind || classifyHabitKind("", prop.summary);
    addUserHabit(opts.home || null, { kind: habitKind, text: prop.summary });
    syncedToProfile = true;
  }

  prop.status = "active";
  prop.appliedAt = new Date().toISOString();
  prop.appliedAnchor = appliedAnchor;
  prop.syncedToProfile = syncedToProfile;
  writeJsonlAll(propPath, rows);
  appendProjectJournal(absRoot, {
    type: "evolution.approved",
    proposalId: prop.id,
    targetType: prop.targetType,
    appliedAnchor,
    syncedToProfile,
  });

  return { ok: true, proposal: prop, appliedAnchor, syncedToProfile };
}

export function rejectProposal(targetRoot, opts = {}) {
  const absRoot = path.resolve(targetRoot);
  const id = String(opts.id || "").trim();
  if (!id) throw new Error("evolve reject 必须提供 --id <EV-xxx>");
  const propPath = getProposalsPath(absRoot);
  const rows = readJsonl(propPath);
  const prop = rows.find((r) => r.id === id);
  if (!prop) throw new Error(`未找到进化提案: ${id}`);

  prop.status = "rejected";
  prop.rejectedReason = opts.reason ? String(opts.reason).trim() : "人工拒绝";
  writeJsonlAll(propPath, rows);

  appendJsonl(getHabitLedgerPath(opts.home || null), {
    ts: new Date().toISOString(),
    patternKey: prop.patternKey,
    kind: "rejected",
    summary: prop.summary,
    projectId: readProjectId(absRoot),
    suppressed: true,
  });
  appendProjectJournal(absRoot, {
    type: "evolution.rejected",
    proposalId: prop.id,
    reason: prop.rejectedReason,
  });

  return { ok: true, proposal: prop };
}

export function rollbackProposal(targetRoot, opts = {}) {
  const absRoot = path.resolve(targetRoot);
  const id = String(opts.id || "").trim();
  if (!id) throw new Error("evolve rollback 必须提供 --id <EV-xxx>");
  const propPath = getProposalsPath(absRoot);
  const rows = readJsonl(propPath);
  const prop = rows.find((r) => r.id === id);
  if (!prop) throw new Error(`未找到进化提案: ${id}`);
  if (prop.status !== "active") {
    throw new Error(`提案 ${id} 当前状态为 ${prop.status}，仅 active 提案支持回滚`);
  }

  if (prop.targetType === "memory" && prop.appliedAnchor) {
    retireMemory(absRoot, { topic: prop.appliedAnchor, reason: "进化提案回滚" });
  } else if (prop.targetType === "agents-rule") {
    removeEvolvedRuleFromAgents(path.join(absRoot, "AGENTS.md"), prop.id);
  } else if (prop.targetType === "safety-gate" && prop.appliedAnchor) {
    const wsPath = path.join(absRoot, ".awp", "workspace.json");
    const ws = JSON.parse(readFileBufferChecked(wsPath).text);
    if (Array.isArray(ws.safetyGates)) {
      ws.safetyGates = ws.safetyGates.filter((g) => g !== prop.appliedAnchor);
      writeUtf8NoBom(wsPath, `${JSON.stringify(ws, null, 2)}\n`);
    }
  }

  let removedFromProfile = false;
  if (prop.syncedToProfile) {
    const res = removeUserHabit(opts.home || null, {
      kind: prop.habitKind || classifyHabitKind("", prop.summary),
      text: prop.summary,
    });
    removedFromProfile = Boolean(res.removed);
  }

  prop.status = "retired";
  prop.rolledBackAt = new Date().toISOString();
  writeJsonlAll(propPath, rows);
  appendProjectJournal(absRoot, {
    type: "evolution.rolled_back",
    proposalId: prop.id,
    removedFromProfile,
  });

  return { ok: true, proposal: prop, removedFromProfile };
}

function printHelp() {
  console.log(`AWP 自进化与动态边界引擎 (awp evolve)

用法:
  awp evolve signal   --kind <kind> --summary TEXT [--scope PATH] [--files a,b] [--evidence TEXT] [--home DIR] [--target DIR] [--json]
  awp evolve reflect  [--home DIR] [--now ISO] [--target DIR] [--json]
  awp evolve status   [--home DIR] [--now ISO] [--target DIR] [--json]
  awp evolve list     [--status candidate|trial|active|rejected|retired] [--target DIR] [--json]
  awp evolve approve  --id EV-xxx [--project-only] [--home DIR] [--target DIR] [--json]
  awp evolve reject   --id EV-xxx [--reason TEXT] [--home DIR] [--target DIR] [--json]
  awp evolve rollback --id EV-xxx [--home DIR] [--target DIR] [--json]
  awp evolve ack      --scope PATH [--reason TEXT] [--ttl N] [--target DIR] [--json]`);
}

function main() {
  const args = process.argv.slice(2);
  const sub = args[0] || "status";
  if (sub === "--help" || sub === "-h" || sub === "help") {
    printHelp();
    return;
  }

  const valueFlags = new Set([
    "target",
    "home",
    "kind",
    "scope",
    "files",
    "summary",
    "evidence",
    "status",
    "id",
    "reason",
    "ttl",
    "now",
  ]);
  const { opts } = parseArgs(args.slice(sub.startsWith("-") ? 0 : 1), valueFlags);
  const targetRoot = path.resolve(opts.target || process.cwd());

  try {
    if (sub === "signal") {
      const res = recordSignal(targetRoot, opts);
      if (opts.json) console.log(JSON.stringify(res, null, 2));
      else console.log(`已记录学习信号 ${res.signal.id} (${res.signal.kind}, scope=${res.signal.scope}, weight=${res.signal.weight})`);
      return;
    }
    if (sub === "reflect") {
      const res = reflectEvolution(targetRoot, opts);
      if (opts.json) console.log(JSON.stringify(res, null, 2));
      else console.log(`自进化反思完成: 新增提案 ${res.createdCount} 条, 待审总计 ${res.pendingCount} 条`);
      return;
    }
    if (sub === "status" || sub.startsWith("-")) {
      const res = getEvolutionStatus(targetRoot, opts);
      if (opts.json) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(`AWP Evolution Status (${res.target}): signals=${res.signalsCount}, highRisk=${res.highRiskScopes.length}, pending=${res.pendingProposalsCount}, active=${res.activeProposalsCount}`);
        for (const s of res.highRiskScopes) {
          console.log(`- [${s.level}] ${s.scope} (score=${s.score}, signals=${s.signalCount})`);
        }
        for (const p of res.pendingProposals) {
          const globalTag = p.scopeLevel === "global-profile" ? ` [GLOBAL-HABIT · ${p.globalDetectionSource}]` : "";
          console.log(`- [${p.id}] (${p.category}/${p.targetType})${globalTag} ${p.summary}`);
        }
      }
      return;
    }
    if (sub === "list") {
      const res = listProposals(targetRoot, { status: opts.status || null });
      if (opts.json) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(`AWP 进化提案列表 (共 ${res.count} 条):`);
        for (const p of res.proposals) {
          const globalTag = p.scopeLevel === "global-profile" ? ` [GLOBAL-HABIT · ${p.globalDetectionSource}]` : "";
          console.log(`- [${p.id}] [${p.status}] (${p.targetType})${globalTag} ${p.summary}`);
        }
      }
      return;
    }
    if (sub === "approve") {
      const res = approveProposal(targetRoot, opts);
      if (opts.json) console.log(JSON.stringify(res, null, 2));
      else console.log(`已批准并落盘进化提案 ${res.proposal.id} -> ${res.appliedAnchor}${res.syncedToProfile ? " (已自动同步个人大脑 ~/.awp/profile.json)" : ""}`);
      return;
    }
    if (sub === "reject") {
      const res = rejectProposal(targetRoot, opts);
      if (opts.json) console.log(JSON.stringify(res, null, 2));
      else console.log(`已拒绝进化提案 ${res.proposal.id}（已写入抑制签名，不再重复提议）`);
      return;
    }
    if (sub === "rollback") {
      const res = rollbackProposal(targetRoot, opts);
      if (opts.json) console.log(JSON.stringify(res, null, 2));
      else console.log(`已回滚进化提案 ${res.proposal.id} -> retired${res.removedFromProfile ? " (已从个人大脑撤回)" : ""}`);
      return;
    }
    if (sub === "ack") {
      const res = ackScope(targetRoot, {
        scope: opts.scope,
        reason: opts.reason,
        ttlMinutes: opts.ttl ? Number(opts.ttl) : 30,
      });
      if (opts.json) console.log(JSON.stringify(res, null, 2));
      else console.log(`已签发临时放行令牌 ${res.ack.id}: scope=${res.ack.scope}, checkpoint=${res.ack.checkpointId || "无"}`);
      return;
    }
    throw new Error(`未知 evolve 子命令 "${sub}"`);
  } catch (err) {
    if (opts.json) console.log(JSON.stringify({ ok: false, error: err.message }, null, 2));
    else console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

const isEntry =
  process.argv[1] &&
  fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isEntry) {
  main();
}
