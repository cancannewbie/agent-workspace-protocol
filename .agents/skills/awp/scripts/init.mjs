#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AGENTS_MERGE_SNIPPET,
  CLAUDE_MERGE_SNIPPET,
  CLAUDE_POINTER_CONTENT,
  COPILOT_INSTRUCTIONS_CONTENT,
  COPILOT_MERGE_SNIPPET,
  CURSOR_RULE_CONTENT,
  PROTOCOL_NAME,
  PROTOCOL_VERSION,
  PROJECT_ID_RE,
  ensureGitLocalStateExclude,
  hasAgentsPointerHints,
  hasAwpEntryHints,
  hasClaudePointerHints,
  lstatSafe,
  parseArgs,
  readFileBufferChecked,
  sha256Buffer,
  toProjectId,
  upgradeAgentsAutopilotSection,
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
    return {
      ok: true,
      skipAwpBranch: true,
      hasExistingWorkspace: false,
      conflict: `.awp 路径存在类型冲突或符号链接，已跳过 .awp 分支`,
    };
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
    if (parsed.autoUpdate !== undefined && typeof parsed.autoUpdate !== "boolean") {
      return {
        ok: false,
        reason: `workspace.json autoUpdate 必须为布尔值（当前为 ${typeof parsed.autoUpdate}），已进入只读排查。`,
      };
    }
    if (
      parsed.safetyGates !== undefined &&
      (!Array.isArray(parsed.safetyGates) || parsed.safetyGates.some((g) => typeof g !== "string"))
    ) {
      return {
        ok: false,
        reason: `workspace.json safetyGates 必须为字符串数组，已进入只读排查。`,
      };
    }
    if (parsed.localState !== undefined && parsed.localState !== "tracked" && parsed.localState !== "local-only") {
      return {
        ok: false,
        reason: `workspace.json localState 必须为 "tracked" 或 "local-only"，已进入只读排查。`,
      };
    }
    if (parsed.guardMode !== undefined && parsed.guardMode !== "enforce" && parsed.guardMode !== "advisory") {
      return {
        ok: false,
        reason: `workspace.json guardMode 必须为 "enforce" 或 "advisory"，已进入只读排查。`,
      };
    }
    return { ok: true, skipAwpBranch: false, hasExistingWorkspace: true };
  }
  return { ok: true, skipAwpBranch: false, hasExistingWorkspace: false };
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

function copySkillPackage(targetRoot, report, { allowUpdate = false } = {}) {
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
          if (allowUpdate) {
            fs.writeFileSync(destPath, srcBuf);
            const keptIdx = report.kept.lastIndexOf(relDisplay);
            if (keptIdx !== -1) report.kept.splice(keptIdx, 1);
            report.updated.push(relDisplay);
          } else {
            report.skillDiffs.push(relDisplay);
          }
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
  report.skillCopy = allowUpdate ? "upgraded" : "done";
}

function resolveAdapterSelection(adaptersOpt, targetRoot, opts) {
  const valid = new Set(["claude", "cursor", "copilot"]);
  const raw = (adaptersOpt || "auto").trim().toLowerCase();
  const selected = new Set();

  if (raw === "none") {
    return selected;
  }
  if (raw === "all") {
    selected.add("claude");
    selected.add("cursor");
    selected.add("copilot");
  } else if (raw === "auto") {
    selected.add("claude");
    const cursorDir = lstatSafe(path.join(targetRoot, ".cursor"));
    if (cursorDir && cursorDir.isDirectory() && !cursorDir.isSymbolicLink()) {
      selected.add("cursor");
    }
    const githubDir = lstatSafe(path.join(targetRoot, ".github"));
    if (githubDir && githubDir.isDirectory() && !githubDir.isSymbolicLink()) {
      selected.add("copilot");
    }
  } else {
    for (const part of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
      if (!valid.has(part)) {
        throw new Error(`未知适配器 "${part}"，可选: auto, all, none, claude, cursor, copilot`);
      }
      selected.add(part);
    }
  }

  if (opts["no-claude-md"] && !opts["with-claude-md"]) {
    selected.delete("claude");
  }
  if (opts["with-claude-md"]) {
    selected.add("claude");
  }
  return selected;
}

function resolveHooksSelection(hooksOpt, autoHooksFlag, targetRoot) {
  if (!hooksOpt && !autoHooksFlag) {
    return { mode: "none", clients: [] };
  }
  const raw = String(hooksOpt || "auto").trim().toLowerCase();
  if (raw === "none") {
    return { mode: "none", clients: [] };
  }
  if (raw === "all") {
    return { mode: "all", clients: ["claude", "cursor"] };
  }
  if (raw === "auto") {
    const clients = [];
    const claudeDir = lstatSafe(path.join(targetRoot, ".claude"));
    if (claudeDir && claudeDir.isDirectory() && !claudeDir.isSymbolicLink()) {
      clients.push("claude");
    }
    const cursorDir = lstatSafe(path.join(targetRoot, ".cursor"));
    if (cursorDir && cursorDir.isDirectory() && !cursorDir.isSymbolicLink()) {
      clients.push("cursor");
    }
    return { mode: "auto", clients };
  }
  const valid = new Set(["claude", "cursor"]);
  const clients = [];
  for (const part of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
    if (!valid.has(part)) {
      throw new Error(`未知 hooks 客户端 "${part}"，可选: auto, all, none, claude, cursor`);
    }
    clients.push(part);
  }
  return { mode: raw, clients: [...new Set(clients)] };
}

function resolveMcpSelection(mcpOpt, autoMcpFlag) {
  if (!mcpOpt && !autoMcpFlag) {
    return "none";
  }
  return String(mcpOpt || "auto").trim().toLowerCase();
}

function main() {
  const { opts } = parseArgs(process.argv.slice(2), new Set(["target", "project-id", "adapters", "hooks", "mcp", "mcp-scope"]));
  const targetRoot = path.resolve(opts.target || process.cwd());
  const projectId = opts["project-id"] || toProjectId(path.basename(targetRoot));
  const zeroFootprint = Boolean(opts["zero-footprint"] || opts.stealth);
  const mcpScope = String(opts["mcp-scope"] || "project").trim().toLowerCase() === "user" ? "user" : "project";
  let selectedAdapters;
  try {
    selectedAdapters = resolveAdapterSelection(opts.adapters, targetRoot, opts);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
  let hooksSelection;
  try {
    hooksSelection = resolveHooksSelection(opts.hooks, Boolean(opts["auto-hooks"]), targetRoot);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
  const mcpMode = resolveMcpSelection(opts.mcp, Boolean(opts["auto-mcp"]));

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
    mode: pre.hasExistingWorkspace ? "upgrade" : "init",
    target: targetRoot,
    projectId,
    autopilot: !opts["no-autopilot"],
    zeroFootprint,
    zeroFootprintExcluded: [],
    created: [],
    updated: [],
    kept: [],
    conflicts: [],
    agentsEntryGap: false,
    agentsMerged: false,
    agentsMergeSuggestion: null,
    claudeEntryGap: false,
    claudeMerged: false,
    adapters: {
      selected: [...selectedAdapters],
      created: [],
      updated: [],
      kept: [],
      gaps: [],
    },
    skillCopy: "not-requested",
    skillDiffs: [],
    hooks: {
      mode: hooksSelection.mode,
      installed: [],
      kept: [],
      skipped: [],
    },
    mcp: {
      mode: mcpMode,
      installed: [],
      updated: [],
      kept: [],
    },
    mcpScript: null,
  };

  if (pre.skipAwpBranch) {
    report.conflicts.push(pre.conflict);
  } else {
    const awpDir = path.join(targetRoot, ".awp");
    if (ensureDirSafe(awpDir, ".awp", report)) {
      // 1. 先创建 workspace.json 确立归属
      const wsPath = path.join(awpDir, "workspace.json");
      const wsTemplate = JSON.parse(
        fs.readFileSync(path.join(TEMPLATE_ROOT, ".awp", "workspace.json"), "utf8"),
      );
      wsTemplate.projectId = projectId;
      wsTemplate.autopilot = !opts["no-autopilot"];
      if (opts["local-state"]) {
        wsTemplate.localState = "local-only";
      }
      const wsText = `${JSON.stringify(wsTemplate, null, 2)}\n`;
      const wsStatus = ensureFileFromBuffer(wsPath, ".awp/workspace.json", Buffer.from(wsText, "utf8"), report);
      const currentWs = JSON.parse(readFileBufferChecked(wsPath).text);
      if (wsStatus === "kept" && opts["local-state"] && currentWs.localState !== "local-only") {
        currentWs.localState = "local-only";
        writeUtf8NoBom(wsPath, `${JSON.stringify(currentWs, null, 2)}\n`);
        const keptIdx = report.kept.lastIndexOf(".awp/workspace.json");
        if (keptIdx !== -1) report.kept.splice(keptIdx, 1);
        report.updated.push(".awp/workspace.json");
      }
      if (currentWs.localState === "local-only" || opts["local-state"]) {
        const exRes = ensureGitLocalStateExclude(targetRoot);
        report.localState = "local-only";
        report.localExcludeApplied = exRes.applied;
      }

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
  let hasExistingSkillDir = false;
  if (ensureDirSafe(agentsDir, ".agents", report)) {
    const skillsDir = path.join(agentsDir, "skills");
    skillsDirReady = ensureDirSafe(skillsDir, ".agents/skills", report);
    const existingSkillStat = lstatSafe(path.join(skillsDir, "awp"));
    hasExistingSkillDir = Boolean(existingSkillStat && existingSkillStat.isDirectory() && !existingSkillStat.isSymbolicLink());
    if (skillsDirReady && !opts["copy-skill"] && !hasExistingSkillDir) {
      const existingSkills = fs.readdirSync(skillsDir).filter((name) => !name.endsWith(".tmp"));
      if (existingSkills.length === 0) {
        ensureFileFromBuffer(path.join(skillsDir, ".gitkeep"), ".agents/skills/.gitkeep", Buffer.alloc(0), report);
      }
    }
  }

  // 5. 根 AGENTS.md（已有工作区记录时原地升级 Autopilot 区块，不触碰其余自定义内容；否则保留原字节）
  const agentsMdPath = path.join(targetRoot, "AGENTS.md");
  const agentsMdBuf = fs.readFileSync(path.join(TEMPLATE_ROOT, "AGENTS.md"));
  const agentsStatus = ensureFileFromBuffer(agentsMdPath, "AGENTS.md", agentsMdBuf, report);
  if (agentsStatus === "kept") {
    const existingText = readFileBufferChecked(agentsMdPath).text;
    let handledByUpgrade = false;
    if (report.mode === "upgrade") {
      const upgraded = upgradeAgentsAutopilotSection(existingText);
      if (upgraded.recognized) {
        handledByUpgrade = true;
        if (upgraded.changed) {
          writeUtf8NoBom(agentsMdPath, upgraded.text);
          const keptIdx = report.kept.lastIndexOf("AGENTS.md");
          if (keptIdx !== -1) report.kept.splice(keptIdx, 1);
          report.updated.push("AGENTS.md");
        }
      }
    }
    if (!handledByUpgrade && !hasAwpEntryHints(existingText)) {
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

  // 5b. 多客户端薄指针投影（Adapter Matrix：CLAUDE.md / .cursor/rules/awp.mdc / .github/copilot-instructions.md）
  if (selectedAdapters.has("claude")) {
    const claudeMdPath = path.join(targetRoot, "CLAUDE.md");
    const claudeStatus = ensureFileFromBuffer(
      claudeMdPath,
      "CLAUDE.md",
      Buffer.from(CLAUDE_POINTER_CONTENT, "utf8"),
      report,
    );
    if (claudeStatus === "created") {
      report.adapters.created.push("CLAUDE.md");
    } else if (claudeStatus === "kept") {
      const existingClaude = readFileBufferChecked(claudeMdPath).text;
      if (!hasClaudePointerHints(existingClaude)) {
        if (opts["merge-agents"]) {
          const trimmed = existingClaude.replace(/\s+$/, "");
          const merged = trimmed ? `${trimmed}\n\n${CLAUDE_MERGE_SNIPPET}\n` : `${CLAUDE_MERGE_SNIPPET}\n`;
          writeUtf8NoBom(claudeMdPath, merged);
          report.claudeMerged = true;
          report.adapters.updated.push("CLAUDE.md");
        } else {
          report.claudeEntryGap = true;
          report.adapters.kept.push("CLAUDE.md");
          report.adapters.gaps.push("CLAUDE.md");
        }
      } else {
        report.adapters.kept.push("CLAUDE.md");
      }
    }
  }

  if (selectedAdapters.has("cursor")) {
    const cursorDir = path.join(targetRoot, ".cursor");
    const cursorRulesDir = path.join(cursorDir, "rules");
    if (ensureDirSafe(cursorDir, ".cursor", report) && ensureDirSafe(cursorRulesDir, ".cursor/rules", report)) {
      const mdcPath = path.join(cursorRulesDir, "awp.mdc");
      const mdcRel = ".cursor/rules/awp.mdc";
      const mdcStatus = ensureFileFromBuffer(mdcPath, mdcRel, Buffer.from(CURSOR_RULE_CONTENT, "utf8"), report);
      if (mdcStatus === "created") {
        report.adapters.created.push(mdcRel);
      } else if (mdcStatus === "kept") {
        const existingMdc = readFileBufferChecked(mdcPath).text;
        if (report.mode === "upgrade" && hasAgentsPointerHints(existingMdc) && existingMdc !== CURSOR_RULE_CONTENT) {
          writeUtf8NoBom(mdcPath, CURSOR_RULE_CONTENT);
          const keptIdx = report.kept.lastIndexOf(mdcRel);
          if (keptIdx !== -1) report.kept.splice(keptIdx, 1);
          report.updated.push(mdcRel);
          report.adapters.updated.push(mdcRel);
        } else if (!hasAgentsPointerHints(existingMdc)) {
          report.adapters.kept.push(mdcRel);
          report.adapters.gaps.push(mdcRel);
        } else {
          report.adapters.kept.push(mdcRel);
        }
      }
    }
  }

  if (selectedAdapters.has("copilot")) {
    const githubDir = path.join(targetRoot, ".github");
    if (ensureDirSafe(githubDir, ".github", report)) {
      const copilotPath = path.join(githubDir, "copilot-instructions.md");
      const copilotRel = ".github/copilot-instructions.md";
      const copilotStatus = ensureFileFromBuffer(
        copilotPath,
        copilotRel,
        Buffer.from(COPILOT_INSTRUCTIONS_CONTENT, "utf8"),
        report,
      );
      if (copilotStatus === "created") {
        report.adapters.created.push(copilotRel);
      } else if (copilotStatus === "kept") {
        const existingCopilot = readFileBufferChecked(copilotPath).text;
        if (!hasAgentsPointerHints(existingCopilot)) {
          if (opts["merge-agents"]) {
            const trimmed = existingCopilot.replace(/\s+$/, "");
            const merged = trimmed ? `${trimmed}\n\n${COPILOT_MERGE_SNIPPET}\n` : `${COPILOT_MERGE_SNIPPET}\n`;
            writeUtf8NoBom(copilotPath, merged);
            const keptIdx = report.kept.lastIndexOf(copilotRel);
            if (keptIdx !== -1) report.kept.splice(keptIdx, 1);
            report.updated.push(copilotRel);
            report.adapters.updated.push(copilotRel);
          } else {
            report.adapters.kept.push(copilotRel);
            report.adapters.gaps.push(copilotRel);
          }
        } else {
          report.adapters.kept.push(copilotRel);
        }
      }
    }
  }

  // 6. 可选随项目分发 Skill 包（upgrade 模式下若已存在 .agents/skills/awp 或传了 --copy-skill，按 SHA-256 增量升级）
  if (skillsDirReady && (opts["copy-skill"] || (report.mode === "upgrade" && hasExistingSkillDir))) {
    copySkillPackage(targetRoot, report, { allowUpdate: report.mode === "upgrade" });
  }

  const projectMcpPath = path.join(targetRoot, ".agents", "skills", "awp", "scripts", "mcp.mjs");
  if (fs.existsSync(projectMcpPath)) {
    report.mcpScript = ".agents/skills/awp/scripts/mcp.mjs";
  }

  // 6b. 可选自动挂载生命周期 Hooks（--auto-hooks / --hooks）
  if (hooksSelection.mode !== "none") {
    if (hooksSelection.clients.length === 0) {
      report.hooks.skipped.push("no-client-dir-detected");
    } else {
      const hooksScript = fs.existsSync(path.join(targetRoot, ".agents", "skills", "awp", "scripts", "hooks.mjs"))
        ? path.join(targetRoot, ".agents", "skills", "awp", "scripts", "hooks.mjs")
        : path.join(__dirname, "hooks.mjs");
      for (const client of hooksSelection.clients) {
        const stRes = spawnSync(
          process.execPath,
          [hooksScript, "status", "--client", client, "--target", targetRoot, "--json"],
          { encoding: "utf8" },
        );
        let alreadyInstalled = false;
        if (stRes.status === 0 && stRes.stdout) {
          try {
            const stJson = JSON.parse(stRes.stdout);
            alreadyInstalled = stJson.results?.[0]?.status === "installed";
          } catch {
            alreadyInstalled = false;
          }
        }
        if (alreadyInstalled) {
          report.hooks.kept.push(client);
          continue;
        }
        const instRes = spawnSync(
          process.execPath,
          [hooksScript, "install", "--client", client, "--target", targetRoot, "--json"],
          { encoding: "utf8" },
        );
        if (instRes.status === 0) {
          report.hooks.installed.push(client);
        } else {
          report.conflicts.push(`Hooks (${client}) 安装失败: ${(instRes.stderr || instRes.stdout || "").trim()}`);
        }
      }
    }
  }

  // 6c. 可选自动写入 MCP 配置（--auto-mcp / --mcp，默认支持 --mcp-scope）
  if (mcpMode !== "none") {
    const mcpScript = fs.existsSync(projectMcpPath) ? projectMcpPath : path.join(__dirname, "mcp.mjs");
    const mcpArgs = [mcpScript, "install", "--client", mcpMode, "--scope", mcpScope, "--target", targetRoot, "--json"];
    if (mcpScope === "project") {
      mcpArgs.push("--relative");
    }
    const mcpRes = spawnSync(process.execPath, mcpArgs, { encoding: "utf8" });
    if (mcpRes.status === 0 && mcpRes.stdout) {
      try {
        const mcpJson = JSON.parse(mcpRes.stdout);
        for (const r of mcpJson.results || []) {
          if (r.status === "installed") report.mcp.installed.push(r.client);
          else if (r.status === "updated") report.mcp.updated.push(r.client);
          else report.mcp.kept.push(r.client);
        }
      } catch {
        // Ignore parse error
      }
    } else {
      report.conflicts.push(`MCP 配置安装失败: ${(mcpRes.stderr || mcpRes.stdout || "").trim()}`);
    }
  }

  // 6d. --zero-footprint 个人零 Git 痕迹模式：把 .awp/ 与本次新建的入口文件/目录写入 .git/info/exclude
  if (zeroFootprint) {
    const createdSet = new Set(report.created);
    const extraExcludes = [];
    if (createdSet.has(".agents/")) {
      extraExcludes.push(".agents/");
    } else if (createdSet.has(".agents/skills/")) {
      extraExcludes.push(".agents/skills/");
    } else {
      if (createdSet.has(".agents/skills/.gitkeep")) extraExcludes.push(".agents/skills/.gitkeep");
      if (createdSet.has(".agents/skills/awp/")) extraExcludes.push(".agents/skills/awp/");
    }
    for (const candidate of ["AGENTS.md", "CLAUDE.md", ".cursor/rules/awp.mdc", ".github/copilot-instructions.md"]) {
      if (createdSet.has(candidate)) {
        extraExcludes.push(candidate);
      }
    }
    const zRes = ensureGitLocalStateExclude(targetRoot, { zeroFootprint: true, extraPaths: extraExcludes });
    report.zeroFootprintExcluded = zRes.entries || [];
  }

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    if (report.mode === "upgrade") {
      console.log(
        `AWP 检测到已有工作区记录，已完成版本升级（保留全部既有任务/交接/记忆/归档记录）: ${targetRoot} (projectId=${projectId}, autopilot=${report.autopilot ? "on" : "off"})`,
      );
    } else {
      console.log(`AWP 初始化完成: ${targetRoot} (projectId=${projectId}, autopilot=${report.autopilot ? "on" : "off"})`);
    }
    console.log(`- 新增 (${report.created.length}): ${report.created.join(", ") || "无"}`);
    if (report.mode === "upgrade" || report.updated.length > 0) {
      console.log(`- 升级 (${report.updated.length}): ${report.updated.join(", ") || "无"}`);
    }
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
    const nonClaudeGaps = report.adapters.gaps.filter((g) => g !== "CLAUDE.md");
    if (nonClaudeGaps.length > 0) {
      console.log(`- 其他适配器入口差异: ${nonClaudeGaps.join(", ")} 缺少 AGENTS.md 指针（可传 --merge-agents 追加）。`);
    }
    if (report.skillDiffs.length > 0) {
      console.log(`- Skill 差异文件 (${report.skillDiffs.length}): ${report.skillDiffs.join(", ")}`);
    }
    if (report.hooks.installed.length > 0 || report.hooks.kept.length > 0) {
      console.log(
        `- 生命周期 Hooks (${report.hooks.mode}): 新增 [${report.hooks.installed.join(", ") || "无"}], 已有保留 [${report.hooks.kept.join(", ") || "无"}]`,
      );
    }
    if (report.mcp.installed.length > 0 || report.mcp.updated.length > 0 || report.mcp.kept.length > 0) {
      console.log(
        `- 项目级 MCP (${report.mcp.mode}): 新增 [${report.mcp.installed.join(", ") || "无"}], 更新 [${report.mcp.updated.join(", ") || "无"}], 已有保留 [${report.mcp.kept.join(", ") || "无"}]（重进项目开对话将自动拉起 awp-mcp）`,
      );
    } else if (report.mcpScript && process.env.AWP_SUPPRESS_MCP_HINT !== "1" && !opts["no-mcp-hint"]) {
      console.log(
        `- 就绪提示: 已内置零依赖 CLI/MCP，可运行 \`node .agents/skills/awp/scripts/cli.mjs mcp install --target .\` 写入项目级 MCP 配置。`,
      );
    }
    if (report.zeroFootprint) {
      console.log(
        `- 零 Git 痕迹 (--zero-footprint): 已通过 .git/info/exclude 排除 [${report.zeroFootprintExcluded.join(", ") || ".awp/"}]`,
      );
    }
  }
}

main();
