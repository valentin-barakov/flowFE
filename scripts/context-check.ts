// Remaining context fraction.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/context-check.ts
import assert from "node:assert/strict";
import test from "node:test";
import { CONTEXT_WINDOW_TOKENS, remainingFraction, remainingPercent } from "../src/shared/context.ts";
import { isAgentIdOnly } from "../src/main/settings-store.ts";
import { emptySlice, initialState, reducer, type AppState, type ChatSlice } from "../src/renderer/state.ts";
import type { ChatStateName, RepoListItem } from "../src/shared/ipc.ts";
import { emitMessage, type AgentStreamEvent } from "../src/main/agent-service.ts";

function repoRow(name: string, hasHistory: boolean, state: ChatStateName = "ready"): RepoListItem {
  return { name, state, pendingQuestion: state === "awaitingAnswer", hasHistory };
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
  const next = reducer(start, { type: "history", repo: "web", messages: [], contextTokens: 25_000 });
  assert.equal(next.chats.web?.contextTokens, 25_000);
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
