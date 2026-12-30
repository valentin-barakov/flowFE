// Launches the installed Cursor app: a repo folder, or one file in the workspace at a line.
// The renderer never sees a real path.
import { spawn } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { ErrorCode } from "../../shared/ipc.js";
import { isInside, WORKSPACE_NAME, type WorkspaceRepo } from "../markdown/read-repo-markdown.js";

const CURSOR_APP_BIN = "Cursor.app/Contents/Resources/app/bin/cursor";

export const CURSOR_BINS = [
  `/Applications/${CURSOR_APP_BIN}`,
  `${homedir()}/Applications/${CURSOR_APP_BIN}`,
] as const;

export type CursorTarget = "agent" | "editor";

export type CursorIo = {
  exists(file: string): boolean;
  start(bin: string, args: string[]): Promise<void>;
};

export class CursorOpenError extends Error {
  readonly code: ErrorCode;
  readonly retryable = false;

  constructor(message: string, code: ErrorCode = "not_found") {
    super(message);
    this.name = "CursorOpenError";
    this.code = code;
  }
}

export function cursorBin(exists: (file: string) => boolean): string | null {
  for (const file of CURSOR_BINS) {
    if (exists(file)) return file;
  }
  return null;
}

export function cursorArgs(target: CursorTarget, folder: string): string[] {
  if (target === "agent") return ["--glass", folder];
  return ["--classic", folder];
}

/** The `--goto` argument list. A missing line or column defaults to 1, so the file opens at the top. */
export function cursorGotoArgs(file: string, line?: number, col?: number): string[] {
  return ["--goto", `${file}:${line ?? 1}:${col ?? 1}`];
}

const realCursorIo: CursorIo = {
  exists: existsSync,
  start(bin, args) {
    return new Promise((resolve, reject) => {
      const child = spawn(bin, args, { detached: true, stdio: "ignore" });
      child.once("error", (error: Error) => {
        reject(error);
      });
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
    });
  },
};

export async function openCursor(target: CursorTarget, folder: string, io: CursorIo = realCursorIo): Promise<void> {
  const bin = cursorBin(io.exists);
  if (bin === null) throw new CursorOpenError("Cursor is not installed.");
  try {
    await io.start(bin, cursorArgs(target, folder));
  } catch {
    throw new CursorOpenError("Cursor could not be opened.");
  }
}

export type Workspace = { root: string; repos: readonly WorkspaceRepo[] };

export type GotoRef = { path: string; line?: number; col?: number };

function realOrNull(target: string): string | null {
  try {
    return realpathSync(target);
  } catch {
    return null;
  }
}

function requireFile(real: string): void {
  let stat;
  try {
    stat = statSync(real);
  } catch {
    throw new CursorOpenError("That file could not be opened.", "io_error");
  }
  if (!stat.isFile()) throw new CursorOpenError("That is not a file.", "not_allowed");
}

/**
 * The real file for a path clicked in a chat: the workspace folder first, then the chat's repo.
 * A candidate that does not exist is skipped. One that is in the workspace folder but belongs to no repo
 * is used only when no later candidate exists, so a bare `package.json` in a repo chat is that repo's file.
 * One outside both, or not a regular file, is refused. The real path never leaves main.
 */
export function locateWorkspaceFile(workspace: Workspace, chatRepoPath: string, rawPath: string): { repo: string; file: string } {
  const list = path.isAbsolute(rawPath)
    ? [rawPath]
    : [path.resolve(workspace.root, rawPath), path.resolve(chatRepoPath, rawPath)];
  const workspaceRoot = realOrNull(workspace.root);
  let loose: string | null = null;
  for (const candidate of new Set(list)) {
    const real = realOrNull(candidate);
    if (real === null) continue;
    const owner = workspace.repos.find((repo) => {
      const root = realOrNull(repo.path);
      return root !== null && isInside(root, real);
    });
    if (owner === undefined) {
      if (workspaceRoot === null || !isInside(workspaceRoot, real)) {
        throw new CursorOpenError("That file is outside the workspace.", "not_allowed");
      }
      loose ??= real;
      continue;
    }
    requireFile(real);
    return { repo: owner.name, file: real };
  }
  if (loose !== null) {
    requireFile(loose);
    return { repo: WORKSPACE_NAME, file: loose };
  }
  throw new CursorOpenError("No file at that path.", "not_found");
}

export async function openCursorFile(
  workspace: Workspace,
  chatRepoPath: string,
  ref: GotoRef,
  io: CursorIo = realCursorIo,
): Promise<void> {
  const bin = cursorBin(io.exists);
  if (bin === null) throw new CursorOpenError("Cursor is not installed.");
  const { file } = locateWorkspaceFile(workspace, chatRepoPath, ref.path);
  try {
    await io.start(bin, cursorGotoArgs(file, ref.line, ref.col));
  } catch {
    throw new CursorOpenError("Cursor could not be opened.");
  }
}
