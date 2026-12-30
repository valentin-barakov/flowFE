# Decisions and open questions

Each decision has an ID, the reason, and the rejected alternatives. Status is **accepted** (taken from the plan or from measured evidence), **provisional** (the Phase 0 spike decides), or **open**.

## Decisions

### D-1: Electron main owns all authority; the renderer is a view (accepted)

The key, folder, files, agent, and pending question live in main. The renderer sends validated commands and paints events.
**Reason:** the renderer has no need for secrets or Node, and a reload must not lose state.
**Rejected:** SDK in the renderer (exposes the key and Node); a local HTTP server (adds a port and an auth problem for no benefit).

### D-2: `@cursor/sdk` 1.2.0, local runtime, behind the chat agent (accepted)

Pinned exactly. Only `chat/agent/cursor/*` imports it (D-33). The Cursor adapter creates, resumes, sends, and cancels, and `cursor-stream.ts` turns SDK messages into Mango events.
**Reason:** Mango spikes S1 to S3 and S22 ran it in Electron's main process on 1.2.0; the SDK is a public beta, so the blast radius of a change stays in those two files, not the window or the session.
**Rejected:** the cloud runtime (out of scope, needs a different plan); the Cursor CLI headless (not spiked, output parsing).

### D-3: Rules and skills are the folder's own files (accepted)

The app edits `<folder>/.cursor/rules/*.mdc`, `<folder>/.cursor/skills/*/SKILL.md`, and `AGENTS.md` directly, so Cursor IDE sees the same ones.
**Reason:** `settingSources: ["project"]` loads the folder's rules (Mango spike S3 for hooks; Phase 0 spike for a rule and a skill). One copy avoids sync bugs. The Phase 0 log also loaded 23 skills that were not in the temp folder, so the project folder is not the only skill source the SDK reads.
**Rejected:** a copy in `userData` synced to the folder (two sources of truth); user-level `~/.cursor` (would change the user's other projects; out of scope).

### D-4: Question mechanism: custom tool `ask_user_question` (accepted)

A custom tool with Cursor's AskQuestion schema. Its `execute` awaits the form answer.
**Reason:** The Phase 0 spike on 2026-11-05 told an agent with no custom tool to call native `askQuestion`. The run finished, the stream had no such tool call, and the reply was `NO_ASK_TOOL`. The same day, `ask_user_question` was called, its arguments parsed, it waited 5001 ms, and the reply contained the token it returned. SDK 1.2.0 also has no public callback for the native tool.
**Rejected:** native `askQuestion` (the spike showed it is not callable headless); parsing questions out of the assistant's text (fragile, no blocking); a second chat turn as the answer (the form would not be tied to the run).
**Still open:** a wait of several minutes was not measured. The 5 second wait was.

### D-5: One chat per repo (accepted)

The saved folder is a workspace. Each git repo in it has one chat file, `chats/<sha256 of the repo real path>.json`, and one agent. Agents in different repos run at the same time. A second agent in the same repo is refused. "Reset chat" drops that repo's `agentId` and messages. The home screen picks a repo with `@name`. A workspace that is itself one repo, or that contains no repos, has one chat and no home screen.
**Reason:** Valentin, 2026-11-06. One agent per repo keeps that repo on one branch. Parallel repos are the point of the workspace.
**Rejected:** several chats per repo (needs a list and a separate `agentId` for each); one agent for the whole workspace (cannot run two repos at once).
**See also:** D-23. The default is still one chat on the repo folder. A worktree is a second checkout, not a second chat in the same folder.
**See also:** D-32.

### D-6: Persistence is JSON files with atomic writes, no database (accepted)

`settings.json`, `chats/<folderId>.json`, and `secrets.bin` in `userData`. One writer in main; temp file plus rename.
**Reason:** one conversation per repo and a small message list. A database adds a dependency and a native build for no query need.
**Rejected:** SQLite (out of scope in the plan); `localStorage` in the renderer (renderer must hold no state main needs).

### D-7: Restart never assumes `Agent.resume` works (accepted, from evidence)

Messages are stored by Mango. On a failed or slow resume, create a new agent seeded with a transcript of recent messages.
**Reason:** Mango spike S8: after a kill mid-run, `Agent.resume` failed with "already has active run". Valentin chose the seed size on 2026-11-05: the last 20 messages, user and agent text only. The prompt clips each of those messages to 8 000 characters.
**Rejected:** trusting `agentId` alone (breaks after any crash); blocking the chat until resume succeeds (a stuck agent would lock the user out); seeding 10 or 50 messages.

### D-8: Edits to rules and skills apply to the next message (accepted)

**Reason:** a running run cannot pick up a file saved underneath it. The Phase 0 spike changed the rule from `ANCHOR` to `BEACON` before `Agent.resume`. The reply still ended with `ANCHOR`. A saved edit therefore starts a new agent on the next message, seeded from the stored transcript. Resume is kept for a restart where the files did not change.
**Rejected:** resuming after an edit (measured: the old rule stayed in force); hot reload (no SDK support known).

### D-9: Commands return a `Result` envelope, not thrown errors (accepted)

**Reason:** the renderer handles one shape; a thrown error across `invoke` loses its code.
**Rejected:** throwing in handlers (error codes get wrapped in a generic IPC message).

### D-10: No renderer state library; a reducer per screen (accepted)

**Reason:** the state is small, main is the source of truth, and the chat is an event-fed reducer.
**Rejected:** Redux, Zustand, or a data-fetching library (extra dependencies for three screens).

### D-11: Project skills come first; user skills are loaded, not edited (accepted)

The app never writes `~/.cursor`. The agent is created with `settingSources: ["project", "user"]`, so the user layer is loaded. Each send starts with a line that a project instruction wins over a user one, and that a user skill applies when the project has no skill for that request, then a line that tells the agent to call `ask_user_question`, then a line that says implementing a plan follows the project skill and, when the project has none, `~/.cursor/skills/implement-plan/SKILL.md`, then a line that says reviewing a pull request follows the project skill and, when the project has none, `~/.cursor/skills/pr-review/SKILL.md`, then a line that says the architect and the reviewer run through `run_architect` and `run_review` (D-19). Those lines are part of the prompt `prompts/prompt.ts` builds. They are not written into `~/.cursor` or the project. A Claude chat gets the same lines, with `~/.claude/skills/<name>/SKILL.md` first and `~/.cursor/skills/<name>/SKILL.md` when that file does not exist (D-38).
**Reason:** Valentin, 2026-11-14. Project skills come first, then his user skills. Editing `~/.cursor` would change his other Cursor projects. `implement-plan` is not auto-invoked (`disable-model-invocation`), so the prompt names the file as the fallback. A review of public-link-front #68 on 2026-11-06 received `review pr <url>` and did not open `pr-review`, so that file stays named the same way.
**Rejected:** editing `~/.cursor` from the app; a user skill winning over a project skill for the same request.
**Still open:** the Phase 0 log loaded 23 skills that were not in the temp folder. `settingSources: ["project"]` may not be a complete block. The prepended line is the override until that source is known.

### D-12: No read-only mode in v1 (accepted)

The agent can run shell and edit tools. This version has no toggle that removes them. The setup screen says the agent acts without asking first.
**Reason:** Valentin, 2026-11-05.
**Rejected:** a read-only toggle in v1.

### D-13: Conversation mode is Agent or Plan (accepted)

The workspace has one mode, `agent` or `plan`, stored in `settings.json`. A missing field reads as `agent`. Each send passes that mode to the SDK on `Agent.create` and on `agent.send`. Changing it does not create a new agent, and it is refused while any repo is busy, the same as changing the model. A finished `createPlan` tool is shown as a rendered plan card. The user switches back to Agent and sends another message to have the work implemented.

**Reason:** Valentin, 2026-11-06. `@cursor/sdk` 1.2.0 `AgentModeOption` is `"agent" | "plan"`.
**Rejected:** Ask mode or a read-only tool lock (still D-12); a separate mode per repo; a Build button.

### D-14: Markdown in the chat uses `react-markdown` and `remark-gfm` (accepted)

Agent text and plan cards render through `react-markdown` 10.1.0 with `remark-gfm` 4.0.1, pinned exactly, as `devDependencies` (Vite bundles them into the window). The options live in `src/renderer/markdown/markdown-config.ts`. Raw HTML is not enabled, images are dropped, and an `http(s)` link is shown as styled text because the window refuses navigation and has no open-external command. A link or bare path to a local `.md` file is a button that opens the preview window (D-21); a link or bare path to a local code file is a button that opens it in Cursor at its line (D-22).
**Reason:** Valentin, 2026-11-06. The agent writes tables, nested lists, and half-finished text while streaming, and the hand-written parser covered only headings, paragraphs, flat lists, fences, inline code, and bold. The library builds React elements and never inserts HTML, so it fits the locked renderer.
**Rejected:** `marked` or `markdown-it` (HTML strings, so a sanitizer is also needed); `streamdown` (built for streaming, but brings code highlighting and Tailwind-oriented styling this app does not use); extending the hand-written parser (Mango would own a markdown parser).
**Still open:** clickable `http(s)` links need an IPC command that checks the URL and calls `shell.openExternal` in main. Local markdown paths are handled by D-21.

### D-15: Diagrams and charts use `mermaid`, shown as an image (accepted)

A fenced `mermaid` block in agent text or a plan is drawn with `mermaid` 12.3.0, pinned exactly, as a `devDependency`. The library is loaded with a dynamic import on the first diagram. It runs with `securityLevel: "strict"` and plain SVG labels. The SVG is shown through `<img>` with a data URL. A block in a message that is still streaming is shown as code. A block that does not parse is shown as code with a note. The page CSP is not changed.
**Reason:** Valentin, 2026-11-06. Plans and replies contain flowcharts and sequence diagrams as `mermaid` fences, and they showed as code. Mermaid draws flowcharts, sequence, state, ER, class, gantt, pie, and `xychart` charts, which covers the diagrams the agent writes. An `<img>` cannot run script or load other resources, so the locked renderer stays as it is.
**Rejected:** inserting the SVG into the page with `dangerouslySetInnerHTML` (the sanitizer would be the only guard); rendering diagrams in main or in a hidden window (a new process boundary); a charting library such as Chart.js (a second format the agent does not write); leaving diagrams as code.
**Still open:** zoom, pan, and export of a diagram; text inside a diagram image cannot be selected.

### D-16: Jira tickets are read with an API token, in main (accepted)

A Jira control shows the issues assigned to the user whose status category is not Done. The user creates an API token at id.atlassian.com and pastes the Atlassian email, the site (`https://<name>.atlassian.net`), and the token into Setup. Main stores all three in `userData/jira.bin`, encrypted with `safeStorage`. Search is `POST https://<site>.atlassian.net/rest/api/3/search/jql` with Basic auth (`email:token`), 50 per page, followed only by Jira's `nextPageToken`. The query is `assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC`. A row opens in the system browser through `flow:jira.open`, which builds `https://<site>.atlassian.net/browse/<KEY>` in main. The token is sent only to that stored origin. No dependency is added.
**Reason:** Valentin, 2026-11-06. Atlassian 3LO needs an `https` callback, and the developer console rejects `http://127.0.0.1`, so a loopback sign-in cannot be registered. An API token is what Atlassian documents for a script calling the Cloud REST API.
**Rejected:** OAuth 3LO with a loopback callback (the console will not save `http://127.0.0.1:47821/callback`); OAuth with a public relay or a tunnel (a host to run, and the code would leave the Mac); a Mango-owned OAuth client (a secret cannot be kept in a desktop app); loading Jira in the window (the window loads no remote URL); a generic "open any URL" command (D-14 still wants one, and this is narrower); giving the agent Jira tools (out of scope); caching tickets on disk.
**Accepted trade-off:** the token is not scoped. It can do whatever the account can do, until the user revokes it or the expiry they set is reached. Mango only searches and opens browse URLs.
**Still open:** the live search needs a real token and site. It is a manual check, not part of `npm run check:jira`.

### D-17: GitHub pull requests and projects are read with two optional pasted tokens, in main (accepted)

Two optional sections, each behind its own token, both classic personal access tokens pasted in Setup and stored in `userData/github.bin`, encrypted with `safeStorage`. The **repos token** (classic, `repo`) turns on **Pull requests**: the user picks up to 30 repositories from `GET /user/repos`, and the pane shows one tab per repo with its 50 most recently updated open pull requests, read with one GraphQL call each (draft, review decision, last-commit check state). The **Projects token** (classic, only `read:project`) turns on **Projects**: the user picks up to 10 personal Projects (v2) from `viewer.projectsV2`, and the pane is the Jira board with GitHub items (three columns through `ticketColumn`, Implement button, Load more). A section whose token is not saved is not shown. Every request is made in main to `https://api.github.com` with `fetch` and a Bearer token; a `Link` page is followed only on that origin. A **Get token** button opens GitHub's "new token" page from a fixed table in main with the scope and a note filled in. A row opens `https://github.com/<owner>/<repo>/(pull|issues)/<n>`, built in main from a name that matches a strict pattern. Mango never writes to GitHub. No dependency is added.
**Reason:** Valentin, 2026-11-06. A fine-grained token cannot read a user-owned Project (Mango ADR-0008, spike S7), so Projects needs a classic `read:project` token, while pull requests across private repos in an account and its organizations need a classic `repo` token. Two tokens let someone turn on only the section they want and keep the broader `repo` scope out of the Projects flow. GraphQL gives pull requests with review and CI state in one call per repo and is the only API for Projects (v2).
**Rejected:** OAuth device flow or a Mango-owned OAuth app (a client secret cannot be kept in a desktop app, and a device flow needs a registered app); one combined token (forces the broad `repo` scope on someone who only wants Projects); fine-grained tokens only (cannot read a personal project, and cover one owner); Octokit (retry and throttling, but a new dependency for four calls; flowFE has none, Mango ADR-0008 names it); loading GitHub in the window (the window loads no remote URL); a generic "open any URL" command (D-14 still wants one, and this is narrower); org-owned projects, GitHub Enterprise, and any write to GitHub (out of scope); caching lists on disk.
**Accepted trade-off:** a classic `repo` token can write to GitHub, and a classic token cannot be limited to chosen repositories. Mango only reads. Setup says so and tells the user to set an expiry of 30 to 90 days, because GitHub's token page URL cannot preset one.
**Still open:** the live lists need real tokens, repos, and a project. They are manual checks, not part of `npm run check:github`. Octokit, an "assigned to me" filter on the Projects board, and org-owned projects can be added later.

### D-18: A pull request card starts a review as an ordinary chat message (accepted)

A card for a pull request the user has not approved has a **Review** button, shown only when the workspace has a checkout whose `origin` is that repo. The button sends `review pr https://github.com/<owner>/<repo>/pull/<n>` to that repo's one chat through the same path as the chat box (`flow:chat.send`), so the 7-agent cap, the busy message, Agent or Plan mode, events, and history all apply. The card shows a spinner while that repo's chat is running exactly that message, read from the chat slice, not from a second run record. `flow:github.reviewReady` reports whether the review is saved in the reviews folder (D-35), from disk only, and the card shows **See review** when it is. The same read returns `verdict` from a `## Verdict` section at the top of that file, and the card shows **Yes** or **No**. `flow:github.prs` returns `checkout` (the workspace repo name) so the card can decide before the click. **See review** opens that file in the markdown preview (D-21). The window still sends `{ repo, number }`; main passes the checkout name and the file's path relative to the checkout to the preview.
**Reason:** Valentin, 2026-11-06. The review is the user's own `pr-review` skill, which already saves `pr-reviews/<n>.md`. Sending its trigger phrase as a chat message adds no run machinery, no GitHub write, and no new boundary, and a review is visible in the chat like any other run.
**Rejected:** a new IPC command that starts a run (a second path past the busy and cap checks, for no gain); a separate agent or a second chat per repo (D-5); the card keeping its own run state from events (it would disagree with the sidebar after leaving the pane); polling GitHub or re-listing PRs to find the file (a token request every 2 seconds); showing the markdown in the card (**See review** opens the markdown preview); a separate `flow:github.checkout` command (an extra round trip, and the card could not hide Review before the click).
**Accepted trade-off:** a review waits while that repo's chat is busy, and a user who types the exact review message into that chat gets the same spinner. In Plan mode the agent cannot save the file, so the card shows no link and the pane says so.
**Still open:** none. Q-8 is answered: the prompt names `~/.cursor/skills/pr-review/SKILL.md` (D-11).

### D-19: The architect and the reviewer are separate agents (accepted)

`run_architect` and `run_review` are custom tools on the chat agent. Each call creates a second local agent with `modelSelection("claude-sonnet-5-5")`, sends the prompt the chat agent passed, and returns that agent's text as the tool result. The second agent is not stored in `holder` and is disposed when the call ends. Stop cancels its run. The reviewer is limited to read, search, and shell. The architect may edit, and cannot launch a Task. While the call runs, its `delta` and `tool` events are sent to the window as `side.*` events. The left menu shows a temporary row under that repo, and opening it shows a read-only thread. The thread is discarded when the call ends. It is not a chat and it is not saved. One chat per repo (D-5) is unchanged.
**Reason:** Valentin, 2026-11-06. A Task inside an SDK local agent is pinned to the parent model, so a Grok chat cannot start a Sonnet reviewer. A second `Agent.create` is its own parent, so the model sticks. The tool result is how the report gets back to the chat agent. Valentin, 2026-11-07: the catalog id is `claude-sonnet-5-5`. A review that sent `claude-sonnet-5-5-high` was rejected, and the closest listed model was `claude-sonnet-5-5`. Valentin, 2026-11-07: the side agent's own stream is shown in the left menu while it runs, and dropped when the call ends.
**Rejected:** a Task with `model: claude-sonnet-5-5-high` (the SDK never sends a subagent model catalog, and the harness rejects the slug); `AgentOptions.agents` (this local loop ignores the model pin and runs the child as the parent); a cloud agent (it clones a remote ref and does not see the local diff).
**Still open:** a live Sonnet review has not been measured.

### D-20: Opening Cursor is a main-process launch of the installed app (accepted)

The chat header's rightmost icon opens that repo in Cursor's Agents window. Each left-menu row has an icon that opens that repo's folder in the Cursor IDE. A workspace with one repo has no left menu, except while a reviewer or architect row is showing (D-19). The header then shows both Cursor icons, with the agent icon last, and those header buttons that move into the menu follow the menu for that run. The window sends `flow:cursor.open` with `{ repo, target }`. `target` is `agent` or `editor`. Main resolves the repo through `repoPath` and runs `Cursor.app/Contents/Resources/app/bin/cursor` from `/Applications` or from the home `Applications` folder. `agent` passes `--glass` and the real path. `editor` passes `--classic` and the real path. The process is detached and is not run through a shell. The window never receives the path. The launch does not read or write the Mango chat, and it does not stop the Mango agent. No dependency is added.
**Reason:** Valentin, 2026-11-06. He wants one click from the chat to the Cursor agent, and one click from a chat name to that folder in the IDE. Cursor 3.29.9 on this Mac documents `--glass` (Agent Window) and `--classic` (classic editor).
**Rejected:** a `cursor://` prompt deeplink (it cannot take a folder); `open -a Cursor` (it cannot choose the Agents window); giving the renderer the path so it can launch Cursor (D-1); resuming the Mango `agentId` inside Cursor (no public handoff; the SDK agent and the Agents window are different runs); passing the transcript as a prompt (it would put the conversation on a command line).
**Accepted trade-off:** the Cursor agent starts empty. It is not the Mango conversation. A second click does not pass `--new-window`. It focuses the Agents window already open for that folder.
**Resolved:** Valentin, 2026-11-06. A second **Open agent in Cursor** click focuses the existing Agents window. That check is manual and is not part of `npm run check:cursor`.

### D-21: Local markdown paths in a chat open in a read-only preview window (accepted)

A bare path to a `.md` file in agent text, an inline code span that is exactly such a path, and a markdown link whose target is such a path are drawn as buttons (`markdown/local-file-links.ts`, `Markdown.tsx`, `shared/local-markdown.ts`). A click sends `flow:markdown.open` with `{ repo, path }`. Main tries the path from the workspace folder first and then from the chat's repo (`workspace()`, `locateWorkspaceMarkdown` in `main/markdown/read-repo-markdown.ts`), follows symlinks with `realpath`, and requires a real path inside one repo of the workspace or in the workspace folder. A file in the workspace folder that no repo owns is used only when the chat's repo has no file at that path. It refuses a real path outside the workspace, a file that is not a regular `.md` file, a file over 1 000 000 bytes, and a file with a NUL byte. On success the preview opens on the repo that owns the file, or on `.` (the workspace folder) when none does. Main opens or reuses one second `BrowserWindow`, with the same lock as the main window, on the same page with `?view=markdown&repo=…&path=…`. The page reads the file through `flow:markdown.read` and draws it with the chat's markdown view. A link inside the file is tried from that file's folder, then from the repo root. The window gets only the text and the repo-relative path. `main/sender-policy.ts` lets that window call `flow:markdown.read` and `flow:settings.get` (for the theme) and nothing else, and it gets no events. No dependency is added.
**Reason:** Valentin, 2026-11-07. Replies point at plan and doc files such as `.cursor/plans/<name>.plan.md`, and the file should open parsed, with diagrams, in its own window, not as raw text in the system editor. The read has to be bounded in main because the path comes from agent text, which is untrusted input (D-1).
**Rejected:** `shell.openPath` (opens the system app, unparsed, and cannot show diagrams); a pane that replaces the chat (the user loses the thread they are reading); letting the preview window call every command (a second page would then hold the key, Jira, and GitHub authority); giving the window an absolute path or a file URL (D-1); reading any file type (a path in agent text could then pull any file into the window); a generic "open any URL" command (D-14 still wants a narrower one); a new dependency for markdown or windows (the existing view is reused); trying the workspace only after the repo (a workspace path such as `flowFE/docs/a.md` is the more specific spelling, so it goes first).
**Accepted trade-off:** a bare path is matched by a grammar, so a word shaped like `name.md` becomes a button, and a path with a space is not matched. The preview is a snapshot with no file watcher: another click reloads it. `flow:settings.get` hands the preview the workspace folder path, which the main window already has. Whether a file outside the workspace exists can be told from `not_found` versus `not_allowed`. A path in a preview of a repo's file that points into another repo is refused. A preview opened on `.` stays on `.`: after a link into a repo, a link written from that repo's root is not found.
**Changed 2026-12-29:** a file in the workspace folder that no repo owns opens too. Before, it was refused, but an agent chat works in the workspace folder and writes files there, such as `REPO_DEPENDENCIES.md`. The boundary is now the workspace folder, plus the worktree checkouts and review folders. The chat repo's file goes before such a file, so a bare `README.md` in a repo chat does not open the one in the workspace folder. Any `.md` file under the workspace folder can now be opened, including one in a folder that is not a repo.
**Still open:** The live window is checked by hand, not by `npm run check:markdown`.
**See also:** D-35. A repo's review folder is also readable.

### D-22: Local code paths in a chat open in Cursor at the line (accepted)

A bare path to a code file in agent text (an allow-list of source and config extensions in `shared/local-code.ts`, deliberately not `.md`), an inline code span that is exactly such a path, and a markdown link whose target is such a path are drawn as buttons (`markdown/local-file-links.ts`, `Markdown.tsx`). A trailing `:line` or `:line:col` is part of the path. A click sends `flow:cursor.openFile` with `{ repo, path, line?, col? }`. Main tries the path from the workspace folder first and then from the chat's repo (`workspace()` and `locateWorkspaceFile` in `main/cursor/cursor-open.ts`), follows symlinks with `realpath`, and requires a real regular file inside one repo of the workspace or in the workspace folder, using the same `isInside` check as the markdown reader (D-21). A file in the workspace folder that no repo owns is used only when the chat's repo has no file at that path. Changed 2026-12-29 with D-21: such a file was refused before. It then launches the installed Cursor app (D-20) with `--goto <file>:<line>:<col>` (line and column default to 1). The window never receives the real path. `main/sender-policy.ts` does not list `flow:cursor.openFile`, so only the main window may call it; the preview window cannot, and a code link inside a previewed file is an inert span. No dependency is added.
**Reason:** Valentin, 2026-11-07. Replies point at source files such as `src/main/ipc.ts:217`, and the file should open at that line in the editor the user already works in, not as raw text. `.md` files keep opening in the read-only preview (D-21); code files are the complement, and `--goto` lands on the referenced line.
**Rejected:** reading the code into the preview window (it is for parsed markdown, not source, and has no editor); giving the window the real path or a file URL (D-1); opening any file type with no allow-list (a path in agent text could then point at anything that looks like a file); letting the preview window call `flow:cursor.openFile` (it keeps its two-command authority from D-21); a new dependency.
**Accepted trade-off:** a bare path is matched by a grammar, so a word shaped like `name.ts` becomes a button, and a path with a space is not matched. Opening a file needs the installed Cursor app (same as D-20). Whether a file outside the workspace exists can be told from `not_found` versus `not_allowed`. A code link inside the preview window is not clickable.
**Still open:** the launch is checked by hand, not by `npm run check:cursor` (which checks the argument lists and the resolver with fakes). A code extension not in the allow-list is treated as plain text.

### D-23: A second chat is a git worktree on a branch you pick (accepted)

The default chat stays on the workspace repo folder (D-5). **New worktree** in the chat header asks for a local branch, or a new branch name. Main runs `git worktree add` into `userData/worktrees/<id>/` and opens an empty chat whose agent cwd is that checkout. The window sees an id `wt_` plus 8 hex characters, a label, and `worktree: true`. It never sees the path. A new branch is created from the main checkout's HEAD. Uncommitted files are not copied. Remove on that left-menu row runs `git worktree remove` with no `--force`, and only when the checkout has no uncommitted changes. The branch and its commits stay. Reset chat clears messages and leaves the checkout. Quitting the app does not delete worktrees. A missing checkout directory drops the record. The 7-agent cap includes these chats.
**Reason:** Valentin, 2026-11-14. Several branches of one repo should be able to run at once, and the current folder stays the default until he asks.
**Rejected:** a worktree for every new chat; a second chat on the same folder; deleting the branch on Remove; `--force` on a dirty tree; installing dependencies in the worktree; pointing Pull request Review at a worktree chat.
**Accepted trade-off:** each worktree is a full checkout without `node_modules`. The agent can install there. A worktree whose parent repo is not in the current workspace is left on disk and is not listed.
**See also:** D-30. A message can name several repos and start one chat on a group of worktrees.
**See also:** D-32.

### D-24: ClickUp tasks are read with a personal API token, in main (accepted)

A ClickUp control shows the tasks assigned to the user that are not done. The user copies a personal API token (`pk_...`; ClickUp avatar, Settings, Apps, API Token) into Setup. Main checks it with `GET https://api.clickup.com/api/v2/user` and `GET /team`, then stores the token, the user id and name, the workspace list, and the chosen workspace in `userData/clickup.bin`, encrypted with `safeStorage`. One workspace is chosen automatically. With several, Setup shows a menu, and the ClickUp button stays hidden until one is chosen. The list is `GET /team/<workspace>/task?assignees[]=<user id>&include_closed=false&subtasks=true&order_by=updated&reverse=true&page=<n>`, 100 per page. Main drops tasks whose status type is `done` or `closed`, and maps status type `open` to the category "To Do" and every other type to "In Progress", so the Jira board code (`ticketColumn`) decides the column and a status with "review" in its name lands in In Review. The `Authorization` header is the bare token, with no `Bearer`. A task opens through `flow:clickup.open`, which builds `https://app.clickup.com/t/<id>` in main from an id that matches `^[A-Za-z0-9]{3,40}$`. The pane reuses `TicketBoard` and its styles. The token is sent only to `https://api.clickup.com`. No dependency is added.
**Reason:** Valentin, 2026-12-16. He chose a personal token (no workspace field), a separate ClickUp button and pane beside Jira, and the Jira board reused as it is.
**Rejected:** OAuth (a client secret cannot be kept in a desktop app, and it needs a callback); one merged Jira and ClickUp list (a separate pane was chosen); loading ClickUp in the window (the window loads no remote URL); a generic "open any URL" command; giving the agent ClickUp tools (out of scope); caching tasks on disk; more than one saved workspace.
**Accepted trade-off:** a personal token is not scoped and stays valid until it is regenerated in ClickUp. Implement used to give the agent a ClickUp link only; D-29 fills the prompt with the full task instead.
**Still open:** the live list needs a real token. It is a manual check (`npm run spike:clickup` prints the real shapes), not part of `npm run check:clickup`.

### D-26: Custom workspace agents (accepted)

**Decision.** A custom agent is a saved definition (name, prompt, optional model, picked skills, private skills). An agent without a model uses the global model from Settings. A saved model that is not in the models list falls back to the global model. Each Start makes a new chat with an `agc_xxxxxxxx` id. The chat's working folder is the workspace folder from Settings, so the agent sees every repo under it.

**Why.** Reuses the per-repo chat path instead of building a second chat system. The agent's prompt and skill list are put in front of each message, so edits apply from the next message and it works after a restore.

**Consequences.**

- The SDK `systemPrompt` option is not used. It needs account enablement and is not saved on resume.
- Skills are guidance by file path, not a restriction. `settingSources` stays `["project", "user"]`.
- Agent chats do not track "rules changed". The marker is per workspace root and the default chat uses it.
- Agent chats count toward `MAX_BUSY_REPOS`.
- Agent definitions, chat records, private skills, and memory files live in the app data folder, not in the workspace.
- History: **Close chat** keeps the conversation (`archived: true` on the chat record, the chat file stays). The Agents screen lists the agent's chats under Past chats, reopens a closed one, and deletes a closed one for good. Deleting an agent deletes its closed chats; chats still in the menu stay until they are closed.
- Memory: each agent has a notes file (`agent-memory/<agentId>.md`) shared by all its chats. Its path is in every prompt, and the Cursor agent reads and appends to it. It is guidance, not a guarantee, and the user can edit it.
- Rejected: "continue from this chat" (copying or summarizing an old chat into a new one), automatic summaries, and a `remember` tool. They can be added later without changing the shapes above.
- `run_repo` is a tool on custom agent chats only. It sends a message into one workspace repo's existing chat, the chat New chat uses for `@repo`, waits until that run finishes, and returns the reply. A normal repo chat does not get the tool. It does not start a second chat of that repo.
- `ask_agent` is a tool on every chat except a builder (D-27). It opens a new chat of a custom agent, as Start does, sends a message into it, waits until that run finishes, and returns the reply. The chat is not closed when the call ends. The call is refused when the agent is already waiting on the call chain, and when the chain is four chats deep.

**See also:** D-31. A custom agent can start a group, remove a group it started, and clear a repo chat it used.

Recorded by Step 2 on 2026-12-17 from `npm run spike:sources` (verbatim):

Gate for Step 22 (workspace prompt list): build
Gate for Step 21 (strict mode): skip

console.table: A. child repo sees the workspace skill = false; B0. control sees the repo skill = true; B1. empty sources hide the repo skill = false; B2. empty sources keep the custom tool = true.

### D-27: The AI builder proposes, the user saves (accepted)

- Create with AI opens a builder chat (`bld_xxxxxxxx`) for one repo and one kind (skill or rule). It is a normal chat with no row in the left menu, no rules marker, and a chat file that is deleted when the builder closes or the app quits.
- Edit with AI (2026-12-22) opens the same builder on a saved rule or skill. The prompt names the file and says the draft replaces all of it. Main sets the draft's name to the file's name. The user still saves. Save keeps extra front-matter lines already on the file.
- The agent runs with `disallowedTools: shell, edit, delete, applyAgentDiff, generateImage, task` and in `agent` mode. Its only custom tools are `ask_user_question` and `propose_instruction`. It has no `run_review` or `run_architect`, because those side agents can edit.
- `propose_instruction` validates the draft and emits `builder.draft`. Nothing is written. The window saves through the same `flow:rules.write` and `flow:skills.write` commands the manual editor uses.
- A builder can use its own model. The choice lives on the builder record, applies from the next message, and does not change the app model.
- Rules and skills commands take an optional `scope`: `repo` (default) or `workspace`. Workspace is the `.cursor` of the chosen workspace folder. User-level `~/.cursor` stays read-only (D-11). A workspace write marks every repo and worktree dirty. A repo file with the same name wins over the workspace one.
- Custom agents are told to use only the skills they were given.
- Spike results (2026-12-17): workspace `.cursor` loaded from a child repo: no. `settingSources: []` hides skills and keeps custom tools: no. Step 22 was built, so a repo prompt lists the workspace folder's skills and rules. Step 21 was skipped.

### D-29: The Implement button fills a template with the full ticket (accepted)

One global config picks the target (a repo agent, or one custom agent), an optional skill, and a prompt template with ticket placeholders. Clicking Implement fetches the full ticket in main, fills the template, and puts the result in a text box. Nothing is sent automatically. A repo-agent target opens New chat. A custom-agent target starts that agent's chat and puts the prompt in its box. If the full ticket cannot be loaded, the prompt is built from the title and link already on the card, and a short notice says so.
**Reason:** the agent should not need its own Jira, ClickUp, or GitHub access. This also closes the Implement trade-off in D-24.
**Rejected:** a per-source config; storing the config in `settings.json`; fetching the ticket in the window with the token.
**Accepted trade-off:** ADF is flattened to markdown for the common nodes. Unsaved settings edits are lost when the user leaves the ticket panes. Implement counts as leaving.

### D-30: One chat can span several repos through a group of worktrees (accepted)

A New chat message that names two or more repos (`@a @b text`) opens a dialog for one branch name. Main checks every repo first (git repo, `origin`, default branch, branch name free). It then fetches `origin/<default>` in each repo and runs `git worktree add --no-track -b <branch>` from it, into `userData/worktrees/<id>/<repoName>/`. If any step fails, the copies and branches this call created are removed. The chat's working directory is the group folder, which is not a git repo, and each copy is passed to the agent as an extra workspace folder (`local.dirs`), so each repo's rules and skills still load. The window sees one row with an id `wt_` plus 8 hex characters, `worktree: true`, `parent: null`, and `members`. It never sees a path. Remove checks every copy for uncommitted changes and removes nothing if any has them. The new branches stay. A group counts as one chat toward the 7-agent cap.
**Reason:** Valentin, 2026-12-19. One task often changes an API and its client together, and the agent needs both on one branch, up to date, without touching the main checkouts.
**Rejected:** branching from the local default branch after a `git pull` in the user's checkout; adding a repo to an existing group; picking an existing branch or a base branch; a worktree on a group; `--force` on a dirty copy; deleting the branches on Remove.
**Accepted trade-off:** creating a group needs the network and an `origin` in every repo, and fails closed. A group whose folder or one copy is deleted outside the app is dropped, and the other copies stay on disk.
**See also:** D-31. A custom agent can start a group with `run_group` and remove one it started with `remove_group`.
**See also:** D-32.

### D-31: A custom agent can start and remove a group, and clear a repo chat (accepted)

A custom agent chat has three tools. `run_group({ repos, branch, prompt })` makes one worktree per repo on the new branch (the same `addWorktreeGroup` as D-30, cut from each repo's fetched default branch), opens one group chat, sends `prompt` into it, waits, and returns the group id and the reply. The group agent runs the normal repo prompt plus the group lines, not the custom agent's prompt, so `prompt` carries the whole task. The agent picks the branch name. One call makes one new group, and a reused name fails with `conflict`. The row stays, and the user can keep talking to the group agent. A group counts once toward the 7-chat cap, which is checked before anything is created. Main also enforces at most 8 repos.

`remove_group({ group })` runs the Remove button's code on a group that `run_group` made. That group record carries `fromAgent: true` in `worktrees.json`. `clear_repo_chat({ repo })` runs Remove on a repo row for a repo that `run_repo` reached from an agent chat in this workspace, recorded in `agent-repos.json`. Both survive a restart. Both refuse while the chat is running, and a group is also refused while any copy has uncommitted changes. No tool deletes a branch. Main emits `chat.removed`, and the window drops the row and leaves the chat. The tool rows show the repos and branch, the group id, or the repo name. An agent-driven remove does not ask the user to confirm.
**Reason:** Valentin, 2026-12-19. A task that spans an API and its client should be startable and cleanable by an agent, with the same safety as when the user does it.
**Rejected:** follow-up messages into an existing group; a custom agent chat rooted in a group folder; removing the group when the `run_group` call ends; a remove tool that takes any group id; a tool that removes a single worktree or an agent chat; a base branch other than the default; a tool named `remove_repo`; keeping ownership only in memory; a confirm dialog on every agent-driven remove.
**Accepted trade-off:** creating a group needs the network and an `origin` in every repo, and fails closed. `clear_repo_chat` can erase messages the user wrote in that chat. A group agent that leaves uncommitted changes makes `remove_group` refuse.
**See also:** D-32.

### D-32: The current checkout is the default; a worktree is a per-run choice (accepted)

The default chat stays on the workspace repo folder (D-5). A New chat message that names two or more repos starts one in-place chat on those current checkouts, unless the user turns on **Run in new worktree** or a named repo is busy or locked. An in-place chat is a group record whose members point at the real checkouts. Its working folder is an empty container under `userData/worktrees/<id>/`. Remove closes that chat and never runs `git worktree remove`. A single worktree started from New chat, Implement, or `run_repo` with a branch is cut from the fetched default branch. The header **New worktree** button still cuts from `HEAD`. A send is refused when another repo chat or in-place chat is busy on the same real checkout. Worktree chats claim nothing. `run_group` without `branch` starts an in-place chat. `run_repo` with `branch` makes or reuses a single worktree. `remove_worktree` removes a single worktree `run_repo` made. Cleanup deletes a worktree only when it is idle, clean, and has no commits ahead of its recorded base. Nothing is deleted on a timer or when a run ends.

**Reason:** several chats can share a checkout only if the default is the current folder and a lock stops two writers. Isolation stays available when the user or the agent asks.

**Rejected:** a worktree for every multi-repo chat; a new chat-id kind for in-place chats; locking custom-agent workspace edits; deleting a worktree when its run ends; `--force`; deleting branches.

**Accepted trade-off:** in-place work can mix with the user's uncommitted changes. The prompt guard is advisory. A worktree has no `node_modules`. Creating from the default branch needs the network.

**See also:** D-23, D-30, D-31.

### D-33: The chat code is split into folders, the boundaries are checked, and the provider plumbing is in place (accepted)

`src/main/chat` was four files of 400 to 1 800 lines each. It is now five folders: `agent` (the provider-neutral contract, the registry, and one adapter folder for each SDK), `tools`, `session`, `manager`, and `prompts`. The behavior did not change; each step of the move kept `npm run typecheck` and every `check:*` script as green as on `main`. The manager was built from one `ManagerContext` in `manager/context.ts`, with modules calling each other through a function table `fn` and a parameter type (`Ctx<...>`) naming the functions each module could call — see D-34, which replaced that table with explicit per-module dependencies and moved each module's own function type next to its code. `.dependency-cruiser.cjs` states the import rules and `npm run check:boundaries` enforces them: the layers, one folder for the SDK, and the seam `agent/types.ts` as the only thing sessions, tools and prompts know about a provider. The same change added the plumbing for a second provider with Cursor as the only one: `ProviderId` and `PROVIDERS` in `shared/providers.ts`, a `provider` in the settings and in each chat file (a chat is pinned at its first message, and an old chat with history reads as Cursor), a second encrypted key slot, a registry, and capability flags. See D-38 for the second adapter.
**Reason:** Valentin, 2026-12-20. A second provider needs a place to stand, and a rule that is only written in a document stops holding the next time a file is added.
**Rejected:** barrel `index.ts` files (they hide who imports what and make the graph circular); splitting by feature instead of by layer; a unit-test suite as the guard instead of an import check; an ESLint import plugin (it does not read the folder-level rules we need); one pull request for the split and the new provider (the split is a move, so a regression points at one change).
**Accepted trade-off:** a rule change needs a decision here. CI (`.github/workflows/checks.yml`) runs this check and `check:providers` on each pull request and on `main`, on Linux. Every other check still runs by hand.

### D-34: The manager's modules take explicit dependencies in build order; one late-bound edge is named (accepted)

D-33 built the manager from one `ManagerContext` plus `fn`, a table every module read for calls on other modules, filled once by `session-manager.ts` after every module was constructed. `dependency-cruiser` cannot see a property call, so it could not see which manager module called which, and a call to `fn` made while a factory was still being built reached an empty table and failed at run time with no earlier warning. Mapping every `fn.x` call showed only one real two-way call: a chat's tool (built by `sessions.ts`) calling back into `delegation.ts`'s six functions (`run_repo`, `ask_agent`, `run_group`, and their matching removes). Every other call the table hid was one-directional once a handful of small read-only helpers moved to one new module, `manager/live-sessions.ts` (`existing`, `history`, `state`, `disposeSession`, `disposeAll`, `releaseCaller`), and `builders.ts`'s `builderRecord` moved into `resolve.ts`, which already owned everything it read.

Each of the 13 modules is now `createX(state: ManagerState, deps: { ... })`, except `resolve.ts`, which has no manager dependency and takes only `state`. `state` is the shared maps and flags (today's `ManagerContext` minus `fn`, renamed `ManagerState`) and `deps` names the other modules' real, already-built objects, passed in the dependency order `resolve → repo-list → builders → live-sessions → locks → settings-ops → agent-chats → group-ops → worktree-ops → cleanup-ops → sessions → chat-ops → delegation`. Each module's own function type (`ResolveApi`, `LocksApi`, ...) moved out of `manager/api.ts` into the module's own file, so go-to-definition on a call lands on the function, and `manager/api.ts` was deleted once nothing referenced it. The one real two-way call stays late-bound on purpose: `sessions.ts` declares its own `ToolCallbacks` type (the same six methods `DelegationApi` has, checked structurally by typecheck, not by import) and takes a `callbacks: () => ToolCallbacks` parameter; `session-manager.ts` passes a getter that reads a `let delegation` binding set once `delegation` is built, and throws `"The manager is still being built"` if a tool somehow called it earlier — the same failure mode D-33's `fn` had everywhere, now in exactly one place, under one name.

**Reason:** Valentin, 2026-12-21. A pattern that only a document describes stops holding the next time a file is added; `dependency-cruiser` can check an import, and `npm run check:boundaries` already runs on every change. Moving the manager's internal calls to imports gives the existing guard something real to check, for free.
**Rejected:** keeping `fn` and adding a lint rule that greps for `fn.` calls against each `Ctx<K>` list (a second source of truth that drifts from the type); inferring each module's dependencies from its factory body instead of declaring them (hides the graph instead of naming it); importing `delegation.ts`'s `DelegationApi` type directly from `sessions.ts` (closes a type cycle through `chat-ops.ts`, since `delegation` depends on `chatOps` and `chatOps` depends on `sessions`); building `delegation` before `sessions` (impossible — `delegation` depends on `chatOps` and `worktreeOps`, both of which depend on things built after `resolve`/`repo-list`/`builders`/`live-sessions`, the same modules `sessions` needs, so `sessions` must come first); adding a new `.dependency-cruiser.cjs` rule (unnecessary — `no-circular`'s `from: {}` already matches every file, and this change introduces no cycle).
**Accepted trade-off:** 13 files changed in the same pass, even though no function's logic changed; the one late-bound edge keeps a run-time check that typecheck cannot replace, because `sessions.ts` cannot know `delegation.ts`'s type without closing a cycle.
**See also:** D-33.

### D-35: Saved PR reviews live in a reviews folder outside the repo (accepted)

A review is saved at `<reviews folder>/<repo>/gh/<number>.md`. `<repo>` is the folder name of the main checkout. The reviews folder is the one picked on the Pull requests screen, stored in `github.bin`, or `pr-reviews` next to the main checkout. The `pr-review` skill writes there; when a folder is picked, each repo and custom agent chat prompt says `Save pull request reviews under <folder>`. The markdown preview may read `.md` files in a repo's review folder, with the same checks as inside the repo.
**Reason:** Valentin, 2026-12-22. Reviews should not sit inside a repo, and a review from a worktree should be found from the main checkout.
**Rejected:** keeping `pr-reviews/` in the repo with a `.gitignore` line (the file is lost with the worktree and the skill edits a tracked file); a window that sends the folder path (D-1); reading both the old and the new place (two sources for one card); storing the setting in `settings.json` (the folder belongs to the GitHub pane and `github.bin` already holds its picks).
**Accepted trade-off:** repos with the same folder name share a `<repo>` folder under a picked folder. A review run from Cursor uses the default. Cursor may ask to approve that write, because the file is outside the open workspace.

### D-36: The ClickUp board has Testing and QA Passed columns (accepted)

The ClickUp pane shows To Do, In Progress, In Review, Testing, and QA Passed. The last two are matched by status name (`testing`, `qa passed`). A `qa passed` task is kept even when its status type is done. The Jira and GitHub boards keep three columns.
**Reason:** Valentin, 2026-12-22.
**Rejected:** five columns on all three boards (only ClickUp was asked for); changing a task's status from Mango (ClickUp stays read-only, D-24).
**Accepted trade-off:** a list that names these statuses differently gets empty columns.

### D-37: A skill named with / is attached to the prompt as a file path (accepted)

The message boxes list a chat's skills after `/`. On send, main matches each `/name` to its `SKILL.md` and adds the path to the prompt. The stored message is the user's own words. Listed: the chat's repos, the workspace folder, and `~/.cursor/skills`, in that order of precedence; a custom agent chat lists only its agent's skills.
**Reason:** Valentin, 2026-12-22. Refer to skills the way Cursor does.
**Rejected:** sending only the typed `/name` (the model may not load the skill, and Mango does not load workspace skills for a repo chat); putting the skill's whole text in the prompt (long, and it repeats in the history); tools and plugin skills (not asked for).
**Accepted trade-off:** a `/name` in pasted or generated text also attaches the skill.

### D-38: Claude Code is a second agent provider (accepted)

The user can run a chat on Claude Code (`@anthropic-ai/claude-agent-sdk`, local) instead of Cursor. Claude signs in with the Claude Code login that is already on this Mac. Mango never reads or stores it: the adapter rebuilds the process environment without any other credential, pins the API address, and stops a run that uses a key. The default provider is chosen in Setup, which shows both agents side by side, and pinned to a chat at its first message; Reset chat unpins it. The agent is chosen per chat (a select before the first message, defaulting to the Setup agent) and per custom agent (its own optional provider, which the select can override for one chat). The model is chosen per chat too. Setup chooses the defaults only. Rules and skills are read and written in two trees, `.cursor` and `.claude`, with `AGENTS.md` and `CLAUDE.md` as the project files. The Rules and skills screen has a switch and opens on the chat's own provider. A Claude chat's prompt lists the workspace skills and rules of both trees, `.claude` first, and a `/name` in a message (D-37) follows the same order. The Claude binary (about 340 MB) is shipped unpacked inside the app.
**Reason:** Valentin, 2026-12-20. Some work is better on Claude Code, and the app's questions, plans, worktrees and delegation should work the same on either.
**Rejected:** an Anthropic API key (it is billed apart from the plan the user already has); one chat that moves between providers (a session cannot be resumed on the other SDK); saving every rule to both trees on every save (the formats differ, and a team may only use one; the copy is a box, off by default); `interrupt()` for Stop (it needs streaming input); a second app.
**Accepted trade-off:** this is for the author's own use on one Mac. Anthropic does not allow a product to offer a Claude login to other people, so a build for others needs API keys first. Claude chats use the same plan limits as Claude Code. The app grows by about 340 MB. The context glass learns the window of a Claude model when a run ends, so the first reply counts against 200 000 tokens. A Claude rule has no description, so a rule copied from Cursor loses it, and a Cursor "agent decides" rule becomes an always-on Claude rule. Delete removes only the file on screen. Claude Code also loads the user's own hooks, MCP servers and skills from `~/.claude`; that stays, as the Cursor adapter loads the user's own layer (Valentin, 2026-12-28).
**See also:** D-2, D-11, D-27, D-33, D-34, D-37.

## Open questions

| ID | Question | Answer | Owner |
|----|----------|--------|-------|
| Q-1 | One chat per folder, or several? | **Answered (Valentin, 2026-11-06):** one chat per repo inside a workspace folder. Several repos run at once. See D-5 | none |
| Q-2 | Edit user-level rules and skills in `~/.cursor`? | **Answered (Valentin, 2026-11-14):** do not edit them. A project instruction wins over a user one, and a user skill applies when the project has none. See D-11 | none |
| Q-3 | How many past messages to seed on a failed resume? | **Answered (Valentin, 2026-11-05):** the last 20 messages, text only. See D-7 | none |
| Q-4 | A read-only mode (no shell or edit tools)? | **Answered (Valentin, 2026-11-05):** not in v1. See D-12 | none |
| Q-5 | Does `Agent.resume(agentId, options)` re-read the project's rules and skills? | **Answered (2026-11-05):** the reply kept the old rule ending after the file changed. Recreate the agent after an edit | none |
| Q-6 | Does the SDK take the key as an option, or only from the environment? | **Answered (1.2.0 typings):** explicit `apiKey` option, always passed | none |
| Q-7 | How does Mango sign in to Jira if localhost OAuth callbacks are rejected? | **Answered (Valentin, 2026-11-06):** an API token, email, and one site address. See D-16 | none |
| Q-8 | Does the SDK agent load the user-level `pr-review` skill from `~/.cursor/skills/pr-review/`, so `review pr <url>` writes `pr-reviews/<n>.md`? | **Answered (2026-11-06):** a review of public-link-front #68 got `review pr <url>` and did not open the skill or write `pr-reviews/68.md`. Each send now names `~/.cursor/skills/pr-review/SKILL.md`. See D-11 | none |
| Q-9 | Does a repo chat load the workspace folder's `.cursor` rules and skills? | **Answered (2026-12-17, `npm run spike:sources`):** no. A child repo did not see the workspace skill (A = false). Gate for Step 22: build. Step 22 was built. See D-27 | none |
| Q-10 | Does `settingSources: []` hide project and user skills and still expose custom tools? | **Answered (2026-12-17, `npm run spike:sources`):** no. The control saw the repo skill (B0 = true), empty sources did not hide it (B1 = false), and the custom tool still ran (B2 = true). Gate for Step 21: skip. Step 21 was not built. See D-27 | none |
| Q-11 | Does the Claude adapter work end to end: the packaged binary, a streamed answer, resume, abort, the plan card and a custom tool? | **Open.** `npm run spike:claude` (S1 to S12) answers the SDK facts, `npm run smoke:claude` proves one chat through the adapter, and the manual list in the plan's Testing Checklist is the rest. The spike results in the plan (2026-12-28) are from SDK 0.3.353. The pinned version is 0.3.358, and the rerun is pending. Record each result here | Valentin |

## Phase 0 spike checklist

Rows marked reused were not run again. The gap script ran on 2026-11-05. Raw output is `.spike/phase0-result.json`, written by `npm run spike` (`scripts/phase0-spike.ts`).

| Check | Decides | State |
|-------|---------|-------|
| Local streaming, cancel, and usage | chat stream, Stop | Reused: Mango S1, passed 2026-11-02 |
| `settingSources: ["project"]` loads project hooks | D-3 | Reused: Mango S3, passed 2026-11-02, for hooks. A project rule and a skill passed in the gap script on 2026-11-05 |
| SDK runs in Electron's main process | D-2 | Reused: Mango S22, passed 2026-11-03 |
| `Agent.resume` after a kill mid-run | D-7 | Reused: Mango S8, failed with "already has active run", 2026-11-04 |
| Explicit `apiKey` is accepted | Q-6 | Answered from the 1.2.0 typings. A live run was not repeated |
| Agent follows a rule and sees a skill | D-3 | Passed 2026-11-05. Reply contained the skill secret and `ANCHOR` |
| Native `askQuestion` appears and blocks, or not | D-4 | Did not appear. Run finished with `NO_ASK_TOOL` |
| `customTools.ask_user_question` waits 5 s and the token comes back | D-4 | Passed. Waited 5001 ms. Reply contained the token |
| The agent calls the custom tool when told to | D-4 | Passed. Arguments parsed |
| `Agent.resume` after a clean finish keeps the secret word | D-7 | Passed. A second process resumed the agent and repeated the secret |
| `Agent.resume` re-reads a changed rule file | Q-5, D-8 | Did not apply. Reply kept `ANCHOR` after the file said `BEACON` |
| `customTools.execute` that waits more than 60 s is not cut off | D-4 | Not in the script. The 5 s wait is the check the plan asks for |
