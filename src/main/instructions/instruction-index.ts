// A list of one folder's rules and skills, for a repo prompt. Reads only through the allowlisted service.
import path from "node:path";
import type { RulesSkills } from "./rules-skills-service.js";

export type IndexSource = Pick<RulesSkills, "listRules" | "listSkills">;

export type InstructionIndex = {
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

export function buildInstructionIndex(source: IndexSource, root: string): InstructionIndex {
  const skills = safe(() => source.listSkills(root), []).map((skill) => ({
    name: skill.name,
    description: skill.description,
    file: path.join(root, ".cursor", "skills", skill.name, "SKILL.md"),
  }));
  const rules = safe(() => source.listRules(root), []).map((rule) => ({
    name: rule.name,
    description: rule.description,
    alwaysApply: rule.alwaysApply,
    file: path.join(root, ".cursor", "rules", `${rule.name}.mdc`),
  }));
  return { skills, rules };
}

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/** For a repo chat that cannot see the workspace folder's .cursor: the shared skills and rules, by name and file. */
export function sharedLines(index: InstructionIndex): string[] {
  const lines: string[] = [];
  if (index.skills.length > 0) {
    lines.push(
      "Workspace skills, shared by every repo. Read a skill's file before you use it, and follow it when the task fits it:",
      ...index.skills.map((skill) => `- ${skill.name}: ${oneLine(skill.description) || "No description"}\n  File: ${skill.file}`),
      "",
    );
  }
  if (index.rules.length > 0) {
    lines.push(
      "Workspace rules, shared by every repo. Read the file of a rule that applies. Always-on rules apply to every request:",
      ...index.rules.map(
        (rule) => `- ${rule.name}${rule.alwaysApply ? " (always on)" : ""}: ${oneLine(rule.description) || "No description"}\n  File: ${rule.file}`,
      ),
      "",
    );
  }
  return lines;
}
