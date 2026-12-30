// A custom agent's chat: start, close, reopen, delete, the past-chats list, and the ask_agent call chain.
import {
  isAgentChatId,
  PAST_CHATS_MAX,
  type AgentChatSummary,
} from "../../../shared/custom-agents.js";
import { isWorktreeId, type Message } from "../../../shared/ipc.js";
import type { ProviderId } from "../../../shared/providers.js";
import { buildAgentPrompt } from "../prompts/agent-prompt.js";
import { ownLines, treesFor } from "../../instructions/instruction-index.js";
import { agentSkills, referredSkills } from "../../instructions/skill-merge.js";
import { SessionError } from "../session/session-error.js";
import type { AgentBinding } from "../session/session-types.js";
import {
  AgentStoreError,
  type AgentChatRecord,
  type CustomAgentStore,
} from "../../store/agent-store.js";
import type { ManagerState } from "./context.js";
import type { LiveSessionsApi } from "./live-sessions.js";
import type { ResolveApi } from "./resolve.js";

export type AgentChatsApi = {
  agentBinding(name: string, root: string, provider: ProviderId): AgentBinding;
  agentProvider(name: string): ProviderId | null;
  callChain(
    agents: CustomAgentStore,
    from: string,
  ): { agentIds: string[]; depth: number };
  askFrom(agents: CustomAgentStore, callerName: string, text: string): string;
  agentRecord(name: string): AgentChatRecord;
  agentExists(agents: CustomAgentStore, agentId: string): boolean;
  disposeIdleSession(name: string): Promise<void>;
  discardAgentChat(agents: CustomAgentStore, record: AgentChatRecord): void;
  summarizeAgentChat(
    agents: CustomAgentStore,
    record: AgentChatRecord,
  ): AgentChatSummary;
  startAgent(agentId: string): { name: string; label: string };
  closeAgentChat(name: string): Promise<void>;
  reopenAgentChat(name: string): { name: string; label: string };
  deleteAgentChat(name: string): Promise<void>;
  agentChats(agentId: string): AgentChatSummary[];
  deleteAgent(agentId: string): void;
};

export function createAgentChats(
  state: ManagerState,
  deps: { resolve: ResolveApi; live: LiveSessionsApi },
): AgentChatsApi {
  const { store, sessions, calledBy } = state;
  const { resolve, live } = deps;

  function agentBinding(name: string, root: string, provider: ProviderId): AgentBinding {
    const agents = resolve.requireAgents();
    return {
      chatId: name,
      prompt(text, seed) {
        const record = agents.getChat(name);
        if (record === null)
          throw new SessionError("not_found", "That chat is gone", false);
        let agent: ReturnType<CustomAgentStore["read"]>;
        let memoryFile: string;
        try {
          agent = agents.read(record.agentId);
          memoryFile = agents.ensureMemory(agent.id);
        } catch (error) {
          // not_found: the agent was deleted. io_error: the memory file could not be created.
          if (error instanceof AgentStoreError)
            throw new SessionError(error.code, error.message, false);
          throw error;
        }
        const skills = agents.resolveSkills(agent, root, treesFor(provider));
        // Claude Code reads no .cursor rules. Its skills stay the ones the user picked for the agent.
        const index = provider === "claude" ? state.options.index?.(root, treesFor(provider)) : undefined;
        return buildAgentPrompt({
          agentName: agent.name,
          prompt: agent.prompt,
          skills,
          ...(index === undefined ? {} : { folderRules: ownLines({ ...index, skills: [] }, root) }),
          referred: referredSkills(agentSkills(skills), text),
          memoryFile,
          workspaceRoot: root,
          reviewsDir: state.options.reviewsDir?.() ?? null,
          text,
          seed,
        });
      },
      model() {
        const record = agents.getChat(name);
        if (record === null)
          throw new SessionError("not_found", "That chat is gone", false);
        try {
          return agents.read(record.agentId).model ?? null;
        } catch (error) {
          if (error instanceof AgentStoreError)
            throw new SessionError(error.code, error.message, false);
          throw error;
        }
      },
    };
  }

  /** The provider saved on the chat's custom agent, or null when the agent follows Setup. A deleted agent also gives null: the send then fails with "not found" from `agentBinding`. */
  function agentProvider(name: string): ProviderId | null {
    const agents = resolve.requireAgents();
    const record = agents.getChat(name);
    if (record === null) return null;
    try {
      return agents.read(record.agentId).provider ?? null;
    } catch (error) {
      if (error instanceof AgentStoreError) return null;
      throw error;
    }
  }

  /** The caller, then whoever is waiting on the caller, and so on. agentIds holds the agent of every agent chat in it. */
  function callChain(
    agents: CustomAgentStore,
    from: string,
  ): { agentIds: string[]; depth: number } {
    const agentIds: string[] = [];
    let depth = 0;
    const seen = new Set<string>();
    for (
      let name: string | undefined = from;
      name !== undefined && !seen.has(name);
      name = calledBy.get(name)
    ) {
      seen.add(name);
      depth += 1;
      const record = isAgentChatId(name) ? agents.getChat(name) : null;
      if (record !== null) agentIds.push(record.agentId);
    }
    return { agentIds, depth };
  }

  /** The message the called agent receives: who asks, then the text. */
  function askFrom(
    agents: CustomAgentStore,
    callerName: string,
    text: string,
  ): string {
    const record = isAgentChatId(callerName)
      ? agents.getChat(callerName)
      : null;
    const who =
      record !== null
        ? `the "${agents.chatLabel(record)}" agent`
        : isWorktreeId(callerName)
          ? "a worktree agent"
          : `the ${callerName} repo agent`;
    return `Message from ${who}. Your reply goes back to them as the result of their ask_agent call.\n\n${text}`;
  }

  /** The record of an agent chat that belongs to the current workspace folder. */
  function agentRecord(name: string): AgentChatRecord {
    if (!isAgentChatId(name))
      throw new SessionError(
        "invalid_input",
        "That is not an agent chat",
        false,
      );
    const record = resolve.requireAgents().getChat(name);
    if (record === null || record.folder !== resolve.workspaceRoot()) {
      throw new SessionError("not_found", "That chat is gone", false);
    }
    return record;
  }

  function agentExists(agents: CustomAgentStore, agentId: string): boolean {
    try {
      agents.read(agentId);
      return true;
    } catch (error) {
      if (error instanceof AgentStoreError && error.code === "not_found")
        return false;
      throw error;
    }
  }

  /** Frees the live session of a chat. Refuses while the chat is running. */
  async function disposeIdleSession(name: string): Promise<void> {
    const liveSession = sessions.get(name);
    if (liveSession === undefined) return;
    if (liveSession.isBusy())
      throw new SessionError(
        "conflict",
        "Wait for the current message to finish",
        false,
      );
    sessions.delete(name);
    live.releaseCaller(name);
    await liveSession.dispose();
  }

  /** Deletes the chat file and the record. The folder may be gone, which is fine. */
  function discardAgentChat(
    agents: CustomAgentStore,
    record: AgentChatRecord,
  ): void {
    try {
      store.deleteChat(record.folder, record.id);
    } catch {
      // The folder or the file is already gone. The record is the only thing left.
    }
    agents.removeChat(record.id);
  }

  function summarizeAgentChat(
    agents: CustomAgentStore,
    record: AgentChatRecord,
  ): AgentChatSummary {
    const talk = live
      .history(record.id)
      .messages.filter(
        (message): message is Extract<Message, { role: "user" | "agent" }> =>
          message.role === "user" || message.role === "agent",
      );
    const first = talk.find((message) => message.role === "user");
    return {
      name: record.id,
      label: agents.chatLabel(record),
      closed: record.archived,
      startedAt: record.startedAt,
      lastAt: talk[talk.length - 1]?.at ?? null,
      messageCount: talk.length,
      firstMessage:
        first === undefined
          ? ""
          : first.text.replace(/\s+/g, " ").trim().slice(0, 120),
    };
  }

  function startAgent(agentId: string): { name: string; label: string } {
    const agents = resolve.requireAgents();
    const root = resolve.workspaceRoot();
    const record = agents.addChat(agentId, root);
    return { name: record.id, label: agents.chatLabel(record) };
  }

  async function closeAgentChat(name: string): Promise<void> {
    const agents = resolve.requireAgents();
    const record = agentRecord(name);
    await disposeIdleSession(name);
    if (agentExists(agents, record.agentId)) {
      // The conversation stays: only the flag changes. The next Open resumes the same chat file.
      agents.setChatClosed(name, true);
    } else {
      // The agent is gone, so no Agents screen could list this chat again.
      discardAgentChat(agents, record);
    }
  }

  function reopenAgentChat(name: string): { name: string; label: string } {
    const agents = resolve.requireAgents();
    agentRecord(name);
    const record = agents.setChatClosed(name, false);
    return { name: record.id, label: agents.chatLabel(record) };
  }

  async function deleteAgentChat(name: string): Promise<void> {
    const agents = resolve.requireAgents();
    const record = agentRecord(name);
    if (!record.archived)
      throw new SessionError(
        "conflict",
        "Close the chat before you delete it",
        false,
      );
    await disposeIdleSession(name);
    discardAgentChat(agents, record);
  }

  function agentChats(agentId: string): AgentChatSummary[] {
    const agents = resolve.requireAgents();
    agents.read(agentId); // not_found when the agent was deleted
    const root = resolve.workspaceRoot();
    return agents
      .listChats(root, "all")
      .filter((record) => record.agentId === agentId)
      .map((record) => summarizeAgentChat(agents, record))
      .sort((a, b) =>
        (b.lastAt ?? b.startedAt).localeCompare(a.lastAt ?? a.startedAt),
      )
      .slice(0, PAST_CHATS_MAX);
  }

  function deleteAgent(agentId: string): void {
    const agents = resolve.requireAgents();
    const closed = agents.chatsOf(agentId).filter((record) => record.archived);
    agents.remove(agentId); // not_found when it is already gone, before anything else is deleted
    for (const record of closed) discardAgentChat(agents, record);
  }

  return {
    agentBinding,
    agentProvider,
    callChain,
    askFrom,
    agentRecord,
    agentExists,
    disposeIdleSession,
    discardAgentChat,
    summarizeAgentChat,
    startAgent,
    closeAgentChat,
    reopenAgentChat,
    deleteAgentChat,
    agentChats,
    deleteAgent,
  };
}
