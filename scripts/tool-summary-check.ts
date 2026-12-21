// Checks the one-line tool summary, and that a question tool emits no tool event.
// No network and no Electron. emitMessage is called directly and does not start an agent.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/tool-summary-check.ts
import assert from "node:assert/strict";
import test from "node:test";
import { emitMessage } from "../src/main/chat/agent/cursor/cursor-stream.ts";
import type { AgentStreamEvent } from "../src/main/chat/agent/types.ts";
import {
  delegateLabel,
  proposalLabel,
  taskActivity,
  taskFields,
  toolDetail,
} from "../src/main/chat/agent/tool-summary.ts";
import { mergeSubagent } from "../src/shared/task.ts";

const cwd = "/w/repo";

test("a path inside the repo is shown relative to it", () => {
  assert.equal(toolDetail({ path: "/w/repo/src/a.ts" }, cwd), "src/a.ts");
  assert.equal(toolDetail({ path: "/w/repo" }, cwd), ".");
});

test("a path outside the repo stays absolute", () => {
  assert.equal(toolDetail({ path: "/etc/hosts" }, cwd), "/etc/hosts");
});

test("a shell command is one line", () => {
  assert.equal(toolDetail({ command: "npm run typecheck\n" }, cwd), "npm run typecheck");
  assert.equal(toolDetail({ command: "echo   a\n  b" }, cwd), "echo a b");
});

test("a search shows the pattern, not the folder", () => {
  assert.equal(toolDetail({ pattern: "foo", path: "/w/repo" }, cwd), "foo");
  assert.equal(toolDetail({ globPattern: "**/*.ts", targetDirectory: "/w/repo" }, cwd), "**/*.ts");
});

test("several paths show the first and a count", () => {
  assert.equal(toolDetail({ paths: ["/w/repo/a.ts", "/w/repo/b.ts", "/w/repo/c.ts"] }, cwd), "a.ts +2");
});

test("unknown arguments and a result-shaped object give an empty detail", () => {
  assert.equal(toolDetail({ status: "success", value: { linesAdded: 6 } }, cwd), "");
  assert.equal(toolDetail(undefined, cwd), "");
  assert.equal(toolDetail(null, cwd), "");
  assert.equal(toolDetail(42, cwd), "");
});

function eventsFor(name: string, args: unknown): AgentStreamEvent[] {
  const events: AgentStreamEvent[] = [];
  emitMessage(
    { type: "tool_call", agent_id: "agent", run_id: "run", call_id: "call", name, status: "running", args },
    "",
    cwd,
    (_next, event) => {
      if (event) events.push(event);
    },
  );
  return events;
}

test("a question tool emits no tool event", () => {
  assert.deepEqual(eventsFor("ask_user_question", {}), []);
  assert.deepEqual(eventsFor("read", { toolName: "ask_user_question" }), []);
});

test("a wrapped read or edit call shows the file path", () => {
  assert.equal(toolDetail({ args: { path: "/w/repo/src/a.ts" } }, cwd, "read"), "src/a.ts");
  assert.equal(toolDetail({ type: "edit", args: { path: "/w/repo/src/Chat.tsx" } }, cwd, "edit"), "src/Chat.tsx");
  assert.equal(toolDetail({ fileName: "notes.md" }, cwd, "read"), "notes.md");
});

test("an mcp call shows the server and the tool", () => {
  assert.equal(
    toolDetail({ providerIdentifier: "github", toolName: "list_issues", args: { query: "bug" } }, cwd, "mcp"),
    "github list_issues",
  );
  assert.equal(toolDetail({ serverIdentifier: "user-Figma", toolName: "get_screenshot" }, cwd, "mcp"), "user-Figma get_screenshot");
  assert.equal(toolDetail({ toolName: "search" }, cwd, "mcp"), "search");
  assert.equal(toolDetail({ name: "linear", toolName: "list_issues" }, cwd, "mcp"), "linear list_issues");
});

test("a task call keeps the description and the model, not the prompt", () => {
  const events = eventsFor("task", {
    description: "Implement Jira steps 1-2",
    prompt: "do the work",
    model: "grok-4.7",
  });
  assert.equal(events.length, 1);
  const event = events[0];
  assert.equal(event?.type, "tool");
  if (event?.type !== "tool") return;
  assert.equal(event.summary, "Implement Jira steps 1-2");
  assert.deepEqual(event.subagent, { description: "Implement Jira steps 1-2", model: "grok-4.7" });
  assert.equal(JSON.stringify(event).includes("do the work"), false);
});

test("a nested tool update becomes the activity line, and thinking does not replace it", () => {
  const read = taskActivity(
    { type: "tool-call-delta", callId: "call", taskUpdate: { type: "tool-call-started", toolCall: { type: "read", args: { path: "/w/repo/docs/plan.md" } } } },
    cwd,
  );
  assert.deepEqual(read, { callId: "call", line: "Read docs/plan.md", replace: true });
  const thinking = taskActivity({ type: "tool-call-delta", callId: "call", taskUpdate: { type: "thinking-delta" } }, cwd);
  assert.deepEqual(thinking, { callId: "call", line: "Thinking", replace: false });
  assert.equal(taskActivity({ type: "text-delta", callId: "call" }, cwd), null);
  assert.deepEqual(taskFields({ description: "Implement Jira steps 1-2", prompt: "secret" }), {
    description: "Implement Jira steps 1-2",
  });
});

test("a later activity keeps the description already on the card", () => {
  assert.deepEqual(mergeSubagent({ description: "Implement Jira steps 1-2", model: "grok" }, { activity: "Read docs/plan.md" }), {
    description: "Implement Jira steps 1-2",
    model: "grok",
    activity: "Read docs/plan.md",
  });
});

test("a long command is cut at 160 characters", () => {
  const detail = toolDetail({ command: "x".repeat(500) }, cwd);
  assert.equal(detail.length, 160);
  assert.equal(detail.endsWith("…"), true);
});

test("a propose_instruction call shows as one draft line, not as arguments", () => {
  assert.equal(proposalLabel("propose_instruction", { kind: "rule", name: "small-components", body: "x".repeat(500) }), "Draft rule: small-components");
});

test("delegate tools show their arguments, not the prompt", () => {
  assert.equal(
    delegateLabel("run_group", {
      repos: ["api", "web"],
      branch: "feature/login",
      prompt: "secret task",
    }),
    "api + web · feature/login",
  );
  assert.equal(
    delegateLabel("remove_group", { group: "wt_1a2b3c4d" }),
    "wt_1a2b3c4d",
  );
  assert.equal(delegateLabel("clear_repo_chat", { repo: "api" }), "api");
  assert.equal(
    delegateLabel("run_repo", { repo: "api", prompt: "secret" }),
    "api",
  );
  assert.equal(delegateLabel("run_group", { repos: ["api", "web"], prompt: "secret" }), "api + web · current checkouts");
  assert.equal(delegateLabel("run_repo", { repo: "api", branch: "feature/x", prompt: "secret" }), "api · feature/x");
  assert.equal(delegateLabel("remove_worktree", { worktree: "wt_1a2b3c4d" }), "wt_1a2b3c4d");
  assert.equal(
    delegateLabel("mcp", {
      toolName: "run_group",
      args: { repos: ["api", "web"], branch: "feature/x", prompt: "no" },
    }),
    "api + web · feature/x",
  );
  assert.equal(delegateLabel("read", { path: "/w/repo/a.ts" }), null);
  const events = eventsFor("run_group", {
    repos: ["api", "web"],
    branch: "feature/login",
    prompt: "secret task",
  });
  assert.equal(events[0]?.type, "tool");
  if (events[0]?.type !== "tool") return;
  assert.equal(events[0].summary, "api + web · feature/login");
  assert.equal(JSON.stringify(events[0]).includes("secret task"), false);
});
