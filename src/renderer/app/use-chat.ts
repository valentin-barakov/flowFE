// Sending, stopping, resetting, and answering. Each call holds that repo's events until main replies.
import type { Dispatch } from "react";
import { composePrompt, ticketBranch } from "../../shared/implement.js";
import type { InstructionKind, InstructionTarget, InstructionTool } from "../../shared/instruction-draft.js";
import {
  BUSY_CAP_MESSAGE,
  GROUP_MAX_REPOS,
  MAX_BUSY_REPOS,
  busyRepoMessage,
  inUseMessage,
  isWorktreeId,
  type Answers,
  type Failure,
} from "../../shared/ipc.js";
import { parseMention } from "../../shared/mention.js";
import { type ProviderId } from "../../shared/providers.js";
import { chatAgent, homeAgent, pinRefusal, sendPicks } from "../chat/chat-agent.js";
import type { ImplementInput } from "../implement/types.js";
import { busyRepoNames, emptySlice, isBusyState, lockedRepoNames, shouldLeaveAfterReset, workspaceRepos, type Action, type AppState } from "../state.js";
import { bannerFrom } from "./banner.js";
import type { SessionApi } from "./use-session.js";

export function useChat(options: {
  dispatch: Dispatch<Action>;
  state: AppState;
  stateRef: { current: AppState };
  setPending: (pending: boolean) => void;
  session: SessionApi;
}) {
  const { dispatch, state, stateRef, setPending, session } = options;

  /** Resolves to the failure, or null when the run started. `restoreDraft: false` keeps the failed text out of the chat box. */
  async function sendRepo(
    repo: string,
    text: string,
    sendOptions: { restoreDraft?: boolean; provider?: ProviderId } = {},
  ): Promise<Failure | null> {
    if (!isWorktreeId(repo)) {
      const locked = lockedRepoNames(stateRef.current);
      if (locked.includes(repo)) {
        const holder = stateRef.current.repos.find((row) => row.inPlace === true && row.members?.includes(repo) && isBusyState(row.state));
        return { code: "conflict", message: inUseMessage(repo, holder?.label ?? "another chat"), retryable: false };
      }
    }
    const box = session.bucket(repo);
    box.hold = true;
    dispatch({ type: "sending", repo, text });
    setPending(true);
    const row = stateRef.current.repos.find((item) => item.name === repo);
    const setup = stateRef.current.settings ?? { provider: "cursor" as const };
    const picks = sendPicks(row, stateRef.current.chats[repo] ?? emptySlice(), sendOptions.provider, setup);
    const result = await window.flow.invoke("flow:chat.send", { repo, text, ...picks });
    if (!result.ok) {
      const [history, chat] = await Promise.all([
        window.flow.invoke("flow:chat.history", { repo }),
        window.flow.invoke("flow:chat.state", { repo }),
      ]);
      const queued = session.drainHold(box);
      setPending(false);
      const messages = history.ok ? history.value.messages : [];
      dispatch({
        type: "send-failed",
        repo,
        messages,
        chatState: chat.ok ? chat.value.state : "ready",
        banner: bannerFrom(result.error),
      });
      // Main may have pinned the chat before the send failed, or the chat may be gone. The list says which.
      void session.refreshRepos();
      if (sendOptions.restoreDraft !== false && !messages.some((message) => message.role === "user" && message.text === text)) {
        dispatch({ type: "draft", repo, draft: text });
      }
      session.replayHold(queued);
      return result.error;
    }
    const queued = session.drainHold(box);
    setPending(false);
    dispatch({
      type: "run-started",
      repo,
      runId: result.value.runId,
      userMessageId: result.value.userMessageId,
      agentMessageId: result.value.agentMessageId,
      text,
      restored: result.value.restored,
      provider: result.value.provider,
      ...(picks.model === undefined ? {} : { model: picks.model }),
    });
    session.replayHold(queued);
    return null;
  }

  /** The first message of a chat that New chat opened. It goes to the agent the select showed, and New chat goes back to the Setup agent. */
  async function sendFromHome(repo: string, text: string, picked: ProviderId | null): Promise<Failure | null> {
    dispatch({ type: "home-provider", provider: null });
    const provider = homeAgent(picked, stateRef.current.settings);
    // If the send fails, the header of a chat with no agent yet shows the same one.
    const row = stateRef.current.repos.find((item) => item.name === repo);
    const choice = stateRef.current.chats[repo]?.providerChoice ?? null;
    const setup = stateRef.current.settings ?? { provider };
    if (row?.provider === undefined && chatAgent(row, choice, setup).provider !== provider) {
      dispatch({ type: "chat-provider", repo, provider });
    }
    return sendRepo(repo, text, { provider });
  }

  /** The Review button on a pull request card. Resolves to an error text, or null when the run started. */
  async function startReview(repo: string, text: string): Promise<string | null> {
    const running = busyRepoNames(stateRef.current);
    if (running.includes(repo)) return busyRepoMessage(repo);
    const locked = lockedRepoNames(stateRef.current);
    if (locked.includes(repo)) {
      const holder = stateRef.current.repos.find((row) => row.inPlace === true && row.members?.includes(repo));
      return inUseMessage(repo, holder?.label ?? "another chat");
    }
    if (running.length >= MAX_BUSY_REPOS) return BUSY_CAP_MESSAGE;
    if (stateRef.current.chats[repo]?.loaded !== true) {
      const loaded = await session.loadRepo(repo);
      if (loaded !== null && isBusyState(loaded)) return busyRepoMessage(repo);
    }
    const failure = await sendRepo(repo, text, { restoreDraft: false });
    return failure === null ? null : failure.message;
  }

  async function sendHome(): Promise<void> {
    setPending(true);
    let handedOff = false;
    try {
      const text = stateRef.current.homeDraft;
      const provider = stateRef.current.homeProvider;
      const names = workspaceRepos(stateRef.current.repos).map((row) => row.name);
      const parsed = parseMention(text, names);
      if (!parsed.ok) {
        dispatch({ type: "home-notice", notice: "Pick a repo with @." });
        return;
      }
      if (parsed.text === "") {
        dispatch({ type: "home-notice", notice: "Write a message after the repo names." });
        return;
      }
      const running = busyRepoNames(stateRef.current);
      const locked = lockedRepoNames(stateRef.current);
      const useWorktree = stateRef.current.homeUseWorktree;
      const presetBranch = stateRef.current.homeWorktreeBranch;
      if (parsed.repos.length > 1) {
        if (parsed.repos.length > GROUP_MAX_REPOS) {
          dispatch({ type: "home-notice", notice: `Pick at most ${GROUP_MAX_REPOS} repos.` });
          return;
        }
        if (running.length >= MAX_BUSY_REPOS) {
          dispatch({ type: "home-notice", notice: BUSY_CAP_MESSAGE });
          return;
        }
        const busyRepo = parsed.repos.find((name) => running.includes(name) || locked.includes(name)) ?? null;
        if (useWorktree || busyRepo !== null) {
          dispatch({
            type: "open-group-prompt",
            prompt: { repos: parsed.repos, text: parsed.text, busyRepo },
          });
          return;
        }
        const made = await startInPlace(parsed.repos, parsed.text);
        if (made !== null) {
          dispatch({ type: "home-notice", notice: made });
          return;
        }
        handedOff = true;
        return;
      }
      const repo = parsed.repos[0];
      if (repo === undefined) {
        dispatch({ type: "home-notice", notice: "Pick a repo with @." });
        return;
      }
      if (running.length >= MAX_BUSY_REPOS) {
        dispatch({ type: "home-notice", notice: BUSY_CAP_MESSAGE });
        return;
      }
      const repoBusy = running.includes(repo) || locked.includes(repo);
      if (presetBranch !== null) {
        const failed = await startHomeWorktree(repo, presetBranch, parsed.text, true);
        if (failed !== null) {
          dispatch({ type: "home-notice", notice: failed });
          return;
        }
        handedOff = true;
        return;
      }
      if (useWorktree || repoBusy) {
        dispatch({
          type: "open-worktree-prompt",
          prompt: { repo, text: parsed.text, busy: repoBusy },
        });
        return;
      }
      const refusal = pinRefusal(stateRef.current.repos.find((row) => row.name === repo), provider);
      if (refusal !== null) {
        dispatch({ type: "home-notice", notice: refusal });
        return;
      }
      const slice = stateRef.current.chats[repo];
      if (slice?.loaded !== true) {
        const loaded = await session.loadRepo(repo);
        if (loaded !== null && isBusyState(loaded)) {
          dispatch({ type: "home-notice", notice: busyRepoMessage(repo) });
          return;
        }
      }
      dispatch({ type: "home-draft", draft: "" });
      dispatch({ type: "open-repo", repo });
      handedOff = true;
      await sendFromHome(repo, parsed.text, provider);
    } finally {
      if (!handedOff) setPending(false);
    }
  }

  function currentRepo(): string | null {
    return stateRef.current.view.kind === "repo" ? stateRef.current.view.repo : null;
  }

  async function answerIn(repo: string, questionId: string, answers: Answers): Promise<string | null> {
    const result = await window.flow.invoke("flow:question.answer", { repo, questionId, answers });
    if (!result.ok) return result.error.message;
    dispatch({ type: "question-settled", repo, questionId, answers, skipped: false });
    return null;
  }

  async function skipIn(repo: string, questionId: string): Promise<string | null> {
    const result = await window.flow.invoke("flow:question.skip", { repo, questionId });
    if (!result.ok) return result.error.message;
    dispatch({ type: "question-settled", repo, questionId, answers: null, skipped: true });
    return null;
  }

  async function answer(questionId: string, answers: Answers): Promise<string | null> {
    const repo = currentRepo();
    return repo === null ? null : answerIn(repo, questionId, answers);
  }

  async function skip(questionId: string): Promise<string | null> {
    const repo = currentRepo();
    return repo === null ? null : skipIn(repo, questionId);
  }

  async function resetChat(repo: string): Promise<void> {
    session.prepareReset(repo);
    setPending(true);
    const result = await window.flow.invoke("flow:chat.reset", { repo });
    setPending(false);
    if (!result.ok) {
      dispatch({ type: "banner", repo, banner: bannerFrom(result.error) });
      return;
    }
    const leave = shouldLeaveAfterReset(stateRef.current, repo);
    dispatch({ type: "reset-chat", repo });
    if (leave) dispatch({ type: "open-home" });
  }

  async function loadWorktreeBranches(
    repo: string,
  ): Promise<{ head: string | null; branches: { name: string; checkedOut: boolean }[] } | string> {
    const result = await window.flow.invoke("flow:worktree.branches", { repo });
    if (!result.ok) return result.error.message;
    return result.value;
  }

  async function addWorktree(repo: string, branch: string, create: boolean): Promise<string | null> {
    const result = await window.flow.invoke("flow:worktree.add", { repo, branch, create });
    if (!result.ok) return result.error.message;
    await session.refreshRepos();
    await session.openChat(result.value.name);
    return null;
  }

  /** The group dialog's Create. Resolves to an error text, or null when the group exists (a failed send then shows in its chat). */
  async function startGroup(repos: string[], branch: string, text: string): Promise<string | null> {
    const provider = stateRef.current.homeProvider;
    const result = await window.flow.invoke("flow:worktree.addGroup", { repos, branch });
    if (!result.ok) return result.error.message;
    try {
      await session.refreshRepos();
      await session.openChat(result.value.name);
    } catch (error) {
      const detail =
        error instanceof Error && error.message.trim() !== "" ? error.message : "The group chat could not be opened.";
      const message = `Group created, but it could not be opened: ${detail}`;
      dispatch({ type: "close-group-prompt" });
      dispatch({ type: "home-notice", notice: message });
      return message;
    }
    dispatch({ type: "close-group-prompt" });
    dispatch({ type: "home-draft", draft: "" });
    dispatch({ type: "home-use-worktree", on: false });
    dispatch({ type: "home-worktree-branch", branch: null });
    await sendFromHome(result.value.name, text, provider);
    return null;
  }

  /** New chat in-place start. Resolves to an error text, or null when the chat opened (a failed send then shows in its chat). */
  async function startInPlace(repos: string[], text: string): Promise<string | null> {
    const provider = stateRef.current.homeProvider;
    const made = await window.flow.invoke("flow:worktree.addInPlace", { repos });
    if (!made.ok) return made.error.message;
    dispatch({ type: "home-draft", draft: "" });
    dispatch({ type: "home-use-worktree", on: false });
    dispatch({ type: "home-worktree-branch", branch: null });
    await session.refreshRepos();
    await session.openChat(made.value.name);
    await sendFromHome(made.value.name, text, provider);
    return null;
  }

  async function startHomeWorktree(repo: string, branch: string, text: string, reuse: boolean): Promise<string | null> {
    const provider = stateRef.current.homeProvider;
    const result = await window.flow.invoke("flow:worktree.add", {
      repo,
      branch,
      create: true,
      base: "default",
      ...(reuse ? { reuse: true } : {}),
    });
    if (!result.ok) return result.error.message;
    // `reuse` can hand back a worktree chat that has an agent already.
    const refusal = pinRefusal(stateRef.current.repos.find((row) => row.name === result.value.name), provider);
    if (refusal !== null) return refusal;
    try {
      await session.refreshRepos();
      await session.openChat(result.value.name);
    } catch (error) {
      const detail = error instanceof Error && error.message.trim() !== "" ? error.message : "The worktree chat could not be opened.";
      const message = `Worktree created, but it could not be opened: ${detail}`;
      dispatch({ type: "close-worktree-prompt" });
      dispatch({ type: "home-notice", notice: message });
      return message;
    }
    dispatch({ type: "close-worktree-prompt" });
    dispatch({ type: "home-draft", draft: "" });
    dispatch({ type: "home-use-worktree", on: false });
    dispatch({ type: "home-worktree-branch", branch: null });
    await sendFromHome(result.value.name, text, provider);
    return null;
  }

  async function refreshAndLeaveIfRemoved(removed: readonly string[]): Promise<void> {
    const listed = await window.flow.invoke("flow:repos.list", {});
    if (listed.ok) dispatch({ type: "repos", repos: listed.value.repos });
    const viewing = currentRepo();
    if (viewing === null || !removed.includes(viewing)) return;
    const opened = listed.ok ? workspaceRepos(listed.value.repos) : [];
    if (opened.length === 1 && opened[0] !== undefined) await session.openChat(opened[0].name);
    else dispatch({ type: "open-home" });
  }

  async function leaveRow(
    repo: string,
    channel: "flow:worktree.remove" | "flow:customAgents.closeChat",
  ): Promise<void> {
    setPending(true);
    const result = await window.flow.invoke(channel, { repo });
    if (!result.ok) {
      setPending(false);
      dispatch({ type: "banner", repo, banner: bannerFrom(result.error) });
      return;
    }
    try {
      await refreshAndLeaveIfRemoved([repo]);
    } finally {
      setPending(false);
    }
  }

  async function scanCleanup(): Promise<{ id: string; label: string; hasHistory: boolean }[] | null> {
    const scanned = await window.flow.invoke("flow:worktree.cleanupScan", {});
    if (!scanned.ok) {
      const repo = currentRepo();
      if (repo !== null) dispatch({ type: "banner", repo, banner: bannerFrom(scanned.error) });
      else dispatch({ type: "home-notice", notice: scanned.error.message });
      return null;
    }
    return scanned.value.candidates;
  }

  /** Resolves to an error text, or null when the cleanup call finished. */
  async function cleanSelected(ids: string[]): Promise<string | null> {
    const result = await window.flow.invoke("flow:worktree.cleanup", { ids });
    if (!result.ok) return result.error.message;
    await refreshAndLeaveIfRemoved(result.value.removed);
    return null;
  }

  async function removeWorktree(repo: string): Promise<void> {
    await leaveRow(repo, "flow:worktree.remove");
  }

  async function startCustomAgent(id: string): Promise<string | null> {
    const started = await window.flow.invoke("flow:customAgents.start", { id });
    if (!started.ok) return started.error.message;
    await session.refreshRepos();
    dispatch({ type: "close-custom-agents" });
    await session.openChat(started.value.name);
    return null;
  }

  /** The Implement button. Resolves to an error text, or null when the prompt is in a box. */
  async function implementTicket(input: ImplementInput): Promise<string | null> {
    const [saved, fetched] = await Promise.all([window.flow.invoke("flow:implement.get", {}), input.load()]);
    if (!saved.ok) return saved.error.message;
    const { config, notices } = saved.value;
    const notes = [...notices];
    if (!fetched.ok) {
      notes.push(`Could not load the full ticket (${fetched.error.message}). The prompt has the title and link only.`);
    }
    const note = notes.length === 0 ? null : notes.join(" ");
    const { text } = composePrompt(config, fetched.ok ? fetched.value : input.summary);
    if (config.target.kind === "repo") {
      dispatch({ type: "implement-ticket", text });
      if (config.runIn === "worktree") {
        const ticket = fetched.ok ? fetched.value : input.summary;
        dispatch({ type: "home-use-worktree", on: true });
        dispatch({ type: "home-worktree-branch", branch: ticketBranch(ticket) });
      }
      if (note !== null) dispatch({ type: "home-notice", notice: note });
      return null;
    }
    const started = await window.flow.invoke("flow:customAgents.start", { id: config.target.id });
    if (!started.ok) return started.error.message;
    await session.refreshRepos();
    await session.openChat(started.value.name);
    dispatch({ type: "implement-draft", repo: started.value.name, draft: text, notice: note });
    return null;
  }

  async function reopenAgentChat(name: string): Promise<string | null> {
    const reopened = await window.flow.invoke("flow:customAgents.reopenChat", { repo: name });
    if (!reopened.ok) return reopened.error.message;
    await session.refreshRepos();
    dispatch({ type: "close-custom-agents" });
    await session.openChat(reopened.value.name);
    return null;
  }

  async function deleteAgentChat(name: string): Promise<string | null> {
    const deleted = await window.flow.invoke("flow:customAgents.deleteChat", { repo: name });
    return deleted.ok ? null : deleted.error.message;
  }

  async function closeAgentChat(repo: string): Promise<void> {
    await leaveRow(repo, "flow:customAgents.closeChat");
  }

  async function openInCursor(repo: string, target: "agent" | "editor"): Promise<void> {
    const result = await window.flow.invoke("flow:cursor.open", { repo, target });
    if (!result.ok) {
      dispatch({
        type: "banner",
        repo,
        banner: { title: "Cursor", body: result.error.message, retryable: false, setup: false },
      });
    }
  }

  async function stopRepo(repo: string): Promise<void> {
    setPending(true);
    const result = await window.flow.invoke("flow:chat.stop", { repo });
    setPending(false);
    if (!result.ok) dispatch({ type: "banner", repo, banner: bannerFrom(result.error) });
  }

  async function stop(): Promise<void> {
    const repo = currentRepo();
    if (repo !== null) await stopRepo(repo);
  }

  /** Opens an AI builder chat for one repo. Resolves to its id, or to an error text. */
  async function startBuilder(
    repo: string,
    kind: InstructionKind,
    tool: InstructionTool,
    edit?: InstructionTarget,
  ): Promise<{ name: string } | { error: string }> {
    const started = await window.flow.invoke("flow:builder.start", {
      repo,
      kind,
      tool,
      ...(edit === undefined ? {} : { edit }),
    });
    if (!started.ok) return { error: started.error.message };
    dispatch({ type: "open-builder", name: started.value.name });
    return { name: started.value.name };
  }

  /** Closes a builder chat. The slice goes first, so an event that arrives late finds nothing to update. */
  async function discardBuilder(name: string): Promise<void> {
    session.dropRepo(name);
    dispatch({ type: "drop-chat", repo: name });
    await window.flow.invoke("flow:builder.discard", { name });
  }

  /** Sets the model of one builder chat. Resolves to an error text, or null when it was set. */
  async function setBuilderModel(name: string, model: string): Promise<string | null> {
    const result = await window.flow.invoke("flow:builder.model", { name, model });
    return result.ok ? null : result.error.message;
  }

  function retryFor(repo: string): void {
    const slice = state.chats[repo] ?? emptySlice();
    if (slice.lastUserText !== null) void sendRepo(repo, slice.lastUserText);
  }

  async function refreshInstructions(): Promise<boolean> {
    const repo = currentRepo();
    if (repo === null) return false;
    const chat = await window.flow.invoke("flow:chat.state", { repo });
    if (!chat.ok) return false;
    dispatch({ type: "instructions-pending", repo, pending: chat.value.instructionsPending });
    return chat.value.instructionsPending;
  }

  return {
    sendRepo,
    startReview,
    sendHome,
    answer,
    skip,
    resetChat,
    loadWorktreeBranches,
    addWorktree,
    startGroup,
    startInPlace,
    startHomeWorktree,
    removeWorktree,
    scanCleanup,
    cleanSelected,
    startCustomAgent,
    implementTicket,
    reopenAgentChat,
    deleteAgentChat,
    closeAgentChat,
    openInCursor,
    stop,
    answerIn,
    skipIn,
    stopRepo,
    startBuilder,
    discardBuilder,
    setBuilderModel,
    retryFor,
    refreshInstructions,
  };
}

export type ChatApi = ReturnType<typeof useChat>;
