# Custom tools

Mango adds its own tools on top of the agent's built-in tools (read, edit, shell, grep, and the rest). Those built-in tools come from `@cursor/sdk` or from Claude Code (D-38). They are not defined in this repo. The tools in this document are the ones Mango registers itself.

`customTools` in `src/main/chat/tools/custom-tools.ts` returns a map. The Cursor SDK exposes that map to the model as an MCP server named `custom-user-tools`, and the Claude adapter as an MCP server named `flow`. A call needs no approval. `execute` runs in the Electron main process and may wait as long as it needs. The window never sees an SDK, the API key, the Claude login, or a tool callback.

`tools/custom-tools.ts` builds the map, and each tool lives in its own file under `src/main/chat/tools/`. Those files do not import an agent SDK and they do not import Electron (D-2). The question state machine is [session-and-questions.md](session-and-questions.md). How a send attaches the map is [ai-service.md](ai-service.md). The decisions are D-4, D-19, D-26, D-27, D-31, D-32, and D-38 in [decisions.md](decisions.md).

## Where the code lives

| File | Role |
|------|------|
| `src/main/chat/tools/custom-tools.ts` | The map. Each tool's description, JSON Schema, and `execute` live in `tools/<name>-tool.ts` |
| `src/main/chat/agent/cursor/cursor-agent-service.ts` | Passes the map on create, resume, and send. Runs the reviewer and the architect. Denies built-in tools on a builder chat |
| `src/main/chat/manager/sessions.ts` | Decides which callbacks a chat gets |
| `src/main/chat/manager/delegation.ts` | Implements `run_repo`, `run_group`, `remove_worktree`, `remove_group`, `clear_repo_chat`, and `ask_agent` |
| `src/main/chat/manager/builders.ts` | The draft event for a builder chat |
| `src/main/chat/prompts/prompt.ts` | Lines in front of every repo and worktree message |
| `src/main/chat/prompts/agent-prompt.ts` | Lines in front of every custom-agent message |
| `src/main/instructions/builder-prompt.ts` | Lines in front of every builder message |
| `src/main/chat/agent/cursor/cursor-stream.ts` | Turns an SDK `tool_call` into a `tool` event, or drops it |
| `src/main/chat/agent/tool-summary.ts` | The one-line detail on a tool row, from the call's arguments |
| `src/main/chat/agent/claude/claude-tools.ts` | Wraps the map as the Claude MCP server and turns each JSON Schema into a Zod shape |
| `src/main/chat/agent/claude/claude-tool-names.ts` | Turns Claude's tool names (`Bash`, `Agent`, `mcp__flow__run_review`) into the names the window and `tool-summary.ts` know |
| `src/shared/questions.ts` | The question schema, the answer check, and the JSON returned to the model |
| `src/shared/instruction-draft.ts` | The draft schema `propose_instruction` checks |
| `src/main/chat/agent/errors.ts` | `Cancelled` and `AgentCallError`, which the tools turn into an error result |

## Which chat gets which tool

`manager/sessions.ts` builds a `Delegates` object when it opens a chat. `customTools(ask, runSide, delegates, sideModel, capabilities)`: `sideModel` names the model the side tools run on (the Cursor model id, or `Sonnet` for Claude) and `capabilities` is the provider's `ProviderCapabilities`. Every adapter passes both. `sideModel` has no default. The Cursor flags default is only for the check scripts. A provider without `sideAgent` does not get `run_review` or `run_architect`. The adapter builds this map, so `agent/<provider>/` imports `tools/`; `tools/` never imports an adapter. A missing callback means that tool is left off the map. A builder is the early return: when `delegates.propose` is set, the map is only the question tool and `propose_instruction`.

| Tool | Repo chat | Worktree chat | Custom agent chat | Builder chat |
|------|-----------|---------------|-------------------|--------------|
| `ask_user_question` | yes | yes | yes | yes |
| `run_review` | yes | yes | yes | |
| `run_architect` | yes | yes | yes | |
| `ask_agent` | yes | yes | yes | |
| `run_repo` | | | yes | |
| `run_group` | | | yes | |
| `remove_worktree` | | | yes | |
| `remove_group` | | | yes | |
| `clear_repo_chat` | | | yes | |
| `propose_instruction` | | | | yes |

```mermaid
flowchart LR
    subgraph map ["customTools(ask, runSide, delegates, sideModel, capabilities)"]
        Q[ask_user_question]
        S[run_review and run_architect]
        AA[ask_agent]
        RR[run_repo]
        RG[run_group]
        RW[remove_worktree]
        RM[remove_group]
        CR[clear_repo_chat]
        P[propose_instruction]
    end
    Repo["Repo or worktree"] --> Q
    Repo --> S
    Repo --> AA
    Agent["Custom agent chat"] --> Q
    Agent --> S
    Agent --> AA
    Agent --> RR
    Agent --> RG
    Agent --> RW
    Agent --> RM
    Agent --> CR
    Builder["Builder chat"] --> Q
    Builder --> P
```

With Cursor, the reviewer and the architect are a second agent created inside `createSideAgent` in `agent/cursor/cursor-side-agent.ts`. That create does not set `customTools`, so a side agent cannot call any tool in this document. The reviewer is also on an allowlist (`read`, `grep`, `glob`, `ls`, `shell`), which hides MCP and therefore would hide this map even if it were passed. The Claude side agent (`agent/claude/claude-side-agent.ts`) gets no `flow` server either.

A builder chat stays in agent mode. `agentOptions` sets `disallowedTools` to `shell`, `edit`, `delete`, `applyAgentDiff`, `generateImage`, and `task`. `mcp` is not in that list, so `ask_user_question` and `propose_instruction` still run. A Claude builder chat instead gets `tools` set to `Read`, `Grep`, `Glob`, `WebFetch`, and `WebSearch` (`claude-options.ts`), which leaves the `flow` server in place. `settingSources` stays `["project", "user"]`.

The registry also holds one model catalog for each provider. Listing models needs no agent service of its own, so no tool map is built for that path.

## How the map is attached

With Cursor, both `agentOptions` (used by `Agent.create` and `Agent.resume`) and `beginSend` (used by `agent.send`) call `customTools` and put the result on `local.customTools`. A per-send map replaces the map stored on the agent for that run. A tool added to only one of those two call sites disappears on the other path. Today both call sites pass the same `ask`, `runSide`, `delegates`, `sideModel`, and `capabilities`, so they stay in step.

The Claude adapter wraps the same map with `toMcpServer` in `agent/claude/claude-tools.ts`, as an in-process MCP server named `flow`, so the model sees `mcp__flow__<name>`. It does that in `beginSend`, because each send is its own run. Each call needs no approval. The server is always loaded, so tool search never hides its tools. The per-call timeout is 24 hours, so an `MCP_TOOL_TIMEOUT` in the user's shell cannot end a question or a delegated chat that waits for minutes.

`settingSources: ["project", "user"]` also loads the folder's own hooks, skills, and MCP servers, and the user layer. Those servers are configured outside this app. They are not this map.

`inputSchema` is plain JSON Schema. The Cursor SDK does not parse it. The Claude adapter turns it into a Zod shape, which the MCP server checks before `execute`. `execute` still checks `args` itself. A success is a string, and that string is what the model reads next. An expected failure returns `toolError`, which is `{ content: [{ type: "text", text }], isError: true }`.

If a `tools` allowlist is ever set on the Cursor chat agent, it must include `"mcp"`. Without that name the SDK hides `custom-user-tools` and every tool in this document disappears.

The Cursor SDK sometimes reports a custom call with the tool's own name, and sometimes as an MCP call whose arguments carry `toolName` (or `name` or `tool`) plus an inner `args` bag. `cursor-stream.ts` and `tool-summary.ts` match on both shapes. A new special-case label has to do the same. `tool-summary.ts` flattens `{ args: { ... } }` so the inner fields are visible, and the outer fields win.

## What the model is told

The description on the tool is always part of the schema. A line in the prompt is extra, and it is not added for every chat that has the tool. The stored user message stays the user's own words. These lines are prepended in main.

| Chat | Built by | Lines that name a tool |
|------|----------|------------------------|
| Repo or worktree | `buildPrompt` in `prompts/prompt.ts` | Call `ask_user_question` for a decision. When a skill says to run the architect or the reviewer on `claude-sonnet-5-5-high`, call `run_architect` or `run_review` and wait. Do not launch a Task for that role (the Claude line names the `flow` server and says not to launch the Agent tool). A group chat also gets `groupLines` (`prompts/prompt.ts`): the folder of each repo, the branch, and its base branch, and a note that the working directory is not a git repo. |
| Custom agent | `buildAgentPrompt` in `prompts/agent-prompt.ts` | Call `ask_user_question`. Call `run_repo` to work in one repo, with `branch` when the work should be isolated. Call `run_group` to change several repos in their current checkouts, or with `branch` to isolate them. Remove a worktree, a group, or erase a repo chat only when told to (`remove_worktree`, `remove_group`, `clear_repo_chat`). Call `ask_agent` to ask another custom agent. The architect and reviewer lines are not in this prompt; those two tools are still on the map |
| Builder | `buildBuilderPrompt` in `builder-prompt.ts` | Ask at most two rounds with `ask_user_question`. Call `propose_instruction` with the whole draft, and call it again with the whole draft when the user wants a change. The prompt says the agent cannot write files |

## `ask_user_question`

Every chat has this tool. The model uses it when a decision needs the user, instead of asking them to type the choice in the chat. Native `askQuestion` does not appear in a headless local run (D-4, Phase 0 on 2026-11-05), and Claude's own `AskUserQuestion` is turned off.

Arguments:

| Field | Rule |
|-------|------|
| `title` | Optional. 1 to 200 characters after trim |
| `questions` | 1 to 8 questions |
| `questions[].id` | 1 to 80 characters. Unique on the form |
| `questions[].prompt` | 1 to 2000 characters |
| `questions[].allow_multiple` | Optional. When true, several options may be chosen |
| `questions[].options` | 1 to 20 options. Each `id` is unique within the question (1 to 80 characters) and each `label` is 1 to 500 characters |

`parseToolQuestion` in `shared/questions.ts` checks this. The first problem is the error result.

`execute` then calls `ask`, which is `session.ask`. The session does not exist yet when the agent service is constructed, so `manager/sessions.ts` passes a bridge: the callback starts empty and is filled in after `createRepoSession`. `session.ask` mints a question id, persists the question, moves the chat to `awaitingAnswer`, and returns a promise. With Cursor, `context.toolCallId` is stored with that question; the Claude adapter passes no context. The window sends `question.answer` or `question.skip`. One question is open at a time. A second call gets `a question is already open`. Stop and quit reject the promise with `The question was cancelled.`

The string returned to the model:

- An answer is JSON keyed by question id: `{"<id>":{"selected":["<option id>"],"other"?:string}}`. `other` is the typed text, when the user typed some.
- A skip is `{"skipped":true}`.

The chat shows a question card. `isQuestionTool` in `cursor-stream.ts` drops the tool row, including when the SDK wrapped the call as MCP. The card rules, validation, and recovery are in [session-and-questions.md](session-and-questions.md).

## `run_review` and `run_architect`

Both take one argument, `prompt`, the filled role template. Empty or missing `prompt` returns `Pass prompt: the filled template as one string.`

In a Cursor chat, `execute` calls the side-agent runner in `agent/cursor/cursor-side-agent.ts` (D-19). That creates a second local agent on `claude-sonnet-5-5` (`SONNET_MODEL` in `agent/cursor/cursor-options.ts`), in agent mode, with the same `cwd` and `settingSources` as the chat. The side agent is not stored in the chat's holder. It is disposed when the call ends. One side agent runs at a time. A second call returns `A Sonnet agent is already running`.

| | Reviewer (`run_review`) | Architect (`run_architect`) |
|--|-------------------------|-----------------------------|
| Built-in tools | Allowlist: `read`, `grep`, `glob`, `ls`, `shell` | `disallowedTools` is `task` only, so it can edit and cannot launch a Task |
| Custom tools | None. The allowlist has no `mcp` | None. The create does not set `customTools` |
| Can edit | No | Yes |
| Chat label | `Review on Sonnet 5.5` | `Plan on Sonnet 5.5` |

In a Claude chat the runner is in `agent/claude/claude-side-agent.ts`: a second `query()` on `sonnet` with `bypassPermissions`, which saves no session. The reviewer's built-in tools are `Read`, `Grep`, `Glob`, and `Bash`. The architect has every built-in tool except the ones Mango always turns off, `Agent`, and `Task`. The chat labels are `Review on Sonnet` and `Plan on Sonnet`.

While the call runs, `delta` and `tool` events go to the window as `side.started`, `side.delta`, `side.tool`, and `side.ended`. The left menu shows a temporary row under that chat. Opening it shows a read-only thread. The thread is discarded when the call ends. It is not a chat and it is not written to the chat file. The tool result is that agent's text, and that is the part the chat keeps.

Stop cancels the side run. The tool then returns `The reviewer was stopped` or `The architect was stopped`. An `AgentCallError` keeps its message. Any other failure is `The reviewer failed` or `The architect failed`. An empty reply is `The agent returned no text`.

## `run_repo`

A custom agent chat has this tool. A repo chat, a worktree chat, and a builder chat do not. The agent works in the workspace folder, and this tool is how it sends work into one repo (D-26).

Arguments: `repo` (the folder name New chat accepts after `@`), `prompt` (the message that chat receives), and optional `branch`. `repo` and `prompt` are required, trimmed, and rejected when empty (`Pass repo and prompt.`). When `branch` is present, `runRepoChat` makes or reuses a single worktree of that repo on that branch, cut from the fetched default branch, and sends the prompt there.

`runRepoChat` in `manager/delegation.ts`:

- Rejects a prompt longer than `DELEGATE_PROMPT_MAX` (50 000 characters).
- Resolves `repo` through `listRepos` of the workspace folder. A worktree id and an `agc_` id are not in that list, so they fail with not found before a send. The tool continues that repo's existing chat. It does not open a second chat for the repo.
- Remembers which agent chat is waiting on that repo, so a later `ask_agent` can see the chain. A second caller while the first is still waiting is refused.
- Uses the same send as New chat. The repo agent runs with that repo as its working folder and with the normal chat prompt, not the custom agent's prompt. Its own tools are unchanged, so it can ask a question, and the caller keeps waiting until the question is answered.
- Waits until that run settles. A finished reply is clipped at 20 000 characters. The clipped form ends with `The repo chat has the rest.` The full reply stays in the repo chat.
- A stopped run is still a normal tool result: the clipped text, then `The repo chat was stopped.` An empty reply is that sentence alone. An error run throws, and the tool turns that into an error result. The message is clipped at 400 characters.

The call counts toward the cap of 7 busy chats (`MAX_BUSY_REPOS`).

## `run_group`

A custom agent chat has this tool. A repo chat, a worktree chat, and a builder chat do not (D-31, D-32). The agent uses it when one task must change two or more repos. Without `branch`, it starts an in-place chat on the current checkouts, the same result as `@api @web fix login` on New chat. With `branch`, it makes a group of worktrees on that branch.

Arguments: `repos` (an array of 2 to 8 folder names, the same names New chat accepts after `@`), optional `branch` (a new branch name), and `prompt` (the whole task). `repos` and `prompt` are required and trimmed (`Pass repos (the folder names) and prompt.`). A missing or empty `branch` is treated as omitted. The tool checks the shape itself, because `delegateTool` handles only string arguments. The prompt is at most 50 000 characters.

`runGroupChat` in `manager/delegation.ts`:

- Rejects an empty prompt and one longer than `DELEGATE_PROMPT_MAX`.
- Refuses at the cap of 7 busy chats (`MAX_BUSY_REPOS`) before it creates anything, so a refusal leaves nothing on disk. A group counts once.
- Without `branch`, calls `addInPlaceGroup` with `fromAgent` true. No fetch. With `branch`, calls `addWorktreeGroup`, the same function the window's dialog calls, with `fromAgent` true. It checks that there are 2 to 8 different repos from the workspace, preflights every repo, fetches `origin`, makes one worktree per repo on the new branch cut from each repo's default branch, and saves the record with `fromAgent: true`. Any failure removes what this call made, and the error starts with the repo name (`web: Could not fetch origin.`). Git's own text is never returned.
- Emits `chat.opened`, so the left menu shows the row.
- Remembers which agent chat is waiting on the group (`calledBy`), so `ask_agent` can see the chain. It forgets when the call ends.
- Uses the same send as New chat. The group agent runs with the normal repo prompt and the group lines, not the custom agent's prompt, and it does not see the caller's conversation. A question inside the group chat uses the normal question flow, and the caller keeps waiting.
- Waits until that run settles. Without `branch`, the result is `Multi-repo chat <id> (<label>), working in the current checkouts.`, a blank line, and the reply. With `branch`, the result is `Group chat <id> (<label>).`, a blank line, and the reply. Both clip like `run_repo`.
- If anything fails after the chat exists, the error starts with `Group chat <id> was made and stays open:`. The chat is never removed by a failure.

A call with `branch` makes a new group, so a branch name that was used before fails with `conflict`. That path needs the network and an `origin` in every repo, and fails closed. An in-place call needs neither. The user can open the row and keep talking after the call returns.

## `remove_worktree`

A custom agent chat has this tool (D-32). Argument: `worktree`, the id of a single worktree `run_repo` made (`Pass worktree: the worktree id from the run_repo result.`).

`removeWorktreeChat`:

- Looks up the worktree record. A missing record is `That worktree is already gone.` A record without `fromAgent: true`, a group id, or a user-made worktree is refused (`run_repo did not make that worktree, so it is not removed.`). A worktree `run_repo` made keeps `fromAgent` across a restart.
- Runs `removeWorktree`, the same code as the Remove button. It refuses while the chat is running and when the checkout has uncommitted changes, and then it removes nothing. It never uses `--force` and never deletes a branch.
- Emits `chat.removed`.

## `remove_group`

A custom agent chat has this tool (D-31). Argument: `group`, the id from a `run_group` result (`Pass group: the group id from the run_group result.`).

`removeGroupChat`:

- Looks up the worktree record. A missing record is `That group is already gone.` A record without `fromAgent: true` is a group the user started, or an old record from before this field existed (`run_group did not make that group, so it is not removed.`). A group `run_group` made keeps `fromAgent` across a restart.
- Runs `removeWorktree`, the same code as the Remove button. It refuses while the group agent is running (`Wait for the current message to finish`) and when any copy has uncommitted changes (`web has uncommitted changes...`), and then it removes nothing. It never uses `--force`, never deletes recursively, and never deletes a branch.
- Emits `chat.removed`, so the row leaves the menu and the window goes back to New chat if that chat was open.

## `clear_repo_chat`

A custom agent chat has this tool (D-31). Argument: `repo`, the folder name of a repo.

`clearRepoChat`:

- Resolves the name through the workspace list only, so a worktree id or an agent chat id fails with `not_found`.
- Refuses a repo that `run_repo` has not reached from an agent chat in this workspace (`agent-repos.json`, keyed by the workspace folder and the repo name), so the tool cannot clear a chat the agent never used. The list survives a restart. A successful clear removes that entry.
- Calls `reset`, the same code as Remove on a repo row. It refuses while the chat is running. Otherwise it erases the whole conversation, including messages the user wrote, and disposes the repo's agent. The repo's files and branches are not touched.
- Emits `chat.removed`. A repo row with no history leaves the left menu.

## `ask_agent`

Every chat except a builder has this tool. It asks another custom agent and waits (D-26).

Arguments: `agent` (the name on the Agents screen, compared case-insensitively) and `prompt`. Both are required and trimmed (`Pass agent and prompt.`). The prompt is at most 50 000 characters.

`runAgentChat` in `manager/delegation.ts`:

- An unknown name returns `No agent is named "..."`, followed by the names that do exist.
- Opens a new chat of that agent in the workspace folder, the same as pressing Start. It never reuses an existing chat. The message that chat receives starts with `Message from <who>. Your reply goes back to them as the result of their ask_agent call.` `<who>` is the caller's agent label, `a worktree agent`, or `the <repo> repo agent`.
- Walks the chats that are already waiting on each other (`calledBy`). The chain includes the caller. The call is refused when the target agent is already on that chain (`<name> is already waiting on this call chain.`) and when the chain is already `MAX_CALL_DEPTH` chats long (4, the caller included: `Agents are nested too deep.`).
- Emits `chat.opened` once the send has been accepted, so the window reloads the left menu. The new row stays after the call. Mango does not close it. The user closes it when they are done.
- If the send is refused before the run is accepted (the cap, a missing key, a failed send), the new chat record and any session it opened are discarded, and `chat.opened` is emitted again so the row does not stay.
- Waits until that run settles. A finished reply is clipped at 20 000 characters, with `The agent's chat has the rest.` A stopped run is still a normal tool result: the clipped text, then `The agent was stopped.` An empty reply is that sentence alone. An error run becomes an error result, clipped at 400 characters.

A question inside the new chat uses the same question flow. The caller keeps waiting.

## `propose_instruction`

A builder chat has this tool, and no other chat does (D-27). Create with AI opens a builder (`bld_` plus 8 hex characters). At most four builders are open. The chat file is deleted when the builder closes or the app quits.

The tool shows a draft in the preview next to the chat. It does not write a file. The user reads the preview and clicks Save, which goes through the same `flow:rules.write` and `flow:skills.write` commands as the manual editor. The tool's return string tells the model to ask the user to review the preview, or to say what to change. Calling the tool again replaces the preview. The prompt tells the model to pass the whole draft each time, and not to paste the draft into the chat.

Arguments, checked by `InstructionDraftSchema` in `shared/instruction-draft.ts`:

| Field | Skill | Rule |
|-------|-------|------|
| `kind` | `"skill"` | `"rule"` |
| `name` | `^[a-z0-9][a-z0-9-_]{0,63}$` (1 to 64 characters). The tool description says letters, numbers, and hyphens; the schema also allows `_` | same |
| `description` | 1 to 4 000 characters | same |
| `body` | 1 to 200 000 characters, markdown, no front matter | same |
| `alwaysApply` | ignored | boolean. Omitted means false |
| `globs` | ignored | string, at most 1 000 characters. Omitted means empty |

A rule cannot set `alwaysApply` true and a non-empty `globs` together. The file the preview names is `.cursor/skills/<name>/SKILL.md` or `.cursor/rules/<name>.mdc`.

A bad draft returns up to three Zod issues, joined, clipped at 400 characters. A good draft calls `propose`, which emits `builder.draft` when that builder is still open, and returns `Draft shown. Ask the user to review the preview and click Save, or tell you what to change.`

The tool row is one line from `proposalLabel`: `Draft skill: <name>`, `Draft rule: <name>`, `Draft skill`, `Draft rule`, or `Draft` when the kind is missing. The match looks at the call name and at a wrapped `toolName`, with hyphens folded to underscores.

## What the chat shows

`emitMessage` in `cursor-stream.ts` handles a `tool_call` in this order:

1. `isQuestionTool` drops `ask_user_question`. The question card is the display.
2. `sideSummary` labels `run_review` and `run_architect`.
3. `proposalLabel` labels `propose_instruction`.
4. `delegateLabel` labels `run_group`, `remove_group`, `remove_worktree`, `clear_repo_chat`, and `run_repo`.
5. A plan, a Task, or anything else uses `planSummary`, `taskFields`, or `toolDetail`.

A Claude run's built-in tools are renamed once in `claude-tool-names.ts` (`Bash` is `shell`, `Agent` and `Task` are `task`), so a tool row looks the same for both providers. `claude-stream.ts` then drops the question tool and labels the others in the same order.

`delegateLabel` draws `run_group` as `api + web · current checkouts` without `branch`, or `api + web · feature/login` with `branch`. `run_repo` with `branch` is `api · feature/x`. `remove_worktree` and `remove_group` are the id. `clear_repo_chat` and `run_repo` without `branch` are the repo name. The prompt stays off the row. `ask_agent` still has no special label. The row is named from the call, and `toolDetail` looks for a command, a search, or a path. `ask_agent`'s arguments do not use those keys, so the detail is often empty. Add a branch next to `sideSummary` when a fixed line is needed, or add an argument key to `KEYS` in `tool-summary.ts` when the detail should be one of the arguments. `KEYS` prefers `command` and search fields over paths. The line is clipped at 160 characters, and a path under the chat's `cwd` is shown relative to it.

A name check for these tools lowercases the name, replaces `-` with `_`, and uses `includes`. A new tool whose name contains `run_review`, `ask_user_question`, or `propose_instruction` would take that tool's display. Pick a name that does not.

Tool lines are written to the chat file when the call finishes, with `offset` so the thread can show text, then the row, then text. The question tool has no line. The side agent's thread is not in that file.

## Results and errors

| Outcome | What `execute` returns |
|---------|------------------------|
| Success | A string. The model reads it as the tool result |
| Bad arguments or a handled failure | `toolError(text)`. The text is already clipped at 400 characters on the paths that slice |
| `Cancelled` thrown out of a side agent | An error result: `The reviewer was stopped` or `The architect was stopped` |
| A repo or agent run that settled as stopped | A normal string result that ends with `The repo chat was stopped.` or `The agent was stopped.` A thrown `Cancelled` on those tools is an error result with the same sentence |
| `QuestionRejected` | An error result with that error's message |
| `AgentCallError` from a side agent | An error result with that error's message |

Run errors that the SDK throws are scrubbed in `cursor-stream.ts` (the API key is replaced with `[redacted]`, then clipped at 400 characters). A string returned from `execute` is not scrubbed. Keep secrets, tokens, and the Cursor API key out of tool results, logs, and the prompt.

`delegateTool` is the helper for a tool whose arguments are non-empty strings and whose work is one callback. `run_review`, `run_architect`, `remove_worktree`, `remove_group`, `clear_repo_chat`, and `ask_agent` use it. `run_repo` and `run_group` are hand-written, because `run_repo` has an optional `branch` and `run_group` has an array `repos`. `ask_user_question` and `propose_instruction` parse with Zod and do not use it.

## Add a tool

1. Add a function in `src/main/chat/tools/<name>-tool.ts` that returns a `CustomTool`, and put it on the object `customTools` in `src/main/chat/tools/custom-tools.ts` returns. The object key is the name the model calls. Existing names are snake_case. There is no second registry.

A tool for every non-builder chat goes on the normal return, next to `ask_user_question`. A tool for a builder goes on the early return as well, or the builder will not see it. A tool that only some chats should have follows `run_repo`: add an optional callback on `Delegates`, and spread it in only when that callback was passed. `manager/sessions.ts` is where the callback is passed or withheld.

```typescript
function ticketTool(lookup: (key: string) => Promise<string>): CustomTool {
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
        return await lookup(key);
      } catch (error) {
        if (error instanceof Cancelled) return toolError("The lookup was stopped");
        const message = error instanceof Error ? error.message : "The lookup failed";
        return toolError(message.slice(0, 400));
      }
    },
  };
}
```

`execute` may await. With Cursor, `context.toolCallId` is set when the call should be tied to something on screen, as the question tool does. Return a string on success. Return `toolError(...)` for a bad call or a handled failure. Do not put an agent SDK or Electron import in this file.

2. Pass the map from both places that already call `customTools`: `agentOptions` in `agent/cursor/cursor-options.ts` and `beginSend` in `agent/cursor/cursor-agent-service.ts`. Adding the entry inside `customTools` is enough while those two call sites keep passing the same arguments.

3. Tell the model when to call it, when the description is not enough. Add a constant and put it in the prompt for the chats that have the tool:

- Repo and worktree: the `parts` array in `buildPrompt` (`prompts/prompt.ts`), next to `ASK_USER` and `SIDE_AGENT`.
- Custom agent: the lines in `buildAgentPrompt` (`prompts/agent-prompt.ts`).
- Builder: the lines in `buildBuilderPrompt` (`builder-prompt.ts`).

4. Change the chat display only when the default row is wrong.

- A fixed label is a branch in `sideSummary` in `cursor-stream.ts`. Match the call name and a wrapped `toolName`, the way `sideSummary` and `proposalLabel` do.
- A card instead of a row is a skip, the way `isQuestionTool` skips the question tool.
- A new argument key that should appear on the row goes in `KEYS` in `tool-summary.ts`.

5. Run the checks in the last section.

6. Nothing else is needed for Claude: `toMcpServer` wraps every tool in the map. Check that the input schema survives `shapeOf` by adding the tool to the `shapeOf` case in `scripts/providers-check.ts`.

## Give a tool a dependency

`customTools` takes `ask`, `runSide`, `delegates`, `sideModel`, and `capabilities`. A tool that needs anything else takes it as another callback. The same arguments are passed at both call sites, `agentOptions` and `beginSend`. Where the value comes from depends on who owns it.

**A service that already exists in main** (Jira, GitHub, the settings store). `index.ts` constructs it and can close `createAgents` over it. The adapter factory grows a field, and `customTools` receives the function it needs, not the whole service. The tool returns text. It does not receive the renderer. The registry's model catalog must still construct. Pass a stub for a dependency that catalog will never call.

**Something that lives on the chat session** (the current run, a promise the window completes). Copy the question bridge in `manager/sessions.ts`. The agent service is created before the session, so the callback starts as a holder and the session fills it in after `createRepoSession`.

**State inside the adapter** (cancel, the open folder, the side agent). The side-agent runner is already closed over by the map. A new callback next to it can read that state. It stays in the adapter folder (`agent/cursor/` or `agent/claude/`) and is passed into `customTools`. The tool file keeps the schema and the `execute` body.

**A tool that only some chats should have.** Add an optional field on `Delegates` and set it in `sessionFor` in `manager/sessions.ts`. `propose` means "this is a builder", and that path replaces the whole map. `runRepo`, `runGroup`, `removeGroup`, `clearRepo`, and `runAgent` add one tool each.

A tool that should also be available to the Cursor reviewer or architect has to be passed on that agent's `Agent.create` inside `createSideAgent`. Giving it the chat's map would let the side agent call `run_review` and `run_architect` again, so pass only the tools that agent should have. The reviewer's allowlist must include `"mcp"` or the tool never appears.

## Rules

- Register a tool by adding it to the object in `customTools`. Pass that map from both `agentOptions` and `beginSend`.
- Validate arguments inside `execute`. The SDK does not apply `inputSchema`.
- Return `toolError` for a bad call or a handled failure. Keep secrets out of the returned string.
- Keep `@cursor/sdk` inside `chat/agent/cursor/*`, and `@anthropic-ai/claude-agent-sdk` inside `chat/agent/claude/*`.
- One pending question at a time, and one side agent at a time. A second call fails with an error result.
- The side agent's transcript is temporary. The tool's return string is the part the chat keeps.
- `run_repo` continues one repo's existing chat. `ask_agent` opens a new chat and leaves it open. A call chain is at most four chats, and it cannot loop back to an agent that is already waiting.
- `run_group` makes a group and leaves it open. A remove tool (`remove_worktree`, `remove_group`, `clear_repo_chat`) touches only what an agent tool made or reached. That ownership is saved across a restart. No tool deletes a branch.
- `propose_instruction` emits `builder.draft`. The user saves. The tool does not write a file.
- A `tools` allowlist on the Cursor chat agent includes `"mcp"`.

## Checks

| Change | Command |
|--------|---------|
| Any tool change | `npm run typecheck` |
| A question schema or answer change | `npm run check:questions` (`scripts/phase3-questions-check.ts`) |
| Who gets `run_repo`, `run_group`, `remove_worktree`, `remove_group`, `clear_repo_chat`, and `ask_agent`, the chain limit, the clipped reply | `npm run check:agents` (`scripts/custom-agents-check.ts`) |
| The group run, the in-place run, `run_repo` with `branch`, `remove_worktree`, the remove, the clear, the restart, and the 8-repo limit | `npm run check:worktree` (`scripts/worktree-check.ts`) and `npm run check:agents` |
| The builder map, the draft schema, the draft line | `npm run check:builder` (`scripts/instruction-builder-check.ts`) |
| A tool row's text, including the argument lines | `npm run check:tools` (`scripts/tool-summary-check.ts`) |
| A Claude tool name, a tool's input shape on Claude, the Plan mode gate | `npm run check:providers` (`scripts/providers-check.ts`) |
| The order of text, tool rows, and cards | `npm run check:segments` (`scripts/segments-check.ts`) |
| The temporary reviewer or architect row | `npm run check:sidebar` (`scripts/sidebar-check.ts`) |
