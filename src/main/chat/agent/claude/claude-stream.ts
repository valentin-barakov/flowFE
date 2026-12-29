// Turns one Claude Code run into Mango events. claude-agent-service.ts owns the query, resume, and cancel.
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { Subagent } from "../../../../shared/ipc.js";
import { isTask } from "../../../../shared/task.js";
import { normalizeToolName } from "../../../../shared/tool-name.js";
import { AgentCallError, Cancelled } from "../errors.js";
import { delegateLabel, proposalLabel, taskActivity, taskFields, toolDetail } from "../tool-summary.js";
import type { AgentStreamEvent } from "../types.js";
import { NOT_SIGNED_IN } from "./claude-env.js";
import { mangoToolName } from "./claude-tool-names.js";

/** What `init.apiKeySource` says for a login. "none" is the usual value: no key is in use. */
const LOGIN_SOURCES: ReadonlySet<string> = new Set(["none", "oauth", "/login managed key"]);

export type ClaudeOutcome =
  | { status: "end"; text: string }
  | { status: "stopped" }
  | { status: "error"; message: string; retryable: boolean };

export type StreamState = {
  /** Everything the main agent said in this run. It is the answer of a side agent and the plan when ExitPlanMode has no text. */
  text: string;
  /** Assistant message ids whose text already arrived as stream events. */
  streamed: Set<string>;
  /** The text of the model message that is streaming now. A new `message_start` empties it. */
  messageText: string;
  /** The text of the last main-agent message that had text. The plan when ExitPlanMode carries none. */
  lastMessage: string;
  /** Tool call id to the Mango name and the arguments, so the result can be labelled like the start. */
  started: Map<string, { name: string; input: unknown }>;
  finished: Set<string>;
  authFailed: boolean;
  retryable: boolean;
  /** Set when Claude Code uses a key instead of the login. The run is stopped with this message. */
  credentialProblem: string | null;
  /** The model id the main agent answered with. It picks the right row of `result.modelUsage`. */
  model: string | null;
};

export function createStreamState(): StreamState {
  return {
    text: "",
    messageText: "",
    lastMessage: "",
    streamed: new Set(),
    started: new Map(),
    finished: new Set(),
    authFailed: false,
    retryable: false,
    credentialProblem: null,
    model: null,
  };
}

type Block = { type?: unknown; id?: unknown; name?: unknown; input?: unknown; text?: unknown; tool_use_id?: unknown; is_error?: unknown };

export function translateMessage(
  message: SDKMessage,
  state: StreamState,
  cwd: string,
  emit: (event: AgentStreamEvent) => void,
): void {
  if (message.type === "stream_event") {
    if (message.parent_tool_use_id !== null) return;
    const event = message.event as { type?: string; message?: { id?: string }; delta?: { type?: string; text?: string } };
    if (event.type === "message_start") {
      state.messageText = "";
      if (typeof event.message?.id === "string") state.streamed.add(event.message.id);
    }
    if (event.type === "content_block_delta" && event.delta?.type === "text_delta" && typeof event.delta.text === "string" && event.delta.text !== "") {
      state.text += event.delta.text;
      state.messageText += event.delta.text;
      state.lastMessage = state.messageText;
      emit({ type: "delta", text: event.delta.text });
    }
    return;
  }
  if (message.type === "assistant") {
    if (message.parent_tool_use_id !== null) {
      subagentLines(state, message.parent_tool_use_id, message.message.content, cwd, emit);
      return;
    }
    // Claude Code writes its own error text as a message of the model "<synthetic>".
    if (typeof message.message.model === "string" && !message.message.model.startsWith("<")) state.model = message.message.model;
    if (message.error === "authentication_failed") state.authFailed = true;
    if (message.error === "rate_limit" || message.error === "overloaded" || message.error === "server_error") state.retryable = true;
    // A message with `error` is Claude Code's own error text. The banner shows it, so it is not chat text.
    const skipText = state.streamed.has(message.message.id) || message.error !== undefined;
    for (const block of blocksOf(message.message.content)) {
      if (block.type === "text" && typeof block.text === "string" && block.text !== "" && !skipText) {
        state.text += block.text;
        state.lastMessage = block.text;
        emit({ type: "delta", text: block.text });
      }
      if (block.type === "tool_use" && typeof block.id === "string" && typeof block.name === "string") {
        startTool(state, block.id, block.name, block.input, cwd, emit);
      }
    }
    const inputTokens = promptTokens(message.message.usage);
    if (inputTokens !== null) emit({ type: "usage", inputTokens });
    return;
  }
  if (message.type === "user") {
    if ("isReplay" in message || message.parent_tool_use_id !== null) return;
    for (const block of blocksOf(message.message.content)) {
      if (block.type === "tool_result" && typeof block.tool_use_id === "string") {
        finishTool(state, block.tool_use_id, block.is_error === true, cwd, emit);
      }
    }
    return;
  }
  if (message.type !== "system") return;
  if (message.subtype === "init") {
    if (typeof message.model === "string") state.model = message.model;
    // A Mac with no login also reports "none". That run fails later with authentication_failed.
    if (!LOGIN_SOURCES.has(message.apiKeySource)) {
      state.credentialProblem =
        "Claude Code is using an API key instead of your login. Remove apiKeyHelper or ANTHROPIC_API_KEY from ~/.claude/settings.json and from this repo's .claude settings, then try again.";
    }
    return;
  }
  if (message.subtype === "compact_boundary") {
    emit({ type: "contextReset" });
    return;
  }
  if (message.subtype === "task_started" && message.tool_use_id !== undefined) {
    cardLine(state, message.tool_use_id, "Thinking", emit);
  }
}

/** The live line of a subagent card, from the subagent's own tool calls: `Read src/a.ts`, as on a Cursor card. */
function subagentLines(
  state: StreamState,
  id: string,
  content: unknown,
  cwd: string,
  emit: (event: AgentStreamEvent) => void,
): void {
  for (const block of blocksOf(content)) {
    if (block.type !== "tool_use" || typeof block.name !== "string") continue;
    const toolCall = { type: mangoToolName(block.name), args: block.input };
    const next = taskActivity({ type: "tool-call-delta", callId: id, taskUpdate: { type: "tool-call-started", toolCall } }, cwd);
    if (next !== null) cardLine(state, id, next.line, emit);
  }
}

/** Only a running subagent has a card. A shell command also sends `task_started`, and it keeps its own row. */
function cardLine(state: StreamState, id: string, activity: string, emit: (event: AgentStreamEvent) => void): void {
  const begun = state.started.get(id);
  if (begun === undefined || !isTask(begun.name) || state.finished.has(id)) return;
  emit({ type: "tool", toolCallId: id, name: "task", status: "running", summary: "", subagent: { activity } });
}

function blocksOf(content: unknown): Block[] {
  if (!Array.isArray(content)) return [];
  return content.filter((item): item is Block => typeof item === "object" && item !== null);
}

/**
 * The context window of the main agent's model. `modelUsage` also has a row for each model a subagent or a helper
 * used, so only the rows of `model` count. A `[1m]` suffix is not part of the id. With two sizes left the smaller one
 * is used: a glass that reads low is safer than one that reads high. No match keeps the window the chat has.
 */
export function windowTokens(modelUsage: unknown, model: string | null): number | null {
  if (model === null || typeof modelUsage !== "object" || modelUsage === null) return null;
  const wanted = bareModel(model);
  const sizes = Object.entries(modelUsage).flatMap(([id, row]: [string, unknown]) => {
    if (typeof row !== "object" || row === null) return [];
    const { canonicalModel, contextWindow } = row as { canonicalModel?: unknown; contextWindow?: unknown };
    if (bareModel(id) !== wanted && canonicalModel !== wanted) return [];
    return typeof contextWindow === "number" && Number.isInteger(contextWindow) && contextWindow > 0 ? [contextWindow] : [];
  });
  return sizes.length === 0 ? null : Math.min(...sizes);
}

function bareModel(id: string): string {
  return id.replace(/\[[^\]]*\]$/, "");
}

/** The prompt the last main-agent call read: new input plus what came from the cache. */
function promptTokens(usage: unknown): number | null {
  if (typeof usage !== "object" || usage === null) return null;
  const record = usage as Record<string, unknown>;
  const sum = [record.input_tokens, record.cache_read_input_tokens, record.cache_creation_input_tokens]
    .map((value) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0))
    .reduce((total, value) => total + value, 0);
  return sum > 0 ? Math.floor(sum) : null;
}

function startTool(
  state: StreamState,
  id: string,
  rawName: string,
  input: unknown,
  cwd: string,
  emit: (event: AgentStreamEvent) => void,
): void {
  if (state.started.has(id)) return;
  const name = mangoToolName(rawName);
  state.started.set(id, { name, input });
  const event = toolEvent(id, name, input, "running", cwd);
  if (event !== null) emit(event);
}

function finishTool(state: StreamState, id: string, failed: boolean, cwd: string, emit: (event: AgentStreamEvent) => void): void {
  const begun = state.started.get(id);
  if (begun === undefined) return;
  if (isTask(begun.name)) state.finished.add(id);
  const event = toolEvent(id, begun.name, begun.input, failed ? "error" : "ok", cwd);
  if (event !== null) emit(event);
}

function toolEvent(
  id: string,
  name: string,
  input: unknown,
  status: "running" | "ok" | "error",
  cwd: string,
): AgentStreamEvent | null {
  // The question card is how the question is shown. The plan card comes from the permission gate.
  if (normalizeToolName(name) === "ask_user_question" || name === "create_plan") return null;
  const task = isTask(name) ? taskFields(input) : null;
  const summary = sideSummary(name) ?? proposalLabel(name, input) ?? delegateLabel(name, input) ?? task?.description ?? toolDetail(input, cwd, name);
  const subagent: Subagent | null =
    task === null ? null : { description: task.description, ...(task.model === undefined ? {} : { model: task.model }) };
  return { type: "tool", toolCallId: id, name, status, summary, ...(subagent === null ? {} : { subagent }) };
}

function sideSummary(name: string): string | null {
  const normalized = normalizeToolName(name);
  if (normalized === "run_review") return "Review on Sonnet";
  if (normalized === "run_architect") return "Plan on Sonnet";
  return null;
}

export type ConsumeContext = {
  cwd: string;
  abort: AbortController;
  isCancelRequested(): boolean;
  planShown(): boolean;
  onEvent: (event: AgentStreamEvent) => void;
};

export async function consumeClaude(
  stream: AsyncIterable<SDKMessage>,
  state: StreamState,
  ctx: ConsumeContext,
): Promise<ClaudeOutcome> {
  let result: Extract<SDKMessage, { type: "result" }> | null = null;
  let failure: { error: unknown } | null = null;
  try {
    for await (const message of stream) {
      // The run was stopped below. Read on until the process is gone: a `break` waits for that only 2 seconds.
      if (state.credentialProblem !== null) continue;
      if (message.type === "result") {
        result = message;
        const tokens = windowTokens(message.modelUsage, state.model);
        if (tokens !== null) ctx.onEvent({ type: "window", tokens });
        continue;
      }
      translateMessage(message, state, ctx.cwd, ctx.onEvent);
      if (state.credentialProblem !== null) ctx.abort.abort();
    }
  } catch (error) {
    failure = { error };
  }

  const fail = (code: "auth" | "agent_error", message: string, retryable: boolean): ClaudeOutcome => {
    ctx.onEvent({ type: "error", code, message, retryable });
    return { status: "error", message, retryable };
  };
  if (state.credentialProblem !== null) return fail("agent_error", state.credentialProblem, false);
  // The plan card was sent and the gate refused the call with `interrupt`. The SDK may end the stream with a
  // thrown error or an error result for that, so this check comes before the failure and result checks.
  if (ctx.planShown()) {
    ctx.onEvent({ type: "done", stopReason: "end" });
    return { status: "end", text: "" };
  }
  if (ctx.isCancelRequested() || ctx.abort.signal.aborted) {
    ctx.onEvent({ type: "done", stopReason: "stopped" });
    return { status: "stopped" };
  }
  // After an error result the SDK also throws. The result has the real text, so a thrown error counts only without one.
  if (failure !== null && result === null) {
    if (failure.error instanceof Cancelled) {
      ctx.onEvent({ type: "done", stopReason: "stopped" });
      return { status: "stopped" };
    }
    if (state.authFailed) return fail("auth", NOT_SIGNED_IN, false);
    const translated = translateClaude(failure.error);
    return fail(translated.code, translated.message, translated.retryable || state.retryable);
  }
  if (result === null) return fail("agent_error", "Claude Code stopped without a result", true);
  if (result.subtype === "success" && !result.is_error) {
    const reported = result.result.trim();
    ctx.onEvent({ type: "done", stopReason: "end" });
    return { status: "end", text: reported !== "" ? reported : state.text.trim() };
  }
  const detail = "result" in result && result.is_error ? result.result : "errors" in result ? result.errors.join("; ") : "";
  if (state.authFailed || looksLikeAuthFailure(detail)) return fail("auth", NOT_SIGNED_IN, false);
  return fail("agent_error", (detail.trim() === "" ? "The run failed" : detail).slice(0, 400), state.retryable);
}

export function translateClaude(error: unknown): AgentCallError {
  if (error instanceof AgentCallError) return error;
  if (error instanceof Cancelled) throw error;
  const message = (error instanceof Error && error.message.trim() !== "" ? error.message : "The agent failed").slice(0, 400);
  if (looksLikeAuthFailure(message)) return new AgentCallError("auth", NOT_SIGNED_IN, false);
  return new AgentCallError("agent_error", message, false);
}

function looksLikeAuthFailure(text: string): boolean {
  return /authentication_error|authentication_failed|not logged in|please run \/login|\b401\b/i.test(text);
}
