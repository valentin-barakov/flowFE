// Turns provider events into window events and chat file updates.
import {
  applyPrompt,
  applyTokenDelta,
  meterFrom,
} from "../../../shared/context.js";
import type { Message } from "../../../shared/ipc.js";
import { mergeSubagent } from "../../../shared/task.js";
import type { AgentStreamEvent, SideUpdate } from "../agent/types.js";
import { debugContext } from "../agent/debug.js";
import { insertTool, keepChat } from "./chat-file.js";
import type { createContextMeter } from "./context-meter.js";
import type { SessionCore } from "./session-core.js";
import { SessionError } from "./session-error.js";

export function createRunEvents(
  core: SessionCore,
  deps: {
    settle(
      current: number,
      kind: "end" | "stopped" | "error",
      failure?: SessionError,
    ): void;
    closePending(): void;
    meter: ReturnType<typeof createContextMeter>;
  },
) {
  const { live, emit, readChat, writeChat } = core;
  const { settle, closePending } = deps;
  const { publishContext, setWindow } = deps.meter;

  function handleStream(current: number, event: AgentStreamEvent): void {
    const run = live.run;
    if (run === null || run.generation !== current || run.settled) return;
    if (event.type === "delta") {
      run.text += event.text;
      emit({
        type: "chat.delta",
        runId: run.id,
        messageId: run.agentMessageId,
        text: event.text,
      });
      return;
    }
    if (event.type === "tool") {
      if (event.status === "running") {
        live.lastRunningTool = {
          runId: run.id,
          toolCallId: event.toolCallId,
          name: event.name,
        };
      } else if (live.lastRunningTool?.toolCallId === event.toolCallId) {
        live.lastRunningTool = null;
      }
      let offset = run.toolOffsets.get(event.toolCallId);
      if (offset === undefined) {
        offset = run.text.length;
        run.toolOffsets.set(event.toolCallId, offset);
      }
      emit({
        type: "chat.tool",
        runId: run.id,
        toolCallId: event.toolCallId,
        name: event.name,
        status: event.status,
        summary: event.summary,
        offset,
        ...(event.plan !== undefined ? { plan: event.plan } : {}),
        ...(event.truncated === true ? { truncated: true } : {}),
        ...(event.subagent !== undefined ? { subagent: event.subagent } : {}),
      });
      if (event.status !== "running") persistTool(current, event, offset);
      return;
    }
    if (event.type === "usage") {
      const before = run.meter;
      run.meter = applyPrompt(run.meter, event.inputTokens, event.calls ?? 1, run.contextWindow);
      debugContext("usage", {
        inputTokens: event.inputTokens,
        calls: event.calls ?? 1,
        before,
        after: run.meter,
      });
      publishContext(current, true);
      return;
    }
    if (event.type === "usage-delta") {
      const next = applyTokenDelta(run.meter, event.tokens);
      debugContext("usage-delta", {
        tokens: event.tokens,
        before: run.meter,
        after: next,
      });
      if (next === run.meter) return;
      run.meter = next;
      publishContext(current, false);
      return;
    }
    if (event.type === "window") {
      setWindow(current, event.tokens);
      return;
    }
    if (event.type === "contextReset") {
      run.meter = meterFrom(null);
      publishContext(current, true);
      return;
    }
    if (event.type === "error" || event.type === "done") {
      closePending();
      const stopped =
        run.abandoned ||
        (event.type === "done" && event.stopReason === "stopped");
      if (run.abandoned) {
        settle(current, "stopped");
        return;
      }
      if (event.type === "done") {
        settle(current, stopped ? "stopped" : "end");
        return;
      }
      settle(
        current,
        "error",
        new SessionError(event.code, event.message, event.retryable),
      );
    }
  }

  function handleSide(current: number, event: SideUpdate): void {
    // Ended keeps the runId from started. Stop settles the parent, and a new send can move the generation, before this arrives.
    if (event.type === "ended") {
      const runId = live.sideRunId;
      live.sideText = "";
      live.sideOffsets = new Map();
      live.sideRunId = null;
      if (runId === null) return;
      emit({
        type: "side.ended",
        runId,
        reason: event.reason,
        ...(event.message !== undefined ? { message: event.message } : {}),
      });
      return;
    }
    const run = live.run;
    if (run === null || run.generation !== current || run.settled) return;
    if (event.type === "started") {
      live.sideText = "";
      live.sideOffsets = new Map();
      live.sideRunId = run.id;
      emit({ type: "side.started", runId: run.id, role: event.role });
      return;
    }
    if (event.type === "delta") {
      live.sideText += event.text;
      emit({ type: "side.delta", runId: run.id, text: event.text });
      return;
    }
    let offset = live.sideOffsets.get(event.toolCallId);
    if (offset === undefined) {
      offset = live.sideText.length;
      live.sideOffsets.set(event.toolCallId, offset);
    }
    emit({
      type: "side.tool",
      runId: run.id,
      toolCallId: event.toolCallId,
      name: event.name,
      status: event.status,
      summary: event.summary,
      offset,
      ...(event.plan !== undefined ? { plan: event.plan } : {}),
      ...(event.truncated === true ? { truncated: true } : {}),
      ...(event.subagent !== undefined ? { subagent: event.subagent } : {}),
    });
  }

  function persistTool(
    current: number,
    event: Extract<AgentStreamEvent, { type: "tool" }>,
    offset: number,
  ): void {
    const run = live.run;
    if (run === null || run.generation !== current) return;
    const agentMessageId = run.agentMessageId;
    const chat = readChat();
    const status: "ok" | "error" = event.status === "error" ? "error" : "ok";
    const saved = {
      name: event.name,
      summary: event.summary,
      status,
      offset,
      ...(event.plan !== undefined ? { plan: event.plan } : {}),
      ...(event.truncated === true ? { truncated: true } : {}),
      ...(event.subagent !== undefined ? { subagent: event.subagent } : {}),
    };
    const existing = chat.messages.some(
      (message) => message.id === event.toolCallId,
    );
    const messages: Message[] = existing
      ? chat.messages.map((message): Message => {
          if (message.id !== event.toolCallId || message.role !== "tool")
            return message;
          const subagent = mergeSubagent(message.subagent, event.subagent);
          return {
            id: message.id,
            role: "tool",
            at: message.at,
            ...saved,
            summary: event.summary !== "" ? event.summary : message.summary,
            ...(subagent !== undefined ? { subagent } : {}),
          };
        })
      : insertTool(chat.messages, agentMessageId, {
          id: event.toolCallId,
          role: "tool",
          at: new Date().toISOString(),
          ...saved,
        });
    writeChat(keepChat(chat, { messages }));
  }

  return { handleStream, handleSide };
}
