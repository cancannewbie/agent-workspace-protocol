#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  RUNTIME_VERSION,
  lstatSafe,
  parseArgs,
  readFileBufferChecked,
  readJsonFileSafe,
  resolveAwpHome,
  writeUtf8NoBom,
} from "./_shared.mjs";
import { buildContextData } from "./context.mjs";
import {
  ackScope,
  approveProposal,
  getEvolutionStatus,
  listProposals,
  recordSignal,
  reflectEvolution,
  rejectProposal,
  rollbackProposal,
} from "./evolve.mjs";
import {
  appendMemory,
  auditMemories,
  confirmMemory,
  consolidateMemories,
  patchMemory,
  recallMemoriesWithBudget,
  retireMemory,
  saveMemory,
} from "./memory.mjs";
import {
  deadendAdd,
  loadDeadEnds,
  loadState,
  taskComplete,
  taskPlan,
  taskStart,
  taskStep,
  taskSync,
} from "./state.mjs";
import { consumeRecentUpdateNotice, triggerBackgroundAutoUpdate } from "./update.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SELF_PATH = fileURLToPath(import.meta.url);
const SERVER_INFO = { name: "awp-mcp", version: RUNTIME_VERSION };

function scriptPath(name) {
  return path.join(__dirname, name);
}

function runScriptJson(scriptName, args) {
  const res = spawnSync(process.execPath, [scriptPath(scriptName), ...args], {
    encoding: "utf8",
  });
  if (res.error) {
    throw new Error(`执行 ${scriptName} 失败: ${res.error.message}`);
  }
  const stdout = String(res.stdout || "").trim();
  const stderr = String(res.stderr || "").trim();
  return { status: res.status ?? 1, stdout, stderr };
}

const TOOLS = [
  {
    name: "awp_resume",
    description:
      "Read minimal AWP cold-start context (TASK, HANDOFF, budgeted INDEX.md, dead-ends, stale/escalation alerts, git status, static/dynamic sections) without expanding all memory bodies.",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "Target project root directory (defaults to cwd)." },
        home: { type: "string", description: "Optional AWP_HOME override." },
        withLinks: { type: "boolean", description: "Include read-only summaries from linked repositories." },
        memoryBudget: { type: "integer", description: "Max character budget for recalled memories (default 4000)." },
      },
    },
  },
  {
    name: "awp_checkpoint",
    description:
      "Update AWP structured task state/journal (start, plan, step, complete, sync) and optionally create a shadow Git snapshot.",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "Target project root directory." },
        action: {
          type: "string",
          enum: ["start", "plan", "step", "complete", "sync", "snapshot"],
          description: "Operation type (default: step).",
        },
        id: { type: "string", description: "Task ID (for action=start)." },
        goal: { type: "string", description: "Task goal (for action=start)." },
        steps: { type: "string", description: "Pipe-separated steps (for action=start)." },
        acceptance: { type: "string", description: "Pipe-separated acceptance criteria (for action=start)." },
        tier: { type: "string", enum: ["high", "standard", "mechanical"] },
        stepsJson: { type: "string", description: "JSON array string for micro-task contracts (action=plan)." },
        stepId: { type: "string", description: "Step ID (for action=step)." },
        status: { type: "string", enum: ["pending", "in_progress", "done", "blocked"] },
        note: { type: "string" },
        trust: { type: "string", enum: ["claimed", "human-locked"] },
        strict: { type: "boolean", description: "Require all steps done and non-stale attested verification for complete." },
        force: { type: "boolean" },
        label: { type: "string", description: "Label for shadow Git snapshot." },
        snapshot: { type: "boolean", description: "Also create a shadow Git snapshot after updating state." },
        agent: { type: "string", description: "Agent identifier." },
      },
    },
  },
  {
    name: "awp_verify",
    description:
      "Execute a verification command to issue code-tree attested evidence, check step-baseline file whitelist, or lock/resolve escalation.",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string" },
        action: { type: "string", enum: ["run", "lock", "resolve"] },
        cmd: { type: "string", description: "Shell command to run (for action=run)." },
        stepId: { type: "string", description: "Step ID." },
        autoDone: { type: "boolean", description: "Mark step done when exitCode === 0." },
        note: { type: "string" },
        agent: { type: "string" },
      },
    },
  },
  {
    name: "awp_deadend_record",
    description:
      "Record a rejected approach and objective failure reason into .awp/dead-ends.jsonl so future agents do not repeat the mistake.",
    inputSchema: {
      type: "object",
      required: ["approach", "reason"],
      properties: {
        target: { type: "string" },
        approach: { type: "string" },
        reason: { type: "string" },
        evidence: { type: "string" },
        files: { type: "string", description: "Comma-separated related file paths." },
        avoid: { type: "string", description: "Explicit rule for avoiding this path." },
        global: { type: "boolean", description: "Mark dead-end as cross-task global pitfall." },
        agent: { type: "string" },
      },
    },
  },
  {
    name: "awp_memory_manage",
    description:
      "Save, append, patch, audit, confirm, retire, recall, or consolidate code-anchored long-term memories.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        target: { type: "string" },
        action: {
          type: "string",
          enum: ["save", "append", "patch", "audit", "confirm", "retire", "recall", "consolidate"],
        },
        topic: { type: "string" },
        title: { type: "string" },
        type: { type: "string", enum: ["decision", "feedback", "pitfall", "reference", "user"] },
        anchorMode: { type: "string", enum: ["smart", "strict"] },
        content: { type: "string" },
        oldText: { type: "string", description: "Old snippet to replace (for action=patch)." },
        newText: { type: "string", description: "Replacement text (for action=patch)." },
        when: { type: "string" },
        anchors: { type: "string", description: "Comma-separated code anchors (e.g. src/a.mjs#fn)." },
        triggers: { type: "string", description: "Comma-separated path globs or keywords." },
        files: { type: "string", description: "Comma-separated file paths for recall." },
        query: { type: "string" },
        budget: { type: "integer", description: "Max character budget for recall (default 4000)." },
        limit: { type: "integer", description: "Max recalled items (default 5)." },
        reason: { type: "string" },
        replacedBy: { type: "string" },
        update: { type: "boolean" },
        apply: { type: "boolean", description: "Apply index cleanup during consolidate." },
      },
    },
  },
  {
    name: "awp_skill_install",
    description:
      "Install a skill (name, local dir, or .zip archive) into the current project's .agents/skills/<name>/ by default.",
    inputSchema: {
      type: "object",
      required: ["source"],
      properties: {
        target: { type: "string", description: "Target project root directory (defaults to cwd)." },
        source: { type: "string", description: "Skill name, directory path, or .zip archive path." },
        force: { type: "boolean" },
        home: { type: "string" },
      },
    },
  },
  {
    name: "awp_skill_load",
    description:
      "Load a skill's SKILL.md body and bundled resource paths following AWP priority (project > local sources > global).",
    inputSchema: {
      type: "object",
      required: ["nameOrPath"],
      properties: {
        target: { type: "string" },
        nameOrPath: { type: "string" },
        source: { type: "string" },
        home: { type: "string" },
      },
    },
  },
  {
    name: "awp_evolve",
    description:
      "Record learning signals, run reflection, inspect dynamic risk boundaries, issue temporary acks, or manage evolution proposals.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        target: { type: "string", description: "Target project root directory (defaults to cwd)." },
        action: {
          type: "string",
          enum: ["signal", "reflect", "status", "list", "ack", "approve", "reject", "rollback"],
        },
        kind: {
          type: "string",
          description: "Signal kind (e.g. user.correction, user.boundary, workflow.repeated).",
        },
        scope: { type: "string", description: "File or directory scope (e.g. src/auth or .)." },
        files: { type: "string", description: "Comma-separated file paths." },
        summary: { type: "string" },
        evidence: { type: "string" },
        status: { type: "string", enum: ["candidate", "trial", "active", "rejected", "retired"] },
        id: { type: "string", description: "Proposal ID (for approve/reject/rollback)." },
        reason: { type: "string" },
        ttlMinutes: { type: "integer" },
        projectOnly: { type: "boolean" },
        home: { type: "string" },
        now: { type: "string" },
      },
    },
  },
];

const RESOURCES = [
  {
    uri: "awp://context",
    name: "AWP Cold-Start Context",
    description: "Minimal structured cold-start context JSON (static/dynamic sections, dead-ends, alerts).",
    mimeType: "application/json",
  },
  {
    uri: "awp://task",
    name: "AWP Active Task",
    description: "Current .awp/TASK.md content.",
    mimeType: "text/markdown",
  },
  {
    uri: "awp://handoff",
    name: "AWP Active Handoff",
    description: "Current .awp/HANDOFF.md five-element handoff summary.",
    mimeType: "text/markdown",
  },
  {
    uri: "awp://memory/index",
    name: "AWP Memory Index",
    description: "Current .awp/memory/INDEX.md index.",
    mimeType: "text/markdown",
  },
  {
    uri: "awp://deadends",
    name: "AWP Active Dead-Ends",
    description: "Active and global dead-ends JSON list for the current workspace.",
    mimeType: "application/json",
  },
  {
    uri: "awp://evolution",
    name: "AWP Evolution & Risk Heatmap",
    description: "Dynamic risk boundary heatmap and pending evolution proposals JSON.",
    mimeType: "application/json",
  },
];

const PROMPTS = [
  {
    name: "awp_resume_session",
    description: "Generate a concise session-resume prompt from current AWP task, handoff, dead-ends, and user redlines.",
    arguments: [
      { name: "target", description: "Optional project root directory (defaults to cwd).", required: false },
    ],
  },
  {
    name: "awp_handoff_summary",
    description: "Guide the agent to write or verify a clean 5-element AWP handoff before ending a session.",
    arguments: [
      { name: "target", description: "Optional project root directory (defaults to cwd).", required: false },
    ],
  },
  {
    name: "awp_memory_consolidate",
    description: "Review suspect memories, unindexed files, and dead-end promotion candidates to keep AWP memory lean.",
    arguments: [
      { name: "target", description: "Optional project root directory (defaults to cwd).", required: false },
    ],
  },
];

function readResource(uri, targetRoot = process.cwd()) {
  const absRoot = path.resolve(targetRoot);
  if (uri === "awp://context") {
    const ctx = buildContextData(absRoot);
    return { uri, mimeType: "application/json", text: JSON.stringify(ctx, null, 2) };
  }
  if (uri === "awp://task") {
    const p = path.join(absRoot, ".awp", "TASK.md");
    if (!fs.existsSync(p)) throw new Error(`未找到 ${p}`);
    return { uri, mimeType: "text/markdown", text: readFileBufferChecked(p).text };
  }
  if (uri === "awp://handoff") {
    const p = path.join(absRoot, ".awp", "HANDOFF.md");
    if (!fs.existsSync(p)) throw new Error(`未找到 ${p}`);
    return { uri, mimeType: "text/markdown", text: readFileBufferChecked(p).text };
  }
  if (uri === "awp://memory/index") {
    const p = path.join(absRoot, ".awp", "memory", "INDEX.md");
    if (!fs.existsSync(p)) throw new Error(`未找到 ${p}`);
    return { uri, mimeType: "text/markdown", text: readFileBufferChecked(p).text };
  }
  if (uri === "awp://deadends") {
    const st = loadState(absRoot);
    const deadEnds = loadDeadEnds(absRoot, { taskId: st?.taskId || null });
    return { uri, mimeType: "application/json", text: JSON.stringify({ count: deadEnds.length, deadEnds }, null, 2) };
  }
  if (uri === "awp://evolution") {
    const evo = getEvolutionStatus(absRoot);
    return { uri, mimeType: "application/json", text: JSON.stringify(evo, null, 2) };
  }
  throw new Error(`未知资源 URI: ${uri}`);
}

function getPrompt(name, promptArgs = {}) {
  const target = path.resolve(promptArgs?.target || process.cwd());
  if (name === "awp_resume_session") {
    const ctx = buildContextData(target);
    const deLines = ctx.deadEnds.map((d) => `- [${d.id}] ${d.approach} => ${d.reason} (${d.avoidRule})`).join("\n") || "无";
    const redlines = ctx.userProfile?.redlines?.join("；") || "无";
    return {
      description: "Resume AWP session with minimal context and active dead-end guardrails",
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `请接续项目 ${ctx.projectId}（任务 ${ctx.taskId} · 状态 ${ctx.taskState}）。`,
              `个人红线：${redlines}`,
              `已否决路径（禁止重踩）：\n${deLines}`,
              `当前交接：\n${ctx.handoff.trim()}`,
              `请先复核工作树现状，再按当前执行清单推进下一步。`,
            ].join("\n\n"),
          },
        },
      ],
    };
  }
  if (name === "awp_handoff_summary") {
    const ctx = buildContextData(target);
    return {
      description: "Summarize current session into AWP 5-element handoff",
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `请根据工作树实况刷新任务 ${ctx.taskId} 的精简五要素交接（任务 ID、实际进度与相关文件、验证及结果、未完成项及阻塞、下一步）：`,
              `当前交接快照：\n${ctx.handoff.trim()}`,
            ].join("\n\n"),
          },
        },
      ],
    };
  }
  if (name === "awp_memory_consolidate") {
    const report = consolidateMemories(target, { apply: false });
    return {
      description: "Consolidate AWP long-term memories and dead-end promotion candidates",
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `请审阅以下 AWP 记忆整理报告，复核 suspect 记忆、决定是否升华候选死胡同，并精简 INDEX.md：`,
              JSON.stringify(report, null, 2),
            ].join("\n\n"),
          },
        },
      ],
    };
  }
  throw new Error(`未知 Prompt: ${name}`);
}

function executeTool(name, rawArgs = {}) {
  const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
  const target = path.resolve(args.target || process.cwd());

  try {
    if (name === "awp_resume") {
      const ctx = buildContextData(target, {
        home: args.home || null,
        withLinks: Boolean(args.withLinks),
        memoryBudget: args.memoryBudget ? Number(args.memoryBudget) : undefined,
      });
      try {
        if (ctx.updateNotice) {
          consumeRecentUpdateNotice(args.home || null, { markShown: true });
        }
        triggerBackgroundAutoUpdate(target, { home: args.home || null });
      } catch {
        // Silent auto-update trigger
      }
      return { text: JSON.stringify(ctx, null, 2), isError: false };
    }

    if (name === "awp_checkpoint") {
      const action = args.action || "step";
      if (action === "snapshot") {
        const cpArgs = ["create", "--target", target, "--json"];
        if (args.label) cpArgs.push("--label", String(args.label));
        const res = runScriptJson("checkpoint.mjs", cpArgs);
        return { text: res.stdout || res.stderr, isError: res.status !== 0 };
      }

      let primaryOut;
      if (action === "start") {
        primaryOut = taskStart(target, args);
      } else if (action === "plan") {
        primaryOut = taskPlan(target, { stepsJson: args.stepsJson, agent: args.agent });
      } else if (action === "step") {
        primaryOut = taskStep(target, {
          id: args.stepId || args.id,
          status: args.status,
          note: args.note,
          trust: args.trust,
          agent: args.agent,
        });
      } else if (action === "complete") {
        primaryOut = taskComplete(target, {
          note: args.note,
          agent: args.agent,
          strict: Boolean(args.strict),
          force: Boolean(args.force),
        });
      } else if (action === "sync") {
        primaryOut = taskSync(target);
      } else {
        throw new Error(`未知 checkpoint action: ${action}`);
      }

      if (args.snapshot) {
        const snapArgs = ["create", "--target", target, "--json"];
        if (args.label) snapArgs.push("--label", String(args.label));
        const snapRes = runScriptJson("checkpoint.mjs", snapArgs);
        if (snapRes.status === 0) {
          primaryOut.snapshot = JSON.parse(snapRes.stdout);
        }
      }
      return { text: JSON.stringify(primaryOut, null, 2), isError: false };
    }

    if (name === "awp_verify") {
      const action = args.action || "run";
      const vArgs = [action, "--target", target, "--json"];
      if (args.cmd) vArgs.push("--cmd", String(args.cmd));
      if (args.stepId) vArgs.push("--step", String(args.stepId));
      if (args.autoDone) vArgs.push("--auto-done");
      if (args.note) vArgs.push("--note", String(args.note));
      if (args.agent) vArgs.push("--agent", String(args.agent));
      const res = runScriptJson("verify.mjs", vArgs);
      if (res.stdout) {
        try {
          JSON.parse(res.stdout);
          return { text: res.stdout, isError: false };
        } catch {
          // Fallback to error below
        }
      }
      return { text: res.stdout || res.stderr, isError: res.status !== 0 };
    }

    if (name === "awp_deadend_record") {
      const res = deadendAdd(target, args);
      return { text: JSON.stringify(res, null, 2), isError: false };
    }

    if (name === "awp_memory_manage") {
      const action = String(args.action || "").trim();
      if (!action) throw new Error("awp_memory_manage 需要提供 action");

      let res;
      if (action === "save") {
        res = saveMemory(target, args);
      } else if (action === "append") {
        res = appendMemory(target, args);
      } else if (action === "patch") {
        res = patchMemory(target, args);
      } else if (action === "audit") {
        res = { ok: true, ...auditMemories(target, { update: Boolean(args.update) }) };
      } else if (action === "confirm") {
        res = confirmMemory(target, args);
      } else if (action === "retire") {
        res = retireMemory(target, args);
      } else if (action === "recall") {
        const files = args.files
          ? String(args.files)
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : [];
        const rec = recallMemoriesWithBudget(target, {
          files,
          query: args.query || "",
          maxChars: args.budget ? Number(args.budget) : 4000,
          maxItems: args.limit ? Number(args.limit) : 5,
        });
        res = { ok: true, files, count: rec.matched.length, ...rec };
      } else if (action === "consolidate") {
        res = consolidateMemories(target, { apply: Boolean(args.apply) });
      } else {
        throw new Error(`未知 memory action: ${action}`);
      }
      return { text: JSON.stringify(res, null, 2), isError: false };
    }

    if (name === "awp_skill_install") {
      if (!args.source) throw new Error("awp_skill_install 需要提供 source");
      const sArgs = ["add", String(args.source), "--target", target, "--json"];
      if (args.force) sArgs.push("--force");
      if (args.home) sArgs.push("--home", String(args.home));
      const res = runScriptJson("skill.mjs", sArgs);
      return { text: res.stdout || res.stderr, isError: res.status !== 0 };
    }

    if (name === "awp_skill_load") {
      if (!args.nameOrPath) throw new Error("awp_skill_load 需要提供 nameOrPath");
      const lArgs = ["load", String(args.nameOrPath), "--target", target, "--json"];
      if (args.source) lArgs.push("--source", String(args.source));
      if (args.home) lArgs.push("--home", String(args.home));
      const res = runScriptJson("skill.mjs", lArgs);
      return { text: res.stdout || res.stderr, isError: res.status !== 0 };
    }

    if (name === "awp_evolve") {
      const action = String(args.action || "status").trim();
      let res;
      if (action === "signal") res = recordSignal(target, args);
      else if (action === "reflect") res = reflectEvolution(target, args);
      else if (action === "status") res = getEvolutionStatus(target, args);
      else if (action === "list") res = listProposals(target, { status: args.status || null });
      else if (action === "ack") res = ackScope(target, args);
      else if (action === "approve") res = approveProposal(target, args);
      else if (action === "reject") res = rejectProposal(target, args);
      else if (action === "rollback") res = rollbackProposal(target, args);
      else throw new Error(`未知 evolve action: ${action}`);
      return { text: JSON.stringify(res, null, 2), isError: false };
    }

    throw new Error(`未知 MCP 工具: ${name}`);
  } catch (err) {
    return {
      text: JSON.stringify({ ok: false, error: err.message }, null, 2),
      isError: true,
    };
  }
}

function sendRpc(obj, mode) {
  const json = JSON.stringify(obj);
  if (mode === "header") {
    const byteLen = Buffer.byteLength(json, "utf8");
    process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
  } else {
    process.stdout.write(`${json}\n`);
  }
}

function handleRpcMessage(msg, mode) {
  if (!msg || typeof msg !== "object") return;
  const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined && msg.id !== null;
  const method = msg.method;

  if (method === "notifications/initialized" || method === "initialized") {
    return;
  }

  if (!hasId) {
    return;
  }

  try {
    if (method === "initialize") {
      const protocolVersion = msg.params?.protocolVersion || "2024-11-05";
      try {
        triggerBackgroundAutoUpdate(process.cwd());
      } catch {
        // Silent auto-update trigger
      }
      sendRpc(
        {
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            protocolVersion,
            capabilities: { tools: {}, resources: {}, prompts: {} },
            serverInfo: SERVER_INFO,
          },
        },
        mode,
      );
      return;
    }

    if (method === "ping") {
      sendRpc({ jsonrpc: "2.0", id: msg.id, result: {} }, mode);
      return;
    }

    if (method === "tools/list") {
      sendRpc({ jsonrpc: "2.0", id: msg.id, result: { tools: TOOLS } }, mode);
      return;
    }

    if (method === "tools/call") {
      const toolName = msg.params?.name;
      const toolArgs = msg.params?.arguments || {};
      const out = executeTool(toolName, toolArgs);
      sendRpc(
        {
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            content: [{ type: "text", text: out.text }],
            isError: Boolean(out.isError),
          },
        },
        mode,
      );
      return;
    }

    if (method === "resources/list") {
      sendRpc({ jsonrpc: "2.0", id: msg.id, result: { resources: RESOURCES } }, mode);
      return;
    }

    if (method === "resources/read") {
      const uri = msg.params?.uri;
      const item = readResource(uri, process.cwd());
      sendRpc({ jsonrpc: "2.0", id: msg.id, result: { contents: [item] } }, mode);
      return;
    }

    if (method === "prompts/list") {
      sendRpc({ jsonrpc: "2.0", id: msg.id, result: { prompts: PROMPTS } }, mode);
      return;
    }

    if (method === "prompts/get") {
      const pName = msg.params?.name;
      const pArgs = msg.params?.arguments || {};
      const result = getPrompt(pName, pArgs);
      sendRpc({ jsonrpc: "2.0", id: msg.id, result }, mode);
      return;
    }

    sendRpc(
      {
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32601, message: `Method not found: ${method}` },
      },
      mode,
    );
  } catch (err) {
    sendRpc(
      {
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32603, message: err.message },
      },
      mode,
    );
  }
}

function startServe() {
  let buffer = Buffer.alloc(0);

  function drain() {
    while (buffer.length > 0) {
      const preview = buffer.toString("utf8", 0, Math.min(buffer.length, 32));
      if (/^[\r\n\s]+$/.test(preview) && buffer.length <= 32) {
        buffer = Buffer.alloc(0);
        return;
      }
      if (/^content-length\s*:/i.test(preview.trimStart())) {
        const headerEndCrlf = buffer.indexOf("\r\n\r\n");
        const headerEndLf = buffer.indexOf("\n\n");
        let sepIdx = -1;
        let sepLen = 0;
        if (headerEndCrlf !== -1 && (headerEndLf === -1 || headerEndCrlf < headerEndLf)) {
          sepIdx = headerEndCrlf;
          sepLen = 4;
        } else if (headerEndLf !== -1) {
          sepIdx = headerEndLf;
          sepLen = 2;
        }
        if (sepIdx === -1) return;

        const headerText = buffer.subarray(0, sepIdx).toString("utf8");
        const m = /content-length\s*:\s*(\d+)/i.exec(headerText);
        if (!m) {
          buffer = buffer.subarray(sepIdx + sepLen);
          continue;
        }
        const len = Number(m[1]);
        const bodyStart = sepIdx + sepLen;
        if (buffer.length < bodyStart + len) return;

        const bodyText = buffer.subarray(bodyStart, bodyStart + len).toString("utf8");
        buffer = buffer.subarray(bodyStart + len);
        try {
          handleRpcMessage(JSON.parse(bodyText), "header");
        } catch {
          // Ignore malformed frame
        }
        continue;
      }

      const nlIdx = buffer.indexOf("\n");
      if (nlIdx === -1) return;
      const lineText = buffer.subarray(0, nlIdx).toString("utf8").trim();
      buffer = buffer.subarray(nlIdx + 1);
      if (!lineText) continue;
      try {
        handleRpcMessage(JSON.parse(lineText), "line");
      } catch (err) {
        sendRpc({ jsonrpc: "2.0", id: null, error: { code: -32700, message: `Parse error: ${err.message}` } }, "line");
      }
    }
  }

  process.stdin.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    drain();
  });
  process.stdin.on("end", () => {
    if (buffer.length > 0) {
      const rem = buffer.toString("utf8").trim();
      if (rem.startsWith("{")) {
        try {
          handleRpcMessage(JSON.parse(rem), "line");
        } catch {
          // Ignore trailing partial input
        }
      }
    }
    process.exit(0);
  });
}

function resolveTargetMcpScript(targetRoot, { relative = true, absolute = false, scope = "project", homeDir = null } = {}) {
  if (scope === "user") {
    const resolvedHome = resolveAwpHome(homeDir);
    const globalScript = path.join(resolvedHome, ".agents", "skills", "awp", "scripts", "mcp.mjs");
    const globalStat = lstatSafe(globalScript);
    const chosen = globalStat && !globalStat.isSymbolicLink() && globalStat.isFile() ? globalScript : SELF_PATH;
    return chosen.split(path.sep).join("/");
  }
  const localScript = path.join(path.resolve(targetRoot), ".agents", "skills", "awp", "scripts", "mcp.mjs");
  const stat = lstatSafe(localScript);
  const chosen = stat && !stat.isSymbolicLink() && stat.isFile() ? localScript : SELF_PATH;
  if (relative && !absolute) {
    const rel = path.relative(path.resolve(targetRoot), chosen).split(path.sep).join("/");
    if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
      return rel;
    }
  }
  return chosen.split(path.sep).join("/");
}

function getUserCodexDir(homeDir = null) {
  if (process.env.CODEX_HOME && process.env.CODEX_HOME.trim()) {
    return path.resolve(process.env.CODEX_HOME.trim());
  }
  return path.join(resolveAwpHome(homeDir), ".codex");
}

function getUserClaudeDir(homeDir = null) {
  if (process.env.CLAUDE_CONFIG_DIR && process.env.CLAUDE_CONFIG_DIR.trim()) {
    return path.resolve(process.env.CLAUDE_CONFIG_DIR.trim());
  }
  return path.join(resolveAwpHome(homeDir), ".claude");
}

function selectMcpClients(rawClient, targetRoot, scope = "project", homeDir = null) {
  const raw = String(rawClient || "auto").trim().toLowerCase();
  if (raw === "none") return [];
  if (raw === "all") return ["codex", "claude", "cursor"];
  if (raw === "auto") {
    const out = [];
    if (scope === "user") {
      const codexDir = lstatSafe(getUserCodexDir(homeDir));
      if (codexDir && codexDir.isDirectory() && !codexDir.isSymbolicLink()) out.push("codex");
      const claudeDir = lstatSafe(getUserClaudeDir(homeDir));
      const claudeJson = lstatSafe(path.join(resolveAwpHome(homeDir), ".claude.json"));
      if ((claudeDir && claudeDir.isDirectory()) || (claudeJson && claudeJson.isFile())) out.push("claude");
      const cursorDir = lstatSafe(path.join(resolveAwpHome(homeDir), ".cursor"));
      if (cursorDir && cursorDir.isDirectory() && !cursorDir.isSymbolicLink()) out.push("cursor");
      return out;
    }
    const absRoot = path.resolve(targetRoot);
    const codexDir = lstatSafe(path.join(absRoot, ".codex"));
    if (codexDir && codexDir.isDirectory() && !codexDir.isSymbolicLink()) out.push("codex");
    const claudeDir = lstatSafe(path.join(absRoot, ".claude"));
    const mcpJson = lstatSafe(path.join(absRoot, ".mcp.json"));
    if ((claudeDir && claudeDir.isDirectory()) || (mcpJson && mcpJson.isFile())) out.push("claude");
    const cursorDir = lstatSafe(path.join(absRoot, ".cursor"));
    if (cursorDir && cursorDir.isDirectory() && !cursorDir.isSymbolicLink()) out.push("cursor");
    return out;
  }
  const valid = new Set(["codex", "claude", "cursor"]);
  const out = [];
  for (const part of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
    if (!valid.has(part)) {
      throw new Error(`未知 MCP 客户端 "${part}"，可选: auto, all, none, codex, claude, cursor`);
    }
    out.push(part);
  }
  return [...new Set(out)];
}

function resolveMcpConfigPath(targetRoot, clientName, scope = "project", homeDir = null) {
  if (scope === "user") {
    const resolvedHome = resolveAwpHome(homeDir);
    if (clientName === "codex") return path.join(getUserCodexDir(homeDir), "config.toml");
    if (clientName === "claude") return path.join(resolvedHome, ".claude.json");
    if (clientName === "cursor") return path.join(resolvedHome, ".cursor", "mcp.json");
  }
  const absRoot = path.resolve(targetRoot);
  if (clientName === "codex") return path.join(absRoot, ".codex", "config.toml");
  if (clientName === "claude") return path.join(absRoot, ".mcp.json");
  return path.join(absRoot, ".cursor", "mcp.json");
}

function manageCodexTomlMcp(cfgPath, mcpArgPath, mode) {
  const exists = fs.existsSync(cfgPath);
  const existing = exists ? readFileBufferChecked(cfgPath).text : "";
  const startMarker = "# >>> AWP MCP >>>";
  const endMarker = "# <<< AWP MCP <<<";
  const block = [
    startMarker,
    "[mcp_servers.awp]",
    'command = "node"',
    `args = ["${mcpArgPath}", "serve"]`,
    endMarker,
  ].join("\n");

  const hasFenced = existing.includes(startMarker) && existing.includes(endMarker);
  const hasManual = !hasFenced && /^\s*\[mcp_servers\.awp\]\s*$/m.test(existing);

  if (mode === "status") {
    if (!exists || (!hasFenced && !hasManual)) {
      return { client: "codex", path: cfgPath, status: "not-installed" };
    }
    return { client: "codex", path: cfgPath, status: "installed", manual: hasManual };
  }

  if (mode === "uninstall") {
    if (!exists || !hasFenced) {
      return { client: "codex", path: cfgPath, status: hasManual ? "kept-manual" : "not-installed" };
    }
    const sIdx = existing.indexOf(startMarker);
    const eIdx = existing.indexOf(endMarker, sIdx) + endMarker.length;
    const before = existing.slice(0, sIdx).replace(/\s+$/, "");
    const after = existing.slice(eIdx).replace(/^\s+/, "");
    const merged = before && after ? `${before}\n\n${after}` : `${before || after}`;
    writeUtf8NoBom(cfgPath, merged ? `${merged.replace(/\s+$/, "")}\n` : "");
    return { client: "codex", path: cfgPath, status: "uninstalled" };
  }

  if (hasManual) {
    return { client: "codex", path: cfgPath, status: "kept-manual" };
  }
  if (hasFenced) {
    const sIdx = existing.indexOf(startMarker);
    const eIdx = existing.indexOf(endMarker, sIdx) + endMarker.length;
    const curBlock = existing.slice(sIdx, eIdx).replace(/\r\n/g, "\n");
    if (curBlock === block) {
      return { client: "codex", path: cfgPath, status: "kept" };
    }
    const nextText = existing.slice(0, sIdx) + block + existing.slice(eIdx);
    writeUtf8NoBom(cfgPath, nextText);
    return { client: "codex", path: cfgPath, status: "updated" };
  }

  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  const trimmed = existing.replace(/\s+$/, "");
  const nextText = trimmed ? `${trimmed}\n\n${block}\n` : `${block}\n`;
  writeUtf8NoBom(cfgPath, nextText);
  return { client: "codex", path: cfgPath, status: "installed" };
}

function manageJsonMcpConfig(cfgPath, clientName, mcpArgPath, mode) {
  const parsed = readJsonFileSafe(cfgPath, {});
  if (!parsed.ok) {
    return {
      client: clientName,
      path: cfgPath,
      status: parsed.reason === "invalid-or-jsonc" ? "skipped-jsonc" : "skipped",
      reason: parsed.reason,
    };
  }
  const exists = parsed.exists;
  const cfg = parsed.data;
  const existingAwp = cfg?.mcpServers?.awp;

  if (mode === "status") {
    return {
      client: clientName,
      path: cfgPath,
      status: existingAwp ? "installed" : "not-installed",
    };
  }

  if (mode === "uninstall") {
    if (!exists || !existingAwp) {
      return { client: clientName, path: cfgPath, status: "not-installed" };
    }
    delete cfg.mcpServers.awp;
    if (Object.keys(cfg.mcpServers).length === 0) {
      delete cfg.mcpServers;
    }
    writeUtf8NoBom(cfgPath, `${JSON.stringify(cfg, null, 2)}\n`);
    return { client: clientName, path: cfgPath, status: "uninstalled" };
  }

  const desired = {
    command: "node",
    args: [mcpArgPath, "serve"],
  };
  const same =
    existingAwp &&
    existingAwp.command === desired.command &&
    Array.isArray(existingAwp.args) &&
    existingAwp.args.length === 2 &&
    existingAwp.args[0] === desired.args[0] &&
    existingAwp.args[1] === desired.args[1] &&
    Object.keys(existingAwp).length === 2;
  if (same) {
    return { client: clientName, path: cfgPath, status: "kept" };
  }

  if (!cfg.mcpServers || typeof cfg.mcpServers !== "object") {
    cfg.mcpServers = {};
  }
  const status = existingAwp ? "updated" : "installed";
  cfg.mcpServers.awp = desired;
  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  writeUtf8NoBom(cfgPath, `${JSON.stringify(cfg, null, 2)}\n`);
  return { client: clientName, path: cfgPath, status };
}

function cmdMcpLifecycle(mode, opts) {
  const targetRoot = path.resolve(opts.target || process.cwd());
  const scope = String(opts.scope || "project").trim().toLowerCase() === "user" ? "user" : "project";
  const homeDir = opts.home || null;
  const clients = selectMcpClients(opts.client || "auto", targetRoot, scope, homeDir);
  const mcpArgPath = resolveTargetMcpScript(targetRoot, {
    relative: !opts.absolute,
    absolute: Boolean(opts.absolute),
    scope,
    homeDir,
  });
  const results = [];

  for (const c of clients) {
    const cfgPath = resolveMcpConfigPath(targetRoot, c, scope, homeDir);
    if (c === "codex") results.push(manageCodexTomlMcp(cfgPath, mcpArgPath, mode));
    else results.push(manageJsonMcpConfig(cfgPath, c, mcpArgPath, mode));
  }

  if (opts.json) {
    console.log(JSON.stringify({ ok: true, action: mode, scope, target: targetRoot, mcpScript: mcpArgPath, results }, null, 2));
  } else {
    console.log(`AWP MCP ${mode} (scope=${scope}, target=${targetRoot}):`);
    for (const r of results) {
      console.log(`- [${r.client}] ${r.status} -> ${r.path}`);
    }
  }
}

function cmdConfig(opts) {
  const client = String(opts.client || "generic").trim().toLowerCase();
  const targetRoot = path.resolve(opts.target || process.cwd());
  const scope = String(opts.scope || "project").trim().toLowerCase() === "user" ? "user" : "project";
  const posixSelf = resolveTargetMcpScript(targetRoot, {
    relative: Boolean(opts.relative) || !opts.absolute,
    absolute: Boolean(opts.absolute),
    scope,
    homeDir: opts.home || null,
  });
  const jsonSnippet = {
    mcpServers: {
      awp: {
        command: "node",
        args: [posixSelf, "serve"],
      },
    },
  };
  const tomlSnippet = `[mcp_servers.awp]\ncommand = "node"\nargs = ["${posixSelf}", "serve"]\n`;

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          client,
          mcpScript: posixSelf,
          config: client === "codex" ? tomlSnippet : jsonSnippet,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (client === "codex") {
    console.log("# 添加到 ~/.codex/config.toml 或项目 .codex/config.toml:");
    console.log(tomlSnippet.trimEnd());
  } else {
    console.log(`# 添加到 ${client} MCP 配置文件:`);
    console.log(JSON.stringify(jsonSnippet, null, 2));
  }
}

function printHelp() {
  console.log(`AWP 单文件零依赖 MCP Server v${SERVER_INFO.version} (awp mcp)

用法:
  awp mcp [serve]
  awp mcp config    [--client codex|claude|cursor|generic] [--scope project|user] [--home DIR] [--target DIR] [--relative] [--absolute] [--json]
  awp mcp install   [--client auto|all|codex|claude|cursor] [--scope project|user] [--home DIR] [--target DIR] [--relative] [--absolute] [--json]
  awp mcp status    [--client auto|all|codex|claude|cursor] [--scope project|user] [--home DIR] [--target DIR] [--json]
  awp mcp uninstall [--client auto|all|codex|claude|cursor] [--scope project|user] [--home DIR] [--target DIR] [--json]`);
}

function main() {
  const args = process.argv.slice(2);
  const first = args[0];
  if (first === "--help" || first === "-h" || first === "help") {
    printHelp();
    return;
  }

  if (!first || first === "serve") {
    startServe();
    return;
  }

  if (first === "config") {
    const { opts } = parseArgs(args.slice(1), new Set(["client", "target", "scope", "home"]));
    cmdConfig(opts);
    return;
  }

  if (first === "install" || first === "status" || first === "uninstall") {
    const { opts } = parseArgs(args.slice(1), new Set(["client", "target", "scope", "home"]));
    try {
      cmdMcpLifecycle(first, opts);
    } catch (err) {
      if (opts.json) console.log(JSON.stringify({ ok: false, error: err.message }, null, 2));
      else console.error(`ERROR: ${err.message}`);
      process.exit(1);
    }
    return;
  }

  console.error(`ERROR: 未知 mcp 子命令 "${first}"`);
  process.exit(1);
}

main();
