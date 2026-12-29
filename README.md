# Mango

A local Mac app that chats with Cursor or Claude Code agents in a workspace folder you pick. Each git repo in that folder has its own chat, and agents in different repos can run at the same time. You can edit the open repo's rules and skills in the app. Cursor skills from your user folder are listed on that screen and loaded into the agent. The app does not change them. The agent can ask you questions as a form.

When the workspace has several repos, the left menu lists the chats that are running or already have history. Remove clears that chat and takes it off the list. If that chat is the one on screen, the window returns to New chat. While a reviewer or an architect is running, that menu also shows a row under the repo. Opening it shows what that agent is doing, and the row leaves when it finishes. A workspace with one repo shows the menu only while that row is there.

The rightmost icon in the chat header opens that repo in Cursor's Agents window. Each chat in the left menu has an icon that opens that folder in the Cursor IDE. A workspace with one repo shows that folder icon in the header as well. The Cursor chat starts empty: it is not this app's conversation, and the reply already running here keeps going. Cursor has to be installed in `/Applications` or in your home `Applications` folder.

The chat has an Agent or Plan control. Agent is the default. In Plan mode, a plan the agent writes is shown as a document in the thread.

**New worktree** in the chat header opens a second chat in a git worktree of that repo. You pick a local branch, or type a new branch name. The new branch starts from the commit checked out in the original folder. That folder is not changed. The left menu keeps the worktree until you remove it. Remove deletes the checkout when it has no uncommitted changes, and leaves the branch. Reset chat only clears the messages. Quitting Mango does not delete the checkout.

Name several repos in one New chat message (`@api @web fix the login`) to work in all of them at once. By default Mango opens one in-place chat on those current checkouts. Turn on **Run in new worktree** when you want isolation: Mango then asks for one branch name, fetches each repo's `origin`, and makes a worktree per repo on that branch, starting at the repo's updated default branch. A busy named repo also offers a worktree. The in-place chat gets one row in the left menu. Remove on that row closes the chat and leaves every real file and branch. Remove on a worktree group deletes every checkout only when none has uncommitted changes, and leaves the branches. **Clean up worktrees** lists idle worktrees that are clean and have no new commits, and Remove selected erases those chats.

Type `/` in a message box to pick a skill. The list has the skills of that chat: the repo's, the workspace folder's, and your own in `~/.cursor/skills`. A Claude chat also finds the skills in `.claude/skills` and `~/.claude/skills`, and looks there first. A custom agent chat lists only that agent's skills. A sent `/name` tells the agent to read that skill and follow it. Plugin skills and the built-in skills of Cursor and Claude Code are not listed.

Agents: create named agents with their own prompt and skills on the Agents screen. Start one and it opens a new chat in the left menu that works in your whole workspace folder. Closing a chat keeps it under Past chats, where you can open or delete it. Each agent also has a memory: a notes file that all its chats read and add to, which you can edit on the same screen. An agent can send work to one repo's chat and wait for the reply, optionally on a new worktree branch, or start a multi-repo chat in the current checkouts, or on a new branch when it names one. When told to, it can also remove a worktree or a group it started, or erase a repo chat it used.

Jira is optional. In Setup, paste your Atlassian account email, the site address (`https://<your-site>.atlassian.net`), and an API token from `https://id.atlassian.com/manage-profile/security/api-tokens`. The token is encrypted with `safeStorage` and never shown again. It is not scoped: it can do what that account can do, and Mango only uses it to list the tickets assigned to you that are not Done. The Jira button opens that list in place of the chat (under New chat in the left menu, or in the chat header when the workspace has one repo). Back, or a left-menu agent, returns to the chat. A row opens the issue in your browser. **Implement settings** in the Jira, ClickUp, and GitHub Projects headers opens a right-side panel: pick a repo agent or a custom agent, an optional skill, a prompt template, and **Run in** Current checkout or New worktree. Implement fills that template with the full ticket and puts the result in a chat box. Nothing is sent until you send it. New worktree fills New chat, and the next Send opens a worktree cut from the fetched default branch.

ClickUp is optional and read-only. In Setup, paste a personal API token (ClickUp avatar, Settings, Apps, API Token; it starts with `pk_`). Mango finds your workspace from it, and asks you to pick one when there are several. The token is encrypted with `safeStorage` and never shown again. It is not scoped: it can do what that account can do, and Mango only uses it to list the tasks assigned to you that are not done or are in `qa passed`. The ClickUp button is under Jira in the left menu (or in the chat header when the workspace has one repo) and opens a board like Jira's with two more columns, **Testing** and **QA Passed**, for the statuses `testing` and `qa passed`, with Open and Implement on each card. It shows only while a token and a workspace are saved.

GitHub is optional and read-only, with two sections that each need their own token (Setup has a **Get token** button for each). A classic token with `repo` turns on **Pull requests**: pick repositories in Setup and the pane shows one tab per repo with its open pull requests, with Draft, review, and CI chips. A classic token with only `read:project` turns on **Projects**: pick your personal projects in Setup and the pane shows the same board as Jira (To Do, In Progress, In Review), with an Implement button. A section with no token is not shown. A fine-grained token cannot read a personal project, so the Projects token must be classic. A classic `repo` token can write to GitHub even though Mango never does: set an expiry of 30 to 90 days. Tokens are encrypted with `safeStorage` and never shown again. The buttons are under Jira in the left menu, or in the chat header when the workspace has one repo. On the Pull requests pane, a PR you have not approved has a **Review** button when the workspace has a checkout of that repo. It sends `review pr <url>` to that repo's agent, shows a spinner while it runs, and shows **Yes** or **No** and **See review** when the review is saved at `<reviews folder>/<repo>/gh/<number>.md`. The reviews folder is `pr-reviews` next to the repo, or the folder you pick with **Change** on the Pull requests pane. `<repo>` is the folder name of the repo's main checkout, so a review from a worktree lands in the same place. A review you run from Cursor, outside Mango, uses the default folder. Cursor may ask you to approve that write, because the file is outside the open workspace. **See review** opens that file in the markdown preview. The word comes from the `## Verdict` section at the top of that file. The prompt tells that agent to follow the repo's review skill, and to read `~/.cursor/skills/pr-review/SKILL.md` when the repo has none (a Claude chat tries `~/.claude/skills/pr-review/SKILL.md` first). The file is written only in Agent mode, because Plan mode cannot write it.

The agent runs on this Mac: a Cursor chat through `@cursor/sdk` (local runtime), and a Claude chat through `@anthropic-ai/claude-agent-sdk`, which runs the Claude Code binary inside the app. The models are still served by Cursor and by Anthropic, so the app needs a Cursor API key, a signed-in Claude Code, or both. The Cursor key is stored with Electron `safeStorage` and is never shown again. Mango never reads or stores the Claude login.

Setup shows both agents: Cursor with its key, saved with `safeStorage`, and Claude Code, which uses the login of the `claude` command on this Mac (run `claude` and `/login` once). Each has its own default model, and there is a **Default agent** switch. The **Model** select in a chat's header changes that chat only. A new chat starts on the default agent, and an **Agent** select in the chat header (and on the new chat screen) picks the other one before the first message. A chat belongs to the agent that answered its first message, and Reset chat lets it move. Each custom agent can have its own agent too, or follow the default. The Rules and skills screen has a **For** switch: Cursor files (`.cursor`, `AGENTS.md`) or Claude files (`.claude`, `CLAUDE.md`). **Also save to** writes a rule or skill to the other one too, and asks first when the file of that name there holds something else than what you opened.

## Run

Node.js 22.13 or newer.

```bash
npm install
npm start
```

`npm start` builds the main process, the preload script, and the window, then opens Mango.

## Build an unsigned .app

```bash
npm run dist
```

The app is written to `release/mac-arm64/Mango.app`. It is not signed and there is no auto-update. macOS may refuse the first open from Finder; right-click the app and choose Open, or launch `Mango.app/Contents/MacOS/Mango` directly.

`npm run dist` also checks that `@cursor/sdk-darwin-arm64` was unpacked from the asar archive, that its `rg` binary runs, that the tree-sitter `.node` files load, and that the `.app` stays running after startup. The app is about 340 MB larger with the Claude Code binary, and `npm run dist` also runs `claude --version` from the unpacked path.

Package from an npm install (`npm ci`). After a pnpm install the Claude Code binary package sits only inside `node_modules/.pnpm`, electron-builder leaves it out, and `npm run dist` stops at `scripts/packaged-sdk-check.mjs` with "The Claude Code binary package is still inside the asar, or missing".

## Checks

```bash
npm run typecheck
npm run check:questions
npm run check:mentions
npm run check:repos
npm run check:sidebar
npm run check:fruits
npm run check:plan
npm run check:segments
npm run check:tools
npm run check:jira
npm run check:clickup
npm run check:github
npm run check:context
npm run check:cursor
npm run check:markdown
npm run check:worktree
npm run check:agents
npm run check:implement
npm run check:builder
npm run check:providers
npm run check:boundaries
```

Live Claude checks need a signed-in Claude Code and are run by hand: `npm run spike:claude` and `npm run smoke:claude`. GitHub runs `check:boundaries` and `check:providers` on each pull request and each push to `main` (`.github/workflows/checks.yml`).

Question-argument parsing is covered by `npm run check:questions`. File-path checks live in `scripts/phase2-files-check.mjs`. `check:cursor` covers the `--glass` and `--classic` argument lists for a repo, the `--goto file:line:col` argument list for a file, the two binary locations, a missing app, a failed start, the workspace-first file resolver (relative, `from` the chat repo, a sibling repo, a file in the workspace folder that no repo owns, a symlink out, a directory, missing), and the `flow:cursor.open` and `flow:cursor.openFile` schemas. It does not launch Cursor.

`check:markdown` covers which text counts as a path to a markdown file or a code file (with an optional `:line:col`), the remark plugin's output for a bare path, an inline code path, a fence, an https link, and link text, the repo-bounded reader (relative, `from`, absolute, `..`, symlink, non-markdown, directory, size, binary, missing), the workspace-first lookup, a file in the workspace folder that no repo owns, which window may call which command, the command schemas, and the preview page's query. It does not open a window; the live preview is checked by hand. `check:plan` now loads the app's `.js` specifiers through `scripts/repos-check-resolve.mjs`.

`check:worktree` covers git worktree list, add, and remove on a temp repo, including a dirty checkout that is kept, and the session manager's record for that checkout. It also covers a branch cut from a fetched default branch while the local one is stale, `reuse`, the no-origin fallback, the `deleteCheckout` path guard, the rollback of a group when one repo fails, and a group remove that is refused for one dirty copy. It also covers in-place create with no origin, in-place `cwd`/`dirs`, in-place Remove that leaves the real files, a missing member hiding the row, the lock, `commitsAhead`, and cleanup. It also covers `runGroupChat`, `removeGroupChat`, and `clearRepoChat`: the run and its result, `fromAgent` on the record, `chat.opened` and `chat.removed`, a failed fetch that leaves nothing, a reused branch, 9 repos refused, a user's group refused, a dirty copy refused, a clean remove that keeps the branch, a clear after `run_repo`, and a second manager on the same folder that can still remove and clear. It does not open the window. `check:agents` covers agents, private skills, prompts, and agent chats. `check:implement` covers the prompt template, the config store, the three ticket-detail fetches against a fake network, the ADF converter, and the drawer state.

`check:mentions` covers `@repo` parsing. `check:repos` covers repo discovery, two sessions at once, and the text offset saved on each tool line and question. `check:sidebar` covers which left-menu rows remain after a chat is cleared, including the return to New chat when several repos are open. `check:fruits` covers which fruit icon a chat keeps, and that two chats one above the other do not share one. `check:plan` covers markdown rendering, diagram helpers, and the `createPlan` name match. `check:segments` covers how a run's text, tool calls, and cards are put in order. `check:tools` covers the one-line tool summary. `check:repos`, `check:segments`, and `check:tools` use `scripts/repos-check-resolve.mjs` so Node can load the app's `.js` specifiers. File-path checks stay in `scripts/phase2-files-check.mjs`. `check:jira` covers the site check, the issue key, the search request (Basic auth, the JQL, and the page token), and the renderer state that opens and closes the ticket list. The live list needs a real API token and is checked by hand. `check:clickup` covers the task id and token patterns, saving a token with one workspace and with several, a rejected token that writes nothing, the task request (URL, header, page, filtering, and status mapping), the failure codes, and the renderer state for the ClickUp pane. The live list is a manual check (`npm run spike:clickup`). `check:github` covers the repo and project id checks, the `/user/repos` `Link` pagination and its cap, the pull request and project item requests and parsing, the done filter, the refusal of an unpicked repo or project, the fixed token-page table, each section being unavailable without its token, tokens never appearing in the status or on disk, and the reducer state that switches between Jira, Pull requests, and Projects. The live lists need real tokens and are checked by hand. `check:context` covers the remaining-context fraction, which chat files count as an agent id with no messages, the reducer that stores `chat.context`, and the mapping from an SDK usage or summary message onto that event. `check:providers` covers the keys, the chat-file migration, the prompt lines, the registry and a pinned chat in the manager, and, with fake providers, the Claude adapter's message handling, permission gate, environment, model list, binary path and the two rule trees. `check:boundaries` covers the import rules.
