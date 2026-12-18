// Checks a saved Implement config against the repos, agents, and skills that exist now.
import { reconcileConfig, type ImplementConfig, type ImplementState } from "../../shared/implement.js";
import type { SessionManager } from "../chat/session-manager.js";
import type { CustomAgentStore } from "./agent-store.js";

/** A missing workspace folder is not an error here. */
export function implementState(manager: SessionManager, customAgents: CustomAgentStore, config: ImplementConfig): ImplementState {
  let root: string | null = null;
  try {
    root = manager.workspace().root;
  } catch {
    root = null;
  }
  const choices = root === null ? [] : customAgents.skillChoices(root);
  const agents = customAgents.list();
  return reconcileConfig(config, {
    repoNames: manager
      .repos()
      .filter((row) => !row.worktree && row.agent !== true)
      .map((row) => row.name),
    agentIds: agents.map((agent) => agent.id),
    skillAllowed(target, skill) {
      if (target.kind === "repo") {
        return skill.source !== "agent" && choices.some((c) => c.source === skill.source && c.name === skill.name);
      }
      const agent = agents.find((item) => item.id === target.id);
      if (agent === undefined) return false;
      if (skill.source === "agent") return customAgents.listSkills(agent.id).some((item) => item.name === skill.name);
      return (
        agent.picks.some((pick) => pick.source === skill.source && pick.name === skill.name) &&
        choices.some((c) => c.source === skill.source && c.name === skill.name)
      );
    },
  });
}
