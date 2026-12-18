// Turns one SDK run into Mango events. agent-service.ts owns create, send, and cancel.
import {
  AuthenticationError,
  CursorAgentError,
  type InteractionUpdate,
  type Run,
  type SDKMessage,
} from "@cursor/sdk";
import { PLAN_TEXT_MAX, type Subagent } from "../../shared/ipc.js";
import { isCreatePlan } from "../../shared/plan-markdown.js";
import { isTask } from "../../shared/task.js";
import { AgentCallError, Cancelled } from "./agent-errors.js";
import { commandLabel, proposalLabel, taskFields, toolDetail } from "./tool-summary.js";

export type AgentStreamEvent =
  | { type: "delta"; text: string }
  | {
      type: "tool";
      toolCallId: string;
      name: string;
      status: "running" | "ok" | "error";
      summary: string;
      plan?: string;
      truncated?: boolean;
      subagent?: Subagent;
      /** True for a run_command call. The executor writes its audit line. */
      command?: true;
    }
  | { type: "done"; stopReason: "end" | "stopped" }
  | { type: "error"; code: "auth" | "agent_error"; message: string; retryable: boolean }
  | { type: "usage"; inputTokens: number; calls?: number }
  | { type: "usage-delta"; tokens: number }
  | { type: "contextReset" };

type ConsumeResult =
  | { status: "end"; text: string }
  | { status: "stopped" }
  | { status: "error"; message: string; retryable: boolean };

const DEBUG_STARTED = Date.now();

/** Set FLOW_DEBUG_CONTEXT=1 to print every raw context reading while the glass is being tuned. */
export function debugContext(label: string, detail: Record<string, unknown>): void {
  if (process.env.FLOW_DEBUG_CONTEXT !== "1") return;
  console.log(`[context +${Date.now() - DEBUG_STARTED}ms] ${label}`, JSON.stringify(detail));
}

export async function consume(
  run: Run,
  secret: string,
  cwd: string,
  onEvent: (event: AgentStreamEvent) => void,
  activities: ReadonlyMap<string, string>,
  finished: Set<string>,
): Promise<ConsumeResult> {
  let accumulated = "";
  let thinkingCalls = 0;
  const toolCalls = new Set<string>();
  try {
    for await (const message of run.stream()) {
      if (message.type === "thinking" && typeof message.thinking_duration_ms === "number") thinkingCalls += 1;
      if (message.type === "tool_call") toolCalls.add(message.call_id);
      traceStream(message, thinkingCalls, toolCalls.size);
      emitMessage(message, accumulated, cwd, (next, event) => {
        accumulated = next;
        if (event?.type === "tool" && isTask(event.name) && event.status !== "running") finished.add(event.toolCallId);
        if (event?.type === "usage") {
          const calls = modelCallCount(thinkingCalls, toolCalls.size);
          onEvent(calls > 1 ? { ...event, calls } : event);
          return;
        }
        if (event) onEvent(event);
      }, activities);
    }
    const result = await run.wait();
    if (result.status === "cancelled") {
      onEvent({ type: "done", stopReason: "stopped" });
      return { status: "stopped" };
    }
    if (result.status === "error") {
      const message = scrub(result.error?.message ?? "The run failed", secret);
      onEvent({ type: "error", code: "agent_error", message, retryable: false });
      return { status: "error", message, retryable: false };
    }
    const reported = result.result?.trim() ?? "";
    const text = reported !== "" ? reported : accumulated.trim();
    onEvent({ type: "done", stopReason: "end" });
    return { status: "end", text };
  } catch (error) {
    if (error instanceof Cancelled) {
      onEvent({ type: "done", stopReason: "stopped" });
      return { status: "stopped" };
    }
    const failure = translate(error, secret);
    onEvent({ type: "error", code: failure.code, message: failure.message, retryable: failure.retryable });
    return { status: "error", message: failure.message, retryable: failure.retryable };
  }
}

/** Debug only: the order of model-call signals in the run stream, and the raw usage message. */
function traceStream(message: SDKMessage, thinkingCalls: number, toolCalls: number): void {
  if (process.env.FLOW_DEBUG_CONTEXT !== "1") return;
  if (message.type === "usage") {
    debugContext("usage (run stream)", { usage: message.usage, thinkingCalls, toolCalls });
    return;
  }
  if (message.type === "thinking") {
    debugContext("thinking", { durationMs: message.thinking_duration_ms ?? null, thinkingCalls });
    return;
  }
  if (message.type === "tool_call") {
    debugContext("tool_call", { name: message.name, status: message.status, id: message.call_id.slice(-6), toolCalls });
  }
}

/**
 * Model calls behind one reply's usage total. Each completed thinking message is one call,
 * and tools in one call run in parallel, so tool calls alone overcount. A model that sends no
 * thinking message falls back to tool calls + 1, which is exact only for one tool at a time.
 * Overcounting makes the average smaller, so the glass can read a little fuller, never a sum read as one prompt.
 */
export function modelCallCount(thinkingCalls: number, toolCalls: number): number {
  return thinkingCalls > 0 ? thinkingCalls : toolCalls + 1;
}

/**
 * Token chunks from `send({ onDelta })`. The prompt size is not read here: `turn-ended`
 * carries the sum of every model call in the reply with no call count, so only the
 * run stream's `usage` message (which `consume` pairs with a call count) sets the prompt.
 */
export function contextUpdate(update: InteractionUpdate): AgentStreamEvent | null {
  if (update.type !== "token-delta") return null;
  if (!Number.isFinite(update.tokens) || update.tokens <= 0) return null;
  return { type: "usage-delta", tokens: Math.floor(update.tokens) };
}

export function emitMessage(
  message: SDKMessage,
  accumulated: string,
  cwd: string,
  emit: (accumulated: string, event: AgentStreamEvent | null) => void,
  activities?: ReadonlyMap<string, string>,
): void {
  if (message.type === "assistant") {
    let next = accumulated;
    for (const block of message.message.content) {
      if (block.type !== "text" || block.text === "") continue;
      const piece = block.text.startsWith(next) ? block.text.slice(next.length) : block.text;
      next = block.text.startsWith(next) ? block.text : next + block.text;
      if (piece !== "") emit(next, { type: "delta", text: piece });
    }
    return;
  }
  if (message.type === "usage") {
    const inputTokens = message.usage.inputTokens;
    if (!Number.isFinite(inputTokens) || inputTokens < 0) {
      emit(accumulated, null);
      return;
    }
    emit(accumulated, { type: "usage", inputTokens: Math.floor(inputTokens) });
    return;
  }
  if (message.type === "summary") {
    if (message.status !== "completed") {
      emit(accumulated, null);
      return;
    }
    emit(accumulated, { type: "contextReset" });
    return;
  }
  if (message.type !== "tool_call") return;
  const name = message.name.trim() === "" ? "tool" : message.name;
  // The question card is how this call is shown, so it gets no tool line.
  if (isQuestionTool(name, message.args) || isQuestionTool(name, message.result)) return;
  const toolCallId = message.call_id.trim() === "" ? `${name}-call` : message.call_id;
  const status = message.status === "completed" ? "ok" : message.status === "error" ? "error" : "running";
  const task = isTask(name) ? taskFields(message.args) : null;
  const side = sideSummary(name);
  const proposal = proposalLabel(name, message.args);
  const command = commandLabel(name, message.args);
  const summary =
    side !== null
      ? side
      : proposal !== null
        ? proposal
        : command !== null
          ? command
          : isCreatePlan(name)
            ? planSummary(status)
            : task !== null
              ? task.description
              : toolDetail(message.args, cwd, name);
  const activity = activities?.get(toolCallId);
  emit(accumulated, {
    type: "tool",
    toolCallId,
    name,
    status,
    summary,
    ...(command === null ? {} : { command: true as const }),
    ...subagentFields(name, task, activity),
    ...planFields(name, message),
  });
}

function subagentFields(
  name: string,
  task: { description: string; model?: string } | null,
  activity: string | undefined,
): { subagent?: Subagent } {
  if (!isTask(name)) return {};
  const subagent: Subagent = {
    ...(task !== null ? { description: task.description } : {}),
    ...(task?.model !== undefined ? { model: task.model } : {}),
    ...(activity !== undefined && activity !== "" ? { activity } : {}),
  };
  if (subagent.description === undefined && subagent.model === undefined && subagent.activity === undefined) return {};
  return { subagent };
}

function planSummary(status: "running" | "ok" | "error"): string {
  if (status === "running") return "Writing a plan";
  if (status === "error") return "The plan failed";
  return "Plan";
}

function planFields(name: string, message: Extract<SDKMessage, { type: "tool_call" }>): { plan?: string; truncated?: boolean } {
  if (!isCreatePlan(name) || message.status !== "completed") return {};
  const text = readPlan(message.args);
  if (text === null) return {};
  const over = text.length > PLAN_TEXT_MAX;
  const plan = over ? text.slice(0, PLAN_TEXT_MAX) : text;
  if (over || message.truncated?.args === true) return { plan, truncated: true };
  return { plan };
}

function readPlan(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const plan = (value as { plan?: unknown }).plan;
  if (typeof plan !== "string") return null;
  return plan === "" ? null : plan;
}

function sideSummary(name: string): string | null {
  const normalized = name.toLowerCase().replaceAll("-", "_");
  if (normalized.includes("run_review")) return "Review on Sonnet 5.5";
  if (normalized.includes("run_architect")) return "Plan on Sonnet 5.5";
  return null;
}

function isQuestionTool(name: string, value: unknown): boolean {
  if (name.toLowerCase().replaceAll("-", "_").includes("ask_user_question")) return true;
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  for (const key of ["toolName", "name", "tool"]) {
    const item = record[key];
    if (typeof item === "string" && item.includes("ask_user_question")) return true;
  }
  return false;
}

export function translate(error: unknown, secret: string): AgentCallError {
  if (error instanceof Cancelled || error instanceof AgentCallError) {
    if (error instanceof AgentCallError) return error;
    throw error;
  }
  if (error instanceof AuthenticationError) return new AgentCallError("auth", "Key rejected", false);
  const retryable = error instanceof CursorAgentError ? error.isRetryable : false;
  const message = error instanceof Error ? error.message : "The agent failed";
  return new AgentCallError("agent_error", scrub(message, secret), retryable);
}

function scrub(message: string, secret: string): string {
  const cleaned = secret === "" ? message : message.split(secret).join("[redacted]");
  return cleaned.slice(0, 400);
}
