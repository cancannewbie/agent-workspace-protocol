#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  SKILL_IGNORE_NAMES,
  SKILL_NAME_RE,
  checkExactCasePath,
  collectDirectoryManifest,
  compareManifests,
  copyDirExclusiveWithDiffs,
  copyDirFiltered,
  isExternalOrAnchorLink,
  lstatSafe,
  parseArgs,
  parseSkillFrontmatter,
  readFileBufferChecked,
  scanMarkdownLinks,
  walkFilesNoFollow,
  writeFileExclusive,
} from "./_shared.mjs";
import { detectClientTargets } from "./install.mjs";

function printHelp() {
  console.log(`AWP 自定义技能管理 (awp skill)

用法:
  awp skill <subcommand> [options]

子命令:
  new <name>          创建符合规范的自定义技能骨架（--with-scripts, --description, --source, --target）
  list                盘点项目/源目录及本机各客户端全局目录下的全部技能
  check [name]        校验自定义技能规范（frontmatter、大小写、无BOM、断链与硬编码警告）
  install [name]      同步一个或全部（--all）自定义技能到客户端全局目录（--force, --clients, --home）
  uninstall <name>    从客户端全局目录仅卸载指定技能（不影响同级其他技能）
  add <name>          将本地/全局自定义技能无损排他引入业务项目（--target <项目根>）
  doctor [name]       核验自定义技能源目录与全局副本的 SHA-256 一致性
  bundle [name]       导出含零 Node.js 降级安装脚本的离线多技能便携包（--out <dir>, --all）`);
}

function isSingleSkillDir(dirPath) {
  return Boolean(lstatSafe(path.join(dirPath, "SKILL.md")));
}

function resolveSkillTargets({ targetRoot, sourceArg, nameArg, allFlag, requireExplicitSelection = false }) {
  const defaultSource = path.join(targetRoot, ".agents", "skills");
  const rawSource = sourceArg ? path.resolve(sourceArg) : defaultSource;
  if (!fs.existsSync(rawSource)) {
    throw new Error(`技能源目录不存在: ${rawSource}`);
  }

  if (isSingleSkillDir(rawSource)) {
    const dirName = path.basename(rawSource);
    if (nameArg && nameArg !== dirName) {
      throw new Error(`指定技能 "${nameArg}" 与单技能目录名 "${dirName}" 不一致`);
    }
    return { mode: "single", sourceRoot: path.dirname(rawSource), entries: [{ name: dirName, dir: rawSource }] };
  }

  if (nameArg) {
    if (!SKILL_NAME_RE.test(nameArg)) {
      throw new Error(`无效技能名称 "${nameArg}"，必须匹配 ^[a-z0-9]+(?:-[a-z0-9]+)*$`);
    }
    const skillDir = path.join(rawSource, nameArg);
    if (!lstatSafe(skillDir)) {
      throw new Error(`未在 ${rawSource} 中找到技能 "${nameArg}"`);
    }
    return { mode: "multi", sourceRoot: rawSource, entries: [{ name: nameArg, dir: skillDir }] };
  }

  if (requireExplicitSelection && !allFlag) {
    throw new Error("请指定技能名称 <name> 或传入 --all");
  }

  const entries = [];
  for (const entry of fs.readdirSync(rawSource, { withFileTypes: true })) {
    if (SKILL_IGNORE_NAMES.has(entry.name) || entry.name.startsWith(".")) continue;
    const full = path.join(rawSource, entry.name);
    const stat = lstatSafe(full);
    if (stat && (stat.isDirectory() || stat.isSymbolicLink())) {
      entries.push({ name: entry.name, dir: full });
    }
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return { mode: "multi", sourceRoot: rawSource, entries };
}

function inspectSingleSkill(skillName, skillDir) {
  const errors = [];
  const warnings = [];
  const stat = lstatSafe(skillDir);
  if (!stat) {
    errors.push(`技能目录不存在: ${skillDir}`);
    return { name: skillName, dir: skillDir, ok: false, errors, warnings, checkedLinks: 0, lines: 0 };
  }
  if (stat.isSymbolicLink()) {
    errors.push(`技能目录本身为符号链接/重解析点: ${skillName}`);
  }
  if (!SKILL_NAME_RE.test(skillName)) {
    errors.push(`技能目录名不符合小写连字符规范: "${skillName}"`);
  }

  const skillMdPath = path.join(skillDir, "SKILL.md");
  const mdStat = lstatSafe(skillMdPath);
  let checkedLinks = 0;
  let lineCount = 0;

  if (!mdStat) {
    errors.push("缺少 SKILL.md");
  } else if (mdStat.isSymbolicLink() || !mdStat.isFile()) {
    errors.push("SKILL.md 为符号链接或非普通文件");
  } else {
    const caseRes = checkExactCasePath(skillDir, "SKILL.md");
    if (caseRes.exists && !caseRes.ok) {
      errors.push(`文件名大小写不符: 期望 "SKILL.md"，实际 "${caseRes.actualRel}"`);
    }
    const read = readFileBufferChecked(skillMdPath);
    if (read.bom) {
      warnings.push("SKILL.md 包含 UTF-8 BOM（建议 UTF-8 无 BOM）");
    }
    lineCount = read.text.split(/\r?\n/).length;
    if (lineCount > 100) {
      warnings.push(`SKILL.md 共 ${lineCount} 行（建议 <= 100 行，可将细节拆分到 references/）`);
    }
    const fm = parseSkillFrontmatter(read.text);
    if (!fm.hasFrontmatter) {
      errors.push("SKILL.md 缺少 YAML frontmatter（--- name / description ---）");
    } else {
      if (!fm.name) {
        errors.push("SKILL.md frontmatter 缺少 name");
      } else if (fm.name !== skillName) {
        errors.push(`SKILL.md frontmatter name ("${fm.name}") 与目录名 ("${skillName}") 不一致`);
      }
      if (!fm.description) {
        errors.push("SKILL.md frontmatter 缺少 description");
      } else if (fm.description.length > 1024) {
        errors.push(`SKILL.md description 长度 ${fm.description.length} 超过 1024 字符上限`);
      }
    }
  }

  const hardcodedLocalPathRe = new RegExp(
    "(?:^|[\\s\"'`(])(?:[A-Za-z]:\\\\|/Users/[^/\\s]+/|App" + "Data\\\\)",
    "i",
  );
  if (!stat.isSymbolicLink()) {
    const dirCache = new Map();
    const { files, symlinks } = walkFilesNoFollow(skillDir);
    for (const sym of symlinks) {
      const rel = path.relative(skillDir, sym).split(path.sep).join("/");
      errors.push(`技能包内存在符号链接/重解析点: ${rel}`);
    }
    for (const filePath of files) {
      const relFile = path.relative(skillDir, filePath).split(path.sep).join("/");
      const read = readFileBufferChecked(filePath);
      if (hardcodedLocalPathRe.test(read.text)) {
        warnings.push(`检测到疑似本机绝对路径（可能影响跨机器迁移）: ${relFile}`);
      }
      if (filePath.toLowerCase().endsWith(".md")) {
        scanMarkdownLinks(read.text, (target) => {
          if (isExternalOrAnchorLink(target)) return target;
          const hashIdx = target.indexOf("#");
          const filePart = hashIdx === -1 ? target : target.slice(0, hashIdx);
          if (!filePart) return target;
          checkedLinks++;
          const resolved = path.resolve(path.dirname(filePath), filePart);
          if (!fs.existsSync(resolved)) {
            errors.push(`Markdown 断链: ${relFile} -> ${target}`);
            return target;
          }
          const relFromSkill = path.relative(skillDir, resolved).split(path.sep).join("/");
          if (relFromSkill && !relFromSkill.startsWith("..") && !path.isAbsolute(relFromSkill)) {
            const c = checkExactCasePath(skillDir, relFromSkill, dirCache);
            if (c.exists && !c.ok) {
              errors.push(`Markdown 链接大小写不符: ${relFile} -> ${target} (实际: ${c.actualRel})`);
            }
          }
          return target;
        });
      }
    }
  }

  return {
    name: skillName,
    dir: skillDir,
    ok: errors.length === 0,
    errors,
    warnings,
    checkedLinks,
    lines: lineCount,
  };
}

function cmdNew(positional, opts) {
  const name = positional[0];
  if (!name || !SKILL_NAME_RE.test(name)) {
    console.error(`ERROR: 请提供有效技能名称（小写字母数字与连字符，如 my-skill），实际收到: "${name || ""}"`);
    process.exit(1);
  }
  const targetRoot = path.resolve(opts.target || process.cwd());
  const skillsRoot = path.resolve(opts.source || path.join(targetRoot, ".agents", "skills"));
  const destDir = path.join(skillsRoot, name);

  if (lstatSafe(destDir)) {
    console.error(`ERROR: 技能目录已存在，拒绝覆盖: ${destDir}`);
    process.exit(1);
  }

  const desc =
    opts.description ||
    `Handle ${name} workflows deterministically. Use when the user asks to run or manage ${name}.`;
  const withScripts = Boolean(opts["with-scripts"]);

  fs.mkdirSync(path.join(destDir, "references"), { recursive: true });
  const created = [];

  const skillMdLines = [
    "---",
    `name: ${name}`,
    `description: ${JSON.stringify(desc)}`,
    "---",
    "",
    `# ${name}`,
    "",
    "## 使用场景与步骤",
    "",
    "1. 确认目标输入与工作区边界，仅操作明确范围内的文件。",
    "2. 详细参考与示例见 [GUIDE.md](references/GUIDE.md)。",
  ];
  if (withScripts) {
    skillMdLines.push("3. 需要确定性执行时运行 `node scripts/run.mjs`（见 [scripts/run.mjs](scripts/run.mjs)）。");
  }
  skillMdLines.push("");

  writeFileExclusive(path.join(destDir, "SKILL.md"), skillMdLines.join("\n"));
  created.push("SKILL.md");

  const guideMd = [
    `# ${name} 参考指南`,
    "",
    "在这里补充仅在需要时按需加载的详细规则、边界条件与示例，保持 `SKILL.md` 简洁（建议 <= 100 行）。",
    "",
  ].join("\n");
  writeFileExclusive(path.join(destDir, "references", "GUIDE.md"), guideMd);
  created.push("references/GUIDE.md");

  if (withScripts) {
    fs.mkdirSync(path.join(destDir, "scripts"), { recursive: true });
    const runJs = [
      "#!/usr/bin/env node",
      `console.log(${JSON.stringify(`${name} script ready`)});`,
      "",
    ].join("\n");
    writeFileExclusive(path.join(destDir, "scripts", "run.mjs"), runJs);
    created.push("scripts/run.mjs");
  }

  if (opts.json) {
    console.log(JSON.stringify({ ok: true, name, dir: destDir, created }, null, 2));
  } else {
    console.log(`已创建自定义技能 "${name}": ${destDir}`);
    console.log(`- 新建文件: ${created.join(", ")}`);
  }
}

function cmdList(opts) {
  const targetRoot = path.resolve(opts.target || process.cwd());
  const sourceRoot = path.resolve(opts.source || path.join(targetRoot, ".agents", "skills"));
  const homeDir = path.resolve(opts.home || os.homedir());

  const locations = [];
  function scanLocation(label, dirPath) {
    if (!fs.existsSync(dirPath)) return;
    if (isSingleSkillDir(dirPath)) {
      const fm = parseSkillFrontmatter(readFileBufferChecked(path.join(dirPath, "SKILL.md")).text);
      locations.push({ location: label, root: path.dirname(dirPath), name: path.basename(dirPath), symlink: Boolean(lstatSafe(dirPath)?.isSymbolicLink()), description: fm.description || "" });
      return;
    }
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (SKILL_IGNORE_NAMES.has(entry.name) || entry.name.startsWith(".")) continue;
      const full = path.join(dirPath, entry.name);
      const st = lstatSafe(full);
      if (!st || (!st.isDirectory() && !st.isSymbolicLink())) continue;
      const mdPath = path.join(full, "SKILL.md");
      let desc = "";
      if (fs.existsSync(mdPath)) {
        desc = parseSkillFrontmatter(readFileBufferChecked(mdPath).text).description || "";
      }
      locations.push({
        location: label,
        root: dirPath,
        name: entry.name,
        symlink: st.isSymbolicLink(),
        hasSkillMd: fs.existsSync(mdPath),
        description: desc,
      });
    }
  }

  scanLocation("project", sourceRoot);
  const clients = detectClientTargets({ homeDir, env: process.env, clientsArg: "all" });
  for (const c of clients) {
    scanLocation(c.name, c.skillsDir);
  }

  if (opts.json) {
    console.log(JSON.stringify({ ok: true, sourceRoot, homeDir, skills: locations }, null, 2));
    return;
  }

  console.log(`AWP 技能盘点 (project=${sourceRoot}, home=${homeDir})`);
  if (locations.length === 0) {
    console.log("- 暂无技能");
    return;
  }
  for (const s of locations) {
    const tag = s.symlink ? " [symlink]" : "";
    const shortDesc = s.description.length > 64 ? `${s.description.slice(0, 61)}...` : s.description;
    console.log(`- [${s.location}] ${s.name}${tag}${shortDesc ? ` — ${shortDesc}` : ""}`);
  }
}

function cmdCheck(positional, opts) {
  const targetRoot = path.resolve(opts.target || process.cwd());
  const resolved = resolveSkillTargets({
    targetRoot,
    sourceArg: opts.source,
    nameArg: positional[0],
    allFlag: true,
  });

  if (resolved.entries.length === 0) {
    if (opts.json) {
      console.log(JSON.stringify({ ok: true, sourceRoot: resolved.sourceRoot, results: [] }, null, 2));
    } else {
      console.log(`技能目录为空: ${resolved.sourceRoot}`);
    }
    return;
  }

  const results = resolved.entries.map((e) => inspectSingleSkill(e.name, e.dir));
  const ok = results.every((r) => r.ok);

  if (opts.json) {
    console.log(JSON.stringify({ ok, sourceRoot: resolved.sourceRoot, results }, null, 2));
  } else {
    console.log(`自定义技能体检 (${resolved.sourceRoot})`);
    for (const r of results) {
      console.log(`- ${r.name}: ${r.ok ? "PASS" : "FAIL"} (lines=${r.lines}, links=${r.checkedLinks}, errors=${r.errors.length}, warnings=${r.warnings.length})`);
      for (const err of r.errors) console.log(`  [ERROR] ${err}`);
      for (const warn of r.warnings) console.log(`  [WARN]  ${warn}`);
    }
  }
  process.exit(ok ? 0 : 1);
}

function cmdInstall(positional, opts) {
  const targetRoot = path.resolve(opts.target || process.cwd());
  const homeDir = path.resolve(opts.home || os.homedir());
  const resolved = resolveSkillTargets({
    targetRoot,
    sourceArg: opts.source,
    nameArg: positional[0],
    allFlag: Boolean(opts.all),
    requireExplicitSelection: true,
  });

  const detected = detectClientTargets({
    homeDir,
    env: process.env,
    clientsArg: opts.clients || null,
    targetsArg: opts.targets || null,
  });

  const targetRoots = [];
  const seen = new Set();
  for (const c of detected) {
    if (!c.selected) continue;
    const norm = path.resolve(c.skillsDir);
    if (seen.has(norm)) continue;
    seen.add(norm);
    targetRoots.push({ client: c.name, skillsDir: norm });
  }

  const results = [];
  for (const skill of resolved.entries) {
    if (!fs.existsSync(path.join(skill.dir, "SKILL.md"))) {
      throw new Error(`技能 "${skill.name}" 缺少 SKILL.md，已中止安装`);
    }
    for (const t of targetRoots) {
      const dest = path.join(t.skillsDir, skill.name);
      if (fs.existsSync(dest) && fs.realpathSync(dest) === fs.realpathSync(skill.dir)) {
        results.push({ skill: skill.name, client: t.client, target: dest, status: "skipped-source-self" });
        continue;
      }
      const stat = lstatSafe(dest);
      if (stat && !opts.force) {
        results.push({ skill: skill.name, client: t.client, target: dest, status: "skipped-exists" });
        continue;
      }
      const status = stat ? "updated" : "installed";
      if (opts["dry-run"]) {
        results.push({ skill: skill.name, client: t.client, target: dest, status: `dry-run-${status}` });
        continue;
      }
      fs.mkdirSync(t.skillsDir, { recursive: true });
      if (stat) {
        if (stat.isSymbolicLink()) fs.unlinkSync(dest);
        else fs.rmSync(dest, { recursive: true, force: true });
      }
      copyDirFiltered(skill.dir, dest);
      results.push({ skill: skill.name, client: t.client, target: dest, status });
    }
  }

  if (opts.json) {
    console.log(JSON.stringify({ ok: true, homeDir, results }, null, 2));
  } else {
    console.log(`自定义技能同步完成 (home=${homeDir})`);
    for (const r of results) {
      console.log(`- [${r.skill} -> ${r.client}] ${r.target} -> ${r.status}`);
    }
  }
}

function cmdUninstall(positional, opts) {
  const name = positional[0];
  if (!name || !SKILL_NAME_RE.test(name)) {
    console.error(`ERROR: 请指定有效技能名称进行卸载，实际收到: "${name || ""}"`);
    process.exit(1);
  }
  const homeDir = path.resolve(opts.home || os.homedir());
  const detected = detectClientTargets({
    homeDir,
    env: process.env,
    clientsArg: opts.clients || null,
    targetsArg: opts.targets || null,
  });

  const results = [];
  const seen = new Set();
  for (const c of detected) {
    if (!c.selected) continue;
    const norm = path.resolve(c.skillsDir);
    if (seen.has(norm)) continue;
    seen.add(norm);
    const dest = path.join(norm, name);
    const stat = lstatSafe(dest);
    if (!stat) {
      results.push({ skill: name, client: c.name, target: dest, status: "not-installed" });
      continue;
    }
    if (opts["dry-run"]) {
      results.push({ skill: name, client: c.name, target: dest, status: "dry-run-uninstalled" });
      continue;
    }
    if (stat.isSymbolicLink()) fs.unlinkSync(dest);
    else fs.rmSync(dest, { recursive: true, force: true });
    results.push({ skill: name, client: c.name, target: dest, status: "uninstalled" });
  }

  if (opts.json) {
    console.log(JSON.stringify({ ok: true, homeDir, results }, null, 2));
  } else {
    console.log(`自定义技能卸载结果 (${name}, home=${homeDir})`);
    for (const r of results) {
      console.log(`- [${r.client}] ${r.target} -> ${r.status}`);
    }
  }
}

function cmdAdd(positional, opts) {
  const name = positional[0];
  if (!name || !SKILL_NAME_RE.test(name)) {
    console.error(`ERROR: 请指定有效技能名称，实际收到: "${name || ""}"`);
    process.exit(1);
  }
  const projectRoot = path.resolve(opts.target || process.cwd());
  const homeDir = path.resolve(opts.home || os.homedir());
  const destDir = path.join(projectRoot, ".agents", "skills", name);

  let srcDir = null;
  if (opts.source) {
    const resolvedSrc = path.resolve(opts.source);
    if (isSingleSkillDir(resolvedSrc) && path.basename(resolvedSrc) === name) {
      srcDir = resolvedSrc;
    } else if (fs.existsSync(path.join(resolvedSrc, name, "SKILL.md"))) {
      srcDir = path.join(resolvedSrc, name);
    }
  } else {
    const clients = detectClientTargets({ homeDir, env: process.env, clientsArg: "all" });
    for (const c of clients) {
      const candidate = path.join(c.skillsDir, name);
      if (fs.existsSync(path.join(candidate, "SKILL.md"))) {
        srcDir = candidate;
        break;
      }
    }
  }

  if (!srcDir) {
    console.error(`ERROR: 未找到可用技能 "${name}"（请检查 --source 或全局技能目录）`);
    process.exit(1);
  }
  if (fs.existsSync(destDir) && fs.realpathSync(destDir) === fs.realpathSync(srcDir)) {
    console.log(`技能 "${name}" 已在目标项目内，跳过自复制。`);
    return;
  }

  const copyRes = copyDirExclusiveWithDiffs(srcDir, destDir);
  if (opts.json) {
    console.log(JSON.stringify({ ok: true, name, source: srcDir, target: destDir, ...copyRes }, null, 2));
  } else {
    console.log(`已将技能 "${name}" 无损导入项目: ${destDir}`);
    console.log(`- 源位置: ${srcDir}`);
    console.log(`- 新增 (${copyRes.created.length}): ${copyRes.created.join(", ") || "无"}`);
    console.log(`- 保留 (${copyRes.kept.length}): ${copyRes.kept.join(", ") || "无"}`);
    if (copyRes.diffs.length > 0) {
      console.log(`- 内容差异文件 (${copyRes.diffs.length}): ${copyRes.diffs.join(", ")}`);
    }
  }
}

function cmdDoctor(positional, opts) {
  const targetRoot = path.resolve(opts.target || process.cwd());
  const homeDir = path.resolve(opts.home || os.homedir());
  const resolved = resolveSkillTargets({
    targetRoot,
    sourceArg: opts.source,
    nameArg: positional[0],
    allFlag: true,
  });
  const detected = detectClientTargets({ homeDir, env: process.env, clientsArg: "all" });

  const report = resolved.entries.map((skill) => {
    const srcManifest = collectDirectoryManifest(skill.dir);
    const clients = detected.map((c) => {
      const dest = path.join(c.skillsDir, skill.name);
      const stat = lstatSafe(dest);
      if (!stat) {
        return { client: c.name, dest, status: "not-installed", diffs: [] };
      }
      const destManifest = collectDirectoryManifest(dest);
      const cmp = compareManifests(srcManifest, destManifest);
      return {
        client: c.name,
        dest,
        status: cmp.equal ? "in-sync" : "out-of-sync",
        diffs: cmp.diffs,
      };
    });
    return { name: skill.name, source: skill.dir, fileCount: srcManifest.size, clients };
  });

  if (opts.json) {
    console.log(JSON.stringify({ ok: true, homeDir, sourceRoot: resolved.sourceRoot, skills: report }, null, 2));
    return;
  }

  console.log(`AWP Skill Doctor (source=${resolved.sourceRoot}, home=${homeDir})`);
  for (const s of report) {
    console.log(`* ${s.name} (${s.fileCount} files)`);
    for (const c of s.clients) {
      const extra = c.diffs.length > 0 ? ` (${c.diffs.join(", ")})` : "";
      console.log(`  - [${c.client}] ${c.status}${extra} -> ${c.dest}`);
    }
  }
}

function buildBundleInstallSh() {
  return [
    "#!/usr/bin/env sh",
    "set -eu",
    "",
    'SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)',
    'SKILLS_SRC="$SCRIPT_DIR/skills"',
    "",
    "FORCE=0",
    "DRY_RUN=0",
    "UNINSTALL=0",
    'HOME_DIR="${HOME:-}"',
    'CLIENTS_ARG=""',
    'TARGETS_ARG=""',
    "",
    'while [ "$#" -gt 0 ]; do',
    '  case "$1" in',
    "    --force) FORCE=1 ;;",
    "    --dry-run) DRY_RUN=1 ;;",
    "    --uninstall) UNINSTALL=1 ;;",
    "    --home) shift; HOME_DIR=\"$1\" ;;",
    "    --home=*) HOME_DIR=\"${1#--home=}\" ;;",
    "    --clients) shift; CLIENTS_ARG=\"$1\" ;;",
    "    --clients=*) CLIENTS_ARG=\"${1#--clients=}\" ;;",
    "    --targets) shift; TARGETS_ARG=\"$1\" ;;",
    "    --targets=*) TARGETS_ARG=\"${1#--targets=}\" ;;",
    "    --help|-h)",
    '      echo "Usage: sh install.sh [--force] [--dry-run] [--uninstall] [--home DIR] [--clients LIST] [--targets LIST]"',
    "      exit 0",
    "      ;;",
    '    *) echo "ERROR: unknown option: $1" >&2; exit 1 ;;',
    "  esac",
    "  shift",
    "done",
    "",
    '[ -n "$HOME_DIR" ] || { echo "ERROR: HOME is not set; pass --home <dir>" >&2; exit 1; }',
    'CODEX_BASE="${CODEX_HOME:-$HOME_DIR/.codex}"',
    'CLAUDE_BASE="${CLAUDE_CONFIG_DIR:-$HOME_DIR/.claude}"',
    'TARGET_LIST=""',
    "",
    "append_target() {",
    '  case "\n$TARGET_LIST\n" in',
    '    *"\n$1\n"*) ;;',
    '    *) [ -z "$TARGET_LIST" ] && TARGET_LIST="$1" || TARGET_LIST="$TARGET_LIST\n$1" ;;',
    "  esac",
    "}",
    "",
    'if [ -n "$TARGETS_ARG" ]; then',
    "  OLD_IFS=$IFS; IFS=','",
    '  for t in $TARGETS_ARG; do [ -n "$t" ] && append_target "$t"; done',
    "  IFS=$OLD_IFS",
    'elif [ -z "$CLIENTS_ARG" ] && [ -n "${AWP_SKILL_TARGETS:-}" ]; then',
    "  OLD_IFS=$IFS",
    '  case "$AWP_SKILL_TARGETS" in *,*) IFS="," ;; *) IFS=":" ;; esac',
    '  for t in $AWP_SKILL_TARGETS; do [ -n "$t" ] && append_target "$t"; done',
    "  IFS=$OLD_IFS",
    "else",
    '  MODE="${CLIENTS_ARG:-auto}"',
    '  if [ "$MODE" = "auto" ]; then',
    '    append_target "$HOME_DIR/.agents/skills"',
    '    if [ -n "${CODEX_HOME:-}" ] || [ -d "$CODEX_BASE" ]; then append_target "$CODEX_BASE/skills"; fi',
    '    if [ -n "${CLAUDE_CONFIG_DIR:-}" ] || [ -d "$CLAUDE_BASE" ]; then append_target "$CLAUDE_BASE/skills"; fi',
    '    [ -d "$HOME_DIR/.cursor/skills" ] && append_target "$HOME_DIR/.cursor/skills"',
    '    [ -d "$HOME_DIR/.gemini/skills" ] && append_target "$HOME_DIR/.gemini/skills"',
    '  elif [ "$MODE" = "all" ]; then',
    '    append_target "$HOME_DIR/.agents/skills"',
    '    append_target "$CODEX_BASE/skills"',
    '    append_target "$CLAUDE_BASE/skills"',
    '    append_target "$HOME_DIR/.cursor/skills"',
    '    append_target "$HOME_DIR/.gemini/skills"',
    "  else",
    "    OLD_IFS=$IFS; IFS=','",
    '    for c in $MODE; do',
    '      case "$c" in',
    '        agents) append_target "$HOME_DIR/.agents/skills" ;;',
    '        codex) append_target "$CODEX_BASE/skills" ;;',
    '        claude) append_target "$CLAUDE_BASE/skills" ;;',
    '        cursor) append_target "$HOME_DIR/.cursor/skills" ;;',
    '        gemini) append_target "$HOME_DIR/.gemini/skills" ;;',
    '        "") ;;',
    '        *) echo "ERROR: unknown client: $c" >&2; exit 1 ;;',
    "      esac",
    "    done",
    "    IFS=$OLD_IFS",
    "  fi",
    "fi",
    "",
    'for skill_dir in "$SKILLS_SRC"/*; do',
    '  [ -d "$skill_dir" ] || continue',
    '  skill_name=$(basename -- "$skill_dir")',
    "  OLD_IFS=$IFS; IFS='\n'",
    "  for skills_root in $TARGET_LIST; do",
    '    dest="$skills_root/$skill_name"',
    '    if [ "$UNINSTALL" -eq 1 ]; then',
    '      if [ -e "$dest" ] || [ -L "$dest" ]; then',
    '        if [ "$DRY_RUN" -eq 1 ]; then echo "- [$skill_name] $dest -> dry-run-uninstalled"; else rm -rf "$dest"; echo "- [$skill_name] $dest -> uninstalled"; fi',
    "      else",
    '        echo "- [$skill_name] $dest -> not-installed"',
    "      fi",
    "      continue",
    "    fi",
    '    if [ -e "$dest" ] || [ -L "$dest" ]; then',
    '      [ "$FORCE" -eq 0 ] && { echo "- [$skill_name] $dest -> skipped-exists"; continue; }',
    '      status="updated"',
    "    else",
    '      status="installed"',
    "    fi",
    '    [ "$DRY_RUN" -eq 1 ] && { echo "- [$skill_name] $dest -> dry-run-$status"; continue; }',
    '    mkdir -p "$skills_root"',
    '    [ -e "$dest" ] || [ -L "$dest" ] && rm -rf "$dest"',
    '    cp -R "$skill_dir" "$dest"',
    '    echo "- [$skill_name] $dest -> $status"',
    "  done",
    "  IFS=$OLD_IFS",
    "done",
    "",
  ].join("\n");
}

function buildBundleInstallPs1() {
  return [
    "param(",
    "  [switch]$Force,",
    "  [switch]$DryRun,",
    "  [switch]$Uninstall,",
    "  [string]$HomeDir,",
    "  [string]$Clients,",
    "  [string]$Targets",
    ")",
    "",
    "$ErrorActionPreference = 'Stop'",
    "$skillsSrc = Join-Path $PSScriptRoot 'skills'",
    "$effectiveHome = if ($HomeDir) { [System.IO.Path]::GetFullPath($HomeDir) } else { [Environment]::GetFolderPath('UserProfile') }",
    "$codexBase = if ($env:CODEX_HOME) { [System.IO.Path]::GetFullPath($env:CODEX_HOME) } else { Join-Path $effectiveHome '.codex' }",
    "$claudeBase = if ($env:CLAUDE_CONFIG_DIR) { [System.IO.Path]::GetFullPath($env:CLAUDE_CONFIG_DIR) } else { Join-Path $effectiveHome '.claude' }",
    "",
    "$resolvedTargets = New-Object System.Collections.Generic.List[string]",
    "function Add-UniqueTarget {",
    "  param([string]$Dir)",
    "  $full = [System.IO.Path]::GetFullPath($Dir)",
    "  if (-not $resolvedTargets.Contains($full)) { $resolvedTargets.Add($full) }",
    "}",
    "",
    "if ($Targets) {",
    "  foreach ($t in ($Targets -split ',')) { if ($t.Trim()) { Add-UniqueTarget $t.Trim() } }",
    "} elseif (-not $Clients -and $env:AWP_SKILL_TARGETS) {",
    "  $sep = if ($env:AWP_SKILL_TARGETS.Contains(',')) { ',' } else { [System.IO.Path]::PathSeparator }",
    "  foreach ($t in ($env:AWP_SKILL_TARGETS -split [regex]::Escape($sep))) { if ($t.Trim()) { Add-UniqueTarget $t.Trim() } }",
    "} else {",
    "  $mode = if ($Clients) { $Clients.ToLowerInvariant() } else { 'auto' }",
    "  if ($mode -eq 'auto') {",
    "    Add-UniqueTarget (Join-Path $effectiveHome '.agents\\skills')",
    "    if ($env:CODEX_HOME -or (Test-Path -LiteralPath $codexBase -PathType Container)) { Add-UniqueTarget (Join-Path $codexBase 'skills') }",
    "    if ($env:CLAUDE_CONFIG_DIR -or (Test-Path -LiteralPath $claudeBase -PathType Container)) { Add-UniqueTarget (Join-Path $claudeBase 'skills') }",
    "    if (Test-Path -LiteralPath (Join-Path $effectiveHome '.cursor\\skills') -PathType Container) { Add-UniqueTarget (Join-Path $effectiveHome '.cursor\\skills') }",
    "    if (Test-Path -LiteralPath (Join-Path $effectiveHome '.gemini\\skills') -PathType Container) { Add-UniqueTarget (Join-Path $effectiveHome '.gemini\\skills') }",
    "  } elseif ($mode -eq 'all') {",
    "    Add-UniqueTarget (Join-Path $effectiveHome '.agents\\skills')",
    "    Add-UniqueTarget (Join-Path $codexBase 'skills')",
    "    Add-UniqueTarget (Join-Path $claudeBase 'skills')",
    "    Add-UniqueTarget (Join-Path $effectiveHome '.cursor\\skills')",
    "    Add-UniqueTarget (Join-Path $effectiveHome '.gemini\\skills')",
    "  } else {",
    "    foreach ($c in ($mode -split ',')) {",
    "      switch ($c.Trim()) {",
    "        'agents' { Add-UniqueTarget (Join-Path $effectiveHome '.agents\\skills') }",
    "        'codex'  { Add-UniqueTarget (Join-Path $codexBase 'skills') }",
    "        'claude' { Add-UniqueTarget (Join-Path $claudeBase 'skills') }",
    "        'cursor' { Add-UniqueTarget (Join-Path $effectiveHome '.cursor\\skills') }",
    "        'gemini' { Add-UniqueTarget (Join-Path $effectiveHome '.gemini\\skills') }",
    "        '' {}",
    "        default { throw \"Unknown client: $c\" }",
    "      }",
    "    }",
    "  }",
    "}",
    "",
    "foreach ($skillDir in (Get-ChildItem -LiteralPath $skillsSrc -Directory)) {",
    "  $skillName = $skillDir.Name",
    "  foreach ($skillsRoot in $resolvedTargets) {",
    "    $dest = Join-Path $skillsRoot $skillName",
    "    $exists = Test-Path -LiteralPath $dest",
    "    if ($Uninstall) {",
    "      if (-not $exists) { Write-Host \"- [$skillName] $dest -> not-installed\"; continue }",
    "      if ($DryRun) { Write-Host \"- [$skillName] $dest -> dry-run-uninstalled\"; continue }",
    "      Remove-Item -LiteralPath $dest -Recurse -Force",
    "      Write-Host \"- [$skillName] $dest -> uninstalled\"",
    "      continue",
    "    }",
    "    if ($exists -and -not $Force) { Write-Host \"- [$skillName] $dest -> skipped-exists\"; continue }",
    "    $status = if ($exists) { 'updated' } else { 'installed' }",
    "    if ($DryRun) { Write-Host \"- [$skillName] $dest -> dry-run-$status\"; continue }",
    "    if (-not (Test-Path -LiteralPath $skillsRoot)) { New-Item -ItemType Directory -Path $skillsRoot -Force | Out-Null }",
    "    if ($exists) { Remove-Item -LiteralPath $dest -Recurse -Force }",
    "    Copy-Item -LiteralPath $skillDir.FullName -Destination $dest -Recurse -Force",
    "    Write-Host \"- [$skillName] $dest -> $status\"",
    "  }",
    "}",
    "",
  ].join("\r\n");
}

function cmdBundle(positional, opts) {
  if (!opts.out) {
    console.error("ERROR: 请指定便携包输出目录，例如: awp skill bundle --all --out ./my-skills-bundle");
    process.exit(1);
  }
  const targetRoot = path.resolve(opts.target || process.cwd());
  const resolved = resolveSkillTargets({
    targetRoot,
    sourceArg: opts.source,
    nameArg: positional[0],
    allFlag: Boolean(opts.all),
    requireExplicitSelection: true,
  });
  if (resolved.entries.length === 0) {
    console.error(`ERROR: 未找到可打包的技能: ${resolved.sourceRoot}`);
    process.exit(1);
  }

  const outDir = path.resolve(opts.out);
  if (fs.existsSync(outDir)) {
    const entries = fs.readdirSync(outDir);
    if (entries.length > 0 && !opts.force) {
      console.error(`ERROR: 输出目录非空，请换目录或传 --force: ${outDir}`);
      process.exit(1);
    }
    if (opts.force) {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  }

  const skillsOut = path.join(outDir, "skills");
  fs.mkdirSync(skillsOut, { recursive: true });
  const bundled = [];
  for (const s of resolved.entries) {
    const mdPath = path.join(s.dir, "SKILL.md");
    if (!fs.existsSync(mdPath)) continue;
    const desc = parseSkillFrontmatter(readFileBufferChecked(mdPath).text).description || "";
    copyDirFiltered(s.dir, path.join(skillsOut, s.name));
    bundled.push({ name: s.name, description: desc });
  }

  const shPath = path.join(outDir, "install.sh");
  fs.writeFileSync(shPath, Buffer.from(buildBundleInstallSh(), "utf8"));
  try {
    fs.chmodSync(shPath, 0o755);
  } catch {
    // Windows chmod noop
  }
  fs.writeFileSync(path.join(outDir, "install.ps1"), Buffer.from(buildBundleInstallPs1(), "utf8"));

  const readmeLines = [
    "# AWP 自定义技能离线便携包",
    "",
    "本便携包不依赖源仓库与 Node.js，可复制到任意 macOS / Linux / Windows 机器使用。",
    "",
    "## 包含技能",
    "",
    ...bundled.map((b) => `- **${b.name}**${b.description ? `：${b.description}` : ""}`),
    "",
    "## 一键安装",
    "",
    "- macOS / Linux：`sh install.sh --force`",
    "- Windows PowerShell：`powershell -ExecutionPolicy Bypass -File install.ps1 -Force`",
    "",
  ];
  fs.writeFileSync(path.join(outDir, "README.md"), Buffer.from(readmeLines.join("\n"), "utf8"));

  if (opts.json) {
    console.log(JSON.stringify({ ok: true, outDir, skills: bundled.map((b) => b.name) }, null, 2));
  } else {
    console.log(`已导出自定义技能离线便携包: ${outDir}`);
    console.log(`- 包含技能 (${bundled.length}): ${bundled.map((b) => b.name).join(", ")}`);
  }
}

function main() {
  const args = process.argv.slice(2);
  const sub = args[0];
  if (!sub || sub === "--help" || sub === "-h" || sub === "help") {
    printHelp();
    return;
  }

  const { opts, positional } = parseArgs(
    args.slice(1),
    new Set(["target", "source", "home", "clients", "targets", "description", "out"]),
  );

  if (sub === "new") return cmdNew(positional, opts);
  if (sub === "list") return cmdList(opts);
  if (sub === "check") return cmdCheck(positional, opts);
  if (sub === "install") return cmdInstall(positional, opts);
  if (sub === "uninstall") return cmdUninstall(positional, opts);
  if (sub === "add") return cmdAdd(positional, opts);
  if (sub === "doctor") return cmdDoctor(positional, opts);
  if (sub === "bundle") return cmdBundle(positional, opts);

  console.error(`ERROR: 未知 skill 子命令 "${sub}"，运行 awp skill --help 查看可用命令。`);
  process.exit(1);
}

try {
  main();
} catch (err) {
  console.error(`ERROR: ${err.message}`);
  process.exit(1);
}
