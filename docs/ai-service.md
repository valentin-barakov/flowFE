# AI service

One git repo has one local Cursor agent (`@cursor/sdk`, local runtime, D-2). The app adds its own tools by passing a `customTools` map. The SDK exposes that map to the model as an MCP server named `custom-user-tools`. The tools need no approval. Their `execute` callbacks run in this Electron main process.

The window never sees the SDK, the API key, or a tool callback. `chat-session.ts` owns the chat state and calls the agent service. `agent-service.ts` is the only place that creates, resumes, sends, and cancels. `stream.ts` turns the run into Mango events. `custom-tools.ts` is the only place a new tool is defined.

| File | Role |
|------|------|
| `src/main/index.ts` | Builds the services and passes `createAgents` into the session manager |
| `src/main/chat/session-manager.ts` | One session per repo. Bridges the question callback into the session |
| `src/main/chat/chat-session.ts` | `ensure`, then `beginSend`. Owns the pending question |
| `src/main/chat/agent-service.ts` | `Agent.create`, `Agent.resume`, `send`, cancel, dispose, the side agent |
| `src/main/chat/custom-tools.ts` | The tool map: `ask_user_question`, `run_review`, `run_architect`, and, when a callback is passed, `run_repo` and `ask_agent` |
| `src/main/chat/stream.ts` | SDK messages become `delta`, `tool`, `usage`, `done`, and `error` |
| `src/main/chat/prompt.ts` | The lines prepended to each send, including when to call a tool |
| `src/main/chat/agent-prompt.ts` | The text put in front of each message of an agent chat |
| `src/main/chat/tool-summary.ts` | The one-line detail on a tool row, taken from the call's arguments |
| `src/main/chat/agent-errors.ts` | `Cancelled` and `AgentCallError` |

## What happens on a send

```mermaid
sequenceDiagram
    participant Session as chat-session
    participant Agent as agent-service
    participant SDK as Cursor agent
    participant Tools as custom-tools
    participant Stream as stream.ts

    Session->>Agent: ensure(cwd, model, mode)
    Agent->>Tools: customTools(ask, runSideAgent)
    Agent->>SDK: Agent.create or Agent.resume with local.customTools
    Session->>Agent: beginSend(prompt)
    Agent->>Tools: customTools(ask, runSideAgent)
    Agent->>SDK: send(prompt, local.customTools)
    loop stream
        SDK-->>Stream: SDK message
        Stream-->>Session: delta, tool, usage, or contextReset
    end
    SDK-->>Session: done or error
```

`chat-session.ts` calls `ensure` first. When the in-memory agent is missing, the folder changed, or the send is fresh, `ensure` builds options in `agentOptions` and calls `Agent.create`. A saved `agentId` is tried with `Agent.resume` first, for at most 10 seconds, and a failed resume falls through to create.

`beginSend` then calls `agent.send`. The prompt is the user's text plus the lines from `buildPrompt` in `prompt.ts`. Those lines tell the model when to call a tool. They do not register the tool.

Repo and worktree chats get the workspace folder's skills and rules, listed by name and file, when the workspace folder is not itself the repo. Agent chats and builder chats do not.

A per-send `customTools` replaces the map stored on the agent for that run. Both `agentOptions` and `beginSend` pass a new map, so a tool added to only one of them disappears on the other path.

The map is built by calling `customTools(ask, runSideAgent)` in both places. `agentOptions` puts it on `local.customTools` for `Agent.create` and `Agent.resume`. `beginSend` puts it on `local.customTools` for `agent.send`.

`settingSources: ["project", "user"]` also loads the folder's own hooks, skills, and MCP servers, and the user layer. Those servers are configured outside this app. This document is about the tools the app itself adds.

## The question callback

`ask_user_question` blocks inside `execute` until the user answers. The session does not exist yet when the agent service is constructed, so `session-manager.ts` passes a bridge.

`session.ask` mints a question id, persists the question, and returns a promise. The window sends `question.answer` or `question.skip`. The promise resolves to a JSON string, which `execute` returns to the model. The rules for one pending question, validation, and skip are in [session-and-questions.md](session-and-questions.md). The choice of a custom tool over native `askQuestion` is D-4.

The bridge looks like this:

```typescript
const bridge: { ask: AskUser | null } = { ask: null };
const agents = options.createAgents((request) => {
  const ask = bridge.ask;
  if (ask === null) return Promise.reject(new QuestionRejected("cancelled", QUESTION_CANCELLED));
  return ask(request);
});
const session = createRepoSession({ repoName, repoPath, store, agents, files, emit });
bridge.ask = (request) => session.ask(request);
```

`index.ts` also builds an agent service that only lists models. Its `ask` rejects. That service never sends, so its tools never run. A new required argument on `createAgentService` still has to be passed at both call sites in `index.ts`.

## The tools

| Tool | What `execute` does | What the chat shows |
|------|---------------------|---------------------|
| `ask_user_question` | Waits for the form. The result is `{ skipped: true }` or an object keyed by question id | No tool row. The question card is the display |
| `run_review` | Starts a second agent on `claude-sonnet-5-5`, limited to read, grep, glob, ls, and shell. Returns that agent's text | A tool row, "Review on Sonnet 5.5", and a temporary left-menu row while it runs |
| `run_architect` | Starts a second agent on the same model. It may edit and cannot launch a Task. Returns that agent's text | A tool row, "Plan on Sonnet 5.5", and the same kind of left-menu row |

`run_review` and `run_architect` are D-19. One side agent runs at a time. Stop cancels it. Its transcript is not written to the chat file. The tool result is the report that stays in the chat.

The side agent is created inside `runSideAgent`. Its options set `cwd` and `settingSources` only. It does not receive `customTools`, so it cannot call `ask_user_question`, `run_review`, or `run_architect`.

## The builder agent

Create with AI opens a builder chat (D-27). The session binds that chat's `mode` to `agent`, so it stays in agent mode when Setup is in plan mode. When the chat's delegates include `propose`, `agentOptions` sets `disallowedTools` to `shell`, `edit`, `delete`, `applyAgentDiff`, `generateImage`, and `task`. `mcp` is not in that list, so the custom tools still run. Those tools are only `ask_user_question` and `propose_instruction`. The chat does not get `run_review` or `run_architect`. `settingSources` stays `["project", "user"]`. `propose_instruction` checks the draft and emits `builder.draft`. It does not write a file. A `propose_instruction` call is shown as one line, `Draft skill: <name>` or `Draft rule: <name>`.

A builder chat starts on the app model. `flow:builder.model` gives that one chat its own model, which the session binding returns to `resolveModel`. The pick is not saved and is gone when the builder closes.

## How a call is shown

`stream.ts` turns a `tool_call` message into a `tool` event. `chat-session.ts` stores it when the call finishes.

- `isQuestionTool` drops `ask_user_question`, because the card replaces the row.
- `sideSummary` gives `run_review` and `run_architect` their fixed labels.
- Every other call uses `toolDetail` in `tool-summary.ts`. The line is the first useful argument: a command, a search, or a path relative to the repo.

A call with none of those special cases shows a row named after the tool, with a detail taken from its arguments.

## Add a tool

1. Add a function in `src/main/chat/custom-tools.ts` that returns a `CustomTool`, and put it on the object `customTools` returns. The object key is the name the model calls. The existing names are snake_case.

```typescript
function ticketTool(): CustomTool {
  return {
    description: "Look up one ticket by its key and wait. The result is the ticket summary.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        key: { type: "string", description: "The ticket key, such as CNS-1234." },
      },
      required: ["key"],
    },
    execute: async (args) => {
      const key = typeof args.key === "string" ? args.key.trim() : "";
      if (key === "") return toolError("Pass key: the ticket key.");
      try {
        return await fetchSummary(key);
      } catch (error) {
        const message = error instanceof Error ? error.message : "The lookup failed";
        return toolError(message.slice(0, 400));
      }
    },
  };
}
```

`inputSchema` is plain JSON Schema. The SDK does not parse it. `execute` checks `args` itself. A success is a string, and that string is what the model reads next. An expected failure returns `toolError(...)`, which is already in this file. `execute` may await. `context.toolCallId` is set when the call should be tied to something on screen, as the question tool does.

This file does not import `@cursor/sdk` (D-2). It does not import Electron.

2. Tell the model when to call it, when the description is not enough. Add a constant in `prompt.ts` and put it in the `parts` array inside `buildPrompt`, next to `ASK_USER` and `SIDE_AGENT`. That line is sent at the start of every message. The stored user message stays the user's own words.

3. Change the chat display only when the default row is wrong. A fixed label is a branch in `sideSummary` in `stream.ts`. A card instead of a row is a skip, the way `isQuestionTool` skips the question tool. A new argument key that should appear on the row goes in `KEYS` in `tool-summary.ts`.

4. Run `npm run typecheck`. A display change also runs `npm run check:tools`. A change to the question schema also runs `npm run check:questions`.

## Add a dependency

`customTools` currently takes two callbacks: `ask` (show a form and wait) and `runSide` (run the reviewer or the architect). A tool that needs anything else takes it as another argument. The same argument is passed at both call sites, `agentOptions` and `beginSend`.

Where the value comes from depends on who owns it.

**A service that already exists in main** (Jira, GitHub, the settings store). `index.ts` constructs it and can close `createAgents` over it. `createAgentService` grows a field, and `customTools` receives the function it needs, not the whole service. The tool returns text. It does not receive the renderer, and it does not put a token or the Cursor API key into the string it returns. Run errors are scrubbed in `stream.ts`. A tool result is not.

**Something that lives on the chat session** (the current run, a promise the window completes). Copy the question bridge in `session-manager.ts`. The agent service is created before the session, so the callback starts as a holder and the session fills it in after `createRepoSession`. The question tool is the example.

**State inside the agent service** (cancel, the open folder, the side agent). `runSideAgent` is already closed over by the map. A new callback next to it can read that state. It stays in `agent-service.ts` and is passed into `customTools`. The tool file keeps the schema and the `execute` body.

The list-models service in `index.ts` must still construct. Pass a stub for a dependency that service will never call.

A tool that should also be available to the reviewer or the architect has to be passed on that agent's `Agent.create` inside `runSideAgent`. Today that create does not set `customTools`. Giving it the same map would let the side agent call `run_review` and `run_architect` again, so pass only the tools that agent should have.

If a `tools` allowlist is ever set on the chat agent, it must include `"mcp"`. Without that name the SDK hides `custom-user-tools` and every custom tool disappears. The reviewer already uses an allowlist (`read`, `grep`, `glob`, `ls`, `shell`) and therefore has no custom tools.

## Rules

- Register a tool by adding it to the object in `customTools`. There is no second registry.
- Pass the map from both `agentOptions` and `beginSend`.
- Validate arguments inside `execute`. Return `toolError` for a bad call or a handled failure.
- Keep `@cursor/sdk` inside `agent-service.ts` and `stream.ts`.
- Keep secrets out of tool results, logs, and the prompt.
- One pending question at a time, and one side agent at a time. A second call fails with an error result or `AgentCallError`.
- The side agent's transcript is temporary. The tool's return string is the part the chat keeps.

## Custom agents

An agent chat uses the same local SDK agent as a normal chat, with `cwd` set to the workspace folder. Mango does not use the SDK `systemPrompt` option. Instead `buildAgentPrompt` puts the agent's role, prompt, and skill list in front of each message. The skill list names each SKILL.md file by absolute path; the agent reads a file when it needs it. Private skills are files in the app data folder, so the agent must be able to read absolute paths there (see D-26).

The prompt is built on every send. Editing an agent changes the next message of every open chat. A deleted agent makes `send` fail with `not_found` before anything is written.

Each agent has a notes file, `agent-memory/<agentId>.md` in the app data folder. `buildAgentPrompt` adds its absolute path and three rules: read it first, add short notes for later chats when you finish, and never write secrets in it. The file is created empty on every send when it is missing, so the first read does not fail. The prompt carries only the path, not the notes, so a long memory does not grow the prompt. All chats of one agent share the file, and the last write wins. Like private skills, the file is outside the workspace, so it depends on the same open question: the Cursor agent must be able to read and write an absolute path in the app data folder (see D-26).

A closed chat is not a different kind of chat. It is a chat record with `archived: true`. Opening it clears the flag, and the next message resumes the same chat file the way a restart does.

A custom agent chat has one more tool, `run_repo`. A normal chat does not. The tool takes a repo folder name and a message. The main process checks the name against `listRepos` of the workspace folder, then uses the same `send` as New chat. The tool waits until that run settles and returns the reply, clipped at 20 000 characters. The full reply stays in the repo chat. The repo agent runs with that repo as its working folder and with the normal chat prompt, not the custom agent's prompt. `ask_user`, `run_review`, and `run_architect` are unchanged.

Every chat, repo chats included, has one more tool, `ask_agent`. It takes the name of a custom agent and a message. The main process opens a new chat of that agent in the workspace folder, the same as pressing Start, and sends the message with a first line that says who is asking. The tool waits until that run settles and returns the reply, clipped at 20 000 characters. The new chat keeps running as a normal chat: the row stays in the left menu after the call, and the user closes it when they are done. Mango does not close it. The main process remembers which chat is waiting on which, refuses a call to an agent that is already waiting on the chain, and refuses a chain longer than four chats. The window learns about the new row from the `chat.opened` event.
