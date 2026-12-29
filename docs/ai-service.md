# AI service

Each chat runs one local agent: a Cursor agent (`@cursor/sdk`, local runtime, D-2) or Claude Code (`@anthropic-ai/claude-agent-sdk`, D-38), by the chat's provider. The app adds its own tools with one `customTools` map. The Cursor SDK exposes that map to the model as an MCP server named `custom-user-tools`, and the Claude adapter as an MCP server named `flow`. The tools need no approval. Their `execute` callbacks run in this Electron main process.

The window never sees an SDK, the API key, the Claude login, or a tool callback. `session/chat-session.ts` owns the chat state and calls the adapter. The adapter is the only place that creates, resumes, sends, and cancels: `agent/cursor/cursor-agent-service.ts` for Cursor and `agent/claude/claude-agent-service.ts` for Claude. `cursor-stream.ts` and `claude-stream.ts` turn a run into Mango events. `tools/custom-tools.ts` is the only place a new tool is defined. The catalog, which chat gets which tool, and how to add one are [custom-tools.md](custom-tools.md).

| File                                    | Role                                                                                                                                             |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/main/index.ts`                     | Builds the services and passes `createAgents(ask, delegates, provider)` into the session manager                                                 |
| `src/main/chat/agent/registry.ts`       | One agent service factory and one model catalog for each provider. Both providers have an adapter                                                |
| `src/main/chat/manager/*`               | One session per repo. Bridges the question callback. A chat's provider: from its file, else the window's pick, the custom agent's, or Setup      |
| `src/main/chat/session/chat-session.ts` | `ensure`, then `beginSend`. Owns the pending question. Writes the provider into the chat file with the first message                             |
| `src/main/chat/agent/types.ts`          | The contract an adapter implements                                                                                                               |
| `src/main/chat/agent/cursor/*`          | `Agent.create`, `Agent.resume`, `send`, cancel, dispose, the side agent, and `cursor-stream.ts`                                                  |
| `src/main/chat/agent/claude/*`          | One `query()` per send, resume, abort, the side agent, and `claude-stream.ts`                                                                    |
| `src/main/chat/tools/*`                 | The tool map. See [custom-tools.md](custom-tools.md)                                                                                             |
| `src/main/chat/prompts/prompt.ts`       | The lines prepended to each send, from a table with one entry for each provider                                                                  |
| `src/main/chat/prompts/agent-prompt.ts` | The text put in front of each message of an agent chat                                                                                           |
| `src/main/chat/agent/tool-summary.ts`   | The one-line detail on a tool row, taken from the call's arguments                                                                               |
| `src/main/chat/agent/errors.ts`         | `Cancelled` and `AgentCallError`                                                                                                                 |

## Providers

`ProviderId` (`cursor` or `claude`) and the facts the window needs about each are in `src/shared/providers.ts`. `PROVIDERS[id].available` is false only for a provider whose adapter is not in the build (none today), and the settings never select such a provider. A send on such a chat throws that provider's "not available in this build yet" message before it checks the key or the model. `PROVIDER_CAPABILITIES[id]` says what a provider can do (`planMode`, `sideAgent`); the session refuses Plan mode for a provider without it, and `customTools` leaves out the side tools for a provider without a side agent. Prompt wording that names a provider's own folders and model ids is a table in `prompts/prompt.ts` (`PROVIDER_LINES`), with an entry for Cursor and one for Claude; a provider with no entry uses the Cursor lines. `PROVIDER_CAPABILITIES.claude` has both `planMode` and `sideAgent`, as the Claude spike confirmed (`scripts/claude-spike.ts`, D-38). A tool event's `name` is the name the window knows: an adapter maps its SDK's names before it emits, and `shared/tool-name.ts` gives one way to compare them.

## What happens on a send

The diagram and the steps under it are the Cursor path. Claude's is [The Claude adapter](#the-claude-adapter).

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

`session/chat-session.ts` calls `ensure` first. With Cursor, when the in-memory agent is missing, the folder changed, or the send is fresh, `ensure` builds options in `agentOptions` and calls `Agent.create`. A saved `agentId` is tried with `Agent.resume` first, for at most 10 seconds, and a failed resume falls through to create.

`beginSend` then calls `agent.send`. The prompt is the user's text plus the lines from `buildPrompt` in `prompts/prompt.ts`. Those lines tell the model when to call a tool. They do not register the tool.

Repo and worktree chats get the workspace folder's skills and rules, listed by name and file, when the workspace folder is not itself the repo. Agent chats and builder chats do not.

Claude Code does not read `.cursor`, so a Claude chat's prompt also names what it would miss (`instruction-index.ts`). A repo or worktree chat gets the `.cursor` rules and skills of its own folder that have no `.claude` file of the same name (`ownLines`). A custom agent chat gets such rules of the workspace folder, and no skills beyond the ones the user picked for the agent. A group chat gets each repo's `CLAUDE.md` (or `AGENTS.md`), its rules from both trees, and its `.cursor` skills (`memberLines`; [worktrees.md](worktrees.md)). A Cursor chat's prompt has none of this.

A group chat runs with `local.cwd` set to the group folder and `local.dirs` set to each repo copy, so each repo's `.cursor` rules and skills load. The Claude adapter passes the same folders as `cwd` and `additionalDirectories`, where Claude Code loads less from them, so the prompt names the rest ([worktrees.md](worktrees.md)). The open agent is reused only while `cwd` and `dirs` both match. The architect and reviewer side agents get the same `dirs`.

With Cursor, a per-send `customTools` replaces the map stored on the agent for that run. Both `agentOptions` and `beginSend` pass a new map, so a tool added to only one of them disappears on the other path.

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

`run_review` and `run_architect` call the side agent in `agent/cursor/cursor-side-agent.ts` or `agent/claude/claude-side-agent.ts`. That second agent works in the chat's folders with the project and user settings. It does not receive `customTools`. One side agent runs at a time. Stop cancels it. It runs in Agent mode also when the chat is in Plan mode. The Claude one runs on Sonnet and keeps no session. Its reviewer has `Read`, `Grep`, `Glob`, and `Bash`; its architect has every built-in tool except the ones Mango always turns off and the subagent tool.

## The Claude adapter

Claude Code is a program the SDK starts. The app starts one per send: `query({ prompt, options })` is called inside `beginSend`, with `resume` set to the saved session id when its session file exists, or `sessionId` set for a first message. `ensure` checks `getSessionInfo(id, { dir })` to tell a resumed chat from a restored one. A missing session file gives `restored: true`, so the chat seeds the transcript as it does for Cursor. Stop aborts the run with an `AbortController`, because `interrupt()` needs streaming input. `cancel` and `dispose` then wait until the process of the run and of its side agent is gone, because until then it can still change files. That is usually quick. The SDK kills a process that does not stop, so it can take about 7 seconds, and the chat stays `stopping` for that time. `beginSend` waits the same way before it starts a process. App quit waits at most 3 seconds.

`claude-options.ts` builds every option of a chat run in one place: the model, `cwd` and `additionalDirectories`, `settingSources: ["project", "user"]`, the `claude_code` system prompt with the app's note appended, `includePartialMessages`, the MCP server `flow`, and `disallowedTools` (the built-in question tool, the plan-mode switch, and the tools that run in the background, on a schedule or in another worktree). A builder chat also gets `tools` (a short list of read and web tools), so it cannot run a command or change a file with a built-in tool. Every other chat also gets `Grep` and `Glob`, which Claude Code leaves out on a Mac by default. In Agent mode the mode is `bypassPermissions`, which matches Cursor's no-approval run. There is no permission callback in that mode, so Claude Code denies the few calls no mode approves, such as `rm -rf ~`.

In Plan mode the gate allows only reading tools, todo lists, subagents, the flow tools, and a shell command that only reads. Plan mode passes ask rules in its own settings (`PLAN_ASK` in `claude-options.ts`: `Bash`, `PowerShell`, `mcp__*`, `Artifact`, and `RemoteTrigger`), so Claude Code asks the gate about every shell command and every MCP tool call that no deny rule stops, also one that an allow rule of the user or the repo would approve. Of the MCP tools the gate allows only the flow tools, so an MCP tool of the user's own does not run in Plan mode, also when it only reads. Of the shell commands the gate allows one plain command (`ls`, `pwd`, `cat`, `head`, `tail`, `wc`, `stat`, or `git` with `status`, `log`, `diff`, `show`, `blame`, `rev-parse`, `ls-files`, or a listing `branch`) with the flags listed in `claude-read-only.ts`, and no pipe, redirect, chain, glob, or expansion. It also refuses a `%G` format, also as `%+G?`, and a branch sort by signature, because both start gpg. `cd` is refused and a group chat's `cwd` is not a git repo, so `git -C <folder>` may come before the subcommand when the folder is the run's `cwd` or one of its `dirs`, written whole or relative to `cwd`. Any other folder is refused, also one inside those, because a bare repo there brings its own git config, and so is any `..`, which after a symlink lands somewhere else. A custom agent chat gets no `dirs`, so it cannot read git in the repos under its workspace folder. `useAutoModeDuringPlan: false` keeps the auto-mode classifier out of Plan mode. When the model calls `ExitPlanMode`, the gate sends the plan card (the plan is `input.plan`, else the last message with text, else the run text) and refuses the call with `interrupt: true`, which ends the run. A known limit: a skill that contains a live command (an exclamation mark before a command in backticks) does not load in Plan mode, because its command cannot be approved there.

The Claude Code login of this Mac is the only credential: the process environment is rebuilt without any other (`claude-env.ts`), and a run whose `init` message reports a key source stops with a sentence that names `apiKeyHelper`. A run with no login ends as `auth` with `NOT_SIGNED_IN`, which tells the user to run `claude` and `/login`. The context meter gets the exact prompt size of each main-agent call as a `usage` event, and a `compact_boundary` message is a `contextReset`. When a run ends, `modelUsage` of the `result` message gives the context window of the main agent's model, and the adapter sends it as a `window` event. The chat file keeps it for the glass. Cursor reports no window, so a Cursor chat counts against 200 000 tokens. A subagent (the `Agent` tool) runs in the foreground and shows on the same card as a Cursor subagent: its own tool calls, which carry `parent_tool_use_id`, give the live line through `taskActivity`. The models come from `supportedModels()` on a query that sends no prompt, and `accountInfo()` on the same query says whether there is a login (`claude-models.ts`). `apiKey` in the seam is an empty string for Claude. The files are listed in [architecture.md](architecture.md).

## The builder agent

Create with AI and Edit with AI open a builder chat (D-27). For an edit, each message also names the saved file for the agent to read. The session binds that chat's `mode` to `agent`, so it stays in agent mode when Setup is in plan mode. When the chat's delegates include `propose`, `agentOptions` in `agent/cursor/cursor-options.ts` denies `shell`, `edit`, `delete`, `applyAgentDiff`, `generateImage`, and `task`, and the tool map is only `ask_user_question` and `propose_instruction`. A Claude builder chat gets the same map, and of the built-in tools only `Read`, `Grep`, `Glob`, `WebFetch`, and `WebSearch` (`claude-options.ts`). `settingSources` stays `["project", "user"]`. The tool list, the draft check, and the draft line are in [custom-tools.md](custom-tools.md).

A builder chat starts on the app model. `flow:builder.model` gives that one chat its own model, which the session binding returns to `resolveModel`. The pick is not saved and is gone when the builder closes.

## Custom agents

An agent chat uses the same local SDK agent as a normal chat, with `cwd` set to the workspace folder. Mango does not put the agent's role into an SDK system prompt (Claude's is the `claude_code` preset with the app's note about its tools). Instead `buildAgentPrompt` puts the agent's role, prompt, and skill list in front of each message. The skill list names each SKILL.md file by absolute path; the agent reads a file when it needs it. Private skills are files in the app data folder, so the agent must be able to read absolute paths there (see D-26).

The prompt is built on every send. Editing an agent changes the next message of every open chat. A deleted agent makes `send` fail with `not_found` before anything is written.

Each agent has a notes file, `agent-memory/<agentId>.md` in the app data folder. `buildAgentPrompt` adds its absolute path and three rules: read it first, add short notes for later chats when you finish, and never write secrets in it. The file is created empty on every send when it is missing, so the first read does not fail. The prompt carries only the path, not the notes, so a long memory does not grow the prompt. All chats of one agent share the file, and the last write wins. Like private skills, the file is outside the workspace, so it depends on the same open question: the Cursor agent must be able to read and write an absolute path in the app data folder (see D-26).

A closed chat is not a different kind of chat. It is a chat record with `archived: true`. Opening it clears the flag, and the next message resumes the same chat file the way a restart does.

A custom agent chat also has `run_repo`, `run_group`, `remove_worktree`, `remove_group`, and `clear_repo_chat`. `run_repo` may take `branch` and then makes or reuses a single worktree. `run_group` without `branch` starts an in-place chat on the current checkouts; with `branch` it starts a group worktree. `remove_worktree` removes a single worktree `run_repo` made. The other two remove that group or erase a repo chat the agent used. Every chat except a builder has `ask_agent`. What those calls do is [custom-tools.md](custom-tools.md).
