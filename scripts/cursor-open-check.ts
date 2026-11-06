// Argv and schema for opening Cursor. This check does not start Cursor.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/cursor-open-check.ts
import assert from "node:assert/strict";
import test from "node:test";
import { CURSOR_BINS, CursorOpenError, cursorArgs, openCursor } from "../src/main/cursor/cursor-open.ts";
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
