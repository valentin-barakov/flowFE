import { randomBytes } from "node:crypto";
import { mkdirSync, realpathSync, rmdirSync, statSync } from "node:fs";
import path from "node:path";
import { PAST_CHATS_MAX, isAgentChatId, type AgentChatSummary } from "../../shared/custom-agents.js";
import { isBuilderId, type InstructionDraft, type InstructionKind } from "../../shared/instruction-draft.js";
import { QuestionRejected, QUESTION_CANCELLED, type Answers, type AskUser } from "../../shared/questions.js";
import { BUSY_CAP_MESSAGE, BranchNameSchema, DELEGATE_PROMPT_MAX, GROUP_MAX_REPOS, GROUP_MIN_REPOS, MAX_BUSY_REPOS, busyRepoMessage, inUseMessage, isWorktreeId, type AgentMode, type ChatStateName, type FlowEvent, type Message, type PendingQuestion, type RepoListItem, type Settings, type Theme } from "../../shared/ipc.js";
import { AgentCallError, type AgentService } from "./agent-service.js";
import { buildAgentPrompt } from "./agent-prompt.js";
import { createRepoSession, SessionError, type AgentBinding, type RepoSession, type RunSettlement } from "./chat-session.js";
import type { Delegates } from "./custom-tools.js";
import { groupLines, type GroupLayout } from "./prompt.js";
import {
  WorktreeError,
  createCheckout,
  createFromDefault,
  createFromDefaultOrHead,
  deleteBranch,
  deleteCheckout,
  commitsAhead,
  hasChanges,
  listLocalBranches,
  preflightFromDefault,
} from "../git/worktrees.js";
import { buildBuilderPrompt } from "../instructions/builder-prompt.js";
import { sharedLines, type InstructionIndex } from "../instructions/instruction-index.js";
import type { RulesSkills } from "../instructions/rules-skills-service.js";
import { AgentStoreError, type AgentChatRecord, type CustomAgentStore } from "../store/agent-store.js";
import type { RepoRecord, SettingsStore } from "../store/settings-store.js";
import {
  createMemoryAgentRepoStore,
  type AgentRepoStore,
} from "../store/agent-repo-store.js";
import type { WorktreeMember, WorktreeRecord, WorktreeStore } from "../store/worktree-store.js";

/** Agent chats and builder chats never report dirty rules: the marker is per workspace root and is shared with the default chat. */
const NO_DIRTY: Pick<RulesSkills, "seenDirty" | "clearDirty"> = {
  seenDirty: () => 0,
  clearDirty: () => {},
};

const EMPTY_CHAT = { agentId: null, messages: [], contextTokens: null };

/** The chain of calls is at most this many chats long, the first caller included. */
const MAX_CALL_DEPTH = 4;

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
  addWorktree(
    repo: string,
    branch: string,
    create: boolean,
    options?: { base?: "head" | "default"; reuse?: boolean; fromAgent?: boolean },
  ): Promise<{ name: string; label: string }>;
  /** Creates one worktree per repo on a new branch cut from each repo's fetched default branch. Fails with nothing left behind. */
  addWorktreeGroup(repos: string[], branch: string): Promise<{ name: string; label: string }>;
  addInPlaceGroup(repos: string[], fromAgent?: boolean): Promise<{ name: string; label: string }>;
  removeWorktree(repo: string): Promise<void>;
  cleanupScan(): Promise<{ candidates: { id: string; label: string; hasHistory: boolean }[] }>;
  cleanup(ids: string[]): Promise<{ removed: string[]; kept: { id: string; reason: string }[] }>;
  startAgent(agentId: string): { name: string; label: string };
  /** Sends into one repo's existing chat and resolves with that agent's reply. Custom agent chats call this through run_repo. */
  runRepoChat(repo: string, prompt: string, callerName?: string, branch?: string): Promise<string>;
  /** Opens a new chat of a custom agent, sends into it, waits, and resolves with its reply. Every chat calls this through ask_agent. The new chat stays open. */
  runAgentChat(callerName: string, agentName: string, prompt: string): Promise<string>;
  /** Makes an in-place chat, or a group worktree when branch is set, sends the task into its chat, waits, and resolves with its id and reply. Custom agent chats call this through run_group. The chat stays open. */
  runGroupChat(callerName: string, repos: string[], branch: string | null, prompt: string): Promise<string>;
  /** Removes a group that run_group made. Refused while it runs and while any copy is dirty. The branches stay. */
  removeGroupChat(group: string): Promise<string>;
  /** Removes a single worktree that run_repo made with a branch. Refused while it runs and while the checkout is dirty. The branch stays. */
  removeWorktreeChat(worktree: string): Promise<string>;
  /** Erases the conversation of a repo chat that run_repo reached from an agent chat. Refused while it runs. */
  clearRepoChat(repo: string): Promise<string>;
  /** Opens a builder chat for one repo. It has no row and is gone when it is discarded or the app closes. */
  startBuilder(repo: string, kind: InstructionKind): { name: string };
  /** Stops a builder chat and deletes its file. Closing one that is already gone is fine. */
  discardBuilder(name: string): Promise<void>;
  /** Sets the model one builder chat uses from its next message. `conflict` while it is busy, `not_found` when it is closed. */
  setBuilderModel(name: string, model: string): void;
  /** Hides the row and keeps the conversation. Deletes it for good when the agent no longer exists. */
  closeAgentChat(name: string): Promise<void>;
  /** Brings a closed chat back into the left menu. */
  reopenAgentChat(name: string): { name: string; label: string };
  /** Deletes a closed chat for good. */
  deleteAgentChat(name: string): Promise<void>;
  /** The Past chats list of one agent in the current workspace folder, newest first. */
  agentChats(agentId: string): AgentChatSummary[];
  /** Deletes the agent, its memory, and its closed chats. Chats still in the menu stay. */
  deleteAgent(agentId: string): void;
  history(repo: string): { messages: Message[]; contextTokens: number | null };
  state(repo: string): { state: ChatStateName; runId?: string; instructionsPending: boolean; pendingQuestion?: PendingQuestion };
  answer(repo: string, questionId: string, answers: Answers): void;
  skip(repo: string, questionId: string): void;
  repoPath(repo: string): string;
  /** Extra file-lookup owners for a worktree chat. Empty for every other chat. */
  chatCheckouts(name: string): { name: string; path: string }[];
  /** The workspace root (real path) and its repos, for a path lookup across repos. */
  workspace(): { root: string; repos: RepoRecord[] };
  shutdown(): Promise<void>;
  isShuttingDown(): boolean;
};

/** A builder chat is not a repo. It works for one repo folder and lives until the editor closes it. */
type BuilderRecord = { repoPath: string; root: string; kind: InstructionKind; /** null means the app model. */ model: string | null };

/** A worktree record that covers several repos. */
type GroupRecord = WorktreeRecord & { members: WorktreeMember[] };

/** What `resolve` returns: the repo record, plus the layout when the chat is a group. */
type Resolved = RepoRecord & { group?: GroupLayout };

function isGroup(record: WorktreeRecord): record is GroupRecord {
  return record.members !== undefined;
}

/** At most this many builder chats are open at once. */
const MAX_BUILDERS = 4;

export function createSessionManager(options: {
  store: SettingsStore;
  worktrees: WorktreeStore;
  agentRepos?: AgentRepoStore;
  files: Pick<RulesSkills, "seenDirty" | "clearDirty">;
  emit: (event: FlowEvent) => void;
  listModels(apiKey: string): Promise<{ id: string; label: string }[]>;
  // A function of one argument still fits, so index.ts and the existing checks stay as they are.
  createAgents(ask: AskUser, delegates?: Delegates): AgentService;
  customAgents?: CustomAgentStore;
  /** Builds the workspace's instruction index for repo prompts. */
  index?: (root: string) => InstructionIndex;
}): SessionManager {
  const { store, files, emit, worktrees } = options;
  const agentRepos = options.agentRepos ?? createMemoryAgentRepoStore();
  const sessions = new Map<string, RepoSession>();
  const builders = new Map<string, BuilderRecord>();
  /** Worktree ids whose Remove is in flight, so a second click cannot run beside the first. */
  const removing = new Set<string>();
  /** Callee -> the caller that is waiting on it, for as long as that call lasts. */
  const calledBy = new Map<string, string>();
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

  /** Chat name -> real checkout paths this send has reserved until session.send returns. */
  const reserved = new Map<string, string[]>();

  function claimsOf(name: string): string[] {
    if (isWorktreeId(name)) {
      const record = worktrees.get(name);
      if (record !== null && record.inPlace === true && record.members !== undefined) {
        return record.members.map((member) => member.parentPath);
      }
      return [];
    }
    if (isAgentChatId(name) || isBuilderId(name)) return [];
    try {
      return [workspaceRepo(name).path];
    } catch {
      return [];
    }
  }

  function labelOf(name: string): string {
    const row = repos().find((item) => item.name === name);
    return row?.label ?? name;
  }

  function overlaps(left: readonly string[], right: readonly string[]): boolean {
    return left.some((path) => right.includes(path));
  }

  /** The label of another busy or reserved chat whose claims intersect `claims`, or null. */
  function lockedBy(name: string, claims: readonly string[]): string | null {
    if (claims.length === 0) return null;
    for (const [other, session] of sessions) {
      if (other === name) continue;
      if (!session.isBusy()) continue;
      if (overlaps(claims, claimsOf(other))) return labelOf(other);
    }
    for (const [other, held] of reserved) {
      if (other === name) continue;
      if (overlaps(claims, held)) return labelOf(other);
    }
    return null;
  }

  function refuseIfMembersLocked(memberNames: readonly string[], memberPaths: readonly string[]): void {
    for (let index = 0; index < memberPaths.length; index += 1) {
      const path = memberPaths[index];
      const memberName = memberNames[index];
      if (path === undefined || memberName === undefined) continue;
      const holder = lockedBy("", [path]);
      if (holder !== null) throw new SessionError("conflict", inUseMessage(memberName, holder), false);
    }
  }

  function firstLockedMember(name: string, claims: readonly string[]): string | null {
    const record = isWorktreeId(name) ? worktrees.get(name) : null;
    if (record?.members === undefined) return null;
    for (const member of record.members) {
      if (lockedBy(name, [member.parentPath]) !== null) return member.parentName;
    }
    return claims.length === 0 ? null : record.members[0]?.parentName ?? null;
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

  function requireAgents(): CustomAgentStore {
    if (options.customAgents === undefined) {
      throw new SessionError("not_found", "Custom agents are not available", false);
    }
    return options.customAgents;
  }

  function workspaceRoot(): string {
    const current = store.view();
    if (current.folder === null || current.folderMissing) {
      throw new SessionError("not_ready", "Choose a workspace folder first", false);
    }
    return realpathSync(current.folder);
  }

  function sharedBlock(repoPath: string): string[] {
    if (options.index === undefined) return [];
    try {
      const root = workspaceRoot();
      return root === repoPath ? [] : sharedLines(options.index(root));
    } catch {
      return [];
    }
  }

  function agentChatPath(name: string): string {
    const record = requireAgents().getChat(name);
    const root = workspaceRoot();
    if (record === null || record.folder !== root) {
      throw new SessionError("not_found", "That chat is gone", false);
    }
    return root;
  }

  function agentBinding(name: string, root: string): AgentBinding {
    const agents = requireAgents();
    return {
      chatId: name,
      prompt(text, seed) {
        const record = agents.getChat(name);
        if (record === null) throw new SessionError("not_found", "That chat is gone", false);
        let agent: ReturnType<CustomAgentStore["read"]>;
        let memoryFile: string;
        try {
          agent = agents.read(record.agentId);
          memoryFile = agents.ensureMemory(agent.id);
        } catch (error) {
          // not_found: the agent was deleted. io_error: the memory file could not be created.
          if (error instanceof AgentStoreError) throw new SessionError(error.code, error.message, false);
          throw error;
        }
        return buildAgentPrompt({
          agentName: agent.name,
          prompt: agent.prompt,
          skills: agents.resolveSkills(agent, root),
          memoryFile,
          workspaceRoot: root,
          text,
          seed,
        });
      },
      model() {
        const record = agents.getChat(name);
        if (record === null) throw new SessionError("not_found", "That chat is gone", false);
        try {
          return agents.read(record.agentId).model ?? null;
        } catch (error) {
          if (error instanceof AgentStoreError) throw new SessionError(error.code, error.message, false);
          throw error;
        }
      },
    };
  }

  function builderRecord(name: string): BuilderRecord {
    const record = builders.get(name);
    if (record === undefined || record.root !== workspaceRoot()) {
      throw new SessionError("not_found", "That builder is closed", false);
    }
    return record;
  }

  function builderBinding(name: string, record: BuilderRecord): AgentBinding {
    return {
      chatId: name,
      mode: "agent",
      prompt: (text, seed) =>
        buildBuilderPrompt({ kind: record.kind, repoPath: record.repoPath, workspaceRoot: record.root, text, seed }),
      model: () => record.model,
    };
  }

  function publishDraft(name: string, draft: InstructionDraft): void {
    if (!builders.has(name)) return; // discarded while the tool ran
    emit({ type: "builder.draft", repo: name, draft });
  }

  function freshBuilderId(): string {
    for (;;) {
      const name = `bld_${randomBytes(4).toString("hex")}`;
      if (!builders.has(name)) return name;
    }
  }

  function startBuilder(repo: string, kind: InstructionKind): { name: string } {
    if (shuttingDown) throw new SessionError("not_ready", "The app is closing", false);
    if (isBuilderId(repo)) throw new SessionError("invalid_input", "A builder cannot start another builder", false);
    if (builders.size >= MAX_BUILDERS) throw new SessionError("conflict", "Close a builder before you start another", false);
    const target = resolve(repo);
    const name = freshBuilderId();
    builders.set(name, { repoPath: target.path, root: workspaceRoot(), kind, model: null });
    return { name };
  }

  async function discardBuilder(name: string): Promise<void> {
    const record = builders.get(name);
    if (record === undefined) return;
    builders.delete(name);
    const session = sessions.get(name);
    sessions.delete(name);
    if (session !== undefined) await session.dispose();
    try {
      store.deleteChat(record.repoPath, name);
    } catch {
      // The file may never have been written.
    }
  }

  function setBuilderModel(name: string, model: string): void {
    const record = builderRecord(name);
    if (sessions.get(name)?.isBusy() === true) {
      throw new SessionError("conflict", "Wait for the builder to finish", false);
    }
    record.model = model;
  }

  function dropBuilderFiles(): void {
    for (const [name, record] of builders) {
      try {
        store.deleteChat(record.repoPath, name);
      } catch {
        // Already gone.
      }
    }
    builders.clear();
  }

  /** Agent chats and builder chats keep their own chat file and never use the rules marker. */
  function hasOwnChat(name: string): boolean {
    return isAgentChatId(name) || isBuilderId(name);
  }

  /** The agent's saved model for a repo row, or nothing when it has none or the agent is gone. */
  function agentModelOf(agents: CustomAgentStore, agentId: string): { agentModel?: string } {
    try {
      const model = agents.read(agentId).model;
      return model === undefined || model === null || model === "" ? {} : { agentModel: model };
    } catch (error) {
      if (error instanceof AgentStoreError) return {};
      throw error;
    }
  }

  /** The caller, then whoever is waiting on the caller, and so on. agentIds holds the agent of every agent chat in it. */
  function callChain(agents: CustomAgentStore, from: string): { agentIds: string[]; depth: number } {
    const agentIds: string[] = [];
    let depth = 0;
    const seen = new Set<string>();
    for (let name: string | undefined = from; name !== undefined && !seen.has(name); name = calledBy.get(name)) {
      seen.add(name);
      depth += 1;
      const record = isAgentChatId(name) ? agents.getChat(name) : null;
      if (record !== null) agentIds.push(record.agentId);
    }
    return { agentIds, depth };
  }

  /** The caller stopped or was disposed, so it is no longer waiting on anyone. */
  function releaseCaller(name: string): void {
    for (const [callee, caller] of calledBy) {
      if (caller === name) calledBy.delete(callee);
    }
  }

  /** The message the called agent receives: who asks, then the text. */
  function askFrom(agents: CustomAgentStore, callerName: string, text: string): string {
    const record = isAgentChatId(callerName) ? agents.getChat(callerName) : null;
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
    if (!isAgentChatId(name)) throw new SessionError("invalid_input", "That is not an agent chat", false);
    const record = requireAgents().getChat(name);
    if (record === null || record.folder !== workspaceRoot()) {
      throw new SessionError("not_found", "That chat is gone", false);
    }
    return record;
  }

  function agentExists(agents: CustomAgentStore, agentId: string): boolean {
    try {
      agents.read(agentId);
      return true;
    } catch (error) {
      if (error instanceof AgentStoreError && error.code === "not_found") return false;
      throw error;
    }
  }

  /** Frees the live session of a chat. Refuses while the chat is running. */
  async function disposeIdleSession(name: string): Promise<void> {
    const live = sessions.get(name);
    if (live === undefined) return;
    if (live.isBusy()) throw new SessionError("conflict", "Wait for the current message to finish", false);
    sessions.delete(name);
    releaseCaller(name);
    await live.dispose();
  }

  /** Deletes the chat file and the record. The folder may be gone, which is fine. */
  function discardAgentChat(agents: CustomAgentStore, record: AgentChatRecord): void {
    try {
      store.deleteChat(record.folder, record.id);
    } catch {
      // The folder or the file is already gone. The record is the only thing left.
    }
    agents.removeChat(record.id);
  }

  function summarizeAgentChat(agents: CustomAgentStore, record: AgentChatRecord): AgentChatSummary {
    const talk = history(record.id).messages.filter(
      (message): message is Extract<Message, { role: "user" | "agent" }> => message.role === "user" || message.role === "agent",
    );
    const first = talk.find((message) => message.role === "user");
    return {
      name: record.id,
      label: agents.chatLabel(record),
      closed: record.archived,
      startedAt: record.startedAt,
      lastAt: talk[talk.length - 1]?.at ?? null,
      messageCount: talk.length,
      firstMessage: first === undefined ? "" : first.text.replace(/\s+/g, " ").trim().slice(0, 120),
    };
  }

  function scannedParent(scanned: readonly RepoRecord[], name: string, repoPath: string): RepoRecord | undefined {
    return scanned.find((repo) => repo.name === name && repo.path === repoPath);
  }

  /** Every member's parent repo, or undefined when one of them is not in the current workspace. */
  function groupParents(record: GroupRecord, scanned: readonly RepoRecord[]): RepoRecord[] | undefined {
    const parents: RepoRecord[] = [];
    for (const member of record.members) {
      const parent = scannedParent(scanned, member.parentName, member.parentPath);
      if (parent === undefined) return undefined;
      parents.push(parent);
    }
    return parents;
  }

  /** Drops the live session of a chat. The caller has already decided the chat may stop. */
  async function disposeSession(name: string): Promise<void> {
    const session = sessions.get(name);
    sessions.delete(name);
    if (session === undefined) return;
    releaseCaller(name);
    await session.dispose();
  }

  function groupFoldersExist(record: GroupRecord): boolean {
    return isDirectory(record.path) && record.members.every((member) => isDirectory(member.path));
  }

  function groupLabel(parents: readonly RepoRecord[], branch: string): string {
    const text = `${parents.map(repoLabel).join(" + ")} · ${branch}`;
    return text.length <= 300 ? text : `${text.slice(0, 299)}…`;
  }

  function layoutOf(record: GroupRecord): GroupLayout {
    return {
      folder: record.path,
      branch: record.branch,
      ...(record.inPlace === true ? { inPlace: true as const } : {}),
      members: record.members.map((member) => ({
        name: member.parentName,
        dir: member.path,
        base: member.base ?? "",
      })),
    };
  }

  function inPlaceLabel(parents: readonly RepoRecord[]): string {
    const text = parents.map(repoLabel).join(" + ");
    return text.length <= 300 ? text : `${text.slice(0, 299)}…`;
  }

  /** `asSession`, with the repo in front so the dialog says which one failed. */
  function forRepo(label: string, error: unknown): SessionError {
    const failure = asSession(error);
    return new SessionError(failure.code, `${label}: ${failure.message}`, false);
  }

  function resolve(name: string): Resolved {
    if (isBuilderId(name)) return { name, path: builderRecord(name).repoPath };
    if (isAgentChatId(name)) return { name, path: agentChatPath(name) };
    const scanned = store.listRepos(chosenFolder()).find((repo) => repo.name === name);
    if (scanned !== undefined) return scanned;
    if (!isWorktreeId(name)) throw new SessionError("not_found", "Unknown repo", false);
    const record = worktrees.get(name);
    if (record === null) throw new SessionError("not_found", "Unknown repo", false);
    const workspace = store.listRepos(chosenFolder());
    if (isGroup(record)) {
      if (groupParents(record, workspace) === undefined) throw new SessionError("not_found", "Unknown repo", false);
      if (!groupFoldersExist(record)) {
        worktrees.remove(name);
        throw new SessionError("not_found", "That worktree is missing.", false);
      }
      return { name: record.id, path: record.path, group: layoutOf(record) };
    }
    const parent = scannedParent(workspace, record.parentName, record.parentPath);
    if (parent === undefined) throw new SessionError("not_found", "Unknown repo", false);
    if (!isDirectory(record.path)) {
      worktrees.remove(name);
      throw new SessionError("not_found", "That worktree is missing.", false);
    }
    return { name: record.id, path: record.path };
  }

  function chatCheckouts(name: string): { name: string; path: string }[] {
    if (!isWorktreeId(name)) return [];
    const record = worktrees.get(name);
    if (record === null || record.inPlace === true) return [];
    return [{ name: record.id, path: record.path }];
  }

  function parentOf(name: string): RepoRecord {
    if (!isWorktreeId(name)) return workspaceRepo(name);
    const record = worktrees.get(name);
    if (record === null) throw new SessionError("not_found", "Unknown repo", false);
    if (isGroup(record)) {
      throw new SessionError("invalid_input", "This chat covers several repos. Open one repo chat to use its branches.", false);
    }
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
      releaseCaller(repo.name);
      await current.dispose();
    }
    const builder = isBuilderId(name);
    const agent = isAgentChatId(name)
      ? agentBinding(name, repo.path)
      : builder
        ? builderBinding(name, builderRecord(name))
        : undefined;
    // Every chat can ask a custom agent. Only a custom agent chat can run a repo chat. A builder only proposes.
    const delegates: Delegates = builder
      ? { propose: (draft) => publishDraft(name, draft) }
      : {
          runAgent: (agentName, prompt) => runAgentChat(name, agentName, prompt),
          ...(isAgentChatId(name)
            ? {
                runRepo: (repoName, prompt, branch) => runRepoChat(repoName, prompt, name, branch),
                runGroup: (repos, branch, prompt) => runGroupChat(name, repos, branch, prompt),
                removeWorktree: (id) => removeWorktreeChat(id),
                removeGroup: (group) => removeGroupChat(group),
                clearRepo: (repoName) => clearRepoChat(repoName),
              }
            : {}),
        };
    const bridge: { ask: AskUser | null } = { ask: null };
    const agents = options.createAgents((request) => {
      const ask = bridge.ask;
      if (ask === null) return Promise.reject(new QuestionRejected("cancelled", QUESTION_CANCELLED));
      return ask(request);
    }, delegates);
    const group = repo.group;
    const session = createRepoSession({
      repoName: repo.name,
      repoPath: repo.path,
      ...(group === undefined ? {} : { dirs: group.members.map((member) => member.dir) }),
      store,
      agents,
      files: agent === undefined ? files : NO_DIRTY,
      emit,
      ...(agent === undefined
        ? { shared: () => [...(group === undefined ? [] : groupLines(group)), ...sharedBlock(repo.path)] }
        : { agent }),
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
    const closing = [...sessions.entries()];
    sessions.clear();
    await Promise.all(
      closing.map(async ([name, session]) => {
        releaseCaller(name);
        await session.dispose();
      }),
    );
    dropBuilderFiles();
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
      if (isGroup(record)) {
        const parents = groupParents(record, scanned);
        if (parents === undefined) continue;
        if (!groupFoldersExist(record)) {
          worktrees.remove(record.id);
          continue;
        }
        const session = sessions.get(record.id);
        const live = session && session.path() === record.path ? session.state() : null;
        rows.push({
          name: record.id,
          label: record.inPlace === true ? inPlaceLabel(parents) : groupLabel(parents, record.branch),
          worktree: true,
          parent: null,
          members: record.members.map((member) => member.parentName),
          ...(record.inPlace === true ? { inPlace: true as const } : {}),
          state: live?.state ?? (current.setupComplete ? "ready" : "needsSetup"),
          pendingQuestion: live?.pendingQuestion !== undefined,
          hasHistory: store.hasChatHistory(record.path),
        });
        continue;
      }
      const parent = scannedParent(scanned, record.parentName, record.parentPath);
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
    const customAgents = options.customAgents;
    if (customAgents !== undefined) {
      const root = workspaceRoot();
      for (const record of customAgents.listChats(root, "open")) {
        const live = sessions.get(record.id)?.state() ?? null;
        rows.push({
          name: record.id,
          label: customAgents.chatLabel(record),
          worktree: false,
          parent: null,
          agent: true,
          ...agentModelOf(customAgents, record.agentId),
          state: live?.state ?? (current.setupComplete ? "ready" : "needsSetup"),
          pendingQuestion: live?.pendingQuestion !== undefined,
          hasHistory: store.hasChatHistory(root, record.id),
        });
      }
    }
    return rows;
  }

  function history(name: string): { messages: Message[]; contextTokens: number | null } {
    const session = existing(name);
    if (session) return session.history();
    const repo = resolve(name);
    const chatId = hasOwnChat(name) ? name : undefined;
    const chat = store.readChat(repo.path, chatId);
    return { messages: chat.messages, contextTokens: chat.contextTokens };
  }

  function state(name: string): { state: ChatStateName; runId?: string; instructionsPending: boolean; pendingQuestion?: PendingQuestion } {
    const session = existing(name);
    if (session) return session.state();
    const repo = resolve(name);
    const current = store.view();
    return {
      state: current.setupComplete ? "ready" : "needsSetup",
      // No live session yet, so the NO_DIRTY stub is not in play. An agent chat or a builder chat still must not share the marker.
      instructionsPending: hasOwnChat(name) ? false : files.seenDirty(repo.path) !== 0,
    };
  }

  async function send(name: string, text: string) {
    if (shuttingDown) throw new SessionError("not_ready", "The app is closing", false);
    if (isAgentChatId(name) && agentRecord(name).archived) {
      throw new SessionError("conflict", "That chat is closed", false);
    }
    const session = await sessionFor(name);
    const claims = claimsOf(name);
    const holder = lockedBy(name, claims);
    if (holder !== null) {
      const member = claims.length === 1 && !isWorktreeId(name) ? name : firstLockedMember(name, claims) ?? holder;
      throw new SessionError("conflict", inUseMessage(member, holder), false);
    }
    reserved.set(name, claims);
    try {
      if (!session.isBusy() && busyCount() >= MAX_BUSY_REPOS) {
        throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
      }
      return await session.send(text);
    } finally {
      reserved.delete(name);
    }
  }

  async function stop(name: string): Promise<void> {
    const session = sessions.get(name);
    if (session === undefined) throw new SessionError("not_ready", "Nothing is running", false);
    await session.stop();
    releaseCaller(name);
  }

  async function reset(name: string): Promise<void> {
    const session = existing(name);
    if (session) {
      await session.reset();
    } else {
      const repo = resolve(name);
      const chatId = hasOwnChat(name) ? name : undefined;
      try {
        store.writeChat(repo.path, EMPTY_CHAT, chatId);
      } catch (error) {
        throw new SessionError("io_error", errorText(error), false);
      }
    }
    forgetReachedRepo(name);
  }

  /** A workspace repo chat that was erased is no longer one run_repo reached. Worktree and agent ids are not in that list. */
  function forgetReachedRepo(name: string): void {
    if (isWorktreeId(name) || isAgentChatId(name) || isBuilderId(name)) return;
    try {
      agentRepos.remove(workspaceRoot(), name);
    } catch {
      // The conversation is already erased. A leftover mark is cleared on a later reset.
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

  async function addWorktree(
    name: string,
    branch: string,
    create: boolean,
    options: { base?: "head" | "default"; reuse?: boolean; fromAgent?: boolean } = {},
  ): Promise<{ name: string; label: string }> {
    if (shuttingDown) throw new SessionError("not_ready", "The app is closing", false);
    const parent = parentOf(name);
    const scanned = store.listRepos(chosenFolder());
    if (options.reuse === true) {
      const existing = worktrees.list().find(
        (record) =>
          record.members === undefined &&
          record.parentPath === parent.path &&
          record.branch === branch &&
          (options.fromAgent !== true || record.fromAgent === true),
      );
      if (existing !== undefined && isDirectory(existing.path)) {
        return { name: existing.id, label: worktreeLabel(parent, branch, scanned.length > 1) };
      }
      if (existing !== undefined) worktrees.remove(existing.id);
    }
    const id = freshId();
    const dest = path.join(worktrees.dir(), id);
    mkdirSync(path.dirname(dest), { recursive: true });
    let cutFrom: string | null = null;
    try {
      if (options.base === "default" && create) {
        cutFrom = await createFromDefaultOrHead({ repoPath: parent.path, branch, dest });
      } else {
        await createCheckout({ repoPath: parent.path, branch, create, dest });
      }
    } catch (error) {
      throw asSession(error);
    }
    let real: string;
    try {
      real = realpathSync(dest);
    } catch (error) {
      await deleteCheckout(parent.path, dest, undefined, worktrees.dir()).catch(() => undefined);
      throw asSession(error);
    }
    const record: WorktreeRecord = {
      id,
      parentName: parent.name,
      parentPath: parent.path,
      branch,
      path: real,
      ...(cutFrom === null ? {} : { base: cutFrom }),
      ...(options.fromAgent === true ? { fromAgent: true as const } : {}),
    };
    try {
      worktrees.add(record);
    } catch (error) {
      await deleteCheckout(parent.path, real, undefined, worktrees.dir()).catch(() => undefined);
      throw asSession(error);
    }
    return { name: id, label: worktreeLabel(parent, branch, scanned.length > 1) };
  }

  async function addWorktreeGroup(names: string[], branch: string, fromAgent = false): Promise<{ name: string; label: string }> {
    if (shuttingDown) throw new SessionError("not_ready", "The app is closing", false);
    if (names.length < GROUP_MIN_REPOS || new Set(names).size !== names.length) {
      throw new SessionError("invalid_input", "Pick two or more different repos.", false);
    }
    if (names.length > GROUP_MAX_REPOS) {
      throw new SessionError("invalid_input", `Pick at most ${GROUP_MAX_REPOS} repos.`, false);
    }
    const parsedBranch = BranchNameSchema.safeParse(branch);
    if (!parsedBranch.success) throw new SessionError("invalid_input", "Bad branch", false);
    branch = parsedBranch.data;
    const scanned = store.listRepos(chosenFolder());
    const parents = names.map((name) => {
      const found = scanned.find((repo) => repo.name === name);
      if (found === undefined || found.name === ".") throw new SessionError("not_found", "Unknown repo", false);
      return found;
    });
    const first = parents[0];
    if (first === undefined) throw new SessionError("invalid_input", "Pick two or more different repos.", false);

    // Nothing is created until every repo passes.
    const plans = await Promise.all(
      parents.map(async (parent) => {
        try {
          return { parent, ...(await preflightFromDefault({ repoPath: parent.path, branch })) };
        } catch (error) {
          throw forRepo(repoLabel(parent), error);
        }
      }),
    );

    const id = freshId();
    const groupDir = path.join(worktrees.dir(), id);
    try {
      mkdirSync(groupDir, { recursive: true });
    } catch (error) {
      throw asSession(error);
    }

    const made: { parent: RepoRecord; dest: string }[] = [];
    const outcomes = await Promise.allSettled(
      plans.map(async (plan) => {
        const dest = path.join(groupDir, plan.parent.name);
        await createFromDefault({ repoPath: plan.parent.path, branch, base: plan.base, dest });
        made.push({ parent: plan.parent, dest });
      }),
    );
    const bad = outcomes.findIndex((outcome) => outcome.status === "rejected");
    if (bad !== -1) {
      const plan = plans[bad];
      const outcome = outcomes[bad];
      if (plan !== undefined && outcome !== undefined && outcome.status === "rejected") {
        await undoGroup(made, branch, groupDir);
        throw forRepo(repoLabel(plan.parent), outcome.reason);
      }
    }

    let real: string;
    try {
      real = realpathSync(groupDir);
    } catch (error) {
      await undoGroup(made, branch, groupDir);
      throw asSession(error);
    }
    const record: WorktreeRecord = {
      id,
      parentName: first.name,
      parentPath: first.path,
      branch,
      path: real,
      members: plans.map((plan) => ({
        parentName: plan.parent.name,
        parentPath: plan.parent.path,
        base: plan.base,
        path: path.join(real, plan.parent.name),
      })),
      ...(fromAgent ? { fromAgent: true as const } : {}),
    };
    try {
      worktrees.add(record);
    } catch (error) {
      await undoGroup(made, branch, groupDir);
      throw asSession(error);
    }
    return { name: id, label: groupLabel(parents, branch) };
  }

  async function addInPlaceGroup(names: string[], fromAgent = false): Promise<{ name: string; label: string }> {
    if (shuttingDown) throw new SessionError("not_ready", "The app is closing", false);
    if (names.length < GROUP_MIN_REPOS || new Set(names).size !== names.length) {
      throw new SessionError("invalid_input", "Pick two or more different repos.", false);
    }
    if (names.length > GROUP_MAX_REPOS) {
      throw new SessionError("invalid_input", `Pick at most ${GROUP_MAX_REPOS} repos.`, false);
    }
    const scanned = store.listRepos(chosenFolder());
    const parents = names.map((name) => {
      const found = scanned.find((repo) => repo.name === name);
      if (found === undefined || found.name === ".") throw new SessionError("not_found", "Unknown repo", false);
      return found;
    });
    const first = parents[0];
    if (first === undefined) throw new SessionError("invalid_input", "Pick two or more different repos.", false);
    refuseIfMembersLocked(
      parents.map((parent) => parent.name),
      parents.map((parent) => parent.path),
    );
    if (busyCount() >= MAX_BUSY_REPOS) throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
    const id = freshId();
    const groupDir = path.join(worktrees.dir(), id);
    try {
      mkdirSync(groupDir, { recursive: true });
    } catch (error) {
      throw asSession(error);
    }
    let real: string;
    try {
      real = realpathSync(groupDir);
    } catch (error) {
      try {
        rmdirSync(groupDir);
      } catch {
        // already gone
      }
      throw asSession(error);
    }
    const record: WorktreeRecord = {
      id,
      parentName: first.name,
      parentPath: first.path,
      branch: "",
      path: real,
      inPlace: true,
      members: parents.map((parent) => ({
        parentName: parent.name,
        parentPath: parent.path,
        path: parent.path,
      })),
      ...(fromAgent ? { fromAgent: true as const } : {}),
    };
    try {
      worktrees.add(record);
    } catch (error) {
      try {
        rmdirSync(real);
      } catch {
        // leftover empty folder is harmless
      }
      throw asSession(error);
    }
    return { name: id, label: inPlaceLabel(parents) };
  }

  /** Removes the copies this call made, then their branches, then the group folder if it is empty. Best effort. */
  async function undoGroup(
    made: readonly { parent: RepoRecord; dest: string }[],
    branch: string,
    groupDir: string,
  ): Promise<void> {
    for (const item of made) {
      await deleteCheckout(item.parent.path, item.dest, undefined, worktrees.dir()).catch(() => undefined);
      // Only a branch this call created: `made` lists nothing else.
      await deleteBranch(item.parent.path, branch).catch(() => undefined);
    }
    try {
      rmdirSync(groupDir);
    } catch {
      // Not empty or already gone. Never delete recursively.
    }
  }

  async function removeWorktree(name: string): Promise<void> {
    if (!isWorktreeId(name)) throw new SessionError("not_found", "That chat is not a worktree.", false);
    const record = worktrees.get(name);
    if (record === null) throw new SessionError("not_found", "Unknown repo", false);
    if (removing.has(name)) throw new SessionError("conflict", "That worktree is already being removed.", false);
    removing.add(name);
    try {
      if (isGroup(record)) {
        await removeGroup(record);
        return;
      }
      const parent = scannedParent(store.listRepos(chosenFolder()), record.parentName, record.parentPath);
      if (parent === undefined) throw new SessionError("not_found", "Unknown repo", false);
      const session = sessions.get(name);
      if (session?.isBusy()) throw new SessionError("conflict", "Wait for the current message to finish", false);
      await disposeSession(name);
      try {
        await deleteCheckout(parent.path, record.path, undefined, worktrees.dir());
      } catch (error) {
        throw asSession(error);
      }
      worktrees.remove(name);
      try {
        store.writeChat(record.path, EMPTY_CHAT);
      } catch {
        // The checkout is gone. A leftover chat file is unused because the id is gone.
      }
    } finally {
      removing.delete(name);
    }
  }

  async function cleanupScan(): Promise<{ candidates: { id: string; label: string; hasHistory: boolean }[] }> {
    const listed = repos();
    const candidates: { id: string; label: string; hasHistory: boolean }[] = [];
    for (const record of worktrees.list()) {
      if (record.inPlace === true) continue;
      const row = listed.find((item) => item.name === record.id);
      if (row === undefined) continue;
      if (sessions.get(record.id)?.isBusy()) continue;
      try {
        if (!(await isUnchanged(record))) continue;
      } catch {
        continue;
      }
      candidates.push({ id: record.id, label: row.label, hasHistory: row.hasHistory });
    }
    return { candidates };
  }

  async function isUnchanged(record: WorktreeRecord): Promise<boolean> {
    if (record.members !== undefined) {
      for (const member of record.members) {
        if (!isDirectory(member.path)) return false;
        if (await hasChanges(member.path)) return false;
        if (member.base === undefined) return false;
        if ((await commitsAhead(member.path, `origin/${member.base}`)) !== 0) return false;
      }
      return true;
    }
    if (!isDirectory(record.path)) return false;
    if (await hasChanges(record.path)) return false;
    if (record.base === undefined) return false;
    return (await commitsAhead(record.path, `origin/${record.base}`)) === 0;
  }

  async function cleanup(ids: string[]): Promise<{ removed: string[]; kept: { id: string; reason: string }[] }> {
    const removed: string[] = [];
    const kept: { id: string; reason: string }[] = [];
    for (const id of ids) {
      const record = worktrees.get(id);
      if (record === null || record.inPlace === true) {
        kept.push({ id, reason: "That chat is not a worktree that can be cleaned up." });
        continue;
      }
      try {
        if (sessions.get(id)?.isBusy()) {
          kept.push({ id, reason: "Wait for the current message to finish" });
          continue;
        }
        if (!(await isUnchanged(record))) {
          kept.push({ id, reason: "This worktree has uncommitted changes or new commits." });
          continue;
        }
        await removeWorktree(id);
        removed.push(id);
      } catch (error) {
        kept.push({ id, reason: asSession(error).message });
      }
    }
    return { removed, kept };
  }

  async function removeGroup(record: GroupRecord): Promise<void> {
    if (record.inPlace === true) {
      await removeInPlace(record);
      return;
    }
    const scanned = store.listRepos(chosenFolder());
    const parents = groupParents(record, scanned);
    if (parents === undefined) throw new SessionError("not_found", "Unknown repo", false);
    const session = sessions.get(record.id);
    if (session?.isBusy()) throw new SessionError("conflict", "Wait for the current message to finish", false);

    // Look at every copy first, so a refused remove changes nothing.
    const dirty: string[] = [];
    for (const member of record.members) {
      if (!isDirectory(member.path)) continue;
      try {
        if (await hasChanges(member.path)) dirty.push(member.parentName);
      } catch (error) {
        throw forRepo(member.parentName, error);
      }
    }
    if (dirty.length > 0) {
      const verb = dirty.length === 1 ? "has" : "have";
      throw new SessionError(
        "conflict",
        `${dirty.join(", ")} ${verb} uncommitted changes. Commit or discard them, then remove the group.`,
        false,
      );
    }

    // A send during the dirty scan must not be disposed and have its checkouts deleted under it.
    if (sessions.get(record.id)?.isBusy()) throw new SessionError("conflict", "Wait for the current message to finish", false);
    await disposeSession(record.id);

    const copies = record.members.map((member, index) => {
      const parent = parents[index];
      if (parent === undefined) throw new SessionError("not_found", "Unknown repo", false);
      return { member, parent };
    });
    let remaining = [...record.members];
    for (const [index, { member, parent }] of copies.entries()) {
      if (isDirectory(member.path)) {
        try {
          await deleteCheckout(parent.path, member.path, undefined, worktrees.dir());
        } catch (error) {
          // Git failed part way. Keep the copies that are still there, so the next Remove can finish.
          if (remaining.length < record.members.length) worktrees.replace({ ...record, members: remaining });
          throw forRepo(member.parentName, error);
        }
      }
      remaining = record.members.slice(index + 1);
    }
    try {
      rmdirSync(record.path);
    } catch {
      // A file left in the group folder keeps it. Never delete recursively.
    }
    worktrees.remove(record.id);
    try {
      store.writeChat(record.path, EMPTY_CHAT);
    } catch {
      // The checkouts are gone. A leftover chat file is unused because the id is gone.
    }
  }

  async function removeInPlace(record: GroupRecord): Promise<void> {
    const scanned = store.listRepos(chosenFolder());
    if (groupParents(record, scanned) === undefined) throw new SessionError("not_found", "Unknown repo", false);
    const session = sessions.get(record.id);
    if (session?.isBusy()) throw new SessionError("conflict", "Wait for the current message to finish", false);
    await disposeSession(record.id);
    try {
      rmdirSync(record.path);
    } catch {
      // A file left in the container keeps it. Never delete recursively. Never touch the real checkouts.
    }
    worktrees.remove(record.id);
    try {
      store.writeChat(record.path, EMPTY_CHAT);
    } catch {
      // The container may already be gone. A leftover chat file is unused because the id is gone.
    }
  }

  function startAgent(agentId: string): { name: string; label: string } {
    const agents = requireAgents();
    const root = workspaceRoot();
    const record = agents.addChat(agentId, root);
    return { name: record.id, label: agents.chatLabel(record) };
  }

  async function runRepoChat(repo: string, prompt: string, callerName?: string, branch?: string): Promise<string> {
    const text = delegatedText(prompt, "repo");
    // listRepos names only. A worktree id or an agc_ id is not in that list, so this throws not_found
    // before send, which would otherwise accept a worktree.
    const record = workspaceRepo(repo);
    if (branch !== undefined) {
      const parsed = BranchNameSchema.safeParse(branch);
      if (!parsed.success) throw new SessionError("invalid_input", "Bad branch", false);
      if (busyCount() >= MAX_BUSY_REPOS) throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
      const made = await addWorktree(repo, parsed.data, true, { base: "default", reuse: true, fromAgent: true });
      options.emit({ type: "chat.opened", repo: made.name });
      if (callerName !== undefined) {
        if (calledBy.has(made.name)) throw new SessionError("conflict", busyRepoMessage(made.name), false);
        calledBy.set(made.name, callerName);
      }
      try {
        const started = await send(made.name, text);
        const session = sessions.get(made.name);
        if (session === undefined) throw new SessionError("not_ready", "That chat is gone", false);
        const settled = session.whenSettled(started.runId);
        const watch = setInterval(() => {
          if (session.state().state !== "awaitingAnswer") return;
          const caller = callerName === undefined ? undefined : sessions.get(callerName);
          const tool = caller?.lastTool() ?? null;
          if (callerName === undefined || tool === null) return;
          options.emit({
            type: "chat.tool",
            repo: callerName,
            runId: tool.runId,
            toolCallId: tool.toolCallId,
            name: tool.name,
            status: "running",
            summary: `waiting for your answer in ${labelOf(made.name)}`,
          });
        }, 500);
        let reply: string;
        try {
          reply = settledReply(await settled, "repo");
        } finally {
          clearInterval(watch);
        }
        return `Worktree chat ${made.name} (${made.label}).\n\n${reply}`;
      } catch (error) {
        const failure = asSession(error);
        throw new SessionError(failure.code, `Worktree chat ${made.name} was made and stays open: ${failure.message}`, false);
      } finally {
        if (callerName !== undefined && calledBy.get(made.name) === callerName) calledBy.delete(made.name);
      }
    }
    // Remember who is waiting on this repo chat, so ask_agent can see the whole chain.
    // A second caller must not replace the first: its send would then fail and its finally would
    // drop the first caller's link while that call is still waiting.
    if (callerName !== undefined) {
      if (calledBy.has(record.name)) throw new SessionError("conflict", busyRepoMessage(record.name), false);
      calledBy.set(record.name, callerName);
    }
    try {
      const started = await send(record.name, text);
      if (callerName !== undefined) {
        try {
          agentRepos.add(workspaceRoot(), record.name);
        } catch {
          // The send was accepted. The reply still goes back. A later clear_repo_chat refuses until the mark is saved.
        }
      }
      const session = sessions.get(record.name);
      if (session === undefined) throw new SessionError("not_ready", "That chat is gone", false);
      const settled = session.whenSettled(started.runId);
      const watch = setInterval(() => {
        if (session.state().state !== "awaitingAnswer") return;
        const caller = callerName === undefined ? undefined : sessions.get(callerName);
        const tool = caller?.lastTool() ?? null;
        if (callerName === undefined || tool === null) return;
        options.emit({
          type: "chat.tool",
          repo: callerName,
          runId: tool.runId,
          toolCallId: tool.toolCallId,
          name: tool.name,
          status: "running",
          summary: `waiting for your answer in ${labelOf(record.name)}`,
        });
      }, 500);
      try {
        return settledReply(await settled, "repo");
      } finally {
        clearInterval(watch);
      }
    } finally {
      if (callerName !== undefined && calledBy.get(record.name) === callerName) calledBy.delete(record.name);
    }
  }

  async function runAgentChat(callerName: string, agentName: string, prompt: string): Promise<string> {
    const text = delegatedText(prompt, "agent");
    const agents = requireAgents();
    const root = workspaceRoot();
    const all = agents.list();
    const wanted = agentName.trim().toLowerCase();
    const target = all.find((agent) => agent.name.toLowerCase() === wanted);
    if (target === undefined) {
      const names = all.map((agent) => agent.name).join(", ");
      throw new SessionError("not_found", `No agent is named "${agentName.trim()}". Agents: ${names === "" ? "none" : names}.`, false);
    }
    // Walk up the chats that are waiting on each other. The caller is the first one.
    const chain = callChain(agents, callerName);
    if (chain.agentIds.includes(target.id)) {
      throw new SessionError("conflict", `${target.name} is already waiting on this call chain.`, false);
    }
    if (chain.depth >= MAX_CALL_DEPTH) {
      throw new SessionError("conflict", "Agents are nested too deep.", false);
    }
    // A new chat of that agent every time: the same as pressing Start. It is never an existing chat.
    const record = agents.addChat(target.id, root);
    calledBy.set(record.id, callerName);
    try {
      let started: Awaited<ReturnType<typeof send>>;
      try {
        started = await send(record.id, askFrom(agents, callerName, text));
      } catch (error) {
        // Refused or failed before the run was accepted (the cap, a missing key, a failed send).
        // send may already have written the user message and left an idle session. Drop both.
        const live = sessions.get(record.id);
        if (live !== undefined) {
          sessions.delete(record.id);
          releaseCaller(record.id);
          await live.dispose().catch(() => undefined);
        }
        discardAgentChat(agents, record);
        // The record was visible to repos() from addChat until now. Reload so that row does not stay.
        options.emit({ type: "chat.opened", repo: record.id });
        throw error;
      }
      // The run has begun and the row is in flow:repos.list. Tell the window to reload the list.
      options.emit({ type: "chat.opened", repo: record.id });
      const session = sessions.get(record.id);
      if (session === undefined) throw new SessionError("not_ready", "That chat is gone", false);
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
    if (busyCount() >= MAX_BUSY_REPOS)
      throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
    if (branch === null) {
      try {
        refuseIfMembersLocked(repos, repos.map((name) => workspaceRepo(name).path));
      } catch (error) {
        const failure = asSession(error);
        throw new SessionError(
          failure.code,
          `${failure.message} Wait, or pass branch to run in a new worktree group.`,
          false,
        );
      }
    }
    // Without branch: in-place on the current checkouts. With branch: the worktree group path.
    const made = branch === null ? await addInPlaceGroup(repos, true) : await addWorktreeGroup(repos, branch, true);
    // The record is saved and the row is in flow:repos.list. Tell the window to reload the list.
    options.emit({ type: "chat.opened", repo: made.name });
    // So the ask_agent chain and loop checks see the group chat while this call waits.
    calledBy.set(made.name, callerName);
    try {
      // If this is refused (the cap filled in between), the group stays as a normal row. Nothing is deleted.
      const started = await send(made.name, text);
      const session = sessions.get(made.name);
      if (session === undefined)
        throw new SessionError("not_ready", "That chat is gone", false);
      const settled = session.whenSettled(started.runId);
      const watch = setInterval(() => {
        if (session.state().state !== "awaitingAnswer") return;
        const caller = sessions.get(callerName);
        const tool = caller?.lastTool() ?? null;
        if (tool === null) return;
        options.emit({
          type: "chat.tool",
          repo: callerName,
          runId: tool.runId,
          toolCallId: tool.toolCallId,
          name: tool.name,
          status: "running",
          summary: `waiting for your answer in ${labelOf(made.name)}`,
        });
      }, 500);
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
      const failure = asSession(error);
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
    await removeWorktree(id);
    options.emit({ type: "chat.removed", repo: id });
    if (record.inPlace === true) return `Multi-repo chat ${id} removed. The repos are unchanged.`;
    return `Group chat ${id} removed. The branch "${record.branch}" and its commits stay in each repo.`;
  }

  async function removeWorktreeChat(worktree: string): Promise<string> {
    const id = worktree.trim();
    const record = worktrees.get(id);
    if (record === null) throw new SessionError("not_found", "That worktree is already gone.", false);
    if (record.members !== undefined) {
      throw new SessionError("invalid_input", "That id is a group. Use remove_group.", false);
    }
    if (record.fromAgent !== true) {
      throw new SessionError("not_found", "run_repo did not make that worktree, so it is not removed.", false);
    }
    await removeWorktree(id);
    options.emit({ type: "chat.removed", repo: id });
    return `Worktree chat ${id} removed. The branch "${record.branch}" and its commits stay.`;
  }

  async function clearRepoChat(repo: string): Promise<string> {
    // listRepos names only. A worktree id or an agc_ id is not in that list, so it fails with not_found.
    const record = workspaceRepo(repo.trim());
    const root = workspaceRoot();
    if (!agentRepos.has(root, record.name)) {
      throw new SessionError(
        "not_found",
        `You have not sent work to ${record.name} with run_repo, so its chat is not cleared.`,
        false,
      );
    }
    // The same erase as Remove on a repo row. A running chat refuses with conflict.
    // reset also drops the agent-repos.json mark, so a later window Remove does the same.
    await reset(record.name);
    options.emit({ type: "chat.removed", repo: record.name });
    return `The ${record.name} chat was cleared. Its files and branches are unchanged.`;
  }

  async function closeAgentChat(name: string): Promise<void> {
    const agents = requireAgents();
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
    const agents = requireAgents();
    agentRecord(name);
    const record = agents.setChatClosed(name, false);
    return { name: record.id, label: agents.chatLabel(record) };
  }

  async function deleteAgentChat(name: string): Promise<void> {
    const agents = requireAgents();
    const record = agentRecord(name);
    if (!record.archived) throw new SessionError("conflict", "Close the chat before you delete it", false);
    await disposeIdleSession(name);
    discardAgentChat(agents, record);
  }

  function agentChats(agentId: string): AgentChatSummary[] {
    const agents = requireAgents();
    agents.read(agentId); // not_found when the agent was deleted
    const root = workspaceRoot();
    return agents
      .listChats(root, "all")
      .filter((record) => record.agentId === agentId)
      .map((record) => summarizeAgentChat(agents, record))
      .sort((a, b) => (b.lastAt ?? b.startedAt).localeCompare(a.lastAt ?? a.startedAt))
      .slice(0, PAST_CHATS_MAX);
  }

  function deleteAgent(agentId: string): void {
    const agents = requireAgents();
    const closed = agents.chatsOf(agentId).filter((record) => record.archived);
    agents.remove(agentId); // not_found when it is already gone, before anything else is deleted
    for (const record of closed) discardAgentChat(agents, record);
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
    for (const name of sessions.keys()) releaseCaller(name);
    const closing = [...sessions.values()].map((session) => session.shutdown());
    await Promise.race([Promise.all(closing), new Promise<void>((resolvePromise) => setTimeout(resolvePromise, 3_000))]);
    dropBuilderFiles();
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
    addWorktreeGroup: (names, branch) => addWorktreeGroup(names, branch),
    addInPlaceGroup: (names, fromAgent) => addInPlaceGroup(names, fromAgent),
    removeWorktree,
    cleanupScan,
    cleanup,
    startAgent,
    startBuilder,
    discardBuilder,
    setBuilderModel,
    runRepoChat,
    runAgentChat,
    runGroupChat,
    removeGroupChat,
    removeWorktreeChat,
    clearRepoChat,
    closeAgentChat,
    reopenAgentChat,
    deleteAgentChat,
    agentChats,
    deleteAgent,
    history,
    state,
    answer,
    skip,
    repoPath: (name) => resolve(name).path,
    chatCheckouts,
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

function delegatedText(prompt: string, what: string): string {
  const text = prompt.trim();
  if (text === "") throw new SessionError("invalid_input", `Write a message for the ${what}.`, false);
  if (text.length > DELEGATE_PROMPT_MAX) {
    throw new SessionError("invalid_input", `Use at most ${DELEGATE_PROMPT_MAX} characters.`, false);
  }
  return text;
}

function settledReply(settled: RunSettlement, what: "repo" | "agent"): string {
  const rest = what === "repo" ? "The repo chat has the rest." : "The agent's chat has the rest.";
  const failed = what === "repo" ? "The repo chat failed" : "The agent failed";
  const stopped = what === "repo" ? "The repo chat was stopped." : "The agent was stopped.";
  const body = settled.text.length > 20_000 ? `${settled.text.slice(0, 20_000)}\n… ${rest}` : settled.text;
  if (settled.status === "error") throw new SessionError("agent_error", settled.message ?? failed, false);
  if (settled.status === "stopped") return body === "" ? stopped : `${body}\n\n${stopped}`;
  return body;
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== "") return error.message.slice(0, 400);
  return "Something went wrong";
}
