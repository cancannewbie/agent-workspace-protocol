#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {
  PROTOCOL_NAME,
  PROTOCOL_VERSION,
  PROJECT_ID_RE,
  VALID_TASK_STATES,
  checkExactCasePath,
  hasAwpEntryHints,
  isExternalOrAnchorLink,
  lstatSafe,
  parseArgs,
  parseTaskAndHandoff,
  readFileBufferChecked,
  readJsonl,
  scanMarkdownLinks,
  walkFilesNoFollow,
} from "./_shared.mjs";

function main() {
  const { opts } = parseArgs(process.argv.slice(2), new Set(["target"]));
  const targetRoot = path.resolve(opts.target || process.cwd());

  const errors = [];
  const warnings = [];
  const info = {
    target: targetRoot,
    projectId: null,
    autopilot: null,
    taskId: null,
    taskState: null,
    handoffId: null,
    checkedLinks: 0,
  };
  const dirCache = new Map();

  if (!fs.existsSync(targetRoot)) {
    console.error(`ERROR: 目录不存在: ${targetRoot}`);
    process.exit(1);
  }

  const requiredDirs = [".awp", ".awp/memory", ".agents", ".agents/skills"];
  for (const rel of requiredDirs) {
    const stat = lstatSafe(path.join(targetRoot, rel));
    if (!stat) {
      errors.push(`缺少目录: ${rel}`);
      continue;
    }
    if (stat.isSymbolicLink()) {
      errors.push(`受管目录为符号链接/重解析点: ${rel}`);
      continue;
    }
    if (!stat.isDirectory()) {
      errors.push(`路径形态冲突（应为目录）: ${rel}`);
      continue;
    }
    const caseRes = checkExactCasePath(targetRoot, rel, dirCache);
    if (caseRes.exists && !caseRes.ok) {
      errors.push(`受管目录大小写不符（迁移至大小写敏感系统如 Linux 将失效）: 期望 "${rel}"，实际 "${caseRes.actualRel}"`);
    }
  }

  const coreFiles = [
    "AGENTS.md",
    ".awp/workspace.json",
    ".awp/PROJECT.md",
    ".awp/PLAN.md",
    ".awp/TASK.md",
    ".awp/HANDOFF.md",
    ".awp/memory/INDEX.md",
  ];
  const fileContents = {};
  for (const rel of coreFiles) {
    const fullPath = path.join(targetRoot, rel);
    const stat = lstatSafe(fullPath);
    if (!stat) {
      errors.push(`缺少核心文件: ${rel}`);
      continue;
    }
    if (stat.isSymbolicLink()) {
      errors.push(`受管文件为符号链接/重解析点: ${rel}`);
      continue;
    }
    if (!stat.isFile()) {
      errors.push(`路径形态冲突（应为文件）: ${rel}`);
      continue;
    }
    const caseRes = checkExactCasePath(targetRoot, rel, dirCache);
    if (caseRes.exists && !caseRes.ok) {
      errors.push(`核心文件大小写不符（迁移至大小写敏感系统如 Linux 将失效）: 期望 "${rel}"，实际 "${caseRes.actualRel}"`);
    }
    const read = readFileBufferChecked(fullPath);
    if (read.bom) {
      warnings.push(`文件包含 UTF-8 BOM（协议建议 UTF-8 无 BOM）: ${rel}`);
    }
    fileContents[rel] = read.text;
  }

  if (fileContents[".awp/workspace.json"]) {
    try {
      const ws = JSON.parse(fileContents[".awp/workspace.json"]);
      if (ws.protocol !== PROTOCOL_NAME) {
        errors.push(`workspace.json protocol 应为 "${PROTOCOL_NAME}"，实际为 "${String(ws.protocol)}"`);
      }
      if (ws.protocolVersion !== PROTOCOL_VERSION) {
        errors.push(`workspace.json protocolVersion 应为 "${PROTOCOL_VERSION}"，实际为 "${String(ws.protocolVersion)}"`);
      }
      if (typeof ws.projectId !== "string" || !PROJECT_ID_RE.test(ws.projectId)) {
        errors.push(`workspace.json projectId 格式无效: "${String(ws.projectId)}"`);
      } else {
        info.projectId = ws.projectId;
      }
      if (ws.autopilot !== undefined && typeof ws.autopilot !== "boolean") {
        errors.push(`workspace.json autopilot 必须为布尔值，实际为 ${typeof ws.autopilot}`);
      } else {
        info.autopilot = ws.autopilot !== false;
      }
      if (ws.autoUpdate !== undefined && typeof ws.autoUpdate !== "boolean") {
        errors.push(`workspace.json autoUpdate 必须为布尔值，实际为 ${typeof ws.autoUpdate}`);
      }
      if (
        ws.safetyGates !== undefined &&
        (!Array.isArray(ws.safetyGates) || ws.safetyGates.some((g) => typeof g !== "string"))
      ) {
        errors.push("workspace.json safetyGates 必须为字符串数组");
      }
      if (ws.localState !== undefined && ws.localState !== "tracked" && ws.localState !== "local-only") {
        errors.push(`workspace.json localState 必须为 "tracked" 或 "local-only"，实际为 "${String(ws.localState)}"`);
      }
      if (ws.guardMode !== undefined && ws.guardMode !== "enforce" && ws.guardMode !== "advisory") {
        errors.push(`workspace.json guardMode 必须为 "enforce" 或 "advisory"，实际为 "${String(ws.guardMode)}"`);
      }
      if (ws.links !== undefined) {
        if (!Array.isArray(ws.links)) {
          errors.push("workspace.json links 必须为数组");
        } else {
          for (const lk of ws.links) {
            if (!lk || typeof lk !== "object" || typeof lk.id !== "string" || !lk.id.trim() || typeof lk.path !== "string" || !lk.path.trim()) {
              errors.push("workspace.json links 每项必须包含非空字符串 id 与 path");
              break;
            }
          }
        }
      }
    } catch (err) {
      errors.push(`workspace.json 不是合法 JSON: ${err.message}`);
    }
  }

  if (fileContents["AGENTS.md"] && !hasAwpEntryHints(fileContents["AGENTS.md"])) {
    warnings.push("根 AGENTS.md 缺少 AWP 入口引用（.awp/workspace.json、TASK.md、HANDOFF.md）");
  }

  if (fileContents[".awp/memory/INDEX.md"]) {
    const idxLines = fileContents[".awp/memory/INDEX.md"].replace(/\r\n/g, "\n").split("\n").length;
    if (idxLines > 200) {
      warnings.push(`.awp/memory/INDEX.md 行数 (${idxLines}) 超过冷启动 200 行预算，建议运行 awp memory consolidate --apply 整理`);
    }
  }

  if (fileContents[".awp/TASK.md"] && fileContents[".awp/HANDOFF.md"]) {
    const parsed = parseTaskAndHandoff(fileContents[".awp/TASK.md"], fileContents[".awp/HANDOFF.md"]);
    info.taskId = parsed.taskId;
    info.taskState = parsed.taskState;
    info.handoffId = parsed.handoffId;

    if (!parsed.taskId) errors.push(".awp/TASK.md 缺少 '- ID：...' 字段");
    if (!parsed.taskState) {
      errors.push(".awp/TASK.md 缺少 '- 状态：...' 字段");
    } else if (!VALID_TASK_STATES.has(parsed.taskState)) {
      errors.push(`.awp/TASK.md 状态无效: "${parsed.taskState}"`);
    }
    if (!parsed.handoffId) errors.push(".awp/HANDOFF.md 缺少 '- 任务 ID：...' 字段");
    if (parsed.taskId && parsed.handoffId && parsed.taskId !== parsed.handoffId) {
      errors.push(`任务与交接 ID 不一致: TASK="${parsed.taskId}" vs HANDOFF="${parsed.handoffId}"`);
    }
    if (parsed.taskState === "无" && (parsed.taskId !== "无" || parsed.handoffId !== "无")) {
      errors.push(`空闲状态下 TASK/HANDOFF ID 应均为 "无"（当前 TASK="${parsed.taskId}", HANDOFF="${parsed.handoffId}"）`);
    }
  }

  // 可选事件内核文件校验（state.json / journal.jsonl / dead-ends.jsonl）
  const statePath = path.join(targetRoot, ".awp", "state.json");
  const stateStat = lstatSafe(statePath);
  if (stateStat) {
    if (stateStat.isSymbolicLink() || !stateStat.isFile()) {
      errors.push("受管文件为符号链接或非普通文件: .awp/state.json");
    } else {
      try {
        const stObj = JSON.parse(readFileBufferChecked(statePath).text);
        if (stObj.schemaVersion !== 1 || typeof stObj.taskId !== "string" || !stObj.taskId) {
          errors.push(".awp/state.json 缺少合法 schemaVersion=1 或 taskId");
        } else if (info.taskId && info.taskId !== stObj.taskId) {
          errors.push(`state.json 与 TASK.md ID 不一致: state="${stObj.taskId}" vs TASK="${info.taskId}"`);
        }
      } catch (err) {
        errors.push(`.awp/state.json 不是合法 JSON: ${err.message}`);
      }
    }
  }
  for (const jsonlRel of [
    ".awp/journal.jsonl",
    ".awp/dead-ends.jsonl",
    ".awp/evolution/signals.jsonl",
    ".awp/evolution/proposals.jsonl",
  ]) {
    const jPath = path.join(targetRoot, jsonlRel);
    const jStat = lstatSafe(jPath);
    if (jStat) {
      if (jStat.isSymbolicLink() || !jStat.isFile()) {
        errors.push(`受管文件为符号链接或非普通文件: ${jsonlRel}`);
      } else {
        try {
          readJsonl(jPath);
        } catch (err) {
          errors.push(err.message);
        }
      }
    }
  }
  for (const evoJsonRel of [".awp/evolution/metrics.json", ".awp/evolution/acks.json"]) {
    const ePath = path.join(targetRoot, evoJsonRel);
    const eStat = lstatSafe(ePath);
    if (eStat) {
      if (eStat.isSymbolicLink() || !eStat.isFile()) {
        errors.push(`受管文件为符号链接或非普通文件: ${evoJsonRel}`);
      } else {
        try {
          JSON.parse(readFileBufferChecked(ePath).text);
        } catch (err) {
          errors.push(`${evoJsonRel} 不是合法 JSON: ${err.message}`);
        }
      }
    }
  }

  // 全量检查 Markdown 相对链接、跨平台大小写与工作区内的符号链接
  // 默认跳过常见产物/依赖目录，且仅校验 AWP 受管边界内的 Markdown（避免越界审判宿主业务文档）；传 --all-docs 可扫全仓
  const ignoreDirs = new Set([
    ".git",
    "node_modules",
    "dist",
    "build",
    ".next",
    ".nuxt",
    ".venv",
    "venv",
    "__pycache__",
    "target",
    "vendor",
    "Pods",
    "coverage",
    ".cache",
    ".openidea",
  ]);
  const { files, symlinks } = walkFilesNoFollow(targetRoot, { skipDirs: ignoreDirs });
  for (const sym of symlinks) {
    const rel = path.relative(targetRoot, sym).split(path.sep).join("/");
    if (rel.startsWith(".awp") || rel.startsWith(".agents") || rel === "AGENTS.md") {
      errors.push(`受管路径存在符号链接/重解析点: ${rel}`);
    }
  }

  const allDocs = Boolean(opts["all-docs"]);
  const isManagedMarkdown = (rel) =>
    rel === "AGENTS.md" ||
    rel === "CLAUDE.md" ||
    rel === ".cursor/rules/awp.mdc" ||
    rel === ".github/copilot-instructions.md" ||
    rel.startsWith(".awp/") ||
    rel.startsWith(".agents/skills/");

  for (const mdPath of files.filter((f) => f.toLowerCase().endsWith(".md"))) {
    const relMd = path.relative(targetRoot, mdPath).split(path.sep).join("/");
    if (!allDocs && !isManagedMarkdown(relMd)) continue;
    const text = readFileBufferChecked(mdPath).text;
    scanMarkdownLinks(text, (target) => {
      if (isExternalOrAnchorLink(target)) return target;
      const hashIdx = target.indexOf("#");
      const filePart = hashIdx === -1 ? target : target.slice(0, hashIdx);
      if (!filePart) return target;
      info.checkedLinks++;
      const resolved = path.resolve(path.dirname(mdPath), filePart);
      if (!fs.existsSync(resolved)) {
        errors.push(`Markdown 断链: ${relMd} -> ${target}`);
        return target;
      }
      const relFromRoot = path.relative(targetRoot, resolved).split(path.sep).join("/");
      if (relFromRoot && !relFromRoot.startsWith("..") && !path.isAbsolute(relFromRoot)) {
        const caseRes = checkExactCasePath(targetRoot, relFromRoot, dirCache);
        if (caseRes.exists && !caseRes.ok) {
          errors.push(`Markdown 链接大小写不符（迁移至大小写敏感系统如 Linux 将失效）: ${relMd} -> ${target} (磁盘实际: ${caseRes.actualRel})`);
        }
      }
      return target;
    });
  }

  const ok = errors.length === 0;
  if (opts.json) {
    console.log(JSON.stringify({ ok, info, errors, warnings }, null, 2));
  } else {
    console.log(`AWP 体检: ${targetRoot}`);
    console.log(`- projectId=${info.projectId || "未知"}, autopilot=${info.autopilot === null ? "未知" : info.autopilot ? "on" : "off"}, taskId=${info.taskId || "未知"} (${info.taskState || "未知"}), handoffId=${info.handoffId || "未知"}, links=${info.checkedLinks}`);
    console.log(`- 错误 (${errors.length}), 警告 (${warnings.length})`);
    for (const e of errors) console.log(`  [ERROR] ${e}`);
    for (const w of warnings) console.log(`  [WARN]  ${w}`);
  }

  process.exit(ok ? 0 : 1);
}

main();
