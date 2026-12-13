#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getChangedCodeFiles, parseArgs } from "./_shared.mjs";
import { recordSignal } from "./evolve.mjs";

const REF_PREFIX = "refs/awp/checkpoints/";

function printHelp() {
  console.log(`AWP 隐形 Git 时间胶囊 (awp checkpoint)

用法:
  awp checkpoint create  [--target DIR] [--label TEXT] [--json]
  awp checkpoint list    [--target DIR] [--json]
  awp checkpoint restore [--target DIR] [--id ID] [--no-backup] [--json]
  awp checkpoint prune   [--target DIR] [--keep N] [--json]`);
}

function runGit(cwd, args, extraEnv = {}) {
  const res = spawnSync("git", ["-c", "core.quotepath=false", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...extraEnv },
  });
  if (res.error) {
    throw new Error(`无法执行 git 命令: ${res.error.message}`);
  }
  if (res.status !== 0) {
    const msg = (res.stderr || res.stdout || "").trim();
    throw new Error(`git ${args.join(" ")} 失败 (exit=${res.status}): ${msg}`);
  }
  return res.stdout;
}

function ensureGitRepoWithHead(targetRoot) {
  try {
    const inside = runGit(targetRoot, ["rev-parse", "--is-inside-work-tree"]).trim();
    if (inside !== "true") {
      throw new Error("不在 Git 工作树内");
    }
  } catch (err) {
    throw new Error(`目标目录不是有效 Git 仓库: ${targetRoot} (${err.message})`);
  }
  try {
    return runGit(targetRoot, ["rev-parse", "--verify", "HEAD"]).trim();
  } catch {
    throw new Error(`目标 Git 仓库尚无 HEAD 提交，请先完成首次 commit 后再创建隐形快照。`);
  }
}

function buildCheckpointId(label) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = [
    now.getUTCFullYear(),
    pad(now.getUTCMonth() + 1),
    pad(now.getUTCDate()),
    "-",
    pad(now.getUTCHours()),
    pad(now.getUTCMinutes()),
    pad(now.getUTCSeconds()),
  ].join("");
  const rand = crypto.randomBytes(2).toString("hex");
  const slug = String(label || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  return slug ? `${stamp}-${rand}-${slug}` : `${stamp}-${rand}`;
}

function createShadowCheckpoint(targetRoot, label = "manual") {
  const headCommit = ensureGitRepoWithHead(targetRoot);
  const id = buildCheckpointId(label);
  const fullRef = `${REF_PREFIX}${id}`;
  const tmpIndex = path.join(os.tmpdir(), `awp-git-idx-${process.pid}-${crypto.randomBytes(4).toString("hex")}`);

  try {
    const env = { GIT_INDEX_FILE: tmpIndex };
    runGit(targetRoot, ["read-tree", headCommit], env);
    runGit(targetRoot, ["add", "-A"], env);
    const treeHash = runGit(targetRoot, ["write-tree"], env).trim();
    const cleanLabel = String(label || "manual").replace(/[\r\n]+/g, " ").trim();
    const msg = `awp-checkpoint: ${cleanLabel}`;
    const commitHash = runGit(targetRoot, ["commit-tree", treeHash, "-p", headCommit, "-m", msg]).trim();
    runGit(targetRoot, ["update-ref", fullRef, commitHash]);
    const createdAt = new Date().toISOString();
    return {
      ok: true,
      id,
      ref: fullRef,
      commit: commitHash,
      tree: treeHash,
      head: headCommit,
      label: cleanLabel,
      createdAt,
    };
  } finally {
    try {
      if (fs.existsSync(tmpIndex)) fs.unlinkSync(tmpIndex);
    } catch {
      // Ignore temp index cleanup failure
    }
  }
}

function listShadowCheckpoints(targetRoot) {
  ensureGitRepoWithHead(targetRoot);
  const raw = runGit(targetRoot, [
    "for-each-ref",
    "--sort=-creatordate",
    "--format=%(refname)%09%(objectname)%09%(creatordate:iso-strict)%09%(contents:subject)",
    REF_PREFIX.slice(0, -1),
  ]);

  const checkpoints = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [fullRef, commit, createdAt, ...subjectParts] = line.split("\t");
    if (!fullRef.startsWith(REF_PREFIX)) continue;
    const subject = subjectParts.join("\t");
    const label = subject.startsWith("awp-checkpoint: ")
      ? subject.slice("awp-checkpoint: ".length)
      : subject;
    checkpoints.push({
      id: fullRef.slice(REF_PREFIX.length),
      ref: fullRef,
      commit,
      createdAt,
      label,
    });
  }
  return checkpoints;
}

function removeEmptyParentDirs(filePath, stopDir) {
  let dir = path.dirname(filePath);
  const resolvedStop = path.resolve(stopDir);
  while (path.resolve(dir) !== resolvedStop) {
    const base = path.basename(dir);
    if (base === ".git" || base === ".awp") break;
    try {
      const entries = fs.readdirSync(dir);
      if (entries.length > 0) break;
      fs.rmdirSync(dir);
      dir = path.dirname(dir);
    } catch {
      break;
    }
  }
}

function restoreShadowCheckpoint(targetRoot, opts) {
  ensureGitRepoWithHead(targetRoot);
  const existing = listShadowCheckpoints(targetRoot);
  if (existing.length === 0) {
    throw new Error("当前仓库没有任何 AWP 隐形快照可恢复。");
  }

  let targetCp;
  if (opts.id) {
    targetCp = existing.find((c) => c.id === opts.id || c.ref === opts.id || c.commit.startsWith(opts.id));
    if (!targetCp) {
      throw new Error(`未找到指定的隐形快照: "${opts.id}"`);
    }
  } else {
    targetCp = existing[0];
  }

  let backup = null;
  if (!opts["no-backup"]) {
    backup = createShadowCheckpoint(targetRoot, "pre-restore-backup");
  }

  const snapRaw = runGit(targetRoot, ["ls-tree", "-r", "--name-only", targetCp.ref]);
  const snapSet = new Set(
    snapRaw
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean),
  );

  const workRaw = runGit(targetRoot, ["ls-files", "--cached", "--others", "--exclude-standard"]);
  const workFiles = workRaw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  let removedCount = 0;
  for (const rel of workFiles) {
    if (rel === ".awp" || rel.startsWith(".awp/")) continue;
    if (!snapSet.has(rel)) {
      const absFile = path.resolve(targetRoot, ...rel.split("/"));
      if (fs.existsSync(absFile)) {
        fs.unlinkSync(absFile);
        removeEmptyParentDirs(absFile, targetRoot);
        removedCount++;
      }
    }
  }

  if (snapSet.size > 0) {
    runGit(targetRoot, ["checkout", targetCp.ref, "--", "."]);
    runGit(targetRoot, ["reset", "-q", "HEAD"]);
  }

  try {
    if (fs.existsSync(path.join(targetRoot, ".awp", "workspace.json"))) {
      const affected = [...new Set([...workFiles, ...snapSet])].filter(
        (f) => f && f !== ".awp" && !f.startsWith(".awp/"),
      );
      recordSignal(targetRoot, {
        kind: "checkpoint.restore",
        files: affected.slice(0, 20),
        summary: `回滚至快照 ${targetCp.id}`,
      });
    }
  } catch {
    // Silent signal hook failure
  }

  return {
    ok: true,
    restoredId: targetCp.id,
    restoredCommit: targetCp.commit,
    backupId: backup ? backup.id : null,
    removedCount,
  };
}

function pruneShadowCheckpoints(targetRoot, keepCount) {
  ensureGitRepoWithHead(targetRoot);
  const existing = listShadowCheckpoints(targetRoot);
  const toDelete = existing.slice(keepCount);
  const deleted = [];
  for (const cp of toDelete) {
    runGit(targetRoot, ["update-ref", "-d", cp.ref]);
    deleted.push(cp.id);
  }
  return {
    ok: true,
    kept: Math.min(existing.length, keepCount),
    deleted,
  };
}

function main() {
  const args = process.argv.slice(2);
  const sub = args[0];
  if (!sub || sub === "--help" || sub === "-h" || sub === "help") {
    printHelp();
    return;
  }

  const { opts } = parseArgs(args.slice(1), new Set(["target", "label", "id", "keep"]));
  const targetRoot = path.resolve(opts.target || process.cwd());

  try {
    if (sub === "create") {
      const res = createShadowCheckpoint(targetRoot, opts.label || "manual");
      if (opts.json) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(`已创建 AWP 隐形快照: ${res.id}`);
        console.log(`- ref: ${res.ref} -> ${res.commit.slice(0, 10)} (label="${res.label}")`);
      }
      return;
    }

    if (sub === "list") {
      const list = listShadowCheckpoints(targetRoot);
      const payload = { ok: true, count: list.length, checkpoints: list };
      if (opts.json) {
        console.log(JSON.stringify(payload, null, 2));
      } else {
        console.log(`AWP 隐形快照列表 (共 ${list.length} 条):`);
        for (const cp of list) {
          console.log(`- ${cp.id}  [${cp.commit.slice(0, 8)}]  ${cp.createdAt}  (${cp.label})`);
        }
      }
      return;
    }

    if (sub === "restore") {
      const res = restoreShadowCheckpoint(targetRoot, opts);
      if (opts.json) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(`已无损回滚至隐形快照: ${res.restoredId} (${res.restoredCommit.slice(0, 8)})`);
        if (res.backupId) console.log(`- 已自动备份回滚前现场: ${res.backupId}`);
        console.log(`- 清理多余文件数: ${res.removedCount}`);
      }
      return;
    }

    if (sub === "prune") {
      const keepRaw = opts.keep !== undefined ? Number(opts.keep) : 20;
      if (!Number.isInteger(keepRaw) || keepRaw < 0) {
        throw new Error(`--keep 必须为非负整数，实际为 "${opts.keep}"`);
      }
      const res = pruneShadowCheckpoints(targetRoot, keepRaw);
      if (opts.json) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(`已清理过期隐形快照: 保留 ${res.kept} 条，删除 ${res.deleted.length} 条`);
      }
      return;
    }

    throw new Error(`未知 checkpoint 子命令 "${sub}"`);
  } catch (err) {
    if (opts.json) {
      console.log(JSON.stringify({ ok: false, error: err.message }, null, 2));
    } else {
      console.error(`ERROR: ${err.message}`);
    }
    process.exit(1);
  }
}

main();
