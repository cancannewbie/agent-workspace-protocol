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
  discoverSkillsInDir,
  extractZipSafe,
  isExternalOrAnchorLink,
  lstatSafe,
  parseArgs,
  parseSkillFrontmatter,
  readFileBufferChecked,
  readUserConfig,
  scanMarkdownLinks,
  sha256Buffer,
  splitPathList,
  toValidSkillName,
  walkFilesNoFollow,
  writeFileExclusive,
  writeUserConfig,
} from "./_shared.mjs";
import { detectClientTargets } from "./install.mjs";

function printHelp() {
  console.log(`AWP 自定义技能管理 (awp skill)

用法:
  awp skill <subcommand> [options]

常用本地目录加载与管理:
  source <add|list|remove|prune>  绑定/管理本地技能目录（配置存 ~/.awp/config.json）
  load <name|path>                加载指定技能正文与附带资源（支持裸目录检测与模糊提示）
  search <keyword>                跨项目、本地绑定源与全局目录模糊搜索技能
  wrap <dir>                      为尚无 SKILL.md 的本地目录无损生成标准 SKILL.md
  sync [name]                     按 SHA-256 增量同步本地源技能至全局客户端或项目（--to-project）

标准技能生命周期:
  new <name>          创建规范自定义技能骨架（--with-scripts, --description, --source）
  list                盘点项目、已绑定本地源及本机各客户端全局目录下的全部技能
  check [name|path]   校验自定义技能规范（frontmatter、大小写、无BOM、断链与硬编码警告）
  install [name|path] 同步一个或全部（--all）技能到客户端全局目录（--force, --clients, --home）
  uninstall <name>    从客户端全局目录仅卸载指定技能（不影响同级其他技能）
  add <name|path|zip> 将本地/全局技能或 .zip 压缩包默认安装到项目 .agents/skills/（--target <项目根>）
  doctor [name|path]  核验技能源与全局副本的 SHA-256 一致性
  bundle [name]       导出含零 Node.js 降级安装脚本的离线多技能便携包（--out <dir>, --all）`);
}

function isSingleSkillDir(dirPath) {
  return Boolean(lstatSafe(path.join(dirPath, "SKILL.md")));
}

function looksLikePath(input) {
  if (!input) return false;
  return (
    input.includes("/") ||
    input.includes("\\") ||
    input.startsWith(".") ||
    /^[a-zA-Z]:/.test(input) ||
    fs.existsSync(path.resolve(input))
  );
}

function getRegisteredSources(homeDir) {
  const cfg = readUserConfig(homeDir);
  const envDirs = splitPathList(process.env.AWP_SKILL_SOURCES);
  const seen = new Set();
  const sources = [];

  for (const dir of cfg.skillSources) {
    const abs = path.resolve(dir);
    if (seen.has(abs)) continue;
    seen.add(abs);
    const exists = fs.existsSync(abs) && Boolean(lstatSafe(abs)?.isDirectory());
    sources.push({
      dir: abs,
      origin: "config",
      exists,
      skills: exists ? discoverSkillsInDir(abs) : [],
    });
  }

  for (const dir of envDirs) {
    const abs = path.resolve(dir);
    if (seen.has(abs)) continue;
    seen.add(abs);
    const exists = fs.existsSync(abs) && Boolean(lstatSafe(abs)?.isDirectory());
    sources.push({
      dir: abs,
      origin: "env",
      exists,
      skills: exists ? discoverSkillsInDir(abs) : [],
    });
  }

  return sources;
}

function collectFullInventory({ targetRoot, homeDir, sourceArg }) {
  const items = [];
  if (sourceArg) {
    const abs = path.resolve(sourceArg);
    if (!fs.existsSync(abs)) {
      throw new Error(`技能源目录不存在: ${abs}`);
    }
    for (const s of discoverSkillsInDir(abs)) {
      items.push({ ...s, scope: "source", sourceRoot: abs });
    }
    return items;
  }

  const projectSkillsDir = path.join(targetRoot, ".agents", "skills");
  if (fs.existsSync(projectSkillsDir)) {
    for (const s of discoverSkillsInDir(projectSkillsDir)) {
      items.push({ ...s, scope: "project", sourceRoot: projectSkillsDir });
    }
  }

  for (const src of getRegisteredSources(homeDir)) {
    if (!src.exists) continue;
    for (const s of src.skills) {
      items.push({ ...s, scope: "local-source", sourceRoot: src.dir, sourceOrigin: src.origin });
    }
  }

  const clients = detectClientTargets({ homeDir, env: process.env, clientsArg: "all" });
  for (const c of clients) {
    if (!fs.existsSync(c.skillsDir)) continue;
    for (const s of discoverSkillsInDir(c.skillsDir)) {
      items.push({ ...s, scope: c.name, sourceRoot: c.skillsDir });
    }
  }

  return items;
}

function resolveSkillTargets({
  targetRoot,
  homeDir,
  sourceArg,
  nameArg,
  allFlag,
  requireExplicitSelection = false,
  includeGlobalClients = false,
}) {
  // 1. 直接传入路径作为首个参数
  if (nameArg && looksLikePath(nameArg)) {
    const abs = path.resolve(nameArg);
    if (!fs.existsSync(abs)) {
      throw new Error(`指定路径不存在: ${abs}`);
    }
    if (isSingleSkillDir(abs)) {
      const fm = parseSkillFrontmatter(readFileBufferChecked(path.join(abs, "SKILL.md")).text);
      return {
        mode: "direct-single",
        sourceRoot: path.dirname(abs),
        entries: [{ name: path.basename(abs), dir: abs, frontmatterName: fm.name, description: fm.description || "", shadowed: [] }],
      };
    }
    const discovered = discoverSkillsInDir(abs);
    if (discovered.length === 0) {
      return { mode: "direct-bare", sourceRoot: abs, entries: [] };
    }
    return {
      mode: "direct-multi",
      sourceRoot: abs,
      entries: discovered.map((d) => ({ ...d, shadowed: [] })),
    };
  }

  // 2. 显式传入 --source
  if (sourceArg) {
    const rawSource = path.resolve(sourceArg);
    if (!fs.existsSync(rawSource)) {
      throw new Error(`技能源目录不存在: ${rawSource}`);
    }
    const discovered = discoverSkillsInDir(rawSource);
    if (nameArg) {
      const matched = discovered.filter((d) => d.name === nameArg);
      if (matched.length === 0) {
        throw new Error(`未在 ${rawSource} 中找到技能 "${nameArg}"`);
      }
      return {
        mode: "source-single",
        sourceRoot: rawSource,
        entries: matched.map((d) => ({ ...d, shadowed: [] })),
      };
    }
    if (requireExplicitSelection && !allFlag) {
      if (isSingleSkillDir(rawSource) && discovered.length === 1) {
        return { mode: "source-single", sourceRoot: path.dirname(rawSource), entries: [{ ...discovered[0], shadowed: [] }] };
      }
      throw new Error("请指定技能名称 <name> 或传入 --all");
    }
    return { mode: "source-multi", sourceRoot: rawSource, entries: discovered.map((d) => ({ ...d, shadowed: [] })) };
  }

  // 3. 默认路径：项目 .agents/skills -> 已绑定本地源 -> (可选)全局客户端
  const candidates = [];
  const projectSkillsDir = path.join(targetRoot, ".agents", "skills");
  if (fs.existsSync(projectSkillsDir)) {
    for (const s of discoverSkillsInDir(projectSkillsDir)) {
      candidates.push({ ...s, scope: "project", sourceRoot: projectSkillsDir });
    }
  }
  const localSources = getRegisteredSources(homeDir);
  for (const src of localSources) {
    if (!src.exists) continue;
    for (const s of src.skills) {
      candidates.push({ ...s, scope: "local-source", sourceRoot: src.dir });
    }
  }
  if (includeGlobalClients) {
    const clients = detectClientTargets({ homeDir, env: process.env, clientsArg: "all" });
    for (const c of clients) {
      if (!fs.existsSync(c.skillsDir)) continue;
      for (const s of discoverSkillsInDir(c.skillsDir)) {
        candidates.push({ ...s, scope: c.name, sourceRoot: c.skillsDir });
      }
    }
  }

  if (nameArg) {
    if (!SKILL_NAME_RE.test(nameArg)) {
      throw new Error(`无效技能名称 "${nameArg}"，必须匹配 ^[a-z0-9]+(?:-[a-z0-9]+)*$`);
    }
    const hits = candidates.filter((c) => c.name === nameArg);
    if (hits.length === 0) {
      return { mode: "not-found", sourceRoot: projectSkillsDir, entries: [], allCandidates: candidates };
    }
    const primary = hits[0];
    const shadowed = hits.slice(1).map((h) => ({ scope: h.scope, dir: h.dir }));
    return {
      mode: "resolved-single",
      sourceRoot: primary.sourceRoot,
      entries: [{ ...primary, shadowed }],
    };
  }

  if (requireExplicitSelection && !allFlag) {
    throw new Error("请指定技能名称 <name>、技能路径，或传入 --all");
  }

  // 批量默认：若项目内已有技能则取项目内，否则取已绑定本地源（去重按优先级）
  const projectEntries = candidates.filter((c) => c.scope === "project");
  const pool = projectEntries.length > 0 ? projectEntries : candidates.filter((c) => c.scope === "local-source");
  const byName = new Map();
  for (const item of pool) {
    if (!byName.has(item.name)) {
      byName.set(item.name, { primary: item, shadowed: [] });
    } else {
      byName.get(item.name).shadowed.push({ scope: item.scope, dir: item.dir });
    }
  }
  const entries = [...byName.values()].map((v) => ({ ...v.primary, shadowed: v.shadowed }));
  return {
    mode: "resolved-multi",
    sourceRoot: projectEntries.length > 0 ? projectSkillsDir : (localSources[0]?.dir || projectSkillsDir),
    entries,
  };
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

function cmdSource(positional, opts) {
  const action = positional[0] || "list";
  const homeDir = path.resolve(opts.home || os.homedir());

  if (action === "list") {
    const sources = getRegisteredSources(homeDir);
    if (opts.json) {
      console.log(JSON.stringify({ ok: true, homeDir, sources }, null, 2));
      return;
    }
    console.log(`已登记本地技能源 (${homeDir}/.awp/config.json):`);
    if (sources.length === 0) {
      console.log("- 暂无（可用 `awp skill source add <目录>` 绑定本地技能目录）");
      return;
    }
    for (const s of sources) {
      const status = s.exists ? `ok, ${s.skills.length} skills` : "missing";
      const names = s.skills.map((k) => k.name).join(", ");
      console.log(`- [${s.origin}] ${s.dir} (${status})${names ? `: ${names}` : ""}`);
    }
    return;
  }

  if (action === "add") {
    const rawDir = positional[1];
    if (!rawDir) {
      throw new Error("请提供要绑定的本地目录: awp skill source add <dir>");
    }
    const absDir = path.resolve(rawDir);
    const st = lstatSafe(absDir);
    if (!st || !st.isDirectory()) {
      throw new Error(`目录不存在或不是有效目录: ${absDir}`);
    }
    const cfg = readUserConfig(homeDir);
    const already = cfg.skillSources.includes(absDir);
    if (!already) {
      cfg.skillSources.push(absDir);
      writeUserConfig(homeDir, cfg);
    }
    const discovered = discoverSkillsInDir(absDir);
    if (opts.json) {
      console.log(JSON.stringify({ ok: true, dir: absDir, added: !already, discoveredCount: discovered.length, skills: discovered.map((s) => s.name) }, null, 2));
      return;
    }
    console.log(`${already ? "已存在本地技能源" : "已绑定本地技能源"}: ${absDir}`);
    console.log(`- 发现标准技能 (${discovered.length}): ${discovered.map((s) => s.name).join(", ") || "暂无"}`);
    if (discovered.length === 0) {
      console.log(`- 提示: 如该目录是脚本/文档裸目录，可运行: awp skill wrap "${absDir}"`);
    }
    return;
  }

  if (action === "remove") {
    const rawDir = positional[1];
    if (!rawDir) {
      throw new Error("请提供要解绑的目录: awp skill source remove <dir>");
    }
    const absDir = path.resolve(rawDir);
    const cfg = readUserConfig(homeDir);
    const before = cfg.skillSources.length;
    cfg.skillSources = cfg.skillSources.filter((d) => d !== absDir);
    const removed = cfg.skillSources.length < before;
    if (removed) {
      writeUserConfig(homeDir, cfg);
    }
    if (opts.json) {
      console.log(JSON.stringify({ ok: true, dir: absDir, removed }, null, 2));
    } else {
      console.log(removed ? `已解绑本地技能源（磁盘原目录已保留）: ${absDir}` : `未在配置中找到该源: ${absDir}`);
    }
    return;
  }

  if (action === "prune") {
    const cfg = readUserConfig(homeDir);
    const kept = [];
    const pruned = [];
    for (const d of cfg.skillSources) {
      if (fs.existsSync(d) && Boolean(lstatSafe(d)?.isDirectory())) kept.push(d);
      else pruned.push(d);
    }
    if (pruned.length > 0) {
      cfg.skillSources = kept;
      writeUserConfig(homeDir, cfg);
    }
    if (opts.json) {
      console.log(JSON.stringify({ ok: true, pruned, remaining: kept }, null, 2));
    } else {
      console.log(`清理失效本地源完成: 移除 ${pruned.length} 项，保留 ${kept.length} 项`);
      for (const p of pruned) console.log(`- 已移除失效路径: ${p}`);
    }
    return;
  }

  throw new Error(`未知 source 子命令 "${action}"，可选: add, list, remove, prune`);
}

function cmdLoad(positional, opts) {
  const query = positional[0];
  if (!query) {
    throw new Error("请指定要加载的技能名称或本地目录路径: awp skill load <name|path>");
  }
  const targetRoot = path.resolve(opts.target || process.cwd());
  const homeDir = path.resolve(opts.home || os.homedir());

  const resolved = resolveSkillTargets({
    targetRoot,
    homeDir,
    sourceArg: opts.source,
    nameArg: query,
    allFlag: false,
    includeGlobalClients: true,
  });

  if (resolved.mode === "direct-bare") {
    const existingFiles = walkFilesNoFollow(resolved.sourceRoot).files
      .map((f) => path.relative(resolved.sourceRoot, f).split(path.sep).join("/"))
      .slice(0, 20);
    if (opts.json) {
      console.log(JSON.stringify({
        ok: false,
        code: "MISSING_SKILL_MD",
        dir: resolved.sourceRoot,
        files: existingFiles,
        hint: `awp skill wrap "${resolved.sourceRoot}"`,
      }, null, 2));
    } else {
      console.error(`目录 "${resolved.sourceRoot}" 尚无 SKILL.md（未包装为标准技能）。`);
      console.error(`- 目录现有文件 (${existingFiles.length}): ${existingFiles.join(", ") || "空目录"}`);
      console.error(`- 建议操作: 运行 \`awp skill wrap "${resolved.sourceRoot}"\` 无损生成标准 SKILL.md 后再加载。`);
    }
    process.exit(2);
  }

  if (resolved.mode === "direct-multi") {
    if (opts.json) {
      console.log(JSON.stringify({
        ok: false,
        code: "MULTI_SKILL_DIR",
        dir: resolved.sourceRoot,
        skills: resolved.entries.map((e) => ({ name: e.name, dir: e.dir, description: e.description })),
      }, null, 2));
    } else {
      console.log(`目录 "${resolved.sourceRoot}" 包含 ${resolved.entries.length} 个技能，请指定其中之一加载：`);
      for (const e of resolved.entries) {
        console.log(`- ${e.name}${e.description ? ` — ${e.description}` : ""}`);
      }
      console.log(`示例: awp skill load <name> --source "${resolved.sourceRoot}"`);
    }
    process.exit(1);
  }

  if (resolved.mode === "not-found" || resolved.entries.length === 0) {
    const q = query.toLowerCase();
    const suggestions = [];
    const seen = new Set();
    for (const c of resolved.allCandidates || []) {
      const hay = `${c.name} ${c.description}`.toLowerCase();
      if (hay.includes(q) && !seen.has(c.dir)) {
        seen.add(c.dir);
        suggestions.push({ name: c.name, scope: c.scope, dir: c.dir, description: c.description });
      }
    }
    if (opts.json) {
      console.log(JSON.stringify({ ok: false, code: "NOT_FOUND", query, suggestions }, null, 2));
    } else {
      console.error(`未找到技能 "${query}"。`);
      if (suggestions.length > 0) {
        console.error("相近候选技能：");
        for (const s of suggestions) {
          console.error(`- [${s.scope}] ${s.name} (${s.dir})`);
        }
      } else {
        console.error("提示: 可先用 `awp skill source add <本地技能目录>` 绑定目录，或运行 `awp skill search <关键词>`。");
      }
    }
    process.exit(1);
  }

  const skill = resolved.entries[0];
  const skillMdPath = path.join(skill.dir, "SKILL.md");
  const content = readFileBufferChecked(skillMdPath).text;
  const fm = parseSkillFrontmatter(content);
  const resources = walkFilesNoFollow(skill.dir).files
    .map((f) => path.relative(skill.dir, f).split(path.sep).join("/"))
    .filter((rel) => rel !== "SKILL.md");

  if (opts.json) {
    console.log(JSON.stringify({
      ok: true,
      name: skill.name,
      frontmatterName: fm.name,
      description: fm.description,
      scope: skill.scope || "source",
      dir: skill.dir,
      shadowed: skill.shadowed || [],
      resources,
      content,
    }, null, 2));
    return;
  }

  console.log(`=== 已加载技能: ${skill.name} ===`);
  console.log(`- 目录: ${skill.dir}`);
  console.log(`- 来源: ${skill.scope || "source"}`);
  if (skill.shadowed && skill.shadowed.length > 0) {
    console.log(`- 注意: 另有 ${skill.shadowed.length} 个同名技能被高优先级源覆盖（可用 --source 显式指定）:`);
    for (const sh of skill.shadowed) console.log(`  * [${sh.scope}] ${sh.dir}`);
  }
  if (resources.length > 0) {
    console.log(`- 附带资源 (${resources.length}): ${resources.join(", ")}`);
  }
  console.log("\n--- SKILL.md ---");
  console.log(content.trimEnd());
}

function cmdSearch(positional, opts) {
  const keyword = (positional[0] || "").trim();
  if (!keyword) {
    throw new Error("请提供搜索关键词: awp skill search <keyword>");
  }
  const targetRoot = path.resolve(opts.target || process.cwd());
  const homeDir = path.resolve(opts.home || os.homedir());
  const inventory = collectFullInventory({ targetRoot, homeDir, sourceArg: opts.source });
  const q = keyword.toLowerCase();
  const matches = inventory.filter((item) =>
    `${item.name} ${item.description}`.toLowerCase().includes(q),
  );

  if (opts.json) {
    console.log(JSON.stringify({ ok: true, keyword, count: matches.length, matches }, null, 2));
    return;
  }
  console.log(`搜索 "${keyword}" 命中 ${matches.length} 项:`);
  for (const m of matches) {
    const shortDesc = m.description.length > 64 ? `${m.description.slice(0, 61)}...` : m.description;
    console.log(`- [${m.scope}] ${m.name} (${m.dir})${shortDesc ? ` — ${shortDesc}` : ""}`);
  }
}

function cmdWrap(positional, opts) {
  const rawDir = positional[0];
  if (!rawDir) {
    throw new Error("请指定要包装为标准技能的目录: awp skill wrap <dir>");
  }
  const absDir = path.resolve(rawDir);
  const st = lstatSafe(absDir);
  if (!st || !st.isDirectory()) {
    throw new Error(`目标目录不存在: ${absDir}`);
  }
  const skillMdPath = path.join(absDir, "SKILL.md");
  if (lstatSafe(skillMdPath)) {
    throw new Error(`目录已存在 SKILL.md，无需重复包装: ${skillMdPath}`);
  }

  const skillName = opts.name ? opts.name.trim() : toValidSkillName(path.basename(absDir));
  if (!SKILL_NAME_RE.test(skillName)) {
    throw new Error(`无效技能名 "${skillName}"，必须匹配 ^[a-z0-9]+(?:-[a-z0-9]+)*$`);
  }
  const desc = opts.description || `Custom skill ${skillName} wrapped by AWP. Use when the user asks to run or use ${skillName}.`;
  const existingFiles = walkFilesNoFollow(absDir).files
    .map((f) => path.relative(absDir, f).split(path.sep).join("/"))
    .slice(0, 20);

  const lines = [
    "---",
    `name: ${skillName}`,
    `description: ${JSON.stringify(desc)}`,
    "---",
    "",
    `# ${skillName}`,
    "",
    "## 目录现有资源",
    "",
    ...(existingFiles.length > 0
      ? existingFiles.map((f) => `- [${f}](${f})`)
      : ["- （当前目录暂无其他文件，可按需补充 `references/` 或 `scripts/`）"]),
    "",
    "## 使用指引",
    "",
    "1. 按以上目录资源与用户需求执行任务，保持原脚本与约束完整。",
    "",
  ];
  writeFileExclusive(skillMdPath, lines.join("\n"));

  if (opts.json) {
    console.log(JSON.stringify({ ok: true, name: skillName, dir: absDir, created: "SKILL.md", existingFiles }, null, 2));
  } else {
    console.log(`已无损包装为标准 AWP 技能 "${skillName}": ${skillMdPath}`);
    console.log(`- 保留现有文件 (${existingFiles.length}): ${existingFiles.join(", ") || "无"}`);
  }
}

function cmdSync(positional, opts) {
  const targetRoot = path.resolve(opts.target || process.cwd());
  const homeDir = path.resolve(opts.home || os.homedir());
  const nameArg = positional[0];
  const resolved = resolveSkillTargets({
    targetRoot,
    homeDir,
    sourceArg: opts.source,
    nameArg,
    allFlag: true,
  });

  if (resolved.entries.length === 0) {
    throw new Error("未找到可同步的技能（请先用 `awp skill source add <目录>` 绑定本地技能源或传 --source）");
  }

  const results = [];
  if (opts["to-project"]) {
    const projectSkillsRoot = path.join(targetRoot, ".agents", "skills");
    for (const skill of resolved.entries) {
      const destDir = path.join(projectSkillsRoot, skill.name);
      if (fs.existsSync(destDir) && fs.realpathSync(destDir) === fs.realpathSync(skill.dir)) {
        results.push({ skill: skill.name, target: destDir, status: "skipped-source-self", diffs: [] });
        continue;
      }
      if (!lstatSafe(destDir)) {
        if (!opts["dry-run"]) copyDirFiltered(skill.dir, destDir);
        results.push({ skill: skill.name, target: destDir, status: opts["dry-run"] ? "dry-run-installed" : "installed", diffs: [] });
        continue;
      }
      const cmp = compareManifests(collectDirectoryManifest(skill.dir), collectDirectoryManifest(destDir));
      if (cmp.equal) {
        results.push({ skill: skill.name, target: destDir, status: "in-sync", diffs: [] });
        continue;
      }
      if (opts["dry-run"]) {
        results.push({ skill: skill.name, target: destDir, status: "dry-run-updated", diffs: cmp.diffs });
        continue;
      }
      fs.rmSync(destDir, { recursive: true, force: true });
      copyDirFiltered(skill.dir, destDir);
      results.push({ skill: skill.name, target: destDir, status: "updated", diffs: cmp.diffs });
    }
  } else {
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

    const installMissing = Boolean(opts.force || opts.clients || opts.targets || nameArg);
    for (const skill of resolved.entries) {
      const srcManifest = collectDirectoryManifest(skill.dir);
      for (const t of targetRoots) {
        const destDir = path.join(t.skillsDir, skill.name);
        const stat = lstatSafe(destDir);
        if (!stat) {
          if (!installMissing) {
            results.push({ skill: skill.name, client: t.client, target: destDir, status: "not-installed-skipped", diffs: [] });
            continue;
          }
          if (!opts["dry-run"]) {
            fs.mkdirSync(t.skillsDir, { recursive: true });
            copyDirFiltered(skill.dir, destDir);
          }
          results.push({ skill: skill.name, client: t.client, target: destDir, status: opts["dry-run"] ? "dry-run-installed" : "installed", diffs: [] });
          continue;
        }
        const cmp = compareManifests(srcManifest, collectDirectoryManifest(destDir));
        if (cmp.equal) {
          results.push({ skill: skill.name, client: t.client, target: destDir, status: "in-sync", diffs: [] });
          continue;
        }
        if (opts["dry-run"]) {
          results.push({ skill: skill.name, client: t.client, target: destDir, status: "dry-run-updated", diffs: cmp.diffs });
          continue;
        }
        if (stat.isSymbolicLink()) fs.unlinkSync(destDir);
        else fs.rmSync(destDir, { recursive: true, force: true });
        copyDirFiltered(skill.dir, destDir);
        results.push({ skill: skill.name, client: t.client, target: destDir, status: "updated", diffs: cmp.diffs });
      }
    }
  }

  if (opts.json) {
    console.log(JSON.stringify({ ok: true, toProject: Boolean(opts["to-project"]), results }, null, 2));
  } else {
    console.log(`技能增量同步完成 (${opts["to-project"] ? "项目模式" : `全局模式 home=${homeDir}`}):`);
    for (const r of results) {
      const clientTag = r.client ? ` -> ${r.client}` : "";
      const diffNote = r.diffs.length > 0 ? ` (${r.diffs.join(", ")})` : "";
      console.log(`- [${r.skill}${clientTag}] ${r.status}${diffNote} -> ${r.target}`);
    }
  }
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
  const homeDir = path.resolve(opts.home || os.homedir());
  const locations = collectFullInventory({ targetRoot, homeDir, sourceArg: opts.source });

  const nameMap = new Map();
  for (const s of locations) {
    if (!nameMap.has(s.name)) nameMap.set(s.name, new Set());
    nameMap.get(s.name).add(s.dir);
  }
  const duplicateNames = [...nameMap.entries()].filter(([, dirs]) => dirs.size > 1).map(([n]) => n);

  if (opts.json) {
    console.log(JSON.stringify({ ok: true, targetRoot, homeDir, duplicateNames, skills: locations }, null, 2));
    return;
  }

  console.log(`AWP 技能盘点 (project=${path.join(targetRoot, ".agents", "skills")}, home=${homeDir})`);
  if (locations.length === 0) {
    console.log("- 暂无技能");
    return;
  }
  for (const s of locations) {
    const shortDesc = s.description.length > 64 ? `${s.description.slice(0, 61)}...` : s.description;
    console.log(`- [${s.scope}] ${s.name}${shortDesc ? ` — ${shortDesc}` : ""}`);
  }
  if (duplicateNames.length > 0) {
    console.log(`- 提示: 存在多源同名技能 (${duplicateNames.join(", ")})，可用 --source 或直接传路径指定。`);
  }
}

function cmdCheck(positional, opts) {
  const targetRoot = path.resolve(opts.target || process.cwd());
  const homeDir = path.resolve(opts.home || os.homedir());
  const resolved = resolveSkillTargets({
    targetRoot,
    homeDir,
    sourceArg: opts.source,
    nameArg: positional[0],
    allFlag: true,
  });

  if (resolved.mode === "direct-bare") {
    const bareResult = inspectSingleSkill(path.basename(resolved.sourceRoot), resolved.sourceRoot);
    if (opts.json) {
      console.log(JSON.stringify({ ok: false, sourceRoot: resolved.sourceRoot, results: [bareResult] }, null, 2));
    } else {
      console.log(`自定义技能体检 (${resolved.sourceRoot})`);
      console.log(`- ${bareResult.name}: FAIL (errors=${bareResult.errors.length})`);
      for (const err of bareResult.errors) console.log(`  [ERROR] ${err}`);
    }
    process.exit(1);
  }

  if (resolved.mode === "not-found") {
    throw new Error(`未找到技能 "${positional[0]}"`);
  }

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
    homeDir,
    sourceArg: opts.source,
    nameArg: positional[0],
    allFlag: Boolean(opts.all),
    requireExplicitSelection: true,
  });

  if (resolved.mode === "direct-bare") {
    throw new Error(`目录 "${resolved.sourceRoot}" 缺少 SKILL.md，请先运行: awp skill wrap "${resolved.sourceRoot}"`);
  }
  if (resolved.mode === "not-found") {
    throw new Error(`未找到技能 "${positional[0]}"`);
  }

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

function applyForceOverwriteDiffs(srcDir, destDir, diffRels) {
  const updated = [];
  for (const rel of diffRels) {
    const srcFile = path.join(srcDir, ...rel.split("/"));
    const destFile = path.join(destDir, ...rel.split("/"));
    const stat = lstatSafe(destFile);
    if (stat && !stat.isSymbolicLink() && stat.isFile()) {
      const buf = fs.readFileSync(srcFile);
      if (sha256Buffer(buf) !== sha256Buffer(fs.readFileSync(destFile))) {
        fs.writeFileSync(destFile, buf);
        updated.push(rel);
      }
    }
  }
  return updated;
}

function resolveSkillFromZip(absZipPath, tmpExtractDir) {
  const zipRes = extractZipSafe(absZipPath, tmpExtractDir);
  if (isSingleSkillDir(tmpExtractDir)) {
    const fm = parseSkillFrontmatter(readFileBufferChecked(path.join(tmpExtractDir, "SKILL.md")).text);
    const skillName =
      fm.name && SKILL_NAME_RE.test(fm.name)
        ? fm.name
        : toValidSkillName(path.basename(absZipPath, path.extname(absZipPath)));
    return { skillRoot: tmpExtractDir, skillName, skippedSymlinks: zipRes.skippedSymlinks };
  }

  const found = discoverSkillsInDir(tmpExtractDir, { maxDepth: 2 });
  if (found.length === 1) {
    const item = found[0];
    const skillName =
      item.frontmatterName && SKILL_NAME_RE.test(item.frontmatterName)
        ? item.frontmatterName
        : toValidSkillName(item.name);
    return { skillRoot: item.dir, skillName, skippedSymlinks: zipRes.skippedSymlinks };
  }
  if (found.length > 1) {
    const names = found.map((s) => s.name).join(", ");
    throw new Error(`压缩包 "${absZipPath}" 包含多个技能 (${names})，请先解压后使用 --source 指定单个技能导入。`);
  }
  const err = new Error(`压缩包 "${absZipPath}" 中未找到 SKILL.md，请确认技能结构或解压后运行 awp skill wrap。`);
  err.exitCode = 2;
  throw err;
}

function cmdAdd(positional, opts) {
  const nameOrPath = positional[0];
  if (!nameOrPath) {
    console.error("ERROR: 请指定技能名称、本地技能目录或 .zip 压缩包路径");
    process.exit(1);
  }
  const projectRoot = path.resolve(opts.target || process.cwd());
  const homeDir = path.resolve(opts.home || os.homedir());

  const candidateZipPath = path.resolve(nameOrPath);
  const zipStat = lstatSafe(candidateZipPath);
  if (
    zipStat &&
    !zipStat.isSymbolicLink() &&
    zipStat.isFile() &&
    candidateZipPath.toLowerCase().endsWith(".zip")
  ) {
    const tmpExtractDir = fs.mkdtempSync(path.join(os.tmpdir(), "awp-zip-skill-"));
    try {
      const { skillRoot, skillName, skippedSymlinks } = resolveSkillFromZip(candidateZipPath, tmpExtractDir);
      const destDir = path.join(projectRoot, ".agents", "skills", skillName);
      const copyRes = copyDirExclusiveWithDiffs(skillRoot, destDir);
      let updated = [];
      let remainingDiffs = copyRes.diffs;
      if (opts.force && copyRes.diffs.length > 0) {
        updated = applyForceOverwriteDiffs(skillRoot, destDir, copyRes.diffs);
        const updatedSet = new Set(updated);
        copyRes.kept = copyRes.kept.filter((k) => !updatedSet.has(k));
        remainingDiffs = copyRes.diffs.filter((d) => !updatedSet.has(d));
      }
      const payload = {
        ok: true,
        fromZip: true,
        name: skillName,
        source: candidateZipPath,
        target: destDir,
        created: copyRes.created,
        updated,
        kept: copyRes.kept,
        diffs: remainingDiffs,
        skippedSymlinks,
      };
      if (opts.json) {
        console.log(JSON.stringify(payload, null, 2));
      } else {
        console.log(`已从 .zip 压缩包安装技能 "${skillName}" 至项目内目录: ${destDir}`);
        console.log(`- 源压缩包: ${candidateZipPath}`);
        console.log(`- 新增 (${payload.created.length}): ${payload.created.join(", ") || "无"}`);
        if (updated.length > 0) {
          console.log(`- 强制更新 (${updated.length}): ${updated.join(", ")}`);
        }
        console.log(`- 保留 (${payload.kept.length}): ${payload.kept.join(", ") || "无"}`);
        if (remainingDiffs.length > 0) {
          console.log(`- 内容差异文件 (${remainingDiffs.length}): ${remainingDiffs.join(", ")}（可加 --force 覆盖）`);
        }
        if (skippedSymlinks.length > 0) {
          console.log(`- 已跳过符号链接条目 (${skippedSymlinks.length}): ${skippedSymlinks.join(", ")}`);
        }
      }
      return;
    } finally {
      fs.rmSync(tmpExtractDir, { recursive: true, force: true });
    }
  }

  const resolved = resolveSkillTargets({
    targetRoot: projectRoot,
    homeDir,
    sourceArg: opts.source,
    nameArg: nameOrPath,
    allFlag: false,
    includeGlobalClients: true,
  });

  if (resolved.mode === "direct-bare") {
    throw new Error(`目录 "${resolved.sourceRoot}" 缺少 SKILL.md，请先运行: awp skill wrap "${resolved.sourceRoot}"`);
  }
  if (resolved.mode === "direct-multi") {
    throw new Error(`"${resolved.sourceRoot}" 包含多个技能，请使用: awp skill add <name> --source "${resolved.sourceRoot}" --target "${projectRoot}"`);
  }
  if (resolved.mode === "not-found" || resolved.entries.length === 0) {
    throw new Error(`未找到可用技能 "${nameOrPath}"（请检查 --source、已绑定本地源或全局技能目录）`);
  }

  const skill = resolved.entries[0];
  const destDir = path.join(projectRoot, ".agents", "skills", skill.name);
  if (fs.existsSync(destDir) && fs.realpathSync(destDir) === fs.realpathSync(skill.dir)) {
    if (opts.json) {
      console.log(JSON.stringify({ ok: true, name: skill.name, source: skill.dir, target: destDir, created: [], updated: [], kept: [], diffs: [] }, null, 2));
    } else {
      console.log(`技能 "${skill.name}" 已在目标项目内，跳过自复制。`);
    }
    return;
  }

  const copyRes = copyDirExclusiveWithDiffs(skill.dir, destDir);
  let updated = [];
  let remainingDiffs = copyRes.diffs;
  if (opts.force && copyRes.diffs.length > 0) {
    updated = applyForceOverwriteDiffs(skill.dir, destDir, copyRes.diffs);
    const updatedSet = new Set(updated);
    copyRes.kept = copyRes.kept.filter((k) => !updatedSet.has(k));
    remainingDiffs = copyRes.diffs.filter((d) => !updatedSet.has(d));
  }
  if (opts.json) {
    console.log(JSON.stringify({ ok: true, name: skill.name, source: skill.dir, target: destDir, ...copyRes, updated, diffs: remainingDiffs }, null, 2));
  } else {
    console.log(`已将技能 "${skill.name}" 无损导入项目: ${destDir}`);
    console.log(`- 源位置: ${skill.dir}`);
    console.log(`- 新增 (${copyRes.created.length}): ${copyRes.created.join(", ") || "无"}`);
    if (updated.length > 0) {
      console.log(`- 强制更新 (${updated.length}): ${updated.join(", ")}`);
    }
    console.log(`- 保留 (${copyRes.kept.length}): ${copyRes.kept.join(", ") || "无"}`);
    if (remainingDiffs.length > 0) {
      console.log(`- 内容差异文件 (${remainingDiffs.length}): ${remainingDiffs.join(", ")}`);
    }
  }
}

function cmdDoctor(positional, opts) {
  const targetRoot = path.resolve(opts.target || process.cwd());
  const homeDir = path.resolve(opts.home || os.homedir());
  const resolved = resolveSkillTargets({
    targetRoot,
    homeDir,
    sourceArg: opts.source,
    nameArg: positional[0],
    allFlag: true,
  });
  if (resolved.mode === "not-found") {
    throw new Error(`未找到技能 "${positional[0]}"`);
  }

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
    '    --home) shift; HOME_DIR="$1" ;;',
    '    --home=*) HOME_DIR="${1#--home=}" ;;',
    '    --clients) shift; CLIENTS_ARG="$1" ;;',
    '    --clients=*) CLIENTS_ARG="${1#--clients=}" ;;',
    '    --targets) shift; TARGETS_ARG="$1" ;;',
    '    --targets=*) TARGETS_ARG="${1#--targets=}" ;;',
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
  const homeDir = path.resolve(opts.home || os.homedir());
  const resolved = resolveSkillTargets({
    targetRoot,
    homeDir,
    sourceArg: opts.source,
    nameArg: positional[0],
    allFlag: Boolean(opts.all),
    requireExplicitSelection: true,
  });
  if (resolved.mode === "not-found" || resolved.entries.length === 0) {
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
    new Set(["target", "source", "home", "clients", "targets", "description", "out", "name"]),
  );

  if (sub === "source") return cmdSource(positional, opts);
  if (sub === "load") return cmdLoad(positional, opts);
  if (sub === "search") return cmdSearch(positional, opts);
  if (sub === "wrap") return cmdWrap(positional, opts);
  if (sub === "sync") return cmdSync(positional, opts);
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
