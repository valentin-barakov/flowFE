// Launches the installed Cursor app. The renderer never sees the path.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";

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
  readonly code = "not_found" as const;
  readonly retryable = false;

  constructor(message: string) {
    super(message);
    this.name = "CursorOpenError";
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
