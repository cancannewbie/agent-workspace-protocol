#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  lstatSafe,
  parseArgs,
  parseTaskAndHandoff,
  readFileBufferChecked,
  resolveAwpHome,
  writeUtf8NoBom,
} from "./_shared.mjs";
import { loadState } from "./state.mjs";

export function getProfilePath(homeDir = null) {
  return path.join(resolveAwpHome(homeDir), ".awp", "profile.json");
}

export function getRegistryPath(homeDir = null) {
  return path.join(resolveAwpHome(homeDir), ".awp", "registry.json");
}

export function readUserProfile(homeDir = null) {
  const p = getProfilePath(homeDir);
  const st = lstatSafe(p);
  if (!st || st.isSymbolicLink() || !st.isFile()) {
    return null;
  }
  const parsed = JSON.parse(readFileBufferChecked(p).text);
  return {
    version: typeof parsed.version === "number" ? parsed.version : 1,
    language: parsed.language || "zh-CN",
    preferences: Array.isArray(parsed.preferences) ? parsed.preferences : [],
    redlines: Array.isArray(parsed.redlines) ? parsed.redlines : [],
    updatedAt: parsed.updatedAt || null,
  };
}

function writeUserProfile(homeDir, profile) {
  const p = getProfilePath(homeDir);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const payload = {
    version: 1,
    language: profile.language || "zh-CN",
    preferences: [...new Set((profile.preferences || []).map((s) => String(s).trim()).filter(Boolean))],
    redlines: [...new Set((profile.redlines || []).map((s) => String(s).trim()).filter(Boolean))],
    updatedAt: new Date().toISOString(),
  };
  writeUtf8NoBom(p, `${JSON.stringify(payload, null, 2)}\n`);
  return payload;
}

export function addUserHabit(homeDir = null, { kind = "preference", text = "" } = {}) {
  const cleanText = String(text || "").trim();
  if (!cleanText) {
    throw new Error("addUserHabit 需要非空 text");
  }
  const field = kind === "redline" ? "redlines" : "preferences";
  const current = readUserProfile(homeDir) || { language: "zh-CN", preferences: [], redlines: [] };
  const existed = current[field].includes(cleanText);
  if (!existed) {
    current[field].push(cleanText);
  }
  const saved = writeUserProfile(homeDir, current);
  return { ok: true, added: !existed, profilePath: getProfilePath(homeDir), profile: saved };
}

export function removeUserHabit(homeDir = null, { kind = "preference", text = "" } = {}) {
  const cleanText = String(text || "").trim();
  if (!cleanText) {
    return { ok: true, removed: false, profilePath: getProfilePath(homeDir), profile: readUserProfile(homeDir) };
  }
  const existing = readUserProfile(homeDir);
  if (!existing) {
    return { ok: true, removed: false, profilePath: getProfilePath(homeDir), profile: null };
  }
  const field = kind === "redline" ? "redlines" : "preferences";
  const beforeLen = existing[field].length;
  existing[field] = existing[field].filter((item) => item !== cleanText);
  const removed = existing[field].length !== beforeLen;
  const saved = removed ? writeUserProfile(homeDir, existing) : existing;
  return { ok: true, removed, profilePath: getProfilePath(homeDir), profile: saved };
}

export function readRegistry(homeDir = null) {
  const p = getRegistryPath(homeDir);
  const st = lstatSafe(p);
  if (!st || st.isSymbolicLink() || !st.isFile()) {
    return { version: 1, workspaces: [] };
  }
  const parsed = JSON.parse(readFileBufferChecked(p).text);
  return {
    version: typeof parsed.version === "number" ? parsed.version : 1,
    workspaces: Array.isArray(parsed.workspaces) ? parsed.workspaces : [],
  };
}

function writeRegistry(homeDir, registry) {
  const p = getRegistryPath(homeDir);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const payload = {
    version: 1,
    workspaces: registry.workspaces || [],
    updatedAt: new Date().toISOString(),
  };
  writeUtf8NoBom(p, `${JSON.stringify(payload, null, 2)}\n`);
  return payload;
}

export function registerWorkspace(targetRoot, homeDir = null) {
  const absTarget = path.resolve(targetRoot);
  const wsPath = path.join(absTarget, ".awp", "workspace.json");
  if (!fs.existsSync(wsPath)) {
    throw new Error(`未找到 .awp/workspace.json: ${wsPath}`);
  }
  const ws = JSON.parse(readFileBufferChecked(wsPath).text);
  const reg = readRegistry(homeDir);
  const key = process.platform === "win32" ? absTarget.toLowerCase() : absTarget;
  const now = new Date().toISOString();
  const idx = reg.workspaces.findIndex(
    (w) => (process.platform === "win32" ? path.resolve(w.path).toLowerCase() : path.resolve(w.path)) === key,
  );
  const record = {
    projectId: ws.projectId || path.basename(absTarget),
    path: absTarget,
    registeredAt: idx >= 0 ? reg.workspaces[idx].registeredAt || now : now,
    lastSeenAt: now,
  };
  if (idx >= 0) reg.workspaces[idx] = record;
  else reg.workspaces.push(record);
  writeRegistry(homeDir, reg);
  return { ok: true, workspace: record, total: reg.workspaces.length };
}

export function inspectWorkspaceSummary(workspacePath) {
  const absTarget = path.resolve(workspacePath);
  const wsPath = path.join(absTarget, ".awp", "workspace.json");
  if (!fs.existsSync(wsPath)) {
    return { path: absTarget, exists: false };
  }
  let ws = {};
  try {
    ws = JSON.parse(readFileBufferChecked(wsPath).text);
  } catch {
    return { path: absTarget, exists: false };
  }

  let stateObj = null;
  try {
    stateObj = loadState(absTarget);
  } catch {
    stateObj = null;
  }

  const taskPath = path.join(absTarget, ".awp", "TASK.md");
  const handoffPath = path.join(absTarget, ".awp", "HANDOFF.md");
  const taskTxt = fs.existsSync(taskPath) ? readFileBufferChecked(taskPath).text : "";
  const handoffTxt = fs.existsSync(handoffPath) ? readFileBufferChecked(handoffPath).text : "";
  const parsed = parseTaskAndHandoff(taskTxt, handoffTxt);
  const nextMatch = /^-\s*下一步[：:]\s*(.+)$/m.exec(handoffTxt);

  const steps = stateObj?.steps || [];
  return {
    path: absTarget,
    exists: true,
    projectId: ws.projectId || path.basename(absTarget),
    localState: ws.localState || "tracked",
    taskId: stateObj?.taskId || parsed.taskId || "无",
    taskState: stateObj?.status || parsed.taskState || "无",
    progress: steps.length > 0 ? `${steps.filter((s) => s.status === "done").length}/${steps.length}` : null,
    escalated: Boolean(stateObj?.escalation?.required),
    nextStep: nextMatch ? nextMatch[1].trim() : null,
  };
}

export function buildRadar(homeDir = null, { activeOnly = false } = {}) {
  const reg = readRegistry(homeDir);
  let workspaces = reg.workspaces.map((entry) => ({
    ...inspectWorkspaceSummary(entry.path),
    registeredProjectId: entry.projectId,
  }));
  if (activeOnly) {
    workspaces = workspaces.filter(
      (w) => w.exists && w.taskState && w.taskState !== "无" && w.taskState !== "已完成",
    );
  }
  return {
    homeDir: resolveAwpHome(homeDir),
    total: workspaces.length,
    workspaces,
  };
}

function printHelp() {
  console.log(`AWP 个人大脑与跨项目雷达 (awp profile / awp radar)

用法:
  awp profile init     [--language zh-CN] [--home DIR] [--json]
  awp profile show     [--home DIR] [--json]
  awp profile set      [--language LANG] [--add-pref TEXT] [--add-redline TEXT] [--remove-pref TEXT] [--remove-redline TEXT]
  awp radar   [list]   [--active-only] [--home DIR] [--json]
  awp radar   register [--target DIR] [--home DIR] [--json]
  awp radar   prune    [--home DIR] [--json]`);
}

function main() {
  const args = process.argv.slice(2);
  const group = args[0];
  const rawSub = args[1];
  if (!group || group === "--help" || group === "-h" || group === "help") {
    printHelp();
    return;
  }

  let sub = rawSub;
  let rest = args.slice(2);
  if (group === "radar" && (!rawSub || rawSub.startsWith("-"))) {
    sub = "list";
    rest = args.slice(1);
  } else if (group === "profile" && (!rawSub || rawSub.startsWith("-"))) {
    sub = "show";
    rest = args.slice(1);
  }

  const valueFlags = new Set([
    "home",
    "target",
    "language",
    "add-pref",
    "add-redline",
    "remove-pref",
    "remove-redline",
  ]);
  const { opts } = parseArgs(rest, valueFlags);
  const homeDir = resolveAwpHome(opts.home || null);

  try {
    if (group === "profile") {
      if (sub === "init") {
        const existing = readUserProfile(homeDir);
        const profile = existing || writeUserProfile(homeDir, { language: opts.language || "zh-CN", preferences: [], redlines: [] });
        const payload = { ok: true, created: !existing, profilePath: getProfilePath(homeDir), profile };
        if (opts.json) console.log(JSON.stringify(payload, null, 2));
        else console.log(`个人配置就绪: ${payload.profilePath} (${existing ? "已存在" : "新建"})`);
        return;
      }
      if (sub === "show") {
        const profile = readUserProfile(homeDir);
        if (opts.json) {
          console.log(JSON.stringify({ ok: true, profilePath: getProfilePath(homeDir), exists: Boolean(profile), profile }, null, 2));
        } else if (!profile) {
          console.log(`尚未初始化个人配置（可运行 awp profile init）: ${getProfilePath(homeDir)}`);
        } else {
          console.log(`AWP 个人大脑 (${getProfilePath(homeDir)}):`);
          console.log(`- 语言: ${profile.language}`);
          console.log(`- 工程偏好 (${profile.preferences.length}): ${profile.preferences.join("；") || "无"}`);
          console.log(`- 全局红线 (${profile.redlines.length}): ${profile.redlines.join("；") || "无"}`);
        }
        return;
      }
      if (sub === "set") {
        const current = readUserProfile(homeDir) || { language: "zh-CN", preferences: [], redlines: [] };
        if (opts.language) current.language = opts.language;
        if (opts["add-pref"]) current.preferences.push(opts["add-pref"]);
        if (opts["add-redline"]) current.redlines.push(opts["add-redline"]);
        if (opts["remove-pref"]) {
          current.preferences = current.preferences.filter((p) => p !== opts["remove-pref"]);
        }
        if (opts["remove-redline"]) {
          current.redlines = current.redlines.filter((r) => r !== opts["remove-redline"]);
        }
        const saved = writeUserProfile(homeDir, current);
        if (opts.json) console.log(JSON.stringify({ ok: true, profilePath: getProfilePath(homeDir), profile: saved }, null, 2));
        else console.log(`已更新个人配置: ${getProfilePath(homeDir)} (偏好=${saved.preferences.length}, 红线=${saved.redlines.length})`);
        return;
      }
      throw new Error(`未知 profile 子命令 "${sub}"`);
    }

    if (group === "radar") {
      if (sub === "register") {
        const targetRoot = path.resolve(opts.target || process.cwd());
        const res = registerWorkspace(targetRoot, homeDir);
        if (opts.json) console.log(JSON.stringify(res, null, 2));
        else console.log(`已将项目登记至跨项目雷达: ${res.workspace.projectId} -> ${res.workspace.path}`);
        return;
      }
      if (sub === "prune") {
        const reg = readRegistry(homeDir);
        const kept = [];
        const removed = [];
        for (const w of reg.workspaces) {
          if (fs.existsSync(path.join(path.resolve(w.path), ".awp", "workspace.json"))) {
            kept.push(w);
          } else {
            removed.push(w.path);
          }
        }
        writeRegistry(homeDir, { ...reg, workspaces: kept });
        if (opts.json) console.log(JSON.stringify({ ok: true, kept: kept.length, removed }, null, 2));
        else console.log(`跨项目雷达清理完成: 保留 ${kept.length} 个，移除失效条目 ${removed.length} 个`);
        return;
      }
      if (sub === "list") {
        const radar = buildRadar(homeDir, { activeOnly: Boolean(opts["active-only"]) });
        if (opts.json) {
          console.log(JSON.stringify({ ok: true, ...radar }, null, 2));
        } else {
          console.log(`AWP 跨项目雷达 (${radar.homeDir}, 共 ${radar.total} 个工作区):`);
          for (const w of radar.workspaces) {
            if (!w.exists) {
              console.log(`- [MISSING] ${w.registeredProjectId || "?"} (${w.path})`);
              continue;
            }
            const flag = w.escalated ? " [ESCALATION]" : "";
            const prog = w.progress ? ` (${w.progress})` : "";
            console.log(`- [${w.projectId}] ${w.taskId} · ${w.taskState}${prog}${flag} | ${w.path}`);
          }
        }
        return;
      }
      throw new Error(`未知 radar 子命令 "${sub}"`);
    }

    throw new Error(`未知命令组 "${group}"`);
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
