#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  computeCodeTreeHash,
  getChangedCodeFiles,
  lstatSafe,
  parseArgs,
  sha256Buffer,
} from "./_shared.mjs";
import { appendJournal, loadState, saveStateAndRender } from "./state.mjs";
import { recordSignal } from "./evolve.mjs";

function printHelp() {
  console.log(`AWP 零信任证据校验与熔断 (awp verify)

用法:
  awp verify [run] --cmd "<命令>" [--step S1] [--auto-done] [--agent NAME] [--target DIR] [--json]
  awp verify lock    --step S1 [--note TEXT] [--target DIR] [--json]
  awp verify resolve [--note TEXT] [--agent NAME] [--target DIR] [--json]`);
}

function isFileAllowed(relPath, whitelist) {
  const norm = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
  for (const rawPattern of whitelist) {
    const pattern = String(rawPattern || "")
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\.\//, "");
    if (!pattern) continue;
    if (norm === pattern) return true;
    if (pattern.endsWith("/") && norm.startsWith(pattern)) return true;
    if (!pattern.endsWith("/") && norm.startsWith(`${pattern}/`)) return true;
  }
  return false;
}

function handleLock(targetRoot, opts) {
  const state = loadState(targetRoot);
  if (!state) {
    throw new Error("未找到 .awp/state.json，请先运行 awp task start");
  }
  const stepId = String(opts.step || opts.id || "").trim();
  if (!stepId) {
    throw new Error("verify lock 必须提供 --step <步骤ID>");
  }
  const step = (state.steps || []).find((s) => s.id === stepId);
  if (!step) {
    throw new Error(`未找到步骤 "${stepId}"`);
  }
  step.trust = "human-locked";
  if (opts.note !== undefined) step.note = opts.note;
  step.updatedAt = new Date().toISOString();

  appendJournal(targetRoot, {
    type: "step.locked",
    taskId: state.taskId,
    stepId,
    note: opts.note || null,
  });
  const saved = saveStateAndRender(targetRoot, state);
  try {
    const changed = getChangedCodeFiles(targetRoot);
    const targetFiles =
      changed.length > 0
        ? changed
        : step && Array.isArray(step.filesWhitelist)
          ? step.filesWhitelist
          : [];
    if (exitCode === 0) {
      recordSignal(targetRoot, {
        kind: "verify.pass",
        files: targetFiles,
        summary: effectiveCmd,
      });
    } else {
      recordSignal(targetRoot, {
        kind: "verify.fail",
        files: targetFiles,
        summary: effectiveCmd,
      });
      if (escalated) {
        recordSignal(targetRoot, {
          kind: "escalation.triggered",
          files: targetFiles,
          summary: `max-retries-exceeded @ ${step?.id || state.taskId}`,
        });
      }
    }
  } catch {
    // Silent signal hook failure
  }
  const payload = { ok: true, step, state: saved.state };
  if (opts.json) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log(`已人工锁定步骤 ${stepId} (trust=human-locked)，后续模型无法覆盖该步骤。`);
  }
}

function handleResolve(targetRoot, opts) {
  const state = loadState(targetRoot);
  if (!state) {
    throw new Error("未找到 .awp/state.json，请先运行 awp task start");
  }
  const prevReason = state.escalation?.reason || null;
  const targetStepId = opts.step || state.escalation?.stepId || null;

  if (state.escalation) {
    state.escalation = {
      ...state.escalation,
      required: false,
      resolvedAt: new Date().toISOString(),
      resolutionNote: opts.note || "已人工/高阶智能体解卡",
    };
  }
  if (targetStepId) {
    const step = (state.steps || []).find((s) => s.id === targetStepId);
    if (step) {
      step.failCount = 0;
      if (step.status === "blocked") {
        step.status = "pending";
      }
      step.updatedAt = new Date().toISOString();
    }
  }
  if (state.status === "阻塞") {
    state.status = "进行中";
  }

  appendJournal(targetRoot, {
    type: "escalation.resolved",
    taskId: state.taskId,
    stepId: targetStepId,
    previousReason: prevReason,
    agent: opts.agent || null,
    note: opts.note || null,
  });
  const saved = saveStateAndRender(targetRoot, state);
  try {
    const changed = getChangedCodeFiles(targetRoot);
    const targetFiles =
      changed.length > 0
        ? changed
        : step && Array.isArray(step.filesWhitelist)
          ? step.filesWhitelist
          : [];
    if (exitCode === 0) {
      recordSignal(targetRoot, {
        kind: "verify.pass",
        files: targetFiles,
        summary: effectiveCmd,
      });
    } else {
      recordSignal(targetRoot, {
        kind: "verify.fail",
        files: targetFiles,
        summary: effectiveCmd,
      });
      if (escalated) {
        recordSignal(targetRoot, {
          kind: "escalation.triggered",
          files: targetFiles,
          summary: `max-retries-exceeded @ ${step?.id || state.taskId}`,
        });
      }
    }
  } catch {
    // Silent signal hook failure
  }
  const payload = { ok: true, resolvedStepId: targetStepId, state: saved.state };
  if (opts.json) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log(`已解除任务 ${state.taskId} 熔断挂起状态，当前状态恢复为: ${saved.state.status}`);
  }
}

function computeChangedFilesForStep(targetRoot, state, step, changedFiles) {
  if (step.baselineHashes && typeof step.baselineHashes === "object") {
    const absRoot = path.resolve(targetRoot);
    return changedFiles.filter((rel) => {
      if (!Object.prototype.hasOwnProperty.call(step.baselineHashes, rel)) {
        return true;
      }
      const prevHash = step.baselineHashes[rel];
      const full = path.resolve(absRoot, ...rel.split("/"));
      const st = lstatSafe(full);
      if (!st || st.isSymbolicLink() || !st.isFile()) {
        return prevHash !== null;
      }
      const curHash = sha256Buffer(fs.readFileSync(full));
      return curHash !== prevHash;
    });
  }

  // Fallback without explicit baselineHashes: exclude files belonging to prior done steps' whitelists
  const priorDoneWhitelists = (state.steps || [])
    .filter((s) => s.id !== step.id && s.status === "done" && Array.isArray(s.filesWhitelist) && s.filesWhitelist.length > 0)
    .flatMap((s) => s.filesWhitelist);
  if (priorDoneWhitelists.length === 0) {
    return changedFiles;
  }
  return changedFiles.filter((rel) => isFileAllowed(rel, step.filesWhitelist) || !isFileAllowed(rel, priorDoneWhitelists));
}

function handleRun(targetRoot, opts) {
  const state = loadState(targetRoot);
  if (!state) {
    throw new Error("未找到 .awp/state.json，请先运行 awp task start");
  }
  const cmd = String(opts.cmd || "").trim();
  const stepId = opts.step ? String(opts.step).trim() : null;
  const step = stepId ? (state.steps || []).find((s) => s.id === stepId) : null;
  if (stepId && !step) {
    throw new Error(`未找到步骤 "${stepId}"`);
  }

  const effectiveCmd = cmd || step?.verifyCmd || "";
  if (!effectiveCmd) {
    throw new Error("verify 必须提供 --cmd \"<命令>\"（或对应步骤已配置 verifyCmd）");
  }

  // 1. 白名单越界检查（如果步骤定义了 filesWhitelist，按步骤基线隔离既有合法改动）
  if (step && Array.isArray(step.filesWhitelist) && step.filesWhitelist.length > 0) {
    const allChangedFiles = getChangedCodeFiles(targetRoot);
    const stepChangedFiles = computeChangedFilesForStep(targetRoot, state, step, allChangedFiles);
    const violations = stepChangedFiles.filter((rel) => !isFileAllowed(rel, step.filesWhitelist));
    if (violations.length > 0) {
      const escalation = {
        required: true,
        reason: "whitelist-violation",
        stepId: step.id,
        triggeredAt: new Date().toISOString(),
        resolvedAt: null,
        resolutionNote: null,
        evidence: {
          violationFiles: violations,
          whitelist: step.filesWhitelist,
        },
      };
      state.escalation = escalation;
      state.status = "阻塞";
      step.status = "blocked";
      step.updatedAt = escalation.triggeredAt;

      appendJournal(targetRoot, {
        type: "escalation.triggered",
        taskId: state.taskId,
        stepId: step.id,
        reason: escalation.reason,
        violationFiles: violations,
        agent: opts.agent || null,
      });
      const saved = saveStateAndRender(targetRoot, state);
      const payload = {
        ok: false,
        escalated: true,
        reason: escalation.reason,
        violationFiles: violations,
        state: saved.state,
      };
      if (opts.json) {
        console.log(JSON.stringify(payload, null, 2));
      } else {
        console.error(`ESCALATION [whitelist-violation]: 步骤 ${step.id} 修改了白名单之外的文件: ${violations.join(", ")}`);
      }
      try {
        recordSignal(targetRoot, {
          kind: "escalation.triggered",
          files: violations,
          summary: `whitelist-violation @ ${step.id}: ${violations.join(", ")}`,
        });
      } catch {
        // Silent
      }
      process.exit(2);
    }
  }

  // 2. 真实执行命令并签发不可伪造证据
  const proc = spawnSync(effectiveCmd, {
    cwd: targetRoot,
    shell: true,
    encoding: "utf8",
  });
  const exitCode = proc.status ?? 1;
  const combinedOut = `${proc.stdout || ""}${proc.stderr || ""}`;
  const stdoutHash = crypto.createHash("sha256").update(combinedOut, "utf8").digest("hex").toUpperCase();
  const stdoutPreview = combinedOut.trim().slice(0, 200);
  const codeTreeHash = computeCodeTreeHash(targetRoot);
  const now = new Date().toISOString();

  const verification = {
    id: `V-${Date.now().toString(36)}`,
    stepId: step ? step.id : null,
    cmd: effectiveCmd,
    exitCode,
    stdoutHash,
    stdoutPreview,
    treeHash: codeTreeHash,
    trust: exitCode === 0 ? "attested" : "failed",
    agent: opts.agent || null,
    verifiedAt: now,
  };

  if (!Array.isArray(state.verifications)) {
    state.verifications = [];
  }
  state.verifications.push(verification);

  let escalated = false;
  if (exitCode === 0) {
    if (step) {
      step.failCount = 0;
      if (step.trust !== "human-locked") {
        step.trust = "attested";
      }
      if (opts["auto-done"] && step.trust !== "human-locked") {
        step.status = "done";
      }
      step.updatedAt = now;
    }
    appendJournal(targetRoot, {
      type: "verify.pass",
      taskId: state.taskId,
      stepId: step ? step.id : null,
      verificationId: verification.id,
      cmd: effectiveCmd,
      treeHash: codeTreeHash,
      agent: opts.agent || null,
    });
  } else {
    if (step) {
      step.failCount = (step.failCount || 0) + 1;
      step.updatedAt = now;
      const limit = step.maxRetries || 2;
      appendJournal(targetRoot, {
        type: "verify.fail",
        taskId: state.taskId,
        stepId: step.id,
        verificationId: verification.id,
        cmd: effectiveCmd,
        exitCode,
        failCount: step.failCount,
        maxRetries: limit,
        agent: opts.agent || null,
      });

      if (step.failCount >= limit) {
        escalated = true;
        const escalation = {
          required: true,
          reason: "max-retries-exceeded",
          stepId: step.id,
          triggeredAt: now,
          resolvedAt: null,
          resolutionNote: null,
          evidence: {
            cmd: effectiveCmd,
            exitCode,
            stdoutPreview,
            failCount: step.failCount,
            maxRetries: limit,
          },
        };
        state.escalation = escalation;
        state.status = "阻塞";
        step.status = "blocked";
        appendJournal(targetRoot, {
          type: "escalation.triggered",
          taskId: state.taskId,
          stepId: step.id,
          reason: escalation.reason,
          failCount: step.failCount,
          agent: opts.agent || null,
        });
      }
    } else {
      appendJournal(targetRoot, {
        type: "verify.fail",
        taskId: state.taskId,
        stepId: null,
        verificationId: verification.id,
        cmd: effectiveCmd,
        exitCode,
        agent: opts.agent || null,
      });
    }
  }

  const saved = saveStateAndRender(targetRoot, state);
  try {
    const changed = getChangedCodeFiles(targetRoot);
    const targetFiles =
      changed.length > 0
        ? changed
        : step && Array.isArray(step.filesWhitelist)
          ? step.filesWhitelist
          : [];
    if (exitCode === 0) {
      recordSignal(targetRoot, {
        kind: "verify.pass",
        files: targetFiles,
        summary: effectiveCmd,
      });
    } else {
      recordSignal(targetRoot, {
        kind: "verify.fail",
        files: targetFiles,
        summary: effectiveCmd,
      });
      if (escalated) {
        recordSignal(targetRoot, {
          kind: "escalation.triggered",
          files: targetFiles,
          summary: `max-retries-exceeded @ ${step?.id || state.taskId}`,
        });
      }
    }
  } catch {
    // Silent signal hook failure
  }
  const payload = {
    ok: exitCode === 0,
    escalated,
    verification,
    state: saved.state,
  };

  if (opts.json) {
    console.log(JSON.stringify(payload, null, 2));
  } else if (exitCode === 0) {
    console.log(`验证通过 [attested]: ${effectiveCmd} (tree=${codeTreeHash.slice(0, 10)})`);
  } else if (escalated) {
    console.error(`ESCALATION [max-retries-exceeded]: 步骤 ${step.id} 连续失败 ${step.failCount} 次，已自动熔断挂起！`);
  } else {
    console.error(`验证失败 (exit=${exitCode}): ${effectiveCmd}`);
  }

  if (exitCode !== 0) {
    process.exit(escalated ? 2 : 1);
  }
}

function main() {
  const args = process.argv.slice(2);
  const first = args[0];
  if (first === "--help" || first === "-h" || first === "help") {
    printHelp();
    return;
  }

  let sub = "run";
  let rest = args;
  if (first && !first.startsWith("-")) {
    sub = first;
    rest = args.slice(1);
  }

  const { opts } = parseArgs(rest, new Set(["target", "cmd", "step", "id", "agent", "note"]));
  const targetRoot = path.resolve(opts.target || process.cwd());

  try {
    if (sub === "lock") {
      handleLock(targetRoot, opts);
      return;
    }
    if (sub === "resolve") {
      handleResolve(targetRoot, opts);
      return;
    }
    if (sub === "run") {
      handleRun(targetRoot, opts);
      return;
    }
    throw new Error(`未知 verify 子命令 "${sub}"`);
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
