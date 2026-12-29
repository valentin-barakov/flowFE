# Dependency graph

A snapshot of who imports whom under `src/`, taken from the source on 2026-12-28. Use it to see whether a change is still a layer, or whether folders have started pointing at each other.

Count: 188 files under `src/` (186 `.ts`/`.tsx` files, plus `index.html` and `styles.css`), 731 imports of another file in `src`. Packages (`react`, `zod`, `electron`, `@cursor/sdk`, `@anthropic-ai/claude-agent-sdk`, `node:*`) are not in that count. A `import type` counts, because that file still has to typecheck when the other changes. There is no file-level cycle.

`docs/`, `scripts/`, and the package config are outside this graph. Nothing in the app imports them. The single picture of every folder is [project-graph.md](project-graph.md).

## The shape

Four layers. `shared` is schemas and types with no I/O. `main`, `renderer`, and `preload` import `shared` and their own files. The one other crossing is a type import: `renderer/global.d.ts` takes the bridge type from `preload/bridge.ts`.

```mermaid
flowchart LR
  renderer --> shared
  preload --> shared
  main --> shared
```

| From | To | Imports |
|------|----|---------|
| `renderer` | `shared` | 88 |
| `main` | `shared` | 133 |
| `preload` | `shared` | 2 |
| `renderer` | `preload` | 1, type only |

No file in `renderer` imports `main`. No file in `main` imports `renderer`. `shared` imports neither, and it does not import Electron or an agent SDK. `preload` imports `shared/ipc.ts` and its own `bridge.ts`.

```mermaid
flowchart TB
  subgraph mainProc [main]
    index[index.ts]
    ipc[ipc.ts]
    agent[agent]
    tools[tools]
    session[session]
    manager[manager]
    prompts[prompts]
    instructions[instructions]
    store[store]
    features["github, jira, clickup, cursor, markdown"]
  end
  subgraph rendererProc [renderer]
    screen[AppScreen]
    panes["panes: chat, setup, agents, instructions, jira, clickup, github"]
    state[state.ts]
  end
  sharedNode[shared]
  index --> ipc
  index --> manager
  index --> agent
  index --> store
  index --> instructions
  index --> features
  ipc --> manager
  ipc --> session
  ipc --> features
  ipc --> instructions
  manager --> session
  manager --> tools
  manager --> prompts
  manager --> store
  manager --> instructions
  session --> prompts
  session --> agent
  tools --> agent
  agent --> tools
  features --> store
  screen --> panes
  screen --> state
  panes --> state
  mainProc --> sharedNode
  rendererProc --> sharedNode
```

`index.ts` is the composition root: it constructs the services and passes them in. `ipc.ts` is the command adapter: it parses, then calls the service it was given. Those two are allowed to know every main module. A feature module is not.

## Main

Arrows go from the importer to the file it imports. Solid arrows are the intended direction: the root and the session call the features, and the features call the store. Dotted arrows are the ones that point the other way.

```mermaid
flowchart TB
  index --> window
  index --> ipc
  index --> session[manager/session-manager]
  index --> registry[agent/registry]
  registry --> cursorAdapter["chat/agent/cursor/*"]
  registry --> claudeAdapter["chat/agent/claude/*"]
  index --> store
  index --> rules[rules-skills-service]
  index --> gh[github-service]
  index --> jira
  index --> clickup
  ipc --> session
  ipc --> sessionError[session/session-error]
  ipc --> gh
  ipc --> reviewFile[pr-review-file]
  ipc --> jira
  ipc --> clickup
  ipc --> cursor[cursor-open]
  ipc --> markdown[read-repo-markdown]
  ipc --> scope[instruction-scope]
  ipc --> instructionIndex[instruction-index]
  ipc --> rules
  session --> store
  session --> rules
  session --> git[worktrees]
  chatSession --> agentSeam[agent/types]
  chatSession --> rules
  chatSession --> settings[settings-store]
  cursorAdapter --> agentSeam
  claudeAdapter --> agentSeam
  gh --> store
  jira --> store
  clickup --> store
  store --> atomic[atomic-write]
  scope -.->|type only| session
  promptFile[builder-prompt] -.-> promptLines[shared/prompt-lines]
  agentStore[agent-store] -.->|parseSkill| rules
  cursor -.->|isInside| markdown
```

Inside `chat/`, the calls go one way: `manager` calls `session`, `tools` and `prompts`; `session` also calls `prompts`; `session` and `tools` call only the contract in `agent/types.ts`; `agent/cursor` and `agent/claude` implement the contract and build the tool map from `tools/`, and each is the only folder that imports its SDK (`@cursor/sdk`, `@anthropic-ai/claude-agent-sdk`); only `index.ts` imports the registry, and only the registry imports an adapter. Inside `manager/`, modules call each other through plain imports and parameters, in the dependency order `resolve → repo-list → builders → live-sessions → locks → settings-ops → agent-chats → group-ops → worktree-ops → cleanup-ops → sessions → chat-ops → delegation` (D-34). The one edge the import graph cannot show is `sessions.ts` calling a `() => ToolCallbacks` getter to reach `delegation.ts` — the chat tool layer's one real two-way call, kept out of the import graph on purpose so `sessions` and `delegation` do not form a type cycle through `chat-ops`. The new `live-sessions.ts` file sits in that order between `builders` and `locks`.

```mermaid
flowchart TB
  resolve["resolve (+ builderRecord, D-34)"]
  repoList[repo-list]
  builders[builders]
  live["live-sessions (new): existing, history, state, disposeSession, disposeAll, releaseCaller"]
  locks[locks]
  settings[settings-ops]
  agentChats[agent-chats]
  groups[group-ops]
  worktreeOps[worktree-ops]
  cleanup[cleanup-ops]
  sessions[sessions]
  chatOps[chat-ops]
  delegation[delegation]

  repoList --> resolve
  builders --> resolve
  live --> resolve
  live --> repoList
  live --> builders
  locks --> resolve
  locks --> repoList
  settings --> locks
  settings --> live
  agentChats --> resolve
  agentChats --> live
  groups --> resolve
  groups --> locks
  groups --> live
  worktreeOps --> resolve
  worktreeOps --> live
  worktreeOps --> groups
  cleanup --> resolve
  cleanup --> repoList
  cleanup --> worktreeOps
  sessions --> resolve
  sessions --> repoList
  sessions --> agentChats
  sessions --> builders
  sessions --> live
  chatOps --> resolve
  chatOps --> repoList
  chatOps --> locks
  chatOps --> agentChats
  chatOps --> builders
  chatOps --> live
  chatOps --> sessions
  delegation --> resolve
  delegation --> repoList
  delegation --> locks
  delegation --> agentChats
  delegation --> chatOps
  delegation --> worktreeOps
  delegation --> groups
  delegation --> live
  sessions -.->|"late: ToolCallbacks"| delegation
```

Every solid arrow above is a real import of a type (40 edges across the 13 modules). The dotted arrow is the one late-bound edge. How those imports are wired as `deps` is [dependency-injection.md](dependency-injection.md) Level 4.

```mermaid
flowchart TB
  session[manager/session-manager] --> chatSession[session/chat-session]
  session --> tools[tools/custom-tools]
  session --> prompt[prompts/prompt]
  chatSession --> agentSeam[agent/types]
  chatSession --> prompt
  cursorAdapter["chat/agent/cursor/*"] --> tools
  cursorAdapter --> stream[cursor-stream]
  cursorAdapter --> summary[tool-summary]
  stream --> summary
  tools --> errors[agent/errors]
  stream --> errors
  cursorAdapter --> sdk["@cursor/sdk"]
  stream --> sdk
  claudeAdapter["chat/agent/claude/*"] --> tools
  claudeAdapter --> claudeStream[claude-stream]
  claudeStream --> summary
  claudeStream --> errors
  claudeAdapter --> claudeSdk["@anthropic-ai/claude-agent-sdk"]
  claudeStream --> claudeSdk
```

Electron is imported by `index.ts`, `ipc.ts`, `window.ts`, and `preload/index.ts`. `@cursor/sdk` is imported by the files in `chat/agent/cursor/`, and `@anthropic-ai/claude-agent-sdk` by the files in `chat/agent/claude/`. The comment in `tools/custom-tools.ts` names the SDK; the file does not import it.

### The two main edges that point back

`chat/` and `instructions/` each import the other. The files do not form a circle.

| Importer | Imports | Why |
|----------|---------|-----|
| `manager/builders.ts` | `builder-prompt.ts` | The manager builds the builder prompt |
| `manager/sessions.ts` | `instruction-index.ts` | A repo chat reads the instruction index |
| `manager/skill-menu.ts` | `skill-merge.ts`, `instruction-index.ts` | The `/` menu and a send list a chat's skills, from the trees of the chat's agent |
| `manager/agent-chats.ts` | `skill-merge.ts`, `instruction-index.ts` | An agent chat attaches the skills its message names |
| `session/chat-session.ts` | `rules-skills-service.ts` | A send asks whether rules or skills are dirty |
| `builder-prompt.ts` | `shared/prompt-lines.ts` | The builder prompt reuses `ASK_USER` and `PROJECT_WINS` |
| `instruction-scope.ts` | `manager/types.ts`, type only | `instructionRoot` takes `Pick<SessionManager, "workspace" \| "repoPath">` |

`agent-store.ts` imports `parseSkill` and `renderSkill` from `rules-skills-service.ts`. The store is otherwise a leaf (it also uses `atomic-write.ts`). `rules-skills-service.ts` does not import the store, so this is not a cycle. It is the store reaching into the file service for the skill text format.

`cursor-open.ts` imports `isInside` from `read-repo-markdown.ts`. The path check is shared by launching Cursor and by reading markdown. The markdown reader does not import `cursor-open.ts`.

## Shared

`shared/ipc.ts` is the catalog. 69 files import it, and it imports the other shared modules that define a command or an event. That fan-in is the contract, not a tangle, while `ipc.ts` stays types and schemas.

```mermaid
flowchart TB
  ipc[ipc.ts]
  ipc --> github
  ipc --> jira
  ipc --> clickup
  ipc --> questions
  ipc --> agents[custom-agents]
  ipc --> draft[instruction-draft]
  ipc --> localMd[local-markdown]
  ipc --> implement
  ipc --> skillCommand[skill-command]
  ipc --> providers
  draft --> agents
  draft --> providers
  agents --> providers
  implement --> agents
  clickup --> jira
  github --> jira
  task --> ipc
```

Two edges are worth a second look:

- `github.ts` imports `ticketColumn` from `jira.ts`. The GitHub project board uses the Jira column helper. `jira.ts` does not import `github.ts`.
- `clickup.ts` imports `TICKET_COLUMNS` and `ticketColumn` from `jira.ts`. The ClickUp board adds two columns to the Jira three.
- `task.ts` imports the `Subagent` type from `ipc.ts`. `ipc.ts` does not import `task.ts`. A value import the other way would close a cycle through the catalog.

## Renderer

`main.tsx` picks `App` or the markdown preview. `App` holds the hooks. `AppScreen.tsx` is the renderer composition root: it mounts the panes. It imports 26 other files in `src`. Growth there means a new pane, which is the same job `index.ts` has in main.

```mermaid
flowchart TB
  maintsx[main.tsx] --> App
  maintsx --> preview[MarkdownPreview]
  App --> AppScreen
  App --> state
  AppScreen --> state
  AppScreen --> chat
  AppScreen --> setup
  AppScreen --> agents
  AppScreen --> instructions
  AppScreen --> jira
  AppScreen --> clickup
  AppScreen --> github
  AppScreen --> sidebar
  preview --> markdown
  chat --> markdown
  chat --> state
  panes["jira, clickup, github, setup, agents, instructions, sidebar"] --> state
```

Most feature folders only import `shared`, `state.ts`, and their own files. These reach sideways, into another feature folder:

```mermaid
flowchart LR
  chat <-->|"Chat.tsx and Setup.tsx"| setup
  sidebar --> chat
  agents --> instructions
  agents --> setup
  instructions --> chat
  instructions --> setup
  clickup --> board[jira/TicketBoard]
  github --> board
```

The only pair that points both ways is `chat/` and `setup/`. The files still do not cycle:

- `Chat.tsx` imports `ModeSwitch`, `modelChoices`, and `ThemeSwitch` from `Setup.tsx`.
- `Setup.tsx` imports `Bot` from `chat/Bot.tsx`.
- `Bot.tsx` imports `fruits.ts` only.

`sidebar/RepoSidebar.tsx` imports `Bot`, the service icons, and the fruit type from `chat/`. Those are widgets that happen to live next to the thread.

`CustomAgents.tsx`, `AgentSkills.tsx`, and `AgentChats.tsx` import `Confirm` from `RulesEditor.tsx`. `CustomAgents.tsx` and `BuilderPane.tsx` also import `modelChoices` from `Setup.tsx`.

`ClickUpTasks.tsx` and `GitHubProjects.tsx` import `TicketBoard` from `jira/`. The board component is shared; the folder name is Jira's.

`state.ts` is the renderer hub: 23 files import it. That matches "one reducer, no global state library."

## Boundaries are enforced

`.dependency-cruiser.cjs` holds the rules and `npm run check:boundaries` runs them. The rules that matter most:

- A renderer file does not import main, a main file does not import the renderer, and `shared` imports nothing else.
- Each agent SDK is imported by one folder: the Cursor SDK by `agent/cursor`, and the Claude Agent SDK by `agent/claude` (the rule `claude-sdk-only-in-claude-provider`). Two adapter folders do not import each other, and an adapter does not import a session, the manager or the registry.
- Only the registry imports an adapter, and only `index.ts` imports the registry. Sessions, tools, prompts and the manager reach a provider through the contract in `agent/types.ts`.
- A session does not import the manager. A tool does not import a session, the manager or a prompt. A prompt file does not import a session, the manager or a tool.
- Only `index.ts` and the manager folder import `manager/session-manager.ts`.
- An import that does not resolve fails the check, so a broken path cannot hide a broken rule.

Allowed on purpose: `agent/cursor` and `agent/claude` import `tools/` (they build the tool map), and `agent/types.ts` imports `tools/types.ts` (`AgentHooks`). A new edge that breaks a rule fails the check. A rule that has to change is a decision: write it in `decisions.md`.

## Files that already know a lot

Imports of other files in `src`. The roots are supposed to be wide. The ones to watch are `manager/session-manager.ts` and `Chat.tsx`, which are not roots.

| File | Imports | Role |
|------|---------|------|
| `renderer/app/AppScreen.tsx` | 26 | Renderer composition root |
| `main/ipc.ts` | 19 | Command adapter |
| `renderer/chat/Chat.tsx` | 19 | The thread screen |
| `main/chat/manager/session-manager.ts` | 17 | Builds the manager modules |
| `main/index.ts` | 15 | Main composition root |
| `main/chat/manager/types.ts` | 15 | Manager types |
| `renderer/chat/BlockView.tsx` | 11 | One block of a thread |
| `renderer/instructions/BuilderPane.tsx` | 11 | The builder screen |
| `main/github/github-service.ts` | 10 | GitHub feature facade |

| File | Imported by | Role |
|------|-------------|------|
| `shared/ipc.ts` | 69 | Command and event catalog |
| `shared/providers.ts` | 37 | Provider ids and their facts |
| `shared/instruction-draft.ts` | 28 | Builder draft schema and instruction trees |
| `renderer/state.ts` | 23 | The reducer |
| `shared/custom-agents.ts` | 22 | Agent ids and skill names |
| `main/store/settings-store.ts` | 15 | Settings, chats, key |
| `shared/questions.ts` | 12 | Question schema |
| `shared/github.ts` | 11 | GitHub shapes |
| `main/instructions/rules-skills-service.ts` | 7 | Allowlisted file access |

## When it has become spaghetti

The graph above is still a set of layers with two folder pairs that point both ways and no file cycle. Treat a later change as a tangle when any of these show up:

- A file cycle. The first likely ones are `Setup.tsx` importing `Chat.tsx`, `rules-skills-service.ts` importing `agent-store.ts` or `manager/session-manager.ts`, and `ipc.ts` in `shared` importing `task.ts` while `task.ts` still imports `ipc.ts`.
- `renderer` importing `main`, or `main` importing `renderer`, or `shared` importing either.
- A file outside `chat/agent/cursor/` importing `@cursor/sdk`, a file outside `chat/agent/claude/` importing `@anthropic-ai/claude-agent-sdk`, or an Electron import outside `index.ts`, `ipc.ts`, `window.ts`, and `preload/index.ts`.
- A feature service importing `manager/session-manager.ts` or `ipc.ts` for a value. `instruction-scope.ts` already type-imports the session. A value import there would pull the session into the instructions folder.
- `manager/session-manager.ts` or `Chat.tsx` growing because a new feature was folded in, instead of the feature staying behind the root (`index.ts`, `ipc.ts`, `AppScreen.tsx`).
- Another feature folder importing a second feature's screen. Reuse of a widget (`Bot`, `TicketBoard`, `Confirm`, `modelChoices`) is the current exception. A second screen import is the point to move that widget out of the feature folder.

To refresh the counts, list every relative import under `src/`, drop the `.js` suffix, and resolve `.ts` and `.tsx`. Compare the cycle count, the cross-layer table, and the two "both ways" pairs with this page.
