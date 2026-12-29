# Chat session, questions, and recovery

One chat per workspace repo, plus one chat per git worktree you add (D-23), plus one chat per Start of a custom agent (D-26). An agent chat id is `agc_` plus 8 hex characters. `manager/session-manager.ts` owns the map. Each `RepoSession` owns one state, one current run, and at most one pending question. The renderer mirrors that state per repo id; it never decides it. A workspace with several repos shows a home screen. The user picks a workspace repo by typing `@name`. Worktree ids and agent chat ids are not mention names. A workspace with one repo opens that chat directly, even when worktree or agent rows are also listed.

## State machine

```mermaid
stateDiagram-v2
    [*] --> needsSetup
    needsSetup --> ready: key or own login, folder, model all set
    ready --> needsSetup: key cleared or folder missing
    ready --> streaming: chat.send
    streaming --> awaitingAnswer: ask_user_question called
    awaitingAnswer --> streaming: question.answer or question.skip
    streaming --> ready: done, error, and setup still complete
    streaming --> needsSetup: done or error, and setup is no longer complete
    streaming --> stopping: chat.stop
    awaitingAnswer --> stopping: chat.stop
    stopping --> ready: run cancelled, setup still complete
    stopping --> needsSetup: run cancelled, setup no longer complete
```

| State | Composer | Stop | Allowed commands that change state |
|-------|----------|------|------------------------------------|
| `needsSetup` | Hidden | Hidden | `settings.save`, `key.set`, `key.clear`, `chat.reset` when the folder is still on disk |
| `ready` | Enabled | Hidden | `chat.send`, `chat.reset`, `settings.save`, `key.set`, `key.clear` |
| `streaming` | Disabled | Shown | `chat.stop`. Theme can still be saved |
| `awaitingAnswer` | Disabled | Shown | `question.answer`, `question.skip`, `chat.stop`. Theme can still be saved |
| `stopping` | Disabled | Disabled | none that change the run; theme can still be saved. The run ends on its own |

A command sent in the wrong state returns `not_ready` or `conflict`. Changing the folder, the model, the mode, or the key, and resetting the chat, return `conflict` while the state is `streaming`, `awaitingAnswer`, or `stopping`. `folder.pick` only opens the dialog; saving the chosen folder is what checks the state.

**Reset chat** (`chat.reset` with `repo`) asks for confirmation, then disposes that repo's agent and writes `agentId: null`, an empty message list, and `contextTokens: null` for that repo. A reset also clears the chat's provider and its own model, so the next message picks them again, in the order below. The chat header and, when several repos are listed, Remove on the left menu both do this. Removing the repo that is on screen returns the window to New chat. A workspace with one repo stays on the empty thread. Other repos keep running. Rules and skills files are left as they are. A missing repo path returns `not_ready` with "That folder is missing." Saving a different workspace folder, saving a new key, or clearing the key disposes every repo agent and cancels every pending question, and is refused with `conflict` while any repo is `streaming`, `awaitingAnswer`, or `stopping`. Saving the model, the mode, or the provider is refused the same way, and so is saving or clearing a key. Theme can still be saved. The mode on a send is the mode stored at the start of that send.

### A chat belongs to one provider

The agent of a chat is, in order: its pin, the agent the window picked for the first message, the custom agent's own agent (an agent chat), then the Setup agent. The first message pins it. The model is, in order: the chat's own model, the custom agent's model, then the Setup model of the chat's agent. An id the agent does not list is skipped. The chat file keeps both, and Reset clears both.

The first message writes `provider` into the chat file. From then on the manager builds that chat's session for that provider, whatever Setup says, and `send` refuses a mismatch with `conflict`. A pinned chat whose provider has no adapter in this build answers with a plain "not available in this build yet" message, before the key and model checks, and does not flip to `needsSetup`. This applies to a provider whose `available` flag is false. A chat pinned to Claude keeps using the Claude Code login, even when the default agent is Cursor. An old chat file with history or an `agentId` and no `provider`, or with `"provider": null`, reads as Cursor.

The window shows the pin that `flow:repos.list` reports, and only Reset chat clears one there. A send that fails may have pinned the chat already, so the window loads the list again after every failed send. A tool sends without the window (`run_repo`, `run_group`), so main emits `chat.opened` once per such send, when the chat file holds the message and the pin, and the window loads the list again.

A message from New chat asks for the agent its **Agent** select shows, so an earlier pick in that chat's header does not move it. A chat that already has an agent continues on it while the select is left alone. When the user picked the other agent there, nothing is sent, the message stays in the box, and New chat says, for example, "The api chat uses Cursor. Pick Cursor to send there, or reset the chat to move it." A model picked in a chat's header goes with a New chat message only when that same agent answers.

**New worktree** does not change the state machine. It adds another repo id whose cwd is a git worktree. That id uses the same states, the same 7-agent cap, and the same Reset chat. Reset clears messages and leaves the checkout. Remove on a worktree row is `flow:worktree.remove`: it deletes the checkout only when git reports no uncommitted changes, and it does not delete the branch. A dirty worktree stays, with `conflict`.

A message on New chat that names two or more repos starts in place unless **Run in new worktree** is on or a named repo is busy or locked (D-32). The in-place chat works in the current checkouts. Its working folder is an empty container. Remove on its row is `flow:worktree.remove`: it closes the chat and does not delete the repos. When the toggle is on, or a named repo is busy, **Create** makes one worktree per repo on that branch (D-30) and opens one chat on the group folder. That chat has the same states, the same 7-agent cap, and the same Reset chat as any other. Remove on a worktree group row checks every copy first and removes nothing when any has uncommitted changes. The header has no New worktree button on a group chat.

A busy single repo on New chat offers a worktree. Cancel keeps the draft. A send is refused when another repo chat or in-place chat is busy on the same real checkout.

## Several repos

Each repo runs the state machine above on its own. `flow:chat.send` for a repo that is not busy starts that repo's agent with `cwd` set to the repo path. A second send in that repo returns `conflict`. A send that would make an 8th repo busy returns `conflict` with "Seven agents are already running. Stop one before starting another." Events include `repo`, and the window applies them to that repo's transcript even when another chat is on screen. `flow:repos.list` returns each repo's name, state, whether a question is open, and whether its chat file has messages. The sidebar shows repos that are running, waiting, or that have history, an unseen reply, or an error banner, and the open chat. Remove clears that repo's chat and drops the row unless a banner remains.

## One run, step by step

```mermaid
sequenceDiagram
    participant R as Renderer
    participant M as session/chat-session (main)
    participant A as agent/cursor/cursor-agent-service
    participant S as SDK agent

    R->>M: chat.send {text}
    M->>M: append user message and an interrupted agent message, state = streaming
    M->>A: ensure, then beginSend(prompt)
    A->>S: agent.send
    M-->>R: result {runId, userMessageId, agentMessageId, restored}
    loop stream
        S-->>A: SDK message
        A-->>M: delta, tool, usage, or contextReset
        M-->>R: chat.delta / chat.tool / chat.context
    end
    S-->>A: finished
    A-->>M: done
    M->>M: persist agent message and contextTokens, state = ready
    M-->>R: chat.done, chat.state
```

Messages are persisted when they complete, not on every delta, with one exception: the agent message is written once at the start with `status: "interrupted"` and empty text, and rewritten with the streamed text on `done`, Stop, or an error. Tool lines are written when they finish. The chat file also stores `contextTokens`, the last turn's prompt size, or `null`. It is written when a turn reports usage and cleared when a summary completes or the chat is reset. Writes of messages keep the current value. Each tool line and each question carries `offset`, the length of the run's text when it first appeared, so the saved chat can show text, tool calls, questions, and plans in order. Chats saved before this have no `offset`; their tool lines and cards show first, then the text. The `ask_user_question` call has no tool line, because the question card is its display. A Task call is saved with its description, model, and last activity, and the thread shows it as a subagent card. Activity updates while it is still running stay in memory until the call finishes. If the process dies mid-stream, that file is what remains: the agent message marked `interrupted`, without text that was only in memory. On quit, main rejects a pending question, marks the run settled without rewriting the message, and disposes the agent. Dispose waits at most 3 seconds, then the app quits.

## Question flow

The agent asks through a custom tool `ask_user_question` registered in `Agent.create({ local: { customTools } })`, or with Claude as a tool of the MCP server `flow`. The map is built in `tools/custom-tools.ts`. How that map is attached is [ai-service.md](ai-service.md). The tools, and how to add one, are [custom-tools.md](custom-tools.md). Its schema copies Cursor's AskQuestion: `questions[{ id, prompt, options[{ id, label }], allow_multiple }]`. The same map includes `run_review` and `run_architect` (D-19). Each waits while a second agent, on Sonnet 5.5, runs the prompt it was given, then returns that agent's text. The chat shows the call as a tool line, "Review on Sonnet 5.5" or "Plan on Sonnet 5.5" (a Claude chat says "Review on Sonnet" and "Plan on Sonnet"). While that call runs, the left menu shows a row for it. Opening the row shows the side agent's text and tool calls. That transcript is not written to the chat file. It leaves when the call ends, and the report is still the tool result. A custom agent chat also has `run_repo`, `run_group`, `remove_worktree`, `remove_group`, and `clear_repo_chat`. `run_repo` sends into one workspace repo's chat and waits, or makes a worktree when `branch` is set. `run_group` without `branch` starts an in-place chat; with `branch` it starts a group worktree. `remove_worktree` removes a single worktree `run_repo` made. The other two remove that group or erase a repo chat the agent used. Every chat except a builder has `ask_agent`, which opens a new custom agent chat and waits. A question raised by a repo chat that `run_repo` started, or in a chat that `ask_agent` opened, uses this same flow. The chat that asked keeps waiting until it is answered.

**Checked in the Cursor SDK 1.2.0 typings:** `customTools` exists on the agent and per send. `execute(args, { toolCallId })` may return a Promise. Custom tools are exposed to the model through an MCP server named `custom-user-tools` and need no approval. Their `inputSchema` is plain JSON Schema, so `execute` parses `args` with Zod itself. If a `tools` allowlist is ever set, it must include `"mcp"`, or the custom tool disappears. `toolCallId` is stored with the pending question for logs. The same tool is passed on `Agent.create`, `Agent.resume`, and every `send`, because the callback has to run in this process. A per-send `customTools` replaces the agent-level map for that run, so the send passes the tool again rather than relying on the stored agent.

**Measured (Phase 0, 2026-11-05):** the agent calls `ask_user_question` when told, the arguments parse, and a 5 second wait returns its token in the reply. Native `askQuestion` did not appear, and that run finished with `NO_ASK_TOOL`. A wait of several minutes was not measured. The choice is D-4 in [decisions.md](decisions.md).

```mermaid
sequenceDiagram
    participant S as SDK agent
    participant Q as ask_user_question.execute
    participant M as session/chat-session
    participant R as Renderer

    S->>Q: call {questions}
    Q->>Q: parse with Zod
    Q->>M: ask(parsed questions)
    M->>M: mint questionId, persist the question, register the pending promise, state = awaitingAnswer
    M-->>R: question.asked
    R->>M: question.answer {questionId, answers}
    M->>M: look up questionId, validate against the question
    M-->>R: question.closed (answered)
    M->>Q: resolve(JSON text)
    Q-->>S: JSON result
    M->>M: state = streaming
```

Rules:

- **One pending question at a time.** A second call while one is pending is rejected with an error result to the agent ("a question is already open").
- **Correlation by id.** `question.answer` for an unknown or already-closed id returns `not_found`. A double click cannot answer twice.
- **Validation.** The answer must include every question on the form and no other id. Every `selected` id must be an option of that question; a single-choice question takes at most one id; `other` is trimmed and at most 2 000 characters. At least one selected id or a non-empty `other` is required. An invalid answer returns `invalid_input` and the question stays open. The form runs the same check before it sends.
- **Skip.** `question.skip` resolves the tool with `{ skipped: true }` so the agent can continue or ask differently. It does not reject the tool.
- **Cancel.** `chat.stop`, a run error, app quit, and a folder or key change reject the pending promise, emit `question.closed` with `cancelled`, and clear the map.
- **Reload.** The pending promise lives in main. After a window reload the renderer calls `chat.state`, gets `pendingQuestion`, and shows the same form. It does not survive an app restart, because the run does not either.
- **Result to the agent:** `{ [questionId]: { selected: [optionId], other?: string } }` as JSON text.

## Rules and skills edits

The Cursor SDK reads `<folder>/.cursor`, `AGENTS.md`, and the user layer when an agent is created or resumed (`settingSources: ["project", "user"]`; Mango spike S3 for the project layer). Claude Code reads `<folder>/.claude`, `CLAUDE.md`, and `~/.claude` with the same `settingSources`, again at every send. So:

- An edit while `ready` sets `instructionsPending` on `chat.state`. The next `chat.send` creates a new agent so it reads the files again, then clears the flag. Resume is not used after an edit: the Phase 0 spike changed the rule and the resumed agent still followed the old one. The prompt still includes the last 20 text messages, each clipped to 8 000 characters, and `chat.send`'s `restored` flag stays false so the chat does not show the restart note.
- An edit while `streaming` still saves the file. The running run keeps what it started with. The editor says a saved change applies to the next message. Once the flag is set, the chat shows "Saved rules and skills apply to the next message."
- Saving the same bytes again does not set the flag. A write during the create is kept: the flag stays set if another save landed after the snapshot, and the following message creates again.
- `Agent.resume(agentId, options)` accepts `Partial<AgentOptions>` (typings), so `settingSources` and `apiKey` are passed again on every resume. The Phase 0 spike passed both, then changed the rule file. The resumed reply kept the old ending, so an edit uses `Agent.create` and the stored transcript, as in recovery below.

Every send is built in `prompts/prompt.ts` and is not written into the user's files. The text is five fixed lines, then, for a repo or worktree chat whose folder is not itself the workspace root, the workspace folder's shared skills and rules by name and file (`instruction-index.ts`, `sharedLines`), then, for a Claude chat, the `.cursor` rules and skills of its own folder that have no `.claude` twin, or in a group chat each repo's project file, rules, and `.cursor` skills (`ownLines`, `memberLines`; a Claude custom agent chat gets the workspace folder's `.cursor` rules), then, when a reviews folder is picked, the line `Save pull request reviews under <folder>` (custom agent chats get the same line), then an optional transcript, then the user's message. A `/name` in the message that matches one of the chat's skills adds that skill's file path just before the transcript (D-37). A Claude chat looks for the skill in `.claude/skills` first and in `.cursor/skills` second. A Cursor chat looks in `.cursor/skills` only. The user's own skills (`~/.claude/skills`, `~/.cursor/skills`) and the picks of a custom agent follow the same rule. The first line says that a project instruction wins over a user one, and that a user skill applies when the project has no skill for that request. The second tells the agent to call `ask_user_question` and wait, instead of asking for the choice in chat. The third tells the agent that a request to implement a plan follows the project skill, and `~/.cursor/skills/implement-plan/SKILL.md` when the project has none. The fourth tells the agent that a request to review a pull request follows the project skill, and `~/.cursor/skills/pr-review/SKILL.md` when the project has none. The fifth tells the agent to call `run_architect` or `run_review` for those roles instead of launching a Task (D-19). A Claude chat's third and fourth lines try `~/.claude/skills` before `~/.cursor/skills`, and its fifth names the `flow` server and the Agent tool (D-38). With Cursor, Mango does not use the SDK's `systemPrompt` option, because that replaces the SDK's own system prompt. With Claude it keeps the `claude_code` preset and appends a note about Mango's tools. The transcript is the last 20 user and agent messages with non-empty text. Tool and question messages are left out. Each included message is clipped to 8 000 characters. It is added after a failed resume, and after a rules or skills edit. A resumed agent with unchanged files gets the five lines and the new message only.

## Restart and recovery

Mango spike S8 (2026-11-04) killed a process mid-run. `Agent.list` still showed the agent as `running`, and `Agent.resume` failed with "already has active run". So an in-flight run cannot be assumed recoverable, and `agentId` alone does not restore a conversation after a crash.

On startup, per folder:

1. Load `chats/<folderId>.json`. Any agent message still `interrupted` stays marked as such and the UI shows "Interrupted when the app closed".
2. If the last run was in flight, do not call `Agent.resume` immediately.
3. On the first `chat.send`, try `Agent.resume(agentId)` with a 10 second timeout, unless a rules or skills edit is waiting. An edit skips resume and creates a new agent.
   - **Resumed:** continue with the same SDK-side context. `restored` is false, so the window does not show the history note.
   - **Failed or timed out:** call `Agent.create` and prepend a transcript of the last 20 user and agent messages (text only, each clipped to 8 000 characters) to the prompt, so the conversation continues. The UI shows a one-line note "Context restored from history".
4. If the last run ended normally, resume works as in the plan; the same fallback applies if it fails.

For Claude, "resume" means `getSessionInfo` finds the session file under the project folder. When it does not, the send is a restore and the transcript is seeded, as for a failed Cursor resume.

"Restart keeps the conversation" in the plan means the messages and the ability to continue, not that SDK-side state is guaranteed.

## Errors

| Cause | State after | What the user sees |
|-------|-------------|--------------------|
| Key missing or rejected | `ready` if a key is still stored, `needsSetup` if it is missing | Banner title "Key rejected", with a Setup button. A missing key on send is `not_ready` ("Finish setup first") and the window is already on Setup. A Claude run with no login shows the banner "Not signed in" with the text to follow |
| Folder missing | `needsSetup` | Banner title "Folder missing" on the setup screen: "The chosen folder is gone. Pick it again." |
| SDK error mid-run | `ready` if setup is still complete | Banner title "Agent error", body is the safe message, and Retry, which re-sends the last user text |
| Stop | `ready` if setup is still complete | The agent message is marked `stopped` |
| App quit mid-run | on next start, `ready` | Message marked `interrupted`. Text that had not been written yet is absent |
