// The contract between a chat session and an agent provider. No SDK import, no I/O.
// Every provider implements AgentService. The session and the manager only use these types.
import type { AgentMode, SideRole, Subagent } from "../../../shared/ipc.js";
import type { AskUser } from "../../../shared/questions.js";
import type { Delegates } from "../tools/types.js";

export type EnsureInput = {
  apiKey: string;
  modelId: string;
  cwd: string;
  /** Extra workspace folders for a group chat. `cwd` is their parent. Absent for every other chat. */
  dirs?: readonly string[];
  agentId: string | null;
  /** Skip the in-memory agent and Agent.resume so the next create reads the project files again. */
  fresh: boolean;
  mode: AgentMode;
};

export type AgentStreamEvent =
  | { type: "delta"; text: string }
  | {
      type: "tool";
      toolCallId: string;
      /** The name the window knows (`task`, `shell`, `edit`, ...). An adapter maps its SDK's own name before it emits. */
      name: string;
      status: "running" | "ok" | "error";
      summary: string;
      plan?: string;
      truncated?: boolean;
      subagent?: Subagent;
    }
  | { type: "done"; stopReason: "end" | "stopped" }
  | {
      type: "error";
      code: "auth" | "agent_error";
      message: string;
      retryable: boolean;
    }
  | { type: "usage"; inputTokens: number; calls?: number }
  | { type: "usage-delta"; tokens: number }
  /** The context window of the main agent's model, when the SDK reports one. */
  | { type: "window"; tokens: number }
  | { type: "contextReset" };

export type SideUpdate =
  | { type: "started"; role: SideRole }
  | { type: "delta"; text: string }
  | Extract<AgentStreamEvent, { type: "tool" }>
  | { type: "ended"; reason: "end" | "stopped" | "error"; message?: string };

export type SendInput = {
  apiKey: string;
  modelId: string;
  prompt: string;
  mode: AgentMode;
  onEvent: (event: AgentStreamEvent) => void;
  onSide: (event: SideUpdate) => void;
};

export type AgentService = {
  prepare(): void;
  listModels(apiKey: string): Promise<{ id: string; label: string }[]>;
  ensure(input: EnsureInput): Promise<{ agentId: string; restored: boolean }>;
  beginSend(input: SendInput): Promise<void>;
  cancel(): Promise<void>;
  dispose(): Promise<void>;
};

/** What a provider needs to build one agent: how to ask the user, and what the chat may delegate to. */
export type AgentHooks = { ask: AskUser } & Delegates;

/** What a provider's side agent needs to know about the chat that called it. */
export type SideContext = {
  apiKey: string;
  cwd: string;
  dirs: readonly string[];
  onSide: ((event: SideUpdate) => void) | null;
};
