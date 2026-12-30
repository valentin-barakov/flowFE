// The six manager-side tool calls a chat can make: run_repo, ask_agent, run_group, and their matching removes.
import {
  BranchNameSchema,
  BUSY_CAP_MESSAGE,
  busyRepoMessage,
  MAX_BUSY_REPOS,
} from "../../../shared/ipc.js";
import { SessionError } from "../session/session-error.js";
import { delegatedText, settledReply } from "./text.js";
import { MAX_CALL_DEPTH } from "./types.js";
import type { RepoSession } from "../session/session-types.js";
import type { AgentChatsApi } from "./agent-chats.js";
import type { ChatOpsApi } from "./chat-ops.js";
import type { ManagerState } from "./context.js";
import type { GroupOpsApi } from "./group-ops.js";
import type { LiveSessionsApi } from "./live-sessions.js";
import type { LocksApi } from "./locks.js";
import type { RepoListApi } from "./repo-list.js";
import type { ResolveApi } from "./resolve.js";
import type { WorktreeOpsApi } from "./worktree-ops.js";

export type DelegationApi = {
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

export function createDelegation(
  state: ManagerState,
  deps: {
    resolve: ResolveApi;
    repoList: RepoListApi;
    locks: LocksApi;
    agentChats: AgentChatsApi;
    chatOps: ChatOpsApi;
    worktreeOps: WorktreeOpsApi;
    groups: GroupOpsApi;
    live: LiveSessionsApi;
  },
): DelegationApi {
  const { options, worktrees, agentRepos, sessions, calledBy } = state;
  const { resolve, repoList, locks, agentChats, chatOps, worktreeOps, groups, live } = deps;

  function watchWaitingAnswer(session: RepoSession, callerName: string, label: string): ReturnType<typeof setInterval> {
    return setInterval(() => {
      if (session.state().state !== "awaitingAnswer") return;
      const tool = sessions.get(callerName)?.lastTool() ?? null;
      if (tool === null) return;
      options.emit({
        type: "chat.tool",
        repo: callerName,
        runId: tool.runId,
        toolCallId: tool.toolCallId,
        name: tool.name,
        status: "running",
        summary: `waiting for your answer in ${label}`,
      });
    }, 500);
  }

  /**
   * Sends into a chat and has the window list it again, once: as soon as the chat file holds the chat's agent, so
   * a new row comes with its pin while that agent is still opening. A send that is refused earlier does it too.
   */
  async function sendAndAnnounce(name: string, text: string) {
    let announced = false;
    const announce = (): void => {
      if (announced) return;
      announced = true;
      options.emit({ type: "chat.opened", repo: name });
    };
    try {
      return await chatOps.send(name, text, undefined, undefined, announce);
    } finally {
      announce();
    }
  }

  async function runRepoChat(
    repo: string,
    prompt: string,
    callerName?: string,
    branch?: string,
  ): Promise<string> {
    const text = delegatedText(prompt, "repo");
    // listRepos names only. A worktree id or an agc_ id is not in that list, so this throws not_found
    // before send, which would otherwise accept a worktree.
    const record = resolve.workspaceRepo(repo);
    if (branch !== undefined) {
      const parsed = BranchNameSchema.safeParse(branch);
      if (!parsed.success)
        throw new SessionError("invalid_input", "Bad branch", false);
      if (locks.busyCount() >= MAX_BUSY_REPOS)
        throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
      const made = await worktreeOps.addWorktree(repo, parsed.data, true, {
        base: "default",
        reuse: true,
        fromAgent: true,
      });
      if (callerName !== undefined) {
        if (calledBy.has(made.name))
          throw new SessionError("conflict", busyRepoMessage(made.name), false);
        calledBy.set(made.name, callerName);
      }
      try {
        const started = await sendAndAnnounce(made.name, text);
        const session = sessions.get(made.name);
        if (session === undefined)
          throw new SessionError("not_ready", "That chat is gone", false);
        const settled = session.whenSettled(started.runId);
        const watch = callerName === undefined ? undefined : watchWaitingAnswer(session, callerName, repoList.labelOf(made.name));
        let reply: string;
        try {
          reply = settledReply(await settled, "repo");
        } finally {
          if (watch !== undefined) clearInterval(watch);
        }
        return `Worktree chat ${made.name} (${made.label}).\n\n${reply}`;
      } catch (error) {
        const failure = resolve.asSession(error);
        throw new SessionError(
          failure.code,
          `Worktree chat ${made.name} was made and stays open: ${failure.message}`,
          false,
        );
      } finally {
        if (callerName !== undefined && calledBy.get(made.name) === callerName)
          calledBy.delete(made.name);
      }
    }
    // Remember who is waiting on this repo chat, so ask_agent can see the whole chain.
    // A second caller must not replace the first: its send would then fail and its finally would
    // drop the first caller's link while that call is still waiting.
    if (callerName !== undefined) {
      if (calledBy.has(record.name))
        throw new SessionError("conflict", busyRepoMessage(record.name), false);
      calledBy.set(record.name, callerName);
    }
    try {
      // This chat has a row already. Announcing it gives the window the pin.
      const started = await sendAndAnnounce(record.name, text);
      if (callerName !== undefined) {
        try {
          agentRepos.add(resolve.workspaceRoot(), record.name);
        } catch {
          // The send was accepted. The reply still goes back. A later clear_repo_chat refuses until the mark is saved.
        }
      }
      const session = sessions.get(record.name);
      if (session === undefined)
        throw new SessionError("not_ready", "That chat is gone", false);
      const settled = session.whenSettled(started.runId);
      const watch = callerName === undefined ? undefined : watchWaitingAnswer(session, callerName, repoList.labelOf(record.name));
      try {
        return settledReply(await settled, "repo");
      } finally {
        if (watch !== undefined) clearInterval(watch);
      }
    } finally {
      if (callerName !== undefined && calledBy.get(record.name) === callerName)
        calledBy.delete(record.name);
    }
  }

  async function runAgentChat(
    callerName: string,
    agentName: string,
    prompt: string,
  ): Promise<string> {
    const text = delegatedText(prompt, "agent");
    const agents = resolve.requireAgents();
    const root = resolve.workspaceRoot();
    const all = agents.list();
    const wanted = agentName.trim().toLowerCase();
    const target = all.find((agent) => agent.name.toLowerCase() === wanted);
    if (target === undefined) {
      const names = all.map((agent) => agent.name).join(", ");
      throw new SessionError(
        "not_found",
        `No agent is named "${agentName.trim()}". Agents: ${names === "" ? "none" : names}.`,
        false,
      );
    }
    // Walk up the chats that are waiting on each other. The caller is the first one.
    const chain = agentChats.callChain(agents, callerName);
    if (chain.agentIds.includes(target.id)) {
      throw new SessionError(
        "conflict",
        `${target.name} is already waiting on this call chain.`,
        false,
      );
    }
    if (chain.depth >= MAX_CALL_DEPTH) {
      throw new SessionError("conflict", "Agents are nested too deep.", false);
    }
    // A new chat of that agent every time: the same as pressing Start. It is never an existing chat.
    const record = agents.addChat(target.id, root);
    calledBy.set(record.id, callerName);
    try {
      let started: Awaited<ReturnType<ChatOpsApi["send"]>>;
      try {
        started = await chatOps.send(
          record.id,
          agentChats.askFrom(agents, callerName, text),
        );
      } catch (error) {
        // Refused or failed before the run was accepted (the cap, a missing key, a failed send).
        // send may already have written the user message and left an idle session. Drop both.
        const liveSession = sessions.get(record.id);
        if (liveSession !== undefined) {
          sessions.delete(record.id);
          live.releaseCaller(record.id);
          await liveSession.dispose().catch(() => undefined);
        }
        agentChats.discardAgentChat(agents, record);
        // The record was visible to repos() from addChat until now. Reload so that row does not stay.
        options.emit({ type: "chat.opened", repo: record.id });
        throw error;
      }
      // The run has begun and the row is in flow:repos.list. Tell the window to reload the list.
      options.emit({ type: "chat.opened", repo: record.id });
      const session = sessions.get(record.id);
      if (session === undefined)
        throw new SessionError("not_ready", "That chat is gone", false);
      return settledReply(await session.whenSettled(started.runId), "agent");
    } finally {
      if (calledBy.get(record.id) === callerName) calledBy.delete(record.id);
      // The chat is NOT closed here. Its row stays in the left menu until the user closes it.
    }
  }

  async function runGroupChat(
    callerName: string,
    repos: string[],
    branch: string | null,
    prompt: string,
  ): Promise<string> {
    const text = delegatedText(prompt, "group");
    // send checks the cap too, but only after the copies exist. Refuse first, so a refusal leaves nothing on disk.
    if (locks.busyCount() >= MAX_BUSY_REPOS)
      throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
    if (branch === null) {
      try {
        locks.refuseIfMembersLocked(
          repos,
          repos.map((name) => resolve.workspaceRepo(name).path),
        );
      } catch (error) {
        const failure = resolve.asSession(error);
        throw new SessionError(
          failure.code,
          `${failure.message} Wait, or pass branch to run in a new worktree group.`,
          false,
        );
      }
    }
    // Without branch: in-place on the current checkouts. With branch: the worktree group path.
    const made =
      branch === null
        ? await groups.addInPlaceGroup(repos, true)
        : await groups.addWorktreeGroup(repos, branch, true);
    // So the ask_agent chain and loop checks see the group chat while this call waits.
    calledBy.set(made.name, callerName);
    try {
      // If this is refused (the cap filled in between), the group stays as a normal row. Nothing is deleted.
      const started = await sendAndAnnounce(made.name, text);
      const session = sessions.get(made.name);
      if (session === undefined)
        throw new SessionError("not_ready", "That chat is gone", false);
      const settled = session.whenSettled(started.runId);
      const watch = watchWaitingAnswer(session, callerName, repoList.labelOf(made.name));
      let reply: string;
      try {
        reply = settledReply(await settled, "repo");
      } finally {
        clearInterval(watch);
      }
      // The id lets the agent call remove_group later.
      const first =
        branch === null
          ? `Multi-repo chat ${made.name} (${made.label}), working in the current checkouts.`
          : `Group chat ${made.name} (${made.label}).`;
      return `${first}\n\n${reply}`;
    } catch (error) {
      // The group exists. Say so first, because the tool clips the message at 400 characters.
      const failure = resolve.asSession(error);
      throw new SessionError(
        failure.code,
        `Group chat ${made.name} was made and stays open: ${failure.message}`,
        false,
      );
    } finally {
      if (calledBy.get(made.name) === callerName) calledBy.delete(made.name);
      // The group is NOT removed here. Its row stays in the left menu.
    }
  }

  async function removeGroupChat(group: string): Promise<string> {
    const id = group.trim();
    const record = worktrees.get(id);
    if (record === null) {
      throw new SessionError("not_found", "That group is already gone.", false);
    }
    // A group the user started has no fromAgent field. A group run_group made keeps it across a restart.
    if (record.fromAgent !== true) {
      throw new SessionError(
        "not_found",
        "run_group did not make that group, so it is not removed.",
        false,
      );
    }
    // The same remove as the Remove button: refuses while busy, refuses when any copy is dirty, keeps the branches.
    await worktreeOps.removeWorktree(id);
    options.emit({ type: "chat.removed", repo: id });
    if (record.inPlace === true)
      return `Multi-repo chat ${id} removed. The repos are unchanged.`;
    return `Group chat ${id} removed. The branch "${record.branch}" and its commits stay in each repo.`;
  }

  async function removeWorktreeChat(worktree: string): Promise<string> {
    const id = worktree.trim();
    const record = worktrees.get(id);
    if (record === null)
      throw new SessionError(
        "not_found",
        "That worktree is already gone.",
        false,
      );
    if (record.members !== undefined) {
      throw new SessionError(
        "invalid_input",
        "That id is a group. Use remove_group.",
        false,
      );
    }
    if (record.fromAgent !== true) {
      throw new SessionError(
        "not_found",
        "run_repo did not make that worktree, so it is not removed.",
        false,
      );
    }
    await worktreeOps.removeWorktree(id);
    options.emit({ type: "chat.removed", repo: id });
    return `Worktree chat ${id} removed. The branch "${record.branch}" and its commits stay.`;
  }

  async function clearRepoChat(repo: string): Promise<string> {
    // listRepos names only. A worktree id or an agc_ id is not in that list, so it fails with not_found.
    const record = resolve.workspaceRepo(repo.trim());
    const root = resolve.workspaceRoot();
    if (!agentRepos.has(root, record.name)) {
      throw new SessionError(
        "not_found",
        `You have not sent work to ${record.name} with run_repo, so its chat is not cleared.`,
        false,
      );
    }
    // The same erase as Remove on a repo row. A running chat refuses with conflict.
    // reset also drops the agent-repos.json mark, so a later window Remove does the same.
    await chatOps.reset(record.name);
    options.emit({ type: "chat.removed", repo: record.name });
    return `The ${record.name} chat was cleared. Its files and branches are unchanged.`;
  }

  return {
    runRepoChat,
    runAgentChat,
    runGroupChat,
    removeGroupChat,
    removeWorktreeChat,
    clearRepoChat,
  };
}
