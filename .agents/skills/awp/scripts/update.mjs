#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  RUNTIME_VERSION,
  extractZipSafe,
  lstatSafe,
  parseArgs,
  readFileBufferChecked,
  resolveAwpHome,
  writeFileExclusive,
  writeUtf8NoBom,
} from "./_shared.mjs";

const SELF_PATH = fileURLToPath(import.meta.url);
const DEFAULT_REPO = "cancannewbie/agent-workspace-protocol";
const DEFAULT_REF = "main";
const DEFAULT_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const STALE_LOCK_MS = 10 * 60 * 1000;
const DEFAULT_CHECK_TIMEOUT_MS = 3000;
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 15000;

export function getUpdateStatePath(homeDir = null) {
  return path.join(resolveAwpHome(homeDir), ".awp", "update-state.json");
}

function getUpdateLockPath(homeDir = null) {
  return path.join(resolveAwpHome(homeDir), ".awp", "update.lock");
}

export function readUpdateState(homeDir = null) {
  const p = getUpdateStatePath(homeDir);
  const st = lstatSafe(p);
  const defaults = {
    version: 1,
    autoUpdate: true,
    lastCheckAt: null,
    latestVersion: null,
    lastUpdatedFrom: null,
    lastUpdatedTo: null,
    lastUpdatedAt: null,
    noticeShown: true,
    lastError: null,
  };
  if (!st || st.isSymbolicLink() || !st.isFile()) {
    return defaults;
  }
  try {
    const parsed = JSON.parse(readFileBufferChecked(p).text);
    return { ...defaults, ...parsed };
  } catch {
    return defaults;
  }
}

function writeUpdateState(homeDir, nextState) {
  const p = getUpdateStatePath(homeDir);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  writeUtf8NoBom(p, `${JSON.stringify(nextState, null, 2)}\n`);
  return nextState;
}

export function compareSemver(a, b) {
  const parse = (raw) => {
    const cleaned = String(raw || "0.0.0")
      .trim()
      .replace(/^v/i, "")
      .split("-")[0]
      .split("+")[0];
    const parts = cleaned.split(".").map((n) => {
      const v = Number.parseInt(n, 10);
      return Number.isFinite(v) && v >= 0 ? v : 0;
    });
    return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

export function isSourceRepo(targetRoot) {
  if (!targetRoot) return false;
  const absRoot = path.resolve(targetRoot);
  const pkgPath = path.join(absRoot, "package.json");
  const gitPath = path.join(absRoot, ".git");
  if (!fs.existsSync(pkgPath) || !fs.existsSync(gitPath)) {
    return false;
  }
  try {
    const pkg = JSON.parse(readFileBufferChecked(pkgPath).text);
    return pkg?.name === "agent-workspace-protocol";
  } catch {
    return false;
  }
}

export function getCheckIntervalMs() {
  const raw = process.env.AWP_UPDATE_CHECK_INTERVAL_MS;
  if (raw !== undefined && String(raw).trim() !== "") {
    const num = Number(raw);
    if (Number.isFinite(num) && num >= 0) return num;
  }
  return DEFAULT_CHECK_INTERVAL_MS;
}

export function isAutoUpdateEnabled(targetRoot = null, homeDir = null) {
  const envVal = String(process.env.AWP_AUTO_UPDATE ?? "").trim().toLowerCase();
  if (envVal === "0" || envVal === "false" || envVal === "off" || envVal === "no") {
    return false;
  }
  if (targetRoot) {
    const wsPath = path.join(path.resolve(targetRoot), ".awp", "workspace.json");
    const wsStat = lstatSafe(wsPath);
    if (wsStat && !wsStat.isSymbolicLink() && wsStat.isFile()) {
      try {
        const ws = JSON.parse(readFileBufferChecked(wsPath).text);
        if (ws.autoUpdate === false) return false;
      } catch {
        // Ignore parse failure
      }
    }
  }
  const st = readUpdateState(homeDir);
  if (st.autoUpdate === false) return false;
  return true;
}

function isLockFresh(lockPath) {
  const st = lstatSafe(lockPath);
  if (!st || !st.isFile()) return false;
  return Date.now() - st.mtimeMs < STALE_LOCK_MS;
}

function acquireUpdateLock(homeDir = null) {
  const lockPath = getUpdateLockPath(homeDir);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const existing = lstatSafe(lockPath);
  if (existing && !isLockFresh(lockPath)) {
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // Ignore cleanup race
    }
  }
  const acquired = writeFileExclusive(lockPath, JSON.stringify({ pid: process.pid, ts: new Date().toISOString() }));
  return acquired ? lockPath : null;
}

function releaseUpdateLock(lockPath) {
  if (!lockPath) return;
  try {
    if (fs.existsSync(lockPath)) fs.unlinkSync(lockPath);
  } catch {
    // Ignore cleanup errors
  }
}

function extractVersionFromDir(dirPath) {
  const pkgPath = path.join(dirPath, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileBufferChecked(pkgPath).text);
      if (pkg?.version) return String(pkg.version).trim();
    } catch {
      // Fallback below
    }
  }
  const sharedPaths = [
    path.join(dirPath, ".agents", "skills", "awp", "scripts", "_shared.mjs"),
    path.join(dirPath, "scripts", "_shared.mjs"),
  ];
  for (const sp of sharedPaths) {
    if (fs.existsSync(sp)) {
      const text = readFileBufferChecked(sp).text;
      const m = /export\s+const\s+RUNTIME_VERSION\s*=\s*["']([^"']+)["']/.exec(text);
      if (m) return m[1].trim();
    }
  }
  return null;
}

function locatePackageRoot(extractedDir) {
  const checkCandidate = (dir) => {
    const initScript = path.join(dir, ".agents", "skills", "awp", "scripts", "init.mjs");
    const installScript = path.join(dir, ".agents", "skills", "awp", "scripts", "install.mjs");
    if (fs.existsSync(initScript) && fs.existsSync(installScript)) {
      return { rootDir: dir, initScript, installScript };
    }
    return null;
  };

  const direct = checkCandidate(extractedDir);
  if (direct) return direct;

  for (const entry of fs.readdirSync(extractedDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const hit = checkCandidate(path.join(extractedDir, entry.name));
    if (hit) return hit;
  }
  return null;
}

function resolveSourceConfig(opts = {}) {
  const rawSource = opts.source || process.env.AWP_UPDATE_SOURCE || null;
  const repo = opts.repo || process.env.AWP_REPO || DEFAULT_REPO;
  const ref = opts.ref || process.env.AWP_REF || DEFAULT_REF;

  if (!rawSource) {
    return {
      sourceType: "github",
      manifestUrl: `https://raw.githubusercontent.com/${repo}/${ref}/package.json`,
      archiveUrl: `https://codeload.github.com/${repo}/zip/${ref}`,
    };
  }

  if (/^https?:\/\//i.test(rawSource)) {
    const base = rawSource.replace(/\/+$/, "");
    return {
      sourceType: "http",
      manifestUrl: `${base}/package.json`,
      archiveUrl: `${base}/archive.zip`,
    };
  }

  const absLocal = path.resolve(rawSource);
  if (!fs.existsSync(absLocal)) {
    throw new Error(`本地更新源不存在: ${absLocal}`);
  }
  const st = fs.statSync(absLocal);
  if (st.isDirectory()) {
    return { sourceType: "local-dir", localPath: absLocal };
  }
  if (st.isFile() && absLocal.toLowerCase().endsWith(".zip")) {
    return { sourceType: "local-zip", localPath: absLocal };
  }
  throw new Error(`不支持的更新源格式: ${rawSource}`);
}

export async function checkForUpdate(opts = {}) {
  const homeDir = opts.home || null;
  const timeoutMs = opts.timeout ? Number(opts.timeout) : DEFAULT_CHECK_TIMEOUT_MS;
  const state = readUpdateState(homeDir);
  const nowIso = new Date().toISOString();

  try {
    const src = resolveSourceConfig(opts);
    let latestVersion = null;
    let archiveUrl = src.archiveUrl || null;

    if (src.sourceType === "local-dir") {
      latestVersion = extractVersionFromDir(src.localPath);
    } else if (src.sourceType === "local-zip") {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "awp-chk-zip-"));
      try {
        extractZipSafe(src.localPath, tmpDir);
        const located = locatePackageRoot(tmpDir);
        latestVersion = located ? extractVersionFromDir(located.rootDir) : extractVersionFromDir(tmpDir);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    } else {
      const res = await fetch(src.manifestUrl, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} (${src.manifestUrl})`);
      }
      const pkg = await res.json();
      latestVersion = pkg?.version ? String(pkg.version).trim() : null;
    }

    if (!latestVersion) {
      throw new Error("无法从更新源解析版本号");
    }

    const hasUpdate = compareSemver(latestVersion, RUNTIME_VERSION) > 0;
    writeUpdateState(homeDir, {
      ...state,
      lastCheckAt: nowIso,
      latestVersion,
      lastError: null,
    });

    return {
      ok: true,
      currentVersion: RUNTIME_VERSION,
      latestVersion,
      hasUpdate,
      sourceType: src.sourceType,
      archiveUrl,
      checkedAt: nowIso,
    };
  } catch (err) {
    writeUpdateState(homeDir, {
      ...state,
      lastCheckAt: nowIso,
      lastError: err.message,
    });
    if (opts.silent) {
      return {
        ok: false,
        currentVersion: RUNTIME_VERSION,
        latestVersion: null,
        hasUpdate: false,
        error: err.message,
        checkedAt: nowIso,
      };
    }
    throw err;
  }
}

export async function applyUpdate(targetRoot, opts = {}) {
  const absRoot = targetRoot ? path.resolve(targetRoot) : process.cwd();
  const homeDir = opts.home || null;
  const force = Boolean(opts.force);

  if (isSourceRepo(absRoot) && !opts.allowSourceRepo && !opts["allow-source-repo"]) {
    return {
      ok: true,
      updated: false,
      skipped: "source-repo",
      currentVersion: RUNTIME_VERSION,
    };
  }

  const state = readUpdateState(homeDir);
  if (!force) {
    const intervalMs = getCheckIntervalMs();
    if (intervalMs > 0 && state.lastCheckAt) {
      const elapsed = Date.now() - Date.parse(state.lastCheckAt);
      if (Number.isFinite(elapsed) && elapsed < intervalMs) {
        return {
          ok: true,
          updated: false,
          skipped: "cooldown",
          currentVersion: RUNTIME_VERSION,
          latestVersion: state.latestVersion,
        };
      }
    }
  }

  const lockPath = acquireUpdateLock(homeDir);
  if (!lockPath) {
    return {
      ok: true,
      updated: false,
      skipped: "locked",
      currentVersion: RUNTIME_VERSION,
    };
  }

  let tmpDir = null;
  try {
    const chk = await checkForUpdate({ ...opts, silent: Boolean(opts.silent) });
    if (!chk.ok) {
      return {
        ok: false,
        updated: false,
        currentVersion: RUNTIME_VERSION,
        error: chk.error,
      };
    }
    if (!chk.hasUpdate && !force) {
      return {
        ok: true,
        updated: false,
        reason: "up-to-date",
        currentVersion: RUNTIME_VERSION,
        latestVersion: chk.latestVersion,
      };
    }

    const src = resolveSourceConfig(opts);
    let pkgScripts = null;
    if (src.sourceType === "local-dir") {
      pkgScripts = locatePackageRoot(src.localPath);
    } else {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "awp-upd-"));
      let zipPath = src.localPath;
      if (src.sourceType === "http" || src.sourceType === "github") {
        const dlTimeout = opts.downloadTimeout ? Number(opts.downloadTimeout) : DEFAULT_DOWNLOAD_TIMEOUT_MS;
        const dlRes = await fetch(src.archiveUrl, { signal: AbortSignal.timeout(dlTimeout) });
        if (!dlRes.ok) {
          throw new Error(`下载更新包失败: HTTP ${dlRes.status} (${src.archiveUrl})`);
        }
        const buf = Buffer.from(await dlRes.arrayBuffer());
        zipPath = path.join(tmpDir, "awp-update.zip");
        fs.writeFileSync(zipPath, buf);
      }
      const extractDir = path.join(tmpDir, "extracted");
      extractZipSafe(zipPath, extractDir);
      pkgScripts = locatePackageRoot(extractDir);
    }

    if (!pkgScripts) {
      throw new Error("更新包结构无效：未找到 .agents/skills/awp/scripts/init.mjs 与 install.mjs");
    }

    let projectUpgraded = false;
    const hasWorkspace = fs.existsSync(path.join(absRoot, ".awp", "workspace.json"));
    if (hasWorkspace && (!isSourceRepo(absRoot) || opts.allowSourceRepo || opts["allow-source-repo"])) {
      const initArgs = [pkgScripts.initScript, "--target", absRoot, "--copy-skill", "--json"];
      if (
        fs.existsSync(path.join(absRoot, ".claude", "settings.json")) ||
        fs.existsSync(path.join(absRoot, ".cursor", "hooks.json"))
      ) {
        initArgs.push("--auto-hooks");
      }
      if (
        fs.existsSync(path.join(absRoot, ".mcp.json")) ||
        fs.existsSync(path.join(absRoot, ".codex", "config.toml")) ||
        fs.existsSync(path.join(absRoot, ".cursor", "mcp.json"))
      ) {
        initArgs.push("--auto-mcp");
      }
      const initRes = spawnSync(process.execPath, initArgs, { encoding: "utf8" });
      if (initRes.error || initRes.status !== 0) {
        throw new Error(`无损升级项目工作区失败: ${initRes.stderr || initRes.stdout || initRes.error?.message}`);
      }
      projectUpgraded = true;
    }

    let globalSynced = false;
    if (!opts.noGlobal && !opts["no-global"]) {
      const instArgs = [pkgScripts.installScript, "--force", "--json"];
      if (homeDir) instArgs.push("--home", path.resolve(homeDir));
      const instRes = spawnSync(process.execPath, instArgs, { encoding: "utf8" });
      if (instRes.error || instRes.status !== 0) {
        throw new Error(`同步全局 Skill 失败: ${instRes.stderr || instRes.stdout || instRes.error?.message}`);
      }
      globalSynced = true;
    }

    const latestState = readUpdateState(homeDir);
    const updatedAt = new Date().toISOString();
    writeUpdateState(homeDir, {
      ...latestState,
      lastCheckAt: updatedAt,
      latestVersion: chk.latestVersion,
      lastUpdatedFrom: RUNTIME_VERSION,
      lastUpdatedTo: chk.latestVersion,
      lastUpdatedAt: updatedAt,
      noticeShown: false,
      lastError: null,
    });

    return {
      ok: true,
      updated: true,
      fromVersion: RUNTIME_VERSION,
      toVersion: chk.latestVersion,
      projectUpgraded,
      globalSynced,
      updatedAt,
    };
  } catch (err) {
    const latestState = readUpdateState(homeDir);
    writeUpdateState(homeDir, {
      ...latestState,
      lastError: err.message,
    });
    if (opts.silent) {
      return {
        ok: false,
        updated: false,
        currentVersion: RUNTIME_VERSION,
        error: err.message,
      };
    }
    throw err;
  } finally {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    releaseUpdateLock(lockPath);
  }
}

export function triggerBackgroundAutoUpdate(targetRoot, { home = null } = {}) {
  try {
    const absRoot = targetRoot ? path.resolve(targetRoot) : process.cwd();
    if (!isAutoUpdateEnabled(absRoot, home)) {
      return { triggered: false, reason: "disabled" };
    }
    if (isSourceRepo(absRoot)) {
      return { triggered: false, reason: "source-repo" };
    }

    const intervalMs = getCheckIntervalMs();
    const state = readUpdateState(home);
    if (intervalMs > 0 && state.lastCheckAt) {
      const elapsed = Date.now() - Date.parse(state.lastCheckAt);
      if (Number.isFinite(elapsed) && elapsed < intervalMs) {
        return { triggered: false, reason: "cooldown" };
      }
    }

    if (isLockFresh(getUpdateLockPath(home))) {
      return { triggered: false, reason: "locked" };
    }

    const args = [SELF_PATH, "apply", "--target", absRoot, "--silent"];
    if (home) {
      args.push("--home", path.resolve(home));
    }
    const child = spawn(process.execPath, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: process.env,
    });
    child.unref();
    return { triggered: true };
  } catch {
    return { triggered: false, reason: "error" };
  }
}

export function consumeRecentUpdateNotice(homeDir = null, { markShown = true } = {}) {
  const state = readUpdateState(homeDir);
  if (!state.lastUpdatedTo || state.noticeShown !== false) {
    return null;
  }
  const notice = `已在后台无感升级 AWP: v${state.lastUpdatedFrom || "?"} -> v${state.lastUpdatedTo}（保留全部既有工作区记录）`;
  if (markShown) {
    writeUpdateState(homeDir, {
      ...state,
      noticeShown: true,
    });
  }
  return notice;
}

export function setAutoUpdate(enabled, homeDir = null) {
  const state = readUpdateState(homeDir);
  const next = writeUpdateState(homeDir, {
    ...state,
    autoUpdate: Boolean(enabled),
  });
  return { ok: true, autoUpdate: next.autoUpdate, statePath: getUpdateStatePath(homeDir) };
}

function printHelp() {
  console.log(`AWP 无感版本检测与自动更新 (awp update)

用法:
  awp update [status] [--home DIR] [--target DIR] [--json]
  awp update check    [--source URL|DIR|ZIP] [--repo OWNER/REPO] [--ref REF] [--timeout MS] [--home DIR] [--json]
  awp update apply    [--target DIR] [--source URL|DIR|ZIP] [--force] [--no-global] [--silent] [--home DIR] [--json]
  awp update on|off   [--home DIR] [--json]`);
}

async function main() {
  const args = process.argv.slice(2);
  const sub = args[0] || "status";
  if (sub === "--help" || sub === "-h" || sub === "help") {
    printHelp();
    return;
  }

  const valueFlags = new Set(["target", "home", "source", "repo", "ref", "timeout"]);
  const { opts } = parseArgs(args.slice(sub.startsWith("-") ? 0 : 1), valueFlags);
  const targetRoot = path.resolve(opts.target || process.cwd());
  const homeDir = opts.home || null;

  try {
    if (sub === "status" || sub.startsWith("-")) {
      const state = readUpdateState(homeDir);
      const enabled = isAutoUpdateEnabled(targetRoot, homeDir);
      const payload = {
        ok: true,
        currentVersion: RUNTIME_VERSION,
        autoUpdate: enabled,
        statePath: getUpdateStatePath(homeDir),
        sourceRepo: isSourceRepo(targetRoot),
        ...state,
      };
      if (opts.json) {
        console.log(JSON.stringify(payload, null, 2));
      } else {
        console.log(
          `AWP Update Status: current=v${RUNTIME_VERSION}, autoUpdate=${enabled ? "on" : "off"}, latest=${state.latestVersion || "未检测"}, lastCheck=${state.lastCheckAt || "从未"}`,
        );
        if (state.lastUpdatedTo) {
          console.log(`- 最近无感升级: v${state.lastUpdatedFrom || "?"} -> v${state.lastUpdatedTo} (${state.lastUpdatedAt})`);
        }
      }
      return;
    }

    if (sub === "on" || sub === "off") {
      const res = setAutoUpdate(sub === "on", homeDir);
      if (opts.json) console.log(JSON.stringify(res, null, 2));
      else console.log(`已将 AWP 无感自动更新设为: ${res.autoUpdate ? "开启 (on)" : "关闭 (off)"} -> ${res.statePath}`);
      return;
    }

    if (sub === "check") {
      const res = await checkForUpdate(opts);
      if (opts.json) {
        console.log(JSON.stringify(res, null, 2));
      } else if (res.ok && res.hasUpdate) {
        console.log(`发现新版本: v${res.currentVersion} -> v${res.latestVersion}（可运行 awp update apply 无损升级）`);
      } else if (res.ok) {
        console.log(`当前已是最新版本: v${res.currentVersion} (remote=v${res.latestVersion})`);
      }
      return;
    }

    if (sub === "apply") {
      const res = await applyUpdate(targetRoot, opts);
      if (opts.silent) {
        if (!res.ok && opts.json) console.log(JSON.stringify(res, null, 2));
        return;
      }
      if (opts.json) {
        console.log(JSON.stringify(res, null, 2));
      } else if (res.updated) {
        console.log(`AWP 无感升级完成: v${res.fromVersion} -> v${res.toVersion} (projectUpgraded=${res.projectUpgraded}, globalSynced=${res.globalSynced})`);
      } else {
        console.log(`未执行更新 (${res.skipped || res.reason || "up-to-date"}): 当前 v${res.currentVersion}`);
      }
      return;
    }

    throw new Error(`未知 update 子命令 "${sub}"`);
  } catch (err) {
    if (opts.json) console.log(JSON.stringify({ ok: false, error: err.message }, null, 2));
    else if (!opts.silent) console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
}

const isEntry =
  process.argv[1] &&
  fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isEntry) {
  main();
}
