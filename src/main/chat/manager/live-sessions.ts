// Read-only helpers and session teardown shared by every module: existing/history/state, and the dispose
// calls that used to call back into chat-ops, sessions, and agent-chats, so those three stop needing
// each other (D-34).
import type { ChatStateName, Message, PendingQuestion } from "../../../shared/ipc.js";
import type { RepoSession } from "../session/session-types.js";
import type { ManagerState } from "./context.js";
import type { BuildersApi } from "./builders.js";
import type { RepoListApi } from "./repo-list.js";
import type { ResolveApi } from "./resolve.js";

export type LiveSessionsApi = {
  existing(name: string): RepoSession | null;
  history(name: string): { messages: Message[]; contextTokens: number | null; contextWindow: number | null };
  state(name: string): {
    state: ChatStateName;
    runId?: string;
    instructionsPending: boolean;
    pendingQuestion?: PendingQuestion;
  };
  disposeSession(name: string): Promise<void>;
  disposeAll(): Promise<void>;
  releaseCaller(name: string): void;
};

export function createLiveSessions(
  state: ManagerState,
  deps: { resolve: ResolveApi; repoList: RepoListApi; builders: BuildersApi },
): LiveSessionsApi {
  const { store, files, sessions, calledBy } = state;
  const { resolve, repoList, builders } = deps;

  function existing(name: string): RepoSession | null {
    const repo = resolve.resolve(name);
    const current = sessions.get(repo.name);
    if (current === undefined || current.path() !== repo.path) return null;
    return current;
  }

  function history(name: string): {
    messages: Message[];
    contextTokens: number | null;
    contextWindow: number | null;
  } {
    const session = existing(name);
    if (session) return session.history();
    const repo = resolve.resolve(name);
    const chatId = repoList.hasOwnChat(name) ? name : undefined;
    const chat = store.readChat(repo.path, chatId);
    return { messages: chat.messages, contextTokens: chat.contextTokens, contextWindow: chat.contextWindow ?? null };
  }

  // Named `state_` only here: the first parameter of this factory is already `state` (D-34's uniform
  // `createX(state, deps)` shape), and the public method is also named `state`. Exported as `state` below.
  function state_(name: string): {
    state: ChatStateName;
    runId?: string;
    instructionsPending: boolean;
    pendingQuestion?: PendingQuestion;
  } {
    const session = existing(name);
    if (session) return session.state();
    const repo = resolve.resolve(name);
    const current = store.view();
    return {
      state: current.setupComplete ? "ready" : "needsSetup",
      // No live session yet, so the NO_DIRTY stub is not in play. An agent chat or a builder chat still must not share the marker.
      instructionsPending: repoList.hasOwnChat(name)
        ? false
        : files.seenDirty(repo.path) !== 0,
    };
  }

  /** The caller stopped or was disposed, so it is no longer waiting on anyone. */
  function releaseCaller(name: string): void {
    for (const [callee, caller] of calledBy) {
      if (caller === name) calledBy.delete(callee);
    }
  }

  /** Drops the live session of a chat. The caller has already decided the chat may stop. */
  async function disposeSession(name: string): Promise<void> {
    const session = sessions.get(name);
    sessions.delete(name);
    if (session === undefined) return;
    releaseCaller(name);
    await session.dispose();
  }

  async function disposeAll(): Promise<void> {
    const closing = [...sessions.entries()];
    sessions.clear();
    await Promise.all(
      closing.map(async ([name, session]) => {
        releaseCaller(name);
        await session.dispose();
      }),
    );
    builders.dropBuilderFiles();
  }

  return { existing, history, state: state_, disposeSession, disposeAll, releaseCaller };
}
