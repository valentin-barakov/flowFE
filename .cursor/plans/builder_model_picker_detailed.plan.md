---
name: Builder model picker (detailed)
overview: "Detailed implementation plan for a model dropdown in the AI builder chat (New skill with AI, New rule with AI). The choice is per builder chat: it starts on the app model, applies from the next message, and is forgotten when the builder closes. High-level plan: ~/.cursor/plans/builder_model_picker_2807aebe.plan.md"
todos:
  - id: contract
    content: "Steps 1-2: flow:builder.model command and main handler"
    status: completed
  - id: manager
    content: "Step 3: BuilderRecord.model, setBuilderModel, builderBinding.model"
    status: completed
  - id: renderer
    content: "Steps 4-7: BuilderApi, use-chat, AppScreen wiring, BuilderPane select, styles"
    status: completed
  - id: verify
    content: "Steps 8-9: extend check:builder and update docs"
    status: completed
isProject: false
---

# Builder model picker (detailed)

## How it works

The builder chat is the split view you get from **New skill with AI** or **New rule with AI**. Today it always talks to the model set in the main chat header. The user has no way to change it there.

This change adds a **Model** dropdown to the top of the builder's chat column, beside the title. The dropdown starts on the app model. The user can pick another one before the first message or between messages.

### Pick a model for one builder

The pick belongs to that one builder chat. It does not change the app model, other builders, or the main chat header. When the user closes the builder, the pick is gone. The next builder starts on the app model again.

The new model is used from the next message. The agent already sends the model with every message, so nothing restarts and the conversation keeps going. The dropdown is disabled while the builder is working, because the model only changes between messages.

```mermaid
sequenceDiagram
    participant U as User
    participant P as Builder pane
    participant M as Main process
    participant A as Builder agent
    U->>P: pick a model
    P->>M: flow:builder.model (builder id, model)
    M->>M: remember it for this builder
    M-->>P: ok
    U->>P: send a message
    P->>M: flow:chat.send (builder id)
    M->>A: send with the remembered model
```

### When something goes wrong

If the builder is busy or already closed, main refuses the change and the pane shows the error under the title. The dropdown goes back to the model it had. If the picked model is not in the model list the SDK returns, main quietly uses the app model for that message. Custom agents already behave this way.

## Overview

Add one new command, `flow:builder.model`, that stores a model id on a builder chat in the main process. The builder's session binding returns that id, and the existing `resolveModel` path in `chat-session.ts` uses it. The builder pane gets a model `<select>` that calls the command.

In scope: the command, the session manager change, the renderer plumbing, the dropdown, a style tweak, the extended check script, and the docs.

Out of scope: saving the pick between builders, changing the app-wide model from the builder, a model picker for custom agent chats, and showing a note when the fallback happens.

## Pros / Cons

**Pros**

- Reuses `AgentBinding.model()` and `resolveModel`, which custom agents already use. No change to `agent-service.ts` or `chat-session.ts`.
- The model is sent per message, so no agent restart and no lost context.
- The app model stays the single source of truth for everything else.

**Cons**

- One new IPC command and one new manager method to keep in the contract and docs.
- The pick is lost on close. That is intended, but it means a user who always wants a different model must re-pick it each time.
- An unlisted model falls back silently. The dropdown can then show a model that was not used.

**Rejected**

- Reusing `flow:settings.save` for the builder. That changes the model for every chat and is blocked while anything is busy.
- Passing the model on every `flow:chat.send`. That would change the command used by all chats for a builder-only need.

## Pseudocode

```text
Renderer: BuilderPane
  picked = null                          // nothing picked yet
  shown = picked ?? api.defaultModel     // untouched builder follows the app model
  on select change(value):
    if value is empty, equals shown, or a change is in flight: return
    changing = true; clear model error
    error = await api.setModel(builderName, value)
    if error is null: picked = value
    else: modelError = error             // select snaps back to shown
    changing = false
  select is disabled while the chat is busy, a change is in flight, or the list is empty

Main: flow:builder.model(name, model)
  parse input: name matches bld_ + 8 hex, model is 1..200 chars
  manager.setBuilderModel(name, model)

Manager: setBuilderModel(name, model)
  record = builderRecord(name)           // throws not_found when closed
  if the builder's session is busy: throw conflict
  record.model = model                   // null until first pick

Manager: builderBinding(name, record).model()
  return record.model                    // was: null

Chat session: send(text)
  modelId = resolveModel(key, appModel)
    wanted = binding.model()
    if wanted is null or equals appModel: appModel
    else if wanted is in agents.listModels(): wanted
    else: appModel
  agents.beginSend({ modelId, ... })
```

## Current State Analysis

**Exists**

- ✅ `AgentBinding.model(): string | null` in `src/main/chat/chat-session.ts`, used by `resolveModel`. It validates the id against `agents.listModels` and falls back to the app model.
- ✅ `builderBinding` in `src/main/chat/session-manager.ts` returns `model: () => null`.
- ✅ `BuilderRecord = { repoPath; root; kind }`, set in `startBuilder`, read by `builderRecord(name)`, which throws `not_found` when the builder is gone.
- ✅ The agent gets the model on each `agent.send({ model })` in `src/main/chat/agent-service.ts`, and `ensure` reuses the open agent for the same folder. A new model needs no restart.
- ✅ `COMMANDS` in `src/shared/ipc.ts` has `flow:builder.start` and `flow:builder.discard`. `registerIpc` registers every key of `COMMANDS` and validates input and output, so a new key is registered with no other main-side wiring beyond the `run` switch.
- ✅ `BuilderNameSchema` (`bld_` + 8 hex) and `None` in `src/shared/ipc.ts`.
- ✅ `BuilderApi` in `src/renderer/instructions/builder-api.ts`, built in `AppScreen.tsx` from `useChat` and the reducer.
- ✅ `modelChoices(models, selected)` and the `.model-picker` style, used by the header picker in `src/renderer/chat/Chat.tsx`.
- ✅ `state.models: ModelChoice[]` and `state.settings.model: string | null`.
- ✅ `scripts/instruction-builder-check.ts` (`npm run check:builder`) with `managerFor`, `fakeAgents`, and the schema checks for the builder commands.

**Missing**

- ✅ A command to set a builder's model. COMPLETED in Step 2
- ✅ `model` on `BuilderRecord`, `setBuilderModel` on the manager, and a binding that returns it. COMPLETED in Step 3
- ✅ `models`, `defaultModel`, and `setModel` on `BuilderApi`. COMPLETED in Step 4
- ✅ A model select in `BuilderPane`. COMPLETED in Step 5
- ✅ Check cases for the new command. COMPLETED in Step 8
- ✅ Doc entries. COMPLETED in Step 9

## Implementation Steps

### ✅ Step 1: Add the `flow:builder.model` command

Added `flow:builder.model` to `COMMANDS` in `src/shared/ipc.ts`. Input is `{ name, model }` (`model` is 1 to 200 characters); output is `None`.

**File**: `src/shared/ipc.ts`

**Changes**:
- Add the command after `flow:builder.discard`. It takes the builder id and a model id. The model length limit matches `agentModel` in the same file.

**Code Location**: Right after the `"flow:builder.discard"` entry, around line 516.

**Example Implementation**:

```typescript
  "flow:builder.discard": { input: z.object({ name: BuilderNameSchema }).strict(), output: None },
  "flow:builder.model": {
    input: z.object({ name: BuilderNameSchema, model: z.string().min(1).max(200) }).strict(),
    output: None,
  },
```

**Depends on**: none

### ✅ Step 2: Handle the command in main

`run` handles `flow:builder.model` by calling `manager.setBuilderModel(name, model)` and returning `{}`. `setBuilderModel` is still added in Step 3, so this call does not typecheck yet.

**File**: `src/main/ipc.ts`

**Changes**:
- Add a `case` that calls `manager.setBuilderModel` and returns `{}`.

**Code Location**: In `run`, after the `"flow:builder.discard"` case, around line 190.

**Example Implementation**:

```typescript
    case "flow:builder.discard":
      await manager.discardBuilder((input as InputOf<"flow:builder.discard">).name);
      return {} as OutputOf<C>;
    case "flow:builder.model": {
      const body = input as InputOf<"flow:builder.model">;
      manager.setBuilderModel(body.name, body.model);
      return {} as OutputOf<C>;
    }
```

**Depends on**: Steps 1 and 3

### ✅ Step 3: Store the model on the builder record

`BuilderRecord.model` starts null, `setBuilderModel` stores a pick (`conflict` while busy, `not_found` when closed), and `builderBinding` returns that model.

**File**: `src/main/chat/session-manager.ts`

**Changes**:
- Add `setBuilderModel` to the `SessionManager` type.
- Add `model: string | null` to `BuilderRecord`.
- Set `model: null` in `startBuilder`.
- Return `record.model` from `builderBinding`.
- Add `setBuilderModel` and export it from the returned object.

**Code Location**: The type near line 51, `BuilderRecord` near line 75, `builderBinding` near line 206, `startBuilder` near line 233, a new function after `discardBuilder` near line 250, and the returned object near line 881.

**Example Implementation**:

```typescript
// SessionManager type, after discardBuilder
  /** Sets the model one builder chat uses from its next message. `conflict` while it is busy, `not_found` when it is closed. */
  setBuilderModel(name: string, model: string): void;
```

```typescript
/** A builder chat is not a repo. It works for one repo folder and lives until the editor closes it. */
type BuilderRecord = { repoPath: string; root: string; kind: InstructionKind; /** null means the app model. */ model: string | null };
```

```typescript
  function builderBinding(name: string, record: BuilderRecord): AgentBinding {
    return {
      chatId: name,
      mode: "agent",
      prompt: (text, seed) =>
        buildBuilderPrompt({ kind: record.kind, repoPath: record.repoPath, workspaceRoot: record.root, text, seed }),
      model: () => record.model,
    };
  }
```

```typescript
    builders.set(name, { repoPath: target.path, root: workspaceRoot(), kind, model: null });
```

```typescript
  function setBuilderModel(name: string, model: string): void {
    const record = builderRecord(name);
    if (sessions.get(name)?.isBusy() === true) {
      throw new SessionError("conflict", "Wait for the builder to finish", false);
    }
    record.model = model;
  }
```

```typescript
    startBuilder,
    discardBuilder,
    setBuilderModel,
```

**Data Flow**: Written by `setBuilderModel`. Read by `builderBinding().model()`, which `resolveModel` calls on every send. The record is deleted on discard, so the pick leaves with it.

**Depends on**: none

### ✅ Step 4: Extend the renderer builder API and wire it

`BuilderApi` has `models`, `defaultModel`, and `setModel`. `useChat` returns `setBuilderModel`, and `AppScreen` fills the three fields.

**Files**: `src/renderer/instructions/builder-api.ts`, `src/renderer/app/use-chat.ts`, `src/renderer/app/AppScreen.tsx`

**Changes**:
- `BuilderApi` gets the model list, the app model, and a setter that resolves to an error text or null.
- `useChat` gets `setBuilderModel`.
- `AppScreen` fills the three new fields.

**Code Location**: The type body in `builder-api.ts`, next to `discard`. In `use-chat.ts`, after `discardBuilder` near line 270 and in the returned object near line 306. In `AppScreen.tsx`, the `builderApi` object near line 204.

**Example Implementation**:

```typescript
// src/renderer/instructions/builder-api.ts
import type { ChatSlice, ModelChoice } from "../state.js";

export type BuilderApi = {
  slice(name: string): ChatSlice;
  /** The models the app lists. */
  models: ModelChoice[];
  /** The app model. A builder with no pick of its own uses this one. Empty when none is set. */
  defaultModel: string;
  // ...existing members
  /** Resolves to an error text, or null when the model was set. */
  setModel(name: string, model: string): Promise<string | null>;
  discard(name: string): Promise<void>;
};
```

```typescript
// src/renderer/app/use-chat.ts, after discardBuilder
  /** Sets the model of one builder chat. Resolves to an error text, or null when it was set. */
  async function setBuilderModel(name: string, model: string): Promise<string | null> {
    const result = await window.flow.invoke("flow:builder.model", { name, model });
    return result.ok ? null : result.error.message;
  }
```

```typescript
// src/renderer/app/use-chat.ts, returned object
    startBuilder,
    discardBuilder,
    setBuilderModel,
```

```typescript
// src/renderer/app/AppScreen.tsx
  const builderApi: BuilderApi = {
    slice: (name) => state.chats[name] ?? emptySlice(),
    models: state.models,
    defaultModel: state.settings?.model ?? "",
    start: chat.startBuilder,
    // ...existing members
    setModel: chat.setBuilderModel,
    discard: chat.discardBuilder,
  };
```

**Depends on**: Step 1

### ✅ Step 5: Add the model select to the builder pane

Added a labelled model `<select>` in `BuilderPane`. `picked` updates only after `setModel` succeeds, so a failed change leaves the previous value on screen.

**File**: `src/renderer/instructions/BuilderPane.tsx`

**Changes**:
- Import `modelChoices`.
- Add `picked`, `changing`, and `modelError` state.
- Add `changeModel`.
- Render a labelled `<select>` in `.builder-head`, between the title and Close.
- Show `modelError` under the header.

**Code Location**: Imports at the top. State beside the other `useState` calls near line 43. `changeModel` after `save`. The select in the `.builder-head` block near line 86. The error paragraph before the `OpenFileProvider` near line 104.

**Example Implementation**:

```tsx
import { modelChoices } from "../setup/Setup.js";
```

```tsx
  const [picked, setPicked] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  // Untouched, the builder follows the app model, the same as main does.
  const shownModel = picked ?? api.defaultModel;
  const choices = modelChoices(api.models, shownModel === "" ? null : shownModel);
```

```tsx
  async function changeModel(model: string): Promise<void> {
    if (model === "" || model === shownModel || changing) return;
    setChanging(true);
    setModelError(null);
    const failure = await api.setModel(name, model);
    setChanging(false);
    if (failure === null) setPicked(model);
    else setModelError(failure);
  }
```

```tsx
        <div className="builder-head">
          <h2>New {noun} with AI</h2>
          <label className="sr" htmlFor={`builder-model-${name}`}>
            Model
          </label>
          <select
            id={`builder-model-${name}`}
            className="model-picker"
            title="Applies from the next message in this chat"
            value={shownModel}
            disabled={busy || changing || choices.length === 0}
            onChange={(event) => void changeModel(event.target.value)}
          >
            {choices.map((model) => (
              <option key={model.id} value={model.id}>
                {model.label}
              </option>
            ))}
          </select>
          <button type="button" className="btn" onClick={close}>
            Close
          </button>
        </div>
        {modelError !== null ? (
          <p className="error" role="alert">
            {modelError}
          </p>
        ) : null}
```

**Data Flow**: `picked` is written only after main accepts the change. The select value is `picked ?? api.defaultModel`, so a failed change leaves the old value on screen. The pane unmounts when the builder closes, so `picked` is dropped with the builder.

**Depends on**: Step 4

### ✅ Step 6: Place the picker in the header

Moved `margin-left: auto` from `.builder-head .btn` to `.builder-head .model-picker`, so the picker and Close sit together on the right.

Review fix: the title ellipsizes when the window is narrow (the picker and Close do not shrink), and the model error under the header uses the same spacing as `.notice`.

**File**: `src/renderer/styles.css`

**Changes**:
- Move the auto margin from the Close button to the picker, so the picker and Close sit together on the right.

**Code Location**: The `.builder-head` rules, lines 636-638.

**Example Implementation**:

```css
.builder-head { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-bottom: 1px solid var(--line); }
.builder-head h2 { margin: 0; font-size: 14px; }
.builder-head .model-picker { margin-left: auto; }
```

The old rule `.builder-head .btn { margin-left: auto; }` is removed. `.model-picker` keeps its `width: 9.5rem; max-width: 40vw` from line 294.

**Depends on**: Step 5

### ✅ Step 7: Check the typecheck

`npm run typecheck` passed (main and renderer configs).

**File**: none

**Changes**:
- Run `npm run typecheck`. It builds both the main and renderer configs, so a missing `setBuilderModel` on a `SessionManager` mock or a `BuilderApi` literal shows up here.

**Depends on**: Steps 1-6

### ✅ Step 8: Extend the builder check script

`managerFor` takes an optional agent factory. `modelAgents` records each send's model. The command-input test covers `flow:builder.model`, and two tests cover per-builder use, fallback, and the busy and closed refusals.

**File**: `scripts/instruction-builder-check.ts`

**Changes**:
- Let `managerFor` take an optional agent factory.
- Add `modelAgents`, a fake agent service whose model list is not empty and that records the model of each send.
- Add the schema case to the existing command-input test.
- Add two tests: the pick is used, falls back, and is isolated per builder; and the busy and closed refusals.

**Code Location**: `managerFor` near line 145. The schema test near line 64. New tests after `"a draft for a closed builder is dropped"`, near line 227.

**Example Test Cases**:

```typescript
function managerFor(
  box: Box,
  seen: Delegates[],
  prompts: string[],
  events: FlowEvent[],
  files?: RulesSkills,
  agents?: (ask: unknown, delegates?: Delegates) => AgentService,
) {
  // ...unchanged
    createAgents: (agents ?? fakeAgents(seen, prompts)) as never,
  // ...unchanged
}

/** Lists two models and records the model of every send. `hold` keeps a send running. */
function modelAgents(used: string[], hold = false): (ask: unknown, delegates?: Delegates) => AgentService {
  return () => ({
    prepare() {},
    async listModels() {
      return [
        { id: "composer-2", label: "Composer 2" },
        { id: "gpt-5", label: "GPT 5" },
      ];
    },
    async ensure() {
      return { agentId: "agent-1", restored: false };
    },
    async beginSend(input) {
      used.push(input.modelId);
      if (hold) return;
      input.onEvent({ type: "delta", text: "ok" });
      input.onEvent({ type: "done", stopReason: "end" });
    },
    async cancel() {},
    async dispose() {},
  });
}
```

```typescript
// in "rules and skills commands take an optional scope, and builder commands check their input"
  const model = COMMANDS["flow:builder.model"].input;
  assert.equal(model.safeParse({ name: "bld_1a2b3c4d", model: "gpt-5" }).success, true);
  assert.equal(model.safeParse({ name: "bld_1a2b3c4d", model: "" }).success, false);
  assert.equal(model.safeParse({ name: "bld_1a2b3c4d", model: "x".repeat(201) }).success, false);
  assert.equal(model.safeParse({ name: "../x", model: "gpt-5" }).success, false);
  assert.equal(model.safeParse({ name: "bld_1a2b3c4d", model: "gpt-5", extra: 1 }).success, false);
```

```typescript
test("a builder chat uses its own model from the next message, and falls back to the app model", async () => {
  const box = sandbox();
  const used: string[] = [];
  const { manager } = managerFor(box, [], [], [], undefined, modelAgents(used));
  try {
    const first = manager.startBuilder("api", "skill");
    const other = manager.startBuilder("web", "rule");
    await manager.send(first.name, "one");
    manager.setBuilderModel(first.name, "gpt-5");
    await manager.send(first.name, "two");
    await manager.send(other.name, "three"); // another builder keeps the app model
    manager.setBuilderModel(first.name, "not-listed");
    await manager.send(first.name, "four"); // unlisted: the app model is used
    assert.deepEqual(used, ["composer-2", "gpt-5", "composer-2", "composer-2"]);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the builder model cannot change while it is busy or after it is closed", async () => {
  const box = sandbox();
  const { manager } = managerFor(box, [], [], [], undefined, modelAgents([], true));
  try {
    const { name } = manager.startBuilder("api", "skill");
    await manager.send(name, "x"); // stays running
    assert.throws(() => manager.setBuilderModel(name, "gpt-5"), (error) => error instanceof SessionError && error.code === "conflict");
    await manager.discardBuilder(name);
    assert.throws(() => manager.setBuilderModel(name, "gpt-5"), (error) => error instanceof SessionError && error.code === "not_found");
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});
```

The app model in `managerFor` is `composer-2`, so the first and third sends land on it. The fake service ignores `ask`, so no question wiring is needed.

**Depends on**: Steps 1 and 3

### ✅ Step 9: Update documentation

Landed the `flow:builder.model` row in `docs/ipc-contract.md`, the model paragraph in `docs/ai-service.md`, the D-27 bullet in `docs/decisions.md`, and one sentence in `docs/architecture.md` (the example paragraph's first sentence; the plan did not quote a separate architecture sentence).

**Files**: `docs/ipc-contract.md`, `docs/ai-service.md`, `docs/architecture.md`, `docs/decisions.md`

**Changes**:
- `ipc-contract.md`: add the command row after `flow:builder.discard` (line 67).
- `ai-service.md`: in "The builder agent" (line 90), add that a builder can carry its own model.
- `architecture.md`: in the builder chat paragraph (line 94), add one sentence.
- `decisions.md`: add one bullet to D-27 (after line 200).

**Example Implementation**:

```markdown
| `flow:builder.model` | `{ name, model }` | `{}` | `name` is a builder id. `model` is a model id, 1 to 200 characters. The builder uses it from its next message. Main does not check it against the model list: a model that is not listed falls back to the app model when the message is sent. `conflict` while that builder is running. `not_found` when it is closed |
```

```markdown
A builder chat starts on the app model. `flow:builder.model` gives that one chat its own model, which the session binding returns to `resolveModel`. The pick is not saved and is gone when the builder closes.
```

```markdown
- A builder can use its own model. The choice lives on the builder record, applies from the next message, and does not change the app model.
```

**Depends on**: Steps 1-3

## UI/UX Considerations

- The select reuses `.model-picker` and `modelChoices`, so it looks the same as the header picker and keeps the same labels.
- It has a visible-to-screen-readers label (`sr` class) and a `title` that says the change applies from the next message.
- It is disabled while the chat is working, while a change is in flight, and when the model list is empty. The list is empty before setup finishes or when the model lookup failed.
- An error from main shows as a red alert line under the header and goes away on the next change attempt.
- Before the first pick, the select shows the app model. That is the model main will use.
- The left column is narrow. The picker is capped at `40vw` and `9.5rem`, so the title and Close button must still fit. Check this at the smallest window width.

## Edge Cases

- **Builder is busy when the user picks** (Step 3, Step 5): the select is disabled while busy. If the state changes between render and the call, main throws `conflict` and the pane shows it.
- **Builder was closed while the call ran** (Step 3): `builderRecord` throws `not_found`. The pane shows the text and is about to unmount anyway.
- **Picked model is not in the SDK list** (existing `resolveModel`): the app model is used. The check in Step 8 locks this in.
- **App model is not set** (Step 4, Step 5): `defaultModel` is an empty string. `modelChoices` gets `null`, the select shows the first listed model, and a pick is still sent. Setup normally prevents this.
- **Two quick changes** (Step 5): `changing` ignores the second change until the first returns.
- **Change then immediate send** (Step 3): the command is sent first on the same channel, and `setBuilderModel` is synchronous in main, so it runs before the send handler.
- **A builder for a different workspace folder** (Step 3): `builderRecord` checks `record.root`, so it returns `not_found` after the folder changes.
- **Model change in the main header while a builder is open** (Step 5): an untouched builder follows the new app model, because the shown value is `picked ?? api.defaultModel` and main's record is still `null`. A builder with a pick keeps its pick.

## Testing Checklist

- [x] `npm run typecheck` passes (main and renderer configs).
- [x] `npm run check:builder` passes, including the three new cases.
- [x] Spot-run a neighbouring check that touches the session manager, for example `npm run check:agents`, to confirm `BuilderRecord` did not break anything.
- [ ] Manual: Rules and skills, then Skills, then New skill with AI. The picker shows the app model.
- [ ] Manual: pick another model, send a message, and confirm the main chat header model is unchanged and the reply works.
- [ ] Manual: pick a model after a reply, then send again. The conversation continues without a restart.
- [ ] Manual: the select is disabled while the agent is replying, and enabled again when it finishes.
- [ ] Manual: close the builder and open a new one. It starts on the app model.
- [ ] Manual: repeat on the Rules tab.
- [ ] Manual: narrow the window and check that the title, picker, and Close all fit.
- [ ] No component test: the project has no renderer test runner, only `scripts/*-check.ts`. The renderer is covered by typecheck and the manual checks.

## Files to Modify

- ✅ `src/shared/ipc.ts` (Step 1)
- ✅ `src/main/ipc.ts` (Step 2)
- ✅ `src/main/chat/session-manager.ts` (Step 3)
- ✅ `src/renderer/instructions/builder-api.ts` (Step 4)
- ✅ `src/renderer/app/use-chat.ts` (Step 4)
- ✅ `src/renderer/app/AppScreen.tsx` (Step 4)
- ✅ `src/renderer/instructions/BuilderPane.tsx` (Step 5)
- ✅ `src/renderer/styles.css` (Step 6)
- ✅ `scripts/instruction-builder-check.ts` (Step 8)
- ✅ `docs/ipc-contract.md` (Step 9)
- ✅ `docs/ai-service.md` (Step 9)
- ✅ `docs/architecture.md` (Step 9)
- ✅ `docs/decisions.md` (Step 9)

## Implementation Order

1. Step 1, then Step 3 (they do not depend on each other and can be done in parallel).
2. Step 2, which needs Steps 1 and 3.
3. Step 4, which needs Step 1.
4. Step 5, then Step 6.
5. Step 7, the typecheck.
6. Step 8, which can start once Steps 1 and 3 are done.
7. Step 9 last.
