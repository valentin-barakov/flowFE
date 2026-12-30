# Architecture

Mango is two processes. The Electron **main** process owns everything with authority: the API key, the workspace folder, the repo files, one agent per repo, and each repo's pending question. The **renderer** is a React view with no Node access. It sends validated commands and paints events. Main is the source of truth; the renderer holds nothing that cannot be rebuilt by asking main.

## Context

```mermaid
flowchart LR
    User((User)) --> UI
    subgraph App["Mango (Electron)"]
        UI["Renderer: React UI"] <-->|"typed IPC via preload"| Main["Main process"]
    end
    Main -->|"@cursor/sdk local"| Agent["Cursor agent (runs on this Mac)"]
    Main -->|"@anthropic-ai/claude-agent-sdk"| Claude["Claude Code (a binary inside the app)"]
    Main <-->|"read/write, allowlisted"| Files["Folder: .cursor and .claude rules and skills, AGENTS.md, CLAUDE.md"]
    Main <--> UserData["userData: settings, chats, encrypted key, encrypted Jira token, encrypted ClickUp token, encrypted GitHub tokens"]
    Main -->|"Basic auth, assigned tickets"| Jira["Jira Cloud (one atlassian.net site)"]
    Main -->|"personal token, assigned tasks"| ClickUp["api.clickup.com (one workspace)"]
    Main -->|"Bearer token, read-only"| GitHub["api.github.com (pull requests, projects)"]
    Main -->|"cursor --glass or --classic"| CursorApp["Cursor.app on this Mac"]
    Main -->|"read-only .md inside one repo, its review folder, or the workspace folder"| RepoMd["Repo markdown files"]
    Agent -->|"model calls"| Cursor["Cursor API (needs CURSOR_API_KEY)"]
    Agent -->|"shell, edit, read"| Folder["Chosen folder"]
    Claude -->|"model calls"| Anthropic["Anthropic (the Claude Code login of this Mac)"]
    Claude -->|"shell, edit, read"| Folder
```

"Local" means the agent runs on this Mac against the folder. The model is still served by Cursor or by Anthropic, so a Cursor chat needs a key and a Claude chat needs the Claude Code login of this Mac. This is an assumption from the plan, not offline inference.

The chat code does not know which agent provider it talks to. It uses the `AgentService` contract in `chat/agent/types.ts`, and `index.ts` picks the adapter through `chat/agent/registry.ts` (D-33). Cursor and Claude Code (D-38) are the adapters in this build. Another provider is a new folder under `chat/agent/`, one registry entry, and one id in `shared/providers.ts` ([dependency-injection.md](dependency-injection.md)).

## Main-process modules

Main is built in one place, `src/main/index.ts` (the composition root). Each module is a factory that receives what it needs as arguments. A module does not import `electron` or another module's concrete instance, except `index.ts`, `window.ts`, and `ipc.ts`. This keeps modules testable with fakes and keeps each agent SDK inside its own adapter folder. `settings-store.ts`, `jira-service.ts`, `clickup-service.ts`, `github-store.ts`, and `implement-store.ts` all call `writeAtomic` from `atomic-write.ts` (temp file, mode `0600`, then rename). None of them keeps its own copy.

```mermaid
flowchart TB
    Index["index.ts: composition root"] --> Window["window.ts: secure BrowserWindow"]
    Index --> Ipc["ipc.ts: register commands, sender check, parse"]
    Index --> Settings["settings-store.ts: settings, key, chat files"]
    Index --> Files["rules-skills-service.ts: allowlisted file access"]
    Index --> Jira["jira-service.ts: Jira token, assigned tickets"]
    Ipc --> Jira
    Index --> ClickUp["clickup-service.ts: ClickUp token, assigned tasks"]
    Ipc --> ClickUp
    Index --> GitHub["github-service.ts: GitHub tokens, pull requests, projects"]
    GitHub --> GithubStore["github-store.ts: github.bin"]
    Ipc --> GitHub
    Ipc --> CursorOpen["cursor-open.ts: launch Cursor.app, a repo or a file at a line"]
    Ipc --> Markdown["read-repo-markdown.ts: .md read inside one repo, its review folder, or the workspace folder; locateWorkspaceMarkdown finds a path across the workspace"]
    Ipc --> Policy["sender-policy.ts: which window may call which command"]
    Index --> Registry["agent/registry.ts: one AgentService per provider"]
    Registry --> CursorAdapter["agent/cursor/*: @cursor/sdk"]
    Registry --> ClaudeAdapter["agent/claude/*: @anthropic-ai/claude-agent-sdk"]
    Index --> Manager["manager/*: one RepoSession per repo, worktree, or agent chat"]
    Manager --> Worktrees["worktrees.ts: git worktree list, add, remove"]
    Manager --> WorktreeStore["worktree-store.ts: worktrees.json"]
    Manager --> AgentRepoStore["agent-repo-store.ts: agent-repos.json"]
    Ipc --> Manager
    Manager --> Session["session/*: one repo's state, run, question"]
    Manager --> Tools["tools/*: the custom tools"]
    Manager --> Prompts["prompts/*: text of each send"]
    Session --> Prompts
    Session --> Seam["agent/types.ts: the AgentService contract"]
    Tools --> Seam
    CursorAdapter --> Seam
    CursorAdapter --> Tools
    ClaudeAdapter --> Seam
    ClaudeAdapter --> Tools
    Ipc --> Files
    Session --> Settings
    Session --> Files
    Session --> AgentStore["agent-store: agents, chat rows, skills"]
    Session --> Events["event emitter: to the window"]
```

| Module | Owns | Never does |
|--------|------|------------|
| `window.ts` | Window and its security settings | Business logic |
| `ipc.ts` | Command registration, sender check, `input.parse`, result envelope | Call the SDK or touch files directly |
| `settings-store.ts` | `settings.json`, chat files, the encrypted key (via an injected `safeStorage`) | Return the key to the renderer |
| `agent-store.ts` | Custom agents: definitions, chat records, private skills, and the skill files a chat lists | Import `electron` or `@cursor/sdk` |
| `implement-store.ts` | `implement-config.json`: the Implement target, optional skill, prompt template, and `runIn` | Return a secret, import `electron` |
| `rules-skills-service.ts` | Reading and writing rules, skills, and the project file inside the allowlist: the `.cursor` tree with `AGENTS.md`, or the `.claude` tree with `CLAUDE.md` | Touch any path outside it |
| `instruction-scope.ts` | `instructionRoot` (the repo's folder, or the workspace folder, from a command's `scope`), `markWorkspaceDirty` (marks every repo and worktree dirty after a workspace write) | Import `electron` |
| `instruction-index.ts` | `buildInstructionIndex` (one folder's rules and skills, by name and file path, and its project file), `treesFor` (a Claude chat reads `.claude` and then `.cursor`, a Cursor chat only `.cursor`; the first tree wins a shared name), `sharedLines`, the prompt text a repo chat gets for the workspace folder's skills and rules, and `ownLines` and `memberLines`, the same for the files a Claude chat does not load by itself | Import `electron` or `@cursor/sdk` |
| `skill-merge.ts` | Which skill wins a name, and which skills a message names with `/` | Read a file, import `electron` or `@cursor/sdk` |
| `manager/skill-menu.ts` | The skills of one chat: repo folders, workspace folder, user folder, or a custom agent's own | Give a window a file path |
| `jira-service.ts` | `jira.bin` (encrypted email, site origin, API token), the ticket search, one issue's detail, the browse URL | Import `electron` (it gets `safeStorage` and `openExternal` as arguments), return the token, call any host but the stored `https://<name>.atlassian.net` |
| `adf.ts` | Atlassian Document Format to markdown for a Jira description or comment | Call the network, or import `electron` |
| `clickup-service.ts` | `clickup.bin` (encrypted API token, user, workspaces, chosen workspace), the task list, one task's detail, the task URL | Import `electron` (it gets `safeStorage` and `openExternal` as arguments), return the token, call any host but `https://api.clickup.com` |
| `github-service.ts` | The repo list, pull request and project requests, one issue or pull request's detail, the item URL, the token-page table, the workspace checkout name for a picked repo (through a callback from `index.ts`), the picked reviews folder, and whether a review is saved | Import `electron` (it gets `safeStorage` and `openExternal` as arguments), return a token, call any host but `https://api.github.com`, write to GitHub |
| `github-store.ts` | `github.bin` (two encrypted tokens, their logins, the picked repos and projects, the reviews folder) | Return a token, import `electron` |
| `github-client.ts` | HTTP and GraphQL calls to `https://api.github.com` | Call any other host, or write to GitHub |
| `github-parse.ts` | Turning a GitHub JSON answer into the shapes the window sees | Call the network, or read `github.bin` |
| `github-queries.ts` | The GraphQL text, the REST URLs, and the two token-page URLs | Send a request |
| `github-error.ts` | `GithubError`, and the HTTP and GraphQL failure mapping | Import `electron` |
| `cursor-open.ts` | The Cursor.app binary path, `--glass`/`--classic` for a repo folder and `--goto file:line:col` for one file, resolving a clicked path to a real regular file inside the workspace (`locateWorkspaceFile`, the shared `isInside`), and the detached `spawn` | Import `electron`, return a real path to the renderer, run a shell, or read the Mango chat |
| `read-repo-markdown.ts` | Resolving a path against one repo's real path, finding a path across the workspace's repos and the workspace folder itself (`locateWorkspaceMarkdown`, from `workspace()`), and reading a regular `.md` file of at most 1 000 000 bytes inside the repo that owns it, inside that repo's review folder, or inside the workspace folder | Import `electron`, return an absolute path, or read any other file |
| `sender-policy.ts` | The commands the preview window may call (`flow:markdown.read`, `flow:settings.get`) and the rule that the main window may call all | Import `electron` |
| `atomic-write.ts` | The temp-file write used by `settings-store.ts`, `jira-service.ts`, `clickup-service.ts`, and `github-store.ts` | Open a file in place, or write a mode other than `0600` |
| `chat/agent/types.ts`, `errors.ts` | The provider-neutral contract: `AgentService`, `EnsureInput`, `SendInput`, `AgentStreamEvent`, `SideUpdate`, `AgentHooks`, and the `Cancelled` and `AgentCallError` classes | Import an SDK |
| `chat/agent/registry.ts` | One `AgentService` factory and one model catalog for each `ProviderId`. Both ids have a real adapter | Import a chat session or the manager |
| `chat/agent/cursor/*` | `Agent.create`, `Agent.resume`, `send`, cancel, the side agent, the model list, and the Cursor stream. The only place `@cursor/sdk` is imported | Import another adapter |
| `chat/agent/claude/*` | One `query()` per send, resume by session id, cancel by abort, the side agent, the model list and the sign-in state from Claude Code itself, the custom tools as the MCP server `flow`, the Plan mode permission gate, the stream, the rebuilt environment, and the binary path. The only place `@anthropic-ai/claude-agent-sdk` is imported | Import `agent/cursor`, a session, or the manager |
| `chat/agent/tool-summary.ts` | The one-line detail for a tool call, from the call's arguments. It reads tool names as the window knows them, so every adapter maps its SDK's names first and then uses it | Import an SDK or read the result of a call |
| `chat/tools/*` | One file per custom tool and `custom-tools.ts`, which builds the map. The catalog is [custom-tools.md](custom-tools.md) | Import an SDK |
| `chat/session/*` | One repo's state machine, run, pending question, context meter, and chat file helpers | Call Electron APIs or an adapter |
| `chat/manager/*` | The repo map, a session per repo, the global busy checks, worktree and group operations, delegation, shutdown. It is built from a `ManagerState` in `manager/context.ts`, plus each module's own `deps` parameter naming the other modules it calls, wired in dependency order by `session-manager.ts` (D-34). The one late-bound edge is `sessions.ts`'s `ToolCallbacks` getter reaching `delegation.ts` | Import an adapter or the registry. `index.ts` passes `createAgents` |
| `chat/prompts/*` | The text of each send, with a table of lines for each provider. The agent chat and builder chat lines | Call an SDK, IPC, or the filesystem |
| `builder-prompt.ts` | Text put in front of each message of a builder chat: the skill or rule file format, the writing rules, the ask-then-propose flow | Call the SDK, IPC, or the filesystem |

`session/chat-session.ts` is the one place that coordinates a chat; the others are leaves. `ipc.ts` calls the session manager for settings, the key, the chat, and questions, and calls `rules-skills-service` for files. It does not call the settings store itself. The adapter translates its SDK's messages into Mango's own event type (`delta`, `tool` with status `running`, `ok`, or `error`, `usage`, `contextReset`, `done`, `error`), so an SDK change stays in one folder. How a send runs and how custom tools are attached is [ai-service.md](ai-service.md). The tools themselves, and how to add one, are [custom-tools.md](custom-tools.md). The `createAgents` hook takes the `delegates` and the provider, and `index.ts` passes them to `providers.create(provider, ...)`. A custom agent chat also has `run_repo`, `run_group`, `remove_worktree`, `remove_group`, and `clear_repo_chat`. `run_repo` sends into one repo's chat and waits, or makes a worktree when `branch` is set. `run_group` without `branch` starts an in-place chat; with `branch` it starts a group worktree. `remove_worktree` removes a single worktree `run_repo` made. The other two remove that group or erase a repo chat the agent used. A repo chat does not have them. Every chat except a builder has `ask_agent`, which opens a new custom agent chat and waits.

A builder chat is a normal chat with id `bld_` plus 8 hex characters (D-27). It has no row in the left menu and no rules marker. At most four are open at once. A builder send counts toward `MAX_BUSY_REPOS`. The chat file is deleted when the builder closes or the app quits, so a restart does not bring it back. A builder chat starts on the app model. `flow:builder.model` can give one builder its own model; it is not saved.

## Data ownership

| Data | Owner | Stored in | Seen by renderer |
|------|-------|-----------|------------------|
| Cursor API key | `settings-store` | `userData/secrets.bin`, encrypted with `safeStorage`, mode `0600` | Only "is set" |
| Claude Code login | Claude Code itself | The macOS keychain, written by the `claude` command. Mango never reads, stores or shows it | Only "signed in" or not |
| Jira email, site, API token | `jira-service` | `userData/jira.bin`, encrypted with `safeStorage`, mode `0600` | Email, site origin, and "token is set". Never the token |
| ClickUp API token, user, workspaces, chosen workspace | `clickup-service` | `userData/clickup.bin`, encrypted with `safeStorage`, mode `0600` | The user name, the workspace list and choice, and "token is set". Never the token |
| GitHub repos token, Projects token, logins, picked repos and projects, reviews folder | `github-store` | `userData/github.bin`, encrypted with `safeStorage`, mode `0600` | "Token is set" for each, the logins, the picks, and the reviews folder. Never a token |
| Settings (folder, provider, a model for each provider, mode, theme) | `settings-store` | `userData/settings.json`. The field `model` is the Cursor model and `claudeModel` is the Claude model | Yes. `provider` is the default agent, `cursor` or `claude` (`cursor` until Claude is picked). A saved provider that is not available reads as `cursor`. The window sees `model` as the active provider's model, and `models` and `keys` for both |
| Chat messages, `agentId`, `provider`, the chat's own `model`, and `contextWindow` | `settings-store` | `userData/chats/<repoId>.json`. `provider` is null until the first message, and a null is left out of the file. A file with no `provider`, or with `"provider": null`, reads as `cursor` when it has history. `model` is left out when the chat uses the default, and `contextWindow` until the agent reports one | Messages, `provider`, `model`, and `contextWindow`, yes; `agentId`, no |
| Worktree records | `worktree-store` | `userData/worktrees.json`, and the checkouts in `userData/worktrees/<id>/`. A group record has `members`, and its folder holds one checkout per repo. An in-place record has `inPlace: true`, and its member paths are the real checkouts. A group `run_group` made has `fromAgent: true` | The id, the label, `worktree`, `members` (repo names), and `inPlace` when set. Never the path |
| Repos `run_repo` reached from an agent chat | `agent-repo-store` | `userData/agent-repos.json` | No |
| Agent definitions | `agent-store` | `userData/custom-agents.json` | Name, prompt, optional model, optional `provider`, and picks, through commands |
| Agent chat records | `agent-store` | `userData/custom-agent-chats.json` (one record per chat, with `archived` for closed chats) | The id, the label, and whether the chat is closed. Never the folder |
| Private skills | `agent-store` | `userData/agent-skills/<agentId>/<skill>/SKILL.md` | Name, description, and body, through commands |
| Agent memory | `agent-store` | `userData/agent-memory/<agentId>.md`. The chat's agent also writes this file | The notes text, through commands |
| Implement config | `implement-store` | `userData/implement-config.json`: the Implement target, optional skill, prompt template, and `runIn` (`current` or `worktree`) | Yes, through commands. Config only |
| Rules, skills, `AGENTS.md`, `CLAUDE.md` | `rules-skills-service` | The user's folder: `.cursor/` and `AGENTS.md` for Cursor, `.claude/` and `CLAUDE.md` for Claude. Each is a separate tree | Yes, through commands. The Rules and skills screen has a For switch (Cursor or Claude) |
| Current run and pending question | `session/chat-session` | Memory in main | Through events and `chat.state` |

`userData` is Electron's path for this app, `~/Library/Application Support/Mango`. On the first launch, if that directory is missing and `~/Library/Application Support/flowfe` exists, main renames the old directory to `Mango`. Clearing the key renames `secrets.bin` aside (`secrets.bin.<time>.cleared`) instead of deleting it in place. A settings or chat file that does not parse is renamed aside (`*.corrupt`) and the empty value is used.

`repoId` is a hash of the checkout's real path. The default chat uses the workspace repo path. A worktree chat uses the worktree path, so it has its own file. The workspace folder is `settings.folder`. Changing it disposes every session and switches to the new workspace's chats. It does not delete worktrees or chat files. A group chat uses the group folder's real path, so it has its own chat file, and the repo copies inside it are passed to the agent as extra workspace folders.

## Patterns used

1. **Main as source of truth.** On start the renderer calls `settings.get`, `chat.history`, and `chat.state`, then subscribes to events. A reload loses nothing main still holds.
2. **Composition root with dependency injection.** Factories take their dependencies as arguments. A caller can pass a fake instead of Electron or the SDK. The repo has no unit-test suite yet; the checks are `npm run typecheck`, `npm run check:questions`, and `scripts/phase2-files-check.mjs`.
3. **Anti-corruption layer around the SDK.** Only `chat/agent/cursor/*` imports `@cursor/sdk`, and only `chat/agent/claude/*` imports `@anthropic-ai/claude-agent-sdk`. `chat/tools/*` builds the custom-tool map and imports no SDK. Everything else sees Mango's own contract in `chat/agent/types.ts`. `npm run check:boundaries` enforces this (D-33).
4. **Command catalog plus one event stream.** Requests use `invoke`; streaming uses one event channel. See [ipc-contract.md](ipc-contract.md).
5. **State machine for the chat.** One explicit state replaces scattered booleans. See [session-and-questions.md](session-and-questions.md).
6. **Correlation map for questions.** A pending-promise map keyed by question id bridges the agent's tool call and the user's form answer.
7. **Allowlist gateway for files.** All file access goes through `rules-skills-service`. It resolves real paths and allows only `<folder>/<tree>/rules`, `<folder>/<tree>/skills`, and the tree's project file, where the tree is `.cursor` with `AGENTS.md` or `.claude` with `CLAUDE.md`.
8. **Snapshot on use.** Rules and skills are read when the agent is created. An edit applies to the next message by creating a new agent. A running run keeps what it started with. Resume is for a restart where the files did not change. Claude Code is started again for every send, so a Claude chat reads them each time, and an edit still starts a new session. Changing the model or the mode does not create a new agent: the next send passes the saved model and the current mode. Cursor takes a catalog id as `{ id }`. A variant alias such as `claude-sonnet-5-5-high` is sent as that model's catalog id plus the variant's parameters. Changing the folder or the key disposes the current agent.
9. **Atomic JSON persistence with one writer.** Main serializes writes; each write goes to a temp file in the same directory, then renames over the target.

Who imports whom, and the two folder pairs that already point both ways, is [dependency-graph.md](dependency-graph.md).

## Security boundaries

- Window: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`. No remote URL; `window.open`, navigation, and webviews are refused; all permission requests are denied. These match the sibling project's window. This window also sets a minimum size and a background color.
- Diagrams: a `mermaid` block is drawn in the renderer with `securityLevel: "strict"` and shown through `<img>` with a data URL, so it cannot run script. The page CSP (`img-src 'self' data:`) is unchanged. The `mermaid` code is loaded from the app's own files with a dynamic import.
- Preload exposes only the command catalog and one event subscription. It exposes no raw `ipcRenderer`.
- Jira: every request is made in main, so the page CSP (`connect-src 'none'`) is unchanged. The API token is stored like the Cursor key and never appears in an IPC result, a log, or `settings.json`. Search and `shell.openExternal` use only the stored origin, and that origin must be `https://<name>.atlassian.net` with no port and no user info (D-16). The token is not scoped: it is a full account credential, and Mango only uses it to search, to read one issue for Implement, and to open a browse URL.
- ClickUp: every request is made in main, so the page CSP (`connect-src 'none'`) is unchanged. The personal token is stored like the Cursor key and never appears in an IPC result, a log, or `settings.json`. It is sent only to `https://api.clickup.com`, as the bare `Authorization` header. `shell.openExternal` receives only `https://app.clickup.com/t/<id>`, built in main from an id that matches `^[A-Za-z0-9]{3,40}$`. The window sends `{ id }`, never a URL. The token is not scoped, and Mango only uses it to list tasks, to read one task for Implement, and to open a link (D-24, D-29).
- GitHub: every request is made in main, so the page CSP (`connect-src 'none'`) is unchanged. Both tokens are stored like the Cursor key and never appear in an IPC result, a log, or `settings.json`. Requests go only to `https://api.github.com`, and a `Link` page is followed only when it is on that origin (D-17). `shell.openExternal` receives only a URL from a fixed table (the two token pages) or `https://github.com/<owner>/<repo>/(pull|issues)/<n>`, built in main from a name that matches `^[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}$` (not `.` or `..`) and a positive number. The window sends `{ kind }` or `{ repo, kind, number }`, never a URL. For a review the window sends `{ repo, number }` (`flow:github.openReview`, `flow:github.reviewReady`) or ordinary chat text through `flow:chat.send`, never a path. Main resolves the checkout and the file. The review folder is `<reviews folder>/<repo>/gh`, where `<repo>` is the main checkout's folder name and the reviews folder is the one the user picked in a native dialog (`flow:github.pickReviewsDir`), or `pr-reviews` next to the main checkout. A symlink that leaves that folder is refused. `flow:github.openReview` opens the markdown preview on the found file, with a path relative to the checkout. Main reads `Yes` or `No` from its `## Verdict` section. Mango still writes nothing to GitHub; the agent runs the `pr-review` skill, which does not post either. A classic `repo` token can write to GitHub; Mango only reads, and Setup says so.
- Cursor.app: `flow:cursor.open` is handled in main. The window sends `{ repo, target }` and never a path. Main uses only the real path `repoPath` already resolved for that repo name. The executable is `Cursor.app/Contents/Resources/app/bin/cursor` under `/Applications` or the home `Applications` folder. The argument list is `--glass` or `--classic` plus that one path. `spawn` is detached, with stdio ignored, and is not a shell. A missing app or a failed start returns `not_found` with a fixed sentence. The launch does not read `agentId` or the transcript.
- Open a code file in Cursor: `flow:cursor.openFile` takes `{ repo, path, line?, col? }` from agent text, so the path is untrusted (D-22). Main tries it from the workspace folder first and then from the chat's repo, follows symlinks with `realpath`, and requires a real regular file inside one repo of the workspace or in the workspace folder (the same `isInside` as the markdown reader). A file in the workspace folder that no repo owns is used only when the chat's repo has no file at that path. It launches Cursor with `--goto <file>:<line>:<col>` (line and column default to 1). The window never receives the real path. `flow:cursor.openFile` is not in `sender-policy.ts`, so only the main window may call it; the preview window cannot.
- Markdown preview: `flow:markdown.open` and `flow:markdown.read` take `{ repo, path }` from agent text, so the path is untrusted (D-21). For `flow:markdown.open`, main tries the path from the workspace folder first and then from the chat's repo, follows symlinks with `realpath`, and requires a real path inside one repo of the workspace or in the workspace folder. A file in the workspace folder that no repo owns is used only when the chat's repo has no file at that path. A file in a repo's review folder belongs to that repo. The preview opens on the repo that owns the file, or on `.` (the workspace folder) when none does. `flow:markdown.read` resolves the path inside that repo or its review folder, or inside the workspace folder for `.`, and refuses any other real path. A file from the review folder is returned with a `..` path relative to the repo, never an absolute one. Both refuse a file that is not a regular `.md` file, a file over 1 000 000 bytes, and a file with a NUL byte. The window gets the text and a repo-relative path, never an absolute one. The preview is a second `BrowserWindow` with the same lock as the main window (`contextIsolation`, no Node, `sandbox`, `window.open`, navigation, and webviews refused), the same preload, and the same page. It receives no events and may call only the two commands above. It closes when the main window closes.
- Every handler checks the sender with `senderAllowed`, then parses with the command's Zod `input`, then acts. The main window may call every command. The markdown preview window may call only `flow:markdown.read` and `flow:settings.get`. Events are sent only to the main window.
- The Cursor key never leaves main. It is not in logs, in IPC results, or in the agent's prompt. The Cursor SDK takes `apiKey` as an explicit option (checked in the 1.2.0 typings), and `chat/agent/cursor/cursor-agent-service.ts` always passes it. Without it the SDK falls back to `CURSOR_API_KEY` and then to a stored `Cursor.auth.login()` key, which could silently use a different account than the one the user entered.
- Claude signs in with the Claude Code login of this Mac. Mango never reads, stores or shows it. The Claude adapter builds the whole environment of the Claude Code process in `claude-env.ts`: it removes every `ANTHROPIC_*` name, the `CLAUDE_CODE_USE_*` switches (Bedrock, Vertex, Foundry, Mantle), `CLAUDE_CODE_OAUTH_TOKEN`, the `CLAUDE_CODE_SKIP_*_AUTH` switches and `CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST` (with it Claude Code ignores its login). It sets `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` to `0`, because `1` forces the default permission mode (so a command the model runs can read other secrets in the app's environment), `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS` (subagents, shells and long MCP calls stay in the foreground) and `DISABLE_AUTOUPDATER`. `LOGIN_SETTINGS` pins the API address in the settings layer with the highest priority, so a repo's `.claude/settings.json` cannot send the login elsewhere. A run whose `init` message reports a key source (for example an `apiKeyHelper`) is stopped with a message that names it.
- File allowlist: the folder is resolved with `realpath`. Allowed targets are `<folder>/.cursor/rules/*.mdc`, `<folder>/.cursor/skills/<name>/SKILL.md`, `<folder>/AGENTS.md`, `<folder>/.claude/rules/*.md`, `<folder>/.claude/skills/<name>/SKILL.md`, and `<folder>/CLAUDE.md`. A name must match `^[a-z0-9][a-z0-9-_]{0,63}$` (1 to 64 characters). A file that is a symlink is refused. A directory symlink for `.cursor`, `.claude`, `rules`, or `skills` is followed only when its real path stays inside the folder. A skill folder that is itself a symlink is refused on read and delete. A path that resolves outside the folder is refused before any read or write.
- The agent runs shell and edit tools **without approval**: Cursor in headless local mode (Mango spike S3), and a Claude chat in Agent mode with `bypassPermissions` (Claude Code itself still denies the few calls no mode approves, such as `rm -rf ~`). The setup screen says the agent can run shell commands and edit files without asking first. There is no read-only toggle in v1 (D-12). For Cursor, Plan mode is a conversation mode (D-13), not a tool lock. For Claude, Plan mode has a permission gate that refuses file changes ([ai-service.md](ai-service.md)); the reviewer and the architect run in Agent mode for both agents. `settingSources: ["project", "user"]` loads the folder's own hooks, MCP servers, and skills, and the user layer, for both agents. Mango's own code writes neither `~/.cursor` nor `~/.claude`; Claude Code keeps its sessions under `~/.claude`. Each send starts with a line that a project instruction wins over a user one, and that a user skill applies when the project has no skill for that request, a line that tells the agent to call `ask_user_question`, a line that says implementing a plan follows the project skill and otherwise `~/.cursor/skills/implement-plan/SKILL.md`, a line that says reviewing a pull request follows the project skill and otherwise `~/.cursor/skills/pr-review/SKILL.md` (D-11; a Claude chat tries `~/.claude/skills` before `~/.cursor/skills` for both), and a line that says the architect and the reviewer run through `run_architect` and `run_review` (D-19). The side agent's stream is sent to the window as `side.*` events while `run_review` or `run_architect` runs, shown as a temporary row and a read-only thread, and discarded when the call ends. It is not written to the chat file. Under the folder button, setup says the agent may also see other instruction sources, because the Phase 0 log still loaded 23 skills from outside an empty folder.

## Renderer structure

No global state library. One reducer in `renderer/state.ts`. After load, the window shows one of these screens:

- **Setup**: a **Default agent** switch, a block for each agent (`setup/AgentSetup.tsx`: the Cursor key and model, and the Claude Code login state and model), the folder, the mode, and the theme. It shows until a folder is chosen and the default agent has a model and, for Cursor, a key. Chat can open it again; once setup is complete it has Back to chat.
- **Chat**: the reducer fed by `chat.history` plus the event stream. `chat/segments.ts` turns the items into blocks: a run's text is cut at the `offset` of each tool call, question, and plan, so the thread reads text, a tool strip or card, text, and so on. A tool strip shows one row per call (name, path or command, status) and is four rows tall, with a scrollbar for more. A Task call is its own card (`chat/SubagentCard.tsx`): the task description, the model, and while it runs the latest tool the subagent started, with the status Waiting for subagent. Text and finished plans render as markdown through `markdown/Markdown.tsx` (D-14). A bare path to a `.md` file, an inline code path, or a link to one is a button (`markdown/local-file-links.ts` turns it into a link, `Markdown` draws it, and `Chat` and `SideThread` provide the open functions through `markdown/open-file-context.tsx` and `markdown/use-open-file.ts`). A click on a `.md` path opens the preview window (D-21); a click on a code path (`shared/local-code.ts`, optionally with `:line:col`) opens it in Cursor at that line (D-22). A failure shows one sentence under the thread. A `mermaid` fence is drawn as a diagram by `markdown/MermaidBlock.tsx` once its message has finished, and shown as code while it streams (D-15). The header shows a beer glass (`chat/BeerGlass.tsx`) of context still free. It starts full, at 100% remaining, and the liquid drops as the last turn's prompt tokens grow, against the context window saved with the chat, or 200 000 tokens when the agent reported none (Cursor reports none). A completed summary fills it again. The level is an estimate. A question card, the banner, an **Agent** select, a mode control, a **Model** select, the theme switch, Reset chat, a Rules button, a New worktree button, and an icon that opens this repo in Cursor's Agents window are also in the screen. When the workspace has one repo, the header also has an icon that opens the folder in the Cursor IDE. The Agent select (Cursor or Claude Code, `chat/chat-agent.ts`) can be changed until the first message pins the chat, and is read-only after; New chat has one too. The Model select changes that chat only and lists the models of the chat's agent. Its first option is the default, shown as `<model> (default)`. Setup sets the default model of each agent. Reset chat asks for confirmation, then calls `chat.reset`. In a workspace with several repos that also returns to New chat. New worktree opens `chat/WorktreeDialog.tsx`, which loads that repo's local branches with `flow:worktree.branches`, lists each with a button (disabled and marked "(checked out)" for one already in use), and has a field for a new branch name; either path calls `flow:worktree.add` and, on success, closes the dialog and opens the new worktree chat (D-23). `chat/use-stick-to-bottom.ts` keeps the thread scrolled to the newest message unless the user has scrolled up more than 80 pixels. The message box on New chat and in a chat is `chat/MentionComposer.tsx`: `@` offers repos on New chat, and `/` offers the chat's skills from `flow:skills.menu`.
- **Left menu** (`sidebar/RepoSidebar.tsx`): shown when the workspace has more than one repo, and also while a reviewer or architect is running. Each row has an icon beside Remove that opens that repo's folder in the Cursor IDE. The icon stays enabled while that chat is running. It lists repos that are running, waiting, have history, have an unseen reply, have an error banner, or are the open chat. A running reviewer or architect adds a child row under that repo, labeled Reviewer or Architect, with that repo's fruit and a running dot. The child has no Remove and no Cursor icon. Opening it shows a read-only thread (`chat/SideThread.tsx`) that shares `chat/BlockView.tsx` with the chat. Stop on that screen stops the parent chat, which cancels the side run. The row leaves when the agent finishes. If that thread was open, the parent chat is showing. New chat, Jira, ClickUp, GitHub, and Rules leave the row up and close the thread. Remove asks for confirmation, then calls `chat.reset` for that repo. A running or waiting repo cannot be removed. When the removed repo is the one on screen and the workspace has several repos, the window returns to New chat. Header Reset chat uses that same leave. A workspace with one repo has no left menu once the side row is gone; Reset chat stays on the empty thread. While the one-repo menu is up, the header buttons that move into the menu (Jira, ClickUp, GitHub, Open folder) follow it.
- **Jira tickets** (`jira/JiraTickets.tsx`): a pane that replaces the chat, New chat, or Rules while `jiraOpen` is set. The flag is separate from `view`, so Back (`close-jira`) restores whatever was open, and `open-repo` or `open-home` also clear it. It lists the assigned, not-done issues of the one saved site, with Load more, Retry, and a not-set-up state that links to Setup. A row opens the issue in the system browser. Implement loads the full ticket in main, fills the saved prompt template, and puts the result in a chat box. Nothing is sent. The Jira button is under New chat in the left menu, or in the chat header when the workspace has one repo. It shows the Jira mark beside the word. Setup has a Jira section (`setup/JiraSetup.tsx`) for the email, the site, and the API token. While the list is open no repo row looks selected. **Implement settings** in the pane header opens the drawer.
- **ClickUp tasks** (`clickup/ClickUpTasks.tsx`): a copy of the Jira pane behind `clickupOpen`, with the same board component, classes, Load more, Retry, and not-set-up state, five columns from `CLICKUP_COLUMNS` (To Do, In Progress, In Review, Testing, QA Passed), and a card per task with Open and Implement. Implement uses the same saved template as Jira. The next-page token is the page number. It is a fourth pane: at most one of `jiraOpen`, `clickupOpen`, `githubPrsOpen`, and `githubProjectsOpen` is true, and `screenOf` returns `"clickup"` after `"jira"`. The button is under Jira in the left menu, or in the chat header when the workspace has one repo, only while a token and a workspace are saved. Setup has a ClickUp section (`setup/ClickUpSetup.tsx`) with a token field and, when the token sees several workspaces, a workspace menu. **Implement settings** in the pane header opens the drawer.
- **GitHub Pull requests** (`github/GitHubPrs.tsx`) and **Projects** (`github/GitHubProjects.tsx`): two more panes that replace the chat, New chat, or Rules, with `githubPrsOpen` and `githubProjectsOpen`. At most one of `jiraOpen`, `clickupOpen`, `githubPrsOpen`, and `githubProjectsOpen` is true: opening one clears the others, and `open-repo`, `open-home`, and `implement-ticket` clear all four and the drawer. `screenOf` returns `"githubPrs"` or `"githubProjects"`. The Pull requests pane has one tab per picked repo (`role="tablist"`), loaded on first use and cached per repo, and each row opens the PR in the system browser. A card for a PR you have not approved has a **Review** button when `flow:github.prs` returned a `checkout` for that repo. The button calls `startReview` in `renderer/app/use-chat.ts`, which applies the same busy checks as New chat and then `sendRepo(checkout, "review pr <url>")`. The prompt is built by `reviewPrompt` from a name that passes `isRepoFullName`. The pane stays open. A row under the header shows the reviews folder and an example path, with **Change** and, when a folder is picked, **Reset**. Both are disabled while the list loads or a review runs. A change clears the cached lists and reloads the open tab. While `reviewPhase(slice, prompt)` is `running` (that repo's chat is `streaming` or `stopping` and its `lastUserText` is that prompt) the card shows a spinner, and while it is `asking` it shows **Answer in the chat**. The pane polls `flow:github.reviewReady` every 2 seconds while a review runs, and shows **Yes** or **No**, then **See review** (`flow:github.openReview`), as soon as the file exists and its `## Verdict` section says so. **See review** opens that file in the markdown preview (D-21). When a run ends without the file, the pane says so. The Projects pane is a copy of the Jira board (same classes, same three columns through `projectColumn`, same Implement and Load more), with a project switcher in the header when several projects are picked. **Implement settings** in the pane header opens the drawer. A button for each shows in the left menu, or in the chat header when the workspace has one repo, only while its token is saved. Each shows the GitHub mark beside the words. Setup has a GitHub block (`setup/GitHubSetup.tsx`): two token fields, each with Get token, a repo picker, and a project picker.
- **Markdown preview** (`markdown/MarkdownPreview.tsx`): the second window. `main.tsx` renders it instead of `App` when the page URL has `view=markdown` (`markdown/preview-target.ts`). It sets the theme from `flow:settings.get`, reads the file with `flow:markdown.read`, and draws it with `Markdown`. A link to another `.md` file is read with `from` set to the open file. Back returns through the files opened in this window. It has no chat state and no event subscription.
- **Rules and skills** (`instructions/Instructions.tsx`, `RulesEditor.tsx`, `SkillsEditor.tsx`): tabs for rules, skills, and the project file. A **For** switch (Cursor or Claude) picks which tree the lists, the editors and **Create with AI** use: `.cursor` with `AGENTS.md`, or `.claude` with `CLAUDE.md`. It opens on the chat's own agent. **Also save to** the other tree is off by default. A Claude rule has no description and applies always or by paths. Rules and skills are a list on the left and a form on the right, with load / edit / save, a dirty flag, and the note that a saved change applies to the next message. In a workspace with several repos a scope switch (`instructions/editor-parts.tsx`) picks "This repo" or "Workspace (all repos)" (D-27); a repo file shadows a workspace file of the same name, and the form warns when that is about to happen. The project file (`AGENTS.md` or `CLAUDE.md`) is one body field. Leaving the screen with unsaved edits asks for confirmation. **Create with AI** opens a builder chat (D-27): `instructions/BuilderPane.tsx` replaces the list and form with a chat on the left (reusing `chat/BlockView.tsx` and `chat/segments.ts`, with its own model picker scoped to that one chat) and a draft preview on the right (`instructions/InstructionPreview.tsx`, rendered as markdown). Save, Edit manually (copies the draft into the ordinary form), and Discard draft sit beside the preview. `instructions/use-builder-session.ts` starts and discards the builder chat and tracks whether the proposal on screen is already saved for the current scope. `instructions/builder-api.ts` is the shape `BuilderPane` needs from `useChat` and the reducer. **Edit with AI** on an open rule or skill starts the same builder on that file. It is disabled while the form has unsaved changes. The builder names the file, has no scope switch, and **Save** writes over that file and refreshes the form. Every save of a Claude rule or skill keeps the front-matter keys the form does not show, such as `allowed-tools`. In a Cursor file **Edit with AI** **Save** and the **Also save to** write keep them, and a manual save writes only the known keys. A rule opened from disk is saved together with the Always apply and Globs the form read, and main refuses the save when the file says otherwise by now. With **Also save to** on, the screen first asks main whether the copy would write over a file in the other tree that holds something else than what the form opened, or than what the builder saved there before. If it would, it names that file and asks, and Cancel saves neither file. A Claude rule written over a Cursor rule that way keeps its description and other front matter.
- **Agents** (`agents/CustomAgents.tsx`, `agents/AgentSkills.tsx`, `agents/AgentMemory.tsx`, `agents/AgentChats.tsx`): the screen for saved agents, with an Agent select per custom agent (Use the app agent, Cursor or Claude Code). An agent chat is a left-menu row with `agent: true`, not a repo. A closed chat has no row. It is listed under Past chats on that agent's screen.
- **Drawer** (`drawer/Drawer.tsx`, `drawer/DrawerHost.tsx`): a right-side panel held in `drawer` state. `DrawerHost` maps `kind` to a form; today the only kind is `"implement"` (`implement/ImplementSettings.tsx`). The drawer stays open while the user moves between Jira, ClickUp, and GitHub Projects, and closes on any other screen. Docked, it is 400 px and at most 45% of the window, and the ticket pane narrows beside it. At 900 px or narrower it overlays with a shadow.

`QuestionForm` takes the question as props and calls back with an answer or a skip. It checks the answer with `shared/questions.ts` before that callback. It does not know about the SDK.

## Folder layout

```text
src/
  main/       index.ts, window.ts, ipc.ts
              chat/         agent/      types.ts, errors.ts, registry.ts, tool-summary.ts, debug.ts
                                        cursor/  cursor-agent-service.ts, cursor-stream.ts, cursor-models.ts,
                                                 cursor-options.ts, cursor-resume.ts, cursor-side-agent.ts
                                        claude/  claude-agent-service.ts, claude-stream.ts, claude-models.ts,
                                                 claude-options.ts, claude-permissions.ts, claude-read-only.ts,
                                                 claude-tools.ts, claude-side-agent.ts, claude-env.ts,
                                                 claude-binary.ts, claude-tool-names.ts
                            tools/      custom-tools.ts, types.ts, errors.ts, one file per tool
                            session/    chat-session.ts, session-core.ts, question-broker.ts, context-meter.ts,
                                        run-events.ts, chat-file.ts, session-error.ts, session-types.ts
                            manager/    session-manager.ts, context.ts, types.ts, and one module per area
                            prompts/    prompt.ts, agent-prompt.ts
              git/          worktrees.ts
              store/        settings-store.ts, worktree-store.ts, agent-repo-store.ts, agent-store.ts, implement-store.ts, atomic-write.ts
              instructions/ rules-skills-service.ts, instruction-scope.ts, instruction-index.ts,
                            builder-prompt.ts
              github/       github-service.ts, github-store.ts, github-client.ts,
                            github-parse.ts, github-queries.ts, github-error.ts,
                            pr-review-file.ts
              jira/         jira-service.ts, adf.ts
              clickup/      clickup-service.ts
              cursor/       cursor-open.ts
              markdown/     read-repo-markdown.ts
              sender-policy.ts
  preload/    index.ts, bridge.ts
  shared/     ipc.ts, implement.ts, custom-agents.ts, jira.ts, clickup.ts, github.ts, questions.ts, mention.ts, local-markdown.ts, local-code.ts, plan-markdown.ts (exports isCreatePlan only),
              task.ts (exports isTask and mergeSubagent), context.ts (remainingFraction, remainingPercent),
              instruction-draft.ts (the builder draft schema, scope, and ids),
              providers.ts, prompt-lines.ts, tool-name.ts
  renderer/   main.tsx, App.tsx, state.ts, global.d.ts, styles.css
              app/          AppScreen.tsx, RepoPanes.tsx, use-session.ts, use-chat.ts,
                            use-setup.ts, holds.ts, banner.ts
              chat/         Chat.tsx, SideThread.tsx, BlockView.tsx, NewChat.tsx,
                            MentionComposer.tsx, QuestionForm.tsx, PlanCard.tsx,
                            SubagentCard.tsx, ToolStrip.tsx, WorktreeDialog.tsx, segments.ts,
                            use-stick-to-bottom.ts, Bot.tsx, BeerGlass.tsx, FlyingBird.tsx,
                            CursorIcon.tsx, JiraIcon.tsx, ClickUpIcon.tsx, GitHubIcon.tsx, fruits.ts,
                            chat-agent.ts
              markdown/     Markdown.tsx, markdown-config.ts, MermaidBlock.tsx,
                            mermaid-config.ts, mermaid-render.ts, dark-mode.ts,
                            local-file-links.ts, open-file-context.tsx, use-open-file.ts,
                            MarkdownPreview.tsx, preview-target.ts
              setup/        Setup.tsx, AgentSetup.tsx, GitHubSetup.tsx, JiraSetup.tsx, ClickUpSetup.tsx
              sidebar/      RepoSidebar.tsx
              github/       GitHubPrs.tsx, GitHubProjects.tsx
              jira/         JiraTickets.tsx, TicketBoard.tsx
              clickup/      ClickUpTasks.tsx
              instructions/ Instructions.tsx, RulesEditor.tsx, SkillsEditor.tsx,
                            BuilderPane.tsx, InstructionPreview.tsx, builder-api.ts,
                            editor-parts.tsx, use-builder-session.ts
              agents/       CustomAgents.tsx, AgentSkills.tsx, AgentMemory.tsx, AgentChats.tsx
              drawer/       Drawer.tsx, DrawerHost.tsx
              implement/    ImplementSettings.tsx, ImplementSettingsButton.tsx, use-implement-click.ts
docs/         this folder
scripts/      phase0-spike.ts, phase2-files-check.mjs, phase3-questions-check.ts,
              mention-check.ts, repos-check.ts, sidebar-check.ts, plan-check.ts,
              segments-check.ts, tool-summary-check.ts, jira-check.ts, clickup-check.ts, github-check.ts,
              context-check.ts, cursor-open-check.ts, markdown-open-check.ts, worktree-check.ts,
              custom-agents-check.ts, instruction-builder-check.ts, fruits-check.ts, implement-check.ts,
              clickup-spike.ts, instruction-sources-spike.ts, repos-check-resolve.mjs,
              packaged-sdk-check.mjs, after-pack.cjs, providers-check.ts,
              claude-spike.ts, claude-smoke.ts
.dependency-cruiser.cjs
.github/      workflows/checks.yml
```

`shared/` holds schemas, types, and question parsing: no I/O. `ipc.ts` is the command and event catalog. `questions.ts` is the ask-tool schema, answer checks, and the JSON returned to the agent. Main, preload, and renderer all import `shared/`.

## Packaging

An unsigned local `.app` via `electron-builder` (`dir` target, macOS arm64 only, `identity: null`). `npm run dist` writes `release/mac-arm64/Mango.app`. `@cursor/sdk-darwin-*` is listed in `asarUnpack` because the SDK locates `bin/rg`, `bin/cursorsandbox`, and `vendor/**/binding.node` by walking up from the main script and spawning those files; they cannot run from inside `app.asar`. The Claude Code binary comes from `@anthropic-ai/claude-agent-sdk-darwin-arm64` (about 340 MB). It is listed in `asarUnpack` the same way, `after-pack.cjs` sets its executable bit, `claude-binary.ts` gives the SDK the unpacked path, and `packaged-sdk-check.mjs` runs `claude --version`. Both SDKs are external to the Vite bundle. `scripts/after-pack.cjs` sets that bit on the unpacked Cursor `bin` files too. `scripts/packaged-sdk-check.mjs` checks the unpacked tree, loads the tree-sitter `.node` files with the packaged binary, runs `rg --version`, and requires the `.app` to stay up for a few seconds (that startup imports both SDKs). A full agent turn inside the packaged app is not part of the check, because that needs a key or a login, and a folder.

## Out of scope

Windows and Linux, signing and auto-update, the cloud runtime, a second chat on the same folder, an orchestrator, a database, and user-level `~/.cursor` or `~/.claude` editing. An Anthropic API key for Claude, and a sign-in form for Claude inside Mango: the user signs in with `claude` in Terminal. Giving Mango with a Claude login to other people. A chat that uses both providers: a chat has one. GitHub is read-only: no merging, reviewing, commenting, or moving cards, no org-owned projects, no GitHub Enterprise, and no GitHub tools for the agent. Jira is read-only and is one Cloud site: no creating or editing tickets, no comments, no Jira Server or Data Center, no OAuth, and no Jira tools for the agent. ClickUp is read-only and is one saved workspace: no creating or editing tasks, no comments, no OAuth, and no ClickUp tools for the agent. At most 7 chats run at once. Agent chats count toward that cap (D-26).
