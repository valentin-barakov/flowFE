// Remaining context fraction.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/context-check.ts
import assert from "node:assert/strict";
import test from "node:test";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import {
  BASELINE_PROMPT_TOKENS,
  CONTEXT_WINDOW_TOKENS,
  applyPrompt,
  applyTokenDelta,
  meterFrom,
  meterTokens,
  remainingFraction,
  remainingPercent,
} from "../src/shared/context.ts";
import { isAgentIdOnly } from "../src/main/store/settings-store.ts";
import { emptySlice, initialState, reducer, type AppState, type ChatSlice } from "../src/renderer/state.ts";
import type { ChatStateName, RepoListItem } from "../src/shared/ipc.ts";
import { contextUpdate, emitMessage, modelCallCount } from "../src/main/chat/agent/cursor/cursor-stream.ts";
import type { AgentStreamEvent } from "../src/main/chat/agent/types.ts";
import { createStreamState, translateMessage } from "../src/main/chat/agent/claude/claude-stream.ts";

function repoRow(name: string, hasHistory: boolean, state: ChatStateName = "ready"): RepoListItem {
  return {
    name,
    label: name,
    worktree: false,
    parent: null,
    state,
    pendingQuestion: state === "awaitingAnswer",
    hasHistory,
  };
}

function chatSlice(patch: Partial<ChatSlice> = {}): ChatSlice {
  return { ...emptySlice(), loaded: true, chatState: "ready", ...patch };
}

function appState(chats: AppState["chats"]): AppState {
  return {
    ...initialState,
    booted: true,
    repos: [repoRow("web", true)],
    view: { kind: "repo", repo: "web" },
    chats,
  };
}

test("no usage means the window is still full", () => {
  assert.equal(remainingFraction(null), 1);
  assert.equal(remainingPercent(null), 100);
});

test("half the window used leaves half", () => {
  assert.equal(CONTEXT_WINDOW_TOKENS, 200_000);
  assert.equal(remainingFraction(100_000), 0.5);
  assert.equal(remainingPercent(100_000), 50);
});

test("zero tokens stays full", () => {
  assert.equal(remainingFraction(0), 1);
  assert.equal(remainingPercent(0), 100);
});

test("a full or over-full window is empty", () => {
  assert.equal(remainingFraction(200_000), 0);
  assert.equal(remainingPercent(200_000), 0);
  assert.equal(remainingFraction(400_000), 0);
  assert.equal(remainingPercent(400_000), 0);
});

test("a negative or non-finite count stays full", () => {
  assert.equal(remainingFraction(-5), 1);
  assert.equal(remainingFraction(Number.NaN), 1);
  assert.equal(remainingFraction(Number.POSITIVE_INFINITY), 1);
});

test("an agent id with no messages is not history, with or without a null token count", () => {
  assert.equal(isAgentIdOnly({ agentId: "agent-1", messages: [] }), true);
  assert.equal(isAgentIdOnly({ agentId: "agent-1", messages: [], contextTokens: null }), true);
  assert.equal(isAgentIdOnly({ agentId: "agent-1", messages: [], contextTokens: 10 }), false);
  assert.equal(isAgentIdOnly({ agentId: null, messages: [], contextTokens: null }), false);
  assert.equal(isAgentIdOnly({ agentId: "agent-1", messages: [], contextTokens: null, provider: "claude" }), true);
  assert.equal(isAgentIdOnly({ agentId: "agent-1", messages: [], contextTokens: null, provider: "claude", extra: 1 }), false);
});

test("chat.context stores the count and does not open an error banner", () => {
  const start = appState({ web: chatSlice({ activeRunId: "run-1", contextTokens: null }) });
  const used = reducer(start, {
    type: "event",
    event: { type: "chat.context", repo: "web", runId: "run-1", inputTokens: 50_000 },
  });
  assert.equal(used.chats.web?.contextTokens, 50_000);
  assert.equal(used.chats.web?.banner, null);
});

test("chat.context still applies after the run is sealed", () => {
  const start = appState({
    web: chatSlice({ activeRunId: "run-1", sealedRunId: "run-1", contextTokens: 50_000 }),
  });
  const next = reducer(start, {
    type: "event",
    event: { type: "chat.context", repo: "web", runId: "run-1", inputTokens: null },
  });
  assert.equal(next.chats.web?.contextTokens, null);
});

test("the same count does not replace the slice", () => {
  const start = appState({ web: chatSlice({ contextTokens: 50_000 }) });
  const next = reducer(start, {
    type: "event",
    event: { type: "chat.context", repo: "web", runId: "run-1", inputTokens: 50_000 },
  });
  assert.equal(next, start);
});

test("reset-chat fills the glass", () => {
  const start = appState({ web: chatSlice({ contextTokens: 80_000 }) });
  const next = reducer(start, { type: "reset-chat", repo: "web" });
  assert.equal(next.chats.web?.contextTokens, null);
});

test("history copies the saved count", () => {
  const start = appState({ web: chatSlice({ contextTokens: null }) });
  const next = reducer(start, { type: "history", repo: "web", messages: [], contextTokens: 25_000, contextSerial: 0 });
  assert.equal(next.chats.web?.contextTokens, 25_000);
});

test("a live context change wins over a history reload that started earlier", () => {
  const start = appState({ web: chatSlice({ contextTokens: 47_612, contextSerial: 2 }) });
  const next = reducer(start, {
    type: "history",
    repo: "web",
    messages: [],
    contextTokens: 250_000,
    contextSerial: 1,
  });
  assert.equal(next.chats.web?.contextTokens, 47_612);
  assert.equal(next.chats.web?.contextSerial, 2);
});

test("chat.context bumps the serial the history reload has to match", () => {
  const start = appState({ web: chatSlice({ contextTokens: null, contextSerial: 0 }) });
  const next = reducer(start, {
    type: "event",
    event: { type: "chat.context", repo: "web", runId: "run-1", inputTokens: 47_612 },
  });
  assert.equal(next.chats.web?.contextSerial, 1);
});

test("every token chunk is added, so a bigger chunk never wipes what streamed before", () => {
  const started = meterFrom(40_000);
  const one = applyTokenDelta(started, 10);
  const two = applyTokenDelta(one, 10);
  const bigger = applyTokenDelta(two, 80);
  assert.equal(meterTokens(one), 40_010);
  assert.equal(meterTokens(two), 40_020);
  assert.equal(meterTokens(bigger), 40_100);
});

test("the chunks of a real tool-heavy reply only ever raise the glass", () => {
  // Sizes copied from a logged run: words, tool arguments, then big tool results.
  const chunks = [2, 3, 1, 1, 1, 2, 1, 2, 2, 1, 5, 10, 53, 290, 17, 22, 2606, 2, 1, 3, 1, 1, 2, 987, 1453, 3, 6, 3, 62, 56];
  let meter = meterFrom(null);
  let last = 0;
  for (const chunk of chunks) {
    meter = applyTokenDelta(meter, chunk);
    const now = meterTokens(meter) ?? 0;
    assert.ok(now > last, `level fell at chunk ${chunk}`);
    last = now;
  }
  assert.equal(meter.streamed, chunks.reduce((sum, value) => sum + value, 0));
});

test("a chat with no saved prompt starts from the baseline once tokens stream", () => {
  assert.equal(meterTokens(meterFrom(null)), null);
  assert.equal(remainingPercent(meterTokens(meterFrom(null))), 100);
  const started = applyTokenDelta(meterFrom(null), 2);
  assert.equal(meterTokens(started), BASELINE_PROMPT_TOKENS + 2);
  assert.equal(remainingPercent(meterTokens(started)), 92);
  assert.equal(meterTokens(applyTokenDelta(meterFrom(50_000), 2)), 50_002);
});

test("a summed turn total does not empty a glass that still has room", () => {
  const live = applyTokenDelta(meterFrom(47_612), 2_000);
  const kept = applyPrompt(live, 250_000);
  assert.equal(meterTokens(kept), 49_612);
  const fresh = applyPrompt(meterFrom(null), 250_000);
  assert.equal(meterTokens(fresh), null);
  const real = applyPrompt(meterFrom(null), 47_612);
  assert.equal(meterTokens(real), 47_612);
});

test("a multi-call total is the average prompt, so a long reply moves the glass", () => {
  const stuck = applyPrompt(meterFrom(47_612), 394_019, 7);
  assert.equal(meterTokens(stuck), 56_288);
  assert.equal(remainingPercent(meterTokens(stuck)), 72);
  const later = applyPrompt(stuck, 2_475_706, 19);
  assert.equal(meterTokens(later), 130_300);
  assert.equal(remainingPercent(meterTokens(later)), 35);
});

test("a multi-call total that still cannot be a prompt keeps the current level", () => {
  const kept = applyPrompt(meterFrom(47_612), 2_475_706, 2);
  assert.equal(meterTokens(kept), 47_612);
});

test("a prompt that really fills the window still empties the glass", () => {
  const full = applyPrompt(meterFrom(150_000), 210_000);
  assert.equal(meterTokens(full), 210_000);
  assert.equal(remainingPercent(meterTokens(full)), 0);
});

test("a zero or tiny report does not refill the glass mid-reply", () => {
  const streaming = applyTokenDelta(meterFrom(null), 5_000);
  const level = BASELINE_PROMPT_TOKENS + 5_000;
  assert.equal(meterTokens(applyPrompt(streaming, 0)), level);
  assert.equal(meterTokens(applyPrompt(streaming, 300)), level);
  assert.equal(meterTokens(applyPrompt(streaming, 16_800)), 16_800);
});

test("a multi-call average never lowers the level, it can only raise it", () => {
  const live = applyTokenDelta(meterFrom(null), 20_000);
  assert.equal(meterTokens(live), BASELINE_PROMPT_TOKENS + 20_000);
  const lowerBound = applyPrompt(live, 170_382, 16);
  assert.equal(meterTokens(lowerBound), BASELINE_PROMPT_TOKENS + 20_000);
  const higher = applyPrompt(live, 900_000, 16);
  assert.equal(meterTokens(higher), 56_250);
});

test("a multi-call reply is never read as one prompt", () => {
  const reply = applyPrompt(meterFrom(null), 170_382, modelCallCount(0, 15));
  assert.equal(meterTokens(reply), 10_648);
  assert.equal(modelCallCount(0, 0), 1);
  assert.equal(modelCallCount(3, 1), 3);
  assert.equal(modelCallCount(0, 15), 16);
  assert.equal(modelCallCount(9, 20), 9);
});

test("only a completed summary empties the meter on purpose", () => {
  const grown = applyTokenDelta(applyPrompt(meterFrom(null), 16_500), 2_000);
  assert.equal(meterTokens(grown), 18_500);
  assert.equal(meterTokens(meterFrom(null)), null);
});

test("the first reading of a reply may be lower than the saved level", () => {
  const reseeded = applyPrompt(meterFrom(120_000), 20_000);
  assert.equal(meterTokens(reseeded), 20_000);
});

test("only token chunks come from the live update, the prompt comes from the run stream", () => {
  assert.deepEqual(contextUpdate({ type: "token-delta", tokens: 12.8 }), { type: "usage-delta", tokens: 12 });
  assert.equal(contextUpdate({ type: "token-delta", tokens: 0 }), null);
  assert.equal(
    contextUpdate({
      type: "turn-ended",
      usage: { inputTokens: 170_382, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
    }),
    null,
  );
  assert.equal(contextUpdate({ type: "turn-ended" }), null);
});

function taken(message: Parameters<typeof emitMessage>[0]): AgentStreamEvent[] {
  const seen: AgentStreamEvent[] = [];
  emitMessage(message, "", "/tmp/repo", (_text, event) => {
    if (event) seen.push(event);
  });
  return seen;
}

test("a usage message becomes a floored usage event", () => {
  assert.deepEqual(
    taken({
      type: "usage",
      agent_id: "agent",
      run_id: "run",
      usage: {
        inputTokens: 100.9,
        outputTokens: 1,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 101,
      },
    }),
    [{ type: "usage", inputTokens: 100 }],
  );
});

test("a negative usage count is ignored", () => {
  assert.deepEqual(
    taken({
      type: "usage",
      agent_id: "agent",
      run_id: "run",
      usage: {
        inputTokens: -1,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 0,
      },
    }),
    [],
  );
});

test("a completed summary clears context, and a failed one does not", () => {
  assert.deepEqual(
    taken({ type: "summary", agent_id: "agent", run_id: "run", status: "completed", fallback: true }),
    [{ type: "contextReset" }],
  );
  assert.deepEqual(taken({ type: "summary", agent_id: "agent", run_id: "run", status: "error" }), []);
  assert.deepEqual(taken({ type: "summary", agent_id: "agent", run_id: "run", status: "running" }), []);
});

test("the glass counts against the window it is given, and 200 000 without one", () => {
  assert.equal(remainingPercent(100_000), 50);
  assert.equal(remainingPercent(100_000, 1_000_000), 90);
  assert.equal(remainingFraction(1_000_000, 1_000_000), 0);
  // 250 000 empties a 200 000 window. In a window of a million it is an ordinary prompt.
  const big = applyPrompt(meterFrom(40_000), 250_000, 1, 1_000_000);
  assert.equal(meterTokens(big), 250_000);
  assert.equal(meterTokens(applyPrompt(meterFrom(40_000), 250_000)), 40_000);
});

function claudeTaken(message: unknown): AgentStreamEvent[] {
  const events: AgentStreamEvent[] = [];
  translateMessage(message as SDKMessage, createStreamState(), "/w/repo", (event) => events.push(event));
  return events;
}

function claudeAssistant(usage: unknown) {
  return { type: "assistant", parent_tool_use_id: null, message: { id: "m1", content: [], usage } };
}

test("a Claude assistant message gives the prompt size: new input plus both cache counts", () => {
  assert.deepEqual(claudeTaken(claudeAssistant({ input_tokens: 10, cache_read_input_tokens: 90, cache_creation_input_tokens: 5 })), [
    { type: "usage", inputTokens: 105 },
  ]);
});

test("a Claude message with no usable count sends no usage event, and a subagent's message is ignored", () => {
  assert.deepEqual(claudeTaken(claudeAssistant({ input_tokens: 0 })), []);
  assert.deepEqual(claudeTaken(claudeAssistant({ input_tokens: -4, cache_read_input_tokens: Number.NaN })), []);
  assert.deepEqual(claudeTaken(claudeAssistant(undefined)), []);
  assert.deepEqual(claudeTaken({ ...claudeAssistant({ input_tokens: 500 }), parent_tool_use_id: "t1" }), []);
});

test("a Claude compaction empties the meter on purpose", () => {
  assert.deepEqual(claudeTaken({ type: "system", subtype: "compact_boundary" }), [{ type: "contextReset" }]);
});
