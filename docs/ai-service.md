# AI service

One git repo has one local Cursor agent (`@cursor/sdk`, local runtime, D-2). The app adds its own tools by passing a `customTools` map. The SDK exposes that map to the model as an MCP server named `custom-user-tools`. The tools need no approval. Their `execute` callbacks run in this Electron main process.

The window never sees the SDK, the API key, or a tool callback. `session/chat-session.ts` owns the chat state and calls the adapter. The adapter in `agent/cursor/cursor-agent-service.ts` is the only place that creates, resumes, sends, and cancels. `agent/cursor/cursor-stream.ts` turns the run into Mango events. `tools/custom-tools.ts` is the only place a new tool is defined. The catalog, which chat gets which tool, and how to add one are [custom-tools.md](custom-tools.md).

| File                                    | Role                                                                                                                                             |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/main/index.ts`                     | Builds the services and passes `createAgents(ask, delegates, provider)` into the session manager                                                 |
| `src/main/chat/agent/registry.ts`       | One agent service factory and one model catalog for each provider. A provider with no adapter answers with a plain message                       |
| `src/main/chat/manager/*`               | One session per repo. Bridges the question callback into the session. Picks a chat's provider from its file, or from the settings for a new chat |
| `src/main/chat/session/chat-session.ts` | `ensure`, then `beginSend`. Owns the pending question. Writes the provider into the chat file with the first message                             |
| `src/main/chat/agent/types.ts`          | The contract an adapter implements                                                                                                               |
| `src/main/chat/agent/cursor/*`          | `Agent.create`, `Agent.resume`, `send`, cancel, dispose, the side agent, and `cursor-stream.ts`                                                  |
| `src/main/chat/tools/*`                 | The tool map. See [custom-tools.md](custom-tools.md)                                                                                             |
| `src/main/chat/prompts/prompt.ts`       | The lines prepended to each send, from a table with one entry for each provider                                                                  |
| `src/main/chat/prompts/agent-prompt.ts` | The text put in front of each message of an agent chat                                                                                           |
| `src/main/chat/agent/tool-summary.ts`   | The one-line detail on a tool row, taken from the call's arguments                                                                               |
| `src/main/chat/agent/errors.ts`         | `Cancelled` and `AgentCallError`                                                                                                                 |

## Providers

`ProviderId` (`cursor` or `claude`) and the facts the window needs about each are in `src/shared/providers.ts`. `PROVIDERS[id].available` is false for a provider whose adapter is not in the build, and the settings never select it. A send on such a chat throws that provider's "not available in this build yet" message before it checks the key or the model. `PROVIDER_CAPABILITIES[id]` says what a provider can do (`planMode`, `sideAgent`); the session refuses Plan mode for a provider without it, and `customTools` leaves out the side tools for a provider without a side agent. Prompt wording that names a provider's own folders and model ids is a table in `prompts/prompt.ts` (`PROVIDER_LINES`), and a provider with no entry uses the Cursor lines. A tool event's `name` is the name the window knows: an adapter maps its SDK's names before it emits, and `shared/tool-name.ts` gives one way to compare them.

## What happens on a send

```mermaid
sequenceDiagram
    participant Session as session/chat-session
    participant Agent as agent/cursor/cursor-agent-service
    participant SDK as Cursor agent
    participant Tools as tools/custom-tools
    participant Stream as cursor-stream.ts

    Session->>Agent: ensure(cwd, model, mode)
    Agent->>Tools: customTools(ask, runSide, delegates, sideModel, capabilities)
    Agent->>SDK: Agent.create or Agent.resume with local.customTools
    Session->>Agent: beginSend(prompt)
    Agent->>Tools: customTools(ask, runSide, delegates, sideModel, capabilities)
    Agent->>SDK: send(prompt, local.customTools)
    loop stream
        SDK-->>Stream: SDK message
        Stream-->>Session: delta, tool, usage, or contextReset
    end
    SDK-->>Session: done or error
```

`session/chat-session.ts` calls `ensure` first. When the in-memory agent is missing, the folder changed, or the send is fresh, `ensure` builds options in `agentOptions` and calls `Agent.create`. A saved `agentId` is tried with `Agent.resume` first, for at most 10 seconds, and a failed resume falls through to create.

`beginSend` then calls `agent.send`. The prompt is the user's text plus the lines from `buildPrompt` in `prompts/prompt.ts`. Those lines tell the model when to call a tool. They do not register the tool.

Repo and worktree chats get the workspace folder's skills and rules, listed by name and file, when the workspace folder is not itself the repo. Agent chats and builder chats do not.

A group chat runs with `local.cwd` set to the group folder and `local.dirs` set to each repo copy, so each repo's `.cursor` rules and skills load. The open agent is reused only while `cwd` and `dirs` both match. The architect and reviewer side agents get the same `dirs`.

A per-send `customTools` replaces the map stored on the agent for that run. Both `agentOptions` and `beginSend` pass a new map, so a tool added to only one of them disappears on the other path.

The map is built by calling `customTools(ask, runSide, delegates, sideModel, capabilities)` in both places. `agentOptions` puts it on `local.customTools` for `Agent.create` and `Agent.resume`. `beginSend` puts it on `local.customTools` for `agent.send`.

`settingSources: ["project", "user"]` also loads the folder's own hooks, skills, and MCP servers, and the user layer. Those servers are configured outside this app. This document is about the tools the app itself adds.

## The question callback

`ask_user_question` blocks inside `execute` until the user answers. The session does not exist yet when the agent service is constructed, so `manager/sessions.ts` passes a bridge.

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

The registry also holds one model catalog for each provider, so listing models needs no agent service of its own and no `ask`.

## The tools

The map, which chat receives which tool, what each call returns, how a call is shown, and how to add a tool or a dependency are [custom-tools.md](custom-tools.md).

`run_review` and `run_architect` call the side agent in `agent/cursor/cursor-side-agent.ts`. That second agent gets `cwd` and `settingSources` only. It does not receive `customTools`. One side agent runs at a time. Stop cancels it.

## The builder agent

Create with AI and Edit with AI open a builder chat (D-27). For an edit, each message also names the saved file for the agent to read. The session binds that chat's `mode` to `agent`, so it stays in agent mode when Setup is in plan mode. When the chat's delegates include `propose`, `agentOptions` in `agent/cursor/cursor-options.ts` denies `shell`, `edit`, `delete`, `applyAgentDiff`, `generateImage`, and `task`, and the tool map is only `ask_user_question` and `propose_instruction`. `settingSources` stays `["project", "user"]`. The tool list, the draft check, and the draft line are in [custom-tools.md](custom-tools.md).

A builder chat starts on the app model. `flow:builder.model` gives that one chat its own model, which the session binding returns to `resolveModel`. The pick is not saved and is gone when the builder closes.

## Custom agents

An agent chat uses the same local SDK agent as a normal chat, with `cwd` set to the workspace folder. Mango does not use the SDK `systemPrompt` option. Instead `buildAgentPrompt` puts the agent's role, prompt, and skill list in front of each message. The skill list names each SKILL.md file by absolute path; the agent reads a file when it needs it. Private skills are files in the app data folder, so the agent must be able to read absolute paths there (see D-26).

The prompt is built on every send. Editing an agent changes the next message of every open chat. A deleted agent makes `send` fail with `not_found` before anything is written.

Each agent has a notes file, `agent-memory/<agentId>.md` in the app data folder. `buildAgentPrompt` adds its absolute path and three rules: read it first, add short notes for later chats when you finish, and never write secrets in it. The file is created empty on every send when it is missing, so the first read does not fail. The prompt carries only the path, not the notes, so a long memory does not grow the prompt. All chats of one agent share the file, and the last write wins. Like private skills, the file is outside the workspace, so it depends on the same open question: the Cursor agent must be able to read and write an absolute path in the app data folder (see D-26).

A closed chat is not a different kind of chat. It is a chat record with `archived: true`. Opening it clears the flag, and the next message resumes the same chat file the way a restart does.

A custom agent chat also has `run_repo`, `run_group`, `remove_worktree`, `remove_group`, and `clear_repo_chat`. `run_repo` may take `branch` and then makes or reuses a single worktree. `run_group` without `branch` starts an in-place chat on the current checkouts; with `branch` it starts a group worktree. `remove_worktree` removes a single worktree `run_repo` made. The other two remove that group or erase a repo chat the agent used. Every chat except a builder has `ask_agent`. What those calls do is [custom-tools.md](custom-tools.md).
