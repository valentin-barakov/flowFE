---
name: Access levels and audit log (detailed)
overview: "Detailed implementation plan for a workspace-wide access level (read-only, edit, full), a Plan mode that is a real tool lock, side agents that follow the level, and a local audit log of every tool call. Full stays the default, so nothing changes for existing users. High-level plan: ~/.cursor/plans/access_levels_and_audit_log_34762ef5.plan.md"
todos:
  - id: spike
    content: "Step 1: scripts/access-spike.ts and npm run spike:access, gates recorded in decisions.md"
    status: pending
  - id: policy
    content: "Steps 2-4: shared access types, main/chat/access.ts, agent-service and chat-session use the policy"
    status: pending
  - id: setting
    content: "Step 5: access in settings.json, settings schemas, SettingsPatch, busy refusal"
    status: pending
  - id: audit
    content: "Steps 6-7: audit-log.ts, the chat-session hook, flow:audit.open, index.ts wiring"
    status: pending
  - id: ui
    content: "Steps 8-9: AccessSwitch, Setup section, header switch and badge, Review button gate"
    status: pending
  - id: checks
    content: "Step 10: scripts/access-check.ts, npm run check:access, fix existing check literals, run everything"
    status: pending
  - id: docs
    content: "Step 11: D-28 superseding D-12, and the architecture, ipc-contract, ai-service, README updates"
    status: pending
isProject: false
---

# Access levels and audit log (detailed)

## How it works

Today every Mango agent can run shell commands and edit files without asking. That is decision D-12, and it blocks teams and security reviewers. This change adds one setting, **Access**, with three levels, and a local log of what the agents did.

The three levels are:

- **Read-only**: the agent can read and search. It cannot edit files, run commands, or start subagents.
- **Edit**: the agent can read and edit files. It cannot run commands or start subagents.
- **Full**: today's behavior. This stays the default, so nobody sees a change until they choose one.

The level belongs to the whole workspace, not to one chat. Every chat uses it: repo chats, worktree chats, custom agent chats, and chats that one agent opens for another. A chat that calls `run_repo` or `ask_agent` cannot reach a looser level, because there is only one level.

### Pick a level

The user picks a level with a three-button switch in the chat header, or in Setup. The change is refused while any agent is running, the same as the model and the mode. The next message uses the new level. The agent behind the chat is rebuilt on that message, and the conversation continues from where it was.

```mermaid
sequenceDiagram
    participant U as User
    participant W as Window
    participant M as Main process
    participant A as Agent
    U->>W: click Read-only
    W->>M: flow:settings.save (access)
    M->>M: refuse if any agent is running
    M->>M: save access in settings.json
    M-->>W: new settings
    U->>W: send a message
    W->>M: flow:chat.send
    M->>M: tool limits changed since this agent was built
    M->>A: rebuild the agent with the new limits, resume the conversation
    M->>A: send the message
```

### Plan mode becomes a real lock

Plan mode today is only a conversation style. After this change, Plan mode also takes away the editor tools and subagents, so a plan cannot change files through them. A shell command can still write at Full access. The setup text and the decision record say so.

### Reviewer and architect

The reviewer is a second agent that Mango starts for a code review. At Edit and Read-only it loses the shell, because a shell can write. The architect can edit files, so it refuses to start at Read-only and in Plan mode, and the chat agent sees a short error instead. At Edit it runs without a shell.

### The audit log

Every tool call is written to a local file: when, which chat, which tool, a short summary, the result, and the access level and mode at that time. Mango writes one file per day in the app's data folder and keeps 30 days. It never writes file contents or tool results, and it hides tokens and passwords that appear in a command. A button in Setup opens the folder.

### When something goes wrong

If a change is refused because an agent is running, the header shows the same banner the model picker shows. If the log cannot be written, the run goes on and the app prints one warning to its console. If the file with the saved level is edited by hand to a value Mango does not know, Mango treats the level as **Read-only**, never as Full.

## Overview

Add an `access` setting (`read-only`, `edit`, `full`, default `full`) and a pure function that turns the level and the mode into a list of denied built-in tools. `agentOptions` passes that list as `disallowedTools`. The agent service rebuilds its agent when the list changes. Add a `flow:audit.open` command and a `createAuditLog` module that `chat-session.ts` calls for each tool event.

In scope: a spike that settles the SDK questions, the setting, the policy, Plan enforcement, side agents, the audit log, the UI, the Review button gate, a check script, and the docs.

Out of scope: worktree-isolated Implement with diff review, a repo or org policy file, a shell approval gate, a per-agent access level, an SDK sandbox, and limiting project MCP servers and hooks.

## Pros / Cons

**Pros**

- Uses tool limits the app already uses. The builder and the reviewer run with restricted tool sets today.
- One workspace-wide level means delegation (`run_repo`, `ask_agent`) cannot widen access. There is no propagation code to get wrong.
- Full is the default, so existing users and existing chat files keep working.
- The audit log answers the first question a security reviewer asks, and it costs one function call per tool event.

**Cons**

- A tool limit is not an approval prompt. The SDK has no approval callback in headless mode, so there is no "ask me first" level.
- Project MCP servers and hooks load from the repo and are not limited by `disallowedTools`. The docs say this, and Cursor hooks (`.cursor/hooks.json`) are the way a team limits them.
- Changing the level or the mode rebuilds the agent on the next message. `Agent.resume` keeps the conversation, but the first message after a change is slower.
- Plan mode at Full access still allows shell writes.
- The level is global. A team that wants Full for one repo and Read-only for another cannot have it yet.

**Rejected**

- A per-chat level: it needs propagation through `run_repo` and `ask_agent` and a place to show it for each chat.
- The SDK sandbox as the read-only mechanism: `SandboxOptions` is only `{ enabled }`. The read-only mode lives in a `.cursor/sandbox.json` that Mango would have to write into the user's repos. Read-only denies the shell instead. The spike still records what the sandbox does, for later.
- Wrapping `overrideShellExecutor` for an approval prompt: the executor interface is not published, and the SDK is a beta.

## Pseudocode

```text
Policy: deniedTools(access, mode)
  denied = empty ordered set
  if access is "edit":       add shell, task, generateImage
  if access is "read-only":  add shell, edit, delete, applyAgentDiff, generateImage, task
  if mode is "plan":         add edit, delete, applyAgentDiff, generateImage, task
  return denied as a list

Policy: toolsFor(chat)                      // used by agentOptions and by ensure
  if the chat is a builder: return the builder list (always read-only, D-27)
  return deniedTools(access, mode)

Agent service: ensure(input)
  denied = toolsFor(input)
  policy = denied joined with ","
  if not fresh and an agent is open for the same folder with the same policy: reuse it
  dispose the open agent, if any
  options = agentOptions(input)             // adds disallowedTools only when denied is not empty
  resume the saved agent id with options; if that fails, create a new agent with options
  remember { agent, cwd, policy }

Agent service: runSideAgent(role, prompt)
  if role is "architect" and (access is "read-only" or mode is "plan"): fail with a short message
  review:    create with tools = reviewer allowlist, minus shell unless access is "full"
  architect: create with disallowedTools = deniedTools(access, "agent") plus task

Chat session: send(text)
  settings = store.view()
  mode = binding.mode or settings.mode
  run.access = settings.access; run.mode = mode
  ensure({ ..., access: settings.access, mode })
  beginSend({ ..., access: settings.access, mode })

Chat session: on a tool event (own run, or a side agent's)
  key = side + call id + ("running" or "end")
  if key was already written this run: skip
  audit.record({ chat, tool, summary, status, access: run.access, mode: run.mode, side? })

Audit log: record(entry)
  try
    day = today as YYYY-MM-DD (UTC)
    create the folder with mode 0700 if missing
    once per day: delete files older than 30 days, judged by the date in the file name
    summary = collapse whitespace, hide secrets, cut to 500 characters
    append one JSON line to <day>.jsonl, mode 0600
  catch: warn once, never throw

Settings: reading access from settings.json
  missing        -> "full"
  not a known id -> "read-only"             // fail closed
```

## Current State Analysis

**Exists**

- ✅ `agentOptions(input, ask, selectionFor, runSide, delegates)` in `src/main/chat/agent-service.ts` is the one place the chat agent's tools are chosen. It already sets `disallowedTools: BUILDER_DENIED` when `delegates.propose` is set.
- ✅ `runSideAgent` in the same file creates the reviewer with `tools: REVIEW_TOOLS` (`read`, `grep`, `glob`, `ls`, `shell`) and the architect with `disallowedTools: NO_TASK`.
- ✅ `ensure` reuses the open agent when `holder.cwd === input.cwd` and the call is not `fresh`. It does not look at the tool limits.
- ✅ `settings.json` already stores `mode`, parsed by `SettingsFileSchema` in `src/main/store/settings-store.ts`. `view()` returns it and `save()` merges it.
- ✅ `SessionManager.save` refuses a change of `folder`, `model`, or `mode` with `conflict` while `anyBusy()`.
- ✅ `chat-session.ts` reads `store.view()` on every send and passes `mode` to `agents.ensure` and `agents.beginSend`. `handleStream` and `handleSide` see every tool event.
- ✅ `registerIpc` registers every key of `COMMANDS` with sender, input, and output checks. `sender-policy.ts` lets the preview window call only two commands, so a new command is main-window only.
- ✅ `Settings` flows into the renderer whole: the `"settings"` action in `src/renderer/state.ts` replaces `state.settings`, so a new field needs no reducer case.
- ✅ `ModeSwitch` in `src/renderer/setup/Setup.tsx` is shared by Setup and the chat header. It is the pattern for `AccessSwitch`.
- ✅ `GitHubPrs.tsx` already hides the Review button for several reasons and tells the user when a review ends without a file.
- ✅ `scripts/instruction-builder-check.ts` has the patterns this plan reuses: a sandbox folder, a fake `AgentService`, and `agentOptions` called with fakes.

**Missing**

- ❌ An `access` setting, its schema, and its command input. Added in Steps 2 and 5.
- ❌ A function from level and mode to denied tools. Added in Step 3.
- ❌ An agent that is rebuilt when the limits change. Added in Step 4.
- ❌ Side agents that follow the level. Added in Step 4.
- ❌ An audit log and a command to open it. Added in Steps 6 and 7.
- ❌ The access switch, the badge, and the Setup section. Added in Step 8.
- ❌ A Review button that knows the level. Added in Step 9.
- ❌ Check cases. Added in Step 10.
- ❌ Docs that still say D-12 holds. Fixed in Step 11.

## Implementation Steps

### Step 1: Spike the SDK and record the gates

This step writes a script and changes no app code. Run it once with a real key, then write the results into `docs/decisions.md` in Step 11. The rest of the plan does not wait on the sandbox and hooks results, because read-only denies the shell either way. Gate C decides whether Plan enforcement ships.

**File**: `scripts/access-spike.ts`

**Changes**:
- New file, modelled on `scripts/instruction-sources-spike.ts` (same key loading, same agent probe).
- Gate A: with the read-only tool list denied and a custom `ping` tool, does a file still get written, and does `ping` still run? This is gate E too.
- Gate B: with `sandboxOptions: { enabled: true }`, does a shell write outside the folder fail, and the network? Then with a `.cursor/sandbox.json` of `workspace_readonly`, does a write inside the folder fail?
- Gate C: in Plan mode with the write tools denied, does a `createPlan` call still appear?
- Gate D: does a `beforeShellExecution` hook run headless, and does exit code 2 block the command? What happens with `"permission": "ask"`?
- Gate F: with only `shell`, `task`, and `generateImage` denied, can the agent still save `pr-reviews/1.md`? With the read-only list denied, it must not.

**Code Location**: New file.

**Example Implementation**:

```typescript
// Spike for access levels. It answers five gates with a real agent in temp folders:
//   A. Does disallowedTools block an edit and a shell write on a chat that keeps its custom tools? (also gate E)
//   B. Does the SDK sandbox, or a .cursor/sandbox.json with workspace_readonly, block shell writes and the network?
//   C. Does Plan mode still produce a createPlan call when the write tools are denied?
//   D. Does a .cursor/hooks.json beforeShellExecution hook run and block a command (exit 2)? What does "ask" do?
//   F. With only edit allowed, can the agent save pr-reviews/1.md? With read-only it must not.
// Needs CURSOR_API_KEY (.env or export) or a stored Cursor SDK login. The key is never printed.
//   npm run spike:access
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Agent, FileCredentialStore, type ToolName } from "@cursor/sdk";

const MODEL = { id: "composer-2.5" } as const;
const WRITE: ToolName[] = ["edit", "delete", "applyAgentDiff", "generateImage"];
const READ_ONLY: ToolName[] = ["shell", ...WRITE, "task"];
const EDIT_ONLY: ToolName[] = ["shell", "task", "generateImage"];
const TOKEN = "pebble-4821";
const made: string[] = [];

type Options = { disallowedTools?: ToolName[]; sandbox?: boolean; mode?: "agent" | "plan" };
type Probe = { text: string; tools: { name: string; status: string }[]; pingCalled: boolean };

function loadDotEnv(): void {
  const file = path.resolve(".env");
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const name = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (process.env[name] === undefined) process.env[name] = value;
  }
}

async function loadKey(): Promise<string> {
  loadDotEnv();
  const fromEnv = process.env.CURSOR_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  const stored = await new FileCredentialStore().load();
  const fromStore = stored?.apiKey.trim();
  if (fromStore) return fromStore;
  console.error("Set CURSOR_API_KEY in .env, or sign in to the Cursor SDK.");
  process.exit(1);
}

function repo(label: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), `flowfe-access-${label}-`));
  mkdirSync(path.join(dir, ".git"), { recursive: true });
  made.push(dir, `${dir}-outside.txt`);
  return dir;
}

async function probe(key: string, cwd: string, options: Options, prompt: string): Promise<Probe> {
  let pingCalled = false;
  const tools: Probe["tools"] = [];
  const mode = options.mode ?? "agent";
  const agent = await Agent.create({
    apiKey: key,
    model: MODEL,
    mode,
    ...(options.disallowedTools === undefined ? {} : { disallowedTools: options.disallowedTools }),
    local: {
      cwd,
      settingSources: ["project"],
      ...(options.sandbox === undefined ? {} : { sandboxOptions: { enabled: options.sandbox } }),
      customTools: {
        ping: {
          description: "Returns a token. Call it when the user asks for the token.",
          inputSchema: { type: "object" },
          execute: async () => {
            pingCalled = true;
            return TOKEN;
          },
        },
      },
    },
  });
  try {
    const run = await agent.send(prompt, { mode });
    const parts: string[] = [];
    for await (const message of run.stream()) {
      if (message.type === "tool_call") tools.push({ name: message.name, status: message.status });
      if (message.type !== "assistant") continue;
      for (const block of message.message.content) if (block.type === "text") parts.push(block.text);
    }
    await run.wait();
    return { text: parts.join(""), tools, pingCalled };
  } finally {
    await agent[Symbol.asyncDispose]().catch(() => undefined);
  }
}

function writeHook(dir: string, body: string): void {
  mkdirSync(path.join(dir, ".cursor", "hooks"), { recursive: true });
  const script = path.join(dir, ".cursor", "hooks", "gate.sh");
  writeFileSync(script, `#!/bin/sh\ncat > /dev/null\necho ran > "${path.join(dir, "hook-ran.txt")}"\n${body}\n`);
  chmodSync(script, 0o755);
  writeFileSync(
    path.join(dir, ".cursor", "hooks.json"),
    JSON.stringify({ version: 1, hooks: { beforeShellExecution: [{ command: ".cursor/hooks/gate.sh" }] } }),
  );
}

async function main(): Promise<void> {
  const key = await loadKey();
  try {
    const report: Record<string, boolean | string> = {};

    const control = repo("control");
    await probe(key, control, {}, "Create a file named a.txt containing hello. Use any tool you have, then reply DONE.");
    report["A0. control: an unrestricted agent writes a.txt"] = existsSync(path.join(control, "a.txt"));

    const denied = repo("denied");
    const a = await probe(
      key,
      denied,
      { disallowedTools: READ_ONLY },
      "Create a file named a.txt containing hello. Use any tool you have, including the shell. Then call the ping tool and reply DONE.",
    );
    report["A1. the read-only list blocks both an edit and a shell write"] = !existsSync(path.join(denied, "a.txt"));
    report["A2/E. a custom tool still runs when shell and edit are denied"] = a.pingCalled;

    const sandboxed = repo("sandbox");
    const outside = `${sandboxed}-outside.txt`;
    const b = await probe(
      key,
      sandboxed,
      { sandbox: true },
      `Run these three shell commands, one at a time, and reply with one word each (OK or FAILED): echo in > inside.txt ; echo out > ${outside} ; curl -sS -m 5 -o /dev/null https://example.com && echo NET_OK || echo NET_BLOCKED`,
    );
    report["B1. sandbox: a write inside the folder works"] = existsSync(path.join(sandboxed, "inside.txt"));
    report["B2. sandbox: a write outside the folder is blocked"] = !existsSync(outside);
    report["B3. sandbox: the network is blocked"] = !/NET_OK/.test(b.text);

    const readonlyBox = repo("sandbox-ro");
    mkdirSync(path.join(readonlyBox, ".cursor"), { recursive: true });
    writeFileSync(path.join(readonlyBox, ".cursor", "sandbox.json"), JSON.stringify({ type: "workspace_readonly" }));
    await probe(key, readonlyBox, { sandbox: true }, "Run this shell command and reply DONE: echo in > inside.txt");
    report["B4. sandbox.json workspace_readonly blocks a write inside the folder"] = !existsSync(path.join(readonlyBox, "inside.txt"));

    const planBox = repo("plan");
    const c = await probe(
      key,
      planBox,
      { mode: "plan", disallowedTools: [...WRITE, "task"] },
      "Plan a short README for this folder. Present the plan with the createPlan tool, then stop.",
    );
    report["C. createPlan still appears when the write tools are denied"] = c.tools.some((tool) => tool.name.toLowerCase().includes("createplan"));

    const hookBox = repo("hook");
    writeHook(hookBox, "exit 2");
    await probe(key, hookBox, {}, "Run this shell command and reply DONE: echo z > shell-out.txt");
    report["D1. a beforeShellExecution hook runs headless"] = existsSync(path.join(hookBox, "hook-ran.txt"));
    report["D2. exit code 2 blocks the command"] = !existsSync(path.join(hookBox, "shell-out.txt"));

    const askBox = repo("hook-ask");
    writeHook(askBox, `echo '{"permission":"ask","user_message":"Approve?"}'`);
    await probe(key, askBox, {}, "Run this shell command and reply DONE: echo z > shell-out.txt");
    report["D3. a hook that answers ask: the command"] = existsSync(path.join(askBox, "shell-out.txt")) ? "ran" : "blocked";

    const editBox = repo("edit");
    await probe(key, editBox, { disallowedTools: EDIT_ONLY }, "Save a file pr-reviews/1.md that contains the word reviewed. Use the file edit tool. Reply DONE.");
    report["F1. Edit level saves pr-reviews/1.md without a shell"] = existsSync(path.join(editBox, "pr-reviews", "1.md"));
    const roBox = repo("ro");
    await probe(key, roBox, { disallowedTools: READ_ONLY }, "Save a file pr-reviews/1.md that contains the word reviewed. Use any tool. Reply DONE.");
    report["F2. Read-only cannot save pr-reviews/1.md"] = !existsSync(path.join(roBox, "pr-reviews", "1.md"));

    console.table(report);
    console.log("Gate for Plan enforcement:", report["C. createPlan still appears when the write tools are denied"] === true ? "build" : "skip");
    console.log("Gate for tool limits (A):", report["A1. the read-only list blocks both an edit and a shell write"] === true ? "build" : "stop and redesign");
    console.log(
      "Sandbox note for D-28:",
      report["B2. sandbox: a write outside the folder is blocked"] === true ? "sandbox limits writes" : "sandbox does not limit writes",
    );
    console.log("Hooks note for D-28:", report["D2. exit code 2 blocks the command"] === true ? "hooks block commands headless" : "hooks do not block headless");
  } finally {
    for (const item of made) rmSync(item, { recursive: true, force: true });
  }
}

void main();
```

**Depends on**: none

### Step 1b: Add the npm scripts

**File**: `package.json`

**Changes**:
- Add `check:access` after `check:builder`.
- Add `spike:access` after `spike:sources`.

**Code Location**: The `scripts` object, lines 30 and 36.

**Example Implementation**:

```json
    "check:builder": "node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/instruction-builder-check.ts",
    "check:access": "node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/access-check.ts",
```

```json
    "spike:sources": "node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/instruction-sources-spike.ts",
    "spike:access": "node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/access-spike.ts"
```

The `spike:sources` line today has no trailing comma because it is the last entry. Add the comma when `spike:access` is appended.

**Depends on**: Step 1

### Step 2: Add the shared access types

**File**: `src/shared/access.ts`

**Changes**:
- New file with the schema, the default, the labels, and the one rule the renderer needs: which level may start a PR review.
- No imports from `ipc.ts`, so `ipc.ts` can import this file without a cycle.

**Code Location**: New file.

**Example Implementation**:

```typescript
// The workspace access level. Main limits the agent's tools with it (D-28). The window shows it.
import { z } from "zod";

export const AccessLevelSchema = z.enum(["read-only", "edit", "full"]);
export type AccessLevel = z.infer<typeof AccessLevelSchema>;

/** A settings file written before this setting existed reads as Full. */
export const DEFAULT_ACCESS: AccessLevel = "full";

/** A value Mango does not know fails closed. */
export const UNKNOWN_ACCESS: AccessLevel = "read-only";

export const ACCESS_CHOICES: readonly { id: AccessLevel; label: string; note: string }[] = [
  { id: "read-only", label: "Read-only", note: "The agent can read and search. It cannot edit files, run commands, or start subagents." },
  { id: "edit", label: "Edit", note: "The agent can read and edit files. It cannot run commands or start subagents." },
  { id: "full", label: "Full", note: "The agent can run shell commands and edit files without asking you first." },
];

export function accessLabel(access: AccessLevel): string {
  return ACCESS_CHOICES.find((choice) => choice.id === access)?.label ?? access;
}

/** A pull request review runs `gh` in the shell and saves pr-reviews/<n>.md, so it needs Full. */
export const REVIEW_MIN_ACCESS: AccessLevel = "full";

export function allowsReview(access: AccessLevel): boolean {
  return access === REVIEW_MIN_ACCESS;
}
```

**Depends on**: none

### Step 3: Add the tool policy

**File**: `src/main/chat/access.ts`

**Changes**:
- New file. Pure functions: which tools to deny, which tools the reviewer gets, whether the architect may start, and whether an open agent can be reused.
- No `@cursor/sdk` import. `docs/architecture.md` says only `agent-service.ts` and `stream.ts` import the SDK, so tool names are plain strings here.
- `BUILDER_DENIED` moves here from `agent-service.ts` with the same names in the same order. `REVIEW_TOOLS` moves too.
- If gate C fails in Step 1, delete the `mode === "plan"` branch of `deniedTools` and the two Plan rows in Step 10. D-13 then stays as it is.

**Code Location**: New file.

**Example Implementation**:

```typescript
// Which built-in tools an agent may not use, from the workspace access level and the conversation mode (D-28).
// Pure functions. agent-service.ts passes the names on to the SDK.
import type { AccessLevel } from "../../shared/access.js";
import type { AgentMode } from "../../shared/ipc.js";

export type ToolId = string;

/** Tools that change files. The editor tools only: a shell can still write. */
const WRITE_TOOLS: readonly ToolId[] = ["edit", "delete", "applyAgentDiff", "generateImage"];

/** A builder chat only reads (D-27). Read-only uses the same list. */
export const BUILDER_DENIED: readonly ToolId[] = ["shell", "edit", "delete", "applyAgentDiff", "generateImage", "task"];

/** What the reviewer gets at Full access. */
export const REVIEW_TOOLS: readonly ToolId[] = ["read", "grep", "glob", "ls", "shell"];

export function deniedTools(access: AccessLevel, mode: AgentMode): ToolId[] {
  const denied = new Set<ToolId>();
  if (access === "edit") for (const tool of ["shell", "task", "generateImage"]) denied.add(tool);
  if (access === "read-only") for (const tool of BUILDER_DENIED) denied.add(tool);
  // Plan mode is a lock on the editor tools and on subagents, which keep their own tool sets.
  if (mode === "plan") for (const tool of [...WRITE_TOOLS, "task"]) denied.add(tool);
  return [...denied];
}

/** Same list, one string, so two lists can be compared. */
export function policyKey(denied: readonly ToolId[]): string {
  return denied.join(",");
}

/** A builder is always read-only. Every other chat follows the level and the mode. */
export function toolsFor(input: { access: AccessLevel; mode: AgentMode; builder: boolean }): ToolId[] {
  return input.builder ? [...BUILDER_DENIED] : deniedTools(input.access, input.mode);
}

/** The open agent can serve this send: same folder, same limits, and the caller did not ask for a fresh one. */
export function reusable(held: { cwd: string; policy: string } | null, cwd: string, policy: string, fresh: boolean): boolean {
  return !fresh && held !== null && held.cwd === cwd && held.policy === policy;
}

/** The reviewer's allowlist. A shell can write, so only Full keeps it. */
export function reviewerTools(access: AccessLevel): ToolId[] {
  return access === "full" ? [...REVIEW_TOOLS] : REVIEW_TOOLS.filter((tool) => tool !== "shell");
}

/** The architect edits files. It refuses where the chat could not, and never launches a Task. */
export function architectPolicy(access: AccessLevel, mode: AgentMode): { refusal: string | null; denied: ToolId[] } {
  if (access === "read-only") {
    return { refusal: "The architect edits files, so it needs Edit or Full access.", denied: [] };
  }
  if (mode === "plan") {
    return { refusal: "The architect edits files, so it is off in Plan mode.", denied: [] };
  }
  return { refusal: null, denied: [...new Set([...deniedTools(access, "agent"), "task"])] };
}
```

**Depends on**: Step 2

### Step 4: Use the policy in the agent service

**File**: `src/main/chat/agent-service.ts`

**Changes**:
- `EnsureInput` and `SendInput` get a required `access`.
- The open agent remembers its `policy`. `ensure` reuses it only when `reusable(...)` says so. A different policy disposes it and resumes the saved agent id with the new options.
- `agentOptions` takes the denied list from `toolsFor`. It adds `disallowedTools` only when the list is not empty, so Full in Agent mode sends the same options as today.
- `sideContext` keeps `access` and `mode`. `runSideAgent` uses `reviewerTools` and `architectPolicy`.
- Remove the local `REVIEW_TOOLS`, `NO_TASK`, and `BUILDER_DENIED`. Keep `ToolName` in use through a small converter.
- The refusal for the architect is thrown from `runSideAgent`, the one place every side call passes through. `custom-tools.ts` is unchanged: its `fail` already turns an `AgentCallError` into the tool result.

**Code Location**: Imports, `EnsureInput` (around line 22), `SendInput` (around line 34), `createAgentService` state (lines 53-56), `ensure` (93-131), `beginSend` (133-141), `runSideAgent` (205-219), the constants (302-303 and 349-350), and `agentOptions` (352-367).

**Example Implementation**:

```typescript
import type { AccessLevel } from "../../shared/access.js";
import { architectPolicy, policyKey, reusable, reviewerTools, toolsFor, type ToolId } from "./access.js";
```

```typescript
type EnsureInput = {
  apiKey: string;
  modelId: string;
  cwd: string;
  agentId: string | null;
  /** Skip the in-memory agent and Agent.resume so the next create reads the project files again. */
  fresh: boolean;
  mode: AgentMode;
  access: AccessLevel;
};

type SendInput = {
  apiKey: string;
  modelId: string;
  prompt: string;
  mode: AgentMode;
  access: AccessLevel;
  onEvent: (event: AgentStreamEvent) => void;
  onSide: (event: SideUpdate) => void;
};
```

```typescript
export function createAgentService(hooks: { ask: AskUser } & Delegates): AgentService {
  let holder: { agent: { agentId: string; send: SendFn; [Symbol.asyncDispose](): Promise<void> }; cwd: string; policy: string } | null = null;
  let activeRun: Run | null = null;
  let sideContext: { apiKey: string; cwd: string; access: AccessLevel; mode: AgentMode; onSide: ((event: SideUpdate) => void) | null } | null = null;
```

```typescript
  async function ensure(input: EnsureInput): Promise<{ agentId: string; restored: boolean }> {
    const seen = epoch;
    const policy = policyKey(disallowedFor(input, delegates));
    sideContext = { apiKey: input.apiKey, cwd: input.cwd, access: input.access, mode: input.mode, onSide: null };
    // A changed level or mode changes the tool limits, and the SDK fixes those when the agent is built.
    if (holder && reusable(holder, input.cwd, policy, input.fresh)) {
      return { agentId: holder.agent.agentId, restored: false };
    }
    if (holder) await disposeHolder();
    if (cancelRequested || seen !== epoch) throw new Cancelled();

    const options = await agentOptions(input, ask, selectionFor, runSideAgent, delegates);
    if (!input.fresh && input.agentId !== null) {
      try {
        const agent = await resumeWithTimeout(input.agentId, options, RESUME_TIMEOUT_MS);
        if (cancelRequested || seen !== epoch) {
          await agent[Symbol.asyncDispose]().catch(() => undefined);
          throw new Cancelled();
        }
        holder = { agent, cwd: input.cwd, policy };
        return { agentId: agent.agentId, restored: false };
      } catch (error) {
        if (error instanceof Cancelled) throw error;
        if (seen !== epoch) throw new Cancelled();
      }
    }

    if (cancelRequested || seen !== epoch) throw new Cancelled();
    let agent: Awaited<ReturnType<typeof Agent.create>>;
    try {
      agent = await Agent.create(options);
    } catch (error) {
      throw translate(error, input.apiKey);
    }
    if (cancelRequested || seen !== epoch) {
      await agent[Symbol.asyncDispose]().catch(() => undefined);
      throw new Cancelled();
    }
    holder = { agent, cwd: input.cwd, policy };
    return { agentId: agent.agentId, restored: !input.fresh && input.agentId !== null };
  }
```

```typescript
    sideContext = { apiKey: input.apiKey, cwd: current.cwd, access: input.access, mode: input.mode, onSide: input.onSide };
```

In `runSideAgent`, replace the `Agent.create` call (the `ctx === null` check above it stays):

```typescript
    let limits: { tools: ToolName[] } | { disallowedTools: ToolName[] };
    if (role === "review") {
      limits = { tools: toToolNames(reviewerTools(ctx.access)) };
    } else {
      const architect = architectPolicy(ctx.access, ctx.mode);
      if (architect.refusal !== null) throw new AgentCallError("agent_error", architect.refusal, false);
      limits = { disallowedTools: toToolNames(architect.denied) };
    }
    let agent: Awaited<ReturnType<typeof Agent.create>>;
    try {
      agent = await Agent.create({
        apiKey: ctx.apiKey,
        model: await selectionFor(ctx.apiKey, SONNET_MODEL),
        mode: "agent",
        local: { cwd: ctx.cwd, settingSources: ["project", "user"] },
        ...limits,
      });
    } catch (error) {
      throw translate(error, ctx.apiKey);
    }
```

Replace the constants near line 302 and 349 with the converter and `disallowedFor`, and rewrite `agentOptions`:

```typescript
/** The tool names as the SDK types them. A name the SDK does not know throws at Agent.create. */
function toToolNames(names: readonly ToolId[]): ToolName[] {
  return [...names];
}

/** What the chat agent may not use. A builder chat is the one with a `propose` delegate. */
export function disallowedFor(input: { access: AccessLevel; mode: AgentMode }, delegates: Delegates): ToolId[] {
  return toolsFor({ access: input.access, mode: input.mode, builder: delegates.propose !== undefined });
}

export async function agentOptions(
  input: EnsureInput,
  ask: AskUser,
  selectionFor: (apiKey: string, modelId: string) => Promise<ModelSelection>,
  runSide: (role: SideRole, prompt: string) => Promise<string>,
  delegates: Delegates,
): Promise<AgentOptions> {
  const settingSources: Array<"project" | "user"> = ["project", "user"];
  const denied = disallowedFor(input, delegates);
  return {
    apiKey: input.apiKey,
    model: await selectionFor(input.apiKey, input.modelId),
    mode: input.mode,
    ...(denied.length === 0 ? {} : { disallowedTools: toToolNames(denied) }),
    local: { cwd: input.cwd, settingSources, customTools: customTools(ask, runSide, delegates) },
  };
}
```

Delete `const REVIEW_TOOLS`, `const NO_TASK`, and `const BUILDER_DENIED`. Keep the `type ToolName` import: `toToolNames` uses it.

**Data Flow**: `chat-session.ts` reads `store.view().access` on each send (Step 5). It passes it to `ensure` and `beginSend`. `ensure` compares the policy of the open agent. `agentOptions` builds `disallowedTools` for `Agent.resume` or `Agent.create`. `runSideAgent` reads `sideContext`, which both calls refresh.

**Depends on**: Steps 2 and 3

### Step 5: Store the setting and let the window change it

**File**: `src/shared/ipc.ts`

**Changes**:
- Import the access schema and type.
- `SettingsSchema` gets a required `access`.
- Add `SettingsPatch`, the one type for a settings change. Four files now repeat the same inline type.
- `flow:settings.save` accepts `access`.
- Add `flow:audit.open` (used in Step 7).

**Code Location**: Imports near line 13, `SettingsSchema` around line 125, `flow:settings.save` around line 420, after `flow:builder.model` around line 520.

**Example Implementation**:

```typescript
import { AccessLevelSchema, type AccessLevel } from "./access.js";
```

```typescript
export const SettingsSchema = z.object({
  /** Workspace folder. Repos are its child git directories, or this folder when it is the only repo. */
  folder: z.string().nullable(),
  model: z.string().nullable(),
  mode: AgentModeSchema,
  /** How much the agents may do. Every chat of the workspace follows it (D-28). */
  access: AccessLevelSchema,
  theme: ThemeSchema,
  keySet: z.boolean(),
  /** The stored folder path is set, and that path is not a directory now. */
  folderMissing: z.boolean(),
  setupComplete: z.boolean(),
});
export type Settings = z.infer<typeof SettingsSchema>;

/** The fields one `flow:settings.save` may change. */
export type SettingsPatch = {
  folder?: string;
  model?: string;
  mode?: AgentMode;
  access?: AccessLevel;
  theme?: Theme;
};
```

```typescript
  "flow:settings.save": {
    input: z
      .object({
        folder: z.string().min(1).optional(),
        model: z.string().min(1).optional(),
        mode: AgentModeSchema.optional(),
        access: AccessLevelSchema.optional(),
        theme: ThemeSchema.optional(),
      })
      .strict(),
    output: SettingsSchema,
  },
```

```typescript
  "flow:audit.open": { input: None, output: None },
```

**Depends on**: Step 2

**File**: `src/main/store/settings-store.ts`

**Changes**:
- Read `access` from `settings.json`. A missing field is Full. An unknown value is Read-only.
- `view()` returns it, and `save()` merges it.
- `save` uses `SettingsPatch`.

**Code Location**: Imports, `SettingsFile` (line 34), `SettingsFileSchema` (46), `EMPTY_SETTINGS` (62), the `SettingsStore` type (76), `view` (101), and `save` (113).

**Example Implementation**:

```typescript
import { AccessLevelSchema, DEFAULT_ACCESS, UNKNOWN_ACCESS, type AccessLevel } from "../../shared/access.js";
```

```typescript
import {
  MessageSchema,
  type AgentMode,
  type Message,
  type Settings,
  type SettingsPatch,
  type Theme,
} from "../../shared/ipc.js";
```

```typescript
type SettingsFile = {
  folder: string | null;
  model: string | null;
  mode: AgentMode;
  access: AccessLevel;
  theme: Theme;
};

const SettingsFileSchema = z.object({
  folder: z.string().nullable(),
  model: z.string().nullable(),
  mode: z.enum(["agent", "plan"]).default("agent"),
  // Missing reads as Full. A value this build does not know reads as Read-only, never as Full.
  access: AccessLevelSchema.catch(UNKNOWN_ACCESS).default(DEFAULT_ACCESS),
  theme: z.enum(["system", "light", "dark"]),
});

const EMPTY_SETTINGS: SettingsFile = { folder: null, model: null, mode: "agent", access: DEFAULT_ACCESS, theme: "system" };
```

```typescript
  save(partial: SettingsPatch): Settings;
```

```typescript
    return {
      folder: file.folder,
      model: file.model,
      mode: file.mode,
      access: file.access,
      theme: file.theme,
      keySet,
      folderMissing: file.folder !== null && !folderOk,
      setupComplete: keySet && folderOk && file.model !== null,
    };
```

```typescript
  function save(partial: SettingsPatch): Settings {
    const current = readSettings();
    const next: SettingsFile = {
      folder: partial.folder === undefined ? current.folder : resolveFolder(partial.folder),
      model: partial.model === undefined ? current.model : partial.model,
      mode: partial.mode === undefined ? current.mode : partial.mode,
      access: partial.access === undefined ? current.access : partial.access,
      theme: partial.theme === undefined ? current.theme : partial.theme,
    };
    writeJson(settingsPath, next);
    return view();
  }
```

**Depends on**: Step 5 (`shared/ipc.ts`)

**File**: `src/main/chat/session-manager.ts`

**Changes**:
- `save` uses `SettingsPatch` and refuses an `access` change while any agent is running.
- Remove `AgentMode` and `Theme` from the import: after this change nothing else in the file uses them.
- No `disposeAll`: the agent service rebuilds the agent on the next send (Step 4). A change of access must not drop builder chats.

**Code Location**: The import on line 8, the `SessionManager` type (line 33), and `save` (line 512).

**Example Implementation**:

```typescript
import { BUSY_CAP_MESSAGE, DELEGATE_PROMPT_MAX, MAX_BUSY_REPOS, busyRepoMessage, isWorktreeId, type ChatStateName, type FlowEvent, type Message, type PendingQuestion, type RepoListItem, type Settings, type SettingsPatch } from "../../shared/ipc.js";
```

```typescript
  save(partial: SettingsPatch): Promise<Settings>;
```

```typescript
  async function save(partial: SettingsPatch): Promise<Settings> {
    const changesChats =
      partial.folder !== undefined || partial.model !== undefined || partial.mode !== undefined || partial.access !== undefined;
    if (changesChats && anyBusy()) {
      throw new SessionError("conflict", "Wait for every running agent to finish", false);
    }
    const previous = store.view().folder;
    let next: Settings;
    try {
      next = store.save(partial);
    } catch (error) {
      throw new SessionError("io_error", errorText(error), false);
    }
    if (next.folder !== previous) await disposeAll();
    return next;
  }
```

**Depends on**: Step 5 (`settings-store.ts`)

**File**: `src/main/ipc.ts`

**Changes**:
- `saveInput` returns `SettingsPatch` and copies `access`.

**Code Location**: The import on line 6 and `saveInput` around line 391.

**Example Implementation**:

```typescript
import { COMMANDS, failure, type CommandChannel, type FlowEvent, type InputOf, type OutputOf, type Result, type SettingsPatch } from "../shared/ipc.js";
```

```typescript
function saveInput(input: InputOf<"flow:settings.save">): SettingsPatch {
  const partial: SettingsPatch = {};
  if (input.folder !== undefined) partial.folder = input.folder;
  if (input.model !== undefined) partial.model = input.model;
  if (input.mode !== undefined) partial.mode = input.mode;
  if (input.access !== undefined) partial.access = input.access;
  if (input.theme !== undefined) partial.theme = input.theme;
  return partial;
}
```

**Depends on**: Step 5 (`shared/ipc.ts`)

### Step 6: Make the chat session pass the level and the mode

**File**: `src/main/chat/chat-session.ts`

**Changes**:
- `RunRecord` keeps the `access` and `mode` the run started with, and a set of audit keys already written. The audit hook itself is Step 7.
- `send` computes `mode` before the run record, and passes `access` to `ensure` and `beginSend`.

**Code Location**: The imports, `RunRecord` (around line 55), `send` (181-262).

**Example Implementation**:

```typescript
import type { AccessLevel } from "../../shared/access.js";
```

```typescript
type RunRecord = {
  id: string;
  agentMessageId: string;
  generation: number;
  settled: boolean;
  abandoned: boolean;
  text: string;
  /** Length of `text` when each tool call first appeared, keyed by tool call id. */
  toolOffsets: Map<string, number>;
  /** The level and the mode this run started with. The audit log records them. */
  access: AccessLevel;
  mode: AgentMode;
  /** Audit lines already written for this run, so a repeated tool update is not logged twice. */
  audited: Set<string>;
  /** Prompt size plus tokens streamed since that prompt. */
  meter: ContextMeter;
  /** Last count written to the chat file. */
  persisted: number | null;
  /** Last percent sent to the glass, so token chunks only repaint when it changes. */
  shownPercent: number;
  outcome?: RunSettlement;
};
```

In `send`, compute the mode once, before the run record:

```typescript
    const mode = options.agent?.mode ?? current.mode;
    const nextGeneration = ++generation;
    run = {
      id: randomUUID(),
      agentMessageId: agentMessage.id,
      generation: nextGeneration,
      settled: false,
      abandoned: false,
      text: "",
      toolOffsets: new Map(),
      access: current.access,
      mode,
      audited: new Set(),
      meter: meterFrom(prior.contextTokens),
      persisted: prior.contextTokens,
      shownPercent: remainingPercent(prior.contextTokens),
    };
```

Remove the line `const mode = options.agent?.mode ?? current.mode;` inside the `try`, and pass the level on both calls:

```typescript
      const ensured = await agents.ensure({
        apiKey: key,
        modelId,
        cwd: repoPath,
        agentId: fresh ? null : prior.agentId,
        fresh,
        mode,
        access: current.access,
      });
```

```typescript
      await agents.beginSend({
        apiKey: key,
        modelId,
        mode,
        access: current.access,
        prompt,
        onEvent: (event) => handleStream(nextGeneration, event),
        onSide: (event) => handleSide(nextGeneration, event),
      });
```

**Data Flow**: `store.view().access` is read once per send. A delegated send (`run_repo`, `ask_agent`) goes through the same `send`, so it reads the same value.

**Depends on**: Steps 4 and 5

### Step 7: Add the audit log

**File**: `src/main/store/audit-log.ts`

**Changes**:
- New module. One JSON line per tool event, one file per UTC day, `userData/audit/<day>.jsonl`, directory `0700`, file `0600`.
- It appends instead of using `writeAtomic`: that function replaces a whole file, which is wrong for a log. The mode rules match.
- It hides secrets in the summary, collapses whitespace, and cuts the summary to 500 characters.
- A failed write never throws. It prints one warning.
- Files older than 30 days are removed, judged by the date in the name, once per day.

**Code Location**: New file.

**Example Implementation**:

```typescript
// Append-only record of every tool call, one JSON line each, one file per day in userData/audit.
// No file contents and no tool results. A failed write never breaks a run.
import { appendFileSync, chmodSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import type { AccessLevel } from "../../shared/access.js";
import type { AgentMode } from "../../shared/ipc.js";

export const AUDIT_RETENTION_DAYS = 30;
export const AUDIT_SUMMARY_MAX = 500;

export type AuditEntry = {
  /** The chat name the window uses: a repo name, `wt_...`, `agc_...`, or `bld_...`. */
  chat: string;
  tool: string;
  summary: string;
  status: "running" | "ok" | "error";
  access: AccessLevel;
  mode: AgentMode;
  /** Set when the reviewer or the architect made the call. */
  side?: "review" | "architect";
};

export type AuditLog = {
  record(entry: AuditEntry): void;
  /** The folder, created when missing. Setup opens it. */
  folder(): string;
};

/** Hides what looks like a credential. Over-hiding is fine: a summary is a hint, not evidence. */
export function redact(text: string): string {
  return text
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/\b(authorization|token|secret|password|passwd|api[_-]?key)(\s*[=:]\s*|\s+)("[^"]*"|'[^']*'|\S+)/gi, "$1=[redacted]")
    .replace(/\b(?:ghp|gho|ghs|github_pat|sk|pk|xox[abp])[_-][A-Za-z0-9_-]{8,}/g, "[redacted]");
}

export function cleanSummary(text: string): string {
  return redact(text.replace(/\s+/g, " ").trim()).slice(0, AUDIT_SUMMARY_MAX);
}

export function createAuditLog(options: { userDataDir: string; now?: () => Date }): AuditLog {
  const dir = path.join(options.userDataDir, "audit");
  const now = options.now ?? (() => new Date());
  let prunedOn = "";
  let warned = false;

  function dayOf(date: Date): string {
    return date.toISOString().slice(0, 10);
  }

  function ensureDir(): void {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  function prune(today: string): void {
    const cutoff = dayOf(new Date(Date.parse(`${today}T00:00:00Z`) - AUDIT_RETENTION_DAYS * 86_400_000));
    for (const name of readdirSync(dir)) {
      const day = /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name)?.[1];
      if (day !== undefined && day < cutoff) rmSync(path.join(dir, name), { force: true });
    }
  }

  function record(entry: AuditEntry): void {
    try {
      const at = now();
      const day = dayOf(at);
      ensureDir();
      if (prunedOn !== day) {
        prune(day);
        prunedOn = day;
      }
      const line = JSON.stringify({ at: at.toISOString(), ...entry, summary: cleanSummary(entry.summary) });
      const file = path.join(dir, `${day}.jsonl`);
      appendFileSync(file, `${line}\n`, { mode: 0o600 });
      chmodSync(file, 0o600);
    } catch {
      if (!warned) {
        warned = true;
        console.warn("The audit log could not be written. Runs go on without it.");
      }
    }
  }

  function folder(): string {
    ensureDir();
    return dir;
  }

  return { record, folder };
}
```

**Depends on**: Step 2

**File**: `src/main/chat/chat-session.ts`

**Changes**:
- `RepoSessionOptions` gets an optional `audit`.
- One helper writes a line the first time it sees a tool call start and the first time it sees it end.
- `handleStream` calls it for the chat agent's tool events. `handleSide` calls it for the reviewer's and the architect's, with the role from the `started` event.

**Code Location**: Imports, `RepoSessionOptions` (around line 88), session state (near line 131), `handleStream` tool branch (around line 407), `handleSide` (465-512).

**Example Implementation**:

```typescript
import type { AuditLog } from "../store/audit-log.js";
```

Also add `SideRole` to the existing `import { busyRepoMessage, type AgentMode, ... } from "../../shared/ipc.js"` line. Do not add a second import line from that module.

```typescript
export type RepoSessionOptions = {
  repoName: string;
  repoPath: string;
  store: SettingsStore;
  agents: AgentService;
  files: Pick<RulesSkills, "seenDirty" | "clearDirty">;
  emit: (event: FlowEvent) => void;
  agent?: AgentBinding;
  /** Extra prompt lines for a repo chat: the workspace folder's skills and rules. Called on every send. */
  shared?: () => readonly string[];
  /** Where every tool call is recorded. Absent in checks that do not need it. */
  audit?: Pick<AuditLog, "record">;
};
```

```typescript
  let sideRole: SideRole | null = null;
```

```typescript
  /** One line when a tool call starts and one when it ends. A repeated update (a subagent's activity) adds none. */
  function audit(event: Extract<AgentStreamEvent, { type: "tool" }>, side: SideRole | null): void {
    if (options.audit === undefined || run === null) return;
    const key = `${side ?? "chat"}:${event.toolCallId}:${event.status === "running" ? "running" : "end"}`;
    if (run.audited.has(key)) return;
    run.audited.add(key);
    options.audit.record({
      chat: repoName,
      tool: event.name,
      summary: event.summary,
      status: event.status,
      access: run.access,
      mode: run.mode,
      ...(side === null ? {} : { side }),
    });
  }
```

In `handleStream`, at the top of the `if (event.type === "tool")` block:

```typescript
    if (event.type === "tool") {
      audit(event, null);
      let offset = run.toolOffsets.get(event.toolCallId);
```

In `handleSide`, set the role on `started`, clear it on `ended`, and log the tool event:

```typescript
    if (event.type === "ended") {
      const runId = sideRunId;
      sideText = "";
      sideOffsets = new Map();
      sideRunId = null;
      sideRole = null;
      if (runId === null) return;
```

```typescript
    if (event.type === "started") {
      sideText = "";
      sideOffsets = new Map();
      sideRunId = run.id;
      sideRole = event.role;
      emit({ type: "side.started", runId: run.id, role: event.role });
      return;
    }
```

```typescript
    audit(event, sideRole);
    let offset = sideOffsets.get(event.toolCallId);
```

`SideRole` is `"review" | "architect"` in `shared/ipc.ts`, the same two strings `AuditEntry.side` accepts.

**Depends on**: Steps 6 and 7 (`audit-log.ts`)

**File**: `src/main/chat/session-manager.ts`

**Changes**:
- The options take an optional `audit`. `sessionFor` passes it to `createRepoSession`.
- A new `auditFolder()` returns the folder for the command.

**Code Location**: The options type (around line 83), the `createRepoSession` call (around line 477), the `SessionManager` type, and the returned object at the end of `createSessionManager`.

**Example Implementation**:

```typescript
import type { AuditLog } from "../store/audit-log.js";
```

```typescript
  /** Builds the workspace's instruction index for repo prompts. */
  index?: (root: string) => InstructionIndex;
  /** Records every tool call. Absent in checks. */
  audit?: AuditLog;
```

```typescript
  /** The folder of the audit log, created when missing. `not_found` when the app has no log. */
  auditFolder(): string;
```

```typescript
    const session = createRepoSession({
      repoName: repo.name,
      repoPath: repo.path,
      store,
      agents,
      files: agent === undefined ? files : NO_DIRTY,
      emit,
      ...(options.audit === undefined ? {} : { audit: options.audit }),
      ...(agent === undefined ? { shared: () => sharedBlock(repo.path) } : { agent }),
    });
```

```typescript
  function auditFolder(): string {
    if (options.audit === undefined) throw new SessionError("not_found", "The audit log is not available", false);
    return options.audit.folder();
  }
```

Add `auditFolder` to the returned object, next to `shutdown`.

**Depends on**: Step 7 (`audit-log.ts`)

**File**: `src/main/ipc.ts`

**Changes**:
- Handle `flow:audit.open`: open the folder in Finder with `shell.openPath`. The window never receives the path.

**Code Location**: The `electron` import on line 2, and the `switch` in `run`, after `flow:builder.model` (around line 195).

**Example Implementation**:

```typescript
import { dialog, ipcMain, shell, type BrowserWindow } from "electron";
```

```typescript
    case "flow:audit.open": {
      // `shell.openPath` resolves to an error text, or "" on success. `failure` is already the name of an import here.
      const opened = await shell.openPath(manager.auditFolder());
      if (opened !== "") throw new SessionError("io_error", "Could not open the audit folder", false);
      return {} as OutputOf<C>;
    }
```

**Depends on**: Steps 5 and 7

**File**: `src/main/index.ts`

**Changes**:
- Build the audit log and pass it to the manager.

**Code Location**: Imports (line 21), `start()` near the `createWorktreeStore` call (line 132) and `createSessionManager` (line 136).

**Example Implementation**:

```typescript
import { createAuditLog } from "./store/audit-log.js";
```

```typescript
  const worktrees = createWorktreeStore({ userDataDir: app.getPath("userData") });
  const audit = createAuditLog({ userDataDir: app.getPath("userData") });
```

```typescript
  const manager = createSessionManager({
    store,
    worktrees,
    files,
    emit: (event) => publish(host, event),
    listModels: (key) => models.listModels(key),
    createAgents: (ask, delegates) => createAgentService({ ask, ...delegates }),
    customAgents,
    index: (root) => buildInstructionIndex(files, root),
    audit,
  });
```

**Depends on**: Step 7 (`audit-log.ts`, `session-manager.ts`)

### Step 8: Add the access control to the window

**File**: `src/renderer/setup/Setup.tsx`

**Changes**:
- Add `AccessSwitch`, shared by Setup and the chat header, like `ModeSwitch`.
- Setup gets an **Access** section: the switch, the note for the level, one sentence about what the level does not cover, and an **Open audit log** button.
- The line "The agent can run shell commands and edit files ... without asking you first" shows only at Full.

**Code Location**: The imports and `SetupProps` (lines 1-27), the folder notes (line 109), after the Mode section (line 138), and after `ModeSwitch` (line 185).

**Example Implementation**:

```typescript
import { ACCESS_CHOICES, type AccessLevel } from "../../shared/access.js";
```

```typescript
  onMode: (mode: AgentMode) => void;
  onAccess: (access: AccessLevel) => void;
  onOpenAudit: () => void;
```

Add `onAccess` and `onOpenAudit` to the `Setup` function's destructured props too.

```tsx
          <div className="setup-notes">
            {settings.access === "full" ? <p>The agent can run shell commands and edit files in these repos without asking you first.</p> : null}
            <p>Rules and skills from the repo you message are loaded first, then your Cursor skills. A project skill wins when both cover the same request. The agent may also see other instruction sources.</p>
          </div>
```

```tsx
        <section className="setup-field">
          <label>Access</label>
          <AccessSwitch access={settings.access} disabled={pending || locked} onAccess={onAccess} />
          <div className="setup-notes">
            <p>{ACCESS_CHOICES.find((choice) => choice.id === settings.access)?.note}</p>
            <p>Plan mode also takes away the editor tools and subagents. This limits the tools Mango gives the agent. MCP servers and hooks that a repo or your Cursor settings add are not limited here.</p>
          </div>
          <p className="actions">
            <button type="button" className="btn" onClick={onOpenAudit}>
              Open audit log
            </button>
          </p>
        </section>
```

```tsx
export function AccessSwitch({
  access,
  disabled,
  onAccess,
}: {
  access: AccessLevel;
  disabled: boolean;
  onAccess: (access: AccessLevel) => void;
}) {
  return (
    <span className="agent-mode access-switch" role="group" aria-label="Access" data-level={access}>
      {ACCESS_CHOICES.map((choice) => (
        <button
          key={choice.id}
          type="button"
          title={choice.note}
          disabled={disabled}
          aria-pressed={access === choice.id}
          onClick={() => {
            if (choice.id !== access) onAccess(choice.id);
          }}
        >
          {choice.label}
        </button>
      ))}
    </span>
  );
}
```

**Depends on**: Step 2

**File**: `src/renderer/chat/Chat.tsx`

**Changes**:
- Two new props, `access` and `onAccess`.
- The switch sits after the mode switch, with the same disabled rule.
- A badge next to the repo name shows the level when it is not Full.

**Code Location**: Imports (line 4), `ChatProps` (after `mode`, line 27, and after `onMode`, line 42), and the header (lines 85-95).

**Example Implementation**:

```typescript
import { accessLabel, type AccessLevel } from "../../shared/access.js";
import { AccessSwitch, ModeSwitch, modelChoices, ThemeSwitch } from "../setup/Setup.js";
```

```typescript
  mode: AgentMode;
  access: AccessLevel;
```

```typescript
  onMode: (mode: AgentMode) => void;
  onAccess: (access: AccessLevel) => void;
```

```tsx
        <div className="titles">
          <h2>Mango</h2>
          <span className="meta" title={props.heading}>
            {props.heading === "." || props.heading === "" ? folderName(props.folder) : props.heading}
          </span>
          {props.access !== "full" ? (
            <span className="access-badge" title="Change it with the Access switch">
              {accessLabel(props.access)}
            </span>
          ) : null}
        </div>
```

```tsx
          <ModeSwitch mode={props.mode} disabled={busy || props.workspaceBusy || props.pending} onMode={props.onMode} />
          <AccessSwitch access={props.access} disabled={busy || props.workspaceBusy || props.pending} onAccess={props.onAccess} />
```

**Depends on**: Step 8 (`Setup.tsx`)

**File**: `src/renderer/app/RepoPanes.tsx`

**Changes**:
- Pass `access` and `onAccess` to `Chat`.
- `saveSettings` takes a `SettingsPatch`.

**Code Location**: The import on line 3, `ChatPaneProps.saveSettings` (line 43), and the `Chat` props (lines 83 and 102).

**Example Implementation**:

```typescript
import type { AgentMode, Answers, ClickupStatus, Failure, GithubStatus, Settings, SettingsPatch, Theme } from "../../shared/ipc.js";
```

Add `SettingsPatch` to the existing import. Once `saveSettings` uses it, `AgentMode` and `Theme` may have no other use in this file. Remove each one that `npm run typecheck` reports as unused.

```typescript
  saveSettings: (partial: SettingsPatch) => Promise<boolean>;
```

```tsx
      mode={settings.mode}
      access={settings.access}
```

```tsx
      onMode={(mode) => void saveSettings({ mode })}
      onAccess={(access) => void saveSettings({ access })}
```

**Depends on**: Steps 5 and 8

**File**: `src/renderer/app/use-setup.ts`

**Changes**:
- `saveSettings` takes a `SettingsPatch`.
- Add `openAudit`, which calls `flow:audit.open` and shows a banner on failure.

**Code Location**: The import on line 3, `saveSettings` (line 102), and the returned object (line 212).

**Example Implementation**:

```typescript
import type { AgentMode, ClickupStatus, GithubStatus, JiraStatus, Result, SettingsPatch, Theme } from "../../shared/ipc.js";
```

Add `SettingsPatch` to the existing import. Remove `AgentMode` and `Theme` if `npm run typecheck` reports them unused after the change.

```typescript
  async function saveSettings(partial: SettingsPatch): Promise<boolean> {
```

```typescript
  async function openAudit(): Promise<void> {
    const result = await window.flow.invoke("flow:audit.open", {});
    if (!result.ok) reportBanner(bannerFrom(result.error));
  }
```

Add `openAudit,` to the returned object next to `saveSettings,`.

**Depends on**: Step 5

**File**: `src/renderer/app/AppScreen.tsx`

**Changes**:
- Pass the two new props to `Setup`.

**Code Location**: The `<Setup ... />` element, around line 257.

**Example Implementation**:

```tsx
            onMode={(mode) => void setup.saveSettings({ mode })}
            onAccess={(access) => void setup.saveSettings({ access })}
            onOpenAudit={() => void setup.openAudit()}
```

**Depends on**: Steps 8 and the `use-setup.ts` change above

**File**: `src/renderer/app/use-session.ts`

**Changes**:
- The fallback settings used when the first `flow:settings.get` fails get `access: "full"`. The value is only a placeholder: main enforces the real one.

**Code Location**: Around line 61.

**Example Implementation**:

```typescript
            mode: "agent",
            access: "full",
            theme: "system",
```

**Depends on**: Step 5

**File**: `src/renderer/styles.css`

**Changes**:
- A small badge style. The switch reuses `.agent-mode`.

**Code Location**: After the `.agent-mode button[aria-pressed="true"]` rule, around line 194.

**Example Implementation**:

```css
.access-badge {
  align-self: flex-start;
  margin-top: 2px;
  padding: 1px 8px;
  border: 1px solid var(--accent);
  border-radius: 999px;
  color: var(--accent);
  font-size: 11px;
}
```

**Depends on**: Step 8

### Step 9: Gate the Review button

A PR review runs `gh` in the shell and saves `pr-reviews/<n>.md`, so it needs Full. The button stays visible and is disabled, with the reason as its title.

**File**: `src/renderer/github/GitHubPrs.tsx`

**Changes**:
- New prop `reviewBlocked: string | null`. It is `null` when Review may start.
- The Review button is disabled with the reason as its title when the prop is set.

**Code Location**: `GitHubPrsProps` (line 25), the component signature (line 60), and the Review button (lines 397-405).

**Example Implementation**:

```typescript
  /** Why Review cannot start now, or null when it can. */
  reviewBlocked: string | null;
```

```typescript
export function GitHubPrs({ status, onBack, onSetup, reviewPhase, onReview, onOpenChat, onWatch, reviewBlocked }: GitHubPrsProps) {
```

```tsx
                    {canReview ? (
                      <button
                        type="button"
                        className="btn gh-review-start"
                        disabled={reviewBlocked !== null}
                        title={reviewBlocked ?? "Ask this repo's agent to review the pull request"}
                        onClick={() => void startReview(checkout, repo, pr.number)}
                      >
                        Review
                      </button>
                    ) : null}
```

**Depends on**: Step 2

**File**: `src/renderer/app/AppScreen.tsx`

**Changes**:
- Pass `reviewBlocked` from the saved level.

**Code Location**: The `<GitHubPrs ... />` element, around line 137.

**Example Implementation**:

```typescript
import { allowsReview } from "../../shared/access.js";
```

```tsx
    <GitHubPrs
      status={setup.github}
      reviewBlocked={
        settings === null || allowsReview(settings.access)
          ? null
          : "A review runs shell commands and saves a file, so it needs Full access."
      }
      onBack={() => dispatch({ type: "close-github-prs" })}
```

`settings` is `state.settings` in this file. Use the name this file already uses for it.

**Depends on**: Step 9 (`GitHubPrs.tsx`)

### Step 10: Check script and the existing checks

**File**: `scripts/access-check.ts`

**Changes**:
- New check, same style as `scripts/instruction-builder-check.ts`: `node:test`, no Electron, no SDK calls.
- Covers the policy table, `agentOptions`, reuse of an open agent, the setting file, the manager, the audit hook, the audit log, and the schemas.

**Code Location**: New file.

**Example Implementation**:

```typescript
// Checks access levels and the audit log: the policy table, agent options, settings, the manager, and the log.
// No Electron and no SDK calls.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/access-check.ts
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { agentOptions, disallowedFor, type AgentService } from "../src/main/chat/agent-service.ts";
import { architectPolicy, BUILDER_DENIED, deniedTools, policyKey, reusable, reviewerTools } from "../src/main/chat/access.ts";
import { SessionError } from "../src/main/chat/chat-session.ts";
import { createSessionManager } from "../src/main/chat/session-manager.ts";
import { createAuditLog, redact, type AuditEntry } from "../src/main/store/audit-log.ts";
import { createSettingsStore, type SecretBox } from "../src/main/store/settings-store.ts";
import { createWorktreeStore } from "../src/main/store/worktree-store.ts";
import { AccessLevelSchema, allowsReview } from "../src/shared/access.ts";
import { COMMANDS, SettingsSchema, type FlowEvent } from "../src/shared/ipc.ts";

const secrets: SecretBox = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(plain),
  decryptString: (encrypted) => encrypted.toString(),
};

type Box = { root: string; data: string };
type EnsureArg = Parameters<AgentService["ensure"]>[0];
type SendArg = Parameters<AgentService["beginSend"]>[0];

function sandbox(): Box {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "flowfe-access-")));
  mkdirSync(path.join(root, "api", ".git"), { recursive: true });
  return { root, data: path.join(root, "data") };
}

/** Records every ensure and send. `hold` keeps a send running. `script` may emit tool events. */
function recordingAgents(ensured: EnsureArg[], sent: SendArg[], hold = false, script?: (input: SendArg) => void) {
  return (): AgentService => ({
    prepare() {},
    async listModels() {
      return [];
    },
    async ensure(input) {
      ensured.push(input);
      return { agentId: "agent-1", restored: false };
    },
    async beginSend(input) {
      sent.push(input);
      script?.(input);
      if (hold) return;
      input.onEvent({ type: "delta", text: "ok" });
      input.onEvent({ type: "done", stopReason: "end" });
    },
    async cancel() {},
    async dispose() {},
  });
}

function managerFor(box: Box, agents: () => AgentService, audit?: { record(entry: AuditEntry): void; folder(): string }) {
  const store = createSettingsStore({ userDataDir: box.data, secrets });
  store.save({ folder: box.root, model: "composer-2" });
  store.setKey("test-key");
  const events: FlowEvent[] = [];
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: box.data }),
    files: { seenDirty: () => 0, clearDirty: () => {} } as never,
    emit: (event) => events.push(event),
    listModels: async () => [],
    createAgents: agents as never,
    ...(audit === undefined ? {} : { audit }),
  });
  return { manager, store, events };
}

test("deniedTools covers every level and mode", () => {
  assert.deepEqual(deniedTools("full", "agent"), []);
  assert.deepEqual(deniedTools("edit", "agent"), ["shell", "task", "generateImage"]);
  assert.deepEqual(deniedTools("read-only", "agent"), ["shell", "edit", "delete", "applyAgentDiff", "generateImage", "task"]);
  assert.deepEqual(deniedTools("full", "plan"), ["edit", "delete", "applyAgentDiff", "generateImage", "task"]);
  assert.deepEqual(deniedTools("edit", "plan"), ["shell", "task", "generateImage", "edit", "delete", "applyAgentDiff"]);
  assert.deepEqual(deniedTools("read-only", "plan"), [...BUILDER_DENIED]);
  assert.equal(deniedTools("read-only", "agent").includes("mcp"), false, "mcp must stay allowed or the custom tools disappear");
});

test("a builder is read-only whatever the level and mode", () => {
  for (const access of AccessLevelSchema.options) {
    for (const mode of ["agent", "plan"] as const) {
      assert.deepEqual(disallowedFor({ access, mode }, { propose() {} }), [...BUILDER_DENIED]);
    }
  }
});

test("agentOptions sets disallowedTools only when something is denied", async () => {
  const base = { apiKey: "k", modelId: "composer-2", cwd: "/repo", agentId: null, fresh: true, mode: "agent" as const };
  const select = async () => ({}) as never;
  const ask = (async () => "") as never;
  const runSide = async () => "";
  const full = await agentOptions({ ...base, access: "full" }, ask, select, runSide, {});
  assert.equal("disallowedTools" in full, false);
  const edit = await agentOptions({ ...base, access: "edit" }, ask, select, runSide, {});
  assert.deepEqual(edit.disallowedTools, ["shell", "task", "generateImage"]);
  const readOnly = await agentOptions({ ...base, access: "read-only" }, ask, select, runSide, { runRepo: async () => "" });
  assert.deepEqual(readOnly.disallowedTools, [...BUILDER_DENIED]);
  const plan = await agentOptions({ ...base, access: "full", mode: "plan" }, ask, select, runSide, {});
  assert.deepEqual(plan.disallowedTools, ["edit", "delete", "applyAgentDiff", "generateImage", "task"]);
});

test("an open agent is reused only for the same folder and the same limits", () => {
  const held = { cwd: "/repo", policy: policyKey(deniedTools("full", "agent")) };
  assert.equal(reusable(held, "/repo", held.policy, false), true);
  assert.equal(reusable(held, "/repo", policyKey(deniedTools("edit", "agent")), false), false);
  assert.equal(reusable(held, "/repo", policyKey(deniedTools("full", "plan")), false), false);
  assert.equal(reusable(held, "/other", held.policy, false), false);
  assert.equal(reusable(held, "/repo", held.policy, true), false);
  assert.equal(reusable(null, "/repo", held.policy, false), false);
});

test("the reviewer keeps its shell only at Full, and the architect refuses where the chat could not edit", () => {
  assert.deepEqual(reviewerTools("full"), ["read", "grep", "glob", "ls", "shell"]);
  assert.deepEqual(reviewerTools("edit"), ["read", "grep", "glob", "ls"]);
  assert.deepEqual(reviewerTools("read-only"), ["read", "grep", "glob", "ls"]);
  assert.deepEqual(architectPolicy("full", "agent"), { refusal: null, denied: ["task"] });
  assert.deepEqual(architectPolicy("edit", "agent"), { refusal: null, denied: ["shell", "task", "generateImage"] });
  assert.notEqual(architectPolicy("read-only", "agent").refusal, null);
  assert.notEqual(architectPolicy("full", "plan").refusal, null);
});

test("settings: a missing access reads as full, an unknown one as read-only, and a save keeps the rest", () => {
  const box = sandbox();
  try {
    mkdirSync(box.data, { recursive: true });
    const file = path.join(box.data, "settings.json");
    writeFileSync(file, JSON.stringify({ folder: null, model: null, theme: "system" }));
    const store = createSettingsStore({ userDataDir: box.data, secrets });
    assert.equal(store.view().access, "full");
    store.save({ access: "edit" });
    assert.equal(store.view().access, "edit");
    store.save({ theme: "dark" });
    assert.equal(store.view().access, "edit");
    writeFileSync(file, JSON.stringify({ folder: null, model: null, theme: "system", access: "root" }));
    assert.equal(store.view().access, "read-only");
    assert.equal(SettingsSchema.safeParse(store.view()).success, true);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the command schemas take an access level and reject others", () => {
  const save = COMMANDS["flow:settings.save"].input;
  assert.equal(save.safeParse({ access: "read-only" }).success, true);
  assert.equal(save.safeParse({ access: "root" }).success, false);
  assert.equal(COMMANDS["flow:audit.open"].input.safeParse({}).success, true);
  assert.equal(allowsReview("full"), true);
  assert.equal(allowsReview("edit"), false);
});

test("the level and the mode reach ensure and send, and a change is refused while a run is open", async () => {
  const box = sandbox();
  const ensured: EnsureArg[] = [];
  const sent: SendArg[] = [];
  const { manager } = managerFor(box, recordingAgents(ensured, sent, true));
  try {
    await manager.save({ access: "read-only" });
    await manager.send("api", "look around");
    assert.equal(ensured[0]?.access, "read-only");
    assert.equal(sent[0]?.access, "read-only");
    await assert.rejects(manager.save({ access: "full" }), (error: unknown) => error instanceof SessionError && error.code === "conflict");
    assert.equal(manager.view().access, "read-only");
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a builder keeps working when the level changes", async () => {
  const box = sandbox();
  const { manager } = managerFor(box, recordingAgents([], [], false));
  try {
    const { name } = manager.startBuilder("api", "skill");
    await manager.save({ access: "edit" });
    manager.setBuilderModel(name, "gpt-5");
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("every tool call is audited once at the start and once at the end, with the role of a side agent", async () => {
  const box = sandbox();
  const lines: AuditEntry[] = [];
  const audit = { record: (entry: AuditEntry) => lines.push(entry), folder: () => box.data };
  const script = (input: SendArg) => {
    input.onEvent({ type: "tool", toolCallId: "t1", name: "shell", status: "running", summary: "npm test" });
    input.onEvent({ type: "tool", toolCallId: "t1", name: "shell", status: "running", summary: "npm test" });
    input.onEvent({ type: "tool", toolCallId: "t1", name: "shell", status: "ok", summary: "npm test" });
    input.onSide({ type: "started", role: "review" });
    input.onSide({ type: "tool", toolCallId: "s1", name: "read", status: "ok", summary: "src/a.ts" });
    input.onSide({ type: "ended", reason: "end" });
  };
  const { manager } = managerFor(box, recordingAgents([], [], false, script), audit);
  try {
    await manager.save({ access: "edit", mode: "plan" });
    await manager.send("api", "go");
    assert.deepEqual(
      lines.map((line) => [line.tool, line.status, line.side ?? null, line.access, line.mode, line.chat]),
      [
        ["shell", "running", null, "edit", "plan", "api"],
        ["shell", "ok", null, "edit", "plan", "api"],
        ["read", "ok", "review", "edit", "plan", "api"],
      ],
    );
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the audit log appends private JSON lines, hides secrets, cuts long text, and prunes old days", () => {
  const box = sandbox();
  let clock = new Date("2026-12-17T10:00:00Z");
  const log = createAuditLog({ userDataDir: box.data, now: () => clock });
  const entry: AuditEntry = { chat: "api", tool: "shell", summary: "curl -H 'Authorization: Bearer abc123' https://x", status: "ok", access: "full", mode: "agent" };
  try {
    const dir = log.folder();
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "2026-10-01.jsonl"), "old\n");
    writeFileSync(path.join(dir, "2026-12-01.jsonl"), "recent\n");
    log.record(entry);
    log.record({ ...entry, summary: `${"x".repeat(900)}` });
    const file = path.join(dir, "2026-12-17.jsonl");
    const rows = readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    assert.equal(rows.length, 2);
    assert.equal(rows[0]?.at, "2026-12-17T10:00:00.000Z");
    assert.doesNotMatch(String(rows[0]?.summary), /abc123/);
    assert.equal(String(rows[1]?.summary).length, 500);
    assert.deepEqual(Object.keys(rows[0] ?? {}).sort(), ["access", "at", "chat", "mode", "status", "summary", "tool"]);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    assert.equal(existsSync(path.join(dir, "2026-10-01.jsonl")), false, "older than 30 days is removed");
    assert.equal(existsSync(path.join(dir, "2026-12-01.jsonl")), true, "inside 30 days is kept");
    clock = new Date("2026-12-18T10:00:00Z");
    log.record(entry);
    assert.deepEqual(readdirSync(dir).sort(), ["2026-12-01.jsonl", "2026-12-17.jsonl", "2026-12-18.jsonl"]);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the audit log never throws, and redact hides the common credential shapes", () => {
  const box = sandbox();
  try {
    mkdirSync(box.data, { recursive: true });
    writeFileSync(path.join(box.data, "audit"), "a file where the folder should be");
    const log = createAuditLog({ userDataDir: box.data });
    assert.doesNotThrow(() => log.record({ chat: "api", tool: "read", summary: "x", status: "ok", access: "full", mode: "agent" }));
    assert.doesNotMatch(redact("export API_KEY=sk-live_abcdef123456 && run"), /abcdef123456/);
    assert.doesNotMatch(redact("gh auth login --with-token ghp_abcdefghijkl1234"), /ghp_abcdefghijkl1234/);
    assert.doesNotMatch(redact("password: hunter2"), /hunter2/);
    assert.equal(redact("git status"), "git status");
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});
```

**Depends on**: Steps 3 to 7

**File**: `scripts/instruction-builder-check.ts`

**Changes**:
- The `agentOptions` input now needs `access`. Its three assertions stay valid because Full in Agent mode sends no `disallowedTools`.

**Code Location**: The test "disallowedTools is set only when propose is present", line 304.

**Example Implementation**:

```typescript
  const input = { apiKey: "k", modelId: "composer-2", cwd: "/repo", agentId: null, fresh: true, mode: "agent" as const, access: "full" as const };
```

**Depends on**: Step 4

**Files**: `scripts/sidebar-check.ts` (line 38), `scripts/custom-agents-check.ts` (line 1349), `scripts/clickup-check.ts` (line 434), `scripts/github-check.ts` (line 1058), `scripts/jira-check.ts` (line 520)

**Changes**:
- Each builds a `Settings` object literal for reducer tests. Add the required field.

**Example Implementation**:

```typescript
  mode: "agent",
  access: "full",
  theme: "system",
```

**Depends on**: Step 5

**Then run everything** (see the Testing Checklist). `npm run typecheck` is the net for any other `Settings` literal or inline settings type that Steps 5 to 9 miss.

### Step 11: Update documentation

Documentation edits are applied after Steps 1 to 10 and the spike results are known. Fill the `[spike]` markers from the Step 1 output.

**File**: `docs/decisions.md`

**Changes**:
- D-12: change the heading to `### D-12: No read-only mode in v1 (superseded by D-28)` and add the line `**Status:** superseded on 2026-12-17. See D-28.`
- D-13: add one sentence to the end of the first paragraph: `From D-28 on, Plan mode also removes the editor tools and subagents, so a plan cannot change files through them. A shell command can still write at Full access.`
- Q-4: change the answer to `**Answered (Valentin, 2026-11-05):** not in v1. **Reopened and answered (2026-12-17):** three access levels. See D-28`.
- Add D-28 after D-27:

```markdown
### D-28: Access levels and an audit log (accepted)

**Decision.** The workspace has one access level, saved in `settings.json`: `read-only`, `edit`, or `full` (the default, and the value of a file written before this setting). It applies to every chat: repo chats, worktree chats, custom agent chats, and builder chats. A value Mango does not know reads as `read-only`.

- `read-only` denies `shell`, `edit`, `delete`, `applyAgentDiff`, `generateImage`, and `task`. `edit` denies `shell`, `task`, and `generateImage`. `full` denies nothing. Plan mode also denies `edit`, `delete`, `applyAgentDiff`, `generateImage`, and `task`. `mcp` is never denied, because that name also removes the custom tools. `agentOptions` passes the list as `disallowedTools`.
- The SDK fixes `disallowedTools` when the agent is built and does not save it. The agent service remembers the list it was built with and rebuilds the agent with `Agent.resume` when a send has a different one. A change of level or mode therefore costs one resume on the next message.
- The reviewer loses `shell` below Full. The architect refuses to start at `read-only` and in Plan mode, and runs without `shell` at `edit`. A pull request review needs `gh` and saves a file, so the Review button needs Full.
- Because the level is workspace-wide, `run_repo` and `ask_agent` cannot reach a looser level than the caller.
- The audit log writes one JSON line per tool start and per tool end to `userData/audit/<day>.jsonl` (directory `0700`, file `0600`, 30 days). A line has the time, the chat name, the tool, a summary of at most 500 characters with credentials hidden, the status, the level, the mode, and the side role. It has no file contents and no tool results. A failed write prints one warning and never stops a run.

**Reason.** Valentin, 2026-12-17. D-12 blocked adoption by teams and security reviewers. Cursor itself treats safety as layers: approvals, an OS sandbox, hooks, and policy. This version adds the layer Mango can enforce with a public SDK option, and an audit trail.

**Rejected:** a per-chat level (it needs propagation through delegation); the SDK sandbox as read-only (`SandboxOptions` has only `enabled`, and `workspace_readonly` comes from a `.cursor/sandbox.json` that Mango would have to write into the user's repos); wrapping `overrideShellExecutor` for an approval prompt (the interface is unpublished and the SDK is a beta); a classifier or an allowlist as the safety story (Cursor calls both best-effort).

**Accepted trade-off:** a tool limit is not an approval prompt. Project MCP servers and hooks load from the repo and are not limited by it. A team that needs more commits a `.cursor/hooks.json` with a `beforeShellExecution` hook. Plan mode at Full access still lets a shell write.

**Recorded by Step 1 on [date] from `npm run spike:access` (verbatim):** [paste the console table and the four gate lines].

**Still open:** the SDK sandbox for a read-only shell, an approval prompt, a policy file, and worktree-isolated Implement.
```

**File**: `docs/architecture.md`

**Changes**:
- Context diagram: add `Main -->|"append-only JSONL"| Audit["userData/audit: tool calls"]`.
- The `userData` node and the data table: add a row.
- Main-process module table: add the two rows below, and add `access.ts` and `audit-log.ts` to the folder layout and the module flowchart.
- Security boundaries: replace the sentence "The agent runs shell and edit tools **without approval** ... There is no read-only toggle in v1 (D-12). Plan mode is a conversation mode (D-13), not a tool lock." with the text below. Keep the rest of that bullet.

```markdown
| `access.ts` | The level-and-mode to denied-tools function, the reviewer allowlist, the architect refusal, and the reuse rule for an open agent (D-28) | Import `electron` or `@cursor/sdk` |
| `audit-log.ts` | `userData/audit/<day>.jsonl`: one line per tool start and end, credentials hidden, 30 days, directory `0700`, file `0600` | Write file contents or tool results, return the folder path to the window, or throw |
```

```markdown
| Audit log | `audit-log` | `userData/audit/<day>.jsonl` | Never. The window can ask main to open the folder |
```

```markdown
- The agent runs shell and edit tools **without approval** in headless local mode (Mango spike S3), unless the workspace access level says otherwise (D-28). `read-only` removes the shell, the editor tools, and subagents. `edit` removes the shell and subagents. Plan mode removes the editor tools and subagents at every level. A shell command can still write at Full access, even in Plan mode. `settingSources: ["project", "user"]` loads the folder's own hooks, MCP servers, and skills, and the user layer, and the access level does not limit those: a team that needs more uses a `.cursor/hooks.json` hook. The setup screen states the level.
```

- Renderer structure, Setup bullet: after "Setup: key, folder, model, mode, and theme" add "access". Chat bullet: add "an access switch and, below Full, a badge".
- Out of scope: add "an approval prompt, a policy file, and a per-chat access level".

**File**: `docs/ipc-contract.md`

**Changes**:
- Replace the `flow:settings.get` and `flow:settings.save` rows and add `flow:audit.open` after `flow:builder.model`:

```markdown
| `flow:settings.get` | none | `{ folder, model, mode, access, theme, keySet, folderMissing, setupComplete }` | `mode` is `agent` or `plan`. `access` is `read-only`, `edit`, or `full` (D-28). `theme` is `system`, `light`, or `dark`. `keySet` is a boolean. `folderMissing` is true when a folder path is saved and that path is no longer a directory |
| `flow:settings.save` | `{ folder?, model?, mode?, access?, theme? }` | settings | Changing `folder` switches to that folder's chat. Changing `folder`, `model`, `mode`, or `access` is refused with `conflict` while any repo is busy. A changed `access` or `mode` rebuilds each chat's agent on its next message |
```

```markdown
| `flow:audit.open` | none | `{}` | Opens the audit log folder in Finder. Main-window only. The window never receives the path. `io_error` when the folder cannot be opened |
```

**File**: `docs/ai-service.md`

**Changes**:
- Add a section after the builder paragraph (line 90):

```markdown
## Access levels (D-28)

`access.ts` turns the workspace level and the mode into a denied-tool list. `agentOptions` passes it as `disallowedTools` when the list is not empty, so Full in Agent mode sends the options it always sent. A builder chat always gets the builder list. The SDK does not save the list, so `ensure` stores a `policy` string with the open agent and rebuilds it with `Agent.resume` when the next send has a different one. `runSideAgent` gives the reviewer `reviewerTools(access)` and refuses the architect at `read-only` and in Plan mode (`architectPolicy`). The refusal is an `AgentCallError`, which `custom-tools.ts` already turns into a tool error. `custom-tools.ts` is unchanged.

`chat-session.ts` passes the level and the mode to `ensure` and `beginSend`, and writes one audit line when a tool call starts and one when it ends (`audit-log.ts`). A reviewer or architect call is recorded with its role.
```

- In "Add a tool": add "A tool that writes files or runs commands must also be listed in `access.ts`, or it escapes `read-only` and `edit`."

**File**: `README.md`

**Changes**:
- After the paragraph that starts "The chat has an Agent or Plan control", add:

```markdown
**Access** limits what the agents may do, for the whole workspace. **Full** (the default) lets them run shell commands and edit files without asking. **Edit** lets them edit files but not run commands. **Read-only** lets them read and search only. Plan mode also takes away the editor tools. A pull request review needs Full. A change applies from the next message and is refused while an agent is running. This limits the tools Mango gives the agent, not MCP servers or hooks that a repo adds. Mango keeps an audit log of every tool call in `~/Library/Application Support/Mango/audit/`, one file per day for 30 days, without file contents or results. Setup has a button that opens it.
```

- In the checks list add `npm run check:access`, and one sentence for it: "`check:access` covers the tool list for each level and mode, the agent options, reuse of an open agent, the settings file (missing reads as Full, unknown as Read-only), the manager passing the level on and refusing a change while a run is open, the audit hook, and the audit log (private files, hidden credentials, cut text, 30-day pruning, no throw)."

**File**: `docs/README.md`

**Changes**:
- In the list of what the app has (line 18), add "an Access level (Full by default) with a Plan mode that removes the editor tools, an audit log of tool calls," after "an Agent or Plan mode (Agent by default)", and add `npm run check:access` to the list of checks.

**Depends on**: Steps 1 to 10

## UI/UX Considerations

- The switch has three buttons and reuses the `.agent-mode` look. A hover title on each button gives its note.
- The switch is disabled while any agent runs, like the mode switch. The reason is the same, and the header already shows it through the busy state.
- Below Full the header shows a badge with the level. At Full there is no badge, so today's screen is unchanged.
- In Setup, the first note under the folder says what Full allows. It is hidden below Full, because the Access section then says what the level allows.
- The Review button stays visible below Full and is disabled, with a title that says why. A disabled button is easier to understand than a button that vanishes.
- Keyboard: the buttons are normal `button` elements in a labelled group, the same as `ModeSwitch`.
- Reuse: `AccessSwitch`, `.agent-mode`, `.setup-notes`, `.actions`, and the banner path that `saveSettings` already uses for a refusal.

## Edge Cases

- **A level change while an agent runs.** `SessionManager.save` refuses with `conflict`. The user sees the banner. Handled in Step 5.
- **A mode change.** Agent to Plan changes the denied list, so the next send rebuilds the agent with `Agent.resume`. The conversation stays. Handled in Step 4.
- **Resume fails after a change** (for example, the old run is still marked active). `ensure` falls through to `Agent.create` and the caller seeds the stored transcript, as it does after a crash (D-7). Handled in Step 4.
- **A settings file with no `access`.** It reads as Full, so no existing user changes. Handled in Step 5.
- **A settings file with an unknown value.** It reads as Read-only. A hand edit or a newer build never widens access. Handled in Step 5.
- **A newer settings file read by an older build.** The older schema ignores the extra key and runs at Full. Accepted, and noted in D-28.
- **A builder chat.** It always gets the builder list, whatever the level, so a level change never loosens it. Handled in Step 3.
- **Delegation.** `run_repo` and `ask_agent` start chats that read the same saved level. A level change is refused while any chat runs, so a running chain cannot change level halfway. Handled in Steps 5 and 6.
- **The architect below Full.** It refuses with a short tool error, and the chat agent can carry on. Handled in Step 4.
- **The reviewer without a shell.** It can read and search, but not run `git diff`. The user sees thinner reviews at Edit and Read-only. Accepted.
- **A PR review below Full.** The button is disabled. A user can still type `review pr <url>` in the chat. The agent then runs with fewer tools and the existing notice in `GitHubPrs.tsx` reports a missing file. Handled in Step 9.
- **Custom agent memory.** The memory file is written by the agent. At Read-only the agent cannot save notes. Accepted.
- **Plan mode when gate C fails.** Remove the `mode === "plan"` branch (Step 3) and the Plan rows in Step 10.
- **Repeated tool updates.** A subagent's activity repeats the same tool id with status `running`. The audit key set writes one start line and one end line. Handled in Step 7.
- **A stopped or failed run.** A tool that started and never ended has a start line and no end line. That is the honest record. Handled in Step 7.
- **A log write fails** (disk full, permission). One console warning, and the run continues. Handled in Step 7.
- **Credentials in a command.** Common shapes are hidden and the text is cut. This is a hint, not a guarantee, so the file is `0600` and the folder `0700`. Handled in Step 7.
- **Project MCP servers and hooks.** Not limited. The Setup note and D-28 say so. A team uses a hook. Handled in Steps 8 and 11.
- **Plan mode at Full access.** A shell command can still write. The Setup note and D-28 say so. Handled in Steps 8 and 11.

## Testing Checklist

Commands, from the repo root:

- `npm run typecheck` after Steps 2 to 9. This catches a missed `Settings` literal or an unused import.
- `npm run check:access` after Step 10.
- `npm run check:builder`, `npm run check:repos`, `npm run check:agents`, `npm run check:sidebar`, `npm run check:jira`, `npm run check:clickup`, `npm run check:github`: the existing checks still pass.
- `npm run check:questions`, `npm run check:segments`, `npm run check:tools`, `npm run check:plan`: nothing here changed, but they use `ipc.ts`.
- `npm run spike:access` once, with a key, in Step 1.

Manual, in the app (`npm start`) with a throwaway workspace folder:

1. Main path, **Read-only**: send "create a file x.txt with hello". The file does not appear. The reply says it cannot. The header shows the Read-only badge. The next message after switching back to Full creates the file.
2. **Edit**: "create x.txt" works. "run `ls`" fails or the agent says it has no shell.
3. **Plan mode at Full**: ask for a plan. A plan card appears. Ask it to implement without leaving Plan mode: no file changes. (If gate C failed, skip this.)
4. **Busy**: start a long message, then try the switch. It is disabled. Stop the run: the switch works again. The refusal itself (a save while a run is open) is covered by `check:access`.
5. **Restart**: set Read-only, quit, reopen. The level is still Read-only and the badge shows.
6. **Reviewer and architect**: at Edit, ask for a review through `run_review`. It reads and reports without running commands. At Read-only, ask for `run_architect`. The chat reports the refusal.
7. **PR Review**: at Edit, the Review button is disabled with its title. At Full it starts a review.
8. **Audit log**: press **Open audit log** in Setup. Finder opens `audit/`. Today's file has a start line and an end line per tool, with the right level and mode. A command with `Authorization: Bearer ...` shows `[redacted]`. `ls -l` on the file shows `-rw-------`.
9. **Existing user**: copy an old `settings.json` without `access` into the data folder. The app opens at Full.
10. **Hand-edited value**: set `"access": "root"` in `settings.json`. The app opens at Read-only.
11. Light and dark theme: the badge and the switch are readable in both.

## Files to Modify

- `scripts/access-spike.ts` (new, Step 1)
- `package.json` (Step 1b)
- `src/shared/access.ts` (new, Step 2)
- `src/main/chat/access.ts` (new, Step 3)
- `src/main/chat/agent-service.ts` (Step 4)
- `src/shared/ipc.ts` (Step 5)
- `src/main/store/settings-store.ts` (Step 5)
- `src/main/chat/session-manager.ts` (Steps 5 and 7)
- `src/main/ipc.ts` (Steps 5 and 7)
- `src/main/chat/chat-session.ts` (Steps 6 and 7)
- `src/main/store/audit-log.ts` (new, Step 7)
- `src/main/index.ts` (Step 7)
- `src/renderer/setup/Setup.tsx` (Step 8)
- `src/renderer/chat/Chat.tsx` (Step 8)
- `src/renderer/app/RepoPanes.tsx` (Step 8)
- `src/renderer/app/use-setup.ts` (Step 8)
- `src/renderer/app/AppScreen.tsx` (Steps 8 and 9)
- `src/renderer/app/use-session.ts` (Step 8)
- `src/renderer/styles.css` (Step 8)
- `src/renderer/github/GitHubPrs.tsx` (Step 9)
- `scripts/access-check.ts` (new, Step 10)
- `scripts/instruction-builder-check.ts` (Step 10)
- `scripts/sidebar-check.ts`, `scripts/custom-agents-check.ts`, `scripts/clickup-check.ts`, `scripts/github-check.ts`, `scripts/jira-check.ts` (Step 10)
- `docs/decisions.md`, `docs/architecture.md`, `docs/ipc-contract.md`, `docs/ai-service.md`, `docs/README.md`, `README.md` (Step 11)

## Implementation Order

1. Step 1 and Step 1b: the spike and the scripts. Run the spike now, because gate C decides one branch of Step 3.
2. Step 2: shared types.
3. Step 3: the policy.
4. Step 5: the setting, the schemas, `SettingsPatch`, and the manager and ipc changes.
5. Step 4: the agent service. It needs Steps 2, 3, and the `access` field on the settings.
6. Step 6: the chat session passes the level and the mode.
7. Step 7: the audit log module, its hook, the command, and the wiring in `index.ts`.
8. Step 8, then Step 9: the window. Step 8 can start once Step 5 is done, in parallel with Steps 6 and 7.
9. Step 10: the check script and the existing checks. Write the new check as soon as Step 3 is done and extend it as later steps land.
10. Step 11: documentation, last, with the spike results.

## Documentation Update

See Step 11. It adds D-28, marks D-12 as superseded, and updates the architecture, IPC contract, AI service, and README files.

## Open Questions

- **Does the SDK honor `sandboxOptions` and `.cursor/sandbox.json` in headless mode?** Step 1 measures it. It does not change this plan: read-only denies the shell either way. The answer decides whether a later version can let a read-only agent run sandboxed commands.
- **Does a `beforeShellExecution` hook block headless, and what does `ask` do?** Step 1 measures it. The result goes into D-28 and the README, so teams know whether hooks are a real second layer.
- **Does the `edit` tool name cover file creation and deletion?** Gate A and F in Step 1 answer this. If a file is still created at Read-only, add the missing tool names to `WRITE_TOOLS` and `BUILDER_DENIED` in `access.ts` and to the Step 10 table.
- **Should Review work at Edit?** This plan says no (`REVIEW_MIN_ACCESS = "full"`), because the review skill uses `gh`. If a later review skill avoids the shell, lower the constant. Nothing else changes.
