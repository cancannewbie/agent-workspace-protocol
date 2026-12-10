#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  copySkillPackageItems,
  isDirExisting,
  lstatSafe,
  parseArgs,
} from "./_shared.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SKILL_ROOT = path.resolve(__dirname, "..");

const CLIENT_ORDER = ["agents", "codex", "claude", "cursor", "gemini"];

function splitTargetEnv(raw) {
  if (!raw || !raw.trim()) return [];
  const sep = raw.includes(",") ? "," : path.delimiter;
  return raw
    .split(sep)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => path.resolve(s));
}

function getClientDefs(homeDir, env) {
  const codexBase = env.CODEX_HOME ? path.resolve(env.CODEX_HOME) : path.join(homeDir, ".codex");
  const claudeBase = env.CLAUDE_CONFIG_DIR ? path.resolve(env.CLAUDE_CONFIG_DIR) : path.join(homeDir, ".claude");
  return {
    agents: {
      name: "agents",
      label: "Shared (.agents)",
      skillsDir: path.join(homeDir, ".agents", "skills"),
      autoDetect: () => true,
    },
    codex: {
      name: "codex",
      label: "Codex",
      skillsDir: path.join(codexBase, "skills"),
      autoDetect: () => Boolean(env.CODEX_HOME && env.CODEX_HOME.trim()) || isDirExisting(codexBase),
    },
    claude: {
      name: "claude",
      label: "Claude Code",
      skillsDir: path.join(claudeBase, "skills"),
      autoDetect: () => Boolean(env.CLAUDE_CONFIG_DIR && env.CLAUDE_CONFIG_DIR.trim()) || isDirExisting(claudeBase),
    },
    cursor: {
      name: "cursor",
      label: "Cursor",
      skillsDir: path.join(homeDir, ".cursor", "skills"),
      autoDetect: () => isDirExisting(path.join(homeDir, ".cursor", "skills")),
    },
    gemini: {
      name: "gemini",
      label: "Gemini CLI",
      skillsDir: path.join(homeDir, ".gemini", "skills"),
      autoDetect: () => isDirExisting(path.join(homeDir, ".gemini", "skills")),
    },
  };
}

export function detectClientTargets({ homeDir = os.homedir(), env = process.env, clientsArg = null, targetsArg = null } = {}) {
  const resolvedHome = path.resolve(homeDir);
  if (targetsArg) {
    const customDirs = targetsArg.split(",").map((s) => s.trim()).filter(Boolean).map((s) => path.resolve(s));
    return customDirs.map((dir) => ({ name: "custom", label: "Custom", skillsDir: dir, selected: true }));
  }

  if (!clientsArg && env.AWP_SKILL_TARGETS && env.AWP_SKILL_TARGETS.trim()) {
    const envDirs = splitTargetEnv(env.AWP_SKILL_TARGETS);
    if (envDirs.length > 0) {
      return envDirs.map((dir) => ({ name: "env", label: "AWP_SKILL_TARGETS", skillsDir: dir, selected: true }));
    }
  }

  const defs = getClientDefs(resolvedHome, env);
  const mode = (clientsArg || "auto").trim().toLowerCase();
  if (mode === "all") {
    return CLIENT_ORDER.map((k) => ({ ...defs[k], selected: true }));
  }
  if (mode === "auto") {
    return CLIENT_ORDER.map((k) => ({ ...defs[k], selected: defs[k].autoDetect() }));
  }

  const wanted = new Set(mode.split(",").map((s) => s.trim()).filter(Boolean));
  for (const w of wanted) {
    if (!defs[w]) {
      throw new Error(`未知客户端 "${w}"，可选: ${CLIENT_ORDER.join(", ")}, all, auto`);
    }
  }
  return CLIENT_ORDER.filter((k) => wanted.has(k)).map((k) => ({ ...defs[k], selected: true }));
}

function installToRoot(skillsRoot, { force, dryRun, uninstall }) {
  const dest = path.join(skillsRoot, "awp");
  const stat = lstatSafe(dest);
  if (fs.existsSync(dest) && fs.realpathSync(dest) === fs.realpathSync(SKILL_ROOT)) {
    return { target: dest, status: "skipped-source-self" };
  }

  if (uninstall) {
    if (!stat) return { target: dest, status: "not-installed" };
    if (dryRun) return { target: dest, status: "dry-run-uninstalled" };
    if (stat.isSymbolicLink()) fs.unlinkSync(dest);
    else fs.rmSync(dest, { recursive: true, force: true });
    return { target: dest, status: "uninstalled" };
  }

  if (stat && !force) {
    return { target: dest, status: "skipped-exists" };
  }

  const status = stat ? "updated" : "installed";
  if (dryRun) {
    return { target: dest, status: `dry-run-${status}` };
  }

  fs.mkdirSync(skillsRoot, { recursive: true });
  if (stat) {
    if (stat.isSymbolicLink()) fs.unlinkSync(dest);
    else fs.rmSync(dest, { recursive: true, force: true });
  }

  copySkillPackageItems(SKILL_ROOT, dest);
  return { target: dest, status };
}

export function runInstall(options = {}) {
  const homeDir = path.resolve(options.home || os.homedir());
  const detected = detectClientTargets({
    homeDir,
    env: options.env || process.env,
    clientsArg: options.clients || null,
    targetsArg: options.targets || null,
  });

  if (options.list) {
    return {
      ok: true,
      mode: "list",
      source: SKILL_ROOT,
      homeDir,
      clients: detected.map((c) => {
        const dest = path.join(c.skillsDir, "awp");
        return {
          client: c.name,
          label: c.label,
          selected: c.selected,
          skillsDir: c.skillsDir,
          installed: Boolean(lstatSafe(dest)),
          dest,
        };
      }),
    };
  }

  const seenRoots = new Set();
  const targets = [];
  for (const item of detected) {
    if (!item.selected) continue;
    const norm = path.resolve(item.skillsDir);
    if (seenRoots.has(norm)) continue;
    seenRoots.add(norm);
    targets.push({ ...item, skillsDir: norm });
  }

  const results = targets.map((t) => ({
    client: t.name,
    ...installToRoot(t.skillsDir, {
      force: Boolean(options.force),
      dryRun: Boolean(options.dryRun),
      uninstall: Boolean(options.uninstall),
    }),
  }));

  return {
    ok: true,
    mode: options.uninstall ? "uninstall" : "install",
    source: SKILL_ROOT,
    homeDir,
    results,
  };
}

function main() {
  const { opts } = parseArgs(process.argv.slice(2), new Set(["targets", "clients", "home"]));
  const summary = runInstall({
    home: opts.home,
    clients: opts.clients,
    targets: opts.targets,
    force: Boolean(opts.force),
    dryRun: Boolean(opts["dry-run"]),
    list: Boolean(opts.list),
    uninstall: Boolean(opts.uninstall),
  });

  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  console.log(`AWP Skill 源: ${summary.source}`);
  console.log(`目标主目录: ${summary.homeDir}`);
  if (summary.mode === "list") {
    for (const c of summary.clients) {
      console.log(`- [${c.client}] selected=${c.selected} installed=${c.installed} -> ${c.dest}`);
    }
    return;
  }
  for (const r of summary.results) {
    console.log(`- [${r.client}] ${r.target} -> ${r.status}`);
  }
}

const entryReal = process.argv[1] ? fs.realpathSync(process.argv[1]) : null;
const selfReal = fs.realpathSync(fileURLToPath(import.meta.url));
if (entryReal === selfReal) {
  main();
}
