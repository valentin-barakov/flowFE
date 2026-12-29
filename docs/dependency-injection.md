# Dependency injection

How Mango gives a module the things it needs, why it does it this way, and what stops a change from breaking it. Every claim here is taken from the source, the import rules in `.dependency-cruiser.cjs`, and the check scripts in `scripts/`.

There is no container, no decorator, and no injection library. `package.json` has seven runtime dependencies: `@cursor/sdk`, `@anthropic-ai/claude-agent-sdk` and the two packages it asks for as peers (`@anthropic-ai/sdk`, `@modelcontextprotocol/sdk`), `react`, `react-dom`, and `zod`. None of them injects anything. Injection here is a plain function that takes what it needs as a parameter, and one file that decides what to pass.

## The pattern

Three rules make the whole pattern.

1. **A service is a factory.** `createJiraService(options)`, `createSettingsStore(options)`, `createSessionManager(options)`. It returns an object of functions. State lives in the closure, not in a module-level variable.
2. **What a service needs from outside is a parameter.** The parameter is a small type that names only what the service uses. It is not the real thing.
3. **One file builds everything.** `src/main/index.ts` is the composition root. It is the only file that picks the real implementations and wires them together.

```mermaid
flowchart TB
  index["index.ts: the composition root"]
  index -->|"builds"| store[settings-store]
  index -->|"builds"| services["jira, clickup, github, rules-skills"]
  index -->|"builds"| registry[agent/registry]
  index -->|"passes options and the registry's functions"| manager[manager/session-manager]
  index -->|"passes the services"| ipc["ipc.ts: registerIpc"]
  manager -->|"createAgents(ask, delegates, provider)"| adapter["agent/cursor or agent/claude adapter"]
  manager -->|"builds"| session[session/chat-session]
```

### Level 1: the composition root

`index.ts` calls the factories in order and hands each one what it needs:

```ts
const store = createSettingsStore({ userDataDir: app.getPath("userData"), secrets: safeStorage });
const jira = createJiraService({
  userDataDir: app.getPath("userData"),
  secrets: safeStorage,
  openExternal: (url) => shell.openExternal(url),
});
const providers = createProviderRegistry();
const manager = createSessionManager({
  store,
  worktrees,
  files,
  emit: (event) => publish(host, event),
  listModels: (provider, key) => providers.listModels(provider, key),
  createAgents: (ask, delegates, provider) => providers.create(provider, { ask, ...delegates }),
  customAgents,
  index: (root, tools) => buildInstructionIndex(files, root, tools),
});
registerIpc(host, manager, files, jira, clickup, github, customAgents, implement);
```

What gets injected falls into four kinds:

| Kind | Example | Why it is a parameter |
|------|---------|-----------------------|
| An Electron API | `secrets: safeStorage`, `openExternal: shell.openExternal` | Only the shell files may import `electron`, so a service takes the function, not the module |
| A side effect | `emit: (event) => publish(host, event)` | The manager does not know there is a window |
| A provider | `createAgents(ask, delegates, provider)` | The manager does not know which SDK runs the agent |
| Another service | `store`, `worktrees`, `files`, `customAgents` | The caller decides which one, so a check can pass a temp-folder one |

`openExternal` is also where a safety rule lives. The comment at each call in `index.ts` says what may reach it, for example "Only `https://app.clickup.com/t/<id>`, built in clickup-service from an id that matches a strict pattern". The service builds the URL, and `index.ts` owns the call that opens it.

`ipc.ts` is the second half of the root. `registerIpc` takes the services it was given, parses each command, and calls one of them. It never builds a service.

### Level 2: a provider behind a contract

The agent is the one thing that changes with the vendor, so it sits behind `AgentService` in `src/main/chat/agent/types.ts`. The file has no SDK import and no I/O.

```ts
export type AgentService = {
  prepare(): void;
  listModels(apiKey: string): Promise<{ id: string; label: string }[]>;
  ensure(input: EnsureInput): Promise<{ agentId: string; restored: boolean }>;
  beginSend(input: SendInput): Promise<void>;
  cancel(): Promise<void>;
  dispose(): Promise<void>;
};
export type AgentHooks = { ask: AskUser } & Delegates;
```

`agent/registry.ts` maps a `ProviderId` to a factory, `(hooks: AgentHooks) => AgentService`. The factory table is a parameter with a default:

```ts
export function createProviderRegistry(factories: AgentFactories = FACTORIES) { ... }
```

`index.ts` passes nothing and gets the real table. A check passes a table of fakes. Both providers have an adapter today. One that had none yet could be given `createUnavailableAgentService(message)`. It fails every call with an `AgentCallError` the session already knows how to show, so "not built yet" is a normal state, not a missing key in a map.

The manager never imports the registry. `index.ts` passes it the two functions it needs, `listModels` and `createAgents`. That is why the manager can be built in a check with no SDK at all.

### Level 3: what a chat may do

A chat gets tools such as `run_repo` or `ask_agent`. A tool calls back into the manager, but the tool folder must not import the manager. So the manager hands over functions, not the manager.

`Delegates` in `src/main/chat/tools/types.ts` is that bundle. A missing member means the chat does not get that tool:

```ts
export type Delegates = {
  runRepo?: RunRepo;
  runGroup?: RunGroup;
  removeWorktree?: RemoveWorktree;
  removeGroup?: RemoveGroup;
  clearRepo?: ClearRepoChat;
  runAgent?: RunAgent;
  propose?: Propose;
};
```

`manager/sessions.ts` builds it per chat. A builder chat gets only `propose`. Every chat gets `runAgent`. Only a custom agent chat gets the repo and group members. The chat name is captured in each closure:

```ts
const delegates: Delegates = builder
  ? { propose: (draft) => builders.publishDraft(name, draft) }
  : { runAgent: (agentName, prompt) => callbacks().runAgentChat(name, agentName, prompt), ... };
```

Then it passes `delegates` into `options.createAgents(...)`. The adapter hands them to `customTools(ask, runSide, delegates, ...)`, which builds only the tools whose member is present. Permission to use a tool is therefore a value that was injected, not a check somewhere deeper.

The question tool follows the same shape. A session does not exist yet when its agent is built, so `sessions.ts` creates a `bridge: { ask: AskUser | null }`, passes an `ask` that reads the bridge, then sets `bridge.ask` once the session exists. If a tool asks before that, the question is rejected as cancelled.

### Level 4: modules inside the manager (D-34)

The manager is 14 modules that all need the same state and call each other in one direction, except one real two-way call.

- `manager/context.ts` builds one `ManagerState`: the options, the `sessions` map, the `builders` map, and the flags. No function table.
- Each module's own function type (`LocksApi`, `ResolveApi`, `ChatOpsApi`, ...) lives in that module's own file, next to the functions it describes, so go-to-definition on a call lands on the code.
- Each module is `createX(state: ManagerState, deps: { a: AApi; b: BApi })`. `deps` names the other modules it calls, and each value is that module's real, already-built return value. A module that imports another module's type is a real import `dependency-cruiser` can see. `resolve.ts` has no manager dependency, so it takes only `state`.
- `session-manager.ts` builds every module in the order the dependency graph requires — the module with no manager dependency first (`resolve`), the module everything else depends on last (`delegation`):

```ts
const resolve = createResolve(state);
const skills = createSkillMenu(state, { resolve });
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

## Why

- **A check runs the real code with no Electron, no SDK, and no network.** `scripts/providers-check.ts` builds the real `createSessionManager` with `createAgents` returning a fake `AgentService`. `scripts/jira-check.ts` builds the real Jira service with a fake `fetch`, a fake `secrets` box, and a fake `openExternal`. No mock library is used, because each seam is a small type.
- **Each agent SDK stays in one folder.** The Cursor SDK is a public beta, and decision D-2 limits its blast radius to `chat/agent/cursor/*`. The Claude Agent SDK stays in `chat/agent/claude/*` the same way (D-38). Injection is what keeps them there: nothing else is handed an SDK type.
- **A new provider has a place to stand.** It is a folder that implements `agent/types.ts`, one registry entry, one id in `shared/providers.ts`, and an entry in `INSTRUCTION_TREES`. Claude Code (D-38) was added this way, with its own prompt lines on top.
- **Authority is explicit.** A service gets `openExternal`, not `shell`. A chat gets `runRepo`, not the manager. What a part can reach is what it was handed.
- **No import cycles.** The manager modules, the tools, and the sessions depend on types and parameters, so the graph stays a set of layers. See [dependency-graph.md](dependency-graph.md).
- **It stays plain.** A factory function and an options type need no framework and read the same as any other function. Where a value comes from is visible in `index.ts`.

## The guards

A pattern that is only written in a document stops holding the next time a file is added (D-33). The guards are checked by tools.

### Import rules (`npm run check:boundaries`)

These rules in `.dependency-cruiser.cjs` are what make injection the only way to reach something:

| Rule | What it stops |
|------|---------------|
| `electron-only-in-shell` | A service importing `electron`. It must take `secrets` or `openExternal` as a parameter. Only `index.ts`, `ipc.ts`, `window.ts` and `preload/index.ts` may import it |
| `cursor-sdk-only-in-cursor-provider` | Anything outside `chat/agent/cursor/` importing `@cursor/sdk` |
| `claude-sdk-only-in-claude-provider` | Anything outside `chat/agent/claude/` importing `@anthropic-ai/claude-agent-sdk` |
| `registry-only-in-index` | Any file but `index.ts` importing the registry. Everyone else gets functions |
| `only-the-registry-knows-the-adapters` | Anything but the registry reaching into `agent/cursor/` or `agent/claude/` |
| `session-tools-prompts-use-the-seam` | A session, tool, prompt or the manager importing an adapter or the registry. They use `AgentService` only |
| `providers-do-not-know-sessions` | An adapter importing a session, the manager or the registry |
| `agent-core-is-neutral` | `types.ts`, `errors.ts` and `debug.ts` importing a provider, session or manager |
| `tools-below-sessions` | A tool importing a session, the manager or a prompt. A tool gets what it runs as a delegate |
| `prompts-are-text` | A prompt file importing a session, the manager or a tool |
| `session-below-manager` | A session importing the manager |
| `manager-is-built-in-one-place` | Any file but `index.ts` and the manager folder importing `manager/session-manager.ts`. Everyone else uses the `SessionManager` type |
| `features-are-leaves` | `clickup`, `jira` and `github` importing chat, IPC or the entry point. They take what they need as options |
| `shared-is-a-leaf`, `renderer-not-main`, `main-not-renderer` | A layer reaching across a boundary |
| `no-circular`, `not-to-unresolvable` | A file cycle, and an import the other rules could not check |

Run it after you move a file or add an import. A failure names the rule and the import. Fix the import. Do not edit `.dependency-cruiser.cjs` to make it pass without asking, and a rule change is a decision in [decisions.md](decisions.md).

### Types (`npm run typecheck`)

- Each manager module's `deps` type names the other modules it calls. A new cross-module call that is not in `deps` does not compile. A removed call that is still listed shows up in review.
- `Delegates` has optional members, so a missing tool is a missing value, not a flag.
- `ManagerOptions` marks `agentRepos`, `customAgents` and `index` optional where the manager has a default or can do without.

### Runtime

- The registry's `createUnavailableAgentService` fails each call with a plain `AgentCallError` when a provider has no adapter.
- `sessions.ts`'s `callbacks()` getter throws `"The manager is still being built"` if called before `delegation` exists (D-34). It is the one run-time check left in the manager; every other wiring mistake is now a build-order compile error (a module cannot reference a `const` before its line runs).

### What the guards cannot see

- **The one late-bound edge (D-34).** `sessions.ts` calling `callbacks()` to reach `delegation.ts` is a closure, not an import, so `dependency-cruiser` cannot see it and cannot tell whether `ToolCallbacks` still matches `DelegationApi` — only `npm run typecheck`'s structural check does that. Every other manager-to-manager call is now a real import `check:boundaries` can see.
- **A call to `callbacks()` before `delegation` is built.** It throws `"The manager is still being built"` instead of reaching a real object. The build order in `session-manager.ts` guarantees this never happens in a real run — the manager is always fully built before any chat can send a message — but nothing stops a bug from calling `callbacks()` from inside a not-yet-returned factory function by mistake.
- **Mutable state in the root.** `index.ts` has a module-level `host` object and a `preview` window variable. They are the two pieces of root state that `openPreview` and `registerIpc` share.

### The check scripts

The `check:*` scripts are the proof that a seam holds. The ones that build a service with fakes:

| Script | What it injects |
|--------|-----------------|
| `npm run check:providers` | A fake `AgentService` table into `createProviderRegistry`, and a fake `createAgents` into `createSessionManager` |
| `npm run check:jira`, `check:clickup`, `check:github` | A fake `fetch`, a fake `secrets` box, and a fake `openExternal` |
| `npm run check:agents`, `check:worktree`, `check:builder`, `check:repos` | A temp-folder `createSettingsStore` and `createWorktreeStore`, a fake `emit`, and a fake `createAgents` |

## How to

### Add a service that needs Electron

1. Write `createXService(options: XOptions)` in its own folder. Put every Electron thing in `XOptions` as a small function or type, such as `openExternal(url: string): Promise<void>` or `secrets: SecretBox`.
2. Build it in `index.ts` with the real values. Add a comment that says what may reach `openExternal`.
3. Pass it to `registerIpc`.
4. Write `scripts/x-check.ts` that builds it with fakes, and add the script to `package.json`.
5. Run `npm run check:boundaries`. `features-are-leaves` and `electron-only-in-shell` will fail if the service imported chat, IPC or `electron`.

### Add a provider

1. Create `src/main/chat/agent/<name>/` with a `createXAgentService(hooks: AgentHooks): AgentService`.
2. Add one entry to `FACTORIES` in `agent/registry.ts` and one id in `src/shared/providers.ts`.
3. Add the SDK to a rule next to `cursor-sdk-only-in-cursor-provider`.
4. Add an entry to `INSTRUCTION_TREES` in `shared/instruction-draft.ts`, because the instruction tools are the provider ids.
5. Settings hold a key flag and a model for each id (`keys` and `models` in `shared/ipc.ts`), so add the new one there. The manager does not change: it already takes `createAgents`. `agent/cursor/` and `agent/claude/` are the two worked examples.

### Give a chat a new tool

1. Add the function type and an optional member to `Delegates` in `tools/types.ts`.
2. Build the tool in `tools/custom-tools.ts`, only when the member is present.
3. Fill the member in `manager/sessions.ts`, for the kinds of chat that should get it. Capture the chat name in the closure.
4. Add the manager function it calls to a manager module and to that module's `XApi` type. If a chat's tool must reach `delegation.ts`, add the call to `ToolCallbacks` in `sessions.ts` as well. See [custom-tools.md](custom-tools.md) for the tool side.

### Add a manager module

1. Write `export type XApi = { ... }` in the new module's own file, next to the functions it describes.
2. Write `createX(state: ManagerState, deps: { a: AApi; b: BApi }): XApi`, naming only the other modules it calls, and import each one's type from its own file (`import type { AApi } from "./a.js";`).
3. Build it in `session-manager.ts` after every module in `deps`, and before every module that will need it. If the new module needs something built after it in today's order, that is a sign the order (or the new module's placement) needs to change — see the dependency graph in Level 4 above.
4. Do not call `deps.x.y()` in the factory body before `deps.x` is guaranteed to exist — which, following the build order above, is always true for everything except the one late-bound edge (`sessions.ts` → `delegation.ts`'s `ToolCallbacks`). A new late-bound edge should not be needed; if one seems necessary, it is worth asking whether the build order can be changed instead.

### Test something with a fake

Build the real thing with a fake for each seam. `scripts/providers-check.ts` does this:

```ts
const manager = createSessionManager({
  store,
  worktrees: createWorktreeStore({ userDataDir: data }),
  files: { seenDirty: () => 0, clearDirty: () => undefined },
  emit: (event) => events.push(event),
  listModels: async () => [],
  createAgents(_ask, _delegates, provider) {
    return fakeAgents(provider, log);
  },
});
```

Add the check to `package.json`, and run it with the other `check:*` scripts.

## The renderer

The renderer has no injection. State is one reducer in `state.ts`, and the window reaches main only through `window.flow`, which the preload exposes. `AppScreen.tsx` is the renderer's composition root: it mounts the panes. See [dependency-graph.md](dependency-graph.md).

## Related

- [dependency-graph.md](dependency-graph.md): who imports whom, and when the graph has become a tangle
- [ai-service.md](ai-service.md): how a send runs and how the agent is created
- [custom-tools.md](custom-tools.md): the tools a chat may get
- [decisions.md](decisions.md): D-2 for the SDK, D-33 for the chat folders and the import boundaries, D-34 for the manager's explicit module dependencies, and D-38 for Claude Code
