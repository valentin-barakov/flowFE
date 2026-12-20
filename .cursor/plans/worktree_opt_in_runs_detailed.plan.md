---
name: Worktree opt-in runs (detailed)
overview: "Detailed implementation plan for running repo agents and multi-repo chats in the current checkouts by default, with a cross-session lock so two chats never edit the same repo at once. A worktree is opt-in: a New chat toggle, a fallback when a repo is busy, an Implement setting, optional branch arguments on run_repo and run_group, and a cleanup sweep that deletes a worktree only when it is clean, unchanged, and idle. High-level plan: ~/.cursor/plans/worktree_opt-in_runs_c6d383ca.plan.md"
todos:
  - id: core
    content: "Step 1: single worktree cut from the fetched default branch (base, reuse, record base/fromAgent, deleteCheckout guard, IPC input)"
    status: completed
  - id: inplace
    content: "Step 2: in-place multi-repo chat (inPlace record, empty container, dirs = real checkouts, groupLines variant, safe remove)"
    status: completed
  - id: lock
    content: "Step 3: cross-session repo lock in main and the same rule in the window"
    status: completed
  - id: routing
    content: "Step 4: New chat routing, Run in new worktree toggle, busy-repo offer, dialogs"
    status: completed
  - id: implement
    content: "Step 5: Implement config runIn, ticketBranch, settings radio, homeWorktreeBranch"
    status: completed
  - id: tools
    content: "Step 6: run_group optional branch, run_repo optional branch, remove_worktree, prompts, tool-row details"
    status: completed
  - id: cleanup
    content: "Step 7: commitsAhead, cleanupScan/cleanup, sidebar cleanup dialog"
    status: completed
  - id: fixes
    content: "Step 8: chatRoot for worktree ids, waiting-for-answer on a tool-started chat, dialog text"
    status: completed
  - id: tests-docs
    content: "Step 9: remaining tests and D-32 plus doc updates"
    status: completed
isProject: false
---

# Worktree opt-in runs (detailed)

## How it works

Today a New chat message that names one repo always edits that repo's current folder. A message that names two or more repos always makes a throwaway git worktree of each repo on a new branch. Custom agents do the same: `run_repo` continues the repo chat, and `run_group` always makes a worktree group.

After this change the current checkout stays the default. One chat can span several repos in place, with no network, no branch dialog, and no setup cost. A worktree is created only when the user asks for it, when a repo is already busy, or when an agent passes a `branch`.

Because several chats can now point at the same checkout, a lock is part of the feature. A send is refused when another chat is already editing one of the same real repo folders. Removal rules do not change: no `--force`, no branch delete, refuse when dirty or busy. Nothing is deleted on a timer or when a run ends. A worktree is never deleted unless it is clean, unchanged, and idle.

### New chat, one repo

1. The user types `@api fix login` and presses Send.
2. If **Run in new worktree** is off and `api` is free, the message goes to the `api` chat, as today.
3. If the toggle is on, or `api` is busy or locked, a dialog offers a new worktree. The branch field is prefilled from the message.
4. **Create** fetches `origin`, cuts a new branch from the default branch, opens that worktree chat, and sends the text. **Cancel** keeps the draft and shows the busy notice.

### New chat, several repos

1. The user types `@api @web fix login` and presses Send.
2. If the toggle is off and none of those repos is busy or locked, Mango opens an in-place chat. The agent's working folder is an empty container. The real `api` and `web` checkouts are extra workspace folders. No fetch, no branch, no copy.
3. If the toggle is on, or a named repo is busy or locked, the existing group dialog opens, with a line that names the busy repo. **Create** still makes one worktree per repo on a new branch cut from each repo's fetched default branch.
4. **Cancel** keeps the draft.

```mermaid
flowchart TD
    msg["New chat: @api @web fix login"] --> toggle{"Run in new worktree toggle on?"}
    toggle -->|yes| dialog[Branch dialog: worktree group]
    toggle -->|no| lockCheck{"Any member busy or locked?"}
    lockCheck -->|no| inPlace["In-place multi-repo chat: lock the member repos"]
    lockCheck -->|yes| offer["Offer: api is busy. Run in a new worktree group?"]
    offer -->|Create| dialog
    offer -->|Cancel| keep[Keep the draft, show notice]
    dialog --> group[Existing group flow: fetch, copies, own branch]
    agentTool["run_group or run_repo with branch"] --> group
    group --> sweep[Cleanup sweep removes only clean, unchanged, idle worktrees]
```

### The lock

A workspace repo chat claims its own folder. An in-place multi-repo chat claims every member folder. A worktree chat, a worktree group chat, a custom agent chat, and a builder chat claim nothing: a worktree owns a separate folder, and a custom agent edits only through `run_repo` and `run_group`.

A send is refused when another session is busy, or has a short reservation, and the two claim sets overlap. Main decides. The window applies the same rule so New chat can offer a worktree before the send.

### Implement

Implement settings gain **Run in**: Current checkout, or New worktree. For a repo target with New worktree, Implement still puts the prompt in the New chat box. The next Send skips the branch field and reuses the ticket's worktree when one already exists for that repo and branch.

### Custom agents

`run_group` without `branch` starts an in-place chat. With `branch` it still makes a worktree group. `run_repo` without `branch` continues the repo chat, now subject to the lock. With `branch` it creates or reuses a single worktree. `remove_group` still removes a group the agent made, including an in-place one. `remove_worktree` removes a single worktree the agent made.

### Cleanup

**Clean up worktrees** in the left menu lists idle worktrees whose copies have no uncommitted changes and no commits ahead of the recorded base. Empty chats are checked by default. Worktrees with chat history are listed unchecked, because Remove erases the chat. In-place chats are never in this list.

### Remove an in-place chat

Remove on an in-place row closes the chat, deletes the empty container folder, and drops the record. It never runs `git worktree remove` and never touches the real checkouts. The confirm text says the repos are not changed.

## Overview

This plan implements the high-level plan `worktree_opt-in_runs_c6d383ca`. It changes how New chat, Implement, and custom-agent tools choose between the current checkout and a worktree, and it adds a lock, an in-place multi-repo chat, and a conservative cleanup sweep.

**In scope**

- Single worktree cut from the fetched default branch when the caller asks for `base: "default"`.
- In-place multi-repo chats that reuse the group record, the group row, and `local.dirs`.
- A cross-session lock on real checkout paths.
- New chat toggle, busy-repo offer, and dialog text about where a branch starts.
- Implement `runIn` and a ticket branch name.
- Optional `branch` on `run_group` and `run_repo`, plus `remove_worktree`.
- Cleanup scan and cleanup that skip in-place records.
- Related fixes: file links in a worktree chat, a waiting-for-answer signal on a tool-started chat, dialog copy.
- Tests in the existing check scripts, D-32, and doc updates.

**Out of scope**

- Changing the **New worktree** button in the chat header. It still cuts from the main checkout's `HEAD`.
- Locking a custom agent that edits the workspace folder directly, or an editor open on the same repo.
- Enforcing the in-place prompt guard. It stays advisory.
- Deleting branches, using `--force`, or deleting worktrees on quit, on a timer, or when a run ends.
- A silent fallback from in-place to worktree, or from worktree to in-place.
- Proving `local.dirs` with a non-git working folder in an automated check. That stays a manual run, as `docs/worktrees.md` already says.

**Implements / relates to:** D-5, D-23, D-29, D-30, D-31. New decision D-32.

**Assumptions**

- A single worktree with `base: "default"` and no `origin` falls back to `HEAD`.
- `ticketBranch` lives in `implement.ts` and repeats the `BranchNameSchema` rules, because that file cannot import `ipc.ts`.
- A tool-started chat that asks a question keeps waiting. The parent tool row shows `waiting for your answer in <label>`.
- File links in a worktree chat need both `chatRoot` and extra checkout owners, because worktree files sit outside the workspace repos. The preview then reads through the worktree id.
- Cleanup ignores a worktree whose record has no `base`, including old header-button worktrees cut from `HEAD`.

## Pros / Cons

**Pros**

- The common path edits the current checkout, with no fetch and no extra folder.
- Isolation stays available as a per-run choice.
- The lock stops two chats from editing the same real repo at once.
- In-place chats reuse the group id, chat file, sidebar row, and `dirs` path, so `resolve`, `sessionFor`, and `hasChatHistory` stay as they are.
- Remove of an in-place chat cannot reach git, and `deleteCheckout` also refuses a path outside the worktrees folder.

**Cons**

- In-place work edits the user's real branches and can mix with uncommitted changes. The prompt guard is advisory.
- The lock covers repo chats and in-place chats only.
- Creating from the default branch needs the network. The error names the failed fetch.
- A worktree has no `node_modules` and no gitignored files.
- Cleanup and Remove erase the worktree chat.

**Rejected**

- A worktree for every multi-repo chat (today's D-30 default). The high-level plan reverses that default.
- A new chat-id kind for in-place chats. Reusing a group record keeps one chat file per unique container path.
- Returning early from `run_group` when the group agent asks a question. The caller still waits; the tool row says it is waiting.

## Pseudocode

```text
New chat Send:
  parse @mentions
  check 8-repo limit and 7-agent cap
  if one repo:
    if toggle off and repo free: send into that repo chat
    else: open RunInWorktreeDialog
      Create: flow:worktree.add { base: default, create: true, reuse if Implement }
              open chat, send text
      Cancel: keep draft, show busy notice
  if two or more repos:
    if toggle off and none busy or locked:
      flow:worktree.addInPlace { repos }
      open in-place chat, send text
    else:
      open GroupWorktreeDialog (header names the busy repo)
        Create: existing flow:worktree.addGroup

addWorktree(name, branch, create, { base, reuse, fromAgent }):
  parent = parent repo
  if reuse and a single-worktree record exists for this parent path and branch:
    return that id
  dest = userData/worktrees/<id>
  if base is default and create:
    if origin exists: preflightFromDefault, createFromDefault, save base
    else: createCheckout from HEAD
  else:
    createCheckout as today
  save record (fromAgent when the agent asked)

addInPlaceGroup(names):
  validate 2 to 8 distinct workspace names, not "."
  refuse if lock or cap would fail
  make empty container userData/worktrees/<id>
  save record { inPlace: true, branch: "", members[].path = real checkout }
  label = "api + web"

send(name, text):
  session = sessionFor(name)
  claims = claimsOf(name)
  if lockedBy(name, claims): refuse with the holder label
  reserved.set(name, claims)   # no await between check and set
  try:
    cap check, then session.send
  finally:
    reserved.delete(name)

claimsOf(name):
  in-place group -> member real paths
  workspace repo -> [repo.path]
  else -> []

removeWorktree(id):
  if record.inPlace: removeInPlace
    refuse if busy
    dispose session
    rmdir container
    drop record, clear chat
    never hasChanges, deleteCheckout, or deleteBranch
  else: existing single or group remove

run_group(repos, prompt, branch?):
  if no branch: addInPlaceGroup, send, wait
    if a member is locked: fail before creating anything
  if branch: existing addWorktreeGroup path

run_repo(repo, prompt, branch?):
  if no branch: existing repo chat, now locked
  if branch: addWorktree base default, fromAgent, reuse; send; wait

cleanupScan:
  for each worktree record that is not inPlace:
    idle, hasChanges false on every copy, commitsAhead 0 on every copy
    mark hasHistory
cleanup(ids):
  remove each through removeWorktree
  report removed and kept with fixed sentences
```

## Current State Analysis

**Exists**

- ✅ `createCheckout` cuts a new branch from the main checkout's `HEAD` (`src/main/git/worktrees.ts`).
- ✅ `preflightFromDefault` and `createFromDefault` fetch `origin` and cut from the default branch. Groups already use them.
- ✅ `deleteCheckout` runs `git worktree remove` with no `--force` and maps a dirty tree to `conflict`.
- ✅ `hasChanges` reads `git status --porcelain`.
- ✅ `RecordSchema` stores `id`, parent, `branch`, `path`, optional `members`, optional `fromAgent` (`src/main/store/worktree-store.ts`). Member `base` is required.
- ✅ `addWorktree`, `addWorktreeGroup`, `removeWorktree`, `removeGroup`, `runGroupChat`, `removeGroupChat` live in `src/main/chat/session-manager.ts`.
- ✅ `groupLines` describes worktree copies cut from `origin/<base>` (`src/main/chat/prompt.ts`).
- ✅ `layoutOf` sets `dir` to each member checkout. `sessionFor` passes `dirs: members.map(m => m.dir)`.
- ✅ `flow:worktree.add` takes `{ repo, branch, create }`. `flow:worktree.addGroup` takes `{ repos, branch }` (`src/shared/ipc.ts`).
- ✅ New chat with two or more repos always opens `GroupWorktreeDialog` (`src/renderer/app/use-chat.ts` `sendHome`).
- ✅ `busyRepoNames` and `busyRepoMessage` refuse a second send in the same chat. There is no lock across chats that share a real folder.
- ✅ `ImplementConfigSchema` is `{ target, skill, template }` (`src/shared/implement.ts`).
- ✅ `run_group` requires `repos`, `branch`, and `prompt`. `run_repo` requires `repo` and `prompt`. There is no `remove_worktree` (`src/main/chat/custom-tools.ts`).
- ✅ `chatRoot` resolves agent and builder ids through `manager.repoPath`. Any other name is looked up in `workspace.repos` (`src/main/ipc.ts`). Worktree ids are not in that list.
- ✅ `whenSettled` waits with no timeout, including while the callee is `awaitingAnswer` (`src/main/chat/chat-session.ts`).
- ✅ Checks: `npm run typecheck`, `check:worktree`, `check:agents`, `check:implement`, `check:tools`, `check:sidebar`, `check:cursor`, `check:markdown`.

**Missing**

- ✅ `base` and `reuse` on single worktree create, and `base` / `fromAgent` on a single-worktree record. COMPLETED in Step 1
- ✅ `deleteCheckout` refusing a path outside `worktrees.dir()`. COMPLETED in Step 1
- ✅ `inPlace` records, `addInPlaceGroup`, in-place `groupLines`, and `removeInPlace`. COMPLETED in Step 2
- ✅ `flow:worktree.addInPlace`, `RepoListItem.inPlace`. COMPLETED in Step 2
- ✅ Cross-session lock, reservation, `lockedRepoNames`. COMPLETED in Step 3
- ✅ New chat toggle, `RunInWorktreeDialog`, busy offer on the group dialog. COMPLETED in Step 4
- ✅ Implement `runIn`, `ticketBranch`, `homeWorktreeBranch`. COMPLETED in Step 5
- ✅ Optional `branch` on the tools, `remove_worktree`. COMPLETED in Step 6
- ✅ `commitsAhead`, cleanup scan and cleanup, cleanup dialog. COMPLETED in Step 7
- ✅ `chatRoot` for worktree ids, and file lookup that accepts a worktree checkout as the owner. COMPLETED in Step 8
- ✅ Waiting-for-answer text on a tool-started chat. COMPLETED in Step 8
- ✅ D-32 and the doc updates in Step 9. COMPLETED in Step 9

## Implementation Steps

### ✅ Step 1: Single worktree cut from the default branch

Landed: `base`/`reuse` on `flow:worktree.add`, `createFromDefaultOrHead` with HEAD fallback, optional record `base`/`fromAgent`, and `deleteCheckout` refusing paths outside `worktrees.dir()`.

**Files:** `src/main/git/worktrees.ts`, `src/main/store/worktree-store.ts`, `src/shared/ipc.ts`, `src/main/chat/session-manager.ts`, `src/main/ipc.ts`

**Changes:**
- Add `base: "head" | "default"` to single worktree create. Default stays `"head"` so the header button is unchanged.
- `base: "default"` reuses `preflightFromDefault` and `createFromDefault`. Fetch errors fail closed. No `origin` falls back to `HEAD`.
- `reuse: true` returns an existing single-worktree record for the same parent path and branch.
- Record gains optional `base`. Single worktrees may carry `fromAgent`.
- `deleteCheckout` refuses a destination that is not inside the worktrees folder.

**Code Location:** `createCheckout` / `deleteCheckout` in `worktrees.ts`; `RecordSchema`; `COMMANDS["flow:worktree.add"]`; `addWorktree` around line 803; ipc handler around line 108.

**Example Implementation:**

`src/main/git/worktrees.ts` (add `path` import and change `deleteCheckout`; add `createFromDefaultOrHead` after `createFromDefault`)

```typescript
import { spawn } from "node:child_process";
import path from "node:path";
```

```typescript
export async function deleteCheckout(
  repoPath: string,
  dest: string,
  run: GitRunner = spawnGit,
  allowedRoot?: string,
): Promise<void> {
  if (allowedRoot !== undefined && !insideDir(allowedRoot, dest)) {
    throw new WorktreeError("invalid_input", "That path is not a Mango worktree.");
  }
  const removed = await run(["worktree", "remove", dest], repoPath);
  if (removed.code === 0) return;
  const text = `${removed.stderr}\n${removed.stdout}`;
  if (text.includes("modified or untracked") || text.includes("use --force")) {
    throw new WorktreeError("conflict", "This worktree has uncommitted changes. Commit or discard them, then remove it.");
  }
  throw new WorktreeError("io_error", "The worktree could not be removed.");
}

function insideDir(root: string, dest: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(dest));
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
```

```typescript
/** True when the repo has an origin remote. */
export async function hasOrigin(repoPath: string, run: GitRunner = spawnGit): Promise<boolean> {
  const origin = await run(["remote", "get-url", "origin"], repoPath);
  return origin.code === 0;
}

/**
 * Cut a new branch from the fetched default branch.
 * No origin: fall back to HEAD, the same start as the header button.
 * Returns the base branch name when the cut came from origin, otherwise null.
 */
export async function createFromDefaultOrHead(input: {
  repoPath: string;
  branch: string;
  dest: string;
  run?: GitRunner;
}): Promise<string | null> {
  const run = input.run ?? spawnGit;
  if (!(await hasOrigin(input.repoPath, run))) {
    await createCheckout({ repoPath: input.repoPath, branch: input.branch, create: true, dest: input.dest, run });
    return null;
  }
  const { base } = await preflightFromDefault({ repoPath: input.repoPath, branch: input.branch, run });
  await createFromDefault({ repoPath: input.repoPath, branch: input.branch, base, dest: input.dest, run });
  return base;
}
```

`src/main/store/worktree-store.ts` (`RecordSchema`)

```typescript
const RecordSchema = z.object({
  id: z.string().regex(/^wt_[0-9a-f]{8}$/),
  parentName: z.string().min(1),
  parentPath: z.string().min(1),
  branch: z.string().min(1),
  path: z.string().min(1),
  /** Present for a group chat. `path` is then the group folder. */
  members: z.array(MemberSchema).min(1).max(8).optional(),
  /** True when `run_group` or `run_repo` made this record. Remove tools remove only these. */
  fromAgent: z.literal(true).optional(),
  /** Default branch a single worktree was cut from, without `origin/`. Absent on HEAD cuts and on old records. */
  base: z.string().min(1).optional(),
});
```

`src/shared/ipc.ts` (`flow:worktree.add` input)

```typescript
  "flow:worktree.add": {
    input: z
      .object({
        repo: RepoNameSchema,
        branch: BranchNameSchema,
        create: z.boolean(),
        /** Omitted or "head": cut from the main checkout's HEAD. "default": fetch origin and cut from the default branch. */
        base: z.enum(["head", "default"]).optional(),
        /** When true, return an existing single worktree for this repo and branch instead of failing with conflict. */
        reuse: z.boolean().optional(),
      })
      .strict(),
    output: z.object({ name: RepoNameSchema, label: z.string().min(1).max(300) }),
  },
```

`src/main/chat/session-manager.ts` (imports, `SessionManager.addWorktree`, `addWorktree`, every `deleteCheckout` call)

```typescript
  addWorktree(
    repo: string,
    branch: string,
    create: boolean,
    options?: { base?: "head" | "default"; reuse?: boolean; fromAgent?: boolean },
  ): Promise<{ name: string; label: string }>;
```

```typescript
  createFromDefaultOrHead,
```

```typescript
  async function addWorktree(
    name: string,
    branch: string,
    create: boolean,
    options: { base?: "head" | "default"; reuse?: boolean; fromAgent?: boolean } = {},
  ): Promise<{ name: string; label: string }> {
    if (shuttingDown) throw new SessionError("not_ready", "The app is closing", false);
    const parent = parentOf(name);
    const scanned = store.listRepos(chosenFolder());
    if (options.reuse === true) {
      const existing = worktrees.list().find(
        (record) =>
          record.members === undefined &&
          record.parentPath === parent.path &&
          record.branch === branch &&
          (options.fromAgent !== true || record.fromAgent === true),
      );
      if (existing !== undefined && isDirectory(existing.path)) {
        return { name: existing.id, label: worktreeLabel(parent, branch, scanned.length > 1) };
      }
      if (existing !== undefined) worktrees.remove(existing.id);
    }
    const id = freshId();
    const dest = path.join(worktrees.dir(), id);
    mkdirSync(path.dirname(dest), { recursive: true });
    let cutFrom: string | null = null;
    try {
      if (options.base === "default" && create) {
        cutFrom = await createFromDefaultOrHead({ repoPath: parent.path, branch, dest });
      } else {
        await createCheckout({ repoPath: parent.path, branch, create, dest });
      }
    } catch (error) {
      throw asSession(error);
    }
    let real: string;
    try {
      real = realpathSync(dest);
    } catch (error) {
      await deleteCheckout(parent.path, dest, undefined, worktrees.dir()).catch(() => undefined);
      throw asSession(error);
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
      await deleteCheckout(parent.path, real, undefined, worktrees.dir()).catch(() => undefined);
      throw asSession(error);
    }
    return { name: id, label: worktreeLabel(parent, branch, scanned.length > 1) };
  }
```

Pass `worktrees.dir()` as the fourth argument at every remaining `deleteCheckout` call in `session-manager.ts` (single remove, group remove, `undoGroup`, and the rollback paths in `addWorktree`).

`src/main/ipc.ts` (`flow:worktree.add`)

```typescript
    case "flow:worktree.add": {
      const body = input as InputOf<"flow:worktree.add">;
      return manager.addWorktree(body.repo, body.branch, body.create, {
        ...(body.base === undefined ? {} : { base: body.base }),
        ...(body.reuse === undefined ? {} : { reuse: body.reuse }),
      }) as Promise<OutputOf<C>>;
    }
```

The header **New worktree** path still calls `addWorktree(repo, branch, create)` with no options, so `base` stays `"head"`.

**Data Flow:** `base` and `reuse` are written by the window or by `run_repo`. Main stores `base` on the record. Cleanup in Step 7 reads it.

**Depends on:** none

**Example Test Cases:** add to `scripts/worktree-check.ts` in Step 9. After this step, `npm run typecheck` must pass. Existing `check:worktree` must still pass, including the header-style add from `HEAD`.

### ✅ Step 2: In-place multi-repo chat

Landed: in-place group records, `addInPlaceGroup`, `flow:worktree.addInPlace`, in-place `groupLines`, `removeInPlace` with no git, and sidebar Close chat confirm.

**Files:** `src/main/store/worktree-store.ts`, `src/shared/ipc.ts`, `src/main/chat/prompt.ts`, `src/main/chat/session-manager.ts`, `src/main/ipc.ts`, `src/renderer/state.ts`, `src/renderer/sidebar/RepoSidebar.tsx`

**Changes:**
- An in-place chat is a group record whose members point at the real checkouts. `path` is an empty container folder. Chat history is keyed by that unique path.
- `addInPlaceGroup` validates names, makes the container, saves the record. No preflight, no fetch, no `origin`.
- `layoutOf` sets `dir` to the real checkout. `groupLines` gets an in-place variant.
- Remove of an in-place record never calls git.

**Code Location:** `RecordSchema`; `groupLines`; `addWorktreeGroup` / `removeGroup` / `repos` / `layoutOf` / `resolve`; `RepoListItemSchema`; `sidebarRows`; Remove confirm text.

**Example Implementation:**

`src/main/store/worktree-store.ts`

```typescript
const MemberSchema = z.object({
  parentName: z.string().min(1),
  parentPath: z.string().min(1),
  /** The default branch the copy was cut from, without `origin/`. Absent on an in-place member. */
  base: z.string().min(1).optional(),
  path: z.string().min(1),
});
```

```typescript
const RecordSchema = z
  .object({
    id: z.string().regex(/^wt_[0-9a-f]{8}$/),
    parentName: z.string().min(1),
    parentPath: z.string().min(1),
    branch: z.string(),
    path: z.string().min(1),
    members: z.array(MemberSchema).min(1).max(8).optional(),
    fromAgent: z.literal(true).optional(),
    base: z.string().min(1).optional(),
    /** True when this group chat edits the real checkouts. `path` is then an empty container folder. */
    inPlace: z.literal(true).optional(),
  })
  .superRefine((record, ctx) => {
    if (record.inPlace === true) {
      if (record.members === undefined) {
        ctx.addIssue({ code: "custom", message: "An in-place chat needs members.", path: ["members"] });
      }
      return;
    }
    if (record.branch.trim() === "") {
      ctx.addIssue({ code: "custom", message: "Bad branch", path: ["branch"] });
    }
    if (record.members !== undefined) {
      for (const [index, member] of record.members.entries()) {
        if (member.base === undefined) {
          ctx.addIssue({ code: "custom", message: "A worktree member needs a base.", path: ["members", index, "base"] });
        }
      }
    }
  });
```

`src/shared/ipc.ts` (`RepoListItemSchema` and new command)

```typescript
  /** True for an in-place multi-repo chat. Absent means false. */
  inPlace: z.literal(true).optional(),
```

```typescript
  "flow:worktree.addInPlace": {
    input: z
      .object({
        repos: z
          .array(RepoNameSchema)
          .min(GROUP_MIN_REPOS)
          .max(GROUP_MAX_REPOS)
          .refine((names) => new Set(names).size === names.length && !names.includes("."), "Pick each repo once"),
      })
      .strict(),
    output: z.object({ name: RepoNameSchema, label: z.string().min(1).max(300) }),
  },
```

`src/main/chat/prompt.ts`

```typescript
export type GroupLayout = {
  folder: string;
  branch: string;
  inPlace?: true;
  members: { name: string; dir: string; base: string }[];
};

export function groupLines(group: GroupLayout): string[] {
  if (group.inPlace === true) {
    return [
      `This chat works in ${group.members.length} repos at once, in their current checkouts. Work on each repo's current branch. If a repo is on its default branch (main or master), create a feature branch before editing. Run git status first and never discard or overwrite changes you did not make. The working directory ${group.folder} is not a git repo, so run git commands inside a repo folder.`,
      ...group.members.map((member) => `- ${member.name}: ${member.dir}`),
      "",
    ];
  }
  return [
    `This chat works in ${group.members.length} repos at once. Each is a separate git worktree on the new branch "${group.branch}". The working directory ${group.folder} is not a git repo, so run git commands inside a repo folder. Each repo has its own history and its own commits.`,
    ...group.members.map((member) => `- ${member.name}: ${member.dir} (cut from origin/${member.base})`),
    "",
  ];
}
```

`src/main/chat/session-manager.ts`

```typescript
  addInPlaceGroup(repos: string[], fromAgent?: boolean): Promise<{ name: string; label: string }>;
```

```typescript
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
```

In `repos()`, when `isGroup(record)`:

```typescript
          label: record.inPlace === true ? inPlaceLabel(parents) : groupLabel(parents, record.branch),
          worktree: true,
          parent: null,
          members: record.members.map((member) => member.parentName),
          ...(record.inPlace === true ? { inPlace: true as const } : {}),
```

`groupFoldersExist` already checks the container and every member path. For in-place, those member paths are the real checkouts, so a missing real repo drops the record.

```typescript
  async function addInPlaceGroup(names: string[], fromAgent = false): Promise<{ name: string; label: string }> {
    if (shuttingDown) throw new SessionError("not_ready", "The app is closing", false);
    if (names.length < GROUP_MIN_REPOS || new Set(names).size !== names.length) {
      throw new SessionError("invalid_input", "Pick two or more different repos.", false);
    }
    if (names.length > GROUP_MAX_REPOS) {
      throw new SessionError("invalid_input", `Pick at most ${GROUP_MAX_REPOS} repos.`, false);
    }
    const scanned = store.listRepos(chosenFolder());
    const parents = names.map((name) => {
      const found = scanned.find((repo) => repo.name === name);
      if (found === undefined || found.name === ".") throw new SessionError("not_found", "Unknown repo", false);
      return found;
    });
    const first = parents[0];
    if (first === undefined) throw new SessionError("invalid_input", "Pick two or more different repos.", false);
    const id = freshId();
    const groupDir = path.join(worktrees.dir(), id);
    try {
      mkdirSync(groupDir, { recursive: true });
    } catch (error) {
      throw asSession(error);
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
      throw asSession(error);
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
      throw asSession(error);
    }
    return { name: id, label: inPlaceLabel(parents) };
  }
```

Step 3 adds the lock and cap checks at the start of `addInPlaceGroup`. Until then, create is enough for typecheck.

```typescript
  async function removeGroup(record: GroupRecord): Promise<void> {
    if (record.inPlace === true) {
      await removeInPlace(record);
      return;
    }
    // existing dirty-scan and git worktree remove path
  }

  async function removeInPlace(record: GroupRecord): Promise<void> {
    const scanned = store.listRepos(chosenFolder());
    if (groupParents(record, scanned) === undefined) throw new SessionError("not_found", "Unknown repo", false);
    const session = sessions.get(record.id);
    if (session?.isBusy()) throw new SessionError("conflict", "Wait for the current message to finish", false);
    await disposeSession(record.id);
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
```

`src/main/ipc.ts`

```typescript
    case "flow:worktree.addInPlace": {
      const body = input as InputOf<"flow:worktree.addInPlace">;
      return manager.addInPlaceGroup(body.repos) as Promise<OutputOf<C>>;
    }
```

Also add `addInPlaceGroup: (names, fromAgent) => addInPlaceGroup(names, fromAgent)` to the returned manager object. The public type can keep `fromAgent` optional.

`src/renderer/state.ts` (`SidebarRow` and `sidebarRows`)

```typescript
  /** True for a worktree chat that covers several repos. */
  group: boolean;
  /** True when that group edits the real checkouts. */
  inPlace: boolean;
```

```typescript
      group: row.members !== undefined,
      inPlace: row.inPlace === true,
```

`src/renderer/sidebar/RepoSidebar.tsx` (confirm paragraph)

```tsx
                : confirming.inPlace
                  ? `Close this chat? Your repos are not changed.`
                  : confirming.group
                  ? `This deletes the checkout of every repo in ${confirming.label} when none of them has uncommitted changes. If one does, nothing is deleted. The branches stay.`
```

Use **Close chat** on the confirm button when `confirming.inPlace` is true.

**Data Flow:** `addInPlaceGroup` writes the record. `repos()` sets `inPlace` on the row. `sidebarRows` copies it for the confirm text. `sessionFor` reads `layoutOf`, so `cwd` is the container and `dirs` are the real checkouts.

**Depends on:** Step 1 (`deleteCheckout` guard is the backstop if a later bug calls git on a real checkout)

### ✅ Step 3: Cross-session repo lock

Landed: `inUseMessage`, main `claimsOf`/`lockedBy`/`reserved` on send, lock and cap checks at the start of `addInPlaceGroup`, window `lockedRepoNames`, and the same refusal on repo send and Review. Locked `sendRepo` returns `Failure | null` with no banner dispatch.

**Files:** `src/main/chat/session-manager.ts`, `src/shared/ipc.ts`, `src/renderer/state.ts`, `src/renderer/app/use-chat.ts`

**Changes:**
- Main refuses a send when another busy or reserved session claims an overlapping real checkout path.
- A reservation closes the race between the check and `session.send` becoming busy.
- The window computes `lockedRepoNames` and applies the same rule on New chat, a repo send, and Review.

**Code Location:** new helpers next to `busyCount`; `send` around line 749; `addInPlaceGroup` and `addWorktreeGroup`; `busyRepoNames` in `state.ts`; `sendHome`, `sendRepo`, `startReview`.

**Example Implementation:**

`src/shared/ipc.ts`

```typescript
export function inUseMessage(repoName: string, holder: string): string {
  const repo = repoName === "." ? "This repo" : repoName;
  return `${repo} is in use by ${holder}. Wait for it to finish or stop it.`;
}
```

`src/main/chat/session-manager.ts`

```typescript
  /** Chat name -> real checkout paths this send has reserved until session.send returns. */
  const reserved = new Map<string, string[]>();

  function claimsOf(name: string): string[] {
    if (isWorktreeId(name)) {
      const record = worktrees.get(name);
      if (record !== null && record.inPlace === true && record.members !== undefined) {
        return record.members.map((member) => member.parentPath);
      }
      return [];
    }
    if (isAgentChatId(name) || isBuilderId(name)) return [];
    try {
      return [workspaceRepo(name).path];
    } catch {
      return [];
    }
  }

  function labelOf(name: string): string {
    const row = repos().find((item) => item.name === name);
    return row?.label ?? name;
  }

  function overlaps(left: readonly string[], right: readonly string[]): boolean {
    return left.some((path) => right.includes(path));
  }

  /** The label of another busy or reserved chat whose claims intersect `claims`, or null. */
  function lockedBy(name: string, claims: readonly string[]): string | null {
    if (claims.length === 0) return null;
    for (const [other, session] of sessions) {
      if (other === name) continue;
      if (!session.isBusy()) continue;
      if (overlaps(claims, claimsOf(other))) return labelOf(other);
    }
    for (const [other, held] of reserved) {
      if (other === name) continue;
      if (overlaps(claims, held)) return labelOf(other);
    }
    return null;
  }

```

Use this refusal text exactly:

- A workspace repo refused by another chat: `` `${repo} is in use by ${holder}. Wait for it to finish or stop it.` ``
- An in-place chat refused because a member is held: `` `${memberName} is in use by ${holder}. Wait for it to finish or stop it.` ``

```typescript
  function refuseIfMembersLocked(memberNames: readonly string[], memberPaths: readonly string[]): void {
    for (let index = 0; index < memberPaths.length; index += 1) {
      const path = memberPaths[index];
      const memberName = memberNames[index];
      if (path === undefined || memberName === undefined) continue;
      const holder = lockedBy("", [path]);
      if (holder !== null) throw new SessionError("conflict", inUseMessage(memberName, holder), false);
    }
  }
```

`send`:

```typescript
  async function send(name: string, text: string) {
    if (shuttingDown) throw new SessionError("not_ready", "The app is closing", false);
    if (isAgentChatId(name) && agentRecord(name).archived) {
      throw new SessionError("conflict", "That chat is closed", false);
    }
    const session = await sessionFor(name);
    const claims = claimsOf(name);
    const holder = lockedBy(name, claims);
    if (holder !== null) {
      const member = claims.length === 1 && !isWorktreeId(name) ? name : firstLockedMember(name, claims) ?? holder;
      throw new SessionError("conflict", inUseMessage(member, holder), false);
    }
    reserved.set(name, claims);
    try {
      if (!session.isBusy() && busyCount() >= MAX_BUSY_REPOS) {
        throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
      }
      return await session.send(text);
    } finally {
      reserved.delete(name);
    }
  }

  function firstLockedMember(name: string, claims: readonly string[]): string | null {
    const record = isWorktreeId(name) ? worktrees.get(name) : null;
    if (record?.members === undefined) return null;
    for (const member of record.members) {
      if (lockedBy(name, [member.parentPath]) !== null) return member.parentName;
    }
    return claims.length === 0 ? null : record.members[0]?.parentName ?? null;
  }
```

There must be no `await` between `lockedBy` and `reserved.set`.

At the start of `addInPlaceGroup`, after the parent list is built:

```typescript
    refuseIfMembersLocked(
      parents.map((parent) => parent.name),
      parents.map((parent) => parent.path),
    );
    if (busyCount() >= MAX_BUSY_REPOS) throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
```

`addWorktreeGroup` does not take the lock: a worktree group claims nothing. It still checks the cap in `runGroupChat` before creating copies.

`src/renderer/state.ts`

```typescript
export function lockedRepoNames(state: AppState): string[] {
  const names = new Set<string>();
  for (const row of state.repos) {
    if (row.inPlace !== true || row.members === undefined) continue;
    if (!isBusyState(shownStatus(row.state, state.chats[row.name]))) continue;
    for (const member of row.members) names.add(member);
  }
  return [...names];
}
```

`src/renderer/app/use-chat.ts` — import `inUseMessage` and `lockedRepoNames`.

In `sendRepo`, before the invoke, when `repo` is a workspace repo name (not a worktree id):

```typescript
    const locked = lockedRepoNames(stateRef.current);
    if (locked.includes(repo)) {
      const holder = stateRef.current.repos.find((row) => row.inPlace === true && row.members?.includes(repo) && isBusyState(row.state));
      return { code: "conflict", message: inUseMessage(repo, holder?.label ?? "another chat"), retryable: false };
    }
```

`sendRepo` currently returns `Failure | null`. Keep that. For a worktree or in-place id, skip this window check: main still decides, and an in-place send is allowed to claim its own members.

In `startReview`:

```typescript
    const locked = lockedRepoNames(stateRef.current);
    if (locked.includes(repo)) {
      const holder = stateRef.current.repos.find((row) => row.inPlace === true && row.members?.includes(repo));
      return inUseMessage(repo, holder?.label ?? "another chat");
    }
```

The sidebar row of a locked repo shows nothing new in v1. The refusal text is the signal.

**Data Flow:** `repos()` plus chat state feed `lockedRepoNames`. Main `claimsOf` reads worktree records and workspace paths. `reserved` lives only in memory for the duration of `send`.

**Depends on:** Step 2

### ✅ Step 4: New chat routing

Landed: **Run in new worktree** toggle, `RunInWorktreeDialog`, in-place start when every named repo is free, group dialog busy line, `branchFromText`, and `startHomeWorktree` / `startInPlace`. Free single-repo send keeps the original `loadRepo` busy notice. Group dialog copy is the plan sentence. No new CSS.

**Files:** `src/renderer/state.ts`, `src/renderer/app/use-chat.ts`, `src/renderer/chat/NewChat.tsx`, `src/renderer/chat/GroupWorktreeDialog.tsx`, `src/renderer/chat/RunInWorktreeDialog.tsx` (new), `src/renderer/app/AppScreen.tsx`, `src/renderer/styles.css`

**Changes:**
- New chat gets a **Run in new worktree** toggle, default off, reset after each successful handoff.
- One free repo with the toggle off stays as today.
- One busy or locked repo, or the toggle on, opens `RunInWorktreeDialog`.
- Two or more free repos with the toggle off call `flow:worktree.addInPlace` and send, with no dialog.
- Two or more repos with a busy member, or the toggle on, open `GroupWorktreeDialog`.

**Code Location:** `AppState`; `sendHome`; `NewChat`; `AppScreen` home block.

**Example Implementation:**

`src/renderer/state.ts`

```typescript
export type WorktreePrompt = { repo: string; text: string; busy: boolean };

export type GroupPrompt = { repos: string[]; text: string; busyRepo: string | null };
```

```typescript
  homeUseWorktree: boolean;
  homeWorktreeBranch: string | null;
  worktreePrompt: WorktreePrompt | null;
```

Initial state: `homeUseWorktree: false`, `homeWorktreeBranch: null`, `worktreePrompt: null`.

Actions:

```typescript
  | { type: "home-use-worktree"; on: boolean }
  | { type: "home-worktree-branch"; branch: string | null }
  | { type: "open-worktree-prompt"; prompt: WorktreePrompt }
  | { type: "close-worktree-prompt" }
```

```typescript
    case "home-use-worktree":
      return { ...state, homeUseWorktree: action.on };
    case "home-worktree-branch":
      return { ...state, homeWorktreeBranch: action.branch };
    case "open-worktree-prompt":
      return { ...state, worktreePrompt: action.prompt, homeNotice: null };
    case "close-worktree-prompt":
      return { ...state, worktreePrompt: null };
```

On a successful home handoff, also set `homeUseWorktree: false` and `homeWorktreeBranch: null`. Do that in the reducer cases `open-repo` and in `startGroup` / in-place start after the chat opens.

`src/renderer/chat/RunInWorktreeDialog.tsx` (new file)

```tsx
import { useState } from "react";

type RunInWorktreeDialogProps = {
  repo: string;
  busy: boolean;
  initialBranch: string;
  hideBranch: boolean;
  onClose: () => void;
  /** Resolves to an error text, or null when the worktree exists. */
  onCreate: (branch: string) => Promise<string | null>;
};

export function RunInWorktreeDialog({
  repo,
  busy,
  initialBranch,
  hideBranch,
  onClose,
  onCreate,
}: RunInWorktreeDialogProps) {
  const [name, setName] = useState(initialBranch);
  const [busyCreate, setBusyCreate] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(): Promise<void> {
    const branch = name.trim();
    if (branch === "" || busyCreate) return;
    setBusyCreate(true);
    setError(null);
    try {
      const message = await onCreate(branch);
      if (message !== null) setError(message);
    } finally {
      setBusyCreate(false);
    }
  }

  return (
    <div className="dialog-back">
      <form
        className="dialog worktree-dialog"
        role="dialog"
        aria-labelledby="run-worktree-title"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <h2 id="run-worktree-title">{busy ? `${repo} is busy. Run this in a new worktree?` : "Run in a new worktree?"}</h2>
        <p>Cut from origin's default branch, not from your current branch. The new checkout has no node_modules. The agent can install there.</p>
        {error ? <p className="notice">{error}</p> : null}
        {hideBranch ? null : (
          <>
            <label className="sr" htmlFor="run-worktree-branch">
              New branch name
            </label>
            <input
              id="run-worktree-branch"
              type="text"
              value={name}
              maxLength={250}
              disabled={busyCreate}
              autoFocus
              onChange={(event) => setName(event.target.value)}
            />
          </>
        )}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busyCreate}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busyCreate || name.trim() === ""}>
            {busyCreate ? "Creating" : "Create"}
          </button>
        </div>
      </form>
    </div>
  );
}
```

When `hideBranch` is true, Create still submits `name`, which Implement already filled.

`src/renderer/chat/GroupWorktreeDialog.tsx` — add optional `busyRepo: string | null` and `initialBranch?: string`. Prefill `useState(initialBranch ?? "")`. After the repo list:

```tsx
        {busyRepo ? <p>{busyRepo} is busy. Run in a new worktree group?</p> : null}
        <p>Cut from origin/&lt;default&gt; in each repo, not from your current branch. Each new checkout has no node_modules. The agent can install there.</p>
```

Replace the current "Each repo gets this branch from its updated default branch..." paragraph with that second sentence.

`src/renderer/chat/NewChat.tsx` — add the toggle and the new dialog. Reuse `label.check`.

```tsx
        <label className="check">
          <input
            type="checkbox"
            checked={useWorktree}
            disabled={pending}
            onChange={(event) => onUseWorktree(event.target.checked)}
          />
          Run in new worktree
        </label>
```

Place it between the composer and the Send button. Pass `worktree`, `onWorktreeCreate`, `onWorktreeCancel`.

`src/renderer/app/use-chat.ts` `sendHome` (replace the multi-repo and single-repo branches after the empty-text check)

```typescript
      const running = busyRepoNames(stateRef.current);
      const locked = lockedRepoNames(stateRef.current);
      const useWorktree = stateRef.current.homeUseWorktree;
      const presetBranch = stateRef.current.homeWorktreeBranch;
      if (parsed.repos.length > 1) {
        if (parsed.repos.length > GROUP_MAX_REPOS) {
          dispatch({ type: "home-notice", notice: `Pick at most ${GROUP_MAX_REPOS} repos.` });
          return;
        }
        if (running.length >= MAX_BUSY_REPOS) {
          dispatch({ type: "home-notice", notice: BUSY_CAP_MESSAGE });
          return;
        }
        const busyRepo = parsed.repos.find((name) => running.includes(name) || locked.includes(name)) ?? null;
        if (useWorktree || busyRepo !== null) {
          dispatch({
            type: "open-group-prompt",
            prompt: { repos: parsed.repos, text: parsed.text, busyRepo },
          });
          return;
        }
        const made = await window.flow.invoke("flow:worktree.addInPlace", { repos: parsed.repos });
        if (!made.ok) {
          dispatch({ type: "home-notice", notice: made.error.message });
          return;
        }
        dispatch({ type: "home-draft", draft: "" });
        dispatch({ type: "home-use-worktree", on: false });
        dispatch({ type: "home-worktree-branch", branch: null });
        await session.refreshRepos();
        await session.openChat(made.value.name);
        handedOff = true;
        await sendRepo(made.value.name, parsed.text);
        return;
      }
      const repo = parsed.repos[0];
      if (repo === undefined) {
        dispatch({ type: "home-notice", notice: "Pick a repo with @." });
        return;
      }
      if (running.length >= MAX_BUSY_REPOS) {
        dispatch({ type: "home-notice", notice: BUSY_CAP_MESSAGE });
        return;
      }
      const repoBusy = running.includes(repo) || locked.includes(repo);
      if (useWorktree || repoBusy) {
        dispatch({
          type: "open-worktree-prompt",
          prompt: { repo, text: parsed.text, busy: repoBusy },
        });
        return;
      }
      // existing free-repo send
```

Add `startHomeWorktree` and `startInPlace` next to `startGroup`:

```typescript
  async function startHomeWorktree(repo: string, branch: string, text: string, reuse: boolean): Promise<string | null> {
    const result = await window.flow.invoke("flow:worktree.add", {
      repo,
      branch,
      create: true,
      base: "default",
      ...(reuse ? { reuse: true } : {}),
    });
    if (!result.ok) return result.error.message;
    try {
      await session.refreshRepos();
      await session.openChat(result.value.name);
    } catch (error) {
      const detail = error instanceof Error && error.message.trim() !== "" ? error.message : "The worktree chat could not be opened.";
      const message = `Worktree created, but it could not be opened: ${detail}`;
      dispatch({ type: "close-worktree-prompt" });
      dispatch({ type: "home-notice", notice: message });
      return message;
    }
    dispatch({ type: "close-worktree-prompt" });
    dispatch({ type: "home-draft", draft: "" });
    dispatch({ type: "home-use-worktree", on: false });
    dispatch({ type: "home-worktree-branch", branch: null });
    await sendRepo(result.value.name, text);
    return null;
  }
```

Cancel on the single-repo dialog: close the prompt, keep `homeDraft`, dispatch `home-notice` with `busyRepoMessage(repo)` when the prompt was opened because the repo was busy, otherwise clear the notice.

Prefill the branch from the message: lowercase, replace non `[a-z0-9]+` with `-`, trim `-`, cap at 50 characters, prefix `feature/`. Empty slug becomes `feature/chat`. Put `branchFromText(text: string): string` in `src/shared/implement.ts` next to `ticketBranch` in Step 5, or a tiny helper in `use-chat.ts` until Step 5 lands. Prefer adding both helpers in Step 5 and using a local copy in Step 4 only if Step 5 is not done yet. Implementation order does Step 5 after Step 4, so add `branchFromText` in Step 4 in `src/shared/implement.ts` without waiting for `ticketBranch`.

```typescript
export function branchFromText(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
  return slug === "" ? "feature/chat" : `feature/${slug}`;
}
```

`src/renderer/app/AppScreen.tsx` wires the new props. `startGroup` stays the group Create handler. Pass `busyRepo={state.groupPrompt.busyRepo}`.

**Depends on:** Step 2, Step 3

### ✅ Step 5: Implement settings: Run in

Landed: `runIn` default `"current"`, `ticketBranch`, Implement **Run in** radios only when the target is a repo, Implement worktree flags, and Send skipping the dialog to reuse the ticket worktree. `implement-store.ts` and `state.ts` needed no edit: the schema default covers old files, and `implement-ticket` leaves the worktree flags alone.

**Files:** `src/shared/implement.ts`, `src/main/store/implement-store.ts`, `src/renderer/implement/ImplementSettings.tsx`, `src/renderer/app/use-chat.ts`, `src/renderer/state.ts`

**Changes:**
- Config gains `runIn`, default `"current"`, so old saved files stay valid.
- `ticketBranch(ticket)` builds `feature/<key>-<slug>`.
- Settings radio, disabled for a custom-agent target.
- Implement with `runIn: "worktree"` sets the toggle and the ticket branch. The next Send reuses that worktree.

**Example Implementation:**

`src/shared/implement.ts`

```typescript
export const ImplementRunInSchema = z.enum(["current", "worktree"]);
export type ImplementRunIn = z.infer<typeof ImplementRunInSchema>;

export const ImplementConfigSchema = z
  .object({
    target: ImplementTargetSchema,
    skill: SkillRefSchema.nullable(),
    template: z.string().max(TEMPLATE_MAX),
    runIn: ImplementRunInSchema.default("current"),
  })
  .strict();
```

```typescript
export function defaultImplementConfig(): ImplementConfig {
  return { target: { kind: "repo", folder: null }, skill: null, template: DEFAULT_TEMPLATE, runIn: "current" };
}
```

```typescript
const BRANCH_OK = (name: string): boolean =>
  name.trim() !== "" && name.length <= 250 && !name.includes("\0") && !name.startsWith("-");

/** Branch name for a ticket. Falls back to feature/<key> when the slug is empty or the name is not a valid branch. */
export function ticketBranch(ticket: Pick<TicketContext, "key" | "title">): string {
  const key = ticket.key.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "ticket";
  const slug = ticket.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
  const named = slug === "" ? `feature/${key}` : `feature/${key}-${slug}`;
  if (BRANCH_OK(named)) return named;
  const fallback = `feature/${key}`;
  return BRANCH_OK(fallback) ? fallback : "feature/ticket";
}
```

`implement.ts` cannot import `ipc.ts`. The local `BRANCH_OK` matches `BranchNameSchema`.

`reconcileConfig` already spreads `config`, so `runIn` survives. `defaultImplementConfig` is what a missing or bad file returns. `ImplementConfigSchema.safeParse` on an old file without `runIn` succeeds because of `.default("current")`.

`src/renderer/implement/ImplementSettings.tsx` — after the Send to fieldset, when `draft.target.kind === "repo"`:

```tsx
      <fieldset>
        <legend>Run in</legend>
        <label className="check">
          <input
            type="radio"
            name="implement-run-in"
            checked={draft.runIn === "current"}
            disabled={draft.target.kind === "agent"}
            onChange={() => setDraft({ ...draft, runIn: "current" })}
          />
          Current checkout
        </label>
        <label className="check">
          <input
            type="radio"
            name="implement-run-in"
            checked={draft.runIn === "worktree"}
            disabled={draft.target.kind === "agent"}
            onChange={() => setDraft({ ...draft, runIn: "worktree" })}
          />
          New worktree
        </label>
        {draft.target.kind === "agent" ? (
          <small>A custom agent chooses through run_repo and run_group.</small>
        ) : null}
      </fieldset>
```

When the target switches to agent, leave `runIn` as stored. The radio is disabled. `implementTicket` ignores `runIn` for an agent target.

`src/renderer/app/use-chat.ts` `implementTicket`, repo target branch:

```typescript
    if (config.target.kind === "repo") {
      dispatch({ type: "implement-ticket", text });
      if (config.runIn === "worktree") {
        const ticket = fetched.ok ? fetched.value : input.summary;
        dispatch({ type: "home-use-worktree", on: true });
        dispatch({ type: "home-worktree-branch", branch: ticketBranch(ticket) });
      }
      if (note !== null) dispatch({ type: "home-notice", notice: note });
      return null;
    }
```

In `sendHome`, when `homeWorktreeBranch` is set and there is one repo, skip opening the dialog and call `startHomeWorktree(repo, presetBranch, parsed.text, true)`.

`implement-ticket` reducer must not clear `homeUseWorktree`. Set those flags after that action.

**Depends on:** Step 4

### ✅ Step 6: Agent tools

Landed: optional `branch` on `run_group` (in-place when omitted) and `run_repo` (worktree when set), `remove_worktree` for `fromAgent` single worktrees, prompt lines, and tool-row details. `runRepoChat` still resolves `workspaceRepo` first so a worktree id or agent id is refused the same way as today's `run_repo`. Failed in-place `run_group` keeps the existing `Group chat ... stays open` sentence. `run_group` no longer tells the caller to pass `branch` as required.

**Files:** `src/main/chat/custom-tools.ts`, `src/main/chat/agent-prompt.ts`, `src/main/chat/session-manager.ts`, `src/main/chat/tool-summary.ts`

**Changes:**
- `run_group.branch` is optional. Without it, in-place. With it, the current worktree group. No silent fallback.
- `run_repo` gains optional `branch`.
- New `remove_worktree` for single worktrees with `fromAgent: true`.
- Prompt lines and tool-row details.

**Example Implementation:**

`src/main/chat/custom-tools.ts`

```typescript
export type RunRepo = (repo: string, prompt: string, branch?: string) => Promise<string>;
export type RunGroup = (repos: string[], branch: string | null, prompt: string) => Promise<string>;
export type RemoveWorktree = (worktree: string) => Promise<string>;
```

```typescript
  removeWorktree?: RemoveWorktree;
```

`run_repo` schema: add optional `branch`. `repoTool` becomes hand-written like `run_group`, because `delegateTool` requires every key.

```typescript
function repoTool(runRepo: RunRepo): CustomTool {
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
        repo: { type: "string", description: "Folder name of the repo, such as api." },
        prompt: { type: "string", description: "The message to send to that repo's chat." },
        branch: { type: "string", description: "Optional. A new branch name. When set, the work runs in a worktree." },
      },
      required: ["repo", "prompt"],
    },
    execute: async (args) => {
      const repo = typeof args.repo === "string" ? args.repo.trim() : "";
      const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
      const branch = typeof args.branch === "string" ? args.branch.trim() : "";
      if (repo === "" || prompt === "") return toolError("Pass repo and prompt.");
      try {
        return await runRepo(repo, prompt, branch === "" ? undefined : branch);
      } catch (error) {
        return toolFailure(error, "The repo chat was stopped", "The repo chat failed");
      }
    },
  };
}
```

`run_group`: `required: ["repos", "prompt"]`. Empty `branch` means in-place. Update the description: without `branch`, the chat edits the current checkouts; with `branch`, it makes a worktree group as today.

```typescript
      const branch = typeof args.branch === "string" ? args.branch.trim() : "";
      if (repos.length === 0 || repos.some((repo) => repo === "") || prompt === "") {
        return toolError("Pass repos (the folder names) and prompt.");
      }
      try {
        return await runGroup(repos, branch === "" ? null : branch, prompt);
      } catch (error) {
        return toolFailure(error, "The group chat was stopped", "The group chat failed");
      }
```

```typescript
const REMOVE_WORKTREE_TOOL_DESCRIPTION =
  "Remove a single worktree chat that run_repo made with a branch: its checkout and its row. " +
  "Pass worktree: the worktree id from the run_repo result, such as wt_1a2b3c4d. " +
  "It is refused while the chat is running and while the checkout has uncommitted changes, and then nothing is removed. " +
  "The branch and its commits stay. Remove a worktree only when the user or your instructions say to clean up.";
```

Wire `remove_worktree` like `remove_group`. Spread it when `delegates.removeWorktree` is set. In `sessionFor`, pass `removeWorktree: (id) => removeWorktreeChat(id)` next to `removeGroup`.

`src/main/chat/session-manager.ts`

Change `runGroupChat` so `branch` is `string | null`:

```typescript
    if (busyCount() >= MAX_BUSY_REPOS) throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
    if (branch === null) {
      try {
        refuseIfMembersLocked(repos, repos.map((name) => workspaceRepo(name).path));
      } catch (error) {
        const failure = asSession(error);
        throw new SessionError(
          failure.code,
          `${failure.message} Wait, or pass branch to run in a new worktree group.`,
          false,
        );
      }
    }
    const made = branch === null ? await addInPlaceGroup(repos, true) : await addWorktreeGroup(repos, branch, true);
```

Result first line:

- in-place: `` `Multi-repo chat ${made.name} (${made.label}), working in the current checkouts.` ``
- worktree group: the current `Group chat ...` line

`removeGroupChat` for an in-place record returns `` `Multi-repo chat ${id} removed. The repos are unchanged.` ``

`runRepoChat` gains optional `branch`. When `branch` is set:

```typescript
    const parsed = BranchNameSchema.safeParse(branch);
    if (!parsed.success) throw new SessionError("invalid_input", "Bad branch", false);
    if (busyCount() >= MAX_BUSY_REPOS) throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
    const made = await addWorktree(repo, parsed.data, true, { base: "default", reuse: true, fromAgent: true });
    options.emit({ type: "chat.opened", repo: made.name });
    if (callerName !== undefined) {
      if (calledBy.has(made.name)) throw new SessionError("conflict", busyRepoMessage(made.name), false);
      calledBy.set(made.name, callerName);
    }
    try {
      const started = await send(made.name, text);
      const session = sessions.get(made.name);
      if (session === undefined) throw new SessionError("not_ready", "That chat is gone", false);
      const reply = settledReply(await session.whenSettled(started.runId), "repo");
      return `Worktree chat ${made.name} (${made.label}).\n\n${reply}`;
    } catch (error) {
      const failure = asSession(error);
      throw new SessionError(failure.code, `Worktree chat ${made.name} was made and stays open: ${failure.message}`, false);
    } finally {
      if (callerName !== undefined && calledBy.get(made.name) === callerName) calledBy.delete(made.name);
    }
```

Without `branch`, keep the current path. The lock in `send` now applies.

```typescript
  async function removeWorktreeChat(worktree: string): Promise<string> {
    const id = worktree.trim();
    const record = worktrees.get(id);
    if (record === null) throw new SessionError("not_found", "That worktree is already gone.", false);
    if (record.members !== undefined) {
      throw new SessionError("invalid_input", "That id is a group. Use remove_group.", false);
    }
    if (record.fromAgent !== true) {
      throw new SessionError("not_found", "run_repo did not make that worktree, so it is not removed.", false);
    }
    await removeWorktree(id);
    options.emit({ type: "chat.removed", repo: id });
    return `Worktree chat ${id} removed. The branch "${record.branch}" and its commits stay.`;
  }
```

`src/main/chat/agent-prompt.ts`

```typescript
const RUN_REPO =
  "To work inside one repo, call run_repo with that repo's folder name and the message it should receive, and wait. Without branch, this continues that repo's chat on the current checkout. Pass branch when two tasks on the same repo must run in parallel, or when the task must not touch the user's checkout. The result is that agent's reply.";

const RUN_GROUP =
  "To change two or more repos together, call run_group with the repo folder names and the whole task, and wait. Without branch, the chat edits the user's current checkouts. Pass branch when the work must not touch those checkouts: Mango then makes a worktree of each repo on that new branch. The group agent does not see this conversation, so put everything it needs in the task. The result starts with the chat id, then the reply. To work in one repo, use run_repo instead.";

const REMOVE_CHATS =
  "Leave a group, a worktree, or a repo chat open unless the user or your instructions tell you to clean up. To remove a group you made with run_group, call remove_group with its id. To remove a single worktree you made with run_repo and a branch, call remove_worktree with its id. Both refuse while the chat runs and while a copy has uncommitted changes. Branches always stay. To erase a repo chat you used with run_repo, call clear_repo_chat. That deletes every message in it, including the user's, so use it only when told to.";
```

`src/main/chat/tool-summary.ts` `delegateLabel`

```typescript
  if (hit("run_group")) {
    const repos = stringList(record.repos);
    const branch = textAt(record, ["branch"]);
    if (repos.length === 0) return null;
    const line = `${repos.join(" + ")} · ${branch === "" ? "current checkouts" : branch}`;
    return clip(line, MAX_DETAIL);
  }
  if (hit("remove_worktree")) {
    const worktree = textAt(record, ["worktree"]);
    return worktree === "" ? null : clip(worktree, MAX_DETAIL);
  }
  if (hit("run_repo")) {
    const repo = textAt(record, ["repo"]);
    const branch = textAt(record, ["branch"]);
    if (repo === "") return null;
    return clip(branch === "" ? repo : `${repo} · ${branch}`, MAX_DETAIL);
  }
```

Keep `clear_repo_chat` as the repo name only. Match `remove_worktree` before `run_repo`, because `hit` uses `includes`.

**Depends on:** Step 1, Step 2, Step 3

### ✅ Step 7: Safe cleanup sweep

Landed: `commitsAhead`, `flow:worktree.cleanupScan` / `cleanup`, scan that skips in-place and HEAD cuts with no `base`, cleanup through `removeWorktree`, **Clean up worktrees** under New chat, and `WorktreeCleanupDialog` with empty chats checked. `AppScreen` holds `cleanupOpen` and calls `chat.scanCleanup` / `chat.cleanSelected`. Those helpers live in `use-chat.ts`, read `stateRef.current`, fetch the repo list once, and reuse the leave-after-remove path. A failed scan shows a banner on a repo chat or a home notice on New chat.

**Files:** `src/main/git/worktrees.ts`, `src/main/chat/session-manager.ts`, `src/shared/ipc.ts`, `src/main/ipc.ts`, `src/renderer/sidebar/RepoSidebar.tsx`, `src/renderer/chat/WorktreeCleanupDialog.tsx` (new), `src/renderer/app/AppScreen.tsx`, `src/renderer/app/use-chat.ts`

**Changes:**
- `commitsAhead(dest, baseRef)` counts commits on `HEAD` that are not on the base.
- Scan lists idle worktrees that are clean and not ahead. In-place records are skipped.
- Cleanup removes the chosen ids through `removeWorktree`. Branches stay.
- Sidebar action opens a dialog. Empty chats are checked by default. No automatic deletion.

**Example Implementation:**

`src/main/git/worktrees.ts`

```typescript
/** How many commits dest has that baseRef does not. */
export async function commitsAhead(dest: string, baseRef: string, run: GitRunner = spawnGit): Promise<number> {
  const counted = await run(["rev-list", "--count", `${baseRef}..HEAD`], dest);
  if (counted.code !== 0) throw new WorktreeError("io_error", "The worktree history could not be read.");
  const value = Number(counted.stdout.trim());
  if (!Number.isInteger(value) || value < 0) throw new WorktreeError("io_error", "The worktree history could not be read.");
  return value;
}
```

`src/shared/ipc.ts`

```typescript
  "flow:worktree.cleanupScan": {
    input: None,
    output: z.object({
      candidates: z.array(
        z.object({
          id: RepoNameSchema,
          label: z.string().min(1).max(300),
          hasHistory: z.boolean(),
        }),
      ),
    }),
  },
  "flow:worktree.cleanup": {
    input: z.object({ ids: z.array(RepoNameSchema).max(50) }).strict(),
    output: z.object({
      removed: z.array(RepoNameSchema),
      kept: z.array(z.object({ id: RepoNameSchema, reason: z.string().min(1).max(300) })),
    }),
  },
```

`src/main/chat/session-manager.ts`

```typescript
  cleanupScan(): Promise<{ candidates: { id: string; label: string; hasHistory: boolean }[] }>;
  cleanup(ids: string[]): Promise<{ removed: string[]; kept: { id: string; reason: string }[] }>;
```

```typescript
  async function cleanupScan(): Promise<{ candidates: { id: string; label: string; hasHistory: boolean }[] }> {
    const listed = repos();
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
      candidates.push({ id: record.id, label: row.label, hasHistory: row.hasHistory });
    }
    return { candidates };
  }

  async function isUnchanged(record: WorktreeRecord): Promise<boolean> {
    if (record.members !== undefined) {
      for (const member of record.members) {
        if (!isDirectory(member.path)) return false;
        if (await hasChanges(member.path)) return false;
        if (member.base === undefined) return false;
        if ((await commitsAhead(member.path, `origin/${member.base}`)) !== 0) return false;
      }
      return true;
    }
    if (!isDirectory(record.path)) return false;
    if (await hasChanges(record.path)) return false;
    if (record.base === undefined) return false;
    return (await commitsAhead(record.path, `origin/${record.base}`)) === 0;
  }

  async function cleanup(ids: string[]): Promise<{ removed: string[]; kept: { id: string; reason: string }[] }> {
    const removed: string[] = [];
    const kept: { id: string; reason: string }[] = [];
    for (const id of ids) {
      const record = worktrees.get(id);
      if (record === null || record.inPlace === true) {
        kept.push({ id, reason: "That chat is not a worktree that can be cleaned up." });
        continue;
      }
      try {
        if (sessions.get(id)?.isBusy()) {
          kept.push({ id, reason: "Wait for the current message to finish" });
          continue;
        }
        if (!(await isUnchanged(record))) {
          kept.push({ id, reason: "This worktree has uncommitted changes or new commits." });
          continue;
        }
        await removeWorktree(id);
        removed.push(id);
      } catch (error) {
        kept.push({ id, reason: asSession(error).message });
      }
    }
    return { removed, kept };
  }
```

Old single worktrees cut from `HEAD` have no `base`, so they are not cleanup candidates. The user can still Remove them from the row.

`src/renderer/chat/WorktreeCleanupDialog.tsx` (new file)

```tsx
import { useState } from "react";

export type CleanupCandidate = { id: string; label: string; hasHistory: boolean };

type WorktreeCleanupDialogProps = {
  candidates: readonly CleanupCandidate[];
  onClose: () => void;
  onClean: (ids: string[]) => Promise<string | null>;
};

export function WorktreeCleanupDialog({ candidates, onClose, onClean }: WorktreeCleanupDialogProps) {
  const [picked, setPicked] = useState(() => new Set(candidates.filter((row) => !row.hasHistory).map((row) => row.id)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggle(id: string): void {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function clean(): Promise<void> {
    if (busy || picked.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      const message = await onClean([...picked]);
      if (message !== null) setError(message);
      else onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dialog-back">
      <div className="dialog worktree-dialog" role="dialog" aria-labelledby="cleanup-title">
        <h2 id="cleanup-title">Clean up worktrees</h2>
        <p>Only clean, unchanged, idle worktrees are listed. Removing a worktree erases its chat. Branches stay.</p>
        {candidates.length === 0 ? <p>No worktrees can be cleaned up.</p> : null}
        <ul className="branch-list">
          {candidates.map((row) => (
            <li key={row.id}>
              <label className="check">
                <input type="checkbox" checked={picked.has(row.id)} disabled={busy} onChange={() => toggle(row.id)} />
                {row.label}
                {row.hasHistory ? " (has chat history)" : ""}
              </label>
            </li>
          ))}
        </ul>
        {error ? <p className="notice">{error}</p> : null}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn danger" disabled={busy || picked.size === 0} onClick={() => void clean()}>
            {busy ? "Removing" : "Remove selected"}
          </button>
        </div>
      </div>
    </div>
  );
}
```

Add a **Clean up worktrees** button in `RepoSidebar` above the foot, or under New chat. `AppScreen` holds `cleanupOpen` in local React state and calls `chat.scanCleanup` when opening and `chat.cleanSelected` on confirm. Those helpers invoke the cleanup commands, refresh the repo list once, and leave the open chat through the same path as Remove.

**Depends on:** Step 1, Step 2

### ✅ Step 8: Related fixes

Landed: `chatRoot` resolves worktree ids through `manager.repoPath`, `chatCheckouts` adds the worktree checkout as an extra file owner, `lastTool` on the session, and a 500ms watch that sets the parent tool row to `waiting for your answer in <label>` while a tool-started chat is `awaitingAnswer`. `runGroupChat` always has `callerName`, so that watch does not check for `undefined`. `locateWorkspaceMarkdown` and `locateWorkspaceFile` already look up owners in the `repos` list the caller passed, so those bodies were unchanged. Dialog copy from Step 4 was already present.

**Files:** `src/main/ipc.ts`, `src/main/markdown/read-repo-markdown.ts`, `src/main/cursor/cursor-open.ts`, `src/main/chat/session-manager.ts`, `src/main/chat/chat-session.ts`, `src/renderer/chat/GroupWorktreeDialog.tsx`, `src/renderer/chat/RunInWorktreeDialog.tsx`

**Changes:**
- Confirm `chatRoot` fails for a worktree id. It does: `workspace.repos` has no worktree ids, so the lookup is `undefined` and the command throws `Unknown repo`.
- Resolve worktree ids through `manager.repoPath`.
- File lookup today also requires the real file to sit inside a workspace repo. A worktree checkout lives under `userData/worktrees/`, so resolving `chatRoot` alone would still refuse the file as outside the workspace. Pass the chat's checkout folders as extra owners.
- While a tool-started chat is `awaitingAnswer`, update the parent tool row to `waiting for your answer in <label>`. Keep waiting. Do not time out.
- Dialog text about where a branch starts is already in Step 4. This step only checks it is present.

**Example Implementation:**

`src/main/ipc.ts`

```typescript
import { isWorktreeId } from "../shared/ipc.js";

function chatRoot(manager: SessionManager, workspace: ReturnType<SessionManager["workspace"]>, repo: string): string {
  const root =
    isAgentChatId(repo) || isBuilderId(repo) || isWorktreeId(repo)
      ? manager.repoPath(repo)
      : workspace.repos.find((entry) => entry.name === repo)?.path;
  if (root === undefined) throw new SessionError("not_found", "Unknown repo", false);
  return root;
}

function chatOwners(
  manager: SessionManager,
  workspace: ReturnType<SessionManager["workspace"]>,
  repo: string,
): { name: string; path: string }[] {
  const extra = manager.chatCheckouts(repo);
  return extra.length === 0 ? [...workspace.repos] : [...workspace.repos, ...extra];
}
```

Add `chatCheckouts(name: string): { name: string; path: string }[]` on `SessionManager`:

```typescript
  function chatCheckouts(name: string): { name: string; path: string }[] {
    if (!isWorktreeId(name)) return [];
    const record = worktrees.get(name);
    if (record === null || record.inPlace === true) return [];
    return [{ name: record.id, path: record.path }];
  }
```

Return the worktree id as `name`, not the parent repo name. `flow:markdown.read` resolves `repo` through `manager.repoPath`, so the preview must ask for the worktree id. A parent name would read the original checkout.

`src/main/markdown/read-repo-markdown.ts` (`locateWorkspaceMarkdown`)

```typescript
export function locateWorkspaceMarkdown(
  workspace: { root: string; repos: readonly WorkspaceRepo[] },
  chatRepoPath: string,
  request: { path: string },
): LocatedMarkdown {
  const list = path.isAbsolute(request.path)
    ? [request.path]
    : [path.resolve(workspace.root, request.path), path.resolve(chatRepoPath, request.path)];
  for (const candidate of new Set(list)) {
    let real: string;
    try {
      real = realpathSync(candidate);
    } catch {
      continue;
    }
    const found = owner(workspace.repos, real);
    if (found === null) throw new MarkdownError("not_allowed", OUTSIDE_REPOS);
    const resolved = resolveRepoMarkdown(found.path, { path: real });
    return { repo: found.name, relativePath: resolved.relativePath };
  }
  throw new MarkdownError("not_found", NOT_FOUND);
}
```

The function body stays the same. The caller passes `chatOwners(...)` as `workspace.repos`, so a file inside a worktree checkout finds that extra owner.

`src/main/cursor/cursor-open.ts` (`locateWorkspaceFile`) — same rule: look up the owner in the `repos` list the caller passed. `openCursorFile` already takes `workspace`. Change the ipc call to pass `{ root: workspace.root, repos: chatOwners(...) }`.

`src/main/ipc.ts` (`flow:cursor.openFile` and `flow:markdown.open`)

```typescript
      const workspace = manager.workspace();
      const root = chatRoot(manager, workspace, body.repo);
      const owners = { root: workspace.root, repos: chatOwners(manager, workspace, body.repo) };
```

Then pass `owners` into `openCursorFile` / `locateWorkspaceMarkdown` instead of `workspace`.

`src/main/chat/chat-session.ts` — record the last running tool on the session:

```typescript
  lastTool(): { runId: string; toolCallId: string; name: string } | null;
```

Set it in `handleStream` when a tool event has `status: "running"`. Clear it when that call finishes.

`src/main/chat/session-manager.ts` — in `runRepoChat`, `runGroupChat`, and the worktree branch of `runRepoChat`, after `send`:

```typescript
      const settled = session.whenSettled(started.runId);
      const watch = setInterval(() => {
        if (session.state().state !== "awaitingAnswer") return;
        const caller = callerName === undefined ? undefined : sessions.get(callerName);
        const tool = caller?.lastTool() ?? null;
        if (callerName === undefined || tool === null) return;
        emit({
          type: "chat.tool",
          repo: callerName,
          runId: tool.runId,
          toolCallId: tool.toolCallId,
          name: tool.name,
          status: "running",
          summary: `waiting for your answer in ${labelOf(madeOrRepo)}`,
        });
      }, 500);
      try {
        return settledReply(await settled, "repo");
      } finally {
        clearInterval(watch);
      }
```

Use the in-place or worktree label for `madeOrRepo`. Clear the interval in `finally`. The wait itself stays `whenSettled` with no timeout.

**Depends on:** Step 6 for the tool-started chats; Step 4 for dialog copy

### ✅ Step 9: Tests and documentation

Landed: the Step 9 cases in `worktree-check`, `implement-check`, `custom-agents-check`, `tool-summary-check`, and `sidebar-check`, plus D-32 and the named doc updates. The worktree file lookup test lives in `custom-agents-check.ts`, which the step allowed. The in-place Remove test asserts the real files, branches, and `git worktree list` stay unchanged, because `session-manager` does not take a `GitRunner`. A missing in-place member hides the row; `repos()` does not drop that record after the extra drop was reverted. `worktrees.dir()` returns the real worktrees root, and `insideDir` stays a lexical `path.resolve` check.

**Files:** `scripts/worktree-check.ts`, `scripts/implement-check.ts`, `scripts/custom-agents-check.ts`, `scripts/tool-summary-check.ts`, `scripts/sidebar-check.ts`, `scripts/cursor-open-check.ts`, plus the docs in the Documentation Update section.

**Changes:** Add the cases below. Documentation is the last part of this step and is written out in **Documentation Update**. Do not start docs until the code steps are done.

**Example Test Cases:**

`scripts/worktree-check.ts`

```typescript
test("a single worktree can be cut from the fetched default branch, reused, and falls back with no origin", async () => {
  // seed a repo with origin, advance origin, leave local default stale
  // addWorktree(..., { base: "default" }) lands on the fetched commit
  // second addWorktree with reuse: true returns the same id
  // a repo with no origin still creates from HEAD
});

test("deleteCheckout refuses a path outside the worktrees folder", async () => {
  await assert.rejects(
    () => deleteCheckout(repo, repo, spawnGit, path.join(root, "worktrees")),
    (error: unknown) => error instanceof WorktreeError && error.code === "invalid_input",
  );
});

test("an in-place group needs no origin, uses the real checkouts as dirs, and Remove leaves the real files, branches and worktree list unchanged", async () => {
  // two repos with no origin
  // addInPlaceGroup(["api", "web"])
  // send, assert cwd is the container and dirs are the real paths
  // prompt matches /current checkouts/
  // fake GitRunner records args; removeWorktree; assert no call whose args include "worktree" and "remove"
  // real files and branches unchanged
});

test("the lock refuses overlapping claims and lets disjoint repos run together", async () => {
  // start an in-place chat that stays busy (beginSend that does not finish)
  // send to api -> conflict naming the in-place label
  // two in-place chats that share api refuse each other
  // api + web in place, and a send to an unrelated repo, both run
  // a worktree chat of api is not blocked by the api repo lock
});

test("cleanup keeps dirty or ahead copies and skips in-place records", async () => {
  // commitsAhead is 0 on a fresh default cut and > 0 after a commit
  // cleanupScan omits dirty, ahead, busy, and in-place
  // cleanup removes a clean idle empty worktree and keeps a dirty one
});
```

`scripts/implement-check.ts`

```typescript
test("the default config runs in the current checkout", () => {
  assert.equal(defaultImplementConfig().runIn, "current");
  assert.equal(ImplementConfigSchema.parse({ target: { kind: "repo", folder: null }, skill: null, template: "x" }).runIn, "current");
});

test("ticketBranch uses the key and a slug of the title", () => {
  assert.equal(ticketBranch({ key: "ABC-123", title: "Export the report as CSV" }), "feature/abc-123-export-the-report-as-csv");
  assert.equal(ticketBranch({ key: "ABC-123", title: "!!!" }), "feature/abc-123");
});
```

`scripts/custom-agents-check.ts`

- `run_group` accepts missing `branch` and still requires `repos` and `prompt`.
- `run_repo` passes `branch` when present.
- `remove_worktree` is absent without its callback, trims `worktree`, and refuses a user-made worktree.
- Agent chat tool list includes `remove_worktree`.
- Restart still allows `remove_worktree` on a `fromAgent` single worktree.

`scripts/tool-summary-check.ts`

```typescript
  assert.equal(delegateLabel("run_group", { repos: ["api", "web"], prompt: "secret" }), "api + web · current checkouts");
  assert.equal(delegateLabel("run_repo", { repo: "api", branch: "feature/x", prompt: "secret" }), "api · feature/x");
  assert.equal(delegateLabel("remove_worktree", { worktree: "wt_1a2b3c4d" }), "wt_1a2b3c4d");
```

`scripts/sidebar-check.ts`

```typescript
test("an in-place row is flagged, and lockedRepoNames lists its members while it is busy", () => {
  // inPlace row with members api, web, state streaming
  // sidebarRows(...).inPlace === true
  // lockedRepoNames includes api and web
});
```

`scripts/cursor-open-check.ts` or `scripts/custom-agents-check.ts`: a worktree id resolves through `manager.repoPath`, and a file inside that checkout is accepted when the extra owner is passed.

**Depends on:** Steps 1–8

## UI/UX Considerations

- Reuse `.dialog`, `.worktree-dialog`, `.dialog-back`, `label.check`, `.btn`, `.btn.primary`, `.btn.danger`, and `.notice`.
- **Run in new worktree** is a checkbox on New chat, off by default. It resets after a successful start.
- Single-repo dialog title: `<repo> is busy. Run this in a new worktree?` or `Run in a new worktree?`.
- Group dialog keeps the repo list. When a member is busy, the first line names that repo.
- Both dialogs say the branch is cut from `origin/<default>`, not from the current branch, and that the new checkout has no `node_modules`.
- Cancel keeps the New chat draft.
- In-place Remove confirm: `Close this chat? Your repos are not changed.`
- Cleanup dialog: checkboxes, empty chats checked, chats with history unchecked and marked `(has chat history)`. Empty scan: `No worktrees can be cleaned up.`
- Keyboard: dialogs already submit on Enter and close with Cancel. Focus the branch field when it is shown.
- A locked repo row gets no new badge in v1.
- Implement **Run in** uses the same radio pattern as **Send to**.

## Edge Cases

- Empty New chat text: existing notice. Step 4.
- One repo named `.`: still refused for groups and in-place. Step 2.
- Nine repos: existing notice, before any dialog. Step 4.
- Seven busy chats: existing cap, before any record. Steps 3, 4, 6.
- Fetch fails while creating from default: dialog stays open, error names the fetch. The user can Cancel and turn the toggle off. Steps 1, 4.
- No `origin` on a single default-base create: fall back to `HEAD`. Step 1.
- `reuse` finds a missing folder: drop the stale record and create. Step 1.
- Second Implement click on the same ticket: `reuse: true` reopens the same worktree. Step 5.
- In-place Remove while busy: `conflict`. Step 2.
- In-place Remove never calls `hasChanges` or `deleteCheckout`. Step 2.
- Missing real member folder: the in-place row is hidden, because `groupParents` fails first. Step 2.
- Double Send race: reservation refuses the second. Step 3.
- Worktree chat of `api` while the `api` repo chat runs: allowed. Step 3.
- `run_group` without `branch` while a member is locked: error, nothing created. Step 6.
- `run_repo` with `branch` after the worktree exists but send fails: error says the worktree stays open. Step 6.
- `remove_worktree` on a group id: `invalid_input`. Step 6.
- `remove_worktree` on a user-made worktree: refused. Step 6.
- Cleanup of a worktree with no stored `base` (old HEAD cut): not a candidate. Step 7.
- Cleanup while a listed worktree becomes busy: kept, with the busy sentence. Step 7.
- File link in a worktree chat: Step 8.
- Tool-started chat asks a question: parent row says it is waiting; the call still waits. Step 8.
- Branch name that exists on origin but not locally: preflight still misses it; push fails later. Unchanged.
- Custom agent editing the workspace folder directly: not locked. Accepted.
- `local.dirs` with a non-git `cwd`: manual check, both in-place and worktree group.

## Testing Checklist

- [x] `npm run typecheck` — passed
- [x] `npm run check:worktree` — passed. `worktrees.dir()` returns a real root, `insideDir` stays lexical, and the five older remove tests pass on this Mac.
- [x] `npm run check:agents` — passed: `run_group` with and without `branch`, `run_repo` with `branch`, `remove_worktree` ownership, restart, tool map, worktree file lookup
- [x] `npm run check:implement` — passed: `runIn` default, old config without `runIn`, `ticketBranch`
- [x] `npm run check:tools` — passed: `run_group` without branch, `run_repo` with branch, `remove_worktree`
- [x] `npm run check:sidebar` — passed: in-place row, `lockedRepoNames`
- [x] `npm run check:cursor` and `npm run check:markdown` — passed. Worktree id file lookup is in `check:agents`.
- [ ] Manual: New chat one free repo, toggle off, still sends in place
- [ ] Manual: New chat one busy repo offers a worktree; Cancel keeps the draft
- [ ] Manual: `@api @web` with both free opens an in-place chat and the agent can edit both real checkouts
- [ ] Manual: same message with the toggle on opens the group dialog and makes worktrees
- [ ] Manual: Implement with Run in New worktree fills New chat and the next Send opens a worktree
- [ ] Manual: Clean up worktrees lists only clean idle worktrees; Remove selected erases those chats and leaves branches
- [ ] Manual: in-place Remove leaves every real file and branch
- [ ] Manual: `local.dirs` loads rules and skills from each repo in both in-place and worktree group chats
- [ ] Manual: a file link in a worktree chat opens

## Files to Modify

- `src/main/git/worktrees.ts` — ✅ Step 1, 7; review follow-up restored lexical `insideDir`
- `src/main/store/worktree-store.ts` — ✅ Steps 1, 2; review follow-up returns a real `dir()`
- `src/shared/ipc.ts` — ✅ Steps 1, 2, 3, 7
- `src/main/chat/session-manager.ts` — ✅ Steps 1, 2, 3, 6, 7, 8; review follow-up shares the waiting watch
- `src/main/ipc.ts` — ✅ Steps 1, 2, 7, 8
- `src/main/chat/prompt.ts` — ✅ Step 2
- `src/renderer/state.ts` — ✅ Steps 2, 3, 4, 5
- `src/renderer/sidebar/RepoSidebar.tsx` — ✅ Step 2, 7
- `src/renderer/app/use-chat.ts` — ✅ Steps 3, 4, 5, 7; review follow-up owns cleanup scan and clean
- `src/renderer/chat/NewChat.tsx` — ✅ Step 4
- `src/renderer/chat/GroupWorktreeDialog.tsx` — ✅ Step 4, 8
- `src/renderer/chat/RunInWorktreeDialog.tsx` — ✅ Step 4 (new), 8
- `src/renderer/app/AppScreen.tsx` — ✅ Step 4, 7; review follow-up calls cleanup helpers
- `src/shared/implement.ts` — ✅ Steps 4, 5
- `src/renderer/implement/ImplementSettings.tsx` — ✅ Step 5
- `src/main/chat/custom-tools.ts` — ✅ Step 6
- `src/main/chat/agent-prompt.ts` — ✅ Step 6
- `src/main/chat/tool-summary.ts` — ✅ Step 6
- `src/renderer/chat/WorktreeCleanupDialog.tsx` — ✅ Step 7 (new)
- `src/main/markdown/read-repo-markdown.ts` — ✅ Step 8
- `src/main/cursor/cursor-open.ts` — ✅ Step 8
- `src/main/chat/chat-session.ts` — ✅ Step 8
- `scripts/worktree-check.ts` — ✅ Step 9; review follow-up shares gated sends, adds path tests, and covers the double-Send race
- `scripts/implement-check.ts` — ✅ Step 9
- `scripts/custom-agents-check.ts` — ✅ Step 9
- `scripts/tool-summary-check.ts` — ✅ Step 9
- `scripts/sidebar-check.ts` — ✅ Step 9
- `scripts/cursor-open-check.ts` — Step 9 (unchanged; the lookup test is in `custom-agents-check.ts`)
- `docs/decisions.md` — ✅ Step 9
- `docs/worktrees.md` — ✅ Step 9; review follow-up corrects `lockedRepoNames` and the window-code row
- `docs/ipc-contract.md` — ✅ Step 9; review follow-up adds `runIn` and `remove_worktree` on `chat.removed`
- `docs/custom-tools.md` — ✅ Step 9
- `docs/session-and-questions.md` — ✅ Step 9
- `docs/architecture.md` — ✅ Step 9
- `docs/ai-service.md` — ✅ Step 9
- `docs/README.md` — ✅ Step 9
- `README.md` — ✅ Step 9

## Implementation Order

1. Step 1
2. Step 2
3. Step 3
4. Step 4 (needs `branchFromText` in `implement.ts`)
5. Step 5
6. Step 6
7. Step 7
8. Step 8
9. Step 9, documentation last

Steps 5 and 7 can start after Step 4 and Step 2 respectively, but keep the order above so each step typechecks against the previous contract.

## Documentation Update

### ✅ Step 9: Update documentation

Landed: D-32, the named doc edits, and the README status sentences for in-place New chat, Implement **Run in**, and `remove_worktree`.

This change adds in-place multi-repo chats, a repo lock, opt-in worktrees, new IPC commands, new tools, and D-32. The docs below are wrong until they are updated.

**Affected documents**

| Document | What changes |
|----------|----------------|
| `docs/decisions.md` | ✅ Add D-32. Point D-5, D-23, D-30, and D-31 at it |
| `docs/worktrees.md` | ✅ In-place mode, lock, default-base single cut, cleanup, `deleteCheckout` guard |
| `docs/ipc-contract.md` | ✅ `add` options, `addInPlace`, `cleanupScan`, `cleanup`, `inPlace` on the row, `chatRoot` |
| `docs/custom-tools.md` | ✅ Optional `branch`, `remove_worktree`, in-place `run_group` |
| `docs/session-and-questions.md` | ✅ New chat default, lock, in-place Remove |
| `docs/architecture.md` | ✅ Worktree record row, Implement `runIn` |
| `docs/ai-service.md` | ✅ `run_group` / `run_repo` branch, `remove_worktree` |
| `docs/README.md` | ✅ Status sentence for New chat and worktrees |
| `README.md` | ✅ New chat, Implement Run in, agent tools |

**Edits**

`docs/decisions.md` (after D-31)

```markdown
### D-32: The current checkout is the default; a worktree is a per-run choice (accepted)

The default chat stays on the workspace repo folder (D-5). A New chat message that names two or more repos starts one in-place chat on those current checkouts, unless the user turns on **Run in new worktree** or a named repo is busy or locked. An in-place chat is a group record whose members point at the real checkouts. Its working folder is an empty container under `userData/worktrees/<id>/`. Remove closes that chat and never runs `git worktree remove`. A single worktree started from New chat, Implement, or `run_repo` with a branch is cut from the fetched default branch. The header **New worktree** button still cuts from `HEAD`. A send is refused when another repo chat or in-place chat is busy on the same real checkout. Worktree chats claim nothing. `run_group` without `branch` starts an in-place chat. `run_repo` with `branch` makes or reuses a single worktree. `remove_worktree` removes a single worktree `run_repo` made. Cleanup deletes a worktree only when it is idle, clean, and has no commits ahead of its recorded base. Nothing is deleted on a timer or when a run ends.

**Reason:** several chats can share a checkout only if the default is the current folder and a lock stops two writers. Isolation stays available when the user or the agent asks.

**Rejected:** a worktree for every multi-repo chat; a new chat-id kind for in-place chats; locking custom-agent workspace edits; deleting a worktree when its run ends; `--force`; deleting branches.

**Accepted trade-off:** in-place work can mix with the user's uncommitted changes. The prompt guard is advisory. A worktree has no `node_modules`. Creating from the default branch needs the network.

**See also:** D-23, D-30, D-31.
```

Add under D-5, D-23, D-30, and D-31: `**See also:** D-32.`

`docs/worktrees.md` — replace the opening "What a worktree is here" table with three kinds: single worktree, group worktree, in-place group. State that New chat uses in-place by default. Add sections for the lock, `base: "default"`, `removeInPlace`, and cleanup. Keep the rules that never change, and add: `deleteCheckout` refuses a path outside `worktrees.dir()`. Mark the `local.dirs` manual check as still open, now for both group modes.

`docs/ipc-contract.md`

- `flow:repos.list`: `inPlace` is optional and true for an in-place multi-repo chat.
- `flow:worktree.add`: optional `base` (`head` or `default`) and `reuse`.
- New `flow:worktree.addInPlace` `{ repos }` → `{ name, label }`. No fetch.
- New `flow:worktree.cleanupScan` and `flow:worktree.cleanup`.
- `flow:worktree.remove` on an in-place id closes the chat and does not touch the repos.
- `flow:cursor.openFile` and `flow:markdown.open`: a worktree id resolves to that chat's checkout, and a file inside that checkout may open.

`docs/custom-tools.md` — `run_group` arguments `repos`, `prompt`, optional `branch`. Without `branch`, in-place. `run_repo` optional `branch`. New `remove_worktree`. Update the tool table, prompt table, `delegateLabel`, and checks.

`docs/session-and-questions.md` — New chat with several repos starts in place unless the toggle is on or a repo is busy. A busy single repo offers a worktree. The lock can refuse a send. In-place Remove does not delete checkouts.

`docs/architecture.md` — worktree records may be in-place; Implement config includes `runIn`.

`docs/ai-service.md` and `docs/README.md` and `README.md` — replace "names several repos and opens a group of worktrees" with the in-place default and the worktree toggle. Mention Implement **Run in** and `remove_worktree`.

**Not affected as a new document:** no new file under `docs/`. `docs/dependency-graph.md` and `docs/project-graph.md` stay unless a new import edge appears; `session-manager.ts` already imports `worktrees.ts` and `worktree-store.ts`.

## Review fixes

Marked changes from the last review pass:

- Concern 1: cleanup scan and clean live in `use-chat.ts` (`scanCleanup`, `cleanSelected`) and use `stateRef.current`. `AppScreen` calls those helpers. Leave-after-remove is shared with Remove, and the repo list is fetched once.
- Concern 2: `makeManager` takes optional `createAgents`. `holdSends` holds and releases gated sends for the lock and cleanup tests.
- Concern 3: `worktree-store.dir()` returns the real worktrees root. `insideDir` uses `path.resolve` only. Direct tests cover a symlinked root, a symlink escape, and a missing dest.
- Concern 4: `docs/ipc-contract.md` implement get/save rows include `runIn`.
- Concern 5: `chat.removed` names `remove_worktree` and its worktree id.
- Nit 1: `lockedRepoNames` lists repos an in-place chat holds.
- Nit 2: window code lists `RunInWorktreeDialog.tsx`, `WorktreeCleanupDialog.tsx`, and **Clean up worktrees**.
- Nit 3: the in-place Remove test title matches the files, branches, and worktree list checks.
- Nit 4: `runGroupChat` drops the dead `callerName === undefined` checks. The waiting watch is one local helper.
- Nit 5: a missing real member folder hides the in-place row.
- Nit 6: a failed cleanup scan shows a banner or a home notice.
- Nit 7: the lock test fires two sends without awaiting between them and asserts the second is refused.
