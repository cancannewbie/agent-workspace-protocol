#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AGENTS_MERGE_SNIPPET,
  CLAUDE_MERGE_SNIPPET,
  CLAUDE_POINTER_CONTENT,
  PROTOCOL_NAME,
  PROTOCOL_VERSION,
  PROJECT_ID_RE,
  hasAwpEntryHints,
  hasClaudePointerHints,
  lstatSafe,
  parseArgs,
  readFileBufferChecked,
  sha256Buffer,
  toProjectId,
  writeFileExclusive,
  writeUtf8NoBom,
} from "./_shared.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SKILL_ROOT = path.resolve(__dirname, "..");
const TEMPLATE_ROOT = path.join(SKILL_ROOT, "templates", "minimal");

function checkWorkspacePreconditions(targetRoot, adoptPartial) {
  const awpDir = path.join(targetRoot, ".awp");
  const awpStat = lstatSafe(awpDir);
  if (awpStat && (awpStat.isSymbolicLink() || !awpStat.isDirectory())) {
    return { ok: true, skipAwpBranch: true, conflict: `.awp 路径存在类型冲突或符号链接，已跳过 .awp 分支` };
  }

  const wsPath = path.join(awpDir, "workspace.json");
  let wsStat = lstatSafe(wsPath);
  if (!wsStat && awpStat && awpStat.isDirectory()) {
    const entries = fs.readdirSync(awpDir).filter((name) => !name.endsWith(".tmp"));
    if (entries.includes("workspace.json")) {
      wsStat = lstatSafe(wsPath);
    } else if (entries.length > 0 && !adoptPartial) {
      return {
        ok: false,
        reason: `.awp 目录已存在文件但缺少 workspace.json，归属未确认，已进入只读排查（如确认为同次初始化中断，可传 --adopt-partial 补齐）。`,
      };
    }
  }
  if (wsStat) {
    if (wsStat.isSymbolicLink() || !wsStat.isFile()) {
      return { ok: false, reason: `.awp/workspace.json 为符号链接或非普通文件，已进入只读排查。` };
    }
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(wsPath, "utf8"));
    } catch (err) {
      return { ok: false, reason: `.awp/workspace.json 不是合法 JSON（${err.message}），已进入只读排查。` };
    }
    if (parsed.protocol !== PROTOCOL_NAME) {
      return { ok: false, reason: `未知协议名 "${String(parsed.protocol)}"（期望 "${PROTOCOL_NAME}"），已进入只读排查。` };
    }
    if (parsed.protocolVersion !== PROTOCOL_VERSION) {
      return {
        ok: false,
        reason: `未支持的协议版本 "${String(parsed.protocolVersion)}"（0.1 实现仅执行 "${PROTOCOL_VERSION}"），已进入只读排查。`,
      };
    }
    if (typeof parsed.projectId !== "string" || !PROJECT_ID_RE.test(parsed.projectId)) {
      return {
        ok: false,
        reason: `projectId "${String(parsed.projectId)}" 不符合 ^[a-z0-9]+(?:-[a-z0-9]+)*$，已进入只读排查。`,
      };
    }
    if (parsed.autopilot !== undefined && typeof parsed.autopilot !== "boolean") {
      return {
        ok: false,
        reason: `workspace.json autopilot 必须为布尔值（当前为 ${typeof parsed.autopilot}），已进入只读排查。`,
      };
    }
    return { ok: true, skipAwpBranch: false };
  }
  return { ok: true, skipAwpBranch: false };
}

function ensureDirSafe(dirPath, relDisplay, report) {
  const stat = lstatSafe(dirPath);
  if (stat) {
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      report.conflicts.push(`${relDisplay}: 期望目录，但实际为${stat.isSymbolicLink() ? "符号链接/重解析点" : "普通文件"}，已跳过`);
      return false;
    }
    report.kept.push(`${relDisplay}/`);
    return true;
  }
  fs.mkdirSync(dirPath, { recursive: true });
  report.created.push(`${relDisplay}/`);
  return true;
}

function ensureFileFromBuffer(filePath, relDisplay, buf, report) {
  const stat = lstatSafe(filePath);
  if (stat) {
    if (stat.isSymbolicLink() || !stat.isFile()) {
      report.conflicts.push(`${relDisplay}: 期望文件，但实际为${stat.isSymbolicLink() ? "符号链接/重解析点" : "目录"}，已跳过`);
      return "conflict";
    }
    report.kept.push(relDisplay);
    return "kept";
  }
  const created = writeFileExclusive(filePath, buf);
  if (created) {
    report.created.push(relDisplay);
    return "created";
  }
  report.kept.push(relDisplay);
  return "kept";
}

function copySkillPackage(targetRoot, report) {
  const destSkillRoot = path.join(targetRoot, ".agents", "skills", "awp");
  if (fs.existsSync(destSkillRoot) && fs.realpathSync(destSkillRoot) === fs.realpathSync(SKILL_ROOT)) {
    report.skillCopy = "skipped-same-path";
    return;
  }
  if (!ensureDirSafe(destSkillRoot, ".agents/skills/awp", report)) {
    return;
  }

  const allowedRoots = ["SKILL.md", "references", "templates", "scripts"];
  function copyTree(srcPath, destPath, relDisplay) {
    const srcStat = fs.lstatSync(srcPath);
    if (srcStat.isDirectory()) {
      if (!ensureDirSafe(destPath, relDisplay, report)) return;
      for (const name of fs.readdirSync(srcPath)) {
        copyTree(path.join(srcPath, name), path.join(destPath, name), `${relDisplay}/${name}`);
      }
      return;
    }
    if (srcStat.isFile()) {
      const srcBuf = fs.readFileSync(srcPath);
      const status = ensureFileFromBuffer(destPath, relDisplay, srcBuf, report);
      if (status === "kept") {
        const destBuf = fs.readFileSync(destPath);
        if (sha256Buffer(srcBuf) !== sha256Buffer(destBuf)) {
          report.skillDiffs.push(relDisplay);
        }
      }
    }
  }

  for (const item of allowedRoots) {
    const srcItem = path.join(SKILL_ROOT, item);
    if (fs.existsSync(srcItem)) {
      copyTree(srcItem, path.join(destSkillRoot, item), `.agents/skills/awp/${item}`);
    }
  }
  report.skillCopy = "done";
}

function main() {
  const { opts } = parseArgs(process.argv.slice(2), new Set(["target", "project-id"]));
  const targetRoot = path.resolve(opts.target || process.cwd());
  const projectId = opts["project-id"] || toProjectId(path.basename(targetRoot));

  if (!PROJECT_ID_RE.test(projectId)) {
    console.error(`ERROR: 无效 projectId "${projectId}"，必须匹配 ^[a-z0-9]+(?:-[a-z0-9]+)*$`);
    process.exit(1);
  }

  const targetStat = lstatSafe(targetRoot);
  if (targetStat && (targetStat.isSymbolicLink() || !targetStat.isDirectory())) {
    console.error(`ERROR: 目标路径不是普通目录: ${targetRoot}`);
    process.exit(1);
  }
  if (!targetStat) {
    fs.mkdirSync(targetRoot, { recursive: true });
  }

  const pre = checkWorkspacePreconditions(targetRoot, Boolean(opts["adopt-partial"]));
  if (!pre.ok) {
    if (opts.json) {
      console.log(JSON.stringify({ ok: false, target: targetRoot, readOnlyRefusal: pre.reason }, null, 2));
    } else {
      console.error(`READ_ONLY_STOP: ${pre.reason}`);
    }
    process.exit(2);
  }

  const report = {
    ok: true,
    target: targetRoot,
    projectId,
    autopilot: !opts["no-autopilot"],
    created: [],
    kept: [],
    conflicts: [],
    agentsEntryGap: false,
    agentsMerged: false,
    agentsMergeSuggestion: null,
    claudeEntryGap: false,
    claudeMerged: false,
    skillCopy: "not-requested",
    skillDiffs: [],
  };

  if (pre.skipAwpBranch) {
    report.conflicts.push(pre.conflict);
  } else {
    const awpDir = path.join(targetRoot, ".awp");
    if (ensureDirSafe(awpDir, ".awp", report)) {
      // 1. 先创建 workspace.json 确立归属
      const wsTemplate = JSON.parse(
        fs.readFileSync(path.join(TEMPLATE_ROOT, ".awp", "workspace.json"), "utf8"),
      );
      wsTemplate.projectId = projectId;
      wsTemplate.autopilot = !opts["no-autopilot"];
      const wsText = `${JSON.stringify(wsTemplate, null, 2)}\n`;
      ensureFileFromBuffer(path.join(awpDir, "workspace.json"), ".awp/workspace.json", Buffer.from(wsText, "utf8"), report);

      // 2. 其余核心文件
      for (const name of ["PROJECT.md", "PLAN.md", "TASK.md", "HANDOFF.md"]) {
        const buf = fs.readFileSync(path.join(TEMPLATE_ROOT, ".awp", name));
        ensureFileFromBuffer(path.join(awpDir, name), `.awp/${name}`, buf, report);
      }

      // 3. .awp/memory/INDEX.md
      const memDir = path.join(awpDir, "memory");
      if (ensureDirSafe(memDir, ".awp/memory", report)) {
        const idxBuf = fs.readFileSync(path.join(TEMPLATE_ROOT, ".awp", "memory", "INDEX.md"));
        ensureFileFromBuffer(path.join(memDir, "INDEX.md"), ".awp/memory/INDEX.md", idxBuf, report);
      }
    }
  }

  // 4. .agents/skills/ 目录
  const agentsDir = path.join(targetRoot, ".agents");
  let skillsDirReady = false;
  if (ensureDirSafe(agentsDir, ".agents", report)) {
    const skillsDir = path.join(agentsDir, "skills");
    skillsDirReady = ensureDirSafe(skillsDir, ".agents/skills", report);
    if (skillsDirReady && !opts["copy-skill"]) {
      const existingSkills = fs.readdirSync(skillsDir).filter((name) => !name.endsWith(".tmp"));
      if (existingSkills.length === 0) {
        ensureFileFromBuffer(path.join(skillsDir, ".gitkeep"), ".agents/skills/.gitkeep", Buffer.alloc(0), report);
      }
    }
  }

  // 5. 根 AGENTS.md（默认保留原字节；传 --merge-agents 时幂等追加入口）
  const agentsMdPath = path.join(targetRoot, "AGENTS.md");
  const agentsMdBuf = fs.readFileSync(path.join(TEMPLATE_ROOT, "AGENTS.md"));
  const agentsStatus = ensureFileFromBuffer(agentsMdPath, "AGENTS.md", agentsMdBuf, report);
  if (agentsStatus === "kept") {
    const existingText = readFileBufferChecked(agentsMdPath).text;
    if (!hasAwpEntryHints(existingText)) {
      if (opts["merge-agents"]) {
        const trimmed = existingText.replace(/\s+$/, "");
        const merged = trimmed ? `${trimmed}\n\n${AGENTS_MERGE_SNIPPET}\n` : `${AGENTS_MERGE_SNIPPET}\n`;
        writeUtf8NoBom(agentsMdPath, merged);
        report.agentsMerged = true;
      } else {
        report.agentsEntryGap = true;
        report.agentsMergeSuggestion = AGENTS_MERGE_SNIPPET;
      }
    }
  }

  // 5b. 默认排他生成极简 CLAUDE.md 薄指针（指向 @AGENTS.md；传 --no-claude-md 跳过；--with-claude-md 保持兼容）
  if (!opts["no-claude-md"] || opts["with-claude-md"]) {
    const claudeMdPath = path.join(targetRoot, "CLAUDE.md");
    const claudeStatus = ensureFileFromBuffer(
      claudeMdPath,
      "CLAUDE.md",
      Buffer.from(CLAUDE_POINTER_CONTENT, "utf8"),
      report,
    );
    if (claudeStatus === "kept") {
      const existingClaude = readFileBufferChecked(claudeMdPath).text;
      if (!hasClaudePointerHints(existingClaude)) {
        if (opts["merge-agents"]) {
          const trimmed = existingClaude.replace(/\s+$/, "");
          const merged = trimmed ? `${trimmed}\n\n${CLAUDE_MERGE_SNIPPET}\n` : `${CLAUDE_MERGE_SNIPPET}\n`;
          writeUtf8NoBom(claudeMdPath, merged);
          report.claudeMerged = true;
        } else {
          report.claudeEntryGap = true;
        }
      }
    }
  }

  // 6. 可选随项目分发 Skill 包
  if (opts["copy-skill"] && skillsDirReady) {
    copySkillPackage(targetRoot, report);
  }

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`AWP 初始化完成: ${targetRoot} (projectId=${projectId}, autopilot=${report.autopilot ? "on" : "off"})`);
    console.log(`- 新增 (${report.created.length}): ${report.created.join(", ") || "无"}`);
    console.log(`- 保留 (${report.kept.length}): ${report.kept.join(", ") || "无"}`);
    if (report.agentsMerged) {
      console.log("- AGENTS.md 入口合并: 已保留原内容并在末尾幂等追加 AWP 入口。");
    }
    if (report.claudeMerged) {
      console.log("- CLAUDE.md 入口合并: 已保留原内容并在末尾幂等追加 @AGENTS.md 指针。");
    }
    if (report.conflicts.length > 0) {
      console.log(`- 冲突跳过 (${report.conflicts.length}):`);
      for (const c of report.conflicts) console.log(`  * ${c}`);
    }
    if (report.agentsEntryGap) {
      console.log("- AGENTS.md 入口差异: 已保留原文件，缺少 AWP 指引，可单独追加以下内容：");
      console.log(report.agentsMergeSuggestion);
    }
    if (report.claudeEntryGap) {
      console.log("- CLAUDE.md 入口差异: 已保留原文件，缺少 @AGENTS.md 指针（可传 --merge-agents 追加）。");
    }
    if (report.skillDiffs.length > 0) {
      console.log(`- Skill 差异文件 (${report.skillDiffs.length}): ${report.skillDiffs.join(", ")}`);
    }
  }
}

main();
