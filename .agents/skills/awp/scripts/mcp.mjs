#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { lstatSafe, parseArgs, readFileBufferChecked, writeUtf8NoBom } from "./_shared.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SELF_PATH = fileURLToPath(import.meta.url);
const SERVER_INFO = { name: "awp-mcp", version: "1.0.0" };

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
    description: "Read minimal AWP cold-start context (TASK, HANDOFF, INDEX.md, dead-ends, stale/escalation alerts, git status) without expanding all memory bodies.",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "Target project root directory (defaults to cwd)." },
        home: { type: "string", description: "Optional AWP_HOME override." },
        withLinks: { type: "boolean", description: "Include read-only summaries from linked repositories." },
      },
    },
  },
  {
    name: "awp_checkpoint",
    description: "Update AWP structured task state/journal (start, plan, step, complete) and optionally create a shadow Git snapshot.",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "Target project root directory." },
        action: {
          type: "string",
          enum: ["start", "plan", "step", "complete", "snapshot"],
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
        label: { type: "string", description: "Label for shadow Git snapshot." },
        snapshot: { type: "boolean", description: "Also create a shadow Git snapshot after updating state." },
        agent: { type: "string", description: "Agent identifier." },
      },
    },
  },
  {
    name: "awp_verify",
    description: "Execute a verification command to issue code-tree attested evidence, check file whitelist, or lock/resolve escalation.",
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
    description: "Record a rejected approach and objective failure reason into .awp/dead-ends.jsonl so future agents do not repeat the mistake.",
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
        agent: { type: "string" },
      },
    },
  },
  {
    name: "awp_memory_manage",
    description: "Save, audit, confirm, retire, or recall code-anchored long-term memories.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        target: { type: "string" },
        action: { type: "string", enum: ["save", "audit", "confirm", "retire", "recall"] },
        topic: { type: "string" },
        title: { type: "string" },
        content: { type: "string" },
        when: { type: "string" },
        anchors: { type: "string", description: "Comma-separated code anchors (e.g. src/a.mjs#fn)." },
        triggers: { type: "string", description: "Comma-separated path globs or keywords." },
        files: { type: "string", description: "Comma-separated file paths for recall." },
        query: { type: "string" },
        reason: { type: "string" },
        replacedBy: { type: "string" },
        update: { type: "boolean" },
      },
    },
  },
  {
    name: "awp_skill_install",
    description: "Install a skill (name, local dir, or .zip archive) into the current project's .agents/skills/<name>/ by default.",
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
    description: "Load a skill's SKILL.md body and bundled resource paths following AWP priority (project > local sources > global).",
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
];

function executeTool(name, rawArgs = {}) {
  const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
  const target = path.resolve(args.target || process.cwd());

  if (name === "awp_resume") {
    const cliArgs = ["--target", target, "--json"];
    if (args.home) cliArgs.push("--home", String(args.home));
    if (args.withLinks) cliArgs.push("--with-links");
    const res = runScriptJson("context.mjs", cliArgs);
    return { text: res.stdout || res.stderr, isError: res.status !== 0 };
  }

  if (name === "awp_checkpoint") {
    const action = args.action || "step";
    let primaryOut = null;
    if (action === "snapshot") {
      const cpArgs = ["create", "--target", target, "--json"];
      if (args.label) cpArgs.push("--label", String(args.label));
      const res = runScriptJson("checkpoint.mjs", cpArgs);
      return { text: res.stdout || res.stderr, isError: res.status !== 0 };
    }

    const stArgs = ["task", action, "--target", target, "--json"];
    if (action === "start") {
      if (args.id) stArgs.push("--id", String(args.id));
      if (args.goal) stArgs.push("--goal", String(args.goal));
      if (args.steps) stArgs.push("--steps", String(args.steps));
      if (args.acceptance) stArgs.push("--acceptance", String(args.acceptance));
      if (args.tier) stArgs.push("--tier", String(args.tier));
    } else if (action === "plan") {
      if (args.stepsJson) stArgs.push("--steps-json", String(args.stepsJson));
    } else if (action === "step") {
      if (args.stepId || args.id) stArgs.push("--id", String(args.stepId || args.id));
      if (args.status) stArgs.push("--status", String(args.status));
      if (args.note) stArgs.push("--note", String(args.note));
      if (args.trust) stArgs.push("--trust", String(args.trust));
    } else if (action === "complete") {
      if (args.note) stArgs.push("--note", String(args.note));
    }
    if (args.agent) stArgs.push("--agent", String(args.agent));

    const res = runScriptJson("state.mjs", stArgs);
    if (res.status !== 0) {
      return { text: res.stdout || res.stderr, isError: true };
    }
    primaryOut = JSON.parse(res.stdout);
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
    // Structured JSON from verify.mjs (including exit=1 failure or exit=2 escalation) is returned directly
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
    const dArgs = ["deadend", "add", "--target", target, "--json"];
    if (args.approach) dArgs.push("--approach", String(args.approach));
    if (args.reason) dArgs.push("--reason", String(args.reason));
    if (args.evidence) dArgs.push("--evidence", String(args.evidence));
    if (args.files) dArgs.push("--files", String(args.files));
    if (args.avoid) dArgs.push("--avoid", String(args.avoid));
    if (args.agent) dArgs.push("--agent", String(args.agent));
    const res = runScriptJson("state.mjs", dArgs);
    return { text: res.stdout || res.stderr, isError: res.status !== 0 };
  }

  if (name === "awp_memory_manage") {
    const action = String(args.action || "").trim();
    if (!action) throw new Error("awp_memory_manage 需要提供 action");
    const mArgs = [action, "--target", target, "--json"];
    if (args.topic) mArgs.push("--topic", String(args.topic));
    if (args.title) mArgs.push("--title", String(args.title));
    if (args.content) mArgs.push("--content", String(args.content));
    if (args.when) mArgs.push("--when", String(args.when));
    if (args.anchors) mArgs.push("--anchors", String(args.anchors));
    if (args.triggers) mArgs.push("--triggers", String(args.triggers));
    if (args.files) mArgs.push("--files", String(args.files));
    if (args.query) mArgs.push("--query", String(args.query));
    if (args.reason) mArgs.push("--reason", String(args.reason));
    if (args.replacedBy) mArgs.push("--replaced-by", String(args.replacedBy));
    if (args.update) mArgs.push("--update");
    const res = runScriptJson("memory.mjs", mArgs);
    return { text: res.stdout || res.stderr, isError: res.status !== 0 };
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

  throw new Error(`未知 MCP 工具: ${name}`);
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
      sendRpc(
        {
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            protocolVersion,
            capabilities: { tools: {} },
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
      // Trim leading whitespace/newlines for line-delimited mode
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

function resolveTargetMcpScript(targetRoot, { relative = false } = {}) {
  const localScript = path.join(path.resolve(targetRoot), ".agents", "skills", "awp", "scripts", "mcp.mjs");
  const stat = lstatSafe(localScript);
  const chosen = stat && !stat.isSymbolicLink() && stat.isFile() ? localScript : SELF_PATH;
  if (relative) {
    const rel = path.relative(path.resolve(targetRoot), chosen).split(path.sep).join("/");
    if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
      return rel;
    }
  }
  return chosen.split(path.sep).join("/");
}

function selectMcpClients(rawClient, targetRoot) {
  const raw = String(rawClient || "auto").trim().toLowerCase();
  if (raw === "none") return [];
  if (raw === "all") return ["codex", "claude", "cursor"];
  if (raw === "auto") {
    const out = ["codex", "claude"];
    const cursorDir = lstatSafe(path.join(path.resolve(targetRoot), ".cursor"));
    if (cursorDir && cursorDir.isDirectory() && !cursorDir.isSymbolicLink()) {
      out.push("cursor");
    }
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

function manageCodexTomlMcp(targetRoot, mcpArgPath, mode) {
  const cfgPath = path.join(path.resolve(targetRoot), ".codex", "config.toml");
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

  // install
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

function manageJsonMcpConfig(targetRoot, clientName, relFile, mcpArgPath, mode) {
  const cfgPath = path.join(path.resolve(targetRoot), ...relFile.split("/"));
  const exists = fs.existsSync(cfgPath);
  const cfg = exists ? JSON.parse(readFileBufferChecked(cfgPath).text) : {};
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

  // install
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
  const clients = selectMcpClients(opts.client || "auto", targetRoot);
  const mcpArgPath = resolveTargetMcpScript(targetRoot, { relative: Boolean(opts.relative) });
  const results = [];

  for (const c of clients) {
    if (c === "codex") results.push(manageCodexTomlMcp(targetRoot, mcpArgPath, mode));
    else if (c === "claude") results.push(manageJsonMcpConfig(targetRoot, "claude", ".mcp.json", mcpArgPath, mode));
    else if (c === "cursor") results.push(manageJsonMcpConfig(targetRoot, "cursor", ".cursor/mcp.json", mcpArgPath, mode));
  }

  if (opts.json) {
    console.log(JSON.stringify({ ok: true, action: mode, target: targetRoot, mcpScript: mcpArgPath, results }, null, 2));
  } else {
    console.log(`AWP MCP ${mode} (${targetRoot}):`);
    for (const r of results) {
      console.log(`- [${r.client}] ${r.status} -> ${r.path}`);
    }
  }
}

function cmdConfig(opts) {
  const client = String(opts.client || "generic").trim().toLowerCase();
  const targetRoot = path.resolve(opts.target || process.cwd());
  const posixSelf = resolveTargetMcpScript(targetRoot, { relative: Boolean(opts.relative) });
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
  console.log(`AWP 单文件零依赖 MCP Server (awp mcp)

用法:
  awp mcp [serve]
  awp mcp config    [--client codex|claude|cursor|generic] [--target DIR] [--relative] [--json]
  awp mcp install   [--client auto|all|codex|claude|cursor] [--target DIR] [--relative] [--json]
  awp mcp status    [--client auto|all|codex|claude|cursor] [--target DIR] [--json]
  awp mcp uninstall [--client auto|all|codex|claude|cursor] [--target DIR] [--json]`);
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
    const { opts } = parseArgs(args.slice(1), new Set(["client", "target"]));
    cmdConfig(opts);
    return;
  }

  if (first === "install" || first === "status" || first === "uninstall") {
    const { opts } = parseArgs(args.slice(1), new Set(["client", "target"]));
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
