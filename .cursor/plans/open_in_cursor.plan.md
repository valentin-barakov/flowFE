# Open a chat in Cursor

## Overview

Add two Cursor buttons. The chat header's rightmost icon opens that repo in Cursor's Agents window. Each row in the left menu gets an icon that opens that repo's folder in the Cursor IDE. A workspace with one repo has no left menu, so the header shows both icons. Main resolves the repo name to its real path and launches the installed Cursor app. The window never receives the path, and the Mango chat is left running as it is.

**Out of scope:** copying the Mango transcript or `agentId` into Cursor; stopping or starting the Mango agent; passing a prompt, a model, or `--new-window`; a generic "open any path" command; Windows and Linux; installing Cursor.

**Implements / relates to:** D-1 (main owns the launch). Adds D-20. Cursor 3.29.9 on this Mac documents `--glass` and `--classic` (`cursor --help`, 2026-11-06).

**Assumption:** the Cursor binary is `Cursor.app/Contents/Resources/app/bin/cursor` under `/Applications` or under the home `Applications` folder. Any other install location is reported as "Cursor is not installed."

## Pros / Cons

**Pros**
- One click from the open chat to a Cursor agent for that folder, and one click from a chat name to the IDE.
- The window still cannot see a path. The command takes a repo name, the same way `flow:rules.list` does.
- No new dependency. The argv is a pure function, so the check never starts Cursor.

**Cons**
- The Cursor agent starts empty. It is a new Agents-window chat for the folder, and it is not the Mango conversation.
- A second click follows Cursor's own window behavior. Mango does not force a new window.
- A Cursor app that is not in `/Applications` or `~/Applications` cannot be opened.

## How It Works

The header icon asks main to open the Agents window for the open repo. The left-menu icon asks main to open that row's folder in the classic IDE. Main looks up the repo's real path, picks the Cursor binary, and starts it with either `--glass` or `--classic`. A failure becomes a banner on that repo. The Mango agent is not stopped, and its messages are not sent.

### Flow: Open the agent

1. The user clicks **Open agent in Cursor** at the right end of the chat header.
2. The renderer calls `window.flow.invoke("flow:cursor.open", { repo, target: "agent" })`.
3. Preload forwards the channel. Main checks the sender, parses the input, and calls `manager.repoPath(repo)`.
4. `openCursor("agent", folder)` runs `<bin> --glass <folder>` with `spawn`, detached, and no shell.
5. The command returns `{}`. Cursor's Agents window opens on that folder.
6. On failure the renderer stores a banner titled "Cursor" on that repo. The left-menu dot turns red when that row is listed.

### Flow: Open the folder

1. The user clicks **Open folder in Cursor** on a left-menu row, or, when the left menu is hidden, the matching header icon.
2. The invoke is the same command with `target: "editor"`.
3. Main runs `<bin> --classic <folder>`.
4. The classic IDE opens that folder. The row click does not also switch chats, because the icon is a sibling of the row button.

```mermaid
sequenceDiagram
    actor User
    participant Chat
    participant Sidebar as RepoSidebar
    participant Preload
    participant Ipc as ipc.ts
    participant Open as openCursor
    participant App as CursorApp
    User->>Chat: Open agent in Cursor
    Chat->>Preload: flow:cursor.open agent
    Preload->>Ipc: invoke
    Ipc->>Open: openCursor agent, realPath
    Open->>App: spawn bin --glass folder
    App-->>User: Agents window
    User->>Sidebar: Open folder in Cursor
    Sidebar->>Preload: flow:cursor.open editor
    Preload->>Ipc: invoke
    Ipc->>Open: openCursor editor, realPath
    Open->>App: spawn bin --classic folder
    App-->>User: IDE on that folder
```

**Example:** a click on the `web` row sends `{ repo: "web", target: "editor" }`. Main resolves `web` to the real path from `listRepos` and starts `cursor --classic` with that path. The result is `{ ok: true, value: {} }`. A click with `{ repo: "web", target: "agent", folder: "/tmp" }` fails `input.parse` and returns `invalid_input`. The extra field never reaches `spawn`.

## Current State Analysis

**✅ Exists**
- Chat header controls are the `.spacer` in `thread-head` in `src/renderer/Chat.tsx`. The last control today is the Setup gear.
- Left-menu rows are `RepoSidebar` in `src/renderer/RepoSidebar.tsx`. Each row is a chat button plus a Remove button. The icon button class is `.btn.icon-btn` in `src/renderer/styles.css`.
- `hasSidebar` in `src/renderer/App.tsx` is `state.repos.length > 1`. One repo has no left menu. Jira and GitHub buttons already move into the header in that case.
- `manager.repoPath(name)` in `src/main/session-manager.ts` returns the real path from `listRepos`, or throws `SessionError` (`not_ready` when no folder is chosen or the folder is missing, `not_found` for an unknown name).
- `registerIpc` checks the sender, parses with the command schema, and maps `SessionError` onto the `Result` envelope. Preload's `invoke` accepts any key of `COMMANDS`, so a new channel needs no preload edit.
- `sidebarRows` in `src/renderer/state.ts` marks a row `error` when that repo's slice has a banner, including a repo that is not the open chat.
- Cursor 3.29.9 at `/Applications/Cursor.app/Contents/Resources/app/bin/cursor` accepts `--glass` (Agent Window) and `--classic` (classic editor).
- ✅ `flow:cursor.open` in `src/shared/ipc.ts`. COMPLETED in Step 1
- ✅ `src/main/cursor-open.ts` and the `ipc.ts` case. COMPLETED in Step 1
- ✅ `scripts/cursor-open-check.ts` and `npm run check:cursor`. COMPLETED in Step 1
- ✅ `src/renderer/CursorIcon.tsx`, the header buttons, and the row button. COMPLETED in Step 2
- ✅ D-20 and the doc edits. COMPLETED in Step 3

## Implementation Steps

### ✅ Step 1: Add `flow:cursor.open` and the launcher

Landed: `flow:cursor.open` in `src/shared/ipc.ts`, `src/main/cursor-open.ts` (`cursorBin`, `cursorArgs`, `openCursor`), the `ipc.ts` case and `CursorOpenError` mapping, `scripts/cursor-open-check.ts`, and `check:cursor` in `package.json`.
- **Files:** `src/shared/ipc.ts`, `src/main/cursor-open.ts`, `src/main/ipc.ts`, `scripts/cursor-open-check.ts`, `package.json`
- **Change:** Declare the command, launch Cursor from main with a fixed binary and the resolved repo path, and check the argv and the schema without starting Cursor.

**Code**

`src/shared/ipc.ts` (modify: add after the `flow:github.openTokenPage` entry, still inside `COMMANDS`, before the closing `} as const`)

```ts
  "flow:cursor.open": {
    input: z.object({ repo: RepoNameSchema, target: z.enum(["agent", "editor"]) }).strict(),
    output: None,
  },
```

`src/main/cursor-open.ts` (new file)

```ts
// Launches the installed Cursor app. The renderer never sees the path.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";

const CURSOR_APP_BIN = "Cursor.app/Contents/Resources/app/bin/cursor";

export const CURSOR_BINS = [
  `/Applications/${CURSOR_APP_BIN}`,
  `${homedir()}/Applications/${CURSOR_APP_BIN}`,
] as const;

export type CursorTarget = "agent" | "editor";

export type CursorIo = {
  exists(file: string): boolean;
  start(bin: string, args: string[]): Promise<void>;
};

export class CursorOpenError extends Error {
  readonly code = "not_found" as const;
  readonly retryable = false;

  constructor(message: string) {
    super(message);
    this.name = "CursorOpenError";
  }
}

export function cursorBin(exists: (file: string) => boolean): string | null {
  for (const file of CURSOR_BINS) {
    if (exists(file)) return file;
  }
  return null;
}

export function cursorArgs(target: CursorTarget, folder: string): string[] {
  if (target === "agent") return ["--glass", folder];
  return ["--classic", folder];
}

const realCursorIo: CursorIo = {
  exists: existsSync,
  start(bin, args) {
    return new Promise((resolve, reject) => {
      const child = spawn(bin, args, { detached: true, stdio: "ignore" });
      child.once("error", (error: Error) => {
        reject(error);
      });
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
    });
  },
};

export async function openCursor(target: CursorTarget, folder: string, io: CursorIo = realCursorIo): Promise<void> {
  const bin = cursorBin(io.exists);
  if (bin === null) throw new CursorOpenError("Cursor is not installed.");
  try {
    await io.start(bin, cursorArgs(target, folder));
  } catch {
    throw new CursorOpenError("Cursor could not be opened.");
  }
}
```

`src/main/ipc.ts` (modify: add the import after the `github-service.js` import)

```ts
import { CursorOpenError, openCursor } from "./cursor-open.js";
```

`src/main/ipc.ts` (modify: function `registerIpc`, the `catch` inside the `ipcMain.handle` callback)

Before

```ts
        if (error instanceof GithubError) return failure(error.code, error.message, error.retryable);
        return failure("io_error", "Something went wrong", false);
```

After

```ts
        if (error instanceof GithubError) return failure(error.code, error.message, error.retryable);
        if (error instanceof CursorOpenError) return failure(error.code, error.message, error.retryable);
        return failure("io_error", "Something went wrong", false);
```

`src/main/ipc.ts` (modify: function `run`, add this case before `default`)

```ts
    case "flow:cursor.open": {
      const body = input as InputOf<"flow:cursor.open">;
      await openCursor(body.target, manager.repoPath(body.repo));
      return {} as OutputOf<C>;
    }
```

`scripts/cursor-open-check.ts` (new file)

```ts
// Argv and schema for opening Cursor. This check does not start Cursor.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/cursor-open-check.ts
import assert from "node:assert/strict";
import test from "node:test";
import { CURSOR_BINS, CursorOpenError, cursorArgs, openCursor } from "../src/main/cursor-open.ts";
import { COMMANDS } from "../src/shared/ipc.ts";

test("agent and editor args", () => {
  assert.deepEqual(cursorArgs("agent", "/tmp/repo"), ["--glass", "/tmp/repo"]);
  assert.deepEqual(cursorArgs("editor", "/tmp/repo"), ["--classic", "/tmp/repo"]);
});

test("the binary list is the two Applications locations", () => {
  assert.equal(CURSOR_BINS.length, 2);
  assert.equal(CURSOR_BINS[0], "/Applications/Cursor.app/Contents/Resources/app/bin/cursor");
  assert.equal(CURSOR_BINS[1].endsWith("/Applications/Cursor.app/Contents/Resources/app/bin/cursor"), true);
});

test("a missing app never starts a process", async () => {
  let started = false;
  await assert.rejects(
    () =>
      openCursor("editor", "/tmp/repo", {
        exists: () => false,
        start: async () => {
          started = true;
        },
      }),
    (error: unknown) => {
      assert.equal(started, false);
      assert.ok(error instanceof CursorOpenError);
      assert.equal(error.code, "not_found");
      assert.equal(error.retryable, false);
      assert.equal(error.message, "Cursor is not installed.");
      return true;
    },
  );
});

test("the first binary that exists is started with the folder as one argument", async () => {
  const calls: { bin: string; args: string[] }[] = [];
  await openCursor("agent", "/tmp/my repo", {
    exists: (file) => file === CURSOR_BINS[1],
    start: async (bin, args) => {
      calls.push({ bin, args });
    },
  });
  assert.deepEqual(calls, [{ bin: CURSOR_BINS[1], args: ["--glass", "/tmp/my repo"] }]);
});

test("a start failure is a fixed message", async () => {
  await assert.rejects(
    () =>
      openCursor("agent", "/tmp/repo", {
        exists: () => true,
        start: async () => {
          throw new Error("spawn ENOENT");
        },
      }),
    (error: unknown) => error instanceof CursorOpenError && error.message === "Cursor could not be opened.",
  );
});

test("the command accepts a repo name and a target, and rejects a path", () => {
  const open = COMMANDS["flow:cursor.open"];
  assert.deepEqual(open.input.parse({ repo: "web", target: "agent" }), { repo: "web", target: "agent" });
  assert.deepEqual(open.input.parse({ repo: ".", target: "editor" }), { repo: ".", target: "editor" });
  assert.equal(open.input.safeParse({ repo: "web", target: "agent", folder: "/tmp" }).success, false);
  assert.equal(open.input.safeParse({ repo: "web", target: "ide" }).success, false);
  assert.equal(open.input.safeParse({ repo: "../up", target: "agent" }).success, false);
  assert.deepEqual(open.output.parse({}), {});
  assert.equal(open.output.safeParse({ path: "/tmp" }).success, false);
});
```

`package.json` (modify: add the script after `check:context`)

```json
    "check:context": "node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/context-check.ts",
    "check:cursor": "node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/cursor-open-check.ts",
```

### ✅ Step 2: Add the header icon and the left-menu icon

Landed: `src/renderer/CursorIcon.tsx`, the agent button and the single-repo folder button in `Chat.tsx`, the row button in `RepoSidebar.tsx`, `openInCursor` in `App.tsx`, and `.repo-cursor` in `styles.css`.
- **Files:** `src/renderer/CursorIcon.tsx`, `src/renderer/Chat.tsx`, `src/renderer/RepoSidebar.tsx`, `src/renderer/App.tsx`, `src/renderer/styles.css`
- **Change:** Draw one mark, put the agent button at the right end of the chat header, put the folder button on each left-menu row, and show the folder button in the header only when the left menu is hidden. A failure banner is titled "Cursor", because `bannerFor` would title a `not_found` as "The agent stopped".
- **Tests:** this repo has no React component runner. The click path is the manual checks in the Testing Checklist. Step 1 covers the command those clicks send.

Review fix: `loadedSlice` keeps an existing banner when the folder is present, and `scripts/sidebar-check.ts` covers a Cursor banner surviving `repo-loaded`.

**Code**

`src/renderer/CursorIcon.tsx` (new file)

```tsx
export function CursorIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 5.2 8 2.4l5 2.8v5.6L8 13.6 3 10.8Z" />
      <path d="M8 2.4v11.2M3 5.2l5 2.8 5-2.8" />
    </svg>
  );
}
```

`src/renderer/Chat.tsx` (modify: add the import after the `Bot` import)

```tsx
import { CursorIcon } from "./CursorIcon.js";
```

`src/renderer/Chat.tsx` (modify: add these two fields to `ChatProps`, after `onGithubProjects`)

```tsx
  onOpenAgent: () => void;
  /** Null when the left menu already has the folder button. */
  onOpenFolder: (() => void) | null;
```

`src/renderer/Chat.tsx` (modify: inside `Chat`, at the end of `.spacer`, after the Setup gear button)

```tsx
          {props.onOpenFolder ? (
            <button
              type="button"
              className="btn icon-btn"
              title="Open folder in Cursor"
              aria-label="Open folder in Cursor"
              onClick={props.onOpenFolder}
            >
              <CursorIcon />
            </button>
          ) : null}
          <button
            type="button"
            className="btn icon-btn"
            title="Open agent in Cursor"
            aria-label="Open agent in Cursor"
            onClick={props.onOpenAgent}
          >
            <CursorIcon />
          </button>
```

`src/renderer/RepoSidebar.tsx` (modify: add the import after the `Bot` import)

```tsx
import { CursorIcon } from "./CursorIcon.js";
```

`src/renderer/RepoSidebar.tsx` (modify: add the prop to `RepoSidebarProps` after `onRemove`, and to the destructured parameters of `RepoSidebar`)

```tsx
  onOpenFolder: (name: string) => void;
```

`src/renderer/RepoSidebar.tsx` (modify: inside the `rows.map` callback, after the chat `<button>` and before the Remove button)

```tsx
              <button
                type="button"
                className="btn icon-btn repo-cursor"
                title={`Open ${row.name} in Cursor`}
                aria-label={`Open ${row.name} in Cursor`}
                onClick={() => onOpenFolder(row.name)}
              >
                <CursorIcon />
              </button>
```

`src/renderer/styles.css` (modify: add after the `.repo-remove` rule)

```css
.repo-cursor { flex: none; }
```

`src/renderer/App.tsx` (modify: add `openInCursor` after `resetChat`)

```tsx
  async function openInCursor(repo: string, target: "agent" | "editor"): Promise<void> {
    const result = await window.flow.invoke("flow:cursor.open", { repo, target });
    if (!result.ok) {
      dispatch({
        type: "banner",
        repo,
        banner: { title: "Cursor", body: result.error.message, retryable: false, setup: false },
      });
    }
  }
```

`src/renderer/App.tsx` (modify: the `<Chat>` element inside `chatPane`, after `onGithubProjects`)

```tsx
        onOpenAgent={() => void openInCursor(repoName, "agent")}
        onOpenFolder={hasSidebar ? null : () => void openInCursor(repoName, "editor")}
```

`src/renderer/App.tsx` (modify: the `<RepoSidebar>` element, after `onRemove`)

```tsx
            onOpenFolder={(name) => void openInCursor(name, "editor")}
```

### ✅ Step 3: Update Documentation (always the last step)

Landed: D-20 in `docs/decisions.md`, the `flow:cursor.open` row in `docs/ipc-contract.md`, the launcher in the architecture diagrams, module table, security list, renderer bullets, and folder layout, and the icon text plus `check:cursor` in `README.md` and `docs/README.md`. `docs/session-and-questions.md` is unchanged.
- **Files:** `docs/decisions.md`, `docs/ipc-contract.md`, `docs/architecture.md`, `README.md`, `docs/README.md`
- **Change:** Record D-20 and describe the command, the launcher, and the two buttons. `docs/session-and-questions.md` is unchanged because the launch does not start, stop, or resume a Mango agent.

**Code**

Apply every fenced block in **Documentation Update** below. The command row is this one:

`docs/ipc-contract.md` (add a row at the end of the Commands table, after `flow:github.openTokenPage`)

```markdown
| `flow:cursor.open` | `{ repo, target }` | `{}` | `target` is `agent` or `editor`. Main resolves `repo` to its real path and launches the installed Cursor app: `--glass` for `agent`, `--classic` for `editor`. `not_ready` when no folder is chosen or the folder is missing. `not_found` when the repo is unknown, when Cursor.app is not in `/Applications` or the home `Applications` folder, or when the process fails to start. The window cannot pass a path. The Mango agent is not stopped |
```

## Edge Cases
- No folder chosen, the saved folder is missing, or the repo name is unknown: `manager.repoPath` throws `SessionError` before `spawn`. The banner body is that error's message, titled "Cursor".
- Cursor is not in `/Applications` or `~/Applications`: `openCursor` throws `CursorOpenError` with "Cursor is not installed." and does not call `start`.
- `spawn` fails: the banner body is "Cursor could not be opened." The raw errno, which can include the binary path, is not shown.
- A folder path with spaces: `spawn` gets the path as one argument. There is no shell.
- The user sends `{ repo: "web", target: "agent", folder: "/tmp" }` or a target other than `agent` or `editor`: Zod rejects it as `invalid_input`. Main never reads a path from the window.
- The open chat's agent is streaming or waiting: both buttons stay enabled. The Mango run is not stopped.
- The left menu is hidden (one repo): the header shows the folder icon and then the agent icon. The agent icon stays the rightmost control.
- The left menu is shown: the header shows only the agent icon. Each row's folder icon sits between the chat name and Remove, and it is not disabled while that chat is running.
- The clicked repo is not the chat on screen: the banner is stored on that repo. `sidebarRows` paints an error dot. The banner text appears when that chat is opened.
- A second click while Cursor is already open: Mango runs the same command again and does not pass `--new-window`. Whether Cursor adds another agent or focuses the open one is Cursor's behavior.
- Repo name `"."`: `repoPath` is the workspace folder's real path, from `listRepos`.

## Testing Checklist
- [x] `npm run typecheck` passes
- [x] `npm run check:cursor` passes
- [ ] With several repos, the header's rightmost icon opens the open repo in Cursor's Agents window, and the Mango reply keeps running
- [ ] Each left-menu row's icon opens that folder in the Cursor IDE and does not switch the open chat
- [ ] With one repo, the header shows the folder icon and the agent icon, and each opens the matching Cursor window
- [ ] Rename or hide `Cursor.app` and click either icon: the chat shows a banner titled "Cursor" and the body "Cursor is not installed."
- [ ] A second click while an Agents window is already open focuses that window (answered: Valentin, 2026-11-06)

## Files to Modify
- ✅ `src/shared/ipc.ts`
- ✅ `src/main/cursor-open.ts`
- ✅ `src/main/ipc.ts`
- ✅ `scripts/cursor-open-check.ts`
- ✅ `package.json`
- ✅ `src/renderer/CursorIcon.tsx`
- ✅ `src/renderer/Chat.tsx`
- ✅ `src/renderer/RepoSidebar.tsx`
- ✅ `src/renderer/App.tsx`
- ✅ `src/renderer/state.ts`
- ✅ `src/renderer/styles.css`
- ✅ `scripts/sidebar-check.ts`
- ✅ `docs/decisions.md`
- ✅ `docs/ipc-contract.md`
- ✅ `docs/architecture.md`
- ✅ `README.md`
- ✅ `docs/README.md`

## Implementation Order
1. Step 1
2. Step 2
3. Step 3 (Update Documentation, always last)

## Documentation Update

### ✅ Step 3: Update Documentation (always the last step)

**Affected documents**

| Document | What changes | Status |
|----------|--------------|--------|
| `docs/decisions.md` | Add D-20 before the Open questions heading | done |
| `docs/ipc-contract.md` | Add the `flow:cursor.open` row after `flow:github.openTokenPage` | done |
| `docs/architecture.md` | Add the launcher to the diagrams, the module table, the security list, the renderer bullets, and the folder layout | done |
| `README.md` | Say what the two icons do, and add `check:cursor` | done |
| `docs/README.md` | Mention the icons and `check:cursor` in Status | done |

**Edits**

`docs/decisions.md` (insert before `## Open questions`)

```markdown
### D-20: Opening Cursor is a main-process launch of the installed app (accepted)

The chat header's rightmost icon opens that repo in Cursor's Agents window. Each left-menu row has an icon that opens that repo's folder in the Cursor IDE. A workspace with one repo has no left menu, so the header shows both icons, with the agent icon last. The window sends `flow:cursor.open` with `{ repo, target }`. `target` is `agent` or `editor`. Main resolves the repo through `repoPath` and runs `Cursor.app/Contents/Resources/app/bin/cursor` from `/Applications` or from the home `Applications` folder. `agent` passes `--glass` and the real path. `editor` passes `--classic` and the real path. The process is detached and is not run through a shell. The window never receives the path. The launch does not read or write the Mango chat, and it does not stop the Mango agent. No dependency is added.
**Reason:** Valentin, 2026-11-06. He wants one click from the chat to the Cursor agent, and one click from a chat name to that folder in the IDE. Cursor 3.29.9 on this Mac documents `--glass` (Agent Window) and `--classic` (classic editor).
**Rejected:** a `cursor://` prompt deeplink (it cannot take a folder); `open -a Cursor` (it cannot choose the Agents window); giving the renderer the path so it can launch Cursor (D-1); resuming the Mango `agentId` inside Cursor (no public handoff; the SDK agent and the Agents window are different runs); passing the transcript as a prompt (it would put the conversation on a command line).
**Accepted trade-off:** the Cursor agent starts empty. It is not the Mango conversation. A second click does not pass `--new-window`. It focuses the Agents window already open for that folder.
**Resolved:** Valentin, 2026-11-06. A second **Open agent in Cursor** click focuses the existing Agents window. That check is manual and is not part of `npm run check:cursor`.
```

`docs/ipc-contract.md` (add a row at the end of the Commands table, after `flow:github.openTokenPage`)

```markdown
| `flow:cursor.open` | `{ repo, target }` | `{}` | `target` is `agent` or `editor`. Main resolves `repo` to its real path and launches the installed Cursor app: `--glass` for `agent`, `--classic` for `editor`. `not_ready` when no folder is chosen or the folder is missing. `not_found` when the repo is unknown, when Cursor.app is not in `/Applications` or the home `Applications` folder, or when the process fails to start. The window cannot pass a path. The Mango agent is not stopped |
```

`docs/architecture.md` (Context diagram: add this line after the GitHub line)

```markdown
    Main -->|"cursor --glass or --classic"| CursorApp["Cursor.app on this Mac"]
```

`docs/architecture.md` (Main-process modules diagram: add this line after `Ipc --> GitHub`)

```markdown
    Ipc --> CursorOpen["cursor-open.ts: launch Cursor.app"]
```

`docs/architecture.md` (module table: add a row after `github-service.ts`)

```markdown
| `cursor-open.ts` | The Cursor.app binary path, `--glass` and `--classic`, and the detached `spawn` | Import `electron`, accept a path from the renderer, run a shell, or read the Mango chat |
```

`docs/architecture.md` (Security boundaries: add a bullet after the GitHub bullet)

```markdown
- Cursor.app: `flow:cursor.open` is handled in main. The window sends `{ repo, target }` and never a path. Main uses only the real path `repoPath` already resolved for that repo name. The executable is `Cursor.app/Contents/Resources/app/bin/cursor` under `/Applications` or the home `Applications` folder. The argument list is `--glass` or `--classic` plus that one path. `spawn` is detached, with stdio ignored, and is not a shell. A missing app or a failed start returns `not_found` with a fixed sentence. The launch does not read `agentId` or the transcript.
```

`docs/architecture.md` (Renderer structure, Chat bullet: replace the sentence that lists the header controls)

Before

```markdown
A question card, the banner, a mode control, a model picker, the theme switch, Reset chat, and a Rules button are also in the screen. Reset chat asks for confirmation, then calls `chat.reset`. In a workspace with several repos that also returns to New chat.
```

After

```markdown
A question card, the banner, a mode control, a model picker, the theme switch, Reset chat, a Rules button, and an icon that opens this repo in Cursor's Agents window are also in the screen. When the workspace has one repo, the header also has an icon that opens the folder in the Cursor IDE. Reset chat asks for confirmation, then calls `chat.reset`. In a workspace with several repos that also returns to New chat.
```

`docs/architecture.md` (Renderer structure, Left menu bullet: add this sentence after the first sentence)

```markdown
Each row has an icon beside Remove that opens that repo's folder in the Cursor IDE. The icon stays enabled while that chat is running.
```

`docs/architecture.md` (Folder layout: add the new files on these lines)

Before

```text
              github-service.ts
```

After

```text
              github-service.ts, cursor-open.ts
```

Before

```text
              global.d.ts, styles.css
```

After

```text
              global.d.ts, styles.css, CursorIcon.tsx
```

Before

```text
              context-check.ts, packaged-sdk-check.mjs, after-pack.cjs
```

After

```text
              context-check.ts, cursor-open-check.ts, packaged-sdk-check.mjs, after-pack.cjs
```

`README.md` (add this paragraph after the paragraph that starts "When the workspace has several repos")

```markdown
The rightmost icon in the chat header opens that repo in Cursor's Agents window. Each chat in the left menu has an icon that opens that folder in the Cursor IDE. A workspace with one repo shows that folder icon in the header as well. The Cursor chat starts empty: it is not this app's conversation, and the reply already running here keeps going. Cursor has to be installed in `/Applications` or in your home `Applications` folder.
```

`README.md` (Checks: add `npm run check:cursor` after `npm run check:context` in the command block, and add this sentence at the end of the following paragraph)

```markdown
`check:cursor` covers the `--glass` and `--classic` argument lists, the two binary locations, a missing app, a failed start, and the `flow:cursor.open` schema. It does not launch Cursor.
```

`docs/README.md` (Status paragraph: add the icons to the feature list, and add `` `npm run check:cursor` `` to the list of checks that pass. Add this sentence after the context-glass sentence)

```markdown
Opening a repo in Cursor is checked by `npm run check:cursor` (`scripts/cursor-open-check.ts`): the argument list, the binary locations, and the command schema. Launching Cursor.app is a manual check.
```

**Not affected**
- `docs/session-and-questions.md`: no change, because the launch does not start, stop, resume, or seed a Mango agent, and it does not touch questions.

**Open questions**
- Open question: when an Agents window for that folder is already open, does a second **Open agent in Cursor** click add another agent or focus the existing one? Mango does not pass `--new-window`. (owner: Valentin)
  **Answer:** A second click focuses the existing Agents window. (Valentin, 2026-11-06)
