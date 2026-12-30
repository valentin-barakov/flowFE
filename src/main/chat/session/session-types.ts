// The shapes one chat session is made of. No logic here.
import type { ContextMeter } from "../../../shared/context.js";
import type {
  AgentMode,
  Answers,
  ChatStateName,
  FlowEvent,
  Message,
  PendingQuestion,
} from "../../../shared/ipc.js";
import type {
  QuestionRejected,
  Question,
  AskRequest,
} from "../../../shared/questions.js";
import type { RulesSkills } from "../../instructions/rules-skills-service.js";
import type { SettingsStore } from "../../store/settings-store.js";
import type { AgentService } from "../agent/types.js";
import type { SeedMessage } from "../../../shared/prompt-lines.js";
import type { ProviderId } from "../../../shared/providers.js";

export type Pending = {
  questionId: string;
  title?: string;
  questions: Question[];
  /** SDK tool call id, kept with the question for logs. */
  toolCallId?: string;
  resolve: (result: string) => void;
  reject: (error: QuestionRejected) => void;
};

export type RunSettlement = {
  status: "done" | "stopped" | "error";
  text: string;
  /** Set when status is "error": the message settle already reported. */
  message?: string;
};

export type RunRecord = {
  id: string;
  agentMessageId: string;
  generation: number;
  settled: boolean;
  abandoned: boolean;
  text: string;
  /** Length of `text` when each tool call first appeared, keyed by tool call id. */
  toolOffsets: Map<string, number>;
  /** Prompt size plus tokens streamed since that prompt. */
  meter: ContextMeter;
  /** The window the percent is counted against: the reported one, or the default. */
  contextWindow: number;
  /** Last count written to the chat file. */
  persisted: number | null;
  /** Last percent sent to the glass, so token chunks only repaint when it changes. */
  shownPercent: number;
  outcome?: RunSettlement;
};

export type AgentBinding = {
  /** The `agc_` or `bld_` id. It names the chat file. */
  chatId: string;
  /** Forces the agent mode for this chat. Absent means the app's mode. */
  mode?: AgentMode;
  /** Builds the full prompt. Throws SessionError("not_found") when the agent was deleted. */
  prompt(text: string, seed: readonly SeedMessage[] | null): string;
  /** The agent's own model id, or null for "use the global model". Throws SessionError("not_found") when the agent was deleted. */
  model(): string | null;
};

export type RepoSessionOptions = {
  repoName: string;
  repoPath: string;
  /** The provider this session's agent service was built for. It never changes. */
  provider: ProviderId;
  /** Extra workspace folders, for a group chat. `repoPath` stays the working directory. */
  dirs?: readonly string[];
  store: SettingsStore;
  agents: AgentService;
  files: Pick<RulesSkills, "seenDirty" | "clearDirty">;
  emit: (event: FlowEvent) => void;
  agent?: AgentBinding;
  /** Extra prompt lines for a repo chat: the workspace folder's skills and rules, and the skills `text` names. Called on every send. */
  shared?: (text: string) => readonly string[];
};

/** `FlowEvent` already requires `repo`. Call sites build the rest; the session wrapper sets it. */
type OmitKey<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type EventWithoutRepo = OmitKey<FlowEvent, "repo">;

export type RepoSession = {
  path(): string;
  provider(): ProviderId;
  isBusy(): boolean;
  reset(): Promise<void>;
  /** `model` is the chat's own model from now on: an id, null for the default, absent for no change. */
  send(text: string, model?: string | null): Promise<{
    runId: string;
    userMessageId: string;
    agentMessageId: string;
    restored: boolean;
  }>;
  stop(): Promise<void>;
  ask(request: AskRequest): Promise<string>;
  answer(questionId: string, answers: Answers): void;
  skip(questionId: string): void;
  history(): { messages: Message[]; contextTokens: number | null; contextWindow: number | null };
  state(): {
    state: ChatStateName;
    runId?: string;
    instructionsPending: boolean;
    pendingQuestion?: PendingQuestion;
  };
  dispose(): Promise<void>;
  shutdown(): Promise<void>;
  whenSettled(runId: string): Promise<RunSettlement>;
  lastTool(): { runId: string; toolCallId: string; name: string } | null;
};
