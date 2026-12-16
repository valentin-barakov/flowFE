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
