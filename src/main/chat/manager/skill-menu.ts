// The skills one chat can name with /: its repo folders, the workspace folder, and the user's own.
import { isAgentChatId } from "../../../shared/custom-agents.js";
import { isBuilderId } from "../../../shared/instruction-draft.js";
import type { ProviderId } from "../../../shared/providers.js";
import {
  findSkillRefs,
  type SkillMenuItem,
} from "../../../shared/skill-command.js";
import { treesFor } from "../../instructions/instruction-index.js";
import {
  agentSkills,
  mergeSkills,
  referredSkills,
  type ChatSkill,
} from "../../instructions/skill-merge.js";
import type { ManagerState } from "./context.js";
import type { ResolveApi } from "./resolve.js";

export type SkillMenuApi = {
  /** `provider` is the agent the window shows for the chat. Absent means the Setup agent. */
  menu(chats: readonly string[], provider?: ProviderId): SkillMenuItem[];
  /** The skills this message names. Never throws: a send does not depend on the skill folders. */
  referred(chat: string, text: string, provider: ProviderId): ChatSkill[];
};

export function createSkillMenu(
  state: ManagerState,
  deps: { resolve: ResolveApi },
): SkillMenuApi {
  const { options } = state;
  const { resolve } = deps;

  function folderSkills(root: string, from: string, provider: ProviderId): ChatSkill[] {
    if (options.index === undefined) return [];
    return options.index(root, treesFor(provider)).skills.map((skill) => ({
      name: skill.name,
      description: skill.description,
      from,
      files: [skill.file],
    }));
  }

  function repoSkills(chat: string, from: string, provider: ProviderId): ChatSkill[] {
    if (isBuilderId(chat)) return [];
    const repo = resolve.resolve(chat);
    if (repo.group !== undefined)
      return repo.group.members.flatMap((member) =>
        folderSkills(member.dir, member.name, provider),
      );
    return folderSkills(repo.path, from, provider);
  }

  function ofAgentChat(chat: string, provider: ProviderId): ChatSkill[] {
    const agents = resolve.requireAgents();
    const root = resolve.agentChatPath(chat);
    const record = agents.getChat(chat);
    if (record === null) return [];
    return agentSkills(
      agents.resolveSkills(agents.read(record.agentId), root, treesFor(provider)),
    );
  }

  function skillsFor(chats: readonly string[], provider: ProviderId): ChatSkill[] {
    const first = chats[0];
    if (first !== undefined && isAgentChatId(first)) return ofAgentChat(first, provider);
    const own = chats.flatMap((chat) =>
      repoSkills(chat, chats.length > 1 ? chat : "repo", provider),
    );
    const mine = (options.customAgents?.userSkills(treesFor(provider)) ?? []).map((skill) => ({
      name: skill.name,
      description: skill.description,
      from: "yours",
      files: [skill.file],
    }));
    return mergeSkills([
      own,
      folderSkills(resolve.workspaceRoot(), "workspace", provider),
      mine,
    ]);
  }

  function menu(
    chats: readonly string[],
    provider: ProviderId = state.store.view().provider,
  ): SkillMenuItem[] {
    return skillsFor(chats, provider).map(({ name, description, from }) => ({
      name,
      description,
      from,
    }));
  }

  function referred(chat: string, text: string, provider: ProviderId): ChatSkill[] {
    if (findSkillRefs(text).length === 0) return [];
    try {
      return referredSkills(skillsFor([chat], provider), text);
    } catch {
      return [];
    }
  }

  return { menu, referred };
}
