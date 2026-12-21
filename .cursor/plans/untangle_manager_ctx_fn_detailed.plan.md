# Untangle the session manager's `ctx.fn`

## Overview

Today every module in `src/main/chat/manager/` reaches every other module through `ctx.fn`, a table that [session-manager.ts](../../src/main/chat/manager/session-manager.ts) fills once, after building all 12 modules, by copying every returned function into one object (`ctx.fn`). A module declares which functions it may call with `Ctx<"a" | "b" | ...>`, a generic over `Bound` (the union of every module's function types, defined in [api.ts](../../src/main/chat/manager/api.ts)). Go-to-definition on `fn.resolve(...)` lands on a type in `api.ts`, never on the function. `dependency-cruiser` cannot see a property call, so it cannot see "who calls whom" inside `manager/`. Calling `fn.x()` while a factory is still being built reaches an empty table and throws at run time, and nothing catches that earlier than the throw.

This plan replaces the table with plain function parameters, built in dependency order, module by module:

- `manager/context.ts` keeps the shared state (`options`, `store`, the live maps, the flags) as `ManagerState`, with no `fn` field.
- Each module becomes `createX(state: ManagerState, deps: { a: AApi; b: BApi })`, where `deps` names the other modules it calls and `a`/`b` are the already-built real objects.
- Each module's own `XApi` type moves out of `api.ts` into the module's own file, next to the functions it describes.
- The one real two-way call — a chat's tool calling back into `delegation`, and `sessions.ts` building that chat — is kept as the one named late-bound edge: `sessions.ts` declares the six-method shape it needs (`ToolCallbacks`) without importing `delegation.ts`'s type, and `session-manager.ts` wires it with a `() => ToolCallbacks` getter that throws if called before `delegation` exists.
- `ctx.fn`, `Bound`, `Ctx<K>`, the fill loop, and `api.ts` are deleted once every module has moved.

**Out of scope:** `Delegates`, the tool layer in `chat/tools/`, and the provider registry (Levels 1–3 of [dependency-injection.md](../../docs/dependency-injection.md)). No behavior changes: every function keeps its exact body, only how it reaches another module's function changes (`fn.x(...)` becomes `deps.module.x(...)`, or a local call when the function moved into the same module). `.dependency-cruiser.cjs` is not edited; `no-circular`'s `from: {}` already covers any new import between manager modules, and the plan's dependency order has no cycle (verified below), so no new rule is needed.

**Implements:** the high-level plan `untangle_manager_ctx.fn_c7a7214c.plan.md`; supersedes the `ctx.fn` half of D-33 in [decisions.md](../../docs/decisions.md) with a new D-34.

## Pros / Cons

**Pros**
- A call between manager modules is an import `dependency-cruiser` can see, so `npm run check:boundaries` catches a new cycle the day it is added, not in review.
- Go-to-definition on `deps.resolve.workspaceRoot()` lands on the function, in `resolve.ts`.
- A factory that calls `deps.x.y()` before `x` exists is a compile error (the build order in `session-manager.ts` would not type-check), not a run-time throw reaching an empty table. Only the one named late edge (`sessions` → `delegation`) keeps the run-time check, and it is now a single, documented spot instead of an invisible property.
- `manager/api.ts` (238 lines of types with no logic) is deleted; each type lives next to the code that implements it.

**Cons**
- 13 module files all change in the same pass (signature, destructuring, every `fn.x` call site), so the diff touches most of `manager/`, even though no function body's logic changes.
- The build order in `session-manager.ts` must now match the real dependency order; today's order (`locks` before `resolve`) happened to work only because `ctx.fn` was filled after every factory ran. The plan reorders it once, in Step 3.
- A module that is converted first must still be callable from a module that is not yet converted (it still goes into the `ctx.fn` table too), so the file keeps both an explicit `deps` parameter for the calls it makes and a place in the fill loop for the calls still made to it, until the whole table is deleted in Step 16.

## How It Works

Today, every manager module takes one `ctx: Ctx<K>` that is the full shared state (`options`, `store`, `worktrees`, `sessions`, `builders`, `flags`, ...) plus a cut-down view of a shared function table, `ctx.fn: Pick<Bound, K>`. `session-manager.ts` builds all 12 modules with the same `ctx`, then runs one loop that copies every returned function into `ctx.fn`, so a call like `fn.resolve(name)` made from inside `delegation.ts` reaches `resolve.ts`'s `resolve` function with no import between the two files.

After this plan, the shared state is `ManagerState` (the same fields, minus `fn`). Each module is `createX(state, deps)`, where `deps` is an object of the other modules' real return values — `{ resolve: ResolveApi, repoList: RepoListApi }` for `locks.ts`, for example. `session-manager.ts` builds the 13 modules in the order the dependency graph requires (`resolve` first, modules with no manager dependency; `delegation` last, the module every other module depends on) and passes each module's own already-built object as that dependency. One edge is still late-bound on purpose: a chat's tool (built by `sessions.ts`) calls `run_repo`, `ask_agent`, `run_group`, or a remove, which is `delegation.ts`'s job, but `delegation.ts` is built after `sessions.ts` (it needs `chatOps` and `worktreeOps`, which are built after `sessions`). `sessions.ts` declares the six-method shape it needs as its own `ToolCallbacks` type (so it does not import `delegation.ts`'s type, which would close a cycle through `chatOps`), and `session-manager.ts` passes a `() => ToolCallbacks` getter that reads a `let delegation` binding, set once `delegation` is built. Calling the getter before that throws `"The manager is still being built"` — the same failure mode as today's empty `ctx.fn`, but now there is exactly one such edge instead of twelve, and it is named in the type.

### Flow: `run_repo` reaching `clear_repo_chat` through the one late edge

1. The window sends `chat.send` for a custom-agent chat. `ipc.ts` calls `manager.send(name, text)`, which is `chatOps.send`.
2. `chatOps.send` calls `deps.sessions.sessionFor(name)` to get or build the live session. `sessions.ts`'s `sessionFor` builds that chat's `Delegates`, including `runRepo: (repoName, prompt, branch) => callbacks().runRepoChat(repoName, prompt, name, branch)`. The `callbacks()` call is not made yet — it is a closure, created once, called only when the chat's agent later calls the `run_repo` tool.
3. The agent calls the `run_repo` tool mid-run. The tool calls the captured `runRepo` closure, which calls `callbacks()`. By now `delegation` has been built (the whole manager was built before any chat could run), so `callbacks()` returns the real `DelegationApi`, and `.runRepoChat(...)` runs exactly the function in `delegation.ts`, with `deps.chatOps.send`, `deps.worktreeOps.addWorktree`, and so on, all plain parameters already.
4. If a tool call ever reached `callbacks()` while the manager was still mid-construction (never possible by this plan's build order, but the one case the getter still guards), it throws `"The manager is still being built"` instead of reaching an empty object.

```mermaid
flowchart TB
  resolve["resolve (+ builderRecord, D-34)"]
  repoList[repo-list]
  builders[builders]
  live["live-sessions (new): existing, history, state, disposeSession, disposeAll, releaseCaller"]
  locks[locks]
  settings[settings-ops]
  agentChats[agent-chats]
  groups[group-ops]
  worktreeOps[worktree-ops]
  cleanup[cleanup-ops]
  sessions[sessions]
  chatOps[chat-ops]
  delegation[delegation]

  repoList --> resolve
  builders --> resolve
  live --> resolve
  live --> repoList
  live --> builders
  locks --> resolve
  locks --> repoList
  settings --> locks
  settings --> live
  agentChats --> resolve
  agentChats --> live
  groups --> resolve
  groups --> locks
  groups --> live
  worktreeOps --> resolve
  worktreeOps --> live
  worktreeOps --> groups
  cleanup --> resolve
  cleanup --> repoList
  cleanup --> worktreeOps
  sessions --> resolve
  sessions --> repoList
  sessions --> agentChats
  sessions --> builders
  sessions --> live
  chatOps --> resolve
  chatOps --> repoList
  chatOps --> locks
  chatOps --> agentChats
  chatOps --> builders
  chatOps --> live
  chatOps --> sessions
  delegation --> resolve
  delegation --> repoList
  delegation --> locks
  delegation --> agentChats
  delegation --> chatOps
  delegation --> worktreeOps
  delegation --> groups
  delegation --> live
  sessions -.->|"late: ToolCallbacks"| delegation
```

Every solid arrow above is a real import of a type and a real parameter, passed in build order. The dotted arrow is the one late-bound edge, and it is named (`ToolCallbacks`). One correction to the high-level plan's own diagram: `delegation --> live` is added here. The high-level plan's diagram omits it, but `delegation.ts`'s `runAgentChat` calls `fn.releaseCaller(record.id)` when a send fails right after the chat was created (dropping the half-made session), and `releaseCaller` moved to `live-sessions.ts` in Step 2. Adding this edge does not create a cycle — `live-sessions.ts` has no outgoing edges back toward `delegation`.

### Before / after one call

Before, in `delegation.ts`:

```ts
export function createDelegation(ctx: Ctx<DelegationCalls>): DelegationApi {
  const { options, worktrees, agentRepos, sessions, calledBy, fn } = ctx;
  // ...
  async function clearRepoChat(repo: string): Promise<string> {
    const record = fn.workspaceRepo(repo.trim());
    const root = fn.workspaceRoot();
    // ...
    await fn.reset(record.name);
    // ...
  }
```

After:

```ts
export function createDelegation(
  state: ManagerState,
  deps: { resolve: ResolveApi; /* ... */ chatOps: ChatOpsApi; /* ... */ },
): DelegationApi {
  const { options, worktrees, agentRepos, sessions, calledBy } = state;
  const { resolve, /* ... */ chatOps, /* ... */ } = deps;
  // ...
  async function clearRepoChat(repo: string): Promise<string> {
    const record = resolve.workspaceRepo(repo.trim());
    const root = resolve.workspaceRoot();
    // ...
    await chatOps.reset(record.name);
    // ...
  }
```

**Example:** `manager.cleanupScan()` today calls `fn.repos()`; `dependency-cruiser` sees no import from `cleanup-ops.ts` to `repo-list.ts` and cannot tell this call exists. After this plan, `cleanup-ops.ts` imports `type { RepoListApi } from "./repo-list.js"` and calls `deps.repoList.repos()`; `npm run check:boundaries` now has an edge to check, and `no-circular` would fail immediately if `repo-list.ts` were ever changed to import `cleanup-ops.ts` back.

## Current State Analysis

**✅ Exists**
- 12 manager modules, each `createX(ctx: Ctx<K>): XApi`, listed and built in [session-manager.ts](../../src/main/chat/manager/session-manager.ts).
- `manager/context.ts`: `ManagerContext` (state + `fn: Bound`), `Ctx<K>`, `createContext`.
- `manager/api.ts`: every `XApi` type and `Bound`, the union of all of them.
- The one real two-way call already identified and isolated to `sessions.ts` building `Delegates` for a chat's tools, which call back into `delegation.ts`'s six functions (`runRepoChat`, `runAgentChat`, `runGroupChat`, `removeGroupChat`, `removeWorktreeChat`, `clearRepoChat`) — confirmed by grepping every `fn.` call site in `sessions.ts`.
- `docs/dependency-injection.md` Level 4, `docs/dependency-graph.md`'s "Inside `manager/`" paragraph and diagram, and `docs/architecture.md`'s `chat/manager/*` row all describe the `ctx.fn` pattern as current.
- `docs/decisions.md` D-33 describes the manager as built from "one `ManagerContext`" with modules calling each other "through `fn`".
- ✅ `manager/live-sessions.ts` — added. COMPLETED in Step 2. Converted to explicit deps in Step 6. COMPLETED in Step 6.
- ✅ `ManagerState` — added in `context.ts`. COMPLETED in Step 3. Replaces `ManagerContext` outright in Step 16. COMPLETED in Step 16.

**❌ Missing Components**
- ✅ `manager/live-sessions.ts` — does not exist. Added in Step 2, converted in Step 6. COMPLETED in Step 2 (file added). COMPLETED in Step 6 (converted).
- ✅ `ManagerState` (the state type without `fn`) — does not exist. Added in Step 3, replaces `ManagerContext` outright in Step 16. COMPLETED in Step 3 (type added). COMPLETED in Step 16 (replacement).
- ✅ A `ToolCallbacks` type naming the six delegation calls a chat's tools can reach — does not exist as a named type (today it is just six keys in `Ctx<SessionsCalls>`). Added in Step 13. COMPLETED in Step 13.
- ✅ Every module's `XApi` type living in its own file — today they all live in `api.ts`. Moved module by module in Steps 3–15. COMPLETED in Step 15.
- ✅ D-34 in `docs/decisions.md`, and the matching updates to `dependency-injection.md`, `dependency-graph.md`, and `architecture.md` — written in Step 17. COMPLETED in Step 17.

## Implementation Steps

### ✅ Step 1: Move `builderRecord` from `builders.ts` into `resolve.ts`

Landed: `builderRecord` now lives in `resolve.ts` and is on `ResolveApi`; `builders.ts` calls `fn.builderRecord`; `resolve.ts` is `Ctx<never>`.

- **Files:** `src/main/chat/manager/resolve.ts`, `src/main/chat/manager/builders.ts`, `src/main/chat/manager/api.ts`
- **Change:** `resolve()` calls `fn.builderRecord(name).repoPath`, and `builderRecord` reads only `builders` and `workspaceRoot()`, both already owned by `resolve.ts`'s `ctx`. Moving it breaks the `resolve ⇄ builders` call cycle (`resolve → builders.builderRecord → resolve`) before any import is introduced between the two files in Step 3–5, so neither file will need to import the other's type.

**Code**

`src/main/chat/manager/resolve.ts` (modify: the `Ctx<...>` generic, the destructure, add `builderRecord`, and the one call site inside `resolve()`)

Before
```ts
import type { CustomAgentStore } from "../../store/agent-store.js";
import type { RepoRecord } from "../../store/settings-store.js";
import { isGroup, type GroupRecord, type Resolved } from "./types.js";
import type { ResolveApi } from "./api.js";
import type { Ctx } from "./context.js";

export function createResolve(ctx: Ctx<"builderRecord">): ResolveApi {
  const { options, store, worktrees, fn } = ctx;
```

After
```ts
import type { CustomAgentStore } from "../../store/agent-store.js";
import type { RepoRecord } from "../../store/settings-store.js";
import { isGroup, type BuilderRecord, type GroupRecord, type Resolved } from "./types.js";
import type { ResolveApi } from "./api.js";
import type { Ctx } from "./context.js";

export function createResolve(ctx: Ctx<never>): ResolveApi {
  const { options, store, worktrees, builders } = ctx;
```

Before (the `resolve()` function, inside the same file)
```ts
  function resolve(name: string): Resolved {
    if (isBuilderId(name))
      return { name, path: fn.builderRecord(name).repoPath };
```

After (add `builderRecord` right before `resolve()`, and call it directly)
```ts
  /** The builder's record, or `not_found` when the workspace folder changed or it was discarded.
   * Moved from builders.ts (D-34): `resolve()` needs it, and it reads only `builders` and
   * `workspaceRoot()`, which this module already owns. */
  function builderRecord(name: string): BuilderRecord {
    const record = builders.get(name);
    if (record === undefined || record.root !== workspaceRoot()) {
      throw new SessionError("not_found", "That builder is closed", false);
    }
    return record;
  }

  function resolve(name: string): Resolved {
    if (isBuilderId(name))
      return { name, path: builderRecord(name).repoPath };
```

Before (the return statement, end of file)
```ts
  return {
    chosenFolder,
    workspaceRepo,
    requireAgents,
    workspaceRoot,
    agentChatPath,
    scannedParent,
    groupParents,
    groupFoldersExist,
    groupLabel,
    layoutOf,
    inPlaceLabel,
    forRepo,
    resolve,
    chatCheckouts,
```

After
```ts
  return {
    chosenFolder,
    workspaceRepo,
    requireAgents,
    workspaceRoot,
    agentChatPath,
    scannedParent,
    groupParents,
    groupFoldersExist,
    groupLabel,
    layoutOf,
    inPlaceLabel,
    forRepo,
    builderRecord,
    resolve,
    chatCheckouts,
```

`src/main/chat/manager/builders.ts` (modify: remove the function, change its one caller, widen the `Ctx<...>` generic, remove it from the return statement)

Before
```ts
export function createBuilders(
  ctx: Ctx<"resolve" | "workspaceRoot">,
): BuildersApi {
  const { store, emit, sessions, builders, flags, fn } = ctx;

  function builderRecord(name: string): BuilderRecord {
    const record = builders.get(name);
    if (record === undefined || record.root !== fn.workspaceRoot()) {
      throw new SessionError("not_found", "That builder is closed", false);
    }
    return record;
  }

  function builderBinding(name: string, record: BuilderRecord): AgentBinding {
```

After
```ts
export function createBuilders(
  ctx: Ctx<"resolve" | "workspaceRoot" | "builderRecord">,
): BuildersApi {
  const { store, emit, sessions, builders, flags, fn } = ctx;

  function builderBinding(name: string, record: BuilderRecord): AgentBinding {
```

Before (`setBuilderModel`, the only other caller)
```ts
  function setBuilderModel(name: string, model: string): void {
    const record = builderRecord(name);
```

After
```ts
  function setBuilderModel(name: string, model: string): void {
    const record = fn.builderRecord(name);
```

Before (the return statement)
```ts
  return {
    builderRecord,
    builderBinding,
```

After
```ts
  return {
    builderBinding,
```

`src/main/chat/manager/api.ts` (modify: move the `builderRecord` line from `BuildersApi` to `ResolveApi`)

Before
```ts
export type ResolveApi = {
  chosenFolder(): string;
  workspaceRepo(name: string): RepoRecord;
  requireAgents(): CustomAgentStore;
  workspaceRoot(): string;
  agentChatPath(name: string): string;
```
```ts
export type BuildersApi = {
  builderRecord(name: string): BuilderRecord;
  builderBinding(name: string, record: BuilderRecord): AgentBinding;
```

After
```ts
export type ResolveApi = {
  chosenFolder(): string;
  workspaceRepo(name: string): RepoRecord;
  requireAgents(): CustomAgentStore;
  workspaceRoot(): string;
  agentChatPath(name: string): string;
  // ... unchanged members ...
  builderRecord(name: string): BuilderRecord;
  resolve(name: string): Resolved;
```
```ts
export type BuildersApi = {
  builderBinding(name: string, record: BuilderRecord): AgentBinding;
```

(The exact insertion point for `builderRecord(name: string): BuilderRecord;` in `ResolveApi` is right before `resolve(name: string): Resolved;`, so the type reads in the same order the functions are defined in `resolve.ts`.)

**Verify:** `npm run typecheck`. `resolve.ts` no longer calls `fn` at all (its generic is `Ctx<never>`); `builders.ts` calls one more function through `fn` than before. No other file changes. Run every `check:*` script and `npm run check:boundaries` — none of them exercise `manager/api.ts` or `context.ts` types directly, so this step changes no import edges and both should be unaffected.

### ✅ Step 2: Add `manager/live-sessions.ts`

Landed: new `live-sessions.ts` owns `existing`, `history`, `state`, `disposeSession`, `disposeAll`, and `releaseCaller`; `session-manager.ts` builds `live` and wires public `history`/`state` to it. Deviation: dropped unused `files` from `chat-ops.ts`'s destructure (`noUnusedLocals`).

- **Files:** `src/main/chat/manager/live-sessions.ts` (new), `src/main/chat/manager/sessions.ts`, `src/main/chat/manager/chat-ops.ts`, `src/main/chat/manager/agent-chats.ts`, `src/main/chat/manager/api.ts`, `src/main/chat/manager/session-manager.ts`
- **Change:** Move `existing`, `disposeSession`, `disposeAll` out of `sessions.ts`; `history`, `state` out of `chat-ops.ts`; `releaseCaller` out of `agent-chats.ts`; into one new module. Every caller still goes through `fn` in this step — only the owner of each function changes, so this step is a pure move, not yet a signature change.

**Code**

`src/main/chat/manager/live-sessions.ts` (new file)
```ts
// Read-only helpers and session teardown shared by every module: existing/history/state, and the dispose
// calls that used to call back into chat-ops, sessions, and agent-chats, so those three stop needing
// each other (D-34).
import type { ChatStateName, Message, PendingQuestion } from "../../../shared/ipc.js";
import type { RepoSession } from "../session/session-types.js";
import type { LiveSessionsApi } from "./api.js";
import type { Ctx } from "./context.js";

type LiveSessionsCalls = "dropBuilderFiles" | "hasOwnChat" | "resolve";

export function createLiveSessions(ctx: Ctx<LiveSessionsCalls>): LiveSessionsApi {
  const { store, files, sessions, calledBy, fn } = ctx;

  function existing(name: string): RepoSession | null {
    const repo = fn.resolve(name);
    const current = sessions.get(repo.name);
    if (current === undefined || current.path() !== repo.path) return null;
    return current;
  }

  function history(name: string): {
    messages: Message[];
    contextTokens: number | null;
  } {
    const session = existing(name);
    if (session) return session.history();
    const repo = fn.resolve(name);
    const chatId = fn.hasOwnChat(name) ? name : undefined;
    const chat = store.readChat(repo.path, chatId);
    return { messages: chat.messages, contextTokens: chat.contextTokens };
  }

  function state(name: string): {
    state: ChatStateName;
    runId?: string;
    instructionsPending: boolean;
    pendingQuestion?: PendingQuestion;
  } {
    const session = existing(name);
    if (session) return session.state();
    const repo = fn.resolve(name);
    const current = store.view();
    return {
      state: current.setupComplete ? "ready" : "needsSetup",
      // No live session yet, so the NO_DIRTY stub is not in play. An agent chat or a builder chat still must not share the marker.
      instructionsPending: fn.hasOwnChat(name)
        ? false
        : files.seenDirty(repo.path) !== 0,
    };
  }

  /** The caller stopped or was disposed, so it is no longer waiting on anyone. */
  function releaseCaller(name: string): void {
    for (const [callee, caller] of calledBy) {
      if (caller === name) calledBy.delete(callee);
    }
  }

  /** Drops the live session of a chat. The caller has already decided the chat may stop. */
  async function disposeSession(name: string): Promise<void> {
    const session = sessions.get(name);
    sessions.delete(name);
    if (session === undefined) return;
    releaseCaller(name);
    await session.dispose();
  }

  async function disposeAll(): Promise<void> {
    const closing = [...sessions.entries()];
    sessions.clear();
    await Promise.all(
      closing.map(async ([name, session]) => {
        releaseCaller(name);
        await session.dispose();
      }),
    );
    fn.dropBuilderFiles();
  }

  return { existing, history, state, disposeSession, disposeAll, releaseCaller };
}
```

`src/main/chat/manager/sessions.ts` (modify: remove `existing`, `disposeSession`, `disposeAll`)

Before
```ts
  /** Drops the live session of a chat. The caller has already decided the chat may stop. */
  async function disposeSession(name: string): Promise<void> {
    const session = sessions.get(name);
    sessions.delete(name);
    if (session === undefined) return;
    fn.releaseCaller(name);
    await session.dispose();
  }

  async function sessionFor(name: string): Promise<RepoSession> {
```

After
```ts
  async function sessionFor(name: string): Promise<RepoSession> {
```

Before
```ts
  function existing(name: string): RepoSession | null {
    const repo = fn.resolve(name);
    const current = sessions.get(repo.name);
    if (current === undefined || current.path() !== repo.path) return null;
    return current;
  }

  async function disposeAll(): Promise<void> {
    const closing = [...sessions.entries()];
    sessions.clear();
    await Promise.all(
      closing.map(async ([name, session]) => {
        fn.releaseCaller(name);
        await session.dispose();
      }),
    );
    fn.dropBuilderFiles();
  }

  return { sharedBlock, disposeSession, sessionFor, existing, disposeAll };
}
```

After
```ts
  return { sharedBlock, sessionFor };
}
```

`src/main/chat/manager/chat-ops.ts` (modify: remove `history`, `state`)

Before
```ts
  function history(name: string): {
    messages: Message[];
    contextTokens: number | null;
  } {
    const session = fn.existing(name);
    if (session) return session.history();
    const repo = fn.resolve(name);
    const chatId = fn.hasOwnChat(name) ? name : undefined;
    const chat = store.readChat(repo.path, chatId);
    return { messages: chat.messages, contextTokens: chat.contextTokens };
  }

  function state(name: string): {
    state: ChatStateName;
    runId?: string;
    instructionsPending: boolean;
    pendingQuestion?: PendingQuestion;
  } {
    const session = fn.existing(name);
    if (session) return session.state();
    const repo = fn.resolve(name);
    const current = store.view();
    return {
      state: current.setupComplete ? "ready" : "needsSetup",
      // No live session yet, so the NO_DIRTY stub is not in play. An agent chat or a builder chat still must not share the marker.
      instructionsPending: fn.hasOwnChat(name)
        ? false
        : files.seenDirty(repo.path) !== 0,
    };
  }

  async function send(name: string, text: string) {
```

After
```ts
  async function send(name: string, text: string) {
```

Also remove `history` and `state` from the return statement at the bottom of the file, and from the `import type { ChatStateName, ..., Message, PendingQuestion, ... } from "../../../shared/ipc.js";` list only if nothing else in the file still needs them — `isWorktreeId` and `inUseMessage` (also from `ipc.js`) stay, so this is a narrowing of the same import line, not a removal of it:

Before
```ts
import {
  BUSY_CAP_MESSAGE,
  MAX_BUSY_REPOS,
  inUseMessage,
  isWorktreeId,
  type ChatStateName,
  type Message,
  type PendingQuestion,
} from "../../../shared/ipc.js";
```

After
```ts
import {
  BUSY_CAP_MESSAGE,
  MAX_BUSY_REPOS,
  inUseMessage,
  isWorktreeId,
} from "../../../shared/ipc.js";
```

Before (return statement)
```ts
  return {
    history,
    state,
    send,
    stop,
```

After
```ts
  return {
    send,
    stop,
```

`src/main/chat/manager/agent-chats.ts` (modify: remove `releaseCaller`, change its one caller, widen the `Ctx<...>` generic)

Before
```ts
export function createAgentChats(
  ctx: Ctx<"history" | "requireAgents" | "workspaceRoot">,
): AgentChatsApi {
  const { store, sessions, calledBy, fn } = ctx;
```

After
```ts
export function createAgentChats(
  ctx: Ctx<"history" | "releaseCaller" | "requireAgents" | "workspaceRoot">,
): AgentChatsApi {
  const { store, sessions, calledBy, fn } = ctx;
```

Before
```ts
  /** The caller stopped or was disposed, so it is no longer waiting on anyone. */
  function releaseCaller(name: string): void {
    for (const [callee, caller] of calledBy) {
      if (caller === name) calledBy.delete(callee);
    }
  }

  /** The message the called agent receives: who asks, then the text. */
```

After
```ts
  /** The message the called agent receives: who asks, then the text. */
```

Before (`disposeIdleSession`, the only caller of `releaseCaller`)
```ts
  async function disposeIdleSession(name: string): Promise<void> {
    const live = sessions.get(name);
    if (live === undefined) return;
    if (live.isBusy())
      throw new SessionError(
        "conflict",
        "Wait for the current message to finish",
        false,
      );
    sessions.delete(name);
    releaseCaller(name);
    await live.dispose();
  }
```

After
```ts
  async function disposeIdleSession(name: string): Promise<void> {
    const live = sessions.get(name);
    if (live === undefined) return;
    if (live.isBusy())
      throw new SessionError(
        "conflict",
        "Wait for the current message to finish",
        false,
      );
    sessions.delete(name);
    fn.releaseCaller(name);
    await live.dispose();
  }
```

Before (return statement)
```ts
  return {
    agentBinding,
    callChain,
    releaseCaller,
    askFrom,
```

After
```ts
  return {
    agentBinding,
    callChain,
    askFrom,
```

`src/main/chat/manager/api.ts` (modify: move the six members into a new `LiveSessionsApi`, keep `Bound` consistent)

Before
```ts
export type AgentChatsApi = {
  agentBinding(name: string, root: string): AgentBinding;
  callChain(
    agents: CustomAgentStore,
    from: string,
  ): { agentIds: string[]; depth: number };
  releaseCaller(name: string): void;
  askFrom(agents: CustomAgentStore, callerName: string, text: string): string;
```
```ts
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
```

After
```ts
export type AgentChatsApi = {
  agentBinding(name: string, root: string): AgentBinding;
  callChain(
    agents: CustomAgentStore,
    from: string,
  ): { agentIds: string[]; depth: number };
  askFrom(agents: CustomAgentStore, callerName: string, text: string): string;
```
```ts
export type SessionsApi = {
  sharedBlock(repoPath: string): string[];
  sessionFor(name: string): Promise<RepoSession>;
};

/** Moved out in D-34: these six read-only/dispose helpers were the small back-calls that caused the
 * resolve/builders, agent-chats/chat-ops and sessions/chat-ops cycles. One owner, no cycle. */
export type LiveSessionsApi = {
  existing(name: string): RepoSession | null;
  history(name: string): { messages: Message[]; contextTokens: number | null };
  state(name: string): {
    state: ChatStateName;
    runId?: string;
    instructionsPending: boolean;
    pendingQuestion?: PendingQuestion;
  };
  disposeSession(name: string): Promise<void>;
  disposeAll(): Promise<void>;
  releaseCaller(name: string): void;
};

export type ChatOpsApi = {
  send(
```

Before (`Bound`)
```ts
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
```

After
```ts
export type Bound = LocksApi &
  ResolveApi &
  SettingsApi &
  RepoListApi &
  BuildersApi &
  AgentChatsApi &
  LiveSessionsApi &
  SessionsApi &
  ChatOpsApi &
  WorktreeOpsApi &
  GroupOpsApi &
  CleanupApi &
  DelegationApi;
```

(No import lines change in `api.ts` this step — `RepoSession`, `ChatStateName`, `Message`, and `PendingQuestion` are all still used, just by `LiveSessionsApi` and `SessionsApi` instead of by `ChatOpsApi`.)

`src/main/chat/manager/session-manager.ts` (modify: build `live-sessions.ts`, add it to `parts`, fix the two public methods it now owns)

Before
```ts
import { createGroupOps } from "./group-ops.js";
import { createLocks } from "./locks.js";
import { createRepoList } from "./repo-list.js";
import { createResolve } from "./resolve.js";
import { createSessions } from "./sessions.js";
import { createSettingsOps } from "./settings-ops.js";
import { createWorktreeOps } from "./worktree-ops.js";
import type { ManagerOptions, SessionManager } from "./types.js";

export function createSessionManager(options: ManagerOptions): SessionManager {
  const ctx = createContext(options);
  const locks = createLocks(ctx);
  const resolve = createResolve(ctx);
  const settings = createSettingsOps(ctx);
  const repoList = createRepoList(ctx);
  const builders = createBuilders(ctx);
  const agentChats = createAgentChats(ctx);
  const sessions = createSessions(ctx);
  const chatOps = createChatOps(ctx);
  const worktrees = createWorktreeOps(ctx);
  const groups = createGroupOps(ctx);
  const cleanup = createCleanupOps(ctx);
  const delegation = createDelegation(ctx);

  // The only place the table is filled. After this loop every ctx.fn call has a target.
  const table: Record<string, unknown> = ctx.fn;
  const parts = [
    locks,
    resolve,
    settings,
    repoList,
    builders,
    agentChats,
    sessions,
    chatOps,
    worktrees,
    groups,
    cleanup,
    delegation,
  ];
```

After
```ts
import { createGroupOps } from "./group-ops.js";
import { createLiveSessions } from "./live-sessions.js";
import { createLocks } from "./locks.js";
import { createRepoList } from "./repo-list.js";
import { createResolve } from "./resolve.js";
import { createSessions } from "./sessions.js";
import { createSettingsOps } from "./settings-ops.js";
import { createWorktreeOps } from "./worktree-ops.js";
import type { ManagerOptions, SessionManager } from "./types.js";

export function createSessionManager(options: ManagerOptions): SessionManager {
  const ctx = createContext(options);
  const locks = createLocks(ctx);
  const resolve = createResolve(ctx);
  const settings = createSettingsOps(ctx);
  const repoList = createRepoList(ctx);
  const builders = createBuilders(ctx);
  const live = createLiveSessions(ctx);
  const agentChats = createAgentChats(ctx);
  const sessions = createSessions(ctx);
  const chatOps = createChatOps(ctx);
  const worktrees = createWorktreeOps(ctx);
  const groups = createGroupOps(ctx);
  const cleanup = createCleanupOps(ctx);
  const delegation = createDelegation(ctx);

  // The only place the table is filled. After this loop every ctx.fn call has a target.
  const table: Record<string, unknown> = ctx.fn;
  const parts = [
    locks,
    resolve,
    settings,
    repoList,
    builders,
    live,
    agentChats,
    sessions,
    chatOps,
    worktrees,
    groups,
    cleanup,
    delegation,
  ];
```

Before (the two public methods `history`/`state` now come from, below in the same file)
```ts
    history: chatOps.history,
    state: chatOps.state,
```

After
```ts
    history: live.history,
    state: live.state,
```

**Verify:** `npm run typecheck`, then every `check:*` script and `npm run check:boundaries`. No import edges changed (the new file only imports `api.ts` and `context.ts`, same as every other module today), so `check:boundaries` is unaffected; the checks that exercise the public `history`/`state`/`send`/`reset` surface (`check:repos`, `check:worktree`, `check:agents`, `check:builder`, `check:sidebar`) are the ones that would show a wiring mistake.

### ✅ Step 3: Convert `resolve.ts` to explicit deps, and reorder the build sequence

Landed: `ManagerState` added in `context.ts`; `ResolveApi` moved into `resolve.ts`; `createResolve(state: ManagerState)`; `api.ts` imports `ResolveApi` from `resolve.ts`; `session-manager.ts` build order matches the dependency graph and `worktrees` renamed to `worktreeOps`.

- **Files:** `src/main/chat/manager/context.ts`, `src/main/chat/manager/resolve.ts`, `src/main/chat/manager/api.ts`, `src/main/chat/manager/session-manager.ts`
- **Change:** Add `ManagerState` (today's `ManagerContext` minus `fn`) alongside the existing `ManagerContext`/`Ctx<K>`, so modules can start taking it. Convert `resolve.ts`, the only module with zero manager dependencies, to `createResolve(state: ManagerState): ResolveApi`. Reorder `session-manager.ts`'s build sequence to the final dependency order now, while every module still only takes `ctx` (which satisfies `ManagerState` structurally, since it has every field `ManagerState` has, plus `fn`) — this is safe because no module calls another module's function while it is being built, so the order they are constructed in does not change behavior until a module starts taking an explicit `deps` object built from the real, already-constructed values.

**Code**

`src/main/chat/manager/context.ts` (modify: add `ManagerState` right after `ManagerContext`)

Before
```ts
export type ManagerContext = {
  readonly options: ManagerOptions;
  readonly store: ManagerOptions["store"];
  readonly worktrees: ManagerOptions["worktrees"];
  readonly agentRepos: NonNullable<ManagerOptions["agentRepos"]>;
  readonly files: ManagerOptions["files"];
  readonly emit: ManagerOptions["emit"];
  readonly sessions: Map<string, RepoSession>;
  readonly builders: Map<string, BuilderRecord>;
  /** Worktree ids whose Remove is in flight, so a second click cannot run beside the first. */
  readonly removing: Set<string>;
  /** Callee -> the caller that is waiting on it, for as long as that call lasts. */
  readonly calledBy: Map<string, string>;
  /** Chat name -> real checkout paths this send has reserved until session.send returns. */
  readonly reserved: Map<string, string[]>;
  /** The old `let shuttingDown`. An object field, so every module sees the change. */
  readonly flags: { shuttingDown: boolean };
  /** Functions of other modules. Filled once by session-manager.ts, so a factory must not call it while it is being built. */
  readonly fn: Bound;
};
```

After
```ts
export type ManagerContext = {
  readonly options: ManagerOptions;
  readonly store: ManagerOptions["store"];
  readonly worktrees: ManagerOptions["worktrees"];
  readonly agentRepos: NonNullable<ManagerOptions["agentRepos"]>;
  readonly files: ManagerOptions["files"];
  readonly emit: ManagerOptions["emit"];
  readonly sessions: Map<string, RepoSession>;
  readonly builders: Map<string, BuilderRecord>;
  /** Worktree ids whose Remove is in flight, so a second click cannot run beside the first. */
  readonly removing: Set<string>;
  /** Callee -> the caller that is waiting on it, for as long as that call lasts. */
  readonly calledBy: Map<string, string>;
  /** Chat name -> real checkout paths this send has reserved until session.send returns. */
  readonly reserved: Map<string, string[]>;
  /** The old `let shuttingDown`. An object field, so every module sees the change. */
  readonly flags: { shuttingDown: boolean };
  /** Functions of other modules. Filled once by session-manager.ts, so a factory must not call it while it is being built. */
  readonly fn: Bound;
};

/** D-34: the state every module shares, with no function table. A module converted to explicit deps
 * takes this; a module not yet converted still takes `Ctx<K>` (which has every field this type has, plus
 * `fn`), so the same `ctx` object satisfies both during the move. */
export type ManagerState = Omit<ManagerContext, "fn">;
```

`src/main/chat/manager/resolve.ts` (modify: the signature only — the body is unchanged from Step 1)

Before
```ts
import { isGroup, type BuilderRecord, type GroupRecord, type Resolved } from "./types.js";
import type { ResolveApi } from "./api.js";
import type { Ctx } from "./context.js";

export function createResolve(ctx: Ctx<never>): ResolveApi {
  const { options, store, worktrees, builders } = ctx;
```

After
```ts
import { isGroup, type BuilderRecord, type GroupRecord, type Resolved } from "./types.js";
import type { ManagerState } from "./context.js";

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
  builderRecord(name: string): BuilderRecord;
  resolve(name: string): Resolved;
  chatCheckouts(name: string): { name: string; path: string }[];
  parentOf(name: string): RepoRecord;
  repoLabel(repo: RepoRecord): string;
  worktreeLabel(parent: RepoRecord, branch: string, many: boolean): string;
  freshId(): string;
  isDirectory(folder: string): boolean;
  asSession(error: unknown): SessionError;
};

export function createResolve(state: ManagerState): ResolveApi {
  const { options, store, worktrees, builders } = state;
```

(`GroupLayout`, `RepoRecord`, `CustomAgentStore`, `SessionError` are already imported at the top of `resolve.ts` for the function bodies, so moving the type in does not add any new import — it reuses the same ones. Nothing else in the file changes: every function body is exactly Step 1's.)

`src/main/chat/manager/api.ts` (modify: remove `ResolveApi`, import it instead, prune now-dead imports)

Before
```ts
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
  builderRecord(name: string): BuilderRecord;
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
```

After
```ts
import type { AgentBinding, RepoSession } from "../session/session-types.js";
import type { BuilderRecord, GroupRecord } from "./types.js";
import type { ResolveApi } from "./resolve.js";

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

export type SettingsApi = {
```

(`GroupLayout`, `SessionError`, and `Resolved` had no other reader in `api.ts` once `ResolveApi` moves out, so they are removed from the import lines; `RepoRecord`, `CustomAgentStore`, `BuilderRecord`, and `GroupRecord` stay — `RepoListApi`, `BuildersApi`, `AgentChatsApi`, and `GroupOpsApi` still use them and have not moved yet.)

`src/main/chat/manager/session-manager.ts` (modify: reorder the whole build sequence to the final dependency order, and rename `worktrees` to `worktreeOps` to match the module's own name)

Before
```ts
  const ctx = createContext(options);
  const locks = createLocks(ctx);
  const resolve = createResolve(ctx);
  const settings = createSettingsOps(ctx);
  const repoList = createRepoList(ctx);
  const builders = createBuilders(ctx);
  const live = createLiveSessions(ctx);
  const agentChats = createAgentChats(ctx);
  const sessions = createSessions(ctx);
  const chatOps = createChatOps(ctx);
  const worktrees = createWorktreeOps(ctx);
  const groups = createGroupOps(ctx);
  const cleanup = createCleanupOps(ctx);
  const delegation = createDelegation(ctx);

  // The only place the table is filled. After this loop every ctx.fn call has a target.
  const table: Record<string, unknown> = ctx.fn;
  const parts = [
    locks,
    resolve,
    settings,
    repoList,
    builders,
    live,
    agentChats,
    sessions,
    chatOps,
    worktrees,
    groups,
    cleanup,
    delegation,
  ];
```

After
```ts
  const ctx = createContext(options);

  // Build order matches the dependency graph in docs/dependency-injection.md Level 4: each module only
  // needs modules already built above it. No module calls fn while it is being built, so this reorder is
  // itself a no-op; it is done once here so each later step only has to change one line.
  const resolve = createResolve(ctx);
  const repoList = createRepoList(ctx);
  const builders = createBuilders(ctx);
  const live = createLiveSessions(ctx);
  const locks = createLocks(ctx);
  const settings = createSettingsOps(ctx);
  const agentChats = createAgentChats(ctx);
  const groups = createGroupOps(ctx);
  const worktreeOps = createWorktreeOps(ctx);
  const cleanup = createCleanupOps(ctx);
  const sessions = createSessions(ctx);
  const chatOps = createChatOps(ctx);
  const delegation = createDelegation(ctx);

  // The only place the table is filled. After this loop every ctx.fn call has a target.
  const table: Record<string, unknown> = ctx.fn;
  const parts = [
    resolve,
    repoList,
    builders,
    live,
    locks,
    settings,
    agentChats,
    groups,
    worktreeOps,
    cleanup,
    sessions,
    chatOps,
    delegation,
  ];
```

Also rename every other use of `worktrees` (the module) in the same file's return statement — `worktrees.branches` → `worktreeOps.branches`, `worktrees.addWorktree` → `worktreeOps.addWorktree`, `worktrees.removeWorktree` → `worktreeOps.removeWorktree` — three lines, no behavior change. (`ctx.worktrees`, the `WorktreeStore`, is a different field and is not renamed; it is only read inside `workspace()` via `ctx.store`/`ctx.worktrees`, not through this local variable.)

**Verify:** `npm run typecheck`, every `check:*` script, `npm run check:boundaries`. The reorder alone cannot change behavior (nothing calls `fn` during construction), so a failure here would mean a typo in the rename, not a real regression.

### ✅ Step 4: Convert `repo-list.ts` to explicit deps

Landed: `RepoListApi` moved into `repo-list.ts`; `createRepoList(state, { resolve })`; `fn.*` calls became `resolve.*`; `api.ts` imports `RepoListApi` from `repo-list.ts` and dropped `RepoListItem`; `session-manager.ts` passes `{ resolve }`.

- **Files:** `src/main/chat/manager/repo-list.ts`, `src/main/chat/manager/api.ts`, `src/main/chat/manager/session-manager.ts`

**Code**

`src/main/chat/manager/repo-list.ts` (replace the whole file)
```ts
// Rows for the repo list: label, state, history flag, for a repo, a worktree, a group, or an agent chat.
import { isAgentChatId } from "../../../shared/custom-agents.js";
import { isBuilderId } from "../../../shared/instruction-draft.js";
import type { RepoListItem } from "../../../shared/ipc.js";
import {
  AgentStoreError,
  type CustomAgentStore,
} from "../../store/agent-store.js";
import type { RepoRecord } from "../../store/settings-store.js";
import { isGroup } from "./types.js";
import type { ManagerState } from "./context.js";
import type { ResolveApi } from "./resolve.js";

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

export function createRepoList(
  state: ManagerState,
  deps: { resolve: ResolveApi },
): RepoListApi {
  const { options, store, worktrees, sessions } = state;
  const { resolve } = deps;

  function labelOf(name: string): string {
    const row = repos().find((item) => item.name === name);
    return row?.label ?? name;
  }

  /** Agent chats and builder chats keep their own chat file and never use the rules marker. */
  function hasOwnChat(name: string): boolean {
    return isAgentChatId(name) || isBuilderId(name);
  }

  /** The agent's saved model for a repo row, or nothing when it has none or the agent is gone. */
  function agentModelOf(
    agents: CustomAgentStore,
    agentId: string,
  ): { agentModel?: string } {
    try {
      const model = agents.read(agentId).model;
      return model === undefined || model === null || model === ""
        ? {}
        : { agentModel: model };
    } catch (error) {
      if (error instanceof AgentStoreError) return {};
      throw error;
    }
  }

  function rowFor(repo: RepoRecord, setupComplete: boolean): RepoListItem {
    const session = sessions.get(repo.name);
    const live =
      session && session.path() === repo.path ? session.state() : null;
    return {
      name: repo.name,
      label: resolve.repoLabel(repo),
      worktree: false,
      parent: null,
      state: live?.state ?? (setupComplete ? "ready" : "needsSetup"),
      pendingQuestion: live?.pendingQuestion !== undefined,
      hasHistory: store.hasChatHistory(repo.path),
    };
  }

  function repos(): RepoListItem[] {
    const current = store.view();
    if (current.folder === null || current.folderMissing) return [];
    const scanned = store.listRepos(current.folder);
    const many = scanned.length > 1;
    const rows = scanned.map((repo) => rowFor(repo, current.setupComplete));
    for (const record of worktrees.list()) {
      if (isGroup(record)) {
        const parents = resolve.groupParents(record, scanned);
        if (parents === undefined) continue;
        if (!resolve.groupFoldersExist(record)) {
          worktrees.remove(record.id);
          continue;
        }
        const session = sessions.get(record.id);
        const live =
          session && session.path() === record.path ? session.state() : null;
        rows.push({
          name: record.id,
          label:
            record.inPlace === true
              ? resolve.inPlaceLabel(parents)
              : resolve.groupLabel(parents, record.branch),
          worktree: true,
          parent: null,
          members: record.members.map((member) => member.parentName),
          ...(record.inPlace === true ? { inPlace: true as const } : {}),
          state:
            live?.state ?? (current.setupComplete ? "ready" : "needsSetup"),
          pendingQuestion: live?.pendingQuestion !== undefined,
          hasHistory: store.hasChatHistory(record.path),
        });
        continue;
      }
      const parent = resolve.scannedParent(
        scanned,
        record.parentName,
        record.parentPath,
      );
      if (parent === undefined) continue;
      if (!resolve.isDirectory(record.path)) {
        worktrees.remove(record.id);
        continue;
      }
      const session = sessions.get(record.id);
      const live =
        session && session.path() === record.path ? session.state() : null;
      rows.push({
        name: record.id,
        label: resolve.worktreeLabel(parent, record.branch, many),
        worktree: true,
        parent: parent.name,
        state: live?.state ?? (current.setupComplete ? "ready" : "needsSetup"),
        pendingQuestion: live?.pendingQuestion !== undefined,
        hasHistory: store.hasChatHistory(record.path),
      });
    }
    const customAgents = options.customAgents;
    if (customAgents !== undefined) {
      const root = resolve.workspaceRoot();
      for (const record of customAgents.listChats(root, "open")) {
        const live = sessions.get(record.id)?.state() ?? null;
        rows.push({
          name: record.id,
          label: customAgents.chatLabel(record),
          worktree: false,
          parent: null,
          agent: true,
          ...agentModelOf(customAgents, record.agentId),
          state:
            live?.state ?? (current.setupComplete ? "ready" : "needsSetup"),
          pendingQuestion: live?.pendingQuestion !== undefined,
          hasHistory: store.hasChatHistory(root, record.id),
        });
      }
    }
    return rows;
  }

  return { labelOf, hasOwnChat, agentModelOf, rowFor, repos };
}
```

`src/main/chat/manager/api.ts` (modify: remove `RepoListApi`, import it instead, prune `RepoListItem`)

Before
```ts
import type {
  ChatStateName,
  Message,
  PendingQuestion,
  RepoListItem,
  Settings,
} from "../../../shared/ipc.js";
```
```ts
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
```

After
```ts
import type {
  ChatStateName,
  Message,
  PendingQuestion,
  Settings,
} from "../../../shared/ipc.js";
```
```ts
import type { RepoListApi } from "./repo-list.js";
```
```ts
export type BuildersApi = {
```

(Add the `import type { RepoListApi } from "./repo-list.js";` line next to the other manager-local imports already added in Step 3, e.g. right after `import type { ResolveApi } from "./resolve.js";`.)

`src/main/chat/manager/session-manager.ts` (modify: one line)

Before
```ts
  const repoList = createRepoList(ctx);
```

After
```ts
  const repoList = createRepoList(ctx, { resolve });
```

**Verify:** `npm run typecheck`, `npm run check:boundaries` (new edge: `repo-list.ts` → `resolve.ts`, expected, matches the diagram), `npm run check:repos`, `npm run check:sidebar` (both build the manager and read `repos()`).

### ✅ Step 5: Convert `builders.ts` to explicit deps

Landed: `BuildersApi` moved into `builders.ts`; `createBuilders(state, { resolve })`; `fn.resolve`/`fn.workspaceRoot`/`fn.builderRecord` became `resolve.*`; `api.ts` imports `BuildersApi` from `builders.ts` and dropped `InstructionDraft`, `InstructionKind`, and `BuilderRecord`; `session-manager.ts` passes `{ resolve }`.

- **Files:** `src/main/chat/manager/builders.ts`, `src/main/chat/manager/api.ts`, `src/main/chat/manager/session-manager.ts`

**Code**

`src/main/chat/manager/builders.ts` (replace the whole file)
```ts
// A builder chat's lifecycle: start, bind its prompt, publish a draft, change its model, discard it.
import { randomBytes } from "node:crypto";
import {
  isBuilderId,
  type InstructionDraft,
  type InstructionKind,
} from "../../../shared/instruction-draft.js";
import { SessionError } from "../session/session-error.js";
import type { AgentBinding } from "../session/session-types.js";
import { buildBuilderPrompt } from "../../instructions/builder-prompt.js";
import { MAX_BUILDERS, type BuilderRecord } from "./types.js";
import type { ManagerState } from "./context.js";
import type { ResolveApi } from "./resolve.js";

export type BuildersApi = {
  builderBinding(name: string, record: BuilderRecord): AgentBinding;
  publishDraft(name: string, draft: InstructionDraft): void;
  freshBuilderId(): string;
  startBuilder(repo: string, kind: InstructionKind): { name: string };
  discardBuilder(name: string): Promise<void>;
  setBuilderModel(name: string, model: string): void;
  dropBuilderFiles(): void;
};

export function createBuilders(
  state: ManagerState,
  deps: { resolve: ResolveApi },
): BuildersApi {
  const { store, emit, sessions, builders, flags } = state;
  const { resolve } = deps;

  function builderBinding(name: string, record: BuilderRecord): AgentBinding {
    return {
      chatId: name,
      mode: "agent",
      prompt: (text, seed) =>
        buildBuilderPrompt({
          kind: record.kind,
          repoPath: record.repoPath,
          workspaceRoot: record.root,
          text,
          seed,
        }),
      model: () => record.model,
    };
  }

  function publishDraft(name: string, draft: InstructionDraft): void {
    if (!builders.has(name)) return; // discarded while the tool ran
    emit({ type: "builder.draft", repo: name, draft });
  }

  function freshBuilderId(): string {
    for (;;) {
      const name = `bld_${randomBytes(4).toString("hex")}`;
      if (!builders.has(name)) return name;
    }
  }

  function startBuilder(repo: string, kind: InstructionKind): { name: string } {
    if (flags.shuttingDown)
      throw new SessionError("not_ready", "The app is closing", false);
    if (isBuilderId(repo))
      throw new SessionError(
        "invalid_input",
        "A builder cannot start another builder",
        false,
      );
    if (builders.size >= MAX_BUILDERS)
      throw new SessionError(
        "conflict",
        "Close a builder before you start another",
        false,
      );
    const target = resolve.resolve(repo);
    const name = freshBuilderId();
    builders.set(name, {
      repoPath: target.path,
      root: resolve.workspaceRoot(),
      kind,
      model: null,
    });
    return { name };
  }

  async function discardBuilder(name: string): Promise<void> {
    const record = builders.get(name);
    if (record === undefined) return;
    builders.delete(name);
    const session = sessions.get(name);
    sessions.delete(name);
    if (session !== undefined) await session.dispose();
    try {
      store.deleteChat(record.repoPath, name);
    } catch {
      // The file may never have been written.
    }
  }

  function setBuilderModel(name: string, model: string): void {
    const record = resolve.builderRecord(name);
    if (sessions.get(name)?.isBusy() === true) {
      throw new SessionError(
        "conflict",
        "Wait for the builder to finish",
        false,
      );
    }
    record.model = model;
  }

  function dropBuilderFiles(): void {
    for (const [name, record] of builders) {
      try {
        store.deleteChat(record.repoPath, name);
      } catch {
        // Already gone.
      }
    }
    builders.clear();
  }

  return {
    builderBinding,
    publishDraft,
    freshBuilderId,
    startBuilder,
    discardBuilder,
    setBuilderModel,
    dropBuilderFiles,
  };
}
```

`src/main/chat/manager/api.ts` (modify: remove `BuildersApi`, import it instead, prune `InstructionDraft`, `InstructionKind`, `BuilderRecord`)

Before
```ts
import type {
  InstructionDraft,
  InstructionKind,
} from "../../../shared/instruction-draft.js";
```
```ts
import type { BuilderRecord, GroupRecord } from "./types.js";
import type { ResolveApi } from "./resolve.js";
import type { RepoListApi } from "./repo-list.js";
```
```ts
export type BuildersApi = {
  builderBinding(name: string, record: BuilderRecord): AgentBinding;
  publishDraft(name: string, draft: InstructionDraft): void;
  freshBuilderId(): string;
  startBuilder(repo: string, kind: InstructionKind): { name: string };
  discardBuilder(name: string): Promise<void>;
  setBuilderModel(name: string, model: string): void;
  dropBuilderFiles(): void;
};

export type AgentChatsApi = {
```

After
```ts
import type { GroupRecord } from "./types.js";
import type { ResolveApi } from "./resolve.js";
import type { RepoListApi } from "./repo-list.js";
import type { BuildersApi } from "./builders.js";
```
```ts
export type AgentChatsApi = {
```

(`AgentBinding` stays imported — `AgentChatsApi` still uses it and has not moved yet. Drop the now-empty `instruction-draft.js` import line entirely since `isBuilderId` is not imported in `api.ts` — double check: `api.ts` never imported `isBuilderId`, only the two types, so the whole `import type { InstructionDraft, InstructionKind } from ...` line is deleted.)

`src/main/chat/manager/session-manager.ts` (modify: one line)

Before
```ts
  const builders = createBuilders(ctx);
```

After
```ts
  const builders = createBuilders(ctx, { resolve });
```

**Verify:** `npm run typecheck`, `npm run check:boundaries` (new edge: `builders.ts` → `resolve.ts`), `npm run check:builder`.

### ✅ Step 6: Convert `live-sessions.ts` to explicit deps

Landed: `LiveSessionsApi` moved into `live-sessions.ts`; `createLiveSessions(state, { resolve, repoList, builders })`; public `state` implemented as `state_` and exported as `state`; `fn.*` calls became `resolve.*` / `repoList.hasOwnChat` / `builders.dropBuilderFiles`; `api.ts` imports `LiveSessionsApi` from `live-sessions.ts` and dropped `ChatStateName`, `Message`, and `PendingQuestion`; `session-manager.ts` passes `{ resolve, repoList, builders }`. Deviation: kept the three existing comments from Step 2 (`NO_DIRTY` stub note, `releaseCaller` JSDoc, `disposeSession` JSDoc) that the Step 6 replacement block omitted; the conversion step did not mention dropping them.

- **Files:** `src/main/chat/manager/live-sessions.ts`, `src/main/chat/manager/api.ts`, `src/main/chat/manager/session-manager.ts`

**Code**

`src/main/chat/manager/live-sessions.ts` (replace the whole file)
```ts
// Read-only helpers and session teardown shared by every module: existing/history/state, and the dispose
// calls that used to call back into chat-ops, sessions, and agent-chats, so those three stop needing
// each other (D-34).
import type { ChatStateName, Message, PendingQuestion } from "../../../shared/ipc.js";
import type { RepoSession } from "../session/session-types.js";
import type { ManagerState } from "./context.js";
import type { BuildersApi } from "./builders.js";
import type { RepoListApi } from "./repo-list.js";
import type { ResolveApi } from "./resolve.js";

export type LiveSessionsApi = {
  existing(name: string): RepoSession | null;
  history(name: string): { messages: Message[]; contextTokens: number | null };
  state(name: string): {
    state: ChatStateName;
    runId?: string;
    instructionsPending: boolean;
    pendingQuestion?: PendingQuestion;
  };
  disposeSession(name: string): Promise<void>;
  disposeAll(): Promise<void>;
  releaseCaller(name: string): void;
};

export function createLiveSessions(
  state: ManagerState,
  deps: { resolve: ResolveApi; repoList: RepoListApi; builders: BuildersApi },
): LiveSessionsApi {
  const { store, files, sessions, calledBy } = state;
  const { resolve, repoList, builders } = deps;

  function existing(name: string): RepoSession | null {
    const repo = resolve.resolve(name);
    const current = sessions.get(repo.name);
    if (current === undefined || current.path() !== repo.path) return null;
    return current;
  }

  function history(name: string): {
    messages: Message[];
    contextTokens: number | null;
  } {
    const session = existing(name);
    if (session) return session.history();
    const repo = resolve.resolve(name);
    const chatId = repoList.hasOwnChat(name) ? name : undefined;
    const chat = store.readChat(repo.path, chatId);
    return { messages: chat.messages, contextTokens: chat.contextTokens };
  }

  // Named `state_` only here: the first parameter of this factory is already `state` (D-34's uniform
  // `createX(state, deps)` shape), and the public method is also named `state`. Exported as `state` below.
  function state_(name: string): {
    state: ChatStateName;
    runId?: string;
    instructionsPending: boolean;
    pendingQuestion?: PendingQuestion;
  } {
    const session = existing(name);
    if (session) return session.state();
    const repo = resolve.resolve(name);
    const current = store.view();
    return {
      state: current.setupComplete ? "ready" : "needsSetup",
      instructionsPending: repoList.hasOwnChat(name)
        ? false
        : files.seenDirty(repo.path) !== 0,
    };
  }

  function releaseCaller(name: string): void {
    for (const [callee, caller] of calledBy) {
      if (caller === name) calledBy.delete(callee);
    }
  }

  async function disposeSession(name: string): Promise<void> {
    const session = sessions.get(name);
    sessions.delete(name);
    if (session === undefined) return;
    releaseCaller(name);
    await session.dispose();
  }

  async function disposeAll(): Promise<void> {
    const closing = [...sessions.entries()];
    sessions.clear();
    await Promise.all(
      closing.map(async ([name, session]) => {
        releaseCaller(name);
        await session.dispose();
      }),
    );
    builders.dropBuilderFiles();
  }

  return { existing, history, state: state_, disposeSession, disposeAll, releaseCaller };
}
```

`src/main/chat/manager/api.ts` (modify: remove `LiveSessionsApi`, import it instead, prune `ChatStateName`, `Message`, `PendingQuestion`)

Before
```ts
import type {
  ChatStateName,
  Message,
  PendingQuestion,
  Settings,
} from "../../../shared/ipc.js";
```
```ts
export type SessionsApi = {
  sharedBlock(repoPath: string): string[];
  sessionFor(name: string): Promise<RepoSession>;
};

/** Moved out in D-34: these six read-only/dispose helpers were the small back-calls that caused the
 * resolve/builders, agent-chats/chat-ops and sessions/chat-ops cycles. One owner, no cycle. */
export type LiveSessionsApi = {
  existing(name: string): RepoSession | null;
  history(name: string): { messages: Message[]; contextTokens: number | null };
  state(name: string): {
    state: ChatStateName;
    runId?: string;
    instructionsPending: boolean;
    pendingQuestion?: PendingQuestion;
  };
  disposeSession(name: string): Promise<void>;
  disposeAll(): Promise<void>;
  releaseCaller(name: string): void;
};

export type ChatOpsApi = {
```

After
```ts
import type { Settings } from "../../../shared/ipc.js";
```
```ts
import type { LiveSessionsApi } from "./live-sessions.js";
```
```ts
export type SessionsApi = {
  sharedBlock(repoPath: string): string[];
  sessionFor(name: string): Promise<RepoSession>;
};

export type ChatOpsApi = {
```

(`RepoSession` stays imported in `api.ts` — `SessionsApi` still uses it, and `SessionsApi` has not moved yet.)

`src/main/chat/manager/session-manager.ts` (modify: one line)

Before
```ts
  const live = createLiveSessions(ctx);
```

After
```ts
  const live = createLiveSessions(ctx, { resolve, repoList, builders });
```

**Verify:** `npm run typecheck`, `npm run check:boundaries` (new edges: `live-sessions.ts` → `resolve.ts`, `repo-list.ts`, `builders.ts`), `npm run check:repos`, `npm run check:worktree`, `npm run check:agents`, `npm run check:builder` (all read `history`/`state` or dispose a session).

### ✅ Step 7: Convert `locks.ts` to explicit deps

Landed: `LocksApi` moved into `locks.ts`; `createLocks(state, { resolve, repoList })`; `fn.workspaceRepo`/`fn.labelOf` became `resolve.workspaceRepo` / `repoList.labelOf`; `api.ts` imports `LocksApi` from `locks.ts`; `session-manager.ts` passes `{ resolve, repoList }`. Unconverted modules still call `fn.*` for lock functions.

- **Files:** `src/main/chat/manager/locks.ts`, `src/main/chat/manager/api.ts`, `src/main/chat/manager/session-manager.ts`

**Code**

`src/main/chat/manager/locks.ts` (replace the whole file)
```ts
// Which chats may run at once: busy counts, and the repo-path claims that stop two chats editing one checkout.
import { isAgentChatId } from "../../../shared/custom-agents.js";
import { isBuilderId } from "../../../shared/instruction-draft.js";
import { inUseMessage, isWorktreeId } from "../../../shared/ipc.js";
import { SessionError } from "../session/session-error.js";
import type { ManagerState } from "./context.js";
import type { RepoListApi } from "./repo-list.js";
import type { ResolveApi } from "./resolve.js";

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

export function createLocks(
  state: ManagerState,
  deps: { resolve: ResolveApi; repoList: RepoListApi },
): LocksApi {
  const { worktrees, sessions, reserved } = state;
  const { resolve, repoList } = deps;

  function anyBusy(): boolean {
    return busyCount() > 0;
  }

  function busyCount(): number {
    let count = 0;
    for (const session of sessions.values()) {
      if (session.isBusy()) count += 1;
    }
    return count;
  }

  function claimsOf(name: string): string[] {
    if (isWorktreeId(name)) {
      const record = worktrees.get(name);
      if (
        record !== null &&
        record.inPlace === true &&
        record.members !== undefined
      ) {
        return record.members.map((member) => member.parentPath);
      }
      return [];
    }
    if (isAgentChatId(name) || isBuilderId(name)) return [];
    try {
      return [resolve.workspaceRepo(name).path];
    } catch {
      return [];
    }
  }

  function overlaps(
    left: readonly string[],
    right: readonly string[],
  ): boolean {
    return left.some((path) => right.includes(path));
  }

  /** The label of another busy or reserved chat whose claims intersect `claims`, or null. */
  function lockedBy(name: string, claims: readonly string[]): string | null {
    if (claims.length === 0) return null;
    for (const [other, session] of sessions) {
      if (other === name) continue;
      if (!session.isBusy()) continue;
      if (overlaps(claims, claimsOf(other))) return repoList.labelOf(other);
    }
    for (const [other, held] of reserved) {
      if (other === name) continue;
      if (overlaps(claims, held)) return repoList.labelOf(other);
    }
    return null;
  }

  function refuseIfMembersLocked(
    memberNames: readonly string[],
    memberPaths: readonly string[],
  ): void {
    for (let index = 0; index < memberPaths.length; index += 1) {
      const path = memberPaths[index];
      const memberName = memberNames[index];
      if (path === undefined || memberName === undefined) continue;
      const holder = lockedBy("", [path]);
      if (holder !== null)
        throw new SessionError(
          "conflict",
          inUseMessage(memberName, holder),
          false,
        );
    }
  }

  function firstLockedMember(
    name: string,
    claims: readonly string[],
  ): string | null {
    const record = isWorktreeId(name) ? worktrees.get(name) : null;
    if (record?.members === undefined) return null;
    for (const member of record.members) {
      if (lockedBy(name, [member.parentPath]) !== null)
        return member.parentName;
    }
    return claims.length === 0 ? null : (record.members[0]?.parentName ?? null);
  }

  return {
    anyBusy,
    busyCount,
    claimsOf,
    lockedBy,
    refuseIfMembersLocked,
    firstLockedMember,
  };
}
```

`src/main/chat/manager/api.ts` (modify: remove `LocksApi`, import it instead — no shared imports to prune, `LocksApi` used only primitives)

Before
```ts
import type { AgentBinding, RepoSession } from "../session/session-types.js";
import type { BuilderRecord, GroupRecord } from "./types.js";
import type { ResolveApi } from "./resolve.js";
import type { RepoListApi } from "./repo-list.js";
import type { BuildersApi } from "./builders.js";
import type { LiveSessionsApi } from "./live-sessions.js";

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

export type SettingsApi = {
```

After
```ts
import type { AgentBinding, RepoSession } from "../session/session-types.js";
import type { BuilderRecord, GroupRecord } from "./types.js";
import type { ResolveApi } from "./resolve.js";
import type { RepoListApi } from "./repo-list.js";
import type { BuildersApi } from "./builders.js";
import type { LiveSessionsApi } from "./live-sessions.js";
import type { LocksApi } from "./locks.js";

export type SettingsApi = {
```

`src/main/chat/manager/session-manager.ts` (modify: one line)

Before
```ts
  const locks = createLocks(ctx);
```

After
```ts
  const locks = createLocks(ctx, { resolve, repoList });
```

**Verify:** `npm run typecheck`, `npm run check:boundaries` (new edges: `locks.ts` → `resolve.ts`, `repo-list.ts`), `npm run check:worktree` (exercises busy/lock refusals).

### ✅ Step 8: Convert `settings-ops.ts` to explicit deps

Landed: `SettingsApi` moved into `settings-ops.ts`; `createSettingsOps(state, { locks, live })`; `fn.anyBusy`/`fn.disposeAll` became `locks.anyBusy` / `live.disposeAll`; `api.ts` imports `SettingsApi` from `settings-ops.ts` and dropped `Settings`, `ProviderId`, and `SettingsPatch` (`RepoRecord` kept for `GroupOpsApi`); `session-manager.ts` passes `{ locks, live }`.

- **Files:** `src/main/chat/manager/settings-ops.ts`, `src/main/chat/manager/api.ts`, `src/main/chat/manager/session-manager.ts`

**Code**

`src/main/chat/manager/settings-ops.ts` (replace the whole file)
```ts
// Settings, the key, and the model list. A change that can break a running agent waits until none is busy.
import { SessionError, errorText } from "../session/session-error.js";
import { AgentCallError } from "../agent/errors.js";
import type { Settings } from "../../../shared/ipc.js";
import { PROVIDERS, unavailableProviderMessage, type ProviderId } from "../../../shared/providers.js";
import type { SettingsPatch } from "../../store/settings-store.js";
import type { ManagerState } from "./context.js";
import type { LiveSessionsApi } from "./live-sessions.js";
import type { LocksApi } from "./locks.js";

export type SettingsApi = {
  view(): Settings;
  save(partial: SettingsPatch): Promise<Settings>;
  setKey(key: string, provider?: ProviderId): Promise<void>;
  clearKey(provider?: ProviderId): Promise<void>;
  listModels(provider?: ProviderId): Promise<{ id: string; label: string }[]>;
};

export function createSettingsOps(
  state: ManagerState,
  deps: { locks: LocksApi; live: LiveSessionsApi },
): SettingsApi {
  const { store, options } = state;
  const { locks, live } = deps;

  function view(): Settings {
    return store.view();
  }

  async function save(partial: SettingsPatch): Promise<Settings> {
    if (
      partial.provider !== undefined &&
      !PROVIDERS[partial.provider].available
    ) {
      throw new SessionError(
        "not_ready",
        unavailableProviderMessage(partial.provider),
        false,
      );
    }
    const touchesAgents =
      partial.folder !== undefined ||
      partial.model !== undefined ||
      partial.mode !== undefined ||
      partial.provider !== undefined;
    if (touchesAgents && locks.anyBusy()) {
      throw new SessionError(
        "conflict",
        "Wait for every running agent to finish",
        false,
      );
    }
    const previous = store.view().folder;
    let next: Settings;
    try {
      next = store.save(partial);
    } catch (error) {
      throw new SessionError("io_error", errorText(error), false);
    }
    // A provider switch needs no dispose: a pinned chat keeps its session, and an unpinned one is rebuilt by sessionFor.
    if (next.folder !== previous) await live.disposeAll();
    return next;
  }

  async function setKey(key: string, provider?: ProviderId): Promise<void> {
    if (locks.anyBusy())
      throw new SessionError(
        "conflict",
        "Wait for every running agent to finish",
        false,
      );
    try {
      store.setKey(key, provider ?? store.view().provider);
    } catch (error) {
      throw new SessionError("io_error", errorText(error), false);
    }
    await live.disposeAll();
  }

  async function clearKey(provider?: ProviderId): Promise<void> {
    if (locks.anyBusy())
      throw new SessionError(
        "conflict",
        "Wait for every running agent to finish",
        false,
      );
    store.clearKey(provider ?? store.view().provider);
    await live.disposeAll();
  }

  async function listModels(
    provider?: ProviderId,
  ): Promise<{ id: string; label: string }[]> {
    const chosen = provider ?? store.view().provider;
    const key = store.readKey(chosen);
    if (key === null)
      throw new SessionError(
        "auth",
        `Save a ${PROVIDERS[chosen].label} key first`,
        false,
      );
    try {
      return await options.listModels(chosen, key);
    } catch (error) {
      if (error instanceof SessionError) throw error;
      if (error instanceof AgentCallError)
        throw new SessionError(error.code, error.message, error.retryable);
      throw new SessionError("agent_error", errorText(error), false);
    }
  }

  return { view, save, setKey, clearKey, listModels };
}
```

`src/main/chat/manager/api.ts` (modify: remove `SettingsApi`, import it instead, prune `Settings`, `ProviderId`, `SettingsPatch`)

Before
```ts
import type { Settings } from "../../../shared/ipc.js";
import type { ProviderId } from "../../../shared/providers.js";
```
```ts
import type { RepoRecord, SettingsPatch } from "../../store/settings-store.js";
```
```ts
export type SettingsApi = {
  view(): Settings;
  save(partial: SettingsPatch): Promise<Settings>;
  setKey(key: string, provider?: ProviderId): Promise<void>;
  clearKey(provider?: ProviderId): Promise<void>;
  listModels(provider?: ProviderId): Promise<{ id: string; label: string }[]>;
};

export type BuildersApi = {
```

After
```ts
import type { RepoRecord } from "../../store/settings-store.js";
```
```ts
import type { SettingsApi } from "./settings-ops.js";
```
```ts
export type BuildersApi = {
```

(`RepoRecord` stays — `AgentChatsApi`... no, check carefully: `RepoListApi` (not yet moved, wait `RepoListApi` moved in Step 4 already) — by this point the only remaining local block using `RepoRecord` is `GroupOpsApi`, not yet moved. Keep `RepoRecord`. Drop the `import type { Settings } from "../../../shared/ipc.js";` and `import type { ProviderId } from "../../../shared/providers.js";` lines entirely — nothing else in `api.ts` uses either.)

`src/main/chat/manager/session-manager.ts` (modify: one line)

Before
```ts
  const settings = createSettingsOps(ctx);
```

After
```ts
  const settings = createSettingsOps(ctx, { locks, live });
```

**Verify:** `npm run typecheck`, `npm run check:boundaries` (new edges: `settings-ops.ts` → `locks.ts`, `live-sessions.ts`), `npm run check:jira`/`check:clickup`/`check:github` do not touch this, but `check:providers` builds the full manager and calls `save`/`setKey`/`listModels`.

### ✅ Step 9: Convert `agent-chats.ts` to explicit deps

Landed: `AgentChatsApi` moved into `agent-chats.ts`; `createAgentChats(state, { resolve, live })`; `fn.requireAgents`/`fn.workspaceRoot` became `resolve.requireAgents` / `resolve.workspaceRoot`; `fn.history`/`fn.releaseCaller` became `live.history` / `live.releaseCaller`; local `live` renamed to `liveSession`; `api.ts` imports `AgentChatsApi` from `agent-chats.ts` and dropped `AgentChatSummary`, `AgentChatRecord`, `CustomAgentStore`, and `AgentBinding`; `session-manager.ts` passes `{ resolve, live }`.

- **Files:** `src/main/chat/manager/agent-chats.ts`, `src/main/chat/manager/api.ts`, `src/main/chat/manager/session-manager.ts`

**Code**

`src/main/chat/manager/agent-chats.ts` (replace the whole file)
```ts
// A custom agent's chat: start, close, reopen, delete, the past-chats list, and the ask_agent call chain.
import {
  isAgentChatId,
  PAST_CHATS_MAX,
  type AgentChatSummary,
} from "../../../shared/custom-agents.js";
import { isWorktreeId, type Message } from "../../../shared/ipc.js";
import { buildAgentPrompt } from "../prompts/agent-prompt.js";
import { SessionError } from "../session/session-error.js";
import type { AgentBinding } from "../session/session-types.js";
import {
  AgentStoreError,
  type AgentChatRecord,
  type CustomAgentStore,
} from "../../store/agent-store.js";
import type { ManagerState } from "./context.js";
import type { LiveSessionsApi } from "./live-sessions.js";
import type { ResolveApi } from "./resolve.js";

export type AgentChatsApi = {
  agentBinding(name: string, root: string): AgentBinding;
  callChain(
    agents: CustomAgentStore,
    from: string,
  ): { agentIds: string[]; depth: number };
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

export function createAgentChats(
  state: ManagerState,
  deps: { resolve: ResolveApi; live: LiveSessionsApi },
): AgentChatsApi {
  const { store, sessions, calledBy } = state;
  const { resolve, live } = deps;

  function agentBinding(name: string, root: string): AgentBinding {
    const agents = resolve.requireAgents();
    return {
      chatId: name,
      prompt(text, seed) {
        const record = agents.getChat(name);
        if (record === null)
          throw new SessionError("not_found", "That chat is gone", false);
        let agent: ReturnType<CustomAgentStore["read"]>;
        let memoryFile: string;
        try {
          agent = agents.read(record.agentId);
          memoryFile = agents.ensureMemory(agent.id);
        } catch (error) {
          // not_found: the agent was deleted. io_error: the memory file could not be created.
          if (error instanceof AgentStoreError)
            throw new SessionError(error.code, error.message, false);
          throw error;
        }
        return buildAgentPrompt({
          agentName: agent.name,
          prompt: agent.prompt,
          skills: agents.resolveSkills(agent, root),
          memoryFile,
          workspaceRoot: root,
          text,
          seed,
        });
      },
      model() {
        const record = agents.getChat(name);
        if (record === null)
          throw new SessionError("not_found", "That chat is gone", false);
        try {
          return agents.read(record.agentId).model ?? null;
        } catch (error) {
          if (error instanceof AgentStoreError)
            throw new SessionError(error.code, error.message, false);
          throw error;
        }
      },
    };
  }

  /** The caller, then whoever is waiting on the caller, and so on. agentIds holds the agent of every agent chat in it. */
  function callChain(
    agents: CustomAgentStore,
    from: string,
  ): { agentIds: string[]; depth: number } {
    const agentIds: string[] = [];
    let depth = 0;
    const seen = new Set<string>();
    for (
      let name: string | undefined = from;
      name !== undefined && !seen.has(name);
      name = calledBy.get(name)
    ) {
      seen.add(name);
      depth += 1;
      const record = isAgentChatId(name) ? agents.getChat(name) : null;
      if (record !== null) agentIds.push(record.agentId);
    }
    return { agentIds, depth };
  }

  /** The message the called agent receives: who asks, then the text. */
  function askFrom(
    agents: CustomAgentStore,
    callerName: string,
    text: string,
  ): string {
    const record = isAgentChatId(callerName)
      ? agents.getChat(callerName)
      : null;
    const who =
      record !== null
        ? `the "${agents.chatLabel(record)}" agent`
        : isWorktreeId(callerName)
          ? "a worktree agent"
          : `the ${callerName} repo agent`;
    return `Message from ${who}. Your reply goes back to them as the result of their ask_agent call.\n\n${text}`;
  }

  /** The record of an agent chat that belongs to the current workspace folder. */
  function agentRecord(name: string): AgentChatRecord {
    if (!isAgentChatId(name))
      throw new SessionError(
        "invalid_input",
        "That is not an agent chat",
        false,
      );
    const record = resolve.requireAgents().getChat(name);
    if (record === null || record.folder !== resolve.workspaceRoot()) {
      throw new SessionError("not_found", "That chat is gone", false);
    }
    return record;
  }

  function agentExists(agents: CustomAgentStore, agentId: string): boolean {
    try {
      agents.read(agentId);
      return true;
    } catch (error) {
      if (error instanceof AgentStoreError && error.code === "not_found")
        return false;
      throw error;
    }
  }

  /** Frees the live session of a chat. Refuses while the chat is running. */
  async function disposeIdleSession(name: string): Promise<void> {
    const liveSession = sessions.get(name);
    if (liveSession === undefined) return;
    if (liveSession.isBusy())
      throw new SessionError(
        "conflict",
        "Wait for the current message to finish",
        false,
      );
    sessions.delete(name);
    live.releaseCaller(name);
    await liveSession.dispose();
  }

  /** Deletes the chat file and the record. The folder may be gone, which is fine. */
  function discardAgentChat(
    agents: CustomAgentStore,
    record: AgentChatRecord,
  ): void {
    try {
      store.deleteChat(record.folder, record.id);
    } catch {
      // The folder or the file is already gone. The record is the only thing left.
    }
    agents.removeChat(record.id);
  }

  function summarizeAgentChat(
    agents: CustomAgentStore,
    record: AgentChatRecord,
  ): AgentChatSummary {
    const talk = live
      .history(record.id)
      .messages.filter(
        (message): message is Extract<Message, { role: "user" | "agent" }> =>
          message.role === "user" || message.role === "agent",
      );
    const first = talk.find((message) => message.role === "user");
    return {
      name: record.id,
      label: agents.chatLabel(record),
      closed: record.archived,
      startedAt: record.startedAt,
      lastAt: talk[talk.length - 1]?.at ?? null,
      messageCount: talk.length,
      firstMessage:
        first === undefined
          ? ""
          : first.text.replace(/\s+/g, " ").trim().slice(0, 120),
    };
  }

  function startAgent(agentId: string): { name: string; label: string } {
    const agents = resolve.requireAgents();
    const root = resolve.workspaceRoot();
    const record = agents.addChat(agentId, root);
    return { name: record.id, label: agents.chatLabel(record) };
  }

  async function closeAgentChat(name: string): Promise<void> {
    const agents = resolve.requireAgents();
    const record = agentRecord(name);
    await disposeIdleSession(name);
    if (agentExists(agents, record.agentId)) {
      // The conversation stays: only the flag changes. The next Open resumes the same chat file.
      agents.setChatClosed(name, true);
    } else {
      // The agent is gone, so no Agents screen could list this chat again.
      discardAgentChat(agents, record);
    }
  }

  function reopenAgentChat(name: string): { name: string; label: string } {
    const agents = resolve.requireAgents();
    agentRecord(name);
    const record = agents.setChatClosed(name, false);
    return { name: record.id, label: agents.chatLabel(record) };
  }

  async function deleteAgentChat(name: string): Promise<void> {
    const agents = resolve.requireAgents();
    const record = agentRecord(name);
    if (!record.archived)
      throw new SessionError(
        "conflict",
        "Close the chat before you delete it",
        false,
      );
    await disposeIdleSession(name);
    discardAgentChat(agents, record);
  }

  function agentChats(agentId: string): AgentChatSummary[] {
    const agents = resolve.requireAgents();
    agents.read(agentId); // not_found when the agent was deleted
    const root = resolve.workspaceRoot();
    return agents
      .listChats(root, "all")
      .filter((record) => record.agentId === agentId)
      .map((record) => summarizeAgentChat(agents, record))
      .sort((a, b) =>
        (b.lastAt ?? b.startedAt).localeCompare(a.lastAt ?? a.startedAt),
      )
      .slice(0, PAST_CHATS_MAX);
  }

  function deleteAgent(agentId: string): void {
    const agents = resolve.requireAgents();
    const closed = agents.chatsOf(agentId).filter((record) => record.archived);
    agents.remove(agentId); // not_found when it is already gone, before anything else is deleted
    for (const record of closed) discardAgentChat(agents, record);
  }

  return {
    agentBinding,
    callChain,
    askFrom,
    agentRecord,
    agentExists,
    disposeIdleSession,
    discardAgentChat,
    summarizeAgentChat,
    startAgent,
    closeAgentChat,
    reopenAgentChat,
    deleteAgentChat,
    agentChats,
    deleteAgent,
  };
}
```

`src/main/chat/manager/api.ts` (modify: remove `AgentChatsApi`, import it instead, prune `AgentChatSummary`, `AgentChatRecord`, `CustomAgentStore`, `AgentBinding`)

Before
```ts
import type { AgentChatSummary } from "../../../shared/custom-agents.js";
```
```ts
import type {
  AgentChatRecord,
  CustomAgentStore,
} from "../../store/agent-store.js";
```
```ts
import type { AgentBinding, RepoSession } from "../session/session-types.js";
```
```ts
export type AgentChatsApi = {
  agentBinding(name: string, root: string): AgentBinding;
  callChain(
    agents: CustomAgentStore,
    from: string,
  ): { agentIds: string[]; depth: number };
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
```

After
```ts
import type { RepoSession } from "../session/session-types.js";
```
```ts
import type { AgentChatsApi } from "./agent-chats.js";
```
```ts
export type SessionsApi = {
```

(At this point `CustomAgentStore` had two other readers — `RepoListApi` (moved Step 4) and `ResolveApi` (moved Step 3) — both already gone, so it is only `AgentChatsApi` keeping it alive; prune it now. Same for `AgentBinding` — its other reader was `BuildersApi`, moved Step 5; prune it now, keeping only `RepoSession` from that import line.)

`src/main/chat/manager/session-manager.ts` (modify: one line)

Before
```ts
  const agentChats = createAgentChats(ctx);
```

After
```ts
  const agentChats = createAgentChats(ctx, { resolve, live });
```

**Verify:** `npm run typecheck`, `npm run check:boundaries` (new edges: `agent-chats.ts` → `resolve.ts`, `live-sessions.ts`), `npm run check:agents`.

### ✅ Step 10: Convert `group-ops.ts` to explicit deps

Landed: `GroupOpsApi` moved into `group-ops.ts`; `createGroupOps(state, { resolve, locks, live })`; `fn.*` calls became `resolve.*`, `locks.refuseIfMembersLocked` / `locks.busyCount`, and `live.disposeSession`; `api.ts` imports `GroupOpsApi` from `group-ops.ts` and dropped `RepoRecord` and `GroupRecord` (`BuilderRecord` was already gone); `session-manager.ts` passes `{ resolve, locks, live }`.

- **Files:** `src/main/chat/manager/group-ops.ts`, `src/main/chat/manager/api.ts`, `src/main/chat/manager/session-manager.ts`

**Code**

`src/main/chat/manager/group-ops.ts` (replace the whole file)
```ts
// Multi-repo chats: a worktree group cut from a new branch, or an in-place group on the current checkouts.
import { mkdirSync, realpathSync, rmdirSync } from "node:fs";
import path from "node:path";
import {
  BranchNameSchema,
  BUSY_CAP_MESSAGE,
  GROUP_MAX_REPOS,
  GROUP_MIN_REPOS,
  MAX_BUSY_REPOS,
} from "../../../shared/ipc.js";
import { SessionError } from "../session/session-error.js";
import {
  createFromDefault,
  deleteBranch,
  deleteCheckout,
  hasChanges,
  preflightFromDefault,
} from "../../git/worktrees.js";
import type { RepoRecord } from "../../store/settings-store.js";
import type { WorktreeRecord } from "../../store/worktree-store.js";
import { EMPTY_CHAT, type GroupRecord } from "./types.js";
import type { ManagerState } from "./context.js";
import type { LiveSessionsApi } from "./live-sessions.js";
import type { LocksApi } from "./locks.js";
import type { ResolveApi } from "./resolve.js";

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

export function createGroupOps(
  state: ManagerState,
  deps: { resolve: ResolveApi; locks: LocksApi; live: LiveSessionsApi },
): GroupOpsApi {
  const { store, worktrees, sessions, flags } = state;
  const { resolve, locks, live } = deps;

  async function addWorktreeGroup(
    names: string[],
    branch: string,
    fromAgent = false,
  ): Promise<{ name: string; label: string }> {
    if (flags.shuttingDown)
      throw new SessionError("not_ready", "The app is closing", false);
    if (
      names.length < GROUP_MIN_REPOS ||
      new Set(names).size !== names.length
    ) {
      throw new SessionError(
        "invalid_input",
        "Pick two or more different repos.",
        false,
      );
    }
    if (names.length > GROUP_MAX_REPOS) {
      throw new SessionError(
        "invalid_input",
        `Pick at most ${GROUP_MAX_REPOS} repos.`,
        false,
      );
    }
    const parsedBranch = BranchNameSchema.safeParse(branch);
    if (!parsedBranch.success)
      throw new SessionError("invalid_input", "Bad branch", false);
    branch = parsedBranch.data;
    const scanned = store.listRepos(resolve.chosenFolder());
    const parents = names.map((name) => {
      const found = scanned.find((repo) => repo.name === name);
      if (found === undefined || found.name === ".")
        throw new SessionError("not_found", "Unknown repo", false);
      return found;
    });
    const first = parents[0];
    if (first === undefined)
      throw new SessionError(
        "invalid_input",
        "Pick two or more different repos.",
        false,
      );

    // Nothing is created until every repo passes.
    const plans = await Promise.all(
      parents.map(async (parent) => {
        try {
          return {
            parent,
            ...(await preflightFromDefault({ repoPath: parent.path, branch })),
          };
        } catch (error) {
          throw resolve.forRepo(resolve.repoLabel(parent), error);
        }
      }),
    );

    const id = resolve.freshId();
    const groupDir = path.join(worktrees.dir(), id);
    try {
      mkdirSync(groupDir, { recursive: true });
    } catch (error) {
      throw resolve.asSession(error);
    }

    const made: { parent: RepoRecord; dest: string }[] = [];
    const outcomes = await Promise.allSettled(
      plans.map(async (plan) => {
        const dest = path.join(groupDir, plan.parent.name);
        await createFromDefault({
          repoPath: plan.parent.path,
          branch,
          base: plan.base,
          dest,
        });
        made.push({ parent: plan.parent, dest });
      }),
    );
    const bad = outcomes.findIndex((outcome) => outcome.status === "rejected");
    if (bad !== -1) {
      const plan = plans[bad];
      const outcome = outcomes[bad];
      if (
        plan !== undefined &&
        outcome !== undefined &&
        outcome.status === "rejected"
      ) {
        await undoGroup(made, branch, groupDir);
        throw resolve.forRepo(resolve.repoLabel(plan.parent), outcome.reason);
      }
    }

    let real: string;
    try {
      real = realpathSync(groupDir);
    } catch (error) {
      await undoGroup(made, branch, groupDir);
      throw resolve.asSession(error);
    }
    const record: WorktreeRecord = {
      id,
      parentName: first.name,
      parentPath: first.path,
      branch,
      path: real,
      members: plans.map((plan) => ({
        parentName: plan.parent.name,
        parentPath: plan.parent.path,
        base: plan.base,
        path: path.join(real, plan.parent.name),
      })),
      ...(fromAgent ? { fromAgent: true as const } : {}),
    };
    try {
      worktrees.add(record);
    } catch (error) {
      await undoGroup(made, branch, groupDir);
      throw resolve.asSession(error);
    }
    return { name: id, label: resolve.groupLabel(parents, branch) };
  }

  async function addInPlaceGroup(
    names: string[],
    fromAgent = false,
  ): Promise<{ name: string; label: string }> {
    if (flags.shuttingDown)
      throw new SessionError("not_ready", "The app is closing", false);
    if (
      names.length < GROUP_MIN_REPOS ||
      new Set(names).size !== names.length
    ) {
      throw new SessionError(
        "invalid_input",
        "Pick two or more different repos.",
        false,
      );
    }
    if (names.length > GROUP_MAX_REPOS) {
      throw new SessionError(
        "invalid_input",
        `Pick at most ${GROUP_MAX_REPOS} repos.`,
        false,
      );
    }
    const scanned = store.listRepos(resolve.chosenFolder());
    const parents = names.map((name) => {
      const found = scanned.find((repo) => repo.name === name);
      if (found === undefined || found.name === ".")
        throw new SessionError("not_found", "Unknown repo", false);
      return found;
    });
    const first = parents[0];
    if (first === undefined)
      throw new SessionError(
        "invalid_input",
        "Pick two or more different repos.",
        false,
      );
    locks.refuseIfMembersLocked(
      parents.map((parent) => parent.name),
      parents.map((parent) => parent.path),
    );
    if (locks.busyCount() >= MAX_BUSY_REPOS)
      throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
    const id = resolve.freshId();
    const groupDir = path.join(worktrees.dir(), id);
    try {
      mkdirSync(groupDir, { recursive: true });
    } catch (error) {
      throw resolve.asSession(error);
    }
    let real: string;
    try {
      real = realpathSync(groupDir);
    } catch (error) {
      try {
        rmdirSync(groupDir);
      } catch {
        // already gone
      }
      throw resolve.asSession(error);
    }
    const record: WorktreeRecord = {
      id,
      parentName: first.name,
      parentPath: first.path,
      branch: "",
      path: real,
      inPlace: true,
      members: parents.map((parent) => ({
        parentName: parent.name,
        parentPath: parent.path,
        path: parent.path,
      })),
      ...(fromAgent ? { fromAgent: true as const } : {}),
    };
    try {
      worktrees.add(record);
    } catch (error) {
      try {
        rmdirSync(real);
      } catch {
        // leftover empty folder is harmless
      }
      throw resolve.asSession(error);
    }
    return { name: id, label: resolve.inPlaceLabel(parents) };
  }

  /** Removes the copies this call made, then their branches, then the group folder if it is empty. Best effort. */
  async function undoGroup(
    made: readonly { parent: RepoRecord; dest: string }[],
    branch: string,
    groupDir: string,
  ): Promise<void> {
    for (const item of made) {
      await deleteCheckout(
        item.parent.path,
        item.dest,
        undefined,
        worktrees.dir(),
      ).catch(() => undefined);
      // Only a branch this call created: `made` lists nothing else.
      await deleteBranch(item.parent.path, branch).catch(() => undefined);
    }
    try {
      rmdirSync(groupDir);
    } catch {
      // Not empty or already gone. Never delete recursively.
    }
  }

  async function removeGroup(record: GroupRecord): Promise<void> {
    if (record.inPlace === true) {
      await removeInPlace(record);
      return;
    }
    const scanned = store.listRepos(resolve.chosenFolder());
    const parents = resolve.groupParents(record, scanned);
    if (parents === undefined)
      throw new SessionError("not_found", "Unknown repo", false);
    const session = sessions.get(record.id);
    if (session?.isBusy())
      throw new SessionError(
        "conflict",
        "Wait for the current message to finish",
        false,
      );

    // Look at every copy first, so a refused remove changes nothing.
    const dirty: string[] = [];
    for (const member of record.members) {
      if (!resolve.isDirectory(member.path)) continue;
      try {
        if (await hasChanges(member.path)) dirty.push(member.parentName);
      } catch (error) {
        throw resolve.forRepo(member.parentName, error);
      }
    }
    if (dirty.length > 0) {
      const verb = dirty.length === 1 ? "has" : "have";
      throw new SessionError(
        "conflict",
        `${dirty.join(", ")} ${verb} uncommitted changes. Commit or discard them, then remove the group.`,
        false,
      );
    }

    // A send during the dirty scan must not be disposed and have its checkouts deleted under it.
    if (sessions.get(record.id)?.isBusy())
      throw new SessionError(
        "conflict",
        "Wait for the current message to finish",
        false,
      );
    await live.disposeSession(record.id);

    const copies = record.members.map((member, index) => {
      const parent = parents[index];
      if (parent === undefined)
        throw new SessionError("not_found", "Unknown repo", false);
      return { member, parent };
    });
    let remaining = [...record.members];
    for (const [index, { member, parent }] of copies.entries()) {
      if (resolve.isDirectory(member.path)) {
        try {
          await deleteCheckout(
            parent.path,
            member.path,
            undefined,
            worktrees.dir(),
          );
        } catch (error) {
          // Git failed part way. Keep the copies that are still there, so the next Remove can finish.
          if (remaining.length < record.members.length)
            worktrees.replace({ ...record, members: remaining });
          throw resolve.forRepo(member.parentName, error);
        }
      }
      remaining = record.members.slice(index + 1);
    }
    try {
      rmdirSync(record.path);
    } catch {
      // A file left in the group folder keeps it. Never delete recursively.
    }
    worktrees.remove(record.id);
    try {
      store.writeChat(record.path, EMPTY_CHAT);
    } catch {
      // The checkouts are gone. A leftover chat file is unused because the id is gone.
    }
  }

  async function removeInPlace(record: GroupRecord): Promise<void> {
    const scanned = store.listRepos(resolve.chosenFolder());
    if (resolve.groupParents(record, scanned) === undefined)
      throw new SessionError("not_found", "Unknown repo", false);
    const session = sessions.get(record.id);
    if (session?.isBusy())
      throw new SessionError(
        "conflict",
        "Wait for the current message to finish",
        false,
      );
    await live.disposeSession(record.id);
    try {
      rmdirSync(record.path);
    } catch {
      // A file left in the container keeps it. Never delete recursively. Never touch the real checkouts.
    }
    worktrees.remove(record.id);
    try {
      store.writeChat(record.path, EMPTY_CHAT);
    } catch {
      // The container may already be gone. A leftover chat file is unused because the id is gone.
    }
  }

  return {
    addWorktreeGroup,
    addInPlaceGroup,
    undoGroup,
    removeGroup,
    removeInPlace,
  };
}
```

`src/main/chat/manager/api.ts` (modify: remove `GroupOpsApi`, import it instead, prune `RepoRecord`, `GroupRecord`)

Before
```ts
import type { RepoRecord } from "../../store/settings-store.js";
import type { WorktreeRecord } from "../../store/worktree-store.js";
```
```ts
import type { BuilderRecord, GroupRecord } from "./types.js";
```
```ts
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
```

After
```ts
import type { WorktreeRecord } from "../../store/worktree-store.js";
```
```ts
import type { GroupOpsApi } from "./group-ops.js";
```
```ts
export type CleanupApi = {
```

(`BuilderRecord` had no other reader once `ResolveApi` (Step 3) and `BuildersApi` (Step 5) both moved out — it should already have been dropped from `api.ts`'s import at Step 5; if it is still present, drop it now. `RepoRecord`'s only remaining reader was `GroupOpsApi`; drop it. `GroupRecord` likewise.)

`src/main/chat/manager/session-manager.ts` (modify: one line)

Before
```ts
  const groups = createGroupOps(ctx);
```

After
```ts
  const groups = createGroupOps(ctx, { resolve, locks, live });
```

**Verify:** `npm run typecheck`, `npm run check:boundaries` (new edges: `group-ops.ts` → `resolve.ts`, `locks.ts`, `live-sessions.ts`), `npm run check:worktree`.

### ✅ Step 11: Convert `worktree-ops.ts` to explicit deps

Landed: `WorktreeOpsApi` moved into `worktree-ops.ts`; `createWorktreeOps(state, { resolve, live, groups })`; `fn.*` calls became `resolve.parentOf` / `resolve.asSession` / `resolve.chosenFolder` / `resolve.isDirectory` / `resolve.worktreeLabel` / `resolve.freshId` / `resolve.scannedParent`, `live.disposeSession`, and `groups.removeGroup`; local reuse-match variable renamed `existing` → `existingRecord` as in the plan; `api.ts` imports `WorktreeOpsApi` from `worktree-ops.ts`; `session-manager.ts` passes `{ resolve, live, groups }`.

- **Files:** `src/main/chat/manager/worktree-ops.ts`, `src/main/chat/manager/api.ts`, `src/main/chat/manager/session-manager.ts`

**Code**

`src/main/chat/manager/worktree-ops.ts` (replace the whole file)
```ts
// A single worktree chat's lifecycle: branches, add (cut or reuse), and remove.
import { mkdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { isWorktreeId } from "../../../shared/ipc.js";
import { SessionError } from "../session/session-error.js";
import {
  createCheckout,
  createFromDefaultOrHead,
  deleteCheckout,
  listLocalBranches,
} from "../../git/worktrees.js";
import type { WorktreeRecord } from "../../store/worktree-store.js";
import { EMPTY_CHAT, isGroup } from "./types.js";
import type { ManagerState } from "./context.js";
import type { GroupOpsApi } from "./group-ops.js";
import type { LiveSessionsApi } from "./live-sessions.js";
import type { ResolveApi } from "./resolve.js";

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

export function createWorktreeOps(
  state: ManagerState,
  deps: { resolve: ResolveApi; live: LiveSessionsApi; groups: GroupOpsApi },
): WorktreeOpsApi {
  const { store, worktrees, sessions, removing, flags } = state;
  const { resolve, live, groups } = deps;

  async function branches(name: string): Promise<{
    head: string | null;
    branches: { name: string; checkedOut: boolean }[];
  }> {
    const parent = resolve.parentOf(name);
    try {
      return await listLocalBranches(parent.path);
    } catch (error) {
      throw resolve.asSession(error);
    }
  }

  async function addWorktree(
    name: string,
    branch: string,
    create: boolean,
    options: {
      base?: "head" | "default";
      reuse?: boolean;
      fromAgent?: boolean;
    } = {},
  ): Promise<{ name: string; label: string }> {
    if (flags.shuttingDown)
      throw new SessionError("not_ready", "The app is closing", false);
    const parent = resolve.parentOf(name);
    const scanned = store.listRepos(resolve.chosenFolder());
    if (options.reuse === true) {
      const existingRecord = worktrees
        .list()
        .find(
          (record) =>
            record.members === undefined &&
            record.parentPath === parent.path &&
            record.branch === branch &&
            (options.fromAgent !== true || record.fromAgent === true),
        );
      if (existingRecord !== undefined && resolve.isDirectory(existingRecord.path)) {
        return {
          name: existingRecord.id,
          label: resolve.worktreeLabel(parent, branch, scanned.length > 1),
        };
      }
      if (existingRecord !== undefined) worktrees.remove(existingRecord.id);
    }
    const id = resolve.freshId();
    const dest = path.join(worktrees.dir(), id);
    mkdirSync(path.dirname(dest), { recursive: true });
    let cutFrom: string | null = null;
    try {
      if (options.base === "default" && create) {
        cutFrom = await createFromDefaultOrHead({
          repoPath: parent.path,
          branch,
          dest,
        });
      } else {
        await createCheckout({ repoPath: parent.path, branch, create, dest });
      }
    } catch (error) {
      throw resolve.asSession(error);
    }
    let real: string;
    try {
      real = realpathSync(dest);
    } catch (error) {
      await deleteCheckout(parent.path, dest, undefined, worktrees.dir()).catch(
        () => undefined,
      );
      throw resolve.asSession(error);
    }
    const record: WorktreeRecord = {
      id,
      parentName: parent.name,
      parentPath: parent.path,
      branch,
      path: real,
      ...(cutFrom === null ? {} : { base: cutFrom }),
      ...(options.fromAgent === true ? { fromAgent: true as const } : {}),
    };
    try {
      worktrees.add(record);
    } catch (error) {
      await deleteCheckout(parent.path, real, undefined, worktrees.dir()).catch(
        () => undefined,
      );
      throw resolve.asSession(error);
    }
    return {
      name: id,
      label: resolve.worktreeLabel(parent, branch, scanned.length > 1),
    };
  }

  async function removeWorktree(name: string): Promise<void> {
    if (!isWorktreeId(name))
      throw new SessionError(
        "not_found",
        "That chat is not a worktree.",
        false,
      );
    const record = worktrees.get(name);
    if (record === null)
      throw new SessionError("not_found", "Unknown repo", false);
    if (removing.has(name))
      throw new SessionError(
        "conflict",
        "That worktree is already being removed.",
        false,
      );
    removing.add(name);
    try {
      if (isGroup(record)) {
        await groups.removeGroup(record);
        return;
      }
      const parent = resolve.scannedParent(
        store.listRepos(resolve.chosenFolder()),
        record.parentName,
        record.parentPath,
      );
      if (parent === undefined)
        throw new SessionError("not_found", "Unknown repo", false);
      const session = sessions.get(name);
      if (session?.isBusy())
        throw new SessionError(
          "conflict",
          "Wait for the current message to finish",
          false,
        );
      await live.disposeSession(name);
      try {
        await deleteCheckout(
          parent.path,
          record.path,
          undefined,
          worktrees.dir(),
        );
      } catch (error) {
        throw resolve.asSession(error);
      }
      worktrees.remove(name);
      try {
        store.writeChat(record.path, EMPTY_CHAT);
      } catch {
        // The checkout is gone. A leftover chat file is unused because the id is gone.
      }
    } finally {
      removing.delete(name);
    }
  }

  return { branches, addWorktree, removeWorktree };
}
```

`src/main/chat/manager/api.ts` (modify: remove `WorktreeOpsApi`, import it instead — no shared imports to prune, it used only primitives)

Before
```ts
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

export type GroupOpsApi
```

After
```ts
import type { WorktreeOpsApi } from "./worktree-ops.js";

export type GroupOpsApi
```

(This leaves `export type GroupOpsApi = ...` where it stood, unmoved — note it was already converted to an import in Step 10, listed here just to show the surrounding `WorktreeOpsApi` block being deleted from between two already-moved imports. The order of the `import type` lines in `api.ts` does not matter; keep them grouped near the other manager-local imports.)

`src/main/chat/manager/session-manager.ts` (modify: one line)

Before
```ts
  const worktreeOps = createWorktreeOps(ctx);
```

After
```ts
  const worktreeOps = createWorktreeOps(ctx, { resolve, live, groups });
```

**Verify:** `npm run typecheck`, `npm run check:boundaries` (new edges: `worktree-ops.ts` → `resolve.ts`, `live-sessions.ts`, `group-ops.ts`), `npm run check:worktree`.

### ✅ Step 12: Convert `cleanup-ops.ts` to explicit deps

Landed: `CleanupApi` moved into `cleanup-ops.ts`; `createCleanupOps(state, { resolve, repoList, worktreeOps })`; `fn.repos` became `repoList.repos`, `fn.isDirectory` / `fn.asSession` became `resolve.isDirectory` / `resolve.asSession`, `fn.removeWorktree` became `worktreeOps.removeWorktree`; `api.ts` imports `CleanupApi` from `cleanup-ops.ts` and dropped `WorktreeRecord`; `session-manager.ts` passes `{ resolve, repoList, worktreeOps }`.

- **Files:** `src/main/chat/manager/cleanup-ops.ts`, `src/main/chat/manager/api.ts`, `src/main/chat/manager/session-manager.ts`

**Code**

`src/main/chat/manager/cleanup-ops.ts` (replace the whole file)
```ts
// Cleanup scan and bulk cleanup: a worktree with no changes and no commits ahead of its base.
import { commitsAhead, hasChanges } from "../../git/worktrees.js";
import type { WorktreeRecord } from "../../store/worktree-store.js";
import type { ManagerState } from "./context.js";
import type { RepoListApi } from "./repo-list.js";
import type { ResolveApi } from "./resolve.js";
import type { WorktreeOpsApi } from "./worktree-ops.js";

export type CleanupApi = {
  cleanupScan(): Promise<{
    candidates: { id: string; label: string; hasHistory: boolean }[];
  }>;
  isUnchanged(record: WorktreeRecord): Promise<boolean>;
  cleanup(
    ids: string[],
  ): Promise<{ removed: string[]; kept: { id: string; reason: string }[] }>;
};

export function createCleanupOps(
  state: ManagerState,
  deps: { resolve: ResolveApi; repoList: RepoListApi; worktreeOps: WorktreeOpsApi },
): CleanupApi {
  const { worktrees, sessions } = state;
  const { resolve, repoList, worktreeOps } = deps;

  async function cleanupScan(): Promise<{
    candidates: { id: string; label: string; hasHistory: boolean }[];
  }> {
    const listed = repoList.repos();
    const candidates: { id: string; label: string; hasHistory: boolean }[] = [];
    for (const record of worktrees.list()) {
      if (record.inPlace === true) continue;
      const row = listed.find((item) => item.name === record.id);
      if (row === undefined) continue;
      if (sessions.get(record.id)?.isBusy()) continue;
      try {
        if (!(await isUnchanged(record))) continue;
      } catch {
        continue;
      }
      candidates.push({
        id: record.id,
        label: row.label,
        hasHistory: row.hasHistory,
      });
    }
    return { candidates };
  }

  async function isUnchanged(record: WorktreeRecord): Promise<boolean> {
    if (record.members !== undefined) {
      for (const member of record.members) {
        if (!resolve.isDirectory(member.path)) return false;
        if (await hasChanges(member.path)) return false;
        if (member.base === undefined) return false;
        if ((await commitsAhead(member.path, `origin/${member.base}`)) !== 0)
          return false;
      }
      return true;
    }
    if (!resolve.isDirectory(record.path)) return false;
    if (await hasChanges(record.path)) return false;
    if (record.base === undefined) return false;
    return (await commitsAhead(record.path, `origin/${record.base}`)) === 0;
  }

  async function cleanup(
    ids: string[],
  ): Promise<{ removed: string[]; kept: { id: string; reason: string }[] }> {
    const removed: string[] = [];
    const kept: { id: string; reason: string }[] = [];
    for (const id of ids) {
      const record = worktrees.get(id);
      if (record === null || record.inPlace === true) {
        kept.push({
          id,
          reason: "That chat is not a worktree that can be cleaned up.",
        });
        continue;
      }
      try {
        if (sessions.get(id)?.isBusy()) {
          kept.push({ id, reason: "Wait for the current message to finish" });
          continue;
        }
        if (!(await isUnchanged(record))) {
          kept.push({
            id,
            reason: "This worktree has uncommitted changes or new commits.",
          });
          continue;
        }
        await worktreeOps.removeWorktree(id);
        removed.push(id);
      } catch (error) {
        kept.push({ id, reason: resolve.asSession(error).message });
      }
    }
    return { removed, kept };
  }

  return { cleanupScan, isUnchanged, cleanup };
}
```

`src/main/chat/manager/api.ts` (modify: remove `CleanupApi`, import it instead, prune `WorktreeRecord`)

Before
```ts
import type {
  WorktreeMember,
  WorktreeRecord,
} from "../../store/worktree-store.js";
```

Wait — `api.ts` never imported `WorktreeMember` (that is `types.ts`). The real line in `api.ts` is:

Before
```ts
import type { WorktreeRecord } from "../../store/worktree-store.js";
```
```ts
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
```

After
```ts
import type { CleanupApi } from "./cleanup-ops.js";

export type DelegationApi = {
```

(The `import type { WorktreeRecord } from "../../store/worktree-store.js";` line is deleted entirely — `CleanupApi` was its only reader in `api.ts`.)

`src/main/chat/manager/session-manager.ts` (modify: one line)

Before
```ts
  const cleanup = createCleanupOps(ctx);
```

After
```ts
  const cleanup = createCleanupOps(ctx, { resolve, repoList, worktreeOps });
```

**Verify:** `npm run typecheck`, `npm run check:boundaries` (new edges: `cleanup-ops.ts` → `resolve.ts`, `repo-list.ts`, `worktree-ops.ts`), `npm run check:worktree`.

### ✅ Step 13: Convert `sessions.ts` to explicit deps, and add the `ToolCallbacks` late edge

Landed: `SessionsApi` and `ToolCallbacks` now live in `sessions.ts`; `createSessions(state, { resolve, repoList, agentChats, builders, live }, callbacks)`; `fn.*` calls became `resolve.*` / `repoList.hasOwnChat` / `live.releaseCaller` / `agentChats.agentBinding` / `builders.builderBinding` / `builders.publishDraft` / `callbacks().*`; `api.ts` imports `SessionsApi` from `sessions.ts` and dropped `RepoSession`; `session-manager.ts` adds `let delegation: DelegationApi | null = null`, a temporary `import type { DelegationApi } from "./api.js"`, and the `() => ToolCallbacks` getter that throws `"The manager is still being built"`.

- **Files:** `src/main/chat/manager/sessions.ts`, `src/main/chat/manager/api.ts`, `src/main/chat/manager/session-manager.ts`
- **Change:** `sessions.ts` is the module that builds a chat's `Delegates`, which close over the six delegation calls. It cannot import `delegation.ts`'s type (that would close a cycle through `chat-ops.ts`, since `delegation` depends on `chatOps` and `chatOps` depends on `sessions`). It declares its own `ToolCallbacks` type naming the six calls, and takes a `callbacks: () => ToolCallbacks` parameter. `session-manager.ts` introduces the forward `let delegation` binding here, one step before `delegation.ts` itself is converted in Step 15.

**Code**

`src/main/chat/manager/sessions.ts` (replace the whole file)
```ts
// Builds (or reuses) the live session of one chat: which provider, which tools, and its delegate closures.
// The chat's tool calls back into delegation, so this module must not import delegation's type (that would
// close a cycle through chat-ops). It declares the shape it needs instead (D-34).
import { isAgentChatId } from "../../../shared/custom-agents.js";
import { isBuilderId } from "../../../shared/instruction-draft.js";
import {
  QUESTION_CANCELLED,
  QuestionRejected,
  type AskUser,
} from "../../../shared/questions.js";
import { groupLines } from "../prompts/prompt.js";
import { createRepoSession } from "../session/chat-session.js";
import type { RepoSession } from "../session/session-types.js";
import type { Delegates } from "../tools/types.js";
import { sharedLines } from "../../instructions/instruction-index.js";
import { NO_DIRTY } from "./types.js";
import type { AgentChatsApi } from "./agent-chats.js";
import type { BuildersApi } from "./builders.js";
import type { ManagerState } from "./context.js";
import type { LiveSessionsApi } from "./live-sessions.js";
import type { RepoListApi } from "./repo-list.js";
import type { ResolveApi } from "./resolve.js";

export type SessionsApi = {
  sharedBlock(repoPath: string): string[];
  sessionFor(name: string): Promise<RepoSession>;
};

/** The six delegation calls a chat's tools can reach. `createDelegation`'s return type satisfies this
 * structurally (checked by typecheck), so the two stay in sync without an import between them. */
export type ToolCallbacks = {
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

export function createSessions(
  state: ManagerState,
  deps: {
    resolve: ResolveApi;
    repoList: RepoListApi;
    agentChats: AgentChatsApi;
    builders: BuildersApi;
    live: LiveSessionsApi;
  },
  callbacks: () => ToolCallbacks,
): SessionsApi {
  const { options, store, files, emit, sessions } = state;
  const { resolve, repoList, agentChats, builders, live } = deps;

  // Both providers get the same workspace lines today.
  function sharedBlock(repoPath: string): string[] {
    if (options.index === undefined) return [];
    try {
      const root = resolve.workspaceRoot();
      return root === repoPath ? [] : sharedLines(options.index(root));
    } catch {
      return [];
    }
  }

  async function sessionFor(name: string): Promise<RepoSession> {
    const repo = resolve.resolve(name);
    const chatId = repoList.hasOwnChat(name) ? name : undefined;
    // A chat with history keeps its provider. A new chat takes the active one.
    const provider = store.readChat(repo.path, chatId).provider ?? store.view().provider;
    const current = sessions.get(repo.name);
    if (
      current &&
      current.path() === repo.path &&
      (current.provider() === provider || current.isBusy())
    )
      return current;
    if (current) {
      sessions.delete(repo.name);
      live.releaseCaller(repo.name);
      await current.dispose();
    }
    const builder = isBuilderId(name);
    const agent = isAgentChatId(name)
      ? agentChats.agentBinding(name, repo.path)
      : builder
        ? builders.builderBinding(name, resolve.builderRecord(name))
        : undefined;
    // Every chat can ask a custom agent. Only a custom agent chat can run a repo chat. A builder only proposes.
    const delegates: Delegates = builder
      ? { propose: (draft) => builders.publishDraft(name, draft) }
      : {
          runAgent: (agentName, prompt) =>
            callbacks().runAgentChat(name, agentName, prompt),
          ...(isAgentChatId(name)
            ? {
                runRepo: (repoName, prompt, branch) =>
                  callbacks().runRepoChat(repoName, prompt, name, branch),
                runGroup: (repos, branch, prompt) =>
                  callbacks().runGroupChat(name, repos, branch, prompt),
                removeWorktree: (id) => callbacks().removeWorktreeChat(id),
                removeGroup: (group) => callbacks().removeGroupChat(group),
                clearRepo: (repoName) => callbacks().clearRepoChat(repoName),
              }
            : {}),
        };
    const bridge: { ask: AskUser | null } = { ask: null };
    const agents = options.createAgents(
      (request) => {
        const ask = bridge.ask;
        if (ask === null)
          return Promise.reject(
            new QuestionRejected("cancelled", QUESTION_CANCELLED),
          );
        return ask(request);
      },
      delegates,
      provider,
    );
    const group = repo.group;
    const session = createRepoSession({
      repoName: repo.name,
      repoPath: repo.path,
      provider,
      ...(group === undefined
        ? {}
        : { dirs: group.members.map((member) => member.dir) }),
      store,
      agents,
      files: agent === undefined ? files : NO_DIRTY,
      emit,
      ...(agent === undefined
        ? {
            shared: () => [
              ...(group === undefined ? [] : groupLines(group)),
              ...sharedBlock(repo.path),
            ],
          }
        : { agent }),
    });
    bridge.ask = (request) => session.ask(request);
    sessions.set(repo.name, session);
    return session;
  }

  return { sharedBlock, sessionFor };
}
```

`src/main/chat/manager/api.ts` (modify: remove `SessionsApi`, import it instead, prune `RepoSession`)

Before
```ts
import type { AgentBinding, RepoSession } from "../session/session-types.js";
```
Note: by Step 9, this line was already narrowed to `import type { RepoSession } from "../session/session-types.js";`.
```ts
export type SessionsApi = {
  sharedBlock(repoPath: string): string[];
  sessionFor(name: string): Promise<RepoSession>;
};

export type ChatOpsApi = {
```

After
```ts
import type { SessionsApi } from "./sessions.js";

export type ChatOpsApi = {
```

(`RepoSession` is deleted from the import line — its only remaining reader was `SessionsApi`.)

`src/main/chat/manager/session-manager.ts` (modify: imports plus the three lines around `sessions`/`chatOps`/`delegation`)

Before
```ts
import { createDelegation } from "./delegation.js";
```
```ts
  const sessions = createSessions(ctx);
  const chatOps = createChatOps(ctx);
  const delegation = createDelegation(ctx);
```

After
```ts
import { createDelegation } from "./delegation.js";
import type { DelegationApi } from "./api.js";
```
```ts
  // delegation is built last (Step 15): it needs chatOps and worktreeOps, both built after sessions.
  // sessions needs delegation's six tool calls, so it takes a getter instead of the object itself. The
  // getter is only called when a chat's tool runs, never while a factory is being built.
  let delegation: DelegationApi | null = null;
  const sessions = createSessions(
    ctx,
    { resolve, repoList, agentChats, builders, live },
    () => {
      if (delegation === null)
        throw new Error("The manager is still being built");
      return delegation;
    },
  );
  const chatOps = createChatOps(ctx);
  delegation = createDelegation(ctx);
```

(The `import type { DelegationApi } from "./api.js";` import is temporary — Step 15 changes it to `from "./delegation.js"` once `DelegationApi` moves there.)

**Verify:** `npm run typecheck` (this is the step where `ToolCallbacks` must structurally match the real `DelegationApi` — a mismatch between the two is a type error here, not a silent miss), `npm run check:boundaries` (new edges: `sessions.ts` → `resolve.ts`, `repo-list.ts`, `agent-chats.ts`, `builders.ts`, `live-sessions.ts`; no edge to `delegation.ts`, which is the point), every `check:*` script that runs a chat (`check:repos`, `check:worktree`, `check:agents`, `check:builder`).

### ✅ Step 14: Convert `chat-ops.ts` to explicit deps

Landed: `ChatOpsApi` moved into `chat-ops.ts`; `createChatOps(state, { resolve, repoList, locks, agentChats, builders, live, sessions })`; `deps.sessions` destructured as `sessionOps` so it does not shadow `state.sessions`; `fn.*` calls became `agentChats.agentRecord` / `sessionOps.sessionFor` / `locks.*` / `live.*` / `resolve.*` / `repoList.hasOwnChat` / `builders.dropBuilderFiles`; `api.ts` imports `ChatOpsApi` from `chat-ops.ts` and dropped `Answers`; `session-manager.ts` passes those seven deps. Deviation: dropped unused `files` from the state destructure (`noUnusedLocals`; Step 2 already removed it from this file).

- **Files:** `src/main/chat/manager/chat-ops.ts`, `src/main/chat/manager/api.ts`, `src/main/chat/manager/session-manager.ts`

**Code**

`src/main/chat/manager/chat-ops.ts` (replace the whole file)
```ts
// Send, stop, reset, answer, skip, and the shutdown of every session.
import { isAgentChatId } from "../../../shared/custom-agents.js";
import { isBuilderId } from "../../../shared/instruction-draft.js";
import {
  BUSY_CAP_MESSAGE,
  MAX_BUSY_REPOS,
  inUseMessage,
  isWorktreeId,
} from "../../../shared/ipc.js";
import type { Answers } from "../../../shared/questions.js";
import { SessionError, errorText } from "../session/session-error.js";
import { EMPTY_CHAT } from "./types.js";
import type { AgentChatsApi } from "./agent-chats.js";
import type { BuildersApi } from "./builders.js";
import type { ManagerState } from "./context.js";
import type { LiveSessionsApi } from "./live-sessions.js";
import type { LocksApi } from "./locks.js";
import type { RepoListApi } from "./repo-list.js";
import type { ResolveApi } from "./resolve.js";
import type { SessionsApi } from "./sessions.js";

export type ChatOpsApi = {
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

export function createChatOps(
  state: ManagerState,
  deps: {
    resolve: ResolveApi;
    repoList: RepoListApi;
    locks: LocksApi;
    agentChats: AgentChatsApi;
    builders: BuildersApi;
    live: LiveSessionsApi;
    sessions: SessionsApi;
  },
): ChatOpsApi {
  const { store, agentRepos, sessions, reserved, flags } = state;
  const { resolve, repoList, locks, agentChats, builders, live, sessions: sessionOps } = deps;

  async function send(name: string, text: string) {
    if (flags.shuttingDown)
      throw new SessionError("not_ready", "The app is closing", false);
    if (isAgentChatId(name) && agentChats.agentRecord(name).archived) {
      throw new SessionError("conflict", "That chat is closed", false);
    }
    const session = await sessionOps.sessionFor(name);
    const claims = locks.claimsOf(name);
    const holder = locks.lockedBy(name, claims);
    if (holder !== null) {
      const member =
        claims.length === 1 && !isWorktreeId(name)
          ? name
          : (locks.firstLockedMember(name, claims) ?? holder);
      throw new SessionError("conflict", inUseMessage(member, holder), false);
    }
    reserved.set(name, claims);
    try {
      if (!session.isBusy() && locks.busyCount() >= MAX_BUSY_REPOS) {
        throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
      }
      return await session.send(text);
    } finally {
      reserved.delete(name);
    }
  }

  async function stop(name: string): Promise<void> {
    const session = sessions.get(name);
    if (session === undefined)
      throw new SessionError("not_ready", "Nothing is running", false);
    await session.stop();
    live.releaseCaller(name);
  }

  async function reset(name: string): Promise<void> {
    const session = live.existing(name);
    if (session) {
      await session.reset();
    } else {
      const repo = resolve.resolve(name);
      const chatId = repoList.hasOwnChat(name) ? name : undefined;
      try {
        store.writeChat(repo.path, EMPTY_CHAT, chatId);
      } catch (error) {
        throw new SessionError("io_error", errorText(error), false);
      }
    }
    forgetReachedRepo(name);
    // The pin is gone. An idle session for another provider than the active one would answer the next message on the wrong one.
    const kept = live.existing(name);
    if (kept !== null && kept.provider() !== store.view().provider)
      await live.disposeSession(name);
  }

  /** A workspace repo chat that was erased is no longer one run_repo reached. Worktree and agent ids are not in that list. */
  function forgetReachedRepo(name: string): void {
    if (isWorktreeId(name) || isAgentChatId(name) || isBuilderId(name)) return;
    try {
      agentRepos.remove(resolve.workspaceRoot(), name);
    } catch {
      // The conversation is already erased. A leftover mark is cleared on a later reset.
    }
  }

  function answer(name: string, questionId: string, answers: Answers): void {
    const session = sessions.get(name);
    if (session === undefined)
      throw new SessionError("not_found", "That question is closed", false);
    session.answer(questionId, answers);
  }

  function skip(name: string, questionId: string): void {
    const session = sessions.get(name);
    if (session === undefined)
      throw new SessionError("not_found", "That question is closed", false);
    session.skip(questionId);
  }

  async function shutdown(): Promise<void> {
    if (flags.shuttingDown) return;
    flags.shuttingDown = true;
    for (const name of sessions.keys()) live.releaseCaller(name);
    const closing = [...sessions.values()].map((session) => session.shutdown());
    await Promise.race([
      Promise.all(closing),
      new Promise<void>((resolvePromise) => setTimeout(resolvePromise, 3_000)),
    ]);
    builders.dropBuilderFiles();
  }

  return {
    send,
    stop,
    reset,
    forgetReachedRepo,
    answer,
    skip,
    shutdown,
  };
}
```

`src/main/chat/manager/api.ts` (modify: remove `ChatOpsApi`, import it instead, prune `Answers`)

Before
```ts
import type { Answers } from "../../../shared/questions.js";
```
```ts
export type ChatOpsApi = {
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

export type WorktreeOpsApi
```

After
```ts
import type { ChatOpsApi } from "./chat-ops.js";

export type WorktreeOpsApi
```

(Note `WorktreeOpsApi` here is already an `import type` line from Step 11; this hunk just shows `ChatOpsApi`'s block being deleted from between two already-moved lines, same as Step 11's note. Drop the `import type { Answers } from "../../../shared/questions.js";` line entirely — `ChatOpsApi` was its only reader.)

`src/main/chat/manager/session-manager.ts` (modify: one line)

Before
```ts
  const chatOps = createChatOps(ctx);
```

After
```ts
  const chatOps = createChatOps(ctx, { resolve, repoList, locks, agentChats, builders, live, sessions });
```

**Verify:** `npm run typecheck`, `npm run check:boundaries` (new edges: `chat-ops.ts` → `resolve.ts`, `repo-list.ts`, `locks.ts`, `agent-chats.ts`, `builders.ts`, `live-sessions.ts`, `sessions.ts`), every `check:*` script that sends a message.

### ✅ Step 15: Convert `delegation.ts` to explicit deps, and finish wiring the late edge

Landed: `DelegationApi` moved into `delegation.ts`; `createDelegation(state, { resolve, repoList, locks, agentChats, chatOps, worktreeOps, groups, live })`; `fn.*` calls became `resolve.*` / `repoList.labelOf` / `locks.*` / `agentChats.*` / `chatOps.*` / `worktreeOps.*` / `groups.*` / `live.releaseCaller`; the catch-block local `live` renamed to `liveSession`; `api.ts` now only re-exports `Bound`; `session-manager.ts` imports `DelegationApi` from `./delegation.js` and passes those eight deps. `check:boundaries` still fails on the expected type-only cycle through `api.ts`/`context.ts` until Step 16.

- **Files:** `src/main/chat/manager/delegation.ts`, `src/main/chat/manager/api.ts`, `src/main/chat/manager/session-manager.ts`
- **Change:** `delegation.ts` is the last module converted, and the only one `sessions.ts` needed through the late-bound `ToolCallbacks` getter. Converting it also lets `session-manager.ts` switch the temporary `import type { DelegationApi } from "./api.js"` (added in Step 13) to the real home.

**Code**

`src/main/chat/manager/delegation.ts` (replace the whole file)
```ts
// The six manager-side tool calls a chat can make: run_repo, ask_agent, run_group, and their matching removes.
import {
  BranchNameSchema,
  BUSY_CAP_MESSAGE,
  busyRepoMessage,
  MAX_BUSY_REPOS,
} from "../../../shared/ipc.js";
import { SessionError } from "../session/session-error.js";
import { delegatedText, settledReply } from "./text.js";
import { MAX_CALL_DEPTH } from "./types.js";
import type { RepoSession } from "../session/session-types.js";
import type { AgentChatsApi } from "./agent-chats.js";
import type { ChatOpsApi } from "./chat-ops.js";
import type { ManagerState } from "./context.js";
import type { GroupOpsApi } from "./group-ops.js";
import type { LiveSessionsApi } from "./live-sessions.js";
import type { LocksApi } from "./locks.js";
import type { RepoListApi } from "./repo-list.js";
import type { ResolveApi } from "./resolve.js";
import type { WorktreeOpsApi } from "./worktree-ops.js";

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

export function createDelegation(
  state: ManagerState,
  deps: {
    resolve: ResolveApi;
    repoList: RepoListApi;
    locks: LocksApi;
    agentChats: AgentChatsApi;
    chatOps: ChatOpsApi;
    worktreeOps: WorktreeOpsApi;
    groups: GroupOpsApi;
    live: LiveSessionsApi;
  },
): DelegationApi {
  const { options, worktrees, agentRepos, sessions, calledBy } = state;
  const { resolve, repoList, locks, agentChats, chatOps, worktreeOps, groups, live } = deps;

  function watchWaitingAnswer(session: RepoSession, callerName: string, label: string): ReturnType<typeof setInterval> {
    return setInterval(() => {
      if (session.state().state !== "awaitingAnswer") return;
      const tool = sessions.get(callerName)?.lastTool() ?? null;
      if (tool === null) return;
      options.emit({
        type: "chat.tool",
        repo: callerName,
        runId: tool.runId,
        toolCallId: tool.toolCallId,
        name: tool.name,
        status: "running",
        summary: `waiting for your answer in ${label}`,
      });
    }, 500);
  }

  async function runRepoChat(
    repo: string,
    prompt: string,
    callerName?: string,
    branch?: string,
  ): Promise<string> {
    const text = delegatedText(prompt, "repo");
    // listRepos names only. A worktree id or an agc_ id is not in that list, so this throws not_found
    // before send, which would otherwise accept a worktree.
    const record = resolve.workspaceRepo(repo);
    if (branch !== undefined) {
      const parsed = BranchNameSchema.safeParse(branch);
      if (!parsed.success)
        throw new SessionError("invalid_input", "Bad branch", false);
      if (locks.busyCount() >= MAX_BUSY_REPOS)
        throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
      const made = await worktreeOps.addWorktree(repo, parsed.data, true, {
        base: "default",
        reuse: true,
        fromAgent: true,
      });
      options.emit({ type: "chat.opened", repo: made.name });
      if (callerName !== undefined) {
        if (calledBy.has(made.name))
          throw new SessionError("conflict", busyRepoMessage(made.name), false);
        calledBy.set(made.name, callerName);
      }
      try {
        const started = await chatOps.send(made.name, text);
        const session = sessions.get(made.name);
        if (session === undefined)
          throw new SessionError("not_ready", "That chat is gone", false);
        const settled = session.whenSettled(started.runId);
        const watch = callerName === undefined ? undefined : watchWaitingAnswer(session, callerName, repoList.labelOf(made.name));
        let reply: string;
        try {
          reply = settledReply(await settled, "repo");
        } finally {
          if (watch !== undefined) clearInterval(watch);
        }
        return `Worktree chat ${made.name} (${made.label}).\n\n${reply}`;
      } catch (error) {
        const failure = resolve.asSession(error);
        throw new SessionError(
          failure.code,
          `Worktree chat ${made.name} was made and stays open: ${failure.message}`,
          false,
        );
      } finally {
        if (callerName !== undefined && calledBy.get(made.name) === callerName)
          calledBy.delete(made.name);
      }
    }
    // Remember who is waiting on this repo chat, so ask_agent can see the whole chain.
    // A second caller must not replace the first: its send would then fail and its finally would
    // drop the first caller's link while that call is still waiting.
    if (callerName !== undefined) {
      if (calledBy.has(record.name))
        throw new SessionError("conflict", busyRepoMessage(record.name), false);
      calledBy.set(record.name, callerName);
    }
    try {
      const started = await chatOps.send(record.name, text);
      if (callerName !== undefined) {
        try {
          agentRepos.add(resolve.workspaceRoot(), record.name);
        } catch {
          // The send was accepted. The reply still goes back. A later clear_repo_chat refuses until the mark is saved.
        }
      }
      const session = sessions.get(record.name);
      if (session === undefined)
        throw new SessionError("not_ready", "That chat is gone", false);
      const settled = session.whenSettled(started.runId);
      const watch = callerName === undefined ? undefined : watchWaitingAnswer(session, callerName, repoList.labelOf(record.name));
      try {
        return settledReply(await settled, "repo");
      } finally {
        if (watch !== undefined) clearInterval(watch);
      }
    } finally {
      if (callerName !== undefined && calledBy.get(record.name) === callerName)
        calledBy.delete(record.name);
    }
  }

  async function runAgentChat(
    callerName: string,
    agentName: string,
    prompt: string,
  ): Promise<string> {
    const text = delegatedText(prompt, "agent");
    const agents = resolve.requireAgents();
    const root = resolve.workspaceRoot();
    const all = agents.list();
    const wanted = agentName.trim().toLowerCase();
    const target = all.find((agent) => agent.name.toLowerCase() === wanted);
    if (target === undefined) {
      const names = all.map((agent) => agent.name).join(", ");
      throw new SessionError(
        "not_found",
        `No agent is named "${agentName.trim()}". Agents: ${names === "" ? "none" : names}.`,
        false,
      );
    }
    // Walk up the chats that are waiting on each other. The caller is the first one.
    const chain = agentChats.callChain(agents, callerName);
    if (chain.agentIds.includes(target.id)) {
      throw new SessionError(
        "conflict",
        `${target.name} is already waiting on this call chain.`,
        false,
      );
    }
    if (chain.depth >= MAX_CALL_DEPTH) {
      throw new SessionError("conflict", "Agents are nested too deep.", false);
    }
    // A new chat of that agent every time: the same as pressing Start. It is never an existing chat.
    const record = agents.addChat(target.id, root);
    calledBy.set(record.id, callerName);
    try {
      let started: Awaited<ReturnType<ChatOpsApi["send"]>>;
      try {
        started = await chatOps.send(
          record.id,
          agentChats.askFrom(agents, callerName, text),
        );
      } catch (error) {
        // Refused or failed before the run was accepted (the cap, a missing key, a failed send).
        // send may already have written the user message and left an idle session. Drop both.
        const liveSession = sessions.get(record.id);
        if (liveSession !== undefined) {
          sessions.delete(record.id);
          live.releaseCaller(record.id);
          await liveSession.dispose().catch(() => undefined);
        }
        agentChats.discardAgentChat(agents, record);
        // The record was visible to repos() from addChat until now. Reload so that row does not stay.
        options.emit({ type: "chat.opened", repo: record.id });
        throw error;
      }
      // The run has begun and the row is in flow:repos.list. Tell the window to reload the list.
      options.emit({ type: "chat.opened", repo: record.id });
      const session = sessions.get(record.id);
      if (session === undefined)
        throw new SessionError("not_ready", "That chat is gone", false);
      return settledReply(await session.whenSettled(started.runId), "agent");
    } finally {
      if (calledBy.get(record.id) === callerName) calledBy.delete(record.id);
      // The chat is NOT closed here. Its row stays in the left menu until the user closes it.
    }
  }

  async function runGroupChat(
    callerName: string,
    repos: string[],
    branch: string | null,
    prompt: string,
  ): Promise<string> {
    const text = delegatedText(prompt, "group");
    // send checks the cap too, but only after the copies exist. Refuse first, so a refusal leaves nothing on disk.
    if (locks.busyCount() >= MAX_BUSY_REPOS)
      throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
    if (branch === null) {
      try {
        locks.refuseIfMembersLocked(
          repos,
          repos.map((name) => resolve.workspaceRepo(name).path),
        );
      } catch (error) {
        const failure = resolve.asSession(error);
        throw new SessionError(
          failure.code,
          `${failure.message} Wait, or pass branch to run in a new worktree group.`,
          false,
        );
      }
    }
    // Without branch: in-place on the current checkouts. With branch: the worktree group path.
    const made =
      branch === null
        ? await groups.addInPlaceGroup(repos, true)
        : await groups.addWorktreeGroup(repos, branch, true);
    // The record is saved and the row is in flow:repos.list. Tell the window to reload the list.
    options.emit({ type: "chat.opened", repo: made.name });
    // So the ask_agent chain and loop checks see the group chat while this call waits.
    calledBy.set(made.name, callerName);
    try {
      // If this is refused (the cap filled in between), the group stays as a normal row. Nothing is deleted.
      const started = await chatOps.send(made.name, text);
      const session = sessions.get(made.name);
      if (session === undefined)
        throw new SessionError("not_ready", "That chat is gone", false);
      const settled = session.whenSettled(started.runId);
      const watch = watchWaitingAnswer(session, callerName, repoList.labelOf(made.name));
      let reply: string;
      try {
        reply = settledReply(await settled, "repo");
      } finally {
        clearInterval(watch);
      }
      // The id lets the agent call remove_group later.
      const first =
        branch === null
          ? `Multi-repo chat ${made.name} (${made.label}), working in the current checkouts.`
          : `Group chat ${made.name} (${made.label}).`;
      return `${first}\n\n${reply}`;
    } catch (error) {
      // The group exists. Say so first, because the tool clips the message at 400 characters.
      const failure = resolve.asSession(error);
      throw new SessionError(
        failure.code,
        `Group chat ${made.name} was made and stays open: ${failure.message}`,
        false,
      );
    } finally {
      if (calledBy.get(made.name) === callerName) calledBy.delete(made.name);
      // The group is NOT removed here. Its row stays in the left menu.
    }
  }

  async function removeGroupChat(group: string): Promise<string> {
    const id = group.trim();
    const record = worktrees.get(id);
    if (record === null) {
      throw new SessionError("not_found", "That group is already gone.", false);
    }
    // A group the user started has no fromAgent field. A group run_group made keeps it across a restart.
    if (record.fromAgent !== true) {
      throw new SessionError(
        "not_found",
        "run_group did not make that group, so it is not removed.",
        false,
      );
    }
    // The same remove as the Remove button: refuses while busy, refuses when any copy is dirty, keeps the branches.
    await worktreeOps.removeWorktree(id);
    options.emit({ type: "chat.removed", repo: id });
    if (record.inPlace === true)
      return `Multi-repo chat ${id} removed. The repos are unchanged.`;
    return `Group chat ${id} removed. The branch "${record.branch}" and its commits stay in each repo.`;
  }

  async function removeWorktreeChat(worktree: string): Promise<string> {
    const id = worktree.trim();
    const record = worktrees.get(id);
    if (record === null)
      throw new SessionError(
        "not_found",
        "That worktree is already gone.",
        false,
      );
    if (record.members !== undefined) {
      throw new SessionError(
        "invalid_input",
        "That id is a group. Use remove_group.",
        false,
      );
    }
    if (record.fromAgent !== true) {
      throw new SessionError(
        "not_found",
        "run_repo did not make that worktree, so it is not removed.",
        false,
      );
    }
    await worktreeOps.removeWorktree(id);
    options.emit({ type: "chat.removed", repo: id });
    return `Worktree chat ${id} removed. The branch "${record.branch}" and its commits stay.`;
  }

  async function clearRepoChat(repo: string): Promise<string> {
    // listRepos names only. A worktree id or an agc_ id is not in that list, so it fails with not_found.
    const record = resolve.workspaceRepo(repo.trim());
    const root = resolve.workspaceRoot();
    if (!agentRepos.has(root, record.name)) {
      throw new SessionError(
        "not_found",
        `You have not sent work to ${record.name} with run_repo, so its chat is not cleared.`,
        false,
      );
    }
    // The same erase as Remove on a repo row. A running chat refuses with conflict.
    // reset also drops the agent-repos.json mark, so a later window Remove does the same.
    await chatOps.reset(record.name);
    options.emit({ type: "chat.removed", repo: record.name });
    return `The ${record.name} chat was cleared. Its files and branches are unchanged.`;
  }

  return {
    runRepoChat,
    runAgentChat,
    runGroupChat,
    removeGroupChat,
    removeWorktreeChat,
    clearRepoChat,
  };
}
```

`src/main/chat/manager/api.ts` (modify: remove `DelegationApi` — the last type left — leaving only imports and `Bound`)

Before (the whole remaining file, at this point)
```ts
// The functions each manager module owns, as types. context.ts joins them into ctx.fn.
// Keeping them here (and not inferred from the factories) means no module imports another module.
import type { LocksApi } from "./locks.js";
import type { ResolveApi } from "./resolve.js";
import type { SettingsApi } from "./settings-ops.js";
import type { RepoListApi } from "./repo-list.js";
import type { BuildersApi } from "./builders.js";
import type { AgentChatsApi } from "./agent-chats.js";
import type { LiveSessionsApi } from "./live-sessions.js";
import type { SessionsApi } from "./sessions.js";
import type { ChatOpsApi } from "./chat-ops.js";
import type { WorktreeOpsApi } from "./worktree-ops.js";
import type { GroupOpsApi } from "./group-ops.js";
import type { CleanupApi } from "./cleanup-ops.js";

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
  LiveSessionsApi &
  SessionsApi &
  ChatOpsApi &
  WorktreeOpsApi &
  GroupOpsApi &
  CleanupApi &
  DelegationApi;
```

After (the whole file — every `XApi` now lives in its own module; this file is only the re-exported union, until Step 16 deletes it too)
```ts
// Every module's XApi type now lives next to its code (D-34). This file only re-exports the union, so
// ctx.fn keeps one combined surface until the table itself is removed in the next step.
import type { LocksApi } from "./locks.js";
import type { ResolveApi } from "./resolve.js";
import type { SettingsApi } from "./settings-ops.js";
import type { RepoListApi } from "./repo-list.js";
import type { BuildersApi } from "./builders.js";
import type { AgentChatsApi } from "./agent-chats.js";
import type { LiveSessionsApi } from "./live-sessions.js";
import type { SessionsApi } from "./sessions.js";
import type { ChatOpsApi } from "./chat-ops.js";
import type { WorktreeOpsApi } from "./worktree-ops.js";
import type { GroupOpsApi } from "./group-ops.js";
import type { CleanupApi } from "./cleanup-ops.js";
import type { DelegationApi } from "./delegation.js";

export type Bound = LocksApi &
  ResolveApi &
  SettingsApi &
  RepoListApi &
  BuildersApi &
  AgentChatsApi &
  LiveSessionsApi &
  SessionsApi &
  ChatOpsApi &
  WorktreeOpsApi &
  GroupOpsApi &
  CleanupApi &
  DelegationApi;
```

`src/main/chat/manager/session-manager.ts` (modify: the import and the final build/wire lines)

Before
```ts
import { createDelegation } from "./delegation.js";
import type { DelegationApi } from "./api.js";
```
```ts
  const chatOps = createChatOps(ctx, { resolve, repoList, locks, agentChats, builders, live, sessions });
  delegation = createDelegation(ctx);
```

After
```ts
import { createDelegation, type DelegationApi } from "./delegation.js";
```
```ts
  const chatOps = createChatOps(ctx, { resolve, repoList, locks, agentChats, builders, live, sessions });
  delegation = createDelegation(ctx, {
    resolve,
    repoList,
    locks,
    agentChats,
    chatOps,
    worktreeOps,
    groups,
    live,
  });
```

**Verify:** `npm run typecheck`, `npm run check:boundaries` (new edges: `delegation.ts` → `resolve.ts`, `repo-list.ts`, `locks.ts`, `agent-chats.ts`, `chat-ops.ts`, `worktree-ops.ts`, `group-ops.ts`, `live-sessions.ts` — 8 edges, matching the "How It Works" diagram including the `delegation --> live` correction). Run every `check:*` script once — this is the first point where every one of the 13 modules is fully converted, so it is the right moment to run the complete suite (`check:repos`, `check:sidebar`, `check:worktree`, `check:agents`, `check:builder`, `check:providers`, `check:jira`, `check:clickup`, `check:github`, `check:context`, `check:cursor`, `check:markdown`, `check:mentions`, `check:plan`, `check:tools`, `check:segments`, `check:fruits`, `check:implement`, `check:questions`) before touching `context.ts`/`api.ts` in the next step.

### ✅ Step 16: Delete `ctx.fn`, `Bound`, `Ctx<K>`, the fill loop, and `api.ts`

Landed: deleted `api.ts`; `context.ts` is now `ManagerState`/`createState` with no `fn`, `Bound`, `Ctx<K>`, or `ManagerContext`; `session-manager.ts` builds with `createState`, passes `state` to every factory, assigns the late `delegation` object, and dropped the fill loop. `check:boundaries` is green: 40 module edges matching the How It Works diagram, no cycle.

- **Files:** `src/main/chat/manager/context.ts`, `src/main/chat/manager/session-manager.ts`, `src/main/chat/manager/api.ts` (deleted)
- **Change:** By the end of Step 15, every module takes `(state, deps)` and no module reads `ctx.fn`. The table, its type, and `api.ts` are provably dead code. This step deletes them and renames `ManagerContext`/`createContext` to `ManagerState`/`createState`, matching the type every module already imports. The public `SessionManager` type in `types.ts` is untouched — nothing outside `manager/` imports `createContext`, `Ctx`, or `Bound` (confirmed by grep), so this step touches only these three files.

**Code**

Delete `src/main/chat/manager/api.ts`.

`src/main/chat/manager/context.ts` (replace the whole file)
```ts
// The state every manager module shares: options, the live maps, and the shutdown flag. No function table.
import type { RepoSession } from "../session/session-types.js";
import { createMemoryAgentRepoStore } from "../../store/agent-repo-store.js";
import type { BuilderRecord, ManagerOptions } from "./types.js";

export type ManagerState = {
  readonly options: ManagerOptions;
  readonly store: ManagerOptions["store"];
  readonly worktrees: ManagerOptions["worktrees"];
  readonly agentRepos: NonNullable<ManagerOptions["agentRepos"]>;
  readonly files: ManagerOptions["files"];
  readonly emit: ManagerOptions["emit"];
  readonly sessions: Map<string, RepoSession>;
  readonly builders: Map<string, BuilderRecord>;
  /** Worktree ids whose Remove is in flight, so a second click cannot run beside the first. */
  readonly removing: Set<string>;
  /** Callee -> the caller that is waiting on it, for as long as that call lasts. */
  readonly calledBy: Map<string, string>;
  /** Chat name -> real checkout paths this send has reserved until session.send returns. */
  readonly reserved: Map<string, string[]>;
  /** The old `let shuttingDown`. An object field, so every module sees the change. */
  readonly flags: { shuttingDown: boolean };
};

export function createState(options: ManagerOptions): ManagerState {
  return {
    options,
    store: options.store,
    worktrees: options.worktrees,
    agentRepos: options.agentRepos ?? createMemoryAgentRepoStore(),
    files: options.files,
    emit: options.emit,
    sessions: new Map(),
    builders: new Map(),
    removing: new Set(),
    calledBy: new Map(),
    reserved: new Map(),
    flags: { shuttingDown: false },
  };
}
```

`src/main/chat/manager/session-manager.ts` (replace the whole file)
```ts
// Composition only: build every module in dependency order, then return the one public object.
import { realpathSync } from "node:fs";
import { SessionError } from "../session/session-error.js";
import { createAgentChats } from "./agent-chats.js";
import { createBuilders } from "./builders.js";
import { createChatOps } from "./chat-ops.js";
import { createCleanupOps } from "./cleanup-ops.js";
import { createState } from "./context.js";
import { createDelegation, type DelegationApi } from "./delegation.js";
import { createGroupOps } from "./group-ops.js";
import { createLiveSessions } from "./live-sessions.js";
import { createLocks } from "./locks.js";
import { createRepoList } from "./repo-list.js";
import { createResolve } from "./resolve.js";
import { createSessions } from "./sessions.js";
import { createSettingsOps } from "./settings-ops.js";
import { createWorktreeOps } from "./worktree-ops.js";
import type { ManagerOptions, SessionManager } from "./types.js";

export function createSessionManager(options: ManagerOptions): SessionManager {
  const state = createState(options);

  // Build order matches the dependency graph in docs/dependency-injection.md Level 4: each module only
  // takes modules already built above it. The one exception is the dotted line in that doc's diagram:
  // sessions needs delegation's tool calls, but delegation needs chatOps and worktreeOps, both built
  // after sessions. sessions takes a getter instead of the object, read only when a chat's tool runs.
  const resolve = createResolve(state);
  const repoList = createRepoList(state, { resolve });
  const builders = createBuilders(state, { resolve });
  const live = createLiveSessions(state, { resolve, repoList, builders });
  const locks = createLocks(state, { resolve, repoList });
  const settings = createSettingsOps(state, { locks, live });
  const agentChats = createAgentChats(state, { resolve, live });
  const groups = createGroupOps(state, { resolve, locks, live });
  const worktreeOps = createWorktreeOps(state, { resolve, live, groups });
  const cleanup = createCleanupOps(state, { resolve, repoList, worktreeOps });

  let delegation: DelegationApi | null = null;
  const sessions = createSessions(
    state,
    { resolve, repoList, agentChats, builders, live },
    () => {
      if (delegation === null)
        throw new Error("The manager is still being built");
      return delegation;
    },
  );
  const chatOps = createChatOps(state, {
    resolve,
    repoList,
    locks,
    agentChats,
    builders,
    live,
    sessions,
  });
  delegation = createDelegation(state, {
    resolve,
    repoList,
    locks,
    agentChats,
    chatOps,
    worktreeOps,
    groups,
    live,
  });

  return {
    view: settings.view,
    save: settings.save,
    setKey: settings.setKey,
    clearKey: settings.clearKey,
    listModels: settings.listModels,
    repos: repoList.repos,
    send: chatOps.send,
    stop: chatOps.stop,
    reset: chatOps.reset,
    branches: worktreeOps.branches,
    addWorktree: worktreeOps.addWorktree,
    addWorktreeGroup: (names, branch) => groups.addWorktreeGroup(names, branch),
    addInPlaceGroup: (names, fromAgent) =>
      groups.addInPlaceGroup(names, fromAgent),
    removeWorktree: worktreeOps.removeWorktree,
    cleanupScan: cleanup.cleanupScan,
    cleanup: cleanup.cleanup,
    startAgent: agentChats.startAgent,
    startBuilder: builders.startBuilder,
    discardBuilder: builders.discardBuilder,
    setBuilderModel: builders.setBuilderModel,
    runRepoChat: delegation.runRepoChat,
    runAgentChat: delegation.runAgentChat,
    runGroupChat: delegation.runGroupChat,
    removeGroupChat: delegation.removeGroupChat,
    removeWorktreeChat: delegation.removeWorktreeChat,
    clearRepoChat: delegation.clearRepoChat,
    closeAgentChat: agentChats.closeAgentChat,
    reopenAgentChat: agentChats.reopenAgentChat,
    deleteAgentChat: agentChats.deleteAgentChat,
    agentChats: agentChats.agentChats,
    deleteAgent: agentChats.deleteAgent,
    history: live.history,
    state: live.state,
    answer: chatOps.answer,
    skip: chatOps.skip,
    repoPath: (name) => resolve.resolve(name).path,
    chatCheckouts: resolve.chatCheckouts,
    workspace() {
      const folder = resolve.chosenFolder();
      let root: string;
      try {
        root = realpathSync(folder);
      } catch {
        throw new SessionError("not_ready", "That folder is missing.", false);
      }
      return { root, repos: state.store.listRepos(folder) };
    },
    shutdown: chatOps.shutdown,
    isShuttingDown: () => state.flags.shuttingDown,
  };
}
```

**Verify:** `npm run typecheck` (confirms `api.ts`'s deletion left no dangling import — every module already imported `ManagerState` from `context.ts` and each other's `XApi` from their own files, never from `api.ts`, except the two temporary `DelegationApi` imports from `api.ts` fixed in Steps 13/15), `npm run check:boundaries` (the import graph should show exactly the 40 edges in the "How It Works" diagram and no cycle — `no-circular` must pass with no changes to `.dependency-cruiser.cjs`), every `check:*` script in `package.json`'s `check:*` list, and `npm run check:questions` (no manager-related behavior changed, but it is cheap to confirm).

### ✅ Step 17: Update Documentation (always the last step)

Landed: D-34 added and D-33 amended in `docs/decisions.md`; Level 4, Runtime, guards, and "Add a manager module" rewritten in `docs/dependency-injection.md`; "Inside `manager/`" paragraph, diagram, and recomputed file/import counts updated in `docs/dependency-graph.md`; `chat/manager/*` row updated in `docs/architecture.md`. Nearby leftovers (`fn.` in Level 3, `Ctx<K>` in Types, `api.ts` in "Give a chat a new tool" and the folder layout) were corrected to match the code.

## Edge Cases

- **`delegation --> live` is a real edge the high-level plan's diagram omits.** `delegation.ts`'s `runAgentChat` calls `fn.releaseCaller(record.id)` in its `catch` block (dropping a half-made agent chat whose `send` failed). `releaseCaller` moved to `live-sessions.ts` in Step 2. This plan adds `live` to `delegation.ts`'s `deps` (Step 15) and to the diagram, rather than reproducing the high-level plan's diagram exactly — per the skill's rule to fix the plan against the real code, not the other way around. Confirmed by grep: `delegation.ts` has exactly one `fn.releaseCaller` call site (line 186 in the pre-plan file).
- **Naming collision in `live-sessions.ts`.** The uniform `createX(state, deps)` shape names the first parameter `state`, and `LiveSessionsApi` has a public method also named `state`. Step 6 names the internal function `state_` and exports it as `state: state_` in the returned object, with a one-line comment explaining why — the only module where this collision exists.
- **Naming collision in `chat-ops.ts`.** `ManagerState` has a `sessions: Map<string, RepoSession>` field, and `chat-ops.ts`'s `deps` also has a `sessions: SessionsApi` field (named to match the `sessions` variable in `session-manager.ts`). Step 14 destructures the `deps` one as `sessions: sessionOps` to avoid shadowing the state map.
- **Naming collision in `delegation.ts`.** The original code named a local variable `live` (`const live = sessions.get(record.id);` inside `runAgentChat`'s catch block) — the same name Step 15 uses for the destructured `deps.live` (`LiveSessionsApi`). Step 15 renames the local to `liveSession`, matching the same rename already used in `agent-chats.ts` (Step 9) for an identical local-vs-state collision (`sessions.get(name)` was called `live` there too).
- **`builders.ts`'s own map is also named `builders`.** `ManagerState.builders: Map<string, BuilderRecord>` and the module `builders.ts` coexist under the same word in different roles throughout this plan; no code collision results because the map is only ever read via `state.builders`/destructured `builders` inside `builders.ts` and `resolve.ts`, and the module's return value is always bound to a variable named `builders` only in `session-manager.ts`'s `deps` objects — never both in the same scope.
- **The branch this lands on.** Per `AGENTS.md` and the high-level plan's own note, the chat-folder split this plan builds on (D-33) is still uncommitted on `feature/worktree-opt-in-followup`. Land or commit that work first, then create a new branch from up-to-date `origin/main` for this plan's 15 commits, unsetting the upstream immediately (`git branch --unset-upstream`) so a bare `git push` cannot reach `origin/main`.
- **One commit per step.** Steps 1–16 are each a separate commit, matching the high-level plan's "each step keeps `npm run typecheck`, every `check:*` script, and `npm run check:boundaries` green, and is its own commit." Step 17 (docs) can be its own commit or squashed into Step 16 — it changes no code.
- **`scripts/context-check.ts`'s `Ctx` match is unrelated.** The high-level plan calls this out explicitly: that file is about the token-usage "context glass" (`remainingFraction`, `meterTokens`, ...), not the manager's `Ctx<K>`. Confirmed by reading the file — it imports from `src/shared/context.ts` and `src/renderer/state.ts`, nothing from `manager/`. No change needed there.
- **No `.dependency-cruiser.cjs` edit.** Per `AGENTS.md`, this file changes only with a reviewed decision, and the high-level plan is explicit that none is needed: `no-circular`'s `from: {}` already matches every file, so any new import between manager modules is already checked. This plan introduces zero cycles (verified by the dependency order above), so the existing rule simply starts seeing real edges it was blind to before.
- **`BuilderRecord` import pruning in `api.ts`.** By Step 5 (`builders.ts` converted), `BuilderRecord` has no remaining reader inside `api.ts` (its two readers, `ResolveApi` and `BuildersApi`, both moved out in Steps 3 and 5). If Step 3's edit left it in place because `BuildersApi` still used it at that point, Step 5 is where it is finally pruned — call this out explicitly when applying Step 5, since it is easy to miss a shared import that became dead two steps after its last local use moved.

## Testing Checklist

- [x] `npm run typecheck` passes after every step (16 individual checks, one per commit)
- [x] `npm run check:boundaries` passes after every step, and the edge list after Step 15 matches exactly the solid arrows in the "How It Works" diagram (40 edges across 13 files, no cycle)
- [x] Every `check:*` script in `package.json` passes after Step 15 (the first point all 13 modules are converted) and again after Step 16
- [x] `npm run check:repos` and `npm run check:sidebar` — repo list rows unaffected (exercises `repo-list.ts` depending on `resolve.ts`)
- [x] `npm run check:worktree` — add/remove a worktree and a group, cleanup scan, busy/lock refusals unaffected
- [x] `npm run check:agents` — start, close, reopen, delete a custom agent chat; past-chats list unaffected
- [x] `npm run check:builder` — start/discard a builder chat, publish a draft, set its model unaffected
- [x] `npm run check:providers` — builds the full manager with a fake `AgentService`. The `ToolCallbacks` getter and a chat's `run_repo`/`ask_agent`/`run_group` tool paths are exercised by `npm run check:agents` (`scripts/custom-agents-check.ts`) and `npm run check:worktree`
- [ ] Manual smoke, since this repo's checks are the fake-injected scripts, not a full UI suite: open the app, send a message in a repo chat, run a custom agent's `run_repo` into a new worktree, remove that worktree, and confirm nothing throws `"The manager is still being built"` (that string should never appear in a real run — it would mean a tool ran before the manager finished constructing, which Steps 1–16 do not change about ordering). Not run.

## Files to Modify

- [x] `src/main/chat/manager/context.ts` ✅ Step 3, ✅ Step 16
- [x] `src/main/chat/manager/api.ts` (deleted in Step 16) ✅ Step 1, ✅ Step 2, ✅ Step 3, ✅ Step 4, ✅ Step 5, ✅ Step 6, ✅ Step 7, ✅ Step 8, ✅ Step 9, ✅ Step 10, ✅ Step 11, ✅ Step 12, ✅ Step 13, ✅ Step 14, ✅ Step 15, ✅ Step 16
- [x] `src/main/chat/manager/resolve.ts` ✅ Step 1, ✅ Step 3
- [x] `src/main/chat/manager/builders.ts` ✅ Step 1, ✅ Step 5
- [x] `src/main/chat/manager/live-sessions.ts` (new in Step 2) ✅ Step 2, ✅ Step 6
- [x] `src/main/chat/manager/repo-list.ts` ✅ Step 4
- [x] `src/main/chat/manager/locks.ts` ✅ Step 7
- [x] `src/main/chat/manager/settings-ops.ts` ✅ Step 8
- [x] `src/main/chat/manager/agent-chats.ts` ✅ Step 2, ✅ Step 9
- [x] `src/main/chat/manager/group-ops.ts` ✅ Step 10
- [x] `src/main/chat/manager/worktree-ops.ts` ✅ Step 11
- [x] `src/main/chat/manager/cleanup-ops.ts` ✅ Step 12
- [x] `src/main/chat/manager/sessions.ts` ✅ Step 2, ✅ Step 13
- [x] `src/main/chat/manager/chat-ops.ts` ✅ Step 2, ✅ Step 14
- [x] `src/main/chat/manager/delegation.ts` ✅ Step 15
- [x] `src/main/chat/manager/session-manager.ts` ✅ Step 2, ✅ Step 3, ✅ Step 4, ✅ Step 5, ✅ Step 6, ✅ Step 7, ✅ Step 8, ✅ Step 9, ✅ Step 10, ✅ Step 11, ✅ Step 12, ✅ Step 13, ✅ Step 14, ✅ Step 15, ✅ Step 16
- [x] `docs/decisions.md` ✅ Step 17
- [x] `docs/dependency-injection.md` ✅ Step 17
- [x] `docs/dependency-graph.md` ✅ Step 17
- [x] `docs/architecture.md` ✅ Step 17

(`src/main/chat/manager/types.ts` and `src/main/chat/manager/text.ts` are read by this plan but not modified — `types.ts` defines the public `SessionManager` type, `BuilderRecord`, `GroupRecord`, `Resolved`, and `ManagerOptions`, none of which change shape; `text.ts` is pure text helpers with no `ctx`/`fn` dependency at all.)

## Implementation Order

1. Move `builderRecord` from `builders.ts` into `resolve.ts`
2. Add `manager/live-sessions.ts`
3. Convert `resolve.ts` to explicit deps, and reorder the build sequence in `session-manager.ts`
4. Convert `repo-list.ts` to explicit deps
5. Convert `builders.ts` to explicit deps
6. Convert `live-sessions.ts` to explicit deps
7. Convert `locks.ts` to explicit deps
8. Convert `settings-ops.ts` to explicit deps
9. Convert `agent-chats.ts` to explicit deps
10. Convert `group-ops.ts` to explicit deps
11. Convert `worktree-ops.ts` to explicit deps
12. Convert `cleanup-ops.ts` to explicit deps
13. Convert `sessions.ts` to explicit deps, and add the `ToolCallbacks` late edge
14. Convert `chat-ops.ts` to explicit deps
15. Convert `delegation.ts` to explicit deps, and finish wiring the late edge
16. Delete `ctx.fn`, `Bound`, `Ctx<K>`, and `api.ts`
17. Update Documentation (always last)

## Documentation Update

### ✅ Step 17: Update Documentation (always the last step)

Landed: the four documents below now describe `ManagerState`, explicit `deps`, the `ToolCallbacks` late edge, and D-34. Counts in `dependency-graph.md` were recomputed from source (171 files, 626 imports) rather than left flagged stale.

**Affected documents**

| Document | What changes | Status |
|----------|--------------|--------|
| `docs/decisions.md` | Add D-34 describing the explicit-deps pattern and the one named late edge; amend D-33's sentence that is now outdated | ✅ |
| `docs/dependency-injection.md` | Rewrite Level 4 (today's `ctx.fn` description) for the new pattern; update the "What the guards cannot see" bullet about `ctx.fn`; update "Add a manager module" in "How to" | ✅ |
| `docs/dependency-graph.md` | Rewrite the "Inside `manager/`" paragraph and its small diagram; flag the file/import counts at the top of the document as stale | ✅ |
| `docs/architecture.md` | Update the `chat/manager/*` row of the module table | ✅ |

**Edits**

`docs/decisions.md` (amend D-33, the sentence describing `ctx.fn`)

Before
```markdown
### D-33: The chat code is split into folders, the boundaries are checked, and the provider plumbing is in place (accepted)

`src/main/chat` was four files of 400 to 1 800 lines each. It is now five folders: `agent` (the provider-neutral contract, the registry, and one adapter folder for each SDK), `tools`, `session`, `manager`, and `prompts`. The behavior did not change; each step of the move kept `npm run typecheck` and every `check:*` script as green as on `main`. The manager is built from one `ManagerContext` in `manager/context.ts`. A module takes the context and calls another module through `fn`, and its parameter type (`Ctx<...>`) names the functions it may call, so a new cross-module call shows up in the diff and in typecheck. `.dependency-cruiser.cjs` states the import rules and `npm run check:boundaries` enforces them: the layers, one folder for the SDK, and the seam `agent/types.ts` as the only thing sessions, tools and prompts know about a provider. The same change added the plumbing for a second provider with Cursor as the only one: `ProviderId` and `PROVIDERS` in `shared/providers.ts`, a `provider` in the settings and in each chat file (a chat is pinned at its first message, and an old chat with history reads as Cursor), a second encrypted key slot, a registry, and capability flags.
```

After
```markdown
### D-33: The chat code is split into folders, the boundaries are checked, and the provider plumbing is in place (accepted)

`src/main/chat` was four files of 400 to 1 800 lines each. It is now five folders: `agent` (the provider-neutral contract, the registry, and one adapter folder for each SDK), `tools`, `session`, `manager`, and `prompts`. The behavior did not change; each step of the move kept `npm run typecheck` and every `check:*` script as green as on `main`. The manager was built from one `ManagerContext` in `manager/context.ts`, with modules calling each other through a function table `fn` and a parameter type (`Ctx<...>`) naming the functions each module could call — see D-34, which replaced that table with explicit per-module dependencies and moved each module's own function type next to its code. `.dependency-cruiser.cjs` states the import rules and `npm run check:boundaries` enforces them: the layers, one folder for the SDK, and the seam `agent/types.ts` as the only thing sessions, tools and prompts know about a provider. The same change added the plumbing for a second provider with Cursor as the only one: `ProviderId` and `PROVIDERS` in `shared/providers.ts`, a `provider` in the settings and in each chat file (a chat is pinned at its first message, and an old chat with history reads as Cursor), a second encrypted key slot, a registry, and capability flags.
```

`docs/decisions.md` (add D-34, right after D-33, before "## Open questions")
```markdown
### D-34: The manager's modules take explicit dependencies in build order; one late-bound edge is named (accepted)

D-33 built the manager from one `ManagerContext` plus `fn`, a table every module read for calls on other modules, filled once by `session-manager.ts` after every module was constructed. `dependency-cruiser` cannot see a property call, so it could not see which manager module called which, and a call to `fn` made while a factory was still being built reached an empty table and failed at run time with no earlier warning. Mapping every `fn.x` call showed only one real two-way call: a chat's tool (built by `sessions.ts`) calling back into `delegation.ts`'s six functions (`run_repo`, `ask_agent`, `run_group`, and their matching removes). Every other call the table hid was one-directional once a handful of small read-only helpers moved to one new module, `manager/live-sessions.ts` (`existing`, `history`, `state`, `disposeSession`, `disposeAll`, `releaseCaller`), and `builders.ts`'s `builderRecord` moved into `resolve.ts`, which already owned everything it read.

Each of the 13 modules is now `createX(state: ManagerState, deps: { ... })`, where `state` is the shared maps and flags (today's `ManagerContext` minus `fn`, renamed `ManagerState`) and `deps` names the other modules' real, already-built objects, passed in the dependency order `resolve → repo-list → builders → live-sessions → locks → settings-ops → agent-chats → group-ops → worktree-ops → cleanup-ops → sessions → chat-ops → delegation`. Each module's own function type (`ResolveApi`, `LocksApi`, ...) moved out of `manager/api.ts` into the module's own file, so go-to-definition on a call lands on the function, and `manager/api.ts` was deleted once nothing referenced it. The one real two-way call stays late-bound on purpose: `sessions.ts` declares its own `ToolCallbacks` type (the same six methods `DelegationApi` has, checked structurally by typecheck, not by import) and takes a `callbacks: () => ToolCallbacks` parameter; `session-manager.ts` passes a getter that reads a `let delegation` binding set once `delegation` is built, and throws `"The manager is still being built"` if a tool somehow called it earlier — the same failure mode D-33's `fn` had everywhere, now in exactly one place, under one name.

**Reason:** Valentin, 2026-12-21. A pattern that only a document describes stops holding the next time a file is added; `dependency-cruiser` can check an import, and `npm run check:boundaries` already runs on every change. Moving the manager's internal calls to imports gives the existing guard something real to check, for free.
**Rejected:** keeping `fn` and adding a lint rule that greps for `fn.` calls against each `Ctx<K>` list (a second source of truth that drifts from the type); inferring each module's dependencies from its factory body instead of declaring them (hides the graph instead of naming it); importing `delegation.ts`'s `DelegationApi` type directly from `sessions.ts` (closes a type cycle through `chat-ops.ts`, since `delegation` depends on `chatOps` and `chatOps` depends on `sessions`); building `delegation` before `sessions` (impossible — `delegation` depends on `chatOps` and `worktreeOps`, both of which depend on things built after `resolve`/`repo-list`/`builders`/`live-sessions`, the same modules `sessions` needs, so `sessions` must come first); adding a new `.dependency-cruiser.cjs` rule (unnecessary — `no-circular`'s `from: {}` already matches every file, and this change introduces no cycle).
**Accepted trade-off:** 13 files changed in the same pass, even though no function's logic changed; the one late-bound edge keeps a run-time check that typecheck cannot replace, because `sessions.ts` cannot know `delegation.ts`'s type without closing a cycle.
**See also:** D-33.
```

`docs/dependency-injection.md` (replace the whole "Level 4: modules inside the manager" section)

Before
```markdown
### Level 4: modules inside the manager

The manager is 12 modules that all need the same state and call each other. Importing each other would make cycles, so they share a context instead.

- `manager/context.ts` builds one `ManagerContext`: the options, the `sessions` map, the `builders` map, the flags, and a table `fn`.
- `manager/api.ts` holds the function types each module owns (`LocksApi`, `ResolveApi`, `ChatOpsApi`, ...). `Bound` is the union of all of them. The types live there so that no module imports another module.
- Each module is `createX(ctx: Ctx<"a" | "b" | ...>)`. `Ctx<K>` is the context with `fn` cut down to the keys `K`. A module can call only the functions it lists.
- `session-manager.ts` builds every module, then fills `ctx.fn` in one loop:

```ts
for (const part of parts) {
  for (const [name, value] of Object.entries(part)) {
    if (name in table) throw new Error(`Two manager modules export ${name}`);
    table[name] = value;
  }
}
```

So `fn.send(...)` in the delegation module reaches `chatOps.send` without any import between them.

```mermaid
flowchart LR
  delegation["createDelegation(ctx: Ctx of 'send' | 'reset' | ...)"] -->|"ctx.fn.send"| table["ctx.fn (filled once)"]
  table --> chatOps["createChatOps"]
  table --> locks["createLocks"]
  table --> resolve["createResolve"]
```

One rule follows from this. A factory must not call `fn` while it is being built, because the table is empty until `session-manager.ts` finishes the loop. Calls belong inside the functions a module returns.
```

After
```markdown
### Level 4: modules inside the manager (D-34)

The manager is 13 modules that all need the same state and call each other in one direction, except one real two-way call.

- `manager/context.ts` builds one `ManagerState`: the options, the `sessions` map, the `builders` map, and the flags. No function table.
- Each module's own function type (`LocksApi`, `ResolveApi`, `ChatOpsApi`, ...) lives in that module's own file, next to the functions it describes, so go-to-definition on a call lands on the code.
- Each module is `createX(state: ManagerState, deps: { a: AApi; b: BApi })`. `deps` names the other modules it calls, and each value is that module's real, already-built return value. A module that imports another module's type is a real import `dependency-cruiser` can see.
- `session-manager.ts` builds every module in the order the dependency graph requires — the module with no manager dependency first (`resolve`), the module everything else depends on last (`delegation`):

```ts
const resolve = createResolve(state);
const repoList = createRepoList(state, { resolve });
const builders = createBuilders(state, { resolve });
const live = createLiveSessions(state, { resolve, repoList, builders });
// locks, settings-ops, agent-chats, group-ops, worktree-ops, cleanup-ops, in that order, each
// taking only modules already built above it ...
```

So `deps.resolve.resolve(name)` inside `chat-ops.ts` reaches `resolve.ts`'s `resolve` function through a plain import and a plain parameter.

```mermaid
flowchart LR
  chatOps["createChatOps(state, { resolve, repoList, locks, agentChats, builders, live, sessions })"] -->|"deps.resolve.resolve(name)"| resolveMod["resolve.ts"]
  chatOps -->|"deps.locks.lockedBy(...)"| locksMod["locks.ts"]
  chatOps -->|"deps.sessions.sessionFor(...)"| sessionsMod["sessions.ts"]
```

One edge stays late-bound on purpose. `sessions.ts` builds a chat's `Delegates`, whose tool closures call back into `delegation.ts`'s six functions (`run_repo`, `ask_agent`, `run_group`, and their matching removes). `sessions.ts` cannot import `delegation.ts`'s type — `delegation` depends on `chatOps`, and `chatOps` depends on `sessions`, so that import would close a cycle. `sessions.ts` declares its own `ToolCallbacks` type naming the six calls, and takes `callbacks: () => ToolCallbacks` instead of the object itself:

```ts
export type ToolCallbacks = {
  runRepoChat(repo: string, prompt: string, callerName?: string, branch?: string): Promise<string>;
  runAgentChat(callerName: string, agentName: string, prompt: string): Promise<string>;
  runGroupChat(callerName: string, repos: string[], branch: string | null, prompt: string): Promise<string>;
  removeGroupChat(group: string): Promise<string>;
  removeWorktreeChat(worktree: string): Promise<string>;
  clearRepoChat(repo: string): Promise<string>;
};
```

`session-manager.ts` wires it with a getter that closes over a `let delegation` binding, set once `delegation.ts` is built (the last module):

```ts
let delegation: DelegationApi | null = null;
const sessions = createSessions(state, { resolve, repoList, agentChats, builders, live }, () => {
  if (delegation === null) throw new Error("The manager is still being built");
  return delegation;
});
// ... chatOps built here ...
delegation = createDelegation(state, { resolve, repoList, locks, agentChats, chatOps, worktreeOps, groups, live });
```

`DelegationApi` satisfies `ToolCallbacks` structurally, so typecheck — not an import — is what keeps the two in sync. One rule follows from this, the same rule D-33 had for `fn`: a factory must not call its `deps` (or, for `sessions.ts`, the `callbacks()` getter) while it is being built. The build order above already guarantees every `deps` value exists by the time a factory runs; `callbacks()` is the one call that is still checked at run time, because it is the one call made from inside a chat's tool, long after the manager finished building.
```

`docs/dependency-injection.md` (modify: the "What the guards cannot see" bullet about `ctx.fn`)

Before
```markdown
### What the guards cannot see

- **A call through `ctx.fn`.** dependency-cruiser sees imports, not property calls. Only the `Ctx<K>` key list keeps "who calls whom" true, so keep each list exact.
- **A call to `fn` while a factory is being built.** It reaches an empty table and fails at run time. Nothing catches it earlier.
- **Mutable state in the root.** `index.ts` has a module-level `host` object and a `preview` window variable. They are the two pieces of root state that `openPreview` and `registerIpc` share.
```

After
```markdown
### What the guards cannot see

- **The one late-bound edge (D-34).** `sessions.ts` calling `callbacks()` to reach `delegation.ts` is a closure, not an import, so `dependency-cruiser` cannot see it and cannot tell whether `ToolCallbacks` still matches `DelegationApi` — only `npm run typecheck`'s structural check does that. Every other manager-to-manager call is now a real import `check:boundaries` can see.
- **A call to `callbacks()` before `delegation` is built.** It throws `"The manager is still being built"` instead of reaching a real object. The build order in `session-manager.ts` guarantees this never happens in a real run — the manager is always fully built before any chat can send a message — but nothing stops a bug from calling `callbacks()` from inside a not-yet-returned factory function by mistake.
- **Mutable state in the root.** `index.ts` has a module-level `host` object and a `preview` window variable. They are the two pieces of root state that `openPreview` and `registerIpc` share.
```

`docs/dependency-injection.md` (modify: the "Runtime" bullet list right above "What the guards cannot see")

Before
```markdown
### Runtime

- The loop in `session-manager.ts` throws `Two manager modules export <name>` if two modules export the same function name. Without it, the last one would win silently.
- The registry's `createUnavailableAgentService` fails each call with a plain `AgentCallError` when a provider has no adapter.
- `ctx.fn` starts as `{} as Bound`. That is the one cast in the pattern, and it is explained in `context.ts`.
```

After
```markdown
### Runtime

- The registry's `createUnavailableAgentService` fails each call with a plain `AgentCallError` when a provider has no adapter.
- `sessions.ts`'s `callbacks()` getter throws `"The manager is still being built"` if called before `delegation` exists (D-34). It is the one run-time check left in the manager; every other wiring mistake is now a build-order compile error (a module cannot reference a `const` before its line runs).
```

`docs/dependency-injection.md` (modify: "Add a manager module" in "How to")

Before
```markdown
### Add a manager module

1. Add `XApi` to `manager/api.ts` and join it into `Bound`.
2. Write `createX(ctx: Ctx<"a" | "b">)` and list only the functions it calls from other modules.
3. Add it to `parts` in `session-manager.ts`. Do not import another manager module.
4. Do not call `ctx.fn` in the factory body. Call it inside the returned functions.
```

After
```markdown
### Add a manager module

1. Write `export type XApi = { ... }` in the new module's own file, next to the functions it describes.
2. Write `createX(state: ManagerState, deps: { a: AApi; b: BApi }): XApi`, naming only the other modules it calls, and import each one's type from its own file (`import type { AApi } from "./a.js";`).
3. Build it in `session-manager.ts` after every module in `deps`, and before every module that will need it. If the new module needs something built after it in today's order, that is a sign the order (or the new module's placement) needs to change — see the dependency graph in Level 4 above.
4. Do not call `deps.x.y()` in the factory body before `deps.x` is guaranteed to exist — which, following the build order above, is always true for everything except the one late-bound edge (`sessions.ts` → `delegation.ts`'s `ToolCallbacks`). A new late-bound edge should not be needed; if one seems necessary, it is worth asking whether the build order can be changed instead.
```

`docs/dependency-graph.md` (replace the "Inside `manager/`" paragraph and diagram)

Before
```markdown
Inside `chat/`, the calls go one way: `manager` calls `session`, `tools` and `prompts`; `session` also calls `prompts`; `session` and `tools` call only the contract in `agent/types.ts`; `agent/cursor` implements the contract, builds the tool map from `tools/`, and is the only folder that imports `@cursor/sdk`; only `index.ts` imports the registry, and only the registry imports an adapter. Inside `manager/`, modules call each other through `ctx.fn`, which the import graph cannot see, so each module's `Ctx<...>` type lists the functions it calls.
```

After
```markdown
Inside `chat/`, the calls go one way: `manager` calls `session`, `tools` and `prompts`; `session` also calls `prompts`; `session` and `tools` call only the contract in `agent/types.ts`; `agent/cursor` implements the contract, builds the tool map from `tools/`, and is the only folder that imports `@cursor/sdk`; only `index.ts` imports the registry, and only the registry imports an adapter. Inside `manager/`, modules call each other through plain imports and parameters, in the dependency order `resolve → repo-list → builders → live-sessions → locks → settings-ops → agent-chats → group-ops → worktree-ops → cleanup-ops → sessions → chat-ops → delegation` (D-34). The one edge the import graph cannot show is `sessions.ts` calling a `() => ToolCallbacks` getter to reach `delegation.ts` — the chat tool layer's one real two-way call, kept out of the import graph on purpose so `sessions` and `delegation` do not form a type cycle through `chat-ops`.
```

(Add, right after that paragraph, a small diagram matching the module's own flowchart in `docs/dependency-injection.md` Level 4 — reuse the same `flowchart LR` block shown there, with `chatOps`, `resolveMod`, `locksMod`, `sessionsMod` nodes, so a reader does not have to cross-reference the two documents for the shape.)

`docs/dependency-graph.md` (flag the stale counts at the top of the document — Open question, not a guessed number)

Before
```markdown
Count: 183 files, 623 imports of another file in `src`. Packages (`react`, `zod`, `electron`, `@cursor/sdk`, `node:*`) are not in that count. A `import type` counts, because that file still has to typecheck when the other changes. There is no file-level cycle.
```

After
```markdown
Count: 183 files, 623 imports of another file in `src`, as of 2026-12-19 — stale after D-34 (untangle the manager's `ctx.fn`), which adds roughly 40 new imports between `manager/` files (one `import type { XApi } from "./x.js"` per dependency edge in the Level 4 diagram) and removes `manager/api.ts` and its ~10 imports. Recompute with the recipe at the bottom of this document ("To refresh the counts, ...") once D-34 lands, and update this line and the per-folder import counts in "Files that already know a lot" together. Packages (`react`, `zod`, `electron`, `@cursor/sdk`, `node:*`) are not in that count. A `import type` counts, because that file still has to typecheck when the other changes. There is no file-level cycle before or after D-34 — the dependency order in Level 4 was checked by hand to be acyclic, and `npm run check:boundaries`'s `no-circular` rule confirms it with no rule change.
```

`docs/architecture.md` (modify: the `chat/manager/*` row of the module table)

Before
```markdown
| `chat/manager/*` | The repo map, a session per repo, the global busy checks, worktree and group operations, delegation, shutdown. It is built from a `ManagerContext` in `manager/context.ts`. Each module's parameter type (`Ctx<...>`) lists the functions of other modules it calls | Import an adapter or the registry. `index.ts` passes `createAgents` |
```

After
```markdown
| `chat/manager/*` | The repo map, a session per repo, the global busy checks, worktree and group operations, delegation, shutdown. It is built from a `ManagerState` in `manager/context.ts`, plus each module's own `deps` parameter naming the other modules it calls, wired in dependency order by `session-manager.ts` (D-34). The one late-bound edge is `sessions.ts`'s `ToolCallbacks` getter reaching `delegation.ts` | Import an adapter or the registry. `index.ts` passes `createAgents` |
```

**Not affected**
- `docs/README.md`: its one-line description of `decisions.md` already says "D-33 for the chat folders and import boundaries" without naming every decision inside that document; D-34 does not need a new line there, the same way D-32 and others already in `decisions.md` are not individually listed.
- `docs/ipc-contract.md`: no IPC channel, schema, or error shape changes — the public `SessionManager` type is untouched.
- `docs/session-and-questions.md`: no session, run, or question flow changes — only how manager modules reach each other internally.
- `README.md`: no change to how the app is run, built, or configured.
- `docs/custom-tools.md`: the tool catalog and `Delegates` type are out of scope for this plan; unaffected.
- `scripts/context-check.ts`: unrelated "context" (the token-usage glass), confirmed by reading the file; not touched.

**Open questions**
- Open question: the exact new file/import counts for `docs/dependency-graph.md`'s opening paragraph and "Files that already know a lot" table depend on the final diff (every `import type` statement actually written across the 13 converted files), which this plan describes precisely but does not execute. Recompute both after Step 16 lands, following the recipe already in that document. (owner: whoever implements this plan) **Answered in Step 17:** 171 files, 626 unique relative imports of another file in `src`; the "Files that already know a lot" table and the cross-layer counts were refreshed with the same recipe.
