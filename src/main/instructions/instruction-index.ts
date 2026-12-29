// A list of one folder's rules and skills, for a chat's prompt. Reads only through the allowlisted service.
import path from "node:path";
import { INSTRUCTION_TREES, type InstructionTool } from "../../shared/instruction-draft.js";
import type { ProviderId } from "../../shared/providers.js";
import type { RulesSkills } from "./rules-skills-service.js";

export type IndexSource = Pick<RulesSkills, "listRules" | "listSkills" | "readAgents">;

export type InstructionIndex = {
  /** The project file (CLAUDE.md or AGENTS.md) of the first tree that has one with text. */
  projectFile: string | null;
  skills: Array<{ name: string; description: string; file: string }>;
  rules: Array<{ name: string; description: string; alwaysApply: boolean; file: string }>;
};

function safe<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch {
    return fallback;
  }
}

/** The trees a chat on this agent reads, best first. A team may only have .cursor files, so a Claude chat reads both. */
export function treesFor(provider: ProviderId): readonly InstructionTool[] {
  return provider === "claude" ? ["claude", "cursor"] : ["cursor"];
}

/** The skills and rules of one folder. With several tools the first one wins when two files share a name. */
export function buildInstructionIndex(
  source: IndexSource,
  root: string,
  tools: readonly InstructionTool[] = ["cursor"],
): InstructionIndex {
  const skills: InstructionIndex["skills"] = [];
  const rules: InstructionIndex["rules"] = [];
  const skillNames = new Set<string>();
  const ruleNames = new Set<string>();
  let projectFile: string | null = null;
  for (const tool of tools) {
    const tree = INSTRUCTION_TREES[tool];
    if (projectFile === null && safe(() => source.readAgents(root, tool).body.trim(), "") !== "") {
      projectFile = path.join(root, tree.agentsFile);
    }
    for (const skill of safe(() => source.listSkills(root, tool), [])) {
      if (skillNames.has(skill.name)) continue;
      skillNames.add(skill.name);
      skills.push({
        name: skill.name,
        description: skill.description,
        file: path.join(root, tree.dir, "skills", skill.name, "SKILL.md"),
      });
    }
    for (const rule of safe(() => source.listRules(root, tool), [])) {
      if (ruleNames.has(rule.name)) continue;
      ruleNames.add(rule.name);
      rules.push({
        name: rule.name,
        description: rule.description,
        alwaysApply: rule.alwaysApply,
        file: path.join(root, tree.dir, "rules", `${rule.name}${tree.ruleExt}`),
      });
    }
  }
  return { projectFile, skills, rules };
}

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

type Headings = { skills: string; rules: string };

const WORKSPACE_HEADINGS: Headings = {
  skills: "Workspace skills, shared by every repo. Read a skill's file before you use it, and follow it when the task fits it:",
  rules: "Workspace rules, shared by every repo. Read the file of a rule that applies. Always-on rules apply to every request:",
};

const OWN_HEADINGS: Headings = {
  skills: "Skills in this folder's .cursor, which are not in your own skill list. Read a skill's file before you use it, and follow it when the task fits it:",
  rules: "Rules in this folder's .cursor, which you do not load by yourself. Read the file of a rule that applies. Always-on rules apply to every request:",
};

/**
 * Skills and rules, by name and file, under two headings. The default ones are for the workspace folder's, which a repo
 * chat cannot see by itself.
 */
export function sharedLines(
  index: Pick<InstructionIndex, "skills" | "rules">,
  headings: Headings = WORKSPACE_HEADINGS,
): string[] {
  const lines: string[] = [];
  if (index.skills.length > 0) {
    lines.push(
      headings.skills,
      ...index.skills.map((skill) => `- ${skill.name}: ${oneLine(skill.description) || "No description"}\n  File: ${skill.file}`),
      "",
    );
  }
  if (index.rules.length > 0) {
    lines.push(
      headings.rules,
      ...index.rules.map(
        (rule) => `- ${rule.name}${rule.alwaysApply ? " (always on)" : ""}: ${oneLine(rule.description) || "No description"}\n  File: ${rule.file}`,
      ),
      "",
    );
  }
  return lines;
}

/** The entries of a merged index that have no .claude file of the same name. */
function fromCursor<T extends { file: string }>(entries: readonly T[], root: string): T[] {
  const dir = `${path.join(root, INSTRUCTION_TREES.cursor.dir)}${path.sep}`;
  return entries.filter((entry) => entry.file.startsWith(dir));
}

/** For a Claude chat, the .cursor files of the folder it works in. Claude Code loads that folder's .claude, not .cursor. */
export function ownLines(index: InstructionIndex, root: string): string[] {
  return sharedLines({ skills: fromCursor(index.skills, root), rules: fromCursor(index.rules, root) }, OWN_HEADINGS);
}

/**
 * For a Claude group chat. From the folders of its repos Claude Code loads the .claude skills and nothing else, so the
 * prompt names each repo's project file, its rules, and its .cursor skills.
 */
export function memberLines(members: readonly { name: string; root: string; index: InstructionIndex }[]): string[] {
  const lines = members.flatMap(({ name, root, index }) => [
    ...(index.projectFile === null ? [] : [`Instructions of ${name}, which apply to all work in ${name}. Read this file first: ${index.projectFile}`, ""]),
    ...sharedLines(
      { skills: fromCursor(index.skills, root), rules: index.rules },
      {
        skills: `Skills of ${name}. Read a skill's file before you use it, and follow it when the task fits it:`,
        rules: `Rules of ${name}. Read the file of a rule that applies. Always-on rules apply to all work in ${name}:`,
      },
    ),
  ]);
  return lines.length === 0 ? [] : ["The files below were not loaded for you. Before you work in a repo, read its instructions file and its rules, and follow them.", "", ...lines];
}
