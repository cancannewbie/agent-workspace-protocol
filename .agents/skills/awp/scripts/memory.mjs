#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  getChangedCodeFiles,
  lstatSafe,
  matchSimpleGlob,
  parseArgs,
  readFileBufferChecked,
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

export function parseMemoryMarkdown(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  if (!match) {
    return {
      hasFrontmatter: false,
      meta: {
        title: null,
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
        const expectedHash = meta.anchorHashes?.[file];
        if (expectedHash && sha256Buffer(buf) !== expectedHash) {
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

export function recallMemories(targetRoot, { files = [], query = "" } = {}) {
  const absRoot = path.resolve(targetRoot);
  const entries = listMemoryFiles(absRoot);
  const normFiles = files.map((f) => String(f).replace(/\\/g, "/").replace(/^\.\//, "")).filter(Boolean);
  const qLower = String(query || "").trim().toLowerCase();
  const matched = [];

  for (const entry of entries) {
    const rawText = readFileBufferChecked(entry.filePath).text;
    const parsed = parseMemoryMarkdown(rawText);
    const meta = parsed.meta;
    if (meta.status === "retired") continue;

    const matchedBy = [];
    for (const f of normFiles) {
      for (const anchor of meta.anchors || []) {
        const { file } = splitAnchor(anchor);
        if (file === f) matchedBy.push(`anchor:${anchor}`);
      }
      for (const trig of meta.triggers || []) {
        if (matchSimpleGlob(f, trig)) matchedBy.push(`trigger:${trig}`);
      }
    }

    if (qLower) {
      const haystacks = [entry.topic, meta.title || "", ...(meta.triggers || [])];
      if (haystacks.some((h) => h.toLowerCase().includes(qLower))) {
        matchedBy.push(`query:${query}`);
      }
    }

    if (matchedBy.length > 0) {
      matched.push({
        topic: entry.topic,
        relPath: entry.relPath,
        title: meta.title || entry.topic,
        status: meta.status || "active",
        matchedBy: [...new Set(matchedBy)],
        body: parsed.body.trim(),
      });
    }
  }

  return matched;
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
  if (!raw || !String(raw).trim()) return [];
  return String(raw)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function cmdSave(targetRoot, opts) {
  const rawTopic = String(opts.topic || "").trim();
  const title = String(opts.title || rawTopic).trim();
  const content = String(opts.content || "").trim();
  if (!rawTopic || !content) {
    throw new Error("memory save 必须提供 --topic <slug> 与 --content <正文>");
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

function cmdConfirm(targetRoot, opts) {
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

function cmdRetire(targetRoot, opts) {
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
  if (opts["replaced-by"]) {
    meta.replacedBy = toValidSkillName(String(opts["replaced-by"]).trim());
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

function printHelp() {
  console.log(`AWP 代码锚定记忆与代谢 (awp memory)

用法:
  awp memory save    --topic SLUG --title TEXT --content TEXT [--when TEXT] [--anchors a,b] [--triggers g1,g2]
  awp memory audit   [--update] [--target DIR] [--json]
  awp memory confirm --topic SLUG [--target DIR] [--json]
  awp memory retire  --topic SLUG [--reason TEXT] [--replaced-by SLUG] [--target DIR] [--json]
  awp memory recall  [--files a,b] [--query TEXT] [--target DIR] [--json]`);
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
    "content",
    "when",
    "anchors",
    "triggers",
    "reason",
    "replaced-by",
    "files",
    "query",
  ]);
  const { opts } = parseArgs(args.slice(1), valueFlags);
  const targetRoot = path.resolve(opts.target || process.cwd());

  try {
    if (sub === "save") {
      const res = cmdSave(targetRoot, opts);
      if (opts.json) console.log(JSON.stringify(res, null, 2));
      else console.log(`已写入代码锚定记忆: ${res.relPath} (anchors=${res.meta.anchors.length}, triggers=${res.meta.triggers.length})`);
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
      const res = cmdConfirm(targetRoot, opts);
      if (opts.json) console.log(JSON.stringify(res, null, 2));
      else console.log(`已复核并刷新记忆锚点: ${res.topic} -> active`);
      return;
    }
    if (sub === "retire") {
      const res = cmdRetire(targetRoot, opts);
      if (opts.json) console.log(JSON.stringify(res, null, 2));
      else console.log(`已淘汰过期记忆（保留防断链）: ${res.topic} (${res.retiredReason})`);
      return;
    }
    if (sub === "recall") {
      const files = opts.files ? splitCsv(opts.files) : getChangedCodeFiles(targetRoot);
      const matched = recallMemories(targetRoot, { files, query: opts.query || "" });
      if (opts.json) {
        console.log(JSON.stringify({ ok: true, files, count: matched.length, matched }, null, 2));
      } else {
        console.log(`按路径/关键词精准召回记忆 (命中 ${matched.length} 条):`);
        for (const m of matched) {
          console.log(`- [${m.status}] ${m.relPath} (${m.matchedBy.join(", ")})`);
        }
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
