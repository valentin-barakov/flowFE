---
name: Split the chat folder, enforce boundaries, and prepare for a second provider (detailed)
overview: "Plan A of two. Splits src/main/chat into agent/, tools/, session/, manager/ and prompts/ with no behavior change, enforces the import boundaries with dependency-cruiser, then adds the provider plumbing (ProviderId, settings and IPC schema, a second key slot, a provider pin on each chat, a registry that knows only Cursor) so plan B can add Claude Code with one folder and one registry line. After this plan merges, Mango behaves exactly as before for every user. Source: the combined plan split_chat_folder_add_claude_detailed.plan.md (Steps 1 to 13 and the Cursor-only part of 19), re-checked against the code as it is today."
todos:
  - id: s1
    content: "Step 1: Create the feature branch and record the typecheck baseline"
    status: pending
  - id: s2
    content: "Step 2: The agent contract (agent/types.ts, agent/errors.ts)"
    status: pending
  - id: s3
    content: "Step 3: Move the Cursor adapter into agent/cursor/"
    status: pending
  - id: s4
    content: "Step 4: Split the custom tools into tools/"
    status: pending
  - id: s5
    content: "Step 5: Split the chat session into session/"
    status: pending
  - id: s6
    content: "Step 6: Split the session manager into manager/"
    status: pending
  - id: s7
    content: "Step 7: Move the prompts into prompts/ and share the prompt lines"
    status: pending
  - id: s8
    content: "Step 8: Gate 1 - typecheck, every check, packaged build"
    status: pending
  - id: s9
    content: "Step 9: Enforce the import boundaries (dependency-cruiser)"
    status: pending
  - id: s10
    content: "Step 10: ProviderId, settings schema, IPC schema"
    status: pending
  - id: s11
    content: "Step 11: Settings store - provider, second key, provider in the chat file"
    status: pending
  - id: s12
    content: "Step 12: A session and a manager that know their provider"
    status: pending
  - id: s13
    content: "Step 13: Prompt text per provider"
    status: pending
  - id: a14
    content: "Step A14: Registry with Cursor only"
    status: pending
  - id: a15
    content: "Step A15: Capability flags and tool-name hooks"
    status: pending
  - id: a16
    content: "Step A16: Provider-neutral rules and skills service"
    status: pending
  - id: a17
    content: "Step A17: check:providers with a fake provider"
    status: pending
  - id: a18
    content: "Step A18: Gate 2 - verification and the manual smoke list"
    status: pending
  - id: a19
    content: "Step A19: Update documentation (D-33)"
    status: pending
isProject: false
---

# Split the chat folder, enforce boundaries, and prepare for a second provider (detailed)

## How it works

This plan is plan A of two. It makes no visible change. A Mango user sees the same app, the same Setup, the same chats. The change is under the hood, and it has two parts.

**Part 1: the chat code moves into five folders.** Today `src/main/chat` is nine files, and four of them are huge (`session-manager.ts` 1 741 lines on `origin/main`, `chat-session.ts` 735, `custom-tools.ts` 467, `agent-service.ts` 410). After Steps 2 to 7 it is five folders. Each folder has one job, and a tool, `dependency-cruiser`, fails the build when a file imports something it must not (Step 9).

```text
src/main/chat/
  agent/       types.ts, errors.ts, registry.ts (Step A14), tool-summary.ts, debug.ts
    cursor/    the only folder that imports @cursor/sdk
  tools/       custom-tools.ts and one file per custom tool
  session/     one repo's chat: state machine, run, question, chat file
  manager/     the map of sessions, worktrees, groups, delegation (built from one ManagerContext)
  prompts/     the text put in front of each send
```

**Part 2: the plumbing for a second provider, with Cursor as the only one.** A provider is "who answers the chat": Cursor today, Claude Code in plan B. Steps 10 to A17 add the places where a provider id lives, so plan B only adds a folder and one registry line.

| Place                      | What is added                                                                                              | What a Cursor user sees                             |
| -------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `src/shared/providers.ts`  | `ProviderId` (`cursor`, `claude`), `PROVIDERS`, `PROVIDER_CAPABILITIES`                                    | nothing                                             |
| `settings.json`            | `provider` and `claudeModel`                                                                               | nothing (a missing field reads as Cursor)           |
| `userData/anthropic.bin`   | a second encrypted key slot                                                                                | nothing (no screen writes it)                       |
| `userData/chats/<id>.json` | `provider`, set by the first message                                                                       | nothing (a Cursor chat gets `"provider": "cursor"`) |
| `session/` and `manager/`  | a chat is built for the provider it is pinned to                                                           | nothing                                             |
| `agent/registry.ts`        | one `AgentService` factory per provider. `claude` answers "Claude Code is not available in this build yet" | nothing                                             |
| `prompts/prompt.ts`        | a table of prompt lines per provider (only the Cursor lines)                                               | nothing                                             |
| `rules-skills-service.ts`  | takes an optional tool tree (only `cursor`)                                                                | nothing                                             |

### Flow 1: what one send does after this plan

```mermaid
sequenceDiagram
    participant W as Window
    participant I as ipc.ts
    participant M as manager/
    participant S as session/chat-session.ts
    participant X as index.ts (createAgents)
    participant R as agent/registry.ts
    participant A as agent/cursor/*
    participant F as chat file

    W->>I: flow:chat.send { repo, text }
    I->>M: send(repo, text)
    M->>M: provider = chat file's pin, else the Setup provider
    M->>X: createAgents(ask, delegates, provider)
    X->>R: create(provider, { ask, ...delegates })
    R-->>X: AgentService (Cursor adapter)
    X-->>M: AgentService
    M->>S: session for that provider
    S->>A: ensure(...) then beginSend(...)
    A-->>S: AgentStreamEvent (delta, tool, usage, done)
    S->>F: first message of a chat: write provider
    S-->>W: chat events
```

### Flow 2: the pin

A chat has no provider until its first message. The first message writes the provider that Setup had at that moment into the chat file. From then on the chat is built for that provider, whatever Setup says later. **Reset chat** clears the pin. An old chat file that has history and no `provider` reads as Cursor. A saved value that is not a known provider id is treated as no pin, and the file is not moved aside.

```mermaid
flowchart TD
    A["send(repo, text)"] --> B{"chat file has a provider?"}
    B -- yes --> C["use that provider"]
    B -- no --> D{"chat has history?"}
    D -- yes --> E["old chat: use cursor"]
    D -- no --> F["use the Setup provider"]
    C --> G["build the session for it"]
    E --> G
    F --> G
    G --> H["first message: write provider into the chat file"]
```

### Flow 3: how the boundaries are kept

```mermaid
flowchart LR
    Ipc["ipc.ts, index.ts"] --> Manager["manager/"]
    Manager --> Session["session/"]
    Manager --> Tools["tools/"]
    Manager --> Prompts["prompts/"]
    Session --> Prompts
    Session --> Seam["agent/types.ts"]
    Tools --> Seam
    Prompts --> Seam
    Seam --> ToolTypes["tools/types.ts"]
    Index["index.ts"] --> Registry["agent/registry.ts"]
    Registry --> Cursor["agent/cursor/*"]
    Cursor --> Seam
    Cursor --> Tools
    Cursor --> SDK["@cursor/sdk"]
```

A file may only import in the direction of an arrow. `npm run check:boundaries` fails the build when it does not (D-33). Two edges are easy to miss:

- `agent/cursor/` imports `tools/`. The adapter builds the custom tool map (`customTools`), because the side agent it runs is adapter code. Plan B's `agent/claude/` does the same. `tools/` never imports an adapter.
- `agent/types.ts` imports `tools/types.ts` for the hooks a tool needs (`AgentHooks = { ask } & Delegates`). `tools/types.ts` imports only `src/shared/` and `agent/errors.ts`.

The manager never imports the registry. `index.ts` passes it in as `createAgents`, so only `index.ts` knows which providers exist.

### Flow 4: how a developer moves a function

Each of Steps 2 to 7 moves one group of code and fixes the imports. Then `npm run typecheck` and every `check:*` script run. They must give the same result as on `main` before the next step starts. A step is a commit. Nothing in Steps 2 to 7 changes what the code does.

## Overview

**Goal.** Make the chat code easy to extend with a second provider, without changing what Mango does today, and make the rules for that code checkable by a tool.

**This is plan A of two.** Plan B (`claude_code_provider_detailed.plan.md`) adds Claude Code. The two plans are two pull requests, plan A first (Open Question 18 of the combined plan is decided). Reasons: a pure move is easy to review and easy to roll back, and a bug in the move would otherwise hide inside a 25-step change. Plan B starts from `origin/main` after plan A is merged.

**In scope**

1. Split `src/main/chat` into `agent/`, `tools/`, `session/`, `manager/`, `prompts/` (Steps 2 to 7). No behavior change.
2. Gate 1 (Step 8): typecheck, every `check:*` script and the packaged build give the same result as `main`.
3. Enforce the import boundaries with `dependency-cruiser` and `npm run check:boundaries` (Step 9). Every rule is written except the one that needs the Claude SDK, which plan B adds as one entry.
4. Provider plumbing that changes nothing for Cursor users (Steps 10 to A16): `ProviderId`, the settings and IPC schema, a second key slot, `provider` in each chat file, a session and a manager that know their provider, per-provider prompt lines, a registry with Cursor only, capability flags, tool-name hooks, and a rules and skills service that takes a tool tree.
5. `npm run check:providers` with a fake provider (Step A17).
6. Gate 2 (Step A18) and the documentation (Step A19, D-33).

**Out of scope (plan B does these)**

- The Claude SDK, any Anthropic call, any `agent/claude/` file.
- A Setup screen for Claude, a provider badge in the chat header, a Cursor or Claude switch in the Rules and skills screen.
- Reading or writing `.claude/` or `CLAUDE.md`.
- Packaging the Claude binary.
- Fixing the two typecheck errors that are already on `main` (see Open Questions).

**Assumptions**

- The work starts from an up-to-date `origin/main` on a feature branch (Step 1). The line numbers in this plan were read on 2026-12-21 in a working tree that has an unfinished follow-up of the worktree work on top of `origin/main` (see Open Question 1). A line number is a pointer, not a promise: every step says what to search for.
- `npm run typecheck` has two errors on `main` today, both in `scripts/`. "Green" means "only these two".
- Five `check:*` scripts cannot run inside the Cursor sandbox (they fail with EPERM on `main` too). Run all checks in a normal terminal.
- The repo has no CI and no unit-test runner. The guards are the `check:*` scripts, `check:boundaries`, `check:providers`, and a manual list.

**Names plan B depends on** are in "Handoff to plan B" at the end of this file. If a name changes while you implement this plan, change that section too.

**Size.** The nine old files in `src/main/chat` (about 4 100 lines) become about 50 new files, and `src/main/chat` has no loose file left. About 900 lines are new code (the plumbing, `check:providers`, the boundary rules).

## Pros / Cons

**Pros**

- ✅ A reviewer can read a pure move. Steps 2 to 7 change no behavior, and each one is checked by the existing scripts.
- ✅ The import rules stop being prose. A new file that breaks a rule fails `check:boundaries` the first time.
- ✅ Plan B becomes small: one adapter folder, one registry line, one SDK rule, one Setup screen.
- ✅ A user who never touches Claude gets the same app, with the same chats and the same files on disk. The only new bytes on disk are `"provider": "cursor"` in a chat file after its next message, and `"provider": "cursor"` and `"claudeModel"` in `settings.json` after its next save. An older build drops both (its zod objects strip unknown keys), so going back is safe.
- ✅ Splitting the 1 741-line manager into modules that share one context makes each area (worktrees, groups, delegation) readable alone.

**Cons**

- ❌ A big diff. About 4 100 lines move, and `git blame` follows only with `git log --follow` or `-C`. The commits per step keep it readable.
- ❌ A merge conflict risk with any other branch that edits `src/main/chat/*`. Merge or rebase those branches first (Open Question 1).
- ❌ One more dev dependency (`dependency-cruiser`) and one more command to run by hand, because there is no CI.
- ❌ The plumbing (the provider field, the second key slot, the registry stub) ships before anything uses it. It is small and covered by `check:providers`, but it is code with no user today.
- ❌ The module wiring (`ManagerContext` and `ctx.fn`) is a pattern the repo did not have. It is one file of types, and the alternative (module cycles) fails `no-circular`. `dependency-cruiser` cannot see a call through `ctx.fn`, so each factory types its context with only the functions it calls (`Ctx<"send" | "existing">`), and the compiler keeps the "who calls whom" table true (Step 6).

**Alternatives considered**

| Option                                                       | Why not                                                                                                 |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| One pull request for the split and Claude                    | A regression in the move hides in a huge diff, and a rollback would remove Claude too                   |
| Barrel `index.ts` files per folder                           | They hide who imports what and cause cycles                                                             |
| Split by feature (`worktree/`, `group/`) instead of by layer | A feature touches session, tools and prompts, so the layer rules could not be written                   |
| ESLint import plugin                                         | It does not read folder-level rules and needs a lint setup the repo does not have                       |
| Skip the plumbing, add it in plan B                          | Plan B would then change the settings schema, the chat file, the manager and the move all in one change |

## Pseudocode

The real code is in the steps. This is the logic in one place, so you can check a step against it.

**Which provider answers a chat** (`manager/sessions.ts`)

```text
sessionFor(name):
  repo = resolve(name)
  provider = chat file's pin for this chat, else Setup's provider
  if a session exists for the repo and (it is built for provider, or it is busy): return it
  if a session exists: dispose it and forget it
  build the delegates, then
  agents = createAgents(ask, delegates, provider)       // registry.create(provider, hooks)
  session = createChatSession({ provider, agents, ... })
  return session
```

**The pin** (`session/chat-session.ts`, `send`)

```text
send(text):
  prior = read the chat file
  if prior.provider is set and prior.provider != this session's provider: refuse with "conflict"
  ... run as before ...
  write the chat file with provider = this session's provider    // a null pin is left out of the file
```

**Reset** (`manager/chat-ops.ts`)

```text
reset(name):
  refuse while busy
  write an empty chat file (no agentId, no provider)
  if an idle session exists for another provider than Setup's: dispose it
```

**Reading a chat file** (`session/chat-file.ts`, `settings-store.ts`)

```text
provider = field "provider" if it is a known id
         else "cursor" if the file has history or an agentId   // an old file
         else null                                            // a new chat
unknown id: treated as the missing case, the file is not moved aside
```

**The registry** (`agent/registry.ts`)

```text
create(provider, hooks)  = FACTORIES[provider](hooks)
listModels(provider, key) = LISTERS[provider](key)
FACTORIES.cursor = createCursorAgentService
FACTORIES.claude = an AgentService whose every call throws AgentCallError("agent_error", "Claude Code is not available in this build yet")
```

**The manager wiring** (`manager/context.ts`)

```text
ctx = { store, options, sessions, builders, removing, calledBy, reserved, flags, fn: {} }
each module: createX(ctx: Ctx<names it calls>) returns functions, and reads other modules only through ctx.fn
  (ctx.fn in a module has only the names in its key list, so the compiler checks who calls whom)
session-manager.ts: copy every module's functions into ctx.fn, throw if a name is exported twice,
  then return the public SessionManager
```

**A boundary rule** (`.dependency-cruiser.cjs`)

```text
rule: from files matching A, to files matching B, severity error
npm run check:boundaries = depcruise src --config .dependency-cruiser.cjs
a failure prints: the rule name, the importing file, the imported file
```

## Current State Analysis

Read on 2026-12-21 in `/Users/valentinbarakov/Projects/flowFE`. `origin/main` is `05053fc` (the merge of PR #6, worktree opt-in runs, D-32). The working tree has an unfinished follow-up on top of it (docs, scripts, `AppScreen.tsx`, `use-chat.ts`, and a 4-line change in `session-manager.ts`). Line counts below are from that tree. See Open Question 1.

**The chat folder**

- ✅ `src/main/chat/` has nine files: `agent-errors.ts` (20 lines), `agent-prompt.ts` (94), `agent-service.ts` (410), `chat-session.ts` (735), `custom-tools.ts` (467), `prompt.ts` (84), `session-manager.ts` (1 741, in the tree and on `origin/main`), `stream.ts` (274), `tool-summary.ts` (242).
- ✅ `agent-service.ts` is the only file that creates and resumes a Cursor agent, and `stream.ts` translates its messages. They already hide the SDK from the rest of the code, which is why the contract (`AgentService`, `AgentStreamEvent`, `SideUpdate`) can move to `agent/types.ts` without a behavior change.
- ✅ `index.ts` (169 lines) builds the services and passes `createAgents(ask, delegates)` and `listModels(key)` to the manager.
- ❌ There is no folder structure, no `agent/types.ts`, no registry, and no tool in `custom-tools.ts` is in its own file.
- ❌ `session-manager.ts` holds the map of sessions, builders, agent chats, worktrees, groups, delegation and shutdown in one closure of about 1 700 lines.

**Providers**

- ❌ No `ProviderId`, no `src/shared/providers.ts`. The word "provider" is not in the settings, the IPC schema or the chat file.
- ✅ `src/main/store/settings-store.ts` (336 lines) has one key in `secrets.bin` (`setKey`, `clearKey`, `readKey`), one `model`, and chat files in `userData/chats/<id>.json`. A chat file with a wrong shape is moved aside. This matters for the pin: an unknown value must not trigger that.
- ✅ `src/shared/ipc.ts` (950 lines) has `SettingsSchema`, `RepoListItemSchema`, `flow:key.set`, `flow:key.clear`, `flow:models.list`, `flow:settings.save`, each with no provider field.
- ✅ `src/main/chat/prompt.ts` (84 lines) has three exported Cursor-worded constants (`IMPLEMENT_PLAN`, `PR_REVIEW`, `SIDE_AGENT`) that nothing outside the file imports.
- ✅ `src/main/instructions/rules-skills-service.ts` (558 lines) hard-codes `.cursor`, `rules`, `skills` and `AGENTS.md`. `src/shared/instruction-draft.ts` (76 lines) has `draftFile` with no tool argument.
- ❌ No capability flags and no tool-name normalization. `tool-summary.ts` and `stream.ts` compare tool names as they come from the Cursor SDK.

**Checks and tooling**

- ✅ `package.json` has `check:questions` to `check:builder` (eighteen scripts), `typecheck`, `build`, `dist`. Scripts import with the `.ts` suffix and run with `--experimental-strip-types`.
- ✅ `tsconfig.json` has `noUnusedLocals`, `noUnusedParameters`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `exactOptionalPropertyTypes`. A moved file with an unused import fails typecheck.
- ✅ `npm run typecheck` has two errors on `main`, both in `scripts/` (`custom-agents-check.ts` line 770, `sidebar-check.ts` line 455).
- ❌ No `.dependency-cruiser.cjs`, no `check:boundaries`, no `check:providers`, no CI, no unit-test runner.
- ✅ `AGENTS.md` has the branch and push rules and nothing about imports.

**Docs**

- ✅ `docs/architecture.md`, `ai-service.md`, `custom-tools.md`, `worktrees.md`, `dependency-graph.md`, `project-graph.md`, `session-and-questions.md`, `ipc-contract.md`, `decisions.md` name the old file paths.
- ✅ `docs/decisions.md` on `origin/main` ends with D-31. The code and `docs/session-and-questions.md` already mention D-32 (worktree opt-in runs). The D-32 entry is in the uncommitted follow-up (`docs/decisions.md`, "The current checkout is the default; a worktree is a per-run choice"), so it lands with that work (Open Question 1). This plan writes D-33.

## Implementation Steps

**How to read the steps**

- Steps 1 to 9 are the split. Steps 10 to A17 are the provider plumbing. Steps 8 and A18 are the gates. Step A19 is the documentation. The "A" in A14 to A19 only keeps them apart from plan B's Steps 14 to 25.
- Do the steps in order. Each ends with `npm run typecheck`. "Green" means "no error other than the two on `main`" (Step 1). A step is one commit, except Steps 10 to 12, which share one commit because the typecheck is red between them. If a step breaks a `check:*` script that passed before, fix the step. Do not edit the script to make it pass, unless the step says the script changes.
- A "line N" in a step is a line of the file as it is on `origin/main` before the step. Lines move as you edit, so each step also says what to search for.
- Where a step shows "unchanged" code, the code is copied from the old file. Copy from the old file in your checkout, not from this plan, if they differ. Then run the check.
- A step that moves a file uses `git mv` first and edits second, so `git log --follow` keeps the history.
- Run the checks in a normal terminal. Five `check:*` scripts fail with EPERM inside the Cursor sandbox, on `main` too.
- Never add the line `AGENTS.md` forbids to a commit message, a pull request, code, a comment or a document.
- Imports: `src/` files import with the `.js` suffix, `scripts/` files with `.ts`.

### Step 1: Create the feature branch

**Files:** none (git only)

**Change:** `AGENTS.md` requires a feature branch from up-to-date `origin/main` with the upstream unset, so a bare push can never reach `main`. This plan is the first of two pull requests. Plan B (`claude_code_provider_detailed.plan.md`) starts from `origin/main` after this one is merged.

Before you branch, run `git status --short`. A checkout of `origin/main` carries uncommitted changes onto the new branch. Commit them on their own branch or stash them first (Open Question 1).

**Code**

```bash
git fetch origin
git checkout -b feature/chat-split-and-provider-prep origin/main
git branch --unset-upstream
git status -sb
```

The first line of `git status -sb` must be `## feature/chat-split-and-provider-prep` with no `...origin/main`. Then write down the baseline before you change anything:

```bash
npm run typecheck 2>&1 | tail -5
```

On `main` today this prints two errors, both in `scripts/` and both older than this plan: `scripts/custom-agents-check.ts(770,23)` (`string | null` is not assignable to `string`) and `scripts/sidebar-check.ts(455,5)` (`busyRepo` is missing in a `GroupPrompt`). Do not fix them in this plan. "Typecheck passes" in the steps below means: no error other than these two. If you want a clean gate, fix them in a separate commit on a separate branch first (see Open Questions).

To publish later:

```bash
git rev-parse --abbrev-ref --symbolic-full-name @{u}   # no upstream is expected, or origin/main
git push -u origin HEAD
git status -sb                                         # must show ...origin/feature/chat-split-and-provider-prep
```

Never run a bare `git push`, `git push origin main`, `git push origin HEAD:main`, or Cursor Sync on this branch. Before opening a pull request, `git log origin/main..HEAD --oneline` must list the commits. If it is empty, stop: the work is already on `main`.

**Depends on:** none

### Step 2: The agent contract (`agent/types.ts`, `agent/errors.ts`)

**Files:** `src/main/chat/agent/types.ts` (new), `src/main/chat/agent/errors.ts` (moved), `src/main/chat/agent-service.ts`, `src/main/chat/stream.ts`, `src/main/chat/custom-tools.ts`, `src/main/chat/chat-session.ts`, `src/main/chat/session-manager.ts`

**Change:** Put the types every part shares in one file that imports no SDK. `AgentService`, `EnsureInput`, `SendInput`, `SideUpdate` and `AgentStreamEvent` move here. `agent-errors.ts` moves to `agent/errors.ts`. The old files import from the new ones. A temporary re-export in `agent-service.ts` keeps the other importers compiling until Step 3 deletes that file.

**Code**

```bash
mkdir -p src/main/chat/agent
git mv src/main/chat/agent-errors.ts src/main/chat/agent/errors.ts
```

`src/main/chat/agent/errors.ts` (edit the header comment only, the classes stay as they are)

```ts
// Thrown by an agent service. The tools and the session catch these. This file imports no SDK.
```

`src/main/chat/agent/types.ts` (new, full file)

```ts
// The contract between a chat session and an agent provider. No SDK import, no I/O.
// Every provider implements AgentService. The session and the manager only use these types.
import type { AgentMode, SideRole, Subagent } from "../../../shared/ipc.js";

export type EnsureInput = {
  apiKey: string;
  modelId: string;
  cwd: string;
  /** Extra workspace folders for a group chat. `cwd` is their parent. Absent for every other chat. */
  dirs?: readonly string[];
  agentId: string | null;
  /** Skip the in-memory agent and the resume so the next create reads the project files again. */
  fresh: boolean;
  mode: AgentMode;
};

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
```

`src/main/chat/agent-service.ts` (temporary edits; the file is deleted in Step 3)

Replace lines 24 to 52 (`RESUME_TIMEOUT_MS` at line 22 stays; `EnsureInput`, `SendInput`, `AgentService` leave) and lines 303 to 307 (`SideUpdate`), and add near the imports:

```ts
import type {
  AgentService,
  AgentStreamEvent,
  EnsureInput,
  SendInput,
  SideUpdate,
} from "./agent/types.js";

export type { AgentService, SideUpdate };
```

Change line 14 (the `./agent-errors.js` import) to `import { AgentCallError, Cancelled } from "./agent/errors.js";` and delete line 19 (`export { AgentCallError, Cancelled };`), then re-add it after the new imports. Change line 16 so it no longer imports `AgentStreamEvent` from `./stream.js`.

`src/main/chat/stream.ts` (edit)

```ts
// Replace the local `export type AgentStreamEvent = ...` (lines 20 to 36) with:
import type { AgentStreamEvent } from "./agent/types.js";
export type { AgentStreamEvent };
// Replace the line 12 import with:
import { AgentCallError, Cancelled } from "./agent/errors.js";
```

`src/main/chat/custom-tools.ts`, `chat-session.ts`, `session-manager.ts` (edit the imports)

```ts
// custom-tools.ts line 7
import { AgentCallError, Cancelled } from "./agent/errors.js";

// chat-session.ts line 24
import {
  AgentCallError,
  Cancelled,
  debugContext,
  type AgentService,
  type AgentStreamEvent,
  type SideUpdate,
} from "./agent-service.js";
// becomes
import { AgentCallError, Cancelled } from "./agent/errors.js";
import type {
  AgentService,
  AgentStreamEvent,
  SideUpdate,
} from "./agent/types.js";
import { debugContext } from "./stream.js";

// session-manager.ts line 8
import { AgentCallError, type AgentService } from "./agent-service.js";
// becomes
import { AgentCallError } from "./agent/errors.js";
import type { AgentService } from "./agent/types.js";
```

Run `npm run typecheck`. Run `npm run check:repos`, `npm run check:context`, `npm run check:tools`.

**Depends on:** Step 1

### Step 3: Move the Cursor adapter into `agent/cursor/`

**Files:** `src/main/chat/agent/tool-summary.ts` (moved), `src/main/chat/agent/cursor/cursor-stream.ts` (moved from `stream.ts`), `cursor-models.ts`, `cursor-options.ts`, `cursor-resume.ts`, `cursor-side-agent.ts`, `cursor-agent-service.ts` (new), `src/main/chat/agent-service.ts` (deleted)

**Change:** `agent-service.ts` mixes five jobs. Each gets a file. The service keeps the same closure state (`holder`, `activeRun`, `cancelRequested`, `epoch`, `sideContext`) and the same ordering of awaits, so behavior is identical. The side agent state (`sideAgent`, `sideRun`) moves into the side agent file and reads `cancelRequested` and `sideContext` through a small host object.

**Code**

```bash
mkdir -p src/main/chat/agent/cursor
git mv src/main/chat/tool-summary.ts src/main/chat/agent/tool-summary.ts
git mv src/main/chat/stream.ts src/main/chat/agent/cursor/cursor-stream.ts
```

`src/main/chat/agent/tool-summary.ts` (edit the header comment only: `agent-service.ts calls it.` becomes `The provider streams call it.`). It has no imports to fix. It goes in `agent/` and not in `agent/cursor/` even though its tool names (`task`, `shell`, `CreatePlan` arguments) came from the Cursor SDK: those names are the window's vocabulary now. Plan B's Claude stream renames its own tools into that vocabulary (`claude-tool-names.ts`) and then calls the same helpers. It imports no SDK, so the boundary rules allow both adapters to use it.

`src/main/chat/agent/cursor/cursor-stream.ts` (edit the imports at the top, and delete the local `AgentStreamEvent` type and its re-export added in Step 2)

```ts
// Turns one Cursor SDK run into Mango events. cursor-agent-service.ts owns create, send, and cancel.
import {
  AuthenticationError,
  CursorAgentError,
  type InteractionUpdate,
  type Run,
  type SDKMessage,
} from "@cursor/sdk";
import { PLAN_TEXT_MAX, type Subagent } from "../../../../shared/ipc.js";
import { isCreatePlan } from "../../../../shared/plan-markdown.js";
import { isTask } from "../../../../shared/task.js";
import { AgentCallError, Cancelled } from "../errors.js";
import type { AgentStreamEvent } from "../types.js";
import {
  delegateLabel,
  proposalLabel,
  taskFields,
  toolDetail,
} from "../tool-summary.js";
```

Everything else in the file (`ConsumeResult`, `debugContext`, `consume`, `traceStream`, `modelCallCount`, `contextUpdate`, `emitMessage`, `subagentFields`, `planSummary`, `planFields`, `readPlan`, `sideSummary`, `isQuestionTool`, `translate`, `scrub`) stays byte for byte. `scrub` stays private: nothing outside this file uses it.

`src/main/chat/agent/cursor/cursor-models.ts` (new, full file; moves lines 72 to 97 and 312 to 354 of `agent-service.ts`)

```ts
// The Cursor model catalog: ids, labels, and the variant parameters a chosen id means.
import { Cursor, type ModelListItem, type ModelSelection } from "@cursor/sdk";
import { translate } from "./cursor-stream.js";

/** One catalog cache per agent service. The key is part of the cache, so a new key reloads it. */
export function createModelCatalog() {
  let catalogKey = "";
  let catalogModels: ModelListItem[] = [];

  async function loadCatalog(
    apiKey: string,
  ): Promise<readonly ModelListItem[]> {
    if (catalogKey === apiKey && catalogModels.length > 0) return catalogModels;
    const models = await Cursor.models.list({ apiKey });
    catalogKey = apiKey;
    catalogModels = models;
    return models;
  }

  async function selectionFor(
    apiKey: string,
    modelId: string,
  ): Promise<ModelSelection> {
    try {
      return modelSelection(modelId, await loadCatalog(apiKey));
    } catch (error) {
      throw translate(error, apiKey);
    }
  }

  async function listModels(
    apiKey: string,
  ): Promise<{ id: string; label: string }[]> {
    try {
      return listedModels(await loadCatalog(apiKey));
    } catch (error) {
      throw translate(error, apiKey);
    }
  }

  return { selectionFor, listModels };
}

/** A catalog id stays `{ id }`. `<id>-<value>` is that model's variant, sent as the catalog id plus its parameters. */
export function modelSelection(
  modelId: string,
  models: readonly ModelListItem[],
): ModelSelection {
  if (models.some((model) => model.id === modelId)) return { id: modelId };
  for (const model of models) {
    const variant = model.variants?.find(
      (item) => variantChoiceId(model.id, item.params) === modelId,
    );
    if (variant) return { id: model.id, params: variant.params };
    if (model.aliases?.includes(modelId)) return { id: model.id };
  }
  return { id: modelId };
}

/** Catalog ids, plus one row per single-parameter variant (`<id>-<value>`), plus any other alias. */
export function listedModels(
  models: readonly ModelListItem[],
): { id: string; label: string }[] {
  const seen = new Set<string>();
  const listed: { id: string; label: string }[] = [];
  const add = (id: string, label: string) => {
    if (id === "" || seen.has(id)) return;
    seen.add(id);
    listed.push({ id, label: label.trim() === "" ? id : label.trim() });
  };
  for (const model of models) {
    const name =
      model.displayName.trim() === "" ? model.id : model.displayName.trim();
    add(model.id, name);
    for (const variant of model.variants ?? []) {
      if (variant.isDefault) continue;
      const choiceId = variantChoiceId(model.id, variant.params);
      if (choiceId === null) continue;
      const variantName = variant.displayName.trim();
      add(
        choiceId,
        variantName === "" || name.includes(variantName)
          ? name
          : `${name} (${variantName})`,
      );
    }
    for (const alias of model.aliases ?? []) add(alias, alias);
  }
  listed.sort((a, b) => a.label.localeCompare(b.label));
  return listed;
}

function variantChoiceId(
  modelId: string,
  params: readonly { value: string }[],
): string | null {
  if (params.length !== 1) return null;
  const value = params[0]?.value ?? "";
  if (!/^[A-Za-z0-9._-]+$/.test(value)) return null;
  const choice = `${modelId}-${value}`;
  return choice === modelId ? null : choice;
}
```

`src/main/chat/agent/cursor/cursor-options.ts` (new, full file; moves lines 356 to 382)

```ts
// The options a Cursor agent is created with. No SDK calls here, only the option object.
import type { AgentOptions, ModelSelection, ToolName } from "@cursor/sdk";
import type { SideRole } from "../../../../shared/ipc.js";
import type { AskUser } from "../../../../shared/questions.js";
import { customTools } from "../../tools/custom-tools.js";
import type { Delegates } from "../../tools/types.js";
import type { EnsureInput } from "../types.js";

/** A builder chat only reads. The list leaves "mcp" out, so its custom tools still work. */
export const BUILDER_DENIED: ToolName[] = [
  "shell",
  "edit",
  "delete",
  "applyAgentDiff",
  "generateImage",
  "task",
];

export async function agentOptions(
  input: EnsureInput,
  ask: AskUser,
  selectionFor: (apiKey: string, modelId: string) => Promise<ModelSelection>,
  runSide: (role: SideRole, prompt: string) => Promise<string>,
  delegates: Delegates,
): Promise<AgentOptions> {
  const settingSources: Array<"project" | "user"> = ["project", "user"];
  return {
    apiKey: input.apiKey,
    model: await selectionFor(input.apiKey, input.modelId),
    mode: input.mode,
    ...(delegates.propose === undefined
      ? {}
      : { disallowedTools: BUILDER_DENIED }),
    local: {
      cwd: input.cwd,
      ...dirsOption(input.dirs),
      settingSources,
      customTools: customTools(ask, runSide, delegates),
    },
  };
}

export function sameDirs(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((dir, index) => dir === b[index]);
}

export function dirsOption(dirs: readonly string[] | undefined): {
  dirs?: string[];
} {
  return dirs === undefined || dirs.length === 0 ? {} : { dirs: [...dirs] };
}
```

`src/main/chat/agent/cursor/cursor-resume.ts` (new, full file; moves lines 384 to 410)

```ts
// Agent.resume with a timer, so a stuck resume falls through to a fresh agent.
import { Agent, type AgentOptions } from "@cursor/sdk";

export async function resumeWithTimeout(
  agentId: string,
  options: AgentOptions,
  ms: number,
) {
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return await new Promise<Awaited<ReturnType<typeof Agent.resume>>>(
    (resolve, reject) => {
      timer = setTimeout(() => {
        settled = true;
        reject(new Error("resume timed out"));
      }, ms);
      Agent.resume(agentId, options).then(
        (agent) => {
          if (settled) {
            void agent[Symbol.asyncDispose]().catch(() => undefined);
            return;
          }
          settled = true;
          if (timer) clearTimeout(timer);
          resolve(agent);
        },
        (error: unknown) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          reject(error);
        },
      );
    },
  );
}
```

`src/main/chat/agent/cursor/cursor-side-agent.ts` (new, full file; moves lines 194 to 197, 214 to 290 and the `sideRun` and `sideAgent` handling of `dispose` at 205 to 208)

```ts
// The reviewer and the architect: a second Cursor agent that runs one prompt and returns its text.
import {
  Agent,
  type ModelSelection,
  type Run,
  type ToolName,
} from "@cursor/sdk";
import type { SideRole } from "../../../../shared/ipc.js";
import { SONNET_MODEL } from "../../tools/side-tool.js";
import { AgentCallError, Cancelled } from "../errors.js";
import type { SideUpdate } from "../types.js";
import { dirsOption } from "./cursor-options.js";
import { consume, translate } from "./cursor-stream.js";

const REVIEW_TOOLS: ToolName[] = ["read", "grep", "glob", "ls", "shell"];
const NO_TASK: ToolName[] = ["task"];

export type SideContext = {
  apiKey: string;
  cwd: string;
  dirs: readonly string[];
  onSide: ((event: SideUpdate) => void) | null;
};

export type SideHost = {
  isCancelRequested(): boolean;
  context(): SideContext | null;
  selectionFor(apiKey: string, modelId: string): Promise<ModelSelection>;
};

export function createSideAgent(host: SideHost) {
  let sideAgent: { [Symbol.asyncDispose](): Promise<void> } | null = null;
  let sideRun: Run | null = null;

  async function cancel(): Promise<void> {
    const run = sideRun;
    if (run && run.supports("cancel"))
      await run.cancel().catch(() => undefined);
  }

  /** Disposes an agent that was created but has not started a run yet. Called by the service's dispose. */
  async function disposeIdle(): Promise<void> {
    const extra = sideRun === null ? sideAgent : null;
    if (extra) sideAgent = null;
    if (extra) await extra[Symbol.asyncDispose]().catch(() => undefined);
  }

  async function run(role: SideRole, prompt: string): Promise<string> {
    if (sideAgent !== null)
      throw new AgentCallError(
        "agent_error",
        "A Sonnet agent is already running",
        false,
      );
    const ctx = host.context();
    if (ctx === null)
      throw new AgentCallError(
        "agent_error",
        "The chat agent is not open",
        true,
      );
    let agent: Awaited<ReturnType<typeof Agent.create>>;
    try {
      agent = await Agent.create({
        apiKey: ctx.apiKey,
        model: await host.selectionFor(ctx.apiKey, SONNET_MODEL),
        mode: "agent",
        local: {
          cwd: ctx.cwd,
          ...dirsOption(ctx.dirs),
          settingSources: ["project", "user"],
        },
        ...(role === "review"
          ? { tools: REVIEW_TOOLS }
          : { disallowedTools: NO_TASK }),
      });
    } catch (error) {
      throw translate(error, ctx.apiKey);
    }
    sideAgent = agent;
    let started = false;
    let ended = false;
    const sink = ctx.onSide;
    const finish = (
      reason: "end" | "stopped" | "error",
      message?: string,
    ): void => {
      if (ended) return;
      ended = true;
      sink?.({
        type: "ended",
        reason,
        ...(message !== undefined ? { message } : {}),
      });
    };
    try {
      if (host.isCancelRequested()) throw new Cancelled();
      const sent = await agent.send(prompt, { mode: "agent" });
      sideRun = sent;
      if (host.isCancelRequested() && sent.supports("cancel"))
        await sent.cancel().catch(() => undefined);
      started = true;
      sink?.({ type: "started", role });
      const outcome = await consume(
        sent,
        ctx.apiKey,
        ctx.cwd,
        (event) => {
          if (sink === null) return;
          if (event.type === "delta") {
            sink({ type: "delta", text: event.text });
            return;
          }
          if (event.type !== "tool") return;
          sink(event);
        },
        new Map(),
        new Set(),
      );
      if (outcome.status === "stopped" || host.isCancelRequested()) {
        finish("stopped");
        throw new Cancelled();
      }
      if (outcome.status === "error") {
        finish("error", outcome.message);
        throw new AgentCallError(
          "agent_error",
          outcome.message,
          outcome.retryable,
        );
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
        else if (error instanceof AgentCallError)
          finish("error", error.message);
        else finish("error", "The agent failed");
      }
      if (error instanceof Cancelled || error instanceof AgentCallError)
        throw error;
      throw translate(error, ctx.apiKey);
    } finally {
      sideRun = null;
      sideAgent = null;
      await agent[Symbol.asyncDispose]().catch(() => undefined);
    }
  }

  return { run, cancel, disposeIdle };
}
```

`consume` returns a `ConsumeResult`. Export that type from `cursor-stream.ts` is not needed because the call site only reads `outcome.status`, `outcome.text`, `outcome.message`, `outcome.retryable` from the inferred type.

`src/main/chat/agent/cursor/cursor-agent-service.ts` (new, full file; this is the old `createAgentService` with the pieces above lifted out)

```ts
// Creates, resumes, sends, and cancels the local Cursor agent. cursor-stream.ts turns the run into events.
import { Agent, type Run, type SendOptions } from "@cursor/sdk";
import { customTools } from "../../tools/custom-tools.js";
import { AgentCallError, Cancelled } from "../errors.js";
import { taskActivity } from "../tool-summary.js";
import type {
  AgentHooks,
  AgentService,
  EnsureInput,
  SendInput,
} from "../types.js";
import { createModelCatalog } from "./cursor-models.js";
import { agentOptions, sameDirs } from "./cursor-options.js";
import { resumeWithTimeout } from "./cursor-resume.js";
import { createSideAgent, type SideContext } from "./cursor-side-agent.js";
import { consume, contextUpdate, translate } from "./cursor-stream.js";

const RESUME_TIMEOUT_MS = 10_000;

export function createCursorAgentService(hooks: AgentHooks): AgentService {
  let holder: {
    agent: {
      agentId: string;
      send: (message: string, options?: SendOptions) => Promise<Run>;
      [Symbol.asyncDispose](): Promise<void>;
    };
    cwd: string;
    dirs: readonly string[];
  } | null = null;
  let activeRun: Run | null = null;
  let sideContext: SideContext | null = null;
  let cancelRequested = false;
  let epoch = 0;
  const { ask, ...delegates } = hooks;
  const catalog = createModelCatalog();
  const side = createSideAgent({
    isCancelRequested: () => cancelRequested,
    context: () => sideContext,
    selectionFor: catalog.selectionFor,
  });

  function prepare(): void {
    cancelRequested = false;
  }

  async function ensure(
    input: EnsureInput,
  ): Promise<{ agentId: string; restored: boolean }> {
    const seen = epoch;
    const dirs = input.dirs ?? [];
    sideContext = { apiKey: input.apiKey, cwd: input.cwd, dirs, onSide: null };
    if (
      !input.fresh &&
      holder &&
      holder.cwd === input.cwd &&
      sameDirs(holder.dirs, dirs)
    ) {
      return { agentId: holder.agent.agentId, restored: false };
    }
    if (holder) await disposeHolder();
    if (cancelRequested || seen !== epoch) throw new Cancelled();

    const options = await agentOptions(
      input,
      ask,
      catalog.selectionFor,
      side.run,
      delegates,
    );
    if (!input.fresh && input.agentId !== null) {
      try {
        const agent = await resumeWithTimeout(
          input.agentId,
          options,
          RESUME_TIMEOUT_MS,
        );
        if (cancelRequested || seen !== epoch) {
          await agent[Symbol.asyncDispose]().catch(() => undefined);
          throw new Cancelled();
        }
        holder = { agent, cwd: input.cwd, dirs };
        return { agentId: agent.agentId, restored: false };
      } catch (error) {
        if (error instanceof Cancelled) throw error;
        if (seen !== epoch) throw new Cancelled();
      }
    }

    if (cancelRequested || seen !== epoch) throw new Cancelled();
    let agent: Awaited<ReturnType<typeof Agent.create>>;
    try {
      agent = await Agent.create(options);
    } catch (error) {
      throw translate(error, input.apiKey);
    }
    if (cancelRequested || seen !== epoch) {
      await agent[Symbol.asyncDispose]().catch(() => undefined);
      throw new Cancelled();
    }
    holder = { agent, cwd: input.cwd, dirs };
    return {
      agentId: agent.agentId,
      restored: !input.fresh && input.agentId !== null,
    };
  }

  async function beginSend(input: SendInput): Promise<void> {
    const seen = epoch;
    const current = holder;
    if (current === null)
      throw new AgentCallError("agent_error", "The agent is not open", true);
    if (cancelRequested) throw new Cancelled();
    const activities = new Map<string, string>();
    const finished = new Set<string>();
    sideContext = {
      apiKey: input.apiKey,
      cwd: current.cwd,
      dirs: current.dirs,
      onSide: input.onSide,
    };
    let run: Run;
    try {
      run = await current.agent.send(input.prompt, {
        model: await catalog.selectionFor(input.apiKey, input.modelId),
        mode: input.mode,
        local: { customTools: customTools(ask, side.run, delegates) },
        // The run stream drops nested task updates. onDelta is how the card learns what the subagent is doing.
        onDelta: ({ update }) => {
          const usage = contextUpdate(update);
          if (usage) input.onEvent(usage);
          const next = taskActivity(update, current.cwd);
          if (next === null || finished.has(next.callId)) return;
          const previous = activities.get(next.callId);
          if (previous === next.line) return;
          if (previous !== undefined && !next.replace) return;
          activities.set(next.callId, next.line);
          input.onEvent({
            type: "tool",
            toolCallId: next.callId,
            name: "task",
            status: "running",
            summary: "",
            subagent: { activity: next.line },
          });
        },
      });
    } catch (error) {
      throw translate(error, input.apiKey);
    }
    if (cancelRequested || seen !== epoch || holder !== current) {
      if (run.supports("cancel")) await run.cancel().catch(() => undefined);
      throw new Cancelled();
    }
    activeRun = run;
    void consume(
      run,
      input.apiKey,
      current.cwd,
      input.onEvent,
      activities,
      finished,
    ).finally(() => {
      if (activeRun === run) activeRun = null;
    });
  }

  async function cancel(): Promise<void> {
    cancelRequested = true;
    const run = activeRun;
    if (run && run.supports("cancel"))
      await run.cancel().catch(() => undefined);
    await side.cancel();
  }

  async function dispose(): Promise<void> {
    epoch += 1;
    cancelRequested = true;
    const run = activeRun;
    activeRun = null;
    if (run && run.supports("cancel"))
      await run.cancel().catch(() => undefined);
    await side.cancel();
    await side.disposeIdle();
    await disposeHolder();
    sideContext = null;
    cancelRequested = false;
  }

  async function disposeHolder(): Promise<void> {
    const current = holder;
    holder = null;
    if (current)
      await current.agent[Symbol.asyncDispose]().catch(() => undefined);
  }

  return {
    prepare,
    listModels: catalog.listModels,
    ensure,
    beginSend,
    cancel,
    dispose,
  };
}
```

Delete the old file and fix the one importer that is still on the old path:

```bash
git rm src/main/chat/agent-service.ts
```

`src/main/chat/chat-session.ts` (edit the import added in Step 2): `import { debugContext } from "./stream.js";` becomes `import { debugContext } from "./agent/cursor/cursor-stream.js";`. This is a temporary Cursor import in `session/`. Step 5 removes it by moving the debug helper (see Step 5).

`src/main/index.ts` (edit lines 7, 128 to 132 and 147 to 148)

```ts
// line 7
import { createCursorAgentService } from "./chat/agent/cursor/cursor-agent-service.js";

// lines 128 to 132
const models = createCursorAgentService({
  ask() {
    return Promise.reject(new QuestionRejected("cancelled", QUESTION_CANCELLED));
  },
});

// lines 147 to 148
createAgents: (ask, delegates) => createCursorAgentService({ ask, ...delegates }),
```

Scripts: `npm run typecheck` includes `scripts/**/*.ts`, and some scripts import `agent-service.ts`, `stream.ts` or `tool-summary.ts`, which this step moves or deletes. Change those imports in this commit, so the step stays green. Each later step changes the script imports of the files it moves, and Step 7 does the last ones:

```ts
// scripts/tool-summary-check.ts line 6 and line 13
import { emitMessage } from "../src/main/chat/agent/cursor/cursor-stream.ts";
import type { AgentStreamEvent } from "../src/main/chat/agent/types.ts";
import {
  delegateLabel,
  proposalLabel,
  taskActivity,
  taskFields,
  toolDetail,
} from "../src/main/chat/agent/tool-summary.ts";

// scripts/context-check.ts line 18
import {
  contextUpdate,
  emitMessage,
  modelCallCount,
} from "../src/main/chat/agent/cursor/cursor-stream.ts";
import type { AgentStreamEvent } from "../src/main/chat/agent/types.ts";

// scripts/worktree-check.ts line 9
import {
  agentOptions,
  sameDirs,
} from "../src/main/chat/agent/cursor/cursor-options.ts";

// scripts/instruction-builder-check.ts lines 9 and 13
import { agentOptions } from "../src/main/chat/agent/cursor/cursor-options.ts";
import type { AgentService } from "../src/main/chat/agent/types.ts";
import { proposalLabel } from "../src/main/chat/agent/tool-summary.ts";

// scripts/repos-check.ts line 10 and scripts/custom-agents-check.ts line 8
import type { AgentService } from "../src/main/chat/agent/types.ts";
```

`agentOptions` now imports `customTools` from `../../tools/custom-tools.js`, which Step 4 creates. To keep this step green, do Step 4 first in the same working tree, or keep `customTools` imported from the old `../../custom-tools.js` until Step 4. Use the second: in `cursor-options.ts` and `cursor-agent-service.ts` write `from "../../custom-tools.js"` for `customTools` and `Delegates`, and `from "../../custom-tools.js"` for `SONNET_MODEL` in `cursor-side-agent.ts`. Step 4 changes those three lines. The `AgentHooks` type used above is added in Step 4, so in this step write `type AgentHooks = { ask: AskUser } & Delegates` locally at the top of `cursor-agent-service.ts` and delete it in Step 4.

Run `npm run typecheck`, `npm run check:repos`, `npm run check:context`, `npm run check:tools`, `npm run check:worktree`, `npm run check:builder`, `npm run check:agents`.

**Depends on:** Step 2

### Step 4: Split the custom tools into `tools/`

**Files:** `src/main/chat/tools/types.ts`, `errors.ts`, `delegate-tool.ts`, `question-tool.ts`, `side-tool.ts`, `agent-tool.ts`, `repo-tool.ts`, `group-tool.ts`, `worktree-tools.ts`, `propose-tool.ts`, `custom-tools.ts` (new), `src/main/chat/custom-tools.ts` (deleted), `src/main/chat/agent/types.ts`, `agent/cursor/*` (import lines)

**Change:** One file per tool, each with its description and schema next to its function. `customTools()` stays the only function the providers call. The side tool takes the side model as a parameter with the Cursor id as default, so Step 13 can pass the provider's own.

**Code**

`src/main/chat/tools/types.ts` (new, full file; moves lines 12 to 45)

```ts
// What a tool is, and what a chat may delegate to. No SDK import.
import type { SideRole } from "../../../shared/ipc.js";
import type { InstructionDraft } from "../../../shared/instruction-draft.js";

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json }
  | Json[];

export type ToolError = {
  content: [{ type: "text"; text: string }];
  isError: true;
};

export type CustomTool = {
  description: string;
  inputSchema: { [key: string]: Json };
  execute: (
    args: { [key: string]: Json },
    context: { toolCallId?: string },
  ) => Promise<ToolError | string>;
};

export type RunSideAgent = (role: SideRole, prompt: string) => Promise<string>;
export type RunRepo = (
  repo: string,
  prompt: string,
  branch?: string,
) => Promise<string>;
export type RunGroup = (
  repos: string[],
  branch: string | null,
  prompt: string,
) => Promise<string>;
export type RemoveWorktree = (worktree: string) => Promise<string>;
export type RemoveGroup = (group: string) => Promise<string>;
export type ClearRepoChat = (repo: string) => Promise<string>;
export type RunAgent = (agent: string, prompt: string) => Promise<string>;
export type Propose = (draft: InstructionDraft) => void;

/**
 * What a chat may delegate to. A missing member means the chat does not get that tool.
 * `propose` makes it a builder chat: it gets only the question tool and `propose_instruction`.
 */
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

`src/main/chat/tools/errors.ts` (new, full file; moves lines 261 to 267 and 459 to 467)

```ts
// The two ways a tool reports a problem to the model: as text, never as a thrown error.
import type { ZodError } from "zod";
import { Cancelled } from "../agent/errors.js";
import type { ToolError } from "./types.js";

export function toolError(text: string): ToolError {
  return { content: [{ type: "text", text }], isError: true };
}

export function toolFailure(
  error: unknown,
  stopped: string,
  failed: string,
): ToolError {
  if (error instanceof Cancelled) return toolError(stopped);
  const message =
    error instanceof Error && error.message.trim() !== ""
      ? error.message
      : failed;
  return toolError(message.slice(0, 400));
}

export function issueText(error: ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join(".") || "draft"}: ${issue.message}`)
    .join("; ")
    .slice(0, 400);
}
```

`src/main/chat/tools/delegate-tool.ts` (new, full file; moves lines 432 to 457)

```ts
// A tool that takes a few required strings, runs one async function, and reports failures as text.
import { toolError } from "./errors.js";
import type { CustomTool, Json, ToolError } from "./types.js";

export function delegateTool(options: {
  description: string;
  schema: { [key: string]: Json };
  keys: readonly string[];
  missing: string;
  run: (values: { [key: string]: string }) => Promise<string>;
  fail: (error: unknown) => ToolError;
}): CustomTool {
  return {
    description: options.description,
    inputSchema: options.schema,
    execute: async (args) => {
      const values: { [key: string]: string } = {};
      for (const key of options.keys) {
        const value = typeof args[key] === "string" ? args[key].trim() : "";
        if (value === "") return toolError(options.missing);
        values[key] = value;
      }
      try {
        return await options.run(values);
      } catch (error) {
        return options.fail(error);
      }
    },
  };
}
```

`src/main/chat/tools/question-tool.ts` (new; move lines 47 to 83 (`ASK_TOOL_DESCRIPTION`, `ASK_INPUT_SCHEMA`) and 288 to 309 (`questionTool`) unchanged, then add the imports and `export`)

```ts
// ask_user_question: shows a form in the window and waits for the answer.
import {
  parseToolQuestion,
  QuestionRejected,
  type AskUser,
} from "../../../shared/questions.js";
import { toolError } from "./errors.js";
import type { CustomTool, Json } from "./types.js";

const ASK_TOOL_DESCRIPTION =
  "Ask the user to choose and wait for their answer. Use this for any decision that needs the user. " +
  "Pass questions: each has id, prompt, options (id and label), and allow_multiple when several options may be chosen. " +
  "An optional title is shown above the form. " +
  'The result is JSON. A skip is {"skipped":true}. An answer is an object keyed by question id, each value {"selected":[option ids],"other"?:string}.';

const ASK_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    title: {
      type: "string",
      description: "Short heading above the questions.",
    },
    questions: {
      type: "array",
      description: "One or more questions shown together on one form.",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          prompt: { type: "string" },
          allow_multiple: {
            type: "boolean",
            description: "When true the user may pick more than one option.",
          },
          options: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              properties: { id: { type: "string" }, label: { type: "string" } },
              required: ["id", "label"],
            },
          },
        },
        required: ["id", "prompt", "options"],
      },
    },
  },
  required: ["questions"],
};

export function questionTool(ask: AskUser): CustomTool {
  return {
    description: ASK_TOOL_DESCRIPTION,
    inputSchema: ASK_INPUT_SCHEMA,
    execute: async (args, context) => {
      const parsed = parseToolQuestion(args);
      if (!parsed.ok) return toolError(parsed.message);
      const toolCallId = context.toolCallId;
      try {
        return await ask({
          questions: parsed.value.questions,
          ...(parsed.value.title ? { title: parsed.value.title } : {}),
          ...(toolCallId ? { toolCallId } : {}),
        });
      } catch (error) {
        if (error instanceof QuestionRejected) return toolError(error.message);
        const message =
          error instanceof Error && error.message.trim() !== ""
            ? error.message
            : "The question failed";
        return toolError(message.slice(0, 400));
      }
    },
  };
}
```

`ASK_INPUT_SCHEMA` has the type annotation `{ [key: string]: Json }`, so keep the `Json` import.

`src/main/chat/tools/side-tool.ts` (new, full file; moves lines 10, 85 to 92 and 269 to 286)

```ts
// run_review and run_architect: a second agent that runs one prompt and returns its report.
import { AgentCallError, Cancelled } from "../agent/errors.js";
import type { SideRole } from "../../../shared/ipc.js";
import { delegateTool } from "./delegate-tool.js";
import { toolError } from "./errors.js";
import type { CustomTool, Json, RunSideAgent } from "./types.js";

/** The model the reviewer and the architect run on, as the Cursor catalog names it. */
export const SONNET_MODEL = "claude-sonnet-5-5";

const SIDE_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    prompt: {
      type: "string",
      description:
        "The filled role prompt. The tool result is that agent's whole reply.",
    },
  },
  required: ["prompt"],
};

export function sideTool(
  role: SideRole,
  runSide: RunSideAgent,
  sideModel: string = SONNET_MODEL,
): CustomTool {
  const name = role === "review" ? "reviewer" : "architect";
  return delegateTool({
    description:
      `Run the ${name} as its own agent on ${sideModel} and wait. ` +
      "Pass prompt: the filled template for that role. The result is the agent's report. " +
      "Do not launch a Task for this role.",
    schema: SIDE_INPUT_SCHEMA,
    keys: ["prompt"],
    missing: "Pass prompt: the filled template as one string.",
    run: ({ prompt = "" }) => runSide(role, prompt),
    fail(error) {
      if (error instanceof Cancelled)
        return toolError(`The ${name} was stopped`);
      if (error instanceof AgentCallError) return toolError(error.message);
      return toolError(`The ${name} failed`);
    },
  });
}
```

`src/main/chat/tools/agent-tool.ts` (new; move lines 94 to 115 (`AGENT_TOOL_DESCRIPTION`, `AGENT_INPUT_SCHEMA`) unchanged, plus 311 to 320)

```ts
// ask_agent: opens a new chat of a custom agent, sends one message, and waits for its reply.
import { delegateTool } from "./delegate-tool.js";
import { toolFailure } from "./errors.js";
import type { CustomTool, Json, RunAgent } from "./types.js";

const AGENT_TOOL_DESCRIPTION =
  "Send a message to another custom agent and wait until it finishes. " +
  "Pass agent: the name of a custom agent, as shown on the Agents screen. " +
  "Pass prompt: the message that agent receives. It does not see this conversation, so put everything it needs in the message. " +
  "The result is that agent's reply. Each call opens a new chat of that agent, which stays in the left menu. " +
  "Do not call an agent that is already waiting on you.";

const AGENT_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    agent: {
      type: "string",
      description: "Name of the custom agent, such as Triage.",
    },
    prompt: {
      type: "string",
      description: "The message to send to that agent.",
    },
  },
  required: ["agent", "prompt"],
};

export function agentTool(runAgent: RunAgent): CustomTool {
  return delegateTool({
    description: AGENT_TOOL_DESCRIPTION,
    schema: AGENT_INPUT_SCHEMA,
    keys: ["agent", "prompt"],
    missing: "Pass agent and prompt.",
    run: ({ agent = "", prompt = "" }) => runAgent(agent, prompt),
    fail: (error) =>
      toolFailure(error, "The agent was stopped", "The agent failed"),
  });
}
```

`src/main/chat/tools/repo-tool.ts` (new, full file; moves lines 322 to 353)

```ts
// run_repo: sends one message to a repo's chat and waits for the reply.
import { toolError, toolFailure } from "./errors.js";
import type { CustomTool, RunRepo } from "./types.js";

export function repoTool(runRepo: RunRepo): CustomTool {
  return {
    description:
      "Send a message to one repo and wait until that agent finishes. " +
      "Pass repo: the folder name of a repo in this workspace, the same name New chat accepts after @. " +
      "Pass prompt: the message that chat receives. " +
      "Without branch, this continues that repo's existing chat, on its current checkout. " +
      "Pass branch when this task must not touch the user's checkout, or when another task is already using that repo: Mango makes or reuses a git worktree on that new branch, cut from the default branch. " +
      "The result is that agent's reply.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        repo: {
          type: "string",
          description: "Folder name of the repo, such as api.",
        },
        prompt: {
          type: "string",
          description: "The message to send to that repo's chat.",
        },
        branch: {
          type: "string",
          description:
            "Optional. A new branch name. When set, the work runs in a worktree.",
        },
      },
      required: ["repo", "prompt"],
    },
    execute: async (args) => {
      const repo = typeof args.repo === "string" ? args.repo.trim() : "";
      const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
      const branch = typeof args.branch === "string" ? args.branch.trim() : "";
      if (repo === "" || prompt === "")
        return toolError("Pass repo and prompt.");
      try {
        return await runRepo(repo, prompt, branch === "" ? undefined : branch);
      } catch (error) {
        return toolFailure(
          error,
          "The repo chat was stopped",
          "The repo chat failed",
        );
      }
    },
  };
}
```

`src/main/chat/tools/group-tool.ts` (new; move lines 117 to 144 (`GROUP_TOOL_DESCRIPTION`, `GROUP_INPUT_SCHEMA`) unchanged, plus 355 to 382)

```ts
// run_group: starts one chat on several repos and waits for its reply.
import { toolError, toolFailure } from "./errors.js";
import type { CustomTool, Json, RunGroup } from "./types.js";

const GROUP_TOOL_DESCRIPTION =
  "Start one chat on several repos at once and wait until its agent finishes. " +
  "Without branch, the chat edits the current checkouts. " +
  "With branch, it makes a worktree group as today: Mango makes a git worktree of each repo on a new branch, cut from that repo's latest default branch, so the user's own checkouts are not touched. " +
  "Pass repos: two to eight folder names of repos in this workspace, the same names New chat accepts after @. " +
  "Pass prompt: the whole task. The group agent does not see this conversation, so put everything it needs in the message. " +
  "The result starts with the group id, such as wt_1a2b3c4d, then the group agent's reply. Each call makes a new group. It stays in the left menu until it is removed.";

const GROUP_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    repos: {
      type: "array",
      items: { type: "string" },
      description: "Folder names of two to eight repos, such as api and web.",
    },
    branch: {
      type: "string",
      description:
        "Optional. A new branch name. When set, the work runs in a worktree group.",
    },
    prompt: {
      type: "string",
      description: "The whole task for the group agent.",
    },
  },
  required: ["repos", "prompt"],
};

export function groupTool(runGroup: RunGroup): CustomTool {
  return {
    description: GROUP_TOOL_DESCRIPTION,
    inputSchema: GROUP_INPUT_SCHEMA,
    execute: async (args) => {
      // The SDK does not apply inputSchema, so every field is checked here.
      const repos = Array.isArray(args.repos)
        ? args.repos.map((item) =>
            typeof item === "string" ? item.trim() : "",
          )
        : [];
      const branch = typeof args.branch === "string" ? args.branch.trim() : "";
      const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
      if (
        repos.length === 0 ||
        repos.some((repo) => repo === "") ||
        prompt === ""
      ) {
        return toolError("Pass repos (the folder names) and prompt.");
      }
      try {
        return await runGroup(repos, branch === "" ? null : branch, prompt);
      } catch (error) {
        return toolFailure(
          error,
          "The group chat was stopped",
          "The group chat failed",
        );
      }
    },
  };
}
```

`src/main/chat/tools/worktree-tools.ts` (new; move lines 146 to 199 (the three description and schema pairs) unchanged, plus the three factories at 384 to 430)

```ts
// remove_worktree, remove_group, clear_repo_chat: the clean-up tools of a custom agent chat.
import { delegateTool } from "./delegate-tool.js";
import { toolFailure } from "./errors.js";
import type {
  ClearRepoChat,
  CustomTool,
  Json,
  RemoveGroup,
  RemoveWorktree,
} from "./types.js";

const REMOVE_WORKTREE_TOOL_DESCRIPTION =
  "Remove a single worktree chat that run_repo made with a branch: its checkout and its row. " +
  "Pass worktree: the worktree id from the run_repo result, such as wt_1a2b3c4d. " +
  "It is refused while the chat is running and while the checkout has uncommitted changes, and then nothing is removed. " +
  "The branch and its commits stay. Remove a worktree only when the user or your instructions say to clean up.";

const REMOVE_WORKTREE_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    worktree: {
      type: "string",
      description: "The worktree id from the run_repo result.",
    },
  },
  required: ["worktree"],
};

const REMOVE_GROUP_TOOL_DESCRIPTION =
  "Remove a group chat that run_group made: its worktree copies and its row. " +
  "Pass group: the group id from the run_group result, such as wt_1a2b3c4d. " +
  "It is refused while the group agent is running and while any repo copy has uncommitted changes, and then nothing is removed. " +
  "The branches and their commits stay in each repo, and the repos themselves are untouched. " +
  "Remove a group only when the user or your instructions say to clean up. Otherwise leave it for the user to review.";

const REMOVE_GROUP_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    group: {
      type: "string",
      description: "The group id from the run_group result.",
    },
  },
  required: ["group"],
};

const CLEAR_REPO_TOOL_DESCRIPTION =
  "Erase one repo chat's whole conversation and take its row off the left menu, so the next run_repo starts fresh. " +
  "Pass repo: the folder name of a repo that an agent chat sent work to with run_repo. " +
  "This deletes every message in that chat, including messages the user wrote. The repo, its files, and its branches are not touched. " +
  "It is refused while that chat is running. Use it only when the user or your instructions say to.";

const CLEAR_REPO_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    repo: {
      type: "string",
      description: "Folder name of the repo, such as api.",
    },
  },
  required: ["repo"],
};

export function removeWorktreeTool(removeWorktree: RemoveWorktree): CustomTool {
  return delegateTool({
    description: REMOVE_WORKTREE_TOOL_DESCRIPTION,
    schema: REMOVE_WORKTREE_INPUT_SCHEMA,
    keys: ["worktree"],
    missing: "Pass worktree: the worktree id from the run_repo result.",
    run: ({ worktree = "" }) => removeWorktree(worktree),
    fail: (error) =>
      toolFailure(
        error,
        "The remove was stopped",
        "The worktree could not be removed",
      ),
  });
}

export function removeGroupTool(removeGroup: RemoveGroup): CustomTool {
  return delegateTool({
    description: REMOVE_GROUP_TOOL_DESCRIPTION,
    schema: REMOVE_GROUP_INPUT_SCHEMA,
    keys: ["group"],
    missing: "Pass group: the group id from the run_group result.",
    run: ({ group = "" }) => removeGroup(group),
    fail: (error) =>
      toolFailure(
        error,
        "The remove was stopped",
        "The group could not be removed",
      ),
  });
}

export function clearRepoTool(clearRepo: ClearRepoChat): CustomTool {
  return delegateTool({
    description: CLEAR_REPO_TOOL_DESCRIPTION,
    schema: CLEAR_REPO_INPUT_SCHEMA,
    keys: ["repo"],
    missing: "Pass repo: the folder name of the repo.",
    run: ({ repo = "" }) => clearRepo(repo),
    fail: (error) =>
      toolFailure(
        error,
        "The clear was stopped",
        "The repo chat could not be cleared",
      ),
  });
}
```

`src/main/chat/tools/propose-tool.ts` (new; move lines 201 to 219 (`PROPOSE_TOOL_DESCRIPTION`, `PROPOSE_INPUT_SCHEMA`) unchanged, plus 243 to 259)

```ts
// propose_instruction: a builder chat shows a draft skill or rule in the preview. Nothing is saved.
import { InstructionDraftSchema } from "../../../shared/instruction-draft.js";
import { issueText, toolError } from "./errors.js";
import type { CustomTool, Json, Propose } from "./types.js";

const PROPOSE_TOOL_DESCRIPTION =
  "Show the user a draft skill or rule in the preview next to this chat. Nothing is saved: the user reads the preview and clicks Save, or tells you what to change. " +
  "Pass kind (skill or rule), name (lowercase letters, numbers, hyphens), description (what it does and when to use it), and body (markdown, no front matter). " +
  "For a rule also pass alwaysApply (true or false) and globs (a glob pattern, or empty). Never pass alwaysApply true together with globs. " +
  "Call it again with the whole draft to replace the preview.";

const PROPOSE_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    kind: { type: "string", enum: ["skill", "rule"] },
    name: {
      type: "string",
      description:
        "Lowercase letters, numbers, and hyphens. At most 64 characters.",
    },
    description: {
      type: "string",
      description: "What it does and when to use it.",
    },
    body: {
      type: "string",
      description: "The markdown body, without front matter.",
    },
    alwaysApply: {
      type: "boolean",
      description: "Rule only. True when the rule applies to every request.",
    },
    globs: {
      type: "string",
      description:
        "Rule only. A glob such as src/renderer/**/*.tsx. Empty when there is none.",
    },
  },
  required: ["kind", "name", "description", "body"],
};

export function proposeTool(propose: Propose): CustomTool {
  return {
    description: PROPOSE_TOOL_DESCRIPTION,
    inputSchema: PROPOSE_INPUT_SCHEMA,
    execute: async (args) => {
      // A skill has no rule fields. A rule that leaves them out means "not always, no globs".
      const candidate =
        args.kind === "rule"
          ? {
              ...args,
              alwaysApply: args.alwaysApply === true,
              globs: typeof args.globs === "string" ? args.globs : "",
            }
          : args;
      const parsed = InstructionDraftSchema.safeParse(candidate);
      if (!parsed.success) return toolError(issueText(parsed.error));
      propose(parsed.data);
      return "Draft shown. Ask the user to review the preview and click Save, or tell you what to change.";
    },
  };
}
```

`src/main/chat/tools/custom-tools.ts` (new, full file; the old `customTools` at lines 221 to 241)

```ts
// The chat agent's custom tools. A provider exposes this map to its SDK as one MCP server.
// No SDK import. Add a tool by putting another entry here and a file next to it.
import type { AskUser } from "../../../shared/questions.js";
import { agentTool } from "./agent-tool.js";
import { groupTool } from "./group-tool.js";
import { proposeTool } from "./propose-tool.js";
import { questionTool } from "./question-tool.js";
import { repoTool } from "./repo-tool.js";
import { SONNET_MODEL, sideTool } from "./side-tool.js";
import type { CustomTool, Delegates, RunSideAgent } from "./types.js";
import {
  clearRepoTool,
  removeGroupTool,
  removeWorktreeTool,
} from "./worktree-tools.js";

export function customTools(
  ask: AskUser,
  runSide: RunSideAgent,
  delegates: Delegates = {},
  sideModel: string = SONNET_MODEL,
): Record<string, CustomTool> {
  // A builder chat only asks and proposes. It gets no side agent, because the architect can edit files.
  if (delegates.propose !== undefined) {
    return {
      ask_user_question: questionTool(ask),
      propose_instruction: proposeTool(delegates.propose),
    };
  }
  return {
    ask_user_question: questionTool(ask),
    run_review: sideTool("review", runSide, sideModel),
    run_architect: sideTool("architect", runSide, sideModel),
    ...(delegates.runRepo === undefined
      ? {}
      : { run_repo: repoTool(delegates.runRepo) }),
    ...(delegates.runGroup === undefined
      ? {}
      : { run_group: groupTool(delegates.runGroup) }),
    ...(delegates.removeWorktree === undefined
      ? {}
      : { remove_worktree: removeWorktreeTool(delegates.removeWorktree) }),
    ...(delegates.removeGroup === undefined
      ? {}
      : { remove_group: removeGroupTool(delegates.removeGroup) }),
    ...(delegates.clearRepo === undefined
      ? {}
      : { clear_repo_chat: clearRepoTool(delegates.clearRepo) }),
    ...(delegates.runAgent === undefined
      ? {}
      : { ask_agent: agentTool(delegates.runAgent) }),
  };
}
```

Delete the old file, then point the three Step 3 temporary imports at the new paths and add `AgentHooks`:

```bash
git rm src/main/chat/custom-tools.ts
```

`src/main/chat/agent/types.ts` (add at the bottom, and the import at the top)

```ts
import type { AskUser } from "../../../shared/questions.js";
import type { Delegates } from "../tools/types.js";

/** What a provider needs to build one agent: how to ask the user, and what the chat may delegate to. */
export type AgentHooks = { ask: AskUser } & Delegates;
```

`src/main/chat/agent/cursor/cursor-options.ts`, `cursor-agent-service.ts`, `cursor-side-agent.ts` (edit the imports; delete the local `AgentHooks` from `cursor-agent-service.ts`)

```ts
// cursor-options.ts
import { customTools } from "../../tools/custom-tools.js";
import type { Delegates } from "../../tools/types.js";
// cursor-agent-service.ts
import { customTools } from "../../tools/custom-tools.js";
import type {
  AgentHooks,
  AgentService,
  EnsureInput,
  SendInput,
} from "../types.js";
// cursor-side-agent.ts
import { SONNET_MODEL } from "../../tools/side-tool.js";
```

Scripts (edit the imports):

```ts
// scripts/custom-agents-check.ts line 10 and scripts/instruction-builder-check.ts line 11
import { customTools } from "../src/main/chat/tools/custom-tools.ts";
import type { Delegates } from "../src/main/chat/tools/types.ts";
```

`src/main/chat/session-manager.ts` line 11 (edit): `import type { Delegates } from "./tools/types.js";`

Run `npm run typecheck`, `npm run check:builder`, `npm run check:agents`, `npm run check:repos`.

**Depends on:** Step 3

### Step 5: Split the chat session into `session/`

**Files:** `src/main/chat/agent/debug.ts`, `src/main/chat/session/session-error.ts`, `session-types.ts`, `chat-file.ts`, `session-core.ts`, `question-broker.ts`, `context-meter.ts`, `run-events.ts`, `chat-session.ts` (all new), `src/main/chat/chat-session.ts` (deleted), `src/main/chat/agent/cursor/cursor-stream.ts`, `src/main/ipc.ts`, `src/main/chat/session-manager.ts`, scripts

**Change:** `createRepoSession` is one closure whose `let` variables (`state`, `run`, `pending`, `sideText`, `sideOffsets`, `sideRunId`, `lastRunningTool`, `shuttingDown`, `generation`) are read by every inner function. Those variables move into one object, `core.live`. Each new module receives `core`, destructures the helpers it needs (`emit`, `readChat`, `writeChat`, `repoGone`, `emitState`, `refreshIdle`), and reads or writes `live.<field>`. The moved bodies change only where a `let` variable was used. TypeScript reports every one that is missed, because the old variable no longer exists. The session stops importing the Cursor stream file: `debugContext` becomes a neutral helper.

**Old line map (chat-session.ts)**

| Old lines                 | Function or type                                                                                                                                                         | New file                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| 29–39                     | `SessionError`                                                                                                                                                           | `session/session-error.ts`   |
| 715–724                   | `asSessionError`, `errorText`                                                                                                                                            | `session/session-error.ts`   |
| 41–49                     | `Pending`                                                                                                                                                                | `session/session-types.ts`   |
| 51–120                    | `RunSettlement`, `RunRecord`, `AgentBinding`, `RepoSessionOptions`, `EventWithoutRepo`, `RepoSession`                                                                    | `session/session-types.ts`   |
| 695–705, 726–735          | `insertTool`, `insertBefore`, `keepChat`                                                                                                                                 | `session/chat-file.ts`       |
| 123–141, 143–150, 637–643 | the `let` variables, `emitState`, `refreshIdle`, `repoGone`                                                                                                              | `session/session-core.ts`    |
| 308–367, 369–402, 707–713 | `ask`, `answer`, `skip`, `finish`, `closePending`, `publicQuestion`                                                                                                      | `session/question-broker.ts` |
| 560–582                   | `publishContext`, `saveContext`                                                                                                                                          | `session/context-meter.ts`   |
| 404–473, 475–521, 523–558 | `handleStream`, `handleSide`, `persistTool`                                                                                                                              | `session/run-events.ts`      |
| 152–306, 584–635, 645–692 | `reset`, `history`, `stateValue`, `send`, `resolveModel`, `stop`, `settle`, `isStale`, `isBusy`, `finishWait`, `whenSettled`, `dispose`, `shutdown`, the returned object | `session/chat-session.ts`    |

**Code**

```bash
mkdir -p src/main/chat/session
```

`src/main/chat/agent/debug.ts` (new, full file; moves `stream.ts` lines 43 to 49, which Step 3 already carried into `cursor-stream.ts`)

```ts
const DEBUG_STARTED = Date.now();

/** Set FLOW_DEBUG_CONTEXT=1 to print every raw context reading while the glass is being tuned. */
export function debugContext(
  label: string,
  detail: Record<string, unknown>,
): void {
  if (process.env.FLOW_DEBUG_CONTEXT !== "1") return;
  console.log(
    `[context +${Date.now() - DEBUG_STARTED}ms] ${label}`,
    JSON.stringify(detail),
  );
}
```

`src/main/chat/agent/cursor/cursor-stream.ts` (edit: delete the local `DEBUG_STARTED` and `debugContext`, then import it)

```ts
import { debugContext } from "../debug.js";
```

`src/main/chat/session/session-error.ts` (new, full file)

```ts
// The one error type the window and the manager see. Provider errors are turned into it here.
import { AgentCallError } from "../agent/errors.js";

export class SessionError extends Error {
  readonly code:
    | "not_ready"
    | "conflict"
    | "auth"
    | "agent_error"
    | "io_error"
    | "not_found"
    | "invalid_input";
  readonly retryable: boolean;

  constructor(code: SessionError["code"], message: string, retryable: boolean) {
    super(message);
    this.name = "SessionError";
    this.code = code;
    this.retryable = retryable;
  }
}

export function asSessionError(error: unknown): SessionError {
  if (error instanceof SessionError) return error;
  if (error instanceof AgentCallError)
    return new SessionError(error.code, error.message, error.retryable);
  return new SessionError("agent_error", errorText(error), false);
}

export function errorText(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== "")
    return error.message.slice(0, 400);
  return "Something went wrong";
}
```

`src/main/chat/session/session-types.ts` (new, full file)

```ts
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
import type { SeedMessage } from "../prompt.js";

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
  /** Extra workspace folders, for a group chat. `repoPath` stays the working directory. */
  dirs?: readonly string[];
  store: SettingsStore;
  agents: AgentService;
  files: Pick<RulesSkills, "seenDirty" | "clearDirty">;
  emit: (event: FlowEvent) => void;
  agent?: AgentBinding;
  /** Extra prompt lines for a repo chat: the workspace folder's skills and rules. Called on every send. */
  shared?: () => readonly string[];
};

/** `FlowEvent` already requires `repo`. Call sites build the rest; the session wrapper sets it. */
type OmitKey<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type EventWithoutRepo = OmitKey<FlowEvent, "repo">;

export type RepoSession = {
  path(): string;
  isBusy(): boolean;
  reset(): Promise<void>;
  send(
    text: string,
  ): Promise<{
    runId: string;
    userMessageId: string;
    agentMessageId: string;
    restored: boolean;
  }>;
  stop(): Promise<void>;
  ask(request: AskRequest): Promise<string>;
  answer(questionId: string, answers: Answers): void;
  skip(questionId: string): void;
  history(): { messages: Message[]; contextTokens: number | null };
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
```

`src/main/chat/session/chat-file.ts` (new, full file)

```ts
// Small pure helpers on the chat file. The only place that decides which ChatFile fields survive an update.
import type { Message } from "../../../shared/ipc.js";
import type { ChatFile } from "../../store/settings-store.js";

export function keepChat(
  chat: ChatFile,
  patch: {
    agentId?: string | null;
    messages?: Message[];
    contextTokens?: number | null;
  },
): ChatFile {
  return {
    agentId: patch.agentId !== undefined ? patch.agentId : chat.agentId,
    messages: patch.messages !== undefined ? patch.messages : chat.messages,
    contextTokens:
      patch.contextTokens !== undefined
        ? patch.contextTokens
        : chat.contextTokens,
  };
}

export function insertBefore(
  messages: Message[],
  agentMessageId: string,
  message: Message,
): Message[] {
  const next = [...messages];
  const index = next.findIndex((item) => item.id === agentMessageId);
  if (index === -1) next.push(message);
  else next.splice(index, 0, message);
  return next;
}

export function insertTool(
  messages: Message[],
  agentMessageId: string,
  tool: Message,
): Message[] {
  return insertBefore(messages, agentMessageId, tool);
}
```

`src/main/chat/session/session-core.ts` (new, full file)

```ts
// The state one chat session shares between its modules, and the helpers every module needs.
// The old closure kept these as `let` variables. Putting them in `live` lets the modules be separate files.
import { statSync } from "node:fs";
import type { ChatStateName, FlowEvent } from "../../../shared/ipc.js";
import type { ChatFile } from "../../store/settings-store.js";
import type {
  EventWithoutRepo,
  Pending,
  RepoSessionOptions,
  RunRecord,
} from "./session-types.js";

export type SessionLive = {
  state: ChatStateName;
  run: RunRecord | null;
  pending: Pending | null;
  sideText: string;
  sideOffsets: Map<string, number>;
  sideRunId: string | null;
  lastRunningTool: { runId: string; toolCallId: string; name: string } | null;
  shuttingDown: boolean;
  generation: number;
};

export type SessionCore = {
  readonly options: RepoSessionOptions;
  readonly repoName: string;
  readonly repoPath: string;
  readonly live: SessionLive;
  readChat(): ChatFile;
  writeChat(chat: ChatFile): void;
  emit(event: EventWithoutRepo): void;
  emitState(): void;
  /** An idle chat is "ready" or "needsSetup", depending on whether setup is complete. A busy chat stays as it is. */
  refreshIdle(): void;
  repoGone(): boolean;
};

export function createSessionCore(options: RepoSessionOptions): SessionCore {
  const { repoName, repoPath, store } = options;
  const chatId = options.agent?.chatId;
  const live: SessionLive = {
    state: store.view().setupComplete ? "ready" : "needsSetup",
    run: null,
    pending: null,
    sideText: "",
    sideOffsets: new Map(),
    sideRunId: null,
    lastRunningTool: null,
    shuttingDown: false,
    generation: 0,
  };

  // Arrow functions only, no `this`, so a module can write `const { emit, emitState } = core`.
  const core: SessionCore = {
    options,
    repoName,
    repoPath,
    live,
    readChat: () => store.readChat(repoPath, chatId),
    writeChat: (chat) => {
      store.writeChat(repoPath, chat, chatId);
    },
    emit: (event) => {
      options.emit({ ...event, repo: repoName } as FlowEvent);
    },
    emitState: () => {
      core.emit({
        type: "chat.state",
        runId: live.run?.id ?? "session",
        state: live.state,
      });
    },
    refreshIdle: () => {
      if (
        live.state === "streaming" ||
        live.state === "stopping" ||
        live.state === "awaitingAnswer"
      )
        return;
      live.state = store.view().setupComplete ? "ready" : "needsSetup";
    },
    repoGone: () => {
      try {
        return !statSync(repoPath).isDirectory();
      } catch {
        return true;
      }
    },
  };
  return core;
}
```

`src/main/chat/session/question-broker.ts` (new, full file; moves old lines 308 to 402 and 707 to 713)

```ts
// One open question per chat: ask, answer, skip, and the cancel that closes it.
import { randomUUID } from "node:crypto";
import type { Answers, Message, PendingQuestion } from "../../../shared/ipc.js";
import {
  QUESTION_BUSY,
  QUESTION_CANCELLED,
  QuestionRejected,
  answerJson,
  checkAnswers,
  skipJson,
  type AskRequest,
} from "../../../shared/questions.js";
import { insertBefore, keepChat } from "./chat-file.js";
import type { SessionCore } from "./session-core.js";
import { SessionError, errorText } from "./session-error.js";
import type { Pending } from "./session-types.js";

export function createQuestionBroker(core: SessionCore) {
  const { live, emit, emitState, readChat, writeChat, repoGone } = core;

  function ask(request: AskRequest): Promise<string> {
    if (live.pending)
      return Promise.reject(new QuestionRejected("busy", QUESTION_BUSY));
    const run = live.run;
    if (
      live.shuttingDown ||
      live.state !== "streaming" ||
      run === null ||
      run.settled ||
      run.abandoned
    ) {
      return Promise.reject(
        new QuestionRejected("cancelled", QUESTION_CANCELLED),
      );
    }
    const questionId = randomUUID();
    const offset = run.text.length;
    const message: Message = {
      id: questionId,
      role: "question",
      questionId,
      ...(request.title ? { title: request.title } : {}),
      questions: request.questions,
      answers: null,
      skipped: false,
      at: new Date().toISOString(),
      offset,
    };
    try {
      const chat = readChat();
      writeChat(
        keepChat(chat, {
          messages: insertBefore(chat.messages, run.agentMessageId, message),
        }),
      );
    } catch (error) {
      return Promise.reject(
        error instanceof Error
          ? error
          : new Error("The question could not be saved"),
      );
    }
    live.state = "awaitingAnswer";
    return new Promise((resolve, reject) => {
      live.pending = {
        questionId,
        questions: request.questions,
        resolve,
        reject,
        ...(request.title ? { title: request.title } : {}),
        ...(request.toolCallId ? { toolCallId: request.toolCallId } : {}),
      };
      emitState();
      emit({
        type: "question.asked",
        runId: run.id,
        questionId,
        questions: request.questions,
        offset,
        ...(request.title ? { title: request.title } : {}),
      });
    });
  }

  function answer(questionId: string, answers: Answers): void {
    const current = live.pending;
    if (current === null || current.questionId !== questionId)
      throw new SessionError("not_found", "That question is closed", false);
    const checked = checkAnswers(current.questions, answers);
    if (!checked.ok)
      throw new SessionError("invalid_input", checked.message, false);
    finish(current, "answered", answerJson(checked.value), (message) => ({
      ...message,
      answers: checked.value,
      skipped: false,
    }));
  }

  function skip(questionId: string): void {
    const current = live.pending;
    if (current === null || current.questionId !== questionId)
      throw new SessionError("not_found", "That question is closed", false);
    finish(current, "skipped", skipJson(), (message) => ({
      ...message,
      answers: null,
      skipped: true,
    }));
  }

  function finish(
    current: Pending,
    reason: "answered" | "skipped",
    result: string,
    patch: (message: Extract<Message, { role: "question" }>) => Message,
  ): void {
    const run = live.run;
    if (run === null)
      throw new SessionError("not_found", "That question is closed", false);
    if (!repoGone()) {
      const chat = readChat();
      const messages = chat.messages.map((message): Message => {
        if (
          message.role !== "question" ||
          message.questionId !== current.questionId
        )
          return message;
        return patch(message);
      });
      try {
        writeChat(keepChat(chat, { messages }));
      } catch (error) {
        throw new SessionError("io_error", errorText(error), false);
      }
    }
    if (live.pending !== current)
      throw new SessionError("not_found", "That question is closed", false);
    live.pending = null;
    if (live.state === "awaitingAnswer") live.state = "streaming";
    emit({
      type: "question.closed",
      runId: run.id,
      questionId: current.questionId,
      reason,
    });
    emitState();
    current.resolve(result);
  }

  function closePending(): void {
    const current = live.pending;
    if (current === null) return;
    live.pending = null;
    emit({
      type: "question.closed",
      runId: live.run?.id ?? "session",
      questionId: current.questionId,
      reason: "cancelled",
    });
    current.reject(new QuestionRejected("cancelled", QUESTION_CANCELLED));
  }

  /** What the window may see of the open question. */
  function pendingQuestion(): PendingQuestion | null {
    const current = live.pending;
    if (current === null) return null;
    return {
      questionId: current.questionId,
      questions: current.questions,
      ...(current.title ? { title: current.title } : {}),
    };
  }

  return { ask, answer, skip, closePending, pendingQuestion };
}
```

`src/main/chat/session/context-meter.ts` (new, full file; moves old lines 560 to 582)

```ts
// Turns the run's token meter into the glass: a live percent, and the count saved in the chat file.
import { meterTokens, remainingPercent } from "../../../shared/context.js";
import { keepChat } from "./chat-file.js";
import type { SessionCore } from "./session-core.js";

export function createContextMeter(core: SessionCore) {
  const { live, emit, readChat, writeChat, repoGone } = core;

  function publishContext(current: number, persist: boolean): void {
    const run = live.run;
    if (run === null || run.generation !== current || run.settled) return;
    const inputTokens = meterTokens(run.meter);
    const percent = remainingPercent(inputTokens);
    if (!persist || inputTokens === run.persisted) {
      if (percent === run.shownPercent) return;
      run.shownPercent = percent;
      if (repoGone()) return;
      emit({ type: "chat.context", runId: run.id, inputTokens });
      return;
    }
    run.persisted = inputTokens;
    run.shownPercent = percent;
    saveContext(current, inputTokens);
  }

  function saveContext(current: number, inputTokens: number | null): void {
    const run = live.run;
    if (run === null || run.generation !== current || run.settled) return;
    if (repoGone()) return;
    const chat = readChat();
    writeChat(keepChat(chat, { contextTokens: inputTokens }));
    emit({ type: "chat.context", runId: run.id, inputTokens });
  }

  return { publishContext };
}
```

`src/main/chat/session/run-events.ts` (new, full file; moves old lines 404 to 558)

```ts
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
  const { publishContext } = deps.meter;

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
      run.meter = applyPrompt(run.meter, event.inputTokens, event.calls ?? 1);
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
```

In `handleStream` the old code re-checked `run === null || run.generation !== current || run.settled` inside the `usage`, `usage-delta`, and `contextReset` branches. The first lines of the function already return in that case and nothing between can change `live.run`, so the repeated checks are dropped. This is safe because `closePending()` and `settle()` are the only calls that can change the run, and they come last in the function.

`src/main/chat/session/chat-session.ts` (new, full file; the old `createRepoSession` with the modules above lifted out)

```ts
// One chat state, one run. The renderer mirrors this; it does not decide it.
import { randomUUID } from "node:crypto";
import {
  meterFrom,
  meterTokens,
  remainingPercent,
} from "../../../shared/context.js";
import { busyRepoMessage, type Message } from "../../../shared/ipc.js";
import { Cancelled } from "../agent/errors.js";
import { buildPrompt, selectSeed } from "../prompt.js";
import { keepChat } from "./chat-file.js";
import { createContextMeter } from "./context-meter.js";
import { createQuestionBroker } from "./question-broker.js";
import { createRunEvents } from "./run-events.js";
import { createSessionCore } from "./session-core.js";
import { SessionError, asSessionError, errorText } from "./session-error.js";
import type {
  RepoSession,
  RepoSessionOptions,
  RunRecord,
  RunSettlement,
} from "./session-types.js";

export function createRepoSession(options: RepoSessionOptions): RepoSession {
  const core = createSessionCore(options);
  const {
    live,
    repoName,
    repoPath,
    emit,
    emitState,
    refreshIdle,
    readChat,
    writeChat,
    repoGone,
  } = core;
  const { store, agents, files } = options;
  const waiters = new Map<string, (result: RunSettlement) => void>();
  const broker = createQuestionBroker(core);
  const meter = createContextMeter(core);
  const events = createRunEvents(core, {
    settle,
    closePending: broker.closePending,
    meter,
  });

  async function reset(): Promise<void> {
    if (live.shuttingDown)
      throw new SessionError("not_ready", "The app is closing", false);
    if (isBusy())
      throw new SessionError(
        "conflict",
        "Wait for the current message to finish",
        false,
      );
    if (repoGone())
      throw new SessionError("not_ready", "That folder is missing.", false);
    broker.closePending();
    await agents.dispose();
    try {
      writeChat({ agentId: null, messages: [], contextTokens: null });
    } catch (error) {
      throw new SessionError("io_error", errorText(error), false);
    }
    refreshIdle();
    emitState();
  }

  function history(): { messages: Message[]; contextTokens: number | null } {
    const chat = readChat();
    return { messages: chat.messages, contextTokens: chat.contextTokens };
  }

  function stateValue() {
    refreshIdle();
    const instructions = files.seenDirty(repoPath) !== 0;
    const question = broker.pendingQuestion();
    const body =
      question === null
        ? { state: live.state, instructionsPending: instructions }
        : {
            state: live.state,
            instructionsPending: instructions,
            pendingQuestion: question,
          };
    if (
      live.run &&
      (live.state === "streaming" ||
        live.state === "stopping" ||
        live.state === "awaitingAnswer")
    )
      return { ...body, runId: live.run.id };
    return body;
  }

  async function send(
    text: string,
  ): Promise<{
    runId: string;
    userMessageId: string;
    agentMessageId: string;
    restored: boolean;
  }> {
    refreshIdle();
    if (isBusy()) {
      throw new SessionError("conflict", busyRepoMessage(repoName), false);
    }
    const current = store.view();
    const key = store.readKey();
    if (current.folderMissing) {
      live.state = "needsSetup";
      emitState();
      throw new SessionError("not_ready", "That folder is missing.", false);
    }
    if (
      !current.setupComplete ||
      current.folder === null ||
      current.model === null ||
      key === null
    ) {
      live.state = "needsSetup";
      emitState();
      throw new SessionError("not_ready", "Finish setup first", false);
    }
    if (repoGone()) {
      live.state = "needsSetup";
      emitState();
      throw new SessionError("not_ready", "That folder is missing.", false);
    }

    agents.prepare();
    const prior = readChat();
    const seed = selectSeed(prior.messages);
    const seenInstructions = files.seenDirty(repoPath);
    const fresh = seenInstructions !== 0;
    const now = new Date().toISOString();
    const userMessage: Message = {
      id: randomUUID(),
      role: "user",
      text,
      at: now,
    };
    const agentMessage: Message = {
      id: randomUUID(),
      role: "agent",
      text: "",
      at: now,
      status: "interrupted",
    };
    // prompt() throws when the agent was deleted. Call it before the chat file is written so a failed send leaves the file as it was.
    // The text sent below is built again after ensure, because the seed depends on `restored`.
    if (options.agent) options.agent.prompt(text, fresh ? seed : null);
    writeChat(
      keepChat(prior, {
        messages: [...prior.messages, userMessage, agentMessage],
      }),
    );

    const nextGeneration = ++live.generation;
    const run: RunRecord = {
      id: randomUUID(),
      agentMessageId: agentMessage.id,
      generation: nextGeneration,
      settled: false,
      abandoned: false,
      text: "",
      toolOffsets: new Map(),
      meter: meterFrom(prior.contextTokens),
      persisted: prior.contextTokens,
      shownPercent: remainingPercent(prior.contextTokens),
    };
    live.run = run;
    live.state = "streaming";
    emitState();

    const ids = {
      runId: run.id,
      userMessageId: userMessage.id,
      agentMessageId: agentMessage.id,
    };
    try {
      const modelId = await resolveModel(key, current.model);
      const mode = options.agent?.mode ?? current.mode;
      const ensured = await agents.ensure({
        apiKey: key,
        modelId,
        cwd: repoPath,
        ...(options.dirs === undefined ? {} : { dirs: options.dirs }),
        agentId: fresh ? null : prior.agentId,
        fresh,
        mode,
      });
      if (isStale(nextGeneration)) return { ...ids, restored: false };
      if (ensured.agentId !== prior.agentId) {
        const latest = readChat();
        writeChat(keepChat(latest, { agentId: ensured.agentId }));
      }
      if (fresh) files.clearDirty(repoPath, seenInstructions);
      const seedMessages = fresh || ensured.restored ? seed : null;
      const prompt = options.agent
        ? options.agent.prompt(text, seedMessages)
        : buildPrompt(text, seedMessages, options.shared?.() ?? []);
      await agents.beginSend({
        apiKey: key,
        modelId,
        mode,
        prompt,
        onEvent: (event) => events.handleStream(nextGeneration, event),
        onSide: (event) => events.handleSide(nextGeneration, event),
      });
      if (isStale(nextGeneration)) return { ...ids, restored: false };
      return { ...ids, restored: ensured.restored };
    } catch (error) {
      if (error instanceof Cancelled || isStale(nextGeneration)) {
        settle(nextGeneration, "stopped");
        return { ...ids, restored: false };
      }
      const failure = asSessionError(error);
      settle(nextGeneration, "error", failure);
      throw failure;
    }
  }

  async function resolveModel(
    apiKey: string,
    globalModel: string,
  ): Promise<string> {
    const wanted = options.agent?.model() ?? null;
    if (wanted === null || wanted === globalModel) return globalModel;
    // listModels caches the catalog on this chat's agent service, so only the first send lists models.
    try {
      const listed = await agents.listModels(apiKey);
      return listed.some((item) => item.id === wanted) ? wanted : globalModel;
    } catch {
      // The lookup failed (offline, bad key). The send itself reports a real auth error.
      return globalModel;
    }
  }

  async function stop(): Promise<void> {
    if (live.state === "stopping") return;
    const run = live.run;
    if (
      (live.state !== "streaming" && live.state !== "awaitingAnswer") ||
      run === null
    ) {
      throw new SessionError("not_ready", "Nothing is running", false);
    }
    const current = run.generation;
    live.state = "stopping";
    run.abandoned = true;
    emitState();
    broker.closePending();
    await agents.cancel();
    settle(current, "stopped");
  }

  function settle(
    current: number,
    kind: "end" | "stopped" | "error",
    failure?: SessionError,
  ): void {
    const run = live.run;
    if (run === null || run.generation !== current || run.settled) return;
    run.settled = true;
    if (!repoGone()) {
      const chat = readChat();
      const messages = chat.messages.map((message): Message => {
        if (message.id !== run.agentMessageId || message.role !== "agent")
          return message;
        const status =
          kind === "end" ? "done" : kind === "stopped" ? "stopped" : "error";
        return {
          id: message.id,
          role: "agent",
          text: run.text,
          at: message.at,
          status,
        };
      });
      // A stopped or failed reply never gets a usage report. Keep the live estimate so the history reload does not refill the glass.
      const estimate = meterTokens(run.meter);
      const keepEstimate = estimate !== null && estimate !== run.persisted;
      writeChat(
        keepChat(
          chat,
          keepEstimate ? { messages, contextTokens: estimate } : { messages },
        ),
      );
      if (keepEstimate) run.persisted = estimate;
    }
    if (kind === "error" && failure) {
      emit({
        type: "chat.error",
        runId: run.id,
        code: failure.code,
        message: failure.message,
        retryable: failure.retryable,
      });
      if (failure.code === "auth") void agents.dispose();
    } else {
      emit({
        type: "chat.done",
        runId: run.id,
        messageId: run.agentMessageId,
        stopReason: kind === "stopped" ? "stopped" : "end",
      });
    }
    const outcome: RunSettlement = {
      status: kind === "end" ? "done" : kind,
      text: run.text,
      ...(failure !== undefined ? { message: failure.message } : {}),
    };
    run.outcome = outcome;
    finishWait(run.id, outcome);
    live.state = store.view().setupComplete ? "ready" : "needsSetup";
    emitState();
  }

  function isStale(current: number): boolean {
    const run = live.run;
    return (
      run === null || run.generation !== current || run.settled || run.abandoned
    );
  }

  function isBusy(): boolean {
    return (
      live.state === "streaming" ||
      live.state === "stopping" ||
      live.state === "awaitingAnswer"
    );
  }

  function finishWait(runId: string, result: RunSettlement): void {
    const waiter = waiters.get(runId);
    if (waiter === undefined) return;
    waiters.delete(runId);
    waiter(result);
  }

  function whenSettled(runId: string): Promise<RunSettlement> {
    const run = live.run;
    if (run !== null && run.id === runId && run.outcome !== undefined)
      return Promise.resolve(run.outcome);
    return new Promise((resolve) => {
      waiters.set(runId, resolve);
    });
  }

  async function dispose(): Promise<void> {
    const run = live.run;
    if (run && !run.settled) {
      run.abandoned = true;
      run.settled = true;
      const outcome: RunSettlement = { status: "stopped", text: run.text };
      run.outcome = outcome;
      finishWait(run.id, outcome);
    }
    broker.closePending();
    await agents.dispose();
  }

  async function shutdown(): Promise<void> {
    if (live.shuttingDown) return;
    live.shuttingDown = true;
    await dispose();
  }

  return {
    path: () => repoPath,
    isBusy,
    reset,
    send,
    stop,
    ask: broker.ask,
    answer: broker.answer,
    skip: broker.skip,
    history,
    state: stateValue,
    dispose,
    shutdown,
    whenSettled,
    lastTool: () => live.lastRunningTool,
  };
}
```

Update the importers, then delete the old file:

```bash
git rm src/main/chat/chat-session.ts
```

```ts
// src/main/ipc.ts line 8
import { SessionError } from "./chat/session/session-error.js";

// src/main/chat/session-manager.ts line 10
import { createRepoSession } from "./session/chat-session.js";
import { SessionError } from "./session/session-error.js";
import type {
  RunSettlement,
  AgentBinding,
  RepoSession,
} from "./session/session-types.js";
```

```ts
// scripts/repos-check.ts line 11, worktree-check.ts line 24, custom-agents-check.ts line 11, instruction-builder-check.ts line 10
import { SessionError } from "../src/main/chat/session/session-error.ts";
```

Run `npm run typecheck`, then `npm run check:repos`, `check:sidebar`, `check:context`, `check:worktree`, `check:agents`, `check:builder`.

**Depends on:** Step 3

### Step 6: Split the session manager into `manager/`

**Files:** `src/main/chat/manager/types.ts`, `api.ts`, `context.ts`, `text.ts`, `locks.ts`, `resolve.ts`, `settings-ops.ts`, `repo-list.ts`, `builders.ts`, `agent-chats.ts`, `sessions.ts`, `chat-ops.ts`, `worktree-ops.ts`, `group-ops.ts`, `cleanup-ops.ts`, `delegation.ts`, `session-manager.ts` (all new), `src/main/chat/session-manager.ts` (deleted), importers

**Change:** `createSessionManager` is one closure of about 1 580 lines. Its shared variables (`sessions`, `builders`, `removing`, `calledBy`, `reserved`, `shuttingDown`) move into a `ManagerContext`. The closure's functions call each other in a web (`sessionFor` calls `runRepoChat`, which calls `send`, which calls `sessionFor`). Importing one module from another would make cycles, so every cross-module call goes through `ctx.fn`, a table that the composition file fills once after all modules are built. Each module is `createX(ctx)` and returns the functions it owns. Its parameter type, `Ctx<K>`, lists the functions of other modules it may call, so the "who calls whom" table below is checked by the compiler, not only written down. Behavior does not change: the code moves unchanged, and the only edits are `name(` to `fn.name(` for functions owned by another module, and `shuttingDown` to `ctx.flags.shuttingDown`.

**Old line map (session-manager.ts)**

| Old lines                                            | Functions                                                                                                                                                                                                                                                                                                  | New module           |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| 47–110                                               | `SessionManager` type                                                                                                                                                                                                                                                                                      | `types.ts`           |
| 36–45, 112–126, 128–140                              | `NO_DIRTY`, `EMPTY_CHAT`, `MAX_CALL_DEPTH`, `BuilderRecord`, `GroupRecord`, `Resolved`, `isGroup`, `MAX_BUILDERS`, the options type                                                                                                                                                                        | `types.ts`           |
| 1719–1741                                            | `delegatedText`, `settledReply`, `errorText` (`errorText` is already in `session/session-error.ts` from Step 5, so only the other two move)                                                                                                                                                                | `text.ts`            |
| 151–161, 166–180, 187–223                            | `anyBusy`, `busyCount`, `claimsOf`, `overlaps`, `lockedBy`, `refuseIfMembersLocked`, `firstLockedMember`                                                                                                                                                                                                   | `locks.ts`           |
| 225–251, 263–270, 490–503, 514–545, 547–597, 613–633 | `chosenFolder`, `workspaceRepo`, `requireAgents`, `workspaceRoot`, `agentChatPath`, `scannedParent`, `groupParents`, `groupFoldersExist`, `groupLabel`, `layoutOf`, `inPlaceLabel`, `forRepo`, `resolve`, `chatCheckouts`, `parentOf`, `repoLabel`, `worktreeLabel`, `freshId`, `isDirectory`, `asSession` | `resolve.ts`         |
| 708–753                                              | `view`, `save`, `setKey`, `clearKey`, `listModels`                                                                                                                                                                                                                                                         | `settings-ops.ts`    |
| 182–185, 385–399, 599–611, 755–821                   | `labelOf`, `hasOwnChat`, `agentModelOf`, `rowFor`, `repos`                                                                                                                                                                                                                                                 | `repo-list.ts`       |
| 312–383                                              | `builderRecord`, `builderBinding`, `publishDraft`, `freshBuilderId`, `startBuilder`, `discardBuilder`, `setBuilderModel`, `dropBuilderFiles`                                                                                                                                                               | `builders.ts`        |
| 272–310, 401–488, 1317–1322, 1598–1643               | `agentBinding`, `callChain`, `releaseCaller`, `askFrom`, `agentRecord`, `agentExists`, `disposeIdleSession`, `discardAgentChat`, `summarizeAgentChat`, `startAgent`, `closeAgentChat`, `reopenAgentChat`, `deleteAgentChat`, `agentChats`, `deleteAgent`                                                   | `agent-chats.ts`     |
| 253–261, 505–512, 635–706                            | `sharedBlock`, `disposeSession`, `sessionFor`, `existing`, `disposeAll`                                                                                                                                                                                                                                    | `sessions.ts`        |
| 823–898, 1645–1664                                   | `history`, `state`, `send`, `stop`, `reset`, `forgetReachedRepo`, `answer`, `skip`, `shutdown`                                                                                                                                                                                                             | `chat-ops.ts`        |
| 900–967, 1140–1170                                   | `branches`, `addWorktree`, `removeWorktree`                                                                                                                                                                                                                                                                | `worktree-ops.ts`    |
| 969–1138, 1233–1315                                  | `addWorktreeGroup`, `addInPlaceGroup`, `undoGroup`, `removeGroup`, `removeInPlace`                                                                                                                                                                                                                         | `group-ops.ts`       |
| 1172–1231                                            | `cleanupScan`, `isUnchanged`, `cleanup`                                                                                                                                                                                                                                                                    | `cleanup-ops.ts`     |
| 1324–1596                                            | `runRepoChat`, `runAgentChat`, `runGroupChat`, `removeGroupChat`, `removeWorktreeChat`, `clearRepoChat`                                                                                                                                                                                                    | `delegation.ts`      |
| 1667–1717                                            | the returned object                                                                                                                                                                                                                                                                                        | `session-manager.ts` |

**Who calls whom.** A scan of the old closure (comments and strings left out) found these calls between modules. In each moved module, a call to one of these names becomes `fn.<name>(...)`. `delegation.ts` also has one type reference, `Awaited<ReturnType<typeof send>>` in `runRepoChat`, which becomes `Awaited<ReturnType<ChatOpsApi["send"]>>`. TypeScript reports any call that is missed, because the old closure-level name no longer exists in the new module.

| Module         | Calls these functions of other modules                                                                                                                                                                                                                                |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `locks`        | `labelOf`, `workspaceRepo`                                                                                                                                                                                                                                            |
| `resolve`      | `builderRecord`                                                                                                                                                                                                                                                       |
| `settings-ops` | `anyBusy`, `disposeAll`                                                                                                                                                                                                                                               |
| `repo-list`    | `groupFoldersExist`, `groupLabel`, `groupParents`, `inPlaceLabel`, `isDirectory`, `repoLabel`, `scannedParent`, `workspaceRoot`, `worktreeLabel`                                                                                                                      |
| `builders`     | `resolve`, `workspaceRoot`                                                                                                                                                                                                                                            |
| `agent-chats`  | `history`, `requireAgents`, `workspaceRoot`                                                                                                                                                                                                                           |
| `sessions`     | `agentBinding`, `builderBinding`, `builderRecord`, `clearRepoChat`, `dropBuilderFiles`, `publishDraft`, `releaseCaller`, `removeGroupChat`, `removeWorktreeChat`, `resolve`, `runAgentChat`, `runGroupChat`, `runRepoChat`, `workspaceRoot`                           |
| `chat-ops`     | `agentRecord`, `busyCount`, `claimsOf`, `dropBuilderFiles`, `existing`, `firstLockedMember`, `hasOwnChat`, `lockedBy`, `releaseCaller`, `resolve`, `sessionFor`, `workspaceRoot`                                                                                      |
| `worktree-ops` | `asSession`, `chosenFolder`, `disposeSession`, `freshId`, `isDirectory`, `parentOf`, `removeGroup`, `scannedParent`, `worktreeLabel`                                                                                                                                  |
| `group-ops`    | `asSession`, `busyCount`, `chosenFolder`, `disposeSession`, `forRepo`, `freshId`, `groupLabel`, `groupParents`, `inPlaceLabel`, `isDirectory`, `refuseIfMembersLocked`, `repoLabel`                                                                                   |
| `cleanup-ops`  | `asSession`, `isDirectory`, `removeWorktree`, `repos`                                                                                                                                                                                                                 |
| `delegation`   | `addInPlaceGroup`, `addWorktree`, `addWorktreeGroup`, `asSession`, `askFrom`, `busyCount`, `callChain`, `discardAgentChat`, `labelOf`, `refuseIfMembersLocked`, `releaseCaller`, `removeWorktree`, `requireAgents`, `reset`, `send`, `workspaceRepo`, `workspaceRoot` |

Each row is also the type of that module's context. A factory takes `ctx: Ctx<...the names in its row...>` (see `context.ts`), so `fn` in that module has exactly those functions. dependency-cruiser cannot see a call through `fn`, so this type is what keeps the table true. If TypeScript reports that `fn.<name>` does not exist, the scan missed a call: add the name to the row and to the factory's key list, in the same commit. A new cross-module call later goes the same way, and the reviewer sees it in the diff of the key list.

Every module also needs `ctx.store`, `ctx.worktrees`, `ctx.agentRepos`, `ctx.files`, `ctx.emit`, `ctx.options`, and the shared maps. Destructure the ones a module uses at the top of its factory, so moved code that says `store.view()` or `sessions.get(name)` stays as it is. `shuttingDown` becomes `flags.shuttingDown`. `addWorktree` has a parameter called `options` that hides `ctx.options`, so `worktree-ops.ts` does not destructure `options`.

**Code**

```bash
mkdir -p src/main/chat/manager
```

`src/main/chat/manager/types.ts` (new, full file; moves old lines 36 to 45, 47 to 110, 112 to 126 and the options type of lines 128 to 140; `type` becomes `export type` and `function isGroup` becomes `export function isGroup`)

```ts
// The session manager's public type, its options, and the records and constants its modules share. No state.
import type { AgentChatSummary } from "../../../shared/custom-agents.js";
import type { InstructionKind } from "../../../shared/instruction-draft.js";
import type {
  AgentMode,
  ChatStateName,
  FlowEvent,
  Message,
  PendingQuestion,
  RepoListItem,
  Settings,
  Theme,
} from "../../../shared/ipc.js";
import type { Answers, AskUser } from "../../../shared/questions.js";
import type { InstructionIndex } from "../../instructions/instruction-index.js";
import type { RulesSkills } from "../../instructions/rules-skills-service.js";
import type { AgentRepoStore } from "../../store/agent-repo-store.js";
import type { CustomAgentStore } from "../../store/agent-store.js";
import type { RepoRecord, SettingsStore } from "../../store/settings-store.js";
import type {
  WorktreeMember,
  WorktreeRecord,
  WorktreeStore,
} from "../../store/worktree-store.js";
import type { AgentService } from "../agent/types.js";
import type { GroupLayout } from "../prompt.js";
import type { Delegates } from "../tools/types.js";

/** Agent chats and builder chats never report dirty rules: the marker is per workspace root and is shared with the default chat. */
export const NO_DIRTY: Pick<RulesSkills, "seenDirty" | "clearDirty"> = {
  seenDirty: () => 0,
  clearDirty: () => {},
};

export const EMPTY_CHAT = { agentId: null, messages: [], contextTokens: null };

/** The chain of calls is at most this many chats long, the first caller included. */
export const MAX_CALL_DEPTH = 4;

/** At most this many builder chats are open at once. */
export const MAX_BUILDERS = 4;

export type SessionManager = {
  view(): Settings;
  save(partial: {
    folder?: string;
    model?: string;
    mode?: AgentMode;
    theme?: Theme;
  }): Promise<Settings>;
  setKey(key: string): Promise<void>;
  clearKey(): Promise<void>;
  listModels(): Promise<{ id: string; label: string }[]>;
  repos(): RepoListItem[];
  send(
    repo: string,
    text: string,
  ): Promise<{
    runId: string;
    userMessageId: string;
    agentMessageId: string;
    restored: boolean;
  }>;
  stop(repo: string): Promise<void>;
  reset(repo: string): Promise<void>;
  branches(
    repo: string,
  ): Promise<{
    head: string | null;
    branches: { name: string; checkedOut: boolean }[];
  }>;
  addWorktree(
    repo: string,
    branch: string,
    create: boolean,
    options?: {
      base?: "head" | "default";
      reuse?: boolean;
      fromAgent?: boolean;
    },
  ): Promise<{ name: string; label: string }>;
  /** Creates one worktree per repo on a new branch cut from each repo's fetched default branch. Fails with nothing left behind. */
  addWorktreeGroup(
    repos: string[],
    branch: string,
  ): Promise<{ name: string; label: string }>;
  addInPlaceGroup(
    repos: string[],
    fromAgent?: boolean,
  ): Promise<{ name: string; label: string }>;
  removeWorktree(repo: string): Promise<void>;
  cleanupScan(): Promise<{
    candidates: { id: string; label: string; hasHistory: boolean }[];
  }>;
  cleanup(
    ids: string[],
  ): Promise<{ removed: string[]; kept: { id: string; reason: string }[] }>;
  startAgent(agentId: string): { name: string; label: string };
  /** Sends into one repo's existing chat and resolves with that agent's reply. Custom agent chats call this through run_repo. */
  runRepoChat(
    repo: string,
    prompt: string,
    callerName?: string,
    branch?: string,
  ): Promise<string>;
  /** Opens a new chat of a custom agent, sends into it, waits, and resolves with its reply. Every chat calls this through ask_agent. The new chat stays open. */
  runAgentChat(
    callerName: string,
    agentName: string,
    prompt: string,
  ): Promise<string>;
  /** Makes an in-place chat, or a group worktree when branch is set, sends the task into its chat, waits, and resolves with its id and reply. Custom agent chats call this through run_group. The chat stays open. */
  runGroupChat(
    callerName: string,
    repos: string[],
    branch: string | null,
    prompt: string,
  ): Promise<string>;
  /** Removes a group that run_group made. Refused while it runs and while any copy is dirty. The branches stay. */
  removeGroupChat(group: string): Promise<string>;
  /** Removes a single worktree that run_repo made with a branch. Refused while it runs and while the checkout is dirty. The branch stays. */
  removeWorktreeChat(worktree: string): Promise<string>;
  /** Erases the conversation of a repo chat that run_repo reached from an agent chat. Refused while it runs. */
  clearRepoChat(repo: string): Promise<string>;
  /** Opens a builder chat for one repo. It has no row and is gone when it is discarded or the app closes. */
  startBuilder(repo: string, kind: InstructionKind): { name: string };
  /** Stops a builder chat and deletes its file. Closing one that is already gone is fine. */
  discardBuilder(name: string): Promise<void>;
  /** Sets the model one builder chat uses from its next message. `conflict` while it is busy, `not_found` when it is closed. */
  setBuilderModel(name: string, model: string): void;
  /** Hides the row and keeps the conversation. Deletes it for good when the agent no longer exists. */
  closeAgentChat(name: string): Promise<void>;
  /** Brings a closed chat back into the left menu. */
  reopenAgentChat(name: string): { name: string; label: string };
  /** Deletes a closed chat for good. */
  deleteAgentChat(name: string): Promise<void>;
  /** The Past chats list of one agent in the current workspace folder, newest first. */
  agentChats(agentId: string): AgentChatSummary[];
  /** Deletes the agent, its memory, and its closed chats. Chats still in the menu stay. */
  deleteAgent(agentId: string): void;
  history(repo: string): { messages: Message[]; contextTokens: number | null };
  state(repo: string): {
    state: ChatStateName;
    runId?: string;
    instructionsPending: boolean;
    pendingQuestion?: PendingQuestion;
  };
  answer(repo: string, questionId: string, answers: Answers): void;
  skip(repo: string, questionId: string): void;
  repoPath(repo: string): string;
  /** Extra file-lookup owners for a worktree chat. Empty for every other chat. */
  chatCheckouts(name: string): { name: string; path: string }[];
  /** The workspace root (real path) and its repos, for a path lookup across repos. */
  workspace(): { root: string; repos: RepoRecord[] };
  shutdown(): Promise<void>;
  isShuttingDown(): boolean;
};

/** A builder chat is not a repo. It works for one repo folder and lives until the editor closes it. */
export type BuilderRecord = {
  repoPath: string;
  root: string;
  kind: InstructionKind;
  /** null means the app model. */ model: string | null;
};

/** A worktree record that covers several repos. */
export type GroupRecord = WorktreeRecord & { members: WorktreeMember[] };

/** What `resolve` returns: the repo record, plus the layout when the chat is a group. */
export type Resolved = RepoRecord & { group?: GroupLayout };

export function isGroup(record: WorktreeRecord): record is GroupRecord {
  return record.members !== undefined;
}

export type ManagerOptions = {
  store: SettingsStore;
  worktrees: WorktreeStore;
  agentRepos?: AgentRepoStore;
  files: Pick<RulesSkills, "seenDirty" | "clearDirty">;
  emit: (event: FlowEvent) => void;
  listModels(apiKey: string): Promise<{ id: string; label: string }[]>;
  // A function of one argument still fits, so index.ts and the existing checks stay as they are.
  createAgents(ask: AskUser, delegates?: Delegates): AgentService;
  customAgents?: CustomAgentStore;
  /** Builds the workspace's instruction index for repo prompts. */
  index?: (root: string) => InstructionIndex;
};
```

`PAST_CHATS_MAX` is not imported here. `agent-chats.ts` imports it, because `agentChats` (old line 1635) uses it.

`src/main/chat/manager/api.ts` (new, full file). One explicit type per module, so `ctx.fn` has real signatures and no file has to import another module to type it.

```ts
// The functions each manager module owns, as types. context.ts joins them into ctx.fn.
// Keeping them here (and not inferred from the factories) means no module imports another module.
import type { AgentChatSummary } from "../../../shared/custom-agents.js";
import type {
  InstructionDraft,
  InstructionKind,
} from "../../../shared/instruction-draft.js";
import type { Answers } from "../../../shared/questions.js";
import type {
  AgentMode,
  ChatStateName,
  Message,
  PendingQuestion,
  RepoListItem,
  Settings,
  Theme,
} from "../../../shared/ipc.js";
import type {
  AgentChatRecord,
  CustomAgentStore,
} from "../../store/agent-store.js";
import type { RepoRecord } from "../../store/settings-store.js";
import type { WorktreeRecord } from "../../store/worktree-store.js";
import type { GroupLayout } from "../prompt.js";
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
  view(): Settings;
  save(partial: {
    folder?: string;
    model?: string;
    mode?: AgentMode;
    theme?: Theme;
  }): Promise<Settings>;
  setKey(key: string): Promise<void>;
  clearKey(): Promise<void>;
  listModels(): Promise<{ id: string; label: string }[]>;
};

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
  builderRecord(name: string): BuilderRecord;
  builderBinding(name: string, record: BuilderRecord): AgentBinding;
  publishDraft(name: string, draft: InstructionDraft): void;
  freshBuilderId(): string;
  startBuilder(repo: string, kind: InstructionKind): { name: string };
  discardBuilder(name: string): Promise<void>;
  setBuilderModel(name: string, model: string): void;
  dropBuilderFiles(): void;
};

export type AgentChatsApi = {
  agentBinding(name: string, root: string): AgentBinding;
  callChain(
    agents: CustomAgentStore,
    from: string,
  ): { agentIds: string[]; depth: number };
  releaseCaller(name: string): void;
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

export type WorktreeOpsApi = {
  branches(
    name: string,
  ): Promise<{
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
  cleanupScan(): Promise<{
    candidates: { id: string; label: string; hasHistory: boolean }[];
  }>;
  isUnchanged(record: WorktreeRecord): Promise<boolean>;
  cleanup(
    ids: string[],
  ): Promise<{ removed: string[]; kept: { id: string; reason: string }[] }>;
};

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
  SessionsApi &
  ChatOpsApi &
  WorktreeOpsApi &
  GroupOpsApi &
  CleanupApi &
  DelegationApi;
```

Each signature above was copied from the old function. Keep it that way: if a moved body needs a different one, fix `api.ts` and the caller together, never the behavior.

`src/main/chat/manager/context.ts` (new, full file)

```ts
// The state every manager module shares, and the table of functions they call across modules.
import type { RepoSession } from "../session/session-types.js";
import { createMemoryAgentRepoStore } from "../../store/agent-repo-store.js";
import type { Bound } from "./api.js";
import type { BuilderRecord, ManagerOptions } from "./types.js";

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

/**
 * What one module sees: the shared state, and only the functions of other modules it calls.
 * dependency-cruiser cannot see a call through `fn`, so the key list is what keeps "who calls whom" true.
 */
export type Ctx<K extends keyof Bound> = Omit<ManagerContext, "fn"> & {
  readonly fn: Pick<Bound, K>;
};

export function createContext(options: ManagerOptions): ManagerContext {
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
    // The one cast: the table starts empty and session-manager.ts fills every key before the manager is returned.
    fn: {} as Bound,
  };
}
```

`src/main/chat/manager/text.ts` (new, full file; moves old lines 1719 to 1741)

```ts
// Small pure helpers for what a delegated chat says back. No state.
import { DELEGATE_PROMPT_MAX } from "../../../shared/ipc.js";
import { SessionError } from "../session/session-error.js";
import type { RunSettlement } from "../session/session-types.js";

export function delegatedText(prompt: string, what: string): string {
  const text = prompt.trim();
  if (text === "")
    throw new SessionError(
      "invalid_input",
      `Write a message for the ${what}.`,
      false,
    );
  if (text.length > DELEGATE_PROMPT_MAX) {
    throw new SessionError(
      "invalid_input",
      `Use at most ${DELEGATE_PROMPT_MAX} characters.`,
      false,
    );
  }
  return text;
}

export function settledReply(
  settled: RunSettlement,
  what: "repo" | "agent",
): string {
  const rest =
    what === "repo"
      ? "The repo chat has the rest."
      : "The agent's chat has the rest.";
  const failed = what === "repo" ? "The repo chat failed" : "The agent failed";
  const stopped =
    what === "repo" ? "The repo chat was stopped." : "The agent was stopped.";
  const body =
    settled.text.length > 20_000
      ? `${settled.text.slice(0, 20_000)}\n… ${rest}`
      : settled.text;
  if (settled.status === "error")
    throw new SessionError("agent_error", settled.message ?? failed, false);
  if (settled.status === "stopped")
    return body === "" ? stopped : `${body}\n\n${stopped}`;
  return body;
}
```

`errorText` is no longer copied: import it from `../session/session-error.js` in every manager module that used the old local one.

`src/main/chat/manager/locks.ts` (new, full file; moves old lines 151 to 223 except `labelOf`)

```ts
// Which chats may run at once: busy counts, and the repo-path claims that stop two chats from editing one checkout.
import { isAgentChatId } from "../../../shared/custom-agents.js";
import { isBuilderId } from "../../../shared/instruction-draft.js";
import { inUseMessage, isWorktreeId } from "../../../shared/ipc.js";
import { SessionError } from "../session/session-error.js";
import type { LocksApi } from "./api.js";
import type { Ctx } from "./context.js";

export function createLocks(ctx: Ctx<"labelOf" | "workspaceRepo">): LocksApi {
  const { worktrees, sessions, reserved, fn } = ctx;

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
      return [fn.workspaceRepo(name).path];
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
      if (overlaps(claims, claimsOf(other))) return fn.labelOf(other);
    }
    for (const [other, held] of reserved) {
      if (other === name) continue;
      if (overlaps(claims, held)) return fn.labelOf(other);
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

Keep `reserved` as the same `Map` the context holds, and never copy it. The reservation order in `send` (check, `reserved.set`, cap check, `finally` delete) must stay exactly as in the old file.

`src/main/chat/manager/settings-ops.ts` (new, full file; moves old lines 708 to 753)

```ts
// Settings, the key, and the model list. A change that can break a running agent waits until none is busy.
import { SessionError, errorText } from "../session/session-error.js";
import { AgentCallError } from "../agent/errors.js";
import type { AgentMode, Settings, Theme } from "../../../shared/ipc.js";
import type { SettingsApi } from "./api.js";
import type { Ctx } from "./context.js";

export function createSettingsOps(
  ctx: Ctx<"anyBusy" | "disposeAll">,
): SettingsApi {
  const { store, options, fn } = ctx;

  function view(): Settings {
    return store.view();
  }

  async function save(partial: {
    folder?: string;
    model?: string;
    mode?: AgentMode;
    theme?: Theme;
  }): Promise<Settings> {
    if (
      (partial.folder !== undefined ||
        partial.model !== undefined ||
        partial.mode !== undefined) &&
      fn.anyBusy()
    ) {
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
    if (next.folder !== previous) await fn.disposeAll();
    return next;
  }

  async function setKey(key: string): Promise<void> {
    if (fn.anyBusy())
      throw new SessionError(
        "conflict",
        "Wait for every running agent to finish",
        false,
      );
    try {
      store.setKey(key);
    } catch (error) {
      throw new SessionError("io_error", errorText(error), false);
    }
    await fn.disposeAll();
  }

  async function clearKey(): Promise<void> {
    if (fn.anyBusy())
      throw new SessionError(
        "conflict",
        "Wait for every running agent to finish",
        false,
      );
    store.clearKey();
    await fn.disposeAll();
  }

  async function listModels(): Promise<{ id: string; label: string }[]> {
    const key = store.readKey();
    if (key === null)
      throw new SessionError("auth", "Save a Cursor key first", false);
    try {
      return await options.listModels(key);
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

`src/main/chat/manager/chat-ops.ts` (new, full file; moves old lines 823 to 898 and 1645 to 1665)

```ts
// Send, stop, reset, answer, skip, and the shutdown of every session.
import { isAgentChatId } from "../../../shared/custom-agents.js";
import { isBuilderId } from "../../../shared/instruction-draft.js";
import {
  BUSY_CAP_MESSAGE,
  MAX_BUSY_REPOS,
  inUseMessage,
  isWorktreeId,
  type ChatStateName,
  type Message,
  type PendingQuestion,
} from "../../../shared/ipc.js";
import type { Answers } from "../../../shared/questions.js";
import { SessionError, errorText } from "../session/session-error.js";
import type { ChatOpsApi } from "./api.js";
import type { Ctx } from "./context.js";
import { EMPTY_CHAT } from "./types.js";

type ChatOpsCalls =
  | "agentRecord"
  | "busyCount"
  | "claimsOf"
  | "dropBuilderFiles"
  | "existing"
  | "firstLockedMember"
  | "hasOwnChat"
  | "lockedBy"
  | "releaseCaller"
  | "resolve"
  | "sessionFor"
  | "workspaceRoot";

export function createChatOps(ctx: Ctx<ChatOpsCalls>): ChatOpsApi {
  const { store, files, agentRepos, sessions, reserved, flags, fn } = ctx;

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
    if (flags.shuttingDown)
      throw new SessionError("not_ready", "The app is closing", false);
    if (isAgentChatId(name) && fn.agentRecord(name).archived) {
      throw new SessionError("conflict", "That chat is closed", false);
    }
    const session = await fn.sessionFor(name);
    const claims = fn.claimsOf(name);
    const holder = fn.lockedBy(name, claims);
    if (holder !== null) {
      const member =
        claims.length === 1 && !isWorktreeId(name)
          ? name
          : (fn.firstLockedMember(name, claims) ?? holder);
      throw new SessionError("conflict", inUseMessage(member, holder), false);
    }
    reserved.set(name, claims);
    try {
      if (!session.isBusy() && fn.busyCount() >= MAX_BUSY_REPOS) {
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
    fn.releaseCaller(name);
  }

  async function reset(name: string): Promise<void> {
    const session = fn.existing(name);
    if (session) {
      await session.reset();
    } else {
      const repo = fn.resolve(name);
      const chatId = fn.hasOwnChat(name) ? name : undefined;
      try {
        store.writeChat(repo.path, EMPTY_CHAT, chatId);
      } catch (error) {
        throw new SessionError("io_error", errorText(error), false);
      }
    }
    forgetReachedRepo(name);
  }

  /** A workspace repo chat that was erased is no longer one run_repo reached. Worktree and agent ids are not in that list. */
  function forgetReachedRepo(name: string): void {
    if (isWorktreeId(name) || isAgentChatId(name) || isBuilderId(name)) return;
    try {
      agentRepos.remove(fn.workspaceRoot(), name);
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
    for (const name of sessions.keys()) fn.releaseCaller(name);
    const closing = [...sessions.values()].map((session) => session.shutdown());
    await Promise.race([
      Promise.all(closing),
      new Promise<void>((resolvePromise) => setTimeout(resolvePromise, 3_000)),
    ]);
    fn.dropBuilderFiles();
  }

  return {
    history,
    state,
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

Nine more modules are moved the same way. Each one below is the real code: the old line ranges pasted unchanged, `fn.` added to the calls the table lists, `shuttingDown` replaced by `flags.shuttingDown`, and the imports the moved code needs. The imports of `../prompt.js` and `../agent-prompt.js` are the old paths on purpose: Step 7 moves those two files and edits these lines. The code in this step was applied to a scratch copy of the tree and checked: `tsc` reports no new error, and every `check:*` script gives the same result as on `main`.

`src/main/chat/manager/resolve.ts` (new, full file; moves old lines 225 to 251, 263 to 270, 490 to 503, 514 to 545, 547 to 597 and 613 to 633)

```ts
import { randomBytes } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import { isAgentChatId } from "../../../shared/custom-agents.js";
import { isBuilderId } from "../../../shared/instruction-draft.js";
import { isWorktreeId } from "../../../shared/ipc.js";
import type { GroupLayout } from "../prompt.js";
import { errorText, SessionError } from "../session/session-error.js";
import { WorktreeError } from "../../git/worktrees.js";
import type { CustomAgentStore } from "../../store/agent-store.js";
import type { RepoRecord } from "../../store/settings-store.js";
import { isGroup, type GroupRecord, type Resolved } from "./types.js";
import type { ResolveApi } from "./api.js";
import type { Ctx } from "./context.js";

export function createResolve(ctx: Ctx<"builderRecord">): ResolveApi {
  const { options, store, worktrees, fn } = ctx;

  function chosenFolder(): string {
    const current = store.view();
    if (current.folder === null)
      throw new SessionError("not_ready", "Choose a folder first", false);
    if (current.folderMissing)
      throw new SessionError("not_ready", "That folder is missing.", false);
    return current.folder;
  }

  function workspaceRepo(name: string): RepoRecord {
    const found = store
      .listRepos(chosenFolder())
      .find((repo) => repo.name === name);
    if (found === undefined)
      throw new SessionError("not_found", "Unknown repo", false);
    return found;
  }

  function requireAgents(): CustomAgentStore {
    if (options.customAgents === undefined) {
      throw new SessionError(
        "not_found",
        "Custom agents are not available",
        false,
      );
    }
    return options.customAgents;
  }

  function workspaceRoot(): string {
    const current = store.view();
    if (current.folder === null || current.folderMissing) {
      throw new SessionError(
        "not_ready",
        "Choose a workspace folder first",
        false,
      );
    }
    return realpathSync(current.folder);
  }

  function agentChatPath(name: string): string {
    const record = requireAgents().getChat(name);
    const root = workspaceRoot();
    if (record === null || record.folder !== root) {
      throw new SessionError("not_found", "That chat is gone", false);
    }
    return root;
  }

  function scannedParent(
    scanned: readonly RepoRecord[],
    name: string,
    repoPath: string,
  ): RepoRecord | undefined {
    return scanned.find((repo) => repo.name === name && repo.path === repoPath);
  }

  /** Every member's parent repo, or undefined when one of them is not in the current workspace. */
  function groupParents(
    record: GroupRecord,
    scanned: readonly RepoRecord[],
  ): RepoRecord[] | undefined {
    const parents: RepoRecord[] = [];
    for (const member of record.members) {
      const parent = scannedParent(
        scanned,
        member.parentName,
        member.parentPath,
      );
      if (parent === undefined) return undefined;
      parents.push(parent);
    }
    return parents;
  }

  function groupFoldersExist(record: GroupRecord): boolean {
    return (
      isDirectory(record.path) &&
      record.members.every((member) => isDirectory(member.path))
    );
  }

  function groupLabel(parents: readonly RepoRecord[], branch: string): string {
    const text = `${parents.map(repoLabel).join(" + ")} · ${branch}`;
    return text.length <= 300 ? text : `${text.slice(0, 299)}…`;
  }

  function layoutOf(record: GroupRecord): GroupLayout {
    return {
      folder: record.path,
      branch: record.branch,
      ...(record.inPlace === true ? { inPlace: true as const } : {}),
      members: record.members.map((member) => ({
        name: member.parentName,
        dir: member.path,
        base: member.base ?? "",
      })),
    };
  }

  function inPlaceLabel(parents: readonly RepoRecord[]): string {
    const text = parents.map(repoLabel).join(" + ");
    return text.length <= 300 ? text : `${text.slice(0, 299)}…`;
  }

  /** `asSession`, with the repo in front so the dialog says which one failed. */
  function forRepo(label: string, error: unknown): SessionError {
    const failure = asSession(error);
    return new SessionError(
      failure.code,
      `${label}: ${failure.message}`,
      false,
    );
  }

  function resolve(name: string): Resolved {
    if (isBuilderId(name))
      return { name, path: fn.builderRecord(name).repoPath };
    if (isAgentChatId(name)) return { name, path: agentChatPath(name) };
    const scanned = store
      .listRepos(chosenFolder())
      .find((repo) => repo.name === name);
    if (scanned !== undefined) return scanned;
    if (!isWorktreeId(name))
      throw new SessionError("not_found", "Unknown repo", false);
    const record = worktrees.get(name);
    if (record === null)
      throw new SessionError("not_found", "Unknown repo", false);
    const workspace = store.listRepos(chosenFolder());
    if (isGroup(record)) {
      if (groupParents(record, workspace) === undefined)
        throw new SessionError("not_found", "Unknown repo", false);
      if (!groupFoldersExist(record)) {
        worktrees.remove(name);
        throw new SessionError("not_found", "That worktree is missing.", false);
      }
      return { name: record.id, path: record.path, group: layoutOf(record) };
    }
    const parent = scannedParent(
      workspace,
      record.parentName,
      record.parentPath,
    );
    if (parent === undefined)
      throw new SessionError("not_found", "Unknown repo", false);
    if (!isDirectory(record.path)) {
      worktrees.remove(name);
      throw new SessionError("not_found", "That worktree is missing.", false);
    }
    return { name: record.id, path: record.path };
  }

  function chatCheckouts(name: string): { name: string; path: string }[] {
    if (!isWorktreeId(name)) return [];
    const record = worktrees.get(name);
    if (record === null || record.inPlace === true) return [];
    return [{ name: record.id, path: record.path }];
  }

  function parentOf(name: string): RepoRecord {
    if (!isWorktreeId(name)) return workspaceRepo(name);
    const record = worktrees.get(name);
    if (record === null)
      throw new SessionError("not_found", "Unknown repo", false);
    if (isGroup(record)) {
      throw new SessionError(
        "invalid_input",
        "This chat covers several repos. Open one repo chat to use its branches.",
        false,
      );
    }
    return workspaceRepo(record.parentName);
  }

  function repoLabel(repo: RepoRecord): string {
    return repo.name === "." ? path.basename(repo.path) : repo.name;
  }

  function worktreeLabel(
    parent: RepoRecord,
    branch: string,
    many: boolean,
  ): string {
    if (!many) return branch;
    return `${repoLabel(parent)} · ${branch}`;
  }

  function freshId(): string {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const id = `wt_${randomBytes(4).toString("hex")}`;
      if (worktrees.get(id) === null) return id;
    }
    throw new SessionError(
      "io_error",
      "Could not choose a worktree id.",
      false,
    );
  }

  function isDirectory(folder: string): boolean {
    try {
      return statSync(folder).isDirectory();
    } catch {
      return false;
    }
  }

  function asSession(error: unknown): SessionError {
    if (error instanceof SessionError) return error;
    if (error instanceof WorktreeError)
      return new SessionError(error.code, error.message, false);
    return new SessionError("io_error", errorText(error), false);
  }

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
    parentOf,
    repoLabel,
    worktreeLabel,
    freshId,
    isDirectory,
    asSession,
  };
}
```

`src/main/chat/manager/repo-list.ts` (new, full file; moves old lines 182 to 185, 385 to 399, 599 to 611 and 755 to 821)

```ts
import { isAgentChatId } from "../../../shared/custom-agents.js";
import { isBuilderId } from "../../../shared/instruction-draft.js";
import type { RepoListItem } from "../../../shared/ipc.js";
import {
  AgentStoreError,
  type CustomAgentStore,
} from "../../store/agent-store.js";
import type { RepoRecord } from "../../store/settings-store.js";
import { isGroup } from "./types.js";
import type { RepoListApi } from "./api.js";
import type { Ctx } from "./context.js";

type RepoListCalls =
  | "groupFoldersExist"
  | "groupLabel"
  | "groupParents"
  | "inPlaceLabel"
  | "isDirectory"
  | "repoLabel"
  | "scannedParent"
  | "workspaceRoot"
  | "worktreeLabel";

export function createRepoList(ctx: Ctx<RepoListCalls>): RepoListApi {
  const { options, store, worktrees, sessions, fn } = ctx;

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
      label: fn.repoLabel(repo),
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
        const parents = fn.groupParents(record, scanned);
        if (parents === undefined) continue;
        if (!fn.groupFoldersExist(record)) {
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
              ? fn.inPlaceLabel(parents)
              : fn.groupLabel(parents, record.branch),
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
      const parent = fn.scannedParent(
        scanned,
        record.parentName,
        record.parentPath,
      );
      if (parent === undefined) continue;
      if (!fn.isDirectory(record.path)) {
        worktrees.remove(record.id);
        continue;
      }
      const session = sessions.get(record.id);
      const live =
        session && session.path() === record.path ? session.state() : null;
      rows.push({
        name: record.id,
        label: fn.worktreeLabel(parent, record.branch, many),
        worktree: true,
        parent: parent.name,
        state: live?.state ?? (current.setupComplete ? "ready" : "needsSetup"),
        pendingQuestion: live?.pendingQuestion !== undefined,
        hasHistory: store.hasChatHistory(record.path),
      });
    }
    const customAgents = options.customAgents;
    if (customAgents !== undefined) {
      const root = fn.workspaceRoot();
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

`src/main/chat/manager/builders.ts` (new, full file; moves old lines 312 to 383)

```ts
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
import type { BuildersApi } from "./api.js";
import type { Ctx } from "./context.js";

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
    const target = fn.resolve(repo);
    const name = freshBuilderId();
    builders.set(name, {
      repoPath: target.path,
      root: fn.workspaceRoot(),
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
    const record = builderRecord(name);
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
    builderRecord,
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

`src/main/chat/manager/agent-chats.ts` (new, full file; moves old lines 272 to 310, 401 to 488, 1317 to 1322 and 1598 to 1643)

```ts
import {
  isAgentChatId,
  PAST_CHATS_MAX,
  type AgentChatSummary,
} from "../../../shared/custom-agents.js";
import { isWorktreeId, type Message } from "../../../shared/ipc.js";
import { buildAgentPrompt } from "../agent-prompt.js";
import { SessionError } from "../session/session-error.js";
import type { AgentBinding } from "../session/session-types.js";
import {
  AgentStoreError,
  type AgentChatRecord,
  type CustomAgentStore,
} from "../../store/agent-store.js";
import type { AgentChatsApi } from "./api.js";
import type { Ctx } from "./context.js";

export function createAgentChats(
  ctx: Ctx<"history" | "requireAgents" | "workspaceRoot">,
): AgentChatsApi {
  const { store, sessions, calledBy, fn } = ctx;

  function agentBinding(name: string, root: string): AgentBinding {
    const agents = fn.requireAgents();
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

  /** The caller stopped or was disposed, so it is no longer waiting on anyone. */
  function releaseCaller(name: string): void {
    for (const [callee, caller] of calledBy) {
      if (caller === name) calledBy.delete(callee);
    }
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
    const record = fn.requireAgents().getChat(name);
    if (record === null || record.folder !== fn.workspaceRoot()) {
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
    const talk = fn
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
    const agents = fn.requireAgents();
    const root = fn.workspaceRoot();
    const record = agents.addChat(agentId, root);
    return { name: record.id, label: agents.chatLabel(record) };
  }

  async function closeAgentChat(name: string): Promise<void> {
    const agents = fn.requireAgents();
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
    const agents = fn.requireAgents();
    agentRecord(name);
    const record = agents.setChatClosed(name, false);
    return { name: record.id, label: agents.chatLabel(record) };
  }

  async function deleteAgentChat(name: string): Promise<void> {
    const agents = fn.requireAgents();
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
    const agents = fn.requireAgents();
    agents.read(agentId); // not_found when the agent was deleted
    const root = fn.workspaceRoot();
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
    const agents = fn.requireAgents();
    const closed = agents.chatsOf(agentId).filter((record) => record.archived);
    agents.remove(agentId); // not_found when it is already gone, before anything else is deleted
    for (const record of closed) discardAgentChat(agents, record);
  }

  return {
    agentBinding,
    callChain,
    releaseCaller,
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

`src/main/chat/manager/sessions.ts` (new, full file; moves old lines 253 to 261, 505 to 512 and 635 to 706)

```ts
import { isAgentChatId } from "../../../shared/custom-agents.js";
import { isBuilderId } from "../../../shared/instruction-draft.js";
import {
  QUESTION_CANCELLED,
  QuestionRejected,
  type AskUser,
} from "../../../shared/questions.js";
import { groupLines } from "../prompt.js";
import { createRepoSession } from "../session/chat-session.js";
import type { RepoSession } from "../session/session-types.js";
import type { Delegates } from "../tools/types.js";
import { sharedLines } from "../../instructions/instruction-index.js";
import { NO_DIRTY } from "./types.js";
import type { SessionsApi } from "./api.js";
import type { Ctx } from "./context.js";

type SessionsCalls =
  | "agentBinding"
  | "builderBinding"
  | "builderRecord"
  | "clearRepoChat"
  | "dropBuilderFiles"
  | "publishDraft"
  | "releaseCaller"
  | "removeGroupChat"
  | "removeWorktreeChat"
  | "resolve"
  | "runAgentChat"
  | "runGroupChat"
  | "runRepoChat"
  | "workspaceRoot";

export function createSessions(ctx: Ctx<SessionsCalls>): SessionsApi {
  const { options, store, files, emit, sessions, fn } = ctx;

  function sharedBlock(repoPath: string): string[] {
    if (options.index === undefined) return [];
    try {
      const root = fn.workspaceRoot();
      return root === repoPath ? [] : sharedLines(options.index(root));
    } catch {
      return [];
    }
  }

  /** Drops the live session of a chat. The caller has already decided the chat may stop. */
  async function disposeSession(name: string): Promise<void> {
    const session = sessions.get(name);
    sessions.delete(name);
    if (session === undefined) return;
    fn.releaseCaller(name);
    await session.dispose();
  }

  async function sessionFor(name: string): Promise<RepoSession> {
    const repo = fn.resolve(name);
    const current = sessions.get(repo.name);
    if (current && current.path() === repo.path) return current;
    if (current) {
      sessions.delete(repo.name);
      fn.releaseCaller(repo.name);
      await current.dispose();
    }
    const builder = isBuilderId(name);
    const agent = isAgentChatId(name)
      ? fn.agentBinding(name, repo.path)
      : builder
        ? fn.builderBinding(name, fn.builderRecord(name))
        : undefined;
    // Every chat can ask a custom agent. Only a custom agent chat can run a repo chat. A builder only proposes.
    const delegates: Delegates = builder
      ? { propose: (draft) => fn.publishDraft(name, draft) }
      : {
          runAgent: (agentName, prompt) =>
            fn.runAgentChat(name, agentName, prompt),
          ...(isAgentChatId(name)
            ? {
                runRepo: (repoName, prompt, branch) =>
                  fn.runRepoChat(repoName, prompt, name, branch),
                runGroup: (repos, branch, prompt) =>
                  fn.runGroupChat(name, repos, branch, prompt),
                removeWorktree: (id) => fn.removeWorktreeChat(id),
                removeGroup: (group) => fn.removeGroupChat(group),
                clearRepo: (repoName) => fn.clearRepoChat(repoName),
              }
            : {}),
        };
    const bridge: { ask: AskUser | null } = { ask: null };
    const agents = options.createAgents((request) => {
      const ask = bridge.ask;
      if (ask === null)
        return Promise.reject(
          new QuestionRejected("cancelled", QUESTION_CANCELLED),
        );
      return ask(request);
    }, delegates);
    const group = repo.group;
    const session = createRepoSession({
      repoName: repo.name,
      repoPath: repo.path,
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

`src/main/chat/manager/worktree-ops.ts` (new, full file; moves old lines 900 to 967 and 1140 to 1170)

```ts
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
import type { WorktreeOpsApi } from "./api.js";
import type { Ctx } from "./context.js";

type WorktreeOpsCalls =
  | "asSession"
  | "chosenFolder"
  | "disposeSession"
  | "freshId"
  | "isDirectory"
  | "parentOf"
  | "removeGroup"
  | "scannedParent"
  | "worktreeLabel";

export function createWorktreeOps(ctx: Ctx<WorktreeOpsCalls>): WorktreeOpsApi {
  const { store, worktrees, sessions, removing, flags, fn } = ctx;

  async function branches(
    name: string,
  ): Promise<{
    head: string | null;
    branches: { name: string; checkedOut: boolean }[];
  }> {
    const parent = fn.parentOf(name);
    try {
      return await listLocalBranches(parent.path);
    } catch (error) {
      throw fn.asSession(error);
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
    const parent = fn.parentOf(name);
    const scanned = store.listRepos(fn.chosenFolder());
    if (options.reuse === true) {
      const existing = worktrees
        .list()
        .find(
          (record) =>
            record.members === undefined &&
            record.parentPath === parent.path &&
            record.branch === branch &&
            (options.fromAgent !== true || record.fromAgent === true),
        );
      if (existing !== undefined && fn.isDirectory(existing.path)) {
        return {
          name: existing.id,
          label: fn.worktreeLabel(parent, branch, scanned.length > 1),
        };
      }
      if (existing !== undefined) worktrees.remove(existing.id);
    }
    const id = fn.freshId();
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
      throw fn.asSession(error);
    }
    let real: string;
    try {
      real = realpathSync(dest);
    } catch (error) {
      await deleteCheckout(parent.path, dest, undefined, worktrees.dir()).catch(
        () => undefined,
      );
      throw fn.asSession(error);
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
      throw fn.asSession(error);
    }
    return {
      name: id,
      label: fn.worktreeLabel(parent, branch, scanned.length > 1),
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
        await fn.removeGroup(record);
        return;
      }
      const parent = fn.scannedParent(
        store.listRepos(fn.chosenFolder()),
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
      await fn.disposeSession(name);
      try {
        await deleteCheckout(
          parent.path,
          record.path,
          undefined,
          worktrees.dir(),
        );
      } catch (error) {
        throw fn.asSession(error);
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

`src/main/chat/manager/group-ops.ts` (new, full file; moves old lines 969 to 1138 and 1233 to 1315)

```ts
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
import type { GroupOpsApi } from "./api.js";
import type { Ctx } from "./context.js";

type GroupOpsCalls =
  | "asSession"
  | "busyCount"
  | "chosenFolder"
  | "disposeSession"
  | "forRepo"
  | "freshId"
  | "groupLabel"
  | "groupParents"
  | "inPlaceLabel"
  | "isDirectory"
  | "refuseIfMembersLocked"
  | "repoLabel";

export function createGroupOps(ctx: Ctx<GroupOpsCalls>): GroupOpsApi {
  const { store, worktrees, sessions, flags, fn } = ctx;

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
    const scanned = store.listRepos(fn.chosenFolder());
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
          throw fn.forRepo(fn.repoLabel(parent), error);
        }
      }),
    );

    const id = fn.freshId();
    const groupDir = path.join(worktrees.dir(), id);
    try {
      mkdirSync(groupDir, { recursive: true });
    } catch (error) {
      throw fn.asSession(error);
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
        throw fn.forRepo(fn.repoLabel(plan.parent), outcome.reason);
      }
    }

    let real: string;
    try {
      real = realpathSync(groupDir);
    } catch (error) {
      await undoGroup(made, branch, groupDir);
      throw fn.asSession(error);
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
      throw fn.asSession(error);
    }
    return { name: id, label: fn.groupLabel(parents, branch) };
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
    const scanned = store.listRepos(fn.chosenFolder());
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
    fn.refuseIfMembersLocked(
      parents.map((parent) => parent.name),
      parents.map((parent) => parent.path),
    );
    if (fn.busyCount() >= MAX_BUSY_REPOS)
      throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
    const id = fn.freshId();
    const groupDir = path.join(worktrees.dir(), id);
    try {
      mkdirSync(groupDir, { recursive: true });
    } catch (error) {
      throw fn.asSession(error);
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
      throw fn.asSession(error);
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
      throw fn.asSession(error);
    }
    return { name: id, label: fn.inPlaceLabel(parents) };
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
    const scanned = store.listRepos(fn.chosenFolder());
    const parents = fn.groupParents(record, scanned);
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
      if (!fn.isDirectory(member.path)) continue;
      try {
        if (await hasChanges(member.path)) dirty.push(member.parentName);
      } catch (error) {
        throw fn.forRepo(member.parentName, error);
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
    await fn.disposeSession(record.id);

    const copies = record.members.map((member, index) => {
      const parent = parents[index];
      if (parent === undefined)
        throw new SessionError("not_found", "Unknown repo", false);
      return { member, parent };
    });
    let remaining = [...record.members];
    for (const [index, { member, parent }] of copies.entries()) {
      if (fn.isDirectory(member.path)) {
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
          throw fn.forRepo(member.parentName, error);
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
    const scanned = store.listRepos(fn.chosenFolder());
    if (fn.groupParents(record, scanned) === undefined)
      throw new SessionError("not_found", "Unknown repo", false);
    const session = sessions.get(record.id);
    if (session?.isBusy())
      throw new SessionError(
        "conflict",
        "Wait for the current message to finish",
        false,
      );
    await fn.disposeSession(record.id);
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

`src/main/chat/manager/cleanup-ops.ts` (new, full file; moves old lines 1172 to 1231)

```ts
import { commitsAhead, hasChanges } from "../../git/worktrees.js";
import type { WorktreeRecord } from "../../store/worktree-store.js";
import type { CleanupApi } from "./api.js";
import type { Ctx } from "./context.js";

export function createCleanupOps(
  ctx: Ctx<"asSession" | "isDirectory" | "removeWorktree" | "repos">,
): CleanupApi {
  const { worktrees, sessions, fn } = ctx;

  async function cleanupScan(): Promise<{
    candidates: { id: string; label: string; hasHistory: boolean }[];
  }> {
    const listed = fn.repos();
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
        if (!fn.isDirectory(member.path)) return false;
        if (await hasChanges(member.path)) return false;
        if (member.base === undefined) return false;
        if ((await commitsAhead(member.path, `origin/${member.base}`)) !== 0)
          return false;
      }
      return true;
    }
    if (!fn.isDirectory(record.path)) return false;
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
        await fn.removeWorktree(id);
        removed.push(id);
      } catch (error) {
        kept.push({ id, reason: fn.asSession(error).message });
      }
    }
    return { removed, kept };
  }

  return { cleanupScan, isUnchanged, cleanup };
}
```

`src/main/chat/manager/delegation.ts` (new, full file; moves old lines 1324 to 1596)

```ts
import {
  BranchNameSchema,
  BUSY_CAP_MESSAGE,
  busyRepoMessage,
  MAX_BUSY_REPOS,
} from "../../../shared/ipc.js";
import { SessionError } from "../session/session-error.js";
import { delegatedText, settledReply } from "./text.js";
import { MAX_CALL_DEPTH } from "./types.js";
import type { ChatOpsApi, DelegationApi } from "./api.js";
import type { Ctx } from "./context.js";

type DelegationCalls =
  | "addInPlaceGroup"
  | "addWorktree"
  | "addWorktreeGroup"
  | "asSession"
  | "askFrom"
  | "busyCount"
  | "callChain"
  | "discardAgentChat"
  | "labelOf"
  | "refuseIfMembersLocked"
  | "releaseCaller"
  | "removeWorktree"
  | "requireAgents"
  | "reset"
  | "send"
  | "workspaceRepo"
  | "workspaceRoot";

export function createDelegation(ctx: Ctx<DelegationCalls>): DelegationApi {
  const { options, worktrees, agentRepos, sessions, calledBy, fn } = ctx;

  async function runRepoChat(
    repo: string,
    prompt: string,
    callerName?: string,
    branch?: string,
  ): Promise<string> {
    const text = delegatedText(prompt, "repo");
    // listRepos names only. A worktree id or an agc_ id is not in that list, so this throws not_found
    // before send, which would otherwise accept a worktree.
    const record = fn.workspaceRepo(repo);
    if (branch !== undefined) {
      const parsed = BranchNameSchema.safeParse(branch);
      if (!parsed.success)
        throw new SessionError("invalid_input", "Bad branch", false);
      if (fn.busyCount() >= MAX_BUSY_REPOS)
        throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
      const made = await fn.addWorktree(repo, parsed.data, true, {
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
        const started = await fn.send(made.name, text);
        const session = sessions.get(made.name);
        if (session === undefined)
          throw new SessionError("not_ready", "That chat is gone", false);
        const settled = session.whenSettled(started.runId);
        const watch = setInterval(() => {
          if (session.state().state !== "awaitingAnswer") return;
          const caller =
            callerName === undefined ? undefined : sessions.get(callerName);
          const tool = caller?.lastTool() ?? null;
          if (callerName === undefined || tool === null) return;
          options.emit({
            type: "chat.tool",
            repo: callerName,
            runId: tool.runId,
            toolCallId: tool.toolCallId,
            name: tool.name,
            status: "running",
            summary: `waiting for your answer in ${fn.labelOf(made.name)}`,
          });
        }, 500);
        let reply: string;
        try {
          reply = settledReply(await settled, "repo");
        } finally {
          clearInterval(watch);
        }
        return `Worktree chat ${made.name} (${made.label}).\n\n${reply}`;
      } catch (error) {
        const failure = fn.asSession(error);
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
      const started = await fn.send(record.name, text);
      if (callerName !== undefined) {
        try {
          agentRepos.add(fn.workspaceRoot(), record.name);
        } catch {
          // The send was accepted. The reply still goes back. A later clear_repo_chat refuses until the mark is saved.
        }
      }
      const session = sessions.get(record.name);
      if (session === undefined)
        throw new SessionError("not_ready", "That chat is gone", false);
      const settled = session.whenSettled(started.runId);
      const watch = setInterval(() => {
        if (session.state().state !== "awaitingAnswer") return;
        const caller =
          callerName === undefined ? undefined : sessions.get(callerName);
        const tool = caller?.lastTool() ?? null;
        if (callerName === undefined || tool === null) return;
        options.emit({
          type: "chat.tool",
          repo: callerName,
          runId: tool.runId,
          toolCallId: tool.toolCallId,
          name: tool.name,
          status: "running",
          summary: `waiting for your answer in ${fn.labelOf(record.name)}`,
        });
      }, 500);
      try {
        return settledReply(await settled, "repo");
      } finally {
        clearInterval(watch);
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
    const agents = fn.requireAgents();
    const root = fn.workspaceRoot();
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
    const chain = fn.callChain(agents, callerName);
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
        started = await fn.send(
          record.id,
          fn.askFrom(agents, callerName, text),
        );
      } catch (error) {
        // Refused or failed before the run was accepted (the cap, a missing key, a failed send).
        // send may already have written the user message and left an idle session. Drop both.
        const live = sessions.get(record.id);
        if (live !== undefined) {
          sessions.delete(record.id);
          fn.releaseCaller(record.id);
          await live.dispose().catch(() => undefined);
        }
        fn.discardAgentChat(agents, record);
        // The record was visible to fn.repos() from addChat until now. Reload so that row does not stay.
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
    if (fn.busyCount() >= MAX_BUSY_REPOS)
      throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
    if (branch === null) {
      try {
        fn.refuseIfMembersLocked(
          repos,
          repos.map((name) => fn.workspaceRepo(name).path),
        );
      } catch (error) {
        const failure = fn.asSession(error);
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
        ? await fn.addInPlaceGroup(repos, true)
        : await fn.addWorktreeGroup(repos, branch, true);
    // The record is saved and the row is in flow:repos.list. Tell the window to reload the list.
    options.emit({ type: "chat.opened", repo: made.name });
    // So the ask_agent chain and loop checks see the group chat while this call waits.
    calledBy.set(made.name, callerName);
    try {
      // If this is refused (the cap filled in between), the group stays as a normal row. Nothing is deleted.
      const started = await fn.send(made.name, text);
      const session = sessions.get(made.name);
      if (session === undefined)
        throw new SessionError("not_ready", "That chat is gone", false);
      const settled = session.whenSettled(started.runId);
      const watch = setInterval(() => {
        if (session.state().state !== "awaitingAnswer") return;
        const caller =
          callerName === undefined ? undefined : sessions.get(callerName);
        const tool = caller?.lastTool() ?? null;
        if (callerName === undefined || tool === null) return;
        options.emit({
          type: "chat.tool",
          repo: callerName,
          runId: tool.runId,
          toolCallId: tool.toolCallId,
          name: tool.name,
          status: "running",
          summary: `waiting for your answer in ${fn.labelOf(made.name)}`,
        });
      }, 500);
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
      const failure = fn.asSession(error);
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
    await fn.removeWorktree(id);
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
    await fn.removeWorktree(id);
    options.emit({ type: "chat.removed", repo: id });
    return `Worktree chat ${id} removed. The branch "${record.branch}" and its commits stay.`;
  }

  async function clearRepoChat(repo: string): Promise<string> {
    // listRepos names only. A worktree id or an agc_ id is not in that list, so it fails with not_found.
    const record = fn.workspaceRepo(repo.trim());
    const root = fn.workspaceRoot();
    if (!agentRepos.has(root, record.name)) {
      throw new SessionError(
        "not_found",
        `You have not sent work to ${record.name} with run_repo, so its chat is not cleared.`,
        false,
      );
    }
    // The same erase as Remove on a repo row. A running chat refuses with conflict.
    // reset also drops the agent-repos.json mark, so a later window Remove does the same.
    await fn.reset(record.name);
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

`src/main/chat/manager/session-manager.ts` (new, full file; the old return object at lines 1667 to 1717)

```ts
// Composition only: build every module, fill the cross-module table, return the one public object.
import { realpathSync } from "node:fs";
import { SessionError } from "../session/session-error.js";
import { createAgentChats } from "./agent-chats.js";
import { createBuilders } from "./builders.js";
import { createChatOps } from "./chat-ops.js";
import { createCleanupOps } from "./cleanup-ops.js";
import { createContext } from "./context.js";
import { createDelegation } from "./delegation.js";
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
  for (const part of parts) {
    for (const [name, value] of Object.entries(part)) {
      // Two modules with the same function name would otherwise let the last one win without a word.
      if (name in table) throw new Error(`Two manager modules export ${name}`);
      table[name] = value;
    }
  }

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
    branches: worktrees.branches,
    addWorktree: worktrees.addWorktree,
    addWorktreeGroup: (names, branch) => groups.addWorktreeGroup(names, branch),
    addInPlaceGroup: (names, fromAgent) =>
      groups.addInPlaceGroup(names, fromAgent),
    removeWorktree: worktrees.removeWorktree,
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
    history: chatOps.history,
    state: chatOps.state,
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
      return { root, repos: ctx.store.listRepos(folder) };
    },
    shutdown: chatOps.shutdown,
    isShuttingDown: () => ctx.flags.shuttingDown,
  };
}
```

Delete the old file and update the importers:

```bash
git rm src/main/chat/session-manager.ts
```

```ts
// src/main/index.ts line 19
import { createSessionManager } from "./chat/manager/session-manager.js";

// src/main/ipc.ts line 7, src/main/store/implement-state.ts line 3, src/main/instructions/instruction-scope.ts line 3
import type { SessionManager } from "./chat/manager/types.js"; // ipc.ts
import type { SessionManager } from "../chat/manager/types.js"; // implement-state.ts, instruction-scope.ts
```

```ts
// scripts/repos-check.ts line 12, worktree-check.ts line 25, custom-agents-check.ts line 13, instruction-builder-check.ts line 12
import { createSessionManager } from "../src/main/chat/manager/session-manager.ts";
```

Importers that only need the type now import from `manager/types.ts`. That is what lets rule 7 in Step 9 stay simple: nobody but `index.ts` and the scripts imports `manager/session-manager.ts` for a value.

Run `npm run typecheck`, then every check script, in this order: `check:repos`, `check:sidebar`, `check:worktree`, `check:agents`, `check:builder`, `check:context`, `check:tools`, `check:implement`.

**Depends on:** Step 5

### Step 7: Move the prompts into `prompts/` and share the prompt lines

**Files:** `src/main/chat/prompts/prompt.ts` (moved from `src/main/chat/prompt.ts`), `src/main/chat/prompts/agent-prompt.ts` (moved from `src/main/chat/agent-prompt.ts`), `src/shared/prompt-lines.ts` (new), `src/main/instructions/builder-prompt.ts`, `src/main/chat/session/session-types.ts`, `src/main/chat/session/chat-session.ts`, `src/main/chat/manager/types.ts`, `api.ts`, `resolve.ts`, `sessions.ts`, `agent-chats.ts`, `scripts/worktree-check.ts`, `scripts/custom-agents-check.ts`

**Change:** `instructions/builder-prompt.ts` imports `ASK_USER`, `PROJECT_WINS` and `seedLines` from the chat folder. Those lines are plain strings plus one pure function, so they move to `shared/` and the import rule in Step 9 needs no exception. The prompt files move into `prompts/`. Nothing else in them changes.

**Code**

```bash
mkdir -p src/main/chat/prompts
git mv src/main/chat/prompt.ts src/main/chat/prompts/prompt.ts
git mv src/main/chat/agent-prompt.ts src/main/chat/prompts/agent-prompt.ts
```

`src/shared/prompt-lines.ts` (new, full file; moves `prompt.ts` lines 4 to 12, 24, 26, and 38 to 47, plus `clip` at 81 to 84)

```ts
// The prompt lines every kind of chat shares. Plain strings and one pure function, so any main-process folder can import them.
const SEED_CLIP = 8_000;

export const PROJECT_FIRST =
  "When a project instruction and a user-level instruction conflict, follow the project one.";

const PROJECT_SKILL_FALLBACK =
  "Follow a user skill when the project has no skill for that request.";

export const PROJECT_WINS = `${PROJECT_FIRST} ${PROJECT_SKILL_FALLBACK}`;

export const ASK_USER =
  "When a decision needs the user, call the ask_user_question tool and wait for its result. Do not ask them to type the choice in the chat.";

export type SeedMessage = { role: "user" | "agent"; text: string };

/** The earlier conversation, as the "Earlier conversation, text only" block. Empty when there is none. */
export function seedLines(seed: readonly SeedMessage[] | null): string[] {
  if (seed === null || seed.length === 0) return [];
  const lines = ["Earlier conversation, text only. Continue from it."];
  for (const message of seed) {
    const who = message.role === "user" ? "User" : "Agent";
    lines.push(`${who}: ${clip(message.text, SEED_CLIP)}`);
  }
  return lines;
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…`;
}
```

`src/main/chat/prompts/prompt.ts` (edit the top of the file; delete the lines that moved, keep `IMPLEMENT_PLAN`, `PR_REVIEW`, `SIDE_AGENT`, `SEED_LIMIT`, `selectSeed`, `GroupLayout`, `groupLines`, `buildPrompt`)

```ts
// The text Mango sends to the agent. The stored user message stays the user's own words.
import type { Message } from "../../../shared/ipc.js";
import {
  ASK_USER,
  PROJECT_WINS,
  seedLines,
  type SeedMessage,
} from "../../../shared/prompt-lines.js";
```

Delete `PROJECT_FIRST`, `PROJECT_SKILL_FALLBACK`, `PROJECT_WINS`, `ASK_USER`, `SEED_CLIP`, `SeedMessage`, `seedLines` and `clip` from this file. `buildPrompt` already calls `seedLines` and uses `PROJECT_WINS` and `ASK_USER`, which now come from the import above.

`src/main/chat/prompts/agent-prompt.ts` (edit lines 3 to 9)

```ts
import type { PromptSkill } from "../../../shared/custom-agents.js";
import {
  ASK_USER,
  PROJECT_FIRST,
  seedLines,
  type SeedMessage,
} from "../../../shared/prompt-lines.js";
```

`src/main/instructions/builder-prompt.ts` (edit line 3)

```ts
import {
  ASK_USER,
  PROJECT_WINS,
  seedLines,
  type SeedMessage,
} from "../../shared/prompt-lines.js";
```

`src/main/chat/session/session-types.ts` (edit the `SeedMessage` import)

```ts
import type { SeedMessage } from "../../../shared/prompt-lines.js";
```

`src/main/chat/session/chat-session.ts` (edit the prompt import)

```ts
import { buildPrompt, selectSeed } from "../prompts/prompt.js";
```

The manager files, each edited on the import line that names the prompt file:

```ts
// manager/types.ts and manager/api.ts and manager/resolve.ts
import type { GroupLayout } from "../prompts/prompt.js";

// manager/sessions.ts
import { groupLines } from "../prompts/prompt.js";

// manager/agent-chats.ts
import { buildAgentPrompt } from "../prompts/agent-prompt.js";
```

```ts
// scripts/worktree-check.ts line 10
import { groupLines } from "../src/main/chat/prompts/prompt.ts";

// scripts/custom-agents-check.ts lines 9 and 12
import { buildAgentPrompt } from "../src/main/chat/prompts/agent-prompt.ts";
import { buildPrompt } from "../src/main/chat/prompts/prompt.ts";
```

Confirm nothing still points at the old paths:

```bash
rg -n "chat/prompt\.|chat/agent-prompt|\./prompt\.js|\./agent-prompt\.js" src scripts -g '*.ts' -g '*.tsx' -g '*.mjs'
```

The command must print nothing. Then `npm run typecheck`, `npm run check:agents` and `npm run check:worktree`.

**Depends on:** Step 6

### Step 8: Gate 1: typecheck, every check, and the packaged build

**Files:** none (verification only)

**Change:** The split is a pure move. Before the boundary rules go in, prove that nothing changed for the user. This is the last step that could ship alone as "the split".

**Code**

```bash
npm run typecheck
npm run check:questions && npm run check:mentions && npm run check:repos && npm run check:sidebar && npm run check:fruits
npm run check:plan && npm run check:tools && npm run check:segments && npm run check:jira && npm run check:github
npm run check:clickup && npm run check:context && npm run check:cursor && npm run check:markdown
npm run check:worktree && npm run check:agents && npm run check:implement && npm run check:builder
npm run build
```

Run the checks in a normal terminal, not in a sandboxed one. Five of them (`check:github`, `check:markdown`, `check:worktree`, `check:agents`, `check:builder`) create folders in the system temp directory and fail with `EPERM` when that is blocked. When this plan was checked, the manager split was applied to a scratch copy of the tree: all 18 scripts gave the same results as on `main`, and the five above gave the same `EPERM` results on both sides, so run them yourself before you trust the gate. `npm run typecheck` must show only the two errors from the baseline in Step 1.

Confirm the old files are gone and no file outgrew the limits the split was for:

```bash
ls src/main/chat
wc -l src/main/chat/*/*.ts src/main/chat/*/*/*.ts | sort -n | tail -8
```

`ls` must show only the folders `agent`, `manager`, `prompts`, `session` and `tools`. `wc` must show no file above 300 lines other than these two, which each stay one cohesive unit:

- `manager/delegation.ts`: about 305 lines in this plan, 17 of them the `DelegationCalls` key list. The six delegate entry points share the call-chain and busy checks.
- `agent/cursor/cursor-stream.ts`: 274 lines before the split, a little more after the import edits.

`manager/group-ops.ts` (about 285) is the next largest. If another file goes over 300, add it to this list with its count and a reason in the same commit. Do not split a file just to meet a number.

Manual run with `npm start`, with a real Cursor key:

1. Send a message in a repo chat. The reply streams, the glass moves, and a tool card appears and closes.
2. Click Stop during a reply. The row returns to ready.
3. Add a worktree from the branch menu. Send into it. Remove it.
4. Start a custom agent chat, ask it to run a repo chat (`run_repo`), and check the reply comes back.
5. Open a rules builder from the Rules editor. A draft appears.
6. Quit while a reply is streaming. The app closes within about three seconds.

If any of these differ from `main`, find the moved function with the line tables in Steps 5 and 6, and compare it to `git show origin/main:src/main/chat/<old file>`.

**Depends on:** Step 7

### Step 9: Enforce the import boundaries (dependency-cruiser)

**Files:** `package.json`, `package-lock.json`, `pnpm-lock.yaml`, `.dependency-cruiser.cjs` (new), `AGENTS.md`

**Change:** `docs/dependency-graph.md` describes the layer rules in prose and nothing checks them. This step adds a config that fails on a bad import. An earlier version of this config (without the rules from `only-the-registry-knows-the-adapters` to `not-to-unresolvable`, and with an `includeOnly`) was run against the unsplit tree while writing this plan (127 modules, 382 dependencies). The renderer rule, the feature rule, the SDK rule and the layer rules reported what was expected. The final config below has not been run: the agent, session, manager, tools and prompts rules need the new folders, so the probes at the end of this step are what verifies them. Expect other module counts, because Node built-ins now stay in the graph.

Two facts about this repo change the config:

- `node_modules` has the pnpm layout (`node_modules/.pnpm/@cursor+sdk@1.2.0_.../node_modules/@cursor/sdk/...`). A rule that anchors an SDK path with `^node_modules/@cursor/sdk/` never matches. The rules below use the unanchored `node_modules/@cursor/sdk/`.
- The `.js` import suffixes resolve to `.ts` and `.tsx` files without any `extensionAlias` option (the option does not exist in dependency-cruiser 18). It needs the repo's own `typescript` to be installed, which it is (5.9.3).

**Code**

```bash
pnpm add -D -E dependency-cruiser
npm install --package-lock-only --ignore-scripts
```

Both lock files are tracked, and `node_modules` was made by pnpm, so the first command is the one that installs. The second keeps `package-lock.json` in step. Check `git diff --stat package.json package-lock.json pnpm-lock.yaml`: the only changes must be the one new dev dependency and its own packages.

`package.json` (add to `scripts`)

```json
"check:boundaries": "depcruise src --config .dependency-cruiser.cjs",
```

`.dependency-cruiser.cjs` (new, full file)

```js
// Import boundaries. docs/dependency-graph.md explains each one.
// A failing rule names the file and the import. Do not loosen a rule to make it pass: fix the import,
// or add a reviewed exception with a comment that says why.
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment:
        "docs/dependency-graph.md, 'When it has become spaghetti': the graph has no file cycle.",
      from: {},
      to: { circular: true },
    },
    {
      name: "renderer-not-main",
      severity: "error",
      comment:
        "docs/dependency-graph.md, layers: the renderer and the preload never import main code.",
      from: { path: "^src/(renderer|preload)/" },
      to: { path: "^src/main/" },
    },
    {
      name: "main-not-renderer",
      severity: "error",
      comment:
        "docs/dependency-graph.md, layers: main never imports the renderer.",
      from: { path: "^src/main/" },
      to: { path: "^src/renderer/" },
    },
    {
      name: "shared-is-a-leaf",
      severity: "error",
      comment:
        "docs/dependency-graph.md, layers: shared holds types and pure code, so it imports no other layer.",
      from: { path: "^src/shared/" },
      to: { path: "^src/(main|renderer|preload)/" },
    },
    {
      name: "cursor-sdk-only-in-cursor-provider",
      severity: "error",
      comment:
        "docs/architecture.md, SDK boundary: only chat/agent/cursor imports @cursor/sdk. pnpm paths, so the path is not anchored.",
      from: { pathNot: "^src/main/chat/agent/cursor/" },
      to: { path: "node_modules/@cursor/sdk/" },
    },
    {
      name: "electron-only-in-shell",
      severity: "error",
      comment:
        "docs/architecture.md: only index.ts, ipc.ts, window.ts and the preload entry import electron.",
      from: { pathNot: "^src/(main/(index|ipc|window)|preload/index)\\.ts$" },
      to: { path: "node_modules/electron/" },
    },
    {
      name: "agent-core-is-neutral",
      severity: "error",
      comment:
        "docs/ai-service.md: the agent contract, its errors and the debug helper import no provider, session or manager.",
      from: { path: "^src/main/chat/agent/(types|errors|debug)\\.ts$" },
      to: {
        path: "^src/main/chat/(session/|manager/|agent/(cursor|claude)/|agent/registry\\.ts$)",
      },
    },
    {
      name: "registry-below-session",
      severity: "error",
      comment:
        "docs/ai-service.md: the registry picks a provider. It never reaches into a session or the manager.",
      from: { path: "^src/main/chat/agent/registry\\.ts$" },
      to: { path: "^src/main/chat/(session|manager)/" },
    },
    {
      name: "providers-do-not-know-sessions",
      severity: "error",
      comment:
        "docs/ai-service.md: a provider adapter is below the session and the manager. It never imports them or the registry.",
      from: { path: "^src/main/chat/agent/(cursor|claude)/" },
      to: { path: "^src/main/chat/(session/|manager/|agent/registry\\.ts$)" },
    },
    {
      name: "cursor-and-claude-are-separate",
      severity: "error",
      comment:
        "docs/ai-service.md: the Cursor adapter and the Claude adapter do not import each other.",
      from: { path: "^src/main/chat/agent/cursor/" },
      to: { path: "^src/main/chat/agent/claude/" },
    },
    {
      name: "claude-does-not-import-cursor",
      severity: "error",
      comment:
        "docs/ai-service.md: the Cursor adapter and the Claude adapter do not import each other.",
      from: { path: "^src/main/chat/agent/claude/" },
      to: { path: "^src/main/chat/agent/cursor/" },
    },
    {
      name: "session-tools-prompts-use-the-seam",
      severity: "error",
      comment:
        "docs/ai-service.md: sessions, tools, prompts and the manager use AgentService only. The registry is for index.ts.",
      from: { path: "^src/main/chat/(session|tools|prompts|manager)/" },
      to: { path: "^src/main/chat/agent/(cursor/|claude/|registry\\.ts$)" },
    },
    {
      name: "only-the-registry-knows-the-adapters",
      severity: "error",
      comment:
        "docs/ai-service.md: an adapter folder is reached only through agent/registry.ts. " +
        "index.ts is allowed until Step A14 adds the registry; Step A14 takes it out of pathNot.",
      from: {
        pathNot:
          "^src/main/(index\\.ts$|chat/agent/(cursor/|claude/|registry\\.ts$))",
      },
      to: { path: "^src/main/chat/agent/(cursor|claude)/" },
    },
    {
      name: "registry-only-in-index",
      severity: "error",
      comment:
        "docs/ai-service.md: index.ts is the one file that knows which providers exist. The manager gets createAgents.",
      from: { pathNot: "^src/main/index\\.ts$" },
      to: { path: "^src/main/chat/agent/registry\\.ts$" },
    },
    {
      name: "session-below-manager",
      severity: "error",
      comment:
        "docs/dependency-graph.md: the manager builds and calls sessions. A session never imports the manager.",
      from: { path: "^src/main/chat/session/" },
      to: { path: "^src/main/chat/manager/" },
    },
    {
      name: "tools-below-sessions",
      severity: "error",
      comment:
        "docs/custom-tools.md: a tool gets what it runs as a delegate. It never imports a session, the manager or the prompts.",
      from: { path: "^src/main/chat/tools/" },
      to: { path: "^src/main/chat/(session|manager|prompts)/" },
    },
    {
      name: "prompts-are-text",
      severity: "error",
      comment:
        "docs/dependency-graph.md: a prompt file builds text from data. It never imports a session, the manager or a tool.",
      from: { path: "^src/main/chat/prompts/" },
      to: { path: "^src/main/chat/(session|manager|tools)/" },
    },
    {
      name: "not-to-unresolvable",
      severity: "error",
      comment:
        "No rule above can check an import that does not resolve, so it fails here instead of passing quietly.",
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: "features-are-leaves",
      severity: "error",
      comment:
        "docs/dependency-graph.md: clickup, jira and github import shared code and two store files, never chat, ipc or the entry point.",
      from: { path: "^src/main/(clickup|jira|github)/" },
      to: {
        path: "^src/main/",
        pathNot: [
          "^src/main/$1/",
          "^src/main/store/(atomic-write|settings-store)\\.ts$",
        ],
      },
    },
    {
      name: "manager-is-built-in-one-place",
      severity: "error",
      comment:
        "docs/architecture.md: only index.ts and the manager folder import manager/session-manager.ts. Everyone else uses the SessionManager type from manager/types.ts.",
      from: { pathNot: "^src/main/(index\\.ts$|chat/manager/)" },
      to: { path: "^src/main/chat/manager/session-manager\\.ts$" },
    },
    {
      name: "renderer-feature-isolation",
      severity: "error",
      comment:
        "docs/dependency-graph.md: a renderer feature folder does not import another feature's screen. Reuse goes through the listed parts.",
      from: { path: "^src/renderer/([^/]+)/", pathNot: "^src/renderer/app/" },
      to: {
        path: "^src/renderer/[^/]+/",
        pathNot: [
          "^src/renderer/$1/",
          // Reuse that docs/dependency-graph.md names. Add to this list only in a reviewed change.
          "^src/renderer/chat/(Bot|BlockView|segments|use-stick-to-bottom|fruits)\\.tsx?$",
          "^src/renderer/chat/[A-Za-z]*Icon\\.tsx?$",
          "^src/renderer/markdown/",
          "^src/renderer/setup/Setup\\.tsx?$",
          "^src/renderer/instructions/RulesEditor\\.tsx?$",
          "^src/renderer/implement/",
          "^src/renderer/jira/TicketBoard\\.tsx?$",
        ],
      },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default"],
      extensions: [".ts", ".tsx", ".js", ".mjs", ".cjs", ".json"],
    },
    // No includeOnly: an unresolved import keeps its raw specifier as its path, and an includeOnly of
    // "^(src|node_modules/)" would drop it before not-to-unresolvable sees it. Node built-ins stay in the
    // graph as core modules, and no rule matches them.
    reporterOptions: { text: { highlightFocused: true } },
  },
};
```

The two adapter rules (`cursor-and-claude-are-separate`, `claude-does-not-import-cursor`) are one rule per direction, so a failure message says which adapter reached into which. `agent/claude/` does not exist yet, so they match nothing today. They are here so plan B adds a folder and not a rule. `registry-only-in-index` also matches nothing until Step A14 creates the registry.

Allowed edges that are easy to mistake for breaks: `agent/cursor/` imports `tools/` (the adapter builds the tool map), `agent/types.ts` imports `tools/types.ts` (`AgentHooks`), `session/` imports `prompts/` (`buildPrompt`), and `ipc.ts` imports `session/session-error.ts` (`SessionError`). No rule forbids them, on purpose.

If `not-to-unresolvable` reports an import that Vite resolves and dependency-cruiser does not (an asset or a virtual module), add that one path to a `pathNot` on the rule's `to`, with a comment. When this plan was written, `src` had no `?raw`, `?url` or `import.meta.glob` imports.

**The rule this plan leaves out.** The SDK rule for Claude ("only `agent/claude/**` may import `@anthropic-ai/claude-agent-sdk`") cannot be written before the package is installed, because the path it matches does not exist in `node_modules`. It is one more entry in `forbidden`, next to `cursor-sdk-only-in-cursor-provider`, and plan B adds it in its Step 14:

```js
{
  name: "claude-sdk-only-in-claude-provider",
  severity: "error",
  comment: "docs/architecture.md, SDK boundary: only chat/agent/claude imports @anthropic-ai/claude-agent-sdk.",
  from: { pathNot: "^src/main/chat/agent/claude/" },
  to: { path: "node_modules/@anthropic-ai/claude-agent-sdk/" },
},
```

`tsconfig.json` excludes `src/renderer/**`. dependency-cruiser still follows the renderer files, because the paths come from `src`, not from the tsconfig `include`. The check above (127 modules) counts them.

`AGENTS.md` (add a new section before "Feature branches and pushes". The existing text above it stays as it is)

```md
## Import boundaries

After you move a file or add an import, run `npm run check:boundaries`. A failure names the rule and the import. Fix the import. Do not edit `.dependency-cruiser.cjs` to silence a failure without asking.
```

Verify that the rules bite. Each check writes one new probe file that holds a single forbidden import, runs the check, and deletes the probe. No existing file is touched, so there is nothing to revert:

```bash
npm run check:boundaries    # must pass

printf '%s\n' 'import "../chat/manager/types.js";' > src/main/clickup/boundary-probe.ts
npm run check:boundaries    # must fail, and the list must include features-are-leaves
rm src/main/clickup/boundary-probe.ts

printf '%s\n' 'import "@cursor/sdk";' > src/main/chat/session/boundary-probe.ts
npm run check:boundaries    # must fail, and the list must include cursor-sdk-only-in-cursor-provider
rm src/main/chat/session/boundary-probe.ts

printf '%s\n' 'import "../agent/cursor/cursor-agent-service.js";' > src/main/chat/tools/boundary-probe.ts
npm run check:boundaries    # must fail, and the list must include session-tools-prompts-use-the-seam
rm src/main/chat/tools/boundary-probe.ts

printf '%s\n' 'import "../chat/manager/session-manager.js";' > src/main/store/boundary-probe.ts
npm run check:boundaries    # must fail, and the list must include manager-is-built-in-one-place
rm src/main/store/boundary-probe.ts

printf '%s\n' 'import "../chat/agent/cursor/cursor-agent-service.js";' > src/main/store/boundary-probe.ts
npm run check:boundaries    # must fail, and the list must include only-the-registry-knows-the-adapters
rm src/main/store/boundary-probe.ts

printf '%s\n' 'import "../manager/types.js";' > src/main/chat/session/boundary-probe.ts
npm run check:boundaries    # must fail, and the list must include session-below-manager
rm src/main/chat/session/boundary-probe.ts

printf '%s\n' 'import "../session/session-error.js";' > src/main/chat/tools/boundary-probe.ts
npm run check:boundaries    # must fail, and the list must include tools-below-sessions
rm src/main/chat/tools/boundary-probe.ts

printf '%s\n' 'import "./no-such-file.js";' > src/main/chat/prompts/boundary-probe.ts
npm run check:boundaries    # must fail, and the list must include not-to-unresolvable
rm src/main/chat/prompts/boundary-probe.ts

npm run check:boundaries    # must pass again
git status --short          # no boundary-probe file, and only the Step 9 files are new or changed
```

If the first `check:boundaries` run reports a violation in the split tree, read the named import. It is either a real boundary break from Steps 2 to 7 (fix the import), or a legitimate reuse the old tree had (add it to the allow list of that one rule, with a comment that says why). Do not touch `no-circular`: a cycle must be removed.

**Depends on:** Step 8

### Step 10: `ProviderId`, the settings schema, and the IPC schema

**Files:** `src/shared/providers.ts` (new), `src/shared/ipc.ts`, `src/shared/instruction-draft.ts`, `src/main/ipc.ts`, `src/renderer/app/use-session.ts`, `scripts/github-check.ts`, `scripts/jira-check.ts`, `scripts/clickup-check.ts`, `scripts/sidebar-check.ts`, `scripts/custom-agents-check.ts`

**Change:** `ProviderId` lives in `shared/` and not in `agent/types.ts`: the renderer and the settings schema need it, and `shared/` may not import `main/`. The settings the window sees gain `provider`, `keys` and `models`. The old `model` and `keySet` stay and mean the active provider's value, so `Setup`, `Chat`, `BuilderPane` and `CustomAgents` keep working without edits. Commands that touch a key or the model list get an optional `provider`. An absent `provider` means the active one. `ProviderFacts.available` is the switch that keeps Mango Cursor-only in this plan: `PROVIDERS.claude.available` is `false` until plan B registers an adapter.

**Code**

`src/shared/providers.ts` (new, full file)

```ts
// The agent providers Mango can talk to, and the facts the window needs about each. No I/O.
import { z } from "zod";

export const ProviderIdSchema = z.enum(["cursor", "claude"]);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const PROVIDER_IDS: readonly ProviderId[] = ProviderIdSchema.options;

/** The provider every chat used before Claude existed. A chat file with history and no provider belongs to it. */
export const DEFAULT_PROVIDER: ProviderId = "cursor";

export type ProviderFacts = {
  label: string;
  keyLabel: string;
  keyPlaceholder: string;
  keyHelp: string;
  /** False while the adapter is not in this build. The settings never pick such a provider and a chat on it gets a plain message. */
  available: boolean;
};

export const PROVIDERS: Record<ProviderId, ProviderFacts> = {
  cursor: {
    label: "Cursor",
    keyLabel: "Cursor API key",
    keyPlaceholder: "Paste your Cursor API key",
    keyHelp:
      "Create one in the Cursor dashboard under Integrations. It is stored encrypted on this Mac.",
    available: true,
  },
  claude: {
    label: "Claude Code",
    keyLabel: "Anthropic API key",
    keyPlaceholder: "Paste your Anthropic API key",
    keyHelp:
      "Create one in the Anthropic Console. It is stored encrypted on this Mac. A Claude subscription login is not used.",
    // Plan B turns this on when the Claude adapter is registered.
    available: false,
  },
};

export function otherProvider(provider: ProviderId): ProviderId {
  return provider === "cursor" ? "claude" : "cursor";
}
```

`src/shared/ipc.ts` (edit the import block, `RepoListItemSchema`, `SettingsSchema` and three commands)

```ts
import { ProviderIdSchema } from "./providers.js";
```

```ts
// RepoListItemSchema: add after `agentModel`
  /** The provider this chat is pinned to. Absent for a chat that is not pinned (never sent, or reset): it uses the active provider. */
  provider: ProviderIdSchema.optional(),
```

```ts
export const SettingsSchema = z.object({
  /** Workspace folder. Repos are its child git directories, or this folder when it is the only repo. */
  folder: z.string().nullable(),
  /** The active provider's model. A new chat uses it. */
  model: z.string().nullable(),
  mode: AgentModeSchema,
  theme: ThemeSchema,
  /** The active provider's key is saved. */
  keySet: z.boolean(),
  /** The provider a new chat is pinned to at its first message. */
  provider: ProviderIdSchema,
  keys: z.object({ cursor: z.boolean(), claude: z.boolean() }),
  models: z.object({
    cursor: z.string().nullable(),
    claude: z.string().nullable(),
  }),
  /** The stored folder path is set, and that path is not a directory now. */
  folderMissing: z.boolean(),
  /** The active provider has a key and a model, and the folder is a directory. */
  setupComplete: z.boolean(),
});
export type Settings = z.infer<typeof SettingsSchema>;
```

```ts
// COMMANDS: replace the four entries
const ProviderInput = z
  .object({ provider: ProviderIdSchema.optional() })
  .strict();
```

```ts
  "flow:settings.save": {
    input: z
      .object({
        folder: z.string().min(1).optional(),
        model: z.string().min(1).optional(),
        mode: AgentModeSchema.optional(),
        theme: ThemeSchema.optional(),
        provider: ProviderIdSchema.optional(),
      })
      .strict(),
    output: SettingsSchema,
  },
  "flow:key.set": {
    input: z.object({ key: z.string().trim().min(1).max(500), provider: ProviderIdSchema.optional() }).strict(),
    output: None,
  },
  "flow:key.clear": { input: ProviderInput, output: None },
```

```ts
  "flow:models.list": {
    input: ProviderInput,
    output: z.object({ models: z.array(z.object({ id: z.string().min(1), label: z.string().min(1) })) }),
  },
```

`ProviderInput` is declared right after `const None = z.object({}).strict();` (line 415). `ProviderInput` accepts `{}`, so the existing renderer calls `invoke("flow:key.clear", {})` and `invoke("flow:models.list", {})` still validate.

`src/main/ipc.ts` (edit the four cases and `saveInput`; the `SettingsPatch` type comes from Step 11)

```ts
import type { SettingsPatch } from "./store/settings-store.js";
```

```ts
    case "flow:key.set": {
      const body = input as InputOf<"flow:key.set">;
      await manager.setKey(body.key, body.provider);
      return {} as OutputOf<C>;
    }
    case "flow:key.clear":
      await manager.clearKey((input as InputOf<"flow:key.clear">).provider);
      return {} as OutputOf<C>;
```

```ts
    case "flow:models.list":
      return { models: await manager.listModels((input as InputOf<"flow:models.list">).provider) } as OutputOf<C>;
```

```ts
function saveInput(input: InputOf<"flow:settings.save">): SettingsPatch {
  const partial: SettingsPatch = {};
  if (input.folder !== undefined) partial.folder = input.folder;
  if (input.model !== undefined) partial.model = input.model;
  if (input.mode !== undefined) partial.mode = input.mode;
  if (input.theme !== undefined) partial.theme = input.theme;
  if (input.provider !== undefined) partial.provider = input.provider;
  return partial;
}
```

`src/main/chat/manager/types.ts` and `api.ts` use the same type: in `SessionManager.save`, `SettingsApi.save` replace the inline `{ folder?: string; model?: string; mode?: AgentMode; theme?: Theme }` with `SettingsPatch`, and change `setKey(key: string): Promise<void>` to `setKey(key: string, provider?: ProviderId): Promise<void>`, `clearKey(): Promise<void>` to `clearKey(provider?: ProviderId): Promise<void>`, `listModels(): Promise<...>` to `listModels(provider?: ProviderId): Promise<...>`. Import `ProviderId` from `../../../shared/providers.js` and `SettingsPatch` from `../../store/settings-store.js` in both files, and drop the `AgentMode` and `Theme` imports where they became unused.

`src/renderer/app/use-session.ts` (edit the `boot-failed` settings literal, lines 69 to 76)

```ts
          settings: {
            folder: null,
            model: null,
            mode: "agent",
            theme: "system",
            keySet: false,
            provider: "cursor",
            keys: { cursor: false, claude: false },
            models: { cursor: null, claude: null },
            folderMissing: false,
            setupComplete: false,
          },
```

The five scripts have the same `Settings` literal (`github-check.ts` 1078, `jira-check.ts` 522, `clickup-check.ts` 437, `sidebar-check.ts` 40, `custom-agents-check.ts` 1565). Add these three lines after `keySet: true,` in each:

```ts
  provider: "cursor",
  keys: { cursor: true, claude: false },
  models: { cursor: "composer", claude: null },
```

Run `npm run typecheck`. It will report `settings-store.ts` and `settings-ops.ts` until Steps 11 and 12. Steps 10 to 12 are one commit: do them in the same working session, and commit after Step 12's checks pass.

**Depends on:** Step 9

### Step 11: The settings store: provider, a second key, and the provider in each chat file

**Files:** `src/main/store/settings-store.ts`, `src/main/chat/session/chat-file.ts`, `src/main/chat/manager/types.ts`, `scripts/custom-agents-check.ts`, `scripts/context-check.ts`

**Change:** The settings file keeps `model` as the Cursor model and gains `provider` and `claudeModel`. A second encrypted file, `anthropic.bin`, holds the Anthropic key. Every chat file gains `provider`. A file written before this change has no `provider`: it reads as `cursor` when it has an `agentId` or messages, and as `null` when it is empty. The side effects the old code had around chat files are handled here: `keepChat`, `EMPTY_CHAT_BYTES` and `isAgentIdOnly`.

**Code**

`src/main/store/settings-store.ts`

Imports (add):

```ts
import {
  DEFAULT_PROVIDER,
  PROVIDERS,
  ProviderIdSchema,
  type ProviderId,
} from "../../shared/providers.js";
```

Types and schemas (replace `SettingsFile`, `ChatFile`, `SettingsFileSchema`, `ChatFileSchema`, `EMPTY_SETTINGS`, `EMPTY_CHAT`):

```ts
type SettingsFile = {
  folder: string | null;
  /** The Cursor model. The file name keeps the old key so an existing settings.json still reads. */
  model: string | null;
  claudeModel: string | null;
  provider: ProviderId;
  mode: AgentMode;
  theme: Theme;
};

export type SettingsPatch = {
  folder?: string;
  /** The model of the provider after this patch is applied: the new `provider` when one is given, else the active one. */
  model?: string;
  mode?: AgentMode;
  theme?: Theme;
  provider?: ProviderId;
};

export type ChatFile = {
  agentId: string | null;
  messages: Message[];
  contextTokens: number | null;
  /** The provider this chat is pinned to. Null until the first message. */
  provider: ProviderId | null;
};

const SettingsFileSchema = z.object({
  folder: z.string().nullable(),
  model: z.string().nullable(),
  claudeModel: z.string().nullable().default(null),
  // An unknown value (a hand-edited file) falls back to Cursor. It must not reject the whole file: that would quarantine the folder and the model.
  provider: ProviderIdSchema.catch(DEFAULT_PROVIDER),
  mode: z.enum(["agent", "plan"]).default("agent"),
  theme: z.enum(["system", "light", "dark"]),
});

const ChatFileSchema = z
  .object({
    agentId: z.string().nullable(),
    messages: z.array(MessageSchema),
    contextTokens: z.preprocess(
      (value) =>
        typeof value === "number" && Number.isInteger(value) && value >= 0
          ? value
          : null,
      z.number().int().nonnegative().nullable(),
    ),
    // An unknown value reads as absent, so the rule below picks the default and the file is not quarantined.
    provider: z.preprocess(
      (value) =>
        ProviderIdSchema.safeParse(value).success || value === null
          ? value
          : undefined,
      ProviderIdSchema.nullable().optional(),
    ),
  })
  .transform(
    (chat): ChatFile => ({
      agentId: chat.agentId,
      messages: chat.messages,
      contextTokens: chat.contextTokens,
      // A file from before providers existed: a chat with history is a Cursor chat, an empty one is not pinned.
      provider:
        chat.provider !== undefined
          ? chat.provider
          : chat.agentId !== null || chat.messages.length > 0
            ? DEFAULT_PROVIDER
            : null,
    }),
  );

const EMPTY_SETTINGS: SettingsFile = {
  folder: null,
  model: null,
  claudeModel: null,
  provider: DEFAULT_PROVIDER,
  mode: "agent",
  theme: "system",
};
const EMPTY_CHAT: ChatFile = {
  agentId: null,
  messages: [],
  contextTokens: null,
  provider: null,
};

const SECRET_FILES: Record<ProviderId, string> = {
  cursor: "secrets.bin",
  claude: "anthropic.bin",
};

/** The saved provider, unless its adapter is not in this build (a settings file from a newer build). Then Cursor. */
function activeProvider(file: SettingsFile): ProviderId {
  return PROVIDERS[file.provider].available ? file.provider : DEFAULT_PROVIDER;
}
```

`EMPTY_CHAT_BYTES` (line 70) is the size of an empty chat file, and `hasChatHistory` treats any file at or below it as "no history". If the file started to carry `"provider": null`, an empty chat would be a few bytes larger than that limit, and an old empty file would sit below it. To keep the rule exact, a null pin is left out of the file. Add this function next to `serialize`, and use it in the constant and in `writeChat`:

```ts
/** A null pin is left out of the file, so an empty chat is the same bytes as before providers existed. */
function chatToDisk(
  chat: ChatFile,
): Omit<ChatFile, "provider"> & { provider?: ProviderId } {
  const { provider, ...rest } = chat;
  return provider === null ? rest : { ...rest, provider };
}
```

```ts
const EMPTY_CHAT_BYTES = Buffer.byteLength(serialize(chatToDisk(EMPTY_CHAT)));
```

```ts
function writeChat(repoPath: string, chat: ChatFile, chatId?: string): void {
  const file = chatPath(repoPath, chatId);
  if (file === null) throw new Error("Choose a folder before saving the chat.");
  writeJson(file, chatToDisk(chat));
}
```

`chatToDisk` is a function declaration, so it can sit below `EMPTY_CHAT_BYTES` in the file. The const is computed when the module loads, after all function declarations are hoisted.

`SettingsStore` type (replace the key and chat members):

```ts
export type SettingsStore = {
  view(): Settings;
  save(partial: SettingsPatch): Settings;
  /** `src` always passes the provider (`settings-ops.ts`). The Cursor default keeps the check scripts' `setKey("test-key")` calls as they are. */
  setKey(key: string, provider?: ProviderId): void;
  clearKey(provider?: ProviderId): void;
  /** The provider is required on purpose: reading the wrong key is the one mistake this type should not allow. */
  readKey(provider: ProviderId): string | null;
  listRepos(root: string): RepoRecord[];
  readChat(repoPath: string, chatId?: string): ChatFile;
  writeChat(repoPath: string, chat: ChatFile, chatId?: string): void;
  /** The provider this chat is pinned to, or null for a chat with no history. Cached by file time and size. */
  chatProvider(repoPath: string, chatId?: string): ProviderId | null;
  /** True when the chat file is larger than an empty chat and is not only an agentId with no messages. */
  hasChatHistory(repoPath: string, chatId?: string): boolean;
  /** Deletes the chat file of an agent chat or a builder chat. Does nothing when the file is already gone. Throws for an id that is not an `agc_` or `bld_` id. */
  deleteChat(repoPath: string, chatId: string): void;
};
```

Inside `createSettingsStore`: replace `secretsPath`, `view`, `save`, `setKey`, `clearKey`, `readKey`:

```ts
const secretPath = (provider: ProviderId): string =>
  path.join(options.userDataDir, SECRET_FILES[provider]);
const providerCache = new Map<
  string,
  { mtimeMs: number; size: number; provider: ProviderId | null }
>();

function view(): Settings {
  const file = readSettings();
  const provider = activeProvider(file);
  const folderOk = file.folder !== null && isDirectory(file.folder);
  // view() runs on every state refresh. Only the active key is decrypted; the other one counts when its file is not empty.
  const keys = {
    cursor:
      provider === "cursor" ? readKey("cursor") !== null : hasKeyFile("cursor"),
    claude:
      provider === "claude" ? readKey("claude") !== null : hasKeyFile("claude"),
  };
  const models = { cursor: file.model, claude: file.claudeModel };
  return {
    folder: file.folder,
    model: models[provider],
    mode: file.mode,
    theme: file.theme,
    keySet: keys[provider],
    provider,
    keys,
    models,
    folderMissing: file.folder !== null && !folderOk,
    setupComplete: keys[provider] && folderOk && models[provider] !== null,
  };
}

function save(partial: SettingsPatch): Settings {
  const current = readSettings();
  const provider =
    partial.provider === undefined ? activeProvider(current) : partial.provider;
  const next: SettingsFile = {
    folder:
      partial.folder === undefined
        ? current.folder
        : resolveFolder(partial.folder),
    // `model` is the model of the provider this patch ends on.
    model:
      partial.model !== undefined && provider === "cursor"
        ? partial.model
        : current.model,
    claudeModel:
      partial.model !== undefined && provider === "claude"
        ? partial.model
        : current.claudeModel,
    provider,
    mode: partial.mode === undefined ? current.mode : partial.mode,
    theme: partial.theme === undefined ? current.theme : partial.theme,
  };
  writeJson(settingsPath, next);
  return view();
}

function setKey(key: string, provider: ProviderId = DEFAULT_PROVIDER): void {
  if (!options.secrets.isEncryptionAvailable()) {
    throw new Error("This Mac cannot encrypt the key right now.");
  }
  writeBytes(secretPath(provider), options.secrets.encryptString(key));
}

function clearKey(provider: ProviderId = DEFAULT_PROVIDER): void {
  const file = secretPath(provider);
  if (!existsSync(file)) return;
  try {
    renameSync(file, `${file}.${Date.now()}.cleared`);
  } catch {
    // A failed rename leaves the old key in place. The next setKey overwrites it.
  }
}

function hasKeyFile(provider: ProviderId): boolean {
  try {
    return statSync(secretPath(provider)).size > 0;
  } catch {
    return false;
  }
}

function readKey(provider: ProviderId): string | null {
  const file = secretPath(provider);
  if (!existsSync(file)) return null;
  if (!options.secrets.isEncryptionAvailable()) return null;
  try {
    const encrypted = readFileSync(file);
    if (encrypted.length === 0) return null;
    const key = options.secrets.decryptString(encrypted).trim();
    return key === "" ? null : key;
  } catch {
    return null;
  }
}
```

`createSettingsStore` no longer needs the `secretsPath` constant: delete line `const secretsPath = path.join(options.userDataDir, "secrets.bin");`.

Add `chatProvider` next to `hasChatHistory`, and include it in the returned object:

```ts
function chatProvider(repoPath: string, chatId?: string): ProviderId | null {
  let file: string | null;
  try {
    file = chatPath(repoPath, chatId);
  } catch {
    return null;
  }
  if (file === null) return null;
  let info: ReturnType<typeof statSync>;
  try {
    info = statSync(file);
  } catch {
    return null;
  }
  const hit = providerCache.get(file);
  if (
    hit !== undefined &&
    hit.mtimeMs === info.mtimeMs &&
    hit.size === info.size
  )
    return hit.provider;
  const provider = readChat(repoPath, chatId).provider;
  providerCache.set(file, { mtimeMs: info.mtimeMs, size: info.size, provider });
  return provider;
}

return {
  view,
  save,
  setKey,
  clearKey,
  readKey,
  listRepos,
  readChat,
  writeChat,
  chatProvider,
  hasChatHistory,
  deleteChat,
};
```

The cache key is the file's modification time and size. `"cursor"` and `"claude"` have the same length, so a rewrite that only changes the pin keeps the size. The time still changes: every write is `writeAtomic` (a new file renamed over the old one), which gives a new `mtimeMs`. A hand edit within the same millisecond could be missed until the next write, which is acceptable for a cache that only picks the provider of an idle chat.

`isAgentIdOnly` ignores the new key, so an agent id with no messages still counts as no history:

```ts
export function isAgentIdOnly(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const record = value as {
    agentId?: unknown;
    messages?: unknown;
    contextTokens?: unknown;
  };
  if (typeof record.agentId !== "string") return false;
  if (!Array.isArray(record.messages) || record.messages.length !== 0)
    return false;
  if (record.contextTokens !== undefined && record.contextTokens !== null)
    return false;
  const keys = Object.keys(record).filter(
    (key) => key !== "contextTokens" && key !== "provider",
  );
  return (
    keys.length === 2 && keys.includes("agentId") && keys.includes("messages")
  );
}
```

`src/main/chat/session/chat-file.ts` (edit `keepChat`)

```ts
import type { ProviderId } from "../../../shared/providers.js";

export function keepChat(
  chat: ChatFile,
  patch: {
    agentId?: string | null;
    messages?: Message[];
    contextTokens?: number | null;
    provider?: ProviderId | null;
  },
): ChatFile {
  return {
    agentId: patch.agentId !== undefined ? patch.agentId : chat.agentId,
    messages: patch.messages !== undefined ? patch.messages : chat.messages,
    contextTokens:
      patch.contextTokens !== undefined
        ? patch.contextTokens
        : chat.contextTokens,
    provider: patch.provider !== undefined ? patch.provider : chat.provider,
  };
}
```

`src/main/chat/manager/types.ts` (edit `EMPTY_CHAT`)

```ts
export const EMPTY_CHAT = {
  agentId: null,
  messages: [],
  contextTokens: null,
  provider: null,
};
```

`scripts/custom-agents-check.ts` line 570

```ts
store.writeChat(
  root,
  {
    agentId: null,
    messages: messages as never,
    contextTokens: null,
    provider: null,
  },
  chatId,
);
```

`scripts/context-check.ts` (add after line 79, inside the same test, before its closing `});`)

```ts
assert.equal(
  isAgentIdOnly({
    agentId: "agent-1",
    messages: [],
    contextTokens: null,
    provider: "claude",
  }),
  true,
);
assert.equal(
  isAgentIdOnly({
    agentId: "agent-1",
    messages: [],
    contextTokens: null,
    provider: "claude",
    extra: 1,
  }),
  false,
);
```

Run `npm run check:context`. The rest of the typecheck still reports the session and manager until Step 12.

**Depends on:** Step 10

### Step 12: A session and a manager that know their provider

**Files:** `src/main/chat/session/session-types.ts`, `session-core.ts`, `chat-session.ts`, `src/main/chat/manager/types.ts`, `api.ts`, `settings-ops.ts`, `sessions.ts`, `chat-ops.ts`, `repo-list.ts`, `src/main/index.ts`

Steps 10, 11 and 12 are one commit. Step 10 changes the `Settings` type, and the typecheck stays red until Step 12 has updated the session and the manager. This is the one place where "a step is one commit" does not hold.

**Change:** A chat is pinned to a provider at its first message. The session is built for one provider and keeps it. The manager picks the provider for a session from the chat file, or from the settings for a chat with no history. A reset clears the pin, so the manager drops an idle session whose provider no longer matches the settings. Settings changes that can break a running agent are still refused while any chat is busy. `ManagerOptions.createAgents` and `listModels` gain a provider argument. The manager still never imports the registry: `index.ts` picks the adapter.

**Code**

`src/main/chat/session/session-types.ts` (edit)

```ts
import type { ProviderId } from "../../../shared/providers.js";
```

```ts
// RepoSessionOptions: add after `repoPath`
/** The provider this session's agent service was built for. It never changes. */
provider: ProviderId;
```

```ts
// RepoSession: add after `path(): string;`
  provider(): ProviderId;
```

`src/main/chat/session/session-core.ts` (edit: the setup check depends on the session's provider, not the active one)

```ts
export type SessionCore = {
  readonly options: RepoSessionOptions;
  readonly repoName: string;
  readonly repoPath: string;
  readonly live: SessionLive;
  readChat(): ChatFile;
  writeChat(chat: ChatFile): void;
  emit(event: EventWithoutRepo): void;
  emitState(): void;
  /** The folder is a directory and this session's provider has a key and a model. */
  setupDone(): boolean;
  /** An idle chat is "ready" or "needsSetup", depending on whether setup is complete. A busy chat stays as it is. */
  refreshIdle(): void;
  repoGone(): boolean;
};
```

Inside `createSessionCore`, add before `const core`:

```ts
const setupDone = (): boolean => {
  const view = store.view();
  return (
    view.folder !== null &&
    !view.folderMissing &&
    view.keys[options.provider] &&
    view.models[options.provider] !== null
  );
};
```

and use it:

```ts
const live: SessionLive = {
  state: setupDone() ? "ready" : "needsSetup",
  run: null,
  pending: null,
  sideText: "",
  sideOffsets: new Map(),
  sideRunId: null,
  lastRunningTool: null,
  shuttingDown: false,
  generation: 0,
};
```

```ts
    setupDone,
    refreshIdle: () => {
      if (live.state === "streaming" || live.state === "stopping" || live.state === "awaitingAnswer") return;
      live.state = setupDone() ? "ready" : "needsSetup";
    },
```

`src/main/chat/session/chat-session.ts` (edit)

```ts
const {
  live,
  repoName,
  repoPath,
  emit,
  emitState,
  refreshIdle,
  readChat,
  writeChat,
  repoGone,
  setupDone,
} = core;
```

In `reset`:

```ts
writeChat({ agentId: null, messages: [], contextTokens: null, provider: null });
```

In `send`, replace the block from `const current = store.view();` through the second `needsSetup` guard with:

```ts
const provider = options.provider;
const current = store.view();
const key = store.readKey(provider);
const model = current.models[provider];
if (current.folderMissing) {
  live.state = "needsSetup";
  emitState();
  throw new SessionError("not_ready", "That folder is missing.", false);
}
if (current.folder === null || model === null || key === null) {
  live.state = "needsSetup";
  emitState();
  throw new SessionError("not_ready", "Finish setup first", false);
}
```

After `const prior = readChat();` add:

```ts
if (prior.provider !== null && prior.provider !== provider) {
  throw new SessionError(
    "conflict",
    `This chat belongs to ${PROVIDERS[prior.provider].label}. Start a new chat to use ${PROVIDERS[provider].label}.`,
    false,
  );
}
```

Write the pin with the first message:

```ts
writeChat(
  keepChat(prior, {
    messages: [...prior.messages, userMessage, agentMessage],
    provider,
  }),
);
```

Use the model of this provider:

```ts
const modelId = await resolveModel(key, model);
```

Pass the provider to the prompt:

```ts
        : buildPrompt(text, seedMessages, options.shared?.() ?? [], provider);
```

`settle` (replace the final state line):

```ts
live.state = setupDone() ? "ready" : "needsSetup";
```

The `return` object gets the new member:

```ts
    path: () => repoPath,
    provider: () => options.provider,
```

Add the import: `import { PROVIDERS } from "../../../shared/providers.js";`. The `store.view().setupComplete` calls are gone from this file now.

`src/main/chat/manager/types.ts` (edit `ManagerOptions`)

```ts
  listModels(provider: ProviderId, apiKey: string): Promise<{ id: string; label: string }[]>;
  // A function of one argument still fits, so the existing checks stay as they are.
  createAgents(ask: AskUser, delegates: Delegates | undefined, provider: ProviderId): AgentService;
```

`src/main/chat/manager/settings-ops.ts` (replace `save`, `setKey`, `clearKey`, `listModels`. `setKey` and `clearKey` work for a provider that is not available yet: they only store or remove the encrypted key)

```ts
async function save(partial: SettingsPatch): Promise<Settings> {
  if (
    partial.provider !== undefined &&
    !PROVIDERS[partial.provider].available
  ) {
    throw new SessionError(
      "not_ready",
      `${PROVIDERS[partial.provider].label} is not available in this build yet`,
      false,
    );
  }
  const touchesAgents =
    partial.folder !== undefined ||
    partial.model !== undefined ||
    partial.mode !== undefined ||
    partial.provider !== undefined;
  if (touchesAgents && fn.anyBusy()) {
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
  if (next.folder !== previous) await fn.disposeAll();
  return next;
}

async function setKey(key: string, provider?: ProviderId): Promise<void> {
  if (fn.anyBusy())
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
  await fn.disposeAll();
}

async function clearKey(provider?: ProviderId): Promise<void> {
  if (fn.anyBusy())
    throw new SessionError(
      "conflict",
      "Wait for every running agent to finish",
      false,
    );
  store.clearKey(provider ?? store.view().provider);
  await fn.disposeAll();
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
```

Imports for that file: `import { PROVIDERS, type ProviderId } from "../../../shared/providers.js";` and `import type { SettingsPatch } from "../../store/settings-store.js";`. The `AgentMode` and `Theme` imports go.

`src/main/chat/manager/sessions.ts` (edit `sessionFor`; `isBuilderId` and `isAgentChatId` are already imported there)

```ts
async function sessionFor(name: string): Promise<RepoSession> {
  const repo = fn.resolve(name);
  const chatId = fn.hasOwnChat(name) ? name : undefined;
  // A chat with history keeps its provider. A new chat takes the active one.
  const provider =
    store.chatProvider(repo.path, chatId) ?? store.view().provider;
  const current = sessions.get(repo.name);
  if (
    current &&
    current.path() === repo.path &&
    (current.provider() === provider || current.isBusy())
  )
    return current;
  if (current) {
    sessions.delete(repo.name);
    fn.releaseCaller(repo.name);
    await current.dispose();
  }
  const builder = isBuilderId(name);
  const agent = isAgentChatId(name)
    ? fn.agentBinding(name, repo.path)
    : builder
      ? fn.builderBinding(name, fn.builderRecord(name))
      : undefined;
  // Every chat can ask a custom agent. Only a custom agent chat can run a repo chat. A builder only proposes.
  const delegates: Delegates = builder
    ? { propose: (draft) => fn.publishDraft(name, draft) }
    : {
        runAgent: (agentName, prompt) =>
          fn.runAgentChat(name, agentName, prompt),
        ...(isAgentChatId(name)
          ? {
              runRepo: (repoName, prompt, branch) =>
                fn.runRepoChat(repoName, prompt, name, branch),
              runGroup: (repos, branch, prompt) =>
                fn.runGroupChat(name, repos, branch, prompt),
              removeWorktree: (id) => fn.removeWorktreeChat(id),
              removeGroup: (group) => fn.removeGroupChat(group),
              clearRepo: (repoName) => fn.clearRepoChat(repoName),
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
            ...sharedBlock(repo.path, provider),
          ],
        }
      : { agent }),
  });
  bridge.ask = (request) => session.ask(request);
  sessions.set(repo.name, session);
  return session;
}
```

`isBusy()` is the session's own check from Step 5, so a running chat is never replaced. The body from `const builder` down is the old lines 644 to 687 of `session-manager.ts`; the `fn.` prefixes are the ones Step 6's "Who calls whom" table lists, and the edits are `provider`, the third argument of `createAgents`, and `sharedBlock(repo.path, provider)`.

`sessionFor` now calls `fn.hasOwnChat`, which Step 6's `sessions` row does not have. Add `| "hasOwnChat"` to `SessionsCalls` in `sessions.ts`, and `hasOwnChat` to the `sessions` row of the table in Step 6's text if you keep the plan in sync.

`src/main/chat/manager/chat-ops.ts` (edit `reset`; a reset clears the pin, so a session built for the old provider must go)

```ts
async function reset(name: string): Promise<void> {
  const session = fn.existing(name);
  if (session) {
    await session.reset();
  } else {
    const repo = fn.resolve(name);
    const chatId = fn.hasOwnChat(name) ? name : undefined;
    try {
      store.writeChat(repo.path, EMPTY_CHAT, chatId);
    } catch (error) {
      throw new SessionError("io_error", errorText(error), false);
    }
  }
  forgetReachedRepo(name);
  // The pin is gone. An idle session for another provider than the active one would answer the next message on the wrong one.
  const kept = fn.existing(name);
  if (kept !== null && kept.provider() !== store.view().provider)
    await fn.disposeSession(name);
}
```

`reset` now calls `fn.disposeSession`. Add `| "disposeSession"` to `ChatOpsCalls` in `chat-ops.ts`.

`src/main/chat/manager/repo-list.ts` (add inside `createRepoList`, and spread it into each of the four rows that carry `hasHistory`)

```ts
/** `{ provider }` for a chat that is pinned, `{}` for one that is not. */
function pinned(repoPath: string, chatId?: string): { provider?: ProviderId } {
  const provider = store.chatProvider(repoPath, chatId);
  return provider === null ? {} : { provider };
}
```

```ts
// rowFor (old line 609)
      hasHistory: store.hasChatHistory(repo.path),
      ...pinned(repo.path),

// worktree and group rows (old lines 780 and 799)
          hasHistory: store.hasChatHistory(record.path),
          ...pinned(record.path),

// agent chat rows (old line 816)
          hasHistory: store.hasChatHistory(root, record.id),
          ...pinned(root, record.id),
```

Import `type ProviderId` from `../../../shared/providers.js` there.

`src/main/index.ts` (edit; this keeps Cursor working until Step A14 adds the registry)

```ts
    listModels: (_provider, key) => models.listModels(key),
    createAgents: (ask, delegates) => createCursorAgentService({ ask, ...delegates }),
```

`src/main/chat/manager/sessions.ts` and `manager/api.ts` (edit `sharedBlock`: the `sessionFor` call above passes the provider, so the function takes it)

```ts
  // sessions.ts. Both providers get the same lines today. Plan B orders the `.claude` and `.cursor` content by provider.
  function sharedBlock(repoPath: string, _provider: ProviderId): string[] {
```

```ts
  // api.ts, in SessionsApi
  sharedBlock(repoPath: string, provider: ProviderId): string[];
```

Run `npm run typecheck`, then every `check:*` script. `check:repos` and `check:worktree` build a manager with `createAgents: () => ...` and `listModels: async () => ...`, which still fit the new types. Fix any script that calls `store.readKey()` without an argument: there is none today.

**Depends on:** Step 11

### Step 13: Prompt text that is right for the provider

**Files:** `src/main/chat/prompts/prompt.ts`

**Change:** `IMPLEMENT_PLAN`, `PR_REVIEW` and `SIDE_AGENT` name Cursor paths and a Cursor model id, so they cannot be shared by a second provider. They move into a per-provider table. This plan fills it with the Cursor lines only, copied byte for byte, so Cursor's prompt is identical to today's. A provider with no entry in the table falls back to the Cursor lines. Plan B adds the Claude entry (it points at `~/.claude/skills` first and names the subagent tool Claude has).

**Code**

`src/main/chat/prompts/prompt.ts` (replace the three constants and `buildPrompt`; keep everything else)

```ts
import type { ProviderId } from "../../../shared/providers.js";

/** The three lines that name a provider's own skill folders, subagent tool and model ids. */
export type ProviderLines = {
  implementPlan: string;
  prReview: string;
  sideAgent: string;
};

const CURSOR_LINES: ProviderLines = {
  implementPlan:
    "When the user asks to implement a plan, follow the project skill for that request. When the project has no such skill, read ~/.cursor/skills/implement-plan/SKILL.md and follow that skill.",
  prReview:
    "When the user asks to review a pull request, follow the project skill for that request. When the project has no such skill, read ~/.cursor/skills/pr-review/SKILL.md and follow that skill.",
  sideAgent:
    "When a skill tells you to run the architect or the reviewer on claude-sonnet-5-5-high, call run_architect or run_review with the filled prompt and wait. The tool result is that agent's report. Do not launch a Task for that role.",
};

/** One entry per provider that has its own wording. A provider without an entry uses the Cursor lines. */
const PROVIDER_LINES: Partial<Record<ProviderId, ProviderLines>> = {
  cursor: CURSOR_LINES,
};

export function linesFor(provider: ProviderId): ProviderLines {
  return PROVIDER_LINES[provider] ?? CURSOR_LINES;
}

export function buildPrompt(
  userText: string,
  seed: readonly SeedMessage[] | null,
  shared: readonly string[] = [],
  provider: ProviderId = "cursor",
): string {
  const lines = linesFor(provider);
  const parts = [
    PROJECT_WINS,
    ASK_USER,
    lines.implementPlan,
    lines.prReview,
    lines.sideAgent,
  ];
  if (shared.length > 0) parts.push(shared.join("\n"));
  parts.push(...seedLines(seed));
  parts.push(userText);
  return parts.join("\n\n");
}
```

Delete the three exported constants `IMPLEMENT_PLAN`, `PR_REVIEW` and `SIDE_AGENT` from the file: nothing else imports them (checked with `rg -n "IMPLEMENT_PLAN|PR_REVIEW|SIDE_AGENT" src scripts`; the `SIDE_AGENT_ID` in the renderer is another name). The Cursor strings are copied verbatim from the old constants, so the cursor chats get the same prompt as before.

Run `npm run check:agents` (it calls `buildPrompt("hello", null)` with two arguments, so the default provider keeps it passing) and `npm run typecheck`. Step A17 adds a check that a provider without lines gets the Cursor text, and that the Cursor text equals the old constants.

**Depends on:** Step 12

### Step A14: The registry with Cursor only

**Files:** `src/main/chat/agent/registry.ts` (new), `src/main/index.ts`, `.dependency-cruiser.cjs`

**Change:** `registry.ts` is the one file that names every adapter. `index.ts` is the one file that imports `registry.ts`. The manager keeps receiving `createAgents(ask, delegates, provider)` and `listModels(provider, key)`, as Step 12 wrote. The `claude` entry is a stub: an agent service whose `ensure`, `beginSend` and `listModels` fail with the plain message "Claude Code is not available in this build yet". Nothing can pick it today (`PROVIDERS.claude.available` is `false`, Steps 10 and 12), so it only matters for a chat file that was pinned to Claude by a newer build: that chat shows the message in its banner and nothing crashes. Plan B replaces the stub with the real adapter in this one file.

The model list needs one `AgentService` for each provider that is made once, so its catalog cache lives as long as the app (the old `models` constant in `index.ts` did this for Cursor).

**Code**

`src/main/chat/agent/registry.ts` (new, full file)

```ts
// The one place that knows every provider. index.ts builds this and hands functions to the manager.
import type { ProviderId } from "../../../shared/providers.js";
import {
  QUESTION_CANCELLED,
  QuestionRejected,
} from "../../../shared/questions.js";
import { createCursorAgentService } from "./cursor/cursor-agent-service.js";
import { AgentCallError } from "./errors.js";
import type { AgentHooks, AgentService } from "./types.js";

export type AgentFactories = Record<
  ProviderId,
  (hooks: AgentHooks) => AgentService
>;

/**
 * An agent service for a provider whose adapter is not in this build. Every call that would reach the
 * provider fails with `message`, as an AgentCallError the session already knows how to show.
 */
export function createUnavailableAgentService(message: string): AgentService {
  const failure = (): AgentCallError =>
    new AgentCallError("agent_error", message, false);
  return {
    prepare() {},
    async listModels() {
      throw failure();
    },
    async ensure() {
      throw failure();
    },
    async beginSend() {
      throw failure();
    },
    async cancel() {},
    async dispose() {},
  };
}

const FACTORIES: AgentFactories = {
  cursor: createCursorAgentService,
  claude: () =>
    createUnavailableAgentService(
      "Claude Code is not available in this build yet",
    ),
};

const NO_QUESTIONS: AgentHooks = {
  ask: () =>
    Promise.reject(new QuestionRejected("cancelled", QUESTION_CANCELLED)),
};

/** `factories` is a parameter so a check can register a fake provider. index.ts passes nothing. */
export function createProviderRegistry(factories: AgentFactories = FACTORIES) {
  const catalogs = new Map<ProviderId, AgentService>();

  function create(provider: ProviderId, hooks: AgentHooks): AgentService {
    return factories[provider](hooks);
  }

  /** One service per provider that only lists models, so its catalog cache lives as long as the app. */
  function listModels(
    provider: ProviderId,
    apiKey: string,
  ): Promise<{ id: string; label: string }[]> {
    let service = catalogs.get(provider);
    if (service === undefined) {
      service = create(provider, NO_QUESTIONS);
      catalogs.set(provider, service);
    }
    return service.listModels(apiKey);
  }

  return { create, listModels };
}
```

`src/main/index.ts` (edit; this replaces the Step 12 temporary lines)

```ts
import { createProviderRegistry } from "./chat/agent/registry.js";
```

Delete the import `createCursorAgentService` (line 7 after Step 3), the `const models = createCursorAgentService({ ... });` block (lines 128 to 132 of the file as it is today), and the import on line 6, `import { QuestionRejected, QUESTION_CANCELLED } from "../shared/questions.js";`. The registry owns the refusing `ask` now. `rg -n "QuestionRejected|QUESTION_CANCELLED" src/main/index.ts` must show only that import line before you remove it, because the `models` block is the only user. Add before `const manager`:

```ts
const providers = createProviderRegistry();
```

and in the `createSessionManager({...})` call (the two lines that were 147 and 148):

```ts
    listModels: (provider, key) => providers.listModels(provider, key),
    createAgents: (ask, delegates, provider) => providers.create(provider, { ask, ...delegates }),
```

`index.ts` no longer imports an adapter, so take it out of the `only-the-registry-knows-the-adapters` rule in `.dependency-cruiser.cjs`:

```js
    {
      name: "only-the-registry-knows-the-adapters",
      severity: "error",
      comment: "docs/ai-service.md: an adapter folder is reached only through agent/registry.ts.",
      from: { pathNot: "^src/main/chat/agent/(cursor/|claude/|registry\\.ts$)" },
      to: { path: "^src/main/chat/agent/(cursor|claude)/" },
    },
```

After this step three rules hold the registry in place: `registry-only-in-index` (only `index.ts` imports the registry), `only-the-registry-knows-the-adapters` (only the registry imports an adapter), and `registry-below-session` (the registry imports no session and no manager). `session-tools-prompts-use-the-seam` overlaps the first two for those four folders and gives a clearer message there.

Check that the tightened rule bites:

```bash
printf '%s\n' 'import "./chat/agent/cursor/cursor-agent-service.js";' > src/main/boundary-probe.ts
npm run check:boundaries    # must fail, and the list must include only-the-registry-knows-the-adapters
rm src/main/boundary-probe.ts
```

Run `npm run typecheck`, every `check:*`, `npm run check:boundaries`, then start the app (`npm start`) and confirm a Cursor chat still sends and the Setup model list still loads.

**Depends on:** Step 13

### Step A15: Capability flags and tool-name hooks (Cursor values)

**Files:** `src/shared/providers.ts`, `src/shared/tool-name.ts` (new), `src/main/chat/agent/tool-summary.ts`, `src/main/chat/agent/cursor/cursor-stream.ts`, `cursor-options.ts`, `cursor-agent-service.ts`, `src/main/chat/agent/types.ts`, `src/main/chat/tools/custom-tools.ts`, `src/main/chat/session/chat-session.ts`

**Change:** Two providers will not do the same things. This step adds the two small hooks the chat code needs so it never asks "is this Cursor?", and fills them with the Cursor values, so nothing changes today.

1. **Capability flags.** `PROVIDER_CAPABILITIES` says what a provider can do. Two flags are used now. `planMode`: when it is `false`, a send in Plan mode is refused with a plain message. `sideAgent`: when it is `false`, `customTools` leaves out `run_review` and `run_architect`. Both are `true` for Cursor. The `claude` row is `true` and `true` as a starting value that plan B confirms or changes with the spike.
2. **One way to compare a tool name.** Providers spell tool names differently (`run-review`, `run_review`, `mcp__flow__run_review`). Four places lower-case a name and turn `-` into `_` by hand. They now call one helper, `normalizeToolName`. The contract in `agent/types.ts` says a tool event's `name` is already the name the window knows (`task`, `shell`, ...), so an adapter maps its own names before it emits; the helper only makes the comparison the same everywhere.

**Code**

`src/shared/providers.ts` (add at the end)

```ts
/** What the chat code may rely on from a provider. A provider that lacks one says so here and the chat code adapts. */
export type ProviderCapabilities = {
  /** A read-only Plan mode that ends with a plan. When false, a send in Plan mode is refused. */
  planMode: boolean;
  /** A review or architect side agent that runs while the main run waits. When false, the two tools are not offered. */
  sideAgent: boolean;
};

export const PROVIDER_CAPABILITIES: Record<ProviderId, ProviderCapabilities> = {
  cursor: { planMode: true, sideAgent: true },
  // Plan B confirms these two after its spike.
  claude: { planMode: true, sideAgent: true },
};
```

`src/shared/tool-name.ts` (new, full file)

```ts
// One spelling for comparing tool names. Providers differ: `run-review`, `run_review`, `mcp__flow__run_review`. No I/O.

/** Lower case, with `-` as `_`. Compare with `.includes("run_review")` and so on. */
export function normalizeToolName(name: string): string {
  return name.toLowerCase().replaceAll("-", "_");
}
```

`src/main/chat/agent/tool-summary.ts` (edit two places; add `import { normalizeToolName } from "../../../shared/tool-name.js";` to the imports)

```ts
// in proposalLabel (old line 46)
const isPropose = [toolName, wrapped].some((value) =>
  normalizeToolName(value).includes("propose_instruction"),
);
```

```ts
// in the helper that returns the tool-name candidates (old lines 70 to 72)
return [toolName, wrapped].map((value) => normalizeToolName(value));
```

`src/main/chat/agent/cursor/cursor-stream.ts` (edit two places; add `import { normalizeToolName } from "../../../../shared/tool-name.js";`)

```ts
// sideSummary (old lines 242 to 247)
function sideSummary(name: string): string | null {
  const normalized = normalizeToolName(name);
  if (normalized.includes("run_review")) return "Review on Sonnet 5.5";
  if (normalized.includes("run_architect")) return "Plan on Sonnet 5.5";
  return null;
}
```

```ts
// isQuestionTool, first line of the body (old line 250)
if (normalizeToolName(name).includes("ask_user_question")) return true;
```

`src/main/chat/agent/types.ts` (edit the `tool` member of `AgentStreamEvent`: a comment, no type change)

```ts
  | {
      type: "tool";
      toolCallId: string;
      /** The name the window knows (`task`, `shell`, `edit`, ...). An adapter maps its SDK's own name before it emits. */
      name: string;
```

`src/main/chat/tools/custom-tools.ts` (replace the whole file body below the imports; add `PROVIDER_CAPABILITIES` and `ProviderCapabilities` to the imports)

```ts
import {
  PROVIDER_CAPABILITIES,
  type ProviderCapabilities,
} from "../../../shared/providers.js";
```

```ts
export function customTools(
  ask: AskUser,
  runSide: RunSideAgent,
  delegates: Delegates = {},
  sideModel: string = SONNET_MODEL,
  capabilities: ProviderCapabilities = PROVIDER_CAPABILITIES.cursor,
): Record<string, CustomTool> {
  // A builder chat only asks and proposes. It gets no side agent, because the architect can edit files.
  if (delegates.propose !== undefined) {
    return {
      ask_user_question: questionTool(ask),
      propose_instruction: proposeTool(delegates.propose),
    };
  }
  return {
    ask_user_question: questionTool(ask),
    ...(capabilities.sideAgent
      ? {
          run_review: sideTool("review", runSide, sideModel),
          run_architect: sideTool("architect", runSide, sideModel),
        }
      : {}),
    ...(delegates.runRepo === undefined
      ? {}
      : { run_repo: repoTool(delegates.runRepo) }),
    ...(delegates.runGroup === undefined
      ? {}
      : { run_group: groupTool(delegates.runGroup) }),
    ...(delegates.removeWorktree === undefined
      ? {}
      : { remove_worktree: removeWorktreeTool(delegates.removeWorktree) }),
    ...(delegates.removeGroup === undefined
      ? {}
      : { remove_group: removeGroupTool(delegates.removeGroup) }),
    ...(delegates.clearRepo === undefined
      ? {}
      : { clear_repo_chat: clearRepoTool(delegates.clearRepo) }),
    ...(delegates.runAgent === undefined
      ? {}
      : { ask_agent: agentTool(delegates.runAgent) }),
  };
}
```

The key order of the returned object is the same as before for Cursor (`ask_user_question`, `run_review`, `run_architect`, then the delegates).

The defaults on `delegates`, `sideModel` and `capabilities` are for the check scripts, which call `customTools(ask, runSide)` and `customTools(ask, runSide, { ... })`. No call in `src` relies on them: a provider that forgot its arguments would silently get Cursor's model id and flags, the kind of mistake plan B must not be able to make. So the Cursor adapter passes all five arguments (`SONNET_MODEL` comes from `tools/side-tool.ts`, as in Step 4):

```ts
// agent/cursor/cursor-options.ts: the customTools call in agentOptions
customTools: customTools(ask, runSide, delegates, SONNET_MODEL, PROVIDER_CAPABILITIES.cursor),

// agent/cursor/cursor-agent-service.ts: the customTools call in beginSend
local: { customTools: customTools(ask, side.run, delegates, SONNET_MODEL, PROVIDER_CAPABILITIES.cursor) },
```

Add to both files: `import { PROVIDER_CAPABILITIES } from "../../../../shared/providers.js";` and `import { SONNET_MODEL } from "../../tools/side-tool.js";`. To confirm that no `src` call uses a default, run `rg -n "customTools\(" src`: every call must show five arguments.

`src/main/chat/session/chat-session.ts` (edit `send`: add right after the setup guard that ends with `throw new SessionError("not_ready", "Finish setup first", false);` and its closing brace; add `PROVIDER_CAPABILITIES` to the import from `../../../shared/providers.js`)

```ts
if (current.mode === "plan" && !PROVIDER_CAPABILITIES[provider].planMode) {
  throw new SessionError(
    "conflict",
    `${PROVIDERS[provider].label} has no Plan mode. Switch to Agent mode.`,
    false,
  );
}
```

`src/main/chat/session/chat-session.ts` already imports `PROVIDERS` from Step 12.

Run `npm run typecheck`, `npm run check:tools`, `npm run check:builder`, `npm run check:agents` and `npm run check:boundaries`. `check:tools` and `check:context` use `proposalLabel` and `emitMessage`, so they cover the two helper edits.

**Depends on:** Step A14

### Step A16: Provider-neutral rules and skills service (no `.claude` behavior)

**Files:** `src/shared/instruction-draft.ts`, `src/main/instructions/rules-skills-service.ts`

**Change:** Today the files service hard-codes `.cursor`, `.mdc` and `AGENTS.md`. Plan B adds a second tool (`.claude`, `.md`, `CLAUDE.md`). This step does the neutral part of that change now, in the service only: a tree descriptor, and an optional last parameter `tool` on each method. Only the Cursor tree exists, an omitted `tool` means Cursor, and no `.claude` path is reachable. The window, the IPC schema and the builder do not change. The allowlist (`ensureInside`), the symlink checks, `assertContained`, the size limits and the name check stay exactly as they are; only the folder names they accept come from the tree.

The names are the ones plan B's Step 22 uses (`InstructionTool`, `InstructionTree`, `INSTRUCTION_TREES`, `treeOf`), so plan B only widens the type and adds the `claude` entry.

**Code**

`src/shared/instruction-draft.ts` (add after `InstructionScopeSchema`)

```ts
/** Which tool's files an editor reads and writes. Only Cursor exists in this build. */
export type InstructionTool = "cursor";

export type InstructionTree = {
  /** The folder in a repo or the workspace. */
  dir: string;
  /** The ending of a rule file. */
  ruleExt: string;
  /** The project instructions file at the folder root. */
  agentsFile: string;
  label: string;
};

export const INSTRUCTION_TREES: Record<InstructionTool, InstructionTree> = {
  cursor: {
    dir: ".cursor",
    ruleExt: ".mdc",
    agentsFile: "AGENTS.md",
    label: "Cursor",
  },
};
```

`src/shared/instruction-draft.ts` (replace `draftFile`, lines 61 to 64; `draftChip` stays)

```ts
export function draftFile(
  draft: Pick<InstructionDraftShape, "kind" | "name">,
  tool: InstructionTool = "cursor",
): string {
  const tree = INSTRUCTION_TREES[tool];
  const name = draft.name === "" ? "<name>" : draft.name;
  return draft.kind === "skill"
    ? `${tree.dir}/skills/${name}/SKILL.md`
    : `${tree.dir}/rules/${name}${tree.ruleExt}`;
}
```

`src/main/instructions/rules-skills-service.ts` (edit; add `INSTRUCTION_TREES, type InstructionTool, type InstructionTree` to a new import from `../../shared/instruction-draft.js`)

The type (lines 23 to 34, only the signatures change):

```ts
export type RulesSkills = {
  listRules(repoPath: string, tool?: InstructionTool): RuleSummary[];
  readRule(repoPath: string, name: string, tool?: InstructionTool): Rule;
  writeRule(repoPath: string, rule: Rule, tool?: InstructionTool): Rule;
  deleteRule(repoPath: string, name: string, tool?: InstructionTool): void;
  listSkills(repoPath: string, tool?: InstructionTool): SkillSummary[];
  readSkill(repoPath: string, name: string, tool?: InstructionTool): Skill;
  writeSkill(repoPath: string, skill: Skill, tool?: InstructionTool): Skill;
  deleteSkill(repoPath: string, name: string, tool?: InstructionTool): void;
  readAgents(repoPath: string, tool?: InstructionTool): { body: string };
  writeAgents(
    repoPath: string,
    body: string,
    tool?: InstructionTool,
  ): { body: string };
  seenDirty(folder: string): number;
  clearDirty(folder: string, seen: number): void;
  /** Marks each folder, so its next chat message starts a new agent. A folder that is gone is skipped. */
  markDirty(folders: readonly string[]): void;
};
```

The rule functions (lines 77 to 124). `readRule`, `writeRule` and `deleteRule` change in the same way, so all four are shown in full:

```ts
function listRules(repoPath: string, tool?: InstructionTool): RuleSummary[] {
  const tree = treeOf(tool);
  const root = projectRoot(repoPath);
  const dir = existingDir(root, [tree.dir, "rules"]);
  if (dir === null) return [];
  const summaries: RuleSummary[] = [];
  for (const name of listFiles(dir, tree.ruleExt)) {
    try {
      const rule = parseRule(
        name,
        readText(root, dir, `${name}${tree.ruleExt}`),
      );
      summaries.push({
        name,
        description: rule.description,
        alwaysApply: rule.alwaysApply,
      });
    } catch {
      // One unreadable file stays out of the list. Opening it by name still reports the error.
    }
  }
  return summaries;
}

function readRule(
  repoPath: string,
  name: string,
  tool?: InstructionTool,
): Rule {
  const tree = treeOf(tool);
  assertName(name);
  const root = projectRoot(repoPath);
  const dir = existingDir(root, [tree.dir, "rules"]);
  if (dir === null) throw new FilesError("not_found", "That rule is missing");
  return parseRule(name, readText(root, dir, `${name}${tree.ruleExt}`));
}

function writeRule(repoPath: string, rule: Rule, tool?: InstructionTool): Rule {
  const tree = treeOf(tool);
  assertName(rule.name);
  assertSize(rule.description, rule.globs, rule.body);
  const root = projectRoot(repoPath);
  const dir = ensureInside(root, tree.dir, [tree.dir, "rules"]);
  const stored: Rule = {
    name: rule.name,
    description: rule.description.trim(),
    alwaysApply: rule.alwaysApply,
    globs: rule.globs.trim(),
    body: rule.body,
  };
  commitFile(
    root,
    dir,
    `${rule.name}${tree.ruleExt}`,
    renderRule(stored),
    touch,
  );
  return parseRule(
    rule.name,
    readText(root, dir, `${rule.name}${tree.ruleExt}`),
  );
}

function deleteRule(
  repoPath: string,
  name: string,
  tool?: InstructionTool,
): void {
  const tree = treeOf(tool);
  assertName(name);
  const root = projectRoot(repoPath);
  const dir = existingDir(root, [tree.dir, "rules"]);
  if (dir === null) throw new FilesError("not_found", "That rule is missing");
  removeFile(root, dir, `${name}${tree.ruleExt}`, "That rule is missing");
  touch(root);
}
```

The skill functions (lines 126 to 190). `readSkill` changes in one line; the other three change in their first lines and in the `[".cursor", ...]` folder lists. All four are shown in full:

```ts
function listSkills(repoPath: string, tool?: InstructionTool): SkillSummary[] {
  const tree = treeOf(tool);
  const root = projectRoot(repoPath);
  const dir = existingDir(root, [tree.dir, "skills"]);
  if (dir === null) return [];
  const summaries: SkillSummary[] = [];
  for (const name of listDirs(dir)) {
    try {
      const skill = parseSkill(
        name,
        readText(root, path.join(dir, name), "SKILL.md"),
      );
      summaries.push({ name, description: skill.description });
    } catch {
      // A skill folder without a readable SKILL.md is not listed.
    }
  }
  return summaries;
}

function readSkill(
  repoPath: string,
  name: string,
  tool?: InstructionTool,
): Skill {
  assertName(name);
  const root = projectRoot(repoPath);
  const dir = skillDir(root, treeOf(tool), name);
  return parseSkill(name, readText(root, dir, "SKILL.md"));
}

function writeSkill(
  repoPath: string,
  skill: Skill,
  tool?: InstructionTool,
): Skill {
  const tree = treeOf(tool);
  assertName(skill.name);
  assertSize(skill.description, "", skill.body);
  const root = projectRoot(repoPath);
  const dir = ensureInside(root, tree.dir, [tree.dir, "skills", skill.name]);
  const stored: Skill = {
    name: skill.name,
    description: skill.description.trim(),
    body: skill.body,
  };
  commitFile(root, dir, "SKILL.md", renderSkill(stored), touch);
  return parseSkill(skill.name, readText(root, dir, "SKILL.md"));
}

function deleteSkill(
  repoPath: string,
  name: string,
  tool?: InstructionTool,
): void {
  const tree = treeOf(tool);
  assertName(name);
  const root = projectRoot(repoPath);
  const skillsRoot = existingDir(root, [tree.dir, "skills"]);
  if (skillsRoot === null)
    throw new FilesError("not_found", "That skill is missing");
  const dir = path.join(skillsRoot, name);
  let info: ReturnType<typeof lstatSync>;
  try {
    info = lstatSync(dir);
  } catch {
    throw new FilesError("not_found", "That skill is missing");
  }
  if (info.isSymbolicLink())
    throw new FilesError("not_allowed", "That path is a symlink");
  if (!info.isDirectory())
    throw new FilesError("not_found", "That skill is missing");
  const real = realpathSync(dir);
  assertContained(root, real);
  if (path.relative(skillsRoot, real) !== name) {
    throw new FilesError(
      "not_allowed",
      "That path is outside the skills folder",
    );
  }
  const skillFile = path.join(real, "SKILL.md");
  let skillInfo: ReturnType<typeof lstatSync>;
  try {
    skillInfo = lstatSync(skillFile);
  } catch {
    throw new FilesError("not_found", "That skill is missing");
  }
  if (skillInfo.isSymbolicLink())
    throw new FilesError("not_allowed", "That path is a symlink");
  if (!skillInfo.isFile())
    throw new FilesError("not_found", "That skill is missing");
  assertContained(root, realpathSync(skillFile));
  rmSync(real, { recursive: true });
  touch(root);
}
```

The project file (lines 192 to 212):

```ts
function readAgents(
  repoPath: string,
  tool?: InstructionTool,
): { body: string } {
  const file = treeOf(tool).agentsFile;
  const root = projectRoot(repoPath);
  const target = path.join(root, file);
  try {
    const info = lstatSync(target);
    if (info.isSymbolicLink())
      throw new FilesError("not_allowed", "That path is a symlink");
    if (!info.isFile()) return { body: "" };
  } catch (error) {
    if (error instanceof FilesError) throw error;
    return { body: "" };
  }
  return { body: stripFinalNewline(readText(root, root, file)) };
}

function writeAgents(
  repoPath: string,
  body: string,
  tool?: InstructionTool,
): { body: string } {
  if (body.length > MAX_BODY)
    throw new FilesError("io_error", "That file is too large to edit here");
  const file = treeOf(tool).agentsFile;
  const root = projectRoot(repoPath);
  const contents = body.length === 0 ? "" : `${stripFinalNewline(body)}\n`;
  commitFile(root, root, file, contents, touch);
  return readAgents(repoPath, tool);
}
```

The module-level helpers (replace `ensureInside`, lines 293 to 334, and `skillDir`, lines 336 to 354; add `treeOf`):

```ts
function treeOf(tool: InstructionTool | undefined): InstructionTree {
  return INSTRUCTION_TREES[tool ?? "cursor"];
}

function ensureInside(
  root: string,
  treeDir: string,
  parts: readonly string[],
): string {
  let current = root;
  for (const part of parts) {
    if (
      part !== treeDir &&
      part !== "rules" &&
      part !== "skills" &&
      !isName(part)
    ) {
      throw new FilesError(
        "not_allowed",
        "That path is outside the project folder",
      );
    }
    const next = path.join(current, part);
    let info: ReturnType<typeof lstatSync> | null = null;
    try {
      info = lstatSync(next);
    } catch {
      info = null;
    }
    if (info === null) {
      try {
        mkdirSync(next, { mode: 0o755 });
      } catch (error) {
        throw new FilesError("io_error", ioMessage(error));
      }
    } else if (info.isSymbolicLink()) {
      let real: string;
      try {
        real = realpathSync(next);
      } catch {
        throw new FilesError("not_allowed", "That path is a symlink");
      }
      assertContained(root, real);
      if (!statSync(real).isDirectory())
        throw new FilesError("conflict", "That name is not a folder");
      current = real;
      continue;
    } else if (!info.isDirectory()) {
      throw new FilesError("conflict", "That name is not a folder");
    }
    try {
      current = realpathSync(next);
    } catch (error) {
      throw new FilesError("io_error", ioMessage(error));
    }
    assertContained(root, current);
  }
  return current;
}

function skillDir(root: string, tree: InstructionTree, name: string): string {
  const skillsRoot = existingDir(root, [tree.dir, "skills"]);
  if (skillsRoot === null)
    throw new FilesError("not_found", "That skill is missing");
  const dir = path.join(skillsRoot, name);
  let info: ReturnType<typeof lstatSync>;
  try {
    info = lstatSync(dir);
  } catch {
    throw new FilesError("not_found", "That skill is missing");
  }
  if (info.isSymbolicLink())
    throw new FilesError("not_allowed", "That path is a symlink");
  if (!info.isDirectory())
    throw new FilesError("not_found", "That skill is missing");
  const real = realpathSync(dir);
  assertContained(root, real);
  if (path.relative(skillsRoot, real) !== name) {
    throw new FilesError(
      "not_allowed",
      "That path is outside the skills folder",
    );
  }
  return real;
}
```

No caller changes: every call in `ipc.ts`, `instruction-index.ts`, `instruction-scope.ts`, `agent-store.ts` and the scripts passes no `tool`, so it means Cursor. `instruction-index.ts` types its source as `Pick<RulesSkills, "listRules" | "listSkills">`, and a method with an extra optional parameter still fits.

Run `npm run typecheck`, `npm run check:builder` (it writes and reads rules and skills through the service) and `npm run check:agents`.

**Depends on:** Step A15

### Step A17: `check:providers` with a fake provider

**Files:** `scripts/providers-check.ts` (new), `package.json`

**Change:** This is the check for everything Steps 10 to A16 added. It has no Electron, no SDK call and no network. It proves two things: Cursor users see no change (old files load, an empty chat file keeps its exact bytes, the Cursor prompt is the old prompt), and the provider plumbing works for a second provider, using a fake one (a chat pinned to a provider keeps it, a reset clears the pin, the registry routes by provider, a provider with no adapter fails with a plain message). Plan B appends the Claude cases to this file.

**Code**

`package.json` (add to `scripts`, after `check:builder`)

```json
"check:providers": "node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/providers-check.ts",
```

`scripts/providers-check.ts` (new, full file)

```ts
// Checks the provider plumbing with a fake provider. No Electron, no SDK call, no network.
//   npm run check:providers
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import {
  createProviderRegistry,
  createUnavailableAgentService,
} from "../src/main/chat/agent/registry.ts";
import { AgentCallError } from "../src/main/chat/agent/errors.ts";
import type { AgentHooks, AgentService } from "../src/main/chat/agent/types.ts";
import { createSessionManager } from "../src/main/chat/manager/session-manager.ts";
import { buildPrompt, linesFor } from "../src/main/chat/prompts/prompt.ts";
import { SessionError } from "../src/main/chat/session/session-error.ts";
import { customTools } from "../src/main/chat/tools/custom-tools.ts";
import { createRulesSkills } from "../src/main/instructions/rules-skills-service.ts";
import {
  createSettingsStore,
  type SecretBox,
} from "../src/main/store/settings-store.ts";
import { createWorktreeStore } from "../src/main/store/worktree-store.ts";
import { SettingsSchema, type FlowEvent } from "../src/shared/ipc.ts";
import { ASK_USER, PROJECT_WINS } from "../src/shared/prompt-lines.ts";
import {
  DEFAULT_PROVIDER,
  PROVIDERS,
  PROVIDER_CAPABILITIES,
} from "../src/shared/providers.ts";
import { normalizeToolName } from "../src/shared/tool-name.ts";

const secrets: SecretBox = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(plain),
  decryptString: (encrypted) => encrypted.toString(),
};

const box = {
  root: mkdtempSync(path.join(tmpdir(), "flowfe-providers-")),
};
const data = path.join(box.root, "data");
mkdirSync(path.join(box.root, "api", ".git"), { recursive: true });
mkdirSync(data);
const repoPath = realpathSync(path.join(box.root, "api"));

function chatFile(): string {
  const id = createHash("sha256").update(repoPath).digest("hex");
  return path.join(data, "chats", `${id}.json`);
}

function writeRaw(value: unknown): void {
  mkdirSync(path.join(data, "chats"), { recursive: true });
  writeFileSync(chatFile(), JSON.stringify(value, null, 2));
}

function freshStore() {
  rmSync(data, { recursive: true, force: true });
  mkdirSync(data);
  return createSettingsStore({ userDataDir: data, secrets });
}

after(() => rmSync(box.root, { recursive: true, force: true }));

test("an old settings file loads as Cursor and keeps its model", () => {
  const store = freshStore();
  writeFileSync(
    path.join(data, "settings.json"),
    JSON.stringify({ folder: null, model: "composer", theme: "system" }),
  );
  const view = store.view();
  assert.equal(view.provider, "cursor");
  assert.equal(view.model, "composer");
  assert.deepEqual(view.models, { cursor: "composer", claude: null });
  assert.equal(SettingsSchema.safeParse(view).success, true);
});

test("an unknown or unavailable provider in settings.json reads as Cursor and the file is kept", () => {
  const store = freshStore();
  writeFileSync(
    path.join(data, "settings.json"),
    JSON.stringify({
      folder: null,
      model: "composer",
      provider: "gpt",
      theme: "dark",
    }),
  );
  assert.equal(store.view().provider, "cursor");
  assert.equal(store.view().theme, "dark");
  assert.equal(
    readdirSync(data).some((name) => name.endsWith(".corrupt")),
    false,
  );
  assert.equal(PROVIDERS.claude.available, false);
  writeFileSync(
    path.join(data, "settings.json"),
    JSON.stringify({
      folder: null,
      model: "composer",
      claudeModel: "m",
      provider: "claude",
      theme: "dark",
    }),
  );
  assert.equal(store.view().provider, "cursor");
  assert.equal(store.view().model, "composer");
  assert.equal(store.view().models.claude, "m");
});

test("each provider has its own key slot", () => {
  const store = freshStore();
  store.setKey("cursor-key");
  store.setKey("anthropic-key", "claude");
  assert.equal(store.readKey("cursor"), "cursor-key");
  assert.equal(store.readKey("claude"), "anthropic-key");
  assert.deepEqual(store.view().keys, { cursor: true, claude: true });
  assert.equal(existsSync(path.join(data, "secrets.bin")), true);
  assert.equal(existsSync(path.join(data, "anthropic.bin")), true);
  store.clearKey("claude");
  assert.equal(store.readKey("claude"), null);
  assert.equal(store.readKey("cursor"), "cursor-key");
  store.clearKey();
  assert.equal(store.readKey("cursor"), null);
});

test("chat files from before providers: history reads as Cursor, an empty file stays unpinned", () => {
  const store = freshStore();
  writeRaw({ agentId: null, messages: [], contextTokens: null });
  assert.equal(store.readChat(repoPath).provider, null);
  assert.equal(store.hasChatHistory(repoPath), false);

  writeRaw({ agentId: "agent-1", messages: [], contextTokens: null });
  assert.equal(store.readChat(repoPath).provider, "cursor");
  assert.equal(store.hasChatHistory(repoPath), false);

  const hello = {
    id: "m1",
    role: "user",
    text: "hi",
    at: "2026-12-16T10:00:00.000Z",
  };
  writeRaw({ agentId: null, messages: [hello], contextTokens: null });
  assert.equal(store.readChat(repoPath).provider, "cursor");
  assert.equal(store.hasChatHistory(repoPath), true);
});

test("an unknown provider in a chat file reads as the default and the file is not moved aside", () => {
  const store = freshStore();
  writeRaw({
    agentId: "agent-1",
    messages: [],
    contextTokens: null,
    provider: "gpt",
  });
  assert.equal(store.readChat(repoPath).provider, "cursor");
  assert.equal(
    readdirSync(path.join(data, "chats")).some((name) =>
      name.endsWith(".corrupt"),
    ),
    false,
  );
});

test("an unpinned chat is written with the same bytes as before providers existed", () => {
  const store = freshStore();
  store.writeChat(repoPath, {
    agentId: null,
    messages: [],
    contextTokens: null,
    provider: null,
  });
  assert.equal(
    readFileSync(chatFile(), "utf8"),
    JSON.stringify(
      { agentId: null, messages: [], contextTokens: null },
      null,
      2,
    ),
  );
  assert.equal(store.hasChatHistory(repoPath), false);
  store.writeChat(repoPath, {
    agentId: "agent-2",
    messages: [],
    contextTokens: null,
    provider: "claude",
  });
  assert.equal(store.chatProvider(repoPath), "claude");
  assert.equal(store.hasChatHistory(repoPath), false);
});

test("the Cursor prompt is the old prompt, and a provider with no lines gets the Cursor lines", () => {
  const implementPlan =
    "When the user asks to implement a plan, follow the project skill for that request. When the project has no such skill, read ~/.cursor/skills/implement-plan/SKILL.md and follow that skill.";
  const prReview =
    "When the user asks to review a pull request, follow the project skill for that request. When the project has no such skill, read ~/.cursor/skills/pr-review/SKILL.md and follow that skill.";
  const sideAgent =
    "When a skill tells you to run the architect or the reviewer on claude-sonnet-5-5-high, call run_architect or run_review with the filled prompt and wait. The tool result is that agent's report. Do not launch a Task for that role.";
  const expected = [
    PROJECT_WINS,
    ASK_USER,
    implementPlan,
    prReview,
    sideAgent,
    "do it",
  ].join("\n\n");
  assert.equal(buildPrompt("do it", null), expected);
  assert.equal(buildPrompt("do it", null, [], "cursor"), expected);
  assert.deepEqual(linesFor("claude"), linesFor("cursor"));
});

test("a provider without a side agent gets no review or architect tool", () => {
  const ask = () => Promise.resolve("{}");
  const run = () => Promise.resolve("");
  const withSide = Object.keys(customTools(ask, run, {}));
  assert.deepEqual(withSide.slice(0, 3), [
    "ask_user_question",
    "run_review",
    "run_architect",
  ]);
  const without = Object.keys(
    customTools(ask, run, {}, undefined, {
      ...PROVIDER_CAPABILITIES.cursor,
      sideAgent: false,
    }),
  );
  assert.deepEqual(without, ["ask_user_question"]);
});

test("tool names compare the same way for every spelling", () => {
  assert.equal(normalizeToolName("Run-Review"), "run_review");
  assert.equal(
    normalizeToolName("mcp__flow__run_review").includes("run_review"),
    true,
  );
});

test("the rules service treats an omitted tool as Cursor", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "flowfe-rules-"));
  try {
    const files = createRulesSkills();
    const rule = {
      name: "plain",
      description: "d",
      alwaysApply: true,
      globs: "",
      body: "b",
    };
    files.writeRule(folder, rule);
    files.writeRule(folder, { ...rule, name: "named" }, "cursor");
    assert.equal(
      existsSync(path.join(folder, ".cursor", "rules", "plain.mdc")),
      true,
    );
    assert.equal(
      existsSync(path.join(folder, ".cursor", "rules", "named.mdc")),
      true,
    );
    assert.deepEqual(
      files.listRules(folder).map((item) => item.name),
      files.listRules(folder, "cursor").map((item) => item.name),
    );
    assert.equal(existsSync(path.join(folder, ".claude")), false);
    files.writeAgents(folder, "x");
    assert.equal(readFileSync(path.join(folder, "AGENTS.md"), "utf8"), "x\n");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

function fakeAgents(label: string, log: string[]): AgentService {
  return {
    prepare() {},
    async listModels() {
      return [{ id: label, label }];
    },
    async ensure() {
      return { agentId: `${label}-agent`, restored: false };
    },
    async beginSend(input) {
      log.push(label);
      input.onEvent({ type: "delta", text: "hello" });
      input.onEvent({ type: "done", stopReason: "end" });
    },
    async cancel() {},
    async dispose() {},
  };
}

test("the registry routes by provider, and an unavailable provider fails with a plain message", async () => {
  const log: string[] = [];
  const registry = createProviderRegistry({
    cursor: () => fakeAgents("cursor", log),
    claude: () => fakeAgents("fake", log),
  });
  const hooks: AgentHooks = { ask: () => Promise.resolve("{}") };
  assert.deepEqual(await registry.create("cursor", hooks).listModels("k"), [
    { id: "cursor", label: "cursor" },
  ]);
  assert.deepEqual(await registry.listModels("claude", "k"), [
    { id: "fake", label: "fake" },
  ]);

  const stub = createUnavailableAgentService(
    "Claude Code is not available in this build yet",
  );
  await assert.rejects(
    () =>
      stub.ensure({
        apiKey: "k",
        modelId: "m",
        cwd: "/",
        agentId: null,
        fresh: false,
        mode: "agent",
      }),
    (error) =>
      error instanceof AgentCallError &&
      error.message === "Claude Code is not available in this build yet" &&
      error.retryable === false,
  );
  await assert.rejects(() => stub.listModels("k"), AgentCallError);
  await stub.cancel();
  await stub.dispose();
});

async function settled(read: () => string, want: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (read() === want) return;
    await new Promise<void>((resolvePromise) => setTimeout(resolvePromise, 20));
  }
  assert.equal(read(), want);
}

function managerFor(
  store: ReturnType<typeof freshStore>,
  seen: string[],
  log: string[],
) {
  const events: FlowEvent[] = [];
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: data }),
    files: { seenDirty: () => 0, clearDirty: () => undefined },
    emit: (event) => events.push(event),
    listModels: async () => [],
    createAgents(_ask, _delegates, provider) {
      seen.push(provider);
      return fakeAgents(provider, log);
    },
  });
  return { manager, events };
}

test("a chat is pinned to the provider it started with, and a reset clears the pin", async () => {
  const store = freshStore();
  store.save({ folder: box.root, model: "composer" });
  store.setKey("cursor-key");
  const seen: string[] = [];
  const log: string[] = [];
  const { manager } = managerFor(store, seen, log);
  try {
    // A new chat takes the active provider and is pinned by its first message.
    await manager.send("api", "hello");
    await settled(() => manager.state("api").state, "ready");
    assert.deepEqual(seen, ["cursor"]);
    assert.equal(store.chatProvider(repoPath), DEFAULT_PROVIDER);

    // A chat pinned to another provider keeps it, even when Setup says Cursor.
    await manager.reset("api");
    assert.equal(store.chatProvider(repoPath), null);
    store.setKey("anthropic-key", "claude");
    store.save({ provider: "claude", model: "claude-model" });
    store.save({ provider: "cursor" });
    store.writeChat(repoPath, {
      agentId: "claude-agent",
      messages: [],
      contextTokens: null,
      provider: "claude",
    });
    await manager.send("api", "again");
    await settled(() => manager.state("api").state, "ready");
    assert.equal(seen[seen.length - 1], "claude");
    assert.equal(store.chatProvider(repoPath), "claude");
    assert.equal(log[log.length - 1], "claude");

    // A reset clears the pin. The next message is a Cursor chat again, on a new session.
    await manager.reset("api");
    assert.equal(store.chatProvider(repoPath), null);
    await manager.send("api", "third");
    await settled(() => manager.state("api").state, "ready");
    assert.equal(seen[seen.length - 1], "cursor");
    assert.equal(store.chatProvider(repoPath), "cursor");
  } finally {
    await manager.shutdown();
  }
});

test("Setup cannot select a provider that is not in this build", async () => {
  const store = freshStore();
  store.save({ folder: box.root, model: "composer" });
  const { manager } = managerFor(store, [], []);
  try {
    await assert.rejects(
      () => manager.save({ provider: "claude" }),
      (error) =>
        error instanceof SessionError &&
        error.code === "not_ready" &&
        error.message === "Claude Code is not available in this build yet",
    );
    assert.equal(manager.view().provider, "cursor");
    await manager.setKey("anthropic-key", "claude");
    assert.deepEqual(manager.view().keys, { cursor: false, claude: true });
    await manager.clearKey("claude");
  } finally {
    await manager.shutdown();
  }
});
```

Run `npm run check:providers`. This script was written while planning and has not been run, so expect to fix small details (a message shape, a path) the first time. If a case fails, the failure names the case: fix the code under test only when the case describes real intended behavior, and otherwise fix the case.

**Depends on:** Step A16

### Step A18: Gate 2: verification and the manual smoke list

**Files:** none (verification only)

**Change:** This is the last check before the pull request. It proves the promise of this plan: after it merges, Mango behaves exactly as before for every user, all of whom run Cursor. The gate has three parts: the automatic checks, a packaged build, and a manual list that someone with a real Cursor key runs by hand.

**Code**

```bash
git log origin/main..HEAD --oneline     # must list the feature commits. If it is empty, stop.
git status -sb                          # first line: ## <branch> with no ...origin/main
npm run typecheck                       # only the two errors from the baseline in Step 1
npm run check:boundaries
npm run check:providers
npm run check:questions && npm run check:mentions && npm run check:repos && npm run check:sidebar && npm run check:fruits
npm run check:plan && npm run check:tools && npm run check:segments && npm run check:jira && npm run check:github
npm run check:clickup && npm run check:context && npm run check:cursor && npm run check:markdown
npm run check:worktree && npm run check:agents && npm run check:implement && npm run check:builder
npm run build
```

Run them in a normal terminal (see Step 8 for why). Then the packaged build, if the machine can do it (macOS, arm64):

```bash
npm run dist
```

`npm run dist` builds the unsigned app and runs `scripts/packaged-sdk-check.mjs`, which must print `native-ok` and `app-ok`. Nothing in this plan changes packaging, so a failure here means an import path broke the bundle (look first at `src/main/index.ts` and `vite.main.config.ts`: `@cursor/sdk` must still be external). If you cannot run `npm run dist`, say so in the pull request. Do not mark the gate as passed.

Scan the new text for what must not be there:

```bash
rg -n "anthropic-ai|claude-agent-sdk" src package.json .dependency-cruiser.cjs     # must print nothing
git log origin/main..HEAD --format=%B                                             # read it: no trailer line that AGENTS.md forbids
git diff origin/main --stat -- package.json pnpm-lock.yaml package-lock.json        # only dependency-cruiser and the new script lines
```

**The manual smoke list.** Run `npm start` with a real Cursor key and a folder with two or more repos. Every line must behave exactly as it does on `main`. Open a second window on `main` if you are unsure what "as before" looks like.

1. **Setup.** Open Setup. There is no provider switch, the key box and the model menu look the same. Save a key, pick a model.
2. **Old data.** Start the app on a profile that was used before this change (do not delete `userData`). The old chats open with their messages. The model and the key are still set. After you send one message in an old chat, quit, and open the chat file in `~/Library/Application Support/Mango/chats/`: it now has `"provider": "cursor"`.
3. **Repo chat.** Send a message. The reply streams, the glass moves, and a tool card appears and closes.
4. **Stop.** Click Stop during a reply. The row returns to ready.
5. **Question card.** Ask the agent something that makes it ask a question. The card appears. Answer it, and the run continues. Ask again, and skip it.
6. **Plan mode.** Switch to Plan, ask for a plan. The plan card appears.
7. **Worktree.** Add a worktree from the branch menu. Send into it. Remove it. Create a group of two repos and send into it.
8. **Custom agent.** Start an agent chat, ask it to run a repo chat (`run_repo`). The reply comes back.
9. **Builder.** Open "Create with AI" from the Rules editor. A draft appears and Save writes `.cursor/rules/<name>.mdc`. No `.claude` folder appears in the repo.
10. **Reset.** Reset a chat. Send again. The chat works.
11. **Quit mid-reply.** Quit while a reply streams. The app closes within about three seconds.
12. **Packaged app** (if you built it): repeat 3 and 4 in `release/mac-arm64/Mango.app` (where `npm run dist` writes it, see `docs/architecture.md`).

If a line differs from `main`, find the function with the tables in Steps 5 and 6, and compare it to `git show origin/main:src/main/chat/<old file>`.

**Depends on:** Step A17

### Step A19: Update documentation

**Files:** `docs/architecture.md`, `docs/ai-service.md`, `docs/custom-tools.md`, `docs/worktrees.md`, `docs/dependency-graph.md`, `docs/project-graph.md`, `docs/session-and-questions.md`, `docs/ipc-contract.md`, `docs/decisions.md`, `docs/README.md`, `README.md`, `AGENTS.md`

**Change:** The documents describe the old file names and one key. Update them in this step, after the code is done, so the text matches what is in the repo. This step documents plan A only: the folders, the boundaries, the keys, the settings, the chat-file pin and the prompt hooks. It does not mention the Claude adapter, because it does not exist yet. Plan B adds its own text in its last step. Every edit below is the text to write. The decision for this plan is D-33. Plan B writes D-34.

**Rename table.** Many sentences only name an old file. Find each old name with this command and change it to the new path:

```bash
rg -n "agent-service|stream\.ts|chat-session|session-manager|custom-tools\.ts|prompt\.ts|agent-prompt|agent-errors|tool-summary" docs README.md AGENTS.md
```

| Old                                | New                                                                                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/main/chat/agent-service.ts`   | `src/main/chat/agent/cursor/cursor-agent-service.ts` (the Cursor adapter)                                                                  |
| `src/main/chat/stream.ts`          | `src/main/chat/agent/cursor/cursor-stream.ts`                                                                                              |
| `src/main/chat/custom-tools.ts`    | `src/main/chat/tools/custom-tools.ts` (the map) and one file per tool in `src/main/chat/tools/`                                            |
| `src/main/chat/chat-session.ts`    | `src/main/chat/session/chat-session.ts`                                                                                                    |
| `src/main/chat/session-manager.ts` | `src/main/chat/manager/session-manager.ts`, and the module that owns the function, for example `manager/worktree-ops.ts` for `addWorktree` |
| `src/main/chat/prompt.ts`          | `src/main/chat/prompts/prompt.ts`                                                                                                          |
| `src/main/chat/agent-prompt.ts`    | `src/main/chat/prompts/agent-prompt.ts`                                                                                                    |
| `src/main/chat/agent-errors.ts`    | `src/main/chat/agent/errors.ts`                                                                                                            |
| `src/main/chat/tool-summary.ts`    | `src/main/chat/agent/tool-summary.ts`                                                                                                      |

**`docs/architecture.md`**

1. After the sentence that ends `not offline inference.` (line 25) add:

```markdown
The chat code does not know which agent provider it talks to. It uses the `AgentService` contract in `chat/agent/types.ts`, and `index.ts` picks the adapter through `chat/agent/registry.ts` (D-33). Cursor is the only adapter in this build. The settings, the chat file and the key storage already have a place for a second provider, so adding one is a new folder under `chat/agent/` and one registry entry.
```

2. In the module diagram, replace the nodes for the agent service, the stream, the session manager, the session and the prompts (and the lines that use them) with:

```text
    Index --> Registry["agent/registry.ts: one AgentService per provider"]
    Registry --> CursorAdapter["agent/cursor/*: @cursor/sdk"]
    Index --> Manager["manager/*: one RepoSession per repo, worktree, or agent chat"]
    Manager --> Worktrees["worktrees.ts: git worktree list, add, remove"]
    Manager --> WorktreeStore["worktree-store.ts: worktrees.json"]
    Manager --> AgentRepoStore["agent-repo-store.ts: agent-repos.json"]
    Ipc --> Manager
    Manager --> Session["session/*: one repo's state, run, question"]
    Manager --> Tools["tools/*: the custom tools"]
    Manager --> Prompts["prompts/*: text of each send"]
    Session --> Prompts
    Session --> Seam["agent/types.ts: the AgentService contract"]
    Tools --> Seam
    CursorAdapter --> Seam
    CursorAdapter --> Tools
    Ipc --> Files
    Session --> Settings
    Session --> Files
    Session --> AgentStore["agent-store: agents, chat rows, skills"]
    Session --> Events["event emitter: to the window"]
```

3. In the module table, delete the rows for `agent-service.ts`, `stream.ts`, `custom-tools.ts`, `agent-errors.ts`, `tool-summary.ts`, `session-manager.ts`, `chat-session.ts`, `prompt.ts`, `agent-prompt.ts` and `builder-prompt.ts`, and add:

```markdown
| `chat/agent/types.ts`, `errors.ts` | The provider-neutral contract: `AgentService`, `EnsureInput`, `SendInput`, `AgentStreamEvent`, `SideUpdate`, `AgentHooks`, and the `Cancelled` and `AgentCallError` classes | Import an SDK |
| `chat/agent/registry.ts` | One `AgentService` factory and one model catalog for each `ProviderId`. A provider with no adapter answers with a plain "not available in this build yet" message | Import a chat session or the manager |
| `chat/agent/cursor/*` | `Agent.create`, `Agent.resume`, `send`, cancel, the side agent, the model list, and the Cursor stream. The only place `@cursor/sdk` is imported | Import another adapter |
| `chat/agent/tool-summary.ts` | The one-line detail for a tool call, from the call's arguments. It reads tool names as the window knows them, so every adapter maps its SDK's names first and then uses it | Import an SDK or read the result of a call |
| `chat/tools/*` | One file per custom tool and `custom-tools.ts`, which builds the map. The catalog is [custom-tools.md](custom-tools.md) | Import an SDK |
| `chat/session/*` | One repo's state machine, run, pending question, context meter, and chat file helpers | Call Electron APIs or an adapter |
| `chat/manager/*` | The repo map, a session per repo, the global busy checks, worktree and group operations, delegation, shutdown. It is built from a `ManagerContext` in `manager/context.ts`. Each module's parameter type (`Ctx<...>`) lists the functions of other modules it calls | Import an adapter or the registry. `index.ts` passes `createAgents` |
| `chat/prompts/*` | The text of each send, with a table of lines for each provider (Cursor only for now). The agent chat and builder chat lines | Call an SDK, IPC, or the filesystem |
```

4. Replace the paragraph that starts `` `chat-session.ts` is the one place that coordinates `` (line 98) with:

```markdown
`session/chat-session.ts` is the one place that coordinates a chat; the others are leaves. `ipc.ts` calls the session manager for settings, the key, the chat, and questions, and calls `rules-skills-service` for files. It does not call the settings store itself. The adapter translates its SDK's messages into Mango's own event type (`delta`, `tool` with status `running`, `ok`, or `error`, `usage`, `contextReset`, `done`, `error`), so an SDK change stays in one folder. How a send runs and how custom tools are attached is [ai-service.md](ai-service.md). The tools themselves, and how to add one, are [custom-tools.md](custom-tools.md). The `createAgents` hook takes the `delegates` and the provider, and `index.ts` passes them to `providers.create(provider, ...)`.
```

5. In Data ownership, replace the key row and the settings and chat rows:

```markdown
| Cursor API key | `settings-store` | `userData/secrets.bin`, encrypted with `safeStorage`, mode `0600` | Only "is set" |
| Second provider API key | `settings-store` | `userData/anthropic.bin`, encrypted with `safeStorage`, mode `0600`. Nothing in this build reads it for a chat yet | Only "is set" |
| Settings (folder, provider, a model for each provider, mode, theme) | `settings-store` | `userData/settings.json`. The field `model` is the Cursor model and `claudeModel` is reserved for the second provider | Yes. `provider` is `cursor` (the default). A saved provider whose adapter is not in this build reads as `cursor`. The window sees `model` as the active provider's model, and `models` and `keys` for both |
| Chat messages, `agentId`, and `provider` | `settings-store` | `userData/chats/<repoId>.json`. `provider` is null until the first message, and a null is left out of the file. A file with no `provider` reads as `cursor` when it has history | Messages and `provider`, yes; `agentId`, no |
```

and after the sentence `Clearing the key renames `secrets.bin` aside` add: `Clearing the second key does the same to `anthropic.bin`.`

6. Replace pattern 3 (line 130):

```markdown
3. **Anti-corruption layer around the SDK.** Only `chat/agent/cursor/*` imports `@cursor/sdk`. `chat/tools/*` builds the custom-tool map and imports no SDK. Everything else sees Mango's own contract in `chat/agent/types.ts`. `npm run check:boundaries` enforces this (D-33).
```

7. In Folder layout, replace the `chat/` block with:

```text
              chat/         agent/      types.ts, errors.ts, registry.ts, tool-summary.ts, debug.ts
                                        cursor/  cursor-agent-service.ts, cursor-stream.ts, cursor-models.ts,
                                                 cursor-options.ts, cursor-resume.ts, cursor-side-agent.ts
                            tools/      custom-tools.ts, types.ts, errors.ts, one file per tool
                            session/    chat-session.ts, session-core.ts, question-broker.ts, context-meter.ts,
                                        run-events.ts, chat-file.ts, session-error.ts, session-types.ts
                            manager/    session-manager.ts, context.ts, types.ts, api.ts, and one module per area
                            prompts/    prompt.ts, agent-prompt.ts
```

and add `providers.ts, prompt-lines.ts, tool-name.ts` to the `shared/` line, and `.dependency-cruiser.cjs` and `scripts/providers-check.ts` to the scripts line.

**`docs/ai-service.md`**

Replace the file table with the table below. Keep the first two paragraphs, but where they name `agent-service.ts` or `stream.ts`, apply the rename table and say "the adapter":

```markdown
| File                                    | Role                                                                                                                                             |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/main/index.ts`                     | Builds the services and passes `createAgents(ask, delegates, provider)` into the session manager                                                 |
| `src/main/chat/agent/registry.ts`       | One agent service factory and one model catalog for each provider. A provider with no adapter answers with a plain message                       |
| `src/main/chat/manager/*`               | One session per repo. Bridges the question callback into the session. Picks a chat's provider from its file, or from the settings for a new chat |
| `src/main/chat/session/chat-session.ts` | `ensure`, then `beginSend`. Owns the pending question. Writes the provider into the chat file with the first message                             |
| `src/main/chat/agent/types.ts`          | The contract an adapter implements                                                                                                               |
| `src/main/chat/agent/cursor/*`          | `Agent.create`, `Agent.resume`, `send`, cancel, dispose, the side agent, and `cursor-stream.ts`                                                  |
| `src/main/chat/tools/*`                 | The tool map. See [custom-tools.md](custom-tools.md)                                                                                             |
| `src/main/chat/prompts/prompt.ts`       | The lines prepended to each send, from a table with one entry for each provider                                                                  |
| `src/main/chat/prompts/agent-prompt.ts` | The text put in front of each message of an agent chat                                                                                           |
| `src/main/chat/agent/tool-summary.ts`   | The one-line detail on a tool row, taken from the call's arguments                                                                               |
| `src/main/chat/agent/errors.ts`         | `Cancelled` and `AgentCallError`                                                                                                                 |
```

Replace the sentence (line 76) `` `index.ts` also builds an agent service that only lists models. Its `ask` rejects. `` with `The registry also holds one model catalog for each provider, so listing models needs no agent service of its own and no `ask`.` Add a short section after the table:

```markdown
## Providers

`ProviderId` (`cursor` or `claude`) and the facts the window needs about each are in `src/shared/providers.ts`. `PROVIDERS[id].available` is false for a provider whose adapter is not in the build, and the settings never select it. `PROVIDER_CAPABILITIES[id]` says what a provider can do (`planMode`, `sideAgent`); the session refuses Plan mode for a provider without it, and `customTools` leaves out the side tools for a provider without a side agent. Prompt wording that names a provider's own folders and model ids is a table in `prompts/prompt.ts` (`PROVIDER_LINES`), and a provider with no entry uses the Cursor lines. A tool event's `name` is the name the window knows: an adapter maps its SDK's names before it emits, and `shared/tool-name.ts` gives one way to compare them.
```

**`docs/custom-tools.md`**

Apply the rename table (the file table at the top and every sentence that names `custom-tools.ts`). In the paragraph about the signature, write: `customTools(ask, runSide, delegates, sideModel, capabilities)`: `sideModel` is the model id the side tools run on and `capabilities` is the provider's `ProviderCapabilities`. Every adapter passes both. The defaults (`SONNET_MODEL`, the Cursor flags) are only for the check scripts. A provider without `sideAgent` does not get `run_review` or `run_architect`. The adapter builds this map, so `agent/<provider>/` imports `tools/`; `tools/` never imports an adapter.` In "Add a tool", leave the steps and add the new file path (`tools/<name>-tool.ts`).

**`docs/worktrees.md`**

Apply the rename table (about 10 places). In "What the agent sees" add: `A worktree or group chat is pinned to a provider like any other chat. Its extra folders go to the adapter as `dirs`.` In the table row for the extra folders change the file to `src/main/chat/agent/cursor/cursor-options.ts`.

**`docs/dependency-graph.md`**

1. Regenerate the count (line 5) with this command and replace the first sentence:

```bash
npx depcruise src --config .dependency-cruiser.cjs --output-type json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const m=JSON.parse(s).modules;console.log(m.length,"files",m.reduce((n,x)=>n+x.dependencies.filter(d=>!d.couldNotResolve&&!d.coreModule&&!d.dependencyTypes.includes("npm")).length,0),"imports")})'
```

The command counts every file under `src`, so its numbers can differ from the old count (111 files, 333 imports) for reasons other than this plan. Write the new numbers and the date.

2. In the paragraph at line 104 (`Inside chat/, the calls go one way.`), replace it with: `Inside `chat/`, the calls go one way: `manager`calls`session`, `tools`and`prompts`; `session`also calls`prompts`; `session`and`tools`call only the contract in`agent/types.ts`; `agent/cursor`implements the contract, builds the tool map from`tools/`, and is the only folder that imports `@cursor/sdk`; only `index.ts`imports the registry, and only the registry imports an adapter. Inside`manager/`, modules call each other through `ctx.fn`, which the import graph cannot see, so each module's `Ctx<...>` type lists the functions it calls.` At line 123, change `@cursor/sdk` is imported by `agent-service.ts` and `stream.ts`` to `@cursor/sdk`is imported by the files in`chat/agent/cursor/``. In the diagram around line 119 point `agentSvc`at`cursorAdapter["chat/agent/cursor/*"]`.
3. In the `chat` part of the main diagram, replace the `chat` node with `agent`, `tools`, `session`, `manager`, `prompts`, and add the edges `manager --> session`, `manager --> tools`, `manager --> prompts`, `session --> prompts`, `session --> agent`, `tools --> agent`, `agent --> tools` (the adapter builds the tool map; label it so), `index --> manager`, `index --> agent`.
4. Add this section before "Files that already know a lot":

```markdown
## Boundaries are enforced

`.dependency-cruiser.cjs` holds the rules and `npm run check:boundaries` runs them. The rules that matter most:

- A renderer file does not import main, a main file does not import the renderer, and `shared` imports nothing else.
- The Cursor SDK is imported by one folder (`agent/cursor`). Two adapter folders do not import each other, and an adapter does not import a session, the manager or the registry.
- Only the registry imports an adapter, and only `index.ts` imports the registry. Sessions, tools, prompts and the manager reach a provider through the contract in `agent/types.ts`.
- A session does not import the manager. A tool does not import a session, the manager or a prompt. A prompt file does not import a session, the manager or a tool.
- Only `index.ts` and the manager folder import `manager/session-manager.ts`.
- An import that does not resolve fails the check, so a broken path cannot hide a broken rule.

Allowed on purpose: `agent/cursor` imports `tools/` (it builds the tool map), and `agent/types.ts` imports `tools/types.ts` (`AgentHooks`). A new edge that breaks a rule fails the check. A rule that has to change is a decision: write it in `decisions.md`.
```

**`docs/project-graph.md`**

Replace the `mChat[chat]` node with a subgraph and the edges that mention `mChat` (run `npx depcruise src --config .dependency-cruiser.cjs --collapse "^src/main/chat/[^/]+" --output-type mermaid` and copy the folder edges):

```text
  subgraph chatBox [main/chat]
    mAgent[agent]
    mTools[tools]
    mSession[session]
    mManager[manager]
    mPrompts[prompts]
  end
```

```text
  mIndex --> mManager
  mIndex --> mAgent
  mIpc --> mManager
  mManager --> mSession
  mManager --> mTools
  mManager --> mPrompts
  mManager --> mInstr
  mManager --> mStore
  mManager --> mGit
  mSession --> mAgent
  mSession --> mStore
  mSession --> mPrompts
  mTools --> mAgent
  mInstr -.-> mManager
```

Keep the `shared` edges for each of the five. Add `shared` to the legend if the file has one.

**`docs/session-and-questions.md`**

Apply the rename table. In the paragraph about **Reset chat** (line 33) add: `A reset also clears the chat's provider, so the next message uses the provider chosen in Setup.` In the same paragraph, change the sentence that says saving the model or the mode is refused while a chat is busy to say `Saving the model, the mode, or the provider is refused the same way, and so is saving or clearing a key.` Add a subsection "A chat belongs to one provider": `The first message writes `provider`into the chat file. From then on the manager builds that chat's session for that provider, whatever Setup says, and`send`refuses a mismatch with`conflict`. A pinned chat whose provider has no adapter in this build answers with a plain "not available in this build yet" message. An old chat file with history and no `provider` reads as Cursor.` Line 37 refers to D-32; see Open Questions.

**`docs/ipc-contract.md`**

Replace the rows at lines 42 to 45 and 47:

```markdown
| `flow:settings.get` | none | `{ folder, model, mode, theme, keySet, provider, keys, models, folderMissing, setupComplete }` | `provider` is `cursor` or `claude` (today always `cursor`). `model` and `keySet` are the active provider's. `keys` is `{ cursor, claude }` booleans and `models` is `{ cursor, claude }` model ids or null. `setupComplete` is true when the active provider has a key and a model and the folder exists. `mode` is `agent` or `plan`. `theme` is `system`, `light`, or `dark`. `folderMissing` is true when a folder path is saved and that path is no longer a directory |
| `flow:settings.save` | `{ folder?, model?, mode?, theme?, provider? }` | settings | Changing `folder` switches to that folder's chat. Changing `folder`, `model`, `mode`, or `provider` is refused with `conflict` while any repo is busy. A `provider` whose adapter is not in this build is refused with `not_ready`. `model` is saved for the provider the patch ends on |
| `flow:key.set` | `{ key, provider? }` | `{}` | `key` is trimmed, then 1 to 500 characters. An omitted `provider` is the active one. Encrypts with `safeStorage`; never returned |
| `flow:key.clear` | `{ provider? }` | `{}` | Renames that provider's key file aside. It does not return the key |
| `flow:models.list` | `{ provider? }` | `{ models: { id, label }[] }` | Needs that provider's key. Each catalog id is listed. A variant with one parameter value is also listed as `<id>-<value>` |
```

Keep the existing wording of lines 43 and 47 after the parts shown for anything this block does not replace. In the repo-list row add `provider?`: the provider a chat with history is pinned to. A command with no `provider` means the active one, so every existing call is still valid.

**`docs/decisions.md`**

Change D-2's second paragraph (line 15) to say `Only `chat/agent/cursor/\*` imports it (D-33).` In D-11 (line 69) change `the prompt `prompt.ts` builds` to `the prompt `prompts/prompt.ts` builds`. Add this entry after D-31 (line 227 and its body):

```markdown
### D-33: The chat code is split into folders, the boundaries are checked, and the provider plumbing is in place (accepted)

`src/main/chat` was four files of 400 to 1 800 lines each. It is now five folders: `agent` (the provider-neutral contract, the registry, and one adapter folder for each SDK), `tools`, `session`, `manager`, and `prompts`. The behavior did not change; each step of the move kept `npm run typecheck` and every `check:*` script as green as on `main`. The manager is built from one `ManagerContext` in `manager/context.ts`. A module takes the context and calls another module through `fn`, and its parameter type (`Ctx<...>`) names the functions it may call, so a new cross-module call shows up in the diff and in typecheck. `.dependency-cruiser.cjs` states the import rules and `npm run check:boundaries` enforces them: the layers, one folder for the SDK, and the seam `agent/types.ts` as the only thing sessions, tools and prompts know about a provider. The same change added the plumbing for a second provider with Cursor as the only one: `ProviderId` and `PROVIDERS` in `shared/providers.ts`, a `provider` in the settings and in each chat file (a chat is pinned at its first message, and an old chat with history reads as Cursor), a second encrypted key slot, a registry, capability flags, and a files service that can take a second folder tree.
**Reason:** Valentin, 2026-12-20. A second provider needs a place to stand, and a rule that is only written in a document stops holding the next time a file is added.
**Rejected:** barrel `index.ts` files (they hide who imports what and make the graph circular); splitting by feature instead of by layer; a unit-test suite as the guard instead of an import check; an ESLint import plugin (it does not read the folder-level rules we need); one pull request for the split and the new provider (the split is a move, so a regression points at one change).
**Accepted trade-off:** a rule change needs a decision here. There is no CI in this repo yet, so the check runs by hand and before a pull request is opened.
```

**`docs/README.md`**

Change the `decisions.md` row (line 17) to end `... D-27 for the AI builder, and D-33 for the chat folders and import boundaries, plus open questions and the Phase 0 spike checklist`. Add `npm run check:providers` and `npm run check:boundaries` to the list of checks, with: `Provider plumbing (the keys, the chat-file migration, the prompt lines, the registry, a pinned chat in the manager) is checked by `npm run check:providers` (`scripts/providers-check.ts`). The import rules are checked by `npm run check:boundaries`.`

**`README.md`**

Add `npm run check:builder`, `npm run check:providers` and `npm run check:boundaries` to the Checks block, and one sentence after the last paragraph: `check:providers` covers the keys, the chat-file migration, the prompt lines, the registry and a pinned chat in the manager. `check:boundaries` covers the import rules.`

**`AGENTS.md`**

Step 9 added the section "Import boundaries". Add one bullet under its sentence: `- A new provider is a new folder `src/main/chat/agent/<name>/`that implements`agent/types.ts`, one entry in `agent/registry.ts`, and one id in `src/shared/providers.ts`. Add its SDK to a rule next to `cursor-sdk-only-in-cursor-provider`.` Do not add anything else.

Check the text against the code: `rg -n "agent-service\.ts|chat/stream\.ts|chat/custom-tools\.ts|chat/prompt\.ts|session-manager\.ts" docs README.md AGENTS.md` must print only lines that use the new paths or say the old file was split. Then run `npm run check:boundaries`. Also read the diff of the documents once: none of them may contain the line `AGENTS.md` forbids.

**Depends on:** Step A18

## UI/UX

There is no new screen and no changed screen. This is a promise of the plan, and the manual list in Step A18 checks it.

- **Setup:** the key box, the model menu, the folder, the mode and the theme look and work as today. There is no provider switch.
- **Chat header and rows:** no badge, no change.
- **Rules and skills screen:** no "For" switch. A rule saved from it still goes to `.cursor/rules/<name>.mdc`. No `.claude` folder is created.
- **The settings the window receives** gain `provider` (always `cursor` for now), `keys` and `models` for both providers. `use-session.ts` (Step 10) fills in the default for the new fields.
- **The only text a user could ever read from this plan:** a chat file hand-edited to `"provider": "claude"` answers a send with the plain message "Claude Code is not available in this build yet", and `flow:settings.save { provider: "claude" }` is refused with the same kind of message. No screen sends either today.
- **Accessibility and layout:** untouched.

## Edge Cases

| Case                                                                        | What happens                                                                                                                                              | Where it is handled                       |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| You start Step 1 with uncommitted changes (the tree today has some)         | `git checkout -b` carries them onto the new branch. Commit or stash them first, or they land in this pull request                                         | Step 1, Open Question 1                   |
| `origin/main` moved after the plan was written                              | Line numbers shift. Search for the code each step names. Rebase before Step 6, the biggest move                                                           | Steps intro                               |
| Another branch edits `src/main/chat/*`                                      | Its changes conflict with the move. Land it first                                                                                                         | Open Question 1                           |
| An old chat file with history and no `provider`                             | Reads as `cursor`. It gets `"provider": "cursor"` after its next message                                                                                  | Step 11, `check:providers`                |
| An old chat file with no history                                            | Reads as no pin. The file stays byte for byte the same, because a null pin is left out                                                                    | Step 11 (`chatToDisk`), `check:providers` |
| A chat file with `"provider": "gemini"` (hand-edited or from a newer build) | Treated as no pin. The file is not moved aside                                                                                                            | Step 11, `check:providers`                |
| `settings.json` with `"provider": "claude"`                                 | The active provider falls back to `cursor` while Claude is not available. The file is not rewritten until the next save                                   | Step 11                                   |
| `settings.json` with no `provider`, no `claudeModel`                        | Loads as before, `provider` is `cursor`                                                                                                                   | Step 11                                   |
| A chat pinned to `claude` while only Cursor is built                        | A send answers "Claude Code is not available in this build yet". It never uses the Cursor key                                                             | Steps 12, A14                             |
| `flow:key.set { provider: "claude" }`                                       | Writes `anthropic.bin`. Nothing reads it in this build. `keys.claude` becomes true                                                                        | Step 11                                   |
| A key is saved while a chat is busy                                         | Refused with `conflict`, as today                                                                                                                         | Step 12                                   |
| Setup's provider changes while a pinned chat is idle                        | The chat keeps its pin. An unpinned idle session is rebuilt on the next send                                                                              | Step 12                                   |
| Reset chat on a pinned chat                                                 | The pin is cleared, an idle session for another provider is disposed                                                                                      | Step 12                                   |
| The model list for a provider with no key                                   | `auth` error "Save a <label> key first", as today for Cursor                                                                                              | Step 12                                   |
| The packaged build                                                          | Nothing in packaging changed. `@cursor/sdk` stays external to the bundle                                                                                  | Step A18                                  |
| A module imports a file that creates a cycle                                | `no-circular` fails. Move the call into `ctx.fn` instead, and add the name to that module's `Ctx<...>` key list                                           | Step 9                                    |
| A manager module calls `fn.<name>` that is not in its key list              | Typecheck fails (`Property '<name>' does not exist`). Add the name to the key list and the "Who calls whom" table                                         | Step 6                                    |
| Two manager modules export a function with the same name                    | `createSessionManager` throws `Two manager modules export <name>` at startup, and every check that builds a manager fails                                 | Step 6                                    |
| The inactive provider's key file exists but cannot be decrypted             | `keys` shows it as saved, because `view()` decrypts only the active key. Switching to that provider makes `keySet` false and Setup asks for the key again | Step 11                                   |
| Someone adds an import that breaks a rule                                   | `check:boundaries` fails. Do not edit the config without asking (`AGENTS.md`)                                                                             | Step 9                                    |
| `dependency-cruiser` cannot resolve a pnpm path                             | The SDK rule uses the unanchored path `node_modules/@cursor/sdk/`, which matches the pnpm layout                                                          | Step 9                                    |
| `typescript` version                                                        | `dependency-cruiser` 18.9.1 needs `typescript` 5.9.3, which the repo already has                                                                          | Step 9                                    |
| A moved file leaves an unused import                                        | `noUnusedLocals` fails typecheck. Remove the import                                                                                                       | every step                                |
| The `git push` safety rule                                                  | Use `git push -u origin HEAD` only. Never a bare push on this branch                                                                                      | Step 1                                    |

## Testing Checklist

The repo has no unit-test runner. The guards are the `check:*` scripts, `check:boundaries`, `check:providers` and a manual list. Run everything in a normal terminal.

**After every step**

- [ ] `npm run typecheck` prints no error other than the two on `main` (`custom-agents-check.ts` line 770, `sidebar-check.ts` line 455).
- [ ] The `check:*` scripts that the step names pass.
- [ ] `git status --short` shows only the files the step lists.

**Gate 1 (Step 8, after the split)**

- [ ] Every `check:*` script gives the same result as on `main`.
- [ ] `npm run build` passes.
- [ ] `npm run dist` prints `native-ok` and `app-ok`, or the pull request says why it was not run.

**Boundaries (Step 9)**

- [ ] `npm run check:boundaries` passes.
- [ ] Each of the eight probe files in Step 9 (and the one in Step A14) makes it fail with the named rule, and the probe is deleted afterwards.

**Gate 2 (Step A18)**

- [ ] `npm run check:providers` passes. It covers: old settings and chat files, an unknown provider id, the two key slots, the empty-chat bytes, the Cursor prompt equal to the old text, `customTools` with and without the side agent, `normalizeToolName`, the rules service default tool, the registry and its Claude stub, and a manager that pins and unpins a chat with fake agents.
- [ ] `rg -n "anthropic-ai|claude-agent-sdk" src package.json .dependency-cruiser.cjs` prints nothing.
- [ ] `git log origin/main..HEAD --oneline` lists the commits.

**Manual (Step A18, with a real Cursor key)**

- [ ] Setup looks the same, with no provider switch.
- [ ] An old profile opens: chats, key and model are intact.
- [ ] A send streams, shows tool cards, and stops.
- [ ] The question card works, and so does Plan mode.
- [ ] A worktree, a group, an agent chat and a builder chat work.
- [ ] Reset chat works. Quit during a reply closes the app.
- [ ] The packaged app answers a message.
- [ ] After a send, the chat file has `"provider": "cursor"`. No `.claude` folder appears in the repo.

## Files to Modify

**New**

| Path                                                                                                                                                                                                                                                                                        | Step      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `src/main/chat/agent/types.ts`, `debug.ts`, `registry.ts`                                                                                                                                                                                                                                   | 2, 5, A14 |
| `src/main/chat/agent/cursor/cursor-agent-service.ts`, `cursor-models.ts`, `cursor-options.ts`, `cursor-resume.ts`, `cursor-side-agent.ts`                                                                                                                                                   | 3         |
| `src/main/chat/tools/types.ts`, `errors.ts`, `delegate-tool.ts`, `question-tool.ts`, `side-tool.ts`, `agent-tool.ts`, `repo-tool.ts`, `group-tool.ts`, `worktree-tools.ts`, `propose-tool.ts`, `custom-tools.ts`                                                                            | 4         |
| `src/main/chat/session/session-error.ts`, `session-types.ts`, `chat-file.ts`, `session-core.ts`, `question-broker.ts`, `context-meter.ts`, `run-events.ts`, `chat-session.ts`                                                                                                               | 5         |
| `src/main/chat/manager/types.ts`, `api.ts`, `context.ts`, `text.ts`, `locks.ts`, `resolve.ts`, `settings-ops.ts`, `repo-list.ts`, `builders.ts`, `agent-chats.ts`, `sessions.ts`, `chat-ops.ts`, `worktree-ops.ts`, `group-ops.ts`, `cleanup-ops.ts`, `delegation.ts`, `session-manager.ts` | 6         |
| `src/shared/prompt-lines.ts`                                                                                                                                                                                                                                                                | 7         |
| `.dependency-cruiser.cjs`                                                                                                                                                                                                                                                                   | 9         |
| `src/shared/providers.ts`                                                                                                                                                                                                                                                                   | 10        |
| `src/shared/tool-name.ts`                                                                                                                                                                                                                                                                   | A15       |
| `scripts/providers-check.ts`                                                                                                                                                                                                                                                                | A17       |

**Moved (`git mv`)**

| From                                         | To                                                   | Step |
| -------------------------------------------- | ---------------------------------------------------- | ---- |
| `src/main/chat/agent-errors.ts`              | `src/main/chat/agent/errors.ts`                      | 2    |
| `src/main/chat/tool-summary.ts`              | `src/main/chat/agent/tool-summary.ts`                | 3    |
| `src/main/chat/stream.ts`                    | `src/main/chat/agent/cursor/cursor-stream.ts`        | 3    |
| `src/main/chat/prompt.ts`, `agent-prompt.ts` | `src/main/chat/prompts/prompt.ts`, `agent-prompt.ts` | 7    |

**Deleted**

`src/main/chat/agent-service.ts` (Step 3), `custom-tools.ts` (Step 4), `chat-session.ts` (Step 5), `session-manager.ts` (Step 6).

**Edited**

| Path                                                                                                                                                                                                                | Step            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| `src/main/index.ts`                                                                                                                                                                                                 | 2 to 6, 12, A14 |
| `src/main/ipc.ts`                                                                                                                                                                                                   | 5, 10           |
| `src/shared/ipc.ts`, `src/shared/instruction-draft.ts`                                                                                                                                                              | 10, A16         |
| `src/main/store/settings-store.ts`                                                                                                                                                                                  | 11              |
| `src/main/instructions/rules-skills-service.ts`, `builder-prompt.ts`                                                                                                                                                | 7, A16          |
| `src/renderer/app/use-session.ts`                                                                                                                                                                                   | 10              |
| `scripts/github-check.ts`, `jira-check.ts`, `clickup-check.ts`, `sidebar-check.ts`, `custom-agents-check.ts`, `context-check.ts` and other scripts that import a moved file                                         | 5, 6, 10, 11    |
| `package.json`, `package-lock.json`, `pnpm-lock.yaml`                                                                                                                                                               | 9, A17          |
| `AGENTS.md`                                                                                                                                                                                                         | 9, A19          |
| `docs/architecture.md`, `ai-service.md`, `custom-tools.md`, `worktrees.md`, `dependency-graph.md`, `project-graph.md`, `session-and-questions.md`, `ipc-contract.md`, `decisions.md`, `docs/README.md`, `README.md` | A19             |

Each step's own "Files" line is the exact list for that step. If the lists disagree, the step wins.

## Implementation Order

| #   | Step                                                     | Needs | Commit subject                            |
| --- | -------------------------------------------------------- | ----- | ----------------------------------------- |
| 1   | Create the feature branch, record the baseline           | none  | none                                      |
| 2   | The agent contract (`agent/types.ts`, `agent/errors.ts`) | 1     | Add the agent contract                    |
| 3   | Move the Cursor adapter into `agent/cursor/`             | 2     | Move the Cursor adapter into agent/cursor |
| 4   | Split the custom tools into `tools/`                     | 3     | Split the custom tools                    |
| 5   | Split the chat session into `session/`                   | 4     | Split the chat session                    |
| 6   | Split the session manager into `manager/`                | 5     | Split the session manager                 |
| 7   | Move the prompts into `prompts/`                         | 6     | Move the prompts                          |
| 8   | Gate 1: typecheck, checks, packaged build                | 7     | none                                      |
| 9   | Enforce the import boundaries                            | 8     | Enforce the import boundaries             |
| 10  | `ProviderId`, settings schema, IPC schema                | 9     | Add the provider id and schema            |
| 11  | Settings store: provider, second key, chat-file pin      | 10    | Store the provider and a second key       |
| 12  | Session and manager know their provider                  | 11    | Pin a chat to its provider                |
| 13  | Prompt lines per provider                                | 12    | Prompt lines per provider                 |
| A14 | Registry with Cursor only                                | 13    | Add the provider registry                 |
| A15 | Capability flags and tool-name hooks                     | A14   | Add capability flags                      |
| A16 | Rules and skills service takes a tool tree               | A15   | Parameterize the rules service            |
| A17 | `check:providers` with a fake provider                   | A16   | Add check:providers                       |
| A18 | Gate 2: verification and the manual list                 | A17   | none                                      |
| A19 | Documentation (D-33)                                     | A18   | Document the chat folders and providers   |

Steps 2 to 7 can not run in parallel: each one fixes imports that the next one moves. Steps 10 and 11 touch different files, but Step 11 needs the `ProviderId` type from Step 10. Keep the order.

**Where to stop.** Steps 1 to 9 are a pure move and are already a safe pull request on their own. If review of the move takes long, open that as the first pull request and the rest (Steps 10 to A19) as a second, and plan B as the third. Do not push to `main`: see Step 1.

## Documentation Update

Step A19 is the documentation step, and it is the last step of this plan. It updates:

- `docs/architecture.md` (module diagram, module table, data ownership, SDK boundary, folder layout)
- `docs/ai-service.md` (file table, the registry, the provider facts)
- `docs/custom-tools.md`, `docs/worktrees.md`, `docs/session-and-questions.md` (new paths, the pin, Reset chat)
- `docs/dependency-graph.md` and `docs/project-graph.md` (folders, counts, "Boundaries are enforced")
- `docs/ipc-contract.md` (the `provider` fields)
- `docs/decisions.md` (D-33)
- `docs/README.md`, `README.md`, `AGENTS.md` ("Import boundaries" was added in Step 9; Step A19 adds one bullet)

Plan B documents only what it changes, and writes D-34.

## Open Questions

Only questions that are still open for plan A. The decided one: plan A and plan B are two pull requests, A first.

1. **The follow-up work on the tree.** The checkout used to write this plan has uncommitted changes on top of `origin/main` (`05053fc`): a 4-line change in `session-manager.ts`, edits in `scripts/custom-agents-check.ts`, `sidebar-check.ts`, `worktree-check.ts`, `implement-check.ts`, `tool-summary-check.ts`, `AppScreen.tsx`, `use-chat.ts` (removes two helpers), and nine docs, among them the D-32 entry in `docs/decisions.md`. The `session-manager.ts` change adds the `callerName === undefined` guard to the third delegation watch, the one in `runGroupChat` (old lines 1505 to 1507). The other two watches, in `runRepoChat`, already have it on `origin/main`. Step 6's `manager/delegation.ts` has the guard in all three, which is the follow-up's version. Does that work land before plan A starts? The plan assumes yes: merge it, then branch (Step 1), and the plan is exact. If no, take the `runGroupChat` watch from `git show origin/main:src/main/chat/session-manager.ts` (no guard there) so Step 6 stays a pure move, and the line numbers of the scripts and docs in Steps 10, 11 and A19 can shift by a few lines. Blocks Step 1.
2. **No CI.** `check:boundaries` and `check:providers` run by hand. Should the repo get a GitHub Actions job (typecheck, every `check:*`, `check:boundaries`) before or with this pull request? This plan adds none. Does not block the steps.
3. **The two typecheck errors on `main`** (`scripts/custom-agents-check.ts` line 770, `scripts/sidebar-check.ts` line 455). Fix them in a separate small pull request first, so the gate reads "typecheck passes" with no exception? This plan leaves them alone. Does not block the steps.
4. **D-32.** The code and `docs/session-and-questions.md` refer to D-32 (worktree opt-in runs). `docs/decisions.md` on `origin/main` ends with D-31, but the uncommitted follow-up adds the D-32 entry ("The current checkout is the default; a worktree is a per-run choice"). It lands with that work (question 1). This plan writes D-33 and assumes D-32 is there. If the follow-up does not land first, D-33 still gets its number, and the gap stays until D-32 is written. Does not block the steps.
5. **Capability values for Claude.** `PROVIDER_CAPABILITIES.claude` is `{ planMode: true, sideAgent: true }` as a starting guess. Plan B's spike confirms or changes it. Does not block this plan.
6. **Wording of the Claude side-agent and implement-plan lines.** The Cursor lines name `claude-sonnet-5-5-high`, `~/.cursor/skills` and the Task tool. Plan B writes the Claude entry of the prompt table. Does not block this plan.

## Handoff to plan B

Plan B is `/Users/valentinbarakov/Projects/flowFE/.cursor/plans/claude_code_provider_detailed.plan.md`. Its table "What this plan assumes from plan A" lists what it needs. This section says what plan A really delivers. Compare it with that table before plan B's Step 14. Where this section differs, plan B follows this section.

**Start state for plan B:** `origin/main` with plan A merged. `npm run check:boundaries` and `npm run check:providers` pass. `npm run typecheck` has at most the two errors from the baseline (Open Question 3). No file under `src/main/chat/agent/claude/` exists, and nothing imports `@anthropic-ai/claude-agent-sdk`.

### What plan A delivers, by file

| File                                            | Exports and signatures                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/providers.ts`                       | `ProviderIdSchema` (`z.enum(["cursor","claude"])`), `type ProviderId`, `PROVIDER_IDS`, `DEFAULT_PROVIDER = "cursor"`, `type ProviderFacts = { label, keyLabel, keyPlaceholder, keyHelp, available }`, `PROVIDERS: Record<ProviderId, ProviderFacts>`, `otherProvider(p)`, `type ProviderCapabilities = { planMode: boolean; sideAgent: boolean }`, `PROVIDER_CAPABILITIES: Record<ProviderId, ProviderCapabilities>` |
| `src/shared/tool-name.ts`                       | `normalizeToolName(name): string` (lower case, `-` becomes `_`)                                                                                                                                                                                                                                                                                                                                                      |
| `src/shared/prompt-lines.ts`                    | `PROJECT_FIRST`, `PROJECT_WINS`, `ASK_USER`, `seedLines(seed)`, `type SeedMessage`                                                                                                                                                                                                                                                                                                                                   |
| `src/shared/instruction-draft.ts`               | `type InstructionTool = "cursor"`, `type InstructionTree = { dir, ruleExt, agentsFile, label }`, `INSTRUCTION_TREES`, `draftFile(draft, tool = "cursor")`                                                                                                                                                                                                                                                            |
| `src/shared/ipc.ts`                             | `SettingsSchema` with `provider`, `keys: { cursor, claude }`, `models: { cursor, claude }`; `RepoListItemSchema.provider?`; `flow:key.set { key, provider? }`, `flow:key.clear { provider? }`, `flow:models.list { provider? }`, `flow:settings.save { provider? }`                                                                                                                                                  |
| `src/main/chat/agent/types.ts`                  | `EnsureInput`, `SendInput`, `AgentStreamEvent`, `SideUpdate`, `AgentService { prepare, listModels, ensure, beginSend, cancel, dispose }`, `AgentHooks = { ask: AskUser } & Delegates`                                                                                                                                                                                                                                |
| `src/main/chat/agent/errors.ts`                 | `class Cancelled`, `class AgentCallError(code: "auth" \| "agent_error", message, retryable)`                                                                                                                                                                                                                                                                                                                         |
| `src/main/chat/agent/tool-summary.ts`           | `delegateLabel`, `proposalLabel`, `taskFields`, `toolDetail(args, cwd, toolName = "")`, `taskActivity`, `TaskActivity`                                                                                                                                                                                                                                                                                               |
| `src/main/chat/agent/registry.ts`               | `type AgentFactories`, `createUnavailableAgentService(message)`, `createProviderRegistry(factories = FACTORIES)` returning `{ create(provider, hooks), listModels(provider, apiKey) }`. `FACTORIES` is private to the file                                                                                                                                                                                           |
| `src/main/chat/agent/cursor/*`                  | `cursor-agent-service.ts` (`createCursorAgentService(hooks)`), `cursor-stream.ts`, `cursor-models.ts`, `cursor-options.ts`, `cursor-resume.ts`, `cursor-side-agent.ts`. `SideContext` is still in `cursor-side-agent.ts`                                                                                                                                                                                             |
| `src/main/chat/tools/custom-tools.ts`           | `customTools(ask, runSide, delegates = {}, sideModel = SONNET_MODEL, capabilities = PROVIDER_CAPABILITIES.cursor): Record<string, CustomTool>`; `tools/types.ts`: `CustomTool`, `Json`, `Delegates`; `SONNET_MODEL`                                                                                                                                                                                                  |
| `src/main/store/settings-store.ts`              | `readKey(provider)`, `setKey(key, provider = "cursor")`, `clearKey(provider = "cursor")`, `chatProvider(repoPath, chatId?): ProviderId \| null`, `view()` with `provider`, `keys`, `models`, `keySet`, `model` (`keys` decrypts only the active provider's key; the other counts when its file is not empty); `SettingsPatch` accepts `provider` and `model` (the model goes to the provider the patch ends on)      |
| `src/main/chat/session/*`, `manager/*`          | `RepoSession.provider()`; `createAgents(ask, delegates, provider)`; `listModels(provider, key)`; `sharedBlock(repoPath, provider)` in `manager/sessions.ts`; the pin is written by `session/chat-session.ts` with the first message and cleared by `manager/chat-ops.ts` `reset`                                                                                                                                     |
| `src/main/chat/prompts/prompt.ts`               | `type ProviderLines = { implementPlan, prReview, sideAgent }`, `linesFor(provider)`, `buildPrompt(userText, seed, shared = [], provider = "cursor")`                                                                                                                                                                                                                                                                 |
| `src/main/instructions/rules-skills-service.ts` | every method has a trailing optional `tool?: InstructionTool`. Private helpers `treeOf(tool?)`, `ensureInside(root, treeDir, parts)`, `skillDir(root, tree, name)`                                                                                                                                                                                                                                                   |
| `.dependency-cruiser.cjs`, `package.json`       | `check:boundaries`; rules including `cursor-sdk-only-in-cursor-provider`, `cursor-and-claude-are-separate`, `claude-does-not-import-cursor`, `session-tools-prompts-use-the-seam`, `only-the-registry-knows-the-adapters`, `registry-only-in-index`, `session-below-manager`, `tools-below-sessions`, `prompts-are-text`, `not-to-unresolvable`                                                                      |
| `src/main/chat/manager/context.ts`              | `ManagerContext`, `Ctx<K>` (a module's context with only the `fn` names it calls), `createContext(options)`                                                                                                                                                                                                                                                                                                          |
| `scripts/providers-check.ts`, `package.json`    | `check:providers` with a fake provider                                                                                                                                                                                                                                                                                                                                                                               |
| `docs/decisions.md`                             | D-33                                                                                                                                                                                                                                                                                                                                                                                                                 |

### Where plan A differs from plan B's assumptions table

1. **`PROVIDERS` has an extra field `available`.** `claude.available` is `false`. Plan B must set it to `true` in the same change that registers the Claude factory. The settings refuse a provider whose `available` is false (the `flow:settings.save` guard in `manager/settings-ops.ts`) and `activeProvider` in the settings store falls back to Cursor.
2. **The prompt table is `PROVIDER_LINES` plus `linesFor`, not `LINES`.** `PROVIDER_LINES` is a private `Partial<Record<ProviderId, ProviderLines>>` in `prompts/prompt.ts`. Plan B adds a `claude` entry to it in place. A provider with no entry gets the Cursor lines.
3. **`customTools` has a fifth parameter `capabilities`.** A four-argument call still compiles, because it defaults to the Cursor flags, but the defaults are for the check scripts only. The Cursor adapter passes all five arguments, and plan B's Claude service must too: its own side model and `PROVIDER_CAPABILITIES.claude`.
4. **Capability flags exist** (`planMode`, `sideAgent`). Plan B's table said "assumed". The `claude` row is a starting guess (`true`, `true`). The session refuses Plan mode for a provider with `planMode: false`, and `customTools` leaves out `run_review` and `run_architect` for `sideAgent: false`. Plan B's spike confirms the values.
5. **The tool-name hook is `normalizeToolName`** in `src/shared/tool-name.ts`. `tool-summary.ts` and `cursor-stream.ts` use it. Plan B maps Claude's names in `claude-tool-names.ts` and may call it too.
6. **The registry's Claude stub is an `AgentService`, not a throwing factory.** `createUnavailableAgentService(message)` returns a service whose `listModels`, `ensure` and `beginSend` reject with `AgentCallError("agent_error", "Claude Code is not available in this build yet", false)`. Plan B replaces the `claude` entry in `FACTORIES` with `createClaudeAgentService`. `createProviderRegistry(factories)` takes the map as an optional argument so a check can pass a fake.
7. **`InstructionTool` is `"cursor"` only.** Plan B widens it to `ProviderId`, adds the `claude` entry to `INSTRUCTION_TREES` (`dir: ".claude"`, `ruleExt: ".md"`, `agentsFile: "CLAUDE.md"`), and adds the Claude parse and render. Until then, `treeOf` accepts only `cursor`. No IPC command, schema or window code carries `tool` yet: plan B adds `tool?` to the `flow:rules.*`, `flow:skills.*`, `flow:agentsmd.*` and `flow:builder.start` schemas.
8. **The SDK rule for Claude is written in Step 9's text, not in the config file.** Plan B's Step 14 adds the `claude-sdk-only-in-claude-provider` entry shown there, once `node_modules/@anthropic-ai/claude-agent-sdk/` exists.
9. **`check:providers` has plan A's cases already** (settings, chat file, prompt lines, registry, manager pin and reset, rules service default tool, capabilities, `normalizeToolName`). Plan B appends its Claude cases to the same file. The script was written but not run while planning.
10. **D-33 is plan A. D-34 is plan B.** D-32 comes with the worktree follow-up (Open Questions 1 and 4).
11. **`index.ts`** builds `const providers = createProviderRegistry()` and passes `listModels: (provider, key) => providers.listModels(provider, key)` and `createAgents: (ask, delegates, provider) => providers.create(provider, { ask, ...delegates })` to the manager. Plan B's Step 19 edits only `registry.ts`.
12. **The adapter rule is tight.** After Step A14 only `agent/registry.ts` may import `agent/cursor/` or `agent/claude/`. Plan B's Claude folder is covered by the same rules without edits; it only adds the Claude SDK rule.

### What plan B must not assume

- That a Claude key is read anywhere. `anthropic.bin` is written by `setKey(key, "claude")` and read by `readKey("claude")`, and `keys.claude` is in the settings. Nothing else uses it.
- That the window sends `provider` or `tool`. No window code does.
- That the settings accept `provider: "claude"`. They refuse it until `PROVIDERS.claude.available` is `true`.
