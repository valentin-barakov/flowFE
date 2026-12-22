// The skills one chat can name with /: its repo folders, the workspace folder, and the user's own.
import { isAgentChatId } from "../../../shared/custom-agents.js";
import { isBuilderId } from "../../../shared/instruction-draft.js";
import {
  findSkillRefs,
  type SkillMenuItem,
} from "../../../shared/skill-command.js";
import {
  agentSkills,
  mergeSkills,
  referredSkills,
  type ChatSkill,
} from "../../instructions/skill-merge.js";
import type { ManagerState } from "./context.js";
import type { ResolveApi } from "./resolve.js";

export type SkillMenuApi = {
  menu(chats: readonly string[]): SkillMenuItem[];
  /** The skills this message names. Never throws: a send does not depend on the skill folders. */
  referred(chat: string, text: string): ChatSkill[];
};

export function createSkillMenu(
  state: ManagerState,
  deps: { resolve: ResolveApi },
): SkillMenuApi {
  const { options } = state;
  const { resolve } = deps;

  function folderSkills(root: string, from: string): ChatSkill[] {
    if (options.index === undefined) return [];
    return options.index(root).skills.map((skill) => ({
      name: skill.name,
      description: skill.description,
      from,
      files: [skill.file],
    }));
  }

  function repoSkills(chat: string, from: string): ChatSkill[] {
    if (isBuilderId(chat)) return [];
    const repo = resolve.resolve(chat);
    if (repo.group !== undefined)
      return repo.group.members.flatMap((member) =>
        folderSkills(member.dir, member.name),
      );
    return folderSkills(repo.path, from);
  }

  function ofAgentChat(chat: string): ChatSkill[] {
    const agents = resolve.requireAgents();
    const root = resolve.agentChatPath(chat);
    const record = agents.getChat(chat);
    if (record === null) return [];
    return agentSkills(agents.resolveSkills(agents.read(record.agentId), root));
  }

  function skillsFor(chats: readonly string[]): ChatSkill[] {
    const first = chats[0];
    if (first !== undefined && isAgentChatId(first)) return ofAgentChat(first);
    const own = chats.flatMap((chat) =>
      repoSkills(chat, chats.length > 1 ? chat : "repo"),
    );
    const mine = (options.customAgents?.userSkills() ?? []).map((skill) => ({
      name: skill.name,
      description: skill.description,
      from: "yours",
      files: [skill.file],
    }));
    return mergeSkills([
      own,
      folderSkills(resolve.workspaceRoot(), "workspace"),
      mine,
    ]);
  }

  function menu(chats: readonly string[]): SkillMenuItem[] {
    return skillsFor(chats).map(({ name, description, from }) => ({
      name,
      description,
      from,
    }));
  }

  function referred(chat: string, text: string): ChatSkill[] {
    if (findSkillRefs(text).length === 0) return [];
    try {
      return referredSkills(skillsFor([chat]), text);
    } catch {
      return [];
    }
  }

  return { menu, referred };
}
