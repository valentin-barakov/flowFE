import { randomBytes } from "node:crypto";
import { mkdirSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { QuestionRejected, QUESTION_CANCELLED, type Answers, type AskUser } from "../../shared/questions.js";
import { BUSY_CAP_MESSAGE, MAX_BUSY_REPOS, type AgentMode, type ChatStateName, type FlowEvent, type Message, type PendingQuestion, type RepoListItem, type Settings, type Theme } from "../../shared/ipc.js";
import { isWorktreeId } from "../../shared/ipc.js";
import { AgentCallError, type AgentService } from "./agent-service.js";
import { createRepoSession, SessionError, type RepoSession } from "./chat-session.js";
import { WorktreeError, createCheckout, deleteCheckout, listLocalBranches } from "../git/worktrees.js";
import type { RulesSkills } from "../instructions/rules-skills-service.js";
import type { RepoRecord, SettingsStore } from "../store/settings-store.js";
import type { WorktreeRecord, WorktreeStore } from "../store/worktree-store.js";

export type SessionManager = {
  view(): Settings;
  save(partial: { folder?: string; model?: string; mode?: AgentMode; theme?: Theme }): Promise<Settings>;
  setKey(key: string): Promise<void>;
  clearKey(): Promise<void>;
  listModels(): Promise<{ id: string; label: string }[]>;
  repos(): RepoListItem[];
  send(repo: string, text: string): Promise<{ runId: string; userMessageId: string; agentMessageId: string; restored: boolean }>;
  stop(repo: string): Promise<void>;
  reset(repo: string): Promise<void>;
  branches(repo: string): Promise<{ head: string | null; branches: { name: string; checkedOut: boolean }[] }>;
  addWorktree(repo: string, branch: string, create: boolean): Promise<{ name: string; label: string }>;
  removeWorktree(repo: string): Promise<void>;
  history(repo: string): { messages: Message[]; contextTokens: number | null };
  state(repo: string): { state: ChatStateName; runId?: string; instructionsPending: boolean; pendingQuestion?: PendingQuestion };
  answer(repo: string, questionId: string, answers: Answers): void;
  skip(repo: string, questionId: string): void;
  repoPath(repo: string): string;
  /** The workspace root (real path) and its repos, for a path lookup across repos. */
  workspace(): { root: string; repos: RepoRecord[] };
  shutdown(): Promise<void>;
  isShuttingDown(): boolean;
};

export function createSessionManager(options: {
  store: SettingsStore;
  worktrees: WorktreeStore;
  files: Pick<RulesSkills, "seenDirty" | "clearDirty">;
  emit: (event: FlowEvent) => void;
  listModels(apiKey: string): Promise<{ id: string; label: string }[]>;
  createAgents(ask: AskUser): AgentService;
}): SessionManager {
  const { store, files, emit, worktrees } = options;
  const sessions = new Map<string, RepoSession>();
  let shuttingDown = false;

  function anyBusy(): boolean {
    return busyCount() > 0;
  }

  function busyCount(): number {
    let count = 0;
    for (const session of sessions.values()) {
      if (session.isBusy()) count += 1;
    }
    return count;
  }

  function chosenFolder(): string {
    const current = store.view();
    if (current.folder === null) throw new SessionError("not_ready", "Choose a folder first", false);
    if (current.folderMissing) throw new SessionError("not_ready", "That folder is missing.", false);
    return current.folder;
  }

  function workspaceRepo(name: string): RepoRecord {
    const found = store.listRepos(chosenFolder()).find((repo) => repo.name === name);
    if (found === undefined) throw new SessionError("not_found", "Unknown repo", false);
    return found;
  }

  function resolve(name: string): RepoRecord {
    const scanned = store.listRepos(chosenFolder()).find((repo) => repo.name === name);
    if (scanned !== undefined) return scanned;
    if (!isWorktreeId(name)) throw new SessionError("not_found", "Unknown repo", false);
    const record = worktrees.get(name);
    if (record === null) throw new SessionError("not_found", "Unknown repo", false);
    const parent = store.listRepos(chosenFolder()).find((repo) => repo.name === record.parentName && repo.path === record.parentPath);
    if (parent === undefined) throw new SessionError("not_found", "Unknown repo", false);
    if (!isDirectory(record.path)) {
      worktrees.remove(name);
      throw new SessionError("not_found", "That worktree is missing.", false);
    }
    return { name: record.id, path: record.path };
  }

  function parentOf(name: string): RepoRecord {
    if (!isWorktreeId(name)) return workspaceRepo(name);
    const record = worktrees.get(name);
    if (record === null) throw new SessionError("not_found", "Unknown repo", false);
    return workspaceRepo(record.parentName);
  }

  function repoLabel(repo: RepoRecord): string {
    return repo.name === "." ? path.basename(repo.path) : repo.name;
  }

  function worktreeLabel(parent: RepoRecord, branch: string, many: boolean): string {
    if (!many) return branch;
    return `${repoLabel(parent)} · ${branch}`;
  }

  function rowFor(repo: RepoRecord, setupComplete: boolean): RepoListItem {
    const session = sessions.get(repo.name);
    const live = session && session.path() === repo.path ? session.state() : null;
    return {
      name: repo.name,
      label: repoLabel(repo),
      worktree: false,
      parent: null,
      state: live?.state ?? (setupComplete ? "ready" : "needsSetup"),
      pendingQuestion: live?.pendingQuestion !== undefined,
      hasHistory: store.hasChatHistory(repo.path),
    };
  }

  function freshId(): string {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const id = `wt_${randomBytes(4).toString("hex")}`;
      if (worktrees.get(id) === null) return id;
    }
    throw new SessionError("io_error", "Could not choose a worktree id.", false);
  }

  function isDirectory(folder: string): boolean {
    try {
      return statSync(folder).isDirectory();
    } catch {
      return false;
    }
  }

  function asSession(error: unknown): SessionError {
    if (error instanceof SessionError) return error;
    if (error instanceof WorktreeError) return new SessionError(error.code, error.message, false);
    return new SessionError("io_error", errorText(error), false);
  }

  async function sessionFor(name: string): Promise<RepoSession> {
    const repo = resolve(name);
    const current = sessions.get(repo.name);
    if (current && current.path() === repo.path) return current;
    if (current) {
      sessions.delete(repo.name);
      await current.dispose();
    }
    const bridge: { ask: AskUser | null } = { ask: null };
    const agents = options.createAgents((request) => {
      const ask = bridge.ask;
      if (ask === null) return Promise.reject(new QuestionRejected("cancelled", QUESTION_CANCELLED));
      return ask(request);
    });
    const session = createRepoSession({
      repoName: repo.name,
      repoPath: repo.path,
      store,
      agents,
      files,
      emit,
    });
    bridge.ask = (request) => session.ask(request);
    sessions.set(repo.name, session);
    return session;
  }

  function existing(name: string): RepoSession | null {
    const repo = resolve(name);
    const current = sessions.get(repo.name);
    if (current === undefined || current.path() !== repo.path) return null;
    return current;
  }

  async function disposeAll(): Promise<void> {
    const closing = [...sessions.values()];
    sessions.clear();
    await Promise.all(closing.map((session) => session.dispose()));
  }

  function view(): Settings {
    return store.view();
  }

  async function save(partial: { folder?: string; model?: string; mode?: AgentMode; theme?: Theme }): Promise<Settings> {
    if ((partial.folder !== undefined || partial.model !== undefined || partial.mode !== undefined) && anyBusy()) {
      throw new SessionError("conflict", "Wait for every running agent to finish", false);
    }
    const previous = store.view().folder;
    let next: Settings;
    try {
      next = store.save(partial);
    } catch (error) {
      throw new SessionError("io_error", errorText(error), false);
    }
    if (next.folder !== previous) await disposeAll();
    return next;
  }

  async function setKey(key: string): Promise<void> {
    if (anyBusy()) throw new SessionError("conflict", "Wait for every running agent to finish", false);
    try {
      store.setKey(key);
    } catch (error) {
      throw new SessionError("io_error", errorText(error), false);
    }
    await disposeAll();
  }

  async function clearKey(): Promise<void> {
    if (anyBusy()) throw new SessionError("conflict", "Wait for every running agent to finish", false);
    store.clearKey();
    await disposeAll();
  }

  async function listModels(): Promise<{ id: string; label: string }[]> {
    const key = store.readKey();
    if (key === null) throw new SessionError("auth", "Save a Cursor key first", false);
    try {
      return await options.listModels(key);
    } catch (error) {
      if (error instanceof SessionError) throw error;
      if (error instanceof AgentCallError) throw new SessionError(error.code, error.message, error.retryable);
      throw new SessionError("agent_error", errorText(error), false);
    }
  }

  function repos(): RepoListItem[] {
    const current = store.view();
    if (current.folder === null || current.folderMissing) return [];
    const scanned = store.listRepos(current.folder);
    const many = scanned.length > 1;
    const rows = scanned.map((repo) => rowFor(repo, current.setupComplete));
    for (const record of worktrees.list()) {
      const parent = scanned.find((repo) => repo.name === record.parentName && repo.path === record.parentPath);
      if (parent === undefined) continue;
      if (!isDirectory(record.path)) {
        worktrees.remove(record.id);
        continue;
      }
      const session = sessions.get(record.id);
      const live = session && session.path() === record.path ? session.state() : null;
      rows.push({
        name: record.id,
        label: worktreeLabel(parent, record.branch, many),
        worktree: true,
        parent: parent.name,
        state: live?.state ?? (current.setupComplete ? "ready" : "needsSetup"),
        pendingQuestion: live?.pendingQuestion !== undefined,
        hasHistory: store.hasChatHistory(record.path),
      });
    }
    return rows;
  }

  function history(name: string): { messages: Message[]; contextTokens: number | null } {
    const session = existing(name);
    if (session) return session.history();
    const chat = store.readChat(resolve(name).path);
    return { messages: chat.messages, contextTokens: chat.contextTokens };
  }

  function state(name: string): { state: ChatStateName; runId?: string; instructionsPending: boolean; pendingQuestion?: PendingQuestion } {
    const session = existing(name);
    if (session) return session.state();
    const repo = resolve(name);
    const current = store.view();
    return {
      state: current.setupComplete ? "ready" : "needsSetup",
      instructionsPending: files.seenDirty(repo.path) !== 0,
    };
  }

  async function send(name: string, text: string) {
    if (shuttingDown) throw new SessionError("not_ready", "The app is closing", false);
    const session = await sessionFor(name);
    if (!session.isBusy() && busyCount() >= MAX_BUSY_REPOS) {
      throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
    }
    return session.send(text);
  }

  async function stop(name: string): Promise<void> {
    const session = sessions.get(name);
    if (session === undefined) throw new SessionError("not_ready", "Nothing is running", false);
    await session.stop();
  }

  async function reset(name: string): Promise<void> {
    const session = existing(name);
    if (session) {
      await session.reset();
      return;
    }
    const repo = resolve(name);
    try {
      store.writeChat(repo.path, { agentId: null, messages: [], contextTokens: null });
    } catch (error) {
      throw new SessionError("io_error", errorText(error), false);
    }
  }

  async function branches(name: string): Promise<{ head: string | null; branches: { name: string; checkedOut: boolean }[] }> {
    const parent = parentOf(name);
    try {
      return await listLocalBranches(parent.path);
    } catch (error) {
      throw asSession(error);
    }
  }

  async function addWorktree(name: string, branch: string, create: boolean): Promise<{ name: string; label: string }> {
    if (shuttingDown) throw new SessionError("not_ready", "The app is closing", false);
    const parent = parentOf(name);
    const scanned = store.listRepos(chosenFolder());
    const id = freshId();
    const dest = path.join(worktrees.dir(), id);
    mkdirSync(path.dirname(dest), { recursive: true });
    try {
      await createCheckout({ repoPath: parent.path, branch, create, dest });
    } catch (error) {
      throw asSession(error);
    }
    let real: string;
    try {
      real = realpathSync(dest);
    } catch (error) {
      await deleteCheckout(parent.path, dest).catch(() => undefined);
      throw asSession(error);
    }
    const record: WorktreeRecord = { id, parentName: parent.name, parentPath: parent.path, branch, path: real };
    try {
      worktrees.add(record);
    } catch (error) {
      await deleteCheckout(parent.path, real).catch(() => undefined);
      throw asSession(error);
    }
    return { name: id, label: worktreeLabel(parent, branch, scanned.length > 1) };
  }

  async function removeWorktree(name: string): Promise<void> {
    if (!isWorktreeId(name)) throw new SessionError("not_found", "That chat is not a worktree.", false);
    const record = worktrees.get(name);
    if (record === null) throw new SessionError("not_found", "Unknown repo", false);
    const parent = store.listRepos(chosenFolder()).find((repo) => repo.name === record.parentName && repo.path === record.parentPath);
    if (parent === undefined) throw new SessionError("not_found", "Unknown repo", false);
    const session = sessions.get(name);
    if (session?.isBusy()) throw new SessionError("conflict", "Wait for the current message to finish", false);
    if (session !== undefined) {
      sessions.delete(name);
      await session.dispose();
    }
    try {
      await deleteCheckout(parent.path, record.path);
    } catch (error) {
      throw asSession(error);
    }
    worktrees.remove(name);
    try {
      store.writeChat(record.path, { agentId: null, messages: [], contextTokens: null });
    } catch {
      // The checkout is gone. A leftover chat file is unused because the id is gone.
    }
  }

  function answer(name: string, questionId: string, answers: Answers): void {
    const session = sessions.get(name);
    if (session === undefined) throw new SessionError("not_found", "That question is closed", false);
    session.answer(questionId, answers);
  }

  function skip(name: string, questionId: string): void {
    const session = sessions.get(name);
    if (session === undefined) throw new SessionError("not_found", "That question is closed", false);
    session.skip(questionId);
  }

  async function shutdown(): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    const closing = [...sessions.values()].map((session) => session.shutdown());
    await Promise.race([Promise.all(closing), new Promise<void>((resolvePromise) => setTimeout(resolvePromise, 3_000))]);
  }

  return {
    view,
    save,
    setKey,
    clearKey,
    listModels,
    repos,
    send,
    stop,
    reset,
    branches,
    addWorktree,
    removeWorktree,
    history,
    state,
    answer,
    skip,
    repoPath: (name) => resolve(name).path,
    workspace() {
      const folder = chosenFolder();
      let root: string;
      try {
        root = realpathSync(folder);
      } catch {
        throw new SessionError("not_ready", "That folder is missing.", false);
      }
      return { root, repos: store.listRepos(folder) };
    },
    shutdown,
    isShuttingDown: () => shuttingDown,
  };
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== "") return error.message.slice(0, 400);
  return "Something went wrong";
}
