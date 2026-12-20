# Side agents in the left menu

## Overview

While `run_review` or `run_architect` is running, the left menu grows a child row under that repo. Opening the row shows that agent's live text and tool calls on a read-only screen. The row is not a second chat. It leaves when the agent finishes, and the report still returns to the parent chat as the tool result. One chat per repo stays.

**Out of scope:** saving the side transcript, a message box on that screen, a second `agentId` or chat file, questions from the side agent, and changing the parent tool line ("Review on Sonnet 5.5" / "Plan on Sonnet 5.5").

**Implements / relates to:** D-19 in `docs/decisions.md`. One chat per repo stays (D-5). D-20's "one repo has no left menu" gains one exception: the menu is shown for the duration of the side run, so the header buttons that move into the menu follow it.

**Assumption:** if that view is open when the agent finishes or is stopped, the window returns to the parent chat. The side transcript is dropped. Two repos may each have one side agent; one repo still cannot have two at once (the service already throws "A Sonnet agent is already running").

**Assumption:** the shared block renderer takes a `speaker` label. The parent chat keeps "Mango". The side screen says "Reviewer" or "Architect".

**Assumption:** `side.ended` is still sent after the parent run is already settled. Stop settles the parent before the side loop finishes, and the row has to leave. A `side.delta` or `side.tool` whose `runId` is not the open watch is ignored.

## Pros / Cons

**Pros**
- The user can open the reviewer or the architect and see the reads, searches, and edits while they happen.
- The parent chat is unchanged: one tool line, then the report as the tool result. The side transcript is not written to the chat file and does not move the beer glass.
- No new IPC command and no new dependency. The preload already drops a payload that fails `EventSchema`.

**Cons**
- The side screen has no composer. Sending still happens in the parent chat.
- The transcript is gone when the row leaves. A user who was reading it is put back on the parent chat.
- A one-repo workspace grows the left menu for those seconds, and the Jira, GitHub, and Open-folder buttons move into it until the run ends.

## How It Works

`runSideAgent` in `src/main/chat/agent-service.ts` today calls `run.wait()` and returns only the final text. The parent stream never sees the side agent's own reads, searches, or edits.

After this change, the same `consume` loop that paints the parent chat also walks the side run. It still emits the parent stream events and, for the side run, forwards `delta` and `tool` only. The chat session turns those into `side.*` events with the repo and the parent `runId`. Those events are not written to the chat file and do not move the beer glass. The tool result is still `result.result`, trimmed, falling back to the accumulated assistant text.

Before: the left menu lists repos, and only when the workspace has more than one. A running reviewer is one line in the parent thread.

After: a child row labeled **Reviewer** or **Architect** sits under that repo, with that repo's fruit and a running dot. Opening it shows the live thread. Stop on that screen is the parent chat's Stop. When the agent finishes, the row leaves. If that screen was open, the parent chat is showing. If the user is on another repo, the view stays there.

### Flow: a side agent starts

1. The parent chat is streaming. The model calls `run_review` or `run_architect`.
2. `runSideAgent` creates the Sonnet agent, sends the prompt, then tells the sink `started`.
3. The session emits `side.started` with `role` and the parent `runId`.
4. The reducer stores a `SideWatch` for that repo. `sidebarRows` adds `side` on that row. `sidebarVisible` is true even when the workspace has one repo.
5. The child row appears. The parent items, `unseen`, and `contextTokens` stay as they were.

### Flow: the user watches

1. The user clicks the child row.
2. The window calls `openChat` for that repo when the chat is not loaded, then dispatches `watch-side`.
3. `watchingRepo` becomes that repo. The repo row is not selected. The main pane is `SideThread`: `buildBlocks` plus `BlockView`, a header, and Stop. No composer, model picker, reset, or rules.
4. `side.delta` appends to the agent item `side-agent`. `side.tool` is inserted before that item, with the `offset` the session assigned from the side text length, the same way `handleStream` assigns a parent tool offset. `BlockView` draws tool strips, plan cards, and markdown.
5. Stop calls `flow:chat.stop` for that repo. That already cancels the side run.

### Flow: the agent finishes

1. `consume` returns `end`, `stopped`, or `error`. Empty text is an error.
2. `runSideAgent` emits one `ended`, then returns the text or throws. The side agent is still disposed in `finally` and is still absent from `holder`.
3. `side.ended` deletes that repo's watch. It clears `watchingRepo` only when that watch is the screen on display. The view stays on the repo, so the parent chat shows.
4. The tool result is still the report text, or the error string `sideTool` already returns.

```mermaid
sequenceDiagram
  actor User
  participant Screen as AppScreen
  participant Menu as RepoSidebar
  participant Thread as SideThread
  participant Session as chat-session
  participant Side as runSideAgent
  User->>Screen: parent chat is streaming
  Session->>Side: run_review or run_architect
  Side-->>Session: started
  Session-->>Screen: side.started
  Screen-->>Menu: child row under that repo
  Side-->>Session: delta and tool
  Session-->>Thread: side.delta and side.tool
  User->>Menu: open the child row
  Menu->>Screen: openChat then watch-side
  Screen-->>User: read-only thread, Stop only
  User->>Thread: Stop
  Thread->>Session: flow:chat.stop
  Side-->>Session: ended
  Session-->>Screen: side.ended
  Screen-->>User: row leaves, parent chat is showing
  Side-->>Session: tool result text
```

**Example:** a click that starts a review on `web` is followed by `{ type: "side.started", repo: "web", runId: "run-1", role: "review" }`. The menu shows **Reviewer** under `web`. The parent items are the same object as before the event. A later `{ type: "side.ended", repo: "web", runId: "run-1", reason: "end" }` removes the row. The parent thread still has the line "Review on Sonnet 5.5" and, when the tool finishes, the report.

## Current State Analysis

**✅ Exists**
- `runSideAgent` in `src/main/chat/agent-service.ts` creates a second local agent on `claude-sonnet-5-5`, waits, and returns the text. It is not stored in `holder`. Stop calls `cancelSide`. The reviewer tools are read, grep, glob, ls, and shell. The architect cannot launch a Task. A second call while one is running throws.
- `consume` in the same file walks `run.stream()`, emits `delta`, `tool`, `usage`, `contextReset`, `done`, and `error`, and returns nothing. `beginSend` calls it with `void` and ignores any return.
- `handleStream` in `src/main/chat/chat-session.ts` assigns `offset` from `run.text.length` the first time a tool call id is seen, emits `chat.tool`, and calls `persistTool` when the tool is not `running`. Usage goes to the beer glass.
- `EventSchema` in `src/shared/ipc.ts` is what the preload parses (`src/preload/index.ts`). A payload that fails is dropped. Adding a variant there is enough. No preload edit, and no new command in `src/main/ipc.ts`.
- `routeEvent` in `src/renderer/state.ts` applies an event to that repo's chat slice, sets `unseen` when a finished or question event arrives off screen, and marks history on delta, tool, done, error, and question.
- `sidebarRows` lists a repo that is the open chat, has history, is busy, has `unseen`, or has a banner. `AppScreen` shows the menu when `state.repos.length > 1`. `RepoPanes` hides the header Jira, GitHub, and Open-folder buttons when that flag is true.
- `RepoSidebar` renders one `li` per row: a chat button, an Open-in-Cursor icon, and Remove. Fruits are assigned from the row names in order.
- `Chat` renders blocks through a private `BlockView` that uses `buildBlocks` from `src/renderer/chat/segments.ts`.
- `openChat` in `src/renderer/app/use-session.ts` loads the chat when `loaded` is not true, then dispatches `open-repo`. `stop` in `use-chat.ts` stops `view.repo`.
- `scripts/sidebar-check.ts` (`npm run check:sidebar`) drives the reducer with no Electron and no SDK. Its existing assertions read `name`, `status`, `active`, and `unseen`, so a new `side` field does not break them.

**❌ Missing Components**
- ✅ `side.started`, `side.delta`, `side.tool`, and `side.ended` on `EventSchema`. COMPLETED in Step 1
- ✅ A `ConsumeResult` from `consume`, and a side sink on `beginSend` that `runSideAgent` uses instead of `run.wait()`. COMPLETED in Step 2
- ✅ Session mapping from that sink to `side.*` events, with tool `offset`, and without `persistTool`. COMPLETED in Step 3
- ✅ `AppState.sides`, `watchingRepo`, `sidebarVisible`, and the child field on `SidebarRow`. COMPLETED in Step 4
- ✅ `SideThread`, a shared `BlockView`, the child button, and the one-repo menu while a side watch exists. COMPLETED in Step 6
- ✅ The sidebar-check cases. COMPLETED in Step 5
- ✅ The doc edits for D-19, D-20, the IPC contract, the session, the architecture, and both READMEs. COMPLETED in Step 7

## Implementation Steps

### ✅ Step 1: Add the four `side.*` events

Landed: `EventSchema` accepts `side.started`, `side.delta`, `side.tool`, and `side.ended`. `scripts/sidebar-check.ts` parses a started event and a tool event, and rejects a delta without text and an ended reason of `nope`.

Review fix: `SideRole` is `z.infer` of one `SideRoleSchema`, and `side.started` uses that schema.

- **Files:** `src/shared/ipc.ts`, `scripts/sidebar-check.ts`
- **Change:** Declare the events on `EventSchema` so the preload will deliver them. Each one carries `repo` and the parent `runId`. `side.tool` has the same fields as `chat.tool`.

**Code**

`src/shared/ipc.ts` (modify: add these four objects to the `EventSchema` array, after the `chat.context` object and before the closing `]`)

```ts
  z.object({
    type: z.literal("side.started"),
    repo: RepoNameSchema,
    runId: RunId,
    role: z.enum(["review", "architect"]),
  }),
  z.object({
    type: z.literal("side.delta"),
    repo: RepoNameSchema,
    runId: RunId,
    text: z.string(),
  }),
  z.object({
    type: z.literal("side.tool"),
    repo: RepoNameSchema,
    runId: RunId,
    toolCallId: z.string().min(1),
    name: z.string().min(1),
    status: z.enum(["running", "ok", "error"]),
    summary: z.string(),
    plan: z.string().max(PLAN_TEXT_MAX).optional(),
    truncated: z.boolean().optional(),
    subagent: SubagentSchema.optional(),
    offset: z.number().int().min(0).optional(),
  }),
  z.object({
    type: z.literal("side.ended"),
    repo: RepoNameSchema,
    runId: RunId,
    reason: z.enum(["end", "stopped", "error"]),
    message: z.string().min(1).optional(),
  }),
```

`scripts/sidebar-check.ts` (modify: add the value import next to the existing type import)

```ts
import { EventSchema } from "../src/shared/ipc.ts";
import type { ChatStateName, RepoListItem, Settings } from "../src/shared/ipc.ts";
```

`scripts/sidebar-check.ts` (modify: add this test at the end of the file)

```ts
test("side events parse, and a delta without text does not", () => {
  const started = EventSchema.parse({ type: "side.started", repo: "web", runId: "run-1", role: "review" });
  assert.equal(started.type, "side.started");
  const tool = EventSchema.parse({
    type: "side.tool",
    repo: "web",
    runId: "run-1",
    toolCallId: "c1",
    name: "read",
    status: "running",
    summary: "a.ts",
    offset: 0,
  });
  assert.equal(tool.type, "side.tool");
  assert.equal(EventSchema.safeParse({ type: "side.delta", repo: "web", runId: "run-1" }).success, false);
  assert.equal(EventSchema.safeParse({ type: "side.ended", repo: "web", runId: "run-1", reason: "nope" }).success, false);
});
```

The reducer tests for these events are Step 5. This step only checks that the schema accepts them. `npm run check:sidebar` is the runner. There is no separate schema script.

### ✅ Step 2: Stream the side agent through `consume`

Landed: `consume` returns `ConsumeResult` and still emits the same stream events. `beginSend` stores `input.onSide` and ignores that return. `runSideAgent` emits `started` after `agent.send`, forwards `delta` and `tool` only, and emits one `ended`. `SideUpdate` is exported next to `SideRole`. The agent is still disposed in `finally` and is still absent from `holder`.

Review fix: the tool variant of `SideUpdate` is the stream tool event and is forwarded with `sink(event)`, and `cancelRequested` after `consume` finishes stopped.

- **Files:** `src/main/chat/agent-service.ts`
- **Change:** `consume` still emits the same stream events and also returns the outcome. The parent caller keeps ignoring the return. `runSideAgent` emits `started` only after `agent.send` returns, forwards `delta` and `tool` only, and emits one `ended` on success, cancel, empty text, or error. Usage and context events are dropped. The agent is still disposed in `finally` and is still absent from `holder`.

**Code**

`src/main/chat/agent-service.ts` (modify: add `onSide` to `SendInput`, next to `onEvent`)

```ts
type SendInput = {
  apiKey: string;
  modelId: string;
  prompt: string;
  mode: AgentMode;
  onEvent: (event: AgentStreamEvent) => void;
  onSide: (event: SideUpdate) => void;
};
```

`src/main/chat/agent-service.ts` (modify: the `sideContext` declaration inside `createAgentService`, and both assignments)

Before

```ts
  let sideContext: { apiKey: string; cwd: string } | null = null;
```

```ts
    sideContext = { apiKey: input.apiKey, cwd: input.cwd };
```

```ts
    sideContext = { apiKey: input.apiKey, cwd: current.cwd };
```

After

```ts
  let sideContext: { apiKey: string; cwd: string; onSide: ((event: SideUpdate) => void) | null } | null = null;
```

The assignment in `ensure` keeps a null sink. The side agent cannot run until `beginSend` replaces it.

```ts
    sideContext = { apiKey: input.apiKey, cwd: input.cwd, onSide: null };
```

The assignment in `beginSend` stores the sink for the run that is about to start.

```ts
    sideContext = { apiKey: input.apiKey, cwd: current.cwd, onSide: input.onSide };
```

`beginSend` keeps the existing call. The return value is unused:

```ts
    void consume(run, input.apiKey, current.cwd, input.onEvent, activities, finished).finally(() => {
      if (activeRun === run) activeRun = null;
    });
```

`src/main/chat/agent-service.ts` (modify: replace `runSideAgent`)

```ts
  async function runSideAgent(role: SideRole, prompt: string): Promise<string> {
    if (sideAgent !== null) throw new AgentCallError("agent_error", "A Sonnet agent is already running", false);
    const ctx = sideContext;
    if (ctx === null) throw new AgentCallError("agent_error", "The chat agent is not open", true);
    let agent: Awaited<ReturnType<typeof Agent.create>>;
    try {
      agent = await Agent.create({
        apiKey: ctx.apiKey,
        model: await selectionFor(ctx.apiKey, SONNET_MODEL),
        mode: "agent",
        local: { cwd: ctx.cwd, settingSources: ["project", "user"] },
        ...(role === "review" ? { tools: REVIEW_TOOLS } : { disallowedTools: NO_TASK }),
      });
    } catch (error) {
      throw translate(error, ctx.apiKey);
    }
    sideAgent = agent;
    let started = false;
    let ended = false;
    const sink = ctx.onSide;
    const finish = (reason: "end" | "stopped" | "error", message?: string): void => {
      if (ended) return;
      ended = true;
      sink?.({ type: "ended", reason, ...(message !== undefined ? { message } : {}) });
    };
    try {
      if (cancelRequested) throw new Cancelled();
      const run = await agent.send(prompt, { mode: "agent" });
      sideRun = run;
      if (cancelRequested && run.supports("cancel")) await run.cancel().catch(() => undefined);
      started = true;
      sink?.({ type: "started", role });
      const outcome = await consume(
        run,
        ctx.apiKey,
        ctx.cwd,
        (event) => {
          if (sink === null) return;
          if (event.type === "delta") {
            sink({ type: "delta", text: event.text });
            return;
          }
          if (event.type !== "tool") return;
          sink({
            type: "tool",
            toolCallId: event.toolCallId,
            name: event.name,
            status: event.status,
            summary: event.summary,
            ...(event.plan !== undefined ? { plan: event.plan } : {}),
            ...(event.truncated === true ? { truncated: true } : {}),
            ...(event.subagent !== undefined ? { subagent: event.subagent } : {}),
          });
        },
        new Map(),
        new Set(),
      );
      if (outcome.status === "stopped") {
        finish("stopped");
        throw new Cancelled();
      }
      if (outcome.status === "error") {
        finish("error", outcome.message);
        throw new AgentCallError("agent_error", outcome.message, outcome.retryable);
      }
      if (outcome.text === "") {
        const message = "The agent returned no text";
        finish("error", message);
        throw new AgentCallError("agent_error", message, false);
      }
      finish("end");
      return outcome.text;
    } catch (error) {
      if (started) {
        if (error instanceof Cancelled) finish("stopped");
        else if (error instanceof AgentCallError) finish("error", error.message);
        else finish("error", "The agent failed");
      }
      if (error instanceof Cancelled || error instanceof AgentCallError) throw error;
      throw translate(error, ctx.apiKey);
    } finally {
      sideRun = null;
      sideAgent = null;
      await agent[Symbol.asyncDispose]().catch(() => undefined);
    }
  }
```

`src/main/chat/agent-service.ts` (modify: replace `consume`, and add `SideUpdate` next to `type SideRole`)

```ts
type ConsumeResult =
  | { status: "end"; text: string }
  | { status: "stopped" }
  | { status: "error"; message: string; retryable: boolean };

async function consume(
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
```

```ts
export type SideUpdate =
  | { type: "started"; role: SideRole }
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
    }
  | { type: "ended"; reason: "end" | "stopped" | "error"; message?: string };
```

`SideRole` is already declared in this file. `SideUpdate` can sit directly under it. `SendInput` may refer to `SideUpdate` before that line: TypeScript allows a type to be used earlier in the same module.

No SDK test. `consume` and `runSideAgent` need a live `Run`. The events they emit are checked through the reducer in Step 5. Launching Sonnet stays a manual check (Testing Checklist).

### ✅ Step 3: Emit `side.*` from the chat session

Landed: `beginSend` passes `onSide`. `handleSide` maps that sink to `side.*` with the active `runId` and a tool `offset`, and still emits `side.ended` after the parent run is settled. It does not call `persistTool`.

Review fix: `side.ended` emits the `runId` captured when `side.started` fired, and that emit is not gated on the parent run or generation.
- **Files:** `src/main/chat/chat-session.ts`
- **Change:** Pass a sink into `beginSend`. Map it to `side.*` events with `repo` (the session wrapper already adds `repo`) and the active `runId`. Assign tool `offset` the same way `handleStream` does. Do not call `persistTool`. Do not write the chat file. `ended` is sent even when the parent run is already settled.

**Code**

`src/main/chat/chat-session.ts` (modify: extend the agent-service import)

```ts
import { AgentCallError, Cancelled, debugContext, type AgentService, type AgentStreamEvent, type SideUpdate } from "./agent-service.js";
```

`src/main/chat/chat-session.ts` (modify: inside `createRepoSession`, next to `let run`, add the side counters)

```ts
  let sideText = "";
  let sideOffsets = new Map<string, number>();
```

`src/main/chat/chat-session.ts` (modify: the `agents.beginSend` call inside `send`, add `onSide`)

```ts
      await agents.beginSend({
        apiKey: key,
        modelId: current.model,
        mode: current.mode,
        prompt,
        onEvent: (event) => handleStream(nextGeneration, event),
        onSide: (event) => handleSide(nextGeneration, event),
      });
```

`src/main/chat/chat-session.ts` (modify: add `handleSide` after `handleStream`)

```ts
  function handleSide(current: number, event: SideUpdate): void {
    if (run === null || run.generation !== current) return;
    if (event.type === "ended") {
      sideText = "";
      sideOffsets = new Map();
      emit({
        type: "side.ended",
        runId: run.id,
        reason: event.reason,
        ...(event.message !== undefined ? { message: event.message } : {}),
      });
      return;
    }
    if (run.settled) return;
    if (event.type === "started") {
      sideText = "";
      sideOffsets = new Map();
      emit({ type: "side.started", runId: run.id, role: event.role });
      return;
    }
    if (event.type === "delta") {
      sideText += event.text;
      emit({ type: "side.delta", runId: run.id, text: event.text });
      return;
    }
    let offset = sideOffsets.get(event.toolCallId);
    if (offset === undefined) {
      offset = sideText.length;
      sideOffsets.set(event.toolCallId, offset);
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
```

`ended` is handled before the `run.settled` return. `stop` sets the run settled after `cancel()` resolves, and the side loop can still be finishing. Dropping `ended` there would leave the row up. `delta` and `tool` after settle are dropped.

No new check script. The session only forwards fields the reducer tests already construct. A live review is the manual check.

### ✅ Step 4: Hold a per-repo side watch in the reducer

Landed: `AppState` stores `sides` and `watchingRepo`. `routeEvent` sends `side.*` to `applySide` before `applyEvent`. `sidebarRows` nests the child, and `sidebarVisible` is true when there is more than one repo or any side watch.

Review fix: `SideWatch` no longer has `live`, and `chat.tool` and `side.tool` share `toolItem`.
- **Files:** `src/renderer/state.ts`
- **Change:** Store `sides` and `watchingRepo`. Route `side.*` before `applyEvent`, so they cannot append to the parent items, set `unseen`, or mark history. `sidebarRows` nests the child on its repo. `sidebarVisible` is true when there is more than one repo or any side watch.

**Code**

`src/renderer/state.ts` (modify: `SidebarRow`, and add the watch types next to it)

```ts
export type SideRole = "review" | "architect";

export const SIDE_AGENT_ID = "side-agent";

export type SideWatch = {
  role: SideRole;
  runId: string;
  items: Item[];
  live: boolean;
};

export type SidebarRow = {
  name: string;
  status: "idle" | "running" | "waiting" | "error";
  unseen: boolean;
  active: boolean;
  side: { role: SideRole; active: boolean } | null;
};
```

`src/renderer/state.ts` (modify: add the two fields to `AppState` after `chats`, and to `initialState`)

```ts
  chats: Record<string, ChatSlice>;
  sides: Record<string, SideWatch>;
  /** The repo whose side thread is on screen. Null shows that repo's chat. */
  watchingRepo: string | null;
```

```ts
  chats: {},
  sides: {},
  watchingRepo: null,
```

`src/renderer/state.ts` (modify: replace `sidebarRows`, and add `sidebarVisible` after it)

```ts
export function sidebarRows(state: AppState): SidebarRow[] {
  const rows: SidebarRow[] = [];
  for (const row of state.repos) {
    const slice = state.chats[row.name];
    const current = state.view.kind === "repo" && state.view.repo === row.name;
    const watch = state.sides[row.name];
    const watchingHere = state.watchingRepo === row.name;
    const active = current && !paneOpen(state) && !watchingHere;
    if (
      watch === undefined &&
      !current &&
      !row.hasHistory &&
      !isBusyState(row.state) &&
      slice?.unseen !== true &&
      slice?.banner == null
    )
      continue;
    let status: SidebarRow["status"] = "idle";
    if (row.state === "awaitingAnswer") status = "waiting";
    else if (row.state === "streaming" || row.state === "stopping") status = "running";
    else if (slice?.banner != null) status = "error";
    rows.push({
      name: row.name,
      status,
      unseen: slice?.unseen === true,
      active,
      side:
        watch === undefined
          ? null
          : { role: watch.role, active: watchingHere && !paneOpen(state) && !state.instructionsOpen },
    });
  }
  return rows;
}

export function sidebarVisible(state: AppState): boolean {
  if (state.repos.length > 1) return true;
  return Object.keys(state.sides).length > 0;
}
```

`src/renderer/state.ts` (modify: add `watch-side` to the `Action` union, after `open-repo`)

```ts
  | { type: "open-repo"; repo: string }
  | { type: "watch-side"; repo: string }
```

`src/renderer/state.ts` (modify: these reducer cases. Each listed case gains `watchingRepo: null` except `reset-chat`, `settings`, `repos`, and the new `watch-side`)

`open-instructions` returns `{ ...state, instructionsOpen: true, watchingRepo: null }`.

`open-jira`, `open-github-prs`, and `open-github-projects` each add `watchingRepo: null` to the object they already return.

`open-home` and `implement-ticket` each add `watchingRepo: null`.

`open-repo` adds `watchingRepo: null` to the object it already returns.

```ts
    case "watch-side": {
      const watch = state.sides[action.repo];
      if (watch === undefined) return state;
      const current = state.chats[action.repo] ?? emptySlice();
      return {
        ...state,
        view: { kind: "repo", repo: action.repo },
        watchingRepo: action.repo,
        instructionsOpen: false,
        ...NO_PANE,
        chats: { ...state.chats, [action.repo]: { ...current, unseen: false } },
      };
    }
```

`settings`, inside the returned object, when the folder changed:

```ts
        chats: folderChanged ? {} : state.chats,
        sides: folderChanged ? {} : state.sides,
        watchingRepo: folderChanged ? null : state.watchingRepo,
```

`reset-chat` drops that repo's watch. Replace the `return placeSlice(...)` with:

```ts
      const placed = placeSlice(state, action.repo, slice, { hasHistory: false });
      const sides = { ...placed.sides };
      delete sides[action.repo];
      return {
        ...placed,
        sides,
        watchingRepo: placed.watchingRepo === action.repo ? null : placed.watchingRepo,
      };
```

`repos` drops a watch whose repo left the list, so a one-repo workspace does not keep the menu for a repo that is gone:

```ts
    case "repos": {
      const names = new Set(action.repos.map((row) => row.name));
      const sides = Object.fromEntries(Object.entries(state.sides).filter(([name]) => names.has(name)));
      const watchingRepo = state.watchingRepo !== null && names.has(state.watchingRepo) ? state.watchingRepo : null;
      return { ...state, repos: mergeListedRepos(state, action.repos), sides, watchingRepo };
    }
```

`src/renderer/state.ts` (modify: `routeEvent` handles side events first. `applyEvent`'s parameter excludes them, so the `chat.error` fallthrough still type-checks)

```ts
type SideEvent = Extract<FlowEvent, { type: "side.started" | "side.delta" | "side.tool" | "side.ended" }>;
type ChatStreamEvent = Exclude<FlowEvent, SideEvent>;

function applyEvent(state: ChatSlice, event: ChatStreamEvent): ChatSlice {
```

The body of `applyEvent` stays as it is.

```ts
function routeEvent(state: AppState, event: FlowEvent): AppState {
  if (
    event.type === "side.started" ||
    event.type === "side.delta" ||
    event.type === "side.tool" ||
    event.type === "side.ended"
  ) {
    return applySide(state, event);
  }
  const known = state.repos.some((row) => row.name === event.repo) || state.chats[event.repo] !== undefined;
  if (!known) return state;
  const current = state.chats[event.repo] ?? emptySlice();
  const applied = applyEvent(current, event);
```

The rest of `routeEvent` stays as it is.

```ts
function applySide(state: AppState, event: SideEvent): AppState {
  const known = state.repos.some((row) => row.name === event.repo) || state.chats[event.repo] !== undefined;
  if (!known) return state;
  if (event.type === "side.started") {
    const at = new Date().toISOString();
    return {
      ...state,
      sides: {
        ...state.sides,
        [event.repo]: {
          role: event.role,
          runId: event.runId,
          live: true,
          items: [{ id: SIDE_AGENT_ID, role: "agent", text: "", at, status: "interrupted" }],
        },
      },
    };
  }
  const watch = state.sides[event.repo];
  if (watch === undefined || watch.runId !== event.runId) return state;
  if (event.type === "side.delta") {
    return {
      ...state,
      sides: {
        ...state.sides,
        [event.repo]: { ...watch, items: appendDelta(watch.items, SIDE_AGENT_ID, event.text) },
      },
    };
  }
  if (event.type === "side.tool") {
    const tool: Extract<Item, { role: "tool" }> = {
      id: event.toolCallId,
      role: "tool",
      name: event.name,
      summary: event.summary,
      status: event.status,
      at: new Date().toISOString(),
      ...(event.plan !== undefined ? { plan: event.plan } : {}),
      ...(event.truncated === true ? { truncated: true } : {}),
      ...(event.subagent !== undefined ? { subagent: event.subagent } : {}),
      ...(event.offset !== undefined ? { offset: event.offset } : {}),
    };
    return {
      ...state,
      sides: {
        ...state.sides,
        [event.repo]: { ...watch, items: upsertTool(watch.items, SIDE_AGENT_ID, tool) },
      },
    };
  }
  const sides = { ...state.sides };
  delete sides[event.repo];
  return {
    ...state,
    sides,
    watchingRepo: state.watchingRepo === event.repo ? null : state.watchingRepo,
  };
}
```

`appendDelta` and `upsertTool` already exist in this file. `upsertTool` inserts a new tool before the agent item `side-agent`, which is what puts the tool before the agent text. The reducer tests are Step 5.

### ✅ Step 5: Check the side rows

Landed: `scripts/sidebar-check.ts` imports `sidebarVisible` and asserts that a side event leaves the parent slice alone, the child comes and goes, and a one-repo workspace shows the menu only while the watch exists.

Review fix: a matching `side.ended` removes the watch after the parent is ready, and repos, reset-chat, a changed folder, and watch-side with no watch are covered.

- **Files:** `scripts/sidebar-check.ts`
- **Change:** Extend `npm run check:sidebar`. A side event must not touch the parent slice. The child comes and goes. A one-repo workspace shows the menu only while the watch exists.

**Code**

`scripts/sidebar-check.ts` (modify: add `sidebarVisible` to the state import from Step 1)

```ts
import { emptySlice, initialState, reducer, shouldLeaveAfterReset, sidebarRows, sidebarVisible, type AppState, type ChatSlice } from "../src/renderer/state.ts";
```

`scripts/sidebar-check.ts` (modify: add these tests after the schema test from Step 1)

```ts
function sideStart(state: AppState, repoName: string, role: "review" | "architect" = "review", runId = "run-1"): AppState {
  return reducer(state, { type: "event", event: { type: "side.started", repo: repoName, runId, role } });
}

test("side.started adds a child and does not change the parent items", () => {
  const items = [{ id: "a1", role: "agent" as const, text: "hi", at: "t", status: "interrupted" as const }];
  const state = app(
    [repo("web", true, "streaming")],
    { kind: "repo", repo: "web" },
    { web: chat({ chatState: "streaming", items, contextTokens: 50 }) },
  );
  assert.equal(sidebarVisible(state), false);
  const next = sideStart(state, "web");
  assert.equal(sidebarVisible(next), true);
  assert.equal(next.chats.web, state.chats.web);
  assert.equal(next.chats.web?.unseen, false);
  assert.equal(next.chats.web?.contextTokens, 50);
  assert.equal(sidebarRows(next)[0]?.side?.role, "review");
  assert.equal(sidebarRows(next)[0]?.side?.active, false);
  assert.equal(sidebarRows(next)[0]?.active, true);
});

test("side.delta and side.tool update only the side items, with the tool before the agent text", () => {
  const state = app(
    [repo("web", true, "streaming"), repo("api", true)],
    { kind: "home" },
    { web: chat({ chatState: "streaming", unseen: false, contextTokens: 80 }) },
  );
  const started = sideStart(state, "web", "architect");
  const withText = reducer(started, {
    type: "event",
    event: { type: "side.delta", repo: "web", runId: "run-1", text: "Hello" },
  });
  const withTool = reducer(withText, {
    type: "event",
    event: {
      type: "side.tool",
      repo: "web",
      runId: "run-1",
      toolCallId: "c1",
      name: "read",
      status: "running",
      summary: "a.ts",
      offset: 0,
    },
  });
  const items = withTool.sides.web?.items ?? [];
  assert.equal(items[0]?.role, "tool");
  assert.equal(items[0]?.role === "tool" ? items[0].offset : undefined, 0);
  assert.equal(items[1]?.role, "agent");
  assert.equal(items[1]?.role === "agent" ? items[1].text : "", "Hello");
  assert.equal(withTool.chats.web, state.chats.web);
  assert.equal(withTool.chats.web?.unseen, false);
  assert.equal(withTool.chats.web?.contextTokens, 80);
  const stale = reducer(withTool, {
    type: "event",
    event: { type: "side.delta", repo: "web", runId: "other-run", text: "nope" },
  });
  assert.equal(stale, withTool);
});

test("side.ended removes the child and returns to the parent chat when that watch is open", () => {
  const state = app(
    [repo("web", true, "streaming")],
    { kind: "repo", repo: "web" },
    { web: chat({ chatState: "streaming" }) },
  );
  const watching = reducer(sideStart(state, "web"), { type: "watch-side", repo: "web" });
  assert.equal(watching.watchingRepo, "web");
  assert.equal(sidebarRows(watching)[0]?.active, false);
  assert.equal(sidebarRows(watching)[0]?.side?.active, true);
  const ended = reducer(watching, {
    type: "event",
    event: { type: "side.ended", repo: "web", runId: "run-1", reason: "end" },
  });
  assert.equal(ended.sides.web, undefined);
  assert.equal(ended.watchingRepo, null);
  assert.deepEqual(ended.view, { kind: "repo", repo: "web" });
  assert.equal(sidebarVisible(ended), false);
});

test("side.ended leaves the view on another repo", () => {
  const state = app(
    [repo("web", true, "streaming"), repo("api", true)],
    { kind: "repo", repo: "api" },
    { web: chat({ chatState: "streaming" }), api: chat() },
  );
  const started = sideStart(state, "web");
  const ended = reducer(started, {
    type: "event",
    event: { type: "side.ended", repo: "web", runId: "run-1", reason: "stopped" },
  });
  assert.equal(ended.sides.web, undefined);
  assert.equal(ended.watchingRepo, null);
  assert.deepEqual(ended.view, { kind: "repo", repo: "api" });
});

test("opening home or Jira clears the side view and leaves the row", () => {
  const state = app(
    [repo("web", true, "streaming"), repo("api", true)],
    { kind: "repo", repo: "web" },
    { web: chat({ chatState: "streaming" }), api: chat() },
  );
  const watching = reducer(sideStart(state, "web"), { type: "watch-side", repo: "web" });
  const home = reducer(watching, { type: "open-home" });
  assert.equal(home.watchingRepo, null);
  assert.equal(home.sides.web?.role, "review");
  assert.equal(sidebarRows(home).find((row) => row.name === "web")?.side?.active, false);
  const jira = reducer(watching, { type: "open-jira" });
  assert.equal(jira.watchingRepo, null);
  assert.equal(jira.jiraOpen, true);
  assert.equal(jira.sides.web?.role, "review");
});
```

Run `npm run check:sidebar`. The existing tests keep projecting `name`, `status`, `active`, and `unseen`, so the new `side` field does not change their assertions.

### ✅ Step 6: Render the child row and the read-only thread

Landed: `BlockView` is shared, with `speaker` defaulting to "Mango". `SideThread` is the read-only screen. The child button sits in the repo `li`. `AppScreen` uses `sidebarVisible` and shows `SideThread` while `watchingRepo` is set.

Review fix: the watch is the live thread, `openSide` awaits the chat load, question handlers are optional, both threads use `useStickToBottom`, and the side header uses `h2` and `span.meta`.

- **Files:** `src/renderer/chat/BlockView.tsx`, `src/renderer/chat/Chat.tsx`, `src/renderer/chat/SideThread.tsx`, `src/renderer/sidebar/RepoSidebar.tsx`, `src/renderer/app/AppScreen.tsx`, `src/renderer/styles.css`
- **Change:** Share the block renderer. The child button sits inside the repo `li`, with that row's fruit, and without Remove or the Cursor icon. `AppScreen` uses `sidebarVisible` and shows `SideThread` while `watchingRepo` is set. Stop calls the existing `chat.stop`, which stops `view.repo`. `watch-side` sets `view` to that repo first.

**Code**

`src/renderer/chat/BlockView.tsx` (new file)

```tsx
import type { Answers } from "../../shared/ipc.js";
import { Markdown } from "../markdown/Markdown.js";
import type { ModelChoice } from "../state.js";
import { Bot } from "./Bot.js";
import { FlyingBird } from "./FlyingBird.js";
import type { ChatFruit } from "./fruits.js";
import { PlanCard } from "./PlanCard.js";
import { QuestionForm } from "./QuestionForm.js";
import type { Block } from "./segments.js";
import { SubagentCard } from "./SubagentCard.js";
import { ToolStrip } from "./ToolStrip.js";

export function BlockView({
  block,
  liveId,
  models,
  selectedModel,
  stopping,
  waiting,
  fruit,
  speaker = "Mango",
  onAnswer,
  onSkip,
}: {
  block: Block;
  liveId: string | null;
  models: readonly ModelChoice[];
  selectedModel: string;
  stopping: boolean;
  waiting: boolean;
  fruit: ChatFruit;
  speaker?: string;
  onAnswer: (questionId: string, answers: Answers) => Promise<string | null>;
  onSkip: (questionId: string) => Promise<string | null>;
}) {
  if (block.kind === "question") {
    const item = block.item;
    return (
      <QuestionForm
        {...(item.title !== undefined ? { title: item.title } : {})}
        questions={item.questions}
        answers={item.answers}
        open={item.open}
        skipped={item.skipped}
        cancelled={item.cancelled}
        onAnswer={(answers) => onAnswer(item.questionId, answers)}
        onSkip={() => onSkip(item.questionId)}
      />
    );
  }
  if (block.kind === "plan") {
    return <PlanCard markdown={block.plan} truncated={block.item.truncated === true} />;
  }
  if (block.kind === "subagent") {
    return (
      <SubagentCard
        item={block.item}
        live={block.agentId !== null && block.agentId === liveId}
        models={models}
        selectedModel={selectedModel}
      />
    );
  }
  if (block.kind === "tools") {
    return (
      <div className="tool-row">
        <ToolStrip tools={block.tools} live={block.agentId !== null && block.agentId === liveId} />
      </div>
    );
  }
  if (block.kind === "user") {
    return (
      <div className="bubble from-user">
        <Bot kind="user" />
        <div>
          <div className="who">You</div>
          <p>{block.item.text}</p>
        </div>
      </div>
    );
  }
  const agent = block.agent;
  const live = agent.id === liveId;
  const running = live && !stopping && !waiting;
  const status = live ? (stopping ? "stopping" : waiting ? "waiting" : "streaming") : agent.status;
  const empty = block.text === "";
  const note = block.last && !live ? endNote(agent.status, empty) : null;
  if (empty && !(block.last && live) && note === null) return null;
  return (
    <div className="bubble from-agent">
      {block.header ? <Bot kind="agent" fruit={fruit} running={running} /> : <span aria-hidden="true" />}
      <div>
        {block.header ? (
          <div className="who">
            {speaker}
            {status === "done" ? null : (
              <span className="pill" data-status={live ? "running" : status}>
                {status}
              </span>
            )}
            {status === "streaming" ? <FlyingBird flying /> : null}
          </div>
        ) : null}
        {empty ? (
          live ? <p className="meta">{waiting ? "Waiting for an answer" : "Working…"}</p> : null
        ) : (
          <Markdown text={block.text} live={running && block.last} />
        )}
        {note !== null ? <p className="meta">{note}</p> : null}
      </div>
    </div>
  );
}

function endNote(status: "done" | "stopped" | "interrupted" | "error", empty: boolean): string | null {
  if (status === "interrupted") return "Interrupted when the app closed";
  if (!empty) return null;
  if (status === "stopped") return "Stopped";
  if (status === "error") return "The run failed";
  return null;
}
```

`src/renderer/chat/Chat.tsx` (modify: replace the block-renderer imports, delete the local `BlockView` function and `endNote`)

Before

```ts
import { Markdown } from "../markdown/Markdown.js";
import type { Banner, Item, ModelChoice } from "../state.js";
import { ModeSwitch, modelChoices, ThemeSwitch } from "../setup/Setup.js";
import { BeerGlass } from "./BeerGlass.js";
import { Bot } from "./Bot.js";
import { CursorIcon } from "./CursorIcon.js";
import { FlyingBird } from "./FlyingBird.js";
import type { ChatFruit } from "./fruits.js";
import { PlanCard } from "./PlanCard.js";
import { QuestionForm } from "./QuestionForm.js";
import { buildBlocks, type Block } from "./segments.js";
import { SubagentCard } from "./SubagentCard.js";
import { ToolStrip } from "./ToolStrip.js";
```

After

```ts
import type { Banner, Item, ModelChoice } from "../state.js";
import { ModeSwitch, modelChoices, ThemeSwitch } from "../setup/Setup.js";
import { BeerGlass } from "./BeerGlass.js";
import { BlockView } from "./BlockView.js";
import { Bot } from "./Bot.js";
import { CursorIcon } from "./CursorIcon.js";
import type { ChatFruit } from "./fruits.js";
import { buildBlocks } from "./segments.js";
```

Delete the function `BlockView` and the function `endNote`. The `<BlockView` element in `Chat` stays as it is. `speaker` defaults to "Mango".

`src/renderer/chat/SideThread.tsx` (new file)

```tsx
import { useEffect, useMemo, useRef } from "react";
import { SIDE_AGENT_ID, type Item, type SideRole } from "../state.js";
import { BlockView } from "./BlockView.js";
import { Bot } from "./Bot.js";
import type { ChatFruit } from "./fruits.js";
import { buildBlocks } from "./segments.js";

type SideThreadProps = {
  repoName: string;
  role: SideRole;
  items: Item[];
  live: boolean;
  fruit: ChatFruit;
  stopping: boolean;
  onStop: () => void;
};

export function SideThread(props: SideThreadProps) {
  const threadRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const blocks = useMemo(() => buildBlocks(props.items), [props.items]);
  const liveId = props.live ? SIDE_AGENT_ID : null;
  const title = props.role === "review" ? "Reviewer" : "Architect";

  useEffect(() => {
    const thread = threadRef.current;
    if (!thread || !stickRef.current) return;
    thread.scrollTop = thread.scrollHeight;
  }, [props.items]);

  return (
    <section className="chat" aria-label={`${title} for ${props.repoName}`}>
      <div className="thread-head">
        <Bot kind="agent" fruit={props.fruit} running={props.live && !props.stopping} />
        <div className="titles">
          <h1>{title}</h1>
          <p className="meta">{props.repoName}</p>
        </div>
        <span className="spacer" />
        <button type="button" className="btn danger" disabled={!props.live || props.stopping} onClick={props.onStop}>
          {props.stopping ? "Stopping…" : "Stop"}
        </button>
      </div>
      <div
        className="thread"
        ref={threadRef}
        aria-label={`${title} transcript`}
        onScroll={() => {
          const thread = threadRef.current;
          if (!thread) return;
          stickRef.current = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;
        }}
      >
        {blocks.map((block) => (
          <BlockView
            key={block.key}
            block={block}
            liveId={liveId}
            models={[]}
            selectedModel=""
            stopping={props.stopping}
            waiting={false}
            fruit={props.fruit}
            speaker={title}
            onAnswer={answerNothing}
            onSkip={skipNothing}
          />
        ))}
      </div>
    </section>
  );
}

async function answerNothing(): Promise<null> {
  return null;
}

async function skipNothing(): Promise<null> {
  return null;
}
```

The side agent does not ask questions. The handlers exist because `BlockView` is shared. They are never called for a side transcript.

`src/renderer/sidebar/RepoSidebar.tsx` (modify: add `onOpenSide` to the props type and the destructure)

```ts
  onOpen: (name: string) => void;
  onOpenSide: (name: string) => void;
```

```ts
  onOpen,
  onOpenSide,
```

`src/renderer/sidebar/RepoSidebar.tsx` (modify: the `li` inside `rows.map`. Wrap the existing three buttons in `div.repo-line`, then render the child)

```tsx
            <li key={row.name} className="repo-item">
              <div className="repo-line">
                <button
                  type="button"
                  className={row.active ? "repo-row active" : "repo-row"}
                  aria-current={row.active ? "page" : undefined}
                  onClick={() => onOpen(row.name)}
                >
                  <span className="sr">{statusText(row.status)}</span>
                  <Bot kind="agent" fruit={fruits[index] ?? "mango"} running={row.status === "running"} />
                  <span className="repo-name">{row.name}</span>
                  {row.unseen ? <span className="unseen">new</span> : null}
                  <span className={`dot ${row.status}`} />
                </button>
                <button
                  type="button"
                  className="btn icon-btn repo-cursor"
                  title={`Open ${row.name} in Cursor`}
                  aria-label={`Open ${row.name} in Cursor`}
                  onClick={() => onOpenFolder(row.name)}
                >
                  <CursorIcon />
                </button>
                <button
                  type="button"
                  className="btn icon-btn repo-remove"
                  title={`Remove ${row.name}`}
                  aria-label={`Remove ${row.name}`}
                  disabled={blocked}
                  onClick={() => setConfirmName(row.name)}
                >
                  <TrashIcon />
                </button>
              </div>
              {row.side ? (
                <button
                  type="button"
                  className={row.side.active ? "repo-row side-row active" : "repo-row side-row"}
                  aria-current={row.side.active ? "page" : undefined}
                  onClick={() => onOpenSide(row.name)}
                >
                  <span className="sr">Running</span>
                  <Bot kind="agent" fruit={fruits[index] ?? "mango"} running />
                  <span className="repo-name">{row.side.role === "review" ? "Reviewer" : "Architect"}</span>
                  <span className="dot running" />
                </button>
              ) : null}
            </li>
```

`src/renderer/styles.css` (modify: replace the `.repo-item` rule and add the two rules under it)

Before

```css
.repo-item { display: flex; align-items: center; gap: 4px; }
```

After

```css
.repo-item { display: flex; flex-direction: column; align-items: stretch; gap: 4px; }
.repo-line { display: flex; align-items: center; gap: 4px; }
.side-row { padding-left: 16px; }
```

`src/renderer/app/AppScreen.tsx` (modify: import `sidebarVisible` and `SideThread`)

```ts
import { SideThread } from "../chat/SideThread.js";
import { anyBusy, reviewPhase, screenOf, sidebarRows, sidebarVisible, type Action, type AppState, type Banner, type PaneKey } from "../state.js";
```

`src/renderer/app/AppScreen.tsx` (modify: replace `const hasSidebar = state.repos.length > 1` and add the side pane next to `chatPane`)

```ts
  const hasSidebar = sidebarVisible(state);
```

```ts
  const watching = state.watchingRepo;
  const watch = watching !== null ? state.sides[watching] : undefined;
  const sideThread =
    watch !== undefined && watching !== null ? (
      <SideThread
        repoName={watching}
        role={watch.role}
        items={watch.items}
        live={watch.live}
        fruit={fruitFor(watching)}
        stopping={state.chats[watching]?.chatState === "stopping"}
        onStop={() => void chat.stop()}
      />
    ) : null;
```

`fruitFor` is already declared above `chatPane`. Place `sideThread` after `fruitFor`.

`src/renderer/app/AppScreen.tsx` (modify: the `RepoSidebar` element gains `onOpenSide`, and the shell's main pane prefers the side thread when no pane, home, or rules screen is up)

```tsx
            onOpen={(name) => void session.openChat(name)}
            onOpenSide={(name) => {
              void session.openChat(name).then(() => {
                dispatch({ type: "watch-side", repo: name });
              });
            }}
```

```tsx
          {sidePane !== null
            ? sidePane
            : screen === "home"
              ? home
              : screen === "instructions" && instructionsPane !== null
                ? instructionsPane
                : sideThread !== null
                  ? sideThread
                  : chatPane}
```

`hasSidebar` is already passed into `ChatPane`, which hides the header Jira, GitHub, and Open-folder buttons. Using `sidebarVisible` moves those buttons into the menu for a one-repo workspace while the side row exists, and puts them back when the row leaves.

There is no component test runner. The reducer checks are Step 5. The thread and the buttons are looked at in the running app (Testing Checklist).

### ✅ Step 7: Update Documentation (always the last step)

Landed: D-19 records the live `side.*` stream and the temporary row, and D-20 records the one-repo menu exception. The IPC contract, the session doc, the architecture doc, `README.md`, and `docs/README.md` describe the same row.

- **Files:** `docs/decisions.md`, `docs/ipc-contract.md`, `docs/session-and-questions.md`, `docs/architecture.md`, `README.md`, `docs/README.md`
- **Change:** Record the temporary row, the four events, and the one-repo menu exception. The replacement text is under [Documentation Update](#documentation-update).

**Code**

```markdown
Apply the fenced replacements under Documentation Update, in this order:
docs/decisions.md (D-19, then the one-repo sentence in D-20),
docs/ipc-contract.md (Events paragraph, then the four table rows),
docs/session-and-questions.md (the tool-line sentence),
docs/architecture.md (security sentence, Left menu bullet, chat/ folder lines),
README.md (the left-menu paragraph),
docs/README.md (the status clause, then the sidebar-check sentence).
```

## Edge Cases
- Cancel before `agent.send` returns: `started` is false, so no `side.started` and no `side.ended`. No row appears.
- Cancel or a throw after `started`: `finish` emits one `ended`. A second call is a no-op, so the catch after `finish("stopped")` does not emit again.
- `consume` catches `Cancelled` and returns `{ status: "stopped" }`. It also returns that status if `Cancelled` is thrown out of the loop. The parent `onEvent` still receives `done` with `stopped`, as it does today.
- Empty text: `ended` with `reason: "error"` and "The agent returned no text", then the existing `AgentCallError`. `sideTool` turns that into the tool error string. The parent line stays "Review on Sonnet 5.5" or "Plan on Sonnet 5.5".
- Stop settles the parent run before the side loop finishes. `handleSide` still emits `side.ended`. Later `delta` and `tool` for that settled run are dropped.
- A `side.delta`, `side.tool`, or `side.ended` whose `runId` is not the watch is ignored. `side.started` replaces the watch. One repo still cannot start two side agents.
- A `side.*` event for an unknown repo is ignored. It does not create a chat slice.
- `side.*` does not copy `chats`, so `unseen`, `contextTokens`, and history stay. The beer glass is untouched because usage and `contextReset` are not forwarded.
- The side view is open when the agent ends: `watchingRepo` becomes null and `view` stays on that repo, so the parent chat shows. The side items are dropped with the watch.
- The user is on another repo: `side.ended` does not change `view`.
- New chat, Jira, GitHub Pull requests, GitHub Projects, Implement, and Rules set `watchingRepo` to null and leave the watch, so the row stays while the agent runs. Closing a pane does not put the side view back.
- `watch-side` for a repo with no watch returns the same state. A click that finishes loading after the agent ended lands on the parent chat.
- `openChat` then `watch-side` is two dispatches. A repo-row click that lands between them wins, because `open-repo` clears `watchingRepo` and the later `watch-side` opens the side view only if the watch is still there.
- Reset is already refused while the chat is busy, so a running side agent is not cleared by Remove. `reset-chat` still deletes a leftover watch for that repo.
- Changing the workspace folder clears `sides` and `watchingRepo`. A `repos` list that no longer contains the repo drops its watch.
- A one-repo workspace: `sidebarVisible` is false, then true for the run, then false. Header Jira, GitHub, and Open folder follow that flag. Reset chat on one repo still stays on the thread (`shouldLeaveAfterReset` still requires more than one repo).
- The child row is not its own sidebar row, so fruit assignment does not shift. It uses the parent row's fruit.
- Questions from the side agent are not forwarded. The architect still cannot launch a Task. Plan cards render if a side `createPlan` tool arrives, because `side.tool` carries `plan`.

## Testing Checklist
- [x] `npm run typecheck` passes
- [x] `npm run check:sidebar` passes, including the side-row tests
- [x] `npm run check:segments` still passes (`buildBlocks` is unchanged)
- [ ] One repo: start a review. The left menu appears with **Reviewer** under that repo. The header Jira, GitHub, and folder buttons leave the header while it is there.
- [ ] Open **Reviewer**. The thread shows text and tool rows as they happen. There is no message box. Stop ends the run, the row leaves, and the parent chat is showing with the tool line.
- [ ] Start an architect the same way. The row says **Architect**. When it finishes, the report is the tool result in the parent chat.
- [ ] Two repos: open the other chat while the side agent runs. The row stays. When it ends, the open chat does not change.
- [ ] While the side view is open, open New chat, Jira, or Rules. The side view closes and the row remains until the agent ends.
- [ ] The beer glass does not move because of the side run.

## Files to Modify
- [x] ✅ `src/shared/ipc.ts`
- [x] ✅ `src/main/chat/agent-service.ts`
- [x] ✅ `src/main/chat/chat-session.ts`
- [x] ✅ `src/renderer/state.ts`
- [x] ✅ `scripts/sidebar-check.ts`
- [x] ✅ `src/renderer/chat/BlockView.tsx`
- [x] ✅ `src/renderer/chat/Chat.tsx`
- [x] ✅ `src/renderer/chat/SideThread.tsx`
- [x] ✅ `src/renderer/sidebar/RepoSidebar.tsx`
- [x] ✅ `src/renderer/app/AppScreen.tsx`
- [x] ✅ `src/renderer/styles.css`
- [x] ✅ `docs/decisions.md`
- [x] ✅ `docs/ipc-contract.md`
- [x] ✅ `docs/session-and-questions.md`
- [x] ✅ `docs/architecture.md`
- [x] ✅ `README.md`
- [x] ✅ `docs/README.md`

## Implementation Order
1. Step 1
2. Step 2
3. Step 3
4. Step 4
5. Step 5
6. Step 6
7. Step 7 (Update Documentation, always last)

## Documentation Update

### Step 7: Update Documentation (always the last step)

**Affected documents**

| Document | What changes | Status |
|----------|--------------|--------|
| `docs/decisions.md` | D-19 gains the live `side.*` stream and the temporary row. D-20's one-repo sentence gains the exception, because the menu is shown while that row exists | done |
| `docs/ipc-contract.md` | Four event rows, and a sentence that they are not applied to the chat slice and are not saved | done |
| `docs/session-and-questions.md` | The chat still shows the tool line. The menu row is how the user watches the run | done |
| `docs/architecture.md` | Left-menu bullet, the renderer folder list, and one sentence on the side stream in the security list | done |
| `README.md` | One clause that a running reviewer or architect appears in the left menu | done |
| `docs/README.md` | The same clause in the status sentence. The sidebar-check sentence names the temporary row. No new check script | done |

**Edits**

`docs/decisions.md` (section "D-19", replace the decision paragraph)

```markdown
`run_architect` and `run_review` are custom tools on the chat agent. Each call creates a second local agent with `modelSelection("claude-sonnet-5-5")`, sends the prompt the chat agent passed, and returns that agent's text as the tool result. The second agent is not stored in `holder` and is disposed when the call ends. Stop cancels its run. The reviewer is limited to read, search, and shell. The architect may edit, and cannot launch a Task. While the call runs, its `delta` and `tool` events are sent to the window as `side.*` events. The left menu shows a temporary row under that repo, and opening it shows a read-only thread. The thread is discarded when the call ends. It is not a chat and it is not saved. One chat per repo (D-5) is unchanged.
```

`docs/decisions.md` (section "D-19", add this sentence at the end of **Reason:**)

```markdown
Valentin, 2026-11-07: the side agent's own stream is shown in the left menu while it runs, and dropped when the call ends.
```

`docs/decisions.md` (section "D-20", replace the sentence that starts "A workspace with one repo has no left menu")

```markdown
A workspace with one repo has no left menu, except while a reviewer or architect row is showing (D-19). The header then shows both Cursor icons, with the agent icon last, and those header buttons that move into the menu follow the menu for that run.
```

`docs/ipc-contract.md` (section "Events", replace the paragraph under the heading)

```markdown
All events arrive on `flow:event` with a `type` discriminator and a `runId`. Every event includes `repo` as well as `runId`. The preload drops a payload that does not match `EventSchema`. The renderer applies a chat or question event to that repo's slice, and still drops a non-`chat.state` event whose `runId` is not that slice's active run, except `chat.context`, which is applied even when that run is already sealed. A `side.*` event is kept beside that slice, not in it, and is not saved. A `side.delta` or `side.tool` whose `runId` is not the open side watch is dropped.
```

`docs/ipc-contract.md` (events table, add these rows after `question.closed`)

```markdown
| `side.started` | `{ role: "review" \| "architect" }` | A reviewer or architect started. The window adds a temporary left-menu row for that repo. The chat slice is unchanged |
| `side.delta` | `{ text }` | Append `text` to that side thread's agent message. Not saved, and not applied to the chat slice |
| `side.tool` | `{ toolCallId, name, status, summary, offset?, plan?, truncated?, subagent? }` | A tool line on the side thread. Same fields as `chat.tool`. Not saved |
| `side.ended` | `{ reason: "end" \| "stopped" \| "error", message? }` | The side agent finished. The row leaves. If that thread is on screen, the window shows the parent chat. The transcript is dropped |
```

`docs/session-and-questions.md` (section "Question flow", replace the sentence that starts "The chat shows the call")

```markdown
The chat shows the call as a tool line, "Review on Sonnet 5.5" or "Plan on Sonnet 5.5". While that call runs, the left menu shows a row for it. Opening the row shows the side agent's text and tool calls. That transcript is not written to the chat file. It leaves when the call ends, and the report is still the tool result.
```

`docs/architecture.md` (section "Security and boundaries", the bullet that starts "The agent runs shell", add this sentence after the D-19 clause)

```markdown
The side agent's stream is sent to the window as `side.*` events while `run_review` or `run_architect` runs, shown as a temporary row and a read-only thread, and discarded when the call ends. It is not written to the chat file.
```

`docs/architecture.md` (section "Renderer structure", replace the Left menu bullet)

```markdown
- **Left menu** (`sidebar/RepoSidebar.tsx`): shown when the workspace has more than one repo, and also while a reviewer or architect is running. Each row has an icon beside Remove that opens that repo's folder in the Cursor IDE. The icon stays enabled while that chat is running. It lists repos that are running, waiting, have history, have an unseen reply, have an error banner, or are the open chat. A running reviewer or architect adds a child row under that repo, labeled Reviewer or Architect, with that repo's fruit and a running dot. The child has no Remove and no Cursor icon. Opening it shows a read-only thread (`chat/SideThread.tsx`) that shares `chat/BlockView.tsx` with the chat. Stop on that screen stops the parent chat, which cancels the side run. The row leaves when the agent finishes. If that thread was open, the parent chat is showing. New chat, Jira, GitHub, and Rules leave the row up and close the thread. Remove asks for confirmation, then calls `chat.reset` for that repo. A running or waiting repo cannot be removed. When the removed repo is the one on screen and the workspace has several repos, the window returns to New chat. Header Reset chat uses that same leave. A workspace with one repo has no left menu once the side row is gone; Reset chat stays on the empty thread. While the one-repo menu is up, the header buttons that move into the menu (Jira, GitHub, Open folder) follow it.
```

`docs/architecture.md` (section "Folder layout", the `chat/` lines)

```markdown
              chat/         Chat.tsx, SideThread.tsx, BlockView.tsx, NewChat.tsx,
                            MentionComposer.tsx, QuestionForm.tsx, PlanCard.tsx,
                            SubagentCard.tsx, ToolStrip.tsx, segments.ts, Bot.tsx,
                            BeerGlass.tsx, FlyingBird.tsx, CursorIcon.tsx, fruits.ts
```

`README.md` (the paragraph that starts "When the workspace has several repos", add this sentence at the end)

```markdown
While a reviewer or an architect is running, that menu also shows a row under the repo. Opening it shows what that agent is doing, and the row leaves when it finishes. A workspace with one repo shows the menu only while that row is there.
```

`docs/README.md` (section "Status", in the long sentence that lists what the app has, add this clause after "a left menu that can remove a chat")

```markdown
a running reviewer or architect appears under that chat in the left menu until it finishes,
```

`docs/README.md` (section "Status", replace the sentence that starts "Which left-menu rows remain")

```markdown
Which left-menu rows remain after a clear, and the temporary reviewer and architect row, is checked by `npm run check:sidebar` (`scripts/sidebar-check.ts`).
```

**Not affected**
- `docs/phase0-spike.md`: no change, because the side stream is not a Phase 0 measurement.
- No new command, so the command tables in `docs/ipc-contract.md` stay as they are.
- No new check script, so the check list in `README.md` stays as it is. `check:sidebar` is already listed.

**Open questions**
- Open question: none. The one-repo menu exception is written into D-19 and D-20. (owner: none)
