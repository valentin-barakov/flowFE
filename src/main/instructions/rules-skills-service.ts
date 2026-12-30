// Allowlisted reads and writes for the chosen folder. Nothing outside it.
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, type Dirent } from "node:fs";
import path from "node:path";
import {
  INSTRUCTION_TREES,
  type InstructionTool,
  type InstructionTree,
} from "../../shared/instruction-draft.js";
import type { Rule, RuleScope, RuleSummary, Skill, SkillSummary } from "../../shared/ipc.js";

// Keep this identical to INSTRUCTION_NAME in src/shared/ipc.ts.
const NAME = /^[a-z0-9][a-z0-9-_]{0,63}$/;
const MAX_DESCRIPTION = 4_000;
const MAX_GLOBS = 1_000;
const MAX_BODY = 200_000;
const TREE_DIRS: ReadonlySet<string> = new Set(
  Object.values(INSTRUCTION_TREES).map((tree) => tree.dir),
);

export class FilesError extends Error {
  readonly code: "not_ready" | "not_found" | "not_allowed" | "conflict" | "io_error";
  readonly retryable = false;

  constructor(code: FilesError["code"], message: string) {
    super(message);
    this.name = "FilesError";
    this.code = code;
  }
}

export type RuleWrite = {
  /** The rule as the form opened it. A save does not write over a file that says otherwise by now. */
  opened?: RuleScope | undefined;
  /** The "Also save to" write of a rule saved in the other tree. `opened` then belongs to that rule. */
  copy?: boolean;
};

export type RulesSkills = {
  listRules(repoPath: string, tool?: InstructionTool): RuleSummary[];
  readRule(repoPath: string, name: string, tool?: InstructionTool): Rule;
  writeRule(repoPath: string, rule: Rule, preserveFrontMatter?: boolean, tool?: InstructionTool, how?: RuleWrite): Rule;
  /**
   * True when the "Also save to" write would put other text over a file in this tree that holds something else. `was` is
   * the rule as the form opened it: a file that still holds its copy loses nothing. Writes nothing.
   */
  ruleCopyReplaces(repoPath: string, rule: Rule, tool?: InstructionTool, was?: Rule): boolean;
  deleteRule(repoPath: string, name: string, tool?: InstructionTool): void;
  listSkills(repoPath: string, tool?: InstructionTool): SkillSummary[];
  readSkill(repoPath: string, name: string, tool?: InstructionTool): Skill;
  writeSkill(repoPath: string, skill: Skill, preserveFrontMatter?: boolean, tool?: InstructionTool): Skill;
  /** The same question for a skill, whose "Also save to" write keeps the other front matter. */
  skillCopyReplaces(repoPath: string, skill: Skill, tool?: InstructionTool, was?: Skill): boolean;
  deleteSkill(repoPath: string, name: string, tool?: InstructionTool): void;
  readAgents(repoPath: string, tool?: InstructionTool): { body: string };
  writeAgents(repoPath: string, body: string, tool?: InstructionTool): { body: string };
  seenDirty(folder: string): number;
  clearDirty(folder: string, seen: number): void;
  /** Marks each folder, so its next chat message starts a new agent. A folder that is gone is skipped. */
  markDirty(folders: readonly string[]): void;
};

export function createRulesSkills(): RulesSkills {
  const dirty = new Map<string, number>();
  let clock = 0;

  function touch(root: string): void {
    clock += 1;
    dirty.set(root, clock);
  }

  function seenDirty(folder: string): number {
    try {
      return dirty.get(realpathSync(folder)) ?? 0;
    } catch {
      return 0;
    }
  }

  function clearDirty(folder: string, seen: number): void {
    if (seen === 0) return;
    try {
      const root = realpathSync(folder);
      if (dirty.get(root) === seen) dirty.delete(root);
    } catch {
      // A missing folder cannot match a later real path.
    }
  }

  function markDirty(folders: readonly string[]): void {
    for (const folder of folders) {
      try {
        touch(realpathSync(folder));
      } catch {
        // A folder that is gone has no chat to refresh.
      }
    }
  }

  function listRules(repoPath: string, tool?: InstructionTool): RuleSummary[] {
    const tree = treeOf(tool);
    const root = projectRoot(repoPath);
    const dir = existingDir(root, [tree.dir, "rules"]);
    if (dir === null) return [];
    const summaries: RuleSummary[] = [];
    for (const name of listFiles(dir, tree.ruleExt)) {
      try {
        const rule = parseRuleFile(tool, name, readText(root, dir, `${name}${tree.ruleExt}`));
        summaries.push({ name, description: rule.description, alwaysApply: rule.alwaysApply });
      } catch {
        // One unreadable file stays out of the list. Opening it by name still reports the error.
      }
    }
    return summaries;
  }

  function readRule(repoPath: string, name: string, tool?: InstructionTool): Rule {
    const tree = treeOf(tool);
    assertName(name);
    const root = projectRoot(repoPath);
    const dir = existingDir(root, [tree.dir, "rules"]);
    if (dir === null) throw new FilesError("not_found", "That rule is missing");
    return parseRuleFile(tool, name, readText(root, dir, `${name}${tree.ruleExt}`));
  }

  function writeRule(
    repoPath: string,
    rule: Rule,
    preserveFrontMatter = false,
    tool?: InstructionTool,
    { opened, copy = false }: RuleWrite = {},
  ): Rule {
    assertName(rule.name);
    assertSize(rule.description, rule.globs, rule.body);
    const tree = treeOf(tool);
    const root = projectRoot(repoPath);
    const dir = ensureInside(root, [tree.dir, "rules"]);
    const filename = `${rule.name}${tree.ruleExt}`;
    // A Claude file keeps its other keys on every save: they can limit what the model may do.
    const keep = preserveFrontMatter || copy || tool === "claude";
    const onDisk = keep || opened !== undefined ? textOnDisk(root, dir, filename) : null;
    if (tool === "claude") assertPathsShown(onDisk);
    if (!copy && opened !== undefined) assertStillAsOpened(tool, rule.name, onDisk, opened);
    commitFile(root, dir, filename, ruleText(tool, rule, keep ? onDisk : null, copy, opened), touch);
    return parseRuleFile(tool, rule.name, readText(root, dir, filename));
  }

  function ruleCopyReplaces(repoPath: string, rule: Rule, tool?: InstructionTool, was?: Rule): boolean {
    assertName(rule.name);
    assertSize(rule.description, rule.globs, rule.body);
    const tree = treeOf(tool);
    const root = projectRoot(repoPath);
    const dir = existingDir(root, [tree.dir, "rules"]);
    const onDisk = dir === null ? null : textOnDisk(root, dir, `${rule.name}${tree.ruleExt}`);
    if (onDisk === null) return false;
    // A write that would be refused replaces nothing, so there is nothing to ask. The write says why.
    try {
      if (tool === "claude") assertPathsShown(onDisk);
    } catch {
      return false;
    }
    if (sameText(ruleText(tool, rule, onDisk, true, was), onDisk)) return false;
    if (was === undefined || !sameText(ruleText(tool, was, onDisk, true, was), onDisk)) return true;
    // A rule without paths leaves a Cursor file's globs alone, so they can be its own. Adding paths writes over them.
    return tool !== "claude" && claudeGlobs(was).length === 0 && replacesGlobs(onDisk, claudeGlobs(rule));
  }

  function deleteRule(repoPath: string, name: string, tool?: InstructionTool): void {
    const tree = treeOf(tool);
    assertName(name);
    const root = projectRoot(repoPath);
    const dir = existingDir(root, [tree.dir, "rules"]);
    if (dir === null) throw new FilesError("not_found", "That rule is missing");
    removeFile(root, dir, `${name}${tree.ruleExt}`, "That rule is missing");
    touch(root);
  }

  function listSkills(repoPath: string, tool?: InstructionTool): SkillSummary[] {
    const tree = treeOf(tool);
    const root = projectRoot(repoPath);
    const dir = existingDir(root, [tree.dir, "skills"]);
    if (dir === null) return [];
    const summaries: SkillSummary[] = [];
    for (const name of listDirs(dir)) {
      try {
        const skill = parseSkill(name, readText(root, path.join(dir, name), "SKILL.md"));
        summaries.push({ name, description: skill.description });
      } catch {
        // A skill folder without a readable SKILL.md is not listed.
      }
    }
    return summaries;
  }

  function readSkill(repoPath: string, name: string, tool?: InstructionTool): Skill {
    const tree = treeOf(tool);
    assertName(name);
    const root = projectRoot(repoPath);
    const dir = skillDir(root, tree, name);
    return parseSkill(name, readText(root, dir, "SKILL.md"));
  }

  function writeSkill(
    repoPath: string,
    skill: Skill,
    preserveFrontMatter = false,
    tool?: InstructionTool,
  ): Skill {
    const tree = treeOf(tool);
    assertName(skill.name);
    assertSize(skill.description, "", skill.body);
    const root = projectRoot(repoPath);
    const dir = ensureInside(root, [tree.dir, "skills", skill.name]);
    // Without disable-model-invocation or allowed-tools a Claude skill does more than its author allowed.
    const keep = preserveFrontMatter || tool === "claude";
    commitFile(root, dir, "SKILL.md", skillText(skill, textOnDisk(root, dir, "SKILL.md"), keep), touch);
    return parseSkill(skill.name, readText(root, dir, "SKILL.md"));
  }

  function skillCopyReplaces(repoPath: string, skill: Skill, tool?: InstructionTool, was?: Skill): boolean {
    assertName(skill.name);
    assertSize(skill.description, "", skill.body);
    const root = projectRoot(repoPath);
    const dir = existingDir(root, [treeOf(tool).dir, "skills", skill.name]);
    const onDisk = dir === null ? null : textOnDisk(root, dir, "SKILL.md");
    if (onDisk === null || sameText(skillText(skill, onDisk, true), onDisk)) return false;
    return was === undefined || !sameText(skillText(was, onDisk, true), onDisk);
  }

  function deleteSkill(repoPath: string, name: string, tool?: InstructionTool): void {
    const tree = treeOf(tool);
    assertName(name);
    const root = projectRoot(repoPath);
    const skillsRoot = existingDir(root, [tree.dir, "skills"]);
    if (skillsRoot === null) throw new FilesError("not_found", "That skill is missing");
    const dir = path.join(skillsRoot, name);
    let info: ReturnType<typeof lstatSync>;
    try {
      info = lstatSync(dir);
    } catch {
      throw new FilesError("not_found", "That skill is missing");
    }
    if (info.isSymbolicLink()) throw new FilesError("not_allowed", "That path is a symlink");
    if (!info.isDirectory()) throw new FilesError("not_found", "That skill is missing");
    const real = realpathSync(dir);
    assertContained(root, real);
    if (path.relative(skillsRoot, real) !== name) {
      throw new FilesError("not_allowed", "That path is outside the skills folder");
    }
    const skillFile = path.join(real, "SKILL.md");
    let skillInfo: ReturnType<typeof lstatSync>;
    try {
      skillInfo = lstatSync(skillFile);
    } catch {
      throw new FilesError("not_found", "That skill is missing");
    }
    if (skillInfo.isSymbolicLink()) throw new FilesError("not_allowed", "That path is a symlink");
    if (!skillInfo.isFile()) throw new FilesError("not_found", "That skill is missing");
    assertContained(root, realpathSync(skillFile));
    rmSync(real, { recursive: true });
    touch(root);
  }

  function readAgents(repoPath: string, tool?: InstructionTool): { body: string } {
    const tree = treeOf(tool);
    const root = projectRoot(repoPath);
    const target = path.join(root, tree.agentsFile);
    try {
      const info = lstatSync(target);
      if (info.isSymbolicLink()) throw new FilesError("not_allowed", "That path is a symlink");
      if (!info.isFile()) return { body: "" };
    } catch (error) {
      if (error instanceof FilesError) throw error;
      return { body: "" };
    }
    return { body: stripFinalNewline(readText(root, root, tree.agentsFile)) };
  }

  function writeAgents(repoPath: string, body: string, tool?: InstructionTool): { body: string } {
    const tree = treeOf(tool);
    if (body.length > MAX_BODY) throw new FilesError("io_error", "That file is too large to edit here");
    const root = projectRoot(repoPath);
    const contents = body.length === 0 ? "" : `${stripFinalNewline(body)}\n`;
    commitFile(root, root, tree.agentsFile, contents, touch);
    return readAgents(repoPath, tool);
  }

  return {
    listRules,
    readRule,
    writeRule,
    ruleCopyReplaces,
    deleteRule,
    listSkills,
    readSkill,
    writeSkill,
    skillCopyReplaces,
    deleteSkill,
    readAgents,
    writeAgents,
    seenDirty,
    clearDirty,
    markDirty,
  };
}

function projectRoot(folder: string | null): string {
  if (folder === null || folder.trim() === "") throw new FilesError("not_ready", "Choose a folder first");
  try {
    const root = realpathSync(folder);
    if (!statSync(root).isDirectory()) throw new FilesError("not_ready", "Choose a folder, not a file");
    return root;
  } catch (error) {
    if (error instanceof FilesError) throw error;
    throw new FilesError("not_ready", "That folder is missing");
  }
}

function assertName(name: string): void {
  if (!NAME.test(name)) throw new FilesError("not_allowed", "Use a lowercase name: letters, numbers, and hyphens");
}

function isName(name: string): boolean {
  return NAME.test(name);
}

function assertSize(description: string, globs: string, body: string): void {
  if (description.length > MAX_DESCRIPTION) throw new FilesError("io_error", "The description is too long");
  if (globs.length > MAX_GLOBS) throw new FilesError("io_error", "The globs value is too long");
  if (body.length > MAX_BODY) throw new FilesError("io_error", "That file is too large to edit here");
}

function assertContained(root: string, candidate: string): void {
  const rel = path.relative(path.resolve(root), path.resolve(candidate));
  if (rel === "" || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new FilesError("not_allowed", "That path is outside the project folder");
  }
}

function existingDir(root: string, parts: readonly string[]): string | null {
  let current = root;
  for (const part of parts) {
    const next = path.join(current, part);
    let info: ReturnType<typeof lstatSync>;
    try {
      info = lstatSync(next);
    } catch {
      return null;
    }
    if (info.isSymbolicLink()) {
      let real: string;
      try {
        real = realpathSync(next);
      } catch {
        throw new FilesError("not_allowed", "That path is a symlink");
      }
      assertContained(root, real);
      if (!statSync(real).isDirectory()) return null;
      current = real;
      continue;
    }
    if (!info.isDirectory()) return null;
    current = realpathSync(next);
    assertContained(root, current);
  }
  return current;
}

function ensureInside(root: string, parts: readonly string[]): string {
  let current = root;
  for (const part of parts) {
    if (!TREE_DIRS.has(part) && part !== "rules" && part !== "skills" && !isName(part)) {
      throw new FilesError("not_allowed", "That path is outside the project folder");
    }
    const next = path.join(current, part);
    let info: ReturnType<typeof lstatSync> | null = null;
    try {
      info = lstatSync(next);
    } catch {
      info = null;
    }
    if (info === null) {
      try {
        mkdirSync(next, { mode: 0o755 });
      } catch (error) {
        throw new FilesError("io_error", ioMessage(error));
      }
    } else if (info.isSymbolicLink()) {
      let real: string;
      try {
        real = realpathSync(next);
      } catch {
        throw new FilesError("not_allowed", "That path is a symlink");
      }
      assertContained(root, real);
      if (!statSync(real).isDirectory()) throw new FilesError("conflict", "That name is not a folder");
      current = real;
      continue;
    } else if (!info.isDirectory()) {
      throw new FilesError("conflict", "That name is not a folder");
    }
    try {
      current = realpathSync(next);
    } catch (error) {
      throw new FilesError("io_error", ioMessage(error));
    }
    assertContained(root, current);
  }
  return current;
}

function skillDir(root: string, tree: InstructionTree, name: string): string {
  const skillsRoot = existingDir(root, [tree.dir, "skills"]);
  if (skillsRoot === null) throw new FilesError("not_found", "That skill is missing");
  const dir = path.join(skillsRoot, name);
  let info: ReturnType<typeof lstatSync>;
  try {
    info = lstatSync(dir);
  } catch {
    throw new FilesError("not_found", "That skill is missing");
  }
  if (info.isSymbolicLink()) throw new FilesError("not_allowed", "That path is a symlink");
  if (!info.isDirectory()) throw new FilesError("not_found", "That skill is missing");
  const real = realpathSync(dir);
  assertContained(root, real);
  if (path.relative(skillsRoot, real) !== name) {
    throw new FilesError("not_allowed", "That path is outside the skills folder");
  }
  return real;
}

function listFiles(dir: string, extension: string): string[] {
  const names: string[] = [];
  for (const entry of readDir(dir)) {
    if (!entry.isFile() || !entry.name.endsWith(extension)) continue;
    const name = entry.name.slice(0, -extension.length);
    if (isName(name)) names.push(name);
  }
  names.sort((a, b) => a.localeCompare(b));
  return names;
}

function listDirs(dir: string): string[] {
  const names: string[] = [];
  for (const entry of readDir(dir)) {
    if (entry.isDirectory() && isName(entry.name)) names.push(entry.name);
  }
  names.sort((a, b) => a.localeCompare(b));
  return names;
}

function readDir(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    throw new FilesError("io_error", ioMessage(error));
  }
}

function readText(root: string, dir: string, filename: string): string {
  const target = checkedFile(root, dir, filename, "That file is missing");
  let text: string;
  try {
    text = readFileSync(target, "utf8");
  } catch (error) {
    throw new FilesError("io_error", ioMessage(error));
  }
  if (text.length > MAX_BODY) throw new FilesError("io_error", "That file is too large to edit here");
  return text;
}

function removeFile(root: string, dir: string, filename: string, missing: string): void {
  const target = checkedFile(root, dir, filename, missing);
  try {
    rmSync(target);
  } catch (error) {
    throw new FilesError("io_error", ioMessage(error));
  }
}

function checkedFile(root: string, dir: string, filename: string, missing: string): string {
  if (filename.includes("/") || filename.includes("\\") || filename.includes("\0")) {
    throw new FilesError("not_allowed", "That name is not allowed");
  }
  const target = path.join(dir, filename);
  assertContained(root, target);
  let info: ReturnType<typeof lstatSync>;
  try {
    info = lstatSync(target);
  } catch {
    throw new FilesError("not_found", missing);
  }
  if (info.isSymbolicLink()) throw new FilesError("not_allowed", "That path is a symlink");
  if (!info.isFile()) throw new FilesError("not_found", missing);
  assertContained(root, realpathSync(target));
  return target;
}

function commitFile(root: string, dir: string, filename: string, contents: string, touch: (root: string) => void): void {
  if (filename.includes("/") || filename.includes("\\") || filename.includes("\0")) {
    throw new FilesError("not_allowed", "That name is not allowed");
  }
  const target = path.join(dir, filename);
  assertContained(root, target);
  let existing: string | null = null;
  try {
    const info = lstatSync(target);
    if (info.isSymbolicLink()) throw new FilesError("not_allowed", "That path is a symlink");
    if (!info.isFile()) throw new FilesError("conflict", "That name is not a file");
    assertContained(root, realpathSync(target));
    existing = readFileSync(target, "utf8");
  } catch (error) {
    if (error instanceof FilesError) throw error;
    existing = null;
  }
  if (existing === contents) return;
  const tmp = path.join(dir, `.${filename}.${process.pid}.tmp`);
  try {
    writeFileSync(tmp, contents, { encoding: "utf8", mode: 0o644 });
    renameSync(tmp, target);
  } catch (error) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // The next save uses a new temp name. This leftover is not a rule or a skill file.
    }
    throw new FilesError("io_error", ioMessage(error));
  }
  touch(root);
}

function treeOf(tool: InstructionTool | undefined): InstructionTree {
  return INSTRUCTION_TREES[tool ?? "cursor"];
}

const CLAUDE_RULE_FRONT_MATTER = new Set(["paths"]);

function parseRuleFile(tool: InstructionTool | undefined, name: string, text: string): Rule {
  return tool === "claude" ? parseClaudeRule(name, text) : parseRule(name, text);
}

function renderRuleFile(
  tool: InstructionTool | undefined,
  rule: Rule,
  extraFrontMatter: readonly string[],
): string {
  return tool === "claude"
    ? renderClaudeRule(rule, extraFrontMatter)
    : renderRule(rule, extraFrontMatter);
}

/** What a save puts in a rule file. `keepFrom` is the text whose other front matter stays, or null. */
function ruleText(
  tool: InstructionTool | undefined,
  rule: Rule,
  keepFrom: string | null,
  copy: boolean,
  opened: RuleScope | undefined,
): string {
  const stored: Rule = {
    name: rule.name,
    description: rule.description.trim(),
    alwaysApply: rule.alwaysApply,
    globs: rule.globs.trim(),
    body: rule.body,
  };
  // A rule copied to the Cursor tree is a Claude one, which says less. The Cursor file is changed, not replaced.
  if (copy && tool !== "claude" && keepFrom !== null) return cursorCopyText(stored, keepFrom, opened);
  const known = tool === "claude" ? CLAUDE_RULE_FRONT_MATTER : RULE_FRONT_MATTER;
  return renderRuleFile(tool, stored, keepFrom === null ? [] : extraFrontMatterLines(keepFrom, known));
}

/**
 * A Claude rule saved over the Cursor rule of the same name. The description and the other front matter stay as they
 * are written. `alwaysApply` and `globs` follow only what the Claude rule says: its paths, or "always" when this save
 * took them away. A Claude rule that had no paths says nothing about when Cursor should use it.
 */
function cursorCopyText(rule: Rule, onDisk: string, opened: RuleScope | undefined): string {
  // With Windows line ends parseRule misses the last key, and this file's own keys decide what changes below.
  const file = onDisk.replaceAll("\r\n", "\n");
  const there = parseRule(rule.name, file);
  const paths = claudeGlobs(rule);
  const changes = new Map<string, string | null>();
  if (paths.length > 0) {
    if (there.alwaysApply) changes.set("alwaysApply", "alwaysApply: false");
    if (JSON.stringify(splitGlobs(there.globs)) !== JSON.stringify(paths)) changes.set("globs", `globs: ${yamlString(rule.globs)}`);
  } else if (opened !== undefined && claudeGlobs(opened).length > 0) {
    if (!there.alwaysApply) changes.set("alwaysApply", "alwaysApply: true");
    if (there.globs !== "") changes.set("globs", null);
  }
  const front = withKeys(frontMatterBlocks(file), changes);
  if (front.length === 0 && splitFrontmatter(file).raw === null) return bodyAlone(rule.body);
  return `${["---", ...front, "---", ""].join("\n")}${stripFinalNewline(rule.body)}\n`;
}

/** True when a Cursor rule file has globs that a Claude rule with these paths would write over. */
function replacesGlobs(onDisk: string, paths: readonly string[]): boolean {
  const there = splitGlobs(parseRule("", onDisk.replaceAll("\r\n", "\n")).globs);
  return there.length > 0 && paths.length > 0 && JSON.stringify(there) !== JSON.stringify(paths);
}

/** The same text, whatever its line ends and however many of them close the file. */
function sameText(a: string, b: string): boolean {
  const plain = (text: string): string => text.replaceAll("\r\n", "\n").replace(/\n+$/, "");
  return plain(a) === plain(b);
}

/**
 * What a save puts in SKILL.md. `onDisk` is the file now, or null. Its other front matter stays when `keepExtra` is set.
 * A description on several lines always stays as it is written, unless this save changes its words.
 */
function skillText(skill: Skill, onDisk: string | null, keepExtra: boolean): string {
  const stored: Skill = { name: skill.name, description: skill.description.trim(), body: skill.body };
  if (onDisk === null) return renderSkill(stored);
  const extra = keepExtra ? extraFrontMatterLines(onDisk, SKILL_FRONT_MATTER) : [];
  const same = parseSkill(skill.name, onDisk).description.trim() === stored.description;
  return renderSkill(stored, extra, same ? descriptionOf(onDisk).ownLines : null);
}

/** The `paths` a Claude rule file gets for these settings: none when it always applies. */
function claudeGlobs(rule: RuleScope): string[] {
  return rule.alwaysApply ? [] : splitGlobs(rule.globs);
}

/** A file with no front matter. A body that starts with --- would read back as one, unless an empty one comes first. */
function bodyAlone(body: string): string {
  const text = `${stripFinalNewline(body)}\n`;
  return /^\uFEFF?---/.test(text) ? `---\n---\n${text}` : text;
}

/** A Claude rule has no description. `paths` limits it to some files, and a file with none always loads. */
export function parseClaudeRule(name: string, text: string): Rule {
  const paths = claudePaths(text);
  const globs = clip((paths ?? []).join(", "), MAX_GLOBS);
  // With paths it cannot read, the rule does not count as always on. A save over it is refused (assertPathsShown).
  return { name, description: "", alwaysApply: paths?.length === 0, globs, body: stripFinalNewline(splitFrontmatter(text).body) };
}

export function renderClaudeRule(rule: Rule, extraFrontMatter: readonly string[] = []): string {
  const paths = claudeGlobs(rule);
  if (paths.length === 0 && extraFrontMatter.length === 0) return bodyAlone(rule.body);
  const lines = [
    "---",
    ...(paths.length === 0 ? [] : ["paths:", ...paths.map((glob) => `  - ${JSON.stringify(glob)}`)]),
    ...extraFrontMatter,
    "---",
    "",
  ];
  return `${lines.join("\n")}${stripFinalNewline(rule.body)}\n`;
}

/**
 * Splits a comma list of globs. A comma inside braces belongs to one glob: `src/**\/*.{ts,tsx}` is one path, not two.
 * (A plain `split(",")` would cut it into `src/**\/*.{ts` and `tsx}`, and Claude Code would load the rule for neither.)
 */
export function splitGlobs(globs: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of globs) {
    if (char === "{") depth += 1;
    if (char === "}" && depth > 0) depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts.map((glob) => glob.trim()).filter((glob) => glob !== "");
}

/** A plain front matter key at the start of a line. */
const TOP_KEY = /^([A-Za-z0-9_-]+):(.*)$/;
/** A blank line, or a line that holds only a comment. */
const NO_VALUE = /^\s*(#|$)/;

/**
 * The globs in the `paths` of a Claude rule: none without the key, and null when this reader cannot be sure of them.
 * It knows one value, a `[a, b]` list on one line or several, and a `- a` list, with quotes and comments.
 */
function claudePaths(text: string): string[] | null {
  const normalized = text.replace(/^\uFEFF/, "");
  const { raw } = splitFrontmatter(normalized);
  if (raw === null) return [];
  // Claude Code sees front matter only under a line that is just ---.
  if (!/^---[ \t]*\r?\n/.test(normalized)) return null;
  const lines = raw.split("\n").map((line) => line.replace(/\r$/, ""));
  let found: string[] | null = null;
  let key = "";
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at] ?? "";
    // Indented lines, list items, and closing brackets belong to the key above them.
    if (NO_VALUE.test(line) || (key !== "" && /^(\s|-(\s|$)|[\]}])/.test(line))) continue;
    const match = TOP_KEY.exec(line);
    if (match === null || !/^(\s|$)/.test(match[2] ?? "")) return null;
    key = match[1] ?? "";
    if (key !== "paths") continue;
    if (found !== null) return null;
    let end = at + 1;
    while (end < lines.length && !/^[A-Za-z0-9_-]+:(\s|$)/.test(lines[end] ?? "")) end += 1;
    found = pathsValue(match[2] ?? "", lines.slice(at + 1, end));
    if (found === null) return null;
    at = end - 1;
  }
  return found ?? [];
}

/** The value of `paths`: what follows the colon, and the lines up to the next key. */
function pathsValue(inline: string, rest: readonly string[]): string[] | null {
  // A line such as `a:b` here would look like a key to extraFrontMatterLines, which would then keep it.
  if (rest.some((line) => TOP_KEY.test(line))) return null;
  const content = [inline, ...rest].filter((line) => !NO_VALUE.test(line));
  const first = content[0];
  let globs: string[] | null;
  if (first === undefined) globs = [];
  else if (first.trimStart().startsWith("[")) globs = flowList([inline, ...rest].join("\n"));
  else if (first !== inline && /^ *-( |$)/.test(first)) globs = blockList(content);
  else {
    // One value, after the colon or alone on an indented line.
    const scalar = content.length === 1 && /^\s/.test(first) ? yamlScalar(first) : null;
    globs = scalar === null ? null : splitGlobs(scalar.value);
  }
  // The form holds a comma list. What it would read back as something else cannot be saved from it.
  if (globs === null || globs.some((glob) => /[\r\n]/.test(glob))) return null;
  return JSON.stringify(splitGlobs(globs.join(", "))) === JSON.stringify(globs) ? globs : null;
}

/** `- a` lines, all with the same indent. A quoted item is one glob; an unquoted one may be a comma list. */
function blockList(lines: readonly string[]): string[] | null {
  const start = `${/^ */.exec(lines[0] ?? "")?.[0] ?? ""}- `;
  const globs: string[] = [];
  for (const line of lines) {
    const scalar = line.startsWith(start) ? yamlScalar(line.slice(start.length)) : null;
    if (scalar === null) return null;
    globs.push(...(scalar.quoted ? [scalar.value.trim()] : splitGlobs(scalar.value)));
  }
  return globs.filter((glob) => glob !== "");
}

/** `[a, "b"]`, on one line or several, with comments. */
function flowList(text: string): string[] | null {
  const gap = /(?:\s+(?:#.*)?)*/y;
  const globs: string[] = [];
  let at = 0;
  const skip = (): void => {
    gap.lastIndex = at;
    at += gap.exec(text)?.[0].length ?? 0;
  };
  skip();
  at += 1;
  for (;;) {
    skip();
    if (text[at] === "]") break;
    const quoted = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\n]|'')*'/y;
    quoted.lastIndex = at;
    let end = at + (quoted.exec(text)?.[0].length ?? 0);
    if (end === at) {
      // An unquoted item ends at a comma or at the bracket that its own braces and brackets do not hold.
      for (let depth = 0; end < text.length; end += 1) {
        const char = text[end] ?? "";
        if (char === "{" || char === "[") depth += 1;
        else if (depth > 0 && (char === "}" || char === "]")) depth -= 1;
        else if (char === "]" || char === "\n" || (char === "," && depth === 0) || (char === "#" && /\s/.test(text[end - 1] ?? ""))) break;
      }
    }
    const scalar = yamlScalar(text.slice(at, end));
    if (scalar === null) return null;
    globs.push(scalar.value.trim());
    at = end;
    skip();
    if (text[at] === ",") at += 1;
    else if (text[at] !== "]") return null;
  }
  // Only comments may follow the list.
  at += 1;
  skip();
  return at === text.length ? globs.filter((glob) => glob !== "") : null;
}

/** One YAML string on one line, with an optional comment after it. Null for anything else it could mean. */
function yamlScalar(text: string): { value: string; quoted: boolean } | null {
  const value = text.trim();
  if (/^["']/.test(value)) {
    const quoted = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')(?:\s+#.*)?$/.exec(value)?.[1];
    if (quoted === undefined) return null;
    if (quoted.startsWith("'")) return { value: quoted.slice(1, -1).replaceAll("''", "'"), quoted: true };
    try {
      return { value: String(JSON.parse(quoted)), quoted: true };
    } catch {
      return null;
    }
  }
  const plain = value.replace(/(^|\s)#.*$/, "").trim();
  // A nested list, a mapping, an anchor, a tag, or a text block. `*`, `[`, and `{` can start a glob.
  if (plain === "" || /^([-?](\s|$)|[&!|>%@`\]},])|:(\s|$)/.test(plain)) return null;
  return { value: /^(null|~)$/i.test(plain) ? "" : plain, quoted: false };
}

/** A save writes `paths` from the form. When the form could not show the file's own, the file stays as it is. */
function assertPathsShown(text: string | null): void {
  if (text === null) return;
  const paths = claudePaths(text);
  if (paths === null) {
    throw new FilesError("conflict", "The paths of this rule cannot be read here, so the file was not changed. Edit it in your editor.");
  }
  if (paths.join(", ").length > MAX_GLOBS) {
    throw new FilesError("conflict", "The paths of this rule are too long for this form, so the file was not changed. Edit it in your editor.");
  }
}

/** A save writes `alwaysApply` and `globs` from the form. A file that changed them since the form read it stays. */
function assertStillAsOpened(tool: InstructionTool | undefined, name: string, text: string | null, opened: RuleScope): void {
  if (text === null) return;
  const now = parseRuleFile(tool, name, text);
  if (now.alwaysApply !== opened.alwaysApply || now.globs !== opened.globs) {
    throw new FilesError("conflict", "Always apply or Globs changed on disk, so the file was not changed. Open the rule again.");
  }
}

function parseRule(name: string, text: string): Rule {
  const split = splitFrontmatter(text);
  return {
    name,
    description: clip(descriptionOf(text).value, MAX_DESCRIPTION),
    alwaysApply: (split.fields.alwaysApply ?? "").toLowerCase() === "true",
    globs: clip(split.fields.globs ?? "", MAX_GLOBS),
    body: stripFinalNewline(split.body),
  };
}

export function parseSkill(name: string, text: string): Skill {
  const split = splitFrontmatter(text);
  return {
    name,
    description: clip(descriptionOf(text).value, MAX_DESCRIPTION),
    body: stripFinalNewline(split.body),
  };
}

const RULE_FRONT_MATTER = new Set(["description", "globs", "alwaysApply"]);
const SKILL_FRONT_MATTER = new Set(["name", "description"]);

export function renderRule(rule: Rule, extraFrontMatter: readonly string[] = []): string {
  const lines = ["---", `description: ${yamlString(rule.description)}`];
  if (rule.globs !== "") lines.push(`globs: ${yamlString(rule.globs)}`);
  lines.push(`alwaysApply: ${rule.alwaysApply ? "true" : "false"}`);
  for (const line of extraFrontMatter) lines.push(line);
  lines.push("---", "");
  return `${lines.join("\n")}${stripFinalNewline(rule.body)}\n`;
}

/** `descriptionLines` are the file's own lines for the description, written in place of a new one. */
export function renderSkill(
  skill: Skill,
  extraFrontMatter: readonly string[] = [],
  descriptionLines: readonly string[] | null = null,
): string {
  const lines = ["---", `name: ${skill.name}`, ...(descriptionLines ?? [`description: ${yamlString(skill.description)}`])];
  for (const line of extraFrontMatter) lines.push(line);
  lines.push("---", "");
  return `${lines.join("\n")}${stripFinalNewline(skill.body)}\n`;
}

/** The file's text, or null when there is no file. */
function textOnDisk(root: string, dir: string, filename: string): string | null {
  try {
    return readText(root, dir, filename);
  } catch (error) {
    if (error instanceof FilesError && error.code === "not_found") return null;
    throw error;
  }
}

/** The front matter as one group of lines for each key. Lines above the first key are under "". */
function frontMatterBlocks(text: string): { key: string; lines: string[] }[] {
  const { raw } = splitFrontmatter(text);
  const blocks: { key: string; lines: string[] }[] = [];
  // With Windows line ends the last line still has its \r: the line break before --- is cut at \n.
  for (const line of raw ? raw.replace(/\r$/, "").split(/\r?\n/) : []) {
    // A quoted key, a dot, or a space before the colon is still a key. One taken for a value goes with the key above.
    const key = /^(["']?)([A-Za-z0-9_.-]+)\1[ \t]*:/.exec(line)?.[2];
    const last = blocks.at(-1);
    if (key === undefined && last !== undefined) last.lines.push(line);
    else blocks.push({ key: key ?? "", lines: [line] });
  }
  return blocks;
}

/** Lines whose key is not one the editor writes, plus those keys' continuation lines. */
function extraFrontMatterLines(text: string, known: ReadonlySet<string>): string[] {
  return frontMatterBlocks(text).flatMap((block) => (block.key === "" || known.has(block.key) ? [] : block.lines));
}

/** The front matter with each key of `changes` written as its new line, or left out when that is null. */
function withKeys(blocks: readonly { key: string; lines: string[] }[], changes: ReadonlyMap<string, string | null>): string[] {
  const written = new Set<string>();
  const lines = blocks.flatMap((block) => {
    const line = changes.get(block.key);
    if (line === undefined) return block.lines;
    const first = !written.has(block.key);
    written.add(block.key);
    return line !== null && first ? [line] : [];
  });
  for (const [key, line] of changes) if (line !== null && !written.has(key)) lines.push(line);
  return lines;
}

/**
 * The description, as one line because the form has one line for it. In the file it can be a `>` or `|` block, or a value
 * that goes on over indented lines. `ownLines` then holds the lines of the file, and is null for a one-line value.
 */
function descriptionOf(text: string): { value: string; ownLines: string[] | null } {
  const lines = frontMatterBlocks(text).findLast((block) => block.key === "description")?.lines ?? [];
  const inline = (lines[0] ?? "").replace(/^[^:]*:/, "").trim();
  const isBlock = /^[|>][0-9+-]*(\s+#.*)?$/.test(inline);
  // A line that is not indented is a comment here, not a part of the value.
  const more = lines.slice(1).filter((line) => /^\s+\S/.test(line)).map((line) => line.trim());
  if (isBlock) return { value: more.join(" "), ownLines: lines };
  // A comment line ends a value that is not a block.
  const comment = more.findIndex((line) => line.startsWith("#"));
  const rest = comment === -1 ? more : more.slice(0, comment);
  if (inline === "" && lines.slice(1).some((line) => /^\s*-\s/.test(line))) {
    return { value: splitFrontmatter(text).fields.description ?? "", ownLines: lines };
  }
  return { value: unquote([inline, ...rest].join(" ").trim()), ownLines: rest.length === 0 ? null : lines };
}

function splitFrontmatter(text: string): { fields: Record<string, string>; raw: string | null; body: string } {
  const normalized = text.replace(/^\uFEFF/, "");
  if (!normalized.startsWith("---")) return { fields: {}, raw: null, body: normalized };
  const close = normalized.indexOf("\n---", 3);
  if (close === -1) return { fields: {}, raw: null, body: normalized };
  const raw = normalized.slice(normalized.indexOf("\n") + 1, close);
  let rest = normalized.slice(close + 4);
  if (rest.startsWith("\r\n")) rest = rest.slice(2);
  else if (rest.startsWith("\n")) rest = rest.slice(1);
  return { fields: parseFields(raw), raw, body: rest };
}

function parseFields(raw: string): Record<string, string> {
  const fields: Record<string, string> = {};
  let current: string | null = null;
  for (const line of raw.split(/\r?\n/)) {
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && current !== null) {
      const piece = unquote(item[1] ?? "");
      const previous = fields[current] ?? "";
      fields[current] = previous === "" ? piece : `${previous}, ${piece}`;
      continue;
    }
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!match) {
      current = null;
      continue;
    }
    current = match[1] ?? null;
    if (current === null) continue;
    fields[current] = unquote((match[2] ?? "").trim());
  }
  return fields;
}

function unquote(value: string): string {
  if (value.length >= 2 && value.startsWith("\"") && value.endsWith("\"")) {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (typeof parsed === "string") return parsed;
    } catch {
      return value.slice(1, -1);
    }
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1);
  return value;
}

function yamlString(value: string): string {
  if (value === "") return "\"\"";
  if (/^(true|false|null|yes|no|~)$/i.test(value)) return JSON.stringify(value);
  if (/[\n:#]|^\s|\s$|[{}[\],&*!|>%@`]/.test(value)) return JSON.stringify(value);
  return value;
}

function stripFinalNewline(text: string): string {
  if (text.endsWith("\r\n")) return text.slice(0, -2);
  if (text.endsWith("\n")) return text.slice(0, -1);
  return text;
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max);
}

function ioMessage(error: unknown): string {
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string") {
    return `Could not update that file (${error.code})`;
  }
  return "Could not update that file";
}
