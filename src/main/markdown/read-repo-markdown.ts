// Reads a `.md` file inside one repo, that repo's review folder, or the workspace folder. Main process only.
// The window sends a path as written in the chat. This file decides whether it may be read.
import { readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import type { ErrorCode } from "../../shared/ipc.js";

export const MARKDOWN_MAX_BYTES = 1_000_000;

const NOT_FOUND = "No file at that path.";
const NOT_MARKDOWN = "That file is not a markdown file in this folder.";
const OUTSIDE_WORKSPACE = "That file is outside the workspace.";

/** The name of the workspace folder itself, for a file in it that no repo owns. */
export const WORKSPACE_NAME = ".";
const TOO_BIG = "This file is too big to open here.";
const UNREADABLE = "That file could not be read.";

export class MarkdownError extends Error {
  readonly code: ErrorCode;
  readonly retryable = false;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = "MarkdownError";
    this.code = code;
  }
}

export type MarkdownRequest = {
  /** A path as written in the chat or in a link: relative, or absolute. */
  path: string;
  /** The repo-relative path of the file that holds the link. Tried first for a relative `path`. */
  from?: string;
};

export type ResolvedMarkdown = {
  /** Real path of the file. Never leaves main. */
  file: string;
  /** Path from the repo root, with `/` separators. Starts with `..` for a file in the review folder. */
  relativePath: string;
};

function candidates(root: string, request: MarkdownRequest): string[] {
  if (path.isAbsolute(request.path)) return [request.path];
  const list: string[] = [];
  if (request.from !== undefined) list.push(path.resolve(root, path.dirname(request.from), request.path));
  list.push(path.resolve(root, request.path));
  return list;
}

/** True when the real path `real` is strictly inside `root`. The one containment test (also used by cursor-open.ts). */
export function isInside(root: string, real: string): boolean {
  const relative = path.relative(root, real);
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/** The real path of `folder`, or null when it was not given or is missing. */
function realFolder(folder: string | undefined): string | null {
  if (folder === undefined) return null;
  try {
    return realpathSync(folder);
  } catch {
    return null;
  }
}

function check(root: string, reviews: string | null, candidate: string): ResolvedMarkdown {
  let real: string;
  try {
    real = realpathSync(candidate);
  } catch {
    throw new MarkdownError("not_found", NOT_FOUND);
  }
  const relative = path.relative(root, real);
  if (!isInside(root, real) && (reviews === null || !isInside(reviews, real))) {
    throw new MarkdownError("not_allowed", NOT_MARKDOWN);
  }
  if (path.extname(real).toLowerCase() !== ".md") throw new MarkdownError("not_allowed", NOT_MARKDOWN);
  let size: number;
  try {
    const stat = statSync(real);
    if (!stat.isFile()) throw new MarkdownError("not_allowed", NOT_MARKDOWN);
    size = stat.size;
  } catch (error) {
    if (error instanceof MarkdownError) throw error;
    throw new MarkdownError("io_error", UNREADABLE);
  }
  if (size > MARKDOWN_MAX_BYTES) throw new MarkdownError("invalid_input", TOO_BIG);
  return { file: real, relativePath: relative.split(path.sep).join("/") };
}

/**
 * The real file for `request` inside `repoPath`, or inside `reviewsDir` when that is given.
 * A candidate that does not exist is skipped. A candidate that exists but is outside both, not a
 * regular `.md` file, or too big is refused at once.
 */
export function resolveRepoMarkdown(
  repoPath: string,
  request: MarkdownRequest,
  reviewsDir?: string,
): ResolvedMarkdown {
  let root: string;
  try {
    root = realpathSync(repoPath);
  } catch {
    throw new MarkdownError("not_found", NOT_FOUND);
  }
  const reviews = realFolder(reviewsDir);
  for (const candidate of candidates(root, request)) {
    try {
      return check(root, reviews, candidate);
    } catch (error) {
      if (error instanceof MarkdownError && error.code === "not_found")
        continue;
      throw error;
    }
  }
  throw new MarkdownError("not_found", NOT_FOUND);
}

/** `reviews` is the folder that holds this repo's saved PR reviews. It may be outside the repo. */
export type WorkspaceRepo = { name: string; path: string; reviews?: string };

export type LocatedMarkdown = {
  /** The repo that owns the file, or `WORKSPACE_NAME`. May differ from the chat's repo. */
  repo: string;
  /** Path from that repo's root, or from the workspace folder, with `/` separators. */
  relativePath: string;
};

function owner(
  repos: readonly WorkspaceRepo[],
  real: string,
): WorkspaceRepo | null {
  for (const repo of repos) {
    const root = realFolder(repo.path);
    if (root !== null && isInside(root, real)) return repo;
  }
  for (const repo of repos) {
    const reviews = realFolder(repo.reviews);
    if (reviews !== null && isInside(reviews, real)) return repo;
  }
  return null;
}

/**
 * Finds the file for a path clicked in a chat. Tries the path from the workspace root first, then from
 * the chat's repo. A candidate that does not exist is skipped. One that is in the workspace folder but
 * belongs to no repo is used only when no later candidate exists, so a bare `README.md` in a repo chat
 * is that repo's file. One outside both is refused at once, as are the cases `resolveRepoMarkdown` refuses.
 */
export function locateWorkspaceMarkdown(
  workspace: { root: string; repos: readonly WorkspaceRepo[] },
  chatRepoPath: string,
  request: { path: string },
): LocatedMarkdown {
  const list = path.isAbsolute(request.path)
    ? [request.path]
    : [path.resolve(workspace.root, request.path), path.resolve(chatRepoPath, request.path)];
  const root = realFolder(workspace.root);
  let loose: string | null = null;
  for (const candidate of new Set(list)) {
    let real: string;
    try {
      real = realpathSync(candidate);
    } catch {
      continue;
    }
    const found = owner(workspace.repos, real);
    if (found === null) {
      if (root === null || !isInside(root, real)) throw new MarkdownError("not_allowed", OUTSIDE_WORKSPACE);
      loose ??= real;
      continue;
    }
    const resolved = resolveRepoMarkdown(found.path, { path: real }, found.reviews);
    return { repo: found.name, relativePath: resolved.relativePath };
  }
  if (root !== null && loose !== null) {
    return { repo: WORKSPACE_NAME, relativePath: resolveRepoMarkdown(root, { path: loose }).relativePath };
  }
  throw new MarkdownError("not_found", NOT_FOUND);
}

/**
 * The folder `flow:markdown.read` reads for `name`, and whether that folder has a review folder.
 * `WORKSPACE_NAME` is the workspace folder. It has a review folder only when it is itself the repo:
 * otherwise no repo owns that folder, and it can be outside the workspace.
 */
export function markdownSource(
  name: string,
  workspace: () => { root: string; repos: readonly WorkspaceRepo[] },
  repoPath: (name: string) => string,
): { root: string; hasReviews: boolean } {
  if (name !== WORKSPACE_NAME) return { root: repoPath(name), hasReviews: true };
  const { root, repos } = workspace();
  return { root, hasReviews: repos.some((repo) => repo.name === WORKSPACE_NAME) };
}

export function readRepoMarkdown(
  repoPath: string,
  request: MarkdownRequest,
  reviewsDir?: string,
): { text: string; relativePath: string } {
  const resolved = resolveRepoMarkdown(repoPath, request, reviewsDir);
  let bytes: Buffer;
  try {
    bytes = readFileSync(resolved.file);
  } catch {
    throw new MarkdownError("io_error", UNREADABLE);
  }
  if (bytes.includes(0)) throw new MarkdownError("not_allowed", NOT_MARKDOWN);
  return { text: bytes.toString("utf8"), relativePath: resolved.relativePath };
}
