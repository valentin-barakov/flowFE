---
name: ClickUp tasks pane (detailed)
overview: "Step-by-step version of clickup_tasks_pane_73f3d52c.plan.md. Adds a ClickUp connection that mirrors Jira: a ClickUp section in Setup (personal API token, workspace picker), a ClickUp button and pane next to Jira that show your open assigned tasks on the To Do / In Progress / In Review board, with Open and Implement. The token and every request stay in the main process."
todos:
  - id: shared
    content: "Step 1-2: src/shared/clickup.ts and the ClickUp schemas and six flow:clickup.* commands in src/shared/ipc.ts"
    status: completed
  - id: main
    content: "Step 3-4: src/main/clickup/clickup-service.ts, then wire it in main/index.ts and main/ipc.ts"
    status: completed
  - id: renderer-state
    content: "Step 5-7: clickupOpen pane in state.ts, modelsScreenFor in App.tsx, ClickUp status in use-setup.ts"
    status: completed
  - id: renderer-ui
    content: "Step 8-10: ClickUpIcon, ClickUpSetup, ClickUpTasks, and the wiring in Setup, AppScreen, RepoSidebar, RepoPanes, Chat"
    status: completed
  - id: checks
    content: "Step 11: scripts/clickup-check.ts and the check:clickup script"
    status: completed
  - id: docs
    content: "Step 12: D-24, architecture, ipc-contract, README, docs/README"
    status: completed
isProject: false
---

# ClickUp tasks pane (detailed)

Source plan: [clickup_tasks_pane_73f3d52c.plan.md](clickup_tasks_pane_73f3d52c.plan.md). This file keeps its decisions and adds the code for every step.

## How it works

ClickUp becomes a second place Mango can list your work. Next to the Jira button there is a ClickUp button. It opens a pane with the tasks assigned to you that are not done, on the same three-column board Jira uses. Closing the pane puts back whatever was open before.

You connect ClickUp once, in Setup. You paste a personal API token. Mango finds your account and your workspaces, and picks the workspace for you when there is only one. After that the ClickUp button appears.

Mango's main process makes every ClickUp call. The window never holds the token. It only sees your name, the workspace list, and the task rows.

### Flow: connect ClickUp in Setup

1. You create a personal token in ClickUp (avatar, Settings, Apps, API Token). It starts with `pk_`.
2. You paste it into the ClickUp section of Setup and press Save.
3. Main asks ClickUp who the token belongs to, and which workspaces it can see.
4. If both answers are good, main encrypts the token, your user id, your name, and the workspaces into one file. If there is exactly one workspace, it is chosen.
5. If there are several workspaces, Setup shows a menu. Until you pick one, the ClickUp button stays hidden.
6. Failure: a token ClickUp rejects shows "check the token" and writes nothing. A token with no workspace shows a short message and writes nothing. A Mac that cannot encrypt is told so before any request is sent.

```mermaid
sequenceDiagram
    actor User
    participant Setup
    participant Main as clickup-service
    participant API as api.clickup.com
    User->>Setup: Paste token, Save
    Setup->>Main: flow:clickup.saveToken
    Main->>API: GET /user
    Main->>API: GET /team
    API-->>Main: user, workspaces
    Main-->>Setup: name, workspaces, chosen workspace (no token)
    User->>Setup: Pick a workspace (only when there are several)
    Setup->>Main: flow:clickup.selectWorkspace
```

### Flow: see your tasks

1. You click ClickUp (left menu, or the chat header when the workspace has one repo).
2. The pane asks main for the first page of tasks.
3. Main asks ClickUp for tasks in the chosen workspace that are assigned to you, newest update first, 100 per page.
4. Main drops tasks that are done or closed, and sends back short rows.
5. The pane puts each row in a column. A status with "review" in its name goes to In Review. A status ClickUp calls "open" goes to To Do. Everything else goes to In Progress.
6. If ClickUp has more pages, the pane shows Load more.
7. Failure: a missing token or workspace shows "not set up" with an Open Setup button. A rejected token shows the message and Open Setup. A network error, a rate limit, or a server error shows the message and Retry.

```mermaid
flowchart TD
    A["Click ClickUp"] --> B{"Token and workspace saved?"}
    B -- "No" --> C["Show: not set up, Open Setup"]
    B -- "Yes" --> D["Ask main for tasks"]
    D --> E{"Answer"}
    E -- "Rejected token" --> F["Show message, Open Setup"]
    E -- "Network, 429, 5xx" --> G["Show message, Retry"]
    E -- "Tasks" --> H["Drop done and closed tasks"]
    H --> I["To Do, In Progress, In Review columns"]
    I --> J{"More pages?"}
    J -- "Yes" --> K["Load more"]
```

### Flow: open or implement a task

1. A click on a card calls main with the task id. Main builds the task link itself and opens it in your browser.
2. Implement opens New chat with `implement ticket <task link> @` already typed, and asks you to pick the folder. This is the same draft Jira makes.

```mermaid
sequenceDiagram
    actor User
    participant Pane as ClickUpTasks
    participant Main as clickup-service
    participant Browser
    User->>Pane: Click a card
    Pane->>Main: flow:clickup.open { id }
    Main->>Browser: openExternal(https://app.clickup.com/t/ID)
    User->>Pane: Click Implement
    Pane->>Pane: New chat draft: implement ticket LINK @
```

### Panes

Four panes can cover the chat: Jira, ClickUp, GitHub Pull requests, GitHub Projects. At most one is open. Opening one closes the others. A left-menu agent, New chat, and Implement close all of them. Setup always wins while it is open, and closing Setup returns to the pane.

## Overview

Add a read-only ClickUp connection that mirrors the Jira one (D-16), as decided in the source plan:

- **Auth:** a ClickUp personal API token (`pk_...`) pasted in Setup. The `Authorization` header is the bare token, with no `Bearer`. Stored encrypted with `safeStorage` in `userData/clickup.bin`, mode 0600, through the shared `writeAtomic`.
- **Workspace:** token only. On save, main calls `GET /user` and `GET /team`. One workspace is chosen automatically. With several, Setup shows a menu.
- **UI:** a separate ClickUp button and pane beside Jira. The pane reuses `TicketBoard` and the `.tickets` and `.ticket-*` styles, so there is no new CSS.
- **Six commands:** `flow:clickup.status`, `.saveToken`, `.clear`, `.selectWorkspace`, `.tasks`, `.open`.

**Assumption:** the task row has no `space` field. The source plan listed one, but the ClickUp task payload carries only the space id, not its name (see `space: z.object({ id })` in `scripts/clickup-spike.ts`). A number on a card is no use. The card shows status and list name.

**Assumption:** the pane keeps the Jira wording "ticket" where it reuses `implementPrompt` (`implement ticket <url> @`). Only the pane title and the Setup text say "ClickUp" and "task".

**Out of scope:** creating or editing tasks, comments, status changes, more than one saved workspace, OAuth, ClickUp tools for the agent, caching tasks on disk, and a merged Jira and ClickUp list.

Builds on D-1 (main owns all authority), D-9 (`Result` envelope), D-10 (reducer, no state library), and D-16 (Jira). Adds **D-24** (Step 12). No new dependency: global `fetch` and the existing `zod`.

## Pros / Cons

**Pros**

- The token and all requests stay in main. The page CSP (`connect-src 'none'`) is unchanged.
- `shell.openExternal` only ever receives `https://app.clickup.com/t/<id>`, built in main from an id that matches a strict pattern. The window cannot pass a URL.
- No new UI code for the board, no new CSS. `TicketBoard`, `ticketColumn`, and `implementPrompt` are reused.
- The service is a factory with injected `fetch`, `safeStorage`, and `openExternal`, so a check script runs it against a fake ClickUp, the same way `jira-check.ts` does.
- Save checks the token before writing, so a bad token never replaces a good one.

**Cons**

- A personal token is not scoped. It can do anything that account can do in ClickUp. Mango only reads and opens links. The token stays valid until the user regenerates it in ClickUp.
- Another near-copy of the Jira service and pane. The shared part (board, styles, prompt) is reused, but the service, setup block, and pane are written again. Accepted, because a generic "issue source" abstraction for two providers is more code than the copy.
- `Implement` gives the agent a ClickUp link. The agent can read the task only if it has its own ClickUp access. It cannot read it through Mango (out of scope).
- The live list needs a real token. That part stays a manual check.

**Rejected:** OAuth (needs a client secret in a desktop app, and a callback); merging ClickUp rows into the Jira pane (the source plan chose a separate pane); loading ClickUp in the window (the window loads no remote URL).

## Pseudocode

```text
saveToken(token):
  if this Mac cannot encrypt: fail io_error (before any request)
  user  = GET /user  with header Authorization: token
  teams = GET /team  with the same header
  any HTTP or parse failure: throw the mapped ClickupError, write nothing
  if teams is empty: fail not_found, write nothing
  if exactly one team:           workspaceId = that team's id
  else if the old choice is still in teams: keep it
  else:                          workspaceId = none
  write { token, userId, userName, workspaces, workspaceId }
  return status (never the token)

tasks(page):
  data = saved record; if no token or no workspace: fail not_ready
  n = page or 0; if not an integer in 0..99: fail invalid_input
  body = GET /team/<workspaceId>/task?assignees[]=<userId>&include_closed=false
           &subtasks=true&order_by=updated&reverse=true&page=<n>
  rows = for each task in body:
           skip a row that does not parse or whose id is odd
           skip a row whose status type is done or closed
           keep { id, name, status, statusCategory, list, updated }
  last = body.last_page, or (body had fewer than 100 raw rows) when it is missing
  nextPage = none when last or n is 99, else String(n + 1)
  return { rows, nextPage }

statusCategory(type):
  "open"      -> "To Do"
  missing     -> ""          (ticketColumn then decides from the status name)
  otherwise   -> "In Progress"

open(id):
  require a saved token and workspace
  url = https://app.clickup.com/t/<id> when id matches ^[A-Za-z0-9]{3,40}$
  none: fail invalid_input
  openExternal(url)

pane state:
  open-clickup: clear every pane flag, set clickupOpen, leave view as it was
  close-clickup: clear clickupOpen, the chat underneath is no longer unseen
  screenOf: setup, then jira, then clickup, then the GitHub panes
```

## Current State Analysis

**Exists**

- ✅ `src/main/jira/jira-service.ts`: the service to copy. `JiraError`, encrypted `jira.bin`, `send` with a 20 s timeout, `httpFailure`, `parseSearchResponse`, `open`.
- ✅ `src/shared/jira.ts`: `ticketColumn`, `TICKET_COLUMNS`, `implementPrompt`, `TicketColumn`. All reused as they are.
- ✅ `src/shared/ipc.ts`: `COMMANDS` with Zod `input` and `output`, `ErrorCode`, `Result`, `None`, the Jira schemas and commands (the pattern to follow).
- ✅ `src/main/ipc.ts`: one loop registers every channel; `run` ends with `assertNever`, so each new channel needs a `case`. `JiraError` is mapped to a `Result` in the catch block.
- ✅ `src/main/index.ts`: composition root. `createJiraService` is built there and passed to `registerIpc`.
- ✅ `src/main/store/atomic-write.ts` (`writeAtomic`) and the `SecretBox` type in `src/main/store/settings-store.ts`.
- ✅ `src/main/sender-policy.ts`: only the main window may call commands that are not in `PREVIEW_CHANNELS`. A new command needs no change here.
- ✅ `src/renderer/state.ts`: `jiraOpen`, `PaneKey`, `NO_PANE`, `paneOpen`, `closePane`, `open-jira` and `close-jira`, `Screen`, `screenOf`. `open-home`, `open-repo`, `implement-ticket`, and `watch-side` already spread `NO_PANE`.
- ✅ `src/renderer/jira/JiraTickets.tsx` and `TicketBoard.tsx`: the pane and the board to copy and reuse. `src/renderer/github/GitHubProjects.tsx` shows the pattern with `items.length === 0 && next === null`.
- ✅ `src/renderer/setup/JiraSetup.tsx`, `Setup.tsx`, `app/use-setup.ts`, `app/AppScreen.tsx`, `app/RepoPanes.tsx`, `sidebar/RepoSidebar.tsx`, `chat/Chat.tsx`, `chat/JiraIcon.tsx`, and `App.tsx` (`modelsScreenFor`).
- ✅ `src/renderer/styles.css`: `.tickets*`, `.ticket*`, `.btn.mark-btn svg` (16 px), and `.setup select`.
- ✅ `scripts/jira-check.ts`, `scripts/github-check.ts` (pane exclusivity test), `scripts/repos-check-resolve.mjs`, and `scripts/clickup-spike.ts` (the verified request shapes).
- ✅ `package.json`: `check:jira` and `spike:clickup` scripts. `tsconfig.json` has `exactOptionalPropertyTypes`, `erasableSyntaxOnly`, `noUnusedLocals`. Code must avoid enums and parameter properties, and must build optional fields with a conditional spread.

**Missing**

- ✅ `src/shared/clickup.ts` (Step 1). COMPLETED in Step 1
- ✅ ClickUp schemas and the six `flow:clickup.*` commands (Step 2). COMPLETED in Step 2
- ✅ `src/main/clickup/clickup-service.ts` (Step 3). COMPLETED in Step 3
- ✅ Wiring in `main/index.ts` and `main/ipc.ts` (Step 4). COMPLETED in Step 4
- ✅ `clickupOpen`, `open-clickup`, `close-clickup`, the `"clickup"` screen (Step 5). COMPLETED in Step 5
- ✅ `modelsScreenFor` treating `"clickup"` as a covering pane (Step 6). COMPLETED in Step 6
- ✅ ClickUp status and update helper in `use-setup.ts` (Step 7). COMPLETED in Step 7
- ✅ `ClickUpIcon.tsx`, `ClickUpSetup.tsx`, and the Setup block (Step 8). COMPLETED in Step 8
- ✅ `ClickUpTasks.tsx` (Step 9). COMPLETED in Step 9
- ✅ `AppScreen`, `RepoSidebar`, `RepoPanes`, `Chat` wiring (Step 10). COMPLETED in Step 10
- ✅ `scripts/clickup-check.ts` and `check:clickup` (Step 11). COMPLETED in Step 11
- ✅ D-24 and doc updates (Step 12). COMPLETED in Step 12

## Implementation Steps

Steps 2, 3, and 4 belong together: adding the channels in Step 2 makes `run()` in `main/ipc.ts` fail to typecheck until Step 4 adds the `case`s. Steps 5 to 10 belong together for the same reason (`BACK_LABEL` is a `Record<PaneKey, string>`).

### ✅ Step 1: Shared ClickUp helpers

Landed: `src/shared/clickup.ts` with the task, workspace, token, and page patterns, plus `clickupTaskUrl`, `clickupReady`, `workspaceLabel`, `isFinishedStatusType`, and `clickupStatusCategory`.

Review fix: `clickupTaskUrlFor` returns a string for an id that already matched, so the task card does not assert away null.

**File**: `src/shared/clickup.ts` (new)

**Changes**:
- Strict patterns for a task id, a workspace id, a token, and a page.
- `clickupTaskUrl`, `clickupReady`, `workspaceLabel`.
- Two pure helpers for the status type: `isFinishedStatusType` and `clickupStatusCategory`.

**Code Location**: new file, pure, no I/O, no import from `ipc.ts` (that file imports this one).

**Example Implementation**:

```typescript
// Pure ClickUp checks shared by main, the window, and the check script. No I/O.

/** A task id as the API returns it, letters and digits. The task URL is built only from a match. */
export const CLICKUP_TASK_ID = /^[A-Za-z0-9]{3,40}$/;

/** A workspace (team) id. ClickUp sends it as a string of digits. */
export const CLICKUP_WORKSPACE_ID = /^[0-9]{1,20}$/;

/** A personal API token. Only the shape is checked here. ClickUp decides whether it is valid. */
export const CLICKUP_TOKEN = /^pk_[A-Za-z0-9_]{6,200}$/;

/** The page number sent back to turn the page. ClickUp pages start at 0. */
export const CLICKUP_PAGE = /^[0-9]{1,2}$/;

/** ClickUp returns at most 100 tasks per page. */
export const CLICKUP_PAGE_SIZE = 100;

/** The last page Mango asks for: 100 pages of 100 tasks. */
export const CLICKUP_MAX_PAGE = 99;

/** The browse URL for one task, or null when the id is not acceptable. */
export function clickupTaskUrl(id: string): string | null {
  return CLICKUP_TASK_ID.test(id) ? `https://app.clickup.com/t/${id}` : null;
}

export type ClickupStatusLike = {
  tokenSet: boolean;
  workspaces: { id: string; name: string }[];
  workspaceId: string | null;
};

/** True when a token is saved and the chosen workspace is one of the saved ones. The pane loads tasks only then. */
export function clickupReady(status: ClickupStatusLike | null): boolean {
  if (status === null || !status.tokenSet || status.workspaceId === null) return false;
  return status.workspaces.some((workspace) => workspace.id === status.workspaceId);
}

/** The workspace name shown in the pane header. Empty when none is chosen. */
export function workspaceLabel(status: ClickupStatusLike | null): string {
  if (status === null || status.workspaceId === null) return "";
  return status.workspaces.find((workspace) => workspace.id === status.workspaceId)?.name ?? "";
}

/** A ClickUp status type of `done` or `closed` means the task is finished. */
export function isFinishedStatusType(type: string | null | undefined): boolean {
  return type === "done" || type === "closed";
}

/**
 * The Jira-style category `ticketColumn` expects.
 * Type `open` is To Do. A missing type is empty, so the status name decides. Any other type is In Progress.
 */
export function clickupStatusCategory(type: string | null | undefined): string {
  if (type === undefined || type === null || type === "") return "";
  return type === "open" ? "To Do" : "In Progress";
}
```

**Depends on**: none

### ✅ Step 2: IPC schemas and commands

Landed: ClickUp id, token, status, task, and result schemas, and the six `flow:clickup.*` commands, in `src/shared/ipc.ts`.

**File**: `src/shared/ipc.ts`

**Changes**:
- Import the patterns from `./clickup.js`.
- Add the ClickUp id, token, status, task, and result schemas, and their types, after `JiraIssuesResultSchema`.
- Add six commands after `flow:jira.open`.

**Code Location**: the import block at the top; after `export type JiraIssuesResult` (about line 224); after the `flow:jira.open` entry (about line 447).

**Example Implementation**:

Import (next to the `./jira.js` import):

```typescript
import { CLICKUP_PAGE, CLICKUP_TASK_ID, CLICKUP_TOKEN, CLICKUP_WORKSPACE_ID } from "./clickup.js";
```

Schemas, right after `export type JiraIssuesResult = z.infer<typeof JiraIssuesResultSchema>;`:

```typescript
export const ClickupTaskIdSchema = z.string().regex(CLICKUP_TASK_ID, "Unknown task id");
export const ClickupWorkspaceIdSchema = z.string().regex(CLICKUP_WORKSPACE_ID, "Unknown workspace");
export const ClickupPageSchema = z.string().regex(CLICKUP_PAGE, "Unknown page");
export const ClickupTokenSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .regex(CLICKUP_TOKEN, "Paste a ClickUp personal API token. It starts with pk_");

/** What the window may know. It never gets the token. `workspaceId` is null until one is chosen. */
export const ClickupStatusSchema = z.object({
  tokenSet: z.boolean(),
  userName: z.string().nullable(),
  workspaces: z.array(z.object({ id: ClickupWorkspaceIdSchema, name: z.string() })),
  workspaceId: ClickupWorkspaceIdSchema.nullable(),
});
export type ClickupStatus = z.infer<typeof ClickupStatusSchema>;

export const ClickupTaskSchema = z.object({
  id: ClickupTaskIdSchema,
  name: z.string(),
  status: z.string(),
  /** "To Do" for status type `open`, "In Progress" for any other type, empty when ClickUp omits it. */
  statusCategory: z.string(),
  /** The list the task is in. Empty when ClickUp omits it. */
  list: z.string(),
  /** ISO time of the last update. Empty when ClickUp omits it. */
  updated: z.string(),
});
export type ClickupTask = z.infer<typeof ClickupTaskSchema>;

export const ClickupTasksResultSchema = z.object({
  tasks: z.array(ClickupTaskSchema),
  /** The next page number as a string. Absent on the last page. */
  nextPage: ClickupPageSchema.optional(),
});
export type ClickupTasksResult = z.infer<typeof ClickupTasksResultSchema>;
```

Commands, right after the `"flow:jira.open"` entry:

```typescript
  "flow:clickup.status": { input: None, output: ClickupStatusSchema },
  "flow:clickup.saveToken": {
    input: z.object({ token: ClickupTokenSchema }).strict(),
    output: ClickupStatusSchema,
  },
  "flow:clickup.clear": { input: None, output: ClickupStatusSchema },
  "flow:clickup.selectWorkspace": {
    input: z.object({ id: ClickupWorkspaceIdSchema }).strict(),
    output: ClickupStatusSchema,
  },
  "flow:clickup.tasks": {
    input: z.object({ page: ClickupPageSchema.optional() }).strict(),
    output: ClickupTasksResultSchema,
  },
  "flow:clickup.open": {
    input: z.object({ id: ClickupTaskIdSchema }).strict(),
    output: None,
  },
```

**Data Flow**: the preload does not list channels (it builds from `COMMANDS`), so it needs no change. The sender policy needs no change: only the main window may call these.

**Depends on**: Step 1

### ✅ Step 3: ClickUp service

Landed: `src/main/clickup/clickup-service.ts` with `ClickupError`, encrypted `clickup.bin`, `status`, `saveToken`, `selectWorkspace`, `clear`, `tasks`, `open`, and exported `parseTasksResponse`.

Review fix: a 404 while saving the token uses a neutral message; only `tasks()` says the workspace is missing.

**File**: `src/main/clickup/clickup-service.ts` (new)

**Changes**:
- `ClickupError` with `code` and `retryable` (explicit fields, no parameter properties).
- Encrypted `clickup.bin`, read with validation, saved through `writeAtomic`.
- `status`, `saveToken`, `selectWorkspace`, `clear`, `tasks`, `open`.
- `parseTasksResponse`, exported so the check can call it.
- `httpFailure` maps 401 and 403 to `auth`, 404 to `not_found`, 429 and 5xx to retryable `io_error`.
- The token goes only to `https://api.clickup.com/api/v2`.

**Code Location**: new file, next to nothing else in `src/main/clickup/`.

**Example Implementation**:

```typescript
// ClickUp tasks for the signed-in account. Main process only.
// clickup.bin holds the personal API token, the user, and the workspaces, encrypted with safeStorage.
// Requests go to https://api.clickup.com and nowhere else. The window never sees the token.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  CLICKUP_MAX_PAGE,
  CLICKUP_PAGE_SIZE,
  CLICKUP_TASK_ID,
  CLICKUP_WORKSPACE_ID,
  clickupStatusCategory,
  clickupTaskUrl,
  isFinishedStatusType,
} from "../../shared/clickup.js";
import { writeAtomic } from "../store/atomic-write.js";
import type { ClickupStatus, ClickupTask, ClickupTasksResult, ErrorCode } from "../../shared/ipc.js";
import type { SecretBox } from "../store/settings-store.js";

export class ClickupError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;

  constructor(code: ErrorCode, message: string, retryable: boolean) {
    super(message);
    this.name = "ClickupError";
    this.code = code;
    this.retryable = retryable;
  }
}

const API = "https://api.clickup.com/api/v2";
const REQUEST_TIMEOUT_MS = 20_000;

const WorkspaceSchema = z.object({
  id: z.string().regex(CLICKUP_WORKSPACE_ID),
  name: z.string(),
});

const ClickupDataSchema = z.object({
  token: z.string().nullable(),
  userId: z.number().int().positive().nullable(),
  userName: z.string().nullable(),
  workspaces: z.array(WorkspaceSchema),
  workspaceId: z.string().regex(CLICKUP_WORKSPACE_ID).nullable(),
});
type ClickupData = z.infer<typeof ClickupDataSchema>;

const EMPTY_DATA: ClickupData = {
  token: null,
  userId: null,
  userName: null,
  workspaces: [],
  workspaceId: null,
};

const UserResponseSchema = z.object({
  user: z.object({
    id: z.number().int().positive(),
    username: z.string().nullish(),
    email: z.string().nullish(),
  }),
});

const TeamsResponseSchema = z.object({ teams: z.array(z.unknown()) });
const ApiTeamSchema = z.object({
  id: z.string().regex(CLICKUP_WORKSPACE_ID),
  name: z.string().nullish(),
});

const ApiTaskSchema = z.object({
  id: z.string(),
  name: z.string().nullish(),
  date_updated: z.string().nullish(),
  status: z
    .object({
      status: z.string(),
      type: z.string().nullish(),
    })
    .nullish(),
  list: z.object({ name: z.string().nullish() }).nullish(),
});

const TasksResponseSchema = z.object({
  tasks: z.array(z.unknown()),
  last_page: z.boolean().nullish(),
});

export type ClickupService = {
  status(): ClickupStatus;
  /** Checks the token with ClickUp, then saves it with the user and the workspaces. A bad token writes nothing. */
  saveToken(token: string): Promise<ClickupStatus>;
  /** Writes an empty record over the file. */
  clear(): ClickupStatus;
  selectWorkspace(id: string): ClickupStatus;
  tasks(input: { page?: string | undefined }): Promise<ClickupTasksResult>;
  open(id: string): Promise<void>;
};

export type ClickupOptions = {
  userDataDir: string;
  secrets: SecretBox;
  openExternal(url: string): Promise<void>;
  fetch?: typeof globalThis.fetch;
};

/**
 * Reads a task-list response. A row that does not parse, whose id is odd, or whose status
 * type is done or closed is skipped. `lastPage` falls back to "fewer than a full page".
 */
export function parseTasksResponse(
  body: unknown,
): { tasks: ClickupTask[]; lastPage: boolean } | null {
  const parsed = TasksResponseSchema.safeParse(body);
  if (!parsed.success) return null;
  const tasks: ClickupTask[] = [];
  for (const raw of parsed.data.tasks) {
    const row = ApiTaskSchema.safeParse(raw);
    if (!row.success || !CLICKUP_TASK_ID.test(row.data.id)) continue;
    const type = row.data.status?.type;
    if (isFinishedStatusType(type)) continue;
    tasks.push({
      id: row.data.id,
      name: clip(row.data.name ?? "", 500),
      status: clip(row.data.status?.status ?? "", 100),
      statusCategory: clickupStatusCategory(type),
      list: clip(row.data.list?.name ?? "", 200),
      updated: isoFromMillis(row.data.date_updated),
    });
  }
  const lastPage = parsed.data.last_page ?? parsed.data.tasks.length < CLICKUP_PAGE_SIZE;
  return { tasks, lastPage };
}

export function createClickupService(options: ClickupOptions): ClickupService {
  const file = path.join(options.userDataDir, "clickup.bin");
  const doFetch = options.fetch ?? globalThis.fetch;
  let cache: ClickupData | null = null;

  function load(): ClickupData {
    if (cache === null) cache = readData();
    return cache;
  }

  function readData(): ClickupData {
    if (!existsSync(file) || !options.secrets.isEncryptionAvailable()) return EMPTY_DATA;
    try {
      const parsed = ClickupDataSchema.safeParse(
        JSON.parse(options.secrets.decryptString(readFileSync(file))) as unknown,
      );
      if (!parsed.success) return EMPTY_DATA;
      const data = parsed.data;
      if (data.token !== null && data.userId === null) return EMPTY_DATA;
      if (
        data.workspaceId !== null &&
        !data.workspaces.some((workspace) => workspace.id === data.workspaceId)
      )
        return EMPTY_DATA;
      return data;
    } catch {
      return EMPTY_DATA;
    }
  }

  function assertCanSave(): void {
    if (!options.secrets.isEncryptionAvailable()) {
      throw new ClickupError(
        "io_error",
        "This Mac cannot encrypt the ClickUp token right now.",
        false,
      );
    }
  }

  function save(next: ClickupData): void {
    assertCanSave();
    try {
      writeAtomic(file, options.secrets.encryptString(JSON.stringify(next)));
    } catch {
      throw new ClickupError("io_error", "Could not save the ClickUp settings.", false);
    }
    cache = next;
  }

  function status(): ClickupStatus {
    const data = load();
    return {
      tokenSet: data.token !== null,
      userName: data.userName,
      workspaces: data.workspaces,
      workspaceId: data.workspaceId,
    };
  }

  async function get(token: string, pathAndQuery: string): Promise<unknown> {
    let response: Response;
    try {
      response = await doFetch(`${API}${pathAndQuery}`, {
        method: "GET",
        headers: { Authorization: token, Accept: "application/json" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new ClickupError(
        "io_error",
        "Could not reach ClickUp. Check the connection and try again.",
        true,
      );
    }
    if (!response.ok) throw httpFailure(response.status);
    try {
      return (await response.json()) as unknown;
    } catch {
      throw unreadable();
    }
  }

  async function saveToken(token: string): Promise<ClickupStatus> {
    assertCanSave();
    const me = UserResponseSchema.safeParse(await get(token, "/user"));
    if (!me.success) throw unreadable();
    const teams = readTeams(await get(token, "/team"));
    if (teams === null) throw unreadable();
    if (teams.length === 0) {
      throw new ClickupError("not_found", "ClickUp shows no workspace for this token.", false);
    }
    const kept = load().workspaceId;
    const only = teams.length === 1 ? teams[0] : undefined;
    const workspaceId =
      only !== undefined
        ? only.id
        : teams.some((team) => team.id === kept)
          ? kept
          : null;
    const name = clip(me.data.user.username ?? me.data.user.email ?? "", 200);
    save({
      token,
      userId: me.data.user.id,
      userName: name === "" ? null : name,
      workspaces: teams,
      workspaceId,
    });
    return status();
  }

  function clear(): ClickupStatus {
    if (!existsSync(file)) {
      cache = EMPTY_DATA;
      return status();
    }
    save(EMPTY_DATA);
    return status();
  }

  function selectWorkspace(id: string): ClickupStatus {
    const data = load();
    if (data.token === null) {
      throw new ClickupError("not_ready", "Save a ClickUp token first.", false);
    }
    if (!data.workspaces.some((workspace) => workspace.id === id)) {
      throw new ClickupError(
        "invalid_input",
        "Unknown workspace. Save the token again to refresh the list.",
        false,
      );
    }
    save({ ...data, workspaceId: id });
    return status();
  }

  function requireWorkspace(): { token: string; userId: number; workspaceId: string } {
    const { token, userId, workspaceId } = load();
    if (token === null || userId === null || workspaceId === null) {
      throw new ClickupError(
        "not_ready",
        "Add your ClickUp token and choose a workspace in Setup.",
        false,
      );
    }
    return { token, userId, workspaceId };
  }

  async function tasks(input: { page?: string | undefined }): Promise<ClickupTasksResult> {
    const data = requireWorkspace();
    const page = input.page === undefined ? 0 : Number(input.page);
    if (!Number.isInteger(page) || page < 0 || page > CLICKUP_MAX_PAGE) {
      throw new ClickupError("invalid_input", "Unknown page.", false);
    }
    // Every value here is a validated number or a fixed word, so the brackets stay as ClickUp documents them.
    const query =
      `assignees[]=${data.userId}&include_closed=false&subtasks=true` +
      `&order_by=updated&reverse=true&page=${page}`;
    const body = await get(data.token, `/team/${data.workspaceId}/task?${query}`);
    const parsed = parseTasksResponse(body);
    if (parsed === null) throw unreadable();
    const next = parsed.lastPage || page >= CLICKUP_MAX_PAGE ? null : String(page + 1);
    return {
      tasks: parsed.tasks,
      ...(next !== null ? { nextPage: next } : {}),
    };
  }

  async function open(id: string): Promise<void> {
    requireWorkspace();
    const url = clickupTaskUrl(id);
    if (url === null) throw new ClickupError("invalid_input", "Unknown task id.", false);
    try {
      await options.openExternal(url);
    } catch {
      throw new ClickupError("io_error", "Could not open the browser.", true);
    }
  }

  return { status, saveToken, clear, selectWorkspace, tasks, open };
}

function readTeams(body: unknown): { id: string; name: string }[] | null {
  const parsed = TeamsResponseSchema.safeParse(body);
  if (!parsed.success) return null;
  const teams: { id: string; name: string }[] = [];
  for (const raw of parsed.data.teams) {
    const row = ApiTeamSchema.safeParse(raw);
    if (!row.success) continue;
    teams.push({ id: row.data.id, name: clip(row.data.name ?? row.data.id, 200) });
  }
  return teams;
}

function isoFromMillis(value: string | null | undefined): string {
  const millis = Number(value);
  if (!Number.isFinite(millis) || millis <= 0) return "";
  const date = new Date(millis);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function unreadable(): ClickupError {
  return new ClickupError("io_error", "ClickUp sent an answer the app could not read.", true);
}

function httpFailure(status: number): ClickupError {
  if (status === 401)
    return new ClickupError("auth", "ClickUp rejected the token. Check it in Setup.", false);
  if (status === 403)
    return new ClickupError("auth", "ClickUp refused this request for that token.", false);
  if (status === 404)
    return new ClickupError(
      "not_found",
      "ClickUp could not find that workspace. Choose it again in Setup.",
      false,
    );
  if (status === 429)
    return new ClickupError("io_error", "ClickUp is busy. Try again in a moment.", true);
  if (status >= 500)
    return new ClickupError(
      "io_error",
      `ClickUp had a problem (HTTP ${status}). Try again.`,
      true,
    );
  return new ClickupError("io_error", `ClickUp refused the request (HTTP ${status}).`, false);
}

function clip(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}
```

**Data Flow**: the token is written once, in `saveToken`, after both requests succeed. It is read only inside `requireWorkspace` and passed to `get`. `status()` builds a new object with no token. A saved workspace choice survives a token replacement when the workspace is still in the new list.

**Depends on**: Step 1, Step 2

### ✅ Step 4: Wire the service into main

Landed: `createClickupService` in `src/main/index.ts`, passed to `registerIpc` after `jira`; `src/main/ipc.ts` maps `ClickupError` and handles the six `flow:clickup.*` commands.

**File**: `src/main/index.ts`

**Changes**:
- Import and construct the service next to Jira.
- Pass it to `registerIpc`.

**Code Location**: the imports; after `const jira = createJiraService({...})`; the `registerIpc` call.

**Example Implementation**:

```typescript
import { createClickupService } from "./clickup/clickup-service.js";
```

```typescript
  const clickup = createClickupService({
    userDataDir: app.getPath("userData"),
    secrets: safeStorage,
    // Only https://app.clickup.com/t/<id>, built in clickup-service from an id that matches a strict pattern, reaches this function.
    openExternal: (url) => shell.openExternal(url),
  });
```

```typescript
  registerIpc(host, manager, files, jira, clickup, github);
```

**File**: `src/main/ipc.ts`

**Changes**:
- Import `ClickupError` and `ClickupService`.
- Add `clickup` to `registerIpc` and `run` (after `jira`).
- Map `ClickupError` to a `Result`.
- Add one `case` per channel (the `assertNever` switch needs all six).

**Code Location**: imports; `registerIpc` signature and its `run(...)` call; the catch block; the `run` signature; after `case "flow:jira.open"`.

**Example Implementation**:

```typescript
import { ClickupError, type ClickupService } from "./clickup/clickup-service.js";
```

```typescript
export function registerIpc(
  host: IpcHost,
  manager: SessionManager,
  files: RulesSkills,
  jira: JiraService,
  clickup: ClickupService,
  github: GithubService,
): void {
```

```typescript
        const value = await run(channel, parsed.data, host, manager, files, jira, clickup, github);
```

```typescript
        if (error instanceof JiraError) return failure(error.code, error.message, error.retryable);
        if (error instanceof ClickupError) return failure(error.code, error.message, error.retryable);
```

```typescript
async function run<C extends CommandChannel>(
  channel: C,
  input: InputOf<C>,
  host: IpcHost,
  manager: SessionManager,
  files: RulesSkills,
  jira: JiraService,
  clickup: ClickupService,
  github: GithubService,
): Promise<OutputOf<C>> {
```

```typescript
    case "flow:clickup.status":
      return clickup.status() as OutputOf<C>;
    case "flow:clickup.saveToken":
      return (await clickup.saveToken((input as InputOf<"flow:clickup.saveToken">).token)) as OutputOf<C>;
    case "flow:clickup.clear":
      return clickup.clear() as OutputOf<C>;
    case "flow:clickup.selectWorkspace":
      return clickup.selectWorkspace((input as InputOf<"flow:clickup.selectWorkspace">).id) as OutputOf<C>;
    case "flow:clickup.tasks":
      return (await clickup.tasks(input as InputOf<"flow:clickup.tasks">)) as OutputOf<C>;
    case "flow:clickup.open":
      await clickup.open((input as InputOf<"flow:clickup.open">).id);
      return {} as OutputOf<C>;
```

**Depends on**: Step 2, Step 3

### ✅ Step 5: Renderer state

Landed: `clickupOpen` on `AppState` and `initialState`, `PaneKey` / `NO_PANE` / `paneOpen`, `open-clickup` and `close-clickup`, and the `"clickup"` screen in `screenOf`.

**File**: `src/renderer/state.ts`

**Changes**:
- `clickupOpen` in `AppState` and `initialState`.
- `PaneKey`, `NO_PANE`, and `paneOpen` include it.
- `open-clickup` and `close-clickup` actions and reducer cases.
- `"clickup"` in `Screen`, and a branch in `screenOf` after `jira`.
- The two GitHub comments that say "three panes" say "four".

`open-home`, `open-repo`, `implement-ticket`, and `watch-side` spread `NO_PANE`, so they close the new pane without a change. `sidebarRows`, `routeEvent`, and `closePane` use `paneOpen` or `PaneKey`, so unseen handling and "no row selected" follow for free.

**Code Location**: `AppState` (about line 70); `PaneKey` to `paneOpen` (about line 131); `Action` (about line 288); `initialState` (about line 339); the `open-jira` and `close-jira` cases (about line 420); `Screen` and `screenOf` (about line 631).

**Example Implementation**:

```typescript
  /** The Jira ticket list replaces the main pane. `view` and `instructionsOpen` stay as they were. */
  jiraOpen: boolean;
  /** The ClickUp task list replaces the main pane like jiraOpen. At most one of the four panes is open. */
  clickupOpen: boolean;
  /** The GitHub Pull requests pane replaces the main pane like jiraOpen. At most one of the four panes is open. */
  githubPrsOpen: boolean;
  /** The GitHub Projects pane replaces the main pane like jiraOpen. At most one of the four panes is open. */
  githubProjectsOpen: boolean;
```

```typescript
export type PaneKey = "jiraOpen" | "clickupOpen" | "githubPrsOpen" | "githubProjectsOpen";

const NO_PANE = { jiraOpen: false, clickupOpen: false, githubPrsOpen: false, githubProjectsOpen: false } as const;

/** True while the Jira list, the ClickUp list, or a GitHub pane covers the chat, New chat, or Rules. */
export function paneOpen(state: AppState): boolean {
  return state.jiraOpen || state.clickupOpen || state.githubPrsOpen || state.githubProjectsOpen;
}
```

```typescript
  | { type: "open-jira" }
  | { type: "close-jira" }
  | { type: "open-clickup" }
  | { type: "close-clickup" }
```

```typescript
  jiraOpen: false,
  clickupOpen: false,
  githubPrsOpen: false,
```

```typescript
    case "close-jira":
      return closePane(state, "jiraOpen");
    case "open-clickup":
      return { ...state, ...NO_PANE, clickupOpen: true, watchingRepo: null };
    case "close-clickup":
      return closePane(state, "clickupOpen");
```

```typescript
export type Screen = "loading" | "setup" | "jira" | "clickup" | "githubPrs" | "githubProjects" | "instructions" | "home" | "chat";

export function screenOf(state: AppState): Screen {
  if (!state.booted || state.settings === null) return "loading";
  if (!state.settings.setupComplete || state.editing) return "setup";
  if (state.jiraOpen) return "jira";
  if (state.clickupOpen) return "clickup";
  if (state.githubPrsOpen) return "githubPrs";
```

**Data Flow**: `open-clickup` writes `clickupOpen` (and clears the other three). `screenOf` and `paneOpen` read it. `sidebarRows` derives "no active row" from `paneOpen`. `routeEvent` derives `unseen` from `paneOpen`. `close-clickup` clears the flag and the underlying chat's `unseen`.

**Depends on**: none

### ✅ Step 6: Treat `"clickup"` as a covering pane

Landed: `modelsScreenFor` in `src/renderer/App.tsx` treats `"clickup"` as a covering pane, so opening ClickUp does not refetch the model list.

**File**: `src/renderer/App.tsx`

**Changes**: `modelsScreenFor` returns the screen underneath for the new pane too, so opening ClickUp does not refetch the model list.

**Code Location**: the comment and first line of `modelsScreenFor` (about line 29).

**Example Implementation**:

```typescript
// A Jira, ClickUp, or GitHub pane covers the screen underneath. The model list follows that screen, so opening one does not refetch.
function modelsScreenFor(screen: Screen, state: AppState): Screen {
  if (screen !== "jira" && screen !== "clickup" && screen !== "githubPrs" && screen !== "githubProjects") return screen;
```

**Depends on**: Step 5

### ✅ Step 7: ClickUp status in the setup hook

Landed: `use-setup.ts` loads `flow:clickup.status` (not-set-up fallback on failure) and returns `clickup`, `clickupMessage`, `setClickupMessage`, and `clickupUpdate`.

**File**: `src/renderer/app/use-setup.ts`

**Changes**:
- State for the status and the message.
- A first load of `flow:clickup.status`, with a "not set up" fallback if it fails.
- `clickupUpdate`, the same shape as `jiraUpdate`.
- Return them.

**Code Location**: the type import and the `useState` block at the top; after the GitHub status effect; after `jiraUpdate`; the returned object.

**Example Implementation**:

```typescript
import type { AgentMode, ClickupStatus, GithubStatus, JiraStatus, Result, Theme } from "../../shared/ipc.js";
```

```typescript
  const [clickup, setClickup] = useState<ClickupStatus | null>(null);
  const [clickupMessage, setClickupMessage] = useState<string | null>(null);
```

```typescript
  useEffect(() => {
    let cancelled = false;
    void window.flow.invoke("flow:clickup.status", {}).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setClickup(result.value);
        return;
      }
      setClickupMessage(result.error.message);
      setClickup({ tokenSet: false, userName: null, workspaces: [], workspaceId: null });
    });
    return () => {
      cancelled = true;
    };
  }, []);
```

```typescript
  async function clickupUpdate(run: () => Promise<Result<ClickupStatus>>): Promise<boolean> {
    setClickupMessage(null);
    const result = await run();
    if (!result.ok) {
      setClickupMessage(result.error.message);
      return false;
    }
    setClickup(result.value);
    return true;
  }
```

```typescript
  return {
    jira,
    jiraMessage,
    setJiraMessage,
    clickup,
    clickupMessage,
    setClickupMessage,
    github,
    // ...unchanged: githubMessage, setGithubMessage, saveSettings, saveKey, clearKey, pickFolder
    jiraUpdate,
    clickupUpdate,
    githubUpdate,
  };
```

Also update the first-line comment to: `// The key, the folder, the model list, and the saved Jira, ClickUp, and GitHub accounts.`

**Data Flow**: `clickup` is written by the first load and by `clickupUpdate` (save, clear, select). It is read by `AppScreen`, which passes it to `ClickUpSetup`, the sidebar, `ChatPane`, and `ClickUpTasks`.

**Depends on**: Step 2

### ✅ Step 8: ClickUp icon, Setup block, and Setup wiring

Landed: `ClickUpIcon.tsx`, `ClickUpSetup.tsx` (token save, replace, remove, one workspace name or a select), and `<ClickUpSetup />` in `Setup.tsx` after Jira.

Review fix: the icon comment is only the Simple Icons credit.

**File**: `src/renderer/chat/ClickUpIcon.tsx` (new)

**Changes**: the ClickUp mark, drawn like `JiraIcon` so `.btn.mark-btn svg` sizes it.

**Example Implementation**:

```tsx
/** ClickUp mark from Simple Icons (CC0-1.0). Compare the path with simple-icons `icons/clickup.svg` when you add it. */
export function ClickUpIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M2 18.439l3.69-2.828c1.961 2.56 4.044 3.739 6.363 3.739 2.307 0 4.333-1.166 6.203-3.704L22 18.405C19.298 22.065 15.941 24 12.053 24 8.178 24 4.788 22.078 2 18.439zM12.04 6.15l-6.568 5.66-3.036-3.52L12.055 0l9.543 8.296-3.05 3.509z" />
    </svg>
  );
}
```

**File**: `src/renderer/setup/ClickUpSetup.tsx` (new)

**Changes**:
- Token field with "Token saved / Replace / Remove", the same as `JiraSetup`.
- A local `saving` flag, because Save makes two network calls and Setup's `pending` is not set for it.
- "Connected as <name>", the workspace name for one workspace, and a `<select>` for several.

**Example Implementation**:

```tsx
import { useState } from "react";
import type { ClickupStatus } from "../../shared/ipc.js";

export type ClickUpSetupProps = {
  status: ClickupStatus | null;
  message: string | null;
  onSaveToken: (token: string) => Promise<boolean>;
  onSelectWorkspace: (id: string) => Promise<boolean>;
  onClear: () => Promise<boolean>;
};

export function ClickUpSetup({
  status,
  message,
  onSaveToken,
  onSelectWorkspace,
  onClear,
  pending,
}: ClickUpSetupProps & { pending: boolean }) {
  const [token, setToken] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [saving, setSaving] = useState(false);
  const tokenSet = status?.tokenSet === true;
  const showToken = !tokenSet || replacing;
  const busy = pending || saving || status === null;
  const workspaces = status?.workspaces ?? [];

  async function save(): Promise<void> {
    const value = token.trim();
    if (value === "") return;
    setSaving(true);
    const ok = await onSaveToken(value);
    setSaving(false);
    if (!ok) return;
    setToken("");
    setReplacing(false);
  }

  return (
    <section className="setup-field">
      <label>ClickUp (optional)</label>
      <p className="meta">
        A read-only list of your open tasks. Paste a personal API token. Mango finds your workspace
        from it.
      </p>
      <div className="setup-notes">
        <p>
          Create a token in ClickUp: your avatar, Settings, Apps, then API Token. It starts with{" "}
          <code>pk_</code>.
        </p>
        <p>
          The token can do everything that account can do in ClickUp. Mango only reads the tasks
          assigned to you and opens them in the browser. It stays valid until you regenerate it in
          ClickUp.
        </p>
        <p>
          The token stays on this Mac. The app shows that it is saved, and never the token itself.
        </p>
      </div>

      <label htmlFor="clickup-token">Personal API token</label>
      {showToken ? (
        <div className="secret">
          <input
            id="clickup-token"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={token}
            placeholder={tokenSet ? "Paste a new token" : "pk_..."}
            onChange={(event) => setToken(event.target.value)}
          />
          <button
            type="button"
            className="btn primary"
            disabled={busy || token.trim() === ""}
            onClick={() => void save()}
          >
            {saving ? "Checking…" : "Save"}
          </button>
          {tokenSet ? (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                setToken("");
                setReplacing(false);
              }}
            >
              Cancel
            </button>
          ) : null}
        </div>
      ) : (
        <div className="secret">
          <span className="key-state">
            {status?.userName != null ? `Token saved for ${status.userName}` : "Token saved"}
          </span>
          <button type="button" className="btn" disabled={busy} onClick={() => setReplacing(true)}>
            Replace
          </button>
          <button type="button" className="btn danger" disabled={busy} onClick={() => void onClear()}>
            Remove
          </button>
        </div>
      )}

      {tokenSet && workspaces.length > 1 ? (
        <>
          <label htmlFor="clickup-workspace">Workspace</label>
          <select
            id="clickup-workspace"
            value={status?.workspaceId ?? ""}
            disabled={busy}
            onChange={(event) => {
              const id = event.target.value;
              if (id !== "") void onSelectWorkspace(id);
            }}
          >
            {status?.workspaceId == null ? <option value="">Choose a workspace</option> : null}
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.name}
              </option>
            ))}
          </select>
        </>
      ) : null}
      {tokenSet && workspaces.length === 1 ? (
        <p className="meta">Workspace: {workspaces[0]?.name}</p>
      ) : null}
      {message ? (
        <p className="error" role="alert">
          {message}
        </p>
      ) : null}
    </section>
  );
}
```

**File**: `src/renderer/setup/Setup.tsx`

**Changes**: a `clickup` prop and the `<ClickUpSetup />` block after `<JiraSetup />`.

**Code Location**: imports; `SetupProps`; the function parameter list; after `<JiraSetup {...jira} pending={pending} />` (about line 139).

**Example Implementation**:

```tsx
import { ClickUpSetup, type ClickUpSetupProps } from "./ClickUpSetup.js";
```

```tsx
  jira: JiraSetupProps;
  clickup: ClickUpSetupProps;
  github: GitHubSetupProps;
```

```tsx
export function Setup({ settings, models, modelsError, pending, repos, locked, onSaveKey, onClearKey, onPickFolder, onModel, onTheme, onMode, onBack, backLabel, jira, clickup, github }: SetupProps) {
```

```tsx
        <JiraSetup {...jira} pending={pending} />

        <ClickUpSetup {...clickup} pending={pending} />

        <GitHubSetup {...github} pending={pending} />
```

**Depends on**: Step 2

### ✅ Step 9: The ClickUp pane

Landed: `src/renderer/clickup/ClickUpTasks.tsx` loads `flow:clickup.tasks`, shows status and list chips, opens a task, and implements with `implementPrompt(clickupTaskUrl(id))`.

Review fix: Implement no longer treats a validated task id as a missing link.

**File**: `src/renderer/clickup/ClickUpTasks.tsx` (new)

**Changes**:
- A copy of `JiraTickets.tsx` that calls `flow:clickup.tasks`.
- The "next" token is the page number as a string.
- Cards show the task id, name, and chips for status and list. Open calls `flow:clickup.open`. Implement builds the draft with `implementPrompt(clickupTaskUrl(id))`.
- The same not-set-up, loading, error, Retry, and empty states. The empty check follows `GitHubProjects` (`tasks.length === 0 && next === null`), because a page can be all finished tasks while a next page exists.

**Example Implementation**:

```tsx
import { useEffect, useState } from "react";
import { clickupReady, clickupTaskUrl, workspaceLabel } from "../../shared/clickup.js";
import type { ClickupStatus, ClickupTask } from "../../shared/ipc.js";
import { implementPrompt, ticketColumn, type TicketColumn } from "../../shared/jira.js";
import { TicketBoard } from "../jira/TicketBoard.js";

type Load =
  | { kind: "loading" }
  | { kind: "ready"; tasks: ClickupTask[]; next: string | null }
  | { kind: "error"; message: string; retryable: boolean };

type ClickUpTasksProps = {
  status: ClickupStatus | null;
  onBack: () => void;
  onSetup: () => void;
  onImplement: (text: string) => void;
};

export function ClickUpTasks({ status, onBack, onSetup, onImplement }: ClickUpTasksProps) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const ready = clickupReady(status);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setLoad({ kind: "loading" });
    setNotice(null);
    void window.flow.invoke("flow:clickup.tasks", {}).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setLoad({
          kind: "error",
          message: result.error.message,
          retryable: result.error.retryable,
        });
        return;
      }
      setLoad({ kind: "ready", tasks: result.value.tasks, next: result.value.nextPage ?? null });
    });
    return () => {
      cancelled = true;
    };
  }, [ready, attempt]);

  async function loadMore(page: string): Promise<void> {
    setLoadingMore(true);
    setNotice(null);
    const result = await window.flow.invoke("flow:clickup.tasks", { page });
    setLoadingMore(false);
    if (!result.ok) {
      setNotice(result.error.message);
      return;
    }
    const next = result.value;
    setLoad((current) => {
      if (current.kind !== "ready") return current;
      const seen = new Set(current.tasks.map((task) => task.id));
      return {
        kind: "ready",
        tasks: [...current.tasks, ...next.tasks.filter((task) => !seen.has(task.id))],
        next: next.nextPage ?? null,
      };
    });
  }

  async function openTask(id: string): Promise<void> {
    setNotice(null);
    const result = await window.flow.invoke("flow:clickup.open", { id });
    if (!result.ok) setNotice(result.error.message);
  }

  const label = workspaceLabel(status);

  function tasksBody() {
    if (status === null) {
      return (
        <p className="tickets-empty" role="status">
          Loading…
        </p>
      );
    }
    if (!ready) {
      return (
        <div className="tickets-empty">
          <p>ClickUp is not set up.</p>
          <button type="button" className="btn primary" onClick={onSetup}>
            Open Setup
          </button>
        </div>
      );
    }
    if (load.kind === "loading") {
      return (
        <p className="tickets-empty" role="status">
          Loading tasks…
        </p>
      );
    }
    if (load.kind === "error") {
      return (
        <div className="tickets-empty">
          <p role="alert">{load.message}</p>
          {load.retryable ? (
            <button
              type="button"
              className="btn primary"
              onClick={() => setAttempt((count) => count + 1)}
            >
              Retry
            </button>
          ) : (
            <button type="button" className="btn primary" onClick={onSetup}>
              Open Setup
            </button>
          )}
        </div>
      );
    }
    if (load.tasks.length === 0 && load.next === null) {
      return <p className="tickets-empty">No open tasks are assigned to you.</p>;
    }
    const columns: Record<TicketColumn, ClickupTask[]> = {
      todo: [],
      progress: [],
      review: [],
    };
    for (const task of load.tasks) {
      columns[ticketColumn(task.status, task.statusCategory)].push(task);
    }
    return (
      <TicketBoard
        columns={columns}
        next={load.next}
        loadingMore={loadingMore}
        onLoadMore={(page) => void loadMore(page)}
        renderCard={(task) => {
          const url = clickupTaskUrl(task.id);
          return (
            <li key={task.id} className="ticket-card">
              <button
                type="button"
                className="ticket"
                title="Open in the browser"
                onClick={() => void openTask(task.id)}
              >
                <span className="ticket-key">{task.id}</span>
                <span className="ticket-summary">{task.name}</span>
                <span className="ticket-meta">
                  {task.status !== "" ? <span className="ticket-chip">{task.status}</span> : null}
                  {task.list !== "" ? <span className="ticket-chip">{task.list}</span> : null}
                </span>
              </button>
              <button
                type="button"
                className="btn"
                disabled={url === null}
                title={url === null ? "Task link is not available" : "Open a new chat for this task"}
                onClick={() => {
                  if (url !== null) onImplement(implementPrompt(url));
                }}
              >
                Implement
              </button>
            </li>
          );
        }}
      />
    );
  }

  return (
    <section className="tickets" aria-label="ClickUp tasks">
      <div className="tickets-head">
        <button type="button" className="btn" onClick={onBack}>
          Back
        </button>
        <div className="titles">
          <h2>ClickUp</h2>
          <span className="meta">Assigned to you, not done</span>
        </div>
        <div className="spacer">
          {label !== "" ? <span className="meta">{label}</span> : null}
          {ready ? (
            <button
              type="button"
              className="btn"
              disabled={load.kind === "loading" || loadingMore}
              onClick={() => setAttempt((count) => count + 1)}
            >
              Refresh
            </button>
          ) : null}
          <button type="button" className="btn" onClick={onSetup}>
            Setup
          </button>
        </div>
      </div>
      {notice ? (
        <p className="error tickets-notice" role="alert">
          {notice}
        </p>
      ) : null}
      <div className="tickets-body">{tasksBody()}</div>
    </section>
  );
}
```

**Data Flow**: `load` is written by the first fetch and by Load more (page `"1"`, `"2"`, and so on, deduplicated by task id). It is read by `tasksBody`, which sorts rows into columns through `ticketColumn`. The pane unmounts while Setup is open, so a changed workspace reloads on return.

**Depends on**: Step 1, Step 2

### ✅ Step 10: Wire the pane, the button, and the Setup block

Landed: AppScreen passes `clickup` into Setup, clears the ClickUp message on Back, and shows `ClickUpTasks` for the `"clickup"` screen. RepoSidebar and Chat show the ClickUp button. RepoPanes passes `onClickup` only when the header should have it.

**File**: `src/renderer/app/AppScreen.tsx`

**Changes**:
- Imports.
- `BACK_LABEL` and `PANE_KEYS` get the new key.
- `clickupSetup` props and `clickupPane`.
- Setup gets `clickup={clickupSetup}`, and its Back clears the ClickUp message.
- Sidebar gets the three new props.
- `sidePane` gets a `"clickup"` case.
- `ChatPane` gets `clickup={setup.clickup}`.

**Code Location**: imports; `BACK_LABEL` (about line 20); after `jiraSetup` (about line 87); after `jiraPane` (about line 112); `sidePane` switch (about line 135); the `Setup` and `RepoSidebar` JSX; `chatPane`.

**Example Implementation**:

```tsx
import { clickupReady } from "../../shared/clickup.js";
import { ClickUpTasks } from "../clickup/ClickUpTasks.js";
import type { ClickUpSetupProps } from "../setup/ClickUpSetup.js";
```

```tsx
const BACK_LABEL: Record<PaneKey, string> = {
  jiraOpen: "Back to tickets",
  clickupOpen: "Back to tasks",
  githubPrsOpen: "Back to pull requests",
  githubProjectsOpen: "Back to projects",
};

const PANE_KEYS: readonly PaneKey[] = ["jiraOpen", "clickupOpen", "githubPrsOpen", "githubProjectsOpen"];
```

```tsx
  const clickupSetup: ClickUpSetupProps = {
    status: setup.clickup,
    message: setup.clickupMessage,
    onSaveToken: (token) => setup.clickupUpdate(() => window.flow.invoke("flow:clickup.saveToken", { token })),
    onSelectWorkspace: (id) => setup.clickupUpdate(() => window.flow.invoke("flow:clickup.selectWorkspace", { id })),
    onClear: () => setup.clickupUpdate(() => window.flow.invoke("flow:clickup.clear", {})),
  };
```

```tsx
  const clickupPane = (
    <ClickUpTasks
      status={setup.clickup}
      onBack={() => dispatch({ type: "close-clickup" })}
      onSetup={() => dispatch({ type: "edit-setup" })}
      onImplement={(text) => dispatch({ type: "implement-ticket", text })}
    />
  );
```

```tsx
      case "jira":
        return jiraPane;
      case "clickup":
        return clickupPane;
```

```tsx
                  setup.setJiraMessage(null);
                  setup.setClickupMessage(null);
                  setup.setGithubMessage(null);
```

```tsx
            jira={jiraSetup}
            clickup={clickupSetup}
            github={githubSetup}
```

```tsx
            jiraActive={state.jiraOpen}
            clickup={clickupReady(setup.clickup)}
            clickupActive={state.clickupOpen}
```

```tsx
            onJira={() => dispatch({ type: "open-jira" })}
            onClickup={() => dispatch({ type: "open-clickup" })}
```

```tsx
      github={setup.github}
      clickup={setup.clickup}
```

**File**: `src/renderer/sidebar/RepoSidebar.tsx`

**Changes**: three props and a ClickUp button under Jira, shown only while ClickUp is ready.

**Example Implementation**:

```tsx
import { ClickUpIcon } from "../chat/ClickUpIcon.js";
```

```tsx
  jiraActive: boolean;
  /** Show the ClickUp button. True only while a token and a workspace are saved. */
  clickup: boolean;
  clickupActive: boolean;
```

```tsx
  onJira: () => void;
  onClickup: () => void;
```

Add `clickup`, `clickupActive`, and `onClickup` to the destructured parameters, then after the Jira button:

```tsx
      {clickup ? (
        <button type="button" className="btn mark-btn" aria-current={clickupActive ? "page" : undefined} onClick={onClickup}>
          <ClickUpIcon />
          ClickUp
        </button>
      ) : null}
```

**File**: `src/renderer/app/RepoPanes.tsx`

**Changes**: a `clickup` prop, and an `onClickup` for `Chat`, null when the left menu has the button or ClickUp is not ready.

**Example Implementation**:

```tsx
import type { AgentMode, Answers, ClickupStatus, Failure, GithubStatus, Settings, Theme } from "../../shared/ipc.js";
import { clickupReady } from "../../shared/clickup.js";
```

```tsx
  github: GithubStatus | null;
  clickup: ClickupStatus | null;
```

Add `clickup` to the destructured `ChatPane` parameters, then:

```tsx
      onJira={hasSidebar ? null : () => dispatch({ type: "open-jira" })}
      onClickup={hasSidebar || !clickupReady(clickup) ? null : () => dispatch({ type: "open-clickup" })}
```

**File**: `src/renderer/chat/Chat.tsx`

**Changes**: the prop, the import, and the header button after Jira.

**Example Implementation**:

```tsx
import { ClickUpIcon } from "./ClickUpIcon.js";
```

```tsx
  /** Null when the left menu already has the Jira button. */
  onJira: (() => void) | null;
  /** Null when the left menu has the button, or ClickUp is not set up. */
  onClickup: (() => void) | null;
```

```tsx
          {props.onClickup ? (
            <button type="button" className="btn mark-btn" onClick={props.onClickup}>
              <ClickUpIcon />
              ClickUp
            </button>
          ) : null}
```

**Depends on**: Step 5, Step 7, Step 8, Step 9

### ✅ Step 11: Checks

Landed: `scripts/clickup-check.ts` and the `check:clickup` script in `package.json`.

Review fix: `saveToken`'s 404 asserts the neutral not-found message.

**File**: `scripts/clickup-check.ts` (new)

**Changes**:
- Pure helpers: ids, token, URL, readiness, status category.
- Service: save with one workspace, with several, with a bad token, with no workspace, when encryption is off; the task request URL and header; filtering and mapping; paging; failures; a bad file; open; clear; the token never in a status or on disk in plain text.
- Reducer: open and close, exclusivity across four panes, Setup wins, Implement, the sidebar row, unseen.

**Example Implementation**:

```typescript
// Checks the ClickUp helpers, the ClickUp service, and the pane state. No Electron and no live ClickUp call.
//   npm run check:clickup
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { ChatStateName, RepoListItem, Settings } from "../src/shared/ipc.ts";
import {
  CLICKUP_PAGE_SIZE,
  CLICKUP_TASK_ID,
  CLICKUP_TOKEN,
  clickupReady,
  clickupStatusCategory,
  clickupTaskUrl,
  isFinishedStatusType,
  workspaceLabel,
} from "../src/shared/clickup.ts";
import { implementPrompt, ticketColumn } from "../src/shared/jira.ts";
import {
  emptySlice,
  initialState,
  reducer,
  screenOf,
  sidebarRows,
  type AppState,
  type ChatSlice,
} from "../src/renderer/state.ts";
import {
  ClickupError,
  createClickupService,
  parseTasksResponse,
  type ClickupService,
} from "../src/main/clickup/clickup-service.ts";

const API = "https://api.clickup.com/api/v2";
const TOKEN = "pk_12345678_ABCDEFGHIJKLMNOP";
const WS_A = { id: "9001", name: "Acme" };
const WS_B = { id: "9002", name: "Beta" };

type Call = { url: string; method: string; headers: Record<string, string> };
type Reply = { status: number; body: unknown };
type Handler = (call: Call) => Reply;

const box = {
  isEncryptionAvailable: () => true,
  encryptString: (text: string) =>
    Buffer.from(Buffer.from(text).toString("base64").split("").reverse().join("")),
  decryptString: (data: Buffer) =>
    Buffer.from(data.toString().split("").reverse().join(""), "base64").toString(),
};

const USER_BODY = { user: { id: 42, username: "Val", email: "val@example.com" } };

const TASK_ROWS = [
  { id: "86abc1", name: "Fix login", status: { status: "to do", type: "open" }, list: { name: "Backlog" }, date_updated: "1767225600000" },
  { id: "86abc2", name: "Build it", status: { status: "in progress", type: "custom" }, list: { name: "Sprint" }, date_updated: "1767225700000" },
  { id: "86abc3", name: "Ship it", status: { status: "code review", type: "custom" }, list: { name: "Sprint" }, date_updated: "1767225800000" },
  { id: "86abc4", name: "Old", status: { status: "complete", type: "closed" }, list: { name: "Sprint" }, date_updated: "1767225900000" },
  { id: "86abc5", name: "Finished", status: { status: "done", type: "done" }, list: { name: "Sprint" }, date_updated: "1767226000000" },
  { id: "bad id", name: "Odd id", status: { status: "to do", type: "open" } },
];

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function route(workspaces: { id: string; name: string }[]): Handler {
  return (call) => {
    if (call.url === `${API}/user`) return { status: 200, body: USER_BODY };
    if (call.url === `${API}/team`) return { status: 200, body: { teams: workspaces } };
    if (call.url.startsWith(`${API}/team/`) && call.url.includes("/task?")) {
      const page = new URL(call.url).searchParams.get("page");
      return { status: 200, body: { tasks: TASK_ROWS, last_page: page === "1" } };
    }
    return { status: 404, body: {} };
  };
}

function fakeFetch(handler: Handler, calls: Call[]): typeof globalThis.fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
    };
    calls.push(call);
    const reply = handler(call);
    return json(reply.status, reply.body);
  }) as typeof globalThis.fetch;
}

function makeService(dir: string, handler: Handler) {
  const calls: Call[] = [];
  const opened: string[] = [];
  const service: ClickupService = createClickupService({
    userDataDir: dir,
    secrets: box,
    fetch: fakeFetch(handler, calls),
    openExternal: async (url) => {
      opened.push(url);
    },
  });
  return { service, calls, opened };
}

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "clickup-check-"));
}

test("task ids, tokens, and task links are strict", () => {
  assert.ok(CLICKUP_TASK_ID.test("86abc1"));
  for (const bad of ["ab", "abc def", "abc/../x", "abc-1", "a".repeat(41), "abc1\n", ""]) {
    assert.equal(CLICKUP_TASK_ID.test(bad), false, bad);
  }
  assert.equal(clickupTaskUrl("86abc1"), "https://app.clickup.com/t/86abc1");
  assert.equal(clickupTaskUrl("86abc1/../x"), null);
  assert.ok(CLICKUP_TOKEN.test(TOKEN));
  for (const bad of ["", "abc", "Bearer pk_123456", "pk_", "pk_12 34567", "xx_12345678_ABCDEF"]) {
    assert.equal(CLICKUP_TOKEN.test(bad), false, bad);
  }
});

test("ClickUp is ready only with a token and a workspace that is on the saved list", () => {
  const base = { tokenSet: true, workspaces: [WS_A, WS_B], workspaceId: "9001" };
  assert.equal(clickupReady(null), false);
  assert.equal(clickupReady({ ...base, tokenSet: false }), false);
  assert.equal(clickupReady({ ...base, workspaceId: null }), false);
  assert.equal(clickupReady({ ...base, workspaceId: "1" }), false);
  assert.equal(clickupReady(base), true);
  assert.equal(workspaceLabel(base), "Acme");
  assert.equal(workspaceLabel({ ...base, workspaceId: null }), "");
  assert.equal(workspaceLabel(null), "");
});

test("a status type maps to a category and a column", () => {
  assert.equal(isFinishedStatusType("done"), true);
  assert.equal(isFinishedStatusType("closed"), true);
  assert.equal(isFinishedStatusType("open"), false);
  assert.equal(isFinishedStatusType(null), false);
  assert.equal(clickupStatusCategory("open"), "To Do");
  assert.equal(clickupStatusCategory("custom"), "In Progress");
  assert.equal(clickupStatusCategory(null), "");
  assert.equal(ticketColumn("to do", "To Do"), "todo");
  assert.equal(ticketColumn("in progress", "In Progress"), "progress");
  assert.equal(ticketColumn("code review", "In Progress"), "review");
  assert.equal(ticketColumn("open", ""), "todo");
  assert.equal(ticketColumn("mystery", ""), "progress");
});

test("a task response keeps good open rows and falls back for the last page", () => {
  const page = parseTasksResponse({ tasks: TASK_ROWS, last_page: false });
  assert.deepEqual(
    page?.tasks.map((task) => [task.id, task.status, task.statusCategory, task.list]),
    [
      ["86abc1", "to do", "To Do", "Backlog"],
      ["86abc2", "in progress", "In Progress", "Sprint"],
      ["86abc3", "code review", "In Progress", "Sprint"],
    ],
  );
  assert.equal(page?.tasks[0]?.updated, "2026-01-01T00:00:00.000Z");
  assert.equal(page?.lastPage, false);
  assert.equal(parseTasksResponse({ tasks: [] })?.lastPage, true);
  const full = parseTasksResponse({ tasks: Array.from({ length: CLICKUP_PAGE_SIZE }, () => 5) });
  assert.equal(full?.lastPage, false);
  assert.equal(parseTasksResponse("nope"), null);
});

test("Implement opens New chat with the task link and asks for a folder", () => {
  const url = clickupTaskUrl("86abc1");
  assert.ok(url !== null);
  const text = implementPrompt(url);
  assert.equal(text, "implement ticket https://app.clickup.com/t/86abc1 @");
  const opened = reducer(app({ clickupOpen: true }), { type: "implement-ticket", text });
  assert.equal(opened.clickupOpen, false);
  assert.equal(screenOf(opened), "home");
  assert.equal(opened.homeDraft, text);
  assert.equal(opened.homePickFolder, true);
});

test("save with one workspace chooses it and never returns or stores the token in plain text", async () => {
  const dir = tempDir();
  const { service, calls } = makeService(dir, route([WS_A]));
  const saved = await service.saveToken(TOKEN);
  assert.deepEqual(saved, { tokenSet: true, userName: "Val", workspaces: [WS_A], workspaceId: "9001" });
  assert.equal(JSON.stringify(saved).includes(TOKEN), false);
  assert.deepEqual(calls.map((call) => call.url), [`${API}/user`, `${API}/team`]);
  assert.equal(calls[0]?.headers.Authorization, TOKEN);
  assert.equal(calls[0]?.method, "GET");
  const disk = readFileSync(path.join(dir, "clickup.bin")).toString();
  assert.equal(disk.includes(TOKEN), false);
  assert.equal(disk.includes("Val"), false);
  const again = makeService(dir, route([WS_A]));
  assert.equal(again.service.status().tokenSet, true);
  assert.equal(again.service.status().workspaceId, "9001");
});

test("save with several workspaces needs a pick, keeps it on a new token, and refuses an unknown one", async () => {
  const dir = tempDir();
  const { service } = makeService(dir, route([WS_A, WS_B]));
  const saved = await service.saveToken(TOKEN);
  assert.equal(saved.workspaceId, null);
  assert.equal(clickupReady(saved), false);
  assert.throws(
    () => service.selectWorkspace("1234"),
    (error) => error instanceof ClickupError && error.code === "invalid_input",
  );
  const chosen = service.selectWorkspace("9002");
  assert.equal(chosen.workspaceId, "9002");
  assert.equal(clickupReady(chosen), true);
  const replaced = await service.saveToken("pk_87654321_ZYXWVUTSRQPONMLK");
  assert.equal(replaced.workspaceId, "9002");
});

test("select before a token is saved is not ready", () => {
  const { service } = makeService(tempDir(), route([WS_A]));
  assert.throws(
    () => service.selectWorkspace("9001"),
    (error) => error instanceof ClickupError && error.code === "not_ready",
  );
});

test("a rejected token, no workspace, a server error, or an unreadable answer writes nothing", async () => {
  const rows: { label: string; code: string; retryable: boolean; handler: Handler }[] = [
    { label: "401", code: "auth", retryable: false, handler: () => ({ status: 401, body: {} }) },
    {
      label: "no workspace",
      code: "not_found",
      retryable: false,
      handler: route([]),
    },
    { label: "500", code: "io_error", retryable: true, handler: () => ({ status: 500, body: {} }) },
    {
      label: "bad user",
      code: "io_error",
      retryable: true,
      handler: () => ({ status: 200, body: { nope: true } }),
    },
  ];
  for (const row of rows) {
    const dir = tempDir();
    const { service } = makeService(dir, row.handler);
    await assert.rejects(
      () => service.saveToken(TOKEN),
      (error) =>
        error instanceof ClickupError &&
        error.code === row.code &&
        error.retryable === row.retryable,
      row.label,
    );
    assert.equal(existsSync(path.join(dir, "clickup.bin")), false, row.label);
    assert.equal(service.status().tokenSet, false, row.label);
  }
});

test("a Mac that cannot encrypt is told before any request is sent", async () => {
  const calls: Call[] = [];
  const locked = createClickupService({
    userDataDir: tempDir(),
    secrets: { ...box, isEncryptionAvailable: () => false },
    fetch: fakeFetch(route([WS_A]), calls),
    openExternal: async () => {},
  });
  await assert.rejects(
    () => locked.saveToken(TOKEN),
    (error) => error instanceof ClickupError && error.code === "io_error" && !error.retryable,
  );
  assert.equal(calls.length, 0);
});

test("the task request names the workspace, the user, and the page, and the token goes nowhere else", async () => {
  const { service, calls } = makeService(tempDir(), route([WS_A]));
  await service.saveToken(TOKEN);
  const first = await service.tasks({});
  assert.deepEqual(
    first.tasks.map((task) => task.id),
    ["86abc1", "86abc2", "86abc3"],
  );
  assert.equal(first.nextPage, "1");
  assert.equal(
    calls[2]?.url,
    `${API}/team/9001/task?assignees[]=42&include_closed=false&subtasks=true&order_by=updated&reverse=true&page=0`,
  );
  assert.equal(calls[2]?.headers.Authorization, TOKEN);
  const last = await service.tasks({ page: "1" });
  assert.equal(last.nextPage, undefined);
  assert.ok(calls[3]?.url.endsWith("&page=1"));
  for (const call of calls) assert.ok(call.url.startsWith("https://api.clickup.com/"), call.url);
  await assert.rejects(
    () => service.tasks({ page: "100" }),
    (error) => error instanceof ClickupError && error.code === "invalid_input",
  );
  await assert.rejects(
    () => service.tasks({ page: "x" }),
    (error) => error instanceof ClickupError && error.code === "invalid_input",
  );
});

test("tasks are not ready until a workspace is chosen", async () => {
  const { service } = makeService(tempDir(), route([WS_A, WS_B]));
  await assert.rejects(
    () => service.tasks({}),
    (error) => error instanceof ClickupError && error.code === "not_ready",
  );
  await service.saveToken(TOKEN);
  await assert.rejects(
    () => service.tasks({}),
    (error) => error instanceof ClickupError && error.code === "not_ready",
  );
});

test("a task failure reports the code and whether to retry, and keeps the token", async () => {
  const rows: {
    label: string;
    code: "auth" | "not_found" | "io_error";
    retryable: boolean;
    tasks: () => Promise<Response>;
  }[] = [
    { label: "401", code: "auth", retryable: false, tasks: async () => json(401, {}) },
    { label: "403", code: "auth", retryable: false, tasks: async () => json(403, {}) },
    { label: "404", code: "not_found", retryable: false, tasks: async () => json(404, {}) },
    { label: "429", code: "io_error", retryable: true, tasks: async () => json(429, {}) },
    { label: "500", code: "io_error", retryable: true, tasks: async () => json(500, {}) },
    { label: "503", code: "io_error", retryable: true, tasks: async () => json(503, {}) },
    { label: "unreadable page", code: "io_error", retryable: true, tasks: async () => json(200, { nope: true }) },
    { label: "not json", code: "io_error", retryable: true, tasks: async () => new Response("not-json", { status: 200 }) },
    { label: "network", code: "io_error", retryable: true, tasks: () => Promise.reject(new Error("offline")) },
  ];
  for (const row of rows) {
    const service = createClickupService({
      userDataDir: tempDir(),
      secrets: box,
      openExternal: async () => {},
      fetch: (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith("/user")) return json(200, USER_BODY);
        if (url.endsWith("/team")) return json(200, { teams: [WS_A] });
        return row.tasks();
      }) as typeof globalThis.fetch,
    });
    await service.saveToken(TOKEN);
    await assert.rejects(
      () => service.tasks({}),
      (error) =>
        error instanceof ClickupError &&
        error.code === row.code &&
        error.retryable === row.retryable,
      row.label,
    );
    assert.equal(service.status().tokenSet, true, row.label);
  }
});

test("open builds the link in main, refuses an odd id, and clear removes everything", async () => {
  const dir = tempDir();
  const { service, opened } = makeService(dir, route([WS_A]));
  await service.saveToken(TOKEN);
  await service.open("86abc1");
  assert.equal(opened.at(-1), "https://app.clickup.com/t/86abc1");
  await assert.rejects(
    () => service.open("86abc1/../x"),
    (error) => error instanceof ClickupError && error.code === "invalid_input",
  );
  const gone = service.clear();
  assert.deepEqual(gone, { tokenSet: false, userName: null, workspaces: [], workspaceId: null });
  assert.equal(readFileSync(path.join(dir, "clickup.bin")).toString().includes(TOKEN), false);
  await assert.rejects(
    () => service.tasks({}),
    (error) => error instanceof ClickupError && error.code === "not_ready",
  );
  await assert.rejects(
    () => service.open("86abc1"),
    (error) => error instanceof ClickupError && error.code === "not_ready",
  );
});

test("a bad clickup.bin reads as empty, and clear with no file writes none", () => {
  const empty = { tokenSet: false, userName: null, workspaces: [], workspaceId: null };
  const corruptDir = tempDir();
  writeFileSync(path.join(corruptDir, "clickup.bin"), "not a clickup file");
  assert.deepEqual(makeService(corruptDir, route([])).service.status(), empty);

  const strayDir = tempDir();
  writeFileSync(
    path.join(strayDir, "clickup.bin"),
    box.encryptString(
      JSON.stringify({
        token: TOKEN,
        userId: 42,
        userName: "Val",
        workspaces: [WS_A],
        workspaceId: "1234",
      }),
    ),
  );
  assert.deepEqual(makeService(strayDir, route([])).service.status(), empty);

  const missing = tempDir();
  assert.deepEqual(makeService(missing, route([])).service.clear(), empty);
  assert.equal(existsSync(path.join(missing, "clickup.bin")), false);
});

function repo(name: string, hasHistory: boolean, state: ChatStateName = "ready"): RepoListItem {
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

function chat(patch: Partial<ChatSlice> = {}): ChatSlice {
  return { ...emptySlice(), loaded: true, chatState: "ready", ...patch };
}

const settings: Settings = {
  folder: "/tmp/ws",
  model: "composer",
  mode: "agent",
  theme: "system",
  keySet: true,
  folderMissing: false,
  setupComplete: true,
};

function app(patch: Partial<AppState> = {}): AppState {
  return {
    ...initialState,
    booted: true,
    settings,
    repos: [repo("api", true), repo("web", true)],
    view: { kind: "repo", repo: "api" },
    chats: { api: chat(), web: chat() },
    ...patch,
  };
}

function panes(state: AppState): [boolean, boolean, boolean, boolean] {
  return [state.jiraOpen, state.clickupOpen, state.githubPrsOpen, state.githubProjectsOpen];
}

test("opening and closing ClickUp leaves the chat, New chat, or Rules as it was", () => {
  const opened = reducer(app(), { type: "open-clickup" });
  assert.equal(opened.clickupOpen, true);
  assert.deepEqual(opened.view, { kind: "repo", repo: "api" });
  assert.equal(screenOf(opened), "clickup");
  assert.equal(screenOf(reducer(opened, { type: "close-clickup" })), "chat");
  const rules = app({ instructionsOpen: true });
  assert.equal(
    screenOf(reducer(reducer(rules, { type: "open-clickup" }), { type: "close-clickup" })),
    "instructions",
  );
  const home = app({ view: { kind: "home" } });
  assert.equal(
    screenOf(reducer(reducer(home, { type: "open-clickup" }), { type: "close-clickup" })),
    "home",
  );
  assert.equal(reducer(app(), { type: "close-clickup" }).clickupOpen, false);
});

test("the four panes are never open together", () => {
  const clickup = reducer(app(), { type: "open-clickup" });
  assert.deepEqual(panes(clickup), [false, true, false, false]);
  assert.deepEqual(panes(reducer(clickup, { type: "open-jira" })), [true, false, false, false]);
  assert.deepEqual(panes(reducer(clickup, { type: "open-github-prs" })), [false, false, true, false]);
  assert.deepEqual(panes(reducer(clickup, { type: "open-github-projects" })), [false, false, false, true]);
  const jira = reducer(app(), { type: "open-jira" });
  assert.deepEqual(panes(reducer(jira, { type: "open-clickup" })), [false, true, false, false]);
  const other = reducer(clickup, { type: "close-jira" });
  assert.equal(other.clickupOpen, true);
});

test("a left-menu agent, New chat, and Implement leave ClickUp", () => {
  const opened = reducer(app(), { type: "open-clickup" });
  assert.deepEqual(panes(reducer(opened, { type: "open-repo", repo: "web" })), [false, false, false, false]);
  assert.deepEqual(panes(reducer(opened, { type: "open-home" })), [false, false, false, false]);
  const implement = reducer(opened, { type: "implement-ticket", text: "implement ticket x @" });
  assert.deepEqual(panes(implement), [false, false, false, false]);
  assert.equal(screenOf(implement), "home");
});

test("Setup wins over the ClickUp pane, and closing Setup returns to it", () => {
  const opened = reducer(app(), { type: "open-clickup" });
  const editing = reducer(opened, { type: "edit-setup" });
  assert.equal(editing.clickupOpen, true);
  assert.equal(screenOf(editing), "setup");
  assert.equal(screenOf(reducer(editing, { type: "close-setup" })), "clickup");
});

test("while ClickUp is open no repo row is selected, and a reply under it is unseen until Back", () => {
  const quiet = app({
    repos: [repo("api", false), repo("web", true)],
    chats: { api: chat(), web: chat() },
  });
  const opened = reducer(quiet, { type: "open-clickup" });
  assert.deepEqual(
    sidebarRows(opened).map((row) => [row.name, row.active]),
    [
      ["api", false],
      ["web", false],
    ],
  );
  const streaming = reducer(
    app({ chats: { api: chat({ chatState: "streaming", activeRunId: "r1" }), web: chat() } }),
    { type: "open-clickup" },
  );
  const done = reducer(streaming, {
    type: "event",
    event: { type: "chat.done", repo: "api", runId: "r1", messageId: "m1", stopReason: "end" },
  });
  assert.equal(done.chats.api?.unseen, true);
  assert.equal(reducer(done, { type: "close-clickup" }).chats.api?.unseen, false);
});
```

**File**: `package.json`

**Changes**: one script, after `check:github`.

**Example Implementation**:

```json
    "check:clickup": "node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/clickup-check.ts",
```

**Depends on**: Steps 1 to 5

### ✅ Step 12: Update documentation

Landed: D-24 in `docs/decisions.md`, plus the architecture, IPC contract, README, and `docs/README.md` edits.

**Files**: `docs/decisions.md`, `docs/architecture.md`, `docs/ipc-contract.md`, `README.md`, `docs/README.md`

**Changes**: add D-24 and bring the other four files in line. Apply each edit by searching for the quoted anchor text.

**`docs/decisions.md`**: insert after D-23 and before `## Open questions`:

```markdown
### D-24: ClickUp tasks are read with a personal API token, in main (accepted)

A ClickUp control shows the tasks assigned to the user that are not done. The user copies a personal API token (`pk_...`; ClickUp avatar, Settings, Apps, API Token) into Setup. Main checks it with `GET https://api.clickup.com/api/v2/user` and `GET /team`, then stores the token, the user id and name, the workspace list, and the chosen workspace in `userData/clickup.bin`, encrypted with `safeStorage`. One workspace is chosen automatically. With several, Setup shows a menu, and the ClickUp button stays hidden until one is chosen. The list is `GET /team/<workspace>/task?assignees[]=<user id>&include_closed=false&subtasks=true&order_by=updated&reverse=true&page=<n>`, 100 per page. Main drops tasks whose status type is `done` or `closed`, and maps status type `open` to the category "To Do" and every other type to "In Progress", so the Jira board code (`ticketColumn`) decides the column and a status with "review" in its name lands in In Review. The `Authorization` header is the bare token, with no `Bearer`. A task opens through `flow:clickup.open`, which builds `https://app.clickup.com/t/<id>` in main from an id that matches `^[A-Za-z0-9]{3,40}$`. The pane reuses `TicketBoard` and its styles. The token is sent only to `https://api.clickup.com`. No dependency is added.
**Reason:** Valentin, 2026-12-16. He chose a personal token (no workspace field), a separate ClickUp button and pane beside Jira, and the Jira board reused as it is.
**Rejected:** OAuth (a client secret cannot be kept in a desktop app, and it needs a callback); one merged Jira and ClickUp list (a separate pane was chosen); loading ClickUp in the window (the window loads no remote URL); a generic "open any URL" command; giving the agent ClickUp tools (out of scope); caching tasks on disk; more than one saved workspace.
**Accepted trade-off:** a personal token is not scoped and stays valid until it is regenerated in ClickUp. Implement gives the agent a ClickUp link only, so the agent reads the task only if it has its own ClickUp access.
**Still open:** the live list needs a real token. It is a manual check (`npm run spike:clickup` prints the real shapes), not part of `npm run check:clickup`.
```

**`docs/architecture.md`** (anchors are the current lines):
- Context diagram: after the `Jira["Jira Cloud (one atlassian.net site)"]` line add `    Main -->|"personal token, assigned tasks"| ClickUp["api.clickup.com (one workspace)"]`. In the `UserData` node text, change `encrypted Jira token,` to `encrypted Jira token, encrypted ClickUp token,`.
- "Main-process modules" paragraph: change `settings-store.ts`, `jira-service.ts`, and `github-store.ts` all call `writeAtomic` to `settings-store.ts`, `jira-service.ts`, `clickup-service.ts`, and `github-store.ts` all call `writeAtomic`.
- Module diagram: after `Ipc --> Jira` add `Index --> ClickUp["clickup-service.ts: ClickUp token, assigned tasks"]` and `Ipc --> ClickUp`.
- Module table: after the `jira-service.ts` row add:

```markdown
| `clickup-service.ts` | `clickup.bin` (encrypted API token, user, workspaces, chosen workspace), the task list, the task URL | Import `electron` (it gets `safeStorage` and `openExternal` as arguments), return the token, call any host but `https://api.clickup.com` |
```

  and in the `atomic-write.ts` row add `clickup-service.ts,` to the list of callers.
- Data ownership table: after the Jira row add:

```markdown
| ClickUp API token, user, workspaces, chosen workspace | `clickup-service` | `userData/clickup.bin`, encrypted with `safeStorage`, mode `0600` | The user name, the workspace list and choice, and "token is set". Never the token |
```

- Security boundaries: after the Jira bullet add:

```markdown
- ClickUp: every request is made in main, so the page CSP (`connect-src 'none'`) is unchanged. The personal token is stored like the Cursor key and never appears in an IPC result, a log, or `settings.json`. It is sent only to `https://api.clickup.com`, as the bare `Authorization` header. `shell.openExternal` receives only `https://app.clickup.com/t/<id>`, built in main from an id that matches `^[A-Za-z0-9]{3,40}$`. The window sends `{ id }`, never a URL. The token is not scoped, and Mango only uses it to list tasks and to open a link (D-24).
```

- Renderer structure: after the **Jira tickets** bullet add:

```markdown
- **ClickUp tasks** (`clickup/ClickUpTasks.tsx`): a copy of the Jira pane behind `clickupOpen`, with the same board, classes, Load more, Retry, and not-set-up state, and a card per task with Open and Implement. The next-page token is the page number. It is a fourth pane: at most one of `jiraOpen`, `clickupOpen`, `githubPrsOpen`, and `githubProjectsOpen` is true, and `screenOf` returns `"clickup"` after `"jira"`. The button is under Jira in the left menu, or in the chat header when the workspace has one repo, only while a token and a workspace are saved. Setup has a ClickUp section (`setup/ClickUpSetup.tsx`) with a token field and, when the token sees several workspaces, a workspace menu.
```

  In the GitHub bullet, change `At most one of `jiraOpen`, `githubPrsOpen`, and `githubProjectsOpen` is true: opening one clears the others, and ... clear all three` to name `clickupOpen` too and say "all four". In the left-menu bullet, change "New chat, Jira, GitHub, and Rules" to "New chat, Jira, ClickUp, GitHub, and Rules" and "(Jira, GitHub, Open folder)" to "(Jira, ClickUp, GitHub, Open folder)".
- Folder layout: add `clickup/       clickup-service.ts` under `main/`; add `clickup.ts` to the `shared/` list; add `ClickUpIcon.tsx` to `chat/`; add `ClickUpSetup.tsx` to `setup/`; add `clickup/      ClickUpTasks.tsx` under `renderer/`; add `clickup-check.ts` to `scripts/`.
- Out of scope: after the Jira sentence add: "ClickUp is read-only and is one saved workspace: no creating or editing tasks, no comments, no OAuth, and no ClickUp tools for the agent."

**`docs/ipc-contract.md`**:
- In the "No command returns..." bullet, change `the Jira API token, a GitHub token,` to `the Jira API token, the ClickUp token, a GitHub token,` and add: "`flow:clickup.status` and its siblings return the user name, the workspaces, the chosen workspace id, and `tokenSet`."
- In "A Jira or GitHub failure ..." change to "A Jira, ClickUp, or GitHub failure ...".
- After the `flow:jira.open` row add:

```markdown
| `flow:clickup.status` | none | `{ tokenSet, userName, workspaces: { id, name }[], workspaceId }` | `userName` is null until a token is saved. `workspaceId` is null until one is chosen. The token is never returned |
| `flow:clickup.saveToken` | `{ token }` | status | `token` is trimmed, 1 to 500 characters, and must match `^pk_[A-Za-z0-9_]{6,200}$`. Main checks it with `GET /user` and `GET /team` first. One workspace is chosen automatically. Several keep the earlier choice when it is still listed, and otherwise leave it empty. `auth` on HTTP 401 or 403, and nothing is written. `not_found` when the token sees no workspace. `io_error` when this Mac cannot encrypt, before any request |
| `flow:clickup.clear` | none | status | Writes an empty record over `clickup.bin`. Token, user, and workspaces are gone |
| `flow:clickup.selectWorkspace` | `{ id }` | status | `id` must be one of the saved workspaces. `invalid_input` otherwise. `not_ready` when no token is saved |
| `flow:clickup.tasks` | `{ page? }` | `{ tasks: { id, name, status, statusCategory, list, updated }[], nextPage? }` | Tasks assigned to the account in the chosen workspace, newest update first, 100 per page, with `done` and `closed` status types dropped. `page` is a string of 1 or 2 digits and starts at `"0"`. `nextPage` is the next page number, absent on the last page. `statusCategory` is `To Do` for status type `open`, `In Progress` for any other type, and empty when ClickUp omits it. `not_ready` when the token or the workspace is missing. `auth` on HTTP 401 or 403, and the saved token is kept. `not_found` on HTTP 404 |
| `flow:clickup.open` | `{ id }` | `{}` | `id` must match `^[A-Za-z0-9]{3,40}$`. Main opens `https://app.clickup.com/t/<id>` in the system browser. The window cannot pass a URL |
```

**`README.md`**:
- After the Jira paragraph add:

```markdown
ClickUp is optional and read-only. In Setup, paste a personal API token (ClickUp avatar, Settings, Apps, API Token; it starts with `pk_`). Mango finds your workspace from it, and asks you to pick one when there are several. The token is encrypted with `safeStorage` and never shown again. It is not scoped: it can do what that account can do, and Mango only uses it to list the tasks assigned to you that are not done. The ClickUp button is under Jira in the left menu (or in the chat header when the workspace has one repo) and opens the same board as Jira, with Open and Implement on each card. It shows only while a token and a workspace are saved.
```

- In the scripts block add `npm run check:clickup` after `npm run check:jira`.
- After the `check:jira` description add: "`check:clickup` covers the task id and token patterns, saving a token with one workspace and with several, a rejected token that writes nothing, the task request (URL, header, page, filtering, and status mapping), the failure codes, and the renderer state for the ClickUp pane. The live list is a manual check (`npm run spike:clickup`)."

**`docs/README.md`**: in the Status paragraph add "an optional read-only ClickUp task list" after "an optional read-only Jira ticket list", add `npm run check:clickup` to the list of passing checks, and add: "The ClickUp token store, the task request, and the pane state are checked by `npm run check:clickup` (`scripts/clickup-check.ts`) against a fake ClickUp. The live list is a manual check."

**Depends on**: Steps 1 to 11

## UI/UX Considerations

- **Reuse:** the pane is `TicketBoard` plus `.tickets`, `.ticket-*`, and `.tickets-head`, the same as Jira. The sidebar and header button use `.btn.mark-btn` (the 16 px icon rule is already there). Setup uses `.setup-field`, `.secret`, `.setup-notes`, and the `.setup select` rule.
- **Empty and error states:** not set up (Open Setup), loading, error with Retry for retryable errors and Open Setup for the rest, "No open tasks are assigned to you.", and an inline notice under the header for a failed Load more or Open.
- **Several workspaces, none chosen:** the button is hidden. If the pane is reached anyway (for example after Remove and Save), it shows "ClickUp is not set up." and Open Setup. Setup shows the menu with the option "Choose a workspace".
- **Saving:** Save shows "Checking…" and is disabled while the two requests run. A bad token shows the message under the field and keeps the field open.
- **Keyboard and focus:** all controls are `button`, `select`, or `input`, so Tab order and Enter work as in the Jira block. The menu has a `label`. The sidebar button sets `aria-current="page"` while the pane is open.
- **Wording:** the pane and Setup say "task". The Implement draft keeps the Jira wording `implement ticket <link> @`.

## Edge Cases

- **Token with no workspace:** `saveToken` returns `not_found` and writes nothing (Step 3).
- **Token replaced while several workspaces exist:** the old choice is kept only if it is still listed (Step 3).
- **Workspace removed on ClickUp's side:** a 404 on the task call shows "choose it again in Setup", with Open Setup (Steps 3 and 9).
- **A page of only finished tasks:** the board is empty while `nextPage` is set. The pane shows Load more instead of "No open tasks" (Step 9).
- **A task on two pages** (updated while paging): rows are deduplicated by id on Load more (Step 9).
- **A missing `last_page`:** the service treats a page with fewer than 100 raw rows as the last one (Step 3).
- **More than 100 pages:** page 99 never returns a `nextPage`, so a runaway loop cannot happen (Step 3).
- **A task with no list, no status type, or no `date_updated`:** the fields are empty strings. With no type, `ticketColumn` decides from the status name (Steps 1 and 3).
- **A task id that is odd:** the row is skipped in main, and `flow:clickup.open` refuses it (Step 3).
- **Corrupt or tampered `clickup.bin`:** it reads as empty (Step 3). The same for a workspace choice that is not on the saved list.
- **Encryption unavailable:** Save fails before any request, so the token is not sent for nothing (Step 3).
- **Clear when no file exists:** no file is written (Step 3).
- **The token is shaped differently in the future:** the `pk_` pattern would reject it with a clear message. The pattern lives in one constant (Step 1).
- **Preview window:** it may call only two commands. The new commands are not in `PREVIEW_CHANNELS`, so `senderAllowed` refuses them (no change needed).
- **One-repo workspace, no left menu:** the ClickUp button is in the chat header, and only while ClickUp is ready (Step 10).
- **Setup incomplete:** `screenOf` returns `"setup"` before any pane, so the pane never shows (Step 5).

## Testing Checklist

Commands from `package.json`:

- [ ] `npm run typecheck` passes (both `tsconfig.json` and `tsconfig.renderer.json`).
- [ ] `npm run check:clickup` passes: patterns, readiness, status mapping, save with one and several workspaces, a bad token, no workspace, encryption off, the exact task URL and header, paging, filtering, failure codes, a bad file, open, clear, and the reducer tests.
- [ ] `npm run check:jira`, `npm run check:github`, and `npm run check:sidebar` still pass (the pane changes touch shared reducer code).
- [ ] `npm run build` succeeds (Vite compiles the new renderer files).

Manual, with a real token (the live API is not part of any check):

- [ ] Before Step 3, run `npm run spike:clickup` and confirm the shapes the service relies on: `status.type` values, `last_page`, `date_updated` in milliseconds, `list.name`, and that a `space` name is absent.
- [ ] `npm start`. In Setup, paste the token. With one workspace, Setup shows "Token saved for <name>" and the ClickUp button appears. With several, pick one and the button appears.
- [ ] Open ClickUp. The three columns fill, done and closed tasks are absent, a status with "review" is in In Review, and Load more appears for more than 100 tasks.
- [ ] Click a card: the task opens in the browser. Click Implement: New chat opens with `implement ticket https://app.clickup.com/t/<id> @` and the folder buttons.
- [ ] Replace with a wrong token: the message shows and the old token still works. Remove: the button disappears.
- [ ] Check `userData/clickup.bin` is not readable text and is mode 0600.
- [ ] One-repo workspace: the ClickUp button is in the chat header. Several repos: it is in the left menu under Jira.
- [ ] Open ClickUp, then Setup, then Back: you return to ClickUp. Open ClickUp, then a left-menu agent: the pane closes.
- [ ] The ClickUp icon looks right next to the Jira icon, in light and dark themes.

## Files to Modify

- ✅ `src/shared/clickup.ts` (new): Step 1
- ✅ `src/shared/ipc.ts`: Step 2
- ✅ `src/main/clickup/clickup-service.ts` (new): Step 3
- ✅ `src/main/index.ts`: Step 4
- ✅ `src/main/ipc.ts`: Step 4
- ✅ `src/renderer/state.ts`: Step 5
- ✅ `src/renderer/App.tsx`: Step 6
- ✅ `src/renderer/app/use-setup.ts`: Step 7
- ✅ `src/renderer/chat/ClickUpIcon.tsx` (new): Step 8
- ✅ `src/renderer/setup/ClickUpSetup.tsx` (new): Step 8
- ✅ `src/renderer/setup/Setup.tsx`: Step 8
- ✅ `src/renderer/clickup/ClickUpTasks.tsx` (new): Step 9
- ✅ `src/renderer/app/AppScreen.tsx`: Step 10
- ✅ `src/renderer/sidebar/RepoSidebar.tsx`: Step 10
- ✅ `src/renderer/app/RepoPanes.tsx`: Step 10
- ✅ `src/renderer/chat/Chat.tsx`: Step 10
- ✅ `scripts/clickup-check.ts` (new): Step 11
- ✅ `package.json`: Step 11
- ✅ `docs/decisions.md`: Step 12
- ✅ `docs/architecture.md`: Step 12
- ✅ `docs/ipc-contract.md`: Step 12
- ✅ `README.md`: Step 12
- ✅ `docs/README.md`: Step 12

No change is needed in `src/preload/*`, `src/main/sender-policy.ts`, `src/renderer/styles.css`, `src/renderer/jira/TicketBoard.tsx`, or `src/shared/jira.ts`.

## Implementation Order

1. Step 1, then Step 2.
2. Steps 3 and 4 together with Step 2 (the typecheck passes only once Step 4 has added the `case`s).
3. Step 5, then Steps 6 and 7 (in parallel), and Step 8 and Step 9 (in parallel with 6 and 7; they need only Steps 1 and 2).
4. Step 10, once Steps 5 to 9 are in (the typecheck passes only after this step, because `BACK_LABEL` and `Screen` changed).
5. Step 11 (can start after Step 5, and the service tests after Step 3).
6. Step 12, last.

## Documentation Update

### ✅ Step 12: Update documentation

Landed: D-24 in `docs/decisions.md`, plus the architecture, IPC contract, README, and `docs/README.md` edits.

Described in full in Step 12 above: D-24, the architecture, IPC contract, README, and `docs/README.md` edits.

## Open Questions

- **Does the live API match the spike?** `order_by=updated&reverse=true` gives newest first, `status.type` is `open`, `custom`, `done`, or `closed`, and `last_page` is present. `scripts/clickup-spike.ts` was written to confirm this, and the plan has not run it. Run `npm run spike:clickup` before Step 3. If `reverse` flips the order the wrong way, only the query string in `tasks()` and its test change.
  - **Answer:** Skip the spike. Implement as written. If the order is wrong, only the query string in `tasks()` and its test change.
- **Can the agent read a ClickUp link?** Implement sends `implement ticket <link> @`, as Jira does, and Mango gives the agent no ClickUp tool. If the agent has no ClickUp access of its own, it cannot read the task. If that turns out to be a problem, the fix is a ClickUp-specific draft that includes the task name, which changes `implementPrompt` use in Step 9 only.
  - **Answer:** Keep as written (send the link, like Jira). Revisit if the agent cannot read the task.
