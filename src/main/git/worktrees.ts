// git worktree list, add, and remove. spawn with an argument list, never a shell.
import { spawn } from "node:child_process";
import path from "node:path";

const GIT_TIMEOUT_MS = 30_000;
const FETCH_TIMEOUT_MS = 120_000;
const OUTPUT_CAP = 16_000;

export type GitResult = { code: number; stdout: string; stderr: string };
export type GitOptions = { timeoutMs?: number };
export type GitRunner = (args: string[], cwd: string, options?: GitOptions) => Promise<GitResult>;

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

export function spawnGit(args: string[], cwd: string, options: GitOptions = {}): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
    });
    const out = child.stdout;
    const err = child.stderr;
    if (out === null || err === null) {
      child.kill();
      reject(new WorktreeError("io_error", "Git could not be run."));
      return;
    }
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill(), options.timeoutMs ?? GIT_TIMEOUT_MS);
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
  // Snapshot the branch now: a name that appeared after preflight is not ours to delete.
  const present = await run(["rev-parse", "--verify", "--quiet", `refs/heads/${input.branch}`], input.repoPath);
  const added = await run(
    ["worktree", "add", "--no-track", "-b", input.branch, input.dest, remoteRef],
    input.repoPath,
  );
  if (added.code === 0) return;
  // Git can leave the new branch behind. A branch that already existed is not ours to delete.
  if (present.code !== 0) {
    await deleteBranch(input.repoPath, input.branch, run).catch(() => undefined);
  }
  throw addFailure(added.stderr, "That branch already exists.");
}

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

/** How many commits dest has that baseRef does not. */
export async function commitsAhead(dest: string, baseRef: string, run: GitRunner = spawnGit): Promise<number> {
  const counted = await run(["rev-list", "--count", `${baseRef}..HEAD`], dest);
  if (counted.code !== 0) throw new WorktreeError("io_error", "The worktree history could not be read.");
  const value = Number(counted.stdout.trim());
  if (!Number.isInteger(value) || value < 0) throw new WorktreeError("io_error", "The worktree history could not be read.");
  return value;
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

function addFailure(stderr: string, exists = "That branch already exists. Pick it from the list."): WorktreeError {
  if (stderr.includes("already checked out") || stderr.includes("already used by worktree")) {
    return new WorktreeError("conflict", "That branch is already checked out.");
  }
  if (stderr.includes("already exists")) {
    return new WorktreeError("conflict", exists);
  }
  return new WorktreeError("io_error", "The worktree could not be created.");
}

function cap(text: string): string {
  return text.length > OUTPUT_CAP ? text.slice(0, OUTPUT_CAP) : text;
}
