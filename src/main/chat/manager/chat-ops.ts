// Send, stop, reset, answer, skip, and the shutdown of every session.
import { isAgentChatId } from "../../../shared/custom-agents.js";
import { isBuilderId } from "../../../shared/instruction-draft.js";
import {
  BUSY_CAP_MESSAGE,
  MAX_BUSY_REPOS,
  inUseMessage,
  isWorktreeId,
  type ChatStateName,
  type Message,
  type PendingQuestion,
} from "../../../shared/ipc.js";
import type { Answers } from "../../../shared/questions.js";
import { SessionError, errorText } from "../session/session-error.js";
import type { ChatOpsApi } from "./api.js";
import type { Ctx } from "./context.js";
import { EMPTY_CHAT } from "./types.js";

type ChatOpsCalls =
  | "agentRecord"
  | "busyCount"
  | "claimsOf"
  | "dropBuilderFiles"
  | "existing"
  | "firstLockedMember"
  | "hasOwnChat"
  | "lockedBy"
  | "releaseCaller"
  | "resolve"
  | "sessionFor"
  | "workspaceRoot"
  | "disposeSession";

export function createChatOps(ctx: Ctx<ChatOpsCalls>): ChatOpsApi {
  const { store, files, agentRepos, sessions, reserved, flags, fn } = ctx;

  function history(name: string): {
    messages: Message[];
    contextTokens: number | null;
  } {
    const session = fn.existing(name);
    if (session) return session.history();
    const repo = fn.resolve(name);
    const chatId = fn.hasOwnChat(name) ? name : undefined;
    const chat = store.readChat(repo.path, chatId);
    return { messages: chat.messages, contextTokens: chat.contextTokens };
  }

  function state(name: string): {
    state: ChatStateName;
    runId?: string;
    instructionsPending: boolean;
    pendingQuestion?: PendingQuestion;
  } {
    const session = fn.existing(name);
    if (session) return session.state();
    const repo = fn.resolve(name);
    const current = store.view();
    return {
      state: current.setupComplete ? "ready" : "needsSetup",
      // No live session yet, so the NO_DIRTY stub is not in play. An agent chat or a builder chat still must not share the marker.
      instructionsPending: fn.hasOwnChat(name)
        ? false
        : files.seenDirty(repo.path) !== 0,
    };
  }

  async function send(name: string, text: string) {
    if (flags.shuttingDown)
      throw new SessionError("not_ready", "The app is closing", false);
    if (isAgentChatId(name) && fn.agentRecord(name).archived) {
      throw new SessionError("conflict", "That chat is closed", false);
    }
    const session = await fn.sessionFor(name);
    const claims = fn.claimsOf(name);
    const holder = fn.lockedBy(name, claims);
    if (holder !== null) {
      const member =
        claims.length === 1 && !isWorktreeId(name)
          ? name
          : (fn.firstLockedMember(name, claims) ?? holder);
      throw new SessionError("conflict", inUseMessage(member, holder), false);
    }
    reserved.set(name, claims);
    try {
      if (!session.isBusy() && fn.busyCount() >= MAX_BUSY_REPOS) {
        throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
      }
      return await session.send(text);
    } finally {
      reserved.delete(name);
    }
  }

  async function stop(name: string): Promise<void> {
    const session = sessions.get(name);
    if (session === undefined)
      throw new SessionError("not_ready", "Nothing is running", false);
    await session.stop();
    fn.releaseCaller(name);
  }

  async function reset(name: string): Promise<void> {
    const session = fn.existing(name);
    if (session) {
      await session.reset();
    } else {
      const repo = fn.resolve(name);
      const chatId = fn.hasOwnChat(name) ? name : undefined;
      try {
        store.writeChat(repo.path, EMPTY_CHAT, chatId);
      } catch (error) {
        throw new SessionError("io_error", errorText(error), false);
      }
    }
    forgetReachedRepo(name);
    // The pin is gone. An idle session for another provider than the active one would answer the next message on the wrong one.
    const kept = fn.existing(name);
    if (kept !== null && kept.provider() !== store.view().provider)
      await fn.disposeSession(name);
  }

  /** A workspace repo chat that was erased is no longer one run_repo reached. Worktree and agent ids are not in that list. */
  function forgetReachedRepo(name: string): void {
    if (isWorktreeId(name) || isAgentChatId(name) || isBuilderId(name)) return;
    try {
      agentRepos.remove(fn.workspaceRoot(), name);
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
    for (const name of sessions.keys()) fn.releaseCaller(name);
    const closing = [...sessions.values()].map((session) => session.shutdown());
    await Promise.race([
      Promise.all(closing),
      new Promise<void>((resolvePromise) => setTimeout(resolvePromise, 3_000)),
    ]);
    fn.dropBuilderFiles();
  }

  return {
    history,
    state,
    send,
    stop,
    reset,
    forgetReachedRepo,
    answer,
    skip,
    shutdown,
  };
}
