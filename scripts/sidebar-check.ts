// Checks which left-menu rows remain after a chat is cleared. No Electron and no SDK.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/sidebar-check.ts
import assert from "node:assert/strict";
import test from "node:test";
import { EventSchema } from "../src/shared/ipc.ts";
import type { ChatStateName, RepoListItem, Settings } from "../src/shared/ipc.ts";
import { emptySlice, initialState, lockedRepoNames, reducer, screenOf, shouldLeaveAfterReset, sidebarRows, sidebarVisible, type AppState, type ChatSlice } from "../src/renderer/state.ts";
import { agentOptions, chatAgent, chatModel, homeAgent, pinRefusal, sendPicks } from "../src/renderer/chat/chat-agent.ts";
import type { ProviderId } from "../src/shared/providers.ts";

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

test("a sign-in banner goes away when the models load, and another banner stays", () => {
  const start = app([], { kind: "home" }, {});
  const out = reducer(start, { type: "models-error", message: "Claude Code is not signed in", code: "auth" });
  assert.equal(out.banner?.title, "Not signed in");
  assert.equal(reducer(out, { type: "models", models: [{ id: "opus", label: "Opus" }] }).banner, null);
  const folder = { ...start, banner: { title: "Folder missing", body: "", retryable: false, setup: true } };
  assert.equal(reducer(folder, { type: "models", models: [] }).banner?.title, "Folder missing");
});

test("which agent a chat shows, and when the user can still pick it", () => {
  const setup = { provider: "cursor" } as const;
  const row = (patch: Partial<RepoListItem>): RepoListItem => ({ ...repo("api", false), ...patch });
  assert.deepEqual(chatAgent(row({}), null, setup), { provider: "cursor", fixed: false, note: "" });
  assert.equal(chatAgent(row({}), "claude", setup).provider, "claude");
  // A pin wins over a choice.
  const pinned = chatAgent(row({ hasHistory: true, provider: "claude" }), "cursor", setup);
  assert.equal(pinned.provider, "claude");
  assert.equal(pinned.fixed, true);
  // A custom agent chat follows its agent, then Setup. A choice wins over both until the first message.
  assert.equal(chatAgent(row({ agent: true, agentProvider: "claude" }), null, setup).provider, "claude");
  assert.equal(chatAgent(row({ agent: true, agentProvider: "claude" }), "cursor", setup).provider, "cursor");
  assert.equal(chatAgent(row({ agent: true }), null, setup).provider, "cursor");
  assert.equal(chatAgent(row({ agent: true }), null, setup).fixed, false);
});

test("which model a chat shows, and what its default is", () => {
  const saved = { models: { cursor: "composer", claude: "opus" } };
  const list = [{ id: "opus", label: "Opus" }, { id: "haiku", label: "Haiku" }];
  const row = (patch: Partial<RepoListItem>): RepoListItem => ({ ...repo("api", false), ...patch });
  assert.deepEqual(chatModel(row({}), null, "claude", saved, list), { value: "", fallback: "opus", note: "" });
  assert.equal(chatModel(row({ model: "haiku" }), null, "claude", saved, list).value, "haiku");
  // A pick wins over the saved one, and "" is a pick too: back to the default.
  assert.equal(chatModel(row({ model: "haiku" }), "opus", "claude", saved, list).value, "opus");
  assert.equal(chatModel(row({ model: "haiku" }), "", "claude", saved, list).value, "");
  assert.equal(chatModel(row({ agent: true, agentModel: "haiku" }), null, "claude", saved, list).fallback, "haiku");
  // A custom agent's Cursor model does not exist on Claude: the Setup model of Claude answers, and the header says so.
  const moved = chatModel(row({ agent: true, agentModel: "composer" }), null, "claude", saved, list);
  assert.equal(moved.fallback, "opus");
  assert.ok(moved.note.includes("composer"));
  // Nothing is called missing before the list is there.
  assert.equal(chatModel(row({ model: "haiku" }), null, "claude", saved, []).note, "");
});

test("an agent with no model is listed but not ready", () => {
  const options = agentOptions({ keys: { cursor: true, claude: true }, models: { cursor: "composer", claude: null } });
  assert.deepEqual(
    options.map((option) => [option.id, option.ready]),
    [["cursor", true], ["claude", false]],
  );
});

test("a run pins the chat to the agent main used and spends the choice, and a reset clears both", () => {
  const start = app([repo("api", false)], { kind: "repo", repo: "api" }, { api: chat({ providerChoice: "claude", modelChoice: "haiku" }) });
  const after = reducer(start, {
    type: "run-started",
    repo: "api",
    runId: "run-1",
    userMessageId: "u1",
    agentMessageId: "a1",
    text: "hi",
    restored: false,
    provider: "claude",
    model: "haiku",
  });
  assert.equal(after.repos.find((row) => row.name === "api")?.model, "haiku");
  assert.equal(after.chats["api"]?.modelChoice, null);
  assert.equal(after.repos.find((row) => row.name === "api")?.provider, "claude");
  assert.equal(after.chats["api"]?.providerChoice, null);
  const picked = reducer(after, { type: "chat-provider", repo: "api", provider: "cursor" });
  assert.equal(picked.chats["api"]?.providerChoice, "cursor");
  // A model id belongs to one agent, so picking another agent drops the model pick.
  const withModel = reducer(picked, { type: "chat-model", repo: "api", model: "opus" });
  assert.equal(withModel.chats["api"]?.modelChoice, "opus");
  assert.equal(reducer(withModel, { type: "chat-provider", repo: "api", provider: "claude" }).chats["api"]?.modelChoice, null);
  const reset = reducer(picked, { type: "reset-chat", repo: "api" });
  assert.equal(reset.repos.find((row) => row.name === "api")?.provider, undefined);
  assert.equal(reset.repos.find((row) => row.name === "api")?.model, undefined);
  assert.equal(reset.chats["api"]?.providerChoice, null);
});

test("a load that finds no messages keeps the row's pin, and only a reset clears it", () => {
  // An old chat file can hold an agent id and no messages. Main reads that as a pinned chat.
  const state = app([{ ...repo("api", false), provider: "cursor" }], { kind: "home" });
  const loaded = reducer(state, { type: "repo-loaded", repo: "api", messages: [], chatState: "ready", instructionsPending: false, contextTokens: null });
  assert.equal(loaded.repos[0]?.provider, "cursor");
  assert.equal(reducer(loaded, { type: "reset-chat", repo: "api" }).repos[0]?.provider, undefined);
});

test("a failed first send leaves the header on the pinned agent once the list is read again", () => {
  const sending = app([repo("api", false)], { kind: "repo", repo: "api" }, { api: chat({ chatState: "streaming" }) });
  const failed = reducer(sending, {
    type: "send-failed",
    repo: "api",
    messages: [],
    chatState: "ready",
    banner: { title: "Key rejected", body: "", retryable: false, setup: true },
  });
  // What the window asks for next: flow:repos.list, where main's pin is.
  const listed = reducer(failed, { type: "repos", repos: [{ ...repo("api", true), provider: "cursor" }] });
  const agent = chatAgent(listed.repos[0], listed.chats.api?.providerChoice ?? null, { provider: "claude" });
  assert.deepEqual([agent.provider, agent.fixed], ["cursor", true]);
});

test("New chat asks for the agent its select shows", () => {
  assert.equal(homeAgent(null, settings), "cursor");
  assert.equal(homeAgent(null, { provider: "claude" }), "claude");
  assert.equal(homeAgent("claude", settings), "claude");
  assert.equal(homeAgent(null, null), "cursor");
});

test("New chat holds a send only when the user picked an agent the chat does not have", () => {
  const pinned: RepoListItem = { ...repo("api", true), provider: "claude" };
  // The select left alone: its default is no choice against a pin.
  assert.equal(pinRefusal(pinned, null), null);
  assert.equal(pinRefusal(pinned, "claude"), null);
  assert.equal(pinRefusal(repo("api", false), "claude"), null);
  assert.equal(pinRefusal(undefined, "claude"), null);
  assert.equal(pinRefusal(pinned, "cursor"), "The api chat uses Claude Code. Pick Claude Code to send there, or reset the chat to move it.");
});

test("a send carries an agent only for a chat with none, and a model pick only for the agent it was made on", () => {
  const header = (providerChoice: ProviderId | null, modelChoice: string | null = null) => ({ providerChoice, modelChoice });
  const setup = { provider: "cursor" } as const;
  const unpinned = repo("api", false);
  const pinned: RepoListItem = { ...repo("api", true), provider: "claude" };
  // A send from the chat: its own choice and model go.
  assert.deepEqual(sendPicks(unpinned, header(null), undefined, setup), {});
  assert.deepEqual(sendPicks(unpinned, header("claude", "haiku"), undefined, setup), { provider: "claude", model: "haiku" });
  assert.deepEqual(sendPicks(pinned, header(null, ""), undefined, setup), { model: null });
  // From New chat its agent wins over an earlier pick in the header, and the model of that pick stays behind.
  assert.deepEqual(sendPicks(unpinned, header("claude", "haiku"), "cursor", setup), { provider: "cursor" });
  assert.deepEqual(sendPicks(unpinned, header(null, "fast"), "cursor", setup), { provider: "cursor", model: "fast" });
  assert.deepEqual(sendPicks(unpinned, header(null, "fast"), "claude", setup), { provider: "claude" });
  // A chat with an agent is sent none, and keeps the model picked in its header.
  assert.deepEqual(sendPicks(pinned, header(null, "haiku"), "cursor", setup), { model: "haiku" });
});
