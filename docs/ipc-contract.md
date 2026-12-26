# IPC contract

The window and the main process talk through two mechanisms: **commands** (request and response, `ipcRenderer.invoke`) and **events** (main to renderer, one channel). The preload exposes exactly these and nothing else. Command and event schemas live in `src/shared/ipc.ts`. Question and answer schemas live in `src/shared/questions.ts` and are re-exported from `ipc.ts`. Those files are the definition for main, preload, and renderer.

## Rules

- Channel names are `flow:<area>.<action>` for commands and `flow:event` for events.
- Every command has an `input` and an `output` schema. Main checks the sender, then runs `input.parse`, then acts. A parse failure returns `invalid_input`; it does not throw into the renderer.
- Every command returns an envelope, so the renderer never handles a thrown IPC error:

```typescript
type Result<T> =
  | { ok: true; value: T }
  | { ok: false; error: { code: ErrorCode; message: string; retryable: boolean } };

type ErrorCode =
  | "not_allowed"      // wrong sender, or a path outside the allowlist
  | "invalid_input"    // Zod parse failed
  | "not_ready"        // setup incomplete, or the wrong chat state for this command
  | "not_found"
  | "conflict"         // a run is already in flight
  | "auth"             // key missing, rejected, or expired
  | "agent_error"      // the SDK failed; message is safe to show
  | "io_error";
```

- `chat.send` returns once the run has started. That includes opening or resuming the agent, which can take up to 10 seconds. It does not stay open for the whole answer, so Stop still works. The returned ids are the user message and the agent message for this run. The window holds events that arrive before the result, then paints them.
- The `flow:chat.state` command omits `runId` when no run is active. While a run is active, that command and the events use that run's id. A `chat.state` event uses `runId` `"session"` when nothing is running.
- The renderer applies every `chat.state` event. It ignores any other event for a run that `chat.done` or `chat.error` already sealed, and any event whose `runId` differs from the run that is currently active.
- Commands that touch a chat, a question, rules, skills, or `AGENTS.md` take `repo`. `repo` is the repo name, a worktree id `wt_xxxxxxxx`, an agent chat id `agc_xxxxxxxx`, or a builder chat id `bld_xxxxxxxx`. `.` is the repo name when the workspace folder is the only repo. Main resolves a folder name against the scanned list, a worktree id against `worktrees.json`, an agent chat id against the chat records, and a builder chat id against the open builders, and refuses any other name. An unknown name returns `not_found`. No command returns a repo path or a worktree path. Rules and skills commands also take an optional `scope`: omitted or `repo` uses that repo's `.cursor`, and `workspace` uses the `.cursor` of the workspace folder. `user` is rejected. A workspace write marks every repo and worktree dirty. User-level `~/.cursor` stays read-only (D-11).
- Commands are accepted from the main window. The markdown preview window is a second sender and may call only `flow:markdown.read` and `flow:settings.get`; any other command from it returns `not_allowed` before the input is parsed. The preview window receives no events.
- No command returns the API key, the `agentId`, the Jira API token, the ClickUp token, a GitHub token, or a path outside the chosen folder, except `reviewsDir` from `flow:github.status`. `flow:jira.status` and `flow:jira.save` return the email, the site origin, and `tokenSet`. `flow:clickup.status` and its siblings return the user name, the workspaces, the chosen workspace id, and `tokenSet`. Every `flow:github.*` status carries `tokenSet`, the login, and the picks for each token, never the token.
- `flow:jira.ticket`, `flow:clickup.ticket`, and `flow:github.ticket` return ticket text (title, description, comments, subtasks) and never a token. `flow:implement.get` returns the saved config as reconciled with the agents, skills, and repos that exist now, plus any notices from that reconcile.
- A Jira, ClickUp, or GitHub failure uses the same `ErrorCode` values. The window shows it inside that pane or Setup, not in the Cursor key banner.

## Commands

`registerIpc` handles every channel in `COMMANDS` in one loop. `pendingQuestion` is present on `flow:chat.state` while a form is waiting.

| Channel | Input | Output | Notes |
|---------|-------|--------|-------|
| `flow:settings.get` | none | `{ folder, model, mode, theme, keySet, provider, keys, models, folderMissing, setupComplete }` | `provider` is `cursor` or `claude` (today always `cursor`). `model` and `keySet` are the active provider's. `keys` is `{ cursor, claude }` booleans and `models` is `{ cursor, claude }` model ids or null. `setupComplete` is true when the active provider has a key and a model and the folder exists. `mode` is `agent` or `plan`. `theme` is `system`, `light`, or `dark`. `folderMissing` is true when a folder path is saved and that path is no longer a directory |
| `flow:settings.save` | `{ folder?, model?, mode?, theme?, provider? }` | settings | Changing `folder` switches to that folder's chat. Changing `folder`, `model`, `mode`, or `provider` is refused with `conflict` while any repo is busy. A `provider` whose adapter is not in this build is refused with `not_ready`. `model` is saved for the provider the patch ends on |
| `flow:key.set` | `{ key, provider? }` | `{}` | `key` is trimmed, then 1 to 500 characters. An omitted `provider` is the active one. Encrypts with `safeStorage`; never returned |
| `flow:key.clear` | `{ provider? }` | `{}` | Renames that provider's key file aside. It does not return the key |
| `flow:folder.pick` | none | `{ folder: string \| null }` | Opens the native dialog in main; `null` on cancel |
| `flow:models.list` | `{ provider? }` | `{ models: { id, label }[] }` | Needs that provider's key. Each catalog id is listed. A variant with one parameter value is also listed as `<id>-<value>`, and a saved alias of that shape is sent to the SDK as the catalog id plus that variant's parameters |
| `flow:repos.list` | none | `{ repos: { name, label, worktree, parent, members?, inPlace?, agent?, agentModel?, state, pendingQuestion, hasHistory }[] }` | `label` is the folder or branch name the menu shows. `worktree` is true for a git worktree chat. `parent` is the workspace repo name, or null. `members` is optional and present only on a group chat: the repo names it covers. A group row has `worktree: true` and `parent: null`. `inPlace` is optional and true for an in-place multi-repo chat. `agent` is an optional boolean, true for an agent chat. `agentModel` is optional: the model saved on that chat's agent, left out when the agent uses the app model or is deleted. The chat header shows it read-only when it is in the models list, and shows the app model otherwise, the same choice `resolveModel` makes on a send. `hasHistory` is true when that chat file has any message. A command with no `provider` means the active one, so every existing call is still valid |
| `flow:worktree.branches` | `{ repo }` | `{ head, branches: { name, checkedOut }[] }` | `repo` may be a workspace repo or a worktree id; both use the parent checkout. `head` is null when HEAD is detached. `checkedOut` is true when any worktree has that branch. `not_ready` when the folder is not a git repo or git is not installed. `invalid_input` when `repo` is a group chat. |
| `flow:worktree.add` | `{ repo, branch, create, base?, reuse? }` | `{ name, label }` | `branch` is trimmed, 1 to 250 characters, and must not start with `-`. `create: true` cuts a new branch from the main checkout's HEAD, unless `base` is `default`, which cuts from the fetched default branch (or from HEAD when there is no `origin`). `base` is `head` or `default`. `reuse: true` reopens an existing idle worktree of that repo and branch. `create: false` checks out an existing local branch. `conflict` when the branch is checked out or already exists. `not_found` when `create` is false and the branch is missing. The id is `wt_` plus 8 hex characters. `invalid_input` when `repo` is a group chat. |
| `flow:worktree.addGroup` | `{ repos, branch }` | `{ name, label }` | `repos` is 2 to 8 different workspace repo names, never `.`. `branch` is trimmed, 1 to 250 characters, and must not start with `-`. Checks every repo first (git repo, `origin`, default branch, branch name free), then fetches `origin/<default>` in each and adds a worktree on the new branch from it. A failure undoes every copy and branch this call made and names the repo in the message. `invalid_input`, `not_found`, `not_ready` (no `origin`), `conflict` (branch exists), `io_error` (fetch failed). The id is `wt_` plus 8 hex characters |
| `flow:worktree.addInPlace` | `{ repos }` | `{ name, label }` | `repos` is 2 to 8 different workspace repo names, never `.`. Starts one in-place chat on those current checkouts. No fetch. The id is `wt_` plus 8 hex characters |
| `flow:worktree.remove` | `{ repo }` | `{}` | `repo` must be a worktree id. Deletes the checkout with `git worktree remove` and no `--force`. `conflict` when the chat is busy or the checkout has uncommitted changes. For a group, every copy is checked first and nothing is removed when any has uncommitted changes, and the message names those repos. The branches stay. On an in-place id, closes the chat and does not touch the repos. `not_found` for a workspace repo |
| `flow:worktree.cleanupScan` | none | `{ candidates: { id, label, hasHistory }[] }` | Lists idle worktrees that are clean and have no commits ahead of their recorded base. Skips in-place records, busy chats, dirty copies, copies with new commits, and HEAD cuts with no stored `base` |
| `flow:worktree.cleanup` | `{ ids }` | `{ removed, kept: { id, reason }[] }` | Removes each listed id through the same path as `flow:worktree.remove`. A worktree that is busy, dirty, ahead, in-place, or unknown is kept, with the reason |
| `flow:chat.send` | `{ repo, text }` | `{ runId, userMessageId, agentMessageId, restored }` | `text` is trimmed, then 1 to 50 000 characters. `not_ready` when setup is incomplete. `conflict` when that repo is not `ready`, and also when 7 other repos are busy, with the message "Seven agents are already running. Stop one before starting another." `not_found` when the repo name is unknown. Returns once the run has started. `restored` is true when resume failed and the prompt included the last 20 text messages, each clipped to 8 000 characters. A rules or skills edit also seeds that transcript, and leaves `restored` false |
| `flow:chat.stop` | `{ repo }` | `{}` | Cancels the run and rejects a pending question |
| `flow:chat.history` | `{ repo }` | `{ messages: Message[], contextTokens: number \| null }` | `contextTokens` is the last turn's prompt size, or `null` when none has been reported, the chat was reset, or a summary completed. A missing or unusable value in an older file is `null` |
| `flow:chat.state` | `{ repo }` | `{ state, runId?, instructionsPending, pendingQuestion? }` | Called on renderer start to resume the view. `runId` is omitted when no run is active. `instructionsPending` is true after a rules, skills, or `AGENTS.md` save until the next send creates a new agent. `pendingQuestion` is `{ questionId, title?, questions }` while a form is open. It is omitted otherwise. A window reload reads it and shows the same form |
| `flow:chat.reset` | `{ repo }` | `{}` | Reset chat: drops `agentId` and messages for this repo or worktree. It does not delete a worktree directory |
| `flow:question.answer` | `{ repo, questionId, answers }` | `{}` | `answers` as below |
| `flow:question.skip` | `{ repo, questionId }` | `{}` | |
| `flow:rules.list` | `{ repo, scope? }` | `RuleSummary[]` | `{ name, description, alwaysApply }`. `scope` is `repo` (the default when omitted) or `workspace` |
| `flow:rules.read` | `{ repo, scope?, name }` | `Rule` | |
| `flow:rules.write` | `{ repo, scope?, name, description, alwaysApply, globs, body, preserveFrontMatter? }` | `Rule` | Creates or overwrites. The New button and the builder Save button use this. An identical file does not set `instructionsPending`. `scope: "workspace"` writes the workspace folder's `.cursor` and marks every repo and worktree dirty. `preserveFrontMatter?: boolean` keeps extra front-matter lines already on the saved file |
| `flow:rules.delete` | `{ repo, scope?, name }` | `{}` | The UI confirms first |
| `flow:skills.list` | `{ repo, scope? }` | `SkillSummary[]` | `{ name, description }`. `scope` is `repo` or `workspace` |
| `flow:skills.read` | `{ repo, scope?, name }` | `Skill` | |
| `flow:skills.write` | `{ repo, scope?, name, description, body, preserveFrontMatter? }` | `Skill` | Creates or overwrites `.cursor/skills/<name>/SKILL.md`. `scope: "workspace"` writes the workspace folder and marks every repo and worktree dirty. `preserveFrontMatter?: boolean` keeps extra front-matter lines already on the saved file |
| `flow:skills.delete` | `{ repo, scope?, name }` | `{}` | Removes the skill folder. The UI confirms first |
| `flow:skills.menu` | `{ chats }` | `{ skills: [{ name, description, from }] }` | `chats` is up to 8 chat or repo names. Empty means the workspace's and the user's skills. An agent chat lists only that agent's skills. No file path is returned. `not_found` for an unknown chat. Main window only |
| `flow:builder.start` | `{ repo, kind, edit? }` | `{ name }` | `kind` is `skill` or `rule`. `name` is `bld_` plus 8 hex characters. Opens a builder chat for that repo. `edit` is `{ name, scope }` and makes the builder change that saved file. Main builds the path, and the window cannot pass one. `not_found` when that file is missing. `invalid_input` when `repo` is already a builder id. `conflict` when four builders are already open |
| `flow:builder.discard` | `{ name }` | `{}` | `name` is a builder id. Stops that chat and deletes its file. Discarding one that is already gone is fine |
| `flow:builder.model` | `{ name, model }` | `{}` | `name` is a builder id. `model` is a model id, 1 to 200 characters. The builder uses it from its next message. Main does not check it against the model list: a model that is not listed falls back to the app model when the message is sent. `conflict` while that builder is running. `not_found` when it is closed |
| `flow:customAgents.list` | none | `{ agents: [{ id, name }] }` | none |
| `flow:customAgents.read` | `{ id }` | the agent: `{ id, name, prompt, model?, picks }` | `not_found` |
| `flow:customAgents.save` | `{ id?, name, prompt, model?, picks }` | the saved agent | `invalid_input`, `not_found`, `conflict` (name in use), `io_error` |
| `flow:customAgents.delete` | `{ id }` | `{}` (also deletes the agent's memory file and its closed chats) | `not_found`, `io_error` |
| `flow:customAgents.skillChoices` | none | `{ skills: [{ source: "project" or "user", name, description }] }` | none |
| `flow:customAgents.skillList` | `{ id }` | `{ skills: [{ name, description }] }` | `not_found` |
| `flow:customAgents.skillRead` | `{ id, name }` | `{ name, description, body }` | `not_found`, `invalid_input` |
| `flow:customAgents.skillWrite` | `{ id, name, description, body }` | the saved skill | `invalid_input`, `not_found`, `conflict` (more than 30 skills), `io_error` |
| `flow:customAgents.skillDelete` | `{ id, name }` | `{}` | `not_found`, `invalid_input` |
| `flow:customAgents.start` | `{ id }` | `{ name, label }` (the new chat's id and row label) | `not_found`, `not_ready` |
| `flow:customAgents.closeChat` | `{ repo }` | `{}` (hides the row, keeps the conversation; deletes it when the agent no longer exists) | `invalid_input`, `not_found`, `conflict` (the chat is running) |
| `flow:customAgents.reopenChat` | `{ repo }` | `{ name, label }` | `invalid_input`, `not_found` |
| `flow:customAgents.deleteChat` | `{ repo }` | `{}` (closed chats only) | `invalid_input`, `not_found`, `conflict` (the chat is still in the menu) |
| `flow:customAgents.chats` | `{ id }` | `{ chats: [{ name, label, closed, startedAt, lastAt, messageCount, firstMessage }] }`, newest first, at most 25 | `not_found` |
| `flow:customAgents.memoryRead` | `{ id }` | `{ text }` | `not_found` |
| `flow:customAgents.memoryWrite` | `{ id, text }` (at most 50 000 characters) | `{ text }` | `invalid_input`, `not_found`, `io_error` |
| `flow:implement.get` | none | `{ config, notices }` | `config` is `{ target, skill, template, runIn }`. `runIn` is `current` or `worktree`, defaulting to `current`. `target` is `{ kind: "repo", folder }` or `{ kind: "agent", id }`. `skill` is `{ source, name }` or null. The returned config is reconciled with the agents, skills, and repos that exist now. `notices` names a gone agent, folder, or skill |
| `flow:implement.save` | `{ target, skill, template, runIn }` | `{ config, notices }` | Same shape as `get`. `runIn` is `current` or `worktree`, defaulting to `current`. `invalid_input` when the config would be reconciled (a gone agent, folder, or skill) or the template is over 10 000 characters |
| `flow:jira.status` | none | `{ email, site, tokenSet }` | `email` and `site` are null until saved. `site` is an origin such as `https://acme.atlassian.net`. `tokenSet` is a boolean. The token is never returned |
| `flow:jira.save` | `{ email, site, token? }` | status | `email` is trimmed, 3 to 200 characters, and must contain `@`. `site` is trimmed, 1 to 200 characters, then checked: `https`, host `<name>.atlassian.net`, no port, no user info. A path is dropped. `token`, when present, is trimmed, then 1 to 500 characters. Omitted `token` keeps the stored one. `not_ready` when no token is stored and none was sent. `invalid_input` for a bad site. `io_error` when this Mac cannot encrypt |
| `flow:jira.clear` | none | status | Writes an empty record over `jira.bin`. Email, site, and token are gone |
| `flow:jira.issues` | `{ pageToken? }` | `{ issues: { key, summary, status, type, project, updated }[], nextPageToken? }` | Issues assigned to the account whose status category is not Done, newest update first, 50 per page. `pageToken` is Jira's opaque `nextPageToken`, sent back only to turn the page. `not_ready` when email, site, or token is missing. `auth` on HTTP 401 or 403, and the saved token is kept. `not_found` on HTTP 404 |
| `flow:jira.open` | `{ key }` | `{}` | `key` must match `^[A-Z][A-Z0-9_]{1,49}-[0-9]{1,9}$`. Main opens `https://<site>.atlassian.net/browse/<key>` in the system browser. The window cannot pass a URL |
| `flow:jira.ticket` | `{ key }` | ticket text | Full issue for the Implement prompt: key, title, status, type, priority, assignee, labels, description, the last 20 comments, and subtasks. Description and comments are ADF converted to markdown. `invalid_input` for a bad key. `not_ready` when email, site, or token is missing. `not_found` on HTTP 404. The token is never returned |
| `flow:clickup.status` | none | `{ tokenSet, userName, workspaces: { id, name }[], workspaceId }` | `userName` is null until a token is saved. `workspaceId` is null until one is chosen. The token is never returned |
| `flow:clickup.saveToken` | `{ token }` | status | `token` is trimmed, 1 to 500 characters, and must match `^pk_[A-Za-z0-9_]{6,200}$`. Main checks it with `GET /user` and `GET /team` first. One workspace is chosen automatically. Several keep the earlier choice when it is still listed, and otherwise leave it empty. `auth` on HTTP 401 or 403, and nothing is written. `not_found` when the token sees no workspace. `io_error` when this Mac cannot encrypt, before any request |
| `flow:clickup.clear` | none | status | Writes an empty record over `clickup.bin`. Token, user, and workspaces are gone |
| `flow:clickup.selectWorkspace` | `{ id }` | status | `id` must be one of the saved workspaces. `invalid_input` otherwise. `not_ready` when no token is saved |
| `flow:clickup.tasks` | `{ page? }` | `{ tasks: { id, name, status, statusCategory, list, updated }[], nextPage? }` | Tasks assigned to the account in the chosen workspace, newest update first, 100 per page, with `done` and `closed` status types dropped, except a task whose status is named `qa passed`. `page` is a string of 1 or 2 digits and starts at `"0"`. `nextPage` is the next page number, absent on the last page. `statusCategory` is `To Do` for status type `open`, `In Progress` for any other type, and empty when ClickUp omits it. `not_ready` when the token or the workspace is missing. `auth` on HTTP 401 or 403, and the saved token is kept. `not_found` on HTTP 404 |
| `flow:clickup.open` | `{ id }` | `{}` | `id` must match `^[A-Za-z0-9]{3,40}$`. Main opens `https://app.clickup.com/t/<id>` in the system browser. The window cannot pass a URL |
| `flow:clickup.ticket` | `{ id }` | ticket text | Full task for the Implement prompt: markdown description, subtasks, and the last 20 comments. A comments request that fails still returns the task, with no comments. `invalid_input` for a bad id. `not_ready` when the token or the workspace is missing. The token is never returned |
| `flow:github.status` | none | `{ repos: { tokenSet, login, selected }, projects: { tokenSet, login, selected }, reviewsDir }` | `selected` for repos is `string[]` of `owner/name`. For projects it is `{ id, title }[]`. `login` is null until the token is saved. `reviewsDir` is the picked reviews folder, or null for the default. A token is never returned |
| `flow:github.saveRepoToken` | `{ token }` | status | `token` is trimmed, then 1 to 500 characters. Main checks it with `GET /user` first. `auth` on HTTP 401, or on 403 that is not a rate limit, and nothing is saved. `io_error` when this Mac cannot encrypt. Keeps the picked repos |
| `flow:github.clearRepoToken` | none | status | Removes the repos token, its login, and the picked repos |
| `flow:github.saveProjectToken` | `{ token }` | status | Same input as `saveRepoToken`. Main checks it with a GraphQL `viewer { login }` query |
| `flow:github.clearProjectToken` | none | status | Removes the Projects token, its login, and the picked projects |
| `flow:github.repos` | none | `{ repos: { fullName, private, archived }[], truncated }` | `GET /user/repos`, 100 per page, at most 10 pages, `Link` followed only on `api.github.com`. `truncated` is true when more pages remain. `not_ready` without the repos token |
| `flow:github.selectRepos` | `{ repos }` | status | `repos` is at most 30 names matching `^[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}$`, with the name part not `.` or `..`. Duplicates are dropped. `not_ready` without the repos token |
| `flow:github.prs` | `{ repo }` | `{ prs: { number, title, author, headRefName, baseRefName, isDraft, updatedAt, review, approvedByYou, ci, hasReview, verdict }[], total, checkout }` | One GraphQL call: the 50 most recently updated open pull requests of a picked repo. `review` is `approved`, `changes`, `required`, or null. `approvedByYou` is true when the signed-in user's latest review is an approval. `ci` is `passing`, `failing`, `pending`, or null. `hasReview` is true when `<number>.md` is saved in that checkout's review folder (`<reviews folder>/<repo>/gh`). `verdict` is `yes` or `no` when that file's first lines have a `## Verdict` section whose next word is `Yes` or `No`, and null otherwise. `checkout` is the workspace repo name (`.` or a child folder) whose `origin` is this repo, or null when the workspace has no such checkout; it is the `repo` the window passes to `flow:chat.send` for a Review. `invalid_input` for a repo that is not picked. `not_found` when the token cannot see the repo. `auth` for a rejected token or a missing scope |
| `flow:github.projects` | none | `{ projects: { id, title }[] }` | The open personal projects of the signed-in user (`viewer.projectsV2`, first 50). `not_ready` without the Projects token |
| `flow:github.selectProjects` | `{ projects }` | status | At most 10 `{ id, title }`. `id` must match `^PVT_[A-Za-z0-9_-]+$`. `not_ready` without the Projects token |
| `flow:github.projectItems` | `{ projectId, cursor? }` | `{ items: { id, kind, repo, number, title, status }[], nextCursor? }` | Items of a picked project. Closed or merged issues and pull requests, and items whose Status is done, closed, completed, or shipped, are dropped. Drafts are kept (`kind` `draft`, `repo` and `number` null). Main reads up to 4 pages of 50, until 25 items are kept. `cursor` is GitHub's opaque `endCursor`, sent back only to turn the page. `invalid_input` for a project that is not picked. `not_found` when GitHub has no such project for the token |
| `flow:github.open` | `{ repo, kind, number }` | `{}` | `kind` is `pr` or `issue`. Main opens `https://github.com/<repo>/pull/<n>` or `/issues/<n>` in the system browser. `not_ready` when no GitHub token is saved. The window cannot pass a URL |
| `flow:github.ticket` | `{ repo, kind, number }` | ticket text | Full issue or pull request for the Implement prompt: title, body, state, labels, assignees, and the last 20 comments. Uses the repos token when it is saved, otherwise the Projects token. `not_ready` when neither token is saved. `not_found` when GitHub has no such item for the token. A token is never returned |
| `flow:github.openReview` | `{ repo, number }` | `{}` | Main opens `<reviews folder>/<repo>/gh/<number>.md` in the markdown preview. The file must be a regular file inside that folder (a symlink that leaves it is refused). `invalid_input` for a repo that is not picked. `not_found` when there is no saved review or no workspace checkout. The window cannot pass a path |
| `flow:github.reviewReady` | `{ repo, number }` | `{ ready, verdict }` | `ready` is true when the review is saved, by the same check as `hasReview`. `verdict` is `yes`, `no`, or null from the `## Verdict` line at the start of that file. It reads the disk only and makes no GitHub request, so the card can poll it every 2 seconds while a review runs. `invalid_input` for a repo that is not picked |
| `flow:github.openTokenPage` | `{ kind }` | `{}` | `kind` is `repos` or `projects`. Main opens a fixed GitHub "new token" URL with the scope (`repo` or `read:project`) and a note filled in. Works before any token is saved. The window cannot pass a URL |
| `flow:github.pickReviewsDir` | none | same as `flow:github.status` | Main opens a native folder dialog and saves the choice. A closed dialog returns the status unchanged. `io_error` when the setting cannot be saved. The window cannot pass a path. Main window only |
| `flow:github.resetReviewsDir` | none | same as `flow:github.status` | Goes back to the default folder. `io_error` when the setting cannot be saved. Main window only |
| `flow:cursor.open` | `{ repo, target }` | `{}` | `target` is `agent` or `editor`. Main resolves `repo` to its real path and launches the installed Cursor app: `--glass` for `agent`, `--classic` for `editor`. `not_ready` when no folder is chosen or the folder is missing. `not_found` when the repo is unknown, when Cursor.app is not in `/Applications` or the home `Applications` folder, or when the process fails to start. The window cannot pass a path. The Mango agent is not stopped |
| `flow:cursor.openFile` | `{ repo, path, line?, col? }` | `{}` | `path` is 1 to 1 024 characters with no NUL, as written in the chat: relative, or absolute. Main tries it from the workspace folder first and then from the chat's repo. A worktree id resolves to that chat's checkout, and a file inside that checkout may open. Requires a real regular file inside one repo of the workspace or that worktree checkout, and launches the installed Cursor app with `--goto <file>:<line>:<col>` (line and column default to 1). `line` and `col` are integers of 1 or more. `not_found` when no such file exists, the repo is unknown, or Cursor is not installed, `not_allowed` when the real path is not inside one repo of the workspace or is not a regular file. Main window only. The window cannot get a path back |
| `flow:markdown.open` | `{ repo, path }` | `{}` | `path` is 1 to 1 024 characters with no NUL, as written in the chat: relative, or absolute. Main tries it from the workspace folder first and then from the chat's repo. A worktree id resolves to that chat's checkout, and a file inside that checkout may open. Requires a real path inside one repo of the workspace, that worktree checkout, or the review folder of one of them. The preview opens on the repo that owns the file, on that file's repo-relative path. `not_found` when no such file exists or the repo is unknown, `not_allowed` when the real path is not inside one repo of the workspace or the file is not a regular `.md` file, `invalid_input` when the file is over 1 000 000 bytes. Main window only. The window cannot get a path back |
| `flow:markdown.read` | `{ repo, path, from? }` | `{ text, relativePath }` | `path` is 1 to 1 024 characters with no NUL. Main resolves it inside that repo or its review folder. `from` is the `relativePath` of the file that holds the link; a relative `path` is tried from `from`'s folder first, then from the repo root. `not_found` when no such file exists or the repo is unknown, `not_allowed` when the real path is outside both folders or the file is not a regular `.md` file, `invalid_input` when the file is over 1 000 000 bytes. `text` is UTF-8; a file with a NUL byte is `not_allowed`. `relativePath` has `/` separators and is never absolute; for a file in the review folder it starts with `..`. Callable from the main window and the preview window |

`AGENTS.md` is not a rule or a skill. `flow:agentsmd.read` takes `{ repo }` and returns `{ body }`. `flow:agentsmd.write` takes `{ repo, body }` of at most 200 000 characters and returns `{ body }`. An empty body writes an empty file.

A custom agent chat can also call `run_repo`, `run_group`, `remove_worktree`, `remove_group`, and `clear_repo_chat`. `run_repo` uses `flow:chat.send` on the named repo, or makes a worktree when `branch` is set. `run_group` without `branch` does what `flow:worktree.addInPlace` and `flow:chat.send` do, in main. With `branch`, it does what `flow:worktree.addGroup` and `flow:chat.send` do. `remove_worktree`, `remove_group`, and `clear_repo_chat` do what `flow:worktree.remove` and `flow:chat.reset` do, in main. Every chat except a builder can call `ask_agent`, which opens a new agent chat and sends into it. None of these is a new command. What the tools do is [custom-tools.md](custom-tools.md).

### Question answers

```typescript
type Answers = Record<string /* questionId */, { selected: string[] /* optionIds */; other?: string }>;
```

`other` is set when the user types into the "Other" field; `selected` may then be empty.

## Events

All events arrive on `flow:event` with a `type` discriminator. Every event includes `repo`. Every event except `chat.opened`, `chat.removed`, and `builder.draft` also includes a `runId`. The preload drops a payload that does not match `EventSchema`. The renderer applies a chat or question event to that repo's slice, and still drops a non-`chat.state` event whose `runId` is not that slice's active run, except `chat.context`, which is applied even when that run is already sealed. A `side.*` event is kept beside that slice, not in it, and is not saved. A `side.delta` or `side.tool` whose `runId` is not the open side watch is dropped.

| `type` | Payload | Meaning |
|--------|---------|---------|
| `chat.state` | `{ state }` | The state machine changed |
| `chat.delta` | `{ messageId, text }` | Append `text` to the agent message |
| `chat.tool` | `{ toolCallId, name, status: "running" \| "ok" \| "error", summary, offset?, plan?, truncated?, subagent? }` | A tool line; the same id updates its status. `summary` is one short line built from the call's arguments (a path relative to the repo, a command, or a search pattern); it is empty when the arguments have no known key. The `ask_user_question` call has no tool line, because its question card is shown instead. A `task` call is drawn as a subagent card. `subagent` carries `description` (at most 200 characters), `model`, and `activity` (the latest nested tool, at most 160 characters). An activity update may repeat the same id with only `activity` set; the window keeps the description it already has. `offset` is the number of characters of the agent message that existed when this call first appeared; later events for the same id repeat it. The window uses it to show text, tool calls, and cards in the order they happened. `plan` is the `createPlan` markdown, at most 200000 characters. `truncated` is true when that text was cut |
| `chat.done` | `{ messageId, stopReason: "end" \| "stopped" }` | The run finished |
| `chat.error` | `{ code, message, retryable }` | The run failed. The state returns to `ready`, or to `needsSetup` when setup is no longer complete |
| `chat.context` | `{ inputTokens: number \| null }` | The context still in use for this repo. `inputTokens` is the last turn's prompt tokens. `null` means the glass is full: no report yet, a reset, or a completed summary. The window shows the percent still free against a fixed 200 000 token window |
| `question.asked` | `{ questionId, title?, questions: Question[], offset? }` | Show the form. `offset` is the number of characters of the agent message that existed when the question was asked, so the form sits under the text written before it |
| `question.closed` | `{ questionId, reason: "answered" \| "skipped" \| "cancelled" }` | Disable the form |
| `side.started` | `{ role: "review" \| "architect" }` | A reviewer or architect started. The window adds a temporary left-menu row for that repo. The chat slice is unchanged |
| `side.delta` | `{ text }` | Append `text` to that side thread's agent message. Not saved, and not applied to the chat slice |
| `side.tool` | `{ toolCallId, name, status, summary, offset?, plan?, truncated?, subagent? }` | A tool line on the side thread. Same fields as `chat.tool`. Not saved |
| `side.ended` | `{ reason: "end" \| "stopped" \| "error", message? }` | The side agent finished. The row leaves. If that thread is on screen, the window shows the parent chat. The transcript is dropped |
| `chat.opened` | `{ repo }` | `repo` is the id of a chat that `ask_agent` or `run_group` just made. The window reloads `flow:repos.list`. It does not change the view |
| `chat.removed` | `{ repo }` | `repo` is a group that `remove_group` removed, a repo whose chat `clear_repo_chat` erased, or the single worktree id that `remove_worktree` removed. The window empties that chat, reloads `flow:repos.list`, and returns to New chat if that chat was open |
| `builder.draft` | `{ draft }` | `repo` is the builder chat id (`bld_xxxxxxxx`). `draft` is the proposed skill (`kind`, `name`, `description`, `body`) or rule (`kind`, `name`, `description`, `alwaysApply`, `globs`, `body`). Nothing is written. The editor shows it in the preview. A draft whose chat is already gone is ignored. This event has no `runId` |

```typescript
type Question = {
  id: string; // 1 to 80 characters
  prompt: string; // 1 to 2 000 characters
  options: { id: string; label: string }[]; // 1 to 20 options; each label is 1 to 500 characters
  allow_multiple?: boolean;
};
```

A tool call has 1 to 8 questions. `title`, when present, is 1 to 200 characters. Duplicate question ids, or duplicate option ids inside one question, are rejected before a form is shown. The tool then gets an error result and the chat stays in `streaming`.

## Domain types

A rule or skill name is one path segment matching `^[a-z0-9][a-z0-9-_]{0,63}$`. Description is at most 4 000 characters, globs at most 1 000, and a body at most 200 000. A name that fails the pattern returns `invalid_input`, because the command schema rejects it before the file service runs. A file that is a symlink returns `not_allowed`. A directory symlink for `.cursor`, `rules`, or `skills` is followed when its real path stays inside the folder, and returns `not_allowed` when it does not. A skill folder that is itself a symlink returns `not_allowed` on read and delete. A path that resolves outside the folder returns `not_allowed`.

```typescript
type RuleSummary = { name: string; description: string; alwaysApply: boolean };
type Rule = RuleSummary & { globs: string; body: string };
type SkillSummary = { name: string; description: string };
type Skill = SkillSummary & { body: string };

type Message =
  | { id: string; role: "user"; text: string; at: string }
  | { id: string; role: "agent"; text: string; at: string; status: "done" | "stopped" | "interrupted" | "error" }
  | { id: string; role: "tool"; name: string; summary: string; status: "ok" | "error"; at: string; offset?: number; plan?: string; truncated?: boolean }
  | { id: string; role: "question"; questionId: string; title?: string; questions: Question[]; answers: Answers | null; skipped: boolean; at: string; offset?: number };
```

An agent message with `status: "interrupted"` is one that was streaming when the app quit or crashed; see [session-and-questions.md](session-and-questions.md).

## Preload surface

```typescript
window.flow = {
  invoke: <C extends CommandChannel>(channel: C, input: Input<C>) => Promise<Result<Output<C>>>,
  onEvent: (listener: (event: FlowEvent) => void) => () => void, // returns unsubscribe
};
```

`invoke` rejects any channel not in the catalog before it reaches `ipcRenderer`. `onEvent` registers one listener on `flow:event`, parses the payload with `EventSchema`, and never exposes the raw event object. A payload that fails the schema is dropped.
