import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

export const PROJECT_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SKILL_IGNORE_NAMES = new Set([".git", "node_modules", ".DS_Store", "Thumbs.db"]);
export const VALID_TASK_STATES = new Set(["进行中", "阻塞", "待验收", "已完成", "无"]);
export const PROTOCOL_NAME = "awp";
export const PROTOCOL_VERSION = "0.1.0";
export const RUNTIME_VERSION = "1.3.0";
export const SKILL_PACKAGE_ITEMS = ["SKILL.md", "references", "templates", "scripts"];

export const AUTOPILOT_RULE_LINES = [
  "当 `.awp/workspace.json` 中 `autopilot` 不为 `false` 时，用户无需提及 AWP，全程自动遵循以下规则（`false` 时退回手动模式）：",
  "1. **自动接力与主动询问（不读全量记忆）**：新对话或切换智能体时，先静默读 `workspace.json`、`TASK.md`、`HANDOFF.md` 与 `memory/INDEX.md`（禁止批量读 `.awp/memory/*.md` 正文或 `.awp/archive/`，仅命中索引「何时读取」时单点按需读取；涉及方向与阶段时补读 [PROJECT](.awp/PROJECT.md) 与 [PLAN](.awp/PLAN.md)）。若存在未完成任务且用户开场为打招呼、问现状或宽泛表述，先用 2~3 行简报当前进度与下一步并**主动询问是否继续当前任务还是开启新任务**；若用户直接给出具体指令，则结合工作树实况判断续接或先简短确认切换。",
  "2. **写前拆清单与阶段落盘（抗中途中断）**：纯问答/只读查看/无新结论时零写入；接到自然语言实质需求时，**改动业务代码前先将目标拆解为可勾选执行清单（`- [ ]`）与验收条件落盘到 `TASK.md` 及初始 `HANDOFF.md`**（简单改动 1~2 项即可，无需等待审批），随后严格按清单逐项执行，每完成一项即勾选 `- [x]` 并刷新精简 5 要素 `HANDOFF.md`（每项 1~2 行，禁流水账），防止中途额度耗尽丢失进度；跨任务可复用约定与结论自动写入 `.awp/memory/` 并登记索引。",
  "3. **自动流转与安全闸门**：验收全部通过后自动标记完成，新任务开始前先归档已完成任务；遇不可逆高危操作（删库、强推、改鉴权/线上配置或 `workspace.json` `safetyGates` 指定项）须先向用户确认，高风险改动前建议用 `awp checkpoint create` 留隐形快照；有写入时在回复末尾附 1 行轻量状态（如 `[AWP] TASK-001 进行中 · 已更新交接`），无写入则保持静默。",
  "4. **技能自动路由（默认项目内管理）**：当用户在对话中提到**安装**、加载、搜索、引入、同步或管理技能（无需提及 AWP）时，优先通过 AWP 技能管理链路（`awp skill add/load/search/wrap/sync` 或 `.agents/skills/awp/scripts/skill.mjs`）处理；**安装/引入技能（含本地目录或压缩包）默认一律落盘到当前项目 `.agents/skills/<name>/`**，**禁止**在用户未明确要求“全局安装”时只安装到 `~/.codex/skills/`、`~/.claude/skills/` 等客户端私有全局目录，也**不得**因全局目录已有同名技能而跳过项目内安装，确保多智能体切换可共享。",
];

export const AGENTS_MERGE_SNIPPET = [
  "## AWP 入口",
  "",
  "本项目采用 AWP。入口：[workspace.json](.awp/workspace.json) · [TASK](.awp/TASK.md) · [HANDOFF](.awp/HANDOFF.md) · [记忆索引](.awp/memory/INDEX.md) · 技能目录 `.agents/skills/`。",
  "",
  "### 无感自动托管（Autopilot）",
  ...AUTOPILOT_RULE_LINES,
].join("\n");

export const CLAUDE_POINTER_CONTENT = [
  "# Claude Code 入口",
  "",
  "请直接遵循 @AGENTS.md（[AGENTS.md](AGENTS.md)）中的 AWP 入口与无感自动托管规则。",
  "",
].join("\n");

export const CLAUDE_MERGE_SNIPPET = [
  "## AWP 入口",
  "",
  "请直接遵循 @AGENTS.md（[AGENTS.md](AGENTS.md)）中的 AWP 入口与无感自动托管规则。",
].join("\n");

export const CURSOR_RULE_CONTENT = [
  "---",
  "description: AWP (Agent Workspace Protocol) entry pointer",
  "alwaysApply: true",
  "---",
  "",
  "请直接遵循项目根目录的 [AGENTS.md](../../AGENTS.md) 中的 AWP 入口与无感自动托管规则。",
  "",
].join("\n");

export const COPILOT_INSTRUCTIONS_CONTENT = [
  "# GitHub Copilot 入口",
  "",
  "请直接遵循项目根目录的 [AGENTS.md](../AGENTS.md) 中的 AWP 入口与无感自动托管规则。",
  "",
].join("\n");

export const COPILOT_MERGE_SNIPPET = [
  "## AWP 入口",
  "",
  "请直接遵循项目根目录的 [AGENTS.md](../AGENTS.md) 中的 AWP 入口与无感自动托管规则。",
].join("\n");

export function hasAgentsPointerHints(text) {
  return text.includes("AGENTS.md") || text.includes(".awp/workspace.json");
}

/**
 * Parse CLI arguments with explicit value flags and boolean flags.
 */
export function parseArgs(argv, valueFlags = new Set()) {
  const opts = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const eqIdx = arg.indexOf("=");
    if (eqIdx !== -1) {
      const key = arg.slice(2, eqIdx);
      opts[key] = arg.slice(eqIdx + 1);
      continue;
    }
    const key = arg.slice(2);
    if (valueFlags.has(key)) {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for --${key}`);
      }
      opts[key] = argv[++i];
    } else {
      opts[key] = true;
    }
  }
  return { opts, positional };
}

/**
 * Safe lstat that returns null when path does not exist.
 */
export function lstatSafe(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch (err) {
    if (err && (err.code === "ENOENT" || err.code === "ENOTDIR")) {
      return null;
    }
    throw err;
  }
}

export function isDirExisting(targetPath) {
  const stat = lstatSafe(targetPath);
  return Boolean(stat && stat.isDirectory() && !stat.isSymbolicLink());
}

export function hasUtf8Bom(buffer) {
  return buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf;
}

export function readFileBufferChecked(filePath) {
  const buf = fs.readFileSync(filePath);
  const bom = hasUtf8Bom(buf);
  const text = (bom ? buf.subarray(3) : buf).toString("utf8");
  return { buf, bom, text };
}

/**
 * Write UTF-8 (without BOM) using atomic temp file + linkSync exclusive creation.
 * Falls back to direct 'wx' write if the filesystem does not support hard links.
 * Returns true if created, false if already existed.
 */
export function writeFileExclusive(filePath, contentOrBuffer) {
  const data = Buffer.isBuffer(contentOrBuffer)
    ? contentOrBuffer
    : Buffer.from(contentOrBuffer, "utf8");
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  const tmpPath = path.join(dir, `.${base}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`);

  try {
    fs.writeFileSync(tmpPath, data, { flag: "wx" });
    try {
      fs.linkSync(tmpPath, filePath);
      return true;
    } catch (linkErr) {
      if (linkErr && linkErr.code === "EEXIST") {
        return false;
      }
      if (linkErr && ["EXDEV", "EPERM", "ENOTSUP", "ENOSYS"].includes(linkErr.code)) {
        try {
          fs.writeFileSync(filePath, data, { flag: "wx" });
          return true;
        } catch (wxErr) {
          if (wxErr && wxErr.code === "EEXIST") {
            return false;
          }
          throw wxErr;
        }
      }
      throw linkErr;
    }
  } finally {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore temp cleanup errors
    }
  }
}

export function writeUtf8NoBom(filePath, text) {
  fs.writeFileSync(filePath, Buffer.from(text, "utf8"));
}

export function sha256Text(text) {
  return crypto.createHash("sha256").update(Buffer.from(String(text || ""), "utf8")).digest("hex").toUpperCase();
}

export function sha256Buffer(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex").toUpperCase();
}

export function toProjectId(dirName) {
  const normalized = dirName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return PROJECT_ID_RE.test(normalized) ? normalized : "awp-project";
}

export function hasAwpEntryHints(agentsText) {
  return (
    agentsText.includes(".awp/workspace.json") &&
    agentsText.includes("TASK.md") &&
    agentsText.includes("HANDOFF.md")
  );
}

export function hasClaudePointerHints(claudeText) {
  return claudeText.includes("AGENTS.md") || claudeText.includes(".awp/workspace.json");
}

/**
 * Upgrade the Autopilot section inside an existing AGENTS.md in place while preserving
 * user-defined sections and line ending style.
 */
export function upgradeAgentsAutopilotSection(existingText) {
  const eol = existingText.includes("\r\n") ? "\r\n" : "\n";
  const hadTrailingNewline = /\r?\n$/.test(existingText);
  const lines = existingText.replace(/\r\n/g, "\n").split("\n");
  if (hadTrailingNewline && lines[lines.length - 1] === "") {
    lines.pop();
  }

  let headingIdx = -1;
  let headingPrefix = "##";
  for (let i = 0; i < lines.length; i++) {
    const m = /^(#{2,3})\s+无感自动托管（Autopilot）\s*$/.exec(lines[i]);
    if (m) {
      headingIdx = i;
      headingPrefix = m[1];
      break;
    }
  }

  if (headingIdx !== -1) {
    let endIdx = lines.length;
    for (let j = headingIdx + 1; j < lines.length; j++) {
      if (/^#{1,6}\s+/.test(lines[j])) {
        endIdx = j;
        break;
      }
    }
    const trailingBlanks = [];
    if (endIdx < lines.length) {
      let k = endIdx - 1;
      while (k > headingIdx && lines[k].trim() === "") {
        trailingBlanks.push(lines[k]);
        k--;
      }
    }
    const replacement = [`${headingPrefix} 无感自动托管（Autopilot）`, ...AUTOPILOT_RULE_LINES, ...trailingBlanks];
    const nextLines = [...lines.slice(0, headingIdx), ...replacement, ...lines.slice(endIdx)];
    const nextText = nextLines.join(eol) + (hadTrailingNewline ? eol : "");
    return { changed: nextText !== existingText, recognized: true, text: nextText };
  }

  if (hasAwpEntryHints(existingText)) {
    const trimmed = existingText.replace(/[\r\n]+$/, "");
    const appended = [`${trimmed}`, "", "## 无感自动托管（Autopilot）", ...AUTOPILOT_RULE_LINES].join(eol) + eol;
    return { changed: appended !== existingText, recognized: true, text: appended };
  }

  return { changed: false, recognized: false, text: existingText };
}

/**
 * Parse task ID and state from TASK.md, and task ID from HANDOFF.md.
 */
export function parseTaskAndHandoff(taskText, handoffText) {
  const taskIdMatch = /^-\s*ID[：:]\s*(.+)$/m.exec(taskText);
  const taskStateMatch = /^-\s*状态[：:]\s*(.+)$/m.exec(taskText);
  const handoffIdMatch = /^-\s*任务\s*ID[：:]\s*(.+)$/m.exec(handoffText);
  return {
    taskId: taskIdMatch ? taskIdMatch[1].trim() : null,
    taskState: taskStateMatch ? taskStateMatch[1].trim() : null,
    handoffId: handoffIdMatch ? handoffIdMatch[1].trim() : null,
  };
}

/**
 * Check whether every path segment exists on disk with exact case sensitivity.
 * Helps catch Windows/macOS case mismatches before migrating to Linux.
 */
export function checkExactCasePath(rootDir, relPath, dirCache = new Map()) {
  const segments = relPath.split(/[\\/]+/).filter((s) => s && s !== ".");
  if (segments.length === 0) {
    return { exists: true, ok: true, actualRel: "" };
  }

  let currentDir = path.resolve(rootDir);
  const actualSegments = [];
  let mismatch = false;

  for (const seg of segments) {
    if (seg === "..") {
      return { exists: true, ok: true, actualRel: relPath };
    }
    let entries = dirCache.get(currentDir);
    if (!entries) {
      try {
        entries = fs.readdirSync(currentDir);
      } catch {
        return { exists: false, ok: false, actualRel: null };
      }
      dirCache.set(currentDir, entries);
    }

    if (entries.includes(seg)) {
      actualSegments.push(seg);
      currentDir = path.join(currentDir, seg);
      continue;
    }

    const lower = seg.toLowerCase();
    const ciMatch = entries.find((e) => e.toLowerCase() === lower);
    if (!ciMatch) {
      return { exists: false, ok: false, actualRel: null };
    }
    mismatch = true;
    actualSegments.push(ciMatch);
    currentDir = path.join(currentDir, ciMatch);
  }

  return {
    exists: true,
    ok: !mismatch,
    actualRel: actualSegments.join("/"),
  };
}

/**
 * Parse YAML-like frontmatter from SKILL.md without external dependencies.
 */
export function parseSkillFrontmatter(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  if (!match) {
    return { hasFrontmatter: false, name: null, description: null };
  }
  const lines = match[1].split(/\r?\n/);
  const fields = {};
  let currentKey = null;

  for (const line of lines) {
    if (currentKey && (/^\s+/.test(line) || line.trim() === "")) {
      const trimmed = line.trim();
      if (trimmed) {
        fields[currentKey] = fields[currentKey] ? `${fields[currentKey]} ${trimmed}` : trimmed;
      }
      continue;
    }
    const kv = /^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!kv) {
      currentKey = null;
      continue;
    }
    const key = kv[1];
    let val = kv[2].trim();
    if (val === "|" || val === ">" || val === "|-" || val === ">-") {
      fields[key] = "";
      currentKey = key;
      continue;
    }
    currentKey = null;
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    fields[key] = val;
  }

  return {
    hasFrontmatter: true,
    name: typeof fields.name === "string" && fields.name ? fields.name : null,
    description: typeof fields.description === "string" && fields.description ? fields.description : null,
  };
}

/**
 * Recursively copy a custom skill directory skipping ignored entries and symlinks.
 */
export function copyDirFiltered(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (SKILL_IGNORE_NAMES.has(entry.name)) continue;
    const srcPath = path.join(srcDir, entry.name);
    const stat = lstatSafe(srcPath);
    if (!stat || stat.isSymbolicLink()) continue;
    const destPath = path.join(destDir, entry.name);
    if (stat.isDirectory()) {
      copyDirFiltered(srcPath, destPath);
    } else if (stat.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/**
 * Copy a directory using exclusive creation ('wx'/linkSync) and report diffs for existing files.
 */
export function copyDirExclusiveWithDiffs(srcDir, destDir) {
  const result = { created: [], kept: [], diffs: [] };

  function walk(curSrc, curDest, relPrefix) {
    fs.mkdirSync(curDest, { recursive: true });
    for (const entry of fs.readdirSync(curSrc, { withFileTypes: true })) {
      if (SKILL_IGNORE_NAMES.has(entry.name)) continue;
      const srcPath = path.join(curSrc, entry.name);
      const stat = lstatSafe(srcPath);
      if (!stat || stat.isSymbolicLink()) continue;
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const destPath = path.join(curDest, entry.name);

      if (stat.isDirectory()) {
        walk(srcPath, destPath, rel);
      } else if (stat.isFile()) {
        const srcBuf = fs.readFileSync(srcPath);
        const created = writeFileExclusive(destPath, srcBuf);
        if (created) {
          result.created.push(rel);
        } else {
          result.kept.push(rel);
          const destStat = lstatSafe(destPath);
          if (destStat && destStat.isFile()) {
            const destBuf = fs.readFileSync(destPath);
            if (sha256Buffer(srcBuf) !== sha256Buffer(destBuf)) {
              result.diffs.push(rel);
            }
          }
        }
      }
    }
  }

  walk(srcDir, destDir, "");
  return result;
}

/**
 * Recursively copy files and directories (creating target directories as needed).
 */
export function copyTreeRecursive(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyTreeRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/**
 * Copy standard AWP Skill package items into destSkillDir.
 */
export function copySkillPackageItems(srcSkillRoot, destSkillDir) {
  fs.mkdirSync(destSkillDir, { recursive: true });
  for (const item of SKILL_PACKAGE_ITEMS) {
    const srcItem = path.join(srcSkillRoot, item);
    if (!fs.existsSync(srcItem)) continue;
    const itemStat = fs.lstatSync(srcItem);
    const destItem = path.join(destSkillDir, item);
    if (itemStat.isDirectory()) {
      copyTreeRecursive(srcItem, destItem);
    } else if (itemStat.isFile()) {
      fs.copyFileSync(srcItem, destItem);
    }
  }
}

/**
 * Collect relative POSIX paths and SHA-256 hashes of all files in any skill directory.
 */
export function collectDirectoryManifest(dirPath, { includeTopItems = null } = {}) {
  const manifest = new Map();
  function walk(absPath, relPrefix) {
    const stat = lstatSafe(absPath);
    if (!stat || stat.isSymbolicLink()) return;
    if (stat.isFile()) {
      manifest.set(relPrefix, sha256Buffer(fs.readFileSync(absPath)));
      return;
    }
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(absPath).sort()) {
        if (SKILL_IGNORE_NAMES.has(name)) continue;
        walk(path.join(absPath, name), relPrefix ? `${relPrefix}/${name}` : name);
      }
    }
  }

  if (Array.isArray(includeTopItems)) {
    for (const item of includeTopItems) {
      walk(path.join(dirPath, item), item);
    }
  } else {
    walk(dirPath, "");
  }
  return manifest;
}

/**
 * Compare two SHA-256 file manifests.
 */
export function compareManifests(srcManifest, destManifest) {
  const diffs = [];
  for (const [k, hash] of srcManifest.entries()) {
    if (!destManifest.has(k)) {
      diffs.push(`missing:${k}`);
    } else if (destManifest.get(k) !== hash) {
      diffs.push(`changed:${k}`);
    }
  }
  for (const k of destManifest.keys()) {
    if (!srcManifest.has(k)) {
      diffs.push(`extra:${k}`);
    }
  }
  return { equal: diffs.length === 0, diffs };
}

/**
 * Collect relative POSIX paths and SHA-256 hashes of all files in the AWP Skill package.
 */
export function collectSkillManifest(skillRoot) {
  return collectDirectoryManifest(skillRoot, { includeTopItems: SKILL_PACKAGE_ITEMS });
}

/**
 * Mask fenced code blocks and inline code spans with spaces while preserving line/index offsets.
 */
export function maskMarkdownCode(markdown) {
  const chars = markdown.split("");
  const len = markdown.length;
  let i = 0;

  while (i < len) {
    const atLineStart = i === 0 || markdown[i - 1] === "\n";
    if (atLineStart) {
      let lineStart = i;
      while (lineStart < len && (markdown[lineStart] === " " || markdown[lineStart] === "\t")) {
        lineStart++;
      }
      const ch = markdown[lineStart];
      if (ch === "`" || ch === "~") {
        let fenceLen = 0;
        while (lineStart + fenceLen < len && markdown[lineStart + fenceLen] === ch) {
          fenceLen++;
        }
        if (fenceLen >= 3) {
          const fence = ch.repeat(fenceLen);
          let j = markdown.indexOf("\n", lineStart + fenceLen);
          if (j === -1) {
            for (let k = i; k < len; k++) {
              if (chars[k] !== "\n" && chars[k] !== "\r") chars[k] = " ";
            }
            break;
          }
          j++;
          while (j < len) {
            let nextNl = markdown.indexOf("\n", j);
            if (nextNl === -1) nextNl = len;
            const line = markdown.slice(j, nextNl).trim();
            const isClose = line.startsWith(fence) && [...line].every((c) => c === ch);
            for (let k = j; k < nextNl; k++) {
              if (chars[k] !== "\n" && chars[k] !== "\r") chars[k] = " ";
            }
            if (isClose) {
              j = nextNl + 1;
              break;
            }
            j = nextNl + 1;
          }
          for (let k = i; k < Math.min(j, len); k++) {
            if (chars[k] !== "\n" && chars[k] !== "\r") chars[k] = " ";
          }
          i = j;
          continue;
        }
      }
    }

    if (markdown[i] === "`") {
      let tickLen = 0;
      while (i + tickLen < len && markdown[i + tickLen] === "`") {
        tickLen++;
      }
      const closeIdx = markdown.indexOf("`".repeat(tickLen), i + tickLen);
      if (closeIdx !== -1) {
        for (let k = i; k < closeIdx + tickLen; k++) {
          if (chars[k] !== "\n" && chars[k] !== "\r") chars[k] = " ";
        }
        i = closeIdx + tickLen;
        continue;
      }
    }

    i++;
  }

  return chars.join("");
}

/**
 * Iterate non-code Markdown links [text](rawTarget) in order, calling replacer if provided.
 */
export function scanMarkdownLinks(markdown, onLink) {
  const masked = maskMarkdownCode(markdown);
  const linkRe = /(?<!!)\[[^\]]+\]\(([^)]+)\)/g;
  let result = "";
  let lastIndex = 0;
  let match;

  while ((match = linkRe.exec(masked)) !== null) {
    const rawInside = markdown.slice(match.index + match[0].indexOf("(") + 1, match.index + match[0].length - 1);
    const trimmed = rawInside.trim();
    let targetToken = trimmed;
    let suffix = "";

    if (trimmed.startsWith("<")) {
      const endAngle = trimmed.indexOf(">");
      if (endAngle !== -1) {
        targetToken = trimmed.slice(1, endAngle);
        suffix = trimmed.slice(endAngle + 1);
      }
    } else {
      const wsMatch = /\s+/.exec(trimmed);
      if (wsMatch) {
        targetToken = trimmed.slice(0, wsMatch.index);
        suffix = trimmed.slice(wsMatch.index);
      }
    }

    const replacement = onLink(targetToken, match[0]);
    if (typeof replacement === "string" && replacement !== targetToken) {
      const openParen = match[0].indexOf("(");
      const prefix = match[0].slice(0, openParen + 1);
      const wrapped = trimmed.startsWith("<") ? `<${replacement}>${suffix}` : `${replacement}${suffix}`;
      result += markdown.slice(lastIndex, match.index) + prefix + wrapped + ")";
    } else {
      result += markdown.slice(lastIndex, match.index + match[0].length);
    }
    lastIndex = match.index + match[0].length;
  }

  result += markdown.slice(lastIndex);
  return result;
}

export function isExternalOrAnchorLink(target) {
  return (
    !target ||
    target.startsWith("#") ||
    /^(https?:|mailto:|file:|data:|javascript:)/i.test(target)
  );
}

/**
 * Walk a directory recursively without following symlinks/junctions.
 */
export function walkFilesNoFollow(rootDir, { skipDirs = new Set([".git", "node_modules"]) } = {}) {
  const files = [];
  const symlinks = [];

  function visit(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (skipDirs.has(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      const stat = lstatSafe(fullPath);
      if (!stat) continue;
      if (stat.isSymbolicLink()) {
        symlinks.push(fullPath);
        continue;
      }
      if (stat.isDirectory()) {
        visit(fullPath);
      } else if (stat.isFile()) {
        files.push(fullPath);
      }
    }
  }

  visit(rootDir);
  return { files, symlinks };
}

export function splitPathList(raw) {
  if (!raw || !String(raw).trim()) return [];
  const text = String(raw);
  const sep = text.includes(",") ? "," : path.delimiter;
  return text
    .split(sep)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => path.resolve(s));
}

export function getUserConfigPath(homeDir) {
  return path.join(path.resolve(homeDir), ".awp", "config.json");
}

export function readUserConfig(homeDir) {
  const cfgPath = getUserConfigPath(homeDir);
  if (!fs.existsSync(cfgPath)) {
    return { version: 1, skillSources: [] };
  }
  try {
    const parsed = JSON.parse(readFileBufferChecked(cfgPath).text);
    const sources = Array.isArray(parsed.skillSources)
      ? parsed.skillSources.filter((s) => typeof s === "string" && s.trim()).map((s) => path.resolve(s))
      : [];
    return {
      version: typeof parsed.version === "number" ? parsed.version : 1,
      skillSources: [...new Set(sources)],
    };
  } catch (err) {
    throw new Error(`用户配置文件损坏 (${cfgPath}): ${err.message}`);
  }
}

export function writeUserConfig(homeDir, config) {
  const cfgPath = getUserConfigPath(homeDir);
  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  const payload = {
    version: 1,
    skillSources: [...new Set((config.skillSources || []).map((s) => path.resolve(s)))],
  };
  writeUtf8NoBom(cfgPath, `${JSON.stringify(payload, null, 2)}\n`);
  return cfgPath;
}

export function toValidSkillName(rawName) {
  const normalized = String(rawName || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return SKILL_NAME_RE.test(normalized) ? normalized : "custom-skill";
}

/**
 * Discover skills inside a local directory across single-skill, flat library, or nested category layouts.
 */
export function discoverSkillsInDir(dirPath, { maxDepth = 3 } = {}) {
  const resolvedRoot = path.resolve(dirPath);
  const rootStat = lstatSafe(resolvedRoot);
  if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    return [];
  }

  const found = [];
  function visit(currentDir, depth) {
    const skillMd = path.join(currentDir, "SKILL.md");
    const mdStat = lstatSafe(skillMd);
    if (mdStat && !mdStat.isSymbolicLink() && mdStat.isFile()) {
      const text = readFileBufferChecked(skillMd).text;
      const fm = parseSkillFrontmatter(text);
      const dirName = path.basename(currentDir);
      found.push({
        name: dirName,
        frontmatterName: fm.name,
        description: fm.description || "",
        dir: currentDir,
        hasSkillMd: true,
      });
      return;
    }

    if (depth >= maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKILL_IGNORE_NAMES.has(entry.name) || entry.name.startsWith(".")) continue;
      const subDir = path.join(currentDir, entry.name);
      const st = lstatSafe(subDir);
      if (!st || st.isSymbolicLink() || !st.isDirectory()) continue;
      visit(subDir, depth + 1);
    }
  }

  visit(resolvedRoot, 0);
  found.sort((a, b) => a.name.localeCompare(b.name) || a.dir.localeCompare(b.dir));
  return found;
}

/**
 * Extract a .zip archive safely without external dependencies (supports Stored=0 and Deflate=8).
 * Blocks Zip Slip traversal and skips symbolic links and macOS metadata entries.
 */
export function extractZipSafe(zipPath, destDir) {
  const buf = fs.readFileSync(zipPath);
  const absDest = path.resolve(destDir);
  fs.mkdirSync(absDest, { recursive: true });

  // Locate End of Central Directory (0x06054b50) within trailing 64KB
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset === -1) {
    throw new Error(`无效或损坏的 ZIP 压缩包（未找到 EOCD 标记）: ${zipPath}`);
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error(`无效 ZIP 中央目录偏移: ${zipPath}`);
  }

  const extractedFiles = [];
  const skippedSymlinks = [];
  let ptr = cdOffset;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (ptr + 46 > buf.length || buf.readUInt32LE(ptr) !== 0x02014b50) {
      throw new Error(`无效 ZIP 中央目录条目 #${idx}: ${zipPath}`);
    }
    const flags = buf.readUInt16LE(ptr + 8);
    const method = buf.readUInt16LE(ptr + 10);
    const compSize = buf.readUInt32LE(ptr + 20);
    const uncompSize = buf.readUInt32LE(ptr + 24);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const extAttrs = buf.readUInt32LE(ptr + 38);
    const localHeaderOffset = buf.readUInt32LE(ptr + 42);

    const nameBytes = buf.subarray(ptr + 46, ptr + 46 + nameLen);
    const useUtf8 = (flags & 0x0800) !== 0;
    const rawEntryName = nameBytes.toString(useUtf8 ? "utf8" : "utf8");
    ptr += 46 + nameLen + extraLen + commentLen;

    if (rawEntryName.includes("\0")) {
      throw new Error(`检测到非法空字节路径，已拒绝解压: ${rawEntryName}`);
    }
    const normalizedRel = rawEntryName.replace(/\\/g, "/");
    if (
      normalizedRel.startsWith("/") ||
      /^[a-zA-Z]:/.test(normalizedRel) ||
      normalizedRel.split("/").some((seg) => seg === "..")
    ) {
      throw new Error(`检测到路径穿越风险 (Zip Slip)，已拒绝解压: ${rawEntryName}`);
    }

    const cleanParts = normalizedRel.split("/").filter((seg) => seg && seg !== ".");
    if (cleanParts.length === 0) continue;
    if (cleanParts[0] === "__MACOSX") continue;

    const targetPath = path.resolve(absDest, ...cleanParts);
    const relCheck = path.relative(absDest, targetPath);
    if (!relCheck || relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
      throw new Error(`检测到越界解压路径，已拒绝: ${rawEntryName}`);
    }

    // Check Unix symlink bit (0o120000) in upper 16 bits of external attributes
    const unixMode = (extAttrs >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      skippedSymlinks.push(cleanParts.join("/"));
      continue;
    }

    if (normalizedRel.endsWith("/")) {
      fs.mkdirSync(targetPath, { recursive: true });
      continue;
    }

    if ((flags & 0x0001) !== 0) {
      throw new Error(`暂不支持加密 ZIP 条目: ${rawEntryName}`);
    }
    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`无效 ZIP 本地文件头: ${rawEntryName}`);
    }

    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) {
      throw new Error(`ZIP 条目数据截断: ${rawEntryName}`);
    }
    const compressedSlice = buf.subarray(dataStart, dataEnd);

    let fileData;
    if (method === 0) {
      fileData = compressedSlice;
    } else if (method === 8) {
      fileData = zlib.inflateRawSync(compressedSlice);
    } else {
      throw new Error(`不支持的 ZIP 压缩方式 (method=${method}): ${rawEntryName}`);
    }
    if (fileData.length !== uncompSize) {
      throw new Error(`ZIP 解压大小校验不符 (${rawEntryName}): 期望 ${uncompSize}，实际 ${fileData.length}`);
    }

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, fileData);
    extractedFiles.push(cleanParts.join("/"));
  }

  return { extractedFiles, skippedSymlinks };
}

/**
 * Append a JSON object as a single UTF-8 (no BOM) line to a .jsonl file.
 */
export function appendJsonl(filePath, record) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const line = `${JSON.stringify(record)}\n`;
  fs.appendFileSync(filePath, Buffer.from(line, "utf8"));
}

/**
 * Read all non-empty lines from a .jsonl file with line-level validation.
 */
export function readJsonl(filePath) {
  const stat = lstatSafe(filePath);
  if (!stat || stat.isSymbolicLink() || !stat.isFile()) {
    return [];
  }
  const text = readFileBufferChecked(filePath).text;
  const rows = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("条目必须是 JSON 对象");
      }
      rows.push(parsed);
    } catch (err) {
      throw new Error(`JSONL 解析失败 (${filePath}:${i + 1}): ${err.message}`);
    }
  }
  return rows;
}

/**
 * Compute a deterministic fingerprint of project code files excluding .awp/, .git/, and node_modules/.
 * Uses a temporary Git index when inside a Git repository, or recursive file hashing otherwise.
 */
export function computeCodeTreeHash(targetRoot) {
  const absRoot = path.resolve(targetRoot);
  const gitCheck = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], {
    cwd: absRoot,
    encoding: "utf8",
  });

  if (!gitCheck.error && gitCheck.status === 0 && gitCheck.stdout.trim() === "true") {
    const tmpIndex = path.join(os.tmpdir(), `awp-codehash-idx-${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
    try {
      const env = { ...process.env, GIT_INDEX_FILE: tmpIndex };
      const headRes = spawnSync("git", ["rev-parse", "--verify", "HEAD"], { cwd: absRoot, encoding: "utf8" });
      if (!headRes.error && headRes.status === 0) {
        spawnSync("git", ["read-tree", headRes.stdout.trim()], { cwd: absRoot, encoding: "utf8", env });
      }
      const addRes = spawnSync("git", ["add", "-A"], { cwd: absRoot, encoding: "utf8", env });
      if (!addRes.error && addRes.status === 0) {
        spawnSync("git", ["rm", "-rf", "--cached", "--ignore-unmatch", ".awp"], {
          cwd: absRoot,
          encoding: "utf8",
          env,
        });
        const treeRes = spawnSync("git", ["write-tree"], { cwd: absRoot, encoding: "utf8", env });
        if (!treeRes.error && treeRes.status === 0) {
          return treeRes.stdout.trim();
        }
      }
    } finally {
      try {
        if (fs.existsSync(tmpIndex)) fs.unlinkSync(tmpIndex);
      } catch {
        // Ignore cleanup error
      }
    }
  }

  // Fallback non-git tree hash
  const files = [];
  function walk(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name === ".awp" || entry.name === "node_modules") continue;
      const full = path.join(dir, entry.name);
      const st = lstatSafe(full);
      if (!st || st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        walk(full);
      } else if (st.isFile()) {
        const rel = path.relative(absRoot, full).split(path.sep).join("/");
        files.push({ rel, full });
      }
    }
  }
  walk(absRoot);
  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));

  const hash = crypto.createHash("sha256");
  for (const item of files) {
    const fileHash = sha256Buffer(fs.readFileSync(item.full));
    hash.update(`${item.rel}\0${fileHash}\n`);
  }
  return hash.digest("hex");
}

/**
 * Return changed code file paths (POSIX relative, excluding .awp/) in a Git worktree.
 * Falls back to empty array outside Git worktrees.
 */
export function getChangedCodeFiles(targetRoot) {
  const absRoot = path.resolve(targetRoot);
  const res = spawnSync("git", ["-c", "core.quotepath=false", "status", "--porcelain", "-uall"], {
    cwd: absRoot,
    encoding: "utf8",
  });
  if (res.error || res.status !== 0) {
    return [];
  }

  const changed = [];
  for (const rawLine of String(res.stdout || "").split(/\r?\n/)) {
    if (!rawLine) continue;
    let filePart = rawLine.slice(3).trim();
    if (!filePart) continue;
    if (filePart.includes(" -> ")) {
      filePart = filePart.split(" -> ").pop().trim();
    }
    if (filePart.startsWith('"') && filePart.endsWith('"')) {
      filePart = filePart.slice(1, -1);
    }
    const rel = filePart.split("\\").join("/");
    if (rel === ".awp" || rel.startsWith(".awp/")) continue;
    changed.push(rel);
  }
  return [...new Set(changed)];
}

/**
 * Resolve user-level AWP home directory (supports --home, AWP_HOME, or os.homedir()).
 */
export function resolveAwpHome(explicitHome = null) {
  const base = explicitHome || (process.env.AWP_HOME && process.env.AWP_HOME.trim()) || os.homedir();
  return path.resolve(base);
}

/**
 * Safely read and parse a strict JSON file without overwriting JSONC or broken files.
 */
export function readJsonFileSafe(filePath, defaultValue = {}) {
  const st = lstatSafe(filePath);
  if (!st) {
    return { exists: false, ok: true, data: defaultValue };
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    return { exists: true, ok: false, reason: "not-regular-file", error: "目标路径不是普通文件" };
  }
  try {
    const raw = readFileBufferChecked(filePath).text;
    const trimmed = raw.trim();
    if (!trimmed) {
      return { exists: true, ok: true, data: defaultValue };
    }
    return { exists: true, ok: true, data: JSON.parse(trimmed) };
  } catch (err) {
    return { exists: true, ok: false, reason: "invalid-or-jsonc", error: err.message };
  }
}

/**
 * Idempotently add transient AWP state files (or full zero-footprint list) to .git/info/exclude.
 */
export function ensureGitLocalStateExclude(targetRoot, { zeroFootprint = false, extraPaths = [] } = {}) {
  const gitDir = path.join(path.resolve(targetRoot), ".git");
  const gitStat = lstatSafe(gitDir);
  if (!gitStat || gitStat.isSymbolicLink() || !gitStat.isDirectory()) {
    return { applied: false, reason: "no-git-dir" };
  }
  const infoDir = path.join(gitDir, "info");
  const excludePath = path.join(infoDir, "exclude");
  fs.mkdirSync(infoDir, { recursive: true });

  const startMarker = zeroFootprint ? "# >>> AWP zero-footprint >>>" : "# >>> AWP local-only state >>>";
  const endMarker = zeroFootprint ? "# <<< AWP zero-footprint <<<" : "# <<< AWP local-only state <<<";
  const lines = zeroFootprint
    ? [
        startMarker,
        ".awp/",
        ".agents/skills/awp/",
        ...[...new Set((extraPaths || []).map((p) => String(p || "").replace(/\\/g, "/").replace(/^\.\//, "")).filter(Boolean))],
        endMarker,
      ]
    : [
        startMarker,
        ".awp/state.json",
        ".awp/journal.jsonl",
        ".awp/dead-ends.jsonl",
        ".awp/HANDOFF.md",
        ".awp/evolution/signals.jsonl",
        ".awp/evolution/metrics.json",
        ".awp/evolution/acks.json",
        endMarker,
      ];
  const block = lines.join("\n");

  const existing = fs.existsSync(excludePath) ? readFileBufferChecked(excludePath).text : "";
  if (existing.includes(startMarker) && existing.includes(endMarker)) {
    const startIdx = existing.indexOf(startMarker);
    const endIdx = existing.indexOf(endMarker, startIdx) + endMarker.length;
    const currentBlock = existing.slice(startIdx, endIdx).replace(/\r\n/g, "\n");
    if (currentBlock === block) {
      return { applied: false, reason: "already-present", excludePath, entries: lines.slice(1, -1) };
    }
    const nextText = existing.slice(0, startIdx) + block + existing.slice(endIdx);
    writeUtf8NoBom(excludePath, nextText);
    return { applied: true, reason: "updated", excludePath, entries: lines.slice(1, -1) };
  }

  const trimmed = existing.replace(/\s+$/, "");
  const nextText = trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
  writeUtf8NoBom(excludePath, nextText);
  return { applied: true, reason: "added", excludePath, entries: lines.slice(1, -1) };
}

/**
 * Match a POSIX relative path against a simple glob pattern (*, **, ? or directory prefix).
 */
export function matchSimpleGlob(filePath, pattern) {
  const normPath = String(filePath || "").replace(/\\/g, "/").replace(/^\.\//, "");
  const normPat = String(pattern || "").trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!normPath || !normPat) return false;
  if (normPat === normPath) return true;
  if (normPat.endsWith("/") && normPath.startsWith(normPat)) return true;

  const escaped = normPat
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "(?:.*/)?")
    .replace(/\*\*/g, ".*")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]");
  return new RegExp(`^${escaped}$`, "i").test(normPath);
}
