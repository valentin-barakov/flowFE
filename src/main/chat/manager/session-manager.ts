// Composition only: build every module, fill the cross-module table, return the one public object.
import { realpathSync } from "node:fs";
import { SessionError } from "../session/session-error.js";
import { createAgentChats } from "./agent-chats.js";
import { createBuilders } from "./builders.js";
import { createChatOps } from "./chat-ops.js";
import { createCleanupOps } from "./cleanup-ops.js";
import { createContext } from "./context.js";
import { createDelegation } from "./delegation.js";
import { createGroupOps } from "./group-ops.js";
import { createLocks } from "./locks.js";
import { createRepoList } from "./repo-list.js";
import { createResolve } from "./resolve.js";
import { createSessions } from "./sessions.js";
import { createSettingsOps } from "./settings-ops.js";
import { createWorktreeOps } from "./worktree-ops.js";
import type { ManagerOptions, SessionManager } from "./types.js";

export function createSessionManager(options: ManagerOptions): SessionManager {
  const ctx = createContext(options);
  const locks = createLocks(ctx);
  const resolve = createResolve(ctx);
  const settings = createSettingsOps(ctx);
  const repoList = createRepoList(ctx);
  const builders = createBuilders(ctx);
  const agentChats = createAgentChats(ctx);
  const sessions = createSessions(ctx);
  const chatOps = createChatOps(ctx);
  const worktrees = createWorktreeOps(ctx);
  const groups = createGroupOps(ctx);
  const cleanup = createCleanupOps(ctx);
  const delegation = createDelegation(ctx);

  // The only place the table is filled. After this loop every ctx.fn call has a target.
  const table: Record<string, unknown> = ctx.fn;
  const parts = [
    locks,
    resolve,
    settings,
    repoList,
    builders,
    agentChats,
    sessions,
    chatOps,
    worktrees,
    groups,
    cleanup,
    delegation,
  ];
  for (const part of parts) {
    for (const [name, value] of Object.entries(part)) {
      // Two modules with the same function name would otherwise let the last one win without a word.
      if (name in table) throw new Error(`Two manager modules export ${name}`);
      table[name] = value;
    }
  }

  return {
    view: settings.view,
    save: settings.save,
    setKey: settings.setKey,
    clearKey: settings.clearKey,
    listModels: settings.listModels,
    repos: repoList.repos,
    send: chatOps.send,
    stop: chatOps.stop,
    reset: chatOps.reset,
    branches: worktrees.branches,
    addWorktree: worktrees.addWorktree,
    addWorktreeGroup: (names, branch) => groups.addWorktreeGroup(names, branch),
    addInPlaceGroup: (names, fromAgent) =>
      groups.addInPlaceGroup(names, fromAgent),
    removeWorktree: worktrees.removeWorktree,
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
    history: chatOps.history,
    state: chatOps.state,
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
      return { root, repos: ctx.store.listRepos(folder) };
    },
    shutdown: chatOps.shutdown,
    isShuttingDown: () => ctx.flags.shuttingDown,
  };
}
