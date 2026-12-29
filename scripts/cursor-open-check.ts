// Argv and schema for opening Cursor. This check does not start Cursor.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/cursor-open-check.ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import {
  CURSOR_BINS,
  CursorOpenError,
  cursorArgs,
  cursorGotoArgs,
  openCursor,
  openCursorFile,
  type CursorIo,
  type Workspace,
} from "../src/main/cursor/cursor-open.ts";
import { COMMANDS } from "../src/shared/ipc.ts";

test("agent and editor args", () => {
  assert.deepEqual(cursorArgs("agent", "/tmp/repo"), ["--glass", "/tmp/repo"]);
  assert.deepEqual(cursorArgs("editor", "/tmp/repo"), ["--classic", "/tmp/repo"]);
});

test("the binary list is the two Applications locations", () => {
  assert.equal(CURSOR_BINS.length, 2);
  assert.equal(CURSOR_BINS[0], "/Applications/Cursor.app/Contents/Resources/app/bin/cursor");
  assert.equal(CURSOR_BINS[1].endsWith("/Applications/Cursor.app/Contents/Resources/app/bin/cursor"), true);
});

test("a missing app never starts a process", async () => {
  let started = false;
  await assert.rejects(
    () =>
      openCursor("editor", "/tmp/repo", {
        exists: () => false,
        start: async () => {
          started = true;
        },
      }),
    (error: unknown) => {
      assert.equal(started, false);
      assert.ok(error instanceof CursorOpenError);
      assert.equal(error.code, "not_found");
      assert.equal(error.retryable, false);
      assert.equal(error.message, "Cursor is not installed.");
      return true;
    },
  );
});

test("the first binary that exists is started with the folder as one argument", async () => {
  const calls: { bin: string; args: string[] }[] = [];
  await openCursor("agent", "/tmp/my repo", {
    exists: (file) => file === CURSOR_BINS[1],
    start: async (bin, args) => {
      calls.push({ bin, args });
    },
  });
  assert.deepEqual(calls, [{ bin: CURSOR_BINS[1], args: ["--glass", "/tmp/my repo"] }]);
});

test("a start failure is a fixed message", async () => {
  await assert.rejects(
    () =>
      openCursor("agent", "/tmp/repo", {
        exists: () => true,
        start: async () => {
          throw new Error("spawn ENOENT");
        },
      }),
    (error: unknown) => error instanceof CursorOpenError && error.message === "Cursor could not be opened.",
  );
});

test("the command accepts a repo name and a target, and rejects a path", () => {
  const open = COMMANDS["flow:cursor.open"];
  assert.deepEqual(open.input.parse({ repo: "web", target: "agent" }), { repo: "web", target: "agent" });
  assert.deepEqual(open.input.parse({ repo: ".", target: "editor" }), { repo: ".", target: "editor" });
  assert.equal(open.input.safeParse({ repo: "web", target: "agent", folder: "/tmp" }).success, false);
  assert.equal(open.input.safeParse({ repo: "web", target: "ide" }).success, false);
  assert.equal(open.input.safeParse({ repo: "../up", target: "agent" }).success, false);
  assert.deepEqual(open.output.parse({}), {});
  assert.equal(open.output.safeParse({ path: "/tmp" }).success, false);
});

test("goto args put the file, line, and column in one argument, defaulting to 1", () => {
  assert.deepEqual(cursorGotoArgs("/tmp/repo/src/a.ts", 10, 5), ["--goto", "/tmp/repo/src/a.ts:10:5"]);
  assert.deepEqual(cursorGotoArgs("/tmp/repo/src/a.ts"), ["--goto", "/tmp/repo/src/a.ts:1:1"]);
  assert.deepEqual(cursorGotoArgs("/tmp/repo/src/a.ts", 7), ["--goto", "/tmp/repo/src/a.ts:7:1"]);
});

test("the openFile command takes a repo, a path, and an optional line and column", () => {
  const openFile = COMMANDS["flow:cursor.openFile"];
  assert.deepEqual(openFile.input.parse({ repo: "web", path: "src/a.ts" }), { repo: "web", path: "src/a.ts" });
  assert.deepEqual(openFile.input.parse({ repo: "web", path: "src/a.ts", line: 10, col: 4 }), {
    repo: "web",
    path: "src/a.ts",
    line: 10,
    col: 4,
  });
  assert.equal(openFile.input.safeParse({ repo: "web", path: "src/a.ts", line: 0 }).success, false);
  assert.equal(openFile.input.safeParse({ repo: "web", path: "src/a.ts", line: 1.5 }).success, false);
  assert.equal(openFile.input.safeParse({ repo: "web", path: "" }).success, false);
  assert.equal(openFile.input.safeParse({ repo: "web", path: "a\0.ts" }).success, false);
  assert.equal(openFile.input.safeParse({ repo: "../up", path: "a.ts" }).success, false);
  assert.deepEqual(openFile.output.parse({}), {});
});

const base = mkdtempSync(path.join(tmpdir(), "mango-code-"));
const root = path.join(base, "workspace");
const repo = path.join(root, "repo");
const other = path.join(root, "other");
const outside = path.join(base, "outside");
mkdirSync(path.join(repo, "src"), { recursive: true });
mkdirSync(path.join(other, "src"), { recursive: true });
mkdirSync(outside, { recursive: true });
writeFileSync(path.join(repo, "src", "a.ts"), "x\n");
writeFileSync(path.join(other, "src", "c.ts"), "y\n");
writeFileSync(path.join(outside, "secret.ts"), "z\n");
symlinkSync(path.join(outside, "secret.ts"), path.join(repo, "link.ts"));
mkdirSync(path.join(root, "tools"));
writeFileSync(path.join(root, "tools", "loose.ts"), "w\n");
writeFileSync(path.join(root, "package.json"), "{}\n");
writeFileSync(path.join(repo, "package.json"), "{}\n");
symlinkSync(path.join(outside, "secret.ts"), path.join(root, "loose-link.ts"));

after(() => rmSync(base, { recursive: true, force: true }));

const workspace: Workspace = { root, repos: [{ name: "repo", path: repo }, { name: "other", path: other }] };

function recordingIo(calls: string[][]): CursorIo {
  return { exists: () => true, start: async (_bin, args) => void calls.push(args) };
}

function refused(chatRepo: string, rawPath: string, code: string): Promise<void> {
  return assert.rejects(
    () => openCursorFile(workspace, chatRepo, { path: rawPath }, { exists: () => true, start: async () => {} }),
    (error: unknown) => error instanceof CursorOpenError && error.code === code && error.retryable === false,
    `${rawPath} should be ${code}`,
  );
}

test("a chat path opens the real file in Cursor with goto args", async () => {
  const calls: string[][] = [];
  await openCursorFile(workspace, repo, { path: "src/a.ts", line: 3, col: 2 }, recordingIo(calls));
  assert.deepEqual(calls, [["--goto", `${realpathSync(path.join(repo, "src", "a.ts"))}:3:2`]]);
});

test("a path is tried from the workspace folder first, then the chat's repo", async () => {
  const workspaceFirst: string[][] = [];
  await openCursorFile(workspace, repo, { path: "other/src/c.ts" }, recordingIo(workspaceFirst));
  assert.deepEqual(workspaceFirst, [["--goto", `${realpathSync(path.join(other, "src", "c.ts"))}:1:1`]]);
  const repoFallback: string[][] = [];
  await openCursorFile(workspace, repo, { path: "src/a.ts" }, recordingIo(repoFallback));
  assert.deepEqual(repoFallback, [["--goto", `${realpathSync(path.join(repo, "src", "a.ts"))}:1:1`]]);
});

test("a file in the workspace folder that no repo owns opens, unless the chat's repo has that path", async () => {
  const opened = async (chatFolder: string, rawPath: string): Promise<string | undefined> => {
    const calls: string[][] = [];
    await openCursorFile(workspace, chatFolder, { path: rawPath }, recordingIo(calls));
    return calls[0]?.[1];
  };
  const loose = `${realpathSync(path.join(root, "tools", "loose.ts"))}:1:1`;
  assert.equal(await opened(repo, "tools/loose.ts"), loose);
  assert.equal(await opened(root, "tools/loose.ts"), loose);
  assert.equal(await opened(repo, path.join(root, "tools", "loose.ts")), loose);
  assert.equal(await opened(repo, "package.json"), `${realpathSync(path.join(repo, "package.json"))}:1:1`);
  assert.equal(await opened(other, "package.json"), `${realpathSync(path.join(root, "package.json"))}:1:1`);
  assert.equal(await opened(root, "package.json"), `${realpathSync(path.join(root, "package.json"))}:1:1`);
});

test("a path that leaves the workspace, a symlink out, a directory, and a missing file are refused", async () => {
  await refused(repo, "../outside/secret.ts", "not_allowed");
  await refused(repo, "../../outside/secret.ts", "not_allowed");
  await refused(repo, path.join(outside, "secret.ts"), "not_allowed");
  await refused(repo, "link.ts", "not_allowed");
  await refused(repo, "loose-link.ts", "not_allowed");
  await refused(repo, "src", "not_allowed");
  await refused(repo, "tools", "not_allowed");
  await refused(repo, "src/missing.ts", "not_found");
});

test("a missing Cursor app is reported before the file is located", async () => {
  await assert.rejects(
    () => openCursorFile(workspace, repo, { path: "src/a.ts" }, { exists: () => false, start: async () => {} }),
    (error: unknown) =>
      error instanceof CursorOpenError && error.code === "not_found" && error.message === "Cursor is not installed.",
  );
});
