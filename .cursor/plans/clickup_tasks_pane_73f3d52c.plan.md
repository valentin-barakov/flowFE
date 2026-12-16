---
name: ClickUp tasks pane
overview: "Add a ClickUp connection that mirrors the Jira one: a ClickUp section in Setup (personal API token, workspace picker), a ClickUp button and pane next to Jira showing your open assigned tasks on the same To Do / In Progress / In Review board, with Open and Implement actions. The token and all requests stay in the main process."
todos:
  - id: shared-clickup
    content: Add src/shared/clickup.ts (task id, token check, URL, ready, label) and the ClickUp schemas and six flow:clickup.* commands in src/shared/ipc.ts
    status: pending
  - id: main-service
    content: Write src/main/clickup/clickup-service.ts (encrypted clickup.bin, /user + /team on save, workspace select, tasks, open, clear) and wire it in main/index.ts and main/ipc.ts with ClickupError mapping
    status: pending
  - id: renderer-state
    content: Add clickupOpen pane to state.ts (AppState, PaneKey, NO_PANE, paneOpen, actions, Screen, screenOf) and modelsScreenFor in App.tsx
    status: pending
  - id: renderer-ui
    content: Build ClickUpTasks.tsx pane, ClickUpSetup.tsx section, ClickUpIcon, and wire use-setup, AppScreen, Setup, RepoSidebar, RepoPanes and Chat header button
    status: pending
  - id: checks
    content: Add scripts/clickup-check.ts and the check:clickup script; run typecheck and the jira, sidebar, github and clickup checks
    status: pending
  - id: docs
    content: Add D-24 and update architecture, ipc-contract, README and docs/README
    status: pending
isProject: false
---

# ClickUp connection next to Jira

## Approach

Copy the Jira architecture one-to-one (see `jira.plan.md` and D-16). Main owns the token and every request. The window only sees status and task rows. The pane reuses `TicketBoard` and the existing `.tickets` / `.ticket-*` styles, so there is no new CSS.

Decisions already made with you:

- **Auth:** a ClickUp personal API token (`pk_...`) pasted in Setup. Header is `Authorization: <token>` with no `Bearer`. Encrypted with `safeStorage` in `userData/clickup.bin`, mode 0600, via the shared `writeAtomic`.
- **Workspace:** token only. On save, main calls `GET /user` and `GET /team`. One workspace is auto-selected. With more than one, Setup shows a dropdown and the choice is saved.
- **UI:** a separate ClickUp button and pane beside Jira, not a merged list.

```mermaid
sequenceDiagram
    actor User
    participant Setup
    participant Pane as ClickUpTasks
    participant Main as clickup-service
    participant API as api.clickup.com
    participant Browser
    User->>Setup: Paste token, Save
    Setup->>Main: flow:clickup.saveToken
    Main->>API: GET /user, GET /team
    Main-->>Setup: user, workspaces, workspaceId (no token)
    User->>Pane: Open ClickUp
    Pane->>Main: flow:clickup.tasks
    Main->>API: GET /team/ID/task?assignees[]=me&include_closed=false
    Main-->>Pane: task rows, nextPage
    User->>Pane: Click a card
    Pane->>Main: flow:clickup.open { id }
    Main->>Browser: openExternal(https://app.clickup.com/t/ID)
```

## Main process

- New [src/main/clickup/clickup-service.ts](src/main/clickup/clickup-service.ts), modelled on [src/main/jira/jira-service.ts](src/main/jira/jira-service.ts): `createClickupService({ userDataDir, secrets, openExternal, fetch? })`, `ClickupError`, encrypted `clickup.bin` holding `{ token, userId, userName, workspaces, workspaceId }`, 20 s timeout, same `httpFailure` mapping (401/403 `auth`, 404 `not_found`, 429/5xx retryable `io_error`).
  - `status()`: `{ tokenSet, userName, workspaces: {id,name}[], workspaceId }`. Never the token.
  - `saveToken(token)`: calls `/user` and `/team`, stores the result, auto-selects when exactly one workspace. A bad token returns `auth` and writes nothing.
  - `selectWorkspace(id)`: must be one of the saved workspaces.
  - `clear()`: writes an empty record over the file.
  - `tasks({ page? })`: `GET https://api.clickup.com/api/v2/team/{workspaceId}/task?assignees[]={userId}&include_closed=false&subtasks=true&order_by=updated&reverse=true&page={n}`. Drops tasks whose status type is `done` or `closed`. Maps each to `{ id, name, status, statusCategory, list, space, updated }`, where `statusCategory` is "To Do" for status type `open` and "In Progress" otherwise. That lets the existing `ticketColumn()` decide columns (a status containing "review" goes to In Review). `nextPage` is returned when `last_page` is false.
  - `open(id)`: builds `https://app.clickup.com/t/<id>` from a validated id, then `openExternal`.
  - The token is only ever sent to `https://api.clickup.com`.
- Wire it in [src/main/index.ts](src/main/index.ts) (next to `createJiraService`) and [src/main/ipc.ts](src/main/ipc.ts): add `clickup` to `registerIpc` and `run`, add `case`s for each channel (the `assertNever` switch forces this), and map `ClickupError` to a `Result` next to `JiraError`.

## Shared contract

- New [src/shared/clickup.ts](src/shared/clickup.ts), pure and no I/O, like [src/shared/jira.ts](src/shared/jira.ts): `CLICKUP_TASK_ID` regex (alphanumeric, 3 to 40 chars, so custom ids work), `CLICKUP_TOKEN` shape check, `CLICKUP_PAGE_SIZE = 100`, `clickupTaskUrl(id)`, `clickupReady(status)` (token saved and a workspace chosen), `workspaceLabel`.
- [src/shared/ipc.ts](src/shared/ipc.ts): `ClickupStatusSchema`, `ClickupTaskSchema`, `ClickupTasksResultSchema`, and six commands: `flow:clickup.status`, `.saveToken`, `.clear`, `.selectWorkspace`, `.tasks`, `.open`. Preload needs no change, because it does not list channels.

## Renderer

- [src/renderer/state.ts](src/renderer/state.ts): add `clickupOpen` to `AppState`, `PaneKey`, `NO_PANE` and `paneOpen`. Add `open-clickup` / `close-clickup` actions, a `"clickup"` `Screen`, and a `screenOf` branch after `jira`. `open-home`, `open-repo`, `implement-ticket` and `watch-side` already spread `NO_PANE`, so they close it for free.
- New `src/renderer/clickup/ClickUpTasks.tsx`: a copy of [JiraTickets.tsx](src/renderer/jira/JiraTickets.tsx) calling `flow:clickup.tasks`. It uses `TicketBoard`, with the page number as the "next" token. Each card has an Open button (`flow:clickup.open`) and Implement, which dispatches `implement-ticket` with `implementPrompt(clickupTaskUrl(id))`. It shows the same not-set-up, loading, error/Retry and empty states.
- New `src/renderer/setup/ClickUpSetup.tsx` (token field with "Token saved / Replace / Remove", workspace `<select>` when there is more than one) and a `<ClickUpSetup />` after `<JiraSetup />` in [Setup.tsx](src/renderer/setup/Setup.tsx).
- [use-setup.ts](src/renderer/app/use-setup.ts): `clickup`, `clickupMessage`, `clickupUpdate`, plus the initial `flow:clickup.status` load. [AppScreen.tsx](src/renderer/app/AppScreen.tsx): `BACK_LABEL` ("Back to tasks"), `PANE_KEYS`, a `clickupSetup` props object, the `clickupPane`, the sidebar props, and the `sidePane` switch. [App.tsx](src/renderer/App.tsx) `modelsScreenFor` also needs to treat `"clickup"` as a covering pane.
- ClickUp button: [RepoSidebar.tsx](src/renderer/sidebar/RepoSidebar.tsx) under Jira, shown only while a token and workspace are saved (like the GitHub buttons). [RepoPanes.tsx](src/renderer/app/RepoPanes.tsx) and [Chat.tsx](src/renderer/chat/Chat.tsx) get the matching header button for the single-repo layout. Add `src/renderer/chat/ClickUpIcon.tsx`.

## Checks

- New `scripts/clickup-check.ts` and a `check:clickup` script in [package.json](package.json), modelled on [scripts/jira-check.ts](scripts/jira-check.ts). It uses a fake `fetch` and a fake `SecretBox`. It covers:
  - the task-id and URL checks;
  - save with one workspace (auto-select), with several (needs a pick), and with a bad token;
  - the task request URL, header, page and filtering, and the status-category mapping;
  - the token never appearing in a status result or on disk in plain text;
  - open and clear;
  - the reducer: open/close, `NO_PANE` exclusivity, and Setup winning.
- Run `npm run typecheck`, `check:clickup`, `check:jira`, `check:sidebar` and `check:github`. The live list needs a real token and is a manual check.

## Docs

Add D-24 in [docs/decisions.md](docs/decisions.md). Update `docs/architecture.md` (context diagram, modules, data ownership, security, renderer, folder layout), `docs/ipc-contract.md` (six commands), `README.md` and `docs/README.md`.

## Out of scope

Creating or editing tasks, comments, status changes, more than one saved workspace, OAuth, ClickUp tools for the agent, on-disk caching, and a combined Jira and ClickUp list.
