// The session manager's public type, its options, and the records and constants its modules share. No state.
import type { AgentChatSummary } from "../../../shared/custom-agents.js";
import type {
  InstructionKind,
  InstructionTarget,
  InstructionTool,
} from "../../../shared/instruction-draft.js";
import type {
  ChatStateName,
  FlowEvent,
  Message,
  PendingQuestion,
  RepoListItem,
  Settings,
} from "../../../shared/ipc.js";
import type { ProviderId } from "../../../shared/providers.js";
import type { Answers, AskUser } from "../../../shared/questions.js";
import type { SkillMenuItem } from "../../../shared/skill-command.js";
import type { InstructionIndex } from "../../instructions/instruction-index.js";
import type { RulesSkills } from "../../instructions/rules-skills-service.js";
import type { AgentRepoStore } from "../../store/agent-repo-store.js";
import type { CustomAgentStore } from "../../store/agent-store.js";
import { EMPTY_CHAT, type RepoRecord, type SettingsPatch, type SettingsStore } from "../../store/settings-store.js";
import type {
  WorktreeMember,
  WorktreeRecord,
  WorktreeStore,
} from "../../store/worktree-store.js";
import type { AgentService } from "../agent/types.js";
import type { GroupLayout } from "../prompts/prompt.js";
import type { Delegates } from "../tools/types.js";

/** Agent chats and builder chats never report dirty rules: the marker is per workspace root and is shared with the default chat. */
export const NO_DIRTY: Pick<RulesSkills, "seenDirty" | "clearDirty"> = {
  seenDirty: () => 0,
  clearDirty: () => {},
};

export { EMPTY_CHAT };

/** The chain of calls is at most this many chats long, the first caller included. */
export const MAX_CALL_DEPTH = 4;

/** At most this many builder chats are open at once. */
export const MAX_BUILDERS = 4;

export type SessionManager = {
  view(): Settings;
  save(partial: SettingsPatch): Promise<Settings>;
  setKey(key: string, provider?: ProviderId): Promise<void>;
  clearKey(provider?: ProviderId): Promise<void>;
  listModels(provider?: ProviderId): Promise<{ id: string; label: string }[]>;
  repos(): RepoListItem[];
  /** The skills the composer offers after `/`. No chats means the workspace's and the user's. */
  skillMenu(chats: readonly string[], provider?: ProviderId): SkillMenuItem[];
  send(
    repo: string,
    text: string,
    provider?: ProviderId,
    model?: string | null,
  ): Promise<{
    runId: string;
    userMessageId: string;
    agentMessageId: string;
    restored: boolean;
    provider: ProviderId;
  }>;
  stop(repo: string): Promise<void>;
  reset(repo: string): Promise<void>;
  branches(repo: string): Promise<{
    head: string | null;
    branches: { name: string; checkedOut: boolean }[];
  }>;
  addWorktree(
    repo: string,
    branch: string,
    create: boolean,
    options?: {
      base?: "head" | "default";
      reuse?: boolean;
      fromAgent?: boolean;
    },
  ): Promise<{ name: string; label: string }>;
  /** Creates one worktree per repo on a new branch cut from each repo's fetched default branch. Fails with nothing left behind. */
  addWorktreeGroup(
    repos: string[],
    branch: string,
  ): Promise<{ name: string; label: string }>;
  addInPlaceGroup(
    repos: string[],
    fromAgent?: boolean,
  ): Promise<{ name: string; label: string }>;
  removeWorktree(repo: string): Promise<void>;
  cleanupScan(): Promise<{
    candidates: { id: string; label: string; hasHistory: boolean }[];
  }>;
  cleanup(
    ids: string[],
  ): Promise<{ removed: string[]; kept: { id: string; reason: string }[] }>;
  startAgent(agentId: string): { name: string; label: string };
  /** Sends into one repo's existing chat and resolves with that agent's reply. Custom agent chats call this through run_repo. */
  runRepoChat(
    repo: string,
    prompt: string,
    callerName?: string,
    branch?: string,
  ): Promise<string>;
  /** Opens a new chat of a custom agent, sends into it, waits, and resolves with its reply. Every chat calls this through ask_agent. The new chat stays open. */
  runAgentChat(
    callerName: string,
    agentName: string,
    prompt: string,
  ): Promise<string>;
  /** Makes an in-place chat, or a group worktree when branch is set, sends the task into its chat, waits, and resolves with its id and reply. Custom agent chats call this through run_group. The chat stays open. */
  runGroupChat(
    callerName: string,
    repos: string[],
    branch: string | null,
    prompt: string,
  ): Promise<string>;
  /** Removes a group that run_group made. Refused while it runs and while any copy is dirty. The branches stay. */
  removeGroupChat(group: string): Promise<string>;
  /** Removes a single worktree that run_repo made with a branch. Refused while it runs and while the checkout is dirty. The branch stays. */
  removeWorktreeChat(worktree: string): Promise<string>;
  /** Erases the conversation of a repo chat that run_repo reached from an agent chat. Refused while it runs. */
  clearRepoChat(repo: string): Promise<string>;
  /**
   * Opens a builder chat for one repo. It has no row and is gone when it is discarded or the app closes.
   * With `edit` it changes that saved file, and `not_found` means the file is not there.
   * `tool` picks the tree it writes. Absent means Cursor.
   */
  startBuilder(
    repo: string,
    kind: InstructionKind,
    edit?: InstructionTarget,
    tool?: InstructionTool,
  ): { name: string };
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
  history(repo: string): { messages: Message[]; contextTokens: number | null; contextWindow: number | null };
  state(repo: string): {
    state: ChatStateName;
    runId?: string;
    instructionsPending: boolean;
    pendingQuestion?: PendingQuestion;
  };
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
export type BuilderRecord = {
  repoPath: string;
  root: string;
  kind: InstructionKind;
  /** Whose files the builder writes. */
  tool: InstructionTool;
  /** The saved file this builder changes, or null when it writes a new one. */
  edit: InstructionTarget | null;
  /** null means the app model. */ model: string | null;
};

/** A worktree record that covers several repos. */
export type GroupRecord = WorktreeRecord & { members: WorktreeMember[] };

/** What `resolve` returns: the repo record, plus the layout when the chat is a group. */
export type Resolved = RepoRecord & { group?: GroupLayout };

export function isGroup(record: WorktreeRecord): record is GroupRecord {
  return record.members !== undefined;
}

export type ManagerOptions = {
  store: SettingsStore;
  worktrees: WorktreeStore;
  agentRepos?: AgentRepoStore;
  files: Pick<RulesSkills, "seenDirty" | "clearDirty">;
  emit: (event: FlowEvent) => void;
  listModels(provider: ProviderId, apiKey: string): Promise<{ id: string; label: string }[]>;
  // A function of one argument still fits, so the existing checks stay as they are.
  createAgents(ask: AskUser, delegates: Delegates | undefined, provider: ProviderId): AgentService;
  customAgents?: CustomAgentStore;
  /** Builds the workspace's instruction index for repo prompts. */
  index?: (root: string, tools: readonly InstructionTool[]) => InstructionIndex;
  /** The folder picked for saved PR reviews, or null. Read on every send. */
  reviewsDir?: () => string | null;
};
