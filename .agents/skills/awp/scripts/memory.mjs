#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  appendJsonl,
  getChangedCodeFiles,
  lstatSafe,
  matchSimpleGlob,
  parseArgs,
  readFileBufferChecked,
  readJsonl,
  sha256Buffer,
  toValidSkillName,
  writeUtf8NoBom,
} from "./_shared.mjs";

function unquoteYaml(val) {
  const s = String(val || "").trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

const VALID_MEMORY_TYPES = new Set(["decision", "feedback", "pitfall", "reference", "user"]);
const VALID_ANCHOR_MODES = new Set(["smart", "strict"]);

export function parseMemoryMarkdown(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  if (!match) {
    return {
      hasFrontmatter: false,
      meta: {
        title: null,
        type: "decision",
        anchorMode: "smart",
        status: "active",
        anchors: [],
        triggers: [],
        anchorHashes: {},
        verifiedAt: null,
        retiredReason: null,
        replacedBy: null,
      },
      body: markdown,
    };
  }

  const meta = {
    title: null,
    type: "decision",
    anchorMode: "smart",
    status: "active",
    anchors: [],
    triggers: [],
    anchorHashes: {},
    verifiedAt: null,
    retiredReason: null,
    replacedBy: null,
  };

  let currentBlockKey = null;
  for (const rawLine of match[1].split(/\r?\n/)) {
    if (!rawLine.trim()) continue;
    if (/^\s+-\s+/.test(rawLine) && (currentBlockKey === "anchors" || currentBlockKey === "triggers")) {
      const item = unquoteYaml(rawLine.replace(/^\s+-\s+/, ""));
      if (item) meta[currentBlockKey].push(item);
      continue;
    }
    if (/^\s+/.test(rawLine) && currentBlockKey === "anchorHashes") {
      const trimmed = rawLine.trim();
      const colonIdx = trimmed.indexOf(": ");
      const fallbackIdx = colonIdx === -1 ? trimmed.indexOf(":") : colonIdx;
      if (fallbackIdx > 0) {
        const k = unquoteYaml(trimmed.slice(0, fallbackIdx));
        const v = unquoteYaml(trimmed.slice(fallbackIdx + 1));
        if (k && v) meta.anchorHashes[k] = v;
      }
      continue;
    }

    const kv = /^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/.exec(rawLine);
    if (!kv) {
      currentBlockKey = null;
      continue;
    }
    const key = kv[1];
    const val = kv[2].trim();
    if (!val) {
      currentBlockKey = key;
      continue;
    }
    currentBlockKey = null;
    if (key === "anchors" || key === "triggers") {
      meta[key] = val
        .replace(/^\[|\]$/g, "")
        .split(",")
        .map((s) => unquoteYaml(s))
        .filter(Boolean);
    } else {
      meta[key] = unquoteYaml(val);
    }
  }

  return {
    hasFrontmatter: true,
    meta,
    body: markdown.slice(match[0].length),
  };
}

export function serializeMemoryMarkdown(meta, body) {
  const fm = ["---"];
  if (meta.title) fm.push(`title: ${JSON.stringify(meta.title)}`);
  if (meta.type && meta.type !== "decision") fm.push(`type: ${meta.type}`);
  if (meta.anchorMode && meta.anchorMode !== "smart") fm.push(`anchorMode: ${meta.anchorMode}`);
  fm.push(`status: ${meta.status || "active"}`);
  if (Array.isArray(meta.anchors) && meta.anchors.length > 0) {
    fm.push("anchors:");
    for (const a of meta.anchors) fm.push(`  - ${a}`);
  }
  if (Array.isArray(meta.triggers) && meta.triggers.length > 0) {
    fm.push("triggers:");
    for (const t of meta.triggers) fm.push(`  - ${t}`);
  }
  const hashKeys = Object.keys(meta.anchorHashes || {});
  if (hashKeys.length > 0) {
    fm.push("anchorHashes:");
    for (const k of hashKeys) {
      fm.push(`  ${k}: ${JSON.stringify(meta.anchorHashes[k])}`);
    }
  }
  if (meta.verifiedAt) fm.push(`verifiedAt: ${meta.verifiedAt}`);
  if (meta.retiredReason) fm.push(`retiredReason: ${JSON.stringify(meta.retiredReason)}`);
  if (meta.replacedBy) fm.push(`replacedBy: ${JSON.stringify(meta.replacedBy)}`);
  fm.push("---", "");
  return `${fm.join("\n")}${body.replace(/^\r?\n+/, "")}`;
}

function splitAnchor(anchorStr) {
  const raw = String(anchorStr || "").trim().replace(/\\/g, "/");
  const idx = raw.indexOf("#");
  if (idx === -1) return { file: raw, symbol: null };
  return { file: raw.slice(0, idx), symbol: raw.slice(idx + 1).trim() || null };
}

function listMemoryFiles(targetRoot) {
  const memDir = path.join(path.resolve(targetRoot), ".awp", "memory");
  const stat = lstatSafe(memDir);
  if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) {
    return [];
  }
  const out = [];
  for (const entry of fs.readdirSync(memDir, { withFileTypes: true })) {
    if (entry.name === "INDEX.md") continue;
    if (!entry.name.toLowerCase().endsWith(".md")) continue;
    const full = path.join(memDir, entry.name);
    const st = lstatSafe(full);
    if (!st || st.isSymbolicLink() || !st.isFile()) continue;
    out.push({
      topic: entry.name.replace(/\.md$/i, ""),
      fileName: entry.name,
      filePath: full,
      relPath: `.awp/memory/${entry.name}`,
    });
  }
  out.sort((a, b) => a.fileName.localeCompare(b.fileName));
  return out;
}

export function auditMemories(targetRoot, { update = false } = {}) {
  const absRoot = path.resolve(targetRoot);
  const files = listMemoryFiles(absRoot);
  const items = [];
  const suspect = [];

  for (const entry of files) {
    const rawText = readFileBufferChecked(entry.filePath).text;
    const parsed = parseMemoryMarkdown(rawText);
    const meta = parsed.meta;
    const issues = [];

    if (meta.status !== "retired" && Array.isArray(meta.anchors) && meta.anchors.length > 0) {
      const anchorMode = VALID_ANCHOR_MODES.has(meta.anchorMode) ? meta.anchorMode : "smart";
      for (const anchor of meta.anchors) {
        const { file, symbol } = splitAnchor(anchor);
        if (!file) continue;
        const absAnchor = path.resolve(absRoot, ...file.split("/"));
        const st = lstatSafe(absAnchor);
        if (!st || st.isSymbolicLink() || !st.isFile()) {
          issues.push({ anchor, reason: "anchor-missing" });
          continue;
        }
        const buf = fs.readFileSync(absAnchor);
        if (symbol) {
          const text = buf.toString("utf8");
          if (!text.includes(symbol)) {
            issues.push({ anchor, reason: "symbol-missing" });
          }
        }
        const shouldCheckFileHash = anchorMode === "strict" || !symbol;
        const expectedHash = meta.anchorHashes?.[file];
        if (shouldCheckFileHash && expectedHash && sha256Buffer(buf) !== expectedHash) {
          issues.push({ anchor, reason: "anchor-modified" });
        }
      }
    }

    let nextStatus = meta.status || "active";
    if (issues.length > 0 && nextStatus !== "retired") {
      nextStatus = "suspect";
      if (update && meta.status !== "suspect") {
        meta.status = "suspect";
        writeUtf8NoBom(entry.filePath, serializeMemoryMarkdown(meta, parsed.body));
      }
    }

    const summary = {
      topic: entry.topic,
      relPath: entry.relPath,
      title: meta.title || entry.topic,
      type: meta.type || "decision",
      anchorMode: meta.anchorMode || "smart",
      status: nextStatus,
      anchors: meta.anchors,
      triggers: meta.triggers,
      issues,
    };
    items.push(summary);
    if (nextStatus === "suspect") {
      suspect.push(summary);
    }
  }

  return { total: items.length, suspect, items };
}

function tokenizeQuery(query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return [];
  const parts = q
    .split(/[\s,，。；;:/\\|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set([q, ...parts])];
}

export function recallMemoriesWithBudget(targetRoot, { files = [], query = "", maxChars = 4000, maxItems = 5 } = {}) {
  const absRoot = path.resolve(targetRoot);
  const entries = listMemoryFiles(absRoot);
  const normFiles = files.map((f) => String(f).replace(/\\/g, "/").replace(/^\.\//, "")).filter(Boolean);
  const tokens = tokenizeQuery(query);
  const candidates = [];

  for (const entry of entries) {
    const rawText = readFileBufferChecked(entry.filePath).text;
    const parsed = parseMemoryMarkdown(rawText);
    const meta = parsed.meta;
    if (meta.status === "retired") continue;

    const matchedBy = [];
    let score = 0;

    for (const f of normFiles) {
      for (const anchor of meta.anchors || []) {
        const { file } = splitAnchor(anchor);
        if (file === f) {
          matchedBy.push(`anchor:${anchor}`);
          score += 100;
        }
      }
      for (const trig of meta.triggers || []) {
        if (matchSimpleGlob(f, trig)) {
          matchedBy.push(`trigger:${trig}`);
          score += 50;
        }
      }
    }

    if (tokens.length > 0) {
      const topicLower = entry.topic.toLowerCase();
      const titleLower = String(meta.title || "").toLowerCase();
      const typeLower = String(meta.type || "decision").toLowerCase();
      const triggersLower = (meta.triggers || []).map((t) => t.toLowerCase());
      const bodyLower = parsed.body.toLowerCase();

      for (const tok of tokens) {
        if (topicLower.includes(tok) || titleLower.includes(tok) || triggersLower.some((t) => t.includes(tok)) || typeLower === tok) {
          matchedBy.push(`query:${tok}`);
          score += 30;
        } else if (bodyLower.includes(tok)) {
          matchedBy.push(`body:${tok}`);
          score += 10;
        }
      }
    }

    if (matchedBy.length > 0) {
      candidates.push({
        topic: entry.topic,
        relPath: entry.relPath,
        title: meta.title || entry.topic,
        type: meta.type || "decision",
        status: meta.status || "active",
        score,
        matchedBy: [...new Set(matchedBy)],
        body: parsed.body.trim(),
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score || a.topic.localeCompare(b.topic));

  const budgetChars = Number.isFinite(Number(maxChars)) && Number(maxChars) > 0 ? Number(maxChars) : 4000;
  const itemLimit = Number.isFinite(Number(maxItems)) && Number(maxItems) > 0 ? Number(maxItems) : 5;

  const matched = [];
  let usedChars = 0;
  let truncated = false;

  for (const item of candidates) {
    if (matched.length >= itemLimit) {
      truncated = true;
      break;
    }
    const remaining = budgetChars - usedChars;
    if (remaining <= 0) {
      truncated = true;
      break;
    }
    let body = item.body;
    let bodyTruncated = false;
    if (body.length > remaining) {
      const sliceLen = Math.max(0, remaining - 20);
      body = sliceLen > 0 ? `${body.slice(0, sliceLen)}...(truncated)` : "...(truncated)";
      bodyTruncated = true;
      truncated = true;
    }
    usedChars += body.length;
    matched.push({
      ...item,
      body,
      truncated: bodyTruncated,
    });
  }

  return {
    matched,
    totalCandidates: candidates.length,
    usedChars,
    budgetChars,
    truncated,
  };
}

export function recallMemories(targetRoot, opts = {}) {
  return recallMemoriesWithBudget(targetRoot, opts).matched;
}

function updateMemoryIndex(targetRoot, fileName, title, whenText, { markRetired = false } = {}) {
  const indexPath = path.join(path.resolve(targetRoot), ".awp", "memory", "INDEX.md");
  const existing = fs.existsSync(indexPath) ? readFileBufferChecked(indexPath).text : "# 长期记忆索引\n";
  const lines = existing
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((l) => l.trim() !== "暂无");

  const linkTarget = `(${fileName})`;
  let found = false;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes(linkTarget)) {
      found = true;
      if (markRetired && !lines[i].includes("已过期")) {
        lines[i] = `${lines[i]}（已过期）`;
      } else if (!markRetired && whenText) {
        lines[i] = `- [${title}](${fileName}) · ${whenText}`;
      }
      break;
    }
  }

  if (!found && !markRetired) {
    if (lines.length > 0 && lines[lines.length - 1].trim() !== "") {
      // Keep compact list
    }
    lines.push(`- [${title}](${fileName}) · ${whenText || "涉及对应锚点或主题时读取"}。`);
  }

  const normalized = `${lines.join("\n").replace(/\n+$/, "")}\n`;
  writeUtf8NoBom(indexPath, normalized);
}

function computeAnchorHashes(targetRoot, anchors) {
  const hashes = {};
  const absRoot = path.resolve(targetRoot);
  for (const anchor of anchors) {
    const { file } = splitAnchor(anchor);
    if (!file) continue;
    const abs = path.resolve(absRoot, ...file.split("/"));
    const st = lstatSafe(abs);
    if (st && !st.isSymbolicLink() && st.isFile()) {
      hashes[file] = sha256Buffer(fs.readFileSync(abs));
    }
  }
  return hashes;
}

function splitCsv(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map((s) => String(s).trim()).filter(Boolean);
  if (!String(raw).trim()) return [];
  return String(raw)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function saveMemory(targetRoot, opts = {}) {
  const rawTopic = String(opts.topic || "").trim();
  const title = String(opts.title || rawTopic).trim();
  const content = String(opts.content || "").trim();
  if (!rawTopic || !content) {
    throw new Error("memory save 必须提供 --topic <slug> 与 --content <正文>");
  }
  const type = opts.type ? String(opts.type).trim().toLowerCase() : "decision";
  if (!VALID_MEMORY_TYPES.has(type)) {
    throw new Error(`无效记忆类型 "${type}"（可选: decision | feedback | pitfall | reference | user）`);
  }
  const anchorMode = opts.anchorMode || opts["anchor-mode"] ? String(opts.anchorMode || opts["anchor-mode"]).trim().toLowerCase() : "smart";
  if (!VALID_ANCHOR_MODES.has(anchorMode)) {
    throw new Error(`无效锚点模式 "${anchorMode}"（可选: smart | strict）`);
  }

  const topic = toValidSkillName(rawTopic);
  const fileName = `${topic}.md`;
  const memDir = path.join(path.resolve(targetRoot), ".awp", "memory");
  fs.mkdirSync(memDir, { recursive: true });
  const filePath = path.join(memDir, fileName);

  const anchors = splitCsv(opts.anchors).map((a) => a.replace(/\\/g, "/"));
  const triggers = splitCsv(opts.triggers).map((t) => t.replace(/\\/g, "/"));
  const anchorHashes = computeAnchorHashes(targetRoot, anchors);
  const now = new Date().toISOString();

  const meta = {
    title,
    type,
    anchorMode,
    status: "active",
    anchors,
    triggers,
    anchorHashes,
    verifiedAt: now,
    retiredReason: null,
    replacedBy: null,
  };
  const body = `# ${title}\n\n${content}\n`;
  writeUtf8NoBom(filePath, serializeMemoryMarkdown(meta, body));

  const whenText =
    opts.when ||
    (triggers.length > 0 ? `涉及 ${triggers.join(", ")} 时读取` : "命中主题或锚点时读取");
  updateMemoryIndex(targetRoot, fileName, title, whenText, { markRetired: false });

  return { ok: true, topic, relPath: `.awp/memory/${fileName}`, meta };
}

export function appendMemory(targetRoot, opts = {}) {
  const rawTopic = String(opts.topic || "").trim();
  const content = String(opts.content || "").trim();
  if (!rawTopic || !content) {
    throw new Error("memory append 必须提供 --topic <slug> 与 --content <追加正文>");
  }
  const topic = toValidSkillName(rawTopic);
  const filePath = path.join(path.resolve(targetRoot), ".awp", "memory", `${topic}.md`);
  if (!fs.existsSync(filePath)) {
    throw new Error(`未找到记忆文件: .awp/memory/${topic}.md（请先使用 save 创建）`);
  }
  const parsed = parseMemoryMarkdown(readFileBufferChecked(filePath).text);
  const meta = parsed.meta;
  const extraAnchors = splitCsv(opts.anchors).map((a) => a.replace(/\\/g, "/"));
  const extraTriggers = splitCsv(opts.triggers).map((t) => t.replace(/\\/g, "/"));
  meta.anchors = [...new Set([...(meta.anchors || []), ...extraAnchors])];
  meta.triggers = [...new Set([...(meta.triggers || []), ...extraTriggers])];
  meta.anchorHashes = computeAnchorHashes(targetRoot, meta.anchors);
  meta.verifiedAt = new Date().toISOString();

  const nextBody = `${parsed.body.trimEnd()}\n\n${content}\n`;
  writeUtf8NoBom(filePath, serializeMemoryMarkdown(meta, nextBody));
  return { ok: true, topic, relPath: `.awp/memory/${topic}.md`, meta };
}

export function patchMemory(targetRoot, opts = {}) {
  const rawTopic = String(opts.topic || "").trim();
  const oldText = opts.old !== undefined ? String(opts.old) : opts.oldText !== undefined ? String(opts.oldText) : "";
  const newText = opts.new !== undefined ? String(opts.new) : opts.newText !== undefined ? String(opts.newText) : "";
  if (!rawTopic || !oldText) {
    throw new Error("memory patch 必须提供 --topic <slug> 与 --old <待替换片段>");
  }
  const topic = toValidSkillName(rawTopic);
  const filePath = path.join(path.resolve(targetRoot), ".awp", "memory", `${topic}.md`);
  if (!fs.existsSync(filePath)) {
    throw new Error(`未找到记忆文件: .awp/memory/${topic}.md`);
  }
  const parsed = parseMemoryMarkdown(readFileBufferChecked(filePath).text);
  if (!parsed.body.includes(oldText)) {
    throw new Error(`记忆 .awp/memory/${topic}.md 中未找到匹配片段`);
  }
  const nextBody = parsed.body.replaceAll(oldText, newText);
  const meta = parsed.meta;
  meta.verifiedAt = new Date().toISOString();
  writeUtf8NoBom(filePath, serializeMemoryMarkdown(meta, nextBody));
  return { ok: true, topic, relPath: `.awp/memory/${topic}.md`, meta };
}

export function confirmMemory(targetRoot, opts = {}) {
  const topic = toValidSkillName(String(opts.topic || "").trim());
  const filePath = path.join(path.resolve(targetRoot), ".awp", "memory", `${topic}.md`);
  if (!fs.existsSync(filePath)) {
    throw new Error(`未找到记忆文件: .awp/memory/${topic}.md`);
  }
  const parsed = parseMemoryMarkdown(readFileBufferChecked(filePath).text);
  const meta = parsed.meta;
  if (opts.anchors) {
    meta.anchors = splitCsv(opts.anchors).map((a) => a.replace(/\\/g, "/"));
  }
  meta.status = "active";
  meta.anchorHashes = computeAnchorHashes(targetRoot, meta.anchors || []);
  meta.verifiedAt = new Date().toISOString();
  writeUtf8NoBom(filePath, serializeMemoryMarkdown(meta, parsed.body));
  return { ok: true, topic, status: "active", anchors: meta.anchors, verifiedAt: meta.verifiedAt };
}

export function retireMemory(targetRoot, opts = {}) {
  const topic = toValidSkillName(String(opts.topic || "").trim());
  const fileName = `${topic}.md`;
  const filePath = path.join(path.resolve(targetRoot), ".awp", "memory", fileName);
  if (!fs.existsSync(filePath)) {
    throw new Error(`未找到记忆文件: .awp/memory/${fileName}`);
  }
  const parsed = parseMemoryMarkdown(readFileBufferChecked(filePath).text);
  const meta = parsed.meta;
  meta.status = "retired";
  meta.retiredReason = opts.reason ? String(opts.reason).trim() : "已过期";
  const replacedBy = opts["replaced-by"] || opts.replacedBy;
  if (replacedBy) {
    meta.replacedBy = toValidSkillName(String(replacedBy).trim());
  }
  let body = parsed.body.trimEnd();
  if (!body.includes("[已过期]")) {
    body += `\n\n> [已过期] 原因：${meta.retiredReason}${meta.replacedBy ? `（替代条目：${meta.replacedBy}.md）` : ""}\n`;
  } else {
    body += "\n";
  }
  writeUtf8NoBom(filePath, serializeMemoryMarkdown(meta, body));
  updateMemoryIndex(targetRoot, fileName, meta.title || topic, null, { markRetired: true });
  return { ok: true, topic, status: "retired", retiredReason: meta.retiredReason };
}

export function consolidateMemories(targetRoot, { apply = false } = {}) {
  const absRoot = path.resolve(targetRoot);
  const memDir = path.join(absRoot, ".awp", "memory");
  const indexPath = path.join(memDir, "INDEX.md");
  const audit = auditMemories(absRoot, { update: apply });
  const entries = listMemoryFiles(absRoot);
  const entryMap = new Map(entries.map((e) => [e.fileName, e]));

  const indexRaw = fs.existsSync(indexPath) ? readFileBufferChecked(indexPath).text : "# 长期记忆索引\n\n暂无\n";
  const rawLines = indexRaw.replace(/\r\n/g, "\n").split("\n");
  const seenTargets = new Set();
  const duplicateLines = [];
  const brokenIndexLinks = [];
  const indexedFiles = new Set();
  const cleanedLines = [];

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (cleanedLines.length > 0 && cleanedLines[cleanedLines.length - 1] !== "") {
        cleanedLines.push("");
      }
      continue;
    }
    const linkMatch = /\[[^\]]+\]\(([^)]+)\)/.exec(trimmed);
    if (linkMatch) {
      const target = linkMatch[1].trim();
      if (seenTargets.has(target)) {
        duplicateLines.push(trimmed);
        continue;
      }
      seenTargets.add(target);
      indexedFiles.add(target);
      if (!target.includes("/") && target.toLowerCase().endsWith(".md") && !entryMap.has(target)) {
        brokenIndexLinks.push(target);
      }
      const matchedEntry = entryMap.get(target);
      if (matchedEntry) {
        const meta = parseMemoryMarkdown(readFileBufferChecked(matchedEntry.filePath).text).meta;
        if (meta.status === "retired" && !trimmed.includes("已过期")) {
          cleanedLines.push(`${trimmed}（已过期）`);
          continue;
        }
      }
    }
    cleanedLines.push(line);
  }

  const unindexedActive = [];
  for (const entry of entries) {
    const meta = parseMemoryMarkdown(readFileBufferChecked(entry.filePath).text).meta;
    if (!indexedFiles.has(entry.fileName) && meta.status !== "retired") {
      unindexedActive.push({ fileName: entry.fileName, title: meta.title || entry.topic, triggers: meta.triggers || [] });
      if (apply) {
        const whenText = meta.triggers.length > 0 ? `涉及 ${meta.triggers.join(", ")} 时读取` : "命中主题或锚点时读取";
        cleanedLines.push(`- [${meta.title || entry.topic}](${entry.fileName}) · ${whenText}。`);
      }
    }
  }

  // Scan dead-ends (active + archive) to suggest long-term pitfall memory candidates
  const deadEndSources = [path.join(absRoot, ".awp", "dead-ends.jsonl")];
  const archiveDir = path.join(absRoot, ".awp", "archive");
  if (fs.existsSync(archiveDir) && fs.lstatSync(archiveDir).isDirectory()) {
    for (const d of fs.readdirSync(archiveDir, { withFileTypes: true })) {
      if (d.isDirectory()) {
        const p = path.join(archiveDir, d.name, "dead-ends.jsonl");
        if (fs.existsSync(p)) deadEndSources.push(p);
      }
    }
  }
  const approachCounts = new Map();
  for (const src of deadEndSources) {
    if (!fs.existsSync(src)) continue;
    for (const row of readJsonl(src)) {
      const key = String(row.approach || "").trim();
      if (!key) continue;
      const cur = approachCounts.get(key) || { approach: key, reason: row.reason, avoidRule: row.avoidRule, files: row.files || [], count: 0, global: false };
      cur.count += 1;
      if (row.taskId === "global") cur.global = true;
      approachCounts.set(key, cur);
    }
  }
  const promotionCandidates = [...approachCounts.values()].filter((c) => c.count >= 2 || c.global);

  let applied = false;
  if (apply && fs.existsSync(memDir)) {
    const finalLines = cleanedLines.filter((l, idx, arr) => {
      if (l.trim() === "暂无" && arr.some((x) => /\[[^\]]+\]\([^)]+\)/.test(x))) return false;
      return true;
    });
    const nextIndex = `${finalLines.join("\n").replace(/\n+$/, "")}\n`;
    writeUtf8NoBom(indexPath, nextIndex);
    if (fs.existsSync(path.join(absRoot, ".awp"))) {
      appendJsonl(path.join(absRoot, ".awp", "journal.jsonl"), {
        ts: new Date().toISOString(),
        type: "memory.consolidated",
        suspectCount: audit.suspect.length,
        dedupedIndexLines: duplicateLines.length,
        addedIndexEntries: unindexedActive.length,
      });
    }
    applied = true;
  }

  const indexLineCount = rawLines.length;
  return {
    ok: true,
    applied,
    totalMemories: audit.total,
    suspect: audit.suspect,
    duplicateIndexLines: duplicateLines,
    brokenIndexLinks,
    unindexedActive,
    indexLineCount,
    indexOverBudget: indexLineCount > 200,
    promotionCandidates,
  };
}

function printHelp() {
  console.log(`AWP 代码锚定记忆与代谢 (awp memory)

用法:
  awp memory save        --topic SLUG --title TEXT --content TEXT [--type decision|feedback|pitfall|reference|user] [--anchor-mode smart|strict] [--when TEXT] [--anchors a,b] [--triggers g1,g2]
  awp memory append      --topic SLUG --content TEXT [--anchors a,b] [--triggers g1,g2] [--target DIR] [--json]
  awp memory patch       --topic SLUG --old TEXT --new TEXT [--target DIR] [--json]
  awp memory audit       [--update] [--target DIR] [--json]
  awp memory confirm     --topic SLUG [--anchors a,b] [--target DIR] [--json]
  awp memory retire      --topic SLUG [--reason TEXT] [--replaced-by SLUG] [--target DIR] [--json]
  awp memory recall      [--files a,b] [--query TEXT] [--budget N] [--limit N] [--target DIR] [--json]
  awp memory consolidate [--apply] [--target DIR] [--json]`);
}

function main() {
  const args = process.argv.slice(2);
  const sub = args[0];
  if (!sub || sub === "--help" || sub === "-h" || sub === "help") {
    printHelp();
    return;
  }

  const valueFlags = new Set([
    "target",
    "topic",
    "title",
    "type",
    "anchor-mode",
    "content",
    "old",
    "new",
    "when",
    "anchors",
    "triggers",
    "reason",
    "replaced-by",
    "files",
    "query",
    "budget",
    "limit",
  ]);
  const { opts } = parseArgs(args.slice(1), valueFlags);
  const targetRoot = path.resolve(opts.target || process.cwd());

  try {
    if (sub === "save") {
      const res = saveMemory(targetRoot, opts);
      if (opts.json) console.log(JSON.stringify(res, null, 2));
      else console.log(`已写入代码锚定记忆: ${res.relPath} (type=${res.meta.type}, anchors=${res.meta.anchors.length}, triggers=${res.meta.triggers.length})`);
      return;
    }
    if (sub === "append") {
      const res = appendMemory(targetRoot, opts);
      if (opts.json) console.log(JSON.stringify(res, null, 2));
      else console.log(`已追加记忆正文: ${res.relPath}`);
      return;
    }
    if (sub === "patch") {
      const res = patchMemory(targetRoot, opts);
      if (opts.json) console.log(JSON.stringify(res, null, 2));
      else console.log(`已局部更新记忆: ${res.relPath}`);
      return;
    }
    if (sub === "audit") {
      const res = auditMemories(targetRoot, { update: Boolean(opts.update) });
      if (opts.json) {
        console.log(JSON.stringify({ ok: true, ...res }, null, 2));
      } else {
        console.log(`记忆健康审计: 共 ${res.total} 条，疑似过期 (suspect) ${res.suspect.length} 条`);
        for (const s of res.suspect) {
          console.log(`- [SUSPECT] ${s.relPath}: ${s.issues.map((i) => `${i.anchor}(${i.reason})`).join(", ")}`);
        }
      }
      return;
    }
    if (sub === "confirm") {
      const res = confirmMemory(targetRoot, opts);
      if (opts.json) console.log(JSON.stringify(res, null, 2));
      else console.log(`已复核并刷新记忆锚点: ${res.topic} -> active`);
      return;
    }
    if (sub === "retire") {
      const res = retireMemory(targetRoot, opts);
      if (opts.json) console.log(JSON.stringify(res, null, 2));
      else console.log(`已淘汰过期记忆（保留防断链）: ${res.topic} (${res.retiredReason})`);
      return;
    }
    if (sub === "recall") {
      const files = opts.files ? splitCsv(opts.files) : getChangedCodeFiles(targetRoot);
      const recallRes = recallMemoriesWithBudget(targetRoot, {
        files,
        query: opts.query || "",
        maxChars: opts.budget ? Number(opts.budget) : 4000,
        maxItems: opts.limit ? Number(opts.limit) : 5,
      });
      const matched = recallRes.matched;
      if (opts.json) {
        console.log(
          JSON.stringify(
            {
              ok: true,
              files,
              count: matched.length,
              totalCandidates: recallRes.totalCandidates,
              usedChars: recallRes.usedChars,
              budgetChars: recallRes.budgetChars,
              truncated: recallRes.truncated,
              matched,
            },
            null,
            2,
          ),
        );
      } else {
        console.log(`按路径/关键词精准召回记忆 (命中 ${matched.length}/${recallRes.totalCandidates} 条, budget=${recallRes.usedChars}/${recallRes.budgetChars}):`);
        for (const m of matched) {
          console.log(`- [${m.status}] ${m.relPath} (score=${m.score}, ${m.matchedBy.join(", ")})`);
        }
      }
      return;
    }
    if (sub === "consolidate") {
      const res = consolidateMemories(targetRoot, { apply: Boolean(opts.apply) });
      if (opts.json) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(`记忆整理报告 (applied=${res.applied}): 共 ${res.totalMemories} 条, suspect=${res.suspect.length}, 重复索引=${res.duplicateIndexLines.length}, 漏索引=${res.unindexedActive.length}, 待升华死胡同=${res.promotionCandidates.length}`);
      }
      return;
    }
    throw new Error(`未知 memory 子命令 "${sub}"`);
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
