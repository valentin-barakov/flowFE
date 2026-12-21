// Checks which left-menu rows remain after a chat is cleared. No Electron and no SDK.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/sidebar-check.ts
import assert from "node:assert/strict";
import test from "node:test";
import { EventSchema } from "../src/shared/ipc.ts";
import type { ChatStateName, RepoListItem, Settings } from "../src/shared/ipc.ts";
import { emptySlice, initialState, lockedRepoNames, reducer, screenOf, shouldLeaveAfterReset, sidebarRows, sidebarVisible, type AppState, type ChatSlice } from "../src/renderer/state.ts";

function repo(name: string, hasHistory: boolean, state: ChatStateName = "ready"): RepoListItem {
  return {
    name,
    label: name,
    worktree: false,
    parent: null,
    state,
    pendingQuestion: state === "awaitingAnswer",
    hasHistory,
  };
}

function chat(patch: Partial<ChatSlice> = {}): ChatSlice {
  return { ...emptySlice(), loaded: true, chatState: "ready", ...patch };
}

function app(repos: RepoListItem[], view: AppState["view"], chats: AppState["chats"] = {}): AppState {
  return { ...initialState, booted: true, repos, view, chats };
}

function cleared(state: AppState, repoName: string): AppState {
  const next = reducer(state, { type: "reset-chat", repo: repoName });
  if (shouldLeaveAfterReset(state, repoName)) return reducer(next, { type: "open-home" });
  return next;
}

const settings: Settings = {
  folder: "/tmp/ws",
  model: "composer",
  mode: "agent",
  theme: "system",
  keySet: true,
  provider: "cursor",
  keys: { cursor: true, claude: false },
  models: { cursor: "composer", claude: null },
  folderMissing: false,
  setupComplete: true,
};

test("history, the open chat, a busy repo, an unseen reply, and a banner are listed", () => {
  const state = app(
    [repo("api", true), repo("web", false), repo("worker", false, "streaming"), repo("wait", false, "awaitingAnswer"), repo("quiet", false)],
    { kind: "repo", repo: "web" },
    {
      worker: chat({ chatState: "streaming" }),
      wait: chat({ chatState: "awaitingAnswer" }),
      quiet: chat({ unseen: true }),
      bad: chat({ banner: { title: "Agent error", body: "nope", retryable: true, setup: false } }),
    },
  );
  const withBanner = app(
    [...state.repos, repo("bad", false)],
    state.view,
    state.chats,
  );
  assert.deepEqual(
    sidebarRows(withBanner).map((row) => [row.name, row.status, row.active, row.unseen]),
    [
      ["api", "idle", false, false],
      ["web", "idle", true, false],
      ["worker", "running", false, false],
      ["wait", "waiting", false, false],
      ["quiet", "idle", false, true],
      ["bad", "error", false, false],
    ],
  );
});

test("an idle repo with no history, no banner, and no unseen reply is omitted", () => {
  const state = app([repo("api", false), repo("web", true)], { kind: "home" });
  assert.deepEqual(sidebarRows(state).map((row) => row.name), ["web"]);
});

test("stopping is shown as running", () => {
  const state = app([repo("api", false, "stopping")], { kind: "home" }, { api: chat({ chatState: "stopping" }) });
  assert.equal(sidebarRows(state)[0]?.status, "running");
});

test("clearing a background chat drops it and leaves the open chat", () => {
  const state = app(
    [repo("api", true), repo("web", true)],
    { kind: "repo", repo: "web" },
    { api: chat({ unseen: true }), web: chat() },
  );
  const next = cleared(state, "api");
  assert.equal(shouldLeaveAfterReset(state, "api"), false);
  assert.deepEqual(sidebarRows(next).map((row) => row.name), ["web"]);
  assert.equal(next.view.kind, "repo");
  assert.equal(next.chats.api?.unseen, false);
  assert.equal(next.repos.find((row) => row.name === "api")?.hasHistory, false);
});

test("clearing the open chat in a multi-repo workspace returns home and drops the row", () => {
  const state = app(
    [repo("api", true), repo("web", true)],
    { kind: "repo", repo: "api" },
    { api: chat(), web: chat() },
  );
  const openRules = { ...state, instructionsOpen: true };
  const next = cleared(openRules, "api");
  assert.equal(shouldLeaveAfterReset(openRules, "api"), true);
  assert.deepEqual(next.view, { kind: "home" });
  assert.equal(next.instructionsOpen, false);
  assert.deepEqual(sidebarRows(next).map((row) => row.name), ["web"]);
});

test("a one-repo workspace stays on that chat after a clear", () => {
  const state = app([repo(".", true)], { kind: "repo", repo: "." }, { ".": chat() });
  const next = cleared(state, ".");
  assert.equal(shouldLeaveAfterReset(state, "."), false);
  assert.deepEqual(next.view, { kind: "repo", repo: "." });
  assert.equal(sidebarRows(next)[0]?.active, true);
});

test("a missing folder keeps the row because the folder banner comes back", () => {
  const state = app([repo("api", true), repo("web", true)], { kind: "home" }, { api: chat({ unseen: true }) });
  const missing = reducer({ ...state, settings: { ...settings, folderMissing: true } }, { type: "reset-chat", repo: "api" });
  assert.equal(missing.chats.api?.banner?.title, "Folder missing");
  assert.deepEqual(sidebarRows(missing).map((row) => row.name), ["api", "web"]);
  assert.equal(sidebarRows(missing)[0]?.status, "error");
});

test("a Cursor banner on an unloaded chat survives repo-loaded", () => {
  const banner = { title: "Cursor", body: "Cursor is not installed.", retryable: false, setup: false };
  const state = app(
    [repo("api", false), repo("web", true)],
    { kind: "repo", repo: "web" },
    { api: chat({ loaded: false, banner }) },
  );
  assert.equal(state.chats.api?.loaded, false);
  assert.equal(sidebarRows(state).find((row) => row.name === "api")?.status, "error");
  const opened = reducer(
    { ...state, settings },
    {
      type: "repo-loaded",
      repo: "api",
      messages: [],
      chatState: "ready",
      instructionsPending: false,
      contextTokens: null,
    },
  );
  assert.deepEqual(opened.chats.api?.banner, banner);
  assert.equal(sidebarRows(opened).find((row) => row.name === "api")?.status, "error");
});

test("side events parse, and a delta without text does not", () => {
  const started = EventSchema.parse({ type: "side.started", repo: "web", runId: "run-1", role: "review" });
  assert.equal(started.type, "side.started");
  const tool = EventSchema.parse({
    type: "side.tool",
    repo: "web",
    runId: "run-1",
    toolCallId: "c1",
    name: "read",
    status: "running",
    summary: "a.ts",
    offset: 0,
  });
  assert.equal(tool.type, "side.tool");
  assert.equal(EventSchema.safeParse({ type: "side.delta", repo: "web", runId: "run-1" }).success, false);
  assert.equal(EventSchema.safeParse({ type: "side.ended", repo: "web", runId: "run-1", reason: "nope" }).success, false);
});

function sideStart(state: AppState, repoName: string, role: "review" | "architect" = "review", runId = "run-1"): AppState {
  return reducer(state, { type: "event", event: { type: "side.started", repo: repoName, runId, role } });
}

test("side.started adds a child and does not change the parent items", () => {
  const items = [{ id: "a1", role: "agent" as const, text: "hi", at: "t", status: "interrupted" as const }];
  const state = app(
    [repo("web", true, "streaming")],
    { kind: "repo", repo: "web" },
    { web: chat({ chatState: "streaming", items, contextTokens: 50 }) },
  );
  assert.equal(sidebarVisible(state), false);
  const next = sideStart(state, "web");
  assert.equal(sidebarVisible(next), true);
  assert.equal(next.chats.web, state.chats.web);
  assert.equal(next.chats.web?.unseen, false);
  assert.equal(next.chats.web?.contextTokens, 50);
  assert.equal(sidebarRows(next)[0]?.side?.role, "review");
  assert.equal(sidebarRows(next)[0]?.side?.active, false);
  assert.equal(sidebarRows(next)[0]?.active, true);
});

test("side.delta and side.tool update only the side items, with the tool before the agent text", () => {
  const state = app(
    [repo("web", true, "streaming"), repo("api", true)],
    { kind: "home" },
    { web: chat({ chatState: "streaming", unseen: false, contextTokens: 80 }) },
  );
  const started = sideStart(state, "web", "architect");
  const withText = reducer(started, {
    type: "event",
    event: { type: "side.delta", repo: "web", runId: "run-1", text: "Hello" },
  });
  const withTool = reducer(withText, {
    type: "event",
    event: {
      type: "side.tool",
      repo: "web",
      runId: "run-1",
      toolCallId: "c1",
      name: "read",
      status: "running",
      summary: "a.ts",
      offset: 0,
    },
  });
  const items = withTool.sides.web?.items ?? [];
  assert.equal(items[0]?.role, "tool");
  assert.equal(items[0]?.role === "tool" ? items[0].offset : undefined, 0);
  assert.equal(items[1]?.role, "agent");
  assert.equal(items[1]?.role === "agent" ? items[1].text : "", "Hello");
  assert.equal(withTool.chats.web, state.chats.web);
  assert.equal(withTool.chats.web?.unseen, false);
  assert.equal(withTool.chats.web?.contextTokens, 80);
  const stale = reducer(withTool, {
    type: "event",
    event: { type: "side.delta", repo: "web", runId: "other-run", text: "nope" },
  });
  assert.equal(stale, withTool);
});

test("side.ended removes the child and returns to the parent chat when that watch is open", () => {
  const state = app(
    [repo("web", true, "streaming")],
    { kind: "repo", repo: "web" },
    { web: chat({ chatState: "streaming" }) },
  );
  const watching = reducer(sideStart(state, "web"), { type: "watch-side", repo: "web" });
  assert.equal(watching.watchingRepo, "web");
  assert.equal(sidebarRows(watching)[0]?.active, false);
  assert.equal(sidebarRows(watching)[0]?.side?.active, true);
  const ended = reducer(watching, {
    type: "event",
    event: { type: "side.ended", repo: "web", runId: "run-1", reason: "end" },
  });
  assert.equal(ended.sides.web, undefined);
  assert.equal(ended.watchingRepo, null);
  assert.deepEqual(ended.view, { kind: "repo", repo: "web" });
  assert.equal(sidebarVisible(ended), false);
});

test("side.ended leaves the view on another repo", () => {
  const state = app(
    [repo("web", true, "streaming"), repo("api", true)],
    { kind: "repo", repo: "api" },
    { web: chat({ chatState: "streaming" }), api: chat() },
  );
  const started = sideStart(state, "web");
  const ended = reducer(started, {
    type: "event",
    event: { type: "side.ended", repo: "web", runId: "run-1", reason: "stopped" },
  });
  assert.equal(ended.sides.web, undefined);
  assert.equal(ended.watchingRepo, null);
  assert.deepEqual(ended.view, { kind: "repo", repo: "api" });
});

test("side.ended with the watch runId removes that watch after the parent is ready", () => {
  const state = app([repo("web", true)], { kind: "repo", repo: "web" }, { web: chat({ chatState: "ready" }) });
  const started = sideStart(state, "web");
  const ignored = reducer(started, {
    type: "event",
    event: { type: "side.ended", repo: "web", runId: "run-2", reason: "end" },
  });
  assert.equal(ignored, started);
  const ended = reducer(started, {
    type: "event",
    event: { type: "side.ended", repo: "web", runId: "run-1", reason: "end" },
  });
  assert.equal(ended.sides.web, undefined);
});

test("repos drops a watch whose repo left", () => {
  const state = app(
    [repo("web", true, "streaming"), repo("api", true)],
    { kind: "repo", repo: "web" },
    { web: chat({ chatState: "streaming" }), api: chat() },
  );
  const watching = reducer(sideStart(state, "web"), { type: "watch-side", repo: "web" });
  const listed = reducer(watching, { type: "repos", repos: [repo("api", true)] });
  assert.equal(listed.sides.web, undefined);
  assert.equal(listed.watchingRepo, null);
});

test("reset-chat drops that repo's watch", () => {
  const state = app(
    [repo("web", true, "streaming")],
    { kind: "repo", repo: "web" },
    { web: chat({ chatState: "streaming" }) },
  );
  const watching = reducer(sideStart(state, "web"), { type: "watch-side", repo: "web" });
  const reset = reducer(watching, { type: "reset-chat", repo: "web" });
  assert.equal(reset.sides.web, undefined);
  assert.equal(reset.watchingRepo, null);
});

test("settings with a changed folder clears sides and watchingRepo", () => {
  const state = {
    ...app([repo("web", true, "streaming")], { kind: "repo", repo: "web" }, { web: chat({ chatState: "streaming" }) }),
    settings,
  };
  const watching = reducer(sideStart(state, "web"), { type: "watch-side", repo: "web" });
  const next = reducer(watching, {
    type: "settings",
    settings: { ...settings, folder: "/tmp/other" },
    repos: [repo("other", false)],
  });
  assert.deepEqual(next.sides, {});
  assert.equal(next.watchingRepo, null);
});

test("watch-side for a repo with no watch returns the same state", () => {
  const state = app([repo("web", true)], { kind: "repo", repo: "web" }, { web: chat() });
  const next = reducer(state, { type: "watch-side", repo: "web" });
  assert.equal(next, state);
});

test("opening home or Jira clears the side view and leaves the row", () => {
  const state = app(
    [repo("web", true, "streaming"), repo("api", true)],
    { kind: "repo", repo: "web" },
    { web: chat({ chatState: "streaming" }), api: chat() },
  );
  const watching = reducer(sideStart(state, "web"), { type: "watch-side", repo: "web" });
  const home = reducer(watching, { type: "open-home" });
  assert.equal(home.watchingRepo, null);
  assert.equal(home.sides.web?.role, "review");
  assert.equal(sidebarRows(home).find((row) => row.name === "web")?.side?.active, false);
  const jira = reducer(watching, { type: "open-jira" });
  assert.equal(jira.watchingRepo, null);
  assert.equal(jira.jiraOpen, true);
  assert.equal(jira.sides.web?.role, "review");
});

test("a listed repo keeps its label and worktree flag", () => {
  const state = app([repo("api", true)], { kind: "home" });
  const next = reducer(state, { type: "repos", repos: [repo("api", true)] });
  assert.equal(next.repos[0]?.label, "api");
  assert.equal(next.repos[0]?.worktree, false);
  assert.equal(next.repos[0]?.parent, null);
});

test("a worktree row stays with no history, and its parent stays too", () => {
  const parent = repo(".", false);
  const worktree: RepoListItem = {
    name: "wt_abcd1234",
    label: "feature",
    worktree: true,
    parent: ".",
    state: "ready",
    pendingQuestion: false,
    hasHistory: false,
  };
  const state = app([parent, worktree], { kind: "repo", repo: "wt_abcd1234" });
  assert.deepEqual(
    sidebarRows(state).map((row) => [row.name, row.label, row.worktree]),
    [
      [".", ".", false],
      ["wt_abcd1234", "feature", true],
    ],
  );
  assert.equal(sidebarVisible(state), true);
});

test("one workspace repo plus a worktree still opens that repo", () => {
  const next = reducer(initialState, {
    type: "settings",
    settings,
    repos: [
      repo(".", false),
      {
        name: "wt_abcd1234",
        label: "feature",
        worktree: true,
        parent: ".",
        state: "ready",
        pendingQuestion: false,
        hasHistory: false,
      },
    ],
  });
  assert.deepEqual(next.view, { kind: "repo", repo: "." });
});

test("Rules from the left menu closes Agents and opens the rules screen for the open chat", () => {
  const state = {
    ...app([repo("api", true), repo("web", true)], { kind: "repo", repo: "web" }),
    settings,
    customAgentsOpen: true,
  };
  const next = reducer(state, { type: "open-instructions" });
  assert.equal(next.customAgentsOpen, false);
  assert.equal(next.instructionsOpen, true);
  assert.deepEqual(next.view, { kind: "repo", repo: "web" });
  assert.equal(screenOf(next), "instructions");
  assert.equal(sidebarRows(next).find((row) => row.name === "web")?.active, false);
});

test("Rules from New chat prefers the workspace folder, and otherwise the first repo", () => {
  const withFolder = {
    ...app([repo("api", true), repo(".", false)], { kind: "home" }),
    settings,
  };
  assert.deepEqual(reducer(withFolder, { type: "open-instructions" }).view, { kind: "repo", repo: "." });
  const children = {
    ...app([repo("api", true), repo("web", true)], { kind: "home" }),
    settings,
  };
  assert.deepEqual(reducer(children, { type: "open-instructions" }).view, { kind: "repo", repo: "api" });
});

test("Rules from New chat skips agent chats and does nothing when no repo is left", () => {
  const mixed = {
    ...app([{ ...repo("agc_aa11bb22", true), agent: true }, repo("api", true)], { kind: "home" }),
    settings,
  };
  assert.deepEqual(reducer(mixed, { type: "open-instructions" }).view, { kind: "repo", repo: "api" });
  const none = { ...app([], { kind: "home" }), settings };
  const next = reducer(none, { type: "open-instructions" });
  assert.equal(next.instructionsOpen, false);
  assert.deepEqual(next.view, { kind: "home" });
});

test("a group row stays pinned, pins no parent, and is flagged as a group", () => {
  const group: RepoListItem = {
    name: "wt_abcd1234",
    label: "api + web · feature/x",
    worktree: true,
    parent: null,
    members: ["api", "web"],
    state: "ready",
    pendingQuestion: false,
    hasHistory: false,
  };
  const state = app([repo("api", false), repo("web", false), group], { kind: "repo", repo: "wt_abcd1234" });
  assert.deepEqual(
    sidebarRows(state).map((row) => [row.name, row.group]),
    [["wt_abcd1234", true]],
  );
  assert.equal(sidebarVisible(state), true);
});

test("an in-place row is flagged, and lockedRepoNames lists its members while it is busy", () => {
  const group: RepoListItem = {
    name: "wt_abcd1234",
    label: "api + web",
    worktree: true,
    parent: null,
    members: ["api", "web"],
    inPlace: true,
    state: "streaming",
    pendingQuestion: false,
    hasHistory: false,
  };
  const state = app([repo("api", false), repo("web", false), group], { kind: "repo", repo: "wt_abcd1234" }, {
    wt_abcd1234: chat({ chatState: "streaming" }),
  });
  assert.equal(sidebarRows(state).find((row) => row.name === "wt_abcd1234")?.inPlace, true);
  assert.deepEqual(lockedRepoNames(state).sort(), ["api", "web"]);
});

test("the group prompt closes when a repo it names leaves the list", () => {
  const open = reducer(initialState, {
    type: "open-group-prompt",
    prompt: { repos: ["api", "web"], text: "fix it", busyRepo: null },
  });
  assert.deepEqual(open.groupPrompt, { repos: ["api", "web"], text: "fix it", busyRepo: null });
  const kept = reducer(open, { type: "repos", repos: [repo("api", false), repo("web", false)] });
  assert.notEqual(kept.groupPrompt, null);
  const dropped = reducer(open, { type: "repos", repos: [repo("api", false)] });
  assert.equal(dropped.groupPrompt, null);
});
