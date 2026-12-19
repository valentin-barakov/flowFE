---
name: Multi-repo worktree chat (detailed)
overview: "Detailed implementation plan for starting one chat across several repos. A New chat message with @a @b opens a branch-name dialog, creates one git worktree per repo on a shared new branch cut from each repo's freshly fetched default branch, lays them out under one group folder, and runs one agent whose workspace is all of them. High-level plan: ~/.cursor/plans/multi-repo_worktree_chat_e32fb359.plan.md"
todos:
  - id: mention
    content: "Step 1: parseMention returns repos[] and strips every mention; update check:mentions"
    status: completed
  - id: git
    content: "Step 2: defaultBranch, preflightFromDefault, createFromDefault, deleteBranch, hasChanges, fetch timeout"
    status: completed
  - id: store
    content: "Step 3: members on WorktreeRecord and a replace method on the store"
    status: completed
  - id: ipc
    content: "Step 4: flow:worktree.addGroup, members on RepoListItem, main handler"
    status: completed
  - id: prompt
    content: "Step 5: groupLines in prompt.ts"
    status: completed
  - id: agent
    content: "Step 6: dirs through RepoSession, agents.ensure, agentOptions, the reuse check, and side agents"
    status: completed
  - id: manager
    content: "Step 7: addWorktreeGroup, group resolve, repos row, group remove, rollback in session-manager.ts"
    status: completed
  - id: renderer
    content: "Steps 8-11: groupPrompt state, GroupWorktreeDialog, sendHome and startGroup, header and sidebar"
    status: completed
  - id: verify
    content: "Steps 12-13: tests for git helpers, manager, agent options, sidebar; update docs"
    status: completed
isProject: false
---

# Multi-repo worktree chat (detailed)

## How it works

Today the New chat screen sends one message to one repo. If the message names two repos (`@api @web fix the login`), the screen answers "One repo per message." and does nothing.

This change lets the message name several repos. Mango then makes a throwaway copy of each repo on a new branch, puts the copies side by side in one folder, and starts one chat whose agent can read and edit all of them. The user's own checkouts are never touched.

### Start a group chat

1. The user types `@api @web fix the login` on New chat and presses Send.
2. With two or more known repos in the message, the screen opens a small dialog that asks for one branch name. With one repo, nothing changes: the message goes to that repo's chat as it does today.
3. The user types `feature/login` and presses Create.
4. Mango checks every repo first: it is a git repo, it has an `origin`, it has a default branch, and the branch name is free. If any repo fails, nothing is created and the dialog shows which repo failed and why.
5. Mango fetches `origin` in each repo, then makes a copy (a git worktree) on the new branch, starting at that repo's freshly fetched default branch. The branch is the same as "checkout the default branch, pull, then branch", but it works even when the user's checkout is dirty or on another branch.
6. If any copy fails, the copies that already succeeded are removed, and so are their new branches. The user gets the failing repo's message and the dialog stays open.
7. When every copy exists, a new row appears in the left menu, labelled like `api + web · feature/login`. The chat opens and the message text (without the `@` names) is sent into it.

```mermaid
flowchart TD
    Draft["New chat: @api @web text"] --> Parse[Parse mentions]
    Parse -->|one repo| Existing[Send to that repo chat, as today]
    Parse -->|two or more| Dialog[Dialog asks for a branch name]
    Dialog --> Preflight[Check every repo]
    Preflight -->|a repo fails| Show[Show which repo and why, create nothing]
    Preflight -->|all pass| Create[Fetch origin and add a worktree in each repo]
    Create -->|any copy fails| Rollback[Remove the copies and new branches that were made]
    Rollback --> Show
    Create -->|all succeed| Row[Save the group and add one left-menu row]
    Row --> Open[Open the chat and send the text]
```

### What the agent sees

The agent's working folder is a new folder with one subfolder per repo (`api/`, `web/`). Each subfolder is a real git worktree. That working folder is not a git repo itself, so the agent is told to run git commands inside a repo folder. Each repo's own rules and skills still load, because the agent is given every repo folder as part of its workspace.

### Remove a group

1. The user presses Remove on the group row and confirms.
2. Mango refuses while the chat is running.
3. Mango checks every repo copy for uncommitted changes. If any has them, nothing is removed and the message names those repos.
4. Otherwise Mango removes each copy and then the group folder. The new branches and their commits stay in each repo, as they do for a single worktree.

```mermaid
sequenceDiagram
    actor User
    participant Menu as Left menu
    participant Main as SessionManager
    participant Git as git
    User->>Menu: Remove group, confirm
    Menu->>Main: flow:worktree.remove
    Main->>Git: status in each copy
    Git-->>Main: clean or dirty
    Main-->>Menu: refuse and name dirty repos, or continue
    Main->>Git: worktree remove, one per repo
    Main->>Main: drop the record and the empty group folder
    Main-->>Menu: ok
```

### Before and after

Before: one chat is bound to one folder. `@a @b` is refused.

After: a chat can be bound to a group folder that holds several repo copies. Every other chat (repo, single worktree, custom agent, builder) behaves as before.

## Overview

Add a group worktree chat. A group is one chat, one left-menu row, one id (`wt_` plus 8 hex characters, the same shape as a single worktree), and one record in `worktrees.json` that carries a `members` list. The window never sees a path.

In scope:

- `parseMention` returns several repos, and the dialog that asks for one branch.
- Git helpers: default branch detection, preflight, fetch plus worktree add from `origin/<default>`, branch delete, and a "has uncommitted changes" check.
- A new command `flow:worktree.addGroup`, and an optional `members` list on each repo row.
- Session manager support: create with rollback, resolve to a working folder plus extra folders, list, and remove.
- Agent support: pass the extra folders to the SDK (`local.dirs`) for the chat agent and for architect and reviewer side agents.
- A prompt block that describes the layout.
- Sidebar and header details, tests, and docs.

Out of scope:

- Adding a repo to an existing group, or making a group from a single repo.
- Picking an existing branch, or a base branch other than the default branch.
- A worktree on a group (the header **New worktree** button is hidden for a group chat).
- Deleting the new branches on remove, `--force` on a dirty copy, and installing dependencies.
- Calling a group chat from `run_repo` or `ask_agent`. Worktree ids are already refused there.
- Pushing, or opening pull requests.

## Pros / Cons

**Pros**

- One chat can change an API repo and its web client together, and the agent sees both.
- The user's main checkouts are untouched, even if dirty or on another branch.
- The branch starts from the remote default branch, so it is up to date and does not depend on the local default branch being current.
- Reuses the worktree machinery: record store, `wt_` ids, `deleteCheckout`, chat file keyed by the group folder's real path, the 7-agent cap, and the rules dirty marker.
- Preflight and rollback keep a failure from leaving half a group on disk.

**Cons**

- Creating a group needs the network (a fetch per repo) and an `origin` remote in every repo. It fails closed instead of branching from a stale local ref.
- Each copy is a full checkout without `node_modules`, and a group multiplies that.
- A group has a different shape from a single worktree (`parent` is null, `members` is set). Every place that reads a worktree row must be checked for that.
- The SDK's multi-folder behavior (`local.dirs`) is relied on and has not been exercised in this app yet. See Open Questions.
- If a group's folder or one of its copies is deleted outside the app, the whole record is dropped and the other copies stay on disk, the same trade-off as a single worktree.

**Rejected**

- Making `parent` the first member, so existing sidebar code keeps working. A group always has two or more repos, so the menu is already visible and no parent needs pinning. A first-member parent would pin one repo for no reason.
- Branching from the local default branch after `git pull` in the user's checkout. It touches checkouts that may be dirty.
- Removing copies one by one and keeping whatever is left on a dirty copy as the main path. It leaves a half-removed group. The plan checks every copy first, and only falls back to partial removal if git fails mid-way.

## Pseudocode

```text
Mention parsing (shared/mention.ts)
  hits = every @name in the text that matches a known repo, in order
  repos = unique names from hits, in mention order
  if repos is empty: fail with "none"
  text = the text with every hit removed, one space collapsed where both sides were spaces, trimmed

Send from New chat (use-chat.ts sendHome)
  parsed = parseMention(draft, workspace repo names)
  if not ok, or text empty: show a notice, stop
  if parsed.repos has one name: existing single-repo send
  else:
    if more than GROUP_MAX_REPOS: notice, stop
    if the busy cap is reached: notice, stop
    open the group dialog with { repos, text }

Dialog create(branch) (use-chat.ts startGroup)
  result = invoke flow:worktree.addGroup { repos, branch }
  if error: return the message to the dialog
  close the dialog, clear the draft
  refresh the repo list, open the new chat, send text into it
  return null

addWorktreeGroup(names, branch) (session-manager.ts)
  require 2..8 unique names, each a scanned repo and not "."
  plans = for each repo in parallel:
            preflight(repo, branch)       // git repo, origin, default branch, branch free
            on error: throw it with the repo name in front
  id = fresh wt_ id; groupDir = worktrees.dir()/id; mkdir groupDir
  for each plan in parallel:
    fetch origin <base>
    git worktree add --no-track -b branch groupDir/<repoName> origin/<base>
    remember it as made
  if any failed:
    for each made: remove the checkout, then delete the branch    // branch only if this call made it
    rmdir groupDir (only if empty)
    throw the first failure with the repo name in front
  realGroup = realpath(groupDir)
  save record { id, branch, path: realGroup, parentName/parentPath: first repo,
                members: [{ parentName, parentPath, base, path: realGroup/<repoName> }] }
  if save fails: undo as above, throw
  return { name: id, label: "a + b · branch" }

resolve(id) for a group record
  every member's parent repo must still be in the workspace, else not_found
  if the group folder or any member folder is gone: drop the record, not_found
  return { name: id, path: groupDir, group: layout }       // layout has folder, branch, members

sessionFor(id) for a group
  createRepoSession(... dirs: member folders, shared: groupLines(layout) + workspace shared lines)
  session sends agents.ensure({ cwd: groupDir, dirs })

agents.ensure
  reuse the open agent only when cwd and dirs both match
  options.local = { cwd, dirs (only when not empty), settingSources, customTools }

removeWorktree(id) for a group
  refuse if busy
  for each member folder that exists: if git status is not clean, remember its repo name
  if any dirty: conflict naming them; change nothing
  dispose the live session
  for each member: git worktree remove (no force)
    on failure: save the members that are left, throw with the repo name
  rmdir the group folder (never recursive)
  drop the record and clear the chat file
```

## Current State Analysis

**Exists**

- ✅ `parseMention` returns one `repo` and fails with `"many"` for two (`src/shared/mention.ts`). `textWithoutMention` removes one hit.
- ✅ `src/main/git/worktrees.ts`: `spawnGit` (30 s kill, no shell), `GitRunner`, `WorktreeError`, `assertGitRepo`, `listLocalBranches`, `createCheckout`, `deleteCheckout`, `addFailure`.
- ✅ `src/main/store/worktree-store.ts`: `RecordSchema` with `id`, `parentName`, `parentPath`, `branch`, `path`, and `add`, `get`, `list`, `remove`.
- ✅ `src/main/chat/session-manager.ts`: `resolve`, `parentOf`, `repos`, `addWorktree`, `removeWorktree`, `branches`, `sessionFor`, `freshId`, `isDirectory`, `asSession`, `repoLabel`, `worktreeLabel`. `repoPath` is what rules, markdown, and Open in Cursor already use.
- ✅ `src/shared/ipc.ts`: `WORKTREE_ID`, `isWorktreeId`, `BranchNameSchema`, `RepoListItemSchema` (`label`, `worktree`, `parent`), and the `flow:worktree.*` commands.
- ✅ `src/main/chat/agent-service.ts`: `ensure` reuses the open agent when `holder.cwd === input.cwd`. `agentOptions` and `runSideAgent` pass only `cwd` to `local`.
- ✅ The SDK's `LocalAgentOptions.dirs?: string[]` (`node_modules/@cursor/sdk/dist/esm/options.d.ts`): merged with `cwd`, project rules and skills load from every path.
- ✅ `src/main/instructions/instruction-scope.ts`: `markWorkspaceDirty` marks `manager.repoPath(row.name)` for every non-agent row, so a group folder is marked like any worktree.
- ✅ `src/renderer/state.ts`: `workspaceRepos` filters `worktree` rows out of the mention list. `sidebarRows` pins `worktree` rows. `sidebarVisible` is true for any `worktree` row.
- ✅ `src/renderer/chat/WorktreeDialog.tsx`, the `.worktree-dialog` and `.branch-list` styles, and `useChat.addWorktree` as models for the new dialog and flow.
- ✅ `scripts/worktree-check.ts` with git helpers and a session-manager test on a temp repo.

**Missing**

- ✅ Multi-repo parse result and stripping of every mention. COMPLETED in Step 1.
- ✅ `defaultBranch`, preflight, `createFromDefault`, `deleteBranch`, `hasChanges`, and a per-call git timeout. COMPLETED in Step 2.
- ✅ `members` in the record schema, and a way to update a record. COMPLETED in Step 3.
- ✅ `flow:worktree.addGroup` and `members` on `RepoListItem`. COMPLETED in Step 4.
- ✅ Group create with rollback, group resolve, group row, and group remove in the session manager. COMPLETED in Step 7.
- ✅ `dirs` in `EnsureInput`, `RepoSessionOptions`, the reuse check, `agentOptions`, and `runSideAgent`. COMPLETED in Step 6.
- ✅ The prompt block for the group layout. COMPLETED in Step 5.
- ✅ `groupPrompt` state, `GroupWorktreeDialog`, `startGroup`, and the sidebar and header changes. COMPLETED in Step 11.

## Implementation Steps

### ✅ Step 1: Parse several mentions

`parseMention` now returns unique `repos` in mention order, strips every matched `@` hit, and `scripts/mention-check.ts` covers two repos, a duplicate, and the popup after a finished mention.

**File**: `src/shared/mention.ts`

**Changes**:
- `ParsedMention` success carries `repos: string[]` (unique, in mention order). The `"many"` reason is removed.
- `textWithoutMention` becomes `textWithoutMentions` and removes every matched hit, from the last to the first so earlier indexes stay valid. Trim once at the end.

**Code Location**: the `ParsedMention` type, `parseMention`, and `textWithoutMention`.

**Example Implementation**:

```typescript
export type ParsedMention =
  | { ok: true; repos: string[]; text: string }
  | { ok: false; reason: "none" };

export function parseMention(text: string, repos: readonly string[]): ParsedMention {
  const known = new Set(repos);
  const matched = findMentions(text).filter((hit) => known.has(hit.name));
  const names = [...new Set(matched.map((hit) => hit.name))];
  if (names.length === 0) return { ok: false, reason: "none" };
  return { ok: true, repos: names, text: textWithoutMentions(text, matched) };
}

function textWithoutMentions(text: string, hits: readonly MentionHit[]): string {
  let rest = text;
  // Last hit first, so the start and end of the earlier hits still point at the right characters.
  for (const hit of [...hits].reverse()) rest = withoutHit(rest, hit);
  return rest.trim();
}

function withoutHit(text: string, hit: MentionHit): string {
  const before = text.slice(0, hit.start);
  const after = text.slice(hit.end);
  const left = before.at(-1);
  const right = after[0];
  const bothSpaceOrTab = (left === " " || left === "\t") && (right === " " || right === "\t");
  return bothSpaceOrTab ? `${before.slice(0, -1)}${after}` : `${before}${after}`;
}
```

**File**: `scripts/mention-check.ts`

**Changes**:
- Existing success cases use `repos: ["api"]` instead of `repo: "api"` (the first test, the mid-sentence test, and the indented multi-line test).
- Replace "two different repos are refused" and the duplicate test. Add a test for the second mention popup.

**Code Location**: the test named "two different repos are refused", "the same repo named twice is one target", and a new test at the end.

**Example Test Cases**:

```typescript
test("two different repos are both targets and both mentions are removed", () => {
  assert.deepEqual(parseMention("@api @web fix the build", repos), {
    ok: true,
    repos: ["api", "web"],
    text: "fix the build",
  });
  assert.deepEqual(parseMention("@api and @web", repos), { ok: true, repos: ["api", "web"], text: "and" });
  assert.deepEqual(parseMention("compare @web with @api now", repos), {
    ok: true,
    repos: ["web", "api"],
    text: "compare with now",
  });
});

test("the same repo named twice is one target and both mentions are removed", () => {
  assert.deepEqual(parseMention("@api then @api again", repos), { ok: true, repos: ["api"], text: "then again" });
});

test("the open query works after a finished mention", () => {
  assert.deepEqual(mentionQuery("@api @we", 8), { start: 5, query: "we" });
});
```

**Depends on**: none

### ✅ Step 2: Git helpers for a branch from the default branch

`worktrees.ts` now takes an optional git timeout, sets `GIT_TERMINAL_PROMPT=0`, and exports `defaultBranch`, `preflightFromDefault`, `createFromDefault`, `deleteBranch`, and `hasChanges`.

Review fix: `spawnGit` now sets `LC_ALL=C`. `createFromDefault` snapshots `refs/heads/<branch>` with `rev-parse --verify` immediately before `worktree add`, and deletes the branch on failure only when that snapshot showed it absent. A branch conflict from this path now says "That branch already exists."

**File**: `src/main/git/worktrees.ts`

**Changes**:
- `GitRunner` and `spawnGit` take an optional third argument `{ timeoutMs }`. Existing callers do not change.
- `spawnGit` sets `GIT_TERMINAL_PROMPT=0` so a fetch that needs a password fails instead of hanging.
- Add `defaultBranch`, `preflightFromDefault`, `createFromDefault`, `deleteBranch`, and `hasChanges`.
- Messages are fixed sentences, like the rest of the file. Git's own stderr is never returned, because a remote URL in it can hold a token.

**Code Location**: the constants and types at the top, `spawnGit`, and new exports after `deleteCheckout`.

**Example Implementation**:

```typescript
const GIT_TIMEOUT_MS = 30_000;
const FETCH_TIMEOUT_MS = 120_000;
const OUTPUT_CAP = 16_000;

export type GitResult = { code: number; stdout: string; stderr: string };
export type GitOptions = { timeoutMs?: number };
export type GitRunner = (args: string[], cwd: string, options?: GitOptions) => Promise<GitResult>;
```

```typescript
export function spawnGit(args: string[], cwd: string, options: GitOptions = {}): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    // ...unchanged until the timer...
    const timer = setTimeout(() => child.kill(), options.timeoutMs ?? GIT_TIMEOUT_MS);
    // ...unchanged...
  });
}
```

```typescript
/** The branch `origin/HEAD` points at, else `main`, else `master`. Reads local refs only. */
export async function defaultBranch(repoPath: string, run: GitRunner = spawnGit): Promise<string> {
  const head = await run(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], repoPath);
  const prefix = "origin/";
  const named = head.stdout.trim();
  if (head.code === 0 && named.startsWith(prefix) && named.length > prefix.length) return named.slice(prefix.length);
  for (const candidate of ["main", "master"]) {
    const found = await run(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${candidate}`], repoPath);
    if (found.code === 0) return candidate;
  }
  throw new WorktreeError("not_found", "No default branch was found on origin.");
}

/** Everything that can be checked before anything is created. Returns the base branch to cut from. */
export async function preflightFromDefault(input: {
  repoPath: string;
  branch: string;
  run?: GitRunner;
}): Promise<{ base: string }> {
  const run = input.run ?? spawnGit;
  await assertGitRepo(input.repoPath, run);
  // Not `--branch`: that form also accepts `@{-1}`, which names another branch.
  const format = await run(["check-ref-format", `refs/heads/${input.branch}`], input.repoPath);
  if (format.code !== 0) throw new WorktreeError("invalid_input", "That branch name is not valid.");
  const origin = await run(["remote", "get-url", "origin"], input.repoPath);
  if (origin.code !== 0) throw new WorktreeError("not_ready", "There is no origin remote.");
  const base = await defaultBranch(input.repoPath, run);
  const taken = await run(["rev-parse", "--verify", "--quiet", `refs/heads/${input.branch}`], input.repoPath);
  if (taken.code === 0) throw new WorktreeError("conflict", "That branch already exists.");
  return { base };
}

/** Fetches `origin/<base>`, then adds a worktree on a new branch that starts there and does not track it. */
export async function createFromDefault(input: {
  repoPath: string;
  branch: string;
  base: string;
  dest: string;
  run?: GitRunner;
}): Promise<void> {
  const run = input.run ?? spawnGit;
  const remoteRef = `refs/remotes/origin/${input.base}`;
  const fetched = await run(
    ["fetch", "origin", `+refs/heads/${input.base}:${remoteRef}`],
    input.repoPath,
    { timeoutMs: FETCH_TIMEOUT_MS },
  );
  if (fetched.code !== 0) throw new WorktreeError("io_error", "Could not fetch origin. Check the connection and try again.");
  const added = await run(
    ["worktree", "add", "--no-track", "-b", input.branch, input.dest, remoteRef],
    input.repoPath,
  );
  if (added.code === 0) return;
  // Git can leave the new branch behind. A branch that already existed is not ours to delete.
  if (!added.stderr.includes("already exists")) {
    await deleteBranch(input.repoPath, input.branch, run).catch(() => undefined);
  }
  throw addFailure(added.stderr);
}

/** Used only to roll back a branch this flow just created. */
export async function deleteBranch(repoPath: string, branch: string, run: GitRunner = spawnGit): Promise<void> {
  const removed = await run(["branch", "-D", branch], repoPath);
  if (removed.code !== 0) throw new WorktreeError("io_error", "The branch could not be deleted.");
}

/** True when the checkout has modified or untracked files, the same test `git worktree remove` applies. */
export async function hasChanges(dest: string, run: GitRunner = spawnGit): Promise<boolean> {
  const status = await run(["status", "--porcelain"], dest);
  if (status.code !== 0) throw new WorktreeError("io_error", "The worktree status could not be read.");
  return status.stdout.trim() !== "";
}
```

**Depends on**: none

### ✅ Step 3: Store the members of a group

`worktree-store.ts` now stores optional `members` on a record and has `replace` to rewrite one stored record.

**File**: `src/main/store/worktree-store.ts`

**Changes**:
- `RecordSchema` gets an optional `members` array. Old records stay valid.
- A group record: `path` is the group folder, `parentName` and `parentPath` are the first member's, `branch` is the shared branch.
- Each member keeps its parent repo, its base branch (the prompt shows it), and its folder.
- `members` allows one entry, because removing one repo from a group on a failed remove can leave one. Two or more is enforced when a group is created.
- New `replace(record)` rewrites one record, used for a partial remove.

**Code Location**: `RecordSchema`, the `WorktreeStore` type, and the returned object.

**Example Implementation**:

```typescript
const MemberSchema = z.object({
  parentName: z.string().min(1),
  parentPath: z.string().min(1),
  /** The default branch the copy was cut from, without `origin/`. */
  base: z.string().min(1),
  path: z.string().min(1),
});

export type WorktreeMember = z.infer<typeof MemberSchema>;

const RecordSchema = z.object({
  id: z.string().regex(/^wt_[0-9a-f]{8}$/),
  parentName: z.string().min(1),
  parentPath: z.string().min(1),
  branch: z.string().min(1),
  path: z.string().min(1),
  /** Present for a group chat. `path` is then the group folder. */
  members: z.array(MemberSchema).min(1).max(8).optional(),
});
```

```typescript
export type WorktreeStore = {
  dir(): string;
  list(): WorktreeRecord[];
  get(id: string): WorktreeRecord | null;
  add(record: WorktreeRecord): void;
  /** Rewrites a record that is already stored. Throws when the id is unknown. */
  replace(record: WorktreeRecord): void;
  remove(id: string): void;
};
```

```typescript
  function replace(record: WorktreeRecord): void {
    const checked = RecordSchema.parse(record);
    const records = read();
    const index = records.findIndex((row) => row.id === checked.id);
    if (index === -1) throw new Error("That worktree id is unknown.");
    records[index] = checked;
    write(records);
  }

  return { dir: () => directory, list, get, add, replace, remove };
```

**Depends on**: none

### ✅ Step 4: IPC contract and handler

`ipc.ts` exports `GROUP_MIN_REPOS`/`GROUP_MAX_REPOS`, `members` on `RepoListItem`, and `flow:worktree.addGroup`; the main handler calls `manager.addWorktreeGroup` (added in Step 7).

**File**: `src/shared/ipc.ts`

**Changes**:
- Export `GROUP_MIN_REPOS` and `GROUP_MAX_REPOS`.
- `RepoListItemSchema` gets optional `members` (repo names). A group row is `worktree: true`, `parent: null`, `members` set.
- New command `flow:worktree.addGroup`. Its input refuses duplicates and `"."`.

**Code Location**: next to `WORKTREE_ID`, in `RepoListItemSchema`, and after `flow:worktree.add` in the command map.

**Example Implementation**:

```typescript
/** A group chat covers this many repos, at least and at most. */
export const GROUP_MIN_REPOS = 2;
export const GROUP_MAX_REPOS = 8;
```

```typescript
  /** True when this row is a git worktree chat, not a workspace folder. A group chat is a worktree row too. */
  worktree: z.boolean(),
  /** Workspace repo name this worktree was cut from. Null for a workspace repo and for a group chat. */
  parent: z.string().min(1).max(255).nullable(),
  /** Present only on a group chat: the repos it covers, in the order they were mentioned. */
  members: z.array(RepoNameSchema).min(1).max(GROUP_MAX_REPOS).optional(),
```

```typescript
  "flow:worktree.addGroup": {
    input: z
      .object({
        repos: z
          .array(RepoNameSchema)
          .min(GROUP_MIN_REPOS)
          .max(GROUP_MAX_REPOS)
          .refine((names) => new Set(names).size === names.length && !names.includes("."), "Pick each repo once"),
        branch: BranchNameSchema,
      })
      .strict(),
    output: z.object({ name: RepoNameSchema, label: z.string().min(1).max(300) }),
  },
```

**File**: `src/main/ipc.ts`

**Changes**:
- Handle the new channel next to `flow:worktree.add`.

**Code Location**: the `switch`, after the `flow:worktree.add` case.

**Example Implementation**:

```typescript
    case "flow:worktree.addGroup": {
      const body = input as InputOf<"flow:worktree.addGroup">;
      return manager.addWorktreeGroup(body.repos, body.branch) as Promise<OutputOf<C>>;
    }
```

**Depends on**: none (Step 7 provides `addWorktreeGroup` on the manager. Do not run typecheck on the whole tree until Step 7 is in.)

### ✅ Step 5: Describe the group layout in the prompt

`prompt.ts` now exports `GroupLayout` and `groupLines`. `buildPrompt` is unchanged; the session manager will add these lines through `shared` in Step 7.

**File**: `src/main/chat/prompt.ts`

**Changes**:
- New `GroupLayout` type and `groupLines`. The session manager adds these lines through the existing `shared` option. `buildPrompt` does not change.

**Code Location**: after `seedLines`.

**Example Implementation**:

```typescript
export type GroupLayout = {
  /** The chat's working directory. It holds one folder per repo and is not a git repo. */
  folder: string;
  branch: string;
  members: { name: string; dir: string; base: string }[];
};

/** For a group chat: where each repo is, which branch it is on, and where git works. */
export function groupLines(group: GroupLayout): string[] {
  return [
    `This chat works in ${group.members.length} repos at once. Each is a separate git worktree on the new branch "${group.branch}". The working directory ${group.folder} is not a git repo, so run git commands inside a repo folder. Each repo has its own history and its own commits.`,
    ...group.members.map((member) => `- ${member.name}: ${member.dir} (cut from origin/${member.base})`),
    "",
  ];
}
```

**Depends on**: none

### ✅ Step 6: Pass the group folders to the agent

`agent-service.ts` now takes optional `dirs`, reuses the open agent only when `cwd` and `dirs` both match, and sets `local.dirs` for the chat agent and side agents. `chat-session.ts` forwards `RepoSessionOptions.dirs` to `agents.ensure`. `sessionFor` still does not pass `dirs`; Step 7 does that.

**File**: `src/main/chat/agent-service.ts`

**Changes**:
- `EnsureInput.dirs?: readonly string[]`.
- The open agent is reused only when `cwd` and `dirs` both match (`sameDirs`).
- `agentOptions` sets `local.dirs` only when there are folders. Side agents (architect, reviewer) get the same folders, so they can read every repo.
- `holder` and `sideContext` remember `dirs`.

**Code Location**: `EnsureInput`, the `holder` and `sideContext` declarations, `ensure`, `beginSend`, `runSideAgent`, and `agentOptions`.

**Example Implementation**:

```typescript
type EnsureInput = {
  apiKey: string;
  modelId: string;
  cwd: string;
  /** Extra workspace folders for a group chat. `cwd` is their parent. Absent for every other chat. */
  dirs?: readonly string[];
  agentId: string | null;
  // ...unchanged...
};
```

```typescript
  let holder: {
    agent: { agentId: string; send: SendFn; [Symbol.asyncDispose](): Promise<void> };
    cwd: string;
    dirs: readonly string[];
  } | null = null;
  // ...
  let sideContext: { apiKey: string; cwd: string; dirs: readonly string[]; onSide: ((event: SideUpdate) => void) | null } | null = null;
```

```typescript
  async function ensure(input: EnsureInput): Promise<{ agentId: string; restored: boolean }> {
    const seen = epoch;
    const dirs = input.dirs ?? [];
    sideContext = { apiKey: input.apiKey, cwd: input.cwd, dirs, onSide: null };
    if (!input.fresh && holder && holder.cwd === input.cwd && sameDirs(holder.dirs, dirs)) {
      return { agentId: holder.agent.agentId, restored: false };
    }
    // ...unchanged...
        holder = { agent, cwd: input.cwd, dirs };   // in the resume branch
    // ...unchanged...
    holder = { agent, cwd: input.cwd, dirs };       // after Agent.create
```

```typescript
    sideContext = { apiKey: input.apiKey, cwd: current.cwd, dirs: current.dirs, onSide: input.onSide };   // in beginSend
```

```typescript
        local: { cwd: ctx.cwd, ...dirsOption(ctx.dirs), settingSources: ["project", "user"] },   // in runSideAgent
```

```typescript
export function sameDirs(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((dir, index) => dir === b[index]);
}

function dirsOption(dirs: readonly string[] | undefined): { dirs?: string[] } {
  return dirs === undefined || dirs.length === 0 ? {} : { dirs: [...dirs] };
}
```

```typescript
    local: { cwd: input.cwd, ...dirsOption(input.dirs), settingSources, customTools: customTools(ask, runSide, delegates) },   // in agentOptions
```

**File**: `src/main/chat/chat-session.ts`

**Changes**:
- `RepoSessionOptions.dirs?: readonly string[]`, forwarded to `agents.ensure`.

**Code Location**: `RepoSessionOptions` and the `agents.ensure({...})` call in `send`.

**Example Implementation**:

```typescript
export type RepoSessionOptions = {
  repoName: string;
  repoPath: string;
  /** Extra workspace folders, for a group chat. `repoPath` stays the working directory. */
  dirs?: readonly string[];
  // ...unchanged...
};
```

```typescript
      const ensured = await agents.ensure({
        apiKey: key,
        modelId,
        cwd: repoPath,
        ...(options.dirs === undefined ? {} : { dirs: options.dirs }),
        agentId: fresh ? null : prior.agentId,
        fresh,
        mode,
      });
```

**Depends on**: none

### ✅ Step 7: Create, resolve, list, and remove a group

`session-manager.ts` now has `addWorktreeGroup` with preflight and rollback, group `resolve`/`repos`/`removeWorktree`, `parentOf` refusing a group, and `sessionFor` passing `dirs` and `groupLines`.

Review fix: group Remove re-checks `isBusy()` after the dirty scan and refuses a second concurrent Remove. The first create failure is found with `findIndex`. Member parents are zipped with the record, and a partial remove keeps `members.slice(index + 1)`. Parent lookup, session dispose, and `EMPTY_CHAT` are shared helpers.

Review fix: a second concurrent Remove, refused because that id is already in the removing set, now says "That worktree is already being removed."

**File**: `src/main/chat/session-manager.ts`

**Changes**:
- New manager method `addWorktreeGroup(repos, branch)`.
- `resolve` returns a `group` layout for a group record. A group whose parent repos are not all in the workspace is `not_found`. A group whose folder or any member folder is gone is dropped and returns `not_found`.
- `repos()` emits one row per group, with `members`.
- `removeWorktree` handles a group: busy check, dirty check on every copy, dispose, remove each copy, remove the empty group folder, drop the record.
- `parentOf` refuses a group (so `branches` and the single `addWorktree` do not run on it).
- `sessionFor` passes `dirs` and the layout lines.

**Code Location**: imports and the `SessionManager` type; helpers near `parentOf`; `resolve`, `repos`, `sessionFor`, `removeWorktree`; the returned object.

**Example Implementation**:

Imports and types:

```typescript
import { mkdirSync, realpathSync, rmdirSync, statSync } from "node:fs";
import { GROUP_MIN_REPOS, /* ...existing names... */ } from "../../shared/ipc.js";
import { groupLines, type GroupLayout } from "./prompt.js";
import {
  WorktreeError,
  createCheckout,
  createFromDefault,
  deleteBranch,
  deleteCheckout,
  hasChanges,
  listLocalBranches,
  preflightFromDefault,
} from "../git/worktrees.js";
import type { WorktreeMember, WorktreeRecord, WorktreeStore } from "../store/worktree-store.js";
```

```typescript
  /** Creates one worktree per repo on a new branch cut from each repo's fetched default branch. Fails with nothing left behind. */
  addWorktreeGroup(repos: string[], branch: string): Promise<{ name: string; label: string }>;
```

```typescript
/** A worktree record that covers several repos. */
type GroupRecord = WorktreeRecord & { members: WorktreeMember[] };

/** What `resolve` returns: the repo record, plus the layout when the chat is a group. */
type Resolved = RepoRecord & { group?: GroupLayout };

function isGroup(record: WorktreeRecord): record is GroupRecord {
  return record.members !== undefined;
}
```

Helpers (inside `createSessionManager`, near `parentOf`):

```typescript
  function memberParent(scanned: readonly RepoRecord[], member: WorktreeMember): RepoRecord | undefined {
    return scanned.find((repo) => repo.name === member.parentName && repo.path === member.parentPath);
  }

  /** Every member's parent repo, or undefined when one of them is not in the current workspace. */
  function groupParents(record: GroupRecord, scanned: readonly RepoRecord[]): RepoRecord[] | undefined {
    const parents: RepoRecord[] = [];
    for (const member of record.members) {
      const parent = memberParent(scanned, member);
      if (parent === undefined) return undefined;
      parents.push(parent);
    }
    return parents;
  }

  function groupFoldersExist(record: GroupRecord): boolean {
    return isDirectory(record.path) && record.members.every((member) => isDirectory(member.path));
  }

  function groupLabel(parents: readonly RepoRecord[], branch: string): string {
    const text = `${parents.map(repoLabel).join(" + ")} · ${branch}`;
    return text.length <= 300 ? text : `${text.slice(0, 299)}…`;
  }

  function layoutOf(record: GroupRecord): GroupLayout {
    return {
      folder: record.path,
      branch: record.branch,
      members: record.members.map((member) => ({ name: member.parentName, dir: member.path, base: member.base })),
    };
  }

  /** `asSession`, with the repo in front so the dialog says which one failed. */
  function forRepo(label: string, error: unknown): SessionError {
    const failure = asSession(error);
    return new SessionError(failure.code, `${label}: ${failure.message}`, false);
  }
```

`resolve` (replace the worktree part; the return type becomes `Resolved`):

```typescript
  function resolve(name: string): Resolved {
    if (isBuilderId(name)) return { name, path: builderRecord(name).repoPath };
    if (isAgentChatId(name)) return { name, path: agentChatPath(name) };
    const scanned = store.listRepos(chosenFolder()).find((repo) => repo.name === name);
    if (scanned !== undefined) return scanned;
    if (!isWorktreeId(name)) throw new SessionError("not_found", "Unknown repo", false);
    const record = worktrees.get(name);
    if (record === null) throw new SessionError("not_found", "Unknown repo", false);
    const workspace = store.listRepos(chosenFolder());
    if (isGroup(record)) {
      if (groupParents(record, workspace) === undefined) throw new SessionError("not_found", "Unknown repo", false);
      if (!groupFoldersExist(record)) {
        worktrees.remove(name);
        throw new SessionError("not_found", "That worktree is missing.", false);
      }
      return { name: record.id, path: record.path, group: layoutOf(record) };
    }
    const parent = workspace.find((repo) => repo.name === record.parentName && repo.path === record.parentPath);
    if (parent === undefined) throw new SessionError("not_found", "Unknown repo", false);
    if (!isDirectory(record.path)) {
      worktrees.remove(name);
      throw new SessionError("not_found", "That worktree is missing.", false);
    }
    return { name: record.id, path: record.path };
  }
```

`parentOf` (a group has no single parent):

```typescript
  function parentOf(name: string): RepoRecord {
    if (!isWorktreeId(name)) return workspaceRepo(name);
    const record = worktrees.get(name);
    if (record === null) throw new SessionError("not_found", "Unknown repo", false);
    if (isGroup(record)) {
      throw new SessionError("invalid_input", "This chat covers several repos. Open one repo chat to use its branches.", false);
    }
    return workspaceRepo(record.parentName);
  }
```

`repos()` (inside the `for (const record of worktrees.list())` loop, before the single-worktree code):

```typescript
      if (isGroup(record)) {
        const parents = groupParents(record, scanned);
        if (parents === undefined) continue;
        if (!groupFoldersExist(record)) {
          worktrees.remove(record.id);
          continue;
        }
        const session = sessions.get(record.id);
        const live = session && session.path() === record.path ? session.state() : null;
        rows.push({
          name: record.id,
          label: groupLabel(parents, record.branch),
          worktree: true,
          parent: null,
          members: record.members.map((member) => member.parentName),
          state: live?.state ?? (current.setupComplete ? "ready" : "needsSetup"),
          pendingQuestion: live?.pendingQuestion !== undefined,
          hasHistory: store.hasChatHistory(record.path),
        });
        continue;
      }
```

`sessionFor` (the `resolve` result already has `group`):

```typescript
    const group = repo.group;
    const session = createRepoSession({
      repoName: repo.name,
      repoPath: repo.path,
      ...(group === undefined ? {} : { dirs: group.members.map((member) => member.dir) }),
      store,
      agents,
      files: agent === undefined ? files : NO_DIRTY,
      emit,
      ...(agent === undefined
        ? { shared: () => [...(group === undefined ? [] : groupLines(group)), ...sharedBlock(repo.path)] }
        : { agent }),
    });
```

Create:

```typescript
  async function addWorktreeGroup(names: string[], branch: string): Promise<{ name: string; label: string }> {
    if (shuttingDown) throw new SessionError("not_ready", "The app is closing", false);
    if (names.length < GROUP_MIN_REPOS || new Set(names).size !== names.length) {
      throw new SessionError("invalid_input", "Pick two or more different repos.", false);
    }
    const scanned = store.listRepos(chosenFolder());
    const parents = names.map((name) => {
      const found = scanned.find((repo) => repo.name === name);
      if (found === undefined || found.name === ".") throw new SessionError("not_found", "Unknown repo", false);
      return found;
    });
    const first = parents[0];
    if (first === undefined) throw new SessionError("invalid_input", "Pick two or more different repos.", false);

    // Nothing is created until every repo passes.
    const plans = await Promise.all(
      parents.map(async (parent) => {
        try {
          return { parent, ...(await preflightFromDefault({ repoPath: parent.path, branch })) };
        } catch (error) {
          throw forRepo(repoLabel(parent), error);
        }
      }),
    );

    const id = freshId();
    const groupDir = path.join(worktrees.dir(), id);
    try {
      mkdirSync(groupDir, { recursive: true });
    } catch (error) {
      throw asSession(error);
    }

    const made: { parent: RepoRecord; dest: string }[] = [];
    const outcomes = await Promise.allSettled(
      plans.map(async (plan) => {
        const dest = path.join(groupDir, plan.parent.name);
        await createFromDefault({ repoPath: plan.parent.path, branch, base: plan.base, dest });
        made.push({ parent: plan.parent, dest });
      }),
    );
    let failure: { parent: RepoRecord; reason: unknown } | null = null;
    for (const [index, outcome] of outcomes.entries()) {
      const plan = plans[index];
      if (outcome.status === "rejected" && plan !== undefined) {
        failure = { parent: plan.parent, reason: outcome.reason };
        break;
      }
    }
    if (failure !== null) {
      await undoGroup(made, branch, groupDir);
      throw forRepo(repoLabel(failure.parent), failure.reason);
    }

    let real: string;
    try {
      real = realpathSync(groupDir);
    } catch (error) {
      await undoGroup(made, branch, groupDir);
      throw asSession(error);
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
    };
    try {
      worktrees.add(record);
    } catch (error) {
      await undoGroup(made, branch, groupDir);
      throw asSession(error);
    }
    return { name: id, label: groupLabel(parents, branch) };
  }

  /** Removes the copies this call made, then their branches, then the group folder if it is empty. Best effort. */
  async function undoGroup(
    made: readonly { parent: RepoRecord; dest: string }[],
    branch: string,
    groupDir: string,
  ): Promise<void> {
    for (const item of made) {
      await deleteCheckout(item.parent.path, item.dest).catch(() => undefined);
      // Only a branch this call created: `made` lists nothing else.
      await deleteBranch(item.parent.path, branch).catch(() => undefined);
    }
    try {
      rmdirSync(groupDir);
    } catch {
      // Not empty or already gone. Never delete recursively.
    }
  }
```

Remove (at the top of `removeWorktree`, after `record` is read and `null` is refused, and before the single-worktree code):

```typescript
    if (isGroup(record)) {
      await removeGroup(record);
      return;
    }
```

```typescript
  async function removeGroup(record: GroupRecord): Promise<void> {
    const scanned = store.listRepos(chosenFolder());
    const parents = groupParents(record, scanned);
    if (parents === undefined) throw new SessionError("not_found", "Unknown repo", false);
    const session = sessions.get(record.id);
    if (session?.isBusy()) throw new SessionError("conflict", "Wait for the current message to finish", false);

    // Look at every copy first, so a refused remove changes nothing.
    const dirty: string[] = [];
    for (const member of record.members) {
      if (!isDirectory(member.path)) continue;
      try {
        if (await hasChanges(member.path)) dirty.push(member.parentName);
      } catch (error) {
        throw forRepo(member.parentName, error);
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

    if (session !== undefined) {
      sessions.delete(record.id);
      releaseCaller(record.id);
      await session.dispose();
    }

    const remaining = [...record.members];
    for (const [index, member] of record.members.entries()) {
      const parent = parents[index];
      if (parent === undefined) continue;
      if (isDirectory(member.path)) {
        try {
          await deleteCheckout(parent.path, member.path);
        } catch (error) {
          // Git failed part way. Keep the copies that are still there, so the next Remove can finish.
          if (remaining.length < record.members.length) worktrees.replace({ ...record, members: remaining });
          throw forRepo(member.parentName, error);
        }
      }
      remaining.splice(remaining.indexOf(member), 1);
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
```

Return object:

```typescript
    addWorktree,
    addWorktreeGroup,
    removeWorktree,
```

**Data Flow**: the record is written once in `addWorktreeGroup` (after git succeeds), read by `resolve` and `repos`, updated by `replace` on a partial remove, and deleted by `removeGroup`. The chat file is keyed by the group folder's real path, so a group has its own history. The rules dirty marker is keyed by the same path, and `markWorkspaceDirty` already includes it.

**Depends on**: Steps 2, 3, 5, 6

### ✅ Step 8: Renderer state for the dialog and the sidebar

`state.ts` now has `groupPrompt`, `open-group-prompt`/`close-group-prompt`, prompt clear on a missing repo, and `SidebarRow.group` from `members`.

**File**: `src/renderer/state.ts`

**Changes**:
- `AppState.groupPrompt` holds the repos and text while the dialog is open.
- Actions `open-group-prompt` and `close-group-prompt`.
- `repos` action clears the prompt when a named repo is no longer listed.
- `SidebarRow.group` tells the sidebar which confirm text to use. No change to the "keep parent" logic: a group row has `parent: null`, so `parents` ignores it, and a group means at least two repos, so the menu is already visible.

**Code Location**: `AppState`, `Action`, `initialState`, the `repos` and `home-notice` cases of `reducer`, `SidebarRow`, and `sidebarRows`.

**Example Implementation**:

```typescript
/** The New chat message that named several repos, waiting for a branch name. */
export type GroupPrompt = { repos: string[]; text: string };
```

```typescript
  homeDraft: string;
  homeNotice: string | null;
  groupPrompt: GroupPrompt | null;
```

```typescript
  | { type: "home-notice"; notice: string | null }
  | { type: "open-group-prompt"; prompt: GroupPrompt }
  | { type: "close-group-prompt" }
```

```typescript
  homeNotice: null,
  groupPrompt: null,
```

```typescript
    case "repos": {
      const names = new Set(action.repos.map((row) => row.name));
      const sides = Object.fromEntries(Object.entries(state.sides).filter(([name]) => names.has(name)));
      const watchingRepo = state.watchingRepo !== null && names.has(state.watchingRepo) ? state.watchingRepo : null;
      const groupPrompt =
        state.groupPrompt !== null && state.groupPrompt.repos.every((name) => names.has(name)) ? state.groupPrompt : null;
      return { ...state, repos: mergeListedRepos(state, action.repos), sides, watchingRepo, groupPrompt };
    }
```

```typescript
    case "open-group-prompt":
      return { ...state, groupPrompt: action.prompt, homeNotice: null };
    case "close-group-prompt":
      return { ...state, groupPrompt: null };
```

```typescript
export type SidebarRow = {
  name: string;
  label: string;
  worktree: boolean;
  /** True for a worktree chat that covers several repos. */
  group: boolean;
  // ...unchanged...
};
```

```typescript
      worktree: row.worktree,
      group: row.members !== undefined,
      agent: row.agent === true,
```

**Depends on**: Step 4

### ✅ Step 9: The branch dialog and the New chat screen

`GroupWorktreeDialog.tsx` lists the repos and asks for one branch name; `NewChat` renders it when `group` is set and the lead text mentions several repos. `styles.css` was left unchanged (no visual check; existing `.branch-list` gap is 4px).

Review fix: Create wraps `onCreate` in try/finally so a thrown IPC error clears busy. `WorktreeDialog` uses the same finally.

**File**: `src/renderer/chat/GroupWorktreeDialog.tsx` (new)

**Changes**:
- A dialog modeled on `WorktreeDialog.tsx`: it lists the repos, has one branch field, a Create button that is disabled while busy, and an inline error. Enter submits. Cancel is disabled while busy, because the repos are being created.
- On success the caller removes the prompt, which unmounts the dialog. The dialog only handles the error case.

**Code Location**: new file.

**Example Implementation**:

```tsx
import { useState } from "react";

type GroupWorktreeDialogProps = {
  repos: readonly string[];
  onClose: () => void;
  /** Resolves to an error text, or null when the group was created. */
  onCreate: (branch: string) => Promise<string | null>;
};

export function GroupWorktreeDialog({ repos, onClose, onCreate }: GroupWorktreeDialogProps) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(): Promise<void> {
    const branch = name.trim();
    if (branch === "" || busy) return;
    setBusy(true);
    setError(null);
    const message = await onCreate(branch);
    setBusy(false);
    if (message !== null) setError(message);
  }

  return (
    <div className="dialog-back">
      <form
        className="dialog worktree-dialog"
        role="dialog"
        aria-labelledby="group-title"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <h2 id="group-title">New branch for {repos.length} repos</h2>
        <ul className="branch-list">
          {repos.map((repo) => (
            <li key={repo}>{repo}</li>
          ))}
        </ul>
        <p>Each repo gets this branch from its updated default branch. Your own checkouts are not touched.</p>
        {error ? <p className="notice">{error}</p> : null}
        <label className="sr" htmlFor="group-branch">
          New branch name
        </label>
        <input
          id="group-branch"
          type="text"
          value={name}
          maxLength={250}
          disabled={busy}
          autoFocus
          onChange={(event) => setName(event.target.value)}
        />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || name.trim() === ""}>
            {busy ? "Creating" : "Create"}
          </button>
        </div>
      </form>
    </div>
  );
}
```

**File**: `src/renderer/chat/NewChat.tsx`

**Changes**:
- New props `group`, `onGroupCreate`, `onGroupCancel`. Render the dialog when `group` is set.
- Lead text mentions several repos.

**Code Location**: `NewChatProps`, the function arguments, the lead `<p>`, and the end of the `<section>`.

**Example Implementation**:

```tsx
import type { GroupPrompt } from "../state.js";
import { GroupWorktreeDialog } from "./GroupWorktreeDialog.js";
import { MentionComposer } from "./MentionComposer.js";

type NewChatProps = {
  // ...unchanged...
  group: GroupPrompt | null;
  onGroupCreate: (branch: string) => Promise<string | null>;
  onGroupCancel: () => void;
};
```

```tsx
            : "Type @ and a repo name. Add more @repos to work in several at once."}
```

```tsx
      {group !== null ? (
        <GroupWorktreeDialog repos={group.repos} onClose={onGroupCancel} onCreate={onGroupCreate} />
      ) : null}
    </section>
```

**File**: `src/renderer/styles.css`

**Changes**:
- Nothing new is required: `.worktree-dialog` and `.branch-list` exist. The repo list in the dialog reuses `.branch-list`, whose `.btn` rule does not apply to plain `li`. If the list looks cramped, add `.branch-list li { padding: 2px 0; }` after the `.branch-list .btn` rule.

**Code Location**: after the `.branch-list .btn` rule, only if needed after a visual check.

**Depends on**: Step 8

### ✅ Step 10: Send, create, and open

`sendHome` uses `parsed.repos`: one repo keeps the existing path, two or more open the dialog. `startGroup` calls `flow:worktree.addGroup`, then opens the chat and sends the text. `AppScreen` passes the prompt and its handlers to `NewChat`.

Review fix: on success, `startGroup` closes the dialog and clears the draft. If `addGroup` succeeds but `refreshRepos` or `openChat` throws, it prefixes the error with `Group created, but it could not be opened:`, closes the dialog, and shows that text on New chat so Create is not offered again.

**File**: `src/renderer/app/use-chat.ts`

**Changes**:
- `sendHome` handles `parsed.repos`: one repo keeps the existing path, two or more open the dialog. The notice for a failed parse is only "Pick a repo with @.".
- New `startGroup(repos, branch, text)`.
- Return `startGroup` from `useChat`.

**Code Location**: the imports, `sendHome`, after `addWorktree`, and the returned object.

**Example Implementation**:

```typescript
import {
  BUSY_CAP_MESSAGE,
  GROUP_MAX_REPOS,
  MAX_BUSY_REPOS,
  // ...unchanged...
} from "../../shared/ipc.js";
```

```typescript
  async function sendHome(): Promise<void> {
    setPending(true);
    let handedOff = false;
    try {
      const text = stateRef.current.homeDraft;
      const names = workspaceRepos(stateRef.current.repos).map((row) => row.name);
      const parsed = parseMention(text, names);
      if (!parsed.ok) {
        dispatch({ type: "home-notice", notice: "Pick a repo with @." });
        return;
      }
      if (parsed.text === "") {
        dispatch({ type: "home-notice", notice: "Write a message after the repo names." });
        return;
      }
      const running = busyRepoNames(stateRef.current);
      if (parsed.repos.length > 1) {
        if (parsed.repos.length > GROUP_MAX_REPOS) {
          dispatch({ type: "home-notice", notice: `Pick at most ${GROUP_MAX_REPOS} repos.` });
          return;
        }
        if (running.length >= MAX_BUSY_REPOS) {
          dispatch({ type: "home-notice", notice: BUSY_CAP_MESSAGE });
          return;
        }
        dispatch({ type: "open-group-prompt", prompt: { repos: parsed.repos, text: parsed.text } });
        return;
      }
      const repo = parsed.repos[0];
      if (repo === undefined) {
        dispatch({ type: "home-notice", notice: "Pick a repo with @." });
        return;
      }
      const blocked = busyRepoMessage(repo);
      if (running.includes(repo)) {
        dispatch({ type: "home-notice", notice: blocked });
        return;
      }
      if (running.length >= MAX_BUSY_REPOS) {
        dispatch({ type: "home-notice", notice: BUSY_CAP_MESSAGE });
        return;
      }
      const slice = stateRef.current.chats[repo];
      if (slice?.loaded !== true) {
        const loaded = await session.loadRepo(repo);
        if (loaded !== null && isBusyState(loaded)) {
          dispatch({ type: "home-notice", notice: blocked });
          return;
        }
      }
      dispatch({ type: "home-draft", draft: "" });
      dispatch({ type: "open-repo", repo });
      handedOff = true;
      await sendRepo(repo, parsed.text);
    } finally {
      if (!handedOff) setPending(false);
    }
  }
```

```typescript
  /** The group dialog's Create. Resolves to an error text, or null when the group exists (a failed send then shows in its chat). */
  async function startGroup(repos: string[], branch: string, text: string): Promise<string | null> {
    const result = await window.flow.invoke("flow:worktree.addGroup", { repos, branch });
    if (!result.ok) return result.error.message;
    dispatch({ type: "close-group-prompt" });
    dispatch({ type: "home-draft", draft: "" });
    await session.refreshRepos();
    await session.openChat(result.value.name);
    await sendRepo(result.value.name, text);
    return null;
  }
```

```typescript
    addWorktree,
    startGroup,
    removeWorktree,
```

**File**: `src/renderer/app/AppScreen.tsx`

**Changes**:
- Pass the prompt and its two handlers to `NewChat`.
- Remove already works for a group row: `row.worktree` is true, so `chat.removeWorktree` runs.

**Code Location**: the `home` element.

**Example Implementation**:

```tsx
  const home = (
    <NewChat
      repos={opened.map((row) => row.name)}
      draft={state.homeDraft}
      notice={state.homeNotice}
      pending={pending}
      pickFolder={state.homePickFolder}
      onDraft={(draft) => dispatch({ type: "home-draft", draft })}
      onSend={() => void chat.sendHome()}
      group={state.groupPrompt}
      onGroupCreate={(branch) =>
        state.groupPrompt === null
          ? Promise.resolve(null)
          : chat.startGroup(state.groupPrompt.repos, branch, state.groupPrompt.text)
      }
      onGroupCancel={() => dispatch({ type: "close-group-prompt" })}
    />
  );
```

**Depends on**: Steps 4, 8, 9

### ✅ Step 11: Header button and sidebar text

The **New worktree** button is hidden for a group chat (`Chat.groupChat` from `RepoListItem.members`). The sidebar confirm text for a group says every copy is removed only when none has uncommitted changes.

**File**: `src/renderer/chat/Chat.tsx`, `src/renderer/app/RepoPanes.tsx`

**Changes**:
- A group chat has no single repo to branch from, so the **New worktree** button is hidden for it (the manager also refuses, so a stale click cannot work).

**Code Location**: `ChatProps`, the button condition in the header, and the `<Chat>` element in `ChatPane`.

**Example Implementation**:

`Chat.tsx`, in `ChatProps`:

```typescript
  agentChat: boolean;
  /** True for a worktree chat that covers several repos. */
  groupChat: boolean;
```

`Chat.tsx`, the header:

```tsx
          {props.agentChat || props.groupChat ? null : (
            <button
              type="button"
              className="btn"
              title="New worktree"
              disabled={busy || props.pending}
              onClick={() => setWorktreeOpen(true)}
            >
              New worktree
            </button>
          )}
```

`RepoPanes.tsx`, on `<Chat>`:

```tsx
      agentChat={isAgentChatId(repoName)}
      groupChat={state.repos.find((item) => item.name === repoName)?.members !== undefined}
```

**File**: `src/renderer/sidebar/RepoSidebar.tsx`

**Changes**:
- Confirm text for a group says every repo copy is removed only when none has uncommitted changes.

**Code Location**: the confirm paragraph.

**Example Implementation**:

```tsx
              {confirming.agent
                ? `This takes ${confirming.label} off the list. The conversation is kept: open Agents and pick the agent to find it under Past chats.`
                : confirming.group
                  ? `This deletes the checkout of every repo in ${confirming.label} when none of them has uncommitted changes. If one does, nothing is deleted. The branches stay.`
                  : confirming.worktree
                    ? `This deletes the checkout for ${confirming.label} when it has no uncommitted changes. The branch stays. A checkout with uncommitted changes is kept.`
                    : `This clears the conversation for ${confirming.label} and takes it off the list. The next message starts a new agent.`}
```

**Depends on**: Steps 4, 8

### ✅ Step 12: Tests

`scripts/worktree-check.ts` now covers default-branch helpers, group create/rollback/dirty remove, `agentOptions`/`sameDirs`, `groupLines`, and store `members`/`replace`. `scripts/sidebar-check.ts` covers a group row and the prompt reset.

Review fix: `check:worktree` now records `agents.ensure` on a group send (`cwd` is the group folder, `dirs` are the member folders, and the prompt has the group lines), drops a group whose member folder is gone, and keeps a one-member record when the second `worktree remove` fails.

**File**: `scripts/worktree-check.ts` (extend), `scripts/sidebar-check.ts` (extend)

**Changes**:
- Git helpers against temp repos with a bare `origin`, including a stale local `main`.
- Session manager: create, rollback on a fetch failure, refuse `branches` on a group, remove with one dirty member, then remove clean.
- `agentOptions` with and without `dirs`, `sameDirs`, and `groupLines`.
- Sidebar state for a group row and the prompt reset.

**Code Location**: append to each script. Add the imports shown to the existing import blocks. The existing `git`, `root`, `test`, `assert`, `mkdtempSync`, `mkdirSync`, `writeFileSync`, `tmpdir`, `path`, and `execFileSync` imports are reused. Add `existsSync` and `readdirSync` to the `node:fs` import.

**Example Test Cases**:

`scripts/worktree-check.ts` imports and helpers:

```typescript
import { agentOptions, sameDirs } from "../src/main/chat/agent-service.ts";
import { groupLines } from "../src/main/chat/prompt.ts";
import {
  createFromDefault,
  defaultBranch,
  deleteBranch,
  hasChanges,
  preflightFromDefault,
} from "../src/main/git/worktrees.ts";

/** A repo with a bare origin and one pushed commit on main. */
function seed(base: string, name: string): { origin: string; repo: string } {
  const origin = path.join(base, `${name}-origin.git`);
  const repo = path.join(base, name);
  execFileSync("git", ["init", "--bare", "-b", "main", origin], { stdio: "pipe" });
  mkdirSync(repo);
  git(repo, ["init", "-b", "main"]);
  git(repo, ["config", "user.email", "worktree-check@example.com"]);
  git(repo, ["config", "user.name", "Worktree Check"]);
  git(repo, ["remote", "add", "origin", origin]);
  writeFileSync(path.join(repo, "readme.txt"), "one\n");
  git(repo, ["add", "readme.txt"]);
  git(repo, ["commit", "-m", "init"]);
  git(repo, ["push", "-u", "origin", "main"]);
  return { origin, repo };
}

function sha(cwd: string, ref = "HEAD"): string {
  return execFileSync("git", ["rev-parse", ref], { cwd, encoding: "utf8" }).trim();
}

/** Pushes one more commit to origin from a second clone. Returns the new tip. */
function advanceOrigin(origin: string, scratch: string): string {
  execFileSync("git", ["clone", origin, scratch], { stdio: "pipe" });
  git(scratch, ["config", "user.email", "worktree-check@example.com"]);
  git(scratch, ["config", "user.name", "Worktree Check"]);
  writeFileSync(path.join(scratch, "later.txt"), "later\n");
  git(scratch, ["add", "later.txt"]);
  git(scratch, ["commit", "-m", "later"]);
  git(scratch, ["push", "origin", "main"]);
  return sha(scratch);
}

function codeIs(code: string, text?: string) {
  return (error: unknown) =>
    error instanceof WorktreeError && error.code === code && (text === undefined || error.message.includes(text));
}
```

Git helpers:

```typescript
test("a branch is cut from the fetched default branch, not the stale local one", async () => {
  const api = seed(root, "api");
  assert.equal(await defaultBranch(api.repo), "main"); // no origin/HEAD yet: the main fallback
  git(api.repo, ["remote", "set-head", "origin", "main"]);
  assert.equal(await defaultBranch(api.repo), "main"); // origin/HEAD
  assert.deepEqual(await preflightFromDefault({ repoPath: api.repo, branch: "feature/x" }), { base: "main" });

  const tip = advanceOrigin(api.origin, path.join(root, "api-scratch"));
  const dest = path.join(root, "api-feature");
  await createFromDefault({ repoPath: api.repo, branch: "feature/x", base: "main", dest });
  assert.equal(sha(dest), tip);
  assert.notEqual(sha(api.repo), tip); // the user's main checkout did not move
  assert.throws(() => git(api.repo, ["rev-parse", "--abbrev-ref", "feature/x@{upstream}"])); // --no-track

  await assert.rejects(() => preflightFromDefault({ repoPath: api.repo, branch: "feature/x" }), codeIs("conflict"));
  await assert.rejects(() => preflightFromDefault({ repoPath: api.repo, branch: "bad..name" }), codeIs("invalid_input"));
  await assert.rejects(() => preflightFromDefault({ repoPath: api.repo, branch: "@{-1}" }), codeIs("invalid_input"));

  writeFileSync(path.join(dest, "extra.txt"), "dirty\n");
  assert.equal(await hasChanges(dest), true);
  unlinkSync(path.join(dest, "extra.txt"));
  assert.equal(await hasChanges(dest), false);
  await deleteCheckout(api.repo, dest);
  await deleteBranch(api.repo, "feature/x");
  const left = await listLocalBranches(api.repo);
  assert.equal(left.branches.some((row) => row.name === "feature/x"), false);
});

test("a repo with no origin, and a fetch that fails, are named and create nothing", async () => {
  const bare = path.join(root, "no-origin");
  mkdirSync(bare);
  git(bare, ["init", "-b", "main"]);
  await assert.rejects(() => preflightFromDefault({ repoPath: bare, branch: "x" }), codeIs("not_ready", "origin"));

  const web = seed(root, "web");
  git(web.repo, ["remote", "set-url", "origin", path.join(root, "gone.git")]);
  await assert.rejects(
    () => createFromDefault({ repoPath: web.repo, branch: "feature/y", base: "main", dest: path.join(root, "web-y") }),
    codeIs("io_error", "fetch"),
  );
  const branches = await listLocalBranches(web.repo);
  assert.equal(branches.branches.some((row) => row.name === "feature/y"), false);
});
```

Session manager (group):

```typescript
function makeManager(data: string, folder: string) {
  const store = createSettingsStore({
    userDataDir: data,
    secrets: { isEncryptionAvailable: () => false, encryptString: () => Buffer.alloc(0), decryptString: () => "" },
  });
  store.save({ folder, model: "composer" });
  const worktrees = createWorktreeStore({ userDataDir: data });
  const manager = createSessionManager({
    store,
    worktrees,
    files: { seenDirty: () => 0, clearDirty: () => undefined },
    emit: () => undefined,
    listModels: async () => [],
    createAgents: () => ({
      prepare() {},
      listModels: async () => [],
      ensure: async () => {
        throw new Error("unused");
      },
      beginSend: async () => {
        throw new Error("unused");
      },
      cancel: async () => undefined,
      dispose: async () => undefined,
    }),
  });
  return { manager, worktrees };
}

test("a group is created, rolled back on a failed fetch, and removed only when every copy is clean", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-group-"));
  try {
    const ws = path.join(data, "ws");
    mkdirSync(ws);
    const api = seed(ws, "api");
    const web = seed(ws, "web");
    const tip = advanceOrigin(api.origin, path.join(data, "api-scratch"));
    const { manager, worktrees } = makeManager(data, ws);

    const made = await manager.addWorktreeGroup(["api", "web"], "feature/x");
    assert.equal(isWorktreeId(made.name), true);
    assert.equal(made.label, "api + web · feature/x");
    const row = manager.repos().find((item) => item.name === made.name);
    assert.equal(row?.worktree, true);
    assert.equal(row?.parent, null);
    assert.deepEqual(row?.members, ["api", "web"]);
    const group = manager.repoPath(made.name);
    assert.equal(sha(path.join(group, "api")), tip); // cut from the fetched origin tip
    assert.equal(sha(path.join(group, "web")), sha(web.repo, "origin/main"));

    await assert.rejects(
      () => manager.branches(made.name),
      (error: unknown) => error instanceof SessionError && error.code === "invalid_input",
    );

    // A fetch that fails in one repo leaves nothing behind in the other.
    git(web.repo, ["remote", "set-url", "origin", path.join(data, "gone.git")]);
    await assert.rejects(
      () => manager.addWorktreeGroup(["api", "web"], "feature/y"),
      (error: unknown) => error instanceof SessionError && error.message.startsWith("web:"),
    );
    const apiBranches = await listLocalBranches(api.repo);
    assert.equal(apiBranches.branches.some((item) => item.name === "feature/y"), false);
    assert.equal(worktrees.list().length, 1);
    assert.equal(readdirSync(worktrees.dir()).length, 1);
    git(web.repo, ["remote", "set-url", "origin", web.origin]);

    // One dirty copy refuses the whole remove and removes nothing.
    writeFileSync(path.join(group, "web", "extra.txt"), "dirty\n");
    await assert.rejects(
      () => manager.removeWorktree(made.name),
      (error: unknown) =>
        error instanceof SessionError && error.code === "conflict" && error.message.startsWith("web has uncommitted"),
    );
    assert.equal(existsSync(path.join(group, "api")), true);
    assert.equal(existsSync(path.join(group, "web")), true);
    assert.equal(manager.repos().some((item) => item.name === made.name), true);

    unlinkSync(path.join(group, "web", "extra.txt"));
    await manager.removeWorktree(made.name);
    assert.equal(existsSync(group), false);
    assert.equal(manager.repos().some((item) => item.worktree), false);
    assert.equal((await listLocalBranches(api.repo)).branches.some((item) => item.name === "feature/x"), true);
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test("a group of one repo, a duplicate, or an unknown repo is refused before git runs", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-group-bad-"));
  try {
    const ws = path.join(data, "ws");
    mkdirSync(ws);
    seed(ws, "api");
    seed(ws, "web");
    const { manager } = makeManager(data, ws);
    await assert.rejects(() => manager.addWorktreeGroup(["api"], "x"), (e: unknown) => e instanceof SessionError && e.code === "invalid_input");
    await assert.rejects(() => manager.addWorktreeGroup(["api", "api"], "x"), (e: unknown) => e instanceof SessionError && e.code === "invalid_input");
    await assert.rejects(() => manager.addWorktreeGroup(["api", "nope"], "x"), (e: unknown) => e instanceof SessionError && e.code === "not_found");
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});
```

Agent options and prompt:

```typescript
test("group folders reach the agent options, and only when there are some", async () => {
  const input = { apiKey: "k", modelId: "m", cwd: "/g", agentId: null, fresh: false, mode: "agent" as const };
  const select = async (_key: string, id: string) => ({ id });
  const ask = async () => "{}";
  const side = async () => "";
  const plain = await agentOptions(input, ask, select, side, {});
  assert.equal(plain.local?.dirs, undefined);
  const group = await agentOptions({ ...input, dirs: ["/g/api", "/g/web"] }, ask, select, side, {});
  assert.deepEqual(group.local?.dirs, ["/g/api", "/g/web"]);
  assert.equal(group.local?.cwd, "/g");
  assert.equal(sameDirs(["/a"], ["/a"]), true);
  assert.equal(sameDirs(["/a"], ["/a", "/b"]), false);
  assert.equal(sameDirs([], []), true);
});

test("the group prompt names every folder, the branch, and the base", () => {
  const lines = groupLines({
    folder: "/g",
    branch: "feature/x",
    members: [
      { name: "api", dir: "/g/api", base: "main" },
      { name: "web", dir: "/g/web", base: "develop" },
    ],
  }).join("\n");
  assert.match(lines, /2 repos/);
  assert.match(lines, /"feature\/x"/);
  assert.match(lines, /api: \/g\/api \(cut from origin\/main\)/);
  assert.match(lines, /web: \/g\/web \(cut from origin\/develop\)/);
  assert.match(lines, /not a git repo/);
});
```

Store round trip with `members` (append to the existing store test, or as a new test):

```typescript
test("a group record keeps its members and replace rewrites it", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mango-wt-members-"));
  try {
    const store = createWorktreeStore({ userDataDir: dir });
    const record = {
      id: "wt_abcd1234",
      parentName: "api",
      parentPath: "/ws/api",
      branch: "feature/x",
      path: path.join(store.dir(), "wt_abcd1234"),
      members: [
        { parentName: "api", parentPath: "/ws/api", base: "main", path: "/g/api" },
        { parentName: "web", parentPath: "/ws/web", base: "main", path: "/g/web" },
      ],
    };
    store.add(record);
    assert.equal(store.get("wt_abcd1234")?.members?.length, 2);
    store.replace({ ...record, members: record.members.slice(0, 1) });
    assert.equal(store.get("wt_abcd1234")?.members?.length, 1);
    assert.throws(() => store.replace({ ...record, id: "wt_00000000" }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
```

`scripts/sidebar-check.ts`:

```typescript
test("a group row stays pinned, pins no parent, and is flagged as a group", () => {
  const group: RepoListItem = {
    name: "wt_abcd1234",
    label: "api + web · feature/x",
    worktree: true,
    parent: null,
    members: ["api", "web"],
    state: "ready",
    pendingQuestion: false,
    hasHistory: false,
  };
  const state = app([repo("api", false), repo("web", false), group], { kind: "repo", repo: "wt_abcd1234" });
  assert.deepEqual(
    sidebarRows(state).map((row) => [row.name, row.group]),
    [["wt_abcd1234", true]],
  );
  assert.equal(sidebarVisible(state), true);
});

test("the group prompt closes when a repo it names leaves the list", () => {
  const open = reducer(initialState, {
    type: "open-group-prompt",
    prompt: { repos: ["api", "web"], text: "fix it" },
  });
  assert.deepEqual(open.groupPrompt, { repos: ["api", "web"], text: "fix it" });
  const kept = reducer(open, { type: "repos", repos: [repo("api", false), repo("web", false)] });
  assert.notEqual(kept.groupPrompt, null);
  const dropped = reducer(open, { type: "repos", repos: [repo("api", false)] });
  assert.equal(dropped.groupPrompt, null);
});
```

**Depends on**: Steps 1 to 11

### ✅ Step 13: Update documentation

Docs now describe group worktree chats: D-30, `flow:worktree.addGroup`, `members` on repo rows, group `dirs` and `groupLines`, and the New chat `@a @b` flow. `scripts/implement-check.ts` now reads `parsed.repos` so typecheck and `check:implement` pass after Step 1.

See **Documentation Update** below. Apply those edits last.

**Depends on**: Steps 1 to 12

## UI/UX Considerations

- **Entry point.** No new button. Typing a second `@repo` on New chat is the gesture. The lead text says so: "Type @ and a repo name. Add more @repos to work in several at once." `MentionComposer` already offers repo names after any `@`, and Step 1 tests that the popup works after a finished mention.
- **Dialog.** Reuse the `dialog-back` / `dialog worktree-dialog` look from `WorktreeDialog.tsx`. It shows the repos that will be created, one branch field with focus, and the sentence "Each repo gets this branch from its updated default branch. Your own checkouts are not touched." Enter submits. Create reads "Creating" while busy. Cancel is disabled while busy.
- **Errors.** Shown inline in the dialog with the existing `.notice` style. Each begins with the repo name, for example `web: Could not fetch origin. Check the connection and try again.` The dialog stays open, so the user can fix the name and try again.
- **Time.** Fetches can take a while. The dialog shows "Creating" and cannot be closed until the call returns (the fetch timeout is 120 s per repo).
- **Left menu.** One row with the group label, using the same Bot icon, status dot, Open in Cursor button, and Remove button as every other row. The Open in Cursor button opens the group folder, which contains one subfolder per repo. The label can be long, and the existing row already clips it. Labels longer than 300 characters are cut with an ellipsis.
- **Header.** The **New worktree** button is hidden for a group chat. The heading shows the group label.
- **Remove.** The confirm text says the checkout of every repo is deleted only when none has uncommitted changes, and that the branches stay. A refused remove shows the banner with the names of the dirty repos.
- **Keyboard and focus.** The branch input has `autoFocus`. The form submits on Enter. The Cancel and Create buttons are real buttons, and the dialog has `role="dialog"` with a labelled heading, like the existing worktree dialog.

## Edge Cases

- **Repo is not a git repo, has no `origin`, or has no default branch.** Preflight fails before anything is created, naming the repo (Step 2, Step 7).
- **Branch name invalid, or already exists in any repo.** Preflight rejects it with `invalid_input` or `conflict`, naming the repo. `@{-1}` is rejected because the check uses `refs/heads/<name>` (Step 2).
- **Offline, or fetch fails or times out.** `createFromDefault` throws "Could not fetch origin"; the manager undoes the copies that succeeded and their branches. No local ref is used as a fallback (Step 2, Step 7).
- **Credentials needed.** `GIT_TERMINAL_PROMPT=0` makes git fail instead of waiting for input that cannot be typed. The fetch error shows (Step 2).
- **One repo fails after another succeeded.** Rollback removes the checkout, then the branch, for each success, then the group folder if it is empty (Step 7).
- **Default branch renamed on the remote after `origin/HEAD` was set.** The fetch of that branch fails and the group is rolled back with a fetch error (Step 2).
- **Two group creates at once with the same branch on the same repo.** Git refuses the second `worktree add -b` ("already exists"), and `createFromDefault` does not delete a branch that already existed. The rollback only deletes branches of copies this call made (Step 2, Step 7).
- **Record cannot be saved.** The copies are undone and the error is returned (Step 7).
- **Same repo twice, one repo, `"."`, or an unknown name.** Refused by the schema and again by the manager (Step 4, Step 7).
- **More than 8 repos.** The renderer shows a notice. The schema refuses it too (Step 4, Step 10).
- **The busy cap is reached.** The notice is shown before the dialog opens. A group counts as one busy chat, and never blocks the repos' own chats because it uses separate checkouts (Step 10).
- **A repo in a group is no longer in the workspace** (the workspace folder changed). The group is not listed and `resolve` returns `not_found`. Nothing is deleted from disk (Step 7).
- **The group folder or one copy is deleted outside the app.** The record is dropped and the row disappears. The other copies stay on disk, the same trade-off as a single worktree (Step 7).
- **Remove while busy.** `conflict`: "Wait for the current message to finish" (Step 7).
- **Remove with a dirty copy.** Nothing is removed. The message names every dirty repo (Step 7).
- **Git fails part way through a remove.** The copies already removed are dropped from the record, the rest stay, and the error names the repo. The next Remove finishes the job (Step 3, Step 7).
- **A file is left in the group folder after all copies are removed.** `rmdirSync` fails and the folder stays. The record is dropped. The code never deletes recursively (Step 7).
- **Reset chat on a group.** Works as for any chat: clears messages, leaves the copies (no change needed).
- **Rules or skills edited at workspace scope.** `markWorkspaceDirty` includes the group folder, so the next message starts a new agent. An edit to a single repo's own `.cursor` is written to that repo's main checkout, not to the copy, which is already true for a single worktree.
- **A group chat calls `ask_agent` or is called by `run_repo`.** `ask_agent` works as for any chat (the caller is described as "a worktree agent"). `run_repo` refuses a worktree id before any send (no change).
- **Architect and reviewer.** They get the same folders as the chat agent (Step 6).
- **Header New worktree on a group.** Hidden. If called, `parentOf` returns `invalid_input` (Step 7, Step 11).
- **The check scripts need `git` on `PATH`.** They do not replace clicking through the app.

## Testing Checklist

- [x] `npm run typecheck` passes (run it after Step 7, when `addWorktreeGroup` exists on the manager)
- [x] `npm run check:mentions` passes: one repo, two repos, duplicate, and the popup after a mention
- [x] `npm run check:worktree` passes: default branch, stale local `main`, no upstream, rollback, dirty remove, record `members`, `agentOptions` with and without `dirs`, prompt lines
- [x] `npm run check:sidebar` passes: group row, no parent pin, prompt reset
- [x] `npm run check:repos`, `npm run check:builder`, `npm run check:github`, `npm run check:jira`, and `npm run check:context` pass (they build session managers, rows, and agent options that must not change)
- [ ] Manual first: with the two-repo workspace, send `@a @b ...` and confirm in the first reply that the agent can list and read files from both repos, and that each repo's rules and skills load. This proves the SDK `local.dirs` behavior with a working folder that is not a git repo (see Open Questions).
  Not run: Screen Recording off in agent sessions; needs a person.
- [ ] Manual: `@a` alone still sends to that repo with no dialog
- [ ] Manual: an offline Create shows `<repo>: Could not fetch origin...`, leaves no `wt_` folder under `userData/worktrees`, and leaves no new branch in either repo
- [ ] Manual: after Create, `git -C <repo> branch --list` shows the new branch in each repo, the branch starts at `origin/<default>`, and `git -C <repo> status` in the user's own checkout is unchanged
- [ ] Manual: the agent edits both repos, then Remove is refused and names both repos, then they are committed, and Remove succeeds and leaves the branches
- [ ] Manual: Reset chat on a group clears messages and leaves the copies
- [ ] Manual: the header on a group chat has no New worktree button, and the sidebar Open in Cursor opens the group folder
- [ ] Manual: seven agents running, then `@a @b ...` shows the busy-cap notice and no dialog

## Files to Modify

- ✅ `src/shared/mention.ts` (Step 1)
- ✅ `scripts/mention-check.ts` (Step 1)
- ✅ `src/main/git/worktrees.ts` (Step 2)
- ✅ `src/main/store/worktree-store.ts` (Step 3)
- ✅ `src/shared/ipc.ts` (Step 4)
- ✅ `src/main/ipc.ts` (Step 4)
- ✅ `src/main/chat/prompt.ts` (Step 5)
- ✅ `src/main/chat/agent-service.ts` (Step 6)
- ✅ `src/main/chat/chat-session.ts` (Step 6)
- ✅ `src/main/chat/session-manager.ts` (Step 7)
- ✅ `src/renderer/state.ts` (Step 8)
- ✅ `src/renderer/chat/GroupWorktreeDialog.tsx` (new, Step 9)
- ✅ `src/renderer/chat/NewChat.tsx` (Step 9)
- `src/renderer/styles.css` (Step 9, only if the repo list needs spacing)
- ✅ `src/renderer/app/use-chat.ts` (Step 10)
- ✅ `src/renderer/app/AppScreen.tsx` (Step 10)
- ✅ `src/renderer/chat/Chat.tsx` (Step 11)
- ✅ `src/renderer/app/RepoPanes.tsx` (Step 11)
- ✅ `src/renderer/sidebar/RepoSidebar.tsx` (Step 11)
- ✅ `scripts/worktree-check.ts` (Step 12)
- ✅ `scripts/sidebar-check.ts` (Step 12)
- ✅ `docs/decisions.md` (Step 13)
- ✅ `docs/ipc-contract.md` (Step 13)
- ✅ `docs/architecture.md` (Step 13)
- ✅ `docs/session-and-questions.md` (Step 13)
- ✅ `docs/ai-service.md` (Step 13)
- ✅ `docs/custom-tools.md` (Step 13)
- ✅ `README.md` (Step 13)
- ✅ `scripts/implement-check.ts` (Step 13 leftover: `parsed.repos` after Step 1)

## Implementation Order

1. Steps 1, 2, 3, 5, and 6 are independent and can be done in any order or in parallel.
2. Step 4 (the contract). Typecheck stays red until Step 7 adds `addWorktreeGroup`.
3. Step 7 (needs 2, 3, 5, 6).
4. Step 8 (needs 4).
5. Steps 9 and 11 (need 8 and 4). They can run in parallel.
6. Step 10 (needs 4, 8, 9).
7. Step 12 (tests). Write the git, store, and mention tests with their steps if you prefer, and finish the manager and sidebar tests here.
8. Step 13 (Update documentation, always last).

## Documentation Update

### ✅ Step 13: Update documentation

**Affected documents**

| Document | What changes |
|----------|--------------|
| ✅ `docs/decisions.md` | Add D-30 (next free number after D-29). Point D-23 at it. |
| ✅ `docs/ipc-contract.md` | New `flow:worktree.addGroup` row. `flow:repos.list` gets `members`. `flow:worktree.remove` covers a group. |
| ✅ `docs/architecture.md` | A worktree record may be a group. The data ownership row and the `repoId` paragraph. |
| ✅ `docs/session-and-questions.md` | A group chat is one chat on a group folder. Mentioning several repos opens the dialog. |
| ✅ `docs/ai-service.md` | The agent gets `dirs` for a group chat. |
| ✅ `docs/custom-tools.md` | The prompt gets the group layout lines. |
| ✅ `README.md` | What `@a @b` does, and what `check:worktree` now covers. |
| ✅ `docs/README.md` | One clause added to the feature list. |

**Edits**

`docs/decisions.md` (end of D-23, after the Accepted trade-off line)

```markdown
**See also:** D-30. A message can name several repos and start one chat on a group of worktrees.
```

`docs/decisions.md` (new section after D-29, before Open questions)

```markdown
### D-30: One chat can span several repos through a group of worktrees (accepted)

A New chat message that names two or more repos (`@a @b text`) opens a dialog for one branch name. Main checks every repo first (git repo, `origin`, default branch, branch name free). It then fetches `origin/<default>` in each repo and runs `git worktree add --no-track -b <branch>` from it, into `userData/worktrees/<id>/<repoName>/`. If any step fails, the copies and branches this call created are removed. The chat's working directory is the group folder, which is not a git repo, and each copy is passed to the agent as an extra workspace folder (`local.dirs`), so each repo's rules and skills still load. The window sees one row with an id `wt_` plus 8 hex characters, `worktree: true`, `parent: null`, and `members`. It never sees a path. Remove checks every copy for uncommitted changes and removes nothing if any has them. The new branches stay. A group counts as one chat toward the 7-agent cap.
**Reason:** Valentin, 2026-12-19. One task often changes an API and its client together, and the agent needs both on one branch, up to date, without touching the main checkouts.
**Rejected:** branching from the local default branch after a `git pull` in the user's checkout; adding a repo to an existing group; picking an existing branch or a base branch; a worktree on a group; `--force` on a dirty copy; deleting the branches on Remove.
**Accepted trade-off:** creating a group needs the network and an `origin` in every repo, and fails closed. A group whose folder or one copy is deleted outside the app is dropped, and the other copies stay on disk.
```

`docs/ipc-contract.md` (add after the `flow:worktree.add` row)

```markdown
| `flow:worktree.addGroup` | `{ repos, branch }` | `{ name, label }` | `repos` is 2 to 8 different workspace repo names, never `.`. `branch` is trimmed, 1 to 250 characters, and must not start with `-`. Checks every repo first (git repo, `origin`, default branch, branch name free), then fetches `origin/<default>` in each and adds a worktree on the new branch from it. A failure undoes every copy and branch this call made and names the repo in the message. `invalid_input`, `not_found`, `not_ready` (no `origin`), `conflict` (branch exists), `io_error` (fetch failed). The id is `wt_` plus 8 hex characters |
```

`docs/ipc-contract.md` (the `flow:repos.list` row: add `members?` to the shape and this sentence)

```markdown
`members` is optional and present only on a group chat: the repo names it covers. A group row has `worktree: true` and `parent: null`.
```

`docs/ipc-contract.md` (replace the `flow:worktree.remove` notes cell)

```markdown
`repo` must be a worktree id. Deletes the checkout with `git worktree remove` and no `--force`. `conflict` when the chat is busy or the checkout has uncommitted changes. For a group, every copy is checked first and nothing is removed when any has uncommitted changes, and the message names those repos. The branches stay. `not_found` for a workspace repo
```

`docs/ipc-contract.md` (the `flow:worktree.branches` and `flow:worktree.add` rows: add this sentence to each)

```markdown
`invalid_input` when `repo` is a group chat.
```

`docs/architecture.md` (replace the Worktree records row in the Data ownership table)

```markdown
| Worktree records | `worktree-store` | `userData/worktrees.json`, and the checkouts in `userData/worktrees/<id>/`. A group record has `members`, and its folder holds one checkout per repo | The id, the label, `worktree`, and `members` (repo names). Never the path |
```

`docs/architecture.md` (end of the `repoId` paragraph)

```markdown
A group chat uses the group folder's real path, so it has its own chat file, and the repo copies inside it are passed to the agent as extra workspace folders.
```

`docs/session-and-questions.md` (add after the **New worktree** paragraph)

```markdown
A message on New chat that names two or more repos opens a branch dialog instead of sending. **Create** makes one worktree per repo on that branch (D-30) and opens one chat on the group folder. That chat has the same states, the same 7-agent cap, and the same Reset chat as any other. Remove on its row is `flow:worktree.remove`: it checks every copy first and removes nothing when any has uncommitted changes. The header has no New worktree button on a group chat.
```

`docs/ai-service.md` (after the sentence that begins "Repo and worktree chats get the workspace folder's skills and rules")

```markdown
A group chat runs with `local.cwd` set to the group folder and `local.dirs` set to each repo copy, so each repo's `.cursor` rules and skills load. The open agent is reused only while `cwd` and `dirs` both match. The architect and reviewer side agents get the same `dirs`.
```

`docs/custom-tools.md` (the Repo or worktree prompt row)

```markdown
A group chat also gets `groupLines` (`prompt.ts`): the folder of each repo, the branch, and its base branch, and a note that the working directory is not a git repo.
```

`README.md` (after the **New worktree** paragraph)

```markdown
Name several repos in one New chat message (`@api @web fix the login`) to work in all of them at once. Mango asks for one branch name, fetches each repo's `origin`, and makes a worktree per repo on that branch, starting at the repo's updated default branch. Your own checkouts are not touched. If any repo fails, nothing is left behind. The chat gets one row in the left menu. Remove deletes every checkout only when none has uncommitted changes, and leaves the branches.
```

`README.md` (the `check:worktree` sentence: append)

```markdown
It also covers a branch cut from a fetched default branch while the local one is stale, the rollback of a group when one repo fails, and a group remove that is refused for one dirty copy.
```

`docs/README.md` (the feature list: after "a New worktree button that opens a second chat on another branch of the same repo,")

```markdown
a New chat message that names several repos and opens one chat on a group of worktrees,
```

## Open Questions

- **`local.dirs` with a working folder that is not a git repo.** The SDK types document that `dirs` is merged with `cwd` and that project rules and skills load from every path. This app has not used it yet, and the group folder is not a git repo. Check this first in the manual step in the Testing Checklist: send a message into a group and confirm that the agent reads both repos and loads their rules. If rules do not load, the fallback is to keep the same layout and add each repo's rule and skill list to `groupLines` through `sharedLines`, the way `sharedBlock` already does for the workspace folder. Decide that only if the check fails.
