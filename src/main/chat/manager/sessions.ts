// Builds (or reuses) the live session of one chat: which provider, which tools, and its delegate closures.
// The chat's tool calls back into delegation, so this module must not import delegation's type (that would
// close a cycle through chat-ops). It declares the shape it needs instead (D-34).
import { isAgentChatId } from "../../../shared/custom-agents.js";
import { isBuilderId } from "../../../shared/instruction-draft.js";
import {
  QUESTION_CANCELLED,
  QuestionRejected,
  type AskUser,
} from "../../../shared/questions.js";
import {
  groupLines,
  reviewsDirLines,
  skillRefLines,
} from "../prompts/prompt.js";
import { createRepoSession } from "../session/chat-session.js";
import type { RepoSession } from "../session/session-types.js";
import type { Delegates } from "../tools/types.js";
import { sharedLines } from "../../instructions/instruction-index.js";
import { NO_DIRTY } from "./types.js";
import type { AgentChatsApi } from "./agent-chats.js";
import type { BuildersApi } from "./builders.js";
import type { ManagerState } from "./context.js";
import type { LiveSessionsApi } from "./live-sessions.js";
import type { RepoListApi } from "./repo-list.js";
import type { ResolveApi } from "./resolve.js";
import type { SkillMenuApi } from "./skill-menu.js";

export type SessionsApi = {
  sharedBlock(repoPath: string): string[];
  sessionFor(name: string): Promise<RepoSession>;
};

/** The six delegation calls a chat's tools can reach. `createDelegation`'s return type satisfies this
 * structurally (checked by typecheck), so the two stay in sync without an import between them. */
export type ToolCallbacks = {
  runRepoChat(
    repo: string,
    prompt: string,
    callerName?: string,
    branch?: string,
  ): Promise<string>;
  runAgentChat(
    callerName: string,
    agentName: string,
    prompt: string,
  ): Promise<string>;
  runGroupChat(
    callerName: string,
    repos: string[],
    branch: string | null,
    prompt: string,
  ): Promise<string>;
  removeGroupChat(group: string): Promise<string>;
  removeWorktreeChat(worktree: string): Promise<string>;
  clearRepoChat(repo: string): Promise<string>;
};

export function createSessions(
  state: ManagerState,
  deps: {
    resolve: ResolveApi;
    repoList: RepoListApi;
    agentChats: AgentChatsApi;
    builders: BuildersApi;
    live: LiveSessionsApi;
    skills: SkillMenuApi;
  },
  callbacks: () => ToolCallbacks,
): SessionsApi {
  const { options, store, files, emit, sessions } = state;
  const { resolve, repoList, agentChats, builders, live, skills } = deps;

  // Both providers get the same workspace lines today.
  function sharedBlock(repoPath: string): string[] {
    if (options.index === undefined) return [];
    try {
      const root = resolve.workspaceRoot();
      return root === repoPath ? [] : sharedLines(options.index(root));
    } catch {
      return [];
    }
  }

  async function sessionFor(name: string): Promise<RepoSession> {
    const repo = resolve.resolve(name);
    const chatId = repoList.hasOwnChat(name) ? name : undefined;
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
      live.releaseCaller(repo.name);
      await current.dispose();
    }
    const builder = isBuilderId(name);
    const agent = isAgentChatId(name)
      ? agentChats.agentBinding(name, repo.path)
      : builder
        ? builders.builderBinding(name, resolve.builderRecord(name))
        : undefined;
    // Every chat can ask a custom agent. Only a custom agent chat can run a repo chat. A builder only proposes.
    const delegates: Delegates = builder
      ? { propose: (draft) => builders.publishDraft(name, draft) }
      : {
          runAgent: (agentName, prompt) =>
            callbacks().runAgentChat(name, agentName, prompt),
          ...(isAgentChatId(name)
            ? {
                runRepo: (repoName, prompt, branch) =>
                  callbacks().runRepoChat(repoName, prompt, name, branch),
                runGroup: (repos, branch, prompt) =>
                  callbacks().runGroupChat(name, repos, branch, prompt),
                removeWorktree: (id) => callbacks().removeWorktreeChat(id),
                removeGroup: (group) => callbacks().removeGroupChat(group),
                clearRepo: (repoName) => callbacks().clearRepoChat(repoName),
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
            shared: (text: string) => [
              ...(group === undefined ? [] : groupLines(group)),
              ...sharedBlock(repo.path),
              ...reviewsDirLines(options.reviewsDir?.() ?? null),
              ...skillRefLines(skills.referred(name, text)),
            ],
          }
        : { agent }),
    });
    bridge.ask = (request) => session.ask(request);
    sessions.set(repo.name, session);
    return session;
  }

  return { sharedBlock, sessionFor };
}
