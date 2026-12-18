# Mango documentation

Mango is a small Electron + React Mac app that runs local Cursor agents (`@cursor/sdk`, local runtime) in a workspace folder the user picks. Each git repo has one chat. The user edits the open repo's rules and skills in the app and chats with that repo's agent. The agent can ask the user questions as forms.

The delivery plan is [.cursor/plans/cursor_agent_mac_app_1b2c39e4.plan.md](../.cursor/plans/cursor_agent_mac_app_1b2c39e4.plan.md). These documents describe the design that plan builds.

| Document | Read it to learn |
|----------|------------------|
| [architecture.md](architecture.md) | Process layout, modules, who owns what data, security boundaries, folder layout |
| [ipc-contract.md](ipc-contract.md) | Every command and event between the window and the main process |
| [session-and-questions.md](session-and-questions.md) | The chat state machine, the question flow, restart and recovery |
| [ai-service.md](ai-service.md) | How a send runs, how the local agent is created, and how a custom agent chat is prompted |
| [custom-tools.md](custom-tools.md) | The tools Mango adds, which chat gets each one, what they return, and how to add a tool |
| [project-graph.md](project-graph.md) | One diagram of every folder under `src` and which folder imports which |
| [dependency-graph.md](dependency-graph.md) | Who imports whom, the edges that already point both ways, and when the graph has become a tangle |
| [decisions.md](decisions.md) | Design decisions with reasons and rejected alternatives, including D-26 for custom workspace agents, D-27 for the AI builder, and D-28 for shell approvals, plus open questions and the Phase 0 spike checklist |

## Status

The app in the repo has system, light, and dark themes, an Agent or Plan mode (Agent by default), a rendered plan card when Plan mode writes a plan, error banners, New chat, a left menu that can remove a chat, a running reviewer or architect appears under that chat in the left menu until it finishes, a different fruit icon for each chat in that menu, a model picker, a New worktree button that opens a second chat on another branch of the same repo, rules and skills editing with an AI builder ("Create with AI") that drafts a skill or rule for the user to save, custom workspace agents, an optional read-only Jira ticket list, an optional read-only ClickUp task list, optional read-only GitHub Pull requests and Projects sections (each behind its own token, with a Review button on a pull request card that starts that repo's agent and links the saved review), question forms, icons that open a repo in Cursor's Agents window and in the Cursor IDE, and an unsigned local `.app`. `npm start` builds and opens the window. `npm run dist` writes `release/mac-arm64/Mango.app` and checks the unpacked SDK package. `npm run typecheck`, `npm run check:questions`, `npm run check:mentions`, `npm run check:repos`, `npm run check:sidebar`, `npm run check:fruits`, `npm run check:plan`, `npm run check:segments`, `npm run check:tools`, `npm run check:jira`, `npm run check:clickup`, `npm run check:github`, `npm run check:context`, `npm run check:cursor`, `npm run check:markdown`, `npm run check:worktree`, `npm run check:agents`, and `npm run check:builder` pass. Question parsing is checked by `npm run check:questions` (`scripts/phase3-questions-check.ts`). Markdown rendering and the diagram helpers are checked by `npm run check:plan` (`scripts/plan-check.ts`). The order of a run's text, tool calls, and cards is checked by `npm run check:segments`, and the one-line tool summary by `npm run check:tools`. Which left-menu rows remain after a clear, and the temporary reviewer and architect row, is checked by `npm run check:sidebar` (`scripts/sidebar-check.ts`). A wait of several minutes inside a question tool is still unmeasured. The file-service checks live in `scripts/phase2-files-check.mjs`. The Jira token store and the ticket search are checked by `npm run check:jira` (`scripts/jira-check.ts`) against a fake Jira. The live list is a manual check. The ClickUp token store, the task request, and the pane state are checked by `npm run check:clickup` (`scripts/clickup-check.ts`) against a fake ClickUp. The live list is a manual check. The GitHub token store, the repo list, the pull request and project requests, and the pane state are checked by `npm run check:github` (`scripts/github-check.ts`) against a fake GitHub. The live lists are a manual check. The chat header's context glass is checked by `npm run check:context` (`scripts/context-check.ts`): the remaining fraction, the agent-id file shape, the reducer, and the usage and summary mapping. Opening a repo in Cursor is checked by `npm run check:cursor` (`scripts/cursor-open-check.ts`): the argument list, the binary locations, and the command schema. Launching Cursor.app is a manual check. The glass itself is checked by looking at a chat.

## Conventions

- **Unverified:** a claim about the SDK or Electron that the Phase 0 spike must confirm.
- **Open question:** a decision still to make; each one is listed in [decisions.md](decisions.md).
- Diagrams are Mermaid.
- The product is a sibling of the `mango` repo, not part of it. That repo's ADRs and doc rules do not apply here. Its window security setup, `safeStorage` use, and measured SDK findings are reused and cited as that repo's spikes S3 and S8.
