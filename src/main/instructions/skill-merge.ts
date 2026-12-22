// Which skills a chat can name with /. Pure: the manager reads the folders and passes the lists in.
import type { PromptSkill } from "../../shared/custom-agents.js";
import { findSkillRefs } from "../../shared/skill-command.js";

export type ChatSkill = {
  name: string;
  description: string;
  /** Shown in the menu. */
  from: string;
  /** Absolute SKILL.md paths. More than one when several repos of a chat have the name. Never sent to a window. */
  files: string[];
};

/** An earlier layer wins a name. Inside one layer every file of a name is kept. */
export function mergeSkills(
  layers: readonly (readonly ChatSkill[])[],
): ChatSkill[] {
  const found = new Map<string, ChatSkill>();
  for (const layer of layers) {
    const here = new Map<string, ChatSkill>();
    for (const skill of layer) {
      if (found.has(skill.name)) continue;
      const same = here.get(skill.name);
      here.set(
        skill.name,
        same === undefined
          ? skill
          : {
              ...same,
              from: `${same.from}, ${skill.from}`,
              files: [...same.files, ...skill.files],
            },
      );
    }
    for (const [name, skill] of here) found.set(name, skill);
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const AGENT_FROM: Record<PromptSkill["source"], string> = {
  agent: "agent",
  project: "workspace",
  user: "yours",
};

/** A custom agent's skills: its own first, then its workspace picks, then its user picks. */
export function agentSkills(skills: readonly PromptSkill[]): ChatSkill[] {
  return mergeSkills(
    (["agent", "project", "user"] as const).map((source) =>
      skills
        .filter((skill) => skill.source === source)
        .map((skill) => ({
          name: skill.name,
          description: skill.description,
          from: AGENT_FROM[source],
          files: [skill.file],
        })),
    ),
  );
}

/** The skills the text names with /, in the order named. An unknown name gives nothing. */
export function referredSkills(
  skills: readonly ChatSkill[],
  text: string,
): ChatSkill[] {
  return findSkillRefs(text).flatMap((name) =>
    skills.filter((skill) => skill.name === name),
  );
}
