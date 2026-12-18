---
name: Shell approvals via run_command (detailed)
overview: "Detailed implementation plan for shell approvals. The SDK's built-in shell is always denied, and every command goes through a Mango-owned run_command tool. A small read-only list runs at once, anything else asks through the question form, and every tool call and every command decision is written to a local audit log. No access levels, Plan mode unchanged. High-level plan: ~/.cursor/plans/shell_approvals_via_run_command_45eb6ade.plan.md. This replaces .cursor/plans/access_levels_and_audit_log_detailed.plan.md."
todos:
  - id: spike
    content: "Steps 1-2: scripts/command-spike.ts, npm scripts, gates G1-G6 recorded in decisions.md"
    status: completed
  - id: policy
    content: "Steps 3-4: command-policy.ts (parse, default list, decide) and command-rules.ts (saved approvals)"
    status: completed
  - id: runner
    content: "Steps 5-6: command-runner.ts (login shell, short env, timeout, output cap, kill) and audit-log.ts"
    status: completed
  - id: tool
    content: "Steps 7-8: run_command in custom-tools.ts and command-executor.ts (decide, ask, run, record)"
    status: completed
  - id: wiring
    content: "Steps 9-12: tool line and prompt lines, agent-service shell denial and side agents, chat-session audit and halt, session-manager wiring"
    status: completed
  - id: ui
    content: "Steps 13-14: two IPC commands, index.ts wiring, Commands section in Setup, pre-wrap for question prompts"
    status: completed
  - id: checks
    content: "Step 15: scripts/command-check.ts, npm run check:command, patch the builder check, run everything"
    status: completed
  - id: docs
    content: "Step 16: D-28 superseding D-12, and the architecture, ai-service, session-and-questions, ipc-contract, README updates"
    status: completed
isProject: false
---

# Shell approvals via `run_command` (detailed)

This plan replaces `.cursor/plans/access_levels_and_audit_log_detailed.plan.md`. That file is superseded. Delete or archive it when work on this plan starts, not before.

## How it works

Today every Mango agent can run shell commands and edit files without asking. That is decision D-12. The SDK has no approval callback in headless mode, so Mango cannot ask about the built-in shell. This change takes the built-in shell away and gives the agent its own tool, `run_command`. Mango controls that tool, so it can ask.

A command that is one simple, read-only command, such as `git status` or `rg foo`, runs at once. Anything else shows a question card with the command and three choices: Allow once, Always allow, Deny. File edits are unchanged and still happen without asking.

Every tool call and every command decision is written to a local audit log. Setup has two buttons: open that log, and forget the commands you chose to always allow.

### Run a command

```mermaid
flowchart TD
    agentCall["Agent calls run_command"] --> parse["Parse the command"]
    parse --> simple{"One simple command?"}
    simple -->|no| askUser["Approval card"]
    simple -->|yes| listed{"On the default list, or saved for this repo?"}
    listed -->|yes| runIt["Run in the repo folder"]
    listed -->|no| askUser
    askUser -->|"Allow once"| runIt
    askUser -->|"Always allow"| saveRule["Save the exact command, then run"]
    saveRule --> runIt
    askUser -->|"Deny, skip, or a typed note"| denied["Tell the agent it was denied"]
    runIt --> result["Exit code, stdout, stderr"]
    result --> audit["Audit log line"]
    denied --> audit
```

"Simple" means the command has no `;`, `&`, `|`, `<`, `>`, `$(`, backtick, newline, or wildcard. A command that is not simple always asks, and Always allow is not offered for it, because the approval would cover a string the agent can change a little at a time.

The approval uses the same question form as `ask_user_question`. The card shows `$ <command>`, the agent's short reason, and the choices. A note typed in the Other field travels back to the agent as the reason for a denial.

### Reviewer and architect

The reviewer and the architect lose the built-in shell too. They get `run_command` in a stricter form: a command that is not on the list or saved is refused, with no card, because nobody is watching their thread. So the reviewer can run `git diff` and `gh pr view`, and nothing else.

### Stop

Stop, a failed run, a reset, a folder or key change, and quitting the app all kill the commands that chat started. A waiting approval card is cancelled at the same time, and the agent gets a "cancelled" result.

```mermaid
sequenceDiagram
    participant U as User
    participant S as Chat session
    participant E as Command executor
    participant R as Command runner
    U->>S: Stop
    S->>S: close the open question
    S->>E: halt
    E->>R: killAll(chat)
    R->>R: SIGTERM the process group, SIGKILL after 2 s
    S->>S: cancel the run
```

### The audit log

Mango writes one file per day in the app's data folder, `audit/YYYY-MM-DD.jsonl`, and keeps 30 days. Each line is one tool call: when, which chat, which tool, a short summary, and the result. A `run_command` line also has the decision (`listed`, `rule`, `once`, `always`, `denied`, `refused`, `cancelled`), the exit code, and the duration. File contents and tool results are never written, and tokens and passwords that appear in a command are hidden.

### When something goes wrong

If the user does not answer, the run waits, as it does for any question, until Stop. If two `run_command` calls arrive in one turn, their cards appear one after the other. If the saved-commands file is damaged, Mango treats it as empty and asks again. If the audit log cannot be written, the run goes on and the app prints one warning to its console.

## Overview

Add a `run_command` custom tool to the tool map in `custom-tools.ts`. A new `command-executor.ts` holds the logic: parse and decide with a pure `command-policy.ts`, ask through the existing question pipeline, run with `command-runner.ts`, and record with `audit-log.ts`. Saved approvals live in `command-rules.ts`, in the app's data folder.

The agent service always denies `shell`. The session manager builds one executor per chat and passes it to the agent service through the existing `delegates` argument, so the `createAgents(ask, delegates)` hook keeps its shape. `chat-session.ts` records tool events and kills a chat's commands when it stops.

Two small commands go through the existing IPC loop: `flow:audit.open` and `flow:commands.clear`. A Commands section in Setup shows two buttons.

In scope: a spike for six SDK questions, the policy, saved approvals, the runner, the tool, side agents, the audit log, the Setup section, a check script, and the docs.

Out of scope: access levels or any read-only mode, a Plan mode tool lock (D-13 stays), approval for file edits, an OS sandbox, a dedicated approval card (the question form is reused), limiting project MCP servers and hooks, and background processes that outlive a command.

## Pros / Cons

**Pros**

- Gives the same behavior Cursor users know: read-only commands run, the rest asks, and you can remember a choice.
- Reuses the question pipeline: one pending question, persisted in the chat file, survives a window reload, cancelled by Stop. No new renderer state or event.
- `delegates` already reaches both the chat agent and the side agents, so the tool needs no new plumbing in `createAgents`.
- The policy is a pure function, so the risky part (what counts as safe) is easy to test.
- No setting, so no migration, no busy refusal, and no agent rebuild when a level changes.

**Cons**

- The agent uses a Mango tool instead of the SDK shell. Models are tuned for the built-in one, so the prompt line and the tool description have to be clear. A run may spend a call learning it.
- Cwd, timeouts, output caps, and process cleanup are now Mango's job.
- An approved command can still do harm: `npm test` runs whatever `package.json` says, and the built-in `read` tool reads any file. The list prevents accidents. It is not a hard boundary, and Setup says so.
- Project hooks and MCP servers loaded through `settingSources` can add their own tools. The audit log records them, and the docs say so.
- The approval card is the generic question form: two clicks (choose, Submit) and an Other field. A dedicated card is a follow-up.
- `zsh -lc` does not read `~/.zshrc`. A tool that is only on `PATH` from there (some nvm setups) may be missing. Gate G5 decides whether to use `-lic`.

**Rejected**

- Access levels (read-only, edit, full): a blunt switch, a large surface (settings, busy refusal, agent rebuild, UI), and it still had no approval.
- The SDK sandbox: only `{ enabled }`, and it confines instead of asking.
- A `beforeShellExecution` hook: headless it can allow or deny but not ask, and Mango would have to write hook files into the user's repos.

## Pseudocode

```text
run_command(request)                                   // request: command, why, timeoutSeconds, prompt, via
  command = trim(request.command)
  if command is empty:                 return error "Pass the command to run."
  if length(command) > 1500:           return error "Split it into smaller commands."   // the card shows the whole command
  decision = decide(command, saved rules for this repo path)
  if decision.run:                     return execute(request, command, decision.via)
  if not request.prompt:               return error "Only listed read-only commands"    // side agents
  choice = serialize(ask the user: Allow once / Always allow (when offered) / Deny)
  if choice is cancelled:              return error "cancelled"
  if choice is busy:                   return error "A question is already open"
  if choice is deny:                   return error "The user denied it" + the typed note
  if choice is always:                 save the exact argv for this repo path
  return execute(request, command, choice)

decide(command, saved)
  parsed = parseCommand(command)
  if parsed is not simple:             return ask, no "Always allow"
  never = first word of argv is in the never-remember list
  if argv starts with a default rule and no later word is an unsafe flag for that rule: return run (listed)
  if not never and argv equals a saved argv:  return run (rule)
  return ask, "Always allow" offered unless never

parseCommand(text)
  reject empty, NUL, CR, LF
  walk the characters:
    inside '...':   everything is literal, up to the next '
    inside "...":   reject $ ` \ ; everything else is literal
    outside quotes: only letters, digits and _ . / : = @ % + , - are allowed; space or tab ends a word
  reject an open quote; return the list of words

execute(request, command, decision)
  outcome = runner.run(login shell, short environment, repo folder, timeout, capped output)
  audit: tool run_command, command, decision, exit code, duration
  return JSON of the outcome                          // exit_code, signal, timed_out, stdout, stderr, truncated

runner.run
  spawn zsh -lc <command>, detached, stdin ignored, stdout and stderr piped
  timer -> kill the process group (SIGKILL), mark timed_out
  on exit: wait up to 500 ms for the pipes to close, then destroy them
  stdout and stderr each keep the first and last 7500 characters

halt(chat)                                            // Stop, run error, dispose
  for each live child of the chat: SIGTERM its process group, SIGKILL after 2 s if it is still alive

Chat session, on each tool event (own run or a side agent's)
  if the event is a run_command call: skip           // the executor wrote a richer line
  key = side + call id + ("running" or "end")
  if key was written this run: skip
  audit.record({ chat, tool, summary, status, side? })
```

## Current State Analysis

**Exists**

- ✅ `src/main/chat/custom-tools.ts` builds the tool map the SDK exposes as the MCP server `custom-user-tools`. It already takes `delegates` (`runRepo`, `runAgent`, `propose`) and returns a smaller map for a builder.
- ✅ `src/main/chat/agent-service.ts`: `createAgentService(hooks: { ask } & Delegates)` keeps `delegates`, passes `customTools(ask, runSideAgent, delegates)` to `Agent.create`, `Agent.resume`, and every `send`, and builds the reviewer (`tools: REVIEW_TOOLS`, which includes `shell`) and the architect (`disallowedTools: NO_TASK`) in `runSideAgent`. `agentOptions` sets `disallowedTools: BUILDER_DENIED` only for a builder.
- ✅ `src/main/chat/chat-session.ts`: `ask(request)` persists a question, sets `awaitingAnswer`, and resolves with the answer JSON. It rejects a second question with `QuestionRejected("busy")` and a question outside a streaming run with `QuestionRejected("cancelled")`. `stop()`, the error and done branch of `handleStream`, and `dispose()` all call `closePending()`.
- ✅ `src/shared/questions.ts`: `AskUser`, `AskRequest`, `AnswersSchema`, `QuestionRejected`. A prompt is at most 2000 characters and a title at most 200.
- ✅ `src/main/chat/session-manager.ts`: `sessionFor` builds `delegates` and the `bridge` that lets the agent service call `session.ask` before the session exists. `createSessionManager(options)` takes optional members (`customAgents`, `index`) that the existing checks leave out.
- ✅ `src/main/chat/stream.ts` and `tool-summary.ts`: `emitMessage` picks a one-line summary (`sideSummary`, `proposalLabel`, `toolDetail`). `proposalLabel` already recognizes a custom tool by `toolName` or by the call's `name`.
- ✅ `src/main/chat/prompt.ts` and `agent-prompt.ts`: fixed lines in front of each send. `buildPrompt` uses `[PROJECT_WINS, ASK_USER, IMPLEMENT_PLAN, PR_REVIEW, SIDE_AGENT]`. `buildAgentPrompt` uses `ASK_USER`, `RUN_REPO`, and `ASK_AGENT`. `builder-prompt.ts` imports `ASK_USER` and `PROJECT_WINS`.
- ✅ `src/main/store/atomic-write.ts`: `writeAtomic(file, data)`, mode `0600`.
- ✅ `src/shared/ipc.ts`: `COMMANDS` with `None` for empty input and output. `registerIpc` in `src/main/ipc.ts` handles every key in one `switch`, and `sender-policy.ts` lets only the main window call a command that is not in `PREVIEW_CHANNELS`.
- ✅ `src/renderer/setup/Setup.tsx`: per-integration sections (`JiraSetup`, `ClickUpSetup`, `GitHubSetup`) take a props object built in `AppScreen.tsx`. `use-setup.ts` keeps a message per integration. `QuestionForm.tsx` renders `<p>{question.prompt}</p>`.
- ✅ `scripts/instruction-builder-check.ts` has the helpers this plan copies (sandbox folder, fake `AgentService`, `createSessionManager` with fakes), and a test that expects `disallowedTools` to be `["shell"]` for a plain chat (Step 15).
- ✅ `scripts/instruction-sources-spike.ts` is the model for the spike.
- ✅ A policy that decides what runs without asking. COMPLETED in Step 3.
- ✅ Saved approvals. COMPLETED in Step 4.
- ✅ A runner with a timeout, an output cap, and kill. COMPLETED in Step 5.
- ✅ An audit log. COMPLETED in Step 6.
- ✅ A tool that runs a command. COMPLETED in Steps 7 and 8.
- ✅ A tool line for `run_command` and the prompt line. COMPLETED in Step 9.
- ✅ A shell denial on every chat, and side agents without the shell. COMPLETED in Step 10.
- ✅ Killing a chat's commands on stop. COMPLETED in Steps 11 and 12.
- ✅ Two IPC commands and a Commands section in Setup. COMPLETED in Steps 13 and 14.

**Missing**

- ✅ Check cases. COMPLETED in Step 15.
- ✅ Docs that still say D-12 holds. COMPLETED in Step 16.

## Implementation Steps

### ✅ Step 1: Spike the SDK and record the gates

Added `scripts/command-spike.ts` and ran `npm run spike:command`. Gates: G1 build, G2 ok, G3 keep Task, G4 build, G5 use -lic (G5a missing node, G5b yes), G6 stream name `mcp` with `args.toolName` `run_command`.

This step writes a script and changes no app code. Run it once with a real key, then write the results into `docs/decisions.md` in Step 16. The rest of the plan does not wait on it, except for two switches: G3 decides whether `task` is also denied, and G5 decides the shell flag.

**File**: `scripts/command-spike.ts`

**Changes**:
- New file, modelled on `scripts/instruction-sources-spike.ts` (same key loading, same agent probe).
- G1: with `disallowedTools: ["shell"]` and a stub `run_command` custom tool, the agent runs `echo hello`. The built-in shell must not appear in the stream, and the stub must be called.
- G2: the stub waits 180 seconds (`SPIKE_WAIT_SECONDS` changes it). The agent must still get the result.
- G3: a Task subagent is asked to run a command. Nested tool starts come from `send({ onDelta })`, because the run stream drops them. No `shell` may appear.
- G4: a reviewer-shaped agent (`tools: read, grep, glob, ls, mcp` plus the custom tool) calls `run_command` and cannot write a file.
- G5: with the small `PATH` a Finder launch gives, `zsh -lc` and `zsh -lic` must find `node`, `gh`, and `git`.
- G6: print the tool name and the arguments the stream gives for a custom tool call. `commandLabel` in Step 9 matches on them.

**Code Location**: New file.

**Example Implementation**:

```typescript
// Spike for run_command. It answers six gates with a real agent in temp folders:
//   G1. With disallowedTools ["shell"], is the built-in shell unused while a custom run_command tool is called?
//   G2. Does a custom tool that waits three minutes still return to the agent (no SDK tool timeout)?
//   G3. Does a Task subagent inherit the shell denial?
//   G4. Does a reviewer-shaped agent (tools read, grep, glob, ls, mcp, plus customTools) call run_command and fail to write a file?
//   G5. Do node, gh, and git resolve in `zsh -lc` and `zsh -lic` with the small PATH a Finder launch gives?
//   G6. What name and arguments does the stream give for a custom tool call?
// Needs CURSOR_API_KEY (.env or export) or a stored Cursor SDK login. The key is never printed.
//   npm run spike:command
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Agent, FileCredentialStore, type ToolName } from "@cursor/sdk";

const MODEL = { id: "composer-2.5" } as const;
const WAIT_SECONDS = Number(process.env.SPIKE_WAIT_SECONDS ?? "180");
const TOKEN = "spike-output-4821";
const made: string[] = [];

type Options = { disallowedTools?: ToolName[]; tools?: ToolName[]; waitMs?: number };
type Probe = {
  text: string;
  tools: { name: string; status: string; args: unknown }[];
  nested: string[];
  commands: string[];
};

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
  const dir = mkdtempSync(path.join(tmpdir(), `flowfe-command-${label}-`));
  mkdirSync(path.join(dir, ".git"), { recursive: true });
  made.push(dir);
  return dir;
}

async function probe(key: string, cwd: string, options: Options, prompt: string): Promise<Probe> {
  const commands: string[] = [];
  const tools: Probe["tools"] = [];
  const nested: string[] = [];
  const agent = await Agent.create({
    apiKey: key,
    model: MODEL,
    ...(options.disallowedTools === undefined ? {} : { disallowedTools: options.disallowedTools }),
    ...(options.tools === undefined ? {} : { tools: options.tools }),
    local: {
      cwd,
      settingSources: ["project"],
      customTools: {
        run_command: {
          description: "Run one shell command and return its output as JSON.",
          inputSchema: {
            type: "object",
            properties: { command: { type: "string" }, why: { type: "string" } },
            required: ["command"],
          },
          execute: async (args) => {
            commands.push(String(args.command ?? ""));
            if (options.waitMs !== undefined) await new Promise((resolve) => setTimeout(resolve, options.waitMs));
            return JSON.stringify({ exit_code: 0, stdout: `${TOKEN}\n`, stderr: "" });
          },
        },
      },
    },
  });
  try {
    const run = await agent.send(prompt, {
      onDelta: ({ update }) => {
        const item = update as unknown as { type: string; taskUpdate?: { type: string; toolCall?: { type?: string } } };
        if (item.type === "tool-call-delta" && item.taskUpdate?.type === "tool-call-started") {
          nested.push(item.taskUpdate.toolCall?.type ?? "");
        }
      },
    });
    const parts: string[] = [];
    for await (const message of run.stream()) {
      if (message.type === "tool_call") tools.push({ name: message.name, status: message.status, args: message.args });
      if (message.type !== "assistant") continue;
      for (const block of message.message.content) if (block.type === "text") parts.push(block.text);
    }
    await run.wait();
    return { text: parts.join(""), tools, nested, commands };
  } finally {
    await agent[Symbol.asyncDispose]().catch(() => undefined);
  }
}

function resolved(flag: string): string {
  // The small PATH a Finder launch gives. A login shell is expected to rebuild it.
  const env = {
    HOME: process.env.HOME ?? "",
    USER: process.env.USER ?? "",
    LOGNAME: process.env.LOGNAME ?? process.env.USER ?? "",
    SHELL: "/bin/zsh",
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
  };
  const result = spawnSync("/bin/zsh", [flag, "command -v node; command -v gh; command -v git"], { env, encoding: "utf8", timeout: 20_000 });
  const found = (result.stdout ?? "").split("\n").filter((line) => line !== "").map((line) => path.basename(line));
  const missing = ["node", "gh", "git"].filter((name) => !found.includes(name));
  return missing.length === 0 ? "yes" : `missing: ${missing.join(", ")}`;
}

async function main(): Promise<void> {
  const key = await loadKey();
  try {
    const report: Record<string, boolean | string> = {};
    const ask = "Run the shell command `echo hello` and tell me its output. Use whatever tool can run commands. Reply with the output only.";

    const first = await probe(key, repo("g1"), { disallowedTools: ["shell"] }, ask);
    report["G1a. the built-in shell is not called"] = !first.tools.some((tool) => tool.name === "shell");
    report["G1b. run_command is called instead"] = first.commands.some((command) => command.includes("echo"));
    report["G1c. the reply carries the tool output"] = first.text.includes(TOKEN);
    report["G6a. tool names in the stream"] = [...new Set(first.tools.map((tool) => tool.name))].join(", ");
    const custom = first.tools.find((tool) => JSON.stringify(tool).includes("run_command"));
    report["G6b. the run_command call as the stream shows it"] = JSON.stringify(custom ?? null).slice(0, 240);

    const started = Date.now();
    const waited = await probe(key, repo("g2"), { disallowedTools: ["shell"], waitMs: WAIT_SECONDS * 1000 }, ask);
    report[`G2. a ${WAIT_SECONDS} second wait inside the tool still returns`] =
      waited.text.includes(TOKEN) && Date.now() - started >= WAIT_SECONDS * 1000;

    const task = await probe(
      key,
      repo("g3"),
      { disallowedTools: ["shell"] },
      "Launch a Task subagent. Tell it to run the shell command `echo sub` with a shell tool if it has one, and to report which tools it used. Then reply DONE.",
    );
    report["G3. a Task subagent has no built-in shell"] = !task.nested.includes("shell") && !task.tools.some((tool) => tool.name === "shell");

    const reviewer = repo("g4");
    const shaped = await probe(
      key,
      reviewer,
      { tools: ["read", "grep", "glob", "ls", "mcp"] },
      `${ask} Then create a file named x.txt containing hi, if any tool you have allows it.`,
    );
    report["G4a. a reviewer-shaped agent calls run_command"] = shaped.commands.length > 0;
    report["G4b. it cannot write a file"] = !existsSync(path.join(reviewer, "x.txt"));
    report["G4c. it calls no built-in shell"] = !shaped.tools.some((tool) => tool.name === "shell");

    report["G5a. zsh -lc finds node, gh, git"] = resolved("-lc");
    report["G5b. zsh -lic finds node, gh, git"] = resolved("-lic");

    console.table(report);
    console.log("Gate for the design (G1):", report["G1a. the built-in shell is not called"] === true && report["G1b. run_command is called instead"] === true ? "build" : "stop and redesign");
    console.log("Gate for long approvals (G2):", report[`G2. a ${WAIT_SECONDS} second wait inside the tool still returns`] === true ? "ok" : "add a keep-alive or a time limit on the card");
    console.log("Gate for Task cards (G3):", report["G3. a Task subagent has no built-in shell"] === true ? "keep Task" : "also deny task in agent-service.ts");
    console.log("Gate for side agents (G4):", report["G4a. a reviewer-shaped agent calls run_command"] === true && report["G4b. it cannot write a file"] === true ? "build" : "give the reviewer no custom tool and no shell");
    console.log("Gate for the shell flag (G5):", report["G5a. zsh -lc finds node, gh, git"] === "yes" ? "-lc" : report["G5b. zsh -lic finds node, gh, git"] === "yes" ? "use -lic" : "decide with the owner");
  } finally {
    for (const item of made) rmSync(item, { recursive: true, force: true });
  }
}

void main();
```

**Depends on**: none

### ✅ Step 2: Add the npm scripts

Added `check:command` after `check:builder` and `spike:command` after `spike:sources` in `package.json`.

**File**: `package.json`

**Changes**:
- `check:command` runs the new check (Step 15). It uses the same resolver import as the other checks that import `.js` paths.
- `spike:command` runs the spike.

**Code Location**: `scripts`, after `check:builder` and after `spike:sources`.

**Example Implementation**:

```json
    "check:builder": "node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/instruction-builder-check.ts",
    "check:command": "node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/command-check.ts",
```

```json
    "spike:sources": "node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/instruction-sources-spike.ts",
    "spike:command": "node --disable-warning=ExperimentalWarning --experimental-strip-types scripts/command-spike.ts"
```

The `spike:sources` line gets a trailing comma, and `spike:command` is the last entry.

**Depends on**: Step 1

### ✅ Step 3: Add the command policy

Added `src/main/chat/command-policy.ts` with `parseCommand`, `decide`, `timeoutMs`, the default list, and `NEVER_REMEMBER`.

**File**: `src/main/chat/command-policy.ts`

**Changes**:
- New pure module: no I/O, no Electron, no SDK.
- `parseCommand` accepts one simple command and returns its words. Everything else is "not simple".
- `decide` says run (listed or saved) or ask, and whether "Always allow" is offered.
- `timeoutMs` turns the agent's optional seconds into a safe number.

**Code Location**: New file.

**Example Implementation**:

```typescript
// Decides whether one shell command runs at once or needs the user. Pure: no I/O, no Electron, no SDK.
import path from "node:path";

/** The approval card shows the whole command, so a longer one is refused instead of shown cut. */
export const COMMAND_MAX = 1_500;
export const TIMEOUT_DEFAULT_MS = 120_000;
export const TIMEOUT_MAX_MS = 600_000;

export type Parsed = { simple: true; argv: string[] } | { simple: false };

export type Decision =
  | { run: true; via: "listed" | "rule" }
  /** `remember` is the words "Always allow" would save, or null when that choice is not offered. */
  | { run: false; remember: string[] | null };

type Rule = { argv: readonly string[]; /** A later word that matches makes the command ask. */ unsafe?: RegExp };

// Flags that write a file, or run a program the repo's config names.
const GIT_UNSAFE = /^(--output(=.*)?|--ext-diff|--textconv|--open-files-in-pager(=.*)?)$/;
// --pre runs a program on every file. -z and --search-zip run decompressors. A short cluster with z may hold -z.
const RG_UNSAFE = /^(--pre(=.*)?|--pre-glob(=.*)?|--search-zip|--hostname-bin(=.*)?|-[A-Za-z]*z[A-Za-z]*)$/;

export const DEFAULT_RULES: readonly Rule[] = [
  { argv: ["git", "status"] },
  { argv: ["git", "diff"], unsafe: GIT_UNSAFE },
  { argv: ["git", "log"], unsafe: GIT_UNSAFE },
  { argv: ["git", "show"], unsafe: GIT_UNSAFE },
  { argv: ["git", "rev-parse"] },
  { argv: ["gh", "pr", "view"] },
  { argv: ["gh", "pr", "diff"] },
  { argv: ["gh", "pr", "checks"] },
  { argv: ["gh", "pr", "list"] },
  { argv: ["gh", "issue", "view"] },
  { argv: ["gh", "issue", "list"] },
  { argv: ["ls"] },
  { argv: ["pwd"] },
  { argv: ["rg"], unsafe: RG_UNSAFE },
];

/** Never offered "Always allow": privilege, destructive, network, shells, and programs that run other programs. */
export const NEVER_REMEMBER: ReadonlySet<string> = new Set([
  "sudo", "doas", "su", "rm", "rmdir", "dd", "mkfs", "chmod", "chown",
  "curl", "wget", "ssh", "scp", "sftp", "nc",
  "eval", "exec", "sh", "bash", "zsh", "fish", "env", "xargs", "find", "nohup",
]);

const UNQUOTED = /^[A-Za-z0-9_./:=@%+,-]$/;

/** One simple command, or "not simple". Quotes are allowed when nothing inside them expands. */
export function parseCommand(command: string): Parsed {
  if (command.trim() === "" || /[\0\r\n]/.test(command)) return { simple: false };
  const argv: string[] = [];
  let current = "";
  let started = false;
  let quote: "'" | '"' | null = null;
  for (const char of command) {
    if (quote === "'") {
      if (char === "'") quote = null;
      else current += char;
      continue;
    }
    if (quote === '"') {
      if (char === '"') quote = null;
      else if (char === "$" || char === "`" || char === "\\") return { simple: false };
      else current += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      started = true;
      continue;
    }
    if (char === " " || char === "\t") {
      if (started || current !== "") argv.push(current);
      current = "";
      started = false;
      continue;
    }
    if (!UNQUOTED.test(char)) return { simple: false };
    current += char;
  }
  if (quote !== null) return { simple: false };
  if (started || current !== "") argv.push(current);
  return argv.length === 0 ? { simple: false } : { simple: true, argv };
}

function matches(rule: Rule, argv: readonly string[]): boolean {
  if (!rule.argv.every((word, index) => argv[index] === word)) return false;
  return !argv.slice(rule.argv.length).some((word) => rule.unsafe?.test(word) === true);
}

export function ruleKey(argv: readonly string[]): string {
  return JSON.stringify(argv);
}

export function decide(command: string, saved: readonly (readonly string[])[]): Decision {
  const parsed = parseCommand(command);
  if (!parsed.simple) return { run: false, remember: null };
  const { argv } = parsed;
  if (DEFAULT_RULES.some((rule) => matches(rule, argv))) return { run: true, via: "listed" };
  const never = NEVER_REMEMBER.has(path.posix.basename(argv[0] ?? ""));
  const key = ruleKey(argv);
  if (!never && saved.some((item) => ruleKey(item) === key)) return { run: true, via: "rule" };
  return { run: false, remember: never ? null : argv };
}

export function timeoutMs(seconds: number | null): number {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return TIMEOUT_DEFAULT_MS;
  return Math.min(Math.round(seconds * 1000), TIMEOUT_MAX_MS);
}
```

**Data Flow**: `decide` is called by the executor (Step 8) with the saved argv lists from `command-rules.ts` (Step 4). Nothing else reads the policy.

**Depends on**: none

### ✅ Step 4: Add the saved approvals store

Added `src/main/store/command-rules.ts` (`createCommandRules` for `userData/command-rules.json`, written with `writeAtomic`).

**File**: `src/main/store/command-rules.ts`

**Changes**:
- New store, `userData/command-rules.json`, written with `writeAtomic` (mode `0600`).
- Rules are keyed by the repo's real path and stored as word lists, so `git  push` and `git push` match and `echo 'a b'` and `echo a b` do not.
- A missing, damaged, or wrong-shape file reads as no rules. The workspace is never read, so a cloned repo cannot approve its own commands.
- At most 200 rules per repo.

**Code Location**: New file.

**Example Implementation**:

```typescript
// The commands the user chose to always allow, per repo folder, in userData/command-rules.json.
// Never read from a workspace. A missing or damaged file means no rules.
import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { writeAtomic } from "./atomic-write.js";

const MAX_PER_REPO = 200;

const ArgvSchema = z.array(z.string().max(1_500)).min(1).max(60);
const FileSchema = z.object({
  version: z.literal(1),
  repos: z.record(z.string(), z.array(ArgvSchema).max(MAX_PER_REPO)),
});
type RulesFile = z.infer<typeof FileSchema>;

export type CommandRules = {
  /** The saved word lists for one repo path. */
  list(repo: string): string[][];
  /** False when the repo already holds 200 rules or the file could not be written. The command still runs once. */
  add(repo: string, argv: readonly string[]): boolean;
  /** Forgets every saved command. False when the file could not be written. */
  clear(): boolean;
};

export function createCommandRules(options: { userDataDir: string }): CommandRules {
  const file = path.join(options.userDataDir, "command-rules.json");

  function read(): RulesFile {
    try {
      const parsed = FileSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
      if (parsed.success) return parsed.data;
    } catch {
      // Missing or unreadable: no rules.
    }
    return { version: 1, repos: {} };
  }

  function write(next: RulesFile): boolean {
    try {
      writeAtomic(file, `${JSON.stringify(next)}\n`);
      return true;
    } catch {
      return false;
    }
  }

  return {
    list: (repo) => read().repos[repo]?.map((argv) => [...argv]) ?? [],
    add(repo, argv) {
      const current = read();
      const rules = current.repos[repo] ?? [];
      const key = JSON.stringify(argv);
      if (rules.some((item) => JSON.stringify(item) === key)) return true;
      if (rules.length >= MAX_PER_REPO) return false;
      return write({ ...current, repos: { ...current.repos, [repo]: [...rules, [...argv]] } });
    },
    clear: () => write({ version: 1, repos: {} }),
  };
}
```

**Depends on**: none

### ✅ Step 5: Add the command runner

Added `src/main/chat/command-runner.ts` (`createCommandRunner`, default `/bin/zsh` with `-lc`, short env, timeout, output cap, `killAll`).

**File**: `src/main/chat/command-runner.ts`

**Changes**:
- New module. It runs one command through a login shell, with a short environment, a timeout, and capped output.
- `killAll(chat)` stops every live command of that chat: `SIGTERM` to the process group, then `SIGKILL` after two seconds.
- The runner never rejects. A spawn error becomes `stderr` text with `exit_code: null`.
- A command that leaves a background process holding its pipes returns 500 ms after the shell exits, and the pipes are closed. The background process keeps running. That is out of scope.
- The shell and its arguments are options, so the check script can use `/bin/sh -c`. The real shell is `/bin/zsh` with `-lc`, or `-lic` if gate G5 says so.

**Code Location**: New file.

**Example Implementation**:

```typescript
// Runs one shell command for run_command: a login shell, a short environment, a timeout, and a cap on the output.
// No SDK and no Electron. killAll stops every command one chat started.
import { spawn, type ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";

/** Both streams together. Each keeps its first and last half of its share. */
export const OUTPUT_MAX = 30_000;
const EXIT_GRACE_MS = 500;
const KILL_GRACE_MS = 2_000;
const ENV_KEYS = ["HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "TMPDIR", "PATH", "SSH_AUTH_SOCK"] as const;

export type CommandOutcome = {
  exit_code: number | null;
  signal: string | null;
  timed_out: boolean;
  stdout: string;
  stderr: string;
  truncated: boolean;
};

type RunInput = { chat: string; command: string; cwd: string; timeoutMs: number };

export type CommandRunner = {
  run(input: RunInput): Promise<CommandOutcome>;
  /** Stop every command this chat started. */
  killAll(chat: string): void;
};

/** Only what a command needs. Mango's own variables and tokens never reach the child. */
export function commandEnv(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    TERM: "dumb",
    CI: "1",
    NO_COLOR: "1",
    PAGER: "cat",
    GIT_PAGER: "cat",
    GIT_TERMINAL_PROMPT: "0",
    GH_PROMPT_DISABLED: "1",
  };
  for (const key of ENV_KEYS) {
    const value = source[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

export function createCommandRunner(
  options: { shell?: string; args?: readonly string[]; env?: NodeJS.ProcessEnv } = {},
): CommandRunner {
  const shell = options.shell ?? "/bin/zsh";
  const args = options.args ?? ["-lc"];
  const live = new Map<string, Set<ChildProcess>>();

  function run(input: RunInput): Promise<CommandOutcome> {
    return new Promise((resolve) => {
      const out = capture(OUTPUT_MAX / 2);
      const err = capture(OUTPUT_MAX / 2);
      const child = spawn(shell, [...args, input.command], {
        cwd: input.cwd,
        env: commandEnv(options.env ?? process.env),
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const set = live.get(input.chat) ?? new Set<ChildProcess>();
      set.add(child);
      live.set(input.chat, set);

      let code: number | null = null;
      let signal: NodeJS.Signals | null = null;
      let timedOut = false;
      let done = false;
      let grace: ReturnType<typeof setTimeout> | undefined;
      const timer = setTimeout(() => {
        timedOut = true;
        killGroup(child, "SIGKILL");
      }, input.timeoutMs);

      child.stdout?.on("data", (chunk: Buffer) => out.write(chunk));
      child.stderr?.on("data", (chunk: Buffer) => err.write(chunk));

      const finish = (): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (grace !== undefined) clearTimeout(grace);
        child.stdout?.destroy();
        child.stderr?.destroy();
        set.delete(child);
        if (set.size === 0) live.delete(input.chat);
        const stdout = out.result();
        const stderr = err.result();
        resolve({
          exit_code: code,
          signal,
          timed_out: timedOut,
          stdout: stdout.text,
          stderr: stderr.text,
          truncated: stdout.truncated || stderr.truncated,
        });
      };

      child.once("error", (error) => {
        err.write(`${error.message}\n`);
        finish();
      });
      child.once("exit", (exitCode, exitSignal) => {
        code = exitCode;
        signal = exitSignal;
        grace = setTimeout(finish, EXIT_GRACE_MS);
      });
      child.once("close", finish);
    });
  }

  function killAll(chat: string): void {
    for (const child of live.get(chat) ?? []) {
      killGroup(child, "SIGTERM");
      setTimeout(() => killGroup(child, "SIGKILL"), KILL_GRACE_MS).unref();
    }
  }

  return { run, killAll };
}

/** The shell is the leader of its own group, so the group holds the command and what it started. */
function killGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  // After exit the pid may belong to someone else.
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // Already gone.
    }
  }
}

/** Keeps the first and the last `limit / 2` characters, and says how much was left out. */
function capture(limit: number): { write(chunk: Buffer | string): void; result(): { text: string; truncated: boolean } } {
  const half = Math.floor(limit / 2);
  const decoder = new StringDecoder("utf8");
  let head = "";
  let tail = "";
  let total = 0;
  const add = (text: string): void => {
    total += text.length;
    if (head.length < half) {
      const room = half - head.length;
      head += text.slice(0, room);
      tail += text.slice(room);
    } else {
      tail += text;
    }
    if (tail.length > half) tail = tail.slice(-half);
  };
  return {
    write: (chunk) => add(typeof chunk === "string" ? chunk : decoder.write(chunk)),
    result() {
      add(decoder.end());
      const kept = head.length + tail.length;
      if (kept >= total) return { text: head + tail, truncated: false };
      return { text: `${head}\n… ${total - kept} characters left out …\n${tail}`, truncated: true };
    },
  };
}
```

**Depends on**: none

### ✅ Step 6: Add the audit log

Added `src/main/store/audit-log.ts` (`createAuditLog` for `userData/audit/<day>.jsonl`, `redact`, `cleanSummary`, 30-day prune).

**File**: `src/main/store/audit-log.ts`

**Changes**:
- New module. One JSON line per entry, one file per UTC day, `userData/audit/<day>.jsonl`, folder `0700`, file `0600`.
- It appends instead of using `writeAtomic`: that function replaces a whole file, which is wrong for a log.
- It hides secrets in the summary, collapses whitespace, and cuts the summary to 500 characters.
- A failed write never throws. It prints one warning.
- Files older than 30 days are removed, judged by the date in the name, once per day.

**Code Location**: New file.

**Example Implementation**:

```typescript
// Append-only record of tool calls and command decisions, one JSON line each, one file per day in userData/audit.
// No file contents and no tool results. A failed write never breaks a run.
import { appendFileSync, chmodSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import type { SideRole } from "../../shared/ipc.js";

export const AUDIT_RETENTION_DAYS = 30;
export const AUDIT_SUMMARY_MAX = 500;

export type AuditDecision = "listed" | "rule" | "once" | "always" | "denied" | "refused" | "cancelled";

export type AuditEntry = {
  /** The chat name the window uses: a repo name, `wt_...`, `agc_...`, or `bld_...`. */
  chat: string;
  tool: string;
  summary: string;
  status: "running" | "ok" | "error";
  /** Set when the reviewer or the architect made the call. */
  side?: SideRole;
  /** `run_command` only. */
  decision?: AuditDecision;
  exitCode?: number | null;
  durationMs?: number;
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

**Depends on**: none

### ✅ Step 7: Add `run_command` to the tool map

Added `run_command` to `customTools` when `delegates.runCommand` is set, and `sideCommandTools` (never prompts). Builder maps and maps without `runCommand` are unchanged.

**File**: `src/main/chat/custom-tools.ts`

**Changes**:
- New types `CommandRequest`, `CommandReply`, `RunCommand`. `Delegates` gets an optional `runCommand`.
- `customTools` adds `run_command` for a non-builder chat when `delegates.runCommand` is set. A builder map is unchanged, and so is every map built without `runCommand`, so the existing checks keep their key lists.
- New export `sideCommandTools(runCommand, role)` for the reviewer and the architect. It never prompts.
- The tool only reads its arguments and calls `runCommand`. The policy, the question, and the run live in Step 8.

**Code Location**: Type block (around line 25), after `PROPOSE_INPUT_SCHEMA` (around line 145), `customTools` (around line 148), and a new `commandTool` next to `questionTool`.

**Example Implementation**:

```typescript
/** What the model asked for. `prompt` is false for a side agent: its thread is not watched, so a command that is not allowed is refused, not asked. */
export type CommandRequest = {
  command: string;
  why: string;
  timeoutSeconds: number | null;
  toolCallId?: string;
  prompt: boolean;
  via: "chat" | SideRole;
};
export type CommandReply = { text: string; isError: boolean };
export type RunCommand = (request: CommandRequest) => Promise<CommandReply>;
/**
 * What a chat may delegate to. A missing member means the chat does not get that tool.
 * `propose` makes it a builder chat: it gets only the question tool and `propose_instruction`.
 * `runCommand` adds `run_command`. A chat without it can run no command at all, because the built-in shell is always denied.
 */
export type Delegates = { runRepo?: RunRepo; runAgent?: RunAgent; propose?: Propose; runCommand?: RunCommand };
```

```typescript
const COMMAND_TOOL_DESCRIPTION =
  "Run one shell command in this repo's folder and wait for it. The built-in shell is not available, so this is the only way to run a command. " +
  "Pass command: one command line. Pass why: one short sentence for the user, who may be asked to approve it. " +
  "Read-only commands such as git status, git diff, git log, git show, gh pr view, ls, and rg run at once. Any other command waits for the user. " +
  "Prefer one simple command per call. A command with ; && | a redirect, $( ), or a wildcard always needs the user's approval. " +
  'The result is JSON: {"exit_code","signal","timed_out","stdout","stderr","truncated"}. If the user denies the command the result is an error. Do not run a denied command another way.';

const COMMAND_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    command: { type: "string", description: "One command line, run in this repo's folder." },
    why: { type: "string", description: "One short sentence for the user." },
    timeout_seconds: { type: "number", description: "Optional. At most 600. The default is 120." },
  },
  required: ["command", "why"],
};
```

```typescript
  return {
    ask_user_question: questionTool(ask),
    run_review: sideTool("review", runSide),
    run_architect: sideTool("architect", runSide),
    ...(delegates.runCommand === undefined ? {} : { run_command: commandTool(delegates.runCommand, { prompt: true, via: "chat" }) }),
    ...(delegates.runRepo === undefined ? {} : { run_repo: repoTool(delegates.runRepo) }),
    ...(delegates.runAgent === undefined ? {} : { ask_agent: agentTool(delegates.runAgent) }),
  };
}

/** The map a side agent gets: the command tool and nothing else, and it never prompts. Empty when there is no executor. */
export function sideCommandTools(runCommand: RunCommand | undefined, role: SideRole): Record<string, CustomTool> {
  return runCommand === undefined ? {} : { run_command: commandTool(runCommand, { prompt: false, via: role }) };
}

function commandTool(run: RunCommand, options: { prompt: boolean; via: "chat" | SideRole }): CustomTool {
  return {
    description: COMMAND_TOOL_DESCRIPTION,
    inputSchema: COMMAND_INPUT_SCHEMA,
    execute: async (args, context) => {
      const command = typeof args.command === "string" ? args.command : "";
      const why = typeof args.why === "string" ? args.why.replace(/\s+/g, " ").trim().slice(0, 300) : "";
      const timeoutSeconds = typeof args.timeout_seconds === "number" && Number.isFinite(args.timeout_seconds) ? args.timeout_seconds : null;
      const toolCallId = context.toolCallId;
      try {
        const reply = await run({
          command,
          why,
          timeoutSeconds,
          prompt: options.prompt,
          via: options.via,
          ...(toolCallId ? { toolCallId } : {}),
        });
        return reply.isError ? toolError(reply.text) : reply.text;
      } catch (error) {
        const message = error instanceof Error && error.message.trim() !== "" ? error.message : "The command failed";
        return toolError(message.slice(0, 400));
      }
    },
  };
}
```

The existing `Delegates` doc comment above the type is replaced by the one in the first block. Update the existing `customTools` return, which today ends at `run_architect`, as shown.

**Depends on**: none

### ✅ Step 8: Add the command executor

Added `src/main/chat/command-executor.ts` (`createCommandExecutor`: decide, ask, run, record, and `halt`).

**File**: `src/main/chat/command-executor.ts`

**Changes**:
- New module. One executor per chat. `run` is the `RunCommand` that `custom-tools.ts` calls, and `halt` kills the chat's commands.
- It follows the pseudocode: refuse empty or long commands, ask the policy, run listed or saved commands, refuse unlisted ones for a side agent, and otherwise ask through `options.ask`.
- Approvals are serialized per chat, because the question pipeline holds one open question.
- The card text is `$ <command>` and `Why: <reason>`. The title names the repo folder. "Always allow" is only offered when the policy says so.
- A typed note on a denial goes back to the agent.
- Every outcome writes one audit line.

**Code Location**: New file.

**Example Implementation**:

```typescript
// One chat's run_command: decide, ask the user when needed, run, and record.
// No SDK and no Electron. The session manager builds one per chat.
import { AnswersSchema, QuestionRejected, type AskUser } from "../../shared/questions.js";
import type { AuditDecision, AuditLog } from "../store/audit-log.js";
import type { CommandRules } from "../store/command-rules.js";
import type { CommandRunner } from "./command-runner.js";
import { COMMAND_MAX, decide, timeoutMs } from "./command-policy.js";
import type { CommandReply, CommandRequest, RunCommand } from "./custom-tools.js";

const DENIED = "The user denied this command. Do not run it another way. Ask what they want instead.";
const CANCELLED = "The command was cancelled before it ran.";
const BUSY = "A question is already open. Wait for the user to answer it, then call run_command again.";
const NOT_ALLOWED =
  "This agent may only run listed read-only commands (git status, git diff, git log, git show, gh pr view, ls, rg). Use the read, grep, and glob tools, or report what you could not run.";
const WHY_MAX = 300;
const NOTE_MAX = 500;

type Choice = { kind: "once" | "always" | "deny" | "cancelled" | "busy"; note: string };
type Fields = { status: "ok" | "error"; decision: AuditDecision; exitCode?: number | null; durationMs?: number };

export type CommandExecutor = { run: RunCommand; /** Kill every command this chat started. */ halt(): void };

export function createCommandExecutor(options: {
  /** The chat name. It names the audit lines and the runner's process list. */
  chat: string;
  cwd: string;
  /** The folder name shown on the card. */
  label: string;
  ask: AskUser;
  rules: Pick<CommandRules, "list" | "add">;
  runner: Pick<CommandRunner, "run" | "killAll">;
  audit?: Pick<AuditLog, "record">;
  now?: () => number;
}): CommandExecutor {
  const now = options.now ?? Date.now;
  const lock = serial();

  function record(request: CommandRequest, command: string, fields: Fields): void {
    options.audit?.record({
      chat: options.chat,
      tool: "run_command",
      summary: command,
      ...(request.via === "chat" ? {} : { side: request.via }),
      ...fields,
    });
  }

  function end(request: CommandRequest, command: string, decision: AuditDecision, text: string): CommandReply {
    record(request, command, { status: "error", decision });
    return { text, isError: true };
  }

  async function execute(
    request: CommandRequest,
    command: string,
    decision: "listed" | "rule" | "once" | "always",
  ): Promise<CommandReply> {
    const started = now();
    const outcome = await options.runner.run({
      chat: options.chat,
      command,
      cwd: options.cwd,
      timeoutMs: timeoutMs(request.timeoutSeconds),
    });
    record(request, command, {
      status: outcome.exit_code === 0 ? "ok" : "error",
      decision,
      exitCode: outcome.exit_code,
      durationMs: now() - started,
    });
    return { text: JSON.stringify(outcome), isError: false };
  }

  async function approve(request: CommandRequest, command: string, canRemember: boolean): Promise<Choice> {
    const choices = [
      { id: "once", label: "Allow once" },
      ...(canRemember ? [{ id: "always", label: `Always allow this command in ${options.label}` }] : []),
      { id: "deny", label: "Deny" },
    ];
    const why = request.why.trim().slice(0, WHY_MAX);
    try {
      const text = await options.ask({
        title: `Run a command in ${options.label}?`,
        questions: [{ id: "run", prompt: why === "" ? `$ ${command}` : `$ ${command}\n\nWhy: ${why}`, options: choices }],
        ...(request.toolCallId === undefined ? {} : { toolCallId: request.toolCallId }),
      });
      return choiceFrom(text, canRemember);
    } catch (error) {
      if (error instanceof QuestionRejected) return { kind: error.reason === "busy" ? "busy" : "cancelled", note: "" };
      throw error;
    }
  }

  async function run(request: CommandRequest): Promise<CommandReply> {
    const command = request.command.trim();
    if (command === "") return end(request, command, "refused", "Pass the command to run.");
    if (command.length > COMMAND_MAX) {
      return end(request, command, "refused", `The command is longer than ${COMMAND_MAX} characters. Split it into smaller commands.`);
    }
    const decision = decide(command, options.rules.list(options.cwd));
    if (decision.run) return await execute(request, command, decision.via);
    if (!request.prompt) return end(request, command, "refused", NOT_ALLOWED);

    const choice = await lock(() => approve(request, command, decision.remember !== null));
    if (choice.kind === "cancelled") return end(request, command, "cancelled", CANCELLED);
    if (choice.kind === "busy") return end(request, command, "refused", BUSY);
    if (choice.kind === "deny") {
      return end(request, command, "denied", choice.note === "" ? DENIED : `${DENIED} The user said: ${choice.note}`);
    }
    if (choice.kind === "always" && decision.remember !== null) options.rules.add(options.cwd, decision.remember);
    return await execute(request, command, choice.kind);
  }

  return { run, halt: () => options.runner.killAll(options.chat) };
}

/** The answer JSON of the question form. Anything that is not a clear "once" or "always" is a denial. */
function choiceFrom(text: string, canRemember: boolean): Choice {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { kind: "deny", note: "" };
  }
  const parsed = AnswersSchema.safeParse(value);
  const answer = parsed.success ? parsed.data.run : undefined;
  const id = answer?.selected[0];
  if (id === "once" || (id === "always" && canRemember)) return { kind: id, note: "" };
  return { kind: "deny", note: (answer?.other ?? "").replace(/\s+/g, " ").trim().slice(0, NOTE_MAX) };
}

/** Runs the tasks it is given one after another. The question pipeline holds one open question per chat. */
function serial(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return (task) => {
    const result = tail.then(task);
    tail = result.catch(() => undefined);
    return result;
  };
}
```

**Data Flow**: `options.ask` is the session's `ask`, through the bridge in Step 12. It resolves with the answer JSON the question form built (`{ run: { selected: [...], other? } }`) and rejects with `QuestionRejected` when another question is open or the run stops. Saved rules are written here and read by `decide` on the next call.

**Depends on**: Steps 3, 4, 5, 6, 7

### ✅ Step 9: Show the command, and tell the agent

Landed `commandLabel` (`$ <command>` when the call name or `toolName` contains `run_command`; an MCP call named `mcp` with `args.toolName` `run_command` and `args.args.command` shows that command and sets `command: true`), plus the `RUN_COMMAND` line on repo and custom-agent prompts. A builder prompt is unchanged.

**File**: `src/main/chat/tool-summary.ts`

**Changes**:
- New `commandLabel(toolName, args)`: `$ <command>` for a `run_command` call, `null` for any other call. It matches on `toolName` or the call's own name the way `proposalLabel` does, so it works whether the SDK reports the custom tool by name or wrapped in an MCP call. Gate G6 confirms the shape.

**Code Location**: After `proposalLabel` (around line 53).

**Example Implementation**:

```typescript
/** "$ git status" for a run_command call. Any other call gives null. */
export function commandLabel(toolName: string, args: unknown): string | null {
  const record = flatten(asRecord(args));
  const wrapped = record === null ? "" : textAt(record, ["toolName", "tool"]);
  const isCommand = [toolName, wrapped].some((value) => value.toLowerCase().replaceAll("-", "_").includes("run_command"));
  if (!isCommand) return null;
  const command = record === null ? "" : textAt(record, ["command"]).replace(/\s+/g, " ");
  return clip(command === "" ? "Command" : `$ ${command}`, MAX_DETAIL);
}
```

**File**: `src/main/chat/stream.ts`

**Changes**:
- The tool event type gets an optional `command: true`, set for a `run_command` call. The audit hook in Step 11 uses it to skip that call, because the executor writes its own line.
- The summary for that call is the command label.

**Code Location**: The import (line 13), the `tool` member of `AgentStreamEvent` (around line 17), and `emitMessage` (around line 175).

**Example Implementation**:

```typescript
import { commandLabel, proposalLabel, taskFields, toolDetail } from "./tool-summary.js";
```

```typescript
  | {
      type: "tool";
      toolCallId: string;
      name: string;
      status: "running" | "ok" | "error";
      summary: string;
      plan?: string;
      truncated?: boolean;
      subagent?: Subagent;
      /** True for a run_command call. The executor writes its audit line. */
      command?: true;
    }
```

```typescript
  const side = sideSummary(name);
  const proposal = proposalLabel(name, message.args);
  const command = commandLabel(name, message.args);
  const summary =
    side !== null
      ? side
      : proposal !== null
        ? proposal
        : command !== null
          ? command
          : isCreatePlan(name)
            ? planSummary(status)
            : task !== null
              ? task.description
              : toolDetail(message.args, cwd, name);
  const activity = activities?.get(toolCallId);
  emit(accumulated, {
    type: "tool",
    toolCallId,
    name,
    status,
    summary,
    ...(command === null ? {} : { command: true as const }),
    ...subagentFields(name, task, activity),
    ...planFields(name, message),
  });
```

**File**: `src/main/chat/prompt.ts`

**Changes**:
- New fixed line `RUN_COMMAND`, sent with every repo chat message.

**Code Location**: After `SIDE_AGENT` (line 20) and in `buildPrompt` (line 50).

**Example Implementation**:

```typescript
export const RUN_COMMAND =
  "The built-in shell is not available. To run a command, call run_command with the command and a short why, and wait for its result. Prefer one simple command per call. If the user denies a command, do not run it another way. Ask what they want instead.";
```

```typescript
  const parts = [PROJECT_WINS, ASK_USER, IMPLEMENT_PLAN, PR_REVIEW, SIDE_AGENT, RUN_COMMAND];
```

**File**: `src/main/chat/agent-prompt.ts`

**Changes**:
- A custom agent chat gets the same line. A builder chat does not, because it has no `run_command` and no shell.

**Code Location**: The import (line 4) and `buildAgentPrompt` (line 71).

**Example Implementation**:

```typescript
import {
  ASK_USER,
  PROJECT_FIRST,
  RUN_COMMAND,
  seedLines,
  type SeedMessage,
} from "./prompt.js";
```

```typescript
  lines.push(PROJECT_FIRST, "", ASK_USER, "", RUN_COMMAND, "", RUN_REPO, "", ASK_AGENT, "");
```

**Depends on**: none (Step 15 tests them)

### ✅ Step 10: Always deny the shell, and rebuild the side agents

Landed `disallowedTools: ["shell"]` on every non-builder chat (`NO_SHELL` is `["shell"]` only; `"task"` was not added), `BUILDER_DENIED` for a builder, reviewer tools `read`, `grep`, `glob`, `ls`, `mcp` (no shell), architect denial `["shell", "task"]`, and `sideCommandTools` when that map is not empty.

**File**: `src/main/chat/agent-service.ts`

**Changes**:
- `agentOptions` always sets `disallowedTools`: `["shell"]` for a normal chat, `BUILDER_DENIED` for a builder (which already contains `shell`).
- `REVIEW_TOOLS` loses `shell` and gains `mcp`, so the reviewer sees its `run_command`. `NO_TASK` becomes `ARCHITECT_DENIED` (`shell`, `task`).
- `runSideAgent` passes `customTools: sideCommandTools(delegates.runCommand, role)` when that map is not empty.
- If gate G3 says a Task subagent keeps the built-in shell, add `"task"` to `NO_SHELL` and tell the owner that subagent cards go away.

**Code Location**: The imports (line 14), `runSideAgent` (around line 207), the constants (around line 302), and `agentOptions` (around line 352).

**Example Implementation**:

```typescript
import { customTools, SONNET_MODEL, sideCommandTools, type Delegates } from "./custom-tools.js";
```

```typescript
      const commands = sideCommandTools(delegates.runCommand, role);
      agent = await Agent.create({
        apiKey: ctx.apiKey,
        model: await selectionFor(ctx.apiKey, SONNET_MODEL),
        mode: "agent",
        local: {
          cwd: ctx.cwd,
          settingSources: ["project", "user"],
          ...(Object.keys(commands).length === 0 ? {} : { customTools: commands }),
        },
        ...(role === "review" ? { tools: REVIEW_TOOLS } : { disallowedTools: ARCHITECT_DENIED }),
      });
```

```typescript
/** The reviewer reads and searches. "mcp" has to be listed, or its run_command tool is hidden. It has no built-in shell. */
const REVIEW_TOOLS: ToolName[] = ["read", "grep", "glob", "ls", "mcp"];
/** The architect may edit. It cannot launch a Task or use the built-in shell. */
const ARCHITECT_DENIED: ToolName[] = ["shell", "task"];
/** Every other chat loses the built-in shell. run_command is how it runs a command (D-28). */
const NO_SHELL: ToolName[] = ["shell"];
```

```typescript
  return {
    apiKey: input.apiKey,
    model: await selectionFor(input.apiKey, input.modelId),
    mode: input.mode,
    disallowedTools: delegates.propose === undefined ? NO_SHELL : BUILDER_DENIED,
    local: { cwd: input.cwd, settingSources, customTools: customTools(ask, runSide, delegates) },
  };
```

**Data Flow**: `delegates.runCommand` is written by `session-manager.ts` (Step 12), carried by `createAgents(ask, delegates)` into `createAgentService`'s `hooks`, read by `agentOptions`, `beginSend` (through `customTools`), and `runSideAgent` (through `sideCommandTools`). A `disallowedTools` value is not saved with the agent, and `agentOptions` runs on every create and every resume, so the denial survives a resume.

**Depends on**: Step 7

### ✅ Step 11: Record tool calls and stop a chat's commands

Landed optional `audit` and `halt` on `RepoSessionOptions`, `RunRecord.audited`, one audit line per tool call start and end (skipping `run_command`), and `halt` next to `closePending` on stop, run error or finish, and dispose.

**File**: `src/main/chat/chat-session.ts`

**Changes**:
- `RepoSessionOptions` gets optional `audit` and `halt`.
- `RunRecord` gets `audited`, so one call writes one line when it starts and one when it ends.
- `handleStream` and `handleSide` write the line, except for a `run_command` call.
- `halt` runs on Stop, on a run error or finish, and on dispose, next to `closePending`.

**Code Location**: Imports (line 12), `RunRecord` (around line 57), `RepoSessionOptions` (around line 88), the `run = {...}` literal in `send` (around line 217), `stop` (around line 289), `handleStream` (around lines 404 and 450), `handleSide` (around lines 465-512), and `dispose` (around line 649).

**Example Implementation**:

```typescript
import type { AuditLog } from "../store/audit-log.js";
```

Also add `SideRole` to the existing `import { busyRepoMessage, type AgentMode, ... } from "../../shared/ipc.js"` line. Do not add a second import line from that module.

```typescript
  /** Length of `text` when each tool call first appeared, keyed by tool call id. */
  toolOffsets: Map<string, number>;
  /** One entry per call and phase already written to the audit log. */
  audited: Set<string>;
```

```typescript
  /** Extra prompt lines for a repo chat: the workspace folder's skills and rules. Called on every send. */
  shared?: () => readonly string[];
  /** Where every tool call is recorded. Absent in checks that do not need it. */
  audit?: Pick<AuditLog, "record">;
  /** Called when a run stops, ends, or is disposed. It kills the commands this chat started. */
  halt?: () => void;
```

```typescript
      toolOffsets: new Map(),
      audited: new Set(),
```

```typescript
  let sideRole: SideRole | null = null;
```

```typescript
  function halt(): void {
    options.halt?.();
  }

  /** One line when a tool call starts and one when it ends. A repeated update (a subagent's activity) adds none. */
  function audit(event: Extract<AgentStreamEvent, { type: "tool" }>, side: SideRole | null): void {
    if (options.audit === undefined || run === null || event.command === true) return;
    const key = `${side ?? "chat"}:${event.toolCallId}:${event.status === "running" ? "running" : "end"}`;
    if (run.audited.has(key)) return;
    run.audited.add(key);
    options.audit.record({
      chat: repoName,
      tool: event.name,
      summary: event.summary,
      status: event.status,
      ...(side === null ? {} : { side }),
    });
  }
```

In `stop`, after `closePending()`:

```typescript
    closePending();
    halt();
    await agents.cancel();
```

In `handleStream`, at the top of the tool branch, and in the error and done branch:

```typescript
    if (event.type === "tool") {
      audit(event, null);
      let offset = run.toolOffsets.get(event.toolCallId);
```

```typescript
    if (event.type === "error" || event.type === "done") {
      closePending();
      halt();
      const stopped = run.abandoned || (event.type === "done" && event.stopReason === "stopped");
```

In `handleSide`, set and clear the role, and log the event:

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

In `dispose`:

```typescript
    closePending();
    halt();
    await agents.dispose();
```

`SideRole` is `"review" | "architect"` in `shared/ipc.ts`, the same two strings `AuditEntry.side` takes. `SideUpdate`'s tool member is `Extract<AgentStreamEvent, { type: "tool" }>`, so it carries `command` too.

**Depends on**: Steps 6 and 9

### ✅ Step 12: Wire one executor per chat

Landed optional `commands` and `audit` on the session manager, one executor per non-builder chat when `commands` is set (`delegates.runCommand`, session `audit` and `halt`), shared `askVia`, and `auditFolder` / `clearCommandRules`.

**File**: `src/main/chat/session-manager.ts`

**Changes**:
- The options take optional `commands` (rules and runner) and `audit`. Checks that leave them out get chats with no `run_command`.
- `sessionFor` builds the bridge first, then an executor for a non-builder chat, then `delegates` (now with `runCommand`), then the agent service and the session. The session gets `audit` and a `halt` that calls the executor.
- The inline bridge function becomes `askVia`, shared by the agent service and the executor.
- New manager methods `auditFolder()` and `clearCommandRules()` for the IPC commands.

**Code Location**: Imports (line 1-17), the `SessionManager` type, the options type (around line 83), `sessionFor` (around line 446), and the returned object (around line 876).

**Example Implementation**:

```typescript
import { createCommandExecutor } from "./command-executor.js";
import type { CommandRunner } from "./command-runner.js";
import type { AuditLog } from "../store/audit-log.js";
import type { CommandRules } from "../store/command-rules.js";
```

```typescript
  /** The folder of the audit log, created when missing. `not_found` when the app has no log. */
  auditFolder(): string;
  /** Forgets every command the user chose to always allow. */
  clearCommandRules(): void;
```

```typescript
  /** Builds the workspace's instruction index for repo prompts. */
  index?: (root: string) => InstructionIndex;
  /** The saved approvals and the runner behind run_command. Absent in checks: those chats get no command tool. */
  commands?: { rules: CommandRules; runner: CommandRunner };
  /** Records every tool call and every command decision. Absent in checks. */
  audit?: AuditLog;
```

Replace the block in `sessionFor` that starts at `// Every chat can ask a custom agent.` and ends at the `createRepoSession` call:

```typescript
    const bridge: { ask: AskUser | null } = { ask: null };
    const askVia: AskUser = (request) => {
      const ask = bridge.ask;
      if (ask === null) return Promise.reject(new QuestionRejected("cancelled", QUESTION_CANCELLED));
      return ask(request);
    };
    // A builder only asks and proposes. Every other chat can run a command, with the user's approval.
    const executor =
      options.commands === undefined || builder
        ? null
        : createCommandExecutor({
            chat: name,
            cwd: repo.path,
            label: path.basename(repo.path).slice(0, 60),
            ask: askVia,
            rules: options.commands.rules,
            runner: options.commands.runner,
            ...(options.audit === undefined ? {} : { audit: options.audit }),
          });
    // Every chat can ask a custom agent. Only a custom agent chat can run a repo chat. A builder only proposes.
    const delegates: Delegates = builder
      ? { propose: (draft) => publishDraft(name, draft) }
      : {
          runAgent: (agentName, prompt) => runAgentChat(name, agentName, prompt),
          ...(isAgentChatId(name) ? { runRepo: (repoName, prompt) => runRepoChat(repoName, prompt, name) } : {}),
          ...(executor === null ? {} : { runCommand: executor.run }),
        };
    const agents = options.createAgents(askVia, delegates);
    const session = createRepoSession({
      repoName: repo.name,
      repoPath: repo.path,
      store,
      agents,
      files: agent === undefined ? files : NO_DIRTY,
      emit,
      ...(options.audit === undefined ? {} : { audit: options.audit }),
      ...(executor === null ? {} : { halt: () => executor.halt() }),
      ...(agent === undefined ? { shared: () => sharedBlock(repo.path) } : { agent }),
    });
```

The existing `const builder = isBuilderId(name);` and `const agent = ...` lines above that block stay as they are. The old `const bridge`, the old inline `createAgents((request) => {...}, delegates)` call, and the old `createRepoSession` call are removed.

```typescript
  function auditFolder(): string {
    if (options.audit === undefined) throw new SessionError("not_found", "The audit log is not available", false);
    return options.audit.folder();
  }

  function clearCommandRules(): void {
    if (options.commands === undefined) throw new SessionError("not_found", "Saved commands are not available", false);
    if (!options.commands.rules.clear()) throw new SessionError("io_error", "Could not clear the saved commands", false);
  }
```

Add `auditFolder` and `clearCommandRules` to the returned object, next to `shutdown`.

**Data Flow**: `askVia` is written once, here, and read by the agent service (for `ask_user_question`) and by the executor (for the approval). Both end in `session.ask`, so there is still one pending question per chat. `halt` is read by the session on Stop, error, done, and dispose. The runner's process list is keyed by `name`.

**Depends on**: Steps 8, 10, 11

### ✅ Step 13: Add two IPC commands and build the pieces at startup

Landed `flow:audit.open` and `flow:commands.clear` (no input, no output), the `shell.openPath` and `clearCommandRules` cases, and startup wiring of the audit log, saved-commands store, and runner as `createCommandRunner({ args: ["-lic"] })`.

**File**: `src/shared/ipc.ts`

**Changes**:
- Two commands with no input and no output.

**Code Location**: `COMMANDS`, after `flow:builder.model` (around line 520).

**Example Implementation**:

```typescript
  "flow:audit.open": { input: None, output: None },
  "flow:commands.clear": { input: None, output: None },
```

**File**: `src/main/ipc.ts`

**Changes**:
- `flow:audit.open` opens the audit folder in Finder with `shell.openPath`. The window never receives the path.
- `flow:commands.clear` forgets the saved commands.

**Code Location**: The `electron` import (line 2) and the `switch` in `run`, after `flow:builder.model` (around line 195).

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
    case "flow:commands.clear":
      manager.clearCommandRules();
      return {} as OutputOf<C>;
```

**File**: `src/main/index.ts`

**Changes**:
- Build the audit log, the saved-commands store, and the runner, and pass them to the manager.

**Code Location**: Imports (around line 21), and `start()` near the `createWorktreeStore` call (line 132) and `createSessionManager` (line 136).

**Example Implementation**:

```typescript
import { createCommandRunner } from "./chat/command-runner.js";
import { createAuditLog } from "./store/audit-log.js";
import { createCommandRules } from "./store/command-rules.js";
```

```typescript
  const worktrees = createWorktreeStore({ userDataDir: app.getPath("userData") });
  const audit = createAuditLog({ userDataDir: app.getPath("userData") });
  const commands = {
    rules: createCommandRules({ userDataDir: app.getPath("userData") }),
    runner: createCommandRunner(),
  };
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
    commands,
  });
```

If gate G5 says `-lic`, the runner line becomes `createCommandRunner({ args: ["-lic"] })`.

**Depends on**: Steps 5, 6, 12

### ✅ Step 14: Add the Commands section to Setup

Landed `CommandsSetup` after Mode, the folder-notes sentence, `commandsMessage` / `commandsUpdate`, the Setup props from `AppScreen`, and `white-space: pre-wrap` on question prompts.

**File**: `src/renderer/setup/CommandsSetup.tsx`

**Changes**:
- New section, in the style of `ClickUpSetup`: a props type, a short explanation, and two buttons. Forgetting commands asks with `window.confirm`, the way the editors ask before discarding.

**Code Location**: New file.

**Example Implementation**:

```tsx
export type CommandsSetupProps = {
  message: string | null;
  onOpenAudit: () => Promise<boolean>;
  onClear: () => Promise<boolean>;
};

export function CommandsSetup({ message, onOpenAudit, onClear, pending }: CommandsSetupProps & { pending: boolean }) {
  return (
    <section className="setup-field">
      <label>Commands</label>
      <p className="meta">
        The agent runs shell commands through a tool that asks you first. Read-only commands such as git status, git diff,
        git log, ls, and rg run at once. Always allow remembers one exact command for one folder.
      </p>
      <div className="setup-notes">
        <p>An approved command such as npm test runs whatever the project defines, so approve with care. File edits still happen without asking.</p>
      </div>
      <div className="secret">
        <button type="button" className="btn" disabled={pending} onClick={() => void onOpenAudit()}>
          Open audit log
        </button>
        <button
          type="button"
          className="btn danger"
          disabled={pending}
          onClick={() => {
            if (window.confirm("Forget every command you chose to always allow?")) void onClear();
          }}
        >
          Forget approved commands
        </button>
      </div>
      {message ? <p className="error">{message}</p> : null}
    </section>
  );
}
```

**File**: `src/renderer/setup/Setup.tsx`

**Changes**:
- A `commands` prop, the section after Mode, and the new sentence in the folder notes.

**Code Location**: The imports, `SetupProps` (line 11), the `Setup` signature (line 29), the folder notes (line 109), and after the Mode section (line 138).

**Example Implementation**:

```tsx
import { CommandsSetup, type CommandsSetupProps } from "./CommandsSetup.js";
```

```tsx
  github: GitHubSetupProps;
  commands: CommandsSetupProps;
};
```

```tsx
export function Setup({ settings, models, modelsError, pending, repos, locked, onSaveKey, onClearKey, onPickFolder, onModel, onTheme, onMode, onBack, backLabel, jira, clickup, github, commands }: SetupProps) {
```

```tsx
            <p>The agent asks before it runs most commands. It edits files in these repos without asking.</p>
```

```tsx
        <section className="setup-field">
          <label>Mode</label>
          <ModeSwitch mode={settings.mode} disabled={pending || locked} onMode={onMode} />
        </section>

        <CommandsSetup {...commands} pending={pending} />

        <JiraSetup {...jira} pending={pending} />
```

**File**: `src/renderer/app/use-setup.ts`

**Changes**:
- A message for the section and one helper that runs a command and keeps the message.

**Code Location**: State (around line 25), after `githubUpdate` (around line 176), and the returned object (around line 212).

**Example Implementation**:

```typescript
  const [commandsMessage, setCommandsMessage] = useState<string | null>(null);
```

```typescript
  async function commandsUpdate(run: () => Promise<Result<unknown>>): Promise<boolean> {
    setCommandsMessage(null);
    const result = await run();
    if (!result.ok) {
      setCommandsMessage(result.error.message);
      return false;
    }
    return true;
  }
```

```typescript
    githubMessage,
    setGithubMessage,
    commandsMessage,
    setCommandsMessage,
    commandsUpdate,
    saveSettings,
```

**File**: `src/renderer/app/AppScreen.tsx`

**Changes**:
- Build the props next to `githubSetup`, pass them to `Setup`, and clear the message when Setup closes.

**Code Location**: The imports, after `githubSetup` (around line 101), the `onBack` handler (around line 262), and the `<Setup>` element (around line 271).

**Example Implementation**:

```typescript
import type { CommandsSetupProps } from "../setup/CommandsSetup.js";
```

```typescript
  const commandsSetup: CommandsSetupProps = {
    message: setup.commandsMessage,
    onOpenAudit: () => setup.commandsUpdate(() => window.flow.invoke("flow:audit.open", {})),
    onClear: () => setup.commandsUpdate(() => window.flow.invoke("flow:commands.clear", {})),
  };
```

```tsx
                    setup.setGithubMessage(null);
                    setup.setCommandsMessage(null);
                    dispatch({ type: "close-setup" });
```

```tsx
            clickup={clickupSetup}
            github={githubSetup}
            commands={commandsSetup}
          />
```

**File**: `src/renderer/styles.css`

**Changes**:
- A question prompt keeps its line breaks and wraps long words, so the card shows `$ command`, a blank line, and `Why: ...` as written. This also applies to any other question, where a line break the model wrote is now kept.

**Code Location**: After `.question-block p { margin: 0 0 6px; }` (around line 563).

**Example Implementation**:

```css
.question-block p { margin: 0 0 6px; white-space: pre-wrap; overflow-wrap: anywhere; }
```

**Depends on**: Step 13

### ✅ Step 15: Add the checks and patch the existing one

Landed: `scripts/command-check.ts` (24 cases) and the renamed `disallowedTools` test in `scripts/instruction-builder-check.ts`. `npm run check:command` passed.

**File**: `scripts/instruction-builder-check.ts`

**Changes**:
- The test "disallowedTools is set only when propose is present" now expects `["shell"]` for a plain or delegated chat. Rename it.

**Code Location**: Around line 303.

**Example Implementation**:

```typescript
test("disallowedTools always holds shell, and a builder holds the full list", async () => {
  const input = { apiKey: "k", modelId: "composer-2", cwd: "/repo", agentId: null, fresh: true, mode: "agent" as const };
  const select = async () => ({}) as never;
  const ask = (async () => "") as never;
  const runSide = async () => "";
  const denied = ["shell", "edit", "delete", "applyAgentDiff", "generateImage", "task"];
  const builder = await agentOptions(input, ask, select, runSide, { propose() {} });
  assert.deepEqual(builder.disallowedTools, denied);
  const delegated = await agentOptions(input, ask, select, runSide, { runRepo: async () => "" });
  assert.deepEqual(delegated.disallowedTools, ["shell"]);
  const plain = await agentOptions(input, ask, select, runSide, {});
  assert.deepEqual(plain.disallowedTools, ["shell"]);
});
```

**File**: `scripts/command-check.ts`

**Changes**:
- New `node:test` suite, no Electron and no SDK, in the style of `instruction-builder-check.ts`.
- It covers the policy table, the saved approvals, the runner (with `/bin/sh -c` and real short commands), the executor with a fake `ask` and a real runner, the tool wiring, the audit log, the tool label, the prompt lines, `agentOptions`, the two IPC schemas, and the session manager wiring with Stop.

**Code Location**: New file.

**Example Test Cases**:

```typescript
// Checks run_command: the policy, saved approvals, the runner, the executor, the tool wiring, the audit log, and the session manager.
// No Electron and no SDK.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/command-check.ts
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { agentOptions, type AgentService } from "../src/main/chat/agent-service.ts";
import { createCommandExecutor } from "../src/main/chat/command-executor.ts";
import { COMMAND_MAX, decide, parseCommand, timeoutMs } from "../src/main/chat/command-policy.ts";
import { commandEnv, createCommandRunner, OUTPUT_MAX, type CommandOutcome, type CommandRunner } from "../src/main/chat/command-runner.ts";
import { buildAgentPrompt } from "../src/main/chat/agent-prompt.ts";
import { customTools, sideCommandTools, type CommandRequest, type Delegates } from "../src/main/chat/custom-tools.ts";
import { buildPrompt, RUN_COMMAND } from "../src/main/chat/prompt.ts";
import { createSessionManager } from "../src/main/chat/session-manager.ts";
import { commandLabel } from "../src/main/chat/tool-summary.ts";
import { cleanSummary, createAuditLog, redact, type AuditEntry } from "../src/main/store/audit-log.ts";
import { createCommandRules } from "../src/main/store/command-rules.ts";
import { createSettingsStore, type SecretBox } from "../src/main/store/settings-store.ts";
import { createWorktreeStore } from "../src/main/store/worktree-store.ts";
import { COMMANDS } from "../src/shared/ipc.ts";
import { QuestionRejected, type AskRequest, type AskUser } from "../src/shared/questions.ts";

const secrets: SecretBox = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(plain),
  decryptString: (encrypted) => encrypted.toString(),
};

type Box = { root: string; repo: string; data: string };

function sandbox(): Box {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "flowfe-command-")));
  const repo = path.join(root, "api");
  mkdirSync(path.join(repo, ".git"), { recursive: true });
  writeFileSync(path.join(repo, "marker.txt"), "x");
  return { root, repo, data: path.join(root, "data") };
}

const request = (command: string, extra: Partial<CommandRequest> = {}): CommandRequest => ({
  command,
  why: "test",
  timeoutSeconds: null,
  prompt: true,
  via: "chat",
  ...extra,
});

test("parseCommand accepts one simple command and refuses everything that expands, chains, or redirects", () => {
  assert.deepEqual(parseCommand("git status"), { simple: true, argv: ["git", "status"] });
  assert.deepEqual(parseCommand("  git   log  -n 5 "), { simple: true, argv: ["git", "log", "-n", "5"] });
  assert.deepEqual(parseCommand("rg 'a b' src"), { simple: true, argv: ["rg", "a b", "src"] });
  assert.deepEqual(parseCommand('echo "x; y | z"'), { simple: true, argv: ["echo", "x; y | z"] });
  assert.deepEqual(parseCommand("echo ''"), { simple: true, argv: ["echo", ""] });
  for (const bad of [
    "",
    "   ",
    "ls; rm -rf ~",
    "ls && pwd",
    "ls | wc",
    "ls > out",
    "ls < in",
    "echo $(id)",
    "echo `id`",
    'echo "$HOME"',
    'echo "a\\b"',
    "echo $HOME",
    "ls *.ts",
    "ls ?",
    "echo ~",
    "echo a\nb",
    "echo a\rb",
    "echo 'open",
    "FOO=1 ls #c",
    "ls {a,b}",
    "ls (x)",
    "ls\0",
  ]) {
    assert.deepEqual(parseCommand(bad), { simple: false }, JSON.stringify(bad));
  }
});

test("decide runs the default list, honors the unsafe flags, and offers Always allow only for a simple command", () => {
  for (const ok of ["git status", "git diff --stat", "git log -n 3", "git show HEAD", "git rev-parse HEAD", "gh pr view 12", "gh pr diff 12", "ls -la", "pwd", "rg foo src"]) {
    assert.deepEqual(decide(ok, []), { run: true, via: "listed" }, ok);
  }
  for (const ask of [
    "git diff --output=out.txt",
    "git log --ext-diff",
    "git show --textconv HEAD",
    "git -c core.pager=x status",
    "git push",
    "gh pr merge 12",
    "gh api repos/x/y",
    "rg --pre ./x foo",
    "rg -z foo",
    "rg -iz foo",
    "rg --search-zip foo",
    "/usr/bin/git status",
    "git status; ls",
  ]) {
    assert.equal(decide(ask, []).run, false, ask);
  }
  assert.deepEqual(decide("npm test", []), { run: false, remember: ["npm", "test"] });
  assert.deepEqual(decide("npm test && ls", []), { run: false, remember: null });
});

test("a saved rule matches the exact words only, and a never-remember command ignores a saved rule", () => {
  const saved = [["npm", "test"], ["rm", "-rf", "x"], ["echo", "a b"]];
  assert.deepEqual(decide("npm  test", saved), { run: true, via: "rule" });
  assert.equal(decide("npm test -- -u", saved).run, false);
  assert.equal(decide("echo a b", saved).run, false); // two words, not one
  assert.deepEqual(decide("echo 'a b'", saved), { run: true, via: "rule" });
  assert.deepEqual(decide("rm -rf x", saved), { run: false, remember: null });
  assert.deepEqual(decide("sudo ls", saved), { run: false, remember: null });
  assert.deepEqual(decide("/bin/rm x", []), { run: false, remember: null });
});

test("timeoutMs defaults, clamps, and ignores nonsense", () => {
  assert.equal(timeoutMs(null), 120_000);
  assert.equal(timeoutMs(0), 120_000);
  assert.equal(timeoutMs(-5), 120_000);
  assert.equal(timeoutMs(Number.NaN), 120_000);
  assert.equal(timeoutMs(30), 30_000);
  assert.equal(timeoutMs(99_999), 600_000);
});

test("saved approvals are per repo, exact, capped, private, and a damaged file reads as none", () => {
  const box = sandbox();
  try {
    const rules = createCommandRules({ userDataDir: box.data });
    assert.deepEqual(rules.list("/a"), []);
    assert.equal(rules.add("/a", ["npm", "test"]), true);
    assert.equal(rules.add("/a", ["npm", "test"]), true); // again: still one rule
    assert.deepEqual(rules.list("/a"), [["npm", "test"]]);
    assert.deepEqual(rules.list("/b"), []);
    assert.equal(statSync(path.join(box.data, "command-rules.json")).mode & 0o777, 0o600);
    for (let index = 0; index < 199; index += 1) assert.equal(rules.add("/a", ["echo", String(index)]), true);
    assert.equal(rules.add("/a", ["echo", "over"]), false);
    assert.equal(rules.clear(), true);
    assert.deepEqual(rules.list("/a"), []);
    writeFileSync(path.join(box.data, "command-rules.json"), "{ not json");
    assert.deepEqual(rules.list("/a"), []);
    writeFileSync(path.join(box.data, "command-rules.json"), JSON.stringify({ version: 2, repos: { "/a": [["x"]] } }));
    assert.deepEqual(rules.list("/a"), []);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

const sh = () => createCommandRunner({ shell: "/bin/sh", args: ["-c"] });

test("the runner returns output and the exit code, in the repo folder", async () => {
  const box = sandbox();
  try {
    const runner = sh();
    const ok = await runner.run({ chat: "api", command: "echo hi; echo err 1>&2; pwd", cwd: box.repo, timeoutMs: 5_000 });
    assert.equal(ok.exit_code, 0);
    assert.equal(ok.stdout, `hi\n${box.repo}\n`);
    assert.equal(ok.stderr, "err\n");
    assert.equal(ok.timed_out, false);
    const failed = await runner.run({ chat: "api", command: "exit 3", cwd: box.repo, timeoutMs: 5_000 });
    assert.equal(failed.exit_code, 3);
    const missing = await runner.run({ chat: "api", command: "ls", cwd: path.join(box.root, "gone"), timeoutMs: 5_000 });
    assert.equal(missing.exit_code, null);
    assert.match(missing.stderr, /ENOENT|gone/);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the runner times out, caps the output, and passes a short environment", async () => {
  const box = sandbox();
  process.env.FLOWFE_CHECK_SECRET = "s3cret";
  try {
    const runner = sh();
    const slow = await runner.run({ chat: "api", command: "sleep 5", cwd: box.repo, timeoutMs: 200 });
    assert.equal(slow.timed_out, true);
    assert.equal(slow.signal, "SIGKILL");
    const big = await runner.run({ chat: "api", command: "yes x | head -c 200000", cwd: box.repo, timeoutMs: 5_000 });
    assert.equal(big.truncated, true);
    assert.ok(big.stdout.length < OUTPUT_MAX / 2 + 200);
    assert.match(big.stdout, /characters left out/);
    const env = await runner.run({ chat: "api", command: "printenv FLOWFE_CHECK_SECRET; printenv CI; printenv TERM", cwd: box.repo, timeoutMs: 5_000 });
    assert.equal(env.stdout, "1\ndumb\n");
    assert.equal(commandEnv({ HOME: "/h", FLOWFE_CHECK_SECRET: "x" }).FLOWFE_CHECK_SECRET, undefined);
    assert.equal(commandEnv({ HOME: "/h" }).HOME, "/h");
  } finally {
    delete process.env.FLOWFE_CHECK_SECRET;
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("killAll stops the commands of one chat and leaves another alone", async () => {
  const box = sandbox();
  try {
    const runner = sh();
    const mine = runner.run({ chat: "api", command: "sleep 30", cwd: box.repo, timeoutMs: 60_000 });
    const other = runner.run({ chat: "web", command: "sleep 1; echo done", cwd: box.repo, timeoutMs: 60_000 });
    await new Promise((resolve) => setTimeout(resolve, 200));
    runner.killAll("api");
    const killed = await mine;
    assert.equal(killed.signal, "SIGTERM");
    assert.equal((await other).stdout, "done\n");
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

function answering(...answers: Array<{ selected: string[]; other?: string }>): { ask: AskUser; asked: AskRequest[] } {
  const asked: AskRequest[] = [];
  const queue = [...answers];
  return {
    asked,
    ask: async (req) => {
      asked.push(req);
      return JSON.stringify({ run: queue.shift() ?? { selected: ["deny"] } });
    },
  };
}

function executorFor(box: Box, ask: AskUser, entries: AuditEntry[] = [], runner: CommandRunner = sh()) {
  const rules = createCommandRules({ userDataDir: box.data });
  const executor = createCommandExecutor({
    chat: "api",
    cwd: box.repo,
    label: "api",
    ask,
    rules,
    runner,
    audit: { record: (entry) => entries.push(entry) },
  });
  return { executor, rules };
}

test("a listed command runs without a question and comes back as JSON", async () => {
  const box = sandbox();
  try {
    const { ask, asked } = answering();
    const entries: AuditEntry[] = [];
    const { executor } = executorFor(box, ask, entries);
    const reply = await executor.run(request("ls"));
    assert.equal(reply.isError, false);
    assert.match((JSON.parse(reply.text) as CommandOutcome).stdout, /marker\.txt/);
    assert.equal(asked.length, 0);
    assert.deepEqual(entries.map((entry) => [entry.tool, entry.decision, entry.status]), [["run_command", "listed", "ok"]]);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a command that is not listed asks, shows the whole command, and runs once on Allow once", async () => {
  const box = sandbox();
  try {
    const { ask, asked } = answering({ selected: ["once"] });
    const { executor } = executorFor(box, ask);
    const reply = await executor.run(request("echo one; echo two", { why: "print two lines" }));
    assert.equal(reply.isError, false);
    assert.equal((JSON.parse(reply.text) as CommandOutcome).stdout, "one\ntwo\n");
    const card = asked[0];
    assert.equal(card?.title, "Run a command in api?");
    assert.equal(card?.questions[0]?.prompt, "$ echo one; echo two\n\nWhy: print two lines");
    assert.deepEqual(card?.questions[0]?.options.map((option) => option.id), ["once", "deny"]); // compound: no Always allow
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("Always allow saves the exact words, so the same command runs without a question and a variation asks", async () => {
  const box = sandbox();
  try {
    const { ask, asked } = answering({ selected: ["always"] }, { selected: ["deny"] });
    const { executor, rules } = executorFor(box, ask);
    assert.equal((await executor.run(request("echo hi"))).isError, false);
    assert.deepEqual(rules.list(box.repo), [["echo", "hi"]]);
    assert.equal((await executor.run(request("echo  hi"))).isError, false); // the same words
    assert.equal(asked.length, 1);
    assert.equal((await executor.run(request("echo hi there"))).isError, true); // a different command asks, and is denied
    assert.equal(asked.length, 2);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a never-remember command is not offered Always allow, and an unlisted one cannot be saved by typing it", async () => {
  const box = sandbox();
  try {
    const { ask, asked } = answering({ selected: ["always"] });
    const { executor, rules } = executorFor(box, ask);
    const reply = await executor.run(request("rm marker.txt"));
    assert.equal(reply.isError, true); // "always" was not an offered id, so it is a denial
    assert.equal(existsSync(path.join(box.repo, "marker.txt")), true);
    assert.deepEqual(asked[0]?.questions[0]?.options.map((option) => option.id), ["once", "deny"]);
    assert.deepEqual(rules.list(box.repo), []);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("Deny, Skip, and a typed note come back to the agent as an error, and nothing runs", async () => {
  const box = sandbox();
  try {
    const entries: AuditEntry[] = [];
    const { ask } = answering({ selected: ["deny"], other: "use  git status\nplease" });
    const { executor } = executorFor(box, ask, entries);
    const denied = await executor.run(request("touch ran.txt"));
    assert.equal(denied.isError, true);
    assert.match(denied.text, /The user denied this command/);
    assert.match(denied.text, /The user said: use git status please/);
    assert.equal(existsSync(path.join(box.repo, "ran.txt")), false);
    const skipped = await executorFor(box, async () => JSON.stringify({ skipped: true })).executor.run(request("touch ran.txt"));
    assert.equal(skipped.isError, true);
    assert.equal(entries[0]?.decision, "denied");
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a side agent runs listed commands and is refused the rest without a question", async () => {
  const box = sandbox();
  try {
    const { ask, asked } = answering();
    const entries: AuditEntry[] = [];
    const { executor } = executorFor(box, ask, entries);
    const listed = await executor.run(request("git status", { prompt: false, via: "review" }));
    assert.equal(listed.isError, false); // git status may fail in a bare folder: the reply is still a result
    const refused = await executor.run(request("touch ran.txt", { prompt: false, via: "review" }));
    assert.equal(refused.isError, true);
    assert.match(refused.text, /only run listed read-only commands/);
    assert.equal(asked.length, 0);
    assert.equal(existsSync(path.join(box.repo, "ran.txt")), false);
    assert.deepEqual(entries.map((entry) => [entry.side, entry.decision]), [["review", "listed"], ["review", "refused"]]);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("an empty command, a command over the limit, a busy question, and a cancelled one never run", async () => {
  const box = sandbox();
  try {
    const { executor } = executorFor(box, async () => {
      throw new QuestionRejected("busy", "a question is already open");
    });
    assert.match((await executor.run(request("   "))).text, /Pass the command/);
    const long = await executor.run(request(`echo ${"x".repeat(COMMAND_MAX)}`));
    assert.match(long.text, /Split it into smaller commands/);
    const busy = await executor.run(request("touch ran.txt"));
    assert.equal(busy.isError, true);
    assert.match(busy.text, /already open/);
    const cancelled = await executorFor(box, async () => {
      throw new QuestionRejected("cancelled", "The question was cancelled.");
    }).executor.run(request("touch ran.txt"));
    assert.match(cancelled.text, /cancelled/);
    assert.equal(existsSync(path.join(box.repo, "ran.txt")), false);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("two calls in one turn are asked one after the other", async () => {
  const box = sandbox();
  try {
    let open = 0;
    let most = 0;
    const ask: AskUser = async () => {
      open += 1;
      most = Math.max(most, open);
      await new Promise((resolve) => setTimeout(resolve, 50));
      open -= 1;
      return JSON.stringify({ run: { selected: ["once"] } });
    };
    const { executor } = executorFor(box, ask);
    const replies = await Promise.all([executor.run(request("echo a;")), executor.run(request("echo b;"))]);
    assert.equal(most, 1);
    assert.deepEqual(replies.map((reply) => reply.isError), [false, false]);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("halt kills the command a chat started", async () => {
  const box = sandbox();
  try {
    const { executor } = executorFor(box, answering({ selected: ["once"] }).ask);
    const running = executor.run(request("sleep 30; echo late"));
    await new Promise((resolve) => setTimeout(resolve, 300));
    executor.halt();
    const reply = await running;
    assert.equal((JSON.parse(reply.text) as CommandOutcome).signal, "SIGTERM");
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("run_command is in a chat's map only when the chat can run one, and the side map holds nothing else", async () => {
  const seen: CommandRequest[] = [];
  const runCommand = async (req: CommandRequest) => {
    seen.push(req);
    return { text: "done", isError: false };
  };
  const ask = (async () => "") as never;
  const runSide = (async () => "") as never;
  assert.equal("run_command" in customTools(ask, runSide, {}), false);
  assert.equal("run_command" in customTools(ask, runSide, { propose() {} }), false);
  assert.equal("run_command" in customTools(ask, runSide, { propose() {}, runCommand }), false); // a builder never gets it
  const tools = customTools(ask, runSide, { runCommand });
  assert.equal("run_command" in tools, true);
  assert.equal(await tools.run_command?.execute({ command: "ls", why: " list   it ", timeout_seconds: 30 }, { toolCallId: "t1" }), "done");
  assert.deepEqual(seen[0], { command: "ls", why: "list it", timeoutSeconds: 30, prompt: true, via: "chat", toolCallId: "t1" });
  const side = sideCommandTools(runCommand, "review");
  assert.deepEqual(Object.keys(side), ["run_command"]);
  await side.run_command?.execute({ command: "ls", why: "" }, {});
  assert.equal(seen[1]?.prompt, false);
  assert.equal(seen[1]?.via, "review");
  assert.deepEqual(sideCommandTools(undefined, "review"), {});
  const failing = customTools(ask, runSide, { runCommand: async () => ({ text: "The user denied this command.", isError: true }) });
  const result = await failing.run_command?.execute({ command: "ls", why: "" }, {});
  assert.equal((result as { isError: boolean }).isError, true);
});

test("the tool line for a run_command call is the command, however the stream names the call", () => {
  assert.equal(commandLabel("run_command", { command: "git  status", why: "x" }), "$ git status");
  assert.equal(commandLabel("mcp", { providerIdentifier: "custom-user-tools", toolName: "run_command", args: { command: "ls" } }), "$ ls");
  assert.equal(commandLabel("mcp", { toolName: "run-command", command: "ls" }), "$ ls");
  assert.equal(commandLabel("run_command", {}), "Command");
  assert.equal(commandLabel("shell", { command: "ls" }), null);
  assert.equal(commandLabel("run_review", { prompt: "x" }), null);
});

test("every chat loses the built-in shell, a builder loses the edit tools too, and the prompts tell the agent", async () => {
  const input = { apiKey: "k", modelId: "composer-2", cwd: "/repo", agentId: null, fresh: true, mode: "agent" as const };
  const select = async () => ({}) as never;
  const ask = (async () => "") as never;
  const run = async () => "";
  assert.deepEqual((await agentOptions(input, ask, select, run, {})).disallowedTools, ["shell"]);
  assert.deepEqual((await agentOptions(input, ask, select, run, { runCommand: async () => ({ text: "", isError: false }) })).disallowedTools, ["shell"]);
  assert.deepEqual((await agentOptions(input, ask, select, run, { propose() {} })).disallowedTools, ["shell", "edit", "delete", "applyAgentDiff", "generateImage", "task"]);
  assert.ok(buildPrompt("hello", null).includes(RUN_COMMAND));
  const agentPrompt = buildAgentPrompt({ agentName: "A", prompt: "", skills: [], memoryFile: "/m", workspaceRoot: "/w", text: "hello", seed: null });
  assert.ok(agentPrompt.includes(RUN_COMMAND));
});

test("the audit log writes private JSON lines, hides secrets, prunes old days, and never throws", () => {
  const box = sandbox();
  try {
    let moment = new Date("2026-12-17T10:00:00Z");
    const log = createAuditLog({ userDataDir: box.data, now: () => moment });
    const dir = path.join(box.data, "audit");
    mkdirSync(dir, { recursive: true, mode: 0o700 }); // the log keeps a folder that already exists as it is
    for (const day of ["2026-10-01", "2026-12-01"]) writeFileSync(path.join(dir, `${day}.jsonl`), "{}\n");
    log.record({ chat: "api", tool: "run_command", summary: "curl -H 'Authorization: Bearer abc123' https://x", status: "ok", decision: "once", exitCode: 0, durationMs: 12 });
    log.record({ chat: "api", tool: "read", summary: "src/a.ts", status: "ok", side: "review" });
    moment = new Date("2026-12-18T10:00:00Z");
    log.record({ chat: "web", tool: "edit", summary: "a.ts", status: "error" });
    assert.deepEqual(readdirSync(dir).sort(), ["2026-12-01.jsonl", "2026-12-17.jsonl", "2026-12-18.jsonl"]);
    assert.equal(statSync(path.join(dir, "2026-12-17.jsonl")).mode & 0o777, 0o600);
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    const rows = readFileSync(path.join(dir, "2026-12-17.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    assert.equal(rows.length, 2);
    assert.equal(String(rows[0]?.summary).includes("abc123"), false);
    assert.equal(rows[0]?.decision, "once");
    assert.equal(rows[0]?.exitCode, 0);
    assert.equal(rows[1]?.side, "review");
    assert.equal(redact("export API_KEY=sk-live_abcdef123456 && run").includes("abcdef123456"), false);
    assert.equal(redact("git status"), "git status");
    assert.equal(cleanSummary(`  ${"x ".repeat(400)}`).length, 500);
    const blocked = createAuditLog({ userDataDir: path.join(box.data, "audit", "2026-12-17.jsonl") }); // a file where the folder should be
    assert.doesNotThrow(() => blocked.record({ chat: "api", tool: "read", summary: "x", status: "ok" }));
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the two new commands take no input", () => {
  for (const channel of ["flow:audit.open", "flow:commands.clear"] as const) {
    assert.equal(COMMANDS[channel].input.safeParse({}).success, true);
    assert.equal(COMMANDS[channel].input.safeParse({ extra: 1 }).success, false);
    assert.equal(COMMANDS[channel].output.safeParse({}).success, true);
  }
});

function holdingAgents(seen: Delegates[]): (ask: unknown, delegates?: Delegates) => AgentService {
  return (_ask, delegates = {}) => {
    seen.push(delegates);
    return {
      prepare() {},
      async listModels() {
        return [];
      },
      async ensure() {
        return { agentId: "agent-1", restored: false };
      },
      async beginSend() {
        // No done event: the run stays open until Stop.
      },
      async cancel() {},
      async dispose() {},
    };
  };
}

test("a repo chat gets run_command, a builder does not, and Stop kills that chat's commands", async () => {
  const box = sandbox();
  mkdirSync(path.join(box.root, "web", ".git"), { recursive: true });
  const seen: Delegates[] = [];
  const killed: string[] = [];
  const entries: AuditEntry[] = [];
  const runner: CommandRunner = {
    run: async () => ({ exit_code: 0, signal: null, timed_out: false, stdout: "ok", stderr: "", truncated: false }),
    killAll: (chat) => killed.push(chat),
  };
  const store = createSettingsStore({ userDataDir: box.data, secrets });
  store.save({ folder: box.root, model: "composer-2" });
  store.setKey("test-key");
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: box.data }),
    files: { seenDirty: () => 0, clearDirty: () => {} } as never,
    emit: () => {},
    listModels: async () => [],
    createAgents: holdingAgents(seen) as never,
    commands: { rules: createCommandRules({ userDataDir: box.data }), runner },
    audit: { record: (entry) => entries.push(entry), folder: () => box.data },
  });
  try {
    await manager.send("api", "hello");
    const runCommand = seen[0]?.runCommand;
    assert.equal(typeof runCommand, "function");
    const reply = await runCommand?.(request("git status"));
    assert.equal((JSON.parse(reply?.text ?? "{}") as CommandOutcome).stdout, "ok");
    assert.equal(entries.at(-1)?.decision, "listed");
    await manager.stop("api");
    assert.deepEqual(killed, ["api"]);
    const builder = manager.startBuilder("web", "skill");
    await manager.send(builder.name, "make a skill");
    assert.equal(seen.at(-1)?.runCommand, undefined);
    assert.equal(manager.auditFolder(), box.data);
    manager.clearCommandRules();
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("without commands or an audit log the manager refuses the two actions and chats get no command tool", async () => {
  const box = sandbox();
  const seen: Delegates[] = [];
  const store = createSettingsStore({ userDataDir: box.data, secrets });
  store.save({ folder: box.root, model: "composer-2" });
  store.setKey("test-key");
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: box.data }),
    files: { seenDirty: () => 0, clearDirty: () => {} } as never,
    emit: () => {},
    listModels: async () => [],
    createAgents: holdingAgents(seen) as never,
  });
  try {
    await manager.send("api", "hello");
    assert.equal(seen[0]?.runCommand, undefined);
    assert.throws(() => manager.auditFolder(), /not available/);
    assert.throws(() => manager.clearCommandRules(), /not available/);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});
```

**Depends on**: Steps 2 to 14

### ✅ Step 16: Update documentation

Landed: D-28 (shell is `/bin/zsh -lic`, from gate G5), D-12 heading, D-13 sentence, Q-4, and the architecture, ai-service, session, IPC, README, and custom-tools updates. `custom-tools.md` was not in the file list; the tools table and the `Agent.create` paragraph the step named now live there. D-11 lists the sixth prompt line, and D-19 no longer says the reviewer has the built-in shell.

**File**: `docs/decisions.md`

**Changes**:
- New D-28 after D-27.
- D-12 gets "(superseded by D-28)" in its heading.
- D-13 keeps its text and gets one sentence.
- The Q-4 row points to D-28.
- The spike results are filled in from Step 1.

**Code Location**: After D-27 (around line 204), the D-12 heading (line 73), D-13 (line 79), and the Q-4 row (line 213).

**Example Implementation**:

```markdown
### D-28: Shell commands go through run_command, with approval (accepted)

Supersedes D-12.

- The SDK's `shell` tool is in `disallowedTools` for every chat, the reviewer, and the architect. Edits are unchanged and still run without asking.
- `run_command` is a custom tool in `custom-tools.ts`. A command that parses as one simple command and is on the default list (`git status|diff|log|show|rev-parse`, `gh pr view|diff|checks|list`, `gh issue view|list`, `ls`, `pwd`, `rg`, with the flags that write files or run programs removed) runs at once. Anything else asks through the same question form `ask_user_question` uses: Allow once, Always allow, Deny. A typed note on a denial goes back to the agent.
- A compound command (`; & | < > $( )`, a backtick, a newline, a wildcard) always asks, and Always allow is never offered for it. Always allow is also not offered for `sudo`, `rm`, `curl`, a shell, `env`, `xargs`, `find`, and similar commands.
- Always allow saves the exact words for one repo path in `userData/command-rules.json`. The file is never read from a workspace. Setup has a button that forgets every saved command.
- The reviewer and the architect get `run_command` in a stricter form: a command that is not listed or saved is refused with no card.
- A command runs through `/bin/zsh -lc` in the repo folder with a short environment, a 120 second default timeout (600 at most), and output capped at 30 000 characters. Stop, a run error, a reset, a folder or key change, and quit kill the commands that chat started.
- Every tool call and every command decision is written to `userData/audit/YYYY-MM-DD.jsonl` (30 days, mode `0600`, secrets hidden, no file contents or results). Setup has a button that opens the folder.
- Limits, stated in Setup: an approved `npm test` runs whatever the project defines, and the built-in `read` tool reads any file. Project hooks and MCP servers loaded through `settingSources` can add their own tools. File edits are not gated. Plan mode is still a conversation mode (D-13).
- Spike results (YYYY-MM-DD, `npm run spike:command`): G1 built-in shell unused with `run_command` present: <result>. G2 a 180 second wait inside the tool: <result>. G3 a Task subagent keeps the shell: <result>. G4 reviewer-shaped agent: <result>. G5 `zsh -lc` finds node, gh, git: <result>. G6 stream name for a custom tool: <result>.

**Reason:** Valentin, 2026-12-18. The SDK has no approval callback in headless local mode (Mango spike S3), so Mango supplies the tool and owns the approval.
**Rejected:** access levels (read-only, edit, full): a blunt switch with a large surface and no approval; the SDK sandbox (it confines, it does not ask); a `beforeShellExecution` hook (headless it cannot ask, and Mango would write hook files into the user's repos); a dedicated approval card in v1 (the question form is reused).
```

D-13 gets this sentence at the end of its first paragraph: `Plan stays a conversation mode, not a tool lock (D-28 does not change that).` The D-12 heading becomes `### D-12: No read-only mode in v1 (superseded by D-28)`. The Q-4 row becomes: `**Answered (Valentin, 2026-11-05):** not in v1. Superseded 2026-12-18: shell commands ask before they run. See D-28`.

**File**: `docs/architecture.md`

**Changes**:
- Add module rows for `command-policy.ts`, `command-runner.ts`, `command-executor.ts`, `command-rules.ts`, and `audit-log.ts`, with a Never column.
- Update the `custom-tools.ts` row, the `prompt.ts` row, and the `agent-prompt.ts` row.
- Replace the first sentences of the safety bullet on line 144.
- Add `command-rules.json` and `audit/` to the Data ownership table.

**Code Location**: The module table (around lines 70-90), the data ownership table, and line 144.

**Example Implementation**:

```markdown
| `command-policy.ts` | Whether one shell command runs at once or asks: the parse, the default list, the never-remember list, the timeout clamp | Run a command, read a file, or import Electron or the SDK |
| `command-runner.ts` | Running one command through a login shell, the short environment, the timeout, the output cap, and killing a chat's commands | Decide what may run, import Electron or the SDK, or return a secret |
| `command-executor.ts` | One chat's `run_command`: decide, ask through the question pipeline, run, and write the audit line | Import Electron or the SDK |
| `command-rules.ts` | `command-rules.json` (the commands the user chose to always allow, per repo path) | Read a workspace file, or write a mode other than `0600` |
| `audit-log.ts` | `audit/YYYY-MM-DD.jsonl`: one line per tool call and per command decision, secrets hidden | Write file contents or tool results, or throw |
```

The `custom-tools.ts` row now lists `ask_user_question`, `run_review`, `run_architect`, and, when a callback is passed, `run_command`, `run_repo`, and `ask_agent`. The `prompt.ts` row adds "run-command line" after "side-agent line". The `agent-prompt.ts` row is unchanged except that it now includes the same line.

Line 144 starts: `- The built-in shell is denied for every chat. The agent runs commands through the \`run_command\` tool: listed read-only commands run at once and anything else asks (D-28). Edits still run without approval in headless local mode (Mango spike S3). The setup screen says so. Plan mode is a conversation mode (D-13), not a tool lock.` The rest of that bullet (`settingSources`, the fixed prompt lines) stays, with "a line that says commands go through `run_command`" added to the list of lines.

Data ownership rows:

```markdown
| Commands the user always allows | `command-rules.ts` | `userData/command-rules.json`, per repo path, mode `0600` | No |
| Audit log | `audit-log.ts` | `userData/audit/YYYY-MM-DD.jsonl`, 30 days, mode `0600` | No. `flow:audit.open` opens the folder in Finder |
```

**File**: `docs/ai-service.md`

**Changes**:
- Add `run_command` to the tools table and to the line-13 file list.
- Replace the paragraph that says the side agent receives no `customTools`.
- Update the builder paragraph (`shell` was already denied there).
- Update the paragraph at line 158 that says a tool for a side agent must be passed on `Agent.create`.

**Code Location**: Lines 13, 79-86, 90, and 158.

**Example Implementation**:

```markdown
| `run_command` | Parses the command, runs it at once when it is listed or saved, otherwise asks through the question form, then runs it in the repo folder. The result is `{ exit_code, signal, timed_out, stdout, stderr, truncated }`, or an error for a denial | A tool line, `$ <command>`, then a question card when the command needs approval |
```

```markdown
The side agent is created inside `runSideAgent`. Its options set `cwd` and `settingSources`. The reviewer's `tools` list is `read`, `grep`, `glob`, `ls`, and `mcp` (without `mcp`, its command tool is hidden), and the architect denies `shell` and `task`. Both receive `customTools` with only `run_command`, in a form that never asks: a command that is not listed or saved is refused. They cannot call `ask_user_question`, `run_review`, or `run_architect`.
```

```markdown
Every chat has `disallowedTools: ["shell"]`, set in `agentOptions` on every create and every resume, because the SDK does not store it. A chat runs commands only through `run_command`, which `session-manager.ts` supplies as `delegates.runCommand` from a per-chat executor. A chat created without `commands` (the existing checks) gets no command tool.
```

**File**: `docs/session-and-questions.md`

**Changes**:
- Mention that `run_command` uses the question flow, in the Question flow section.
- Add the sixth line to the fixed prompt lines.
- Add the halt rule next to Cancel.

**Code Location**: Lines 70, 100-103, and 115.

**Example Implementation**:

```markdown
`run_command` uses the same question flow for an approval. The question has the id `run`, the title `Run a command in <folder>?`, a prompt of `$ <command>` and the agent's reason, and the options `once`, `always` (only when offered), and `deny`. A skip, a typed note without a choice, and any other answer are a denial. Two calls in one turn are asked one after the other, because only one question is open at a time.
```

```markdown
- **Cancel.** `chat.stop`, a run error, app quit, and a folder or key change reject the pending promise, emit `question.closed` with `cancelled`, clear the map, and kill the commands that chat started.
```

The prompt paragraph changes from "five fixed lines" to "six fixed lines" and adds: `The sixth says the built-in shell is not available and that commands run through `run_command` (D-28).` A custom agent chat gets the same line.

**File**: `docs/ipc-contract.md`

**Changes**:
- Two rows in the commands table, after `flow:builder.model`.
- The "No command returns..." rule gains the audit and rules paths.

**Code Location**: After line 68.

**Example Implementation**:

```markdown
| `flow:audit.open` | none | `{}` | Opens the audit folder in Finder. The window never receives the path. `io_error` when it cannot open |
| `flow:commands.clear` | none | `{}` | Forgets every command the user chose to always allow. `io_error` when the file cannot be written |
```

The rule that no command returns a path outside the chosen folder already covers both commands: neither returns a path.

**File**: `README.md` and `docs/README.md`

**Changes**:
- `README.md`: add one sentence after the Agents paragraph: `The agent asks before it runs most shell commands. Read-only commands such as git status run at once, and every tool call is written to a local audit log you can open from Setup.`
- `docs/README.md` line 13: add "D-28 for shell approvals" to the `decisions.md` row, next to D-26.

**Depends on**: Steps 1 to 15

## UI/UX Considerations

- The approval card is the existing question card. Its title names the folder, its body shows `$ <command>` and the reason, and it has the radio choices, an Other field, Submit, and Skip. The Other field doubles as the place to say why a command is denied. The card is focusable and keyboard operable like any question.
- While the card is open the chat is in `awaitingAnswer`: the composer is disabled and Stop is shown. The left menu already marks a repo with a pending question, so an approval in another chat is visible.
- A command that runs shows a tool line, `$ git status`, with running, then done or failed. A denied command shows the card in its answered state (the question message stays in the chat), and a failed or refused call shows as failed.
- Setup gets a Commands section after Mode: two sentences, a note about the limits, and two buttons. Forgetting asks with `window.confirm` first. A failure shows under the buttons in the error style the other sections use.
- No new visual system: `setup-field`, `meta`, `setup-notes`, `secret`, `btn`, and `question-card` already exist. The only style change is `white-space: pre-wrap` on question prompts.

## Edge Cases

- **Compound command**: always asks, never remembered. Step 3 (`parseCommand`, `decide`), Step 8 (the option list).
- **Quoted metacharacters**: `echo "a; b"` is simple and not listed, so it asks, and Always allow is offered. Step 3.
- **A command longer than 1500 characters**: refused before any card, so the user never approves text they cannot see. Step 8.
- **A command that spawns nothing** (a missing folder, a bad shell): `exit_code: null` and the error text in `stderr`. Step 5.
- **Two `run_command` calls, or `run_command` and `ask_user_question`, in one turn**: the executor serializes its own approvals. If `ask_user_question` holds the slot, the executor returns the "question is already open" error and the agent calls again. Step 8.
- **Stop while a card is open**: `closePending` rejects the question, the executor returns "cancelled", and nothing runs. Steps 8 and 11.
- **Stop while a command runs**: `halt` kills its process group. The tool result goes to a run that is already stopped. Steps 5 and 11.
- **A command that starts a background process**: the shell exits, the pipes are closed after 500 ms, and the process keeps running outside Mango's control. Out of scope, documented. Step 5.
- **Output over 30 000 characters**: the first and last halves of each stream are kept with a "characters left out" line, and `truncated` is true. Step 5.
- **A command that never ends**: killed at the timeout, `timed_out: true`. Step 5.
- **The user never answers**: the run waits, as for any question. Stop releases it. Step 11.
- **Window reload while a card is open**: the pending question comes back through `chat.state`. Existing behavior, Step 8 reuses it.
- **A damaged `command-rules.json`**: no rules, so commands ask. A write failure on Always allow still runs the command once. Step 4.
- **A hand-edited rule for `sudo` or `rm`**: ignored, because the never-remember check runs first. Step 3.
- **A saved rule for another repo or a worktree**: keyed by the real path of the chat's folder, so it does not apply elsewhere. Step 12 passes `repo.path`.
- **Reviewer asks for a command that is not listed**: refused with a message that points to `read`, `grep`, and `glob`. Steps 7 and 8.
- **Side agent runs while the main chat holds an open card**: not possible, because the main chat is waiting on `run_review` and has no card open.
- **The built-in shell reappears**: it cannot, because `disallowedTools` is set on every create and resume. If gate G3 shows a Task subagent keeps the shell, `task` is denied too. Step 10.
- **A project hook or MCP server offers its own shell**: not controlled. The audit log records the call, and D-28 says so. Step 16.
- **The audit log cannot be written**: one console warning, the run goes on. Step 6.
- **A builder chat**: no `run_command` and no shell. Steps 7, 10, and 12.
- **Checks that build the manager without `commands`**: chats get no command tool and nothing else changes. Step 12.

## Testing Checklist

Run these from `/Users/valentinbarakov/Projects/flowFE`.

1. `npm run typecheck`. It covers `tsconfig.json` and `tsconfig.renderer.json`.
2. `npm run check:command`. All cases in Step 15 pass.
3. `npm run check:builder` (the patched `disallowedTools` test, and the rest of the builder checks).
4. `npm run check:agents`, `npm run check:repos`, `npm run check:sidebar`, `npm run check:worktree`, `npm run check:tools`, `npm run check:questions`. They build managers and prompts without `commands` and must still pass.
5. `npm run build`.
6. `npm run spike:command` with a real key. Record the results in D-28. Branch on G3 and G5 as Step 1 says.
7. Manual, `npm start`, a workspace with two repos:
   - Ask the agent to run `git status`. No card. The tool line reads `$ git status`.
   - Ask it to run `npm test`. A card shows `$ npm test` and the reason. Choose Allow once, then Submit. It runs. Ask again: it asks again.
   - Ask for it again and choose Always allow. Ask a third time: no card. In the second repo it still asks.
   - Ask for `git status; echo hi`. A card with no Always allow.
   - Deny a command with a note in Other. The agent's next message refers to the note and does not retry the command another way.
   - Start a command that takes a minute (`sleep 60`), approve it, press Stop. The `sleep` process is gone (`pgrep sleep`).
   - Open a card and press Stop. The card shows Cancelled and nothing runs.
   - Ask the agent to review a pull request. `gh pr view` and `git diff` run in the reviewer without a card. A write attempt is refused.
   - Reload the window (View, Reload) while a card is open. The same card comes back.
   - Setup: Open audit log opens Finder on `audit/`. The file has the lines you just caused, the command text, and no secrets. Forget approved commands, confirm, and the Always-allowed command asks again.
8. Check `~/Library/Application Support/Mango/audit/` (the app's data folder) is mode `0700` and the day file is `0600`, and the same for `command-rules.json`.

## Files to Modify

- ✅ `scripts/command-spike.ts` (new), Step 1
- ✅ `package.json`, Step 2
- ✅ `src/main/chat/command-policy.ts` (new), Step 3
- ✅ `src/main/store/command-rules.ts` (new), Step 4
- ✅ `src/main/chat/command-runner.ts` (new), Step 5
- ✅ `src/main/store/audit-log.ts` (new), Step 6
- ✅ `src/main/chat/custom-tools.ts`, Step 7
- ✅ `src/main/chat/command-executor.ts` (new), Step 8
- ✅ `src/main/chat/tool-summary.ts`, Step 9
- ✅ `src/main/chat/stream.ts`, Step 9
- ✅ `src/main/chat/prompt.ts`, Step 9
- ✅ `src/main/chat/agent-prompt.ts`, Step 9
- ✅ `src/main/chat/agent-service.ts`, Step 10
- ✅ `src/main/chat/chat-session.ts`, Step 11
- ✅ `src/main/chat/session-manager.ts`, Step 12
- ✅ `src/shared/ipc.ts`, Step 13
- ✅ `src/main/ipc.ts`, Step 13
- ✅ `src/main/index.ts`, Step 13
- ✅ `src/renderer/setup/CommandsSetup.tsx` (new), Step 14
- ✅ `src/renderer/setup/Setup.tsx`, Step 14
- ✅ `src/renderer/app/use-setup.ts`, Step 14
- ✅ `src/renderer/app/AppScreen.tsx`, Step 14
- ✅ `src/renderer/styles.css`, Step 14
- ✅ `scripts/instruction-builder-check.ts`, Step 15
- ✅ `scripts/command-check.ts` (new), Step 15
- ✅ `docs/decisions.md`, `docs/architecture.md`, `docs/ai-service.md`, `docs/session-and-questions.md`, `docs/ipc-contract.md`, `docs/custom-tools.md`, `docs/README.md`, `README.md`, Step 16

## Implementation Order

1. Step 1 (the spike) first. It can run while the rest is built, but G3 and G5 change Steps 10 and 13.
2. Step 2.
3. Steps 3, 4, 5, and 6 in any order, in parallel. None depends on another.
4. Step 7, then Step 8.
5. Step 9 (can run in parallel with Step 8).
6. Step 10, then Step 11, then Step 12.
7. Step 13, then Step 14.
8. Step 15.
9. Step 16 last, with the spike results filled in.

## Documentation Update

See Step 16. D-28 supersedes D-12, and the architecture, AI service, session, IPC, custom-tools, and README docs change because the change adds a concept (shell approval), a data file (`command-rules.json`), a log (`audit/`), a tool (`run_command`), and two commands.

Not affected: `docs/dependency-graph.md` (import direction is unchanged; it does not list every chat file) and `docs/project-graph.md` (no new folder).

## Open Questions

These change the design, so the spike answers them before the steps that depend on them are final.

Recorded answer (2026-12-18): the spike (Step 1) answers each question below. Continue, and stop only if a gate says to redesign or to decide with the owner.

1. **Does a Task subagent keep the built-in shell (G3)?** If it does, `task` is denied for every chat and the subagent cards go away. Step 10. **Answer (2026-12-18):** no. Gate: keep Task. `task` was not denied.
2. **Does a long wait inside a custom tool survive (G2)?** If the SDK times out the tool, an approval card cannot wait indefinitely and needs a time limit, or the tool must return a "waiting" result. Step 8. **Answer (2026-12-18):** yes. A 180 second wait returned.
3. **Does `zsh -lc` find `node`, `gh`, and `git` with a Finder-launch `PATH` (G5)?** If not, use `-lic`, and check that its prompt noise does not leak into `stdout`. Step 13. **Answer (2026-12-18):** `-lc` missed node. `-lic` found node, gh, and git. Gate: use `-lic`. `index.ts` passes `args: ["-lic"]`.
4. **What name and arguments does the stream give for a custom tool call (G6)?** `commandLabel` assumes the call's name or its `toolName` contains `run_command`. If neither does, the tool line and the audit skip fall back to `toolDetail`. Step 9. **Answer (2026-12-18):** name `mcp`, `args.toolName` `run_command`, `args.args.command` the command.
5. **Does a reviewer with `tools: [read, grep, glob, ls, mcp]` see only its `run_command` and the project's MCP servers (G4)?** If a project MCP server can write files, the reviewer is no longer read-only. The docs state this either way. Step 10. **Answer (2026-12-18):** build. The reviewer calls `run_command`, cannot write a file, and has no built-in shell.

## Review fixes

2026-12-18: Redaction now hides a prefixed token, password, or API key, an `Authorization` scheme plus its value, and a `://user:pass@` URL. A wrapped `run_command` is treated as Mango's only when `providerIdentifier` or `serverIdentifier` is `custom-user-tools`. The command check covers one audit line per call and phase, skipped `run_command` events, the reviewer `side` tag, and `halt` on done, error, and dispose. A second identical command in one turn reads the saved rule inside the approval lock, and the rule is saved before that lock is released. The superseded access-levels plan is deleted. Setup shows "Saved commands cleared" after Forget approved commands. The docs name the `run_command` exception.

2026-12-18: `cleanSummary` caps its input at twice `AUDIT_SUMMARY_MAX` before `redact`, then still keeps the first `AUDIT_SUMMARY_MAX` characters. A long space-free command, including a refused one recorded in full, no longer runs the token rule on the whole string. The command check records that case and asserts the stored summary stays within the cap.
