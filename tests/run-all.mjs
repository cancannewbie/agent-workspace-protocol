#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

if (!process.env.AWP_AUTO_UPDATE) {
  process.env.AWP_AUTO_UPDATE = "0";
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const SCRIPTS_DIR = path.join(REPO_ROOT, ".agents", "skills", "awp", "scripts");
const INIT_JS = path.join(SCRIPTS_DIR, "init.mjs");
const CHECK_JS = path.join(SCRIPTS_DIR, "check.mjs");
const ARCHIVE_JS = path.join(SCRIPTS_DIR, "archive.mjs");
const INSTALL_JS = path.join(SCRIPTS_DIR, "install.mjs");
const SKILL_JS = path.join(SCRIPTS_DIR, "skill.mjs");
const CLI_JS = path.join(SCRIPTS_DIR, "cli.mjs");

function runNode(scriptPath, args = [], opts = {}) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    encoding: "utf8",
    cwd: opts.cwd || REPO_ROOT,
    env: opts.env || process.env,
  });
}

function spawnNodeAsync(scriptPath, args = [], opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd: opts.cwd || REPO_ROOT,
      env: opts.env || process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += d;
    });
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ status: code, stdout, stderr }));
  });
}

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex").toUpperCase();
}

function snapshotFiles(dirPath) {
  const out = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const st = fs.statSync(full);
        out.push({
          rel: path.relative(dirPath, full),
          size: st.size,
          mtimeMs: st.mtimeMs,
          hash: sha256File(full),
        });
      }
    }
  }
  walk(dirPath);
  out.sort((a, b) => a.rel.localeCompare(b.rel));
  return out;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function walkAllFiles(dirPath) {
  const out = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) out.push(...walkAllFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildTestZip(outZipPath, entries) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data || "", "utf8");
    const useDeflate = entry.deflate !== false;
    const compBuf = useDeflate ? zlib.deflateRawSync(rawBuf) : rawBuf;
    const method = useDeflate ? 8 : 0;
    const sum = crc32(rawBuf);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(sum, 14);
    lh.writeUInt32LE(compBuf.length, 18);
    lh.writeUInt32LE(rawBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localChunks.push(lh, nameBuf, compBuf);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(sum, 16);
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    centralChunks.push(cd, nameBuf);

    offset += lh.length + nameBuf.length + compBuf.length;
  }

  const cdSize = centralChunks.reduce((acc, b) => acc + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.mkdirSync(path.dirname(outZipPath), { recursive: true });
  fs.writeFileSync(outZipPath, Buffer.concat([...localChunks, ...centralChunks, eocd]));
}

async function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "awp-suite-"));
  const tests = [];

  function test(name, fn) {
    tests.push({ name, fn });
  }

  // T01 全新初始化
  test("T01 全新初始化", () => {
    const dir = path.join(tmpRoot, "t01");
    fs.mkdirSync(dir);
    const initRes = runNode(INIT_JS, ["--target", dir, "--copy-skill", "--json"]);
    assert.equal(initRes.status, 0, initRes.stderr);
    const chk = JSON.parse(runNode(CHECK_JS, ["--target", dir, "--json"]).stdout);
    assert.equal(chk.ok, true, JSON.stringify(chk.errors));
    assert.equal(chk.errors.length, 0);
    assert.equal(chk.warnings.length, 0);
    assert.ok(chk.info.checkedLinks > 0);
  });

  // T02 存量无损与重复零写入
  test("T02 存量无损与重复零写入", async () => {
    const dir = path.join(tmpRoot, "t02");
    fs.mkdirSync(dir);
    const agentsPath = path.join(dir, "AGENTS.md");
    const claudePath = path.join(dir, "CLAUDE.md");
    fs.writeFileSync(agentsPath, "# Existing Guide\n- keep intact\n", "utf8");
    fs.writeFileSync(claudePath, "# Existing Claude\n- keep intact\n", "utf8");
    fs.writeFileSync(path.join(dir, "app.js"), "console.log(1);\n", "utf8");
    const origHash = sha256File(agentsPath);
    const origMtime = fs.statSync(agentsPath).mtimeMs;
    const origClaudeHash = sha256File(claudePath);
    const origClaudeMtime = fs.statSync(claudePath).mtimeMs;

    const r1 = JSON.parse(runNode(INIT_JS, ["--target", dir, "--copy-skill", "--json"]).stdout);
    assert.equal(r1.agentsEntryGap, true);
    assert.equal(r1.claudeEntryGap, true);
    assert.equal(sha256File(agentsPath), origHash);
    assert.equal(fs.statSync(agentsPath).mtimeMs, origMtime);
    assert.equal(sha256File(claudePath), origClaudeHash);
    assert.equal(fs.statSync(claudePath).mtimeMs, origClaudeMtime);

    const snap1 = snapshotFiles(dir);
    await sleep(1100);
    const r2 = JSON.parse(runNode(INIT_JS, ["--target", dir, "--copy-skill", "--json"]).stdout);
    assert.equal(r2.created.length, 0);
    const snap2 = snapshotFiles(dir);
    assert.deepEqual(snap2, snap1);

    // 显式 --merge-agents：幂等追加入口到 AGENTS.md 与 CLAUDE.md
    const r3 = JSON.parse(runNode(INIT_JS, ["--target", dir, "--merge-agents", "--json"]).stdout);
    assert.equal(r3.agentsMerged, true);
    assert.equal(r3.agentsEntryGap, false);
    assert.equal(r3.claudeMerged, true);
    assert.equal(r3.claudeEntryGap, false);
    const mergedAgents = fs.readFileSync(agentsPath, "utf8");
    const mergedClaude = fs.readFileSync(claudePath, "utf8");
    assert.ok(mergedAgents.includes("# Existing Guide") && mergedAgents.includes(".awp/workspace.json"));
    assert.ok(mergedClaude.includes("# Existing Claude") && mergedClaude.includes("AGENTS.md"));

    const snap3 = snapshotFiles(dir);
    await sleep(1100);
    const r4 = JSON.parse(runNode(INIT_JS, ["--target", dir, "--merge-agents", "--json"]).stdout);
    assert.equal(r4.created.length, 0);
    assert.equal(r4.agentsMerged, false);
    assert.equal(r4.claudeMerged, false);
    assert.deepEqual(snapshotFiles(dir), snap3);

    const chkMerged = JSON.parse(runNode(CHECK_JS, ["--target", dir, "--json"]).stdout);
    assert.equal(chkMerged.ok, true, JSON.stringify(chkMerged.errors));
    assert.equal(chkMerged.errors.length, 0);
    assert.equal(chkMerged.warnings.length, 0, JSON.stringify(chkMerged.warnings));
  });

  // T03 未知版本与无效 JSON 只读拒绝
  test("T03 未知版本与无效 JSON 只读拒绝", async () => {
    const dir = path.join(tmpRoot, "t03");
    fs.cpSync(path.join(tmpRoot, "t01"), dir, { recursive: true });
    const wsPath = path.join(dir, ".awp", "workspace.json");

    fs.writeFileSync(wsPath, JSON.stringify({ protocol: "awp", protocolVersion: "0.2.0", projectId: "t03" }), "utf8");
    const mtime1 = fs.statSync(wsPath).mtimeMs;
    await sleep(1100);
    const rVer = runNode(INIT_JS, ["--target", dir, "--json"]);
    assert.equal(rVer.status, 2);
    assert.equal(fs.statSync(wsPath).mtimeMs, mtime1);

    fs.writeFileSync(wsPath, "{invalid-json", "utf8");
    const mtime2 = fs.statSync(wsPath).mtimeMs;
    await sleep(1100);
    const rJson = runNode(INIT_JS, ["--target", dir, "--json"]);
    assert.equal(rJson.status, 2);
    assert.equal(fs.statSync(wsPath).mtimeMs, mtime2);
  });

  // T04 路径冲突保留占位并补齐同级缺项
  test("T04 路径冲突保护", () => {
    const dir = path.join(tmpRoot, "t04");
    fs.mkdirSync(path.join(dir, ".awp"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".awp", "workspace.json"), JSON.stringify({ protocol: "awp", protocolVersion: "0.1.0", projectId: "t04" }), "utf8");
    const memPath = path.join(dir, ".awp", "memory");
    fs.writeFileSync(memPath, "occupied-file\n", "utf8");

    const r = runNode(INIT_JS, ["--target", dir, "--json"]);
    assert.equal(r.status, 0);
    const parsed = JSON.parse(r.stdout);
    assert.ok(parsed.conflicts.length >= 1);
    assert.equal(fs.readFileSync(memPath, "utf8"), "occupied-file\n");
    assert.ok(fs.existsSync(path.join(dir, ".awp", "TASK.md")));
  });

  // T05 任务与交接 ID 冲突校验
  test("T05 任务与交接 ID 冲突拒绝", () => {
    const dir = path.join(tmpRoot, "t05");
    fs.cpSync(path.join(tmpRoot, "t01"), dir, { recursive: true });
    fs.writeFileSync(path.join(dir, ".awp", "TASK.md"), "# 当前任务\n\n- ID：T-001\n- 状态：进行中\n", "utf8");
    fs.writeFileSync(path.join(dir, ".awp", "HANDOFF.md"), "# 任务交接\n\n- 任务 ID：T-002\n", "utf8");

    const chkRes = runNode(CHECK_JS, ["--target", dir, "--json"]);
    assert.equal(chkRes.status, 1);
    const chk = JSON.parse(chkRes.stdout);
    assert.ok(chk.errors.some((e) => e.includes("不一致")));

    const archRes = runNode(ARCHIVE_JS, ["--target", dir]);
    assert.equal(archRes.status, 1);
  });

  // T06 并发 3 进程原子排他初始化竞争
  test("T06 并发 3 进程排他初始化", async () => {
    const dir = path.join(tmpRoot, "t06-concurrent");
    fs.mkdirSync(dir);
    const results = await Promise.all([
      spawnNodeAsync(INIT_JS, ["--target", dir, "--copy-skill", "--json"]),
      spawnNodeAsync(INIT_JS, ["--target", dir, "--copy-skill", "--json"]),
      spawnNodeAsync(INIT_JS, ["--target", dir, "--copy-skill", "--json"]),
    ]);
    for (const res of results) {
      assert.equal(res.status, 0, `concurrent init failed: stdout=${res.stdout} stderr=${res.stderr}`);
    }
    const leftovers = walkAllFiles(dir).filter((f) => path.basename(f).endsWith(".tmp"));
    assert.equal(leftovers.length, 0, `leftover tmp files: ${leftovers.join(", ")}`);

    const chkRes = runNode(CHECK_JS, ["--target", dir, "--json"]);
    assert.equal(chkRes.status, 0, chkRes.stdout);
    const chk = JSON.parse(chkRes.stdout);
    assert.equal(chk.errors.length, 0);
    assert.equal(chk.warnings.length, 0);
  });

  // T07 跨平台磁盘大小写严格校验
  test("T07 跨平台磁盘大小写严格校验", () => {
    const dir = path.join(tmpRoot, "t07-case");
    fs.cpSync(path.join(tmpRoot, "t01"), dir, { recursive: true });

    const taskOrig = path.join(dir, ".awp", "TASK.md");
    const taskTmp = path.join(dir, ".awp", "TASK.md.tmp");
    fs.renameSync(taskOrig, taskTmp);
    fs.renameSync(taskTmp, path.join(dir, ".awp", "task.md"));

    const agentsOrig = path.join(dir, "AGENTS.md");
    const agentsTmp = path.join(dir, "AGENTS.md.tmp");
    fs.renameSync(agentsOrig, agentsTmp);
    fs.renameSync(agentsTmp, path.join(dir, "agents.md"));

    const chkRes = runNode(CHECK_JS, ["--target", dir, "--json"]);
    assert.equal(chkRes.status, 1);
    const chk = JSON.parse(chkRes.stdout);
    assert.ok(chk.errors.some((e) => e.includes("TASK.md")));
    assert.ok(chk.errors.some((e) => e.includes("AGENTS.md")));
  });

  // T08 归档重算链接与 CRLF 兼容
  test("T08 归档重算链接与 CRLF 兼容", () => {
    const dir = path.join(tmpRoot, "t08-archive");
    fs.cpSync(path.join(tmpRoot, "t01"), dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "app.mjs"), "console.log('ok');\n", "utf8");
    fs.writeFileSync(
      path.join(dir, ".awp", "TASK.md"),
      "# 当前任务\r\n\r\n- ID：ARC-001\r\n- 状态：已完成\r\n- 目标与范围：[app](../app.mjs)\r\n- 验收条件及验证方式：通过\r\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(dir, ".awp", "HANDOFF.md"),
      "# 任务交接\r\n\r\n- 任务 ID：ARC-001\r\n- 实际进度：见 [TASK.md](TASK.md) 与 [app.mjs](../app.mjs)\r\n- 验证及结果：通过\r\n- 未完成项：无\r\n- 下一步：归档\r\n",
      "utf8",
    );

    const arch = JSON.parse(runNode(ARCHIVE_JS, ["--target", dir, "--reset", "--json"]).stdout);
    assert.equal(arch.archiveDir, ".awp/archive/ARC-001");
    assert.equal(arch.reset, true);

    const chk = JSON.parse(runNode(CHECK_JS, ["--target", dir, "--json"]).stdout);
    assert.equal(chk.ok, true, JSON.stringify(chk.errors));
    assert.equal(chk.errors.length, 0);
    assert.equal(chk.info.taskId, "无");
  });

  // T09 跨机器迁移与便携包（零本机硬编码）
  test("T09 跨机器迁移与离线便携包", () => {
    const emptyHome = path.join(tmpRoot, "home-empty");
    fs.mkdirSync(emptyHome);
    const ins = JSON.parse(runNode(INSTALL_JS, ["--home", emptyHome, "--json"]).stdout);
    assert.equal(ins.results.length, 1);
    assert.equal(ins.results[0].status, "installed");
    const doc = JSON.parse(runNode(CLI_JS, ["doctor", "--home", emptyHome, "--json"]).stdout);
    assert.equal(doc.clients.find((c) => c.client === "agents").status, "in-sync");
    const unins = JSON.parse(runNode(INSTALL_JS, ["--home", emptyHome, "--uninstall", "--json"]).stdout);
    assert.equal(unins.results[0].status, "uninstalled");

    const envHome = path.join(tmpRoot, "home-env");
    fs.mkdirSync(envHome);
    const customCodex = path.join(tmpRoot, "custom-codex");
    const customClaude = path.join(tmpRoot, "custom-claude");
    const envRes = JSON.parse(
      runNode(INSTALL_JS, ["--home", envHome, "--json"], {
        env: { ...process.env, CODEX_HOME: customCodex, CLAUDE_CONFIG_DIR: customClaude, AWP_SKILL_TARGETS: "" },
      }).stdout,
    );
    assert.ok(envRes.results.some((r) => r.target.startsWith(customCodex)));
    assert.ok(envRes.results.some((r) => r.target.startsWith(customClaude)));

    const bundleDir = path.join(tmpRoot, "portable");
    const bRes = JSON.parse(runNode(CLI_JS, ["bundle", "--out", bundleDir, "--json"]).stdout);
    assert.equal(bRes.ok, true);
    for (const filePath of walkAllFiles(bundleDir)) {
      const txt = fs.readFileSync(filePath, "utf8");
      assert.equal(/(Administrator|AppData|ADMINI~1|Desktop|桌面|[A-Za-z]:\\)/i.test(txt), false, `hardcoded path in ${filePath}`);
    }

    const standaloneProj = path.join(tmpRoot, "standalone-proj");
    const bundleCli = path.join(bundleDir, "awp", "scripts", "cli.mjs");
    assert.equal(runNode(bundleCli, ["init", "--target", standaloneProj, "--copy-skill"]).status, 0);
    const sChk = JSON.parse(runNode(bundleCli, ["check", "--target", standaloneProj, "--json"]).stdout);
    assert.equal(sChk.ok, true);
    assert.equal(sChk.errors.length, 0);
  });

  // T10 主项目与示例项目体检及实跑
  test("T10 主项目与示例项目体检", () => {
    const mainChk = JSON.parse(runNode(CHECK_JS, ["--target", REPO_ROOT, "--json"]).stdout);
    assert.equal(mainChk.ok, true, JSON.stringify(mainChk.errors));
    assert.equal(mainChk.errors.length, 0);
    assert.equal(mainChk.warnings.length, 0, JSON.stringify(mainChk.warnings));

    const expDir = path.join(REPO_ROOT, "examples", "expense-report");
    const expChk = JSON.parse(runNode(CHECK_JS, ["--target", expDir, "--json"]).stdout);
    assert.equal(expChk.ok, true, JSON.stringify(expChk.errors));
    assert.equal(expChk.errors.length, 0);
    assert.equal(expChk.warnings.length, 0, JSON.stringify(expChk.warnings));

    const expRun = runNode(path.join(expDir, "report.mjs"), ["expenses.csv"], { cwd: expDir });
    assert.equal(expRun.status, 0);
    assert.equal(expRun.stdout.trim(), "42.75");
  });

  // T11 自定义技能全生命周期管理
  test("T11 自定义技能全生命周期管理", () => {
    const skillsRoot = path.join(tmpRoot, "my-skills");
    fs.mkdirSync(skillsRoot);

    // 1. new 创建与防重复覆盖
    const newRes = runNode(SKILL_JS, ["new", "my-custom-skill", "--source", skillsRoot, "--with-scripts", "--json"]);
    assert.equal(newRes.status, 0, newRes.stderr);
    const dupRes = runNode(SKILL_JS, ["new", "my-custom-skill", "--source", skillsRoot]);
    assert.equal(dupRes.status, 1);

    // 2. check 正向与负向（name 不匹配 + 断链）
    const chkPass = JSON.parse(runNode(SKILL_JS, ["check", "my-custom-skill", "--source", skillsRoot, "--json"]).stdout);
    assert.equal(chkPass.ok, true);
    assert.equal(chkPass.results[0].errors.length, 0);

    const brokenSkillDir = path.join(tmpRoot, "broken-skill");
    fs.cpSync(path.join(skillsRoot, "my-custom-skill"), brokenSkillDir, { recursive: true });
    fs.writeFileSync(
      path.join(brokenSkillDir, "SKILL.md"),
      "---\nname: wrong-name\ndescription: broken test\n---\n\n[missing](missing.md)\n",
      "utf8",
    );
    const chkFail = runNode(SKILL_JS, ["check", "--source", brokenSkillDir, "--json"]);
    assert.equal(chkFail.status, 1);
    const chkFailParsed = JSON.parse(chkFail.stdout);
    assert.ok(chkFailParsed.results[0].errors.some((e) => e.includes("不一致")));
    assert.ok(chkFailParsed.results[0].errors.some((e) => e.includes("断链")));

    // 3. install / doctor / 修改后 out-of-sync / --force 恢复 / 同级技能隔离
    const simHome = path.join(tmpRoot, "skill-home");
    fs.mkdirSync(path.join(simHome, ".codex", "skills", "keep-other"), { recursive: true });
    fs.writeFileSync(path.join(simHome, ".codex", "skills", "keep-other", "SKILL.md"), "---\nname: keep-other\ndescription: keep\n---\n", "utf8");
    fs.mkdirSync(path.join(simHome, ".claude"), { recursive: true });

    const ins = JSON.parse(
      runNode(SKILL_JS, ["install", "my-custom-skill", "--source", skillsRoot, "--home", simHome, "--json"]).stdout,
    );
    assert.equal(ins.results.length, 3);

    const doc1 = JSON.parse(
      runNode(SKILL_JS, ["doctor", "my-custom-skill", "--source", skillsRoot, "--home", simHome, "--json"]).stdout,
    );
    assert.ok(doc1.skills[0].clients.filter((c) => ["agents", "codex", "claude"].includes(c.client)).every((c) => c.status === "in-sync"));

    const guidePath = path.join(skillsRoot, "my-custom-skill", "references", "GUIDE.md");
    fs.appendFileSync(guidePath, "\nupdated line\n", "utf8");
    const doc2 = JSON.parse(
      runNode(SKILL_JS, ["doctor", "my-custom-skill", "--source", skillsRoot, "--home", simHome, "--json"]).stdout,
    );
    assert.equal(doc2.skills[0].clients.find((c) => c.client === "codex").status, "out-of-sync");

    assert.equal(
      runNode(SKILL_JS, ["install", "my-custom-skill", "--source", skillsRoot, "--home", simHome, "--force"]).status,
      0,
    );
    const doc3 = JSON.parse(
      runNode(SKILL_JS, ["doctor", "my-custom-skill", "--source", skillsRoot, "--home", simHome, "--json"]).stdout,
    );
    assert.equal(doc3.skills[0].clients.find((c) => c.client === "codex").status, "in-sync");

    // 4. add 无损引入业务项目与二次零写入
    const bizProj = path.join(tmpRoot, "biz-proj");
    assert.equal(runNode(INIT_JS, ["--target", bizProj]).status, 0);
    const add1 = JSON.parse(
      runNode(SKILL_JS, ["add", "my-custom-skill", "--target", bizProj, "--source", skillsRoot, "--json"]).stdout,
    );
    assert.ok(add1.created.includes("SKILL.md"));
    const add2 = JSON.parse(
      runNode(SKILL_JS, ["add", "my-custom-skill", "--target", bizProj, "--source", skillsRoot, "--json"]).stdout,
    );
    assert.equal(add2.created.length, 0);
    assert.equal(add2.diffs.length, 0);

    // 5. bundle 导出离线便携包（0 硬编码 + 无 Node.js 纯脚本实装）
    const portableDir = path.join(tmpRoot, "my-skills-bundle");
    const bRes = JSON.parse(
      runNode(SKILL_JS, ["bundle", "my-custom-skill", "--source", skillsRoot, "--out", portableDir, "--json"]).stdout,
    );
    assert.equal(bRes.ok, true);
    for (const filePath of walkAllFiles(portableDir)) {
      const txt = fs.readFileSync(filePath, "utf8");
      assert.equal(/(Administrator|AppData|ADMINI~1|Desktop|桌面|[A-Za-z]:\\)/i.test(txt), false, `hardcoded path in ${filePath}`);
    }
    const shContent = fs.readFileSync(path.join(portableDir, "install.sh"), "utf8");
    assert.equal(shContent.includes("\r"), false, "bundle install.sh must use LF");

    const home2 = path.join(tmpRoot, "bundle-home2");
    fs.mkdirSync(path.join(home2, ".codex"), { recursive: true });
    if (process.platform === "win32") {
      const gitBash = process.env.ProgramFiles ? path.join(process.env.ProgramFiles, "Git", "bin", "bash.exe") : "";
      if (gitBash && fs.existsSync(gitBash)) {
        const shSyntax = spawnSync(gitBash, ["-n", path.join(portableDir, "install.sh")], { encoding: "utf8" });
        assert.equal(shSyntax.status, 0, shSyntax.stderr);
      }
      const psRun = spawnSync(
        "powershell",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(portableDir, "install.ps1"), "-Force", "-HomeDir", home2],
        { encoding: "utf8" },
      );
      assert.equal(psRun.status, 0, psRun.stderr);
    } else {
      const shRun = spawnSync("sh", [path.join(portableDir, "install.sh"), "--force", "--home", home2], { encoding: "utf8" });
      assert.equal(shRun.status, 0, shRun.stderr);
    }
    assert.ok(fs.existsSync(path.join(home2, ".agents", "skills", "my-custom-skill", "SKILL.md")));
    assert.ok(fs.existsSync(path.join(home2, ".codex", "skills", "my-custom-skill", "SKILL.md")));

    // 6. uninstall 仅卸载指定技能，不影响同级其他技能
    const unins = JSON.parse(
      runNode(SKILL_JS, ["uninstall", "my-custom-skill", "--home", simHome, "--json"]).stdout,
    );
    assert.equal(unins.results.filter((r) => r.status === "uninstalled").length, 3);
    assert.ok(fs.existsSync(path.join(simHome, ".codex", "skills", "keep-other", "SKILL.md")));
  });

  // T12 本地技能目录绑定、加载、模糊搜索、包装与增量同步
  test("T12 本地技能目录绑定与加载", () => {
    const t12 = path.join(tmpRoot, "t12-local-sources");
    const simHome = path.join(t12, "home");
    fs.mkdirSync(path.join(simHome, ".codex"), { recursive: true });
    const cleanEnv = { ...process.env, AWP_SKILL_SOURCES: "" };

    // 1. 单技能目录、多层分类库、同名第二源、裸目录
    const singleDir = path.join(t12, "single-skill");
    fs.mkdirSync(path.join(singleDir, "scripts"), { recursive: true });
    fs.writeFileSync(
      path.join(singleDir, "SKILL.md"),
      "---\nname: single-skill\ndescription: Single local skill for testing\n---\n\n# single-skill\n",
      "utf8",
    );
    fs.writeFileSync(path.join(singleDir, "scripts", "helper.mjs"), "console.log('single');\n", "utf8");

    const libDir1 = path.join(t12, "lib-one");
    const nestedDir = path.join(libDir1, "cat-a", "nested-skill");
    fs.mkdirSync(nestedDir, { recursive: true });
    fs.writeFileSync(
      path.join(nestedDir, "SKILL.md"),
      "---\nname: nested-skill\ndescription: Nested category skill keyword-alpha\n---\n\n# nested-skill\n",
      "utf8",
    );
    const shared1 = path.join(libDir1, "shared-tool");
    fs.mkdirSync(shared1, { recursive: true });
    fs.writeFileSync(path.join(shared1, "SKILL.md"), "---\nname: shared-tool\ndescription: From lib1\n---\n\nlib1\n", "utf8");

    const libDir2 = path.join(t12, "lib-two");
    const shared2 = path.join(libDir2, "shared-tool");
    fs.mkdirSync(shared2, { recursive: true });
    fs.writeFileSync(path.join(shared2, "SKILL.md"), "---\nname: shared-tool\ndescription: From lib2\n---\n\nlib2\n", "utf8");

    const bareDir = path.join(t12, "bare-folder");
    fs.mkdirSync(bareDir, { recursive: true });
    fs.writeFileSync(path.join(bareDir, "tool.mjs"), "console.log('bare');\n", "utf8");
    fs.writeFileSync(path.join(bareDir, "notes.md"), "# notes\n", "utf8");

    // 2. source add / source list
    for (const src of [singleDir, libDir1, libDir2]) {
      const addRes = JSON.parse(runNode(SKILL_JS, ["source", "add", src, "--home", simHome, "--json"], { env: cleanEnv }).stdout);
      assert.equal(addRes.ok, true);
    }
    const listSrc = JSON.parse(runNode(SKILL_JS, ["source", "list", "--home", simHome, "--json"], { env: cleanEnv }).stdout);
    assert.equal(listSrc.sources.length, 3);
    assert.equal(listSrc.sources.find((s) => s.dir === path.resolve(libDir1)).skills.length, 2);

    // 3. load 按名称（多层嵌套）与按直接路径
    const loadByName = JSON.parse(runNode(SKILL_JS, ["load", "nested-skill", "--home", simHome, "--json"], { env: cleanEnv }).stdout);
    assert.equal(loadByName.ok, true);
    assert.equal(loadByName.name, "nested-skill");
    assert.ok(loadByName.content.includes("# nested-skill"));

    const loadByPath = JSON.parse(runNode(SKILL_JS, ["load", singleDir, "--home", simHome, "--json"], { env: cleanEnv }).stdout);
    assert.equal(loadByPath.ok, true);
    assert.ok(loadByPath.resources.includes("scripts/helper.mjs"));

    // 4. load 裸目录返回退出码 2 -> wrap 无损包装 -> check & load 通过
    const bareLoad = runNode(SKILL_JS, ["load", bareDir, "--home", simHome, "--json"], { env: cleanEnv });
    assert.equal(bareLoad.status, 2);
    assert.equal(JSON.parse(bareLoad.stdout).code, "MISSING_SKILL_MD");

    const wrapRes = JSON.parse(runNode(SKILL_JS, ["wrap", bareDir, "--json"], { env: cleanEnv }).stdout);
    assert.equal(wrapRes.ok, true);
    assert.equal(fs.readFileSync(path.join(bareDir, "tool.mjs"), "utf8"), "console.log('bare');\n");
    assert.equal(runNode(SKILL_JS, ["check", bareDir], { env: cleanEnv }).status, 0);
    assert.equal(runNode(SKILL_JS, ["load", bareDir, "--json"], { env: cleanEnv }).status, 0);

    // 5. search 模糊命中 & 同名冲突消歧
    const searchRes = JSON.parse(runNode(SKILL_JS, ["search", "keyword-alpha", "--home", simHome, "--json"], { env: cleanEnv }).stdout);
    assert.equal(searchRes.matches.some((m) => m.name === "nested-skill"), true);

    const loadShared = JSON.parse(runNode(SKILL_JS, ["load", "shared-tool", "--home", simHome, "--json"], { env: cleanEnv }).stdout);
    assert.equal(loadShared.shadowed.length, 1);
    assert.ok(loadShared.content.includes("lib1"));

    const loadShared2 = JSON.parse(runNode(SKILL_JS, ["load", "shared-tool", "--source", libDir2, "--home", simHome, "--json"], { env: cleanEnv }).stdout);
    assert.equal(loadShared2.shadowed.length, 0);
    assert.ok(loadShared2.content.includes("lib2"));

    // 6. sync 增量同步修改至全局客户端
    assert.equal(runNode(SKILL_JS, ["install", "nested-skill", "--home", simHome], { env: cleanEnv }).status, 0);
    fs.appendFileSync(path.join(nestedDir, "SKILL.md"), "\nextra sync line\n", "utf8");
    const syncRes = JSON.parse(runNode(SKILL_JS, ["sync", "nested-skill", "--home", simHome, "--json"], { env: cleanEnv }).stdout);
    assert.equal(syncRes.results.some((r) => r.client === "codex" && r.status === "updated"), true);
    const docAfterSync = JSON.parse(runNode(SKILL_JS, ["doctor", "nested-skill", "--home", simHome, "--json"], { env: cleanEnv }).stdout);
    assert.equal(docAfterSync.skills[0].clients.find((c) => c.client === "codex").status, "in-sync");

    // 7. source remove（不删磁盘）与 prune（清理失效源）
    const rmRes = JSON.parse(runNode(SKILL_JS, ["source", "remove", libDir2, "--home", simHome, "--json"], { env: cleanEnv }).stdout);
    assert.equal(rmRes.removed, true);
    assert.ok(fs.existsSync(path.join(shared2, "SKILL.md")));

    const deadDir = path.join(t12, "dead-source");
    fs.mkdirSync(deadDir);
    assert.equal(runNode(SKILL_JS, ["source", "add", deadDir, "--home", simHome], { env: cleanEnv }).status, 0);
    fs.rmSync(deadDir, { recursive: true, force: true });
    const pruneRes = JSON.parse(runNode(SKILL_JS, ["source", "prune", "--home", simHome, "--json"], { env: cleanEnv }).stdout);
    assert.equal(pruneRes.pruned.length, 1);

    // 8. 验证配置仅存用户目录且业务项目无本机路径泄漏
    assert.ok(fs.existsSync(path.join(simHome, ".awp", "config.json")));
    const bizProj = path.join(t12, "biz-proj");
    assert.equal(runNode(INIT_JS, ["--target", bizProj]).status, 0);
    assert.equal(runNode(SKILL_JS, ["add", "nested-skill", "--target", bizProj, "--home", simHome], { env: cleanEnv }).status, 0);
    const bizChk = JSON.parse(runNode(CHECK_JS, ["--target", bizProj, "--json"]).stdout);
    assert.equal(bizChk.ok, true);
    assert.equal(bizChk.errors.length, 0);
    assert.equal(fs.existsSync(path.join(bizProj, ".awp", "config.json")), false);
  });

  // T13 无感自动托管（Autopilot）与最小上下文恢复
  test("T13 无感自动托管与最小上下文恢复", () => {
    const dir = path.join(tmpRoot, "t13-autopilot");
    const initRes = runNode(INIT_JS, ["--target", dir, "--json"]);
    assert.equal(initRes.status, 0, initRes.stderr);
    const initJson = JSON.parse(initRes.stdout);
    assert.equal(initJson.autopilot, true);
    assert.ok(initJson.created.includes("CLAUDE.md"));

    // 1. 默认 workspace.json 含 autopilot: true，CLAUDE.md 为薄指针不重复规则正文
    const ws = JSON.parse(fs.readFileSync(path.join(dir, ".awp", "workspace.json"), "utf8"));
    assert.equal(ws.autopilot, true);
    const claudeTxt = fs.readFileSync(path.join(dir, "CLAUDE.md"), "utf8");
    assert.ok(claudeTxt.includes("@AGENTS.md"));
    assert.equal(claudeTxt.includes("L0"), false);
    assert.equal(claudeTxt.split(/\r?\n/).filter(Boolean).length <= 3, true);

    const chkDefault = JSON.parse(runNode(CHECK_JS, ["--target", dir, "--json"]).stdout);
    assert.equal(chkDefault.ok, true, JSON.stringify(chkDefault.errors));
    assert.equal(chkDefault.info.autopilot, true);

    const agentsTxt = fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8");
    assert.ok(agentsTxt.includes("无需提及 AWP"));
    assert.ok(agentsTxt.includes("主动询问"));
    assert.ok(agentsTxt.includes("写前拆清单"));
    assert.ok(agentsTxt.includes("可勾选执行清单"));
    assert.ok(agentsTxt.includes("技能自动路由"));
    assert.ok(agentsTxt.includes("默认项目内管理"));
    assert.ok(agentsTxt.includes("跳过项目内安装"));
    const initTaskTxt = fs.readFileSync(path.join(dir, ".awp", "TASK.md"), "utf8");
    assert.ok(initTaskTxt.includes("执行清单"));

    const mergeDir = path.join(tmpRoot, "t13-merge-agents");
    fs.mkdirSync(mergeDir, { recursive: true });
    fs.writeFileSync(path.join(mergeDir, "AGENTS.md"), "# 已有项目说明\n\n保留原有内容。\n", "utf8");
    const mergeInit = JSON.parse(runNode(INIT_JS, ["--target", mergeDir, "--merge-agents", "--json"]).stdout);
    assert.equal(mergeInit.agentsMerged, true);
    const mergedAgentsTxt = fs.readFileSync(path.join(mergeDir, "AGENTS.md"), "utf8");
    assert.ok(mergedAgentsTxt.includes("保留原有内容。"));
    assert.ok(mergedAgentsTxt.includes("无需提及 AWP"));
    assert.ok(mergedAgentsTxt.includes("主动询问"));
    assert.ok(mergedAgentsTxt.includes("写前拆清单"));
    assert.ok(mergedAgentsTxt.includes("可勾选执行清单"));
    assert.ok(mergedAgentsTxt.includes("技能自动路由"));
    assert.ok(mergedAgentsTxt.includes("默认项目内管理"));
    assert.ok(mergedAgentsTxt.includes("跳过项目内安装"));

    // 2. --no-autopilot 与 --no-claude-md
    const dirNoAuto = path.join(tmpRoot, "t13-no-auto");
    assert.equal(runNode(INIT_JS, ["--target", dirNoAuto, "--no-autopilot", "--no-claude-md"]).status, 0);
    const wsNoAuto = JSON.parse(fs.readFileSync(path.join(dirNoAuto, ".awp", "workspace.json"), "utf8"));
    assert.equal(wsNoAuto.autopilot, false);
    assert.equal(fs.existsSync(path.join(dirNoAuto, "CLAUDE.md")), false);

    // 3. cli.mjs autopilot status / off / on
    const st1 = JSON.parse(runNode(CLI_JS, ["autopilot", "status", "--target", dir, "--json"]).stdout);
    assert.equal(st1.autopilot, true);
    assert.equal(st1.explicit, true);
    const offRes = JSON.parse(runNode(CLI_JS, ["autopilot", "off", "--target", dir, "--json"]).stdout);
    assert.equal(offRes.autopilot, false);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, ".awp", "workspace.json"), "utf8")).autopilot, false);
    const onRes = JSON.parse(runNode(CLI_JS, ["autopilot", "on", "--target", dir, "--json"]).stdout);
    assert.equal(onRes.autopilot, true);

    // 非法非布尔 autopilot 拦截
    const wsPath = path.join(dirNoAuto, ".awp", "workspace.json");
    fs.writeFileSync(wsPath, JSON.stringify({ protocol: "awp", protocolVersion: "0.1.0", projectId: "t13-bad", autopilot: "yes" }), "utf8");
    assert.equal(runNode(CHECK_JS, ["--target", dirNoAuto]).status, 1);
    assert.equal(runNode(INIT_JS, ["--target", dirNoAuto]).status, 2);

    // 4. 老项目缺少 autopilot 字段向后兼容（默认为开启）
    const legacyDir = path.join(tmpRoot, "t13-legacy");
    fs.cpSync(dir, legacyDir, { recursive: true });
    fs.writeFileSync(
      path.join(legacyDir, ".awp", "workspace.json"),
      JSON.stringify({ protocol: "awp", protocolVersion: "0.1.0", projectId: "t13-legacy" }, null, 2) + "\n",
      "utf8",
    );
    const legacyChk = JSON.parse(runNode(CHECK_JS, ["--target", legacyDir, "--json"]).stdout);
    assert.equal(legacyChk.ok, true);
    assert.equal(legacyChk.info.autopilot, true);
    const legacySt = JSON.parse(runNode(CLI_JS, ["autopilot", "status", "--target", legacyDir, "--json"]).stdout);
    assert.equal(legacySt.autopilot, true);
    assert.equal(legacySt.explicit, false);

    // 5. context 命令仅读 INDEX.md 索引，严禁展开 .awp/memory/*.md 正文
    fs.writeFileSync(
      path.join(dir, ".awp", "memory", "secret-note.md"),
      "# Secret Note\n\nMEMORY_BODY_SHOULD_NOT_EXPAND_999\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(dir, ".awp", "memory", "INDEX.md"),
      "# 记忆索引\n\n- [Secret Note](secret-note.md) · 仅排查特殊标记时读取\n",
      "utf8",
    );

    const ctxJsonRes = runNode(CLI_JS, ["context", "--target", dir, "--json"]);
    assert.equal(ctxJsonRes.status, 0, ctxJsonRes.stderr);
    assert.equal(ctxJsonRes.stdout.includes("MEMORY_BODY_SHOULD_NOT_EXPAND_999"), false);
    const ctxJson = JSON.parse(ctxJsonRes.stdout);
    assert.equal(ctxJson.memoryBodyFilesCount, 1);
    assert.equal(ctxJson.memoryBodiesLoaded, false);
    assert.ok(ctxJson.memoryIndex.includes("Secret Note"));

    const ctxTextRes = runNode(CLI_JS, ["context", "--target", dir]);
    assert.equal(ctxTextRes.status, 0, ctxTextRes.stderr);
    assert.equal(ctxTextRes.stdout.includes("MEMORY_BODY_SHOULD_NOT_EXPAND_999"), false);
    assert.ok(ctxTextRes.stdout.includes("Secret Note"));

    // 6. Git 工作树脏状态检测
    const gitCheck = spawnSync("git", ["--version"], { encoding: "utf8" });
    if (!gitCheck.error && gitCheck.status === 0) {
      assert.equal(spawnSync("git", ["init"], { cwd: dir, encoding: "utf8" }).status, 0);
      fs.writeFileSync(path.join(dir, "untracked-work.txt"), "wip\n", "utf8");
      const gitCtx = JSON.parse(runNode(CLI_JS, ["context", "--target", dir, "--json"]).stdout);
      assert.equal(gitCtx.git.available, true);
      assert.equal(gitCtx.git.dirty, true);
      assert.ok(gitCtx.git.changedFiles.some((line) => line.includes("untracked-work.txt")));
    }
  });

  // T14 已有记录自动版本升级（不清理历史记录）
  test("T14 已有记录自动版本升级（不清理历史记录）", async () => {
    const dir = path.join(tmpRoot, "t14-upgrade");
    assert.equal(runNode(INIT_JS, ["--target", dir, "--copy-skill", "--json"]).status, 0);

    // 写入真实业务记录与归档，以及旧版 AGENTS.md / 旧版 Skill 文件
    const projectPath = path.join(dir, ".awp", "PROJECT.md");
    const taskPath = path.join(dir, ".awp", "TASK.md");
    const handoffPath = path.join(dir, ".awp", "HANDOFF.md");
    const customMemPath = path.join(dir, ".awp", "memory", "custom.md");
    const memIndexPath = path.join(dir, ".awp", "memory", "INDEX.md");
    const archiveTaskPath = path.join(dir, ".awp", "archive", "TASK-001", "TASK.md");
    const wsPath = path.join(dir, ".awp", "workspace.json");
    const agentsPath = path.join(dir, "AGENTS.md");
    const skillMdPath = path.join(dir, ".agents", "skills", "awp", "SKILL.md");

    fs.mkdirSync(path.dirname(archiveTaskPath), { recursive: true });
    fs.writeFileSync(projectPath, "# 项目方向\n\n- 业务目标：保留现有业务方向。\n", "utf8");
    fs.writeFileSync(taskPath, "# 当前任务\n\n- ID：BIZ-009\n- 状态：进行中\n- 目标与范围：保留进行中任务。\n", "utf8");
    fs.writeFileSync(handoffPath, "# 任务交接\n\n- 任务 ID：BIZ-009\n- 下一步：继续开发。\n", "utf8");
    fs.writeFileSync(customMemPath, "# 自定义记忆\n\nKEEP_CUSTOM_MEMORY_123\n", "utf8");
    fs.writeFileSync(memIndexPath, "# 长期记忆索引\n\n- [自定义记忆](custom.md) · 需要查历史规范时读取。\n", "utf8");
    fs.writeFileSync(archiveTaskPath, "# 已归档任务\n\n- ID：TASK-001\n- 状态：已完成\n", "utf8");
    fs.writeFileSync(
      agentsPath,
      [
        "# 项目入口",
        "",
        "保留用户的自定义头部说明。",
        "",
        "## 无感自动托管（Autopilot）",
        "当 `.awp/workspace.json` 中 `autopilot` 不为 `false` 时自动执行：",
        "1. **自动接力**：旧版本文案。",
        "",
        "## 项目本地约定",
        "- 保留用户的自定义尾部章节。",
        "",
      ].join("\n"),
      "utf8",
    );
    fs.writeFileSync(skillMdPath, "# old skill version\n", "utf8");

    const preservedHashes = {
      ws: sha256File(wsPath),
      project: sha256File(projectPath),
      task: sha256File(taskPath),
      handoff: sha256File(handoffPath),
      customMem: sha256File(customMemPath),
      memIndex: sha256File(memIndexPath),
      archiveTask: sha256File(archiveTaskPath),
    };

    // 重跑初始化（不传 --copy-skill，也应自动识别已有记录并升级 AGENTS.md 与已存在的 .agents/skills/awp/）
    const upgRes = runNode(INIT_JS, ["--target", dir, "--json"]);
    assert.equal(upgRes.status, 0, upgRes.stderr);
    const upgJson = JSON.parse(upgRes.stdout);
    assert.equal(upgJson.mode, "upgrade");
    assert.ok(upgJson.updated.includes("AGENTS.md"));
    assert.ok(upgJson.updated.includes(".agents/skills/awp/SKILL.md"));

    // 验证业务记录 100% 保留未改
    assert.equal(sha256File(wsPath), preservedHashes.ws);
    assert.equal(sha256File(projectPath), preservedHashes.project);
    assert.equal(sha256File(taskPath), preservedHashes.task);
    assert.equal(sha256File(handoffPath), preservedHashes.handoff);
    assert.equal(sha256File(customMemPath), preservedHashes.customMem);
    assert.equal(sha256File(memIndexPath), preservedHashes.memIndex);
    assert.equal(sha256File(archiveTaskPath), preservedHashes.archiveTask);

    // 验证 AGENTS.md 已原地升级且前后自定义章节保留
    const upgradedAgents = fs.readFileSync(agentsPath, "utf8");
    assert.ok(upgradedAgents.includes("保留用户的自定义头部说明。"));
    assert.ok(upgradedAgents.includes("保留用户的自定义尾部章节。"));
    assert.ok(upgradedAgents.includes("主动询问"));
    assert.ok(upgradedAgents.includes("技能自动路由"));
    assert.equal(upgradedAgents.includes("旧版本文案。"), false);
    assert.equal(sha256File(skillMdPath), sha256File(path.join(REPO_ROOT, ".agents", "skills", "awp", "SKILL.md")));

    // 再次重跑应严格零写入
    const snap = snapshotFiles(dir);
    await sleep(1100);
    const upgAgain = JSON.parse(runNode(INIT_JS, ["--target", dir, "--json"]).stdout);
    assert.equal(upgAgain.mode, "upgrade");
    assert.equal(upgAgain.created.length, 0);
    assert.equal(upgAgain.updated.length, 0);
    assert.deepEqual(snapshotFiles(dir), snap);

    // Windows 下同步实测纯 PowerShell 降级升级分支（-NoNode）
    if (process.platform === "win32") {
      const psDir = path.join(tmpRoot, "t14-ps-upgrade");
      const initPs1 = path.join(SCRIPTS_DIR, "init.ps1");
      const rInit = spawnSync("powershell", ["-ExecutionPolicy", "Bypass", "-File", initPs1, "-Target", psDir, "-CopySkill", "-NoNode"], {
        encoding: "utf8",
      });
      assert.equal(rInit.status, 0, rInit.stderr || rInit.stdout);

      const psTask = path.join(psDir, ".awp", "TASK.md");
      const psMem = path.join(psDir, ".awp", "memory", "keep.md");
      const psAgents = path.join(psDir, "AGENTS.md");
      const psSkill = path.join(psDir, ".agents", "skills", "awp", "SKILL.md");
      fs.writeFileSync(psTask, "# 当前任务\n\n- ID：PS-001\n- 状态：进行中\n", "utf8");
      fs.writeFileSync(psMem, "PS_MEMORY_KEEP\n", "utf8");
      fs.writeFileSync(
        psAgents,
        "# 入口\n\n用户保留前置。\n\n## 无感自动托管（Autopilot）\n旧版规则。\n\n## 自定义尾部\n保留尾部。\n",
        "utf8",
      );
      fs.writeFileSync(psSkill, "old-ps-skill\n", "utf8");

      const taskHash = sha256File(psTask);
      const memHash = sha256File(psMem);

      const rUpg = spawnSync("powershell", ["-ExecutionPolicy", "Bypass", "-File", initPs1, "-Target", psDir, "-NoNode"], {
        encoding: "utf8",
      });
      assert.equal(rUpg.status, 0, rUpg.stderr || rUpg.stdout);
      assert.ok(rUpg.stdout.includes("mode=upgrade"));
      assert.equal(sha256File(psTask), taskHash);
      assert.equal(sha256File(psMem), memHash);

      const psAgentsAfter = fs.readFileSync(psAgents, "utf8");
      assert.ok(psAgentsAfter.includes("用户保留前置。"));
      assert.ok(psAgentsAfter.includes("保留尾部。"));
      assert.ok(psAgentsAfter.includes("主动询问"));
      assert.ok(psAgentsAfter.includes("技能自动路由"));
      assert.equal(sha256File(psSkill), sha256File(path.join(REPO_ROOT, ".agents", "skills", "awp", "SKILL.md")));

      const rUpg2 = spawnSync("powershell", ["-ExecutionPolicy", "Bypass", "-File", initPs1, "-Target", psDir, "-NoNode"], {
        encoding: "utf8",
      });
      assert.equal(rUpg2.status, 0, rUpg2.stderr || rUpg2.stdout);
      assert.ok(rUpg2.stdout.includes("updated=0"));
    }
  });

  // T15 多客户端薄指针投影与无损升级
  test("T15 多客户端薄指针投影与无损升级", async () => {
    const autoDir = path.join(tmpRoot, "t15-auto");
    fs.mkdirSync(path.join(autoDir, ".cursor"), { recursive: true });
    fs.mkdirSync(path.join(autoDir, ".github"), { recursive: true });
    const rAuto = JSON.parse(runNode(INIT_JS, ["--target", autoDir, "--json"]).stdout);
    assert.ok(rAuto.adapters.created.includes("CLAUDE.md"));
    assert.ok(rAuto.adapters.created.includes(".cursor/rules/awp.mdc"));
    assert.ok(rAuto.adapters.created.includes(".github/copilot-instructions.md"));

    const chkAuto = JSON.parse(runNode(CHECK_JS, ["--target", autoDir, "--json"]).stdout);
    assert.equal(chkAuto.ok, true, JSON.stringify(chkAuto.errors));
    assert.equal(chkAuto.errors.length, 0);
    assert.equal(chkAuto.warnings.length, 0);

    // 独立目录运行 awp adapt 一键投影全套客户端薄指针 + 二次零写入
    const adaptDir = path.join(tmpRoot, "t15-adapt");
    const rAdapt = JSON.parse(runNode(CLI_JS, ["adapt", "--target", adaptDir, "--json"]).stdout);
    assert.ok(rAdapt.adapters.created.includes("CLAUDE.md"));
    assert.ok(rAdapt.adapters.created.includes(".cursor/rules/awp.mdc"));
    assert.ok(rAdapt.adapters.created.includes(".github/copilot-instructions.md"));

    const snapAdapt = snapshotFiles(adaptDir);
    await sleep(1100);
    const rAdaptAgain = JSON.parse(runNode(CLI_JS, ["adapt", "--target", adaptDir, "--json"]).stdout);
    assert.equal(rAdaptAgain.created.length, 0);
    assert.equal(rAdaptAgain.updated.length, 0);
    assert.deepEqual(snapshotFiles(adaptDir), snapAdapt);

    // 存量 .github/copilot-instructions.md 默认不覆盖并报告 gap，传 --merge-agents 幂等追加
    const mergeDir = path.join(tmpRoot, "t15-copilot-merge");
    fs.mkdirSync(path.join(mergeDir, ".github"), { recursive: true });
    const existingCopilot = path.join(mergeDir, ".github", "copilot-instructions.md");
    fs.writeFileSync(existingCopilot, "# Repo Copilot Rules\n- Keep style.\n", "utf8");

    const rGap = JSON.parse(runNode(INIT_JS, ["--target", mergeDir, "--json"]).stdout);
    assert.ok(rGap.adapters.gaps.includes(".github/copilot-instructions.md"));
    assert.equal(fs.readFileSync(existingCopilot, "utf8"), "# Repo Copilot Rules\n- Keep style.\n");

    const rMerged = JSON.parse(runNode(INIT_JS, ["--target", mergeDir, "--merge-agents", "--json"]).stdout);
    assert.ok(rMerged.adapters.updated.includes(".github/copilot-instructions.md"));
    const mergedText = fs.readFileSync(existingCopilot, "utf8");
    assert.ok(mergedText.includes("# Repo Copilot Rules"));
    assert.ok(mergedText.includes("../AGENTS.md"));
    const chkMerged = JSON.parse(runNode(CHECK_JS, ["--target", mergeDir, "--json"]).stdout);
    assert.equal(chkMerged.ok, true, JSON.stringify(chkMerged.errors));
  });

  // T16 .zip 技能直装项目内与路径穿越防护
  test("T16 .zip 技能直装项目内与路径穿越防护", () => {
    const fakeHome = path.join(tmpRoot, "t16-home");
    const globalSameDir = path.join(fakeHome, ".codex", "skills", "zip-demo-skill");
    fs.mkdirSync(globalSameDir, { recursive: true });
    fs.writeFileSync(
      path.join(globalSameDir, "SKILL.md"),
      "---\nname: zip-demo-skill\ndescription: Global copy.\n---\n\n# Global\n",
      "utf8",
    );

    const projDir = path.join(tmpRoot, "t16-proj");
    assert.equal(runNode(INIT_JS, ["--target", projDir]).status, 0);

    // 1. 合法技能压缩包（即使全局目录已有同名技能，仍必须安装到项目 .agents/skills/zip-demo-skill/）
    const goodZip = path.join(tmpRoot, "zip-demo-skill.zip");
    buildTestZip(goodZip, [
      {
        name: "wrapper-dir/SKILL.md",
        data: "---\nname: zip-demo-skill\ndescription: Installed from zip.\n---\n\n# Zip Demo Skill\n",
      },
      {
        name: "wrapper-dir/scripts/helper.mjs",
        data: "export const ok = true;\n",
      },
    ]);

    const addRes = runNode(SKILL_JS, ["add", goodZip, "--target", projDir, "--home", fakeHome, "--json"]);
    assert.equal(addRes.status, 0, addRes.stderr || addRes.stdout);
    const addJson = JSON.parse(addRes.stdout);
    assert.equal(addJson.fromZip, true);
    assert.equal(addJson.name, "zip-demo-skill");
    const installedSkillDir = path.join(projDir, ".agents", "skills", "zip-demo-skill");
    assert.ok(fs.existsSync(path.join(installedSkillDir, "SKILL.md")));
    assert.ok(fs.existsSync(path.join(installedSkillDir, "scripts", "helper.mjs")));

    const skillChk = runNode(SKILL_JS, ["check", installedSkillDir, "--json"]);
    assert.equal(skillChk.status, 0, skillChk.stdout);

    // 2. 含 ../evil.txt 的恶意 Zip Slip 压缩包必须被拒绝且不写出越界文件
    const badZip = path.join(tmpRoot, "evil-slip.zip");
    buildTestZip(badZip, [
      { name: "SKILL.md", data: "---\nname: evil\ndescription: bad\n---\n" },
      { name: "../evil.txt", data: "pwned\n" },
    ]);
    const badRes = runNode(SKILL_JS, ["add", badZip, "--target", projDir, "--home", fakeHome]);
    assert.notEqual(badRes.status, 0);
    assert.equal(fs.existsSync(path.join(os.tmpdir(), "evil.txt")), false);
  });

  // T17 隐形 Git 时间胶囊创建、回滚与清理
  test("T17 隐形 Git 时间胶囊创建、回滚与清理", () => {
    const gitCheck = spawnSync("git", ["--version"], { encoding: "utf8" });
    if (gitCheck.error || gitCheck.status !== 0) {
      return;
    }

    const repoDir = path.join(tmpRoot, "t17-git-cp");
    assert.equal(runNode(INIT_JS, ["--target", repoDir]).status, 0);
    assert.equal(spawnSync("git", ["init"], { cwd: repoDir, encoding: "utf8" }).status, 0);
    assert.equal(spawnSync("git", ["config", "core.autocrlf", "false"], { cwd: repoDir, encoding: "utf8" }).status, 0);
    assert.equal(spawnSync("git", ["config", "user.email", "awp@example.com"], { cwd: repoDir, encoding: "utf8" }).status, 0);
    assert.equal(spawnSync("git", ["config", "user.name", "AWP Test"], { cwd: repoDir, encoding: "utf8" }).status, 0);

    const trackedFile = path.join(repoDir, "app.txt");
    fs.writeFileSync(trackedFile, "v1\n", "utf8");
    assert.equal(spawnSync("git", ["add", "-A"], { cwd: repoDir, encoding: "utf8" }).status, 0);
    assert.equal(spawnSync("git", ["commit", "-m", "init"], { cwd: repoDir, encoding: "utf8" }).status, 0);

    // 在工作区制造已跟踪修改 + 未跟踪新文件，打隐形快照
    fs.writeFileSync(trackedFile, "v2-good\n", "utf8");
    const untrackedKeep = path.join(repoDir, "notes.txt");
    fs.writeFileSync(untrackedKeep, "keep-me\n", "utf8");

    const cpRes = runNode(CLI_JS, ["checkpoint", "create", "--target", repoDir, "--label", "before-agent-b", "--json"]);
    assert.equal(cpRes.status, 0, cpRes.stderr || cpRes.stdout);
    const cpJson = JSON.parse(cpRes.stdout);
    assert.equal(cpJson.ok, true);
    assert.ok(cpJson.ref.startsWith("refs/awp/checkpoints/"));

    // 验证不污染 git log 和 git stash list
    const logOut = spawnSync("git", ["log", "--oneline"], { cwd: repoDir, encoding: "utf8" }).stdout.trim().split(/\r?\n/);
    assert.equal(logOut.length, 1);
    const stashOut = spawnSync("git", ["stash", "list"], { cwd: repoDir, encoding: "utf8" }).stdout.trim();
    assert.equal(stashOut, "");

    // 模拟新 Agent 改坏已跟踪文件、删掉 notes.txt 并新增垃圾文件
    fs.writeFileSync(trackedFile, "broken-by-agent\n", "utf8");
    fs.unlinkSync(untrackedKeep);
    const junkFile = path.join(repoDir, "src", "junk.txt");
    fs.mkdirSync(path.dirname(junkFile), { recursive: true });
    fs.writeFileSync(junkFile, "junk\n", "utf8");

    const restoreRes = runNode(CLI_JS, ["checkpoint", "restore", "--target", repoDir, "--id", cpJson.id, "--json"]);
    assert.equal(restoreRes.status, 0, restoreRes.stderr || restoreRes.stdout);
    const restoreJson = JSON.parse(restoreRes.stdout);
    assert.equal(restoreJson.ok, true);
    assert.ok(restoreJson.backupId);

    // 验证工作区精确恢复到快照时刻且垃圾文件被清理
    assert.equal(fs.readFileSync(trackedFile, "utf8"), "v2-good\n");
    assert.equal(fs.readFileSync(untrackedKeep, "utf8"), "keep-me\n");
    assert.equal(fs.existsSync(junkFile), false);

    const listJson = JSON.parse(runNode(CLI_JS, ["checkpoint", "list", "--target", repoDir, "--json"]).stdout);
    assert.equal(listJson.count, 2);

    const pruneJson = JSON.parse(runNode(CLI_JS, ["checkpoint", "prune", "--target", repoDir, "--keep", "1", "--json"]).stdout);
    assert.equal(pruneJson.kept, 1);
    assert.equal(pruneJson.deleted.length, 1);
  });

  // T18 事件日志抗强杀与自动渲染 TASK/HANDOFF
  test("T18 事件日志抗强杀与自动渲染 TASK/HANDOFF", () => {
    const dir = path.join(tmpRoot, "t18-state");
    assert.equal(runNode(INIT_JS, ["--target", dir]).status, 0);

    const startRes = runNode(CLI_JS, [
      "task",
      "start",
      "--target",
      dir,
      "--id",
      "BIZ-101",
      "--goal",
      "实现订单金额汇总模块",
      "--steps",
      "解析 CSV 行|实现汇总统计",
      "--acceptance",
      "node test.mjs 退出码为 0",
      "--agent",
      "codex",
      "--json",
    ]);
    assert.equal(startRes.status, 0, startRes.stderr || startRes.stdout);
    const startJson = JSON.parse(startRes.stdout);
    assert.equal(startJson.state.taskId, "BIZ-101");
    assert.equal(startJson.state.steps.length, 2);

    const stepRes = runNode(CLI_JS, [
      "task",
      "step",
      "--target",
      dir,
      "--id",
      "S1",
      "--status",
      "done",
      "--note",
      "已完成 CSV 解析",
      "--json",
    ]);
    assert.equal(stepRes.status, 0, stepRes.stderr || stepRes.stdout);

    const taskTxt = fs.readFileSync(path.join(dir, ".awp", "TASK.md"), "utf8");
    const handoffTxt = fs.readFileSync(path.join(dir, ".awp", "HANDOFF.md"), "utf8");
    assert.ok(taskTxt.includes("- [x] `S1` 解析 CSV 行"));
    assert.ok(taskTxt.includes("- [ ] `S2` 实现汇总统计"));
    assert.ok(handoffTxt.includes("- 任务 ID：BIZ-101"));
    assert.ok(handoffTxt.includes("已完成 1/2 项清单"));

    const chk1 = JSON.parse(runNode(CHECK_JS, ["--target", dir, "--json"]).stdout);
    assert.equal(chk1.ok, true, JSON.stringify(chk1.errors));
    assert.equal(chk1.errors.length, 0);

    const compRes = runNode(CLI_JS, ["task", "complete", "--target", dir, "--json"]);
    assert.equal(compRes.status, 0, compRes.stderr || compRes.stdout);
    assert.equal(JSON.parse(compRes.stdout).state.status, "已完成");

    const journalLines = fs
      .readFileSync(path.join(dir, ".awp", "journal.jsonl"), "utf8")
      .trim()
      .split(/\r?\n/);
    assert.equal(journalLines.length, 3);

    const archRes = runNode(ARCHIVE_JS, ["--target", dir, "--reset", "--json"]);
    assert.equal(archRes.status, 0, archRes.stderr || archRes.stdout);
    assert.ok(fs.existsSync(path.join(dir, ".awp", "archive", "BIZ-101", "state.json")));
    assert.ok(fs.existsSync(path.join(dir, ".awp", "archive", "BIZ-101", "journal.jsonl")));
    assert.equal(fs.existsSync(path.join(dir, ".awp", "state.json")), false);
  });

  // T19 死胡同账本（Dead-End Ledger）冷启动置顶
  test("T19 死胡同账本（Dead-End Ledger）冷启动置顶", () => {
    const dir = path.join(tmpRoot, "t19-deadend");
    assert.equal(runNode(INIT_JS, ["--target", dir]).status, 0);
    assert.equal(
      runNode(CLI_JS, ["task", "start", "--target", dir, "--id", "DE-001", "--goal", "避免重踩 Windows 文件锁死胡同"]).status,
      0,
    );

    const deRes = runNode(CLI_JS, [
      "deadend",
      "add",
      "--target",
      dir,
      "--approach",
      "直接 fs.renameSync 覆盖目标",
      "--reason",
      "Windows 杀毒软件扫描期间会抛出 EPERM",
      "--files",
      "src/io.mjs",
      "--avoid",
      "禁止使用 renameSync 直接覆盖，必须保留 linkSync + tmp 方案",
      "--json",
    ]);
    assert.equal(deRes.status, 0, deRes.stderr || deRes.stdout);

    const ctxJson = JSON.parse(runNode(CLI_JS, ["context", "--target", dir, "--json"]).stdout);
    assert.equal(ctxJson.deadEnds.length, 1);
    assert.ok(ctxJson.deadEnds[0].avoidRule.includes("linkSync"));

    const ctxText = runNode(CLI_JS, ["context", "--target", dir]).stdout;
    assert.ok(ctxText.includes("DEAD-ENDS"));
    assert.ok(ctxText.includes("EPERM"));

    const chk = JSON.parse(runNode(CHECK_JS, ["--target", dir, "--json"]).stdout);
    assert.equal(chk.ok, true, JSON.stringify(chk.errors));
  });

  // T20 零信任证据签发、代码变动自动 Stale 与 Human-Lock 防覆盖
  test("T20 零信任证据签发、代码变动自动 Stale 与 Human-Lock 防覆盖", () => {
    const dir = path.join(tmpRoot, "t20-verify");
    assert.equal(runNode(INIT_JS, ["--target", dir]).status, 0);
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    const codeFile = path.join(dir, "src", "ok.mjs");
    fs.writeFileSync(codeFile, "export const val = 1;\n", "utf8");

    assert.equal(
      runNode(CLI_JS, ["task", "start", "--target", dir, "--id", "VER-001", "--goal", "验证零信任证据链"]).status,
      0,
    );

    const vRes = runNode(CLI_JS, [
      "verify",
      "--target",
      dir,
      "--step",
      "S1",
      "--auto-done",
      "--cmd",
      "node -e \"console.log('VERIFIED_OK')\"",
      "--json",
    ]);
    assert.equal(vRes.status, 0, vRes.stderr || vRes.stdout);
    const vJson = JSON.parse(vRes.stdout);
    assert.equal(vJson.verification.trust, "attested");
    assert.equal(vJson.state.steps[0].status, "done");

    // 仅写 .awp/ 内部记录（如 deadend add）不能让业务代码证据误报 stale
    assert.equal(
      runNode(CLI_JS, ["deadend", "add", "--target", dir, "--approach", "A", "--reason", "B"]).status,
      0,
    );
    const ctxFresh = JSON.parse(runNode(CLI_JS, ["context", "--target", dir, "--json"]).stdout);
    assert.equal(ctxFresh.staleVerifications.length, 0);

    // 改动业务代码 1 字节后，原证据自动降级为 stale
    fs.writeFileSync(codeFile, "export const val = 2;\n", "utf8");
    const ctxStale = JSON.parse(runNode(CLI_JS, ["context", "--target", dir, "--json"]).stdout);
    assert.equal(ctxStale.staleVerifications.length, 1);
    assert.equal(ctxStale.staleVerifications[0].effectiveTrust, "stale");
    const ctxStaleText = runNode(CLI_JS, ["context", "--target", dir]).stdout;
    assert.ok(ctxStaleText.includes("STALE"));

    // human-locked 保护：锁定后模型无法调用 task step 篡改
    const lockRes = runNode(CLI_JS, ["verify", "lock", "--target", dir, "--step", "S1", "--note", "人工拍板", "--json"]);
    assert.equal(lockRes.status, 0, lockRes.stderr || lockRes.stdout);
    const tamperRes = runNode(CLI_JS, ["task", "step", "--target", dir, "--id", "S1", "--status", "pending"]);
    assert.notEqual(tamperRes.status, 0);
  });

  // T21 异构模型降维白名单校验与连续失败自动熔断升维
  test("T21 异构模型降维白名单校验与连续失败自动熔断升维", () => {
    const dir = path.join(tmpRoot, "t21-escalation");
    assert.equal(runNode(INIT_JS, ["--target", dir]).status, 0);

    const gitCheck = spawnSync("git", ["--version"], { encoding: "utf8" });
    if (!gitCheck.error && gitCheck.status === 0) {
      assert.equal(spawnSync("git", ["init"], { cwd: dir, encoding: "utf8" }).status, 0);
      assert.equal(spawnSync("git", ["config", "user.email", "awp@example.com"], { cwd: dir, encoding: "utf8" }).status, 0);
      assert.equal(spawnSync("git", ["config", "user.name", "AWP Test"], { cwd: dir, encoding: "utf8" }).status, 0);
      fs.mkdirSync(path.join(dir, "src"), { recursive: true });
      fs.writeFileSync(path.join(dir, "src", "allowed.js"), "export const a = 1;\n", "utf8");
      assert.equal(spawnSync("git", ["add", "-A"], { cwd: dir, encoding: "utf8" }).status, 0);
      assert.equal(spawnSync("git", ["commit", "-m", "init"], { cwd: dir, encoding: "utf8" }).status, 0);
    }

    assert.equal(
      runNode(CLI_JS, ["task", "start", "--target", dir, "--id", "ESC-001", "--goal", "测试熔断升维"]).status,
      0,
    );
    const planPayload = JSON.stringify([
      {
        id: "S1",
        title: "仅允许修改 src/allowed.js",
        tier: "mechanical",
        filesWhitelist: ["src/allowed.js"],
        maxRetries: 2,
      },
    ]);
    const planRes = runNode(CLI_JS, ["task", "plan", "--target", dir, "--steps-json", planPayload, "--json"]);
    assert.equal(planRes.status, 0, planRes.stderr || planRes.stdout);

    // 连续 2 次命令失败触发 max-retries-exceeded 熔断（第 1 次 exit=1，第 2 次 exit=2）
    const fail1 = runNode(CLI_JS, ["verify", "--target", dir, "--step", "S1", "--cmd", "node -e \"process.exit(1)\"", "--json"]);
    assert.equal(fail1.status, 1);
    assert.equal(JSON.parse(fail1.stdout).escalated, false);

    const fail2 = runNode(CLI_JS, ["verify", "--target", dir, "--step", "S1", "--cmd", "node -e \"process.exit(1)\"", "--json"]);
    assert.equal(fail2.status, 2);
    const fail2Json = JSON.parse(fail2.stdout);
    assert.equal(fail2Json.escalated, true);
    assert.equal(fail2Json.state.escalation.reason, "max-retries-exceeded");
    assert.equal(fail2Json.state.status, "阻塞");

    const escCtx = runNode(CLI_JS, ["context", "--target", dir]).stdout;
    assert.ok(escCtx.includes("ESCALATION"));

    // 解卡恢复进行中
    const resResolve = runNode(CLI_JS, ["verify", "resolve", "--target", dir, "--note", "已修复参数", "--json"]);
    assert.equal(resResolve.status, 0, resResolve.stderr || resResolve.stdout);
    assert.equal(JSON.parse(resResolve.stdout).state.status, "进行中");

    // 越界改动白名单外文件，即便验证命令返回 0 也直接触发 whitelist-violation 熔断
    if (!gitCheck.error && gitCheck.status === 0) {
      fs.writeFileSync(path.join(dir, "src", "forbidden.js"), "export const bad = true;\n", "utf8");
      const wlRes = runNode(CLI_JS, ["verify", "--target", dir, "--step", "S1", "--cmd", "node -e \"process.exit(0)\"", "--json"]);
      assert.equal(wlRes.status, 2);
      const wlJson = JSON.parse(wlRes.stdout);
      assert.equal(wlJson.escalated, true);
      assert.equal(wlJson.reason, "whitelist-violation");
      assert.ok(wlJson.violationFiles.includes("src/forbidden.js"));
    }
  });

  // T22 代码锚定记忆自动代谢与按路径精准召回
  test("T22 代码锚定记忆自动代谢与按路径精准召回", () => {
    const dir = path.join(tmpRoot, "t22-memory");
    assert.equal(runNode(INIT_JS, ["--target", dir]).status, 0);
    fs.mkdirSync(path.join(dir, "src", "billing"), { recursive: true });
    fs.mkdirSync(path.join(dir, "src", "auth"), { recursive: true });
    const calcFile = path.join(dir, "src", "billing", "calc.mjs");
    const authFile = path.join(dir, "src", "auth", "login.mjs");
    fs.writeFileSync(calcFile, "export function sum(a, b) { return a + b; }\n", "utf8");
    fs.writeFileSync(authFile, "export function login() { return true; }\n", "utf8");

    const save1 = runNode(CLI_JS, [
      "memory",
      "save",
      "--target",
      dir,
      "--topic",
      "billing-rule",
      "--title",
      "计费金额规范",
      "--content",
      "所有计费函数必须返回整数分。",
      "--anchors",
      "src/billing/calc.mjs#sum",
      "--triggers",
      "src/billing/**",
      "--json",
    ]);
    assert.equal(save1.status, 0, save1.stderr || save1.stdout);

    const save2 = runNode(CLI_JS, [
      "memory",
      "save",
      "--target",
      dir,
      "--topic",
      "auth-rule",
      "--title",
      "认证规则",
      "--content",
      "登录令牌有效期 15 分钟。",
      "--anchors",
      "src/auth/login.mjs",
      "--triggers",
      "src/auth/**",
      "--json",
    ]);
    assert.equal(save2.status, 0, save2.stderr || save2.stdout);

    const auditClean = JSON.parse(runNode(CLI_JS, ["memory", "audit", "--target", dir, "--json"]).stdout);
    assert.equal(auditClean.total, 2);
    assert.equal(auditClean.suspect.length, 0);

    // 删掉 sum 函数，audit --update 应把 billing-rule 标为 suspect，而 auth-rule 仍为 active
    fs.writeFileSync(calcFile, "export function total(a, b) { return a + b; }\n", "utf8");
    const auditSuspect = JSON.parse(runNode(CLI_JS, ["memory", "audit", "--target", dir, "--update", "--json"]).stdout);
    assert.equal(auditSuspect.suspect.length, 1);
    assert.equal(auditSuspect.suspect[0].topic, "billing-rule");
    assert.ok(auditSuspect.suspect[0].issues.some((i) => i.reason === "symbol-missing"));

    const ctxText = runNode(CLI_JS, ["context", "--target", dir]).stdout;
    assert.ok(ctxText.includes("MEMORY-SUSPECT"));

    // 按路径精准召回：只命中 billing-rule，绝不命中 auth-rule
    const recallJson = JSON.parse(
      runNode(CLI_JS, ["memory", "recall", "--target", dir, "--files", "src/billing/calc.mjs", "--json"]).stdout,
    );
    assert.equal(recallJson.count, 1);
    assert.equal(recallJson.matched[0].topic, "billing-rule");

    // 复核确认并更新锚点到新函数名 total 恢复 active，淘汰 auth-rule 但保留文件防止断链
    assert.equal(
      runNode(CLI_JS, ["memory", "confirm", "--target", dir, "--topic", "billing-rule", "--anchors", "src/billing/calc.mjs#total"])
        .status,
      0,
    );
    assert.equal(
      runNode(CLI_JS, ["memory", "retire", "--target", dir, "--topic", "auth-rule", "--reason", "已迁移至 SSO"]).status,
      0,
    );
    const auditAfter = JSON.parse(runNode(CLI_JS, ["memory", "audit", "--target", dir, "--json"]).stdout);
    assert.equal(auditAfter.suspect.length, 0);
    const chk = JSON.parse(runNode(CHECK_JS, ["--target", dir, "--json"]).stdout);
    assert.equal(chk.ok, true, JSON.stringify(chk.errors));
  });

  // T23 个人大脑继承、跨项目雷达、跨仓联调与 local-only 分层
  test("T23 个人大脑继承、跨项目雷达、跨仓联调与 local-only 分层", () => {
    const fakeHome = path.join(tmpRoot, "t23-home");
    assert.equal(runNode(CLI_JS, ["profile", "init", "--home", fakeHome, "--language", "zh-CN"]).status, 0);
    assert.equal(
      runNode(CLI_JS, [
        "profile",
        "set",
        "--home",
        fakeHome,
        "--add-pref",
        "统一使用 ESM 零依赖脚本",
        "--add-redline",
        "禁止绕过认证检查",
      ]).status,
      0,
    );

    const apiDir = path.join(tmpRoot, "t23-api");
    const webDir = path.join(tmpRoot, "t23-web");
    assert.equal(runNode(INIT_JS, ["--target", apiDir, "--project-id", "api-svc"]).status, 0);
    assert.equal(
      runNode(CLI_JS, ["task", "start", "--target", apiDir, "--id", "API-007", "--goal", "提供分页查询接口"]).status,
      0,
    );

    assert.equal(runNode(INIT_JS, ["--target", webDir, "--project-id", "web-app"]).status, 0);
    const webWsPath = path.join(webDir, ".awp", "workspace.json");
    const webWs = JSON.parse(fs.readFileSync(webWsPath, "utf8"));
    webWs.links = [{ id: "api-svc", path: "../t23-api", role: "backend" }];
    fs.writeFileSync(webWsPath, `${JSON.stringify(webWs, null, 2)}\n`, "utf8");

    assert.equal(runNode(CLI_JS, ["radar", "register", "--target", apiDir, "--home", fakeHome]).status, 0);
    assert.equal(runNode(CLI_JS, ["radar", "register", "--target", webDir, "--home", fakeHome]).status, 0);

    const radarJson = JSON.parse(runNode(CLI_JS, ["radar", "list", "--home", fakeHome, "--json"]).stdout);
    assert.equal(radarJson.total, 2);
    const apiEntry = radarJson.workspaces.find((w) => w.projectId === "api-svc");
    assert.ok(apiEntry && apiEntry.taskId === "API-007");

    const webCtxJson = JSON.parse(
      runNode(CLI_JS, ["context", "--target", webDir, "--home", fakeHome, "--with-links", "--json"]).stdout,
    );
    assert.ok(webCtxJson.userProfile.preferences.includes("统一使用 ESM 零依赖脚本"));
    assert.ok(webCtxJson.userProfile.redlines.includes("禁止绕过认证检查"));
    assert.equal(webCtxJson.linkedWorkspaces.length, 1);
    assert.equal(webCtxJson.linkedWorkspaces[0].taskId, "API-007");

    // 团队/个人状态分层：--local-state 写入 .git/info/exclude，排除瞬态文件但保留 PROJECT.md
    const gitCheck = spawnSync("git", ["--version"], { encoding: "utf8" });
    if (!gitCheck.error && gitCheck.status === 0) {
      const teamDir = path.join(tmpRoot, "t23-local-state");
      fs.mkdirSync(teamDir, { recursive: true });
      assert.equal(spawnSync("git", ["init"], { cwd: teamDir, encoding: "utf8" }).status, 0);
      const initLocal = JSON.parse(runNode(INIT_JS, ["--target", teamDir, "--local-state", "--json"]).stdout);
      assert.equal(initLocal.localState, "local-only");
      assert.equal(initLocal.localExcludeApplied, true);

      assert.equal(
        runNode(CLI_JS, ["task", "start", "--target", teamDir, "--id", "TEAM-1", "--goal", "测试本地状态排除"]).status,
        0,
      );
      const statusOut = spawnSync("git", ["status", "--short", "-uall"], { cwd: teamDir, encoding: "utf8" }).stdout;
      assert.equal(statusOut.includes(".awp/state.json"), false);
      assert.equal(statusOut.includes(".awp/HANDOFF.md"), false);
      assert.ok(statusOut.includes(".awp/PROJECT.md"));

      const chkTeam = JSON.parse(runNode(CHECK_JS, ["--target", teamDir, "--json"]).stdout);
      assert.equal(chkTeam.ok, true, JSON.stringify(chkTeam.errors));
    }
  });

  // T24 单文件零依赖 MCP Server stdio 握手与 7 工具链实测
  test("T24 单文件零依赖 MCP Server stdio 握手与 7 工具链实测", async () => {
    const projDir = path.join(tmpRoot, "t24-mcp-proj");
    assert.equal(runNode(INIT_JS, ["--target", projDir]).status, 0);
    const skillZip = path.join(tmpRoot, "mcp-demo-skill.zip");
    buildTestZip(skillZip, [
      {
        name: "mcp-demo/SKILL.md",
        data: "---\nname: mcp-demo-skill\ndescription: Installed via awp_skill_install MCP tool.\n---\n\n# MCP Demo\n",
      },
    ]);

    const codexCfg = runNode(CLI_JS, ["mcp", "config", "--client", "codex"]);
    assert.equal(codexCfg.status, 0);
    assert.ok(codexCfg.stdout.includes("[mcp_servers.awp]"));
    const claudeCfg = JSON.parse(runNode(CLI_JS, ["mcp", "config", "--client", "claude", "--json"]).stdout);
    assert.ok(claudeCfg.config.mcpServers.awp);

    const child = spawn(process.execPath, [CLI_JS, "mcp", "serve"], {
      cwd: REPO_ROOT,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stderrText = "";
    child.stderr.on("data", (d) => {
      stderrText += d;
    });

    const pending = new Map();
    let lineBuf = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      lineBuf += chunk;
      let idx;
      while ((idx = lineBuf.indexOf("\n")) !== -1) {
        const raw = lineBuf.slice(0, idx).trim();
        lineBuf = lineBuf.slice(idx + 1);
        if (!raw) continue;
        const msg = JSON.parse(raw);
        if (msg.id !== undefined && pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      }
    });

    function rpcCall(id, method, params = {}) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`MCP RPC 超时: id=${id} method=${method} stderr=${stderrText}`));
        }, 10000);
        pending.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });
    }

    try {
      const initMsg = await rpcCall(1, "initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "test-client", version: "1.0" },
      });
      assert.equal(initMsg.result.serverInfo.name, "awp-mcp");
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);

      const listMsg = await rpcCall(2, "tools/list", {});
      const toolNames = listMsg.result.tools.map((t) => t.name);
      for (const expected of [
        "awp_resume",
        "awp_checkpoint",
        "awp_verify",
        "awp_deadend_record",
        "awp_memory_manage",
        "awp_skill_install",
        "awp_skill_load",
      ]) {
        assert.ok(toolNames.includes(expected), `missing tool ${expected}`);
      }

      const startMsg = await rpcCall(3, "tools/call", {
        name: "awp_checkpoint",
        arguments: { target: projDir, action: "start", id: "MCP-001", goal: "通过 MCP 工具链完成全流程", steps: "步骤一" },
      });
      assert.equal(startMsg.result.isError, false, startMsg.result.content[0].text);

      const deMsg = await rpcCall(4, "tools/call", {
        name: "awp_deadend_record",
        arguments: { target: projDir, approach: "旧方案", reason: "已证伪" },
      });
      assert.equal(deMsg.result.isError, false);

      const verMsg = await rpcCall(5, "tools/call", {
        name: "awp_verify",
        arguments: { target: projDir, stepId: "S1", autoDone: true, cmd: "node -e \"console.log('MCP_VERIFIED')\"" },
      });
      assert.equal(verMsg.result.isError, false);
      assert.equal(JSON.parse(verMsg.result.content[0].text).verification.trust, "attested");

      const memMsg = await rpcCall(6, "tools/call", {
        name: "awp_memory_manage",
        arguments: { target: projDir, action: "save", topic: "mcp-note", title: "MCP 笔记", content: "MCP 工具验证通过。" },
      });
      assert.equal(memMsg.result.isError, false);

      const instMsg = await rpcCall(7, "tools/call", {
        name: "awp_skill_install",
        arguments: { target: projDir, source: skillZip },
      });
      assert.equal(instMsg.result.isError, false, instMsg.result.content[0].text);
      assert.ok(fs.existsSync(path.join(projDir, ".agents", "skills", "mcp-demo-skill", "SKILL.md")));

      const loadMsg = await rpcCall(8, "tools/call", {
        name: "awp_skill_load",
        arguments: { target: projDir, nameOrPath: "mcp-demo-skill" },
      });
      assert.equal(loadMsg.result.isError, false);
      assert.ok(loadMsg.result.content[0].text.includes("mcp-demo-skill"));

      const resumeMsg = await rpcCall(9, "tools/call", {
        name: "awp_resume",
        arguments: { target: projDir },
      });
      assert.equal(resumeMsg.result.isError, false);
      const resumeJson = JSON.parse(resumeMsg.result.content[0].text);
      assert.equal(resumeJson.taskId, "MCP-001");
      assert.equal(resumeJson.deadEnds.length, 1);
      assert.equal(resumeJson.stateSummary.doneSteps, 1);

      const exitPromise = new Promise((resolve) => child.on("close", (code) => resolve(code)));
      child.stdin.end();
      const exitCode = await exitPromise;
      assert.equal(exitCode, 0, `mcp exit=${exitCode} stderr=${stderrText}`);
    } finally {
      if (!child.killed) {
        try {
          child.kill();
        } catch {
          // Ignore cleanup error
        }
      }
    }
  });

  // T25 生命周期 Hooks 安装、模拟崩溃自动兜底恢复与卸载
  test("T25 生命周期 Hooks 安装、模拟崩溃自动兜底恢复与卸载", () => {
    const dir = path.join(tmpRoot, "t25-hooks");
    assert.equal(runNode(INIT_JS, ["--target", dir]).status, 0);

    const gitCheck = spawnSync("git", ["--version"], { encoding: "utf8" });
    if (!gitCheck.error && gitCheck.status === 0) {
      assert.equal(spawnSync("git", ["init"], { cwd: dir, encoding: "utf8" }).status, 0);
      assert.equal(spawnSync("git", ["config", "user.email", "awp@example.com"], { cwd: dir, encoding: "utf8" }).status, 0);
      assert.equal(spawnSync("git", ["config", "user.name", "AWP Test"], { cwd: dir, encoding: "utf8" }).status, 0);
      fs.writeFileSync(path.join(dir, "base.txt"), "init\n", "utf8");
      assert.equal(spawnSync("git", ["add", "-A"], { cwd: dir, encoding: "utf8" }).status, 0);
      assert.equal(spawnSync("git", ["commit", "-m", "init"], { cwd: dir, encoding: "utf8" }).status, 0);
    }

    // 预设 .claude/settings.json 保留用户自定义配置
    const claudeSettingsPath = path.join(dir, ".claude", "settings.json");
    fs.mkdirSync(path.dirname(claudeSettingsPath), { recursive: true });
    fs.writeFileSync(claudeSettingsPath, JSON.stringify({ customFlag: true }, null, 2) + "\n", "utf8");

    const instRes = runNode(CLI_JS, ["hooks", "install", "--client", "all", "--target", dir, "--json"]);
    assert.equal(instRes.status, 0, instRes.stderr || instRes.stdout);
    const claudeAfter = JSON.parse(fs.readFileSync(claudeSettingsPath, "utf8"));
    assert.equal(claudeAfter.customFlag, true);
    assert.ok(Array.isArray(claudeAfter.hooks.SessionStart) && claudeAfter.hooks.SessionStart.length === 1);
    assert.ok(Array.isArray(claudeAfter.hooks.Stop) && claudeAfter.hooks.Stop.length === 1);
    assert.ok(fs.existsSync(path.join(dir, ".cursor", "hooks.json")));

    const stRes = JSON.parse(runNode(CLI_JS, ["hooks", "status", "--client", "all", "--target", dir, "--json"]).stdout);
    assert.ok(stRes.results.every((r) => r.status === "installed"));

    // 开启任务并新建未写入交接的代码文件，模拟中途退出触发 stop hook 自动兜底
    assert.equal(runNode(CLI_JS, ["task", "start", "--target", dir, "--id", "HK-001", "--goal", "Hooks 兜底"]).status, 0);
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    fs.writeFileSync(path.join(dir, "src", "wip.mjs"), "export const wip = 1;\n", "utf8");

    const stopRes = runNode(CLI_JS, ["hooks", "run", "stop", "--target", dir, "--json"]);
    assert.equal(stopRes.status, 0, stopRes.stderr || stopRes.stdout);
    const stopJson = JSON.parse(stopRes.stdout);
    assert.equal(stopJson.handoffRefreshed, true);
    assert.ok(stopJson.changedFilesCount >= 1);
    assert.ok(fs.readFileSync(path.join(dir, ".awp", "HANDOFF.md"), "utf8").includes("src/wip.mjs"));
    assert.ok(fs.readFileSync(path.join(dir, ".awp", "journal.jsonl"), "utf8").includes("hook.auto_snapshot"));

    if (!gitCheck.error && gitCheck.status === 0) {
      assert.ok(stopJson.checkpointId);
      const cpList = JSON.parse(runNode(CLI_JS, ["checkpoint", "list", "--target", dir, "--json"]).stdout);
      assert.ok(cpList.count >= 1);
    }

    const ssRes = JSON.parse(runNode(CLI_JS, ["hooks", "run", "session-start", "--target", dir, "--json"]).stdout);
    assert.equal(ssRes.taskId, "HK-001");

    // 卸载 Hooks 后用户原有 customFlag 仍完整保留
    const uninstRes = JSON.parse(runNode(CLI_JS, ["hooks", "uninstall", "--client", "all", "--target", dir, "--json"]).stdout);
    assert.ok(uninstRes.results.every((r) => r.status === "uninstalled"));
    const claudeClean = JSON.parse(fs.readFileSync(claudeSettingsPath, "utf8"));
    assert.equal(claudeClean.customFlag, true);
    assert.equal(claudeClean.hooks, undefined);
  });

  // T26 一条命令全套启动与 Node.js LTS 缺失降级提示
  test("T26 一条命令全套启动与 Node.js LTS 缺失降级提示", async () => {
    const fullDir = path.join(tmpRoot, "t26-full-bootstrap");
    const claudeDir = path.join(fullDir, ".claude");
    const cursorDir = path.join(fullDir, ".cursor");
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.mkdirSync(cursorDir, { recursive: true });
    fs.writeFileSync(path.join(claudeDir, "settings.json"), JSON.stringify({ userCustom: 42 }, null, 2) + "\n", "utf8");

    const r1 = JSON.parse(
      runNode(INIT_JS, ["--target", fullDir, "--copy-skill", "--auto-hooks", "--json"]).stdout,
    );
    assert.equal(r1.mode, "init");
    assert.equal(r1.mcpScript, ".agents/skills/awp/scripts/mcp.mjs");
    assert.ok(fs.existsSync(path.join(fullDir, ".agents", "skills", "awp", "scripts", "mcp.mjs")));
    assert.ok(r1.adapters.created.includes("CLAUDE.md"));
    assert.ok(r1.adapters.created.includes(".cursor/rules/awp.mdc"));
    assert.ok(r1.hooks.installed.includes("claude"));
    assert.ok(r1.hooks.installed.includes("cursor"));
    assert.equal(JSON.parse(fs.readFileSync(path.join(claudeDir, "settings.json"), "utf8")).userCustom, 42);

    const chk1 = JSON.parse(runNode(CHECK_JS, ["--target", fullDir, "--json"]).stdout);
    assert.equal(chk1.ok, true, JSON.stringify(chk1.errors));

    // 二次重跑同一条命令，无损进入 upgrade 且零新增/零重复写入
    const snap = snapshotFiles(fullDir);
    await sleep(1100);
    const r2 = JSON.parse(
      runNode(INIT_JS, ["--target", fullDir, "--copy-skill", "--auto-hooks", "--json"]).stdout,
    );
    assert.equal(r2.mode, "upgrade");
    assert.equal(r2.created.length, 0);
    assert.equal(r2.updated.length, 0);
    assert.ok(r2.hooks.kept.includes("claude"));
    assert.ok(r2.hooks.kept.includes("cursor"));
    assert.deepEqual(snapshotFiles(fullDir), snap);

    // 无 Node / 降级路径验证：应明确提示安装 Node.js 官方 LTS 且顺利完成基础初始化
    const fallbackDir = path.join(tmpRoot, "t26-lts-prompt");
    if (process.platform === "win32") {
      const initPs1 = path.join(SCRIPTS_DIR, "init.ps1");
      const rPs = spawnSync(
        "powershell",
        ["-ExecutionPolicy", "Bypass", "-File", initPs1, "-NoNode", "-Target", fallbackDir],
        { encoding: "utf8" },
      );
      assert.equal(rPs.status, 0, rPs.stderr || rPs.stdout);
      assert.ok(rPs.stdout.includes("https://nodejs.org/"));
      assert.ok(rPs.stdout.includes("LTS"));
    } else {
      const initSh = path.join(SCRIPTS_DIR, "init.sh");
      const rSh = spawnSync("sh", [initSh, "--no-node", "--target", fallbackDir], { encoding: "utf8" });
      assert.equal(rSh.status, 0, rSh.stderr || rSh.stdout);
      assert.ok(rSh.stdout.includes("https://nodejs.org/"));
      assert.ok(rSh.stdout.includes("LTS"));
    }
    const chkFallback = JSON.parse(runNode(CHECK_JS, ["--target", fallbackDir, "--json"]).stdout);
    assert.equal(chkFallback.ok, true, JSON.stringify(chkFallback.errors));
  });

  // T27 一条命令自动写入项目级 MCP 配置与重启自动拉起实测
  test("T27 一条命令自动写入项目级 MCP 配置与重启自动拉起实测", async () => {
    const dir = path.join(tmpRoot, "t27-auto-mcp");
    fs.mkdirSync(path.join(dir, ".codex"), { recursive: true });
    fs.mkdirSync(path.join(dir, ".cursor"), { recursive: true });
    const mcpJsonPath = path.join(dir, ".mcp.json");
    const codexTomlPath = path.join(dir, ".codex", "config.toml");
    const cursorMcpPath = path.join(dir, ".cursor", "mcp.json");

    fs.writeFileSync(
      mcpJsonPath,
      JSON.stringify({ mcpServers: { other: { command: "echo", args: ["hi"] } } }, null, 2) + "\n",
      "utf8",
    );
    fs.writeFileSync(codexTomlPath, 'model = "gpt-5"\n', "utf8");

    const r1 = JSON.parse(
      runNode(INIT_JS, ["--target", dir, "--copy-skill", "--auto-hooks", "--auto-mcp", "--json"]).stdout,
    );
    assert.ok(r1.mcp.installed.includes("codex"));
    assert.ok(r1.mcp.installed.includes("claude"));
    assert.ok(r1.mcp.installed.includes("cursor"));

    const mcpCfg = JSON.parse(fs.readFileSync(mcpJsonPath, "utf8"));
    assert.deepEqual(mcpCfg.mcpServers.other, { command: "echo", args: ["hi"] });
    assert.ok(mcpCfg.mcpServers.awp && mcpCfg.mcpServers.awp.command === "node");
    const expectedMcpScript = ".agents/skills/awp/scripts/mcp.mjs";
    assert.equal(mcpCfg.mcpServers.awp.args[0], expectedMcpScript);

    const codexToml = fs.readFileSync(codexTomlPath, "utf8");
    assert.ok(codexToml.includes('model = "gpt-5"'));
    assert.ok(codexToml.includes("[mcp_servers.awp]"));
    assert.ok(codexToml.includes(expectedMcpScript));
    assert.ok(fs.existsSync(cursorMcpPath));

    const stJson = JSON.parse(runNode(CLI_JS, ["mcp", "status", "--client", "all", "--target", dir, "--json"]).stdout);
    assert.ok(stJson.results.every((r) => r.status === "installed"));

    // 真实模拟关机重启：直接按 .mcp.json 里的 command + args 拉起子进程并完成 initialize 握手
    const child = spawn(mcpCfg.mcpServers.awp.command, mcpCfg.mcpServers.awp.args, {
      cwd: dir,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const initReply = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("T27 MCP 拉起超时")), 10000);
      let buf = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        buf += chunk;
        const nl = buf.indexOf("\n");
        if (nl !== -1) {
          clearTimeout(timer);
          resolve(JSON.parse(buf.slice(0, nl).trim()));
        }
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } })}\n`);
    });
    assert.equal(initReply.result.serverInfo.name, "awp-mcp");
    const exitPromise = new Promise((resolve) => child.on("close", (code) => resolve(code)));
    child.stdin.end();
    assert.equal(await exitPromise, 0);

    // 二次重跑同一条初始化命令严格零写入幂等
    const snap = snapshotFiles(dir);
    await sleep(1100);
    const r2 = JSON.parse(
      runNode(INIT_JS, ["--target", dir, "--copy-skill", "--auto-hooks", "--auto-mcp", "--json"]).stdout,
    );
    assert.equal(r2.mode, "upgrade");
    assert.equal(r2.created.length, 0);
    assert.equal(r2.updated.length, 0);
    assert.ok(r2.mcp.kept.includes("codex"));
    assert.ok(r2.mcp.kept.includes("claude"));
    assert.ok(r2.mcp.kept.includes("cursor"));
    assert.deepEqual(snapshotFiles(dir), snap);

    // 精准卸载 AWP MCP，保留用户 other 与 model = "gpt-5"
    const uninst = JSON.parse(runNode(CLI_JS, ["mcp", "uninstall", "--client", "all", "--target", dir, "--json"]).stdout);
    assert.ok(uninst.results.every((r) => r.status === "uninstalled"));
    const mcpClean = JSON.parse(fs.readFileSync(mcpJsonPath, "utf8"));
    assert.deepEqual(mcpClean.mcpServers.other, { command: "echo", args: ["hi"] });
    assert.equal(mcpClean.mcpServers.awp, undefined);
    const tomlClean = fs.readFileSync(codexTomlPath, "utf8");
    assert.ok(tomlClean.includes('model = "gpt-5"'));
    assert.equal(tomlClean.includes("[mcp_servers.awp]"), false);
  });

  // T28 双真相源防覆盖、步骤级白名单基线、task complete 拦截与归档轮转
  test("T28 双真相源防覆盖、步骤级白名单基线、task complete 拦截与归档轮转", () => {
    const dir = path.join(tmpRoot, "t28-kernel-hardening");
    assert.equal(runNode(INIT_JS, ["--target", dir]).status, 0);

    const gitCheck = spawnSync("git", ["--version"], { encoding: "utf8" });
    if (!gitCheck.error && gitCheck.status === 0) {
      assert.equal(spawnSync("git", ["init"], { cwd: dir, encoding: "utf8" }).status, 0);
      assert.equal(spawnSync("git", ["config", "user.email", "awp@example.com"], { cwd: dir, encoding: "utf8" }).status, 0);
      assert.equal(spawnSync("git", ["config", "user.name", "AWP Test"], { cwd: dir, encoding: "utf8" }).status, 0);
      fs.mkdirSync(path.join(dir, "src"), { recursive: true });
      fs.writeFileSync(path.join(dir, "src", "a.js"), "export const a = 1;\n", "utf8");
      fs.writeFileSync(path.join(dir, "src", "b.js"), "export const b = 1;\n", "utf8");
      assert.equal(spawnSync("git", ["add", "-A"], { cwd: dir, encoding: "utf8" }).status, 0);
      assert.equal(spawnSync("git", ["commit", "-m", "init"], { cwd: dir, encoding: "utf8" }).status, 0);
    }

    assert.equal(runNode(CLI_JS, ["task", "start", "--target", dir, "--id", "HARD-01", "--goal", "测试内核闭环加固"]).status, 0);
    const planPayload = JSON.stringify([
      { id: "S1", title: "改动 src/a.js", filesWhitelist: ["src/a.js"] },
      { id: "S2", title: "仅允许改动 src/b.js", filesWhitelist: ["src/b.js"] },
    ]);
    assert.equal(runNode(CLI_JS, ["task", "plan", "--target", dir, "--steps-json", planPayload]).status, 0);

    // 1. 双真相源防覆盖：外部手改 HANDOFF.md 后，stop hook 不得覆写手改内容并记入 drift
    const handoffPath = path.join(dir, ".awp", "HANDOFF.md");
    const handEdited = `${fs.readFileSync(handoffPath, "utf8").trimEnd()}\n<!-- MANUAL_NOTE_KEEP -->\n`;
    fs.writeFileSync(handoffPath, handEdited, "utf8");
    const syncRes = JSON.parse(runNode(CLI_JS, ["task", "sync", "--target", dir, "--json"]).stdout);
    assert.equal(syncRes.driftDetected, true);
    assert.ok(syncRes.driftedFiles.includes(".awp/HANDOFF.md"));

    const stopRes = JSON.parse(runNode(CLI_JS, ["hooks", "run", "stop", "--target", dir, "--json"]).stdout);
    assert.equal(stopRes.driftDetected, true);
    assert.equal(stopRes.handoffRefreshed, false);
    assert.ok(fs.readFileSync(handoffPath, "utf8").includes("MANUAL_NOTE_KEEP"));
    assert.ok(fs.readFileSync(path.join(dir, ".awp", "journal.jsonl"), "utf8").includes("render.drift_detected"));

    // 2. 步骤级白名单基线：S1 合法改 src/a.js（不 commit），进入 S2 后改 src/b.js 不误报，改 src/c.js 精准拦截
    if (!gitCheck.error && gitCheck.status === 0) {
      assert.equal(runNode(CLI_JS, ["task", "step", "--target", dir, "--id", "S1", "--status", "in_progress"]).status, 0);
      fs.writeFileSync(path.join(dir, "src", "a.js"), "export const a = 2;\n", "utf8");
      assert.equal(
        runNode(CLI_JS, ["verify", "--target", dir, "--step", "S1", "--auto-done", "--cmd", "node -e \"console.log('S1_OK')\""]).status,
        0,
      );

      assert.equal(runNode(CLI_JS, ["task", "step", "--target", dir, "--id", "S2", "--status", "in_progress"]).status, 0);
      fs.writeFileSync(path.join(dir, "src", "b.js"), "export const b = 2;\n", "utf8");
      const s2Ok = runNode(CLI_JS, [
        "verify",
        "--target",
        dir,
        "--step",
        "S2",
        "--auto-done",
        "--cmd",
        "node -e \"console.log('S2_OK')\"",
        "--json",
      ]);
      assert.equal(s2Ok.status, 0, s2Ok.stderr || s2Ok.stdout);

      // 未重验先改动 src/b.js，使证据变为 stale，验证 task complete 默认拦截
      fs.writeFileSync(path.join(dir, "src", "b.js"), "export const b = 3;\n", "utf8");
      const staleComplete = runNode(CLI_JS, ["task", "complete", "--target", dir]);
      assert.notEqual(staleComplete.status, 0);

      // 重验通过后即可完成
      assert.equal(
        runNode(CLI_JS, ["verify", "--target", dir, "--step", "S2", "--auto-done", "--cmd", "node -e \"console.log('S2_REVERIFIED')\""])
          .status,
        0,
      );

      // 在 S2 新增未授权文件 src/c.js，仍精准触发 whitelist-violation
      fs.writeFileSync(path.join(dir, "src", "c.js"), "export const c = 1;\n", "utf8");
      const s2Bad = runNode(CLI_JS, ["verify", "--target", dir, "--step", "S2", "--cmd", "node -e \"process.exit(0)\"", "--json"]);
      assert.equal(s2Bad.status, 2);
      assert.equal(JSON.parse(s2Bad.stdout).reason, "whitelist-violation");
      fs.unlinkSync(path.join(dir, "src", "c.js"));
      assert.equal(runNode(CLI_JS, ["verify", "resolve", "--target", dir, "--note", "已移除越界文件"]).status, 0);
      assert.equal(
        runNode(CLI_JS, ["verify", "--target", dir, "--step", "S2", "--auto-done", "--cmd", "node -e \"console.log('FINAL_OK')\""]).status,
        0,
      );
    }

    assert.equal(runNode(CLI_JS, ["task", "complete", "--target", dir, "--strict"]).status, 0);

    // 3. 归档日志轮转：局部 dead-end 与 journal 归档并清空，global dead-end 跨任务保留
    assert.equal(
      runNode(CLI_JS, ["deadend", "add", "--target", dir, "--approach", "局部坑", "--reason", "仅本任务"]).status,
      0,
    );
    assert.equal(
      runNode(CLI_JS, ["deadend", "add", "--target", dir, "--approach", "全局坑", "--reason", "跨任务注意", "--global"]).status,
      0,
    );
    assert.equal(runNode(ARCHIVE_JS, ["--target", dir, "--reset"]).status, 0);
    assert.equal(fs.existsSync(path.join(dir, ".awp", "journal.jsonl")), false);
    const remainingDe = fs.readFileSync(path.join(dir, ".awp", "dead-ends.jsonl"), "utf8");
    assert.ok(remainingDe.includes("全局坑"));
    assert.equal(remainingDe.includes("局部坑"), false);
  });

  // T29 记忆引擎升级（分类、smart 符号防误报、append/patch、预算召回与 consolidate）
  test("T29 记忆引擎升级（分类、smart 符号防误报、append/patch、预算召回与 consolidate）", () => {
    const dir = path.join(tmpRoot, "t29-memory-v2");
    assert.equal(runNode(INIT_JS, ["--target", dir]).status, 0);
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    const svcFile = path.join(dir, "src", "svc.mjs");
    fs.writeFileSync(svcFile, "export function coreFn() { return 1; }\n", "utf8");

    const saveRes = JSON.parse(
      runNode(CLI_JS, [
        "memory",
        "save",
        "--target",
        dir,
        "--topic",
        "svc-feedback",
        "--title",
        "服务核心纠偏",
        "--type",
        "feedback",
        "--anchor-mode",
        "smart",
        "--content",
        "保留幂等键校验，不可跳过。",
        "--anchors",
        "src/svc.mjs#coreFn",
        "--triggers",
        "src/**",
        "--json",
      ]).stdout,
    );
    assert.equal(saveRes.meta.type, "feedback");

    // smart 模式下仅追加无关注释或辅助函数，不应误报 suspect
    fs.writeFileSync(svcFile, "// extra comment\nexport function coreFn() { return 1; }\nexport function helper() { return 2; }\n", "utf8");
    const smartAudit = JSON.parse(runNode(CLI_JS, ["memory", "audit", "--target", dir, "--json"]).stdout);
    assert.equal(smartAudit.suspect.length, 0);

    // append 与 patch 增量更新不丢失原正文
    assert.equal(
      runNode(CLI_JS, ["memory", "append", "--target", dir, "--topic", "svc-feedback", "--content", "补充：超时重试需带退避。"]).status,
      0,
    );
    assert.equal(
      runNode(CLI_JS, [
        "memory",
        "patch",
        "--target",
        dir,
        "--topic",
        "svc-feedback",
        "--old",
        "不可跳过。",
        "--new",
        "禁止绕过。",
      ]).status,
      0,
    );
    const memBody = fs.readFileSync(path.join(dir, ".awp", "memory", "svc-feedback.md"), "utf8");
    assert.ok(memBody.includes("禁止绕过。"));
    assert.ok(memBody.includes("补充：超时重试需带退避。"));

    // 预算截断召回与正文关键词检索
    assert.equal(
      runNode(CLI_JS, [
        "memory",
        "save",
        "--target",
        dir,
        "--topic",
        "long-note",
        "--title",
        "超长说明",
        "--content",
        `关键信号：RETRY_TOKEN ${"X".repeat(600)}`,
        "--triggers",
        "src/**",
      ]).status,
      0,
    );
    const recallBudget = JSON.parse(
      runNode(CLI_JS, ["memory", "recall", "--target", dir, "--query", "RETRY_TOKEN", "--budget", "120", "--json"]).stdout,
    );
    assert.equal(recallBudget.truncated, true);
    assert.ok(recallBudget.usedChars <= 120);

    // INDEX.md 重复清理与遗漏记忆补登（consolidate --apply）
    const orphanPath = path.join(dir, ".awp", "memory", "orphan.md");
    fs.writeFileSync(orphanPath, "---\ntitle: \"遗漏条目\"\nstatus: active\ntriggers:\n  - src/**\n---\n\n# 遗漏条目\n\n待补索引。\n", "utf8");
    const idxPath = path.join(dir, ".awp", "memory", "INDEX.md");
    const dupLine = "- [服务核心纠偏](svc-feedback.md) · 涉及 src/** 时读取";
    fs.writeFileSync(idxPath, `${fs.readFileSync(idxPath, "utf8").trimEnd()}\n${dupLine}\n`, "utf8");

    const consRes = JSON.parse(runNode(CLI_JS, ["memory", "consolidate", "--target", dir, "--apply", "--json"]).stdout);
    assert.equal(consRes.applied, true);
    assert.equal(consRes.duplicateIndexLines.length, 1);
    assert.equal(consRes.unindexedActive.length, 1);
    assert.ok(fs.readFileSync(idxPath, "utf8").includes("(orphan.md)"));

    // INDEX.md 超 200 行时冷启动自动硬截断，check 给出 warning
    const bigLines = ["# 长期记忆索引", ...Array.from({ length: 210 }, (_, i) => `- 占位条目 ${i}`)].join("\n") + "\n";
    fs.writeFileSync(idxPath, bigLines, "utf8");
    const ctxBig = JSON.parse(runNode(CLI_JS, ["context", "--target", dir, "--json"]).stdout);
    assert.equal(ctxBig.memoryIndexTruncated, true);
    assert.ok(ctxBig.sections && ctxBig.sections.static && ctxBig.sections.dynamic);
    const chkWarn = JSON.parse(runNode(CHECK_JS, ["--target", dir, "--json"]).stdout);
    assert.equal(chkWarn.ok, true);
    assert.ok(chkWarn.warnings.some((w) => w.includes("200")));
  });

  // T30 Hooks 升级（跨机相对路径、SessionStart 注入、Stop 智能去重、PreCompact 与 PreToolUse 拦截）
  test("T30 Hooks 升级（跨机相对路径、SessionStart 注入、Stop 智能去重、PreCompact 与 PreToolUse 拦截）", () => {
    const dir = path.join(tmpRoot, "t30-hooks-v2");
    fs.mkdirSync(path.join(dir, ".claude"), { recursive: true });
    fs.mkdirSync(path.join(dir, ".cursor"), { recursive: true });

    const rInit = JSON.parse(runNode(INIT_JS, ["--target", dir, "--copy-skill", "--auto-hooks", "--json"]).stdout);
    assert.ok(rInit.hooks.installed.includes("claude"));
    const claudeCfg = JSON.parse(fs.readFileSync(path.join(dir, ".claude", "settings.json"), "utf8"));
    const ssCmd = claudeCfg.hooks.SessionStart[0].hooks[0].command;
    assert.ok(ssCmd.includes('".agents/skills/awp/scripts/hooks.mjs"'));
    assert.ok(claudeCfg.hooks.PreCompact && claudeCfg.hooks.PreCompact.length === 1);
    assert.ok(claudeCfg.hooks.PreToolUse && claudeCfg.hooks.PreToolUse.length === 1);

    // 配置 safetyGates 与带白名单任务
    const wsPath = path.join(dir, ".awp", "workspace.json");
    const ws = JSON.parse(fs.readFileSync(wsPath, "utf8"));
    ws.safetyGates = ["git push --force", "DROP TABLE"];
    fs.writeFileSync(wsPath, `${JSON.stringify(ws, null, 2)}\n`, "utf8");

    assert.equal(runNode(CLI_JS, ["task", "start", "--target", dir, "--id", "HK2-01", "--goal", "测试 Hooks v2"]).status, 0);
    const plan = JSON.stringify([{ id: "S1", title: "仅改 allowed", status: "in_progress", filesWhitelist: ["src/ok.js"] }]);
    assert.equal(runNode(CLI_JS, ["task", "plan", "--target", dir, "--steps-json", plan]).status, 0);
    assert.equal(
      runNode(CLI_JS, ["deadend", "add", "--target", dir, "--approach", "绕过网关", "--reason", "测试会失败", "--avoid", "勿绕过"]).status,
      0,
    );

    // SessionStart 注入真实 deadEnds 上下文
    const ssOut = JSON.parse(runNode(CLI_JS, ["hooks", "run", "session-start", "--target", dir, "--json"]).stdout);
    assert.ok(ssOut.additionalContext.includes("绕过网关"));
    assert.equal(ssOut.hookSpecificOutput.hookEventName, "SessionStart");

    // Stop 连续运行两次且代码树未变：第二次跳过冗余快照
    const stop1 = JSON.parse(runNode(CLI_JS, ["hooks", "run", "stop", "--target", dir, "--json"]).stdout);
    assert.equal(stop1.skippedSnapshot, null);
    const stop2 = JSON.parse(runNode(CLI_JS, ["hooks", "run", "stop", "--target", dir, "--json"]).stdout);
    assert.equal(stop2.skippedSnapshot, "unchanged-tree");

    // PreCompact 生成压缩前摘要
    const pcOut = JSON.parse(runNode(CLI_JS, ["hooks", "run", "pre-compact", "--target", dir, "--json"]).stdout);
    assert.ok(pcOut.compactSummary.includes("HK2-01"));
    assert.equal(pcOut.hookSpecificOutput.hookEventName, "PreCompact");

    // PreToolUse 白名单放行与越界拦截（退出码 2）
    const allowFile = runNode(CLI_JS, ["hooks", "run", "pre-tool", "--target", dir, "--file", "src/ok.js", "--json"]);
    assert.equal(allowFile.status, 0);
    assert.equal(JSON.parse(allowFile.stdout).allowed, true);

    const denyFile = runNode(CLI_JS, ["hooks", "run", "pre-tool", "--target", dir, "--file", "src/other.js", "--json"]);
    assert.equal(denyFile.status, 2);
    assert.equal(JSON.parse(denyFile.stdout).reason, "whitelist-violation");

    const denyGate = runNode(CLI_JS, ["hooks", "run", "pre-tool", "--target", dir, "--cmd", "git push --force origin main", "--json"]);
    assert.equal(denyGate.status, 2);
    assert.equal(JSON.parse(denyGate.stdout).reason, "safety-gate");
  });

  // T31 MCP v1.1.0 进程内直调、resources/*、prompts/* 与记忆新动作实测
  test("T31 MCP v1.1.0 进程内直调、resources/*、prompts/* 与记忆新动作实测", async () => {
    const dir = path.join(tmpRoot, "t31-mcp-v2");
    assert.equal(runNode(INIT_JS, ["--target", dir]).status, 0);
    assert.equal(runNode(CLI_JS, ["task", "start", "--target", dir, "--id", "MCP2-01", "--goal", "测试 MCP v1.1.0 能力"]).status, 0);
    assert.equal(
      runNode(CLI_JS, ["deadend", "add", "--target", dir, "--approach", "暴力覆盖", "--reason", "丢失数据", "--global"]).status,
      0,
    );

    const child = spawn(process.execPath, [CLI_JS, "mcp", "serve"], {
      cwd: dir,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stderrText = "";
    child.stderr.on("data", (d) => {
      stderrText += d;
    });

    const pending = new Map();
    let lineBuf = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      lineBuf += chunk;
      let idx;
      while ((idx = lineBuf.indexOf("\n")) !== -1) {
        const raw = lineBuf.slice(0, idx).trim();
        lineBuf = lineBuf.slice(idx + 1);
        if (!raw) continue;
        const msg = JSON.parse(raw);
        if (msg.id !== undefined && pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      }
    });

    function rpcCall(id, method, params = {}) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`T31 MCP 超时: id=${id} method=${method} stderr=${stderrText}`));
        }, 10000);
        pending.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });
    }

    try {
      const initMsg = await rpcCall(1, "initialize", { protocolVersion: "2024-11-05" });
      assert.equal(initMsg.result.serverInfo.version, "1.3.0");
      assert.ok(initMsg.result.capabilities.resources);
      assert.ok(initMsg.result.capabilities.prompts);

      const resList = await rpcCall(2, "resources/list", {});
      const uris = resList.result.resources.map((r) => r.uri);
      assert.ok(uris.includes("awp://context"));
      assert.ok(uris.includes("awp://deadends"));

      const resCtx = await rpcCall(3, "resources/read", { uri: "awp://context" });
      assert.equal(JSON.parse(resCtx.result.contents[0].text).taskId, "MCP2-01");

      const promptList = await rpcCall(4, "prompts/list", {});
      assert.ok(promptList.result.prompts.some((p) => p.name === "awp_resume_session"));
      const promptGet = await rpcCall(5, "prompts/get", { name: "awp_resume_session", arguments: { target: dir } });
      assert.ok(promptGet.result.messages[0].content.text.includes("暴力覆盖"));

      // awp_memory_manage 新动作：save -> append -> patch -> consolidate
      const m1 = await rpcCall(6, "tools/call", {
        name: "awp_memory_manage",
        arguments: { target: dir, action: "save", topic: "arch", title: "架构", type: "decision", content: "初始内容 A" },
      });
      assert.equal(m1.result.isError, false, m1.result.content[0].text);

      const m2 = await rpcCall(7, "tools/call", {
        name: "awp_memory_manage",
        arguments: { target: dir, action: "append", topic: "arch", content: "追加内容 B" },
      });
      assert.equal(m2.result.isError, false, m2.result.content[0].text);

      const m3 = await rpcCall(8, "tools/call", {
        name: "awp_memory_manage",
        arguments: { target: dir, action: "patch", topic: "arch", oldText: "初始内容 A", newText: "修正内容 A" },
      });
      assert.equal(m3.result.isError, false, m3.result.content[0].text);

      const m4 = await rpcCall(9, "tools/call", {
        name: "awp_memory_manage",
        arguments: { target: dir, action: "consolidate", apply: true },
      });
      assert.equal(m4.result.isError, false, m4.result.content[0].text);
      assert.ok(JSON.parse(m4.result.content[0].text).promotionCandidates.length >= 1);

      const exitPromise = new Promise((resolve) => child.on("close", (code) => resolve(code)));
      child.stdin.end();
      assert.equal(await exitPromise, 0);
    } finally {
      if (!child.killed) {
        try {
          child.kill();
        } catch {
          // Ignore cleanup error
        }
      }
    }
  });

  // T32 动态风险热力图计分、14 天自然衰减、L1/L2 动态拦截与 ack 防死锁
  test("T32 动态风险热力图计分、14 天自然衰减、L1/L2 动态拦截与 ack 防死锁", () => {
    const dir = path.join(tmpRoot, "t32-risk-heatmap");
    const fakeHome = path.join(tmpRoot, "t32-home");
    assert.equal(runNode(INIT_JS, ["--target", dir]).status, 0);

    const gitCheck = spawnSync("git", ["--version"], { encoding: "utf8" });
    if (!gitCheck.error && gitCheck.status === 0) {
      assert.equal(spawnSync("git", ["init"], { cwd: dir, encoding: "utf8" }).status, 0);
      assert.equal(spawnSync("git", ["config", "user.email", "awp@example.com"], { cwd: dir, encoding: "utf8" }).status, 0);
      assert.equal(spawnSync("git", ["config", "user.name", "AWP Test"], { cwd: dir, encoding: "utf8" }).status, 0);
      fs.mkdirSync(path.join(dir, "src", "auth"), { recursive: true });
      fs.writeFileSync(path.join(dir, "src", "auth", "login.mjs"), "export const v = 1;\n", "utf8");
      assert.equal(spawnSync("git", ["add", "-A"], { cwd: dir, encoding: "utf8" }).status, 0);
      assert.equal(spawnSync("git", ["commit", "-m", "init"], { cwd: dir, encoding: "utf8" }).status, 0);
    }

    assert.equal(runNode(CLI_JS, ["task", "start", "--target", dir, "--id", "EVO-32", "--goal", "测试动态边界"]).status, 0);

    // 1. 累积到 L1（3分：user.boundary=+3 或 deadend=+2 + verify.fail=+1）
    assert.equal(
      runNode(CLI_JS, [
        "evolve",
        "signal",
        "--target",
        dir,
        "--home",
        fakeHome,
        "--kind",
        "deadend.recorded",
        "--files",
        "src/auth/login.mjs",
        "--summary",
        "JWT 过期未校验",
      ]).status,
      0,
    );
    assert.equal(
      runNode(CLI_JS, [
        "evolve",
        "signal",
        "--target",
        dir,
        "--home",
        fakeHome,
        "--kind",
        "verify.fail",
        "--files",
        "src/auth/login.mjs",
        "--summary",
        "auth test failed",
      ]).status,
      0,
    );

    const l1Res = runNode(CLI_JS, ["hooks", "run", "pre-tool", "--target", dir, "--file", "src/auth/token.mjs", "--json"]);
    assert.equal(l1Res.status, 0, l1Res.stderr || l1Res.stdout);
    const l1Json = JSON.parse(l1Res.stdout);
    assert.equal(l1Json.allowed, true);
    assert.equal(l1Json.riskLevel, "L1");
    assert.ok(l1Json.caution && l1Json.caution.riskScore >= 3);

    // 2. 继续累积到 L2（+3 => 6分），触发 evolution-boundary-guard 拦截（退出码 2）
    assert.equal(
      runNode(CLI_JS, [
        "evolve",
        "signal",
        "--target",
        dir,
        "--home",
        fakeHome,
        "--kind",
        "checkpoint.restore",
        "--files",
        "src/auth/login.mjs",
        "--summary",
        "回滚 auth 改动",
      ]).status,
      0,
    );

    const l2Res = runNode(CLI_JS, ["hooks", "run", "pre-tool", "--target", dir, "--file", "src/auth/token.mjs", "--json"]);
    assert.equal(l2Res.status, 2);
    const l2Json = JSON.parse(l2Res.stdout);
    assert.equal(l2Json.allowed, false);
    assert.equal(l2Json.reason, "evolution-boundary-guard");
    assert.equal(l2Json.riskLevel, "L2");

    // 3. ack 临时放行防死锁
    const ackRes = JSON.parse(
      runNode(CLI_JS, ["evolve", "ack", "--target", dir, "--scope", "src/auth", "--reason", "用户已确认重构范围", "--json"]).stdout,
    );
    assert.equal(ackRes.ok, true);
    const ackedRes = runNode(CLI_JS, ["hooks", "run", "pre-tool", "--target", dir, "--file", "src/auth/token.mjs", "--json"]);
    assert.equal(ackedRes.status, 0);
    assert.equal(JSON.parse(ackedRes.stdout).riskLevel, "L2-acked");

    // 4. 14 天后自然半衰期衰减：6 分 -> 3 分（L1）；28 天后 -> 1.5 分（L0）
    const future28d = new Date(Date.now() + 29 * 24 * 60 * 60 * 1000).toISOString();
    const decayedStatus = JSON.parse(
      runNode(CLI_JS, ["evolve", "status", "--target", dir, "--home", fakeHome, "--now", future28d, "--json"]).stdout,
    );
    const authScope = decayedStatus.allScopes.find((s) => s.scope === "src/auth");
    assert.ok(authScope && authScope.level === "L0", JSON.stringify(authScope));
  });

  // T33 不可变宪章硬拦截、提案审批自动落盘与可逆回滚
  test("T33 不可变宪章硬拦截、提案审批自动落盘与可逆回滚", async () => {
    const dir = path.join(tmpRoot, "t33-constitution");
    const fakeHome = path.join(tmpRoot, "t33-home");
    assert.equal(runNode(INIT_JS, ["--target", dir]).status, 0);

    const { validateAgainstConstitution } = await import(
      new URL("../.agents/skills/awp/scripts/evolve.mjs", import.meta.url).href
    );

    // C1 禁止弱化边界
    const c1 = validateAgainstConstitution({
      action: "remove-gate",
      summary: "移除 safetyGates",
      patchText: "禁用 verify 校验",
      evidenceRefs: ["SIG-1"],
    });
    assert.equal(c1.ok, false);
    assert.ok(c1.violations.some((v) => v.startsWith("C1")));

    // C2 禁止改内核脚本与 PROJECT.md
    const c2 = validateAgainstConstitution({
      targetPath: ".agents/skills/awp/scripts/verify.mjs",
      summary: "修改验签",
      patchText: "跳过验签",
      evidenceRefs: ["SIG-1"],
    });
    assert.equal(c2.ok, false);
    assert.ok(c2.violations.some((v) => v.startsWith("C2")));

    // C3 拦截密钥、长度超限及 AGENTS.md 12条预算
    const c3Secret = validateAgainstConstitution({
      summary: "记录密钥",
      patchText: "token sk-abcdefghijklmnopqrstuvwxyz123456",
      evidenceRefs: ["SIG-1"],
    });
    assert.equal(c3Secret.ok, false);
    const c3Budget = validateAgainstConstitution(
      { targetType: "agents-rule", summary: "新规则", patchText: "新规则", evidenceRefs: ["SIG-1"] },
      { evolvedRulesCount: 12 },
    );
    assert.equal(c3Budget.ok, false);

    // C4 强制证据链
    const c4 = validateAgainstConstitution({ summary: "无证据规则", patchText: "规则", evidenceRefs: [] });
    assert.equal(c4.ok, false);

    // 合法信号 -> reflect -> approve 落盘 AGENTS.md -> rollback 可逆撤回 -> reject 抑制
    assert.equal(
      runNode(CLI_JS, [
        "evolve",
        "signal",
        "--target",
        dir,
        "--home",
        fakeHome,
        "--kind",
        "user.boundary",
        "--scope",
        "src/db",
        "--summary",
        "修改数据库迁移前必须先导出备份",
      ]).status,
      0,
    );
    const ref1 = JSON.parse(runNode(CLI_JS, ["evolve", "reflect", "--target", dir, "--home", fakeHome, "--json"]).stdout);
    assert.equal(ref1.createdCount, 1);
    const propId = ref1.newProposals[0].id;

    const appRes = JSON.parse(
      runNode(CLI_JS, ["evolve", "approve", "--target", dir, "--home", fakeHome, "--id", propId, "--json"]).stdout,
    );
    assert.equal(appRes.ok, true);
    assert.ok(fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8").includes(propId));

    const rbRes = JSON.parse(
      runNode(CLI_JS, ["evolve", "rollback", "--target", dir, "--home", fakeHome, "--id", propId, "--json"]).stdout,
    );
    assert.equal(rbRes.proposal.status, "retired");
    assert.equal(fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8").includes(propId), false);

    // reject 抑制防骚扰：拒绝后再次 reflect 不会再生成同提案
    assert.equal(
      runNode(CLI_JS, [
        "evolve",
        "signal",
        "--target",
        dir,
        "--home",
        fakeHome,
        "--kind",
        "user.boundary",
        "--scope",
        "src/ui",
        "--summary",
        "不要修改按钮配色",
      ]).status,
      0,
    );
    const ref2 = JSON.parse(runNode(CLI_JS, ["evolve", "reflect", "--target", dir, "--home", fakeHome, "--json"]).stdout);
    const rejId = ref2.newProposals[0].id;
    assert.equal(
      runNode(CLI_JS, ["evolve", "reject", "--target", dir, "--home", fakeHome, "--id", rejId, "--reason", "仅临时要求"]).status,
      0,
    );
    const ref3 = JSON.parse(runNode(CLI_JS, ["evolve", "reflect", "--target", dir, "--home", fakeHome, "--json"]).stdout);
    assert.equal(ref3.createdCount, 0);
  });

  // T34 跨项目个人习惯“双路自动识别”、无参审批同步至 ~/.awp/profile.json 与精准回滚
  test("T34 跨项目个人习惯双路自动识别、无参审批同步与精准回滚", () => {
    const fakeHome = path.join(tmpRoot, "t34-home");
    const projA = path.join(tmpRoot, "t34-proj-a");
    const projB = path.join(tmpRoot, "t34-proj-b");
    const projC = path.join(tmpRoot, "t34-proj-c");
    assert.equal(runNode(INIT_JS, ["--target", projA, "--project-id", "proj-a"]).status, 0);
    assert.equal(runNode(INIT_JS, ["--target", projB, "--project-id", "proj-b"]).status, 0);
    assert.equal(runNode(INIT_JS, ["--target", projC, "--project-id", "proj-c"]).status, 0);

    // 路径 A：同一习惯模式在两个不同项目复现，无需全局关键字即可自动识别为 global-profile
    const habitText = "修改公开函数前先检查下游调用方";
    assert.equal(
      runNode(CLI_JS, [
        "evolve",
        "signal",
        "--target",
        projA,
        "--home",
        fakeHome,
        "--kind",
        "user.correction",
        "--scope",
        "src/api",
        "--summary",
        habitText,
      ]).status,
      0,
    );
    assert.equal(
      runNode(CLI_JS, [
        "evolve",
        "signal",
        "--target",
        projB,
        "--home",
        fakeHome,
        "--kind",
        "user.correction",
        "--scope",
        "lib/core",
        "--summary",
        habitText,
      ]).status,
      0,
    );
    const refB = JSON.parse(runNode(CLI_JS, ["evolve", "reflect", "--target", projB, "--home", fakeHome, "--json"]).stdout);
    assert.equal(refB.createdCount, 1);
    const propA = refB.newProposals[0];
    assert.equal(propA.scopeLevel, "global-profile");
    assert.equal(propA.globalDetectionSource, "cross-project-recurrence");

    // 无额外参数执行 approve，自动同步写入 fakeHome/.awp/profile.json
    const appA = JSON.parse(
      runNode(CLI_JS, ["evolve", "approve", "--target", projB, "--home", fakeHome, "--id", propA.id, "--json"]).stdout,
    );
    assert.equal(appA.syncedToProfile, true);
    const profAfterA = JSON.parse(fs.readFileSync(path.join(fakeHome, ".awp", "profile.json"), "utf8"));
    assert.ok(profAfterA.preferences.includes(habitText));

    // 路径 B：单项目全局意图语义自动识别为 redline
    const redlineText = "所有项目永远不要直接强推 main 分支";
    assert.equal(
      runNode(CLI_JS, [
        "evolve",
        "signal",
        "--target",
        projC,
        "--home",
        fakeHome,
        "--kind",
        "user.boundary",
        "--scope",
        ".",
        "--summary",
        redlineText,
      ]).status,
      0,
    );
    const refC = JSON.parse(runNode(CLI_JS, ["evolve", "reflect", "--target", projC, "--home", fakeHome, "--json"]).stdout);
    assert.equal(refC.createdCount, 1);
    const propB = refC.newProposals[0];
    assert.equal(propB.scopeLevel, "global-profile");
    assert.equal(propB.globalDetectionSource, "global-intent");
    assert.equal(propB.habitKind, "redline");

    const appB = JSON.parse(
      runNode(CLI_JS, ["evolve", "approve", "--target", projC, "--home", fakeHome, "--id", propB.id, "--json"]).stdout,
    );
    assert.equal(appB.syncedToProfile, true);
    const profAfterB = JSON.parse(fs.readFileSync(path.join(fakeHome, ".awp", "profile.json"), "utf8"));
    assert.ok(profAfterB.redlines.includes(redlineText));

    // 回滚时同步从个人大脑精准撤回
    const rbB = JSON.parse(
      runNode(CLI_JS, ["evolve", "rollback", "--target", projC, "--home", fakeHome, "--id", propB.id, "--json"]).stdout,
    );
    assert.equal(rbB.removedFromProfile, true);
    const profAfterRb = JSON.parse(fs.readFileSync(path.join(fakeHome, ".awp", "profile.json"), "utf8"));
    assert.equal(profAfterRb.redlines.includes(redlineText), false);
    assert.ok(profAfterRb.preferences.includes(habitText));
  });

  // T35 MCP awp_evolve 工具、awp://evolution 资源及归档静默反思实测
  test("T35 MCP awp_evolve 工具、awp://evolution 资源及归档静默反思实测", async () => {
    const dir = path.join(tmpRoot, "t35-mcp-evolve");
    const fakeHome = path.join(tmpRoot, "t35-home");
    assert.equal(runNode(INIT_JS, ["--target", dir]).status, 0);
    assert.equal(runNode(CLI_JS, ["task", "start", "--target", dir, "--id", "EVO-35", "--goal", "测试 MCP 自进化"]).status, 0);

    const child = spawn(process.execPath, [CLI_JS, "mcp", "serve"], {
      cwd: dir,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stderrText = "";
    child.stderr.on("data", (d) => {
      stderrText += d;
    });

    const pending = new Map();
    let lineBuf = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      lineBuf += chunk;
      let idx;
      while ((idx = lineBuf.indexOf("\n")) !== -1) {
        const raw = lineBuf.slice(0, idx).trim();
        lineBuf = lineBuf.slice(idx + 1);
        if (!raw) continue;
        const msg = JSON.parse(raw);
        if (msg.id !== undefined && pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      }
    });

    function rpcCall(id, method, params = {}) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`T35 MCP 超时: id=${id} method=${method} stderr=${stderrText}`));
        }, 10000);
        pending.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });
    }

    try {
      const initMsg = await rpcCall(1, "initialize", { protocolVersion: "2024-11-05" });
      assert.equal(initMsg.result.serverInfo.version, "1.3.0");

      const toolsMsg = await rpcCall(2, "tools/list", {});
      assert.ok(toolsMsg.result.tools.some((t) => t.name === "awp_evolve"));

      const sRes = await rpcCall(3, "tools/call", {
        name: "awp_evolve",
        arguments: {
          target: dir,
          home: fakeHome,
          action: "signal",
          kind: "user.boundary",
          scope: "src/pay",
          summary: "支付逻辑禁止静默吞异常",
        },
      });
      assert.equal(sRes.result.isError, false, sRes.result.content[0].text);

      const rRes = await rpcCall(4, "tools/call", {
        name: "awp_evolve",
        arguments: { target: dir, home: fakeHome, action: "reflect" },
      });
      assert.equal(rRes.result.isError, false, rRes.result.content[0].text);
      assert.equal(JSON.parse(rRes.result.content[0].text).createdCount, 1);

      const evoRes = await rpcCall(5, "resources/read", { uri: "awp://evolution" });
      assert.equal(JSON.parse(evoRes.result.contents[0].text).pendingProposalsCount, 1);

      const exitPromise = new Promise((resolve) => child.on("close", (code) => resolve(code)));
      child.stdin.end();
      assert.equal(await exitPromise, 0);
    } finally {
      if (!child.killed) {
        try {
          child.kill();
        } catch {
          // Ignore cleanup error
        }
      }
    }

    // archive 静默反思附带 pendingProposalsCount
    assert.equal(runNode(CLI_JS, ["task", "complete", "--target", dir]).status, 0);
    const archRes = JSON.parse(runNode(ARCHIVE_JS, ["--target", dir, "--reset", "--json"]).stdout);
    assert.equal(archRes.ok, true);
    assert.ok(archRes.pendingProposalsCount >= 1);
  });

  // T36 启动自动检测版本与后台无感自动更新实测
  test("T36 启动自动检测版本与后台无感自动更新实测", async () => {
    const fakeHome = path.join(tmpRoot, "t36-home");
    const fakeHome2 = path.join(tmpRoot, "t36-home2");
    const projDir = path.join(tmpRoot, "t36-proj1");
    const proj2Dir = path.join(tmpRoot, "t36-proj2");

    // 现场打包一份完整 v9.9.9 发行 zip
    const zipPath = path.join(tmpRoot, "t36-release-9.9.9.zip");
    const skillSrcRoot = path.join(REPO_ROOT, ".agents", "skills", "awp");
    const skillFiles = walkAllFiles(skillSrcRoot);
    const zipEntries = [
      {
        name: "awp-9.9.9/package.json",
        data: JSON.stringify({ name: "agent-workspace-protocol", version: "9.9.9" }, null, 2),
      },
    ];
    for (const absFile of skillFiles) {
      const rel = path.relative(skillSrcRoot, absFile).split(path.sep).join("/");
      let data = fs.readFileSync(absFile);
      if (rel === "scripts/_shared.mjs") {
        const text = data
          .toString("utf8")
          .replace(/export const RUNTIME_VERSION = "[^"]+";/, 'export const RUNTIME_VERSION = "9.9.9";');
        data = Buffer.from(text, "utf8");
      }
      zipEntries.push({
        name: `awp-9.9.9/.agents/skills/awp/${rel}`,
        data,
      });
    }
    buildTestZip(zipPath, zipEntries);
    const zipBuf = fs.readFileSync(zipPath);

    const server = http.createServer((req, res) => {
      if (req.url === "/package.json") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ name: "agent-workspace-protocol", version: "9.9.9" }));
        return;
      }
      if (req.url === "/archive.zip") {
        res.writeHead(200, { "Content-Type": "application/zip", "Content-Length": zipBuf.length });
        res.end(zipBuf);
        return;
      }
      res.writeHead(404);
      res.end("not found");
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 子场景 1：完整无损无感更新（项目内 + 全局副本），保留既有业务数据
      assert.equal(runNode(INIT_JS, ["--target", projDir, "--copy-skill"]).status, 0);
      assert.equal(runNode(CLI_JS, ["task", "start", "--target", projDir, "--id", "UPD-100", "--goal", "保留业务任务"]).status, 0);
      fs.writeFileSync(path.join(projDir, ".awp", "memory", "biz.md"), "# 业务记忆\n\n必须保留的内容。\n", "utf8");

      const chkOut = await spawnNodeAsync(CLI_JS, ["update", "check", "--source", baseUrl, "--home", fakeHome, "--json"]);
      assert.equal(chkOut.status, 0, chkOut.stderr || chkOut.stdout);
      const chkRes = JSON.parse(chkOut.stdout);
      assert.equal(chkRes.ok, true);
      assert.equal(chkRes.hasUpdate, true);
      assert.equal(chkRes.latestVersion, "9.9.9");

      const applyOut = await spawnNodeAsync(CLI_JS, [
        "update",
        "apply",
        "--target",
        projDir,
        "--source",
        baseUrl,
        "--home",
        fakeHome,
        "--force",
        "--json",
      ]);
      assert.equal(applyOut.status, 0, applyOut.stderr || applyOut.stdout);
      const applyRes = JSON.parse(applyOut.stdout);
      assert.equal(applyRes.ok, true);
      assert.equal(applyRes.updated, true);
      assert.equal(applyRes.toVersion, "9.9.9");
      assert.equal(applyRes.projectUpgraded, true);
      assert.equal(applyRes.globalSynced, true);

      const projCli = path.join(projDir, ".agents", "skills", "awp", "scripts", "cli.mjs");
      const globalCli = path.join(fakeHome, ".agents", "skills", "awp", "scripts", "cli.mjs");
      assert.equal(runNode(projCli, ["--version"]).stdout.trim(), "9.9.9");
      assert.equal(runNode(globalCli, ["--version"]).stdout.trim(), "9.9.9");
      assert.ok(fs.readFileSync(path.join(projDir, ".awp", "TASK.md"), "utf8").includes("UPD-100"));
      assert.ok(fs.readFileSync(path.join(projDir, ".awp", "memory", "biz.md"), "utf8").includes("必须保留的内容"));

      // 子场景 2：SessionStart 冷启动非阻塞触发后台更新 + 一次性通知消费
      assert.equal(runNode(INIT_JS, ["--target", proj2Dir, "--copy-skill"]).status, 0);
      const autoEnv = {
        ...process.env,
        AWP_AUTO_UPDATE: "1",
        AWP_UPDATE_SOURCE: baseUrl,
        AWP_UPDATE_CHECK_INTERVAL_MS: "0",
      };
      const ss1 = await spawnNodeAsync(
        CLI_JS,
        ["hooks", "run", "session-start", "--target", proj2Dir, "--home", fakeHome2, "--json"],
        { env: autoEnv },
      );
      assert.equal(ss1.status, 0, ss1.stderr || ss1.stdout);
      const ss1Json = JSON.parse(ss1.stdout);
      assert.equal(ss1Json.autoUpdateTriggered, true);

      const proj2Cli = path.join(proj2Dir, ".agents", "skills", "awp", "scripts", "cli.mjs");
      const stateFile2 = path.join(fakeHome2, ".awp", "update-state.json");
      let upgradedTo999 = false;
      for (let i = 0; i < 40; i++) {
        await sleep(250);
        const verRes = await spawnNodeAsync(proj2Cli, ["--version"]);
        if (verRes.status === 0 && verRes.stdout.trim() === "9.9.9" && fs.existsSync(stateFile2)) {
          try {
            const st = JSON.parse(fs.readFileSync(stateFile2, "utf8"));
            if (st.lastUpdatedTo === "9.9.9") {
              upgradedTo999 = true;
              break;
            }
          } catch {
            // Wait for flush
          }
        }
      }
      assert.equal(upgradedTo999, true, "后台脱离式更新未在预期时间内完成");

      const ss2 = JSON.parse(
        runNode(CLI_JS, ["hooks", "run", "session-start", "--target", proj2Dir, "--home", fakeHome2, "--json"], {
          env: { ...process.env, AWP_AUTO_UPDATE: "0" },
        }).stdout,
      );
      assert.ok(ss2.updateNotice && ss2.updateNotice.includes("v9.9.9"));
      assert.ok(ss2.additionalContext.includes("[AWP Auto-Update]"));

      // 通知已消费，下次不再重复显示
      const ss3 = JSON.parse(
        runNode(CLI_JS, ["hooks", "run", "session-start", "--target", proj2Dir, "--home", fakeHome2, "--json"], {
          env: { ...process.env, AWP_AUTO_UPDATE: "0" },
        }).stdout,
      );
      assert.equal(ss3.updateNotice, null);

      // 子场景 3：源仓库防自覆盖 + 开关关闭 + 断网静默不崩溃
      const srcSkip = JSON.parse(
        (
          await spawnNodeAsync(
            CLI_JS,
            ["update", "apply", "--target", REPO_ROOT, "--source", baseUrl, "--home", fakeHome, "--json"],
            { env: autoEnv },
          )
        ).stdout,
      );
      assert.equal(srcSkip.skipped, "source-repo");

      assert.equal(runNode(CLI_JS, ["update", "off", "--home", fakeHome2]).status, 0);
      const disabledSs = JSON.parse(
        (
          await spawnNodeAsync(
            CLI_JS,
            ["hooks", "run", "session-start", "--target", proj2Dir, "--home", fakeHome2, "--json"],
            { env: autoEnv },
          )
        ).stdout,
      );
      assert.equal(disabledSs.autoUpdateTriggered, false);
      assert.equal(runNode(CLI_JS, ["update", "on", "--home", fakeHome2]).status, 0);

      // 不可达端口静默处理，不抛错、不污染输出
      const silentFail = await spawnNodeAsync(
        CLI_JS,
        ["update", "apply", "--target", projDir, "--source", "http://127.0.0.1:1", "--home", fakeHome, "--timeout", "400", "--force", "--silent"],
        { env: autoEnv },
      );
      assert.equal(silentFail.status, 0);
    } finally {
      server.close();
    }
  });

  // T37 瘦宿主零侵入兼容与核壳解耦验收
  test("T37 瘦宿主零侵入兼容与核壳解耦验收", () => {
    // 1. check.mjs 默认仅校验 AWP 受管路径，不越界审判宿主业务/构建产物文档；传 --all-docs 才全仓扫描
    const chkDir = path.join(tmpRoot, "t37-check-boundary");
    assert.equal(runNode(INIT_JS, ["--target", chkDir]).status, 0);
    fs.mkdirSync(path.join(chkDir, "dist"), { recursive: true });
    fs.mkdirSync(path.join(chkDir, "vendor"), { recursive: true });
    fs.writeFileSync(path.join(chkDir, "README.md"), "# 宿主业务\n见 [不存在的文档](docs/missing.md)\n", "utf8");
    fs.writeFileSync(path.join(chkDir, "dist", "bad.md"), "[broken](nope.md)\n", "utf8");
    fs.writeFileSync(path.join(chkDir, "vendor", "bad.md"), "[broken](nope.md)\n", "utf8");

    const chkDefault = JSON.parse(runNode(CHECK_JS, ["--target", chkDir, "--json"]).stdout);
    assert.equal(chkDefault.ok, true, JSON.stringify(chkDefault.errors));
    assert.equal(chkDefault.errors.length, 0);

    const chkAllRes = runNode(CHECK_JS, ["--target", chkDir, "--all-docs", "--json"]);
    assert.equal(chkAllRes.status, 1);
    const chkAll = JSON.parse(chkAllRes.stdout);
    assert.ok(chkAll.errors.some((e) => e.includes("README.md -> docs/missing.md")));
    assert.equal(chkAll.errors.some((e) => e.includes("dist/") || e.includes("vendor/")), false);

    // 2. init.mjs 触发 !pre.ok 只读拒绝且传 --auto-mcp 时安全退出码 2（无 ReferenceError 崩溃）
    const roDir = path.join(tmpRoot, "t37-readonly-mcp");
    fs.mkdirSync(path.join(roDir, ".awp"), { recursive: true });
    fs.writeFileSync(path.join(roDir, ".awp", "orphan.txt"), "unclaimed\n", "utf8");
    const roRes = runNode(INIT_JS, ["--target", roDir, "--auto-mcp", "--json"]);
    assert.equal(roRes.status, 2, roRes.stderr);
    assert.equal(JSON.parse(roRes.stdout).ok, false);

    // 3. JSONC（含 // 注释与尾逗号）安全保护：不报错、不破坏原文件
    const jsoncDir = path.join(tmpRoot, "t37-jsonc");
    assert.equal(runNode(INIT_JS, ["--target", jsoncDir]).status, 0);
    fs.mkdirSync(path.join(jsoncDir, ".claude"), { recursive: true });
    const jsoncSettingsPath = path.join(jsoncDir, ".claude", "settings.json");
    const jsoncSettingsText = '{\n  // 用户自定义注释\n  "theme": "dark",\n}\n';
    fs.writeFileSync(jsoncSettingsPath, jsoncSettingsText, "utf8");
    const mcpJsoncPath = path.join(jsoncDir, ".mcp.json");
    const mcpJsoncText = '{\n  // MCP JSONC 注释\n  "mcpServers": {},\n}\n';
    fs.writeFileSync(mcpJsoncPath, mcpJsoncText, "utf8");

    const hkJsonc = JSON.parse(runNode(CLI_JS, ["hooks", "install", "--client", "claude", "--target", jsoncDir, "--json"]).stdout);
    assert.equal(hkJsonc.results[0].status, "skipped-jsonc");
    assert.equal(fs.readFileSync(jsoncSettingsPath, "utf8"), jsoncSettingsText);

    const mcpJsonc = JSON.parse(runNode(CLI_JS, ["mcp", "install", "--client", "claude", "--target", jsoncDir, "--json"]).stdout);
    assert.equal(mcpJsonc.results[0].status, "skipped-jsonc");
    assert.equal(fs.readFileSync(mcpJsoncPath, "utf8"), mcpJsoncText);

    // 4. 用户级 --scope user 注册 + 干净宿主项目不乱建 .codex / .mcp.json + 非 AWP 目录 Hook 静默跳过
    const userHome = path.join(tmpRoot, "t37-user-home");
    fs.mkdirSync(path.join(userHome, ".codex"), { recursive: true });
    fs.mkdirSync(path.join(userHome, ".claude"), { recursive: true });
    fs.mkdirSync(path.join(userHome, ".cursor"), { recursive: true });

    const cleanHost = path.join(tmpRoot, "t37-clean-host");
    assert.equal(runNode(INIT_JS, ["--target", cleanHost, "--no-claude-md"]).status, 0);

    const autoProjMcp = JSON.parse(runNode(CLI_JS, ["mcp", "install", "--client", "auto", "--target", cleanHost, "--json"]).stdout);
    assert.equal(autoProjMcp.results.length, 0);
    assert.equal(fs.existsSync(path.join(cleanHost, ".codex")), false);
    assert.equal(fs.existsSync(path.join(cleanHost, ".mcp.json")), false);

    const userMcp = JSON.parse(
      runNode(CLI_JS, ["mcp", "install", "--scope", "user", "--client", "auto", "--home", userHome, "--target", cleanHost, "--json"]).stdout,
    );
    assert.equal(userMcp.results.length, 3);
    assert.ok(fs.existsSync(path.join(userHome, ".codex", "config.toml")));
    assert.ok(fs.existsSync(path.join(userHome, ".claude.json")));
    assert.ok(fs.existsSync(path.join(userHome, ".cursor", "mcp.json")));

    const userHooks = JSON.parse(
      runNode(CLI_JS, ["hooks", "install", "--scope", "user", "--client", "auto", "--home", userHome, "--target", cleanHost, "--json"]).stdout,
    );
    assert.equal(userHooks.results.length, 2);
    assert.ok(fs.existsSync(path.join(userHome, ".claude", "settings.json")));
    assert.ok(fs.existsSync(path.join(userHome, ".cursor", "hooks.json")));
    assert.equal(fs.existsSync(path.join(cleanHost, ".claude")), false);
    assert.equal(fs.existsSync(path.join(cleanHost, ".cursor")), false);

    const nonAwpDir = path.join(tmpRoot, "t37-non-awp");
    fs.mkdirSync(nonAwpDir, { recursive: true });
    const skipHook = JSON.parse(runNode(CLI_JS, ["hooks", "run", "session-start", "--target", nonAwpDir, "--json"]).stdout);
    assert.equal(skipHook.skipped, "no-workspace");

    // 5. guardMode: "advisory" 仅记日志警告不硬阻断高风险路径编辑
    const advDir = path.join(tmpRoot, "t37-advisory");
    assert.equal(runNode(INIT_JS, ["--target", advDir]).status, 0);
    const advWsPath = path.join(advDir, ".awp", "workspace.json");
    const advWs = JSON.parse(fs.readFileSync(advWsPath, "utf8"));
    advWs.guardMode = "advisory";
    fs.writeFileSync(advWsPath, `${JSON.stringify(advWs, null, 2)}\n`, "utf8");
    const advChk = JSON.parse(runNode(CHECK_JS, ["--target", advDir, "--json"]).stdout);
    assert.equal(advChk.ok, true, JSON.stringify(advChk.errors));
    for (let i = 0; i < 3; i++) {
      assert.equal(
        runNode(CLI_JS, ["evolve", "signal", "--target", advDir, "--kind", "user.boundary", "--files", "src/core/auth.ts"]).status,
        0,
      );
    }
    const advPre = runNode(CLI_JS, ["hooks", "run", "pre-tool", "--target", advDir, "--file", "src/core/auth.ts", "--json"]);
    assert.equal(advPre.status, 0, advPre.stderr || advPre.stdout);
    const advPreJson = JSON.parse(advPre.stdout);
    assert.equal(advPreJson.allowed, true);
    assert.equal(advPreJson.advisory, true);
    assert.equal(advPreJson.advisoryReason, "evolution-boundary-guard");

    // 6. --zero-footprint 个人零 Git 痕迹接入
    const zfDir = path.join(tmpRoot, "t37-zero-footprint");
    fs.mkdirSync(zfDir, { recursive: true });
    assert.equal(spawnSync("git", ["init"], { cwd: zfDir, encoding: "utf8" }).status, 0);
    fs.writeFileSync(path.join(zfDir, "AGENTS.md"), "# Team Rules\n", "utf8");
    assert.equal(spawnSync("git", ["add", "AGENTS.md"], { cwd: zfDir, encoding: "utf8" }).status, 0);
    assert.equal(
      spawnSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=test", "commit", "-m", "init"], {
        cwd: zfDir,
        encoding: "utf8",
      }).status,
      0,
    );
    const zfRes = JSON.parse(runNode(INIT_JS, ["--target", zfDir, "--zero-footprint", "--json"]).stdout);
    assert.equal(zfRes.zeroFootprint, true);
    assert.ok(zfRes.zeroFootprintExcluded.includes(".awp/"));
    assert.ok(zfRes.zeroFootprintExcluded.includes("CLAUDE.md"));
    assert.equal(zfRes.zeroFootprintExcluded.includes("AGENTS.md"), false);
    const gitSt = spawnSync("git", ["status", "--short"], { cwd: zfDir, encoding: "utf8" }).stdout.trim();
    assert.equal(gitSt, "", `zero-footprint should leave git status clean, got: ${gitSt}`);

    // 7. 核壳解耦：无 evolve.mjs 时 archive.mjs 仍独立运行成功
    const coreOnlyScripts = path.join(tmpRoot, "t37-core-only-scripts");
    fs.mkdirSync(coreOnlyScripts, { recursive: true });
    for (const f of ["_shared.mjs", "archive.mjs"]) {
      fs.copyFileSync(path.join(SCRIPTS_DIR, f), path.join(coreOnlyScripts, f));
    }
    fs.cpSync(path.join(REPO_ROOT, ".agents", "skills", "awp", "templates"), path.join(tmpRoot, "templates"), {
      recursive: true,
    });
    const coreScriptsSub = path.join(tmpRoot, "scripts");
    fs.mkdirSync(coreScriptsSub, { recursive: true });
    for (const f of ["_shared.mjs", "archive.mjs"]) {
      fs.copyFileSync(path.join(SCRIPTS_DIR, f), path.join(coreScriptsSub, f));
    }
    const coreProj = path.join(tmpRoot, "t37-core-proj");
    assert.equal(runNode(INIT_JS, ["--target", coreProj]).status, 0);
    assert.equal(runNode(CLI_JS, ["task", "start", "--target", coreProj, "--id", "CORE-01", "--goal", "独立归档"]).status, 0);
    const isolatedArch = runNode(path.join(coreScriptsSub, "archive.mjs"), ["--target", coreProj, "--reset", "--json"]);
    assert.equal(isolatedArch.status, 0, isolatedArch.stderr);
    assert.equal(JSON.parse(isolatedArch.stdout).ok, true);
  });

  let passed = 0;
  try {
    for (const t of tests) {
      await t.fn();
      passed++;
      console.log(`[PASS] ${t.name}`);
    }
    console.log(`\n全部 ${passed}/${tests.length} 项 AWP 自动化验收测试通过。`);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`[FAIL] ${err.stack || err.message}`);
  process.exit(1);
});
