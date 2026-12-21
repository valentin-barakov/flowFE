import { isAgentChatId } from "../../../shared/custom-agents.js";
import { isBuilderId } from "../../../shared/instruction-draft.js";
import {
  QUESTION_CANCELLED,
  QuestionRejected,
  type AskUser,
} from "../../../shared/questions.js";
import { groupLines } from "../prompts/prompt.js";
import { createRepoSession } from "../session/chat-session.js";
import type { RepoSession } from "../session/session-types.js";
import type { Delegates } from "../tools/types.js";
import { sharedLines } from "../../instructions/instruction-index.js";
import { NO_DIRTY } from "./types.js";
import type { SessionsApi } from "./api.js";
import type { Ctx } from "./context.js";

type SessionsCalls =
  | "agentBinding"
  | "builderBinding"
  | "builderRecord"
  | "clearRepoChat"
  | "dropBuilderFiles"
  | "publishDraft"
  | "releaseCaller"
  | "removeGroupChat"
  | "removeWorktreeChat"
  | "resolve"
  | "runAgentChat"
  | "runGroupChat"
  | "runRepoChat"
  | "workspaceRoot"
  | "hasOwnChat";

export function createSessions(ctx: Ctx<SessionsCalls>): SessionsApi {
  const { options, store, files, emit, sessions, fn } = ctx;

  // Both providers get the same workspace lines today.
  function sharedBlock(repoPath: string): string[] {
    if (options.index === undefined) return [];
    try {
      const root = fn.workspaceRoot();
      return root === repoPath ? [] : sharedLines(options.index(root));
    } catch {
      return [];
    }
  }

  /** Drops the live session of a chat. The caller has already decided the chat may stop. */
  async function disposeSession(name: string): Promise<void> {
    const session = sessions.get(name);
    sessions.delete(name);
    if (session === undefined) return;
    fn.releaseCaller(name);
    await session.dispose();
  }

  async function sessionFor(name: string): Promise<RepoSession> {
    const repo = fn.resolve(name);
    const chatId = fn.hasOwnChat(name) ? name : undefined;
    // A chat with history keeps its provider. A new chat takes the active one.
    const provider = store.readChat(repo.path, chatId).provider ?? store.view().provider;
    const current = sessions.get(repo.name);
    if (
      current &&
      current.path() === repo.path &&
      (current.provider() === provider || current.isBusy())
    )
      return current;
    if (current) {
      sessions.delete(repo.name);
      fn.releaseCaller(repo.name);
      await current.dispose();
    }
    const builder = isBuilderId(name);
    const agent = isAgentChatId(name)
      ? fn.agentBinding(name, repo.path)
      : builder
        ? fn.builderBinding(name, fn.builderRecord(name))
        : undefined;
    // Every chat can ask a custom agent. Only a custom agent chat can run a repo chat. A builder only proposes.
    const delegates: Delegates = builder
      ? { propose: (draft) => fn.publishDraft(name, draft) }
      : {
          runAgent: (agentName, prompt) =>
            fn.runAgentChat(name, agentName, prompt),
          ...(isAgentChatId(name)
            ? {
                runRepo: (repoName, prompt, branch) =>
                  fn.runRepoChat(repoName, prompt, name, branch),
                runGroup: (repos, branch, prompt) =>
                  fn.runGroupChat(name, repos, branch, prompt),
                removeWorktree: (id) => fn.removeWorktreeChat(id),
                removeGroup: (group) => fn.removeGroupChat(group),
                clearRepo: (repoName) => fn.clearRepoChat(repoName),
              }
            : {}),
        };
    const bridge: { ask: AskUser | null } = { ask: null };
    const agents = options.createAgents(
      (request) => {
        const ask = bridge.ask;
        if (ask === null)
          return Promise.reject(
            new QuestionRejected("cancelled", QUESTION_CANCELLED),
          );
        return ask(request);
      },
      delegates,
      provider,
    );
    const group = repo.group;
    const session = createRepoSession({
      repoName: repo.name,
      repoPath: repo.path,
      provider,
      ...(group === undefined
        ? {}
        : { dirs: group.members.map((member) => member.dir) }),
      store,
      agents,
      files: agent === undefined ? files : NO_DIRTY,
      emit,
      ...(agent === undefined
        ? {
            shared: () => [
              ...(group === undefined ? [] : groupLines(group)),
              ...sharedBlock(repo.path),
            ],
          }
        : { agent }),
    });
    bridge.ask = (request) => session.ask(request);
    sessions.set(repo.name, session);
    return session;
  }

  function existing(name: string): RepoSession | null {
    const repo = fn.resolve(name);
    const current = sessions.get(repo.name);
    if (current === undefined || current.path() !== repo.path) return null;
    return current;
  }

  async function disposeAll(): Promise<void> {
    const closing = [...sessions.entries()];
    sessions.clear();
    await Promise.all(
      closing.map(async ([name, session]) => {
        fn.releaseCaller(name);
        await session.dispose();
      }),
    );
    fn.dropBuilderFiles();
  }

  return { sharedBlock, disposeSession, sessionFor, existing, disposeAll };
}
