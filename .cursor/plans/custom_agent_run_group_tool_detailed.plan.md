---
name: Custom agent run_group, remove_group and clear_repo_chat tools (detailed)
overview: "Detailed implementation plan for three tools on custom agent chats. run_group makes a multi-repo group worktree on a new branch, sends the task to the group agent, waits, and returns its reply with the group id. remove_group removes a group that run_group made. clear_repo_chat erases a repo chat that the agent sent work to. Ownership of those groups and repo chats is saved, so the remove tools still work after a restart. Tool rows show the arguments. A new chat.removed event keeps the window in step. High-level plan: ~/.cursor/plans/custom_agent_run_group_tool_0e27383c.plan.md"
todos:
  - id: tools
    content: "Step 1: custom-tools.ts - RunGroup, RemoveGroup, ClearRepoChat, three Delegates members, run_group (hand-written validation), remove_group and clear_repo_chat (delegateTool)"
    status: completed
  - id: max
    content: "Step 2: addWorktreeGroup refuses more than GROUP_MAX_REPOS; worktree records can carry fromAgent"
    status: completed
  - id: manager
    content: "Step 3: session-manager.ts - runGroupChat, removeGroupChat, clearRepoChat, persisted ownership, wiring for agent chats only"
    status: completed
  - id: event
    content: "Step 4: chat.removed event in ipc.ts, state.ts, and use-session.ts so the window drops the row and leaves the chat"
    status: completed
  - id: prompt
    content: "Step 5: agent-prompt.ts prompt lines, and tool-row details for the new tools in tool-summary.ts and stream.ts"
    status: completed
  - id: tests
    content: "Step 6: tests in custom-agents-check.ts, worktree-check.ts, and tool-summary-check.ts"
    status: completed
  - id: docs
    content: "Step 7: custom-tools.md, decisions.md (D-31), worktrees.md, ipc-contract.md, ai-service.md, architecture.md, session-and-questions.md, README.md"
    status: completed
isProject: false
---

# Custom agent run_group, remove_group and clear_repo_chat tools (detailed)

## How it works

A custom agent can already send work to one repo with `run_repo`. This change gives it three more tools:

- `run_group` starts one chat on two or more repos together, on a new branch, and waits for its reply.
- `remove_group` removes a group that `run_group` made.
- `clear_repo_chat` erases the conversation of a repo chat that the agent sent work to.

The user can still open any of these chats and keep talking to them. The tools never close a chat on their own. A chat is removed only when the agent calls a remove tool, which the prompt tells it to do only when the user or its instructions ask for clean-up.

### Start a group from an agent

1. The custom agent calls `run_group` with `repos`, `branch`, and `prompt`.
2. The tool checks the three arguments and hands them to Mango.
3. Mango checks the task text and the cap of 7 running chats. If the cap is reached it stops here, before any copy is made.
4. Mango makes the group: it checks every repo, fetches `origin`, and adds one git worktree per repo on the new branch. If any repo fails, everything it made is removed and the agent gets an error that names the repo.
5. The new row appears in the left menu. The window is told to reload the list.
6. Mango sends the task into the group chat and waits for that run to finish.
7. The result goes back to the agent: a first line with the group id and label, then the group agent's reply, clipped at 20 000 characters. The group row stays in the left menu.

If a step after the group exists fails (the send is refused, or the run ends in an error), the error says `Group chat wt_... was made and stays open:` and then the reason. The group is never removed because of a failure.

```mermaid
sequenceDiagram
    participant Agent as Custom agent chat
    participant Tool as run_group tool
    participant Main as session-manager
    participant Group as Group chat
    participant Window as Left menu
    Agent->>Tool: repos, branch, prompt
    Tool->>Main: runGroupChat
    Main->>Main: Check the 7-chat cap
    Main->>Main: addWorktreeGroup (preflight, fetch, worktrees, record)
    alt a repo fails
        Main-->>Agent: Error naming the repo. Nothing left behind
    else all copies made
        Main->>Window: chat.opened, the list reloads
        Main->>Group: send the prompt
        Group-->>Main: run settles
        Main-->>Agent: group id, then the group agent's reply
    end
```

### Remove a group

1. The agent calls `remove_group` with the group id from the `run_group` result.
2. Mango refuses unless `run_group` made that group. That mark is saved on the worktree record, so it still holds after a restart. A group the user started is never touched.
3. Mango runs the same remove as the Remove button. It refuses while the group agent is running, and it refuses when any repo copy has uncommitted changes. A refusal removes nothing and names the repos.
4. Otherwise each copy and the group folder are removed. The branches and their commits stay in every repo.
5. The window is told the group is gone. The row leaves the menu. If the user was looking at that chat, the window goes back to New chat.

A group agent usually leaves uncommitted changes, so the first `remove_group` is often refused. The agent can ask the group agent to commit, or leave the group for the user.

```mermaid
flowchart TD
    Call["remove_group group"] --> Mine{"Made by run_group?"}
    Mine -->|no| NotFound["Error: not removed"]
    Mine -->|yes| Busy{"Group agent running?"}
    Busy -->|yes| Wait["Error: wait for the current message"]
    Busy -->|no| Dirty{"Any copy has uncommitted changes?"}
    Dirty -->|yes| Names["Error naming the repos. Nothing removed"]
    Dirty -->|no| Remove["Remove copies and group folder. Branches stay"]
    Remove --> Event["chat.removed: row leaves the menu"]
```

### Clear a repo chat

1. The agent calls `clear_repo_chat` with a repo folder name.
2. Mango refuses unless an agent chat sent work to that repo with `run_repo` in this workspace. That mark is saved, so it still holds after a restart. A group id or an agent chat id is never accepted.
3. Mango does what Remove does on a repo row: it refuses while the chat is running, and otherwise erases the conversation. The repo's files and branches are not touched.
4. The window is told. The row leaves the menu, and the open chat is emptied.

This erases every message in that chat, including ones the user wrote there. That is why the tool description and the prompt say to use it only when told.

### What the group agent sees

The group agent is a normal worktree chat. It gets the usual repo prompt plus the group lines (the folder of each repo, the branch, and the base). It does not get the custom agent's own prompt and it does not see the custom agent's conversation. That is why the task has to carry everything.

## Overview

Add three tools to custom agent chats only, next to `run_repo`. A repo chat, a worktree chat, and a builder chat do not get them.

In scope:

- `run_group`, `remove_group`, and `clear_repo_chat` in `custom-tools.ts`.
- `runGroupChat`, `removeGroupChat`, and `clearRepoChat` in `session-manager.ts`, built from `addWorktreeGroup`, `removeWorktree`, `reset`, `send`, and the `whenSettled` path that `runRepoChat` and `runAgentChat` use.
- Saved ownership so a remove tool can touch only what an agent tool made or reached: optional `fromAgent: true` on a group record in `worktrees.json`, and `userData/agent-repos.json` for repos `run_repo` reached from an agent chat, keyed by workspace folder and repo name.
- A maximum of 8 repos, enforced in main.
- A new `chat.removed` event and the window code that handles it.
- Tool-row details: `run_group` shows the repos and the branch, `remove_group` shows the group id, `clear_repo_chat` and `run_repo` show the repo name. The prompt text stays off the row.
- Prompt lines, tests, and documentation.

Out of scope:

- A follow-up message into a group that already exists.
- Adding repos to a group.
- A base branch other than each repo's default branch.
- Deleting branches. They always stay.
- Removing a group the user started, or a single worktree.
- Closing or deleting a custom agent chat.
- Asking the user to confirm an agent-driven remove. The prompt and the refusals are the guard.
- A fixed title for the tool rows. The row keeps the tool name; only the detail line shows the arguments.

## Pros / Cons

Pros:

- Almost nothing new for the group itself: validation, preflight, fetch, rollback, remove, and the record already live in `addWorktreeGroup` and `removeWorktree`.
- The remove tools reuse the window's own Remove paths, so they inherit the safety: no `--force`, no recursive delete, a dirty copy refuses the whole remove, a running chat refuses.
- The agent can only remove what its own tools made or reached. It cannot touch groups or chats that the user started.
- Ownership is saved, so `remove_group` and `clear_repo_chat` still work after a restart.
- One group counts once toward the 7-chat cap, and the cap is checked before any copy is made.
- The tool rows show the repos, the branch, the group id, or the repo name, so a running call is readable in the chat.

Cons:

- Needs the network and an `origin` in every repo. It fails closed.
- The agent picks the branch name. A reused name fails with `conflict`.
- `clear_repo_chat` erases history the user may have written. The guard (only repos an agent chat ran with `run_repo`) limits the reach, but it cannot tell whose messages are in the chat.
- A group agent usually has uncommitted changes, so `remove_group` often refuses. The agent has to ask for a commit first, or leave the group.
- A new event and a small amount of window code, because main now removes rows the window did not ask to remove.
- One new file, `agent-repos.json`, and one optional field on a group record.

Rejected:

- Auto-removing the group when the `run_group` call ends. It would delete work the user has not reviewed.
- Letting `remove_group` take any group id. A user's group could be removed by a wrong id.
- Letting a tool message an existing group. It needs a way to name a group and rules for a busy group. That is a bigger change.
- Naming the second tool `remove_repo`. It sounds like deleting a repo from disk. `clear_repo_chat` says what it does.
- A tool that removes a single repo chat row without erasing it. The row leaves the menu only when the chat is empty (see `sidebarRows`), so removing and clearing are the same thing.
- Keeping ownership only in memory. After a restart the agent could not clean up a group it had made.
- Asking the user to confirm every agent-driven remove. The prompt already says to remove only when told, and a running or dirty chat still refuses.

## Pseudocode

```text
run_group tool, execute(args):
  repos  = args.repos if it is an array, each item trimmed; else []
  branch = args.branch trimmed, or ""
  prompt = args.prompt trimmed, or ""
  if repos is empty, or any repo is "", or branch is "", or prompt is "":
      return tool error "Pass repos, branch, and prompt."
  try:    return await runGroup(repos, branch, prompt)
  catch:  tool error (Cancelled -> "The group chat was stopped", else the message clipped at 400)

remove_group, clear_repo_chat tool: one trimmed string argument, delegateTool, same error handling.

addWorktreeGroup(names, branch, fromAgent):  // existing, two new bits
  refuse when the app is closing
  refuse when fewer than 2 names, or a duplicate
  refuse when more than 8 names           // new
  ... unchanged: preflight, fetch, worktrees
  record.fromAgent = true when fromAgent  // new, saved in worktrees.json
  rollback unchanged

runGroupChat(callerName, repos, branch, prompt):
  text = prompt trimmed
  refuse when text is empty, or longer than DELEGATE_PROMPT_MAX
  refuse when busyCount() >= MAX_BUSY_REPOS   // conflict, before anything is created
  made = await addWorktreeGroup(repos, branch trimmed, true)   // throws with the repo name
  emit chat.opened for made.name
  calledBy[made.name] = callerName
  try:
      started = await send(made.name, text)
      session = sessions[made.name]; if none: not_ready "That chat is gone"
      reply = settledReply(await session.whenSettled(started.runId), "repo")
      return "Group chat <id> (<label>).\n\n" + reply
  catch error:
      failure = asSession(error)
      throw same code with "Group chat <id> was made and stays open: " + failure.message
  finally:
      if calledBy[made.name] == callerName: delete it
      // the group is NOT removed

removeGroupChat(group):
  id = group trimmed
  record = worktrees.get(id)
  if none: not_found "That group is already gone."
  if record.fromAgent is not true: not_found "run_group did not make that group..."
  await removeWorktree(id)                // busy or dirty -> conflict, nothing removed
  emit chat.removed for id
  return "Group chat <id> removed. The branch <branch> and its commits stay in each repo."

clearRepoChat(repo):
  record = workspaceRepo(repo trimmed)    // a wt_ or agc_ id is not in the list: not_found
  if agentRepos does not have (workspaceRoot, record.name):
      not_found "You have not sent work to <repo> with run_repo..."
  await reset(record.name)                // busy -> conflict, otherwise erase the conversation
  agentRepos.remove(workspaceRoot, record.name)
  emit chat.removed for record.name
  return "The <repo> chat was cleared. Its files and branches are unchanged."

runRepoChat(...):                          // existing, one new line
  after send is accepted and the caller is a chat:
      agentRepos.add(workspaceRoot, record.name)

window, on chat.removed(repo):
  leave = shouldLeaveAfterReset(state, repo)      // read before the list changes
  invalidate pending loads for repo
  if repo is not a worktree id: dispatch reset-chat (empty the slice)
  reload the repo list
  if leave: open New chat
```

## Current State Analysis

Exists:

- ✅ `addWorktreeGroup(names, branch)` in `src/main/chat/session-manager.ts`. It checks the minimum (`GROUP_MIN_REPOS`) and duplicates, runs `preflightFromDefault` per repo, fetches and creates the copies, rolls back with `undoGroup`, and saves the record. It does not check a maximum, and the record has no owner field.
- ✅ `RecordSchema` in `src/main/store/worktree-store.ts`. Extra fields fail the schema, so a new field must be optional or old `worktrees.json` files are treated as corrupt.
- ✅ `toolDetail` and `proposalLabel` in `src/main/chat/tool-summary.ts`, used by `emitMessage` in `stream.ts`. `KEYS` does not include `repos`, `branch`, `group`, or `repo`, and `repos` is an array, so those calls currently show an empty detail.
- ✅ Stores write with `writeAtomic`. A file that does not parse is renamed aside and the empty value is used.
- ✅ `removeWorktree(name)` and `removeGroup(record)` in the same file. They refuse while busy, scan every copy for uncommitted changes first, never use `--force`, and keep the branches.
- ✅ `reset(name)` in the same file, used by `flow:chat.reset`. With a live session it calls `session.reset()`, which refuses while busy. Without one it writes an empty chat file.
- ✅ `runRepoChat` and `runAgentChat`. They validate and clip the text (`DELEGATE_PROMPT_MAX`), set `calledBy`, call `send`, wait on `session.whenSettled(started.runId)`, and clear `calledBy` in `finally`. `runAgentChat` emits `chat.opened`.
- ✅ `settledReply(settled, what)` clips at 20 000 characters. It says "repo chat" for `"repo"`, which reads fine for a group.
- ✅ `Delegates` and `customTools` in `src/main/chat/custom-tools.ts`. A tool for some chats is an optional member of `Delegates`, spread in only when passed. `delegateTool` handles string arguments. `toolFailure` turns an error into a tool error.
- ✅ `sessionFor` passes `runRepo` only when `isAgentChatId(name)`.
- ✅ `buildAgentPrompt` in `src/main/chat/agent-prompt.ts` has `RUN_REPO` and `ASK_AGENT` lines.
- ✅ `GROUP_MIN_REPOS`, `GROUP_MAX_REPOS` (8), `MAX_BUSY_REPOS` (7), `BUSY_CAP_MESSAGE`, and `DELEGATE_PROMPT_MAX` in `src/shared/ipc.ts`, and the `chat.opened` event, which the window handles by reloading the list (`use-session.ts`).
- ✅ The window's own Remove: `resetChat` in `use-chat.ts` (calls `prepareReset`, `flow:chat.reset`, the `reset-chat` action, and `shouldLeaveAfterReset`) and `leaveRow` for a worktree.
- ✅ Test helpers: `askManager` and `scriptedAgents` in `scripts/custom-agents-check.ts`, and `seed`, `advanceOrigin`, and `makeManager` in `scripts/worktree-check.ts` (real git with a bare `origin`).

Missing:

- ✅ The three tools and their `Delegates` members. COMPLETED in Step 1.
- ✅ A maximum on the number of repos in main. Today only the window and the IPC schema limit it, so a tool call could pass 9 or more. COMPLETED in Step 2.
- ✅ `runGroupChat`, `removeGroupChat`, `clearRepoChat`, saved group ownership (`fromAgent`), and the saved repo list (`agent-repos.json`). COMPLETED in Step 3.
- ✅ A `chat.removed` event. Main removes a row today only when the window asked for it. The window has no way to learn that main removed one. COMPLETED in Step 4.
- ✅ Prompt lines for the new tools. COMPLETED in Step 5.
- ✅ Tool-row details for `run_group`, `remove_group`, `clear_repo_chat`, and `run_repo`. COMPLETED in Step 5.
- ✅ Tests. COMPLETED in Step 6.
- ✅ Documentation including decision D-31. COMPLETED in Step 7.

## Implementation Steps

### ✅ Step 1: Add the tools

Landed: `RunGroup`, `RemoveGroup`, `ClearRepoChat`, the three `Delegates` members, and `run_group` / `remove_group` / `clear_repo_chat` in `custom-tools.ts`. Tools stay off the map until their callbacks are passed; a builder still gets only the question tool and `propose_instruction`.

**File**: `src/main/chat/custom-tools.ts`

**Changes**:

- Add the `RunGroup`, `RemoveGroup`, and `ClearRepoChat` types and the three `Delegates` members.
- Add descriptions and schemas.
- Add `groupTool`, which validates by hand because `delegateTool` handles only string arguments. Add `removeGroupTool` and `clearRepoTool` with `delegateTool`.
- Register them in `customTools` after `run_repo`. The builder early return stays as it is, so a builder never gets them.

**Code Location**: the type block near line 28, the constants after `REPO_INPUT_SCHEMA` (around line 125), the return of `customTools` (around line 161), and new functions after `repoTool` (around line 255).

**Example Implementation**:

```typescript
// Next to RunRepo and RunAgent.
export type RunGroup = (
  repos: string[],
  branch: string,
  prompt: string,
) => Promise<string>;
export type RemoveGroup = (group: string) => Promise<string>;
export type ClearRepoChat = (repo: string) => Promise<string>;
```

```typescript
// Replace the Delegates type.
export type Delegates = {
  runRepo?: RunRepo;
  runGroup?: RunGroup;
  removeGroup?: RemoveGroup;
  clearRepo?: ClearRepoChat;
  runAgent?: RunAgent;
  propose?: Propose;
};
```

```typescript
// After REPO_INPUT_SCHEMA.
const GROUP_TOOL_DESCRIPTION =
  "Start one chat on several repos at once and wait until its agent finishes. " +
  "Mango makes a git worktree of each repo on a new branch, cut from that repo's latest default branch, so the user's own checkouts are not touched. " +
  "Pass repos: two to eight folder names of repos in this workspace, the same names New chat accepts after @. " +
  "Pass branch: a new branch name that none of those repos has yet. Pick a unique, descriptive name, and do not reuse a name from an earlier call. " +
  "Pass prompt: the whole task. The group agent does not see this conversation, so put everything it needs in the message. " +
  "The result starts with the group id, such as wt_1a2b3c4d, then the group agent's reply. Each call makes a new group. It stays in the left menu until it is removed.";

const GROUP_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    repos: {
      type: "array",
      items: { type: "string" },
      description: "Folder names of two to eight repos, such as api and web.",
    },
    branch: {
      type: "string",
      description: "The new branch name, such as feature/login.",
    },
    prompt: {
      type: "string",
      description: "The whole task for the group agent.",
    },
  },
  required: ["repos", "branch", "prompt"],
};

const REMOVE_GROUP_TOOL_DESCRIPTION =
  "Remove a group chat that run_group made: its worktree copies and its row. " +
  "Pass group: the group id from the run_group result, such as wt_1a2b3c4d. " +
  "It is refused while the group agent is running and while any repo copy has uncommitted changes, and then nothing is removed. " +
  "The branches and their commits stay in each repo, and the repos themselves are untouched. " +
  "Remove a group only when the user or your instructions say to clean up. Otherwise leave it for the user to review.";

const REMOVE_GROUP_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    group: {
      type: "string",
      description: "The group id from the run_group result.",
    },
  },
  required: ["group"],
};

const CLEAR_REPO_TOOL_DESCRIPTION =
  "Erase one repo chat's whole conversation and take its row off the left menu, so the next run_repo starts fresh. " +
  "Pass repo: the folder name of a repo that an agent chat sent work to with run_repo. " +
  "This deletes every message in that chat, including messages the user wrote. The repo, its files, and its branches are not touched. " +
  "It is refused while that chat is running. Use it only when the user or your instructions say to.";

const CLEAR_REPO_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    repo: {
      type: "string",
      description: "Folder name of the repo, such as api.",
    },
  },
  required: ["repo"],
};
```

```typescript
// In customTools, on the normal return, after run_repo.
    ...(delegates.runRepo === undefined ? {} : { run_repo: repoTool(delegates.runRepo) }),
    ...(delegates.runGroup === undefined ? {} : { run_group: groupTool(delegates.runGroup) }),
    ...(delegates.removeGroup === undefined ? {} : { remove_group: removeGroupTool(delegates.removeGroup) }),
    ...(delegates.clearRepo === undefined ? {} : { clear_repo_chat: clearRepoTool(delegates.clearRepo) }),
    ...(delegates.runAgent === undefined ? {} : { ask_agent: agentTool(delegates.runAgent) }),
```

```typescript
// After repoTool.
function groupTool(runGroup: RunGroup): CustomTool {
  return {
    description: GROUP_TOOL_DESCRIPTION,
    inputSchema: GROUP_INPUT_SCHEMA,
    execute: async (args) => {
      // The SDK does not apply inputSchema, so every field is checked here.
      const repos = Array.isArray(args.repos)
        ? args.repos.map((item) =>
            typeof item === "string" ? item.trim() : "",
          )
        : [];
      const branch = typeof args.branch === "string" ? args.branch.trim() : "";
      const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
      if (
        repos.length === 0 ||
        repos.some((repo) => repo === "") ||
        branch === "" ||
        prompt === ""
      ) {
        return toolError("Pass repos (the folder names), branch, and prompt.");
      }
      try {
        return await runGroup(repos, branch, prompt);
      } catch (error) {
        return toolFailure(
          error,
          "The group chat was stopped",
          "The group chat failed",
        );
      }
    },
  };
}

function removeGroupTool(removeGroup: RemoveGroup): CustomTool {
  return delegateTool({
    description: REMOVE_GROUP_TOOL_DESCRIPTION,
    schema: REMOVE_GROUP_INPUT_SCHEMA,
    keys: ["group"],
    missing: "Pass group: the group id from the run_group result.",
    run: ({ group = "" }) => removeGroup(group),
    fail: (error) =>
      toolFailure(
        error,
        "The remove was stopped",
        "The group could not be removed",
      ),
  });
}

function clearRepoTool(clearRepo: ClearRepoChat): CustomTool {
  return delegateTool({
    description: CLEAR_REPO_TOOL_DESCRIPTION,
    schema: CLEAR_REPO_INPUT_SCHEMA,
    keys: ["repo"],
    missing: "Pass repo: the folder name of the repo.",
    run: ({ repo = "" }) => clearRepo(repo),
    fail: (error) =>
      toolFailure(
        error,
        "The clear was stopped",
        "The repo chat could not be cleared",
      ),
  });
}
```

Name check: `run_group`, `remove_group`, and `clear_repo_chat` do not contain `run_review`, `ask_user_question`, or `propose_instruction`. Step 5 adds their detail line in `delegateLabel`.

**Depends on**: none

### ✅ Step 2: Refuse more than 8 repos in main, and allow a saved owner on a group record

Landed: `addWorktreeGroup` refuses more than `GROUP_MAX_REPOS` names and accepts optional `fromAgent` (default false). `RecordSchema` allows optional `fromAgent: true`. The public `SessionManager.addWorktreeGroup` type is still two arguments.

**File**: `src/main/chat/session-manager.ts`

**Changes**:

- Import `GROUP_MAX_REPOS` from `../../shared/ipc.js`.
- In `addWorktreeGroup`, refuse more than `GROUP_MAX_REPOS` names, right after the minimum and duplicate check. This is the one place both the window and `runGroupChat` go through. The check runs before any scan or git call.
- Give `addWorktreeGroup` a third argument, `fromAgent`, default `false`. When it is true, the saved record includes `fromAgent: true`. The window's call stays two arguments, so a group the user starts is not marked. The public `SessionManager.addWorktreeGroup` type stays two arguments; `runGroupChat` calls the inner function.

**Code Location**: the import on line 7, and `addWorktreeGroup` (around line 802).

**Example Implementation**:

```typescript
// Line 7: add GROUP_MAX_REPOS to the existing import list.
import {
  BUSY_CAP_MESSAGE,
  DELEGATE_PROMPT_MAX,
  GROUP_MAX_REPOS,
  GROUP_MIN_REPOS,
  MAX_BUSY_REPOS,
  busyRepoMessage,
  isWorktreeId /* ...rest unchanged... */,
} from "../../shared/ipc.js";
```

```typescript
// Change the inner function signature. The returned SessionManager method stays (repos, branch).
  async function addWorktreeGroup(names: string[], branch: string, fromAgent = false): Promise<{ name: string; label: string }> {
    if (shuttingDown) throw new SessionError("not_ready", "The app is closing", false);
    if (names.length < GROUP_MIN_REPOS || new Set(names).size !== names.length) {
      throw new SessionError("invalid_input", "Pick two or more different repos.", false);
    }
    if (names.length > GROUP_MAX_REPOS) {
      throw new SessionError("invalid_input", `Pick at most ${GROUP_MAX_REPOS} repos.`, false);
    }
```

```typescript
const record: WorktreeRecord = {
  id,
  parentName: first.name,
  parentPath: first.path,
  branch,
  path: real,
  members: plans.map((plan) => ({
    parentName: plan.parent.name,
    parentPath: plan.parent.path,
    base: plan.base,
    path: path.join(real, plan.parent.name),
  })),
  ...(fromAgent ? { fromAgent: true as const } : {}),
};
```

**File**: `src/main/store/worktree-store.ts`

**Changes**:

- Add optional `fromAgent: true` to `RecordSchema`. Old files without the field stay valid. A group the user started omits it. `replace` already rewrites the whole record, so a later member drop keeps the field when the caller spreads the old record.

**Code Location**: `RecordSchema` (around line 17).

**Example Implementation**:

```typescript
const RecordSchema = z.object({
  id: z.string().regex(/^wt_[0-9a-f]{8}$/),
  parentName: z.string().min(1),
  parentPath: z.string().min(1),
  branch: z.string().min(1),
  path: z.string().min(1),
  /** Present for a group chat. `path` is then the group folder. */
  members: z.array(MemberSchema).min(1).max(8).optional(),
  /** True when `run_group` made this group. `remove_group` removes only these. */
  fromAgent: z.literal(true).optional(),
});
```

**Depends on**: none

### ✅ Step 3: Add the manager functions and give them to custom agent chats

Landed: `agent-repo-store.ts` (`createAgentRepoStore`, `createMemoryAgentRepoStore`), `index.ts` passes the file store, `runGroupChat` / `removeGroupChat` / `clearRepoChat` on `SessionManager`, `runRepoChat` records a reached repo after send, custom agent chats get the three callbacks, and the public `addWorktreeGroup` stays two arguments.

**File**: `src/main/store/agent-repo-store.ts` (new)

**Changes**:

- Save which workspace repos `run_repo` reached from an agent chat. Key by the workspace folder's real path and the repo folder name, so a later workspace with the same folder name is not treated as reached.
- Same read/write pattern as `worktree-store.ts`: missing file is empty, a file that does not parse is renamed aside, writes go through `writeAtomic`.

**Example Implementation**:

```typescript
// userData/agent-repos.json. Repos that run_repo reached from an agent chat.
import { existsSync, readFileSync, renameSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { writeAtomic } from "./atomic-write.js";

const EntrySchema = z.object({
  root: z.string().min(1),
  name: z.string().min(1),
});

const FileSchema = z.array(EntrySchema);

export type AgentRepoStore = {
  has(root: string, name: string): boolean;
  add(root: string, name: string): void;
  remove(root: string, name: string): void;
};

export function createAgentRepoStore(options: {
  userDataDir: string;
}): AgentRepoStore {
  const file = path.join(options.userDataDir, "agent-repos.json");

  function read(): { root: string; name: string }[] {
    if (!existsSync(file)) return [];
    let raw: string;
    try {
      raw = readFileSync(file, "utf8");
    } catch {
      return [];
    }
    try {
      const parsed = FileSchema.safeParse(JSON.parse(raw) as unknown);
      if (parsed.success) return parsed.data;
    } catch {
      // Rename the unreadable file and start from an empty list.
    }
    try {
      renameSync(file, `${file}.${Date.now()}.corrupt`);
    } catch {
      // The next add overwrites it through writeAtomic.
    }
    return [];
  }

  function write(entries: { root: string; name: string }[]): void {
    writeAtomic(file, JSON.stringify(entries, null, 2));
  }

  function has(root: string, name: string): boolean {
    return read().some((entry) => entry.root === root && entry.name === name);
  }

  function add(root: string, name: string): void {
    const entries = read();
    if (entries.some((entry) => entry.root === root && entry.name === name))
      return;
    entries.push({ root, name });
    write(entries);
  }

  function remove(root: string, name: string): void {
    write(read().filter((entry) => entry.root !== root || entry.name !== name));
  }

  return { has, add, remove };
}

/** Used when a check does not pass a store. Production always passes the file store. */
export function createMemoryAgentRepoStore(): AgentRepoStore {
  const entries = new Set<string>();
  const key = (root: string, name: string) => `${root}\0${name}`;
  return {
    has: (root, name) => entries.has(key(root, name)),
    add: (root, name) => {
      entries.add(key(root, name));
    },
    remove: (root, name) => {
      entries.delete(key(root, name));
    },
  };
}
```

**File**: `src/main/index.ts`

**Changes**: create the file store next to the worktree store and pass it into `createSessionManager`.

**Code Location**: around line 132.

```typescript
import { createAgentRepoStore } from "./store/agent-repo-store.js";
```

```typescript
const worktrees = createWorktreeStore({ userDataDir: app.getPath("userData") });
const agentRepos = createAgentRepoStore({
  userDataDir: app.getPath("userData"),
});
```

```typescript
  const manager = createSessionManager({
    store,
    worktrees,
    agentRepos,
    files,
```

**File**: `src/main/chat/session-manager.ts`

**Changes**:

- Add `runGroupChat`, `removeGroupChat`, and `clearRepoChat` to the `SessionManager` type.
- Accept optional `agentRepos` on `createSessionManager`. When it is missing, use `createMemoryAgentRepoStore()`, so existing checks keep compiling.
- Add one line to `runRepoChat` that records the repo after `send` is accepted.
- Mark a group by calling `addWorktreeGroup(..., true)`.
- Add the three functions next to `runAgentChat`.
- Add them to the returned object.
- In `sessionFor`, pass the tools only to custom agent chats, in the same spread as `runRepo`.

**Code Location**: the type near line 60, `createSessionManager` options near line 104, `runRepoChat` (around line 1000), `sessionFor` (around line 550), new functions after `runAgentChat` (around line 1078), and the returned object (around line 1168).

**Example Implementation**:

```typescript
import {
  createMemoryAgentRepoStore,
  type AgentRepoStore,
} from "../store/agent-repo-store.js";
```

```typescript
  worktrees: WorktreeStore;
  agentRepos?: AgentRepoStore;
```

```typescript
const agentRepos = options.agentRepos ?? createMemoryAgentRepoStore();
```

```typescript
// In the SessionManager type, after runRepoChat.
  /** Makes a group worktree on a new branch, sends the task into its chat, waits, and resolves with its id and reply. Custom agent chats call this through run_group. The group stays open. */
  runGroupChat(callerName: string, repos: string[], branch: string, prompt: string): Promise<string>;
  /** Removes a group that run_group made. Refused while it runs and while any copy is dirty. The branches stay. */
  removeGroupChat(group: string): Promise<string>;
  /** Erases the conversation of a repo chat that run_repo reached from an agent chat. Refused while it runs. */
  clearRepoChat(repo: string): Promise<string>;
```

```typescript
// In sessionFor, replace the runRepo spread.
          ...(isAgentChatId(name)
            ? {
                runRepo: (repoName, prompt) => runRepoChat(repoName, prompt, name),
                runGroup: (repos, branch, prompt) => runGroupChat(name, repos, branch, prompt),
                removeGroup: (group) => removeGroupChat(group),
                clearRepo: (repoName) => clearRepoChat(repoName),
              }
            : {}),
```

```typescript
// In runRepoChat, right after `const started = await send(record.name, text);`.
if (callerName !== undefined) agentRepos.add(workspaceRoot(), record.name);
```

```typescript
// After runAgentChat.
async function runGroupChat(
  callerName: string,
  repos: string[],
  branch: string,
  prompt: string,
): Promise<string> {
  const text = prompt.trim();
  if (text === "")
    throw new SessionError(
      "invalid_input",
      "Write a message for the group.",
      false,
    );
  if (text.length > DELEGATE_PROMPT_MAX) {
    throw new SessionError(
      "invalid_input",
      `Use at most ${DELEGATE_PROMPT_MAX} characters.`,
      false,
    );
  }
  // send checks the cap too, but only after the copies exist. Refuse first, so a refusal leaves nothing on disk.
  if (busyCount() >= MAX_BUSY_REPOS)
    throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
  // Validates the names, preflights, fetches, makes the copies, marks the record, and rolls back on failure.
  const made = await addWorktreeGroup(repos, branch.trim(), true);
  // The record is saved and the row is in flow:repos.list. Tell the window to reload the list.
  options.emit({ type: "chat.opened", repo: made.name });
  // So the ask_agent chain and loop checks see the group chat while this call waits.
  calledBy.set(made.name, callerName);
  try {
    // If this is refused (the cap filled in between), the group stays as a normal row. Nothing is deleted.
    const started = await send(made.name, text);
    const session = sessions.get(made.name);
    if (session === undefined)
      throw new SessionError("not_ready", "That chat is gone", false);
    const reply = settledReply(
      await session.whenSettled(started.runId),
      "repo",
    );
    // The id lets the agent call remove_group later.
    return `Group chat ${made.name} (${made.label}).\n\n${reply}`;
  } catch (error) {
    // The group exists. Say so first, because the tool clips the message at 400 characters.
    const failure = asSession(error);
    throw new SessionError(
      failure.code,
      `Group chat ${made.name} was made and stays open: ${failure.message}`,
      false,
    );
  } finally {
    if (calledBy.get(made.name) === callerName) calledBy.delete(made.name);
    // The group is NOT removed here. Its row stays in the left menu.
  }
}

async function removeGroupChat(group: string): Promise<string> {
  const id = group.trim();
  const record = worktrees.get(id);
  if (record === null) {
    throw new SessionError("not_found", "That group is already gone.", false);
  }
  // A group the user started has no fromAgent field. A group run_group made keeps it across a restart.
  if (record.fromAgent !== true) {
    throw new SessionError(
      "not_found",
      "run_group did not make that group, so it is not removed.",
      false,
    );
  }
  // The same remove as the Remove button: refuses while busy, refuses when any copy is dirty, keeps the branches.
  await removeWorktree(id);
  options.emit({ type: "chat.removed", repo: id });
  return `Group chat ${id} removed. The branch "${record.branch}" and its commits stay in each repo.`;
}

async function clearRepoChat(repo: string): Promise<string> {
  // listRepos names only. A worktree id or an agc_ id is not in that list, so it fails with not_found.
  const record = workspaceRepo(repo.trim());
  const root = workspaceRoot();
  if (!agentRepos.has(root, record.name)) {
    throw new SessionError(
      "not_found",
      `You have not sent work to ${record.name} with run_repo, so its chat is not cleared.`,
      false,
    );
  }
  // The same erase as Remove on a repo row. A running chat refuses with conflict.
  await reset(record.name);
  agentRepos.remove(root, record.name);
  options.emit({ type: "chat.removed", repo: record.name });
  return `The ${record.name} chat was cleared. Its files and branches are unchanged.`;
}
```

```typescript
// In the returned object, after runAgentChat.
    runRepoChat,
    runAgentChat,
    runGroupChat,
    removeGroupChat,
    clearRepoChat,
```

**Data Flow**: `fromAgent` is written on the group record when `run_group` creates it, read by `removeGroupChat`, and gone when the record is removed. `agentRepos` is written after a `run_repo` send is accepted, read by `clearRepoChat`, and cleared on a successful clear. Both survive a restart. `calledBy` for the group is written after the record exists and removed in `finally`. `callChain` reads it when the group agent calls `ask_agent`, so the chain is caller, then group, and `MAX_CALL_DEPTH` counts the group.

```typescript
// In the returned object, keep the window's two-argument call. runGroupChat uses the inner function with fromAgent true.
    addWorktreeGroup: (names, branch) => addWorktreeGroup(names, branch),
```

**Depends on**: Step 2 (the maximum and `fromAgent`), and the `Delegates` members from Step 1. `emit` of `chat.removed` needs Step 4.

---

**File**: `src/shared/ipc.ts`

**Changes**: one comment on `DELEGATE_PROMPT_MAX`. The event is Step 4.

**Code Location**: line 65.

**Example Implementation**:

```typescript
/** Shared by `flow:chat.send` and by `run_repo` / `run_group` / `ask_agent`. */
export const DELEGATE_PROMPT_MAX = 50_000;
```

**Depends on**: none

### ✅ Step 4: Tell the window when a tool removed a chat

Landed: `chat.removed` on `EventSchema`, excluded from `ChatStreamEvent` and ignored in `routeEvent`, and `use-session.ts` empties the repo slice, reloads the list, and leaves the chat when it was open.

**File**: `src/shared/ipc.ts`

**Changes**:

- Add the `chat.removed` event to `EventSchema` and widen the `chat.opened` comment.

**Code Location**: the last entries of `EventSchema` (around line 882).

**Example Implementation**:

```typescript
  z.object({
    type: z.literal("chat.opened"),
    /** The id of a new chat: an agent chat (agc_xxxxxxxx) from ask_agent, or a group (wt_xxxxxxxx) from run_group. It is now in flow:repos.list. The window reloads the list. */
    repo: RepoNameSchema,
  }),
  z.object({
    type: z.literal("chat.removed"),
    /** A group (wt_xxxxxxxx) that remove_group removed, or a repo whose chat clear_repo_chat erased. The window reloads the list, empties that chat, and leaves it if it was open. */
    repo: RepoNameSchema,
  }),
```

**File**: `src/renderer/state.ts`

**Changes**:

- `chat.removed` is not a chat stream event: exclude it from `ChatStreamEvent` and ignore it in `routeEvent`, the same as `chat.opened`. `use-session.ts` acts on it.

**Code Location**: the event types (around line 788) and `routeEvent` (around line 884).

**Example Implementation**:

```typescript
type OpenedEvent = Extract<FlowEvent, { type: "chat.opened" }>;
type RemovedEvent = Extract<FlowEvent, { type: "chat.removed" }>;
type DraftEvent = Extract<FlowEvent, { type: "builder.draft" }>;
type ChatStreamEvent = Exclude<
  FlowEvent,
  SideEvent | OpenedEvent | RemovedEvent | DraftEvent
>;
```

```typescript
function routeEvent(state: AppState, event: FlowEvent): AppState {
  // use-session reloads the list and handles a removed chat.
  if (event.type === "chat.opened" || event.type === "chat.removed") return state;
```

**File**: `src/renderer/app/use-session.ts`

**Changes**:

- Handle `chat.removed` in `dispatchEvent`, with the same steps as `resetChat` in `use-chat.ts`: read `shouldLeaveAfterReset` first, invalidate loads with `prepareReset`, empty the slice, reload the list, and leave the chat if it was open. A group id has no slice to empty, so the empty step is skipped for it, the same as `leaveRow` for a worktree.

**Code Location**: the imports (lines 3 and 5) and `dispatchEvent` (around line 121).

**Example Implementation**:

```typescript
import {
  isWorktreeId,
  type ChatStateName,
  type FlowEvent,
} from "../../shared/ipc.js";
import {
  isBusyState,
  shouldLeaveAfterReset,
  workspaceRepos,
  type Action,
  type AppState,
  type Screen,
} from "../state.js";
```

```typescript
function dispatchEvent(event: FlowEvent): void {
  if (event.type === "chat.opened") {
    void refreshRepos();
    return;
  }
  if (event.type === "chat.removed") {
    void chatRemoved(event.repo);
    return;
  }
  // ...the rest is unchanged...
}

/** A tool removed a group or cleared a repo chat. Do what the Remove button does after it succeeds. */
async function chatRemoved(repo: string): Promise<void> {
  // Read before the list changes: the row decides whether the window leaves.
  const leave = shouldLeaveAfterReset(stateRef.current, repo);
  prepareReset(repo);
  if (!isWorktreeId(repo)) dispatch({ type: "reset-chat", repo });
  await refreshRepos();
  if (leave) dispatch({ type: "open-home" });
}
```

**Data Flow**: main emits `chat.removed` after the remove or erase succeeded. The window reads the view and the row, drops pending loads, empties the slice, reloads the list, and leaves. A repo chat in a one-repo workspace stays open and empty, because `shouldLeaveAfterReset` is false there.

**Depends on**: none (Step 3 emits it)

### ✅ Step 5: Tell the custom agent about the tools, and show their arguments on the tool row

Landed: `RUN_GROUP` and `REMOVE_CHATS` in `buildAgentPrompt` after `RUN_REPO`; `delegateLabel` in `tool-summary.ts`; `emitMessage` uses it after `proposalLabel` and before `toolDetail`.

**File**: `src/main/chat/agent-prompt.ts`

**Changes**:

- Add `RUN_GROUP` and `REMOVE_CHATS` constants.
- Put them in `buildAgentPrompt` after `RUN_REPO`.

**Code Location**: after `RUN_REPO` (around line 45) and the `lines.push` call (around line 71).

**Example Implementation**:

```typescript
const RUN_GROUP =
  "To change two or more repos together on one branch, call run_group with the repo folder names, a new unique branch name, and the whole task, and wait. The group agent does not see this conversation, so put everything it needs in the task. The result starts with the group id, then the group agent's reply. The group stays in the left menu for the user to review and keep talking to. To work in one repo, use run_repo instead.";

const REMOVE_CHATS =
  "Leave a group or a repo chat open unless the user or your instructions tell you to clean up. To remove a group you made with run_group, call remove_group with its id. It is refused while the group agent runs and while any repo has uncommitted changes, so ask the group agent to commit first when needed. Branches always stay. To erase a repo chat you used with run_repo, call clear_repo_chat. That deletes every message in it, including the user's, so use it only when told to.";
```

```typescript
lines.push(
  PROJECT_FIRST,
  "",
  ASK_USER,
  "",
  RUN_REPO,
  "",
  RUN_GROUP,
  "",
  REMOVE_CHATS,
  "",
  ASK_AGENT,
  "",
);
```

**File**: `src/main/chat/tool-summary.ts`

**Changes**:

- Add `delegateLabel`, next to `proposalLabel`. It matches the call name and a wrapped `toolName` / `tool` / `name`, the same way `proposalLabel` does.
- `run_group` shows `api + web · feature/login`. `remove_group` shows the group id. `clear_repo_chat` and `run_repo` show the repo name. The prompt is never shown.
- Adding `repos` or `branch` to `KEYS` is not enough: `repos` is an array, and `firstText` only joins a `paths` array. A dedicated label is the same shape as `proposalLabel`.

**Code Location**: after `proposalLabel` (around line 52). Export `flatten` usage already in this file.

**Example Implementation**:

```typescript
function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (entry): entry is string =>
        typeof entry === "string" && entry.trim() !== "",
    )
    .map((entry) => entry.trim());
}

function toolNames(
  toolName: string,
  record: Record<string, unknown> | null,
): string[] {
  const wrapped =
    record === null ? "" : textAt(record, ["toolName", "tool", "name"]);
  return [toolName, wrapped].map((value) =>
    value.toLowerCase().replaceAll("-", "_"),
  );
}

/** The detail line for run_group, remove_group, clear_repo_chat, and run_repo. Any other call gives null. */
export function delegateLabel(toolName: string, args: unknown): string | null {
  const record = flatten(asRecord(args));
  const names = toolNames(toolName, record);
  const hit = (needle: string) => names.some((value) => value.includes(needle));
  if (hit("run_group")) {
    const repos = record === null ? [] : stringList(record.repos);
    const branch = record === null ? "" : textAt(record, ["branch"]);
    if (repos.length === 0 && branch === "") return null;
    const left = repos.join(" + ");
    const line =
      left !== "" && branch !== ""
        ? `${left} · ${branch}`
        : left !== ""
          ? left
          : branch;
    return clip(line, MAX_DETAIL);
  }
  if (hit("remove_group")) {
    const group = record === null ? "" : textAt(record, ["group"]);
    return group === "" ? null : clip(group, MAX_DETAIL);
  }
  if (hit("clear_repo_chat") || hit("run_repo")) {
    const repo = record === null ? "" : textAt(record, ["repo"]);
    return repo === "" ? null : clip(repo, MAX_DETAIL);
  }
  return null;
}
```

`hit("run_group")` does not match `run_repo`. `hit("run_repo")` does not match `run_group`.

**File**: `src/main/chat/stream.ts`

**Changes**: use `delegateLabel` in `emitMessage`, after `proposalLabel` and before `toolDetail`.

**Code Location**: the import on line 13, and the `summary` choice around line 176.

```typescript
import {
  delegateLabel,
  proposalLabel,
  taskFields,
  toolDetail,
} from "./tool-summary.js";
```

```typescript
const side = sideSummary(name);
const proposal = proposalLabel(name, message.args);
const delegated = delegateLabel(name, message.args);
const summary =
  side !== null
    ? side
    : proposal !== null
      ? proposal
      : delegated !== null
        ? delegated
        : isCreatePlan(name)
          ? planSummary(status)
          : task !== null
            ? task.description
            : toolDetail(message.args, cwd, name);
```

**Depends on**: none

### ✅ Step 6: Tests

Landed: event, prompt, tool, wiring, and cap tests in `custom-agents-check.ts`; `askManager` returns `worktrees`; `makeManager` in `worktree-check.ts` takes optional emit/reply and a file-backed `agentRepos` store; 9-repo, run, remove, clear, and restart tests; `delegateLabel` cases in `tool-summary-check.ts`. Checks: not run.

**File**: `scripts/custom-agents-check.ts`

**Changes**:

- The event test (around line 54): `chat.removed` parses, and a bad name does not.
- Prompt test: assert the new lines.
- New tool test: the three tools are present only with their callbacks, trim, reject bad input, turn a refusal into a tool error, and a builder map never has them.
- Extend the wiring test: a repo chat has none of the three callbacks, an agent chat has all three.
- New cap test: at 7 busy chats `runGroupChat` is refused before a group is made. It reuses the seven-busy setup of the `ask_agent` cap test and needs no git, because the cap check comes first.
- `askManager` returns the `worktrees` store, so the cap test can see the list.
- `makeManager` in `worktree-check.ts` takes an optional third argument and passes a file-backed `agentRepos` store, so a restart test can open a second manager on the same folder.
- After a successful `runGroupChat`, the saved record has `fromAgent: true`. A second manager on the same data folder can still `removeGroupChat` that id. A group from `addWorktreeGroup` still cannot.
- After `runRepoChat` with a caller, a second manager on the same data folder can still `clearRepoChat`.
- `scripts/tool-summary-check.ts`: `delegateLabel` shows the arguments, hides the prompt, matches a wrapped call, and `emitMessage` puts that line on the tool event.

**Code Location**: the event test (line 54), the prompt test (around line 331), after the `run_repo and ask_agent` tool test (around line 726), the wiring test (around line 994), `askManager` (around line 846), and after the `ask_agent at seven busy chats` test (around line 1297).

**Example Test Cases**:

```typescript
// Next to the chat.opened schema asserts.
assert.equal(
  EventSchema.safeParse({ type: "chat.removed", repo: "wt_1a2b3c4d" }).success,
  true,
);
assert.equal(
  EventSchema.safeParse({ type: "chat.removed", repo: "api" }).success,
  true,
);
assert.equal(
  EventSchema.safeParse({ type: "chat.removed", repo: "../x" }).success,
  false,
);
```

```typescript
// In "the agent prompt has the role, skills, shared rules, and the user's text last".
assert.match(text, /call run_repo/);
assert.match(text, /call run_group/);
assert.match(text, /call remove_group/);
assert.match(text, /call clear_repo_chat/);
assert.match(text, /call ask_agent/);
```

```typescript
// After the "run_repo and ask_agent are added only when their callback is given" test.
test("run_group, remove_group and clear_repo_chat are added only when their callback is given, and they trim and check the arguments", async () => {
  const ask = () => Promise.resolve("");
  const runSide = () => Promise.resolve("");
  for (const name of ["run_group", "remove_group", "clear_repo_chat"]) {
    assert.equal(name in customTools(ask, runSide), false);
    assert.equal(
      name in customTools(ask, runSide, { runRepo: async () => "" }),
      false,
    );
  }
  // A builder is an early return, so it never gets them, even if callbacks are passed.
  const builder = customTools(ask, runSide, {
    propose: () => {},
    runGroup: async () => "",
    removeGroup: async () => "",
    clearRepo: async () => "",
  });
  assert.deepEqual(Object.keys(builder).sort(), [
    "ask_user_question",
    "propose_instruction",
  ]);

  let seen: { repos: string[]; branch: string; prompt: string } | null = null;
  let removed: string | null = null;
  let cleared: string | null = null;
  const tools = customTools(ask, runSide, {
    runGroup: async (repos, branch, prompt) => {
      seen = { repos, branch, prompt };
      if (branch === "taken")
        throw new Error("api: That branch already exists.");
      return "Group chat wt_1a2b3c4d (api + web · feature/x).\n\nboth done";
    },
    removeGroup: async (group) => {
      removed = group;
      if (group === "wt_00000000")
        throw new Error(
          "run_group did not make that group, so it is not removed.",
        );
      return "removed";
    },
    clearRepo: async (repo) => {
      cleared = repo;
      return "cleared";
    },
  });
  const group = tools["run_group"];
  assert.ok(group !== undefined);
  assert.equal(
    await group.execute(
      { repos: [" api ", "web"], branch: " feature/x ", prompt: " fix login " },
      {},
    ),
    "Group chat wt_1a2b3c4d (api + web · feature/x).\n\nboth done",
  );
  assert.deepEqual(seen, {
    repos: ["api", "web"],
    branch: "feature/x",
    prompt: "fix login",
  });

  const missing = {
    content: [
      {
        type: "text",
        text: "Pass repos (the folder names), branch, and prompt.",
      },
    ],
    isError: true,
  };
  assert.deepEqual(
    await group.execute({ repos: [], branch: "x", prompt: "y" }, {}),
    missing,
  );
  assert.deepEqual(
    await group.execute({ repos: ["api", " "], branch: "x", prompt: "y" }, {}),
    missing,
  );
  assert.deepEqual(
    await group.execute({ repos: "api", branch: "x", prompt: "y" }, {}),
    missing,
  );
  assert.deepEqual(
    await group.execute(
      { repos: ["api", "web"], branch: " ", prompt: "y" },
      {},
    ),
    missing,
  );
  assert.deepEqual(
    await group.execute(
      { repos: ["api", "web"], branch: "x", prompt: "  " },
      {},
    ),
    missing,
  );
  // A refusal becomes a tool error that carries the message, so the agent can pick another branch.
  assert.deepEqual(
    await group.execute(
      { repos: ["api", "web"], branch: "taken", prompt: "y" },
      {},
    ),
    {
      content: [{ type: "text", text: "api: That branch already exists." }],
      isError: true,
    },
  );

  const remove = tools["remove_group"];
  assert.ok(remove !== undefined);
  assert.equal(await remove.execute({ group: " wt_1a2b3c4d " }, {}), "removed");
  assert.equal(removed, "wt_1a2b3c4d");
  assert.equal(typeof (await remove.execute({ group: " " }, {})), "object");
  const notMine = await remove.execute({ group: "wt_00000000" }, {});
  assert.deepEqual(notMine, {
    content: [
      {
        type: "text",
        text: "run_group did not make that group, so it is not removed.",
      },
    ],
    isError: true,
  });

  const clear = tools["clear_repo_chat"];
  assert.ok(clear !== undefined);
  assert.equal(await clear.execute({ repo: " api " }, {}), "cleared");
  assert.equal(cleared, "api");
  assert.equal(typeof (await clear.execute({ repo: "" }, {})), "object");
});
```

```typescript
// In "a repo chat gets ask_agent only, and a custom agent chat gets ask_agent and run_repo".
// Rename it to "... ask_agent, run_repo, run_group, remove_group and clear_repo_chat", and add:
for (const key of ["runGroup", "removeGroup", "clearRepo"] as const) {
  assert.equal(repoChat[key], undefined);
  assert.equal(typeof agentChat[key], "function");
}
```

```typescript
// askManager: keep the store in a variable and return it.
const worktrees = createWorktreeStore({ userDataDir: box.data });
const manager = createSessionManager({
  store,
  worktrees,
  // ...the other options stay as they are...
});
return { manager, customAgents, store, worktrees };
```

```typescript
// After "ask_agent at seven busy chats is refused and leaves no row".
test("run_group at seven busy chats is refused before a group is made", async () => {
  const gates: Array<() => void> = [];
  let mark = (): void => {};
  const running = new Promise<void>((resolve) => {
    mark = resolve;
  });
  let started = 0;
  const box = sandbox();
  const events: FlowEvent[] = [];
  const { manager, customAgents, worktrees } = askManager(
    box,
    scriptedAgents(async () => {
      started += 1;
      if (started === 7) mark();
      await new Promise<void>((resolve) => {
        gates.push(resolve);
      });
      return "done";
    }),
    events,
  );
  try {
    const agent = customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const ids: string[] = [];
    for (let index = 0; index < 5; index += 1)
      ids.push(manager.startAgent(agent.id).name);
    await Promise.all([
      manager.send("api", "hold"),
      manager.send("web", "hold"),
      ...ids.map((id) => manager.send(id, "hold")),
    ]);
    await running;

    // A blank task is refused first, then the cap. Neither makes a group.
    await assert.rejects(
      () => manager.runGroupChat(ids[0]!, ["api", "web"], "feature/x", "  "),
      (error) =>
        error instanceof SessionError && error.code === "invalid_input",
    );
    await assert.rejects(
      () =>
        manager.runGroupChat(
          ids[0]!,
          ["api", "web"],
          "feature/x",
          "change both",
        ),
      (error) =>
        error instanceof SessionError &&
        error.code === "conflict" &&
        error.message === BUSY_CAP_MESSAGE,
    );
    assert.equal(worktrees.list().length, 0);
    assert.equal(
      events.filter((event) => event.type === "chat.opened").length,
      0,
    );
  } finally {
    for (const release of gates) release();
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});
```

**File**: `scripts/worktree-check.ts`

**Changes**:

- `makeManager` takes an optional third argument, so a test can see the events and set the agent's reply. Existing calls pass two arguments and are unchanged. It also creates a file-backed `agentRepos` store in the same data folder.
- Import `FlowEvent` as a type, and `createAgentRepoStore`.
- Extend the "refused before git runs" test with 9 repos.
- New test with real git for `runGroupChat`: the run succeeds, the record has `fromAgent: true`, the result starts with the group id, the prompt carries the task and the group lines, `chat.opened` fires once with the group id, the row stays, a failing fetch returns an error that starts with the repo name with nothing left behind, and a reused branch is a `conflict`.
- New test for `removeGroupChat`: a group made by `addWorktreeGroup` (the user's) is refused with `not_found`, a dirty copy refuses and removes nothing, a clean group is removed, `chat.removed` fires once, and the branch stays.
- New test for `clearRepoChat`: a repo the agent did not reach is refused, a worktree id is refused, and after `runRepoChat` with a caller the conversation is erased and `chat.removed` fires.
- New restart test: shut down the first manager, open a second on the same data folder, and `removeGroupChat` plus `clearRepoChat` still succeed.

**Code Location**: the ipc import (line 27), `makeManager` (around line 290), the refused-before-git test (around line 388), and after the group tests (around line 455).

**Example Test Cases**:

```typescript
// Line 27, and a new store import next to createWorktreeStore.
import { isWorktreeId, type FlowEvent } from "../src/shared/ipc.ts";
import { createAgentRepoStore } from "../src/main/store/agent-repo-store.ts";
```

```typescript
// makeManager: an optional third argument. The reply, the emit, and a file-backed agentRepos store are the new knobs.
function makeManager(
  data: string,
  folder: string,
  extra: { emit?: (event: FlowEvent) => void; reply?: string } = {},
) {
  // ...store and worktrees as before...
  const agentRepos = createAgentRepoStore({ userDataDir: data });
  const manager = createSessionManager({
    store,
    worktrees,
    agentRepos,
    files: { seenDirty: () => 0, clearDirty: () => undefined },
    emit: extra.emit ?? (() => undefined),
    listModels: async () => [],
    createAgents: () => ({
      // ...prepare, listModels, ensure as before...
      beginSend: async (input) => {
        prompts.push(input.prompt);
        input.onEvent({ type: "delta", text: extra.reply ?? "ok" });
        input.onEvent({ type: "done", stopReason: "end" });
      },
      // ...cancel, dispose as before...
    }),
  });
  return { manager, worktrees, ensured, prompts };
}
```

```typescript
// In "a group of one repo, a duplicate, or an unknown repo is refused before git runs".
const nine = Array.from({ length: 9 }, (_, index) => `r${index}`);
await assert.rejects(
  () => manager.addWorktreeGroup(nine, "x"),
  (e: unknown) =>
    e instanceof SessionError &&
    e.code === "invalid_input" &&
    e.message === "Pick at most 8 repos.",
);
```

```typescript
// After "a group send uses the group folder as cwd and the member folders as dirs".
test("runGroupChat makes the group, sends the task, and returns its id and the reply, and a failure leaves nothing", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-group-run-"));
  try {
    const ws = path.join(data, "ws");
    mkdirSync(ws);
    const api = seed(ws, "api");
    const web = seed(ws, "web");
    const events: FlowEvent[] = [];
    const { manager, worktrees, prompts } = makeManager(data, ws, {
      emit: (event) => events.push(event),
      reply: "both repos done",
    });

    const result = await manager.runGroupChat(
      "agc_1a2b3c4d",
      ["api", "web"],
      " feature/z ",
      " change both ",
    );
    const [record] = worktrees.list();
    assert.ok(record !== undefined);
    assert.equal(record.branch, "feature/z");
    assert.equal(record.fromAgent, true);
    assert.equal(
      result,
      `Group chat ${record.id} (api + web · feature/z).\n\nboth repos done`,
    );
    assert.match(prompts[0] ?? "", /change both/);
    assert.match(prompts[0] ?? "", /not a git repo/); // the group lines
    assert.deepEqual(
      events
        .filter((event) => event.type === "chat.opened")
        .map((event) => event.repo),
      [record.id],
    );
    // The group is not removed when the call ends.
    assert.equal(
      manager
        .repos()
        .some((row) => row.name === record.id && row.worktree === true),
      true,
    );

    // A failing fetch in one repo: an error that starts with the repo name, and nothing left behind.
    git(web.repo, ["remote", "set-url", "origin", path.join(data, "gone.git")]);
    const opened = events.length;
    await assert.rejects(
      () =>
        manager.runGroupChat("agc_1a2b3c4d", ["api", "web"], "feature/y", "go"),
      (error: unknown) =>
        error instanceof SessionError && error.message.startsWith("web:"),
    );
    assert.equal(events.length, opened);
    assert.equal(worktrees.list().length, 1);
    assert.equal(
      (await listLocalBranches(api.repo)).branches.some(
        (item) => item.name === "feature/y",
      ),
      false,
    );
    assert.equal(prompts.length, 1); // nothing was sent
    git(web.repo, ["remote", "set-url", "origin", web.origin]);

    // A reused branch name is a conflict, and it makes no second group.
    await assert.rejects(
      () =>
        manager.runGroupChat(
          "agc_1a2b3c4d",
          ["api", "web"],
          "feature/z",
          "again",
        ),
      (error: unknown) =>
        error instanceof SessionError &&
        error.code === "conflict" &&
        error.message.includes("That branch already exists."),
    );
    assert.equal(worktrees.list().length, 1);
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test("removeGroupChat removes only a group that run_group made, and only when it is clean", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-group-rm-"));
  try {
    const ws = path.join(data, "ws");
    mkdirSync(ws);
    const api = seed(ws, "api");
    seed(ws, "web");
    const events: FlowEvent[] = [];
    const { manager, worktrees } = makeManager(data, ws, {
      emit: (event) => events.push(event),
    });

    // A group the user made is refused, and nothing is touched.
    const mine = await manager.addWorktreeGroup(["api", "web"], "feature/user");
    assert.equal(worktrees.get(mine.name)?.fromAgent, undefined);
    await assert.rejects(
      () => manager.removeGroupChat(mine.name),
      (error: unknown) =>
        error instanceof SessionError && error.code === "not_found",
    );
    assert.equal(worktrees.list().length, 1);

    const result = await manager.runGroupChat(
      "agc_1a2b3c4d",
      ["api", "web"],
      "feature/agent",
      "go",
    );
    const agentGroup = worktrees
      .list()
      .find((record) => record.branch === "feature/agent");
    assert.ok(agentGroup !== undefined);
    assert.match(result, new RegExp(`^Group chat ${agentGroup.id} `));

    // One dirty copy refuses the whole remove.
    const dirty = path.join(agentGroup.path, "web", "extra.txt");
    writeFileSync(dirty, "dirty\n");
    await assert.rejects(
      () => manager.removeGroupChat(agentGroup.id),
      (error: unknown) =>
        error instanceof SessionError &&
        error.code === "conflict" &&
        error.message.startsWith("web has uncommitted"),
    );
    assert.equal(existsSync(path.join(agentGroup.path, "api")), true);
    assert.equal(
      events.some((event) => event.type === "chat.removed"),
      false,
    );

    unlinkSync(dirty);
    const done = await manager.removeGroupChat(agentGroup.id);
    assert.match(done, /feature\/agent/);
    assert.equal(worktrees.get(agentGroup.id), null);
    assert.equal(existsSync(agentGroup.path), false);
    assert.deepEqual(
      events
        .filter((event) => event.type === "chat.removed")
        .map((event) => event.repo),
      [agentGroup.id],
    );
    // The branch stays. The user's group is untouched.
    assert.equal(
      (await listLocalBranches(api.repo)).branches.some(
        (item) => item.name === "feature/agent",
      ),
      true,
    );
    assert.equal(worktrees.list().length, 1);

    // A second remove of the same id is refused: the record is gone.
    await assert.rejects(
      () => manager.removeGroupChat(agentGroup.id),
      (error: unknown) =>
        error instanceof SessionError && error.code === "not_found",
    );
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test("clearRepoChat erases only a repo chat that run_repo reached, and never a worktree id", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-repo-clear-"));
  try {
    const ws = path.join(data, "ws");
    mkdirSync(ws);
    seed(ws, "api");
    seed(ws, "web");
    const events: FlowEvent[] = [];
    const { manager } = makeManager(data, ws, {
      emit: (event) => events.push(event),
    });

    await manager.send("web", "the user wrote this");
    // The agent never ran web, so it cannot clear it.
    await assert.rejects(
      () => manager.clearRepoChat("web"),
      (error: unknown) =>
        error instanceof SessionError && error.code === "not_found",
    );
    assert.equal(manager.history("web").messages.length > 0, true);

    const made = await manager.addWorktreeGroup(["api", "web"], "feature/x");
    await assert.rejects(
      () => manager.clearRepoChat(made.name),
      (error: unknown) =>
        error instanceof SessionError && error.code === "not_found",
    );

    await manager.runRepoChat("api", "look", "agc_1a2b3c4d");
    assert.equal(manager.history("api").messages.length > 0, true);
    const text = await manager.clearRepoChat("api");
    assert.match(text, /api chat was cleared/);
    assert.equal(manager.history("api").messages.length, 0);
    assert.deepEqual(
      events
        .filter((event) => event.type === "chat.removed")
        .map((event) => event.repo),
      ["api"],
    );
    // web keeps its conversation.
    assert.equal(manager.history("web").messages.length > 0, true);
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});

test("remove_group and clear_repo_chat still work after a new manager opens the same data folder", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "mango-wt-restart-"));
  try {
    const ws = path.join(data, "ws");
    mkdirSync(ws);
    seed(ws, "api");
    seed(ws, "web");
    const first = makeManager(data, ws);
    const made = await first.manager.runGroupChat(
      "agc_1a2b3c4d",
      ["api", "web"],
      "feature/keep",
      "go",
    );
    const id = first.worktrees
      .list()
      .find((record) => record.branch === "feature/keep")?.id;
    assert.ok(id !== undefined);
    assert.match(made, new RegExp(`^Group chat ${id} `));
    await first.manager.runRepoChat("api", "look", "agc_1a2b3c4d");
    await first.manager.shutdown();

    const second = makeManager(data, ws);
    const removed = await second.manager.removeGroupChat(id);
    assert.match(removed, /feature\/keep/);
    const cleared = await second.manager.clearRepoChat("api");
    assert.match(cleared, /api chat was cleared/);
    await second.manager.shutdown();
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});
```

**File**: `scripts/tool-summary-check.ts`

**Changes**: import `delegateLabel`. Assert the four details, a wrapped call, that the prompt is absent, and that `emitMessage` uses the label.

```typescript
import {
  delegateLabel,
  proposalLabel,
  taskActivity,
  taskFields,
  toolDetail,
} from "../src/main/chat/tool-summary.ts";
```

```typescript
test("delegate tools show their arguments, not the prompt", () => {
  assert.equal(
    delegateLabel("run_group", {
      repos: ["api", "web"],
      branch: "feature/login",
      prompt: "secret task",
    }),
    "api + web · feature/login",
  );
  assert.equal(
    delegateLabel("remove_group", { group: "wt_1a2b3c4d" }),
    "wt_1a2b3c4d",
  );
  assert.equal(delegateLabel("clear_repo_chat", { repo: "api" }), "api");
  assert.equal(
    delegateLabel("run_repo", { repo: "api", prompt: "secret" }),
    "api",
  );
  assert.equal(
    delegateLabel("mcp", {
      toolName: "run_group",
      args: { repos: ["api", "web"], branch: "feature/x", prompt: "no" },
    }),
    "api + web · feature/x",
  );
  assert.equal(delegateLabel("read", { path: "/w/repo/a.ts" }), null);
  const events = eventsFor("run_group", {
    repos: ["api", "web"],
    branch: "feature/login",
    prompt: "secret task",
  });
  assert.equal(events[0]?.type, "tool");
  if (events[0]?.type !== "tool") return;
  assert.equal(events[0].summary, "api + web · feature/login");
  assert.equal(JSON.stringify(events[0]).includes("secret task"), false);
});
```

**Depends on**: Steps 1 to 5

### ✅ Step 7: Update documentation

Landed: D-31 and the three tool sections; `chat.removed` and saved ownership in the worktree, IPC, and architecture docs; `run_group` / `remove_group` / `clear_repo_chat` in the overview docs and the README. Checks: `npm run typecheck`, `check:agents` (45/45), `check:worktree` (19/19), `check:tools` (15/15), `check:sidebar` (27/27), `check:segments` (17/17) all passed. Lint: skipped, no lint binary or lint script.

Always the last step. Edit these files.

**File**: `docs/custom-tools.md`

**Changes**:

- The intro line `The decisions are D-4, D-19, D-26, and D-27` gains `D-31`.
- The "Where the code lives" row for `session-manager.ts`: `Implements run_repo, run_group, remove_group, clear_repo_chat, ask_agent, and the draft event`.
- Add three rows to the "Which chat gets which tool" table: `run_group`, `remove_group`, and `clear_repo_chat`, each `| | | yes | |`.
- Add the three tools to the mermaid map and the edges from `Agent`.
- In the "What the model is told" table, the custom agent row: `Call run_repo to work in one repo. Call run_group to change several repos on one branch. Remove a group or erase a repo chat only when told to (remove_group, clear_repo_chat). Call ask_agent ...`.
- Add `## run_group`, `## remove_group`, and `## clear_repo_chat` sections after `## run_repo` (text below).
- In "What the chat shows": `delegateLabel` draws `run_group` as `api + web · feature/login`, `remove_group` as the group id, and `clear_repo_chat` and `run_repo` as the repo name. `ask_agent` still has no special label. The prompt stays off the row.
- In "Results and errors": the delegate helper sentence says `run_group` is hand-written, because its `repos` argument is an array.
- In "Give a tool a dependency": `runRepo`, `runGroup`, `removeGroup`, `clearRepo`, and `runAgent` add one tool each.
- In "Rules": add that `run_group` makes a group and leaves it open, that a remove tool touches only what an agent tool made or reached, that this ownership is saved across a restart, and that no tool deletes a branch.
- In "Checks": the `check:agents` row mentions the new tools, add `npm run check:worktree` for the group run, the remove, the clear, the restart, and the 8-repo limit, and add `npm run check:tools` for the argument lines.

**Example Implementation**:

```markdown
## `run_group`

A custom agent chat has this tool. A repo chat, a worktree chat, and a builder chat do not (D-31). The agent uses it when one task must change two or more repos on one branch. It is the same result as `@api @web fix login` on New chat.

Arguments: `repos` (an array of 2 to 8 folder names, the same names New chat accepts after `@`), `branch` (a new branch name), and `prompt` (the whole task). All three are required and trimmed (`Pass repos (the folder names), branch, and prompt.`). The tool checks the shape itself, because `delegateTool` handles only string arguments. The prompt is at most 50 000 characters.

`runGroupChat` in `session-manager.ts`:

- Rejects an empty prompt and one longer than `DELEGATE_PROMPT_MAX`.
- Refuses at the cap of 7 busy chats (`MAX_BUSY_REPOS`) before it creates anything, so a refusal leaves nothing on disk. A group counts once.
- Calls `addWorktreeGroup`, the same function the window's dialog calls, with `fromAgent` true. It checks that there are 2 to 8 different repos from the workspace, preflights every repo, fetches `origin`, makes one worktree per repo on the new branch cut from each repo's default branch, and saves the record with `fromAgent: true`. Any failure removes what this call made, and the error starts with the repo name (`web: Could not fetch origin.`). Git's own text is never returned.
- Emits `chat.opened`, so the left menu shows the row.
- Remembers which agent chat is waiting on the group (`calledBy`), so `ask_agent` can see the chain. It forgets when the call ends.
- Uses the same send as New chat. The group agent runs with the normal repo prompt and the group lines, not the custom agent's prompt, and it does not see the caller's conversation. A question inside the group chat uses the normal question flow, and the caller keeps waiting.
- Waits until that run settles. The result is `Group chat <id> (<label>).`, a blank line, and the reply, clipped like `run_repo`'s.
- If anything fails after the group exists, the error starts with `Group chat <id> was made and stays open:`. The group is never removed by a failure.

Each call makes a new group, so a branch name that was used before fails with `conflict`. The call needs the network and an `origin` in every repo, and fails closed. The user can open the row and keep talking to the group agent after the call returns.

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
```

**File**: `docs/decisions.md`

**Changes**: add D-31 after D-30, before `## Open questions`. Add a "See also" line under D-30 and D-26 pointing to D-31.

**Example Implementation**:

```markdown
### D-31: A custom agent can start and remove a group, and clear a repo chat (accepted)

A custom agent chat has three tools. `run_group({ repos, branch, prompt })` makes one worktree per repo on the new branch (the same `addWorktreeGroup` as D-30, cut from each repo's fetched default branch), opens one group chat, sends `prompt` into it, waits, and returns the group id and the reply. The group agent runs the normal repo prompt plus the group lines, not the custom agent's prompt, so `prompt` carries the whole task. The agent picks the branch name. One call makes one new group, and a reused name fails with `conflict`. The row stays, and the user can keep talking to the group agent. A group counts once toward the 7-chat cap, which is checked before anything is created. Main also enforces at most 8 repos.

`remove_group({ group })` runs the Remove button's code on a group that `run_group` made. That group record carries `fromAgent: true` in `worktrees.json`. `clear_repo_chat({ repo })` runs Remove on a repo row for a repo that `run_repo` reached from an agent chat in this workspace, recorded in `agent-repos.json`. Both survive a restart. Both refuse while the chat is running, and a group is also refused while any copy has uncommitted changes. No tool deletes a branch. Main emits `chat.removed`, and the window drops the row and leaves the chat. The tool rows show the repos and branch, the group id, or the repo name. An agent-driven remove does not ask the user to confirm.
**Reason:** Valentin, 2026-12-19. A task that spans an API and its client should be startable and cleanable by an agent, with the same safety as when the user does it.
**Rejected:** follow-up messages into an existing group; a custom agent chat rooted in a group folder; removing the group when the `run_group` call ends; a remove tool that takes any group id; a tool that removes a single worktree or an agent chat; a base branch other than the default; a tool named `remove_repo`; keeping ownership only in memory; a confirm dialog on every agent-driven remove.
**Accepted trade-off:** creating a group needs the network and an `origin` in every repo, and fails closed. `clear_repo_chat` can erase messages the user wrote in that chat. A group agent that leaves uncommitted changes makes `remove_group` refuse.
```

**File**: `docs/worktrees.md`

**Changes**:

- The "Started from" row of the table: add `, or a custom agent's `run_group` call`.
- The Record row of the first table: a group record may also carry `fromAgent: true` when `run_group` made it.
- The line `run_repo resolves names through the workspace list only, so a worktree id fails with not_found.` stays. Add after it: `A custom agent can start a group with run_group and remove it with remove_group. Only a group whose record has fromAgent: true can be removed this way. That mark survives a restart. The remove is the same as the Remove button.`
- The Error codes row for `invalid_input` gains `more than 8 repos`.
- The Tests list gains `runGroupChat, removeGroupChat, and clearRepoChat: the run, the result, chat.opened and chat.removed, a failed fetch that leaves nothing, a reused branch, a dirty copy, a group the user made, a restart that still allows remove and clear, and the 8-repo limit`.

**File**: `docs/ipc-contract.md`

**Changes**:

- Line 125: `A custom agent chat can also call run_repo, run_group, remove_group, and clear_repo_chat. run_repo uses flow:chat.send on the named repo. run_group does what flow:worktree.addGroup and flow:chat.send do, in main. remove_group and clear_repo_chat do what flow:worktree.remove and flow:chat.reset do, in main. ...`
- Line 137: `Every event except chat.opened, chat.removed, and builder.draft also includes a runId.`
- The `chat.opened` row (line 153): `repo is the id of a chat that ask_agent or run_group just made. The window reloads flow:repos.list. It does not change the view`.
- Add a `chat.removed` row: `{ repo }` | `repo is a group that remove_group removed, or a repo whose chat clear_repo_chat erased. The window empties that chat, reloads flow:repos.list, and returns to New chat if that chat was open`.

**File**: `docs/ai-service.md` (line 100), `docs/architecture.md` (line 97), `docs/session-and-questions.md` (line 72)

**Changes**: where each says `A custom agent chat also has run_repo`, add `, run_group, remove_group, and clear_repo_chat` with a short clause: `run_group starts a group worktree on a new branch, sends a task into it, and waits; the other two remove that group or erase a repo chat the agent used`. Where they list the callbacks `createAgents` receives in `delegates`, add `runGroup`, `removeGroup`, and `clearRepo`.

**File**: `docs/architecture.md`

**Changes**: in Data ownership, add a row: `Repos run_repo reached from an agent chat` | `agent-repo-store` | `userData/agent-repos.json` | No. The worktree records row notes that a group `run_group` made has `fromAgent: true`. The store tree lists `agent-repo-store.ts`.

**File**: `README.md`

**Changes**: extend the Agents paragraph (line 15). Replace the last sentence with: `An agent can send work to one repo's chat and wait for the reply, or start a multi-repo group worktree on a new branch with a task and wait for it. When told to, it can also remove a group it started or erase a repo chat it used.` Add the new tool cases to the `check:worktree` description.

**Depends on**: Steps 1 to 6

## UI/UX Considerations

- The group row appears in the left menu through the existing `chat.opened` reload. It has the group label (`api + web · feature/login`) and the existing group Remove confirm text.
- A removed group or a cleared repo chat leaves through `chat.removed`. The user sees the row disappear. If they were looking at it, the window goes back to New chat, the same as after pressing Remove. A repo chat in a one-repo workspace stays open and empty.
- The user does not get a confirm dialog for an agent-driven remove. The guard is the prompt (remove only when told to) plus the refusals: a running chat, a dirty copy, and a group or chat the agent did not make or reach.
- The tool rows keep the tool name. The detail line shows the arguments: `run_group` is `api + web · feature/login`, `remove_group` is the group id, `clear_repo_chat` and `run_repo` are the repo name. The prompt is not shown.
- A question inside the group chat uses the normal question card in the group row. The user has to open that row to answer, because the calling agent's chat only shows a running tool.
- A failure shows as a tool error in the calling agent's chat. The text names the repo or the group.

## Edge Cases

- Fewer than 2 repos, duplicates, an unknown name, or `.`: `addWorktreeGroup` refuses (`invalid_input` or `not_found`), and the tool returns the message. Step 3.
- More than 8 repos: refused with `Pick at most 8 repos.` before any git call. Step 2.
- Blank task or one over 50 000 characters: refused before anything is created. Step 1 (blank) and Step 3 (length).
- 7 chats already busy: `conflict` with `BUSY_CAP_MESSAGE`, before any copy is made. Step 3.
- The cap fills between the check and `send`: `send` refuses, the group stays as a normal row, and the error says `Group chat wt_... was made and stays open`. The agent can then call `remove_group` with that id. Step 3.
- Missing `origin`, failed fetch, taken branch name: tool error with the repo name, nothing left behind (`undoGroup`). Existing code, covered by the Step 6 test.
- The agent reuses a branch name from an earlier call: `conflict`. The tool description tells it to pick a new name. Step 1.
- Two parallel `run_group` calls with the same branch: the second fails on preflight or `worktree add` with `conflict`, and its rollback removes only what it made. Existing code.
- The calling agent is stopped while it waits: `Cancelled` becomes `The group chat was stopped`. The group agent keeps running, the same as `run_repo`. A `remove_group` then refuses until it finishes. Step 1.
- A question in the group chat: the normal question flow runs, and the caller keeps waiting. Step 3.
- The app is closing: `addWorktreeGroup` and `send` throw `not_ready`. Existing code.
- The workspace folder changes during the call: the group's parents are no longer in the workspace, so `resolve` hides the row and `send` fails with `not_found`. `remove_group` fails with `not_found` too. The copies stay on disk, as for any hidden group.
- `remove_group` on a group with uncommitted changes: refused, nothing removed, the error names the repos. The agent can ask the group agent to commit, then call it again. Step 3.
- `remove_group` after the user removed the group by hand: the record is gone, so the call returns `That group is already gone.` Step 3.
- `remove_group` with a group the user started, or a wrong id: `not_found`, nothing touched. Step 3.
- After a restart, `remove_group` still removes a group `run_group` made, because `fromAgent` is on the record. A group from before this field existed has no mark, so it is refused. Step 3.
- An old `worktrees.json` without `fromAgent` still parses. Step 2.
- `agent-repos.json` that does not parse is renamed aside and treated as empty, so `clear_repo_chat` then refuses until `run_repo` runs again. Step 3.
- A later workspace with the same repo folder name is a different key, so `clear_repo_chat` does not treat it as reached. Step 3.
- `clear_repo_chat` on a repo the agent never ran, on a worktree id, or on an agent chat id: `not_found`. Step 3.
- After a restart, `clear_repo_chat` still clears a repo `run_repo` reached, until a successful clear removes the entry. Step 3.
- A tool row with missing arguments keeps an empty detail. Step 5.
- `clear_repo_chat` while the repo chat is running (including when the user is typing into it): `conflict`. Step 3.
- The user is viewing the chat that a tool removes: the window empties it, reloads the list, and goes back to New chat (or stays on an empty repo chat in a one-repo workspace). Step 4.
- An event arrives while a history load for that repo is running: `prepareReset` invalidates the load, so it cannot bring the slice back. Step 4.
- A group chat has no tools from this plan: it is not an agent chat, so `sessionFor` does not pass them. Step 3.

## Testing Checklist

- [x] `npm run typecheck` (it covers both the main and the renderer configs, so the new event and the `ChatStreamEvent` change are checked)
- [x] `npm run check:agents`: the event schema, the tool test, the prompt lines, the wiring (repo chat has none of the three callbacks, agent chat has all three), and the cap test
- [x] `npm run check:worktree`: the run and its result, `fromAgent` on the record, `chat.opened`, a failed fetch that leaves nothing, a reused branch, 9 repos refused, `remove_group` (the user's group refused, dirty refused, clean removed, branch kept), `clear_repo_chat`, and a second manager on the same folder that can still remove and clear
- [x] `npm run check:tools`: `run_group`, `remove_group`, `clear_repo_chat`, and `run_repo` show their arguments, and the prompt stays off the row
- [x] `npm run check:sidebar` and `check:segments` still pass (no sidebar change)
- [ ] Manual, with a real workspace of two repos that have an `origin`: create a custom agent whose prompt says to clean up after itself. Ask it to change both repos on a new branch. Check that the group row appears while it runs, the agent gets the group id and the reply, and the branch exists in both repos
- [ ] Manual: while the group row is open, press `remove_group` through the agent with an uncommitted change in a copy. The call is refused, the row stays, and nothing is deleted. Commit the change and repeat: the row leaves, the open chat goes back to New chat, and the branches stay
- [ ] Manual: have the agent run `run_repo` on `api`, then `clear_repo_chat` on `api`. The `api` conversation is empty in the window without a reload, and `web` is unchanged
- [ ] Manual: a second `run_group` with the same branch name returns a `conflict` error that names a repo, and makes no second row
- [ ] Manual: at 7 running chats the call is refused and no folder appears under `userData/worktrees/`
- [ ] Manual: restart the app, then call `remove_group` with the id of a group `run_group` made. If the copies are clean, the group is removed. A group the user started is still refused.
- [ ] Manual: the `run_group` row shows the repos and the branch, and the `remove_group` row shows the group id.

## Files to Modify

- ✅ `src/main/chat/custom-tools.ts` (Step 1)
- `src/main/chat/session-manager.ts` (Step 2 ✅, Step 3 ✅)
- ✅ `src/main/store/worktree-store.ts` (Step 2)
- ✅ `src/main/store/agent-repo-store.ts` (Step 3, new)
- ✅ `src/main/index.ts` (Step 3)
- ✅ `src/shared/ipc.ts` (Step 3 comment, Step 4 event)
- ✅ `src/renderer/state.ts` (Step 4)
- ✅ `src/renderer/app/use-session.ts` (Step 4)
- ✅ `src/main/chat/agent-prompt.ts` (Step 5)
- ✅ `src/main/chat/tool-summary.ts` (Step 5)
- ✅ `src/main/chat/stream.ts` (Step 5)
- ✅ `scripts/custom-agents-check.ts` (Step 6)
- ✅ `scripts/worktree-check.ts` (Step 6)
- ✅ `scripts/tool-summary-check.ts` (Step 6)
- ✅ `docs/custom-tools.md` (Step 7)
- ✅ `docs/decisions.md` (Step 7)
- ✅ `docs/worktrees.md` (Step 7)
- ✅ `docs/ipc-contract.md` (Step 7)
- ✅ `docs/ai-service.md` (Step 7)
- ✅ `docs/architecture.md` (Step 7)
- ✅ `docs/session-and-questions.md` (Step 7)
- ✅ `README.md` (Step 7)

## Implementation Order

1. Step 1, Step 2, and Step 4 (independent, can run in parallel).
2. Step 3 (needs Steps 1, 2, and 4 for the types, `fromAgent`, and the event).
3. Step 5 (independent of Step 3, can run in parallel with it).
4. Step 6.
5. Step 7.

Run `npm run typecheck` after Step 4 and again after Step 3, then `npm run check:agents`, `npm run check:worktree`, and `npm run check:tools` after Step 6.

## Documentation Update

See Step 7 above. It is the last implementation step and it changes eight files: the three tool sections, D-31, the worktree and IPC docs (including the new `chat.removed` event and saved ownership), the three overview docs, and the README.

## Open Questions

- Should the tool rows show their arguments (`repos` and `branch`, the group id, the repo name)? The default row may have an empty detail. This plan skips it. Decide after the first manual run.
  **Answer (2026-12-19):** Show the arguments on the tool rows now. Incorporated in Step 5: `delegateLabel` in `tool-summary.ts`.
- Should the ownership sets survive a restart? Saving them needs a field on the worktree record and a place to note which repos `run_repo` reached. This plan keeps them in memory, so after a restart the user removes old groups by hand.
  **Answer (2026-12-19):** Persist ownership so `remove_group` still works after a restart. Incorporated in Steps 2 and 3: `fromAgent` on the group record, and `agent-repos.json`.
- Should an agent-driven remove ask the user to confirm (with `ask_user_question`) when the prompt does not say to clean up? This plan relies on the prompt and the refusals. A confirm would be a prompt change only.
  **Answer (2026-12-19):** No confirm. Rely on the prompt and the refusals, as the plan says.

**Assumption:** `run_repo` also shows the repo name on its row, because that argument is otherwise empty and `clear_repo_chat` uses the same key.

## Review findings

Fixed after the seven steps, without unmarking them:

- `BranchNameSchema` is exported. `addWorktreeGroup` safeParses the branch and throws `invalid_input` on failure, so `run_group` and the window share the same check. Tests refuse `-x` and a name longer than 250 characters.
- `delegatedText` trims a delegated prompt and throws `invalid_input` when it is blank or longer than `DELEGATE_PROMPT_MAX`. `runRepoChat`, `runAgentChat`, and `runGroupChat` all call it.
- `runRepoChat` catches a failure while saving the `run_repo` mark and still returns the reply.
- `reset` drops the `agent-repos.json` entry. `clearRepoChat` no longer removes it separately.
- `delegateLabel` returns null when the args record is missing, and builds the `run_group` line with a filter-and-join.
- `stream.ts` picks the tool summary with `??`.
- `stream.ts` computes `planned` from `isCreatePlan` / `planSummary`, then picks the summary with a flat `??` chain wrapped over several lines. Same selection order as before.
- `worktree-check.ts` tests the agent-repo store: add, has, remove, two roots with the same name, and an unparseable file.
- The architecture diagram has `Manager --> AgentRepoStore`.
- `.cursor/skills/implement-plan/SKILL.md` and `prompts.md` were left unchanged.
