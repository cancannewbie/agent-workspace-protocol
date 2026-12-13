#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  isExternalOrAnchorLink,
  lstatSafe,
  parseArgs,
  parseTaskAndHandoff,
  readFileBufferChecked,
  readJsonl,
  scanMarkdownLinks,
  writeFileExclusive,
  writeUtf8NoBom,
} from "./_shared.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE_AWP_DIR = path.resolve(__dirname, "..", "templates", "minimal", ".awp");

function formatStamp(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function chooseArchiveDir(archiveRoot, taskId) {
  const safeId = taskId.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "task";
  const direct = path.join(archiveRoot, safeId);
  if (!lstatSafe(direct)) return direct;

  const base = `${safeId}-${formatStamp(new Date())}`;
  const stamped = path.join(archiveRoot, base);
  if (!lstatSafe(stamped)) return stamped;

  let seq = 2;
  while (lstatSafe(path.join(archiveRoot, `${base}-${seq}`))) {
    seq++;
  }
  return path.join(archiveRoot, `${base}-${seq}`);
}

function rewriteArchiveLinks(markdown, awpDir, archiveDir) {
  const taskSrc = path.join(awpDir, "TASK.md");
  const handoffSrc = path.join(awpDir, "HANDOFF.md");

  return scanMarkdownLinks(markdown, (target) => {
    if (isExternalOrAnchorLink(target)) return target;
    const hashIdx = target.indexOf("#");
    const filePart = hashIdx === -1 ? target : target.slice(0, hashIdx);
    const anchor = hashIdx === -1 ? "" : target.slice(hashIdx);
    if (!filePart) return target;

    const absTarget = path.resolve(awpDir, filePart);
    if (absTarget === taskSrc) return `TASK.md${anchor}`;
    if (absTarget === handoffSrc) return `HANDOFF.md${anchor}`;

    let rel = path.relative(archiveDir, absTarget).split(path.sep).join("/");
    if (filePart.endsWith("/") && !rel.endsWith("/")) {
      rel += "/";
    }
    return `${rel}${anchor}`;
  });
}

async function main() {
  const { opts } = parseArgs(process.argv.slice(2), new Set(["target"]));
  const targetRoot = path.resolve(opts.target || process.cwd());
  const awpDir = path.join(targetRoot, ".awp");
  const taskPath = path.join(awpDir, "TASK.md");
  const handoffPath = path.join(awpDir, "HANDOFF.md");

  if (!fs.existsSync(taskPath) || !fs.existsSync(handoffPath)) {
    console.error("ERROR: 缺少 .awp/TASK.md 或 .awp/HANDOFF.md，无法归档。");
    process.exit(1);
  }

  const taskText = readFileBufferChecked(taskPath).text;
  const handoffText = readFileBufferChecked(handoffPath).text;
  const parsed = parseTaskAndHandoff(taskText, handoffText);

  if (!parsed.taskId || !parsed.handoffId || parsed.taskId !== parsed.handoffId) {
    console.error(`ERROR: 任务与交接 ID 不一致或缺失（TASK="${parsed.taskId}", HANDOFF="${parsed.handoffId}"），拒绝归档。`);
    process.exit(1);
  }
  if (parsed.taskId === "无") {
    console.error("ERROR: 当前无进行中或待归档任务（ID 为 '无'）。");
    process.exit(1);
  }

  const archiveRoot = path.join(awpDir, "archive");
  const archiveRootStat = lstatSafe(archiveRoot);
  if (archiveRootStat && (archiveRootStat.isSymbolicLink() || !archiveRootStat.isDirectory())) {
    console.error("ERROR: .awp/archive 不是普通目录，拒绝归档。");
    process.exit(1);
  }
  if (!archiveRootStat) {
    fs.mkdirSync(archiveRoot, { recursive: true });
  }

  const archiveDir = chooseArchiveDir(archiveRoot, parsed.taskId);
  fs.mkdirSync(archiveDir);

  const archivedTask = rewriteArchiveLinks(taskText, awpDir, archiveDir);
  const archivedHandoff = rewriteArchiveLinks(handoffText, awpDir, archiveDir);

  writeFileExclusive(path.join(archiveDir, "TASK.md"), archivedTask);
  writeFileExclusive(path.join(archiveDir, "HANDOFF.md"), archivedHandoff);

  for (const extraName of ["state.json", "journal.jsonl", "dead-ends.jsonl"]) {
    const srcExtra = path.join(awpDir, extraName);
    const statExtra = lstatSafe(srcExtra);
    if (statExtra && !statExtra.isSymbolicLink() && statExtra.isFile()) {
      writeFileExclusive(path.join(archiveDir, extraName), fs.readFileSync(srcExtra));
    }
  }

  let resetDone = false;
  if (opts.reset) {
    writeUtf8NoBom(taskPath, fs.readFileSync(path.join(TEMPLATE_AWP_DIR, "TASK.md"), "utf8"));
    writeUtf8NoBom(handoffPath, fs.readFileSync(path.join(TEMPLATE_AWP_DIR, "HANDOFF.md"), "utf8"));
    const activeState = path.join(awpDir, "state.json");
    if (fs.existsSync(activeState)) {
      fs.unlinkSync(activeState);
    }
    const journalPath = path.join(awpDir, "journal.jsonl");
    if (fs.existsSync(journalPath)) {
      fs.unlinkSync(journalPath);
    }
    const deadEndsPath = path.join(awpDir, "dead-ends.jsonl");
    if (fs.existsSync(deadEndsPath)) {
      const globalRows = readJsonl(deadEndsPath).filter((row) => row.taskId === "global");
      if (globalRows.length === 0) {
        fs.unlinkSync(deadEndsPath);
      } else {
        writeUtf8NoBom(deadEndsPath, `${globalRows.map((r) => JSON.stringify(r)).join("\n")}\n`);
      }
    }
    resetDone = true;
  }

  let pendingProposalsCount = 0;
  const evolvePath = path.join(__dirname, "evolve.mjs");
  if (fs.existsSync(evolvePath)) {
    try {
      const evoMod = await import("./evolve.mjs");
      if (typeof evoMod.reflectEvolution === "function") {
        const evoRes = evoMod.reflectEvolution(targetRoot);
        pendingProposalsCount = evoRes.pendingCount || 0;
      }
    } catch {
      pendingProposalsCount = 0;
    }
  }

  const relArchive = path.relative(targetRoot, archiveDir).split(path.sep).join("/");
  if (opts.json) {
    console.log(
      JSON.stringify(
        { ok: true, taskId: parsed.taskId, archiveDir: relArchive, reset: resetDone, pendingProposalsCount },
        null,
        2,
      ),
    );
  } else {
    const extra = pendingProposalsCount > 0 ? `, pendingProposals=${pendingProposalsCount}` : "";
    console.log(`已归档任务 ${parsed.taskId} -> ${relArchive}/ (reset=${resetDone}${extra})`);
  }
}

main();
