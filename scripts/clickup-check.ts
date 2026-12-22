// Checks the ClickUp helpers, the ClickUp service, and the pane state. No Electron and no live ClickUp call.
//   npm run check:clickup
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { ChatStateName, RepoListItem, Settings } from "../src/shared/ipc.ts";
import {
  CLICKUP_COLUMNS,
  CLICKUP_PAGE_SIZE,
  CLICKUP_TASK_ID,
  CLICKUP_TOKEN,
  clickupColumn,
  clickupReady,
  clickupStatusCategory,
  clickupTaskUrl,
  isFinishedStatusType,
  workspaceLabel,
} from "../src/shared/clickup.ts";
import { ticketColumn } from "../src/shared/jira.ts";
import {
  emptySlice,
  initialState,
  reducer,
  screenOf,
  sidebarRows,
  type AppState,
  type ChatSlice,
} from "../src/renderer/state.ts";
import {
  ClickupError,
  createClickupService,
  parseTasksResponse,
  type ClickupService,
} from "../src/main/clickup/clickup-service.ts";

const API = "https://api.clickup.com/api/v2";
const TOKEN = "pk_12345678_ABCDEFGHIJKLMNOP";
const WS_A = { id: "9001", name: "Acme" };
const WS_B = { id: "9002", name: "Beta" };

type Call = { url: string; method: string; headers: Record<string, string> };
type Reply = { status: number; body: unknown };
type Handler = (call: Call) => Reply;

const box = {
  isEncryptionAvailable: () => true,
  encryptString: (text: string) =>
    Buffer.from(Buffer.from(text).toString("base64").split("").reverse().join("")),
  decryptString: (data: Buffer) =>
    Buffer.from(data.toString().split("").reverse().join(""), "base64").toString(),
};

const USER_BODY = { user: { id: 42, username: "Val", email: "val@example.com" } };

const TASK_ROWS = [
  { id: "86abc1", name: "Fix login", status: { status: "to do", type: "open" }, list: { name: "Backlog" }, date_updated: "1767225600000" },
  { id: "86abc2", name: "Build it", status: { status: "in progress", type: "custom" }, list: { name: "Sprint" }, date_updated: "1767225700000" },
  { id: "86abc3", name: "Ship it", status: { status: "code review", type: "custom" }, list: { name: "Sprint" }, date_updated: "1767225800000" },
  { id: "86abc4", name: "Old", status: { status: "complete", type: "closed" }, list: { name: "Sprint" }, date_updated: "1767225900000" },
  { id: "86abc5", name: "Finished", status: { status: "done", type: "done" }, list: { name: "Sprint" }, date_updated: "1767226000000" },
  { id: "bad id", name: "Odd id", status: { status: "to do", type: "open" } },
];

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function route(workspaces: { id: string; name: string }[]): Handler {
  return (call) => {
    if (call.url === `${API}/user`) return { status: 200, body: USER_BODY };
    if (call.url === `${API}/team`) return { status: 200, body: { teams: workspaces } };
    if (call.url.startsWith(`${API}/team/`) && call.url.includes("/task?")) {
      const page = new URL(call.url).searchParams.get("page");
      return { status: 200, body: { tasks: TASK_ROWS, last_page: page === "1" } };
    }
    return { status: 404, body: {} };
  };
}

function fakeFetch(handler: Handler, calls: Call[]): typeof globalThis.fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
    };
    calls.push(call);
    const reply = handler(call);
    return json(reply.status, reply.body);
  }) as typeof globalThis.fetch;
}

function makeService(dir: string, handler: Handler) {
  const calls: Call[] = [];
  const opened: string[] = [];
  const service: ClickupService = createClickupService({
    userDataDir: dir,
    secrets: box,
    fetch: fakeFetch(handler, calls),
    openExternal: async (url) => {
      opened.push(url);
    },
  });
  return { service, calls, opened };
}

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "clickup-check-"));
}

test("task ids, tokens, and task links are strict", () => {
  assert.ok(CLICKUP_TASK_ID.test("86abc1"));
  for (const bad of ["ab", "abc def", "abc/../x", "abc-1", "a".repeat(41), "abc1\n", ""]) {
    assert.equal(CLICKUP_TASK_ID.test(bad), false, bad);
  }
  assert.equal(clickupTaskUrl("86abc1"), "https://app.clickup.com/t/86abc1");
  assert.equal(clickupTaskUrl("86abc1/../x"), null);
  assert.ok(CLICKUP_TOKEN.test(TOKEN));
  for (const bad of ["", "abc", "Bearer pk_123456", "pk_", "pk_12 34567", "xx_12345678_ABCDEF"]) {
    assert.equal(CLICKUP_TOKEN.test(bad), false, bad);
  }
});

test("ClickUp is ready only with a token and a workspace that is on the saved list", () => {
  const base = { tokenSet: true, workspaces: [WS_A, WS_B], workspaceId: "9001" };
  assert.equal(clickupReady(null), false);
  assert.equal(clickupReady({ ...base, tokenSet: false }), false);
  assert.equal(clickupReady({ ...base, workspaceId: null }), false);
  assert.equal(clickupReady({ ...base, workspaceId: "1" }), false);
  assert.equal(clickupReady(base), true);
  assert.equal(workspaceLabel(base), "Acme");
  assert.equal(workspaceLabel({ ...base, workspaceId: null }), "");
  assert.equal(workspaceLabel(null), "");
});

test("a status type maps to a category and a column", () => {
  assert.equal(isFinishedStatusType("done"), true);
  assert.equal(isFinishedStatusType("closed"), true);
  assert.equal(isFinishedStatusType("open"), false);
  assert.equal(isFinishedStatusType(null), false);
  assert.equal(clickupStatusCategory("open"), "To Do");
  assert.equal(clickupStatusCategory("custom"), "In Progress");
  assert.equal(clickupStatusCategory(null), "");
  assert.equal(ticketColumn("to do", "To Do"), "todo");
  assert.equal(ticketColumn("in progress", "In Progress"), "progress");
  assert.equal(ticketColumn("code review", "In Progress"), "review");
  assert.equal(ticketColumn("open", ""), "todo");
  assert.equal(ticketColumn("mystery", ""), "progress");
});

test("testing and qa passed have their own ClickUp columns", () => {
  assert.deepEqual(
    CLICKUP_COLUMNS.map((column) => column.label),
    ["To Do", "In Progress", "In Review", "Testing", "QA Passed"],
  );
  assert.equal(clickupColumn("testing", "In Progress"), "testing");
  assert.equal(clickupColumn("Testing", "In Progress"), "testing");
  assert.equal(clickupColumn("QA Passed", "In Progress"), "qaPassed");
  assert.equal(clickupColumn("code review", "In Progress"), "review");
  assert.equal(clickupColumn("to do", "To Do"), "todo");
  assert.equal(clickupColumn("in progress", "In Progress"), "progress");
});

test("a done task is kept only when its status is qa passed", () => {
  const rows = [
    {
      id: "86abd1",
      name: "Verified",
      status: { status: "qa passed", type: "done" },
    },
    { id: "86abd2", name: "Shipped", status: { status: "done", type: "done" } },
  ];
  assert.deepEqual(
    parseTasksResponse({ tasks: rows })?.tasks.map((task) => task.id),
    ["86abd1"],
  );
});

test("a task response keeps good open rows and falls back for the last page", () => {
  const page = parseTasksResponse({ tasks: TASK_ROWS, last_page: false });
  assert.deepEqual(
    page?.tasks.map((task) => [task.id, task.status, task.statusCategory, task.list]),
    [
      ["86abc1", "to do", "To Do", "Backlog"],
      ["86abc2", "in progress", "In Progress", "Sprint"],
      ["86abc3", "code review", "In Progress", "Sprint"],
    ],
  );
  assert.equal(page?.tasks[0]?.updated, "2026-01-01T00:00:00.000Z");
  assert.equal(page?.lastPage, false);
  assert.equal(parseTasksResponse({ tasks: [] })?.lastPage, true);
  const full = parseTasksResponse({ tasks: Array.from({ length: CLICKUP_PAGE_SIZE }, () => 5) });
  assert.equal(full?.lastPage, false);
  assert.equal(parseTasksResponse("nope"), null);
});

test("Implement opens New chat with the prompt and asks for a folder", () => {
  const text = "Implement this ticket.\n\nWork in @";
  const opened = reducer(app({ clickupOpen: true }), { type: "implement-ticket", text });
  assert.equal(opened.clickupOpen, false);
  assert.equal(screenOf(opened), "home");
  assert.equal(opened.homeDraft, text);
  assert.equal(opened.homeNotice, null);
  assert.equal(opened.homePickFolder, true);
  assert.equal(reducer(opened, { type: "open-home" }).homePickFolder, false);
  const named = reducer(app({ clickupOpen: true }), { type: "implement-ticket", text: "Work in @api" });
  assert.equal(named.homePickFolder, false);
});

test("save with one workspace chooses it and never returns or stores the token in plain text", async () => {
  const dir = tempDir();
  const { service, calls } = makeService(dir, route([WS_A]));
  const saved = await service.saveToken(TOKEN);
  assert.deepEqual(saved, { tokenSet: true, userName: "Val", workspaces: [WS_A], workspaceId: "9001" });
  assert.equal(JSON.stringify(saved).includes(TOKEN), false);
  assert.deepEqual(calls.map((call) => call.url), [`${API}/user`, `${API}/team`]);
  assert.equal(calls[0]?.headers.Authorization, TOKEN);
  assert.equal(calls[0]?.method, "GET");
  const disk = readFileSync(path.join(dir, "clickup.bin")).toString();
  assert.equal(disk.includes(TOKEN), false);
  assert.equal(disk.includes("Val"), false);
  const again = makeService(dir, route([WS_A]));
  assert.equal(again.service.status().tokenSet, true);
  assert.equal(again.service.status().workspaceId, "9001");
});

test("save with several workspaces needs a pick, keeps it on a new token, and refuses an unknown one", async () => {
  const dir = tempDir();
  const { service } = makeService(dir, route([WS_A, WS_B]));
  const saved = await service.saveToken(TOKEN);
  assert.equal(saved.workspaceId, null);
  assert.equal(clickupReady(saved), false);
  assert.throws(
    () => service.selectWorkspace("1234"),
    (error) => error instanceof ClickupError && error.code === "invalid_input",
  );
  const chosen = service.selectWorkspace("9002");
  assert.equal(chosen.workspaceId, "9002");
  assert.equal(clickupReady(chosen), true);
  const replaced = await service.saveToken("pk_87654321_ZYXWVUTSRQPONMLK");
  assert.equal(replaced.workspaceId, "9002");
});

test("select before a token is saved is not ready", () => {
  const { service } = makeService(tempDir(), route([WS_A]));
  assert.throws(
    () => service.selectWorkspace("9001"),
    (error) => error instanceof ClickupError && error.code === "not_ready",
  );
});

test("a rejected token, no workspace, a server error, or an unreadable answer writes nothing", async () => {
  const rows: { label: string; code: string; retryable: boolean; handler: Handler }[] = [
    { label: "401", code: "auth", retryable: false, handler: () => ({ status: 401, body: {} }) },
    {
      label: "no workspace",
      code: "not_found",
      retryable: false,
      handler: route([]),
    },
    { label: "500", code: "io_error", retryable: true, handler: () => ({ status: 500, body: {} }) },
    {
      label: "bad user",
      code: "io_error",
      retryable: true,
      handler: () => ({ status: 200, body: { nope: true } }),
    },
  ];
  for (const row of rows) {
    const dir = tempDir();
    const { service } = makeService(dir, row.handler);
    await assert.rejects(
      () => service.saveToken(TOKEN),
      (error) =>
        error instanceof ClickupError &&
        error.code === row.code &&
        error.retryable === row.retryable,
      row.label,
    );
    assert.equal(existsSync(path.join(dir, "clickup.bin")), false, row.label);
    assert.equal(service.status().tokenSet, false, row.label);
  }
});

test("a 404 while saving the token does not mention a workspace", async () => {
  const { service } = makeService(tempDir(), () => ({ status: 404, body: {} }));
  await assert.rejects(
    () => service.saveToken(TOKEN),
    (error) =>
      error instanceof ClickupError && error.message === "ClickUp could not find that.",
  );
});

test("a Mac that cannot encrypt is told before any request is sent", async () => {
  const calls: Call[] = [];
  const locked = createClickupService({
    userDataDir: tempDir(),
    secrets: { ...box, isEncryptionAvailable: () => false },
    fetch: fakeFetch(route([WS_A]), calls),
    openExternal: async () => {},
  });
  await assert.rejects(
    () => locked.saveToken(TOKEN),
    (error) => error instanceof ClickupError && error.code === "io_error" && !error.retryable,
  );
  assert.equal(calls.length, 0);
});

test("the task request names the workspace, the user, and the page, and the token goes nowhere else", async () => {
  const { service, calls } = makeService(tempDir(), route([WS_A]));
  await service.saveToken(TOKEN);
  const first = await service.tasks({});
  assert.deepEqual(
    first.tasks.map((task) => task.id),
    ["86abc1", "86abc2", "86abc3"],
  );
  assert.equal(first.nextPage, "1");
  assert.equal(
    calls[2]?.url,
    `${API}/team/9001/task?assignees[]=42&include_closed=false&subtasks=true&order_by=updated&reverse=true&page=0`,
  );
  assert.equal(calls[2]?.headers.Authorization, TOKEN);
  const last = await service.tasks({ page: "1" });
  assert.equal(last.nextPage, undefined);
  assert.ok(calls[3]?.url.endsWith("&page=1"));
  for (const call of calls) assert.ok(call.url.startsWith("https://api.clickup.com/"), call.url);
  await assert.rejects(
    () => service.tasks({ page: "100" }),
    (error) => error instanceof ClickupError && error.code === "invalid_input",
  );
  await assert.rejects(
    () => service.tasks({ page: "x" }),
    (error) => error instanceof ClickupError && error.code === "invalid_input",
  );
});

test("tasks are not ready until a workspace is chosen", async () => {
  const { service } = makeService(tempDir(), route([WS_A, WS_B]));
  await assert.rejects(
    () => service.tasks({}),
    (error) => error instanceof ClickupError && error.code === "not_ready",
  );
  await service.saveToken(TOKEN);
  await assert.rejects(
    () => service.tasks({}),
    (error) => error instanceof ClickupError && error.code === "not_ready",
  );
});

test("a task failure reports the code and whether to retry, and keeps the token", async () => {
  const rows: {
    label: string;
    code: "auth" | "not_found" | "io_error";
    retryable: boolean;
    tasks: () => Promise<Response>;
  }[] = [
    { label: "401", code: "auth", retryable: false, tasks: async () => json(401, {}) },
    { label: "403", code: "auth", retryable: false, tasks: async () => json(403, {}) },
    { label: "404", code: "not_found", retryable: false, tasks: async () => json(404, {}) },
    { label: "429", code: "io_error", retryable: true, tasks: async () => json(429, {}) },
    { label: "500", code: "io_error", retryable: true, tasks: async () => json(500, {}) },
    { label: "503", code: "io_error", retryable: true, tasks: async () => json(503, {}) },
    { label: "unreadable page", code: "io_error", retryable: true, tasks: async () => json(200, { nope: true }) },
    { label: "not json", code: "io_error", retryable: true, tasks: async () => new Response("not-json", { status: 200 }) },
    { label: "network", code: "io_error", retryable: true, tasks: () => Promise.reject(new Error("offline")) },
  ];
  for (const row of rows) {
    const service = createClickupService({
      userDataDir: tempDir(),
      secrets: box,
      openExternal: async () => {},
      fetch: (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith("/user")) return json(200, USER_BODY);
        if (url.endsWith("/team")) return json(200, { teams: [WS_A] });
        return row.tasks();
      }) as typeof globalThis.fetch,
    });
    await service.saveToken(TOKEN);
    await assert.rejects(
      () => service.tasks({}),
      (error) =>
        error instanceof ClickupError &&
        error.code === row.code &&
        error.retryable === row.retryable,
      row.label,
    );
    assert.equal(service.status().tokenSet, true, row.label);
  }
});

test("open builds the link in main, refuses an odd id, and clear removes everything", async () => {
  const dir = tempDir();
  const { service, opened } = makeService(dir, route([WS_A]));
  await service.saveToken(TOKEN);
  await service.open("86abc1");
  assert.equal(opened.at(-1), "https://app.clickup.com/t/86abc1");
  await assert.rejects(
    () => service.open("86abc1/../x"),
    (error) => error instanceof ClickupError && error.code === "invalid_input",
  );
  const gone = service.clear();
  assert.deepEqual(gone, { tokenSet: false, userName: null, workspaces: [], workspaceId: null });
  assert.equal(readFileSync(path.join(dir, "clickup.bin")).toString().includes(TOKEN), false);
  await assert.rejects(
    () => service.tasks({}),
    (error) => error instanceof ClickupError && error.code === "not_ready",
  );
  await assert.rejects(
    () => service.open("86abc1"),
    (error) => error instanceof ClickupError && error.code === "not_ready",
  );
});

test("a bad clickup.bin reads as empty, and clear with no file writes none", () => {
  const empty = { tokenSet: false, userName: null, workspaces: [], workspaceId: null };
  const corruptDir = tempDir();
  writeFileSync(path.join(corruptDir, "clickup.bin"), "not a clickup file");
  assert.deepEqual(makeService(corruptDir, route([])).service.status(), empty);

  const strayDir = tempDir();
  writeFileSync(
    path.join(strayDir, "clickup.bin"),
    box.encryptString(
      JSON.stringify({
        token: TOKEN,
        userId: 42,
        userName: "Val",
        workspaces: [WS_A],
        workspaceId: "1234",
      }),
    ),
  );
  assert.deepEqual(makeService(strayDir, route([])).service.status(), empty);

  const missing = tempDir();
  assert.deepEqual(makeService(missing, route([])).service.clear(), empty);
  assert.equal(existsSync(path.join(missing, "clickup.bin")), false);
});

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

function app(patch: Partial<AppState> = {}): AppState {
  return {
    ...initialState,
    booted: true,
    settings,
    repos: [repo("api", true), repo("web", true)],
    view: { kind: "repo", repo: "api" },
    chats: { api: chat(), web: chat() },
    ...patch,
  };
}

function panes(state: AppState): [boolean, boolean, boolean, boolean] {
  return [state.jiraOpen, state.clickupOpen, state.githubPrsOpen, state.githubProjectsOpen];
}

test("opening and closing ClickUp leaves the chat, New chat, or Rules as it was", () => {
  const opened = reducer(app(), { type: "open-clickup" });
  assert.equal(opened.clickupOpen, true);
  assert.deepEqual(opened.view, { kind: "repo", repo: "api" });
  assert.equal(screenOf(opened), "clickup");
  assert.equal(screenOf(reducer(opened, { type: "close-clickup" })), "chat");
  const rules = app({ instructionsOpen: true });
  assert.equal(
    screenOf(reducer(reducer(rules, { type: "open-clickup" }), { type: "close-clickup" })),
    "instructions",
  );
  const home = app({ view: { kind: "home" } });
  assert.equal(
    screenOf(reducer(reducer(home, { type: "open-clickup" }), { type: "close-clickup" })),
    "home",
  );
  assert.equal(reducer(app(), { type: "close-clickup" }).clickupOpen, false);
});

test("the four panes are never open together", () => {
  const clickup = reducer(app(), { type: "open-clickup" });
  assert.deepEqual(panes(clickup), [false, true, false, false]);
  assert.deepEqual(panes(reducer(clickup, { type: "open-jira" })), [true, false, false, false]);
  assert.deepEqual(panes(reducer(clickup, { type: "open-github-prs" })), [false, false, true, false]);
  assert.deepEqual(panes(reducer(clickup, { type: "open-github-projects" })), [false, false, false, true]);
  const jira = reducer(app(), { type: "open-jira" });
  assert.deepEqual(panes(reducer(jira, { type: "open-clickup" })), [false, true, false, false]);
  const other = reducer(clickup, { type: "close-jira" });
  assert.equal(other.clickupOpen, true);
});

test("a left-menu agent, New chat, and Implement leave ClickUp", () => {
  const opened = reducer(app(), { type: "open-clickup" });
  assert.deepEqual(panes(reducer(opened, { type: "open-repo", repo: "web" })), [false, false, false, false]);
  assert.deepEqual(panes(reducer(opened, { type: "open-home" })), [false, false, false, false]);
  const implement = reducer(opened, { type: "implement-ticket", text: "implement ticket x @" });
  assert.deepEqual(panes(implement), [false, false, false, false]);
  assert.equal(screenOf(implement), "home");
});

test("Setup wins over the ClickUp pane, and closing Setup returns to it", () => {
  const opened = reducer(app(), { type: "open-clickup" });
  const editing = reducer(opened, { type: "edit-setup" });
  assert.equal(editing.clickupOpen, true);
  assert.equal(screenOf(editing), "setup");
  assert.equal(screenOf(reducer(editing, { type: "close-setup" })), "clickup");
});

test("while ClickUp is open no repo row is selected, and a reply under it is unseen until Back", () => {
  const quiet = app({
    repos: [repo("api", false), repo("web", true)],
    chats: { api: chat(), web: chat() },
  });
  const opened = reducer(quiet, { type: "open-clickup" });
  assert.deepEqual(
    sidebarRows(opened).map((row) => [row.name, row.active]),
    [
      ["api", false],
      ["web", false],
    ],
  );
  const streaming = reducer(
    app({ chats: { api: chat({ chatState: "streaming", activeRunId: "r1" }), web: chat() } }),
    { type: "open-clickup" },
  );
  const done = reducer(streaming, {
    type: "event",
    event: { type: "chat.done", repo: "api", runId: "r1", messageId: "m1", stopReason: "end" },
  });
  assert.equal(done.chats.api?.unseen, true);
  assert.equal(reducer(done, { type: "close-clickup" }).chats.api?.unseen, false);
});
