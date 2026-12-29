# Worktrees

This document explains how Mango creates, uses, and removes git worktrees. Read it before you change anything in `worktrees.ts`, `worktree-store.ts`, or the worktree parts of `manager/worktree-ops.ts`, `manager/group-ops.ts`, and `manager/cleanup-ops.ts`.

The decisions behind this design are D-23 (a single worktree), D-30 (a group of worktrees), and D-32 (in-place by default, a worktree when asked) in [decisions.md](decisions.md). The commands are in [ipc-contract.md](ipc-contract.md).

## What a worktree is here

A git worktree is a second checkout of a repo in another folder. Both checkouts share one `.git` history, and each has its own branch and files. Mango uses worktrees so that a chat can work on a branch without touching the user's own checkout.

New chat uses the current checkouts by default. A message that names two or more repos starts an **in-place** chat unless the user turns on **Run in new worktree**, or a named repo is busy or locked.

Mango has three kinds. Each is one left-menu row, one id, one chat file, one agent.

| | Single worktree | Group worktree | In-place group |
|---|---|---|---|
| Started from | **New worktree** in the chat header (cuts from `HEAD`), or New chat / Implement / `run_repo` with a branch (cuts from the fetched default branch) | New chat with **Run in new worktree**, or `run_group` with `branch` | A New chat message that names two or more repos, or `run_group` without `branch` |
| Repos | One | 2 to 8 (`GROUP_MIN_REPOS`, `GROUP_MAX_REPOS`) | 2 to 8 |
| Branch | An existing local branch, or a new one cut from `HEAD` or from `origin/<default>` | One new branch, cut from each repo's freshly fetched default branch | Each repo stays on its current branch |
| Needs network | Only when the cut is from the default branch and `origin` exists | Yes, one `git fetch` per repo, and an `origin` remote in each | No |
| Folder | `userData/worktrees/<id>/` is the checkout | `userData/worktrees/<id>/` is a plain folder, with one checkout per repo inside it: `<id>/<repoName>/` | `userData/worktrees/<id>/` is an empty container. Members point at the real checkouts |
| Agent `cwd` | The checkout | The group folder (not a git repo) | The empty container (not a git repo) |
| Row shape | `worktree: true`, `parent: "<repo>"` | `worktree: true`, `parent: null`, `members: [...]` | `worktree: true`, `parent: null`, `members: [...]`, `inPlace: true` |
| Record | `worktrees.json` row without `members`. A default-base cut may store `base`. A `run_repo` worktree may carry `fromAgent: true` | `worktrees.json` row with `members`. A group `run_group` made may also carry `fromAgent: true` | `worktrees.json` row with `members`, `inPlace: true`, and empty `branch` |

All three kinds use ids shaped like `wt_` plus 8 hex characters (`WORKTREE_ID` in `src/shared/ipc.ts`).

## Where things live

| Thing | Where | Owner |
|---|---|---|
| Git calls | `src/main/git/worktrees.ts` | Spawns `git` with an argument list. Never a shell |
| Records | `userData/worktrees.json` | `src/main/store/worktree-store.ts` |
| Checkouts | `userData/worktrees/<id>/` | Created by git, removed by git |
| Chat history | `userData/chats/<repoId>.json` | `settings-store`. `repoId` is a hash of the checkout's real path, so each worktree chat has its own file |
| Orchestration | `src/main/chat/manager/session-manager.ts`, with the work in `manager/worktree-ops.ts`, `manager/group-ops.ts`, `manager/cleanup-ops.ts`, `manager/resolve.ts`, and `manager/repo-list.ts` | `addWorktree`, `addWorktreeGroup`, `addInPlaceGroup`, `removeWorktree`, `removeGroup`, `removeInPlace`, `cleanupScan`, `cleanup`, `resolve`, `repos` |
| Prompt lines for a group | `src/main/chat/prompts/prompt.ts` (`groupLines`) | Tells the agent the layout |
| Extra folders for the agent | `src/main/chat/agent/cursor/cursor-options.ts` (`dirs`), `src/main/chat/agent/claude/claude-options.ts` (`additionalDirectories`) | Passes them to the chat's SDK |
| Window code | `WorktreeDialog.tsx`, `GroupWorktreeDialog.tsx`, `RunInWorktreeDialog.tsx`, `WorktreeCleanupDialog.tsx`, `NewChat.tsx`, `use-chat.ts`, `RepoSidebar.tsx` (**Clean up worktrees**) | The window never sees a path |

`userData` is Electron's per-app data folder (on macOS, under `~/Library/Application Support/`).

```mermaid
flowchart LR
    Window["Window (renderer)"] -->|"flow:worktree.*"| IPC["ipc.ts"]
    IPC --> Manager["manager/session-manager.ts"]
    Manager --> Git["worktrees.ts: git commands"]
    Manager --> Store["worktree-store.ts: worktrees.json"]
    Manager --> Session["RepoSession per worktree id"]
    Git --> Disk["userData/worktrees/&lt;id&gt;/"]
    Session --> Agent["the chat's adapter (agent/cursor or agent/claude): cwd and dirs"]
```

## Rules that never change

These come from D-23 and D-30. Break one only with a new decision.

- The window never sees a path. It sees the id, the label, `worktree`, `parent`, and `members` (repo names).
- Remove never uses `--force`. A checkout with uncommitted changes is kept.
- Remove never deletes a branch. The branch and its commits stay in the repo.
- Nothing is deleted recursively. A leftover file in a group folder keeps the folder.
- Git's own error text is never returned to the window, because a remote URL in it can hold a token. Messages are fixed sentences.
- Quitting the app does not delete worktrees.
- A worktree chat counts toward the 7-agent cap (`MAX_BUSY_REPOS`). A group counts once.
- `deleteCheckout` refuses a path outside `worktrees.dir()`.

## Creating a single worktree

The user presses **New worktree** in the header and picks a branch or types a new name.

```mermaid
sequenceDiagram
    actor User
    participant Dialog as WorktreeDialog
    participant Main as manager/worktree-ops
    participant Git as worktrees.ts
    participant Store as worktree-store
    User->>Dialog: Open
    Dialog->>Main: flow:worktree.branches
    Main->>Git: listLocalBranches (parent repo)
    Git-->>Dialog: head, branches, checkedOut flags
    User->>Dialog: Pick a branch, or type a new one
    Dialog->>Main: flow:worktree.add { repo, branch, create }
    Main->>Git: createCheckout
    Git-->>Main: checkout exists in userData/worktrees/id
    Main->>Store: add record (real path)
    Main-->>Dialog: { name: id, label }
```

`addWorktree` in `manager/worktree-ops.ts` does this:

1. Refuses when the app is closing.
2. `parentOf(name)` finds the main checkout. `name` can be a workspace repo or another worktree id. Both use the parent repo. A group id is refused with `invalid_input`.
3. Picks a fresh id and the destination `userData/worktrees/<id>`.
4. `createCheckout` checks that the folder is a git repo, that the branch name is valid (`git check-ref-format --branch`), and that the branch is not already checked out in any worktree. Then:
   - `create: true`: the branch must not exist. Runs `git worktree add -b <branch> <dest> HEAD`. The new branch starts at the main checkout's `HEAD`. Uncommitted files are **not** copied.
   - `create: false`: the branch must exist. Runs `git worktree add <dest> <branch>`.
5. Takes the real path of the checkout (`realpathSync`), because the chat file is keyed by it.
6. Saves the record. If saving fails, the checkout is removed again.
7. Returns the id and the label. The label is the branch name, or `repo · branch` when the workspace has several repos.

A new worktree has no `node_modules`. The agent can install there.

A single worktree started from New chat, Implement, or `run_repo` with a branch passes `base: "default"`. `createFromDefaultOrHead` fetches `origin/<default>` and cuts the new branch there. With no `origin`, it falls back to `HEAD`, the same start as the header button. `reuse: true` reopens an existing idle worktree of that repo and branch. The header **New worktree** button still cuts from `HEAD`.

## Creating a group worktree

The user types `@api @web fix the login` on New chat and presses Send. `parseMention` (`src/shared/mention.ts`) returns every known repo in order, and the text with every `@name` removed.

- One repo: the message goes to that repo's chat, as before. No dialog, unless that repo is busy, in which case the window offers a worktree.
- Two or more, toggle off, every named repo free: `sendHome` starts an in-place chat on the current checkouts. No fetch.
- Two or more with **Run in new worktree**, or a named repo busy or locked: `sendHome` checks the limits (at most 8 repos, and the 7-agent cap), then opens `GroupWorktreeDialog`, which asks for one branch name.

```mermaid
flowchart TD
    Create["Dialog: Create"] --> Add["flow:worktree.addGroup { repos, branch }"]
    Add --> Check["Validate names: 2 to 8, unique, in the workspace, not '.'"]
    Check --> Pre["Preflight every repo, in parallel"]
    Pre -->|"any fails"| Fail1["Throw with the repo name. Nothing was created"]
    Pre -->|"all pass"| Dir["Make the group folder userData/worktrees/id"]
    Dir --> Fetch["Per repo, in parallel: fetch origin, then worktree add"]
    Fetch -->|"any fails"| Undo["undoGroup: remove each copy that was made, then its branch, then the empty folder"]
    Undo --> Fail2["Throw with the repo name"]
    Fetch -->|"all succeed"| Save["Save one record with members"]
    Save -->|"save fails"| Undo
    Save -->|"ok"| Row["One left-menu row. Open the chat and send the text"]
```

### Preflight (`preflightFromDefault`)

Runs for every repo before anything is created. All of it reads local state only.

1. The folder is a git repo (`not_ready` otherwise).
2. The branch name is valid. The check is `git check-ref-format refs/heads/<name>`, not `--branch`, because `--branch` accepts `@{-1}`, which names another branch (`invalid_input`).
3. An `origin` remote exists (`not_ready`).
4. The default branch is known (`defaultBranch`): the branch `origin/HEAD` points at, else `main`, else `master` (`not_found`).
5. The branch name is free in this repo (`conflict`).

An error from any repo is wrapped with the repo's name in front (`web: That branch already exists.`), so the dialog says which repo failed.

### Create (`createFromDefault`)

For each repo:

1. `git fetch origin +refs/heads/<base>:refs/remotes/origin/<base>`. This has a 120 second timeout. A failure is `io_error`: "Could not fetch origin." There is no fallback to a stale local ref. The group fails closed.
2. Reads whether the branch name exists right now.
3. `git worktree add --no-track -b <branch> <groupDir>/<repoName> refs/remotes/origin/<base>`.
4. If step 3 fails and the branch did **not** exist in step 2, the branch is deleted. A branch someone else created in the meantime is never deleted.

This is the same result as "checkout the default branch, pull, then branch", but it works while the user's checkout is dirty or on another branch, and it never touches that checkout. `--no-track` keeps the new branch from tracking the default branch.

### Rollback (`undoGroup`)

If any copy fails, or the real path or the record cannot be saved, every copy this call made is removed, then its branch, then the group folder if it is empty. The list of copies is built only from successes of this call, so a branch that existed before is never deleted. This is best effort. A failed cleanup step is ignored and the next one runs.

### The record

One record, one id for the whole group:

```json
{
  "id": "wt_1a2b3c4d",
  "parentName": "api",
  "parentPath": "/Users/me/work/api",
  "branch": "feature/login",
  "path": "<userData>/worktrees/wt_1a2b3c4d",
  "members": [
    { "parentName": "api", "parentPath": "/Users/me/work/api", "base": "main", "path": "<userData>/worktrees/wt_1a2b3c4d/api" },
    { "parentName": "web", "parentPath": "/Users/me/work/web", "base": "develop", "path": "<userData>/worktrees/wt_1a2b3c4d/web" }
  ]
}
```

- `path` is the group folder. `parentName` and `parentPath` are the first member's. The record schema needs them, but nothing else relies on the first member.
- `base` is the default branch the copy was cut from. The prompt shows it.
- `members` allows 1 to 8 entries in the schema. One entry is possible only after a partial remove. A new group always has two or more.
- The label is `api + web · feature/login`, cut at 300 characters.

## What the agent sees

- **Single worktree:** the agent's `cwd` is the checkout. Nothing else changes.
- **Group:** the agent's `cwd` is the group folder, which is not a git repo. Each copy is passed as an extra workspace folder. With Cursor (`local.dirs`), each repo's own `.cursor` rules and skills load. `groupLines` adds a prompt block that names each repo folder, the branch, and the base, and says to run git commands inside a repo folder.
- **In-place group:** the agent's `cwd` is the empty container. `dirs` are the real checkouts. `groupLines` says the chat works in the current checkouts.
- The open agent is reused only while `cwd` and `dirs` both match (`sameDirs`). The architect and reviewer side agents get the same folders.
- In Plan mode a Claude chat's shell runs no `cd`. Its gate takes `git -C <folder>` for the run's own `cwd` and `dirs`, not for a folder inside one, so a group chat can still read the git of each repo ([ai-service.md](ai-service.md#the-claude-adapter)).
- A worktree or group chat is pinned to a provider like any other chat. Its extra folders go to the adapter as `dirs`. The Cursor adapter passes them as additional workspace folders and the Claude adapter as `additionalDirectories`.

With Claude, an added folder's `.claude/skills` are listed, but its `CLAUDE.md`, `AGENTS.md`, and `.claude/rules` do not load, and `.cursor` never does. By Claude Code's documentation (not yet tried in Mango), a worktree copy's `CLAUDE.md` still loads once Claude reads a file in that copy, because the copy is under `cwd`. So a Claude group chat's prompt names each repo's `CLAUDE.md` (or `AGENTS.md` when there is none), its rules from `.claude` and `.cursor` (the `.claude` one wins a shared name), and its `.cursor` skills that have no `.claude` twin, and says to read them before working in that repo (`memberLines`). The service reads no symlink, so a `CLAUDE.md` that links to `AGENTS.md` is named as `AGENTS.md`. Mango does not set `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD`: it loads no `AGENTS.md`.

The `local.dirs` behavior with a working folder that is not a git repo is **not yet proven by a manual run**. That check is still open, now for both in-place and worktree group chats. If rules do not load, the fallback is to list each repo's rules and skills in `groupLines`.

## In-place group

`addInPlaceGroup` needs no origin and no fetch. It makes an empty container under `userData/worktrees/<id>/`, stores a group record whose member paths are the real checkouts, and sets `inPlace: true`. The agent `cwd` is the container. `dirs` are the real repo paths. `groupLines` tells the agent it is working in the current checkouts.

`removeInPlace` closes the chat, deletes the empty container, and drops the record. It never calls `hasChanges` or `deleteCheckout`, and it never runs `git worktree remove`. The real files and branches stay. The confirm text is `Close this chat? Your repos are not changed.`

A missing real member folder hides the in-place row, because that repo leaves the workspace scan.

## The repo lock

A send is refused when another repo chat or in-place chat is busy on the same real checkout. The error names the repo and the chat that holds it. Worktree chats claim nothing, so a worktree of `api` can run while the `api` repo chat is busy. A reservation covers the gap between the check and the send. `lockedRepoNames` lists the repos an in-place chat currently holds.

## Cleanup

**Clean up worktrees** scans for idle worktrees that are clean and have no commits ahead of their recorded `base`. The scan skips dirty copies, copies with new commits, busy chats, in-place records, and old HEAD cuts that stored no `base`. Cleanup removes a listed id through `removeWorktree`. A worktree that became busy or dirty is kept, with the reason. Nothing is deleted on a timer or when a run ends. Branches stay.

## How a worktree row is built and kept honest

`resolve(id)` in `manager/resolve.ts` and `repos()` in `manager/repo-list.ts` turn records into rows. They also repair the list:

| Situation | What happens |
|---|---|
| The parent repo is not in the current workspace folder (matched by **name and path**) | The row is hidden and `resolve` returns `not_found`. Nothing is deleted from disk |
| A single worktree's folder is gone | The record is dropped. `not_found` |
| A group's folder or any member folder is gone | The whole record is dropped. The other copies stay on disk |
| An in-place member's real folder is gone | The row is hidden. The other real checkouts stay |
| Changing the workspace folder | Sessions are disposed. Records and checkouts stay. They show again when their parent repos are back in the workspace |

A group is hidden when **any** member's parent is missing.

Other places that treat worktrees specially:

- `workspaceRepos` (renderer) removes worktree rows from the `@` mention list. A worktree id is never a mention name.
- `sidebarRows` keeps a worktree row pinned. `SidebarRow.group` tells the sidebar to use the group confirm text.
- A group chat hides **New worktree**. `flow:worktree.branches` and `flow:worktree.add` refuse a group id with `invalid_input`.
- `run_repo` resolves names through the workspace list only, so a worktree id fails with `not_found`.
- A custom agent can start a group with `run_group` and remove it with `remove_group`. Without `branch`, `run_group` starts an in-place chat. Only a group whose record has `fromAgent: true` can be removed this way. That mark survives a restart. The remove is the same as the Remove button.
- `run_repo` with `branch` makes or reuses a single worktree. `remove_worktree` removes a single worktree `run_repo` made.
- A workspace-level rules or skills write marks every repo and worktree dirty (`markWorkspaceDirty`), so the next message starts a new agent.
- Reset chat clears messages and leaves the checkout.

## Removing a worktree

The user presses Remove on the row and confirms. The command is `flow:worktree.remove { repo }`. `repo` must be a worktree id.

`removeWorktree` first refuses a second remove of the same id while one is running (`conflict`: "That worktree is already being removed."). It tracks this in the `removing` set.

### Single worktree

1. The parent repo must still be in the workspace.
2. Refuses while the chat is busy (`conflict`).
3. Disposes the live session.
4. `deleteCheckout` refuses a path outside `worktrees.dir()`, then runs `git worktree remove <dest>` without `--force`. Git refuses when the checkout has modified or untracked files. That is mapped to `conflict`: "This worktree has uncommitted changes."
5. Drops the record and writes an empty chat file.

Note: step 3 happens before git can refuse in step 4. A refused remove of a dirty single worktree still stops the idle agent. The next message starts a new one. The group path does not do this.

### Group

```mermaid
sequenceDiagram
    actor User
    participant Menu as Left menu
    participant Main as manager/worktree-ops
    participant Git as git
    User->>Menu: Remove group, confirm
    Menu->>Main: flow:worktree.remove
    Main->>Main: Refuse if busy
    loop every member folder that exists
        Main->>Git: status --porcelain
    end
    Main-->>Menu: conflict, naming the dirty repos (nothing changed)
    Main->>Main: Check busy again, then dispose the session
    loop every member
        Main->>Git: worktree remove (no force)
    end
    Main->>Main: rmdir the group folder (never recursive)
    Main->>Main: Drop the record, clear the chat file
    Main-->>Menu: ok
```

1. Refuses while the chat is busy.
2. **Checks every copy first** with `git status --porcelain` (`hasChanges`). If any has changes, nothing is removed, and the error names those repos: `web has uncommitted changes. Commit or discard them, then remove the group.`
3. Checks busy **again** right before disposing. The dirty scan awaits git for each copy, and a message could have been sent in that time.
4. Disposes the session, then removes each copy with `git worktree remove`.
5. If git fails part way, the record is rewritten with only the copies that are left (`worktrees.replace`), and the error names the repo. The next Remove finishes the job.
6. `rmdir` the group folder. If a file is left in it, the folder stays.
7. Drops the record and clears the chat file.

Why check every copy first: removing one by one would leave a half-removed group when the second copy is dirty.

## Error codes

| Code | Meaning in this area |
|---|---|
| `invalid_input` | Bad branch name, fewer than two or duplicate repos, more than 8 repos, or a group id used where a single repo is needed |
| `not_found` | Unknown repo or id, missing branch (`create: false`), no default branch on origin, or a missing folder |
| `not_ready` | Not a git repo, git not installed, no `origin`, or the app is closing |
| `conflict` | Branch already exists or is checked out, chat is busy, a remove is already running, or uncommitted changes |
| `io_error` | Fetch failed, `worktree add` or `worktree remove` failed, or the record could not be saved |

## Git rules in `worktrees.ts`

- `spawnGit` runs `git` with an argument list and no shell.
- `GIT_TERMINAL_PROMPT=0`: a command that needs a password fails instead of hanging.
- `LC_ALL=C`: git's messages are English, because the code matches some of them (`already exists`, `already checked out`, `modified or untracked`).
- Timeouts: 30 seconds per call, 120 seconds for a fetch. Output is capped at 16,000 characters.
- Every helper takes an optional `run: GitRunner`, so a test can pass a fake instead of real git.

## Adding to this area

- Add a git operation as a small function in `worktrees.ts` that takes a `GitRunner`. Return a `WorktreeError` with a fixed message. Never pass git's stderr to the caller.
- Anything that reads a worktree row must handle a group: `parent` is `null` and `members` is set. `parentOf` is the one place that refuses a group on purpose.
- If you add a field to a record, make it optional in `RecordSchema`, so old `worktrees.json` files stay valid. A file that fails the schema is renamed to `worktrees.json.<time>.corrupt` and the list starts empty. Checkouts on disk are not touched.
- Keep removal conservative: no `--force`, no recursive delete, no branch delete outside a rollback of a branch the same call created.
- Update [ipc-contract.md](ipc-contract.md) when a command changes, and add a D-number to [decisions.md](decisions.md) when a rule above changes.

## Tests

`npm run check:worktree` runs `scripts/worktree-check.ts` against real git in temp folders, with a bare `origin` for the group tests. It covers:

- Porcelain parsing, add, a refused checked-out branch, a kept dirty checkout, and a clean remove.
- Record round trip, `members`, `replace`, and a corrupt file.
- A branch cut from the fetched default branch while the local one is stale, and no upstream on it.
- Preflight failures: invalid name, `@{-1}`, no origin, a failed fetch.
- Group create, rollback when one repo's fetch fails, a dirty copy refusing the whole remove, a clean remove that leaves the branches.
- A group of one repo, a duplicate, or an unknown repo.
- The group's `cwd` and `dirs` reaching the agent, `groupLines`, a missing member folder dropping the record, and a partial remove keeping one member.
- `runGroupChat`, `removeGroupChat`, and `clearRepoChat`: the run, the result, `chat.opened` and `chat.removed`, a failed fetch that leaves nothing, a reused branch, a dirty copy, a group the user made, a restart that still allows remove and clear, and the 8-repo limit.
- A default-base cut with a stale local default, `reuse`, and the no-origin fallback.
- `deleteCheckout` refusing a path outside the worktrees folder.
- In-place create with no origin, in-place `cwd`/`dirs`/`groupLines`, in-place Remove leaving the real files and branches, and a missing member hiding the row.
- The lock cases, `commitsAhead`, and cleanup scan and cleanup.

`npm run check:mentions` covers several mentions in one message. `npm run check:sidebar` covers the group row, the in-place row, `lockedRepoNames`, and the dialog state. The window flow (dialog, row, Remove) and the `local.dirs` check for both group modes are manual.

## Cleaning up by hand

If something is left behind (a crash, or a record dropped while a copy stayed on disk):

1. Look in `userData/worktrees/` for `wt_*` folders that no record in `worktrees.json` names.
2. In each parent repo, run `git worktree list` to see what git thinks exists.
3. Remove a copy with `git worktree remove <path>`. Run `git worktree prune` when a folder is already gone.
4. The branches are not deleted by Mango. Delete one you no longer want with `git branch -D <branch>` in that repo.
