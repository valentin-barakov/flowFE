// The saved review for pull request N is <reviews folder>/<repo>/gh/N.md. Main process only.
import { readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

/** The default reviews folder's name. It sits next to the repo's main checkout. */
const PR_REVIEW_DIR = "pr-reviews";
/** The folder under `<repo>` that holds reviews of GitHub pull requests. */
const PR_REVIEW_HOST_DIR = "gh";

/** True when `file` is an absolute `gh/<number>.md`. */
export function isSavedReviewPath(file: string, number: number): boolean {
  if (!path.isAbsolute(file)) return false;
  if (!Number.isInteger(number) || number < 1) return false;
  const resolved = path.resolve(file);
  return (
    path.basename(resolved) === `${number}.md` &&
    path.basename(path.dirname(resolved)) === PR_REVIEW_HOST_DIR
  );
}

/** `owner/name` from an origin URL, or null when it is not a GitHub remote. */
export function githubFullNameFromRemote(url: string): string | null {
  const trimmed = url.trim().replace(/\.git\/?$/, "").replace(/\/$/, "");
  const scp = trimmed.match(/^git@github\.com:([^/\s]+)\/([^/\s]+)$/);
  if (scp !== null) return `${scp[1]}/${scp[2]}`;
  const ssh = trimmed.match(/^ssh:\/\/git@github\.com\/([^/\s]+)\/([^/\s]+)$/);
  if (ssh !== null) return `${ssh[1]}/${ssh[2]}`;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.hostname !== "github.com") return null;
  const parts = parsed.pathname.split("/").filter((part) => part !== "");
  if (parts.length < 2) return null;
  return `${parts[0]}/${parts[1]}`;
}

/** The origin `owner/name` from a checkout's git config, or null. */
export function originFullName(repoPath: string): string | null {
  const text = readGitConfig(repoPath);
  if (text === null) return null;
  const section = text.match(/\[remote "origin"\]([\s\S]*?)(?:\n\[|$)/);
  if (section === null) return null;
  const url = section[1].match(/^\s*url\s*=\s*(\S+)/m);
  if (url === null) return null;
  return githubFullNameFromRemote(url[1]);
}

/** The workspace checkout whose origin is `fullName`, or null. */
export function localRepoPath(fullName: string, repos: readonly { path: string }[]): string | null {
  for (const repo of repos) {
    if (originFullName(repo.path) === fullName) return repo.path;
  }
  return null;
}

/** The workspace repo name (`.` or a child folder) whose origin is `fullName`, or null. */
export function localRepoName(
  fullName: string,
  repos: readonly { name: string; path: string }[],
): string | null {
  for (const repo of repos) {
    if (originFullName(repo.path) === fullName) return repo.name;
  }
  return null;
}

/**
 * The real path of the main checkout that `repoPath` belongs to. A linked worktree answers with the
 * original clone. A submodule, or a folder that is not a checkout, answers with itself.
 */
export function mainCheckoutPath(repoPath: string): string {
  const root = realPathOr(repoPath, path.resolve(repoPath));
  const gitDir = gitDirOf(root);
  if (gitDir === null) return root;
  const common = readText(path.join(gitDir, "commondir"));
  const commonDir =
    common === null ? gitDir : path.resolve(gitDir, common.trim());
  if (path.basename(commonDir) !== ".git") return root;
  return realPathOr(path.dirname(commonDir), root);
}

/**
 * The folder that holds the reviews of `repoPath`: `<base>/<repo>/gh`. `selected` is the folder picked
 * on the Pull requests screen, or null for `pr-reviews` next to the main checkout.
 */
export function reviewDir(repoPath: string, selected: string | null): string {
  const main = mainCheckoutPath(repoPath);
  const base = selected ?? path.join(path.dirname(main), PR_REVIEW_DIR);
  return path.join(base, path.basename(main), PR_REVIEW_HOST_DIR);
}

/**
 * `yes` or `no` from a `## Verdict` section in the first lines of a review file.
 * The next non-empty line must be exactly `Yes` or `No`. Anything else is null.
 */
export function readReviewVerdict(file: string): "yes" | "no" | null {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return null;
  }
  const lines = text.slice(0, 4_000).split(/\r?\n/).slice(0, 40);
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]?.trim() !== "## Verdict") continue;
    for (let j = i + 1; j < lines.length && j <= i + 3; j++) {
      const word = lines[j]?.trim() ?? "";
      if (word === "") continue;
      if (word === "Yes") return "yes";
      if (word === "No") return "no";
      return null;
    }
    return null;
  }
  return null;
}

/**
 * Absolute path of `<number>.md` in the review folder of `repoPath` when it is a regular file there.
 * A symlink that leaves that folder is refused.
 */
export function existingReviewFile(
  repoPath: string,
  number: number,
  selected: string | null,
): string | null {
  if (!Number.isInteger(number) || number < 1) return null;
  const dir = reviewDir(repoPath, selected);
  const file = path.join(dir, `${number}.md`);
  let realDir: string;
  let realFile: string;
  try {
    realDir = realpathSync(dir);
    if (!statSync(file).isFile()) return null;
    realFile = realpathSync(file);
  } catch {
    return null;
  }
  if (path.dirname(realFile) !== realDir) return null;
  if (!isSavedReviewPath(realFile, number)) return null;
  return realFile;
}

/** `.git` itself, or the folder a linked worktree's `.git` file points to. */
function gitDirOf(repoPath: string): string | null {
  const gitPath = path.join(repoPath, ".git");
  try {
    if (statSync(gitPath).isDirectory()) return gitPath;
    const pointer = readFileSync(gitPath, "utf8").match(/^gitdir:\s*(.+)$/m);
    return pointer === null ? null : path.resolve(repoPath, pointer[1].trim());
  } catch {
    return null;
  }
}

function readGitConfig(repoPath: string): string | null {
  const gitDir = gitDirOf(repoPath);
  if (gitDir === null) return null;
  const own = readText(path.join(gitDir, "config"));
  if (own !== null && own.includes('[remote "origin"]')) return own;
  const common = readText(path.join(gitDir, "commondir"));
  if (common === null) return own;
  return readText(path.join(path.resolve(gitDir, common.trim()), "config"));
}

function realPathOr(target: string, fallback: string): string {
  try {
    return realpathSync(target);
  } catch {
    return fallback;
  }
}

function readText(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}
