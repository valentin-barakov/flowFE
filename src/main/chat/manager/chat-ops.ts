// Send, stop, reset, answer, skip, and the shutdown of every session.
import { isAgentChatId } from "../../../shared/custom-agents.js";
import { isBuilderId } from "../../../shared/instruction-draft.js";
import {
  BUSY_CAP_MESSAGE,
  MAX_BUSY_REPOS,
  inUseMessage,
  isWorktreeId,
} from "../../../shared/ipc.js";
import { PROVIDERS, type ProviderId } from "../../../shared/providers.js";
import type { Answers } from "../../../shared/questions.js";
import { SessionError, errorText } from "../session/session-error.js";
import { EMPTY_CHAT } from "./types.js";
import type { AgentChatsApi } from "./agent-chats.js";
import type { BuildersApi } from "./builders.js";
import type { ManagerState } from "./context.js";
import type { LiveSessionsApi } from "./live-sessions.js";
import type { LocksApi } from "./locks.js";
import type { RepoListApi } from "./repo-list.js";
import type { ResolveApi } from "./resolve.js";
import type { SessionsApi } from "./sessions.js";

export type ChatOpsApi = {
  send(
    name: string,
    text: string,
    provider?: ProviderId,
    model?: string | null,
    /** Runs once the chat file holds the message and the chat's agent, before that agent opens. Also runs when the session refuses. */
    afterWrite?: () => void,
  ): Promise<{
    runId: string;
    userMessageId: string;
    agentMessageId: string;
    restored: boolean;
    provider: ProviderId;
  }>;
  stop(name: string): Promise<void>;
  reset(name: string): Promise<void>;
  forgetReachedRepo(name: string): void;
  answer(name: string, questionId: string, answers: Answers): void;
  skip(name: string, questionId: string): void;
  shutdown(): Promise<void>;
};

export function createChatOps(
  state: ManagerState,
  deps: {
    resolve: ResolveApi;
    repoList: RepoListApi;
    locks: LocksApi;
    agentChats: AgentChatsApi;
    builders: BuildersApi;
    live: LiveSessionsApi;
    sessions: SessionsApi;
  },
): ChatOpsApi {
  const { store, agentRepos, sessions, reserved, flags } = state;
  const { resolve, repoList, locks, agentChats, builders, live, sessions: sessionOps } = deps;

  async function send(name: string, text: string, provider?: ProviderId, model?: string | null, afterWrite?: () => void) {
    if (flags.shuttingDown)
      throw new SessionError("not_ready", "The app is closing", false);
    if (isAgentChatId(name) && agentChats.agentRecord(name).archived) {
      throw new SessionError("conflict", "That chat is closed", false);
    }
    // A chat that has an agent keeps it. The window sends a choice only for a chat that has none,
    // so a choice that differs from the pin means the window is out of date.
    if (provider !== undefined) {
      const pinned = store.readChat(
        resolve.resolve(name).path,
        repoList.hasOwnChat(name) ? name : undefined,
      ).provider;
      if (pinned !== null && pinned !== provider) {
        throw new SessionError(
          "conflict",
          `This chat belongs to ${PROVIDERS[pinned].label}. Reset the chat to use ${PROVIDERS[provider].label}.`,
          false,
        );
      }
    }
    const session = await sessionOps.sessionFor(name, provider);
    const claims = locks.claimsOf(name);
    const holder = locks.lockedBy(name, claims);
    if (holder !== null) {
      const member =
        claims.length === 1 && !isWorktreeId(name)
          ? name
          : (locks.firstLockedMember(name, claims) ?? holder);
      throw new SessionError("conflict", inUseMessage(member, holder), false);
    }
    reserved.set(name, claims);
    try {
      if (!session.isBusy() && locks.busyCount() >= MAX_BUSY_REPOS) {
        throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
      }
      // The session writes the message and the chat's agent before its first wait, so the file has both after this call.
      const running = session.send(text, model);
      afterWrite?.();
      const started = await running;
      return { ...started, provider: session.provider() };
    } finally {
      reserved.delete(name);
    }
  }

  async function stop(name: string): Promise<void> {
    const session = sessions.get(name);
    if (session === undefined)
      throw new SessionError("not_ready", "Nothing is running", false);
    await session.stop();
    live.releaseCaller(name);
  }

  async function reset(name: string): Promise<void> {
    const session = live.existing(name);
    if (session) {
      await session.reset();
    } else {
      const repo = resolve.resolve(name);
      const chatId = repoList.hasOwnChat(name) ? name : undefined;
      try {
        store.writeChat(repo.path, EMPTY_CHAT, chatId);
      } catch (error) {
        throw new SessionError("io_error", errorText(error), false);
      }
    }
    forgetReachedRepo(name);
    // The pin is gone. An idle session for another provider than the active one would answer the next message on the wrong one.
    const kept = live.existing(name);
    if (kept !== null && kept.provider() !== store.view().provider)
      await live.disposeSession(name);
  }

  /** A workspace repo chat that was erased is no longer one run_repo reached. Worktree and agent ids are not in that list. */
  function forgetReachedRepo(name: string): void {
    if (isWorktreeId(name) || isAgentChatId(name) || isBuilderId(name)) return;
    try {
      agentRepos.remove(resolve.workspaceRoot(), name);
    } catch {
      // The conversation is already erased. A leftover mark is cleared on a later reset.
    }
  }

  function answer(name: string, questionId: string, answers: Answers): void {
    const session = sessions.get(name);
    if (session === undefined)
      throw new SessionError("not_found", "That question is closed", false);
    session.answer(questionId, answers);
  }

  function skip(name: string, questionId: string): void {
    const session = sessions.get(name);
    if (session === undefined)
      throw new SessionError("not_found", "That question is closed", false);
    session.skip(questionId);
  }

  async function shutdown(): Promise<void> {
    if (flags.shuttingDown) return;
    flags.shuttingDown = true;
    for (const name of sessions.keys()) live.releaseCaller(name);
    const closing = [...sessions.values()].map((session) => session.shutdown());
    await Promise.race([
      Promise.all(closing),
      new Promise<void>((resolvePromise) => setTimeout(resolvePromise, 3_000)),
    ]);
    builders.dropBuilderFiles();
  }

  return {
    send,
    stop,
    reset,
    forgetReachedRepo,
    answer,
    skip,
    shutdown,
  };
}
