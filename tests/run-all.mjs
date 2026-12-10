#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

function spawnNodeAsync(scriptPath, args = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd: REPO_ROOT,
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
    assert.equal(chk.ok, true);
    assert.equal(chk.errors.length, 0);
    assert.equal(chk.warnings.length, 0);
    assert.ok(chk.info.checkedLinks > 0);
  });

  // T02 存量无损与重复零写入
  test("T02 存量无损与重复零写入", async () => {
    const dir = path.join(tmpRoot, "t02");
    fs.mkdirSync(dir);
    const agentsPath = path.join(dir, "AGENTS.md");
    fs.writeFileSync(agentsPath, "# Existing Guide\n- keep intact\n", "utf8");
    fs.writeFileSync(path.join(dir, "app.js"), "console.log(1);\n", "utf8");
    const origHash = sha256File(agentsPath);
    const origMtime = fs.statSync(agentsPath).mtimeMs;

    const r1 = JSON.parse(runNode(INIT_JS, ["--target", dir, "--copy-skill", "--json"]).stdout);
    assert.equal(r1.agentsEntryGap, true);
    assert.equal(sha256File(agentsPath), origHash);
    assert.equal(fs.statSync(agentsPath).mtimeMs, origMtime);

    const snap1 = snapshotFiles(dir);
    await sleep(1100);
    const r2 = JSON.parse(runNode(INIT_JS, ["--target", dir, "--copy-skill", "--json"]).stdout);
    assert.equal(r2.created.length, 0);
    const snap2 = snapshotFiles(dir);
    assert.deepEqual(snap2, snap1);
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
      assert.equal(res.status, 0, `concurrent init failed: ${res.stderr}`);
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
    assert.equal(chk.ok, true);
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
    assert.equal(mainChk.ok, true);
    assert.equal(mainChk.errors.length, 0);
    assert.equal(mainChk.warnings.length, 0);

    const expDir = path.join(REPO_ROOT, "examples", "expense-report");
    const expChk = JSON.parse(runNode(CHECK_JS, ["--target", expDir, "--json"]).stdout);
    assert.equal(expChk.ok, true);
    assert.equal(expChk.errors.length, 0);
    assert.equal(expChk.warnings.length, 0);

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
