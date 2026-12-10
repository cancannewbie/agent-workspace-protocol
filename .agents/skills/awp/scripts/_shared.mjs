import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const PROJECT_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const VALID_TASK_STATES = new Set(["进行中", "阻塞", "待验收", "已完成", "无"]);
export const PROTOCOL_NAME = "awp";
export const PROTOCOL_VERSION = "0.1.0";
export const SKILL_PACKAGE_ITEMS = ["SKILL.md", "references", "templates", "scripts"];

export const AGENTS_MERGE_SNIPPET = [
  "## AWP 入口",
  "",
  "项目采用 AWP。先查看 [.awp/workspace.json](.awp/workspace.json)，接手任务时读取 [TASK](.awp/TASK.md) 与 [HANDOFF](.awp/HANDOFF.md)。",
  "涉及方向与阶段时读取 [PROJECT](.awp/PROJECT.md) 与 [PLAN](.awp/PLAN.md)。相关长期知识见 [记忆索引](.awp/memory/INDEX.md)。共享技能目录为 .agents/skills/。",
].join("\n");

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
 * Collect relative POSIX paths and SHA-256 hashes of all files in a Skill package.
 */
export function collectSkillManifest(skillRoot) {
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
        walk(path.join(absPath, name), relPrefix ? `${relPrefix}/${name}` : name);
      }
    }
  }

  for (const item of SKILL_PACKAGE_ITEMS) {
    walk(path.join(skillRoot, item), item);
  }
  return manifest;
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
