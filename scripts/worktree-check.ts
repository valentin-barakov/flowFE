// Git worktree list, add, and remove. Uses a temp repo. Does not start Electron.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/worktree-check.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { agentOptions, sameDirs } from "../src/main/chat/agent/cursor/cursor-options.ts";
import { groupLines } from "../src/main/chat/prompts/prompt.ts";
import {
  WorktreeError,
  commitsAhead,
  createCheckout,
  createFromDefault,
  defaultBranch,
  deleteBranch,
  deleteCheckout,
  hasChanges,
  listLocalBranches,
  parsePorcelain,
  preflightFromDefault,
  spawnGit,
  type GitRunner,
} from "../src/main/git/worktrees.ts";
import { createWorktreeStore } from "../src/main/store/worktree-store.ts";
import { SessionError } from "../src/main/chat/session/session-error.ts";
import { createSessionManager } from "../src/main/chat/manager/session-manager.ts";
import type { AgentService } from "../src/main/chat/agent/types.ts";
import { createSettingsStore } from "../src/main/store/settings-store.ts";
import { createAgentRepoStore } from "../src/main/store/agent-repo-store.ts";
import { isWorktreeId, type FlowEvent } from "../src/shared/ipc.ts";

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

test("agent-repo store adds, finds, and removes by workspace root, and renames a file that does not parse", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mango-agent-repos-"));
  try {
    const store = createAgentRepoStore({ userDataDir: dir });
    assert.equal(store.has("/ws-a", "api"), false);
    store.add("/ws-a", "api");
    assert.equal(store.has("/ws-a", "api"), true);
    store.add("/ws-b", "api");
    assert.equal(store.has("/ws-b", "api"), true);
    store.remove("/ws-a", "api");
    assert.equal(store.has("/ws-a", "api"), false);
    assert.equal(store.has("/ws-b", "api"), true);
    writeFileSync(path.join(dir, "agent-repos.json"), "{");
    assert.equal(store.has("/ws-b", "api"), false);
    const leftovers = readdirSync(dir).filter(
      (name) => name.startsWith("agent-repos.json.") && name.endsWith(".corrupt"),
    );
    assert.equal(leftovers.length, 1);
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

test("createFromDefault leaves a branch that already existed", async () => {
  const kept = seed(root, "kept");
  git(kept.repo, ["branch", "taken"]);
  await assert.rejects(
    () => createFromDefault({ repoPath: kept.repo, branch: "taken", base: "main", dest: path.join(root, "kept-taken") }),
    (error: unknown) => error instanceof WorktreeError && error.code === "conflict" && error.message === "That branch already exists.",
  );
  const branches = await listLocalBranches(kept.repo);
  assert.equal(branches.branches.some((row) => row.name === "taken"), true);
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

function holdSends(holdWhen: (prompt: string) => boolean = () => true) {
  const gates: Array<() => void> = [];
  function release(): void {
    for (const open of gates.splice(0)) open();
  }
  return {
    release,
    createAgents: (): AgentService => ({
      prepare() {},
      listModels: async () => [],
      ensure: async () => ({ agentId: "agent-1", restored: false }),
      beginSend: async (input) => {
        if (holdWhen(input.prompt)) {
          await new Promise<void>((resolve) => {
            gates.push(resolve);
          });
        }
        input.onEvent({ type: "delta", text: "ok" });
        input.onEvent({ type: "done", stopReason: "end" });
      },
      cancel: async () => {
        release();
      },
      dispose: async () => undefined,
    }),
  };
}

function makeManager(
  data: string,
  folder: string,
  extra: {
    emit?: (event: FlowEvent) => void;
    reply?: string;
    createAgents?: () => AgentService;
  } = {},
) {
  const store = createSettingsStore({
    userDataDir: data,
    secrets: {
      isEncryptionAvailable: () => true,
      encryptString: (plain) => Buffer.from(plain),
      decryptString: (encrypted) => encrypted.toString(),
    },
  });
  store.save({ folder, model: "composer" });
  store.setKey("test-key");
  const worktrees = createWorktreeStore({ userDataDir: data });
  const agentRepos = createAgentRepoStore({ userDataDir: data });
  const ensured: { cwd: string; dirs?: readonly string[] }[] = [];
  const prompts: string[] = [];
  const manager = createSessionManager({
    store,
    worktrees,
    agentRepos,
    files: { seenDirty: () => 0, clearDirty: () => undefined },
    emit: extra.emit ?? (() => undefined),
    listModels: async () => [],
    createAgents:
      extra.createAgents ??
      (() => ({
        prepare() {},
        listModels: async () => [],
        ensure: async (input) => {
          ensured.push(input.dirs === undefined ? { cwd: input.cwd } : { cwd: input.cwd, dirs: input.dirs });
          return { agentId: "agent-1", restored: false };
        },
        beginSend: async (input) => {
          prompts.push(input.prompt);
          input.onEvent({ type: "delta", text: extra.reply ?? "ok" });
          input.onEvent({ type: "done", stopReason: "end" });
        },
        cancel: async () => undefined,
        dispose: async () => undefined,
      })),
  });
  return { manager, worktrees, ensured, prompts };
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
    const nine = Array.from({ length: 9 }, (_, index) => `r${index}`);
    await assert.rejects(
      () => manager.addWorktreeGroup(nine, "x"),
      (e: unknown) =>
        e instanceof SessionError &&
        e.code === "invalid_input" &&
        e.message === "Pick at most 8 repos.",
    );
    await assert.rejects(
      () => manager.runGroupChat("agc_1a2b3c4d", ["api", "web"], "-x", "go"),
      (e: unknown) => e instanceof SessionError && e.code === "invalid_input",
    );
    await assert.rejects(
      () => manager.runGroupChat("agc_1a2b3c4d", ["api", "web"], "x".repeat(251), "go"),
      (e: unknown) => e instanceof SessionError && e.code === "invalid_input",
    );
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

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

test("a group send uses the group folder as cwd and the member folders as dirs", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-group-send-"));
  try {
    const ws = path.join(data, "ws");
    mkdirSync(ws);
    seed(ws, "api");
    seed(ws, "web");
    const { manager, ensured, prompts } = makeManager(data, ws);
    const made = await manager.addWorktreeGroup(["api", "web"], "feature/x");
    const group = manager.repoPath(made.name);
    await manager.send(made.name, "list both repos");
    assert.equal(ensured.length, 1);
    assert.equal(ensured[0]?.cwd, group);
    assert.deepEqual(ensured[0]?.dirs, [path.join(group, "api"), path.join(group, "web")]);
    assert.match(prompts[0] ?? "", /not a git repo/);
    assert.match(prompts[0] ?? "", /api: /);
    assert.match(prompts[0] ?? "", /web: /);
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test("runGroupChat makes the group, sends the task, and returns its id and the reply, and a failure leaves nothing", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-group-run-"));
  try {
    const ws = path.join(data, "ws");
    mkdirSync(ws);
    const api = seed(ws, "api");
    const web = seed(ws, "web");
    const events: FlowEvent[] = [];
    const { manager, worktrees, prompts } = makeManager(data, ws, {
      emit: (event) => events.push(event),
      reply: "both repos done",
    });

    const result = await manager.runGroupChat(
      "agc_1a2b3c4d",
      ["api", "web"],
      " feature/z ",
      " change both ",
    );
    const [record] = worktrees.list();
    assert.ok(record !== undefined);
    assert.equal(record.branch, "feature/z");
    assert.equal(record.fromAgent, true);
    assert.equal(
      result,
      `Group chat ${record.id} (api + web · feature/z).\n\nboth repos done`,
    );
    assert.match(prompts[0] ?? "", /change both/);
    assert.match(prompts[0] ?? "", /not a git repo/); // the group lines
    assert.deepEqual(
      events
        .filter((event) => event.type === "chat.opened")
        .map((event) => event.repo),
      [record.id],
    );
    // The group is not removed when the call ends.
    assert.equal(
      manager
        .repos()
        .some((row) => row.name === record.id && row.worktree === true),
      true,
    );

    // A failing fetch in one repo: an error that starts with the repo name, and nothing left behind.
    git(web.repo, ["remote", "set-url", "origin", path.join(data, "gone.git")]);
    const opened = events.length;
    await assert.rejects(
      () =>
        manager.runGroupChat("agc_1a2b3c4d", ["api", "web"], "feature/y", "go"),
      (error: unknown) =>
        error instanceof SessionError && error.message.startsWith("web:"),
    );
    assert.equal(events.length, opened);
    assert.equal(worktrees.list().length, 1);
    assert.equal(
      (await listLocalBranches(api.repo)).branches.some(
        (item) => item.name === "feature/y",
      ),
      false,
    );
    assert.equal(prompts.length, 1); // nothing was sent
    git(web.repo, ["remote", "set-url", "origin", web.origin]);

    // A reused branch name is a conflict, and it makes no second group.
    await assert.rejects(
      () =>
        manager.runGroupChat(
          "agc_1a2b3c4d",
          ["api", "web"],
          "feature/z",
          "again",
        ),
      (error: unknown) =>
        error instanceof SessionError &&
        error.code === "conflict" &&
        error.message.includes("That branch already exists."),
    );
    assert.equal(worktrees.list().length, 1);
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test("removeGroupChat removes only a group that run_group made, and only when it is clean", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-group-rm-"));
  try {
    const ws = path.join(data, "ws");
    mkdirSync(ws);
    const api = seed(ws, "api");
    seed(ws, "web");
    const events: FlowEvent[] = [];
    const { manager, worktrees } = makeManager(data, ws, {
      emit: (event) => events.push(event),
    });

    // A group the user made is refused, and nothing is touched.
    const mine = await manager.addWorktreeGroup(["api", "web"], "feature/user");
    assert.equal(worktrees.get(mine.name)?.fromAgent, undefined);
    await assert.rejects(
      () => manager.removeGroupChat(mine.name),
      (error: unknown) =>
        error instanceof SessionError && error.code === "not_found",
    );
    assert.equal(worktrees.list().length, 1);

    const result = await manager.runGroupChat(
      "agc_1a2b3c4d",
      ["api", "web"],
      "feature/agent",
      "go",
    );
    const agentGroup = worktrees
      .list()
      .find((record) => record.branch === "feature/agent");
    assert.ok(agentGroup !== undefined);
    assert.match(result, new RegExp(`^Group chat ${agentGroup.id} `));

    // One dirty copy refuses the whole remove.
    const dirty = path.join(agentGroup.path, "web", "extra.txt");
    writeFileSync(dirty, "dirty\n");
    await assert.rejects(
      () => manager.removeGroupChat(agentGroup.id),
      (error: unknown) =>
        error instanceof SessionError &&
        error.code === "conflict" &&
        error.message.startsWith("web has uncommitted"),
    );
    assert.equal(existsSync(path.join(agentGroup.path, "api")), true);
    assert.equal(
      events.some((event) => event.type === "chat.removed"),
      false,
    );

    unlinkSync(dirty);
    const done = await manager.removeGroupChat(agentGroup.id);
    assert.match(done, /feature\/agent/);
    assert.equal(worktrees.get(agentGroup.id), null);
    assert.equal(existsSync(agentGroup.path), false);
    assert.deepEqual(
      events
        .filter((event) => event.type === "chat.removed")
        .map((event) => event.repo),
      [agentGroup.id],
    );
    // The branch stays. The user's group is untouched.
    assert.equal(
      (await listLocalBranches(api.repo)).branches.some(
        (item) => item.name === "feature/agent",
      ),
      true,
    );
    assert.equal(worktrees.list().length, 1);

    // A second remove of the same id is refused: the record is gone.
    await assert.rejects(
      () => manager.removeGroupChat(agentGroup.id),
      (error: unknown) =>
        error instanceof SessionError && error.code === "not_found",
    );
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test("clearRepoChat erases only a repo chat that run_repo reached, and never a worktree id", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-repo-clear-"));
  try {
    const ws = path.join(data, "ws");
    mkdirSync(ws);
    seed(ws, "api");
    seed(ws, "web");
    const events: FlowEvent[] = [];
    const { manager } = makeManager(data, ws, {
      emit: (event) => events.push(event),
    });

    await manager.send("web", "the user wrote this");
    // The agent never ran web, so it cannot clear it.
    await assert.rejects(
      () => manager.clearRepoChat("web"),
      (error: unknown) =>
        error instanceof SessionError && error.code === "not_found",
    );
    assert.equal(manager.history("web").messages.length > 0, true);

    const made = await manager.addWorktreeGroup(["api", "web"], "feature/x");
    await assert.rejects(
      () => manager.clearRepoChat(made.name),
      (error: unknown) =>
        error instanceof SessionError && error.code === "not_found",
    );

    await manager.runRepoChat("api", "look", "agc_1a2b3c4d");
    assert.equal(manager.history("api").messages.length > 0, true);
    const text = await manager.clearRepoChat("api");
    assert.match(text, /api chat was cleared/);
    assert.equal(manager.history("api").messages.length, 0);
    assert.deepEqual(
      events
        .filter((event) => event.type === "chat.removed")
        .map((event) => event.repo),
      ["api"],
    );
    // web keeps its conversation.
    assert.equal(manager.history("web").messages.length > 0, true);
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test("remove_group and clear_repo_chat still work after a new manager opens the same data folder", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-restart-"));
  try {
    const ws = path.join(data, "ws");
    mkdirSync(ws);
    seed(ws, "api");
    seed(ws, "web");
    const first = makeManager(data, ws);
    const made = await first.manager.runGroupChat(
      "agc_1a2b3c4d",
      ["api", "web"],
      "feature/keep",
      "go",
    );
    const id = first.worktrees
      .list()
      .find((record) => record.branch === "feature/keep")?.id;
    assert.ok(id !== undefined);
    assert.match(made, new RegExp(`^Group chat ${id} `));
    await first.manager.runRepoChat("api", "look", "agc_1a2b3c4d");
    await first.manager.shutdown();

    const second = makeManager(data, ws);
    const removed = await second.manager.removeGroupChat(id);
    assert.match(removed, /feature\/keep/);
    const cleared = await second.manager.clearRepoChat("api");
    assert.match(cleared, /api chat was cleared/);
    await second.manager.shutdown();
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test("a missing member folder drops the group record", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-group-gone-"));
  try {
    const ws = path.join(data, "ws");
    mkdirSync(ws);
    seed(ws, "api");
    seed(ws, "web");
    const { manager, worktrees } = makeManager(data, ws);
    const made = await manager.addWorktreeGroup(["api", "web"], "feature/x");
    const group = manager.repoPath(made.name);
    rmSync(path.join(group, "web"), { recursive: true, force: true });
    assert.throws(
      () => manager.repoPath(made.name),
      (error: unknown) => error instanceof SessionError && error.code === "not_found",
    );
    assert.equal(worktrees.get(made.name), null);
    assert.equal(manager.repos().some((item) => item.name === made.name), false);
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test("a failed second remove keeps the remaining member on the record", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-group-partial-"));
  try {
    const ws = path.join(data, "ws");
    mkdirSync(ws);
    seed(ws, "api");
    const web = seed(ws, "web");
    const { manager, worktrees } = makeManager(data, ws);
    const made = await manager.addWorktreeGroup(["api", "web"], "feature/x");
    const group = manager.repoPath(made.name);
    const webCopy = worktrees.get(made.name)?.members?.find((member) => member.parentName === "web")?.path;
    assert.equal(typeof webCopy, "string");
    git(web.repo, ["worktree", "lock", webCopy ?? ""]);
    await assert.rejects(
      () => manager.removeWorktree(made.name),
      (error: unknown) => error instanceof SessionError && error.message.startsWith("web:"),
    );
    const left = worktrees.get(made.name);
    assert.equal(left?.members?.length, 1);
    assert.equal(left?.members?.[0]?.parentName, "web");
    assert.equal(existsSync(path.join(group, "api")), false);
    assert.equal(existsSync(path.join(group, "web")), true);
    git(web.repo, ["worktree", "unlock", webCopy ?? ""]);
    await manager.removeWorktree(made.name);
    assert.equal(worktrees.get(made.name), null);
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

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

/** A git repo with one commit and no origin. */
function seedBare(base: string, name: string): string {
  const repoPath = path.join(base, name);
  mkdirSync(repoPath);
  git(repoPath, ["init", "-b", "main"]);
  git(repoPath, ["config", "user.email", "worktree-check@example.com"]);
  git(repoPath, ["config", "user.name", "Worktree Check"]);
  writeFileSync(path.join(repoPath, "readme.txt"), "one\n");
  git(repoPath, ["add", "readme.txt"]);
  git(repoPath, ["commit", "-m", "init"]);
  return repoPath;
}

function branchOf(cwd: string): string {
  return execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd, encoding: "utf8" }).trim();
}

function worktreeList(cwd: string): string {
  return execFileSync("git", ["worktree", "list", "--porcelain"], { cwd, encoding: "utf8" });
}

test("a single worktree can be cut from the fetched default branch, reused, and falls back with no origin", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-default-"));
  try {
    const ws = path.join(data, "ws");
    mkdirSync(ws);
    const api = seed(ws, "api");
    const tip = advanceOrigin(api.origin, path.join(data, "api-scratch"));
    const { manager, worktrees } = makeManager(data, ws);

    const made = await manager.addWorktree("api", "feature/from-default", true, { base: "default" });
    assert.equal(isWorktreeId(made.name), true);
    const checkout = manager.repoPath(made.name);
    assert.equal(sha(checkout), tip);
    assert.notEqual(sha(api.repo), tip);
    assert.equal(worktrees.get(made.name)?.base, "main");

    const reused = await manager.addWorktree("api", "feature/from-default", true, { base: "default", reuse: true });
    assert.equal(reused.name, made.name);

    const bareData = mkdtempSync(path.join(tmpdir(), "mango-wt-no-origin-"));
    try {
      const bareWs = path.join(bareData, "ws");
      mkdirSync(bareWs);
      const local = seedBare(bareWs, "solo");
      const head = sha(local);
      const bare = makeManager(bareData, bareWs);
      const fallback = await bare.manager.addWorktree("solo", "feature/head", true, { base: "default" });
      assert.equal(sha(bare.manager.repoPath(fallback.name)), head);
      assert.equal(bare.worktrees.get(fallback.name)?.base, undefined);
    } finally {
      rmSync(bareData, { recursive: true, force: true });
    }
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test("deleteCheckout refuses a path outside the worktrees folder", async () => {
  await assert.rejects(
    () => deleteCheckout(repo, repo, spawnGit, path.join(root, "worktrees")),
    (error: unknown) => error instanceof WorktreeError && error.code === "invalid_input",
  );
});

const allowRemove: GitRunner = async () => ({ code: 0, stdout: "", stderr: "" });

test("deleteCheckout allows a dest under the real path of a symlinked worktrees root", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-link-root-"));
  try {
    const realRoot = path.join(data, "real-worktrees");
    const linkRoot = path.join(data, "link-worktrees");
    mkdirSync(realRoot);
    symlinkSync(realRoot, linkRoot);
    const dest = path.join(realpathSync(linkRoot), "wt_abcd1234");
    mkdirSync(dest);
    await deleteCheckout(repo, dest, allowRemove, realpathSync(linkRoot));
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test("deleteCheckout refuses a dest that escapes the worktrees root through a symlink", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-link-escape-"));
  try {
    const realRoot = path.join(data, "worktrees");
    const outside = path.join(data, "outside");
    mkdirSync(realRoot);
    mkdirSync(outside);
    const escaped = path.join(realRoot, "escape");
    symlinkSync(outside, escaped);
    await assert.rejects(
      () => deleteCheckout(repo, realpathSync(escaped), allowRemove, realpathSync(realRoot)),
      (error: unknown) => error instanceof WorktreeError && error.code === "invalid_input",
    );
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test("deleteCheckout does not refuse a missing dest under the worktrees root", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-missing-dest-"));
  try {
    const realRoot = realpathSync(data);
    const missing = path.join(realRoot, "wt_gone0001");
    await deleteCheckout(repo, missing, allowRemove, realRoot);
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test("an in-place group needs no origin, uses the real checkouts as dirs, and Remove leaves the real files, branches and worktree list unchanged", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-inplace-"));
  try {
    const ws = path.join(data, "ws");
    mkdirSync(ws);
    const api = seedBare(ws, "api");
    const web = seedBare(ws, "web");
    const apiReadme = path.join(api, "readme.txt");
    const webReadme = path.join(web, "readme.txt");
    const apiBranch = branchOf(api);
    const webBranch = branchOf(web);
    const apiTrees = worktreeList(api);
    const webTrees = worktreeList(web);
    const { manager, worktrees, ensured, prompts } = makeManager(data, ws);

    const made = await manager.addInPlaceGroup(["api", "web"]);
    assert.equal(isWorktreeId(made.name), true);
    assert.equal(made.label, "api + web");
    const row = manager.repos().find((item) => item.name === made.name);
    assert.equal(row?.inPlace, true);
    assert.deepEqual(row?.members, ["api", "web"]);
    const container = manager.repoPath(made.name);
    await manager.send(made.name, "list both repos");
    assert.equal(ensured.length, 1);
    assert.equal(ensured[0]?.cwd, container);
    assert.deepEqual(ensured[0]?.dirs, [api, web].map((item) => realpathSync(item)));
    assert.match(prompts[0] ?? "", /current checkouts/);

    // session-manager does not take a GitRunner. The closest check is that git's worktree list, files, and branches stay unchanged after Remove.
    await manager.removeWorktree(made.name);
    assert.equal(worktrees.get(made.name), null);
    assert.equal(existsSync(apiReadme), true);
    assert.equal(existsSync(webReadme), true);
    assert.equal(branchOf(api), apiBranch);
    assert.equal(branchOf(web), webBranch);
    assert.equal(worktreeList(api), apiTrees);
    assert.equal(worktreeList(web), webTrees);

    const again = await manager.addInPlaceGroup(["api", "web"]);
    rmSync(web, { recursive: true, force: true });
    assert.equal(manager.repos().some((item) => item.name === again.name), false);
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test("the lock refuses overlapping claims and lets disjoint repos run together", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-lock-"));
  const heldSends = holdSends();
  try {
    const ws = path.join(data, "ws");
    mkdirSync(ws);
    seed(ws, "api");
    seedBare(ws, "web");
    seedBare(ws, "ops");
    seedBare(ws, "qa");
    const { manager } = makeManager(data, ws, { createAgents: heldSends.createAgents });

    const first = manager.send("qa", "one");
    const second = manager.send("qa", "two");
    await assert.rejects(
      () => second,
      (error: unknown) => error instanceof SessionError && error.code === "conflict",
    );
    await waitUntil(() => manager.state("qa").state === "streaming");

    const inPlace = await manager.addInPlaceGroup(["api", "web"]);
    const twin = await manager.addInPlaceGroup(["api", "ops"]);
    const held = manager.send(inPlace.name, "hold");
    await waitUntil(() => manager.state(inPlace.name).state === "streaming");
    const inPlaceLabel = manager.repos().find((row) => row.name === inPlace.name)?.label ?? inPlace.label;
    await assert.rejects(
      () => manager.send("api", "no"),
      (error: unknown) =>
        error instanceof SessionError &&
        error.code === "conflict" &&
        error.message === `api is in use by ${inPlaceLabel}. Wait for it to finish or stop it.`,
    );
    await assert.rejects(
      () => manager.send(twin.name, "no"),
      (error: unknown) => error instanceof SessionError && error.code === "conflict" && error.message.includes("api is in use by"),
    );

    const other = manager.send("ops", "unrelated");
    await waitUntil(() => manager.state("ops").state === "streaming");

    const tree = await manager.addWorktree("api", "feature/lock", true);
    const treeSend = manager.send(tree.name, "worktree of api");
    await waitUntil(() => manager.state(tree.name).state === "streaming");

    heldSends.release();
    await Promise.all([first, held, other, treeSend]);
    await manager.shutdown();
  } finally {
    heldSends.release();
    rmSync(data, { recursive: true, force: true });
  }
});

test("cleanup keeps dirty or ahead copies and skips in-place records", async () => {
  const data = realpathSync(mkdtempSync(path.join(tmpdir(), "mango-wt-clean-")));
  const heldSends = holdSends((prompt) => prompt.includes("hold-clean"));
  try {
    const ws = path.join(data, "ws");
    mkdirSync(ws);
    const api = seed(ws, "api");
    seedBare(ws, "web");
    const { manager, worktrees } = makeManager(data, ws, { createAgents: heldSends.createAgents });

    const fresh = await manager.addWorktree("api", "feature/fresh", true, { base: "default" });
    const freshPath = manager.repoPath(fresh.name);
    assert.equal(await commitsAhead(freshPath, "origin/main"), 0);

    const ahead = await manager.addWorktree("api", "feature/ahead", true, { base: "default" });
    const aheadPath = manager.repoPath(ahead.name);
    writeFileSync(path.join(aheadPath, "ahead.txt"), "ahead\n");
    git(aheadPath, ["add", "ahead.txt"]);
    git(aheadPath, ["commit", "-m", "ahead"]);
    assert.equal((await commitsAhead(aheadPath, "origin/main")) > 0, true);

    const dirty = await manager.addWorktree("api", "feature/dirty", true, { base: "default" });
    writeFileSync(path.join(manager.repoPath(dirty.name), "extra.txt"), "dirty\n");

    const headCut = await manager.addWorktree("api", "feature/head", true);
    const inPlace = await manager.addInPlaceGroup(["api", "web"]);
    const busy = await manager.addWorktree("api", "feature/busy", true, { base: "default" });
    const held = manager.send(busy.name, "hold-clean");
    await waitUntil(() => manager.state(busy.name).state === "streaming");

    const scanned = await manager.cleanupScan();
    const ids = scanned.candidates.map((row) => row.id);
    assert.equal(ids.includes(fresh.name), true);
    assert.equal(ids.includes(ahead.name), false);
    assert.equal(ids.includes(dirty.name), false);
    assert.equal(ids.includes(busy.name), false);
    assert.equal(ids.includes(inPlace.name), false);
    assert.equal(ids.includes(headCut.name), false);

    const cleaned = await manager.cleanup([fresh.name, dirty.name, inPlace.name]);
    assert.deepEqual(cleaned.removed, [fresh.name]);
    assert.equal(cleaned.kept.some((row) => row.id === dirty.name), true);
    assert.equal(cleaned.kept.some((row) => row.id === inPlace.name), true);
    assert.equal(worktrees.get(fresh.name), null);
    assert.equal(worktrees.get(dirty.name) !== null, true);
    assert.equal((await listLocalBranches(api.repo)).branches.some((row) => row.name === "feature/fresh"), true);

    heldSends.release();
    await held;
    await manager.shutdown();
  } finally {
    heldSends.release();
    rmSync(data, { recursive: true, force: true });
  }
});

async function waitUntil(ready: () => boolean): Promise<void> {
  const start = Date.now();
  while (!ready()) {
    if (Date.now() - start > 5_000) throw new Error("timed out waiting for the chat to start");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
