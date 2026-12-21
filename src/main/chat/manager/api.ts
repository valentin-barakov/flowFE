// The functions each manager module owns, as types. context.ts joins them into ctx.fn.
// Keeping them here (and not inferred from the factories) means no module imports another module.
import type { AgentChatSummary } from "../../../shared/custom-agents.js";
import type {
  InstructionDraft,
  InstructionKind,
} from "../../../shared/instruction-draft.js";
import type { Answers } from "../../../shared/questions.js";
import type {
  ChatStateName,
  Message,
  PendingQuestion,
  RepoListItem,
  Settings,
} from "../../../shared/ipc.js";
import type { ProviderId } from "../../../shared/providers.js";
import type {
  AgentChatRecord,
  CustomAgentStore,
} from "../../store/agent-store.js";
import type { RepoRecord, SettingsPatch } from "../../store/settings-store.js";
import type { WorktreeRecord } from "../../store/worktree-store.js";
import type { GroupLayout } from "../prompts/prompt.js";
import type { AgentBinding, RepoSession } from "../session/session-types.js";
import type { SessionError } from "../session/session-error.js";
import type { BuilderRecord, GroupRecord, Resolved } from "./types.js";

export type LocksApi = {
  anyBusy(): boolean;
  busyCount(): number;
  claimsOf(name: string): string[];
  lockedBy(name: string, claims: readonly string[]): string | null;
  refuseIfMembersLocked(
    memberNames: readonly string[],
    memberPaths: readonly string[],
  ): void;
  firstLockedMember(name: string, claims: readonly string[]): string | null;
};

export type ResolveApi = {
  chosenFolder(): string;
  workspaceRepo(name: string): RepoRecord;
  requireAgents(): CustomAgentStore;
  workspaceRoot(): string;
  agentChatPath(name: string): string;
  scannedParent(
    scanned: readonly RepoRecord[],
    name: string,
    repoPath: string,
  ): RepoRecord | undefined;
  groupParents(
    record: GroupRecord,
    scanned: readonly RepoRecord[],
  ): RepoRecord[] | undefined;
  groupFoldersExist(record: GroupRecord): boolean;
  groupLabel(parents: readonly RepoRecord[], branch: string): string;
  layoutOf(record: GroupRecord): GroupLayout;
  inPlaceLabel(parents: readonly RepoRecord[]): string;
  forRepo(label: string, error: unknown): SessionError;
  resolve(name: string): Resolved;
  chatCheckouts(name: string): { name: string; path: string }[];
  parentOf(name: string): RepoRecord;
  repoLabel(repo: RepoRecord): string;
  worktreeLabel(parent: RepoRecord, branch: string, many: boolean): string;
  freshId(): string;
  isDirectory(folder: string): boolean;
  asSession(error: unknown): SessionError;
};

export type SettingsApi = {
  view(): Settings;
  save(partial: SettingsPatch): Promise<Settings>;
  setKey(key: string, provider?: ProviderId): Promise<void>;
  clearKey(provider?: ProviderId): Promise<void>;
  listModels(provider?: ProviderId): Promise<{ id: string; label: string }[]>;
};

export type RepoListApi = {
  labelOf(name: string): string;
  hasOwnChat(name: string): boolean;
  agentModelOf(
    agents: CustomAgentStore,
    agentId: string,
  ): { agentModel?: string };
  rowFor(repo: RepoRecord, setupComplete: boolean): RepoListItem;
  repos(): RepoListItem[];
};

export type BuildersApi = {
  builderRecord(name: string): BuilderRecord;
  builderBinding(name: string, record: BuilderRecord): AgentBinding;
  publishDraft(name: string, draft: InstructionDraft): void;
  freshBuilderId(): string;
  startBuilder(repo: string, kind: InstructionKind): { name: string };
  discardBuilder(name: string): Promise<void>;
  setBuilderModel(name: string, model: string): void;
  dropBuilderFiles(): void;
};

export type AgentChatsApi = {
  agentBinding(name: string, root: string): AgentBinding;
  callChain(
    agents: CustomAgentStore,
    from: string,
  ): { agentIds: string[]; depth: number };
  releaseCaller(name: string): void;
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

export type SessionsApi = {
  sharedBlock(repoPath: string): string[];
  sessionFor(name: string): Promise<RepoSession>;
  existing(name: string): RepoSession | null;
  disposeSession(name: string): Promise<void>;
  disposeAll(): Promise<void>;
};

export type ChatOpsApi = {
  history(name: string): { messages: Message[]; contextTokens: number | null };
  state(name: string): {
    state: ChatStateName;
    runId?: string;
    instructionsPending: boolean;
    pendingQuestion?: PendingQuestion;
  };
  send(
    name: string,
    text: string,
  ): Promise<{
    runId: string;
    userMessageId: string;
    agentMessageId: string;
    restored: boolean;
  }>;
  stop(name: string): Promise<void>;
  reset(name: string): Promise<void>;
  forgetReachedRepo(name: string): void;
  answer(name: string, questionId: string, answers: Answers): void;
  skip(name: string, questionId: string): void;
  shutdown(): Promise<void>;
};

export type WorktreeOpsApi = {
  branches(name: string): Promise<{
    head: string | null;
    branches: { name: string; checkedOut: boolean }[];
  }>;
  addWorktree(
    name: string,
    branch: string,
    create: boolean,
    options?: {
      base?: "head" | "default";
      reuse?: boolean;
      fromAgent?: boolean;
    },
  ): Promise<{ name: string; label: string }>;
  removeWorktree(name: string): Promise<void>;
};

export type GroupOpsApi = {
  addWorktreeGroup(
    names: string[],
    branch: string,
    fromAgent?: boolean,
  ): Promise<{ name: string; label: string }>;
  addInPlaceGroup(
    names: string[],
    fromAgent?: boolean,
  ): Promise<{ name: string; label: string }>;
  undoGroup(
    made: readonly { parent: RepoRecord; dest: string }[],
    branch: string,
    groupDir: string,
  ): Promise<void>;
  removeGroup(record: GroupRecord): Promise<void>;
  removeInPlace(record: GroupRecord): Promise<void>;
};

export type CleanupApi = {
  cleanupScan(): Promise<{
    candidates: { id: string; label: string; hasHistory: boolean }[];
  }>;
  isUnchanged(record: WorktreeRecord): Promise<boolean>;
  cleanup(
    ids: string[],
  ): Promise<{ removed: string[]; kept: { id: string; reason: string }[] }>;
};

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

export type Bound = LocksApi &
  ResolveApi &
  SettingsApi &
  RepoListApi &
  BuildersApi &
  AgentChatsApi &
  SessionsApi &
  ChatOpsApi &
  WorktreeOpsApi &
  GroupOpsApi &
  CleanupApi &
  DelegationApi;
