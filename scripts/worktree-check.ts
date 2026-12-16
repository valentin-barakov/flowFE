// Git worktree list, add, and remove. Uses a temp repo. Does not start Electron.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/worktree-check.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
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
import { createWorktreeStore } from "../src/main/store/worktree-store.ts";
import { SessionError } from "../src/main/chat/chat-session.ts";
import { createSessionManager } from "../src/main/chat/session-manager.ts";
import { createSettingsStore } from "../src/main/store/settings-store.ts";
import { isWorktreeId } from "../src/shared/ipc.ts";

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
