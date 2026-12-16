# Worktree chat button

## Overview

The default chat stays on the workspace repo folder. A **New worktree** button in the chat header opens a second chat in a new git worktree, on a local branch the user picks or a new branch name they type. Remove on that left-menu row deletes the checkout only when it has no uncommitted changes. The branch and its commits stay. Reset chat and quitting the app do not delete the checkout.

**Out of scope:** a worktree for every new chat, a second chat on the same folder, deleting the git branch, `git worktree remove --force`, copying or installing dependencies, a base-branch picker (a new branch is always cut from the main checkout's HEAD), pointing Pull request **Review** at a worktree chat, and deleting worktrees on quit or when the workspace folder changes.

**Implements / relates to:** extends D-5 in `docs/decisions.md`. The default remains one chat on the repo folder. This plan adds D-23.

**Assumption:** while a worktree is listed, its parent repo stays in the left menu even with no messages, so a single-repo workspace (whose name is `.` and cannot be `@`-mentioned) can be opened again. `@` mentions stay limited to workspace repos, not worktree ids.

## Pros / Cons

**Pros**
- The folder you already have open is untouched until you press the button.
- Two branches of one repo can run at the same time, because each agent has its own checkout.
- A dirty worktree cannot be deleted by accident. The branch survives Remove.

**Cons**
- Each worktree is a full checkout with no `node_modules`. The agent has to install there if it needs to build.
- The left menu shows the parent repo for as long as one of its worktrees exists, even when that parent chat is empty.
- A worktree whose parent repo is not in the current workspace stays on disk and is not listed.

## How It Works

A worktree is a second checkout of the same git repo, on one branch, in its own folder. The original chat keeps using the folder you picked. The new chat's agent reads and writes only the worktree. The window never receives a filesystem path. It receives an id such as `wt_a1b2c3d4` and a label (the branch name, or `repo · branch` when the workspace has several repos).

### Flow: create a worktree

1. The user presses **New worktree** on a repo chat. The button is disabled while that chat is streaming, stopping, or waiting on a question.
2. The window calls `flow:worktree.branches` with that chat's repo id. Main resolves a worktree id back to its parent repo, then runs git in that parent folder.
3. The dialog lists local branches. A branch that is already checked out (the main folder, a Mango worktree, or any other worktree) is disabled. A text field creates a new branch from the main checkout's current commit. Uncommitted files in the main folder are not copied.
4. **Create** or a branch button calls `flow:worktree.add`. Main checks the name with `git check-ref-format --branch`, refuses a checked-out or missing branch, and runs `git worktree add` into `~/Library/Application Support/Mango/worktrees/<id>/`. The record is written to `worktrees.json` only after git succeeds. If the record cannot be saved, main removes the checkout it just created.
5. The window reloads the repo list and opens the empty chat. The next send starts an agent whose cwd is the worktree.

```mermaid
sequenceDiagram
    actor User
    participant Chat
    participant useChat
    participant Main as SessionManager
    participant Git as worktrees.ts
    User->>Chat: New worktree, branch feature
    Chat->>useChat: addWorktree
    useChat->>Main: flow:worktree.add
    Main->>Git: git worktree add
    Git-->>Main: checkout path
    Main-->>useChat: id wt_a1b2c3d4
    useChat-->>User: empty chat labeled feature
```

**Example:** the workspace is the repo `flowFE` on `main`. The user picks existing branch `feature`. The left menu shows `flowFE` and `feature`. A send in `feature` edits the worktree. A send in `flowFE` still edits the original folder.

### Flow: remove a worktree

1. The user presses Remove on a worktree row and confirms.
2. Main refuses while that chat is busy.
3. Main disposes the in-memory agent, then runs `git worktree remove` with no `--force`.
4. If git reports modified or untracked files, the command returns `conflict`, the record stays, and the row stays. Nothing is discarded.
5. If git succeeds, the record is dropped and the chat file is cleared. The branch remains. If that chat was on screen and the workspace has one repo, the window opens that repo. Otherwise it opens New chat.

**Example:** `feature` has an uncommitted edit. Remove shows "This worktree has uncommitted changes. Commit or discard them, then remove it." After the file is committed or deleted, Remove deletes the checkout directory and leaves branch `feature` in the repo.

### Before and after

Before: one chat per repo folder. A second send in a busy repo is refused. There is no second checkout.

After: that default is unchanged. **New worktree** adds another chat whose cwd is a worktree. Reset chat on either chat only clears messages.

## Current State Analysis

**✅ Exists**
- One `RepoSession` per repo name, cwd set to the scanned repo path (`src/main/chat/session-manager.ts`, `src/main/chat/chat-session.ts`). `repoPath` is what rules, markdown, and Open in Cursor already use.
- Chat files are `userData/chats/<sha256 of the real path>.json` (`src/main/store/settings-store.ts`). A different real path gets a different file.
- `flow:repos.list` returns `RepoListItem` (`src/shared/ipc.ts`). The left menu hides a repo with no history unless it is open, busy, unseen, or has a banner (`sidebarRows` in `src/renderer/state.ts`). A workspace with one repo hides the menu (`sidebarVisible`).
- Remove on a repo row calls `flow:chat.reset` (`src/renderer/app/AppScreen.tsx`). Reset clears messages and leaves the folder (`chat-session.ts`).
- Git is not invoked anywhere. `src/main/cursor/cursor-open.ts` is the pattern for `spawn` without a shell.
- Checks are `node:test` scripts under `scripts/`, run with `--experimental-strip-types`.
- ✅ `label`, `worktree`, and `parent` on `RepoListItem`. COMPLETED in Step 1
- ✅ `src/main/git/worktrees.ts`. COMPLETED in Step 2
- ✅ `src/main/store/worktree-store.ts`. COMPLETED in Step 3
- ✅ `flow:worktree.branches`, `flow:worktree.add`, and `flow:worktree.remove`. COMPLETED in Step 4
- ✅ The header button, the branch dialog, sidebar labels, and a Remove path that calls `flow:worktree.remove`. COMPLETED in Step 5

**❌ Missing Components**
- None.

## Implementation Steps

### ✅ Step 1: Mark every repo row as a workspace repo

Landed: `RepoListItem` has `label`, `worktree`, and `parent`. Every existing row builder sets `label` to the name, `worktree: false`, and `parent: null`. The sidebar check asserts those fields survive the `repos` action.
- **Files:** `src/shared/ipc.ts`, `src/main/chat/session-manager.ts`, `src/renderer/state.ts`, `scripts/sidebar-check.ts`, `scripts/github-check.ts`, `scripts/jira-check.ts`, `scripts/context-check.ts`
- **Change:** `RepoListItem` gains `label`, `worktree`, and `parent` so later steps can tell a worktree from a folder. Every object that builds a row sets `worktree: false` and `parent: null`. `label` is the name for now. Step 4 replaces the session-manager label with the folder name and appends worktree rows.

**Code**

`src/shared/ipc.ts` (modify: add above `RepoListItemSchema`, and replace that schema)
```ts
/** `wt_` plus 8 lowercase hex characters. Also a valid `RepoNameSchema` value. */
export const WORKTREE_ID = /^wt_[0-9a-f]{8}$/;

export function isWorktreeId(name: string): boolean {
  return WORKTREE_ID.test(name);
}

export const RepoListItemSchema = z.object({
  name: RepoNameSchema,
  /** What the left menu and the chat header show. */
  label: z.string().min(1).max(300),
  /** True when this row is a git worktree chat, not a workspace folder. */
  worktree: z.boolean(),
  /** Workspace repo name this worktree was cut from. Null for a workspace repo. */
  parent: z.string().min(1).max(255).nullable(),
  state: ChatStateSchema,
  pendingQuestion: z.boolean(),
  hasHistory: z.boolean(),
});
```

`src/main/chat/session-manager.ts` (modify: the object returned inside `repos`)
```ts
return {
  name: repo.name,
  label: repo.name,
  worktree: false,
  parent: null,
  state: live?.state ?? (current.setupComplete ? "ready" : "needsSetup"),
  pendingQuestion: live?.pendingQuestion !== undefined,
  hasHistory: store.hasChatHistory(repo.path),
};
```

`src/renderer/state.ts` (modify: the object passed to `rowFromSlice` inside `shownStatus`)
```ts
return rowFromSlice(
  { name: ".", label: ".", worktree: false, parent: null, state: rowState, pendingQuestion: false, hasHistory: false },
  slice,
).state;
```

`scripts/sidebar-check.ts`, `scripts/github-check.ts`, and `scripts/jira-check.ts` (modify: the `repo` helper return)
```ts
return {
  name,
  label: name,
  worktree: false,
  parent: null,
  state,
  pendingQuestion: state === "awaitingAnswer",
  hasHistory,
};
```

`scripts/context-check.ts` (modify: the `repoRow` helper return, same fields)
```ts
return {
  name,
  label: name,
  worktree: false,
  parent: null,
  state,
  pendingQuestion: state === "awaitingAnswer",
  hasHistory,
};
```

`scripts/sidebar-check.ts` (append a test that the new fields round-trip through the reducer)
```ts
test("a listed repo keeps its label and worktree flag", () => {
  const state = app([repo("api", true)], { kind: "home" });
  const next = reducer(state, { type: "repos", repos: [repo("api", true)] });
  assert.equal(next.repos[0]?.label, "api");
  assert.equal(next.repos[0]?.worktree, false);
  assert.equal(next.repos[0]?.parent, null);
});
```

### ✅ Step 2: Run git worktree commands without a shell

Landed: `src/main/git/worktrees.ts` lists local branches, adds a checkout, and removes a clean checkout via `spawn("git", args)` with no shell. `scripts/worktree-check.ts` and `npm run check:worktree` were added. The create-again assertion now expects "already checked out" for `topic` (that checkout is live) and uses an unchecked branch `spare` for "already exists".
- **Files:** `src/main/git/worktrees.ts`, `scripts/worktree-check.ts`, `package.json`
- **Change:** One module lists local branches, adds a checkout, and removes a clean checkout. Callers pass a runner in tests. The real runner is `spawn("git", args)` with no shell, a 30 second kill, and a capped capture. Needs Step 1 only for nothing in this file. The check script is new and does not import the session manager yet.

**Code**

`src/main/git/worktrees.ts` (new file)
```ts
// git worktree list, add, and remove. spawn with an argument list, never a shell.
import { spawn } from "node:child_process";

const GIT_TIMEOUT_MS = 30_000;
const OUTPUT_CAP = 16_000;

export type GitResult = { code: number; stdout: string; stderr: string };
export type GitRunner = (args: string[], cwd: string) => Promise<GitResult>;

export class WorktreeError extends Error {
  readonly code: "not_ready" | "not_found" | "conflict" | "io_error" | "invalid_input";
  readonly retryable = false;

  constructor(code: WorktreeError["code"], message: string) {
    super(message);
    this.name = "WorktreeError";
    this.code = code;
  }
}

export type BranchRow = { name: string; checkedOut: boolean };
export type BranchList = { head: string | null; branches: BranchRow[] };
export type PorcelainWorktree = { path: string; branch: string | null };

export function spawnGit(args: string[], cwd: string): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    const out = child.stdout;
    const err = child.stderr;
    if (out === null || err === null) {
      child.kill();
      reject(new WorktreeError("io_error", "Git could not be run."));
      return;
    }
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill(), GIT_TIMEOUT_MS);
    out.setEncoding("utf8");
    err.setEncoding("utf8");
    out.on("data", (chunk: string) => {
      stdout = cap(stdout + chunk);
    });
    err.on("data", (chunk: string) => {
      stderr = cap(stderr + chunk);
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      if (error.code === "ENOENT") {
        reject(new WorktreeError("not_ready", "Git is not installed."));
        return;
      }
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

export function parsePorcelain(text: string): PorcelainWorktree[] {
  const rows: PorcelainWorktree[] = [];
  let current: PorcelainWorktree | null = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("worktree ")) {
      if (current !== null) rows.push(current);
      current = { path: line.slice("worktree ".length), branch: null };
      continue;
    }
    if (current !== null && line.startsWith("branch ")) {
      const ref = line.slice("branch ".length);
      const prefix = "refs/heads/";
      current.branch = ref.startsWith(prefix) ? ref.slice(prefix.length) : null;
    }
  }
  if (current !== null) rows.push(current);
  return rows;
}

export async function listLocalBranches(repoPath: string, run: GitRunner = spawnGit): Promise<BranchList> {
  await assertGitRepo(repoPath, run);
  const [refs, listed, head] = await Promise.all([
    run(["for-each-ref", "--format=%(refname:short)", "refs/heads"], repoPath),
    run(["worktree", "list", "--porcelain"], repoPath),
    run(["rev-parse", "--abbrev-ref", "HEAD"], repoPath),
  ]);
  if (refs.code !== 0 || listed.code !== 0 || head.code !== 0) {
    throw new WorktreeError("io_error", "The branch list could not be read.");
  }
  const checked = new Set(parsePorcelain(listed.stdout).map((row) => row.branch).filter((name): name is string => name !== null));
  const names = refs.stdout.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  const headName = head.stdout.trim();
  return {
    head: headName === "" || headName === "HEAD" ? null : headName,
    branches: names.map((name) => ({ name, checkedOut: checked.has(name) })),
  };
}

export async function createCheckout(input: {
  repoPath: string;
  branch: string;
  create: boolean;
  dest: string;
  run?: GitRunner;
}): Promise<void> {
  const run = input.run ?? spawnGit;
  await assertGitRepo(input.repoPath, run);
  const format = await run(["check-ref-format", "--branch", input.branch], input.repoPath);
  if (format.code !== 0) throw new WorktreeError("invalid_input", "That branch name is not valid.");
  const listed = await listLocalBranches(input.repoPath, run);
  const existing = listed.branches.find((row) => row.name === input.branch);
  if (existing?.checkedOut === true) throw new WorktreeError("conflict", "That branch is already checked out.");
  if (input.create && existing !== undefined) {
    throw new WorktreeError("conflict", "That branch already exists. Pick it from the list.");
  }
  if (!input.create && existing === undefined) throw new WorktreeError("not_found", "That branch does not exist.");
  const args = input.create
    ? ["worktree", "add", "-b", input.branch, input.dest, "HEAD"]
    : ["worktree", "add", input.dest, input.branch];
  const added = await run(args, input.repoPath);
  if (added.code !== 0) throw addFailure(added.stderr);
}

export async function deleteCheckout(repoPath: string, dest: string, run: GitRunner = spawnGit): Promise<void> {
  const removed = await run(["worktree", "remove", dest], repoPath);
  if (removed.code === 0) return;
  const text = `${removed.stderr}\n${removed.stdout}`;
  if (text.includes("modified or untracked") || text.includes("use --force")) {
    throw new WorktreeError("conflict", "This worktree has uncommitted changes. Commit or discard them, then remove it.");
  }
  throw new WorktreeError("io_error", "The worktree could not be removed.");
}

async function assertGitRepo(repoPath: string, run: GitRunner): Promise<void> {
  let result: GitResult;
  try {
    result = await run(["rev-parse", "--is-inside-work-tree"], repoPath);
  } catch (error) {
    if (error instanceof WorktreeError) throw error;
    throw new WorktreeError("io_error", "Git could not be run.");
  }
  if (result.code !== 0 || result.stdout.trim() !== "true") {
    throw new WorktreeError("not_ready", "This folder is not a git repo.");
  }
}

function addFailure(stderr: string): WorktreeError {
  if (stderr.includes("already checked out") || stderr.includes("already used by worktree")) {
    return new WorktreeError("conflict", "That branch is already checked out.");
  }
  if (stderr.includes("already exists")) {
    return new WorktreeError("conflict", "That branch already exists. Pick it from the list.");
  }
  return new WorktreeError("io_error", "The worktree could not be created.");
}

function cap(text: string): string {
  return text.length > OUTPUT_CAP ? text.slice(0, OUTPUT_CAP) : text;
}
```

`package.json` (modify: add to `scripts`, after `check:markdown`)
```json
"check:worktree": "node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/worktree-check.ts"
```

`scripts/worktree-check.ts` (new file)
```ts
// Git worktree list, add, and remove. Uses a temp repo. Does not start Electron.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/worktree-check.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  WorktreeError,
  createCheckout,
  deleteCheckout,
  listLocalBranches,
  parsePorcelain,
} from "../src/main/git/worktrees.ts";

const root = mkdtempSync(path.join(tmpdir(), "mango-worktree-"));
const repo = path.join(root, "repo");

test.after(() => {
  rmSync(root, { recursive: true, force: true });
});

function git(cwd: string, args: string[]): void {
  execFileSync("git", args, { cwd, stdio: "pipe" });
}

test("porcelain keeps the branch after refs/heads/", () => {
  const rows = parsePorcelain(
    ["worktree /main", "HEAD abc", "branch refs/heads/main", "", "worktree /other", "HEAD def", "detached", ""].join("\n"),
  );
  assert.deepEqual(rows, [
    { path: "/main", branch: "main" },
    { path: "/other", branch: null },
  ]);
});

test("add, refuse a checked-out branch, keep a dirty checkout, and remove a clean one", async () => {
  mkdirSync(repo);
  git(repo, ["init", "-b", "main"]);
  git(repo, ["config", "user.email", "worktree-check@example.com"]);
  git(repo, ["config", "user.name", "Worktree Check"]);
  writeFileSync(path.join(repo, "readme.txt"), "one\n");
  git(repo, ["add", "readme.txt"]);
  git(repo, ["commit", "-m", "init"]);
  git(repo, ["branch", "feature"]);
  const listed = await listLocalBranches(repo);
  assert.equal(listed.head, "main");
  assert.equal(listed.branches.find((row) => row.name === "feature")?.checkedOut, false);
  assert.equal(listed.branches.find((row) => row.name === "main")?.checkedOut, true);

  const featureDir = path.join(root, "feature");
  const topicDir = path.join(root, "topic");
  await createCheckout({ repoPath: repo, branch: "feature", create: false, dest: featureDir });
  await createCheckout({ repoPath: repo, branch: "topic", create: true, dest: topicDir });
  const added = await listLocalBranches(repo);
  assert.equal(added.branches.find((row) => row.name === "feature")?.checkedOut, true);
  assert.equal(added.branches.find((row) => row.name === "topic")?.checkedOut, true);

  await assert.rejects(
    () => createCheckout({ repoPath: repo, branch: "feature", create: false, dest: path.join(root, "again") }),
    (error: unknown) => error instanceof WorktreeError && error.code === "conflict" && error.message === "That branch is already checked out.",
  );
  git(repo, ["branch", "spare"]);
  await assert.rejects(
    () => createCheckout({ repoPath: repo, branch: "topic", create: true, dest: path.join(root, "topic-2") }),
    (error: unknown) => error instanceof WorktreeError && error.message === "That branch is already checked out.",
  );
  await assert.rejects(
    () => createCheckout({ repoPath: repo, branch: "spare", create: true, dest: path.join(root, "spare") }),
    (error: unknown) => error instanceof WorktreeError && error.message === "That branch already exists. Pick it from the list.",
  );
  await assert.rejects(
    () => createCheckout({ repoPath: repo, branch: "missing", create: false, dest: path.join(root, "missing") }),
    (error: unknown) => error instanceof WorktreeError && error.code === "not_found",
  );

  writeFileSync(path.join(featureDir, "extra.txt"), "dirty\n");
  await assert.rejects(
    () => deleteCheckout(repo, featureDir),
    (error: unknown) => error instanceof WorktreeError && error.code === "conflict",
  );
  await deleteCheckout(repo, topicDir);
  const removed = await listLocalBranches(repo);
  assert.equal(removed.branches.some((row) => row.name === "topic"), true);
  assert.equal(removed.branches.find((row) => row.name === "topic")?.checkedOut, false);

  const empty = path.join(root, "empty");
  mkdirSync(empty);
  await assert.rejects(
    () => listLocalBranches(empty),
    (error: unknown) => error instanceof WorktreeError && error.code === "not_ready",
  );
});
```

### ✅ Step 3: Remember worktrees in userData

Landed: `createWorktreeStore` reads and writes `userData/worktrees.json`, and a file that does not parse is renamed aside. `scripts/worktree-check.ts` appends a round-trip test.
- **Files:** `src/main/store/worktree-store.ts`, `scripts/worktree-check.ts`
- **Change:** `worktrees.json` is the list of checkouts. A file that does not parse is renamed aside, same idea as `settings.json`. The checkout directory itself is created by git in Step 4. Needs Step 2 only so the check file exists to append to.

**Code**

`src/main/store/worktree-store.ts` (new file)
```ts
// userData/worktrees.json. The checkout directories live in userData/worktrees/<id>/.
import { existsSync, readFileSync, renameSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { writeAtomic } from "./atomic-write.js";

const RecordSchema = z.object({
  id: z.string().regex(/^wt_[0-9a-f]{8}$/),
  parentName: z.string().min(1),
  parentPath: z.string().min(1),
  branch: z.string().min(1),
  path: z.string().min(1),
});

export type WorktreeRecord = z.infer<typeof RecordSchema>;

const FileSchema = z.array(RecordSchema);

export type WorktreeStore = {
  dir(): string;
  list(): WorktreeRecord[];
  get(id: string): WorktreeRecord | null;
  add(record: WorktreeRecord): void;
  remove(id: string): void;
};

export function createWorktreeStore(options: { userDataDir: string }): WorktreeStore {
  const file = path.join(options.userDataDir, "worktrees.json");
  const directory = path.join(options.userDataDir, "worktrees");

  function read(): WorktreeRecord[] {
    if (!existsSync(file)) return [];
    let raw: string;
    try {
      raw = readFileSync(file, "utf8");
    } catch {
      return [];
    }
    try {
      const parsed = FileSchema.safeParse(JSON.parse(raw) as unknown);
      if (parsed.success) return parsed.data;
    } catch {
      // Rename the unreadable file and start from an empty list.
    }
    try {
      renameSync(file, `${file}.${Date.now()}.corrupt`);
    } catch {
      // The next add overwrites it through writeAtomic.
    }
    return [];
  }

  function write(records: WorktreeRecord[]): void {
    writeAtomic(file, JSON.stringify(records, null, 2));
  }

  function list(): WorktreeRecord[] {
    return read();
  }

  function get(id: string): WorktreeRecord | null {
    return read().find((record) => record.id === id) ?? null;
  }

  function add(record: WorktreeRecord): void {
    const checked = RecordSchema.parse(record);
    const records = read();
    if (records.some((row) => row.id === checked.id)) throw new Error("That worktree id already exists.");
    records.push(checked);
    write(records);
  }

  function remove(id: string): void {
    write(read().filter((record) => record.id !== id));
  }

  return { dir: () => directory, list, get, add, remove };
}
```

`scripts/worktree-check.ts` (append the test, and add `createWorktreeStore` to the existing import from `../src/main/store/worktree-store.ts`. `mkdtempSync`, `rmSync`, `tmpdir`, `path`, and `writeFileSync` are already imported in Step 2.)
```ts
test("a worktree record round-trips and a bad file is dropped", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mango-wt-store-"));
  try {
    const store = createWorktreeStore({ userDataDir: dir });
    assert.deepEqual(store.list(), []);
    store.add({
      id: "wt_abcd1234",
      parentName: ".",
      parentPath: "/repo",
      branch: "feature",
      path: path.join(store.dir(), "wt_abcd1234"),
    });
    assert.equal(store.get("wt_abcd1234")?.branch, "feature");
    assert.equal(store.get("wt_00000000"), null);
    store.remove("wt_abcd1234");
    assert.equal(store.get("wt_abcd1234"), null);
    writeFileSync(path.join(dir, "worktrees.json"), "{");
    assert.deepEqual(store.list(), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
```

### ✅ Step 4: Resolve a worktree id like a repo

Landed: The session manager lists, adds, and removes worktrees, and `resolve` returns the worktree path for a `wt_` id. `flow:worktree.branches`, `flow:worktree.add`, and `flow:worktree.remove` are registered. The check script appends a session-manager test.
Review fix: `scripts/repos-check.ts` passes a worktree store into every `createSessionManager` call, and `repos()` asserts `label`, `worktree`, and `parent`.
- **Files:** `src/main/chat/session-manager.ts`, `src/main/index.ts`, `src/shared/ipc.ts`, `src/main/ipc.ts`, `scripts/worktree-check.ts`, `scripts/repos-check.ts`
- **Change:** The session manager creates, lists, and removes worktrees, and `resolve` returns the worktree path for a `wt_` id. Chat send, rules, markdown, and Open in Cursor already call `repoPath`, so they follow the worktree without further changes. `flow:chat.reset` still only clears messages. Needs Steps 1–3.

**Code**

`src/shared/ipc.ts` (modify: add a branch schema next to `WORKTREE_ID`, and add three commands after `flow:repos.list`)
```ts
const BranchNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(250)
  .refine((name) => !name.includes("\0") && !name.startsWith("-"), "Bad branch");

const BranchListSchema = z.object({
  head: z.string().min(1).nullable(),
  branches: z.array(z.object({ name: z.string().min(1), checkedOut: z.boolean() })),
});
```

```ts
"flow:worktree.branches": {
  input: z.object({ repo: RepoNameSchema }).strict(),
  output: BranchListSchema,
},
"flow:worktree.add": {
  input: z.object({ repo: RepoNameSchema, branch: BranchNameSchema, create: z.boolean() }).strict(),
  output: z.object({ name: RepoNameSchema, label: z.string().min(1).max(300) }),
},
"flow:worktree.remove": {
  input: z.object({ repo: RepoNameSchema }).strict(),
  output: None,
},
```

`src/main/ipc.ts` (modify: add these cases immediately after the `flow:repos.list` case)
```ts
case "flow:worktree.branches":
  return manager.branches((input as InputOf<"flow:worktree.branches">).repo) as Promise<OutputOf<C>>;
case "flow:worktree.add": {
  const body = input as InputOf<"flow:worktree.add">;
  return manager.addWorktree(body.repo, body.branch, body.create) as Promise<OutputOf<C>>;
}
case "flow:worktree.remove":
  await manager.removeWorktree((input as InputOf<"flow:worktree.remove">).repo);
  return {} as OutputOf<C>;
```

`src/main/index.ts` (modify: import and pass the store)
```ts
import { createWorktreeStore } from "./store/worktree-store.js";
```

```ts
const worktrees = createWorktreeStore({ userDataDir: app.getPath("userData") });
const manager = createSessionManager({
  store,
  worktrees,
  files,
  emit: (event) => publish(host, event),
  listModels: (key) => models.listModels(key),
  createAgents: (ask) => createAgentService({ ask }),
});
```

`src/main/chat/session-manager.ts` (modify: imports, the options type, `SessionManager`, `resolve`, `repos`, and the returned object)

Add to the imports:
```ts
import { randomBytes } from "node:crypto";
import { mkdirSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { isWorktreeId } from "../../shared/ipc.js";
import { WorktreeError, createCheckout, deleteCheckout, listLocalBranches } from "../git/worktrees.js";
import type { WorktreeRecord, WorktreeStore } from "../store/worktree-store.js";
```

`realpathSync` is already imported from `node:fs`. Merge the fs import into one line: `import { mkdirSync, realpathSync, statSync } from "node:fs";`. Do not leave a second `realpathSync` import.

Add to `SessionManager`:
```ts
branches(repo: string): Promise<{ head: string | null; branches: { name: string; checkedOut: boolean }[] }>;
addWorktree(repo: string, branch: string, create: boolean): Promise<{ name: string; label: string }>;
removeWorktree(repo: string): Promise<void>;
```

Add `worktrees: WorktreeStore` to `createSessionManager` options, and `const { store, files, emit, worktrees } = options;`.

Replace `resolve` and add the helpers below it:
```ts
function workspaceRepo(name: string): RepoRecord {
  const found = store.listRepos(chosenFolder()).find((repo) => repo.name === name);
  if (found === undefined) throw new SessionError("not_found", "Unknown repo", false);
  return found;
}

function resolve(name: string): RepoRecord {
  const scanned = store.listRepos(chosenFolder()).find((repo) => repo.name === name);
  if (scanned !== undefined) return scanned;
  if (!isWorktreeId(name)) throw new SessionError("not_found", "Unknown repo", false);
  const record = worktrees.get(name);
  if (record === null) throw new SessionError("not_found", "Unknown repo", false);
  const parent = store.listRepos(chosenFolder()).find((repo) => repo.name === record.parentName && repo.path === record.parentPath);
  if (parent === undefined) throw new SessionError("not_found", "Unknown repo", false);
  if (!isDirectory(record.path)) {
    worktrees.remove(name);
    throw new SessionError("not_found", "That worktree is missing.", false);
  }
  return { name: record.id, path: record.path };
}

function parentOf(name: string): RepoRecord {
  if (!isWorktreeId(name)) return workspaceRepo(name);
  const record = worktrees.get(name);
  if (record === null) throw new SessionError("not_found", "Unknown repo", false);
  return workspaceRepo(record.parentName);
}

function repoLabel(repo: RepoRecord): string {
  return repo.name === "." ? path.basename(repo.path) : repo.name;
}

function worktreeLabel(parent: RepoRecord, branch: string, many: boolean): string {
  if (!many) return branch;
  return `${repoLabel(parent)} · ${branch}`;
}

function rowFor(repo: RepoRecord, setupComplete: boolean): RepoListItem {
  const session = sessions.get(repo.name);
  const live = session && session.path() === repo.path ? session.state() : null;
  return {
    name: repo.name,
    label: repoLabel(repo),
    worktree: false,
    parent: null,
    state: live?.state ?? (setupComplete ? "ready" : "needsSetup"),
    pendingQuestion: live?.pendingQuestion !== undefined,
    hasHistory: store.hasChatHistory(repo.path),
  };
}

function freshId(): string {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = `wt_${randomBytes(4).toString("hex")}`;
    if (worktrees.get(id) === null) return id;
  }
  throw new SessionError("io_error", "Could not choose a worktree id.", false);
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
  if (error instanceof WorktreeError) return new SessionError(error.code, error.message, false);
  return new SessionError("io_error", errorText(error), false);
}
```

Replace `repos` with:
```ts
function repos(): RepoListItem[] {
  const current = store.view();
  if (current.folder === null || current.folderMissing) return [];
  const scanned = store.listRepos(current.folder);
  const many = scanned.length > 1;
  const rows = scanned.map((repo) => rowFor(repo, current.setupComplete));
  for (const record of worktrees.list()) {
    const parent = scanned.find((repo) => repo.name === record.parentName && repo.path === record.parentPath);
    if (parent === undefined) continue;
    if (!isDirectory(record.path)) {
      worktrees.remove(record.id);
      continue;
    }
    const session = sessions.get(record.id);
    const live = session && session.path() === record.path ? session.state() : null;
    rows.push({
      name: record.id,
      label: worktreeLabel(parent, record.branch, many),
      worktree: true,
      parent: parent.name,
      state: live?.state ?? (current.setupComplete ? "ready" : "needsSetup"),
      pendingQuestion: live?.pendingQuestion !== undefined,
      hasHistory: store.hasChatHistory(record.path),
    });
  }
  return rows;
}
```

Add these methods next to `reset`, and put them on the returned object:
```ts
async function branches(name: string): Promise<{ head: string | null; branches: { name: string; checkedOut: boolean }[] }> {
  const parent = parentOf(name);
  try {
    return await listLocalBranches(parent.path);
  } catch (error) {
    throw asSession(error);
  }
}

async function addWorktree(name: string, branch: string, create: boolean): Promise<{ name: string; label: string }> {
  if (shuttingDown) throw new SessionError("not_ready", "The app is closing", false);
  const parent = parentOf(name);
  const scanned = store.listRepos(chosenFolder());
  const id = freshId();
  const dest = path.join(worktrees.dir(), id);
  mkdirSync(path.dirname(dest), { recursive: true });
  try {
    await createCheckout({ repoPath: parent.path, branch, create, dest });
  } catch (error) {
    throw asSession(error);
  }
  let real: string;
  try {
    real = realpathSync(dest);
  } catch (error) {
    await deleteCheckout(parent.path, dest).catch(() => undefined);
    throw asSession(error);
  }
  const record: WorktreeRecord = { id, parentName: parent.name, parentPath: parent.path, branch, path: real };
  try {
    worktrees.add(record);
  } catch (error) {
    await deleteCheckout(parent.path, real).catch(() => undefined);
    throw asSession(error);
  }
  return { name: id, label: worktreeLabel(parent, branch, scanned.length > 1) };
}

async function removeWorktree(name: string): Promise<void> {
  if (!isWorktreeId(name)) throw new SessionError("not_found", "That chat is not a worktree.", false);
  const record = worktrees.get(name);
  if (record === null) throw new SessionError("not_found", "Unknown repo", false);
  const parent = store.listRepos(chosenFolder()).find((repo) => repo.name === record.parentName && repo.path === record.parentPath);
  if (parent === undefined) throw new SessionError("not_found", "Unknown repo", false);
  const session = sessions.get(name);
  if (session?.isBusy()) throw new SessionError("conflict", "Wait for the current message to finish", false);
  if (session !== undefined) {
    sessions.delete(name);
    await session.dispose();
  }
  try {
    await deleteCheckout(parent.path, record.path);
  } catch (error) {
    throw asSession(error);
  }
  worktrees.remove(name);
  try {
    store.writeChat(record.path, { agentId: null, messages: [], contextTokens: null });
  } catch {
    // The checkout is gone. A leftover chat file is unused because the id is gone.
  }
}
```

`scripts/worktree-check.ts` (append; import `createSessionManager` from `../src/main/chat/session-manager.ts`, `createSettingsStore` from `../src/main/store/settings-store.ts`, `createWorktreeStore` from the store module, and `unlinkSync` from `node:fs`)
```ts
test("the session manager opens a worktree and refuses a dirty remove", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-session-"));
  const folder = path.join(data, "repo");
  mkdirSync(folder);
  git(folder, ["init", "-b", "main"]);
  git(folder, ["config", "user.email", "worktree-check@example.com"]);
  git(folder, ["config", "user.name", "Worktree Check"]);
  writeFileSync(path.join(folder, "readme.txt"), "one\n");
  git(folder, ["add", "readme.txt"]);
  git(folder, ["commit", "-m", "init"]);
  git(folder, ["branch", "feature"]);
  const store = createSettingsStore({
    userDataDir: data,
    secrets: {
      isEncryptionAvailable: () => false,
      encryptString: () => Buffer.alloc(0),
      decryptString: () => "",
    },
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
  const listed = await manager.branches(".");
  assert.equal(listed.branches.find((row) => row.name === "main")?.checkedOut, true);
  const added = await manager.addWorktree(".", "feature", false);
  assert.equal(isWorktreeId(added.name), true);
  assert.equal(added.label, "feature");
  const rows = manager.repos();
  const worktree = rows.find((row) => row.worktree);
  assert.equal(worktree?.name, added.name);
  assert.equal(worktree?.parent, ".");
  assert.notEqual(manager.repoPath(added.name), manager.repoPath("."));
  const checkout = manager.repoPath(added.name);
  writeFileSync(path.join(checkout, "extra.txt"), "dirty\n");
  await assert.rejects(
    () => manager.removeWorktree(added.name),
    (error: unknown) => error instanceof SessionError && error.code === "conflict",
  );
  assert.equal(manager.repos().some((row) => row.name === added.name), true);
  unlinkSync(path.join(checkout, "extra.txt"));
  await manager.removeWorktree(added.name);
  assert.equal(manager.repos().some((row) => row.worktree), false);
  await assert.rejects(
    () => manager.addWorktree(".", "no-such", false),
    (error: unknown) => error instanceof SessionError && error.code === "not_found",
  );
});
```

Add `import { isWorktreeId } from "../src/shared/ipc.ts";` and `import { SessionError } from "../src/main/chat/chat-session.ts";` in that same append. `git`, `mkdtempSync`, `tmpdir`, `mkdirSync`, and `writeFileSync` are already in the Step 2 file.

### ✅ Step 5: Show the button, the picker, and the worktree row

Landed: New worktree opens `WorktreeDialog`, the left menu shows `label` and keeps a parent row, and Remove on a worktree calls `flow:worktree.remove`. Boot still opens the single workspace repo when worktree rows are present.
- **Files:** `src/renderer/state.ts`, `src/renderer/chat/WorktreeDialog.tsx`, `src/renderer/chat/Chat.tsx`, `src/renderer/app/RepoPanes.tsx`, `src/renderer/app/use-chat.ts`, `src/renderer/app/use-session.ts`, `src/renderer/app/use-setup.ts`, `src/renderer/app/AppScreen.tsx`, `src/renderer/sidebar/RepoSidebar.tsx`, `src/renderer/styles.css`, `scripts/sidebar-check.ts`
- **Change:** The header button loads branches and adds a checkout. The left menu shows the label, keeps a parent row while a worktree exists, and Remove on a worktree calls `flow:worktree.remove`. Boot still opens the single workspace repo when worktree rows are also present. Needs Step 4.

**Code**

`src/renderer/state.ts` (modify: `SidebarRow`, `sidebarRows`, and add `workspaceRepos` above `viewForRepos`)
```ts
export type SidebarRow = {
  name: string;
  label: string;
  worktree: boolean;
  status: "idle" | "running" | "waiting" | "error";
  unseen: boolean;
  active: boolean;
  side: { role: SideRole; active: boolean } | null;
};

export function sidebarRows(state: AppState): SidebarRow[] {
  const rows: SidebarRow[] = [];
  const parents = new Set(state.repos.filter((row) => row.worktree && row.parent !== null).map((row) => row.parent));
  for (const row of state.repos) {
    const slice = state.chats[row.name];
    const current = state.view.kind === "repo" && state.view.repo === row.name;
    const watch = state.sides[row.name];
    const watchingHere = state.watchingRepo === row.name;
    const active = current && !paneOpen(state) && !watchingHere;
    const keepParent = !row.worktree && parents.has(row.name);
    if (
      !row.worktree &&
      !keepParent &&
      watch === undefined &&
      !current &&
      !row.hasHistory &&
      !isBusyState(row.state) &&
      slice?.unseen !== true &&
      slice?.banner == null
    )
      continue;
    let status: SidebarRow["status"] = "idle";
    if (row.state === "awaitingAnswer") status = "waiting";
    else if (row.state === "streaming" || row.state === "stopping") status = "running";
    else if (slice?.banner != null) status = "error";
    rows.push({
      name: row.name,
      label: row.label,
      worktree: row.worktree,
      status,
      unseen: slice?.unseen === true,
      active,
      side:
        watch === undefined
          ? null
          : { role: watch.role, active: watchingHere && !paneOpen(state) && !state.instructionsOpen },
    });
  }
  return rows;
}

export function workspaceRepos(repos: readonly RepoListItem[]): RepoListItem[] {
  return repos.filter((row) => !row.worktree);
}
```

Replace `viewForRepos` so a worktree does not count as a second workspace repo:
```ts
function viewForRepos(repos: readonly RepoListItem[]): View {
  const only = workspaceRepos(repos);
  if (only.length !== 1 || only[0] === undefined) return { kind: "home" };
  return { kind: "repo", repo: only[0].name };
}
```

`src/renderer/chat/WorktreeDialog.tsx` (new file)
```tsx
import { useEffect, useState } from "react";

export type WorktreeBranch = { name: string; checkedOut: boolean };

type WorktreeDialogProps = {
  onClose: () => void;
  load: () => Promise<{ head: string | null; branches: WorktreeBranch[] } | string>;
  onAdd: (branch: string, create: boolean) => Promise<string | null>;
};

export function WorktreeDialog({ onClose, load, onAdd }: WorktreeDialogProps) {
  const [branches, setBranches] = useState<WorktreeBranch[] | null>(null);
  const [head, setHead] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void load().then((result) => {
      if (cancelled) return;
      if (typeof result === "string") {
        setError(result);
        setBranches([]);
        return;
      }
      setHead(result.head);
      setBranches(result.branches);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function add(branch: string, create: boolean): Promise<void> {
    const trimmed = branch.trim();
    if (trimmed === "" || busy) return;
    setBusy(true);
    setError(null);
    const message = await onAdd(trimmed, create);
    setBusy(false);
    if (message === null) onClose();
    else setError(message);
  }

  const start = head === null ? "the current commit" : head;

  return (
    <div className="dialog-back">
      <div className="dialog worktree-dialog" role="dialog" aria-labelledby="worktree-title">
        <h2 id="worktree-title">New worktree</h2>
        <p>Pick a branch, or type a new name. A new branch starts from {start}. The current chat stays on this folder.</p>
        {error ? <p className="notice">{error}</p> : null}
        {branches === null ? <p>Loading branches</p> : null}
        {branches !== null && branches.length > 0 ? (
          <ul className="branch-list">
            {branches.map((branch) => (
              <li key={branch.name}>
                <button
                  type="button"
                  className="btn"
                  disabled={busy || branch.checkedOut}
                  onClick={() => void add(branch.name, false)}
                >
                  {branch.name}
                  {branch.checkedOut ? " (checked out)" : ""}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <label className="sr" htmlFor="worktree-branch">
          New branch name
        </label>
        <input
          id="worktree-branch"
          type="text"
          value={name}
          maxLength={250}
          disabled={busy}
          onChange={(event) => setName(event.target.value)}
        />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn" disabled={busy || name.trim() === ""} onClick={() => void add(name, true)}>
            Create branch
          </button>
        </div>
      </div>
    </div>
  );
}
```

`src/renderer/chat/Chat.tsx` (modify: import, props, header title, button, and dialog)

Add `import { WorktreeDialog } from "./WorktreeDialog.js";`.

Add to `ChatProps`:
```ts
heading: string;
onWorktreeBranches: () => Promise<{ head: string | null; branches: { name: string; checkedOut: boolean }[] } | string>;
onWorktreeAdd: (branch: string, create: boolean) => Promise<string | null>;
```

Inside `Chat`, add `const [worktreeOpen, setWorktreeOpen] = useState(false);`.

Replace the meta span so a worktree shows its label. `repoName` stays the id used by `useOpenFile`:
```tsx
<span className="meta" title={props.heading}>
  {props.heading === "." || props.heading === "" ? folderName(props.folder) : props.heading}
</span>
```

Insert this button immediately before the Reset chat button:
```tsx
<button
  type="button"
  className="btn"
  title="New worktree"
  disabled={busy || props.pending}
  onClick={() => setWorktreeOpen(true)}
>
  New worktree
</button>
```

Render the dialog next to the reset confirm dialog, as a sibling inside the section:
```tsx
{worktreeOpen ? (
  <WorktreeDialog
    onClose={() => setWorktreeOpen(false)}
    load={props.onWorktreeBranches}
    onAdd={props.onWorktreeAdd}
  />
) : null}
```

`src/renderer/app/RepoPanes.tsx` (modify: `ChatPaneProps` and the `<Chat>` element)

Add to `ChatPaneProps`:
```ts
loadWorktreeBranches: (repo: string) => Promise<{ head: string | null; branches: { name: string; checkedOut: boolean }[] } | string>;
addWorktree: (repo: string, branch: string, create: boolean) => Promise<string | null>;
```

Pass them through `ChatPane`'s argument list. On `<Chat>` add:
```tsx
heading={state.repos.find((item) => item.name === repoName)?.label ?? repoName}
onWorktreeBranches={() => loadWorktreeBranches(repoName)}
onWorktreeAdd={(branch, create) => addWorktree(repoName, branch, create)}
```

`src/renderer/app/use-chat.ts` (modify: import `workspaceRepos`, filter mentions, and add two functions)

In `sendHome`, replace the name list:
```ts
const names = workspaceRepos(stateRef.current.repos).map((row) => row.name);
```

Add:
```ts
async function loadWorktreeBranches(
  repo: string,
): Promise<{ head: string | null; branches: { name: string; checkedOut: boolean }[] } | string> {
  const result = await window.flow.invoke("flow:worktree.branches", { repo });
  if (!result.ok) return result.error.message;
  return result.value;
}

async function addWorktree(repo: string, branch: string, create: boolean): Promise<string | null> {
  const result = await window.flow.invoke("flow:worktree.add", { repo, branch, create });
  if (!result.ok) return result.error.message;
  await session.refreshRepos();
  await session.openChat(result.value.name);
  return null;
}

async function removeWorktree(repo: string): Promise<void> {
  setPending(true);
  const result = await window.flow.invoke("flow:worktree.remove", { repo });
  if (!result.ok) {
    setPending(false);
    dispatch({ type: "banner", repo, banner: bannerFrom(result.error) });
    return;
  }
  const listed = await window.flow.invoke("flow:repos.list", {});
  setPending(false);
  if (listed.ok) dispatch({ type: "repos", repos: listed.value.repos });
  const viewing = stateRef.current.view.kind === "repo" && stateRef.current.view.repo === repo;
  if (!viewing) return;
  const opened = listed.ok ? listed.value.repos.filter((row) => !row.worktree) : [];
  if (opened.length === 1 && opened[0] !== undefined) await session.openChat(opened[0].name);
  else dispatch({ type: "open-home" });
}
```

Return `loadWorktreeBranches`, `addWorktree`, and `removeWorktree` from `useChat` next to `resetChat`.

`src/renderer/app/use-session.ts` (modify: the boot branch that treats one repo as the open chat)

Import `workspaceRepos` from `../state.js`. Replace `repos.length === 1` with the workspace list:
```ts
const repos = listed.ok ? listed.value.repos : [];
const opened = workspaceRepos(repos);
if (opened.length === 1 && opened[0] !== undefined) {
  const repo = opened[0].name;
```

The rest of that boot block stays, including `view: { kind: "repo", repo }` and passing the full `repos` array (workspace rows and worktree rows) on the boot action.

`src/renderer/app/use-setup.ts` (modify: the `only` lookup after a folder save)

Import `workspaceRepos`. Replace `const only = repos.length === 1 ? repos[0] : undefined;` with:
```ts
const opened = workspaceRepos(repos);
const only = opened.length === 1 ? opened[0] : undefined;
```

`src/renderer/app/AppScreen.tsx` (modify: which repo is on screen, the home mention list, ChatPane props, and Remove)

```ts
const opened = workspaceRepos(state.repos);
const repo = state.view.kind === "repo" ? state.view.repo : opened.length === 1 ? (opened[0]?.name ?? null) : null;
```

Home mentions, so a worktree id is not an `@` name:
```tsx
repos={opened.map((row) => row.name)}
```

Pass `loadWorktreeBranches={chat.loadWorktreeBranches}` and `addWorktree={chat.addWorktree}` into `ChatPane` (the existing `chatPane` element in this file).

Replace the sidebar `onRemove`:
```tsx
onRemove={(name) => {
  const row = state.repos.find((item) => item.name === name);
  if (row?.worktree) void chat.removeWorktree(name);
  else void chat.resetChat(name);
}}
```

`src/renderer/sidebar/RepoSidebar.tsx` (modify: the row label and the confirm copy)

Add `label` and `worktree` are already on `SidebarRow` after the state change. Show `row.label` in the repo name span. Use `row.label` in the Cursor and Remove `title` and `aria-label` strings.

Replace the confirm paragraph:
```tsx
<p>
  {confirming.worktree
    ? `This deletes the checkout for ${confirming.label} when it has no uncommitted changes. The branch stays. A checkout with uncommitted changes is kept.`
    : `This clears the conversation for ${confirming.label} and takes it off the list. The next message starts a new agent.`}
</p>
```

`src/renderer/styles.css` (modify: add after the `.dialog p` rule)
```css
.worktree-dialog { width: min(440px, 92%); }
.branch-list { list-style: none; margin: 8px 0; padding: 0; max-height: 220px; overflow: auto; display: grid; gap: 4px; }
.branch-list .btn { text-align: left; }
```

`scripts/sidebar-check.ts` (append)
```ts
test("a worktree row stays with no history, and its parent stays too", () => {
  const parent = repo(".", false);
  const worktree: RepoListItem = {
    name: "wt_abcd1234",
    label: "feature",
    worktree: true,
    parent: ".",
    state: "ready",
    pendingQuestion: false,
    hasHistory: false,
  };
  const state = app([parent, worktree], { kind: "repo", repo: "wt_abcd1234" });
  assert.deepEqual(
    sidebarRows(state).map((row) => [row.name, row.label, row.worktree]),
    [
      [".", ".", false],
      ["wt_abcd1234", "feature", true],
    ],
  );
  assert.equal(sidebarVisible(state), true);
});

test("one workspace repo plus a worktree still opens that repo", () => {
  const next = reducer(initialState, {
    type: "settings",
    settings,
    repos: [
      repo(".", false),
      {
        name: "wt_abcd1234",
        label: "feature",
        worktree: true,
        parent: ".",
        state: "ready",
        pendingQuestion: false,
        hasHistory: false,
      },
    ],
  });
  assert.deepEqual(next.view, { kind: "repo", repo: "." });
});
```

`sidebar-check.ts` already imports `initialState`, `reducer`, and `RepoListItem`. `initialState.settings` is null, so this `settings` action counts as a folder change and `viewForRepos` runs. One row has `worktree: false`, so the view is that repo, not home.

### ✅ Step 6: Update Documentation (always the last step)

Landed: D-23 is in `docs/decisions.md`. Architecture, session, IPC, and the README describe the worktree chat, the three commands, and `check:worktree`.
- **Files:** `docs/decisions.md`, `docs/architecture.md`, `docs/session-and-questions.md`, `docs/ipc-contract.md`, `README.md`
- **Change:** Record D-23 and fix the sentences that say a repo has only one chat and that a second checkout is out of scope. Needs Steps 1–5.

**Code**

See Documentation Update below. Apply those edits and no others.

## Edge Cases
- The main folder is not a git repo. `flow:worktree.branches` returns `not_ready` with "This folder is not a git repo." The dialog shows that sentence and creates nothing.
- Git is missing from `PATH`. The same command returns `not_ready` with "Git is not installed."
- The branch is already checked out, including by a worktree Mango did not create. The row is disabled. Add returns `conflict` with "That branch is already checked out."
- Create is asked for a name that already exists. `conflict`: "That branch already exists. Pick it from the list."
- The new name fails `git check-ref-format --branch`, or it is empty, longer than 250 characters, or starts with `-`. `invalid_input`.
- HEAD is detached. `head` is null. A new branch is still cut from that commit. The dialog says "the current commit".
- The main folder has uncommitted files. They stay there. The new checkout is a clean tree of HEAD.
- Add succeeds in git and `worktrees.json` cannot be written. Main runs `git worktree remove` on the new directory and returns `io_error`.
- The worktree directory is gone the next time it is listed. The record is dropped and the row disappears. `resolve` returns `not_found` with "That worktree is missing."
- Remove while the chat is streaming, stopping, or waiting. `conflict`: "Wait for the current message to finish." The checkout stays.
- Remove when git reports modified or untracked files. `conflict`, the record stays, the chat file stays. There is no `--force`.
- Remove of a normal repo id. `not_found`: "That chat is not a worktree." The window only calls this for `worktree: true` rows.
- Reset chat on a worktree. Messages are cleared. The checkout and the branch stay. The row stays because worktree rows are not filtered by history.
- Quit, workspace switch, or a finished agent. The checkout stays on disk. A record whose parent path is not in the current workspace is not listed and is not deleted.
- A workspace folder is also named `wt_` plus 8 hex digits. `resolve` prefers the scanned folder, so that worktree id would be hidden. The id is random; this is accepted.
- `node_modules` is absent in the worktree. The app does not install it.
- Pull request Review still uses `workspace()` repos, which are the scanned folders, not worktrees.
- The check script requires `git` on `PATH`. It is not a substitute for clicking the button in the app.

## Testing Checklist
- [ ] `npm run typecheck` passes
- [ ] `npm run check:worktree` passes
- [ ] `npm run check:sidebar` passes
- [ ] `npm run check:repos`, `npm run check:github`, `npm run check:jira`, and `npm run check:context` pass
- [ ] On a git repo, **New worktree** lists branches and disables the one that is checked out
- [ ] Picking a free branch opens an empty chat, and a send in it does not change the original folder
- [ ] Creating a new name adds that branch from the main checkout's HEAD
- [ ] Remove on a clean worktree deletes the checkout and leaves the branch
- [ ] Remove on a dirty worktree leaves the checkout and shows the conflict sentence
- [ ] Reset chat on a worktree clears messages and leaves the folder
- [ ] A workspace that is one repo still opens that chat on launch when a worktree also exists, and the left menu shows both

## Files to Modify
- ✅ `src/shared/ipc.ts`
- ✅ `src/main/git/worktrees.ts`
- ✅ `src/main/store/worktree-store.ts`
- ✅ `src/main/chat/session-manager.ts`
- ✅ `src/main/index.ts`
- ✅ `src/main/ipc.ts`
- ✅ `src/renderer/state.ts`
- ✅ `src/renderer/chat/WorktreeDialog.tsx`
- ✅ `src/renderer/chat/Chat.tsx`
- ✅ `src/renderer/app/RepoPanes.tsx`
- ✅ `src/renderer/app/use-chat.ts`
- ✅ `src/renderer/app/use-session.ts`
- ✅ `src/renderer/app/use-setup.ts`
- ✅ `src/renderer/app/AppScreen.tsx`
- ✅ `src/renderer/sidebar/RepoSidebar.tsx`
- ✅ `src/renderer/styles.css`
- ✅ `scripts/worktree-check.ts`
- ✅ `scripts/repos-check.ts`
- ✅ `scripts/sidebar-check.ts`
- ✅ `scripts/github-check.ts`
- ✅ `scripts/jira-check.ts`
- ✅ `scripts/context-check.ts`
- ✅ `package.json`
- ✅ `docs/decisions.md`
- ✅ `docs/architecture.md`
- ✅ `docs/session-and-questions.md`
- ✅ `docs/ipc-contract.md`
- ✅ `README.md`

## Implementation Order
1. Step 1
2. Step 2
3. Step 3
4. Step 4
5. Step 5
6. Step 6 (Update Documentation, always last)

## Documentation Update

### ✅ Step 6: Update Documentation (always the last step)

**Affected documents**

| Document | What changes | Status |
|----------|--------------|--------|
| `docs/decisions.md` | Add D-23. Point D-5 at it. Leave Q-1 as answered. | done |
| `docs/architecture.md` | Worktree store, git module, session rows, data ownership, folder layout, out of scope | done |
| `docs/session-and-questions.md` | A worktree is a second chat with the same state machine. Remove is not Reset. | done |
| `docs/ipc-contract.md` | Three commands, and `repo` may be a worktree id | done |
| `README.md` | What the button does, and `check:worktree` | done |
| `docs/README.md` | No new document | no change |

**Edits**

`docs/decisions.md` (end of D-5, after the Rejected line)
```markdown
**See also:** D-23. The default is still one chat on the repo folder. A worktree is a second checkout, not a second chat in the same folder.
```

`docs/decisions.md` (new section after D-22, before Open questions)
```markdown
### D-23: A second chat is a git worktree on a branch you pick (accepted)

The default chat stays on the workspace repo folder (D-5). **New worktree** in the chat header asks for a local branch, or a new branch name. Main runs `git worktree add` into `userData/worktrees/<id>/` and opens an empty chat whose agent cwd is that checkout. The window sees an id `wt_` plus 8 hex characters, a label, and `worktree: true`. It never sees the path. A new branch is created from the main checkout's HEAD. Uncommitted files are not copied. Remove on that left-menu row runs `git worktree remove` with no `--force`, and only when the checkout has no uncommitted changes. The branch and its commits stay. Reset chat clears messages and leaves the checkout. Quitting the app does not delete worktrees. A missing checkout directory drops the record. The 7-agent cap includes these chats.
**Reason:** Valentin, 2026-11-14. Several branches of one repo should be able to run at once, and the current folder stays the default until he asks.
**Rejected:** a worktree for every new chat; a second chat on the same folder; deleting the branch on Remove; `--force` on a dirty tree; installing dependencies in the worktree; pointing Pull request Review at a worktree chat.
**Accepted trade-off:** each worktree is a full checkout without `node_modules`. The agent can install there. A worktree whose parent repo is not in the current workspace is left on disk and is not listed.
```

`docs/architecture.md` (the session-manager node in the modules diagram)
```markdown
    Index --> Manager["session-manager.ts: one RepoSession per repo or worktree"]
    Manager --> Worktrees["worktrees.ts: git worktree list, add, remove"]
    Manager --> WorktreeStore["worktree-store.ts: worktrees.json"]
```

`docs/architecture.md` (add a row to the Data ownership table, after the chat messages row)
```markdown
| Worktree records | `worktree-store` | `userData/worktrees.json`, and the checkout in `userData/worktrees/<id>/` | The id, the label, and `worktree`. Never the path |
```

`docs/architecture.md` (replace the `repoId` paragraph)
```markdown
`repoId` is a hash of the checkout's real path. The default chat uses the workspace repo path. A worktree chat uses the worktree path, so it has its own file. The workspace folder is `settings.folder`. Changing it disposes every session and switches to the new workspace's chats. It does not delete worktrees or chat files.
```

`docs/architecture.md` (folder layout: add under `chat/`'s sibling list)
```markdown
              git/          worktrees.ts
              store/        settings-store.ts, worktree-store.ts, atomic-write.ts
```

Remove the old `store/` line that listed only `settings-store.ts, atomic-write.ts`, since the new line replaces it.

`docs/architecture.md` (Out of scope, replace the clause "several chats per repo")
```markdown
Windows and Linux, signing and auto-update, the cloud runtime, a second chat on the same folder, an orchestrator, a database, and user-level `~/.cursor` editing.
```

Leave the rest of that paragraph as it is. A worktree is the allowed second checkout.

`docs/session-and-questions.md` (replace the opening paragraph)
```markdown
One chat per workspace repo, plus one chat per git worktree you add (D-23). `session-manager` owns the map. Each `RepoSession` owns one state, one current run, and at most one pending question. The renderer mirrors that state per repo id; it never decides it. A workspace with several repos shows a home screen. The user picks a workspace repo by typing `@name`. Worktree ids are not mention names. A workspace with one repo opens that chat directly, even when worktree rows are also listed.
```

`docs/session-and-questions.md` (add after the Reset chat paragraph)
```markdown
**New worktree** does not change the state machine. It adds another repo id whose cwd is a git worktree. That id uses the same states, the same 7-agent cap, and the same Reset chat. Reset clears messages and leaves the checkout. Remove on a worktree row is `flow:worktree.remove`: it deletes the checkout only when git reports no uncommitted changes, and it does not delete the branch. A dirty worktree stays, with `conflict`.
```

`docs/ipc-contract.md` (replace the bullet that defines `repo`)
```markdown
- Commands that touch a chat, a question, rules, skills, or `AGENTS.md` take `repo`. `repo` is `.` when the workspace folder is the only repo, a direct child directory name, or a worktree id `wt_` plus 8 hex characters. Main resolves a folder name against the scanned list and a worktree id against `worktrees.json`, and refuses any other name. An unknown name returns `not_found`. No command returns a repo path or a worktree path.
```

`docs/ipc-contract.md` (replace the `flow:repos.list` row)
```markdown
| `flow:repos.list` | none | `{ repos: { name, label, worktree, parent, state, pendingQuestion, hasHistory }[] }` | `label` is the folder or branch name the menu shows. `worktree` is true for a git worktree chat. `parent` is the workspace repo name, or null. `hasHistory` is true when that chat file has any message |
```

`docs/ipc-contract.md` (add three rows after `flow:repos.list`)
```markdown
| `flow:worktree.branches` | `{ repo }` | `{ head, branches: { name, checkedOut }[] }` | `repo` may be a workspace repo or a worktree id; both use the parent checkout. `head` is null when HEAD is detached. `checkedOut` is true when any worktree has that branch. `not_ready` when the folder is not a git repo or git is not installed |
| `flow:worktree.add` | `{ repo, branch, create }` | `{ name, label }` | `branch` is trimmed, 1 to 250 characters, and must not start with `-`. `create: true` cuts a new branch from the main checkout's HEAD. `create: false` checks out an existing local branch. `conflict` when the branch is checked out or already exists. `not_found` when `create` is false and the branch is missing. The id is `wt_` plus 8 hex characters |
| `flow:worktree.remove` | `{ repo }` | `{}` | `repo` must be a worktree id. Deletes the checkout with `git worktree remove` and no `--force`. `conflict` when the chat is busy or the checkout has uncommitted changes. The branch stays. `not_found` for a workspace repo |
```

`docs/ipc-contract.md` (replace the `flow:chat.reset` notes cell)
```markdown
Reset chat: drops `agentId` and messages for this repo or worktree. It does not delete a worktree directory
```

`README.md` (add after the paragraph that starts "The chat has an Agent or Plan control.")
```markdown
**New worktree** in the chat header opens a second chat in a git worktree of that repo. You pick a local branch, or type a new branch name. The new branch starts from the commit checked out in the original folder. That folder is not changed. The left menu keeps the worktree until you remove it. Remove deletes the checkout when it has no uncommitted changes, and leaves the branch. Reset chat only clears the messages. Quitting Mango does not delete the checkout.
```

`README.md` (add to the Checks command block and to the sentence that lists what the checks cover)
```markdown
npm run check:worktree
```

```markdown
`check:worktree` covers git worktree list, add, and remove on a temp repo, including a dirty checkout that is kept, and the session manager's record for that checkout. It does not open the window.
```

**Not affected**
- `docs/README.md`: no new document to link.
- `docs/ai-service.md`: the agent is still created with `local.cwd`. The worktree path is chosen before `ensure`, in the session manager.

**Open questions**
- None. The deletion rule is the one Valentin confirmed: a worktree is deleted only by Remove, and only when the checkout has no uncommitted changes.
