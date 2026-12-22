// Composition only: build every module in dependency order, then return the one public object.
import { realpathSync } from "node:fs";
import { SessionError } from "../session/session-error.js";
import { createAgentChats } from "./agent-chats.js";
import { createBuilders } from "./builders.js";
import { createChatOps } from "./chat-ops.js";
import { createCleanupOps } from "./cleanup-ops.js";
import { createState } from "./context.js";
import { createDelegation, type DelegationApi } from "./delegation.js";
import { createGroupOps } from "./group-ops.js";
import { createLiveSessions } from "./live-sessions.js";
import { createLocks } from "./locks.js";
import { createRepoList } from "./repo-list.js";
import { createResolve } from "./resolve.js";
import { createSessions } from "./sessions.js";
import { createSkillMenu } from "./skill-menu.js";
import { createSettingsOps } from "./settings-ops.js";
import { createWorktreeOps } from "./worktree-ops.js";
import type { ManagerOptions, SessionManager } from "./types.js";

export function createSessionManager(options: ManagerOptions): SessionManager {
  const state = createState(options);

  // Build order matches the dependency graph in docs/dependency-injection.md Level 4: each module only
  // takes modules already built above it. The one exception is the dotted line in that doc's diagram:
  // sessions needs delegation's tool calls, but delegation needs chatOps and worktreeOps, both built
  // after sessions. sessions takes a getter instead of the object, read only when a chat's tool runs.
  const resolve = createResolve(state);
  const skills = createSkillMenu(state, { resolve });
  const repoList = createRepoList(state, { resolve });
  const builders = createBuilders(state, { resolve });
  const live = createLiveSessions(state, { resolve, repoList, builders });
  const locks = createLocks(state, { resolve, repoList });
  const settings = createSettingsOps(state, { locks, live });
  const agentChats = createAgentChats(state, { resolve, live });
  const groups = createGroupOps(state, { resolve, locks, live });
  const worktreeOps = createWorktreeOps(state, { resolve, live, groups });
  const cleanup = createCleanupOps(state, { resolve, repoList, worktreeOps });

  let delegation: DelegationApi | null = null;
  const sessions = createSessions(
    state,
    { resolve, repoList, agentChats, builders, live, skills },
    () => {
      if (delegation === null)
        throw new Error("The manager is still being built");
      return delegation;
    },
  );
  const chatOps = createChatOps(state, {
    resolve,
    repoList,
    locks,
    agentChats,
    builders,
    live,
    sessions,
  });
  delegation = createDelegation(state, {
    resolve,
    repoList,
    locks,
    agentChats,
    chatOps,
    worktreeOps,
    groups,
    live,
  });

  return {
    view: settings.view,
    save: settings.save,
    setKey: settings.setKey,
    clearKey: settings.clearKey,
    listModels: settings.listModels,
    repos: repoList.repos,
    skillMenu: skills.menu,
    send: chatOps.send,
    stop: chatOps.stop,
    reset: chatOps.reset,
    branches: worktreeOps.branches,
    addWorktree: worktreeOps.addWorktree,
    addWorktreeGroup: (names, branch) => groups.addWorktreeGroup(names, branch),
    addInPlaceGroup: (names, fromAgent) =>
      groups.addInPlaceGroup(names, fromAgent),
    removeWorktree: worktreeOps.removeWorktree,
    cleanupScan: cleanup.cleanupScan,
    cleanup: cleanup.cleanup,
    startAgent: agentChats.startAgent,
    startBuilder: builders.startBuilder,
    discardBuilder: builders.discardBuilder,
    setBuilderModel: builders.setBuilderModel,
    runRepoChat: delegation.runRepoChat,
    runAgentChat: delegation.runAgentChat,
    runGroupChat: delegation.runGroupChat,
    removeGroupChat: delegation.removeGroupChat,
    removeWorktreeChat: delegation.removeWorktreeChat,
    clearRepoChat: delegation.clearRepoChat,
    closeAgentChat: agentChats.closeAgentChat,
    reopenAgentChat: agentChats.reopenAgentChat,
    deleteAgentChat: agentChats.deleteAgentChat,
    agentChats: agentChats.agentChats,
    deleteAgent: agentChats.deleteAgent,
    history: live.history,
    state: live.state,
    answer: chatOps.answer,
    skip: chatOps.skip,
    repoPath: (name) => resolve.resolve(name).path,
    chatCheckouts: resolve.chatCheckouts,
    workspace() {
      const folder = resolve.chosenFolder();
      let root: string;
      try {
        root = realpathSync(folder);
      } catch {
        throw new SessionError("not_ready", "That folder is missing.", false);
      }
      return { root, repos: state.store.listRepos(folder) };
    },
    shutdown: chatOps.shutdown,
    isShuttingDown: () => state.flags.shuttingDown,
  };
}
