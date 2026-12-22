// Rows for the repo list: label, state, history flag, for a repo, a worktree, a group, or an agent chat.
import { isAgentChatId } from "../../../shared/custom-agents.js";
import { isBuilderId } from "../../../shared/instruction-draft.js";
import type { RepoListItem } from "../../../shared/ipc.js";
import {
  AgentStoreError,
  type CustomAgentStore,
} from "../../store/agent-store.js";
import type { RepoRecord } from "../../store/settings-store.js";
import { isGroup } from "./types.js";
import type { ManagerState } from "./context.js";
import type { ResolveApi } from "./resolve.js";

export type RepoListApi = {
  labelOf(name: string): string;
  hasOwnChat(name: string): boolean;
  agentModelOf(
    agents: CustomAgentStore,
    agentId: string,
  ): { agentModel?: string };
  rowFor(repo: RepoRecord, setupComplete: boolean): RepoListItem;
  repos(): RepoListItem[];
};

export function createRepoList(
  state: ManagerState,
  deps: { resolve: ResolveApi },
): RepoListApi {
  const { options, store, worktrees, sessions } = state;
  const { resolve } = deps;

  function labelOf(name: string): string {
    const row = repos().find((item) => item.name === name);
    return row?.label ?? name;
  }

  /** Agent chats and builder chats keep their own chat file and never use the rules marker. */
  function hasOwnChat(name: string): boolean {
    return isAgentChatId(name) || isBuilderId(name);
  }

  /** The agent's saved model for a repo row, or nothing when it has none or the agent is gone. */
  function agentModelOf(
    agents: CustomAgentStore,
    agentId: string,
  ): { agentModel?: string } {
    try {
      const model = agents.read(agentId).model;
      return model === undefined || model === null || model === ""
        ? {}
        : { agentModel: model };
    } catch (error) {
      if (error instanceof AgentStoreError) return {};
      throw error;
    }
  }

  function rowFor(repo: RepoRecord, setupComplete: boolean): RepoListItem {
    const session = sessions.get(repo.name);
    const live =
      session && session.path() === repo.path ? session.state() : null;
    return {
      name: repo.name,
      label: resolve.repoLabel(repo),
      worktree: false,
      parent: null,
      state: live?.state ?? (setupComplete ? "ready" : "needsSetup"),
      pendingQuestion: live?.pendingQuestion !== undefined,
      hasHistory: store.hasChatHistory(repo.path),
    };
  }

  function repos(): RepoListItem[] {
    const current = store.view();
    if (current.folder === null || current.folderMissing) return [];
    const scanned = store.listRepos(current.folder);
    const many = scanned.length > 1;
    const rows = scanned.map((repo) => rowFor(repo, current.setupComplete));
    for (const record of worktrees.list()) {
      if (isGroup(record)) {
        const parents = resolve.groupParents(record, scanned);
        if (parents === undefined) continue;
        if (!resolve.groupFoldersExist(record)) {
          worktrees.remove(record.id);
          continue;
        }
        const session = sessions.get(record.id);
        const live =
          session && session.path() === record.path ? session.state() : null;
        rows.push({
          name: record.id,
          label:
            record.inPlace === true
              ? resolve.inPlaceLabel(parents)
              : resolve.groupLabel(parents, record.branch),
          worktree: true,
          parent: null,
          members: record.members.map((member) => member.parentName),
          ...(record.inPlace === true ? { inPlace: true as const } : {}),
          state:
            live?.state ?? (current.setupComplete ? "ready" : "needsSetup"),
          pendingQuestion: live?.pendingQuestion !== undefined,
          hasHistory: store.hasChatHistory(record.path),
        });
        continue;
      }
      const parent = resolve.scannedParent(
        scanned,
        record.parentName,
        record.parentPath,
      );
      if (parent === undefined) continue;
      if (!resolve.isDirectory(record.path)) {
        worktrees.remove(record.id);
        continue;
      }
      const session = sessions.get(record.id);
      const live =
        session && session.path() === record.path ? session.state() : null;
      rows.push({
        name: record.id,
        label: resolve.worktreeLabel(parent, record.branch, many),
        worktree: true,
        parent: parent.name,
        state: live?.state ?? (current.setupComplete ? "ready" : "needsSetup"),
        pendingQuestion: live?.pendingQuestion !== undefined,
        hasHistory: store.hasChatHistory(record.path),
      });
    }
    const customAgents = options.customAgents;
    if (customAgents !== undefined) {
      const root = resolve.workspaceRoot();
      for (const record of customAgents.listChats(root, "open")) {
        const live = sessions.get(record.id)?.state() ?? null;
        rows.push({
          name: record.id,
          label: customAgents.chatLabel(record),
          worktree: false,
          parent: null,
          agent: true,
          ...agentModelOf(customAgents, record.agentId),
          state:
            live?.state ?? (current.setupComplete ? "ready" : "needsSetup"),
          pendingQuestion: live?.pendingQuestion !== undefined,
          hasHistory: store.hasChatHistory(root, record.id),
        });
      }
    }
    return rows;
  }

  return { labelOf, hasOwnChat, agentModelOf, rowFor, repos };
}
