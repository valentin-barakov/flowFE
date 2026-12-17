---
name: ""
overview: ""
todos: []
isProject: false
---

# Custom workspace agents

## How it works

A custom agent is a saved recipe: a name, a prompt, and a set of skills. You build it once on a new **Agents** screen. When you need it, you press **Start** and Mango opens a new chat that runs that agent. The chat appears in the left menu under the agent's name.

Every agent works in the workspace folder you chose in Settings, not in one repo. It can see all the repos under that folder. The agent's prompt and skills are added to every message you send, so it behaves the way you described it.

An agent can also have its own model. In the form you pick one from the same list the chat header uses, or leave it on "Use the app model" (the global model from Settings). A chat of the agent uses its model for every message. If the saved model is no longer in the list, the chat falls back to the app model and the form shows a note.

An agent has two kinds of skills. Private skills belong to that agent only. You write them in Mango and they live in the app's data folder. You can also tick existing skills: project skills (from `.cursor/skills` in the workspace folder) and your own skills (from `~/.cursor/skills`).

An agent also has two ways to keep history:

- **Past chats.** Closing a chat only hides its row. The conversation is kept. On the agent's screen a **Past chats** list shows every chat of that agent and lets you open one again or delete it for good.
- **Memory.** A notes file that belongs to the agent. The agent reads it when a chat starts and adds what a later chat should know. Every chat of the same agent shares it. You can read and edit it on the Agents screen.

### Flow: create and start an agent

1. You open **Agents** from the chat header or the sidebar, press **New agent**, fill in the name and prompt, tick skills, and press **Save**.
2. You add private skills to the saved agent in the same screen.
3. You press **Start**. Mango makes a new chat for the agent. A row named after the agent appears in the left menu and opens.
4. Press **Start** again later and you get a second chat. Its row is named `Name 2`, then `Name 3`.
5. You send a message. Mango adds the agent's prompt and its current skill list in front of your text. Edits you saved apply from the next message.

```mermaid
sequenceDiagram
    actor User
    participant R as Renderer
    participant M as Main
    participant A as Agent store
    participant S as Chat session
    User->>R: Start on agent "Triage"
    R->>M: flow:customAgents.start { id }
    M->>A: read agent, add chat record
    A-->>M: chat id agc_1a2b3c4d, label "Triage"
    M-->>R: { name, label }
    R->>R: refresh list, open chat row
    User->>R: send "look at the failing job"
    R->>M: flow:chat.send { repo: agc_1a2b3c4d }
    M->>A: read agent, resolve skills
    A-->>M: prompt + skill files
    M->>S: send with agent binding
    S-->>R: events as usual
```

### Flow: an agent is edited or deleted while a chat is open

- Edited: the next message in every open chat uses the new prompt and skills. Messages already sent are not touched.
- Deleted: the chats that are in the menu stay there with the name they had. Sending a message shows "That agent was deleted". The chat history is still readable. **Close chat** on such a row deletes it for good, because no Agents screen could list it again. The agent's closed chats and its memory file are deleted together with the agent.
- A picked skill that no longer exists on disk is skipped, and the chat carries on.

### Flow: close a chat and come back to it later

1. You press the trash button on an agent row in the left menu and confirm **Close chat**. The row disappears. The conversation is not deleted: the chat file and the record stay, with `archived: true` on the record. A running chat cannot be closed.
2. You open **Agents** and pick the agent. Under **Past chats** you see every chat of that agent in the current workspace folder, newest first: name, date of the last message, the first thing you asked, and the number of messages. Chats that are still in the menu are listed too, marked "In the menu".
3. You press **Open** on a closed chat. Its row comes back in the menu and the chat opens with its full history. Your next message goes to the same Cursor agent when it can be resumed. If it cannot, the earlier messages are added in front of the prompt (the same restore path as after a restart).
4. You press **Delete** on a closed chat and confirm. The chat file and the record are deleted. A chat that is still in the menu has no Delete button: close it first.
5. Deleting an agent deletes its closed chats too (nothing could list them any more). Chats still in the menu stay until you close them.

```mermaid
stateDiagram-v2
    [*] --> InMenu: Start / Open
    InMenu --> Closed: Close chat (trash button)
    Closed --> InMenu: Open (Past chats)
    Closed --> [*]: Delete (Past chats)
    InMenu --> [*]: Close chat after the agent was deleted
```

Example: you start "Triage" and ask about a failing job. You close the chat on Friday. On Monday you open Agents, pick "Triage", see "Fri 16 Dec: look at the failing job, 14 messages", and press Open. The row is back and you ask the next question in the same conversation.

### Flow: the agent's memory

1. Every agent has a notes file in the app data folder: `agent-memory/<agentId>.md`. Mango creates it empty when the first message of a chat is sent.
2. The prompt of every message includes the file's absolute path with three rules: read it before you start, add short notes about what a later chat should know when you finish, and never store secrets.
3. A new chat of the same agent reads the same file. All chats of one agent share it. Agents never read each other's memory.
4. On the Agents screen, **Memory** shows the file. You can edit it, press **Save**, press **Reload** to see what the agent wrote, or clear it.
5. Deleting an agent deletes its memory file.

Example: the "Triage" agent finishes a task and appends "- Job `e2e-web` fails on Mondays because of a cache warm-up. Retry once before you open a bug." The next "Triage" chat reads this line before it looks at anything.

### Flow: a custom agent runs a repo chat

1. The custom agent's prompt tells it to call `run_repo` with a repo folder name and a message. The names are the same ones New chat accepts after `@`.
2. Mango checks the name against the repos under the workspace folder. Then it sends that message into the repo's chat, the same chat New chat would send to. The row in the left menu shows it running.
3. The custom agent waits. When the repo chat finishes, the tool result is that agent's reply, and the custom agent continues.
4. The repo chat keeps its own history. A later `run_repo` on the same repo continues that conversation. It does not open a second chat.

Example: you tell "Triage" to find a failing job. It calls `run_repo({ repo: "api", prompt: "Look at the failing job and report the cause." })`. The `api` row runs. Triage receives "The cache is cold on Mondays." and writes that into its memory.

### Flow: an agent asks a custom agent

1. Any chat can call `ask_agent` with an agent's name and a message. That is a custom agent chat or a repo chat. The name is the one on the Agents screen, matched without regard to case.
2. Mango checks that the agent exists and that the call would not loop back to an agent that is already waiting. Then it opens a **new chat** of that agent, as if you had pressed **Start**. The row appears in the left menu and runs. The message it receives starts with "Message from the Triage agent." or "Message from the api repo agent.", so it knows who asks.
3. The caller waits. When the new chat finishes, the tool result is that chat's reply, and the caller continues.
4. The new chat is a normal chat of that agent. It has its prompt, its skills, and its memory. Mango does not close it when the call ends. The row stays in the menu, and you can read it, keep talking to it, or press **Close chat** later. Another `ask_agent` call opens one more chat. It does not continue that one.

Example: the `api` repo agent finds a failing job and calls `ask_agent({ agent: "Triage", prompt: "Job e2e-web failed on the api repo. Find the cause." })`. A row `Triage` appears and runs. `api` receives the reply and carries on. Later the `web` agent makes the same call, and a row `Triage 2` appears. The user closes both rows when done.

Calls cannot go in circles. If Triage asks `api`, and `api` is waiting on Triage, the call is refused: "Triage is already waiting on this call chain." Calls can also be at most four deep.

### Flow: the workspace folder changes

Chats of an agent belong to the folder they were started in. After you pick another folder in Settings, those rows are hidden. They come back if you pick the old folder again. The agent definitions themselves are not tied to a folder.

## Overview

Add custom agents to Mango.

- An **Agents** screen to create, edit, and delete agent definitions: name, prompt, an optional model, picked skills, and private skills.
- An optional per-agent **model**. Empty means the global model from Settings. A saved model that is no longer in the models list falls back to the global model.
- **Start** opens a new chat for an agent. Each start is a new chat row in the left menu. The row shows the agent's name.
- The chat's working folder is the workspace folder from Settings. The agent sees every repo under it.
- The agent's prompt and skill list are put in front of each message sent to the Cursor agent. The SDK `systemPrompt` option is not used (it needs account enablement and is not saved on resume).
- Chats of an agent reuse the existing chat machinery: same events, same message box, same questions, same tool lines, same history file format.
- **Close chat** hides the row and keeps the conversation (`archived` flag on the chat record). A **Past chats** list on the agent's screen shows every chat of the agent, reopens a closed one, and deletes a closed one for good.
- A per-agent **memory** notes file. Its path is added to every prompt. The agent reads it first and appends what later chats should know. The Agents screen shows and edits it.
- A `run_repo` tool on custom agent chats only. It sends a message into one repo's chat, the same chat New chat uses for `@repo`, waits until that agent finishes, and returns the reply.
- An `ask_agent` tool on every chat (custom agent chats and repo chats). It opens a new chat of a custom agent, sends a message into it, waits until that chat finishes, and returns the reply. The chat stays in the left menu after the call. Mango does not close it.

**Out of scope:**

- A per-agent working folder (it is always the Settings folder).
- A second chat of one repo. `run_repo` sends into the one chat that repo already has. `ask_user`, `run_review`, and `run_architect` stay as they are, on every chat.
- Closing the chat that `ask_agent` opened when the call ends. The row stays until the user closes it. There is also no flag that marks a chat as opened by another agent, and no way for `ask_agent` to continue an existing chat.
- Import and export of agents, and sharing between machines.
- Dirty-rules tracking and the "Rules changed, start a new chat" notice for agent chats (see Pros / Cons).
- Worktrees for agent chats.
- Scheduling or unattended runs.
- "Continue from this chat": a new chat that starts with copied or summarized messages of an old one. Past chats reopen the same chat instead.
- Automatic summaries of chats, search across past chats, and automatic deletion of old chats.
- Memory shared between agents, a memory per chat, versions of the memory file, or a `remember` tool. The memory is one plain text file per agent.

**Implements / relates to:** the high-level plan `custom_workspace_agents_05b1a328.plan.md`. Records a new decision as D-26 in `docs/decisions.md` (D-25 is reserved for the ClickUp PM plan).

## Pros / Cons

**Pros**

- Reuses the per-repo chat path (`createRepoSession`, the chat file, events, questions). A new kind of chat is one new id space (`agc_xxxxxxxx`), not a new subsystem.
- The agent definition is separate from its chats. Editing an agent changes all its chats from the next message, with nothing to migrate.
- The prompt is built on every send, so it also works after a reload, a restore, and a resumed SDK agent.
- Skills are passed by file path. Skill text is not copied into the prompt, so the prompt stays short and the Cursor agent reads a skill only when it needs it.
- `window.flow` stays the only bridge. All new inputs are checked with Zod. Nothing from the renderer is used as a file path without a name check.
- New fields are optional (`agent?` on `RepoListItem`, `customAgents?` on `createSessionManager`), so existing scripts and call sites keep compiling.
- Past chats cost almost nothing: the chat record and the chat file already exist. Closing adds one flag (`archived`), and reopening is the same restore path as a restart.
- The memory is one plain file. It needs no new SDK feature, you can read and fix it, and the prompt only carries its path, so it does not grow the prompt.
- `run_repo` reuses the repo chat that New chat already sends to. The repo row, its history, its questions, and its tools stay the ones a normal chat has.
- `ask_agent` is `startAgent` plus `send` plus `whenSettled`, all of which exist for other reasons. It needs no new store field, no new IPC command, and no new screen.
- A new chat per call never lands in a chat the user is typing in, starts with clean context, and lets two callers ask the same agent at the same time. Continuity comes from the agent's memory file.
- Because the chat stays open, the user can read what the agent did, answer its questions, and keep talking to it.

**Cons**

- Skills are guidance, not a lock. The prompt tells the agent to use the listed skills. The agent can still use other tools (and other project skills, because `settingSources` stays `["project", "user"]`).
- Agent chats do not set the "rules changed" marker. Rules files are tracked per workspace root in `rules-skills-service`, and an agent chat on the root would share the marker with the default chat. The agent chats get a stub that never reports dirty. Accepted.
- Only one SDK agent file per chat. The chat file is keyed by `agc_` id, so an agent chat and a default chat on the same folder never share history. This needs an optional `chatId` in the settings store.
- Chat rows are stored in a second file (`custom-agent-chats.json`). A crash between writing the chat record and the first message leaves an empty row. The user can Close it, then Delete it from Past chats.
- Private skills and the memory file live under the app's data folder, outside the workspace. The Cursor agent must be able to read (and, for memory, write) an absolute path there. See Open Questions.
- The memory is guidance, not a guarantee. The agent can skip it, write poor notes, or fail to write. The user can always edit the file on the Agents screen.
- Two chats of one agent that run at the same time share one memory file. The last write wins.
- Closed chats are kept until you delete them, and each one is a chat file on disk. The Past chats list reads each chat file, so it shows only the 25 most recent chats of the agent.
- `run_repo` continues that repo's one conversation. It does not start a fresh chat, so an earlier conversation in that repo is part of the run.
- The custom agent stays busy while it waits for the repo chat, and the repo chat counts as busy too. Both count toward `MAX_BUSY_REPOS`. A question in the repo chat holds the custom agent until the user answers it there.
- All agent chats count toward `MAX_BUSY_REPOS = 7` like other chats.
- `ask_agent` leaves one row per call in the left menu, and one chat file and record on disk. A busy agent that is called often fills the menu until the user closes the rows. Accepted: the user decides what to keep. Closed chats are then in Past chats, as any other.
- Repo chats can now start custom agent chats, so a repo chat can use `ask_agent`, and the called agent can call `run_repo` on a repo. The cycle check and the four-deep limit stop loops. Both callers and callees count toward the seven busy chats.
- Stopping the caller does not stop the chat it opened. That row keeps running, as with `run_repo`.

**Rejected:** using the SDK `systemPrompt` option. It needs account enablement and is not saved when the agent is resumed. Prepending the prompt on each send works for every account and survives restore.

## Pseudocode

```text
Define: AGENT_CHAT_ID = "agc_" + 8 hex   (a chat of an agent; also a RepoName)
        AGENT_ID      = "agt_" + 8 hex   (a saved agent definition)

STORE (main/store/agent-store.ts)
  custom-agents.json       -> [{ id, name, prompt, model?, picks[{source,name}] }]
  custom-agent-chats.json  -> [{ id, agentId, agentName, folder, n, startedAt, archived }]
  agent-skills/<agentId>/<skillName>/SKILL.md   (private skills)
  agent-memory/<agentId>.md                     (the agent's notes)

  save(input):  reject duplicate name (case-insensitive)
                create or replace the definition (model kept only when given), dedupe picks, write atomically
  remove(id):   drop the definition, delete agent-skills/<id> and agent-memory/<id>.md;
                chat records stay (the manager deletes the closed ones, see DELETE AGENT)
  addChat(agentId, folder):
                n = 1 + highest n of records for (agentId, folder)
                label = name, or "name n" when n > 1
                startedAt = now, archived = false
  setChatClosed(id, closed): flip the archived flag
  listChats(folder, "open" | "closed" | "all")
  ensureMemory(agentId): create the notes file empty when missing, return its absolute path
  readMemory / writeMemory(agentId, text): plain text, at most 50 000 characters
  resolveSkills(agent, projectRoot):
                private skills (every folder under agent-skills/<id>)
                then each pick -> file path under project or user skills dir
                skip any file that is missing or has no valid front matter

START
  startAgent(agentId):
    folder = realpath(workspace folder)  (error if missing)
    record = addChat(agentId, folder)
    return { name: record.id, label }

SEND to chat "agc_x"
  resolve("agc_x"):
    record = store.getChat(id)           else not_found
    require record.folder == current workspace folder
    return { name: id, path: folder }
  session = sessionFor("agc_x") with binding { chatId: id, agentPrompt() }
  on send:
    agent = store.read(record.agentId)   else not_found "That agent was deleted"
    skills = store.resolveSkills(agent, folder)
    memoryFile = store.ensureMemory(agent.id)
    prompt = buildAgentPrompt({ agent, skills, memoryFile, userText, seed })
    modelId = agent.model when it is in the models list, otherwise the global model
              (a failed models lookup also means the global model)
    -> SDK send with modelId (same as a normal chat otherwise)
  chat file = chats/<hash(folder)>.<id>.json   (never the default chat's file)

RUN REPO (a tool on custom agent chats only)
  run_repo({ repo, prompt }):
    repo must be a folder name from listRepos(workspace folder)
    refuse an empty prompt, a prompt over 50 000 characters, an unknown name,
      a worktree id, and an agc_ id
    send(repo, prompt)                  (the same send New chat uses; refuses when that chat is running
                                         or when 7 chats are already running)
    wait until that run settles
    return the reply, clipped to 20 000 characters
    the full reply stays in the repo chat
  a normal repo chat does not get this tool, so a repo chat cannot start another repo chat

ASK AGENT (a tool on every chat)
  ask_agent({ agent, prompt }), called from chat `caller`:
    refuse an empty prompt and a prompt over 50 000 characters
    target = agent with this name, ignoring case          else not_found, the error lists the names
    chain = caller, then whoever is waiting on caller, and so on
    refuse when target is the agent of any chat in the chain ("already waiting on this call chain")
    refuse when the chain has 4 chats already ("nested too deep")
    record = addChat(target.id, workspace folder)         a NEW chat, never an existing one
    calledBy[record.id] = caller
    send(record.id, "Message from ...\n\n" + prompt)      (refuses at 7 running chats, like every send)
    wait until that run settles
    return the reply, clipped to 20 000 characters
    calledBy.delete(record.id)                            (in finally)
    do NOT close the chat: the row stays in the menu until the user closes it
  every chat gets this tool; only custom agent chats also get run_repo

SIDEBAR
  repos() = workspace rows + worktree rows + open agent rows (agent: true, archived == false)
  agent rows: pinned, never filtered as "idle", not counted as repos

CLOSE / REOPEN / DELETE CHAT
  closeAgentChat(id):  refuse while it runs; dispose the live session
                       agent exists  -> archived = true  (history file stays)
                       agent deleted -> delete the chat file and the record
  reopenAgentChat(id): archived = false; the row is back, history intact
  deleteAgentChat(id): only when archived; delete the chat file and the record
  agentChats(agentId): records of the agent in this folder -> summaries
                       (label, closed, startedAt, lastAt, messageCount, firstMessage),
                       newest first, at most 25

DELETE AGENT
  deleteAgent(id): closed = every archived chat of the agent
                   store.remove(id)
                   for each closed chat: delete its chat file and record
```

## Current State Analysis

**✅ Exists**

- ✅ `src/main/chat/chat-session.ts`: `createRepoSession` holds the per-chat state machine. Optional `AgentBinding` (`chatId`, `prompt`, `model`); every chat read and write passes `chatId`; `resolveModel`; `whenSettled`. COMPLETED in Step 6.
- ✅ `src/main/store/agent-store.ts`: `createCustomAgentStore`, `AgentStoreError`, definitions, chat records (`archived`, `startedAt`), private skills, `resolveSkills`, memory files. COMPLETED in Step 5.
- ✅ `src/main/chat/session-manager.ts`: `resolve(name)`, `sessionFor(name)`, `rowFor`, `repos()` (workspace rows, then worktree rows, then open agent chats), non-live `history/state/reset` (chat id for agent chats), `asSession`, `workspace()`, `repoPath(name)`, and `MAX_BUSY_REPOS`. Agent chats, close/reopen/delete, Past chats, `deleteAgent`, `runRepoChat`, `runAgentChat`, and the call chain. COMPLETED in Step 7.
- ✅ `src/main/chat/prompt.ts`: `PROJECT_WINS`, `ASK_USER`, `IMPLEMENT_PLAN`, `PR_REVIEW`, `SIDE_AGENT`, `selectSeed`, `buildPrompt`, `seedLines`, `SeedMessage`. COMPLETED in Step 3.
- ✅ `src/main/chat/agent-prompt.ts`: `buildAgentPrompt` (role, skills, memory block, `PROJECT_WINS`, `ASK_USER`, `run_repo`, `ask_agent`, seed, user text). COMPLETED in Step 3.
- ✅ `src/main/chat/agent-service.ts`: local agent with `cwd`, `settingSources: ["project", "user"]`, and `customTools`. `createAgentService` takes optional `delegates` (`runRepo`, `runAgent`) and passes them to both `customTools` call sites. A repo chat gets only `runAgent`, so its tools are `ask_user_question`, `run_review`, `run_architect`, and `ask_agent`. A custom agent chat also gets `run_repo`. COMPLETED in Step 7.
- ✅ `src/main/chat/custom-tools.ts`: `Delegates`, `run_repo` only when `runRepo` is passed, `ask_agent` only when `runAgent` is passed. `customTools(ask, runSide)` still returns the three original tools. COMPLETED in Step 7.
- ✅ `src/main/store/settings-store.ts`: `chatPath(repoPath, chatId?)`, `readChat`, `writeChat`, `hasChatHistory`, `deleteChat`, `listRepos`, `view`. A non-`agc_` id throws `Unknown chat`; a missing folder still makes `chatPath` return null. COMPLETED in Step 4.
- ✅ `src/main/store/worktree-store.ts`: the Zod-array-file pattern (quarantine corrupt files, `writeAtomic`).
- ✅ `src/main/store/atomic-write.ts`: `writeAtomic(file, data)`.
- ✅ `src/main/instructions/rules-skills-service.ts`: `parseSkill`, `renderSkill` (exported), `listSkills(repoPath)`, `FilesError`. COMPLETED in Step 2.
- ✅ `src/shared/ipc.ts`: `RepoNameSchema`, `WORKTREE_ID`, `RepoListItemSchema`, `COMMANDS`, `None`, `isCommandChannel`. The `flow:customAgents.*` commands, including chats and memory. COMPLETED in Step 8.
- ✅ `src/shared/custom-agents.ts`: ids, limits, Zod schemas (optional `model`), `AGENT_MEMORY_MAX`, `PAST_CHATS_MAX` 25, and `AgentChatSummarySchema`. Optional `agent` on `RepoListItem` and the `chat.opened` event. COMPLETED in Step 1.
- ✅ `src/main/ipc.ts`: `registerIpc` (takes the agent store), the `run()` switch with `assertNever`, `AgentStoreError` mapped to IPC errors, and `flow:cursor.openFile` / `flow:markdown.open` falling back through `manager.repoPath` for an `agc_` id. `src/main/index.ts` builds the store and passes delegates into `createAgentService`. COMPLETED in Step 8.
- ✅ `src/renderer/state.ts`: panes (`instructionsOpen`, `jiraOpen`, `clickupOpen`, `githubPrsOpen`, `githubProjectsOpen`, `customAgentsOpen`), `PaneKey`, `NO_PANE`, `paneOpen`, `closePane`, `sidebarRows` (agent rows pinned), `sidebarVisible`, `shouldLeaveAfterReset` (an agent chat stays), `screenOf` (`customAgents`), `workspaceRepos` (skips agent rows). `OpenedEvent` and the `routeEvent` early return for `chat.opened` were already present from Step 1. COMPLETED in Step 9.
- ✅ `src/renderer/app/use-chat.ts`: `startCustomAgent`, `reopenAgentChat`, `deleteAgentChat`, `closeAgentChat`; `removeWorktree` uses `workspaceRepos`. `src/renderer/app/use-session.ts`: `dispatchEvent` reloads the repo list on `chat.opened`. COMPLETED in Step 10.
- ✅ The Agents screen (`CustomAgents`, private skills, memory, Past chats), the sidebar Agents button and Close chat confirm, and the chat-header and screen wiring. COMPLETED in Steps 11 and 12.
- ✅ `src/renderer/instructions/Instructions.tsx`, `SkillsEditor.tsx`, `RulesEditor.tsx` (exports `Confirm`): the layout and form pattern for the new screen.
- ✅ `scripts/sidebar-check.ts`, `scripts/repos-check.ts`, `scripts/worktree-check.ts`: how to build a session manager with fake agents and a temp workspace.

**❌ Missing**

- ✅ A check script and an npm script. COMPLETED in Step 13.
- ✅ Docs and decision D-26. COMPLETED in Step 14.

## Implementation Steps

### ✅ Step 1: Shared contract

Landed: new `src/shared/custom-agents.ts` (ids, limits, schemas, optional `model`, `AGENT_MEMORY_MAX`, `PAST_CHATS_MAX` 25, `AgentChatSummarySchema`); optional `agent` on `RepoListItemSchema`; `chat.opened` on `EventSchema`; `OpenedEvent` and the `routeEvent` early return in `src/renderer/state.ts`. Existing `RepoListItemSchema` fields kept (`parent` stays `z.string().min(1).max(255).nullable()`, `state` stays `ChatStateSchema`).

**File**: `src/shared/custom-agents.ts` (new)

**Changes**:

- Add ids, limits, and Zod schemas for agents, picks, and private skills. An agent has an optional `model` (`AgentModelSchema`).
- Add the memory limit and the summary schema of a past chat (the last code block of this file, below).
- Define a separate `SKILL_NAME` regex. It must stay identical to `INSTRUCTION_NAME` in `src/shared/ipc.ts`. A separate copy avoids a circular import, because `ipc.ts` imports this file in Step 8.

**Code Location**: new file.

**Example Implementation**:

```ts
// Contracts for custom agents. No I/O. Main, preload, and renderer all import this file.
import { z } from "zod";

/** `agt_` plus 8 lowercase hex characters. One saved agent. */
export const AGENT_ID = /^agt_[0-9a-f]{8}$/;
/** `agc_` plus 8 lowercase hex characters. One chat of an agent. It is also a valid RepoName. */
export const AGENT_CHAT_ID = /^agc_[0-9a-f]{8}$/;

export function isAgentChatId(name: string): boolean {
  return AGENT_CHAT_ID.test(name);
}

export const AGENT_NAME_MAX = 40;
export const AGENT_PROMPT_MAX = 20_000;
export const AGENT_MAX_PICKS = 30;
export const AGENT_MODEL_MAX = 200;
export const AGENT_MAX_SKILLS = 30;
export const SKILL_DESCRIPTION_MAX = 4_000;
export const SKILL_BODY_MAX = 100_000;

// Keep this identical to INSTRUCTION_NAME in src/shared/ipc.ts.
export const SKILL_NAME = /^[a-z0-9][a-z0-9-_]{0,63}$/;

export const AgentIdSchema = z.string().regex(AGENT_ID, "Unknown agent");

export const SkillNameSchema = z
  .string()
  .regex(SKILL_NAME, "Use a lowercase name: letters, numbers, and hyphens")
  .max(64);

export const AgentNameSchema = z
  .string()
  .trim()
  .min(1, "Name the agent")
  .max(AGENT_NAME_MAX, `Use at most ${AGENT_NAME_MAX} characters`)
  .refine(
    (value) => !/[\u0000-\u001f\u007f]/.test(value),
    "Use plain text in the name",
  );

export const SkillSourceSchema = z.enum(["project", "user"]);
export type SkillSource = z.infer<typeof SkillSourceSchema>;

export const SkillPickSchema = z
  .object({ source: SkillSourceSchema, name: SkillNameSchema })
  .strict();
export type SkillPick = z.infer<typeof SkillPickSchema>;

/** A model id from the models list. Absent means the agent uses the global model from Settings. */
export const AgentModelSchema = z.string().min(1).max(AGENT_MODEL_MAX);

export const CustomAgentSchema = z
  .object({
    id: AgentIdSchema,
    name: AgentNameSchema,
    prompt: z.string().max(AGENT_PROMPT_MAX),
    /** Optional. Absent means the global model. Omit the key instead of passing `undefined`. */
    model: AgentModelSchema.optional(),
    picks: z.array(SkillPickSchema).max(AGENT_MAX_PICKS),
  })
  .strict();
export type CustomAgent = z.infer<typeof CustomAgentSchema>;

export const CustomAgentSummarySchema = z.object({
  id: AgentIdSchema,
  name: z.string().min(1).max(AGENT_NAME_MAX),
});
export type CustomAgentSummary = z.infer<typeof CustomAgentSummarySchema>;

export const PrivateSkillSchema = z
  .object({
    name: SkillNameSchema,
    description: z.string().max(SKILL_DESCRIPTION_MAX),
    body: z.string().max(SKILL_BODY_MAX),
  })
  .strict();
export type PrivateSkill = z.infer<typeof PrivateSkillSchema>;

export const PrivateSkillSummarySchema = z.object({
  name: SkillNameSchema,
  description: z.string(),
});
export type PrivateSkillSummary = z.infer<typeof PrivateSkillSummarySchema>;

/** A skill the user can tick: from the workspace's `.cursor/skills` or from `~/.cursor/skills`. */
export const SkillChoiceSchema = z.object({
  source: SkillSourceSchema,
  name: SkillNameSchema,
  description: z.string(),
});
export type SkillChoice = z.infer<typeof SkillChoiceSchema>;
```

Add at the end of the same file: the memory limit and the summary of one chat in the Past chats list.

```ts
/** The most characters the Agents screen saves in an agent's memory file. */
export const AGENT_MEMORY_MAX = 50_000;
/** The most chats the Past chats list shows for one agent. */
export const PAST_CHATS_MAX = 25;

export const MemoryTextSchema = z
  .string()
  .max(AGENT_MEMORY_MAX, `Use at most ${AGENT_MEMORY_MAX} characters`);

/** One row of the Past chats list. */
export const AgentChatSummarySchema = z.object({
  /** The `agc_` id of the chat. It is also the RepoName used by the chat commands. */
  name: z.string().regex(AGENT_CHAT_ID),
  label: z.string().min(1).max(300),
  /** True when the chat is closed (hidden from the left menu). */
  closed: z.boolean(),
  /** ISO time the chat was started. */
  startedAt: z.string().min(1),
  /** ISO time of the last user or agent message. Null when the chat has none. */
  lastAt: z.string().min(1).nullable(),
  /** Number of user and agent messages. Tool lines are not counted. */
  messageCount: z.number().int().nonnegative(),
  /** The first message the user sent, on one line, at most 120 characters. Empty when none. */
  firstMessage: z.string().max(120),
});
export type AgentChatSummary = z.infer<typeof AgentChatSummarySchema>;
```

**Depends on**: none

---

**File**: `src/shared/ipc.ts`

**Changes**:

- Add an optional `agent` flag to `RepoListItemSchema` (default absent means false). The flag is optional so scripts that build `RepoListItem` values keep type-checking under `exactOptionalPropertyTypes`.
- The commands are added in Step 8, together with their handlers, so each step type-checks.

**Code Location**: `RepoListItemSchema`.

**Example Implementation**:

```ts
export const RepoListItemSchema = z.object({
  name: RepoNameSchema,
  label: z.string().min(1).max(300),
  worktree: z.boolean(),
  parent: RepoNameSchema.nullable(),
  /** True for a chat of a custom agent. Absent means false. */
  agent: z.boolean().optional(),
  state: ChatStateNameSchema,
  pendingQuestion: z.boolean(),
  hasHistory: z.boolean(),
});
```

(Keep the fields that already exist exactly as they are. Only the `agent` line is new. `RepoNameSchema` already accepts `agc_xxxxxxxx` because it allows letters, digits, and underscore. Confirm this with the check in Step 13.)

Also add one event to `EventSchema`. `ask_agent` makes a chat row from the main process, with no window action behind it. The window drops events for a repo it does not know (`routeEvent` in `state.ts`), so it needs a signal to reload the list. The event carries `repo` so it fits the shape every other event has (`chat-session.ts` builds events with `OmitKey<FlowEvent, "repo">`, and `use-session.ts` reads `event.repo`).

```ts
// EventSchema: add after the side.ended entry
z.object({
  type: z.literal("chat.opened"),
  /** The id of the new agent chat (agc_xxxxxxxx). It is now in flow:repos.list. The window reloads the list. */
  repo: RepoNameSchema,
}),
```

(`state.ts` narrows on `FlowEvent`, so adding this event makes `npm run typecheck` fail there until the guard from Step 9 exists. Make the two small `state.ts` edits from Step 9's Data Flow note (`OpenedEvent` and the early return in `routeEvent`) in the same change as this one.)

**Depends on**: none

### ✅ Step 2: Make the skill parser and writer public

Landed: `export` on `parseSkill` and `renderSkill` in `src/main/instructions/rules-skills-service.ts`. Bodies unchanged. `Skill` stays the existing `{ name, description, body }` type from `src/shared/ipc.ts`.

**File**: `src/main/instructions/rules-skills-service.ts`

**Changes**:

- Export `parseSkill` and `renderSkill`. The agent store uses them so private skills have the same file format as project skills.

**Code Location**: the two function declarations.

**Example Implementation**:

```ts
export function parseSkill(name: string, text: string): Skill {
  // body unchanged
}

export function renderSkill(skill: Skill): string {
  // body unchanged
}
```

(Do not change the bodies. If the names or the `Skill` type differ in the file, keep that file's names and only add `export`. `Skill` is the existing `{ name, description, body }` shape.)

**Depends on**: none

### ✅ Step 3: Agent prompt

Landed: exported `seedLines` in `src/main/chat/prompt.ts` (existing seed loop: header plus one 8 000-character line per message; empty when the seed is null or empty). `buildPrompt` pushes those lines and still joins with `\n\n`, so its text is unchanged. The 20-message cap stays in `selectSeed` (the loop never applied it). New `src/main/chat/agent-prompt.ts` exports `buildAgentPrompt` with the role, instructions, skills, memory block, `PROJECT_WINS`, `ASK_USER`, `run_repo`, `ask_agent`, seed, and the user text last. `PROJECT_WINS` and `ASK_USER` were already exported.

**File**: `src/main/chat/prompt.ts`

**Changes**:

- Move the seed loop out of `buildPrompt` into an exported `seedLines(seed)` helper so the agent prompt reuses the same clipping (8 000 characters, 20 messages). `buildPrompt` returns the same text as before.

**Code Location**: the seed loop inside `buildPrompt`.

**Example Implementation**:

```ts
/** The earlier conversation, as the "Earlier in this conversation" block. Empty when there is none. */
export function seedLines(seed: readonly SeedMessage[] | null): string[] {
  // Move the existing seed loop here unchanged: it returns the lines that
  // buildPrompt currently pushes before the user's text (header, one line per
  // message, the 8 000 character clip, the 20 message cap). Return [] when seed
  // is null or empty.
}
```

In `buildPrompt`, replace the loop with `lines.push(...seedLines(seed));`.

**Depends on**: none

---

**File**: `src/main/chat/agent-prompt.ts` (new)

**Changes**:

- Build the text that goes in front of every message of an agent chat.
- Start with the role and the agent's prompt. Then the skill list with file paths. Then the memory block (the notes file's path and three rules). Then the same shared rules a normal chat gets: `PROJECT_WINS` and `ASK_USER`. `IMPLEMENT_PLAN` and `PR_REVIEW` are not added; they belong to the Mango default workflows.
- Add the seed (earlier messages) when the chat is fresh or restored.

**Code Location**: new file.

**Example Implementation**:

```ts
// The text put in front of each message of a custom agent chat. Built on every send,
// so edits to the agent apply from the next message.
import {
  ASK_USER,
  PROJECT_WINS,
  seedLines,
  type SeedMessage,
} from "./prompt.js";

export type PromptSkill = {
  /** Where the skill came from. `agent` means a private skill of this agent. */
  source: "agent" | "project" | "user";
  name: string;
  description: string;
  /** Absolute path of the SKILL.md file. */
  file: string;
};

export type AgentPromptInput = {
  agentName: string;
  prompt: string;
  skills: readonly PromptSkill[];
  /** Absolute path of this agent's notes file. The file exists (it can be empty). */
  memoryFile: string;
  workspaceRoot: string;
  text: string;
  seed: readonly SeedMessage[] | null;
};

const SOURCE_LABEL: Record<PromptSkill["source"], string> = {
  agent: "this agent's own skill",
  project: "project skill",
  user: "your skill",
};

function skillBlock(skills: readonly PromptSkill[]): string[] {
  if (skills.length === 0) return [];
  return [
    "Skills for this agent. Read a skill's file before you use it, and follow it when the task fits it:",
    ...skills.map(
      (skill) =>
        `- ${skill.name} (${SOURCE_LABEL[skill.source]}): ${skill.description.replace(/\s+/g, " ").trim()}\n  File: ${skill.file}`,
    ),
    "",
  ];
}

const RUN_REPO =
  "To work inside one repo, call run_repo with that repo's folder name and the message it should receive, and wait. The result is that repo agent's reply. The repo keeps its own chat, and this continues it. Pass one repo at a time.";

const ASK_AGENT =
  "To get help from another custom agent, call ask_agent with that agent's name and the message it should receive, and wait. The result is that agent's reply. Each call opens a new chat of that agent, so put everything it needs in the message. Do not ask an agent that is already waiting on you.";

function memoryBlock(file: string): string[] {
  return [
    "Memory for this agent. It is a notes file that you share with every other chat of this agent:",
    `File: ${file}`,
    "- Read it before you start. It can be empty.",
    "- When you finish a task, add short notes that a later chat needs: conventions you found, mistakes to avoid, decisions the user made. Remove notes that are out of date. Keep the file under 20 000 characters.",
    "- Never write secrets, tokens, passwords, or the contents of private files in it. The user can read and edit this file.",
    "",
  ];
}

export function buildAgentPrompt(input: AgentPromptInput): string {
  const lines: string[] = [
    `You are the custom agent "${input.agentName}".`,
    `You work in the workspace folder ${input.workspaceRoot}. It can hold several repos. Look at the repo you need before you change anything.`,
    "",
  ];
  const instructions = input.prompt.trim();
  if (instructions !== "") lines.push("Your instructions:", instructions, "");
  lines.push(...skillBlock(input.skills));
  lines.push(...memoryBlock(input.memoryFile));
  lines.push(PROJECT_WINS, "", ASK_USER, "", RUN_REPO, "", ASK_AGENT, "");
  lines.push(...seedLines(input.seed));
  lines.push(input.text);
  return lines.join("\n");
}
```

(A normal repo chat's prompt (`buildPrompt`) is not changed. A repo agent learns about `ask_agent` from the tool's description, and from the list of names in the `not_found` error. This keeps the "five fixed lines" of `buildPrompt` and its tests as they are.)

(`PROJECT_WINS` and `ASK_USER` are the existing exported constants. If any of them is not exported today, add `export` to it in `prompt.ts`; the file currently exports them for the other prompts. The seed block and user text come last so the user's message is the end of the prompt, as in `buildPrompt`.)

**Depends on**: Step 3 (`prompt.ts` change first)

### ✅ Step 4: Settings store: chat id

Landed: `readChat`, `writeChat`, and `hasChatHistory` take an optional `chatId`. Omitted, the file stays `chats/<folderId>.json`. An `agc_` id uses `chats/<folderId>.<chatId>.json`. A bad id throws `Error("Unknown chat")` from `chatPath` (reads return `EMPTY_CHAT`, `hasChatHistory` returns false, writes and `deleteChat` throw). `deleteChat(repoPath, chatId)` uses `rmSync(file, { force: true })`, so a missing file is a no-op. Deviation: `chatPath` still returns `null` when the folder is missing or not a directory, and the three existing functions keep `readJson` / `writeJson` and the size plus agentId-only history check. `deleteChat` throws `Choose a folder before saving the chat.` when `chatPath` returns null, so it never calls `rmSync` with null. Step 7's `discardAgentChat` already catches that.

**File**: `src/main/store/settings-store.ts`

**Changes**:

- Give `chatPath`, `readChat`, `writeChat`, and `hasChatHistory` an optional `chatId`. Without it the path is `chats/<folderId>.json` as today. With an `agc_` id it is `chats/<folderId>.<chatId>.json`. An agent chat on the workspace root and the default chat on the same root never share a file.
- An id that is not an agent chat id is rejected: reads return the empty chat, writes throw. This keeps a renderer-supplied string out of a file name.
- New `deleteChat(repoPath, chatId)` removes an agent chat's file for good. `chatId` is required, so the default chat of a folder can never be deleted through it. Closing a chat does not use it; only Delete in Past chats and the cleanup after an agent is deleted do.

**Code Location**: `chatPath`, and the four chat functions in the store object and its type, plus the new `deleteChat` (add it to the object the store returns).

**Example Implementation**:

```ts
import { AGENT_CHAT_ID } from "../../shared/custom-agents.js";

// in the SettingsStore type
readChat(repoPath: string, chatId?: string): ChatFile;
writeChat(repoPath: string, chat: ChatFile, chatId?: string): void;
hasChatHistory(repoPath: string, chatId?: string): boolean;
/** Deletes the chat file of an agent chat. Does nothing when the file is already gone. Throws for an id that is not an `agc_` id. */
deleteChat(repoPath: string, chatId: string): void;
```

```ts
function chatPath(repoPath: string, chatId?: string): string {
  const folderId = createHash("sha256")
    .update(realpathSync(repoPath))
    .digest("hex");
  if (chatId === undefined) return path.join(chatsDir, `${folderId}.json`);
  if (!AGENT_CHAT_ID.test(chatId)) throw new Error("Unknown chat");
  return path.join(chatsDir, `${folderId}.${chatId}.json`);
}
```

```ts
readChat(repoPath, chatId) {
  let file: string;
  try {
    file = chatPath(repoPath, chatId);
  } catch {
    return emptyChat();
  }
  // existing read, parse, and quarantine logic, using `file`
},
writeChat(repoPath, chat, chatId) {
  writeAtomic(chatPath(repoPath, chatId), JSON.stringify(chat));
},
hasChatHistory(repoPath, chatId) {
  try {
    return existsSync(chatPath(repoPath, chatId));
  } catch {
    return false;
  }
},
deleteChat(repoPath, chatId) {
  rmSync(chatPath(repoPath, chatId), { force: true });
},
```

(Add `rmSync` to the file's existing `node:fs` import. `chatPath` throws for a bad id, so `deleteChat` never builds a path from an unchecked string. If the file is gone, `force: true` makes it a no-op.)

(Use the file's real names: if the existing code uses a different helper than `emptyChat()` for the empty chat, use that one. Keep every other line of the three functions as is. The existing `hasChatHistory` may check the message count; keep that check and only change how the path is built.)

**Depends on**: Step 1

### ✅ Step 5: Agent store

Landed: new `src/main/store/agent-store.ts` — `createCustomAgentStore`, `AgentStoreError`, `AgentChatRecord`; `custom-agents.json`, `custom-agent-chats.json` (`archived`, `startedAt`, highest-n numbering), `agent-skills/`, `agent-memory/`.

Review fixes: `PromptSkill` lives in `src/shared/custom-agents.ts`. The store and `agent-prompt.ts` both import it from there.

**File**: `src/main/store/agent-store.ts` (new)

**Changes**:

- Persist agent definitions and agent chat records, and manage private skills.
- Errors use one class, `AgentStoreError`, with a code the IPC layer maps.
- A corrupt JSON file is renamed to `*.corrupt` and treated as empty (same as `worktree-store.ts`).
- `resolveSkills` returns the files the prompt will list.
- A chat record has `startedAt` and `archived`. `setChatClosed` flips `archived`. `listChats(folder, which)` returns the open, the closed, or all chats of a folder. `chatsOf(agentId)` returns the chats of an agent in every folder. A new chat is numbered one more than the highest number in use, so deleting a chat never makes two rows share a label.
- Memory: `ensureMemory(agentId)` creates `agent-memory/<agentId>.md` empty when it is missing and returns its absolute path. `readMemory` and `writeMemory` give the Agents screen plain text access. `remove(agentId)` deletes the file.

**Code Location**: new file.

**Example Implementation**:

```ts
// userData/custom-agents.json        the agents
// userData/custom-agent-chats.json   their chats (one record per row in the left menu)
// userData/agent-skills/<agentId>/<name>/SKILL.md   each agent's own skills
// userData/agent-memory/<agentId>.md                 each agent's notes
// Every write goes through writeAtomic.
import { randomBytes } from "node:crypto";
import {
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  type Dirent,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import {
  AGENT_CHAT_ID,
  AGENT_ID,
  AGENT_MAX_SKILLS,
  AGENT_MEMORY_MAX,
  AGENT_NAME_MAX,
  AgentIdSchema,
  CustomAgentSchema,
  SKILL_NAME,
  type CustomAgent,
  type PrivateSkill,
  type PrivateSkillSummary,
  type SkillChoice,
  type SkillPick,
} from "../../shared/custom-agents.js";
import type { PromptSkill } from "../chat/agent-prompt.js";
import {
  parseSkill,
  renderSkill,
} from "../instructions/rules-skills-service.js";
import { writeAtomic } from "./atomic-write.js";

const ChatRecordSchema = z.object({
  id: z.string().regex(AGENT_CHAT_ID),
  agentId: AgentIdSchema,
  /** The agent's name when the chat was started. Shown after the agent is deleted. */
  agentName: z.string().min(1).max(AGENT_NAME_MAX),
  /** The realpath of the workspace folder the chat was started in. */
  folder: z.string().min(1),
  /** 1 for the first chat of this agent in this folder, 2 for the second, and so on. */
  n: z.number().int().min(1),
  /** ISO time the chat was started. */
  startedAt: z.string().min(1),
  /** True when the chat is closed: no row in the left menu, history kept. */
  // Required, with no `.default`: `readList` takes a `ZodType<T[]>`, and a default would make the schema's input
  // type differ from T. The feature is new, so no existing file lacks the field.
  archived: z.boolean(),
});
export type AgentChatRecord = z.infer<typeof ChatRecordSchema>;

export class AgentStoreError extends Error {
  readonly code: "invalid_input" | "not_found" | "conflict" | "io_error";
  readonly retryable = false;
  constructor(code: AgentStoreError["code"], message: string) {
    super(message);
    this.name = "AgentStoreError";
    this.code = code;
  }
}

export type CustomAgentStore = {
  list(): CustomAgent[];
  read(id: string): CustomAgent;
  save(input: {
    id?: string;
    name: string;
    prompt: string;
    /** Omit the key for "use the global model". */
    model?: string;
    picks: SkillPick[];
  }): CustomAgent;
  remove(id: string): void;
  skillChoices(projectRoot: string): SkillChoice[];
  listSkills(agentId: string): PrivateSkillSummary[];
  readSkill(agentId: string, name: string): PrivateSkill;
  writeSkill(agentId: string, skill: PrivateSkill): PrivateSkill;
  deleteSkill(agentId: string, name: string): void;
  resolveSkills(agent: CustomAgent, projectRoot: string): PromptSkill[];
  readMemory(agentId: string): string;
  writeMemory(agentId: string, text: string): string;
  /** Creates the notes file empty when it is missing. Returns its absolute path. */
  ensureMemory(agentId: string): string;
  addChat(agentId: string, folder: string): AgentChatRecord;
  getChat(id: string): AgentChatRecord | null;
  /** "open" = in the left menu, "closed" = archived, "all" = both. */
  listChats(
    folder: string,
    which: "open" | "closed" | "all",
  ): AgentChatRecord[];
  /** Every chat of one agent, in every folder. */
  chatsOf(agentId: string): AgentChatRecord[];
  setChatClosed(id: string, closed: boolean): AgentChatRecord;
  /** Deletes the record only. The chat file is deleted by the session manager. */
  removeChat(id: string): void;
  chatLabel(record: AgentChatRecord): string;
};

function readList<T>(file: string, schema: z.ZodType<T[]>): T[] {
  if (!existsSync(file)) return [];
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  try {
    const parsed = schema.safeParse(JSON.parse(raw) as unknown);
    if (parsed.success) return parsed.data;
  } catch {
    // not JSON: quarantine below
  }
  try {
    renameSync(file, `${file}.${Date.now()}.corrupt`);
  } catch {
    // the next write replaces the file
  }
  return [];
}

function freshId(prefix: "agt" | "agc", taken: ReadonlySet<string>): string {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = `${prefix}_${randomBytes(4).toString("hex")}`;
    if (!taken.has(id)) return id;
  }
  throw new AgentStoreError("io_error", "Could not choose an id. Try again.");
}

function namesIn(dir: string): string[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter(
      (entry) =>
        (entry.isDirectory() || entry.isSymbolicLink()) &&
        SKILL_NAME.test(entry.name),
    )
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}

function describe(name: string, file: string): string | null {
  try {
    return parseSkill(name, readFileSync(file, "utf8")).description;
  } catch {
    return null;
  }
}

function dedupe(picks: readonly SkillPick[]): SkillPick[] {
  const seen = new Set<string>();
  const kept: SkillPick[] = [];
  for (const pick of picks) {
    const key = `${pick.source}:${pick.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push({ source: pick.source, name: pick.name });
  }
  return kept;
}

export function createCustomAgentStore(options: {
  userDataDir: string;
  /** Defaults to ~/.cursor/skills. A check passes a temp folder. */
  userSkillsDir?: string;
}): CustomAgentStore {
  const agentsFile = path.join(options.userDataDir, "custom-agents.json");
  const chatsFile = path.join(options.userDataDir, "custom-agent-chats.json");
  const skillsRoot = path.join(options.userDataDir, "agent-skills");
  const memoryRoot = path.join(options.userDataDir, "agent-memory");
  const userSkillsDir =
    options.userSkillsDir ?? path.join(os.homedir(), ".cursor", "skills");

  function writeJson(file: string, value: unknown): void {
    try {
      writeAtomic(file, JSON.stringify(value, null, 2));
    } catch {
      throw new AgentStoreError(
        "io_error",
        "Could not save. Check the disk and try again.",
      );
    }
  }

  const list = (): CustomAgent[] =>
    readList(agentsFile, z.array(CustomAgentSchema));
  const chats = (): AgentChatRecord[] =>
    readList(chatsFile, z.array(ChatRecordSchema));

  function read(id: string): CustomAgent {
    const found = AGENT_ID.test(id)
      ? list().find((agent) => agent.id === id)
      : undefined;
    if (found === undefined)
      throw new AgentStoreError("not_found", "That agent was deleted");
    return found;
  }

  function skillsDirOf(agentId: string): string {
    if (!AGENT_ID.test(agentId))
      throw new AgentStoreError("invalid_input", "Unknown agent");
    return path.join(skillsRoot, agentId);
  }

  function skillFile(agentId: string, name: string): string {
    if (!SKILL_NAME.test(name))
      throw new AgentStoreError("invalid_input", "Use a lowercase skill name");
    return path.join(skillsDirOf(agentId), name, "SKILL.md");
  }

  function memoryPath(agentId: string): string {
    if (!AGENT_ID.test(agentId))
      throw new AgentStoreError("invalid_input", "Unknown agent");
    return path.join(memoryRoot, `${agentId}.md`);
  }

  function setClosed(id: string, closed: boolean): AgentChatRecord {
    const all = chats();
    const index = all.findIndex((record) => record.id === id);
    const found = all[index];
    if (found === undefined)
      throw new AgentStoreError("not_found", "That chat is gone");
    const updated: AgentChatRecord = { ...found, archived: closed };
    all[index] = updated;
    writeJson(chatsFile, all);
    return updated;
  }

  function readSkill(agentId: string, name: string): PrivateSkill {
    read(agentId);
    try {
      const skill = parseSkill(
        name,
        readFileSync(skillFile(agentId, name), "utf8"),
      );
      return {
        name: skill.name,
        description: skill.description,
        body: skill.body,
      };
    } catch (error) {
      if (error instanceof AgentStoreError) throw error;
      throw new AgentStoreError("not_found", "That skill is missing");
    }
  }

  return {
    list,
    read,

    save(input) {
      const agents = list();
      const wanted = input.name.toLowerCase();
      const clash = agents.find(
        (agent) => agent.id !== input.id && agent.name.toLowerCase() === wanted,
      );
      if (clash !== undefined) {
        throw new AgentStoreError(
          "conflict",
          "Another agent already has that name",
        );
      }
      const picks = dedupe(input.picks);
      if (input.id !== undefined) {
        const index = agents.findIndex((agent) => agent.id === input.id);
        if (index === -1)
          throw new AgentStoreError("not_found", "That agent was deleted");
        const saved: CustomAgent = {
          id: input.id,
          name: input.name,
          prompt: input.prompt,
          ...(input.model !== undefined ? { model: input.model } : {}),
          picks,
        };
        agents[index] = saved;
        writeJson(agentsFile, agents);
        return saved;
      }
      const saved: CustomAgent = {
        id: freshId("agt", new Set(agents.map((agent) => agent.id))),
        name: input.name,
        prompt: input.prompt,
        ...(input.model !== undefined ? { model: input.model } : {}),
        picks,
      };
      writeJson(agentsFile, [...agents, saved]);
      return saved;
    },

    remove(id) {
      const agents = list();
      if (!agents.some((agent) => agent.id === id)) {
        throw new AgentStoreError("not_found", "That agent was deleted");
      }
      writeJson(
        agentsFile,
        agents.filter((agent) => agent.id !== id),
      );
      rmSync(skillsDirOf(id), { recursive: true, force: true });
      rmSync(memoryPath(id), { force: true });
    },

    skillChoices(projectRoot) {
      const from = (
        source: SkillChoice["source"],
        dir: string,
      ): SkillChoice[] =>
        namesIn(dir).flatMap((name) => {
          const description = describe(name, path.join(dir, name, "SKILL.md"));
          return description === null ? [] : [{ source, name, description }];
        });
      return [
        ...from("project", path.join(projectRoot, ".cursor", "skills")),
        ...from("user", userSkillsDir),
      ];
    },

    listSkills(agentId) {
      read(agentId);
      return namesIn(skillsDirOf(agentId)).flatMap((name) => {
        const description = describe(name, skillFile(agentId, name));
        return description === null ? [] : [{ name, description }];
      });
    },

    readSkill,

    writeSkill(agentId, skill) {
      read(agentId);
      const file = skillFile(agentId, skill.name);
      if (
        !existsSync(file) &&
        namesIn(skillsDirOf(agentId)).length >= AGENT_MAX_SKILLS
      ) {
        throw new AgentStoreError(
          "conflict",
          `An agent can have at most ${AGENT_MAX_SKILLS} skills`,
        );
      }
      const description = skill.description.trim();
      if (description === "")
        throw new AgentStoreError(
          "invalid_input",
          "Describe when to use the skill",
        );
      try {
        writeAtomic(
          file,
          renderSkill({ name: skill.name, description, body: skill.body }),
        );
      } catch {
        throw new AgentStoreError(
          "io_error",
          "Could not save the skill. Try again.",
        );
      }
      return readSkill(agentId, skill.name);
    },

    deleteSkill(agentId, name) {
      read(agentId);
      const dir = path.dirname(skillFile(agentId, name));
      if (!existsSync(dir))
        throw new AgentStoreError("not_found", "That skill is missing");
      rmSync(dir, { recursive: true, force: true });
    },

    resolveSkills(agent, projectRoot) {
      const found: PromptSkill[] = [];
      for (const name of namesIn(skillsDirOf(agent.id))) {
        const file = skillFile(agent.id, name);
        const description = describe(name, file);
        if (description !== null)
          found.push({ source: "agent", name, description, file });
      }
      for (const pick of agent.picks) {
        const base =
          pick.source === "project"
            ? path.join(projectRoot, ".cursor", "skills")
            : userSkillsDir;
        const file = path.join(base, pick.name, "SKILL.md");
        const description = describe(pick.name, file);
        if (description !== null)
          found.push({
            source: pick.source,
            name: pick.name,
            description,
            file,
          });
      }
      return found;
    },

    readMemory(agentId) {
      read(agentId);
      try {
        return readFileSync(memoryPath(agentId), "utf8");
      } catch {
        return "";
      }
    },

    writeMemory(agentId, text) {
      read(agentId);
      if (text.length > AGENT_MEMORY_MAX) {
        throw new AgentStoreError(
          "invalid_input",
          `Use at most ${AGENT_MEMORY_MAX} characters`,
        );
      }
      try {
        writeAtomic(memoryPath(agentId), text);
      } catch {
        throw new AgentStoreError(
          "io_error",
          "Could not save the memory. Try again.",
        );
      }
      return text;
    },

    ensureMemory(agentId) {
      read(agentId);
      const file = memoryPath(agentId);
      if (!existsSync(file)) {
        try {
          writeAtomic(file, "");
        } catch {
          throw new AgentStoreError(
            "io_error",
            "Could not create the memory file. Check the disk and try again.",
          );
        }
      }
      return file;
    },

    addChat(agentId, folder) {
      const agent = read(agentId);
      const all = chats();
      const highest = Math.max(
        0,
        ...all
          .filter(
            (record) => record.agentId === agentId && record.folder === folder,
          )
          .map((record) => record.n),
      );
      const record: AgentChatRecord = {
        id: freshId("agc", new Set(all.map((item) => item.id))),
        agentId,
        agentName: agent.name,
        folder,
        n: highest + 1,
        startedAt: new Date().toISOString(),
        archived: false,
      };
      writeJson(chatsFile, [...all, record]);
      return record;
    },

    getChat(id) {
      return chats().find((record) => record.id === id) ?? null;
    },

    listChats(folder, which) {
      return chats().filter(
        (record) =>
          record.folder === folder &&
          (which === "all" || (which === "closed") === record.archived),
      );
    },

    chatsOf(agentId) {
      return chats().filter((record) => record.agentId === agentId);
    },

    setChatClosed: setClosed,

    removeChat(id) {
      writeJson(
        chatsFile,
        chats().filter((record) => record.id !== id),
      );
    },

    chatLabel(record) {
      const current = list().find((agent) => agent.id === record.agentId);
      const name = current?.name ?? record.agentName;
      return record.n > 1 ? `${name} ${record.n}` : name;
    },
  };
}
```

(If `parseSkill` returns more than `{ name, description, body }`, the snippets above only read those three fields. `Dirent` may need `Dirent<string>` on a newer `@types/node`; use whatever the file's TypeScript accepts.)

**Data Flow**: the definition is written by `save` and read by `read` on every send and by the Agents screen. A chat record is written by `addChat` on Start and read by the session manager on every `resolve`. The label is derived from the current agent name, with the saved name as a fallback. `setChatClosed` is written by Close chat and Open (Past chats), and read back by `listChats` when the left menu and the Past chats list are built. The memory file is written by `writeMemory` (the Agents screen) and by the Cursor agent itself (it edits the file at the path in the prompt), and it is read by `readMemory` and by the agent. `ensureMemory` runs on every send so the file always exists.

**Depends on**: Steps 1, 2, 3

### ✅ Step 6: Chat session: agent binding

Landed: optional `AgentBinding` on `createRepoSession` (`chatId`, `prompt`, `model`); chat reads and writes pass `chatId`; `resolveModel`; `whenSettled` (`RunSettlement` on the run, set in `settle`, `stopped` from `dispose`). No `ChatStore` type — `SettingsStore` already takes optional `chatId` (Step 4). `prompt()` runs once before the user-message write (seed `fresh ? seed : null`, outside the `try`, so a deleted agent leaves the file unwritten) and again after `ensure` for the text sent (`fresh || ensured.restored`; `restored` is only known then).

Review fixes: `resolveModel` keeps calling `listModels`. That call is already cached on the chat's agent service, so only the first send of an agent with its own model lists models. A comment in `resolveModel` says so.

**File**: `src/main/chat/chat-session.ts`

**Changes**:

- Add an optional `agent` binding to `createRepoSession`: `{ chatId, prompt(text, seed), model() }`.
- When the binding's `model()` names a model that is in the models list, that model is used for `ensure` and `beginSend` instead of the global model. Otherwise (no model, not in the list, or the models lookup failed) the global model is used.
- Every `store.readChat(repoPath)` and `store.writeChat(repoPath, chat)` call passes `agent?.chatId` as the third argument. Without a binding it is `undefined` and nothing changes.
- When a binding exists, the prompt comes from `agent.prompt(text, seed)`. Otherwise `buildPrompt` as today.
- `prompt()` can throw a `SessionError("not_found", ...)` (agent deleted). The send path must call it before it writes anything, so a failed send leaves the chat file as it was.
- Add `whenSettled(runId)`. It resolves when that run reaches `settle`, or immediately when the run has already settled. `run_repo` uses it to wait for a repo chat. `dispose` resolves a pending wait with status `stopped`, so a closing app does not leave the tool waiting.

**Code Location**: the options type and top of `createRepoSession`, each `readChat` / `writeChat` call (about lines 124, 133, 174, 181, 211, 271, 320, 464, 495, 517, 527), and the `buildPrompt(...)` call in the send path (about line 215).

**Example Implementation**:

```ts
export type AgentBinding = {
  /** The `agc_` id. It names the chat file. */
  chatId: string;
  /** Builds the full prompt. Throws SessionError("not_found") when the agent was deleted. */
  prompt(text: string, seed: readonly SeedMessage[] | null): string;
  /** The agent's own model id, or null for "use the global model". Throws SessionError("not_found") when the agent was deleted. */
  model(): string | null;
};

export type RepoSessionOptions = {
  // existing fields
  agent?: AgentBinding;
};
```

```ts
// at the top of createRepoSession
const chatId = options.agent?.chatId;
const readChat = () => options.store.readChat(options.repoPath, chatId);
const writeChat = (chat: ChatFile) =>
  options.store.writeChat(options.repoPath, chat, chatId);
```

Then replace every `options.store.readChat(options.repoPath)` with `readChat()` and every `options.store.writeChat(options.repoPath, x)` with `writeChat(x)`. Use the local names this file already uses (`store.readChat(repoPath)`). The `ChatStore` type used by the session gains the optional third and second argument:

```ts
type ChatStore = {
  readChat(repoPath: string, chatId?: string): ChatFile;
  writeChat(repoPath: string, chat: ChatFile, chatId?: string): void;
  // other members unchanged
};
```

In the send path, where the prompt is built:

```ts
const seedMessages = fresh || ensured.restored ? seed : null;
const prompt = options.agent
  ? options.agent.prompt(text, seedMessages)
  : buildPrompt(text, seedMessages);
```

Order matters: compute `prompt` before the code that appends the user message to the chat file and before `beginSend`. If `options.agent.prompt` throws, `send` rejects and the existing error mapping reports it.

The model for this send is resolved once, inside the `try` after the state is `streaming`, and used by both `agents.ensure` and `agents.beginSend` (today both read `current.model`). `agents.listModels(key)` reads the cached catalog, so it is cheap after the first call.

```ts
// before agents.ensure(...), inside the try block
const modelId = await resolveModel(key, current.model);

// next to send()
async function resolveModel(
  apiKey: string,
  globalModel: string,
): Promise<string> {
  const wanted = options.agent?.model() ?? null;
  if (wanted === null || wanted === globalModel) return globalModel;
  try {
    const listed = await agents.listModels(apiKey);
    return listed.some((item) => item.id === wanted) ? wanted : globalModel;
  } catch {
    // The lookup failed (offline, bad key). The send itself reports a real auth error.
    return globalModel;
  }
}
```

Then replace `modelId: current.model` with `modelId` in both the `ensure` call and the `beginSend` call. Without a binding `wanted` is `null`, so a normal chat still uses `current.model` and does not call `listModels`. (`options.agent?.model()` can throw `not_found` for a deleted agent. `prompt()` already throws for the same reason earlier, so this is not reached then.)

`whenSettled` goes in the same file. `RunRecord` (about line 51) gains an optional `outcome`. The session type and the returned object gain `whenSettled`.

```ts
export type RunSettlement = {
  status: "done" | "stopped" | "error";
  text: string;
  /** Set when status is "error": the message settle already reported. */
  message?: string;
};

// on RunRecord
outcome?: RunSettlement;

// next to `let pending`
const waiters = new Map<string, (result: RunSettlement) => void>();

function finishWait(runId: string, result: RunSettlement): void {
  const waiter = waiters.get(runId);
  if (waiter === undefined) return;
  waiters.delete(runId);
  waiter(result);
}

function whenSettled(runId: string): Promise<RunSettlement> {
  if (run !== null && run.id === runId && run.outcome !== undefined) return Promise.resolve(run.outcome);
  return new Promise((resolve) => {
    waiters.set(runId, resolve);
  });
}
```

At the end of `settle`, after the chat file is written and before `state` is set back to ready:

```ts
const outcome: RunSettlement = {
  status: kind === "end" ? "done" : kind,
  text: currentRun.text,
  ...(failure !== undefined ? { message: failure.message } : {}),
};
currentRun.outcome = outcome;
finishWait(currentRun.id, outcome);
```

In `dispose`, the branch that marks an unfinished run settled also releases the waiter. The repo chat is not cancelled by this: `dispose` already stops that session, and this only stops the wait from hanging.

```ts
if (run && !run.settled) {
  run.abandoned = true;
  run.settled = true;
  const outcome: RunSettlement = { status: "stopped", text: run.text };
  run.outcome = outcome;
  finishWait(run.id, outcome);
}
```

Add `whenSettled` to the object `createRepoSession` returns, next to `state`.

**Depends on**: Steps 3, 4

### ✅ Step 7: Session manager

Landed: agent chats on the session manager (`startAgent`, close/reopen/delete, Past chats, `deleteAgent`, `runRepoChat`, `runAgentChat`, call chain, `NO_DIRTY` binding); `Delegates` with `run_repo` and `ask_agent` in `custom-tools.ts`; optional `delegates` on `createAgentService`. Deviations: `NO_DIRTY` is `Pick<RulesSkills, "seenDirty" | "clearDirty">` (no `FilesService` type; the session only calls those two); reset writes `{ agentId: null, messages: [], contextTokens: null }` because `emptyChat()` is not exported; non-live agent `state` sets `instructionsPending` false; a refused `runAgentChat` `send` also disposes the session `send` already inserted.

Review fixes: `runRepoChat` refuses when that repo is already in `calledBy`, and `finally` deletes the link only when it still belongs to this caller. Stopping or disposing a session clears `calledBy` entries whose caller is that session. `settledReply` is shared by `runRepoChat` and `runAgentChat`. A refused `runAgentChat` emits `chat.opened` after `discardAgentChat`. `deleteAgentChat` awaits `disposeIdleSession`. `send` refuses an archived chat with `conflict`. `delegateTool` builds `run_repo`, `ask_agent`, and the side tools.

**File**: `src/main/chat/session-manager.ts`

**Changes**:

- Add the optional `customAgents` store to the options.
- `resolve(name)` understands `agc_` ids: the record must exist and its folder must equal the current workspace folder, and the chat path is that folder.
- `sessionFor` passes an agent binding and a stub `files` (never dirty) for agent chats.
- `repos()` appends one row per open (not closed) agent chat in the current folder.
- Non-live `history`, `state`, and `reset` use the chat id for the chat file.
- The agent binding adds the memory file path to the prompt (`ensureMemory` on every send).
- New `startAgent(agentId)`.
- New `closeAgentChat(name)` (hide the row, keep the conversation), `reopenAgentChat(name)`, `deleteAgentChat(name)` (closed chats only, deletes for good), `agentChats(agentId)` (the Past chats list), and `deleteAgent(agentId)` (deletes the agent and its closed chats).
- New `runRepoChat(repo, prompt)`. A custom agent chat passes it to `createAgents` as `runRepo`. A repo chat does not.
- New `runAgentChat(callerName, agentName, prompt)`. Every chat passes it to `createAgents` as `runAgent`, bound to its own name. It opens a new chat of the named agent, sends into it, waits, and returns the reply. It does not close that chat afterwards.
- A chat of a deleted agent has nothing to come back to, so Close chat on it deletes it for good.

**Code Location**: imports, options type, helpers near `resolve`, `sessionFor`, `repos`, `history/state/reset`, the returned object, and the `SessionManager` type.

**Example Implementation**:

```ts
import {
  PAST_CHATS_MAX,
  isAgentChatId,
  type AgentChatSummary,
} from "../../shared/custom-agents.js";
import { buildAgentPrompt } from "./agent-prompt.js";
import type { Delegates } from "./custom-tools.js";
import type { AgentBinding } from "./chat-session.js";
import {
  AgentStoreError,
  type AgentChatRecord,
  type CustomAgentStore,
} from "../store/agent-store.js";
```

```ts
// SessionManager type, new members
startAgent(agentId: string): { name: string; label: string };
/** Sends into one repo's existing chat and resolves with that agent's reply. Custom agent chats call this through run_repo. */
runRepoChat(repo: string, prompt: string, callerName?: string): Promise<string>;
/** Opens a new chat of a custom agent, sends into it, waits, and resolves with its reply. Every chat calls this through ask_agent. The new chat stays open. */
runAgentChat(callerName: string, agentName: string, prompt: string): Promise<string>;
/** Hides the row and keeps the conversation. Deletes it for good when the agent no longer exists. */
closeAgentChat(name: string): Promise<void>;
/** Brings a closed chat back into the left menu. */
reopenAgentChat(name: string): { name: string; label: string };
/** Deletes a closed chat for good. */
deleteAgentChat(name: string): void;
/** The Past chats list of one agent in the current workspace folder, newest first. */
agentChats(agentId: string): AgentChatSummary[];
/** Deletes the agent, its memory, and its closed chats. Chats still in the menu stay. */
deleteAgent(agentId: string): void;
```

```ts
// options type
customAgents?: CustomAgentStore;

// createAgents gains an optional second argument. A function of one argument still fits,
// so index.ts and the existing checks stay as they are.
createAgents(ask: AskUser, delegates?: Delegates): AgentService;
```

```ts
// Agent chats never report dirty rules: the marker is per workspace root and is shared with the default chat.
const NO_DIRTY: FilesService = {
  seenDirty: () => false,
  clearDirty: () => {},
  // add a no-op for every other member of the service type that the session calls
};

function requireAgents(): CustomAgentStore {
  if (options.customAgents === undefined)
    throw new SessionError(
      "not_found",
      "Custom agents are not available",
      false,
    );
  return options.customAgents;
}

function workspaceRoot(): string {
  const current = options.store.view();
  if (current.folder === null || current.folderMissing) {
    throw new SessionError(
      "not_ready",
      "Choose a workspace folder first",
      false,
    );
  }
  return realpathSync(current.folder);
}

function agentChatPath(name: string): string {
  const record = requireAgents().getChat(name);
  const root = workspaceRoot();
  if (record === null || record.folder !== root)
    throw new SessionError("not_found", "That chat is gone", false);
  return root;
}

function agentBinding(name: string, root: string): AgentBinding {
  const agents = requireAgents();
  return {
    chatId: name,
    prompt(text, seed) {
      const record = agents.getChat(name);
      if (record === null)
        throw new SessionError("not_found", "That chat is gone", false);
      let agent;
      let memoryFile;
      try {
        agent = agents.read(record.agentId);
        memoryFile = agents.ensureMemory(agent.id);
      } catch (error) {
        // not_found: the agent was deleted. io_error: the memory file could not be created.
        if (error instanceof AgentStoreError)
          throw new SessionError(error.code, error.message, false);
        throw error;
      }
      return buildAgentPrompt({
        agentName: agent.name,
        prompt: agent.prompt,
        skills: agents.resolveSkills(agent, root),
        memoryFile,
        workspaceRoot: root,
        text,
        seed,
      });
    },
    model() {
      const record = agents.getChat(name);
      if (record === null)
        throw new SessionError("not_found", "That chat is gone", false);
      try {
        return agents.read(record.agentId).model ?? null;
      } catch (error) {
        if (error instanceof AgentStoreError)
          throw new SessionError(error.code, error.message, false);
        throw error;
      }
    },
  };
}
```

(`SessionError(code, message, retryable)` and `FilesService` follow the real signatures in `chat-session.ts` and `files`. Check the real constructor argument order when writing this; the existing throws in `session-manager.ts` show it. Use the same `not_ready` / `not_found` codes that file already uses for the same cases.)

```ts
// in resolve(name), before the worktree and workspace repo lookups
if (isAgentChatId(name)) {
  return { name, path: agentChatPath(name) };
}
```

```ts
// in sessionFor(name), where the session is created
const agent = isAgentChatId(name) ? agentBinding(name, repo.path) : undefined;
// Every chat can ask a custom agent. Only a custom agent chat can run a repo chat.
const delegates: Delegates = {
  runAgent: (agentName, prompt) => runAgentChat(name, agentName, prompt),
  ...(agent === undefined
    ? {}
    : { runRepo: (repo, prompt) => runRepoChat(repo, prompt, name) }),
};
const session = createRepoSession({
  repoName: repo.name,
  repoPath: repo.path,
  store: options.store,
  agents: options.createAgents(ask, delegates),
  files: agent === undefined ? options.files : NO_DIRTY,
  emit: options.emit,
  ...(agent === undefined ? {} : { agent }),
});
```

```ts
// in repos(), after the worktree rows and before `return rows`
const customAgents = options.customAgents;
if (customAgents !== undefined) {
  const root = workspaceRoot();
  for (const record of customAgents.listChats(root, "open")) {
    const live = sessions.get(record.id)?.state() ?? null;
    rows.push({
      name: record.id,
      label: customAgents.chatLabel(record),
      worktree: false,
      parent: null,
      agent: true,
      state: live?.state ?? (current.setupComplete ? "ready" : "needsSetup"),
      pendingQuestion: live?.pendingQuestion !== undefined,
      hasHistory: options.store.hasChatHistory(root, record.id),
    });
  }
}
```

(Use the same expressions the existing worktree rows use for `state` and `pendingQuestion`, so an agent row and a repo row read the same way. `current` is the settings view that `repos()` already read at its top.)

```ts
// non-live history / state / reset: pass the chat id
const chatId = isAgentChatId(name) ? name : undefined;
const chat = options.store.readChat(repo.path, chatId);
// ...
options.store.writeChat(repo.path, emptyChat(), chatId);
```

```ts
// new manager functions
startAgent(agentId) {
  const agents = requireAgents();
  const root = workspaceRoot();
  const record = agents.addChat(agentId, root);
  return { name: record.id, label: agents.chatLabel(record) };
},

async runRepoChat(repo, prompt, callerName) {
  const text = prompt.trim();
  if (text === "") throw new SessionError("invalid_input", "Write a message for the repo.", false);
  if (text.length > 50_000) throw new SessionError("invalid_input", "Use at most 50000 characters.", false);
  // listRepos names only. A worktree id or an agc_ id is not in that list, so this throws not_found
  // before send, which would otherwise accept a worktree.
  const record = workspaceRepo(repo);
  // Remember who is waiting on this repo chat, so ask_agent can see the whole chain (see runAgentChat).
  if (callerName !== undefined) calledBy.set(record.name, callerName);
  try {
    const started = await send(record.name, text);
    const session = sessions.get(record.name);
    if (session === undefined) throw new SessionError("not_ready", "That chat is gone", false);
    const settled = await session.whenSettled(started.runId);
    const body = settled.text.length > 20_000 ? `${settled.text.slice(0, 20_000)}\n… The repo chat has the rest.` : settled.text;
    if (settled.status === "error") throw new SessionError("agent_error", settled.message ?? "The repo chat failed", false);
    if (settled.status === "stopped") return body === "" ? "The repo chat was stopped." : `${body}\n\nThe repo chat was stopped.`;
    return body;
  } finally {
    if (callerName !== undefined) calledBy.delete(record.name);
  }
},

async runAgentChat(callerName, agentName, prompt) {
  const text = prompt.trim();
  if (text === "") throw new SessionError("invalid_input", "Write a message for the agent.", false);
  if (text.length > 50_000) throw new SessionError("invalid_input", "Use at most 50000 characters.", false);
  const agents = requireAgents();
  const root = workspaceRoot();

  const all = agents.list();
  const wanted = agentName.trim().toLowerCase();
  const target = all.find((agent) => agent.name.toLowerCase() === wanted);
  if (target === undefined) {
    const names = all.map((agent) => agent.name).join(", ");
    throw new SessionError("not_found", `No agent is named "${agentName.trim()}". Agents: ${names === "" ? "none" : names}.`, false);
  }

  // Walk up the chats that are waiting on each other. The caller is the first one.
  const chain = callChain(agents, callerName);
  if (chain.agentIds.includes(target.id)) {
    throw new SessionError("conflict", `${target.name} is already waiting on this call chain.`, false);
  }
  if (chain.depth >= MAX_CALL_DEPTH) {
    throw new SessionError("conflict", "Agents are nested too deep.", false);
  }

  // A new chat of that agent every time: the same as pressing Start. It is never an existing chat.
  const record = agents.addChat(target.id, root);
  calledBy.set(record.id, callerName);
  try {
    let started;
    try {
      started = await send(record.id, askFrom(agents, callerName, text));
    } catch (error) {
      // Refused before the run began (the cap, a missing key). Nothing was said in this chat, so drop it.
      discardAgentChat(agents, record);
      throw error;
    }
    // The run has begun and the row is in flow:repos.list. Tell the window to reload the list.
    options.emit({ type: "chat.opened", repo: record.id });
    const session = sessions.get(record.id);
    if (session === undefined) throw new SessionError("not_ready", "That chat is gone", false);
    const settled = await session.whenSettled(started.runId);
    const body = settled.text.length > 20_000 ? `${settled.text.slice(0, 20_000)}\n… The agent's chat has the rest.` : settled.text;
    if (settled.status === "error") throw new SessionError("agent_error", settled.message ?? "The agent failed", false);
    if (settled.status === "stopped") return body === "" ? "The agent was stopped." : `${body}\n\nThe agent was stopped.`;
    return body;
  } finally {
    calledBy.delete(record.id);
    // The chat is NOT closed here. Its row stays in the left menu until the user closes it.
  }
},

async closeAgentChat(name) {
  const agents = requireAgents();
  const record = agentRecord(name);
  await disposeIdleSession(name);
  if (agentExists(agents, record.agentId)) {
    // The conversation stays: only the flag changes. The next Open resumes the same chat file.
    agents.setChatClosed(name, true);
  } else {
    // The agent is gone, so no Agents screen could list this chat again.
    discardAgentChat(agents, record);
  }
},

reopenAgentChat(name) {
  const agents = requireAgents();
  agentRecord(name);
  const record = agents.setChatClosed(name, false);
  return { name: record.id, label: agents.chatLabel(record) };
},

deleteAgentChat(name) {
  const agents = requireAgents();
  const record = agentRecord(name);
  if (!record.archived) throw new SessionError("conflict", "Close the chat before you delete it", false);
  discardAgentChat(agents, record);
},

agentChats(agentId) {
  const agents = requireAgents();
  agents.read(agentId); // not_found when the agent was deleted
  const root = workspaceRoot();
  return agents
    .listChats(root, "all")
    .filter((record) => record.agentId === agentId)
    .map((record) => summarizeAgentChat(agents, record))
    .sort((a, b) => (b.lastAt ?? b.startedAt).localeCompare(a.lastAt ?? a.startedAt))
    .slice(0, PAST_CHATS_MAX);
},

deleteAgent(agentId) {
  const agents = requireAgents();
  const closed = agents.chatsOf(agentId).filter((record) => record.archived);
  agents.remove(agentId); // not_found when it is already gone, before anything else is deleted
  for (const record of closed) discardAgentChat(agents, record);
},
```

(`workspaceRepo` is the function `session-manager.ts` already has: it looks the name up in `listRepos` and throws `not_found` otherwise. Write `runRepoChat` and `runAgentChat` as function declarations, like `send`, so `sessionFor` can pass them. `runRepoChat` gets an optional third argument, `callerName`, only so the call chain is complete. The check in Step 13 calls it with two arguments, and `sessionFor` passes the third. `sessionFor` for a repo name passes no `runRepo`, so a repo chat cannot call `run_repo`, but it does get `runAgent`.)

`runAgentChat` and `runRepoChat` share this state and these helpers. Put them next to `agentChatPath`:

```ts
/** Chat that is waiting -> the chat it is waiting on, for as long as the call lasts. callee -> caller. */
const calledBy = new Map<string, string>();

/** The chain of calls is at most this many chats long, the first caller included. */
const MAX_CALL_DEPTH = 4;

/** The caller, then whoever is waiting on the caller, and so on. agentIds holds the agent of every agent chat in it. */
function callChain(
  agents: CustomAgentStore,
  from: string,
): { agentIds: string[]; depth: number } {
  const agentIds: string[] = [];
  let depth = 0;
  const seen = new Set<string>();
  for (
    let name: string | undefined = from;
    name !== undefined && !seen.has(name);
    name = calledBy.get(name)
  ) {
    seen.add(name);
    depth += 1;
    const record = isAgentChatId(name) ? agents.getChat(name) : null;
    if (record !== null) agentIds.push(record.agentId);
  }
  return { agentIds, depth };
}

/** The message the called agent receives: who asks, then the text. */
function askFrom(
  agents: CustomAgentStore,
  callerName: string,
  text: string,
): string {
  const record = isAgentChatId(callerName) ? agents.getChat(callerName) : null;
  const who =
    record !== null
      ? `the "${agents.chatLabel(record)}" agent`
      : isWorktreeId(callerName)
        ? "a worktree agent"
        : `the ${callerName} repo agent`;
  return `Message from ${who}. Your reply goes back to them as the result of their ask_agent call.\n\n${text}`;
}
```

(`isWorktreeId` is already imported in `session-manager.ts`. A worktree id is not a readable name, so a worktree caller is just "a worktree agent". For an agent chat the label is `Triage` or `Triage 2`, as in the left menu.)

These helpers go next to `agentChatPath` (they use `options`, `sessions`, and `history`, which are in scope there):

```ts
/** The record of an agent chat that belongs to the current workspace folder. */
function agentRecord(name: string): AgentChatRecord {
  if (!isAgentChatId(name))
    throw new SessionError("invalid_input", "That is not an agent chat", false);
  const record = requireAgents().getChat(name);
  if (record === null || record.folder !== workspaceRoot())
    throw new SessionError("not_found", "That chat is gone", false);
  return record;
}

function agentExists(agents: CustomAgentStore, agentId: string): boolean {
  try {
    agents.read(agentId);
    return true;
  } catch (error) {
    if (error instanceof AgentStoreError && error.code === "not_found")
      return false;
    throw error;
  }
}

/** Frees the live session of a chat. Refuses while the chat is running. */
async function disposeIdleSession(name: string): Promise<void> {
  const live = sessions.get(name);
  if (live === undefined) return;
  if (live.isBusy())
    throw new SessionError(
      "conflict",
      "Wait for the current message to finish",
      false,
    );
  sessions.delete(name);
  await live.dispose();
}

/** Deletes the chat file and the record. The folder may be gone, which is fine. */
function discardAgentChat(
  agents: CustomAgentStore,
  record: AgentChatRecord,
): void {
  try {
    options.store.deleteChat(record.folder, record.id);
  } catch {
    // The folder or the file is already gone. The record is the only thing left.
  }
  agents.removeChat(record.id);
}

function summarizeAgentChat(
  agents: CustomAgentStore,
  record: AgentChatRecord,
): AgentChatSummary {
  const talk = history(record.id).messages.filter(
    (message): message is Extract<Message, { role: "user" | "agent" }> =>
      message.role === "user" || message.role === "agent",
  );
  const first = talk.find((message) => message.role === "user");
  return {
    name: record.id,
    label: agents.chatLabel(record),
    closed: record.archived,
    startedAt: record.startedAt,
    lastAt: talk[talk.length - 1]?.at ?? null,
    messageCount: talk.length,
    firstMessage:
      first === undefined
        ? ""
        : first.text.replace(/\s+/g, " ").trim().slice(0, 120),
  };
}
```

(`deleteChat` is the store function from Step 4. The busy check mirrors `removeWorktree`: `isBusy()` then `dispose()`, and the error code is `conflict`, because `busy` is not an `ErrorCode`. `Message` is the type `session-manager.ts` already imports for `history`. The real file declares functions and lists them in the returned object, as for `removeWorktree`; write the new methods the same way if that is easier than object-literal methods.)

`ErrorCodeSchema` in `src/shared/ipc.ts` has no `busy` code. Use `conflict` for every "wait for the agent" refusal in this plan.

Also `asSession(name)` already routes through `resolve`, so `send`, `cancel`, `answer`, `ask`, and `state` need no change. The busy cap check counts `sessions` entries by name and covers agent chats. `runRepoChat` and `runAgentChat` go through `send`, so a repo that is already running, and an eighth running chat, are refused with the messages `send` already uses. The caller counts as one of the seven while it waits. `runAgentChat` makes the chat record before `send`. When `send` refuses (the cap, a stopped app), it deletes that record again, so a refused call leaves no empty row. `chat.opened` is emitted only after `send` accepted the message. Events that the new chat emits before the window has reloaded the list are dropped by the window. That is harmless: the reloaded list carries the chat's state, and `chat.done` reloads the history from the chat file.

Stopping the custom agent does not stop the repo chat. The repo row keeps running. The tool call ends because the parent run was cancelled.

---

**File**: `src/main/chat/custom-tools.ts`

**Changes**:

- Add `run_repo` only when a `runRepo` callback is passed, and `ask_agent` only when a `runAgent` callback is passed. `customTools(ask, runSide)` still returns the three tools it has today.
- Both callbacks travel in one object, `Delegates`, so `customTools` has one extra argument and not two.

**Code Location**: the `customTools` function, after `sideTool`.

**Example Implementation**:

```ts
export type RunRepo = (repo: string, prompt: string) => Promise<string>;
export type RunAgent = (agent: string, prompt: string) => Promise<string>;
/** What a chat may delegate to. A missing member means the chat does not get that tool. */
export type Delegates = { runRepo?: RunRepo; runAgent?: RunAgent };

const AGENT_TOOL_DESCRIPTION =
  "Send a message to another custom agent and wait until it finishes. " +
  "Pass agent: the name of a custom agent, as shown on the Agents screen. " +
  "Pass prompt: the message that agent receives. It does not see this conversation, so put everything it needs in the message. " +
  "The result is that agent's reply. Each call opens a new chat of that agent, which stays in the left menu. " +
  "Do not call an agent that is already waiting on you.";

const AGENT_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    agent: {
      type: "string",
      description: "Name of the custom agent, such as Triage.",
    },
    prompt: {
      type: "string",
      description: "The message to send to that agent.",
    },
  },
  required: ["agent", "prompt"],
};

const REPO_TOOL_DESCRIPTION =
  "Send a message to one repo's chat and wait until that agent finishes. " +
  "Pass repo: the folder name of a repo in this workspace, the same name New chat accepts after @. " +
  "Pass prompt: the message that chat receives. The result is that agent's reply. " +
  "The repo keeps its own conversation, and this continues it. It does not open a second chat for the repo. " +
  "Pass one repo at a time.";

const REPO_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    repo: {
      type: "string",
      description: "Folder name of the repo, such as api.",
    },
    prompt: {
      type: "string",
      description: "The message to send to that repo's chat.",
    },
  },
  required: ["repo", "prompt"],
};

export function customTools(
  ask: AskUser,
  runSide: RunSideAgent,
  delegates: Delegates = {},
): Record<string, CustomTool> {
  return {
    ask_user_question: questionTool(ask),
    run_review: sideTool("review", runSide),
    run_architect: sideTool("architect", runSide),
    ...(delegates.runRepo === undefined
      ? {}
      : { run_repo: repoTool(delegates.runRepo) }),
    ...(delegates.runAgent === undefined
      ? {}
      : { ask_agent: agentTool(delegates.runAgent) }),
  };
}

function agentTool(runAgent: RunAgent): CustomTool {
  return {
    description: AGENT_TOOL_DESCRIPTION,
    inputSchema: AGENT_INPUT_SCHEMA,
    execute: async (args) => {
      const agent = typeof args.agent === "string" ? args.agent.trim() : "";
      const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
      if (agent === "" || prompt === "")
        return toolError("Pass agent and prompt.");
      try {
        return await runAgent(agent, prompt);
      } catch (error) {
        if (error instanceof Cancelled)
          return toolError("The agent was stopped");
        const message =
          error instanceof Error && error.message.trim() !== ""
            ? error.message
            : "The agent failed";
        return toolError(message.slice(0, 400));
      }
    },
  };
}

function repoTool(runRepo: RunRepo): CustomTool {
  return {
    description: REPO_TOOL_DESCRIPTION,
    inputSchema: REPO_INPUT_SCHEMA,
    execute: async (args) => {
      const repo = typeof args.repo === "string" ? args.repo.trim() : "";
      const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
      if (repo === "" || prompt === "")
        return toolError("Pass repo and prompt.");
      try {
        return await runRepo(repo, prompt);
      } catch (error) {
        if (error instanceof Cancelled)
          return toolError("The repo chat was stopped");
        const message =
          error instanceof Error && error.message.trim() !== ""
            ? error.message
            : "The repo chat failed";
        return toolError(message.slice(0, 400));
      }
    },
  };
}
```

(Do not import `SessionError` here. `custom-tools.ts` is imported by `agent-service.ts`, and `chat-session.ts` imports `agent-service.ts`, so importing the session from this file would be a cycle. `SessionError` extends `Error`, and `error.message` is the text `runRepoChat` or `runAgentChat` threw. `Json` and `toolError` are the ones already in this file.)

---

**File**: `src/main/chat/agent-service.ts`

**Changes**:

- Accept optional `delegates` (`runRepo`, `runAgent`) and pass them to both places that build the tool map: `Agent.create` / `Agent.resume` inside `agentOptions`, and `agent.send` inside `beginSend`. Missing callbacks leave the map as it is today.

**Code Location**: `createAgentService` (about line 52), `agentOptions` (about line 359), and the `local` argument of `agent.send` (about line 145).

**Example Implementation**:

```ts
import { customTools, SONNET_MODEL, type Delegates } from "./custom-tools.js";

export function createAgentService(
  hooks: { ask: AskUser } & Delegates,
): AgentService {
  // the body is unchanged apart from the two customTools calls below
}
```

`agentOptions` is a module-level function. It does not see `hooks`. Add a `delegates` argument and pass `{ runRepo: hooks.runRepo, runAgent: hooks.runAgent }` at the call inside `ensure` (about line 101). With `exactOptionalPropertyTypes`, build the object without the members that are undefined, as the other optional fields in this file are built.

```ts
async function agentOptions(
  input: EnsureInput,
  ask: AskUser,
  selectionFor: (apiKey: string, modelId: string) => Promise<ModelSelection>,
  runSide: (role: SideRole, prompt: string) => Promise<string>,
  delegates: Delegates,
): Promise<AgentOptions> {
  const settingSources: Array<"project" | "user"> = ["project", "user"];
  return {
    apiKey: input.apiKey,
    model: await selectionFor(input.apiKey, input.modelId),
    mode: input.mode,
    local: {
      cwd: input.cwd,
      settingSources,
      customTools: customTools(ask, runSide, delegates),
    },
  };
}
```

```ts
// createAgentService, once, at the top of the function body (ensure and beginSend both use it)
const delegates: Delegates = {
  ...(hooks.runRepo === undefined ? {} : { runRepo: hooks.runRepo }),
  ...(hooks.runAgent === undefined ? {} : { runAgent: hooks.runAgent }),
};
const options = await agentOptions(
  input,
  hooks.ask,
  selectionFor,
  runSideAgent,
  delegates,
);
```

```ts
// beginSend, the local field of agent.send (build `delegates` once in createAgentService and use it in both places)
local: { customTools: customTools(hooks.ask, runSideAgent, delegates) },
```

(`index.ts` changes in Step 8: `createAgents: (ask, delegates) => createAgentService({ ask, ...delegates })`. Without it the callbacks the session manager builds never reach the agent. Test scripts keep `createAgents(ask)` with one argument, which still fits.)

**Depends on**: Steps 1, 3, 4, 5, 6

### ✅ Step 8: IPC commands and handlers

Landed: `flow:customAgents.*` commands in `src/shared/ipc.ts` (chats and memory included); handlers in `src/main/ipc.ts` (`AgentStoreError` mapped, `conflict` already an error code, `openFile` and `markdown.open` use `manager.repoPath` for `agc_` ids); `src/main/index.ts` builds the agent store and passes it to the manager and `registerIpc`. Deviation: `skillChoices` uses `manager.workspace().root`.

Review fixes: `DELEGATE_PROMPT_MAX` in `ipc.ts` is the 50 000 character limit for `flow:chat.send` and for `run_repo` / `ask_agent`. `INSTRUCTION_NAME` is `SKILL_NAME`. `chatRoot` is the shared folder lookup for `flow:cursor.openFile` and `flow:markdown.open`. `deleteAgentChat` is awaited. `createAgentService({ ask, ...delegates })` and `const { ask, ...delegates } = hooks` typecheck under `exactOptionalPropertyTypes`.

**File**: `src/shared/ipc.ts`

**Changes**:

- Add the `flow:customAgents.*` commands, including the chat ones (`closeChat`, `reopenChat`, `deleteChat`, `chats`) and the memory ones (`memoryRead`, `memoryWrite`).
- Keep the same `.strict()` style as the other commands.

**Code Location**: the imports at the top, and inside `COMMANDS` after the instructions commands.

**Example Implementation**:

```ts
import {
  AGENT_MAX_PICKS,
  AGENT_PROMPT_MAX,
  AgentChatSummarySchema,
  AgentIdSchema,
  AgentModelSchema,
  AgentNameSchema,
  CustomAgentSchema,
  CustomAgentSummarySchema,
  MemoryTextSchema,
  PrivateSkillSchema,
  PrivateSkillSummarySchema,
  SkillChoiceSchema,
  SkillNameSchema,
  SkillPickSchema,
} from "./custom-agents.js";
```

```ts
  "flow:customAgents.list": {
    input: None,
    output: z.object({ agents: z.array(CustomAgentSummarySchema) }),
  },
  "flow:customAgents.read": {
    input: z.object({ id: AgentIdSchema }).strict(),
    output: CustomAgentSchema,
  },
  "flow:customAgents.save": {
    input: z
      .object({
        id: AgentIdSchema.optional(),
        name: AgentNameSchema,
        prompt: z.string().max(AGENT_PROMPT_MAX),
        model: AgentModelSchema.optional(),
        picks: z.array(SkillPickSchema).max(AGENT_MAX_PICKS),
      })
      .strict(),
    output: CustomAgentSchema,
  },
  "flow:customAgents.delete": {
    input: z.object({ id: AgentIdSchema }).strict(),
    output: None,
  },
  "flow:customAgents.skillChoices": {
    input: None,
    output: z.object({ skills: z.array(SkillChoiceSchema) }),
  },
  "flow:customAgents.skillList": {
    input: z.object({ id: AgentIdSchema }).strict(),
    output: z.object({ skills: z.array(PrivateSkillSummarySchema) }),
  },
  "flow:customAgents.skillRead": {
    input: z.object({ id: AgentIdSchema, name: SkillNameSchema }).strict(),
    output: PrivateSkillSchema,
  },
  "flow:customAgents.skillWrite": {
    input: PrivateSkillSchema.extend({ id: AgentIdSchema }).strict(),
    output: PrivateSkillSchema,
  },
  "flow:customAgents.skillDelete": {
    input: z.object({ id: AgentIdSchema, name: SkillNameSchema }).strict(),
    output: None,
  },
  "flow:customAgents.start": {
    input: z.object({ id: AgentIdSchema }).strict(),
    output: z.object({ name: RepoNameSchema, label: z.string().min(1).max(300) }),
  },
  "flow:customAgents.closeChat": {
    input: z.object({ repo: RepoNameSchema }).strict(),
    output: None,
  },
  "flow:customAgents.reopenChat": {
    input: z.object({ repo: RepoNameSchema }).strict(),
    output: z.object({ name: RepoNameSchema, label: z.string().min(1).max(300) }),
  },
  "flow:customAgents.deleteChat": {
    input: z.object({ repo: RepoNameSchema }).strict(),
    output: None,
  },
  "flow:customAgents.chats": {
    input: z.object({ id: AgentIdSchema }).strict(),
    output: z.object({ chats: z.array(AgentChatSummarySchema) }),
  },
  "flow:customAgents.memoryRead": {
    input: z.object({ id: AgentIdSchema }).strict(),
    // No max on the output: the agent writes this file too, and a long file must still open.
    output: z.object({ text: z.string() }),
  },
  "flow:customAgents.memoryWrite": {
    input: z.object({ id: AgentIdSchema, text: MemoryTextSchema }).strict(),
    output: z.object({ text: z.string() }),
  },
```

(`None` is the existing empty-object schema declared above `COMMANDS`. If the existing commands use `z.object({}).strict()` instead, use that. `SkillChoiceSchema` is the one place where skill descriptions are read from user skills.)

**Depends on**: Step 1

---

**File**: `src/main/ipc.ts`

**Changes**:

- Take the agent store as a parameter and add cases for every new channel. The `assertNever` at the end of the switch fails to compile until each channel has a case, which is the intended safety net.
- Map `AgentStoreError` to the IPC error codes in the same place other errors are mapped.
- `flow:cursor.openFile` and `flow:markdown.open` look up the repo by name in `workspace.repos`. Agent chat ids are not in that list, so add a fallback through `manager.repoPath`.

**Code Location**: `registerIpc` signature, the `run()` switch, the error mapping, and the two lookups.

**Example Implementation**:

```ts
import { isAgentChatId } from "../shared/custom-agents.js";
import { AgentStoreError, type CustomAgentStore } from "./store/agent-store.js";
```

```ts
export function registerIpc(
  host: IpcHost,
  manager: SessionManager,
  files: FilesService,
  jira: JiraService,
  clickup: ClickUpService,
  github: GithubService,
  customAgents: CustomAgentStore,
): void {
  // existing body
}
```

```ts
// error mapping: add next to the existing class checks
if (error instanceof AgentStoreError) {
  return failure(error.code, error.message, error.retryable);
}
```

(`AgentStoreError.code` is one of `invalid_input`, `not_found`, `conflict`, `io_error`. If `ErrorCode` in `src/shared/ipc.ts` has no `conflict`, map it to `invalid_input`. Check the list first.)

```ts
// in run()'s switch
case "flow:customAgents.list":
  return { agents: customAgents.list().map((agent) => ({ id: agent.id, name: agent.name })) };
case "flow:customAgents.read":
  return customAgents.read(body.id);
case "flow:customAgents.save":
  return customAgents.save({
    ...(body.id === undefined ? {} : { id: body.id }),
    name: body.name,
    prompt: body.prompt,
    ...(body.model === undefined ? {} : { model: body.model }),
    picks: body.picks,
  });
case "flow:customAgents.delete":
  // Through the manager: it also deletes the agent's closed chats and their files.
  manager.deleteAgent(body.id);
  return {};
case "flow:customAgents.skillChoices":
  return { skills: customAgents.skillChoices(manager.workspace().folderRoot) };
case "flow:customAgents.skillList":
  return { skills: customAgents.listSkills(body.id) };
case "flow:customAgents.skillRead":
  return customAgents.readSkill(body.id, body.name);
case "flow:customAgents.skillWrite":
  return customAgents.writeSkill(body.id, {
    name: body.name,
    description: body.description,
    body: body.body,
  });
case "flow:customAgents.skillDelete":
  customAgents.deleteSkill(body.id, body.name);
  return {};
case "flow:customAgents.start":
  return manager.startAgent(body.id);
case "flow:customAgents.closeChat":
  await manager.closeAgentChat(body.repo);
  return {};
case "flow:customAgents.reopenChat":
  return manager.reopenAgentChat(body.repo);
case "flow:customAgents.deleteChat":
  manager.deleteAgentChat(body.repo);
  return {};
case "flow:customAgents.chats":
  return { chats: manager.agentChats(body.id) };
case "flow:customAgents.memoryRead":
  return { text: customAgents.readMemory(body.id) };
case "flow:customAgents.memoryWrite":
  return { text: customAgents.writeMemory(body.id, body.text) };
```

`skillChoices` needs the workspace root. `manager.workspace()` is the existing accessor. Use the root path it exposes (the realpath of the folder). If it exposes `folder: string | null`, return `{ skills: [] }` when it is `null` and pass the string otherwise. Do not use a dummy path.

For the two lookups:

```ts
// flow:cursor.openFile and flow:markdown.open
const root = isAgentChatId(body.repo)
  ? manager.repoPath(body.repo)
  : workspace.repos.find((entry) => entry.name === body.repo)?.path;
if (root === undefined)
  throw new SessionError("not_found", "Unknown repo", false);
```

(Replace only the lookup. Keep the rest of the two handlers, including their path checks that keep a file inside `root`. Use the real error type those handlers throw today for an unknown repo.)

**Depends on**: Steps 1, 5, 7

---

**File**: `src/main/index.ts`

**Changes**:

- Build the agent store next to the other stores. Pass it to `createSessionManager` and `registerIpc`.
- Pass the session manager's `delegates` on to `createAgentService`. Today `createAgents` is `(ask) => createAgentService({ ask })`, which would drop the `run_repo` and `ask_agent` callbacks. This line is what makes both tools reach the agent.

**Code Location**: where `worktreeStore` and the manager are created.

**Example Implementation**:

```ts
import { createCustomAgentStore } from "./store/agent-store.js";

const customAgents = createCustomAgentStore({
  userDataDir: app.getPath("userData"),
});

const manager = createSessionManager({
  store,
  worktrees,
  files,
  emit: (event) => publish(host, event),
  listModels: (key) => models.listModels(key),
  createAgents: (ask, delegates) => createAgentService({ ask, ...delegates }),
  customAgents,
});

registerIpc(host, manager, files, jira, clickup, github, customAgents);
```

(Use the variable names `index.ts` already uses for the user data directory and the other services; the lines above show how the file builds the manager today, with the new `createAgents` and `customAgents` lines. The line that registers IPC may use another order; only add the new argument last. The `models` service next to it keeps `createAgentService({ ask() { ... } })` with no delegates: it never sends.)

**Depends on**: Steps 5, 7, 8

### ✅ Step 9: Renderer state

Landed: `customAgentsOpen` pane (actions, `screenOf`, `paneOpen`), agent rows pinned, `sidebarVisible` true for an agent or worktree row, `workspaceRepos` skips agent rows, `shouldLeaveAfterReset` returns false for an agent chat. Did not re-add `OpenedEvent` or the `routeEvent` early return (already in Step 1). `PaneKey` does not include `instructionsOpen` (it is not a pane key here). No worktree branch existed in `shouldLeaveAfterReset`; only `agent === true` returns false. `shownStatus`'s literal is a `RepoListItem`, so `agent` was not added.

**File**: `src/renderer/state.ts`

**Changes**:

- Add the pane flag `customAgentsOpen`, its actions, and its screen.
- Rows with `agent: true` are pinned in the sidebar, like worktree rows.
- Agent rows are never repos: `workspaceRepos` and the `removeWorktree` filters skip them.
- `shouldLeaveAfterReset` does not send the user home after an agent chat is removed; it goes back to the repo list as for a worktree.

**Code Location**: `AppState`, `PaneKey`, `NO_PANE`, `paneOpen`, `closePane`, `SidebarRow`, `sidebarRows`, `sidebarVisible`, `screenOf`, `Screen`, `Action`, the `open-*` / `close-*` reducer cases, `workspaceRepos`.

**Example Implementation**:

```ts
// AppState
customAgentsOpen: boolean;

// PaneKey
export type PaneKey =
  | "instructionsOpen"
  | "jiraOpen"
  | "clickupOpen"
  | "githubPrsOpen"
  | "githubProjectsOpen"
  | "customAgentsOpen";

// NO_PANE
customAgentsOpen: false,

// initialState
customAgentsOpen: false,
```

```ts
// Action
| { type: "open-custom-agents" }
| { type: "close-custom-agents" }

// reducer
case "open-custom-agents":
  return { ...state, ...NO_PANE, customAgentsOpen: true, watchingRepo: null };
case "close-custom-agents":
  return closePane(state, "customAgentsOpen");
```

(Mirror the existing `open-clickup` / `close-clickup` cases line for line. If they clear other fields (for example `watchingRepo`), do the same.)

```ts
// paneOpen
export function paneOpen(state: AppState): boolean {
  return (
    state.instructionsOpen ||
    state.jiraOpen ||
    state.clickupOpen ||
    state.githubPrsOpen ||
    state.githubProjectsOpen ||
    state.customAgentsOpen
  );
}
```

```ts
// Screen type and screenOf: add
| "customAgents"

if (state.customAgentsOpen) return "customAgents";
// put it with the other pane checks, in the same order the panes are already checked
```

```ts
// SidebarRow
agent: boolean;

// sidebarRows: where the row is filtered and pushed
const keepParent = !row.worktree && parents.has(row.name);
const pinned = row.worktree || row.agent === true;
if (!pinned && !keepParent && /* the existing "idle and has no history" test */) continue;
rows.push({
  // existing fields
  agent: row.agent === true,
});
```

```ts
// sidebarVisible: an agent row makes the sidebar show, as a worktree row does
rows.some((row) => row.worktree || row.agent === true) || /* existing condition */
```

```ts
// workspaceRepos: only real repos
export function workspaceRepos(rows: readonly RepoListItem[]): RepoListItem[] {
  return rows.filter((row) => !row.worktree && row.agent !== true);
}
```

```ts
// shouldLeaveAfterReset: treat an agent chat like a worktree chat: after a reset stay in the app.
// (Return false when the reset chat's row has agent === true. Mirror the worktree branch.)
```

(Do not change `shownStatus` literal rows at ~line 262 beyond adding `agent` if that object is built as a full `SidebarRow`: it needs `agent: false` because `agent` is required on `SidebarRow`.)

**Data Flow**: `customAgentsOpen` is written by the open / close actions, read by `screenOf` and `paneOpen`, and decides which screen and which back label `AppScreen` shows. Agent rows come from `flow:repos.list`, are stored in `state.repos`, and are shown by `sidebarRows`.

The new `chat.opened` event is not a chat event. It must not reach `applyEvent`. In `state.ts` (about line 682):

```ts
type OpenedEvent = Extract<FlowEvent, { type: "chat.opened" }>;
type ChatStreamEvent = Exclude<FlowEvent, SideEvent | OpenedEvent>;
```

and at the top of `routeEvent`:

```ts
if (event.type === "chat.opened") return state; // use-session reloads the list, see Step 10
```

**Depends on**: Step 1 (`agent?` on `RepoListItem`)

### ✅ Step 10: Renderer hooks

Landed: `startCustomAgent`, `reopenAgentChat`, `deleteAgentChat`, and `closeAgentChat` on `useChat` (they call `session.refreshRepos` / `session.openChat`; callback deps are `[dispatch, session]`). `removeWorktree` uses `workspaceRepos` (the file had one `!row.worktree` filter). `dispatchEvent` reloads the list on `chat.opened` and does not forward it. `refreshRepos` still returns `void`; close lists repos itself, like `removeWorktree`.

Review fixes: `startCustomAgent`, `reopenAgentChat`, and `deleteAgentChat` are plain functions. `leaveRow` is shared by `removeWorktree` and `closeAgentChat`.

**File**: `src/renderer/app/use-chat.ts`

**Changes**:

- `startCustomAgent(id)`: call `flow:customAgents.start`, refresh the repo list, open the new chat. Returns an error text or `null`.
- `closeAgentChat(name)`: call `flow:customAgents.closeChat`, refresh the list, and leave the chat if it is the one being viewed. The conversation is kept.
- `reopenAgentChat(name)`: call `flow:customAgents.reopenChat`, refresh, close the Agents screen, open the chat. Returns an error text or `null`, like `startCustomAgent`.
- `deleteAgentChat(name)`: call `flow:customAgents.deleteChat`. Returns an error text or `null`. No refresh is needed: only closed chats can be deleted, and a closed chat has no row.
- The existing `removeWorktree` (about lines 175 to 191) filters rows with `!row.worktree` to find a repo to open. Change both filters to use `workspaceRepos(rows)`.

**Code Location**: next to `removeWorktree`, and in the hook's return value.

**Example Implementation**:

```ts
const startCustomAgent = useCallback(
  async (id: string): Promise<string | null> => {
    const started = await window.flow.invoke("flow:customAgents.start", { id });
    if (!started.ok) return started.error.message;
    await refreshRepos();
    dispatch({ type: "close-custom-agents" });
    await openChat(started.value.name);
    return null;
  },
  [dispatch, openChat, refreshRepos],
);

const reopenAgentChat = useCallback(
  async (name: string): Promise<string | null> => {
    const reopened = await window.flow.invoke("flow:customAgents.reopenChat", {
      repo: name,
    });
    if (!reopened.ok) return reopened.error.message;
    await refreshRepos();
    dispatch({ type: "close-custom-agents" });
    await openChat(reopened.value.name);
    return null;
  },
  [dispatch, openChat, refreshRepos],
);

const deleteAgentChat = useCallback(
  async (name: string): Promise<string | null> => {
    const deleted = await window.flow.invoke("flow:customAgents.deleteChat", {
      repo: name,
    });
    return deleted.ok ? null : deleted.error.message;
  },
  [],
);
```

Close chat mirrors the existing `removeWorktree` in the same file, because both take a row out of the list (the names below are the ones `removeWorktree` uses: `setPending`, `bannerFrom`, `session.openChat`, `stateRef`):

```ts
async function closeAgentChat(repo: string): Promise<void> {
  setPending(true);
  const result = await window.flow.invoke("flow:customAgents.closeChat", {
    repo,
  });
  if (!result.ok) {
    setPending(false);
    dispatch({ type: "banner", repo, banner: bannerFrom(result.error) });
    return;
  }
  const listed = await window.flow.invoke("flow:repos.list", {});
  setPending(false);
  if (listed.ok) dispatch({ type: "repos", repos: listed.value.repos });
  const viewing =
    stateRef.current.view.kind === "repo" &&
    stateRef.current.view.repo === repo;
  if (!viewing) return;
  const opened = listed.ok ? workspaceRepos(listed.value.repos) : [];
  if (opened.length === 1 && opened[0] !== undefined)
    await session.openChat(opened[0].name);
  else dispatch({ type: "open-home" });
}
```

(Use the real action name and banner shape from this hook. `refreshRepos` and `openChat` come from `use-session.ts`; if `refreshRepos` returns `void` today, read the rows from state after the call, as `removeWorktree` does now, or change it to return the rows; either is a small edit in `use-session.ts` and must not change its existing callers.)

Return `startCustomAgent`, `reopenAgentChat`, `deleteAgentChat`, and `closeAgentChat` from the hook, next to `removeWorktree`.

---

**File**: `src/renderer/app/use-session.ts`

**Changes**:

- Reload the repo list when `chat.opened` arrives, so a row that `ask_agent` made shows in the left menu. Nothing is opened or switched: the user keeps looking at what they were looking at.

**Code Location**: `dispatchEvent` (about line 120).

**Example Implementation**:

```ts
function dispatchEvent(event: FlowEvent): void {
  if (event.type === "chat.opened") {
    void refreshRepos();
    return;
  }
  dispatch({ type: "event", event });
  if (event.type !== "chat.done" && event.type !== "chat.error") return;
  const token = loadTokens.current.get(event.repo);
  void reloadHistory(event.repo, token);
}
```

(The early return also keeps the event away from the reducer. The `onEvent` handler above it reads `holds.current.get(event.repo)`. A new chat has no hold box, so the event reaches `dispatchEvent`. During boot it is queued with the rest and replayed after the list is loaded. Replaying a refresh then is harmless.)

**Depends on**: Steps 8, 9

### ✅ Step 11: The Agents screen

Landed: `CustomAgents`, `AgentSkills`, `AgentMemory`, `AgentChats`, and the checklist, skills, memory, and past-chats CSS after `.editor-body`. `Confirm` uses `body` (its real prop). Action buttons use `btn mark-btn` because styles only define `.btn.mark-btn`. No eslint-disable comment. Calls go through `window.flow.invoke` (no renderer api helper).

Review fixes: Start and Open stay disabled while the form, a private skill, or memory is dirty. Agent rows use `className="project"` with `<strong>` and `<small>`. Skill and past-chat deletes use `Confirm`. The skill, memory, and past-chat lists load inside their effects with a `cancelled` flag.

Review fix: AgentSkills, AgentMemory, and AgentChats each share one fetch helper for the effect and the later refresh, so the two copies cannot drift. The effect still applies the result only when its cancelled flag is clear.

**File**: `src/renderer/agents/CustomAgents.tsx` (new)

**Changes**:

- A two-column screen in the style of `Instructions.tsx`: the agent list on the left, the form on the right, a **Start** button.
- The form has name, prompt, a model picker ("Use the app model" or one model from `flow:models.list`, which the screen loads itself so no new prop is needed), and a checklist of existing skills (project and yours). Picks that no longer exist are shown as "missing" so the user can untick them.
- A saved agent also shows the private skills editor, the **Memory** editor, and the **Past chats** list (the three components below). A new, unsaved agent shows a one-line note instead.
- Unsaved changes (the form, a private skill, or the memory) ask before they are dropped.

**Code Location**: new file.

**Example Implementation**:

```tsx
import { useEffect, useState } from "react";
import {
  AGENT_NAME_MAX,
  AGENT_PROMPT_MAX,
  type CustomAgent,
  type CustomAgentSummary,
  type SkillChoice,
  type SkillPick,
} from "../../shared/custom-agents.js";
import { Confirm } from "../instructions/RulesEditor.js";
import { modelChoices } from "../setup/Setup.js";
import { AgentChats } from "./AgentChats.js";
import { AgentMemory } from "./AgentMemory.js";
import { AgentSkills } from "./AgentSkills.js";

/** `model` is "" for "Use the app model". The save call leaves the key out in that case. */
type Draft = {
  name: string;
  prompt: string;
  model: string;
  picks: SkillPick[];
};

const EMPTY: Draft = { name: "", prompt: "", model: "", picks: [] };

type Props = {
  onBack: () => void;
  /** Resolves to an error text, or null when the new chat is open. */
  onStart: (id: string) => Promise<string | null>;
  /** Brings a closed chat back and opens it. Resolves to an error text, or null when it is open. */
  onOpenChat: (name: string) => Promise<string | null>;
  /** Deletes a closed chat for good. Resolves to an error text, or null. */
  onDeleteChat: (name: string) => Promise<string | null>;
};

function toDraft(agent: CustomAgent): Draft {
  return {
    name: agent.name,
    prompt: agent.prompt,
    model: agent.model ?? "",
    picks: agent.picks,
  };
}

function same(a: SkillPick, b: { source: string; name: string }): boolean {
  return a.source === b.source && a.name === b.name;
}

export function CustomAgents({
  onBack,
  onStart,
  onOpenChat,
  onDeleteChat,
}: Props) {
  const [agents, setAgents] = useState<CustomAgentSummary[]>([]);
  const [choices, setChoices] = useState<SkillChoice[]>([]);
  // Empty until the list loads, or when it cannot be loaded.
  const [models, setModels] = useState<Array<{ id: string; label: string }>>(
    [],
  );
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [baseline, setBaseline] = useState<string>(JSON.stringify(EMPTY));
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [skillsDirty, setSkillsDirty] = useState(false);
  const [memoryDirty, setMemoryDirty] = useState(false);

  const dirty = JSON.stringify(draft) !== baseline;
  const open = creating || selected !== null;

  async function loadList(): Promise<void> {
    const listed = await window.flow.invoke("flow:customAgents.list", {});
    if (listed.ok) setAgents(listed.value.agents);
    else setError(listed.error.message);
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [listed, picked, modelList] = await Promise.all([
        window.flow.invoke("flow:customAgents.list", {}),
        window.flow.invoke("flow:customAgents.skillChoices", {}),
        window.flow.invoke("flow:models.list", {}),
      ]);
      if (cancelled) return;
      if (listed.ok) setAgents(listed.value.agents);
      else setError(listed.error.message);
      if (picked.ok) setChoices(picked.value.skills);
      // A failed models lookup is not an error here: the picker shows only the app model.
      if (modelList.ok) setModels(modelList.value.models);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function adopt(next: Draft, id: string | null, isNew: boolean): void {
    setDraft(next);
    setBaseline(JSON.stringify(next));
    setSelected(id);
    setCreating(isNew);
    setError(null);
    setStatus(null);
    // The skills and memory editors report their own unsaved state. They unmount when the
    // selected agent changes and clear it themselves, so Save does not reset it here.
  }

  /** True when the user chose to keep editing. */
  function keepEditing(): boolean {
    return (
      (dirty || skillsDirty || memoryDirty) &&
      !window.confirm("Discard your unsaved changes?")
    );
  }

  function startNew(): void {
    if (keepEditing()) return;
    adopt(EMPTY, null, true);
  }

  async function openAgent(id: string): Promise<void> {
    if (id === selected && !creating) return;
    if (keepEditing()) return;
    const read = await window.flow.invoke("flow:customAgents.read", { id });
    if (!read.ok) {
      setError(read.error.message);
      return;
    }
    adopt(toDraft(read.value), id, false);
  }

  function back(): void {
    if (keepEditing()) return;
    onBack();
  }

  async function save(): Promise<void> {
    const name = draft.name.trim();
    if (name === "") {
      setError("Name the agent.");
      return;
    }
    setBusy(true);
    setError(null);
    const result = await window.flow.invoke("flow:customAgents.save", {
      ...(selected !== null && !creating ? { id: selected } : {}),
      name,
      prompt: draft.prompt,
      ...(draft.model === "" ? {} : { model: draft.model }),
      picks: draft.picks,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    await loadList();
    adopt(toDraft(result.value), result.value.id, false);
    setStatus("Saved. Open chats use it from their next message.");
  }

  async function remove(): Promise<void> {
    if (selected === null) return;
    setConfirming(false);
    const result = await window.flow.invoke("flow:customAgents.delete", {
      id: selected,
    });
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    await loadList();
    adopt(EMPTY, null, false);
  }

  async function start(): Promise<void> {
    if (selected === null) return;
    setBusy(true);
    setError(null);
    const message = await onStart(selected);
    setBusy(false);
    if (message !== null) setError(message);
  }

  function toggle(choice: SkillChoice): void {
    const has = draft.picks.some((pick) => same(pick, choice));
    setDraft({
      ...draft,
      picks: has
        ? draft.picks.filter((pick) => !same(pick, choice))
        : [...draft.picks, { source: choice.source, name: choice.name }],
    });
  }

  const missing = draft.picks.filter(
    (pick) => !choices.some((choice) => same(pick, choice)),
  );
  const modelOptions = modelChoices(
    models,
    draft.model === "" ? null : draft.model,
  );
  // Only claim the model is gone when the list did load.
  const modelGone =
    draft.model !== "" &&
    models.length > 0 &&
    !models.some((item) => item.id === draft.model);
  const groups: Array<{ title: string; source: SkillChoice["source"] }> = [
    { title: "Project skills", source: "project" },
    { title: "Your skills", source: "user" },
  ];

  return (
    <section className="editor">
      <div className="thread-head">
        <button type="button" className="back" onClick={back}>
          Back
        </button>
        <div className="titles">
          <h2>Agents</h2>
          <span className="meta">
            Each agent works in your whole workspace folder
          </span>
        </div>
      </div>
      <div className="shell">
        <div className="col">
          <div className="side-actions">
            <button type="button" className="mark-btn" onClick={startNew}>
              New agent
            </button>
          </div>
          <div className="scroll">
            {agents.length === 0 && !creating ? (
              <p className="editor-note">No agents yet. Press New agent.</p>
            ) : null}
            {agents.map((agent) => (
              <button
                key={agent.id}
                type="button"
                className="repo-item"
                aria-current={
                  agent.id === selected && !creating ? "true" : undefined
                }
                onClick={() => void openAgent(agent.id)}
              >
                {agent.name}
              </button>
            ))}
          </div>
        </div>
        <div className="col">
          {!open ? (
            <p className="editor-note">Pick an agent, or create a new one.</p>
          ) : (
            <div className="editor-pane scroll">
              <div className="editor-form">
                <label>
                  Name
                  <input
                    value={draft.name}
                    maxLength={AGENT_NAME_MAX}
                    onChange={(event) =>
                      setDraft({ ...draft, name: event.target.value })
                    }
                  />
                </label>
                <label>
                  Prompt
                  <textarea
                    className="editor-body"
                    value={draft.prompt}
                    maxLength={AGENT_PROMPT_MAX}
                    placeholder="What this agent is for and how it should work"
                    onChange={(event) =>
                      setDraft({ ...draft, prompt: event.target.value })
                    }
                  />
                </label>
                <label>
                  Model
                  <select
                    value={draft.model}
                    onChange={(event) =>
                      setDraft({ ...draft, model: event.target.value })
                    }
                  >
                    <option value="">Use the app model</option>
                    {modelOptions.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  {modelGone ? (
                    <small>
                      This model is no longer available. The app model is used.
                    </small>
                  ) : null}
                </label>
                <div className="pick-group">
                  <h3>Existing skills</h3>
                  {choices.length === 0 && missing.length === 0 ? (
                    <p className="editor-note">
                      No project or personal skills found.
                    </p>
                  ) : null}
                  {groups.map((group) => {
                    const list = choices.filter(
                      (choice) => choice.source === group.source,
                    );
                    return list.length === 0 ? null : (
                      <div key={group.source}>
                        <h3>{group.title}</h3>
                        {list.map((choice) => (
                          <label
                            key={`${choice.source}:${choice.name}`}
                            className="check"
                            title={choice.description}
                          >
                            <input
                              type="checkbox"
                              checked={draft.picks.some((pick) =>
                                same(pick, choice),
                              )}
                              onChange={() => toggle(choice)}
                            />
                            {choice.name}
                          </label>
                        ))}
                      </div>
                    );
                  })}
                  {missing.map((pick) => (
                    <label
                      key={`${pick.source}:${pick.name}`}
                      className="check"
                    >
                      <input
                        type="checkbox"
                        checked
                        onChange={() =>
                          setDraft({
                            ...draft,
                            picks: draft.picks.filter(
                              (item) => !same(item, pick),
                            ),
                          })
                        }
                      />
                      {pick.name} <small>(missing, untick to remove)</small>
                    </label>
                  ))}
                </div>
                {error !== null ? (
                  <p className="editor-note" role="alert">
                    {error}
                  </p>
                ) : null}
                {status !== null ? (
                  <p className="editor-note" role="status">
                    {status}
                  </p>
                ) : null}
                <div className="side-actions">
                  <button
                    type="button"
                    className="mark-btn"
                    disabled={busy || !dirty}
                    onClick={() => void save()}
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    className="mark-btn"
                    disabled={busy || dirty || creating || selected === null}
                    title={dirty ? "Save your changes first" : undefined}
                    onClick={() => void start()}
                  >
                    Start
                  </button>
                  {selected !== null && !creating ? (
                    <button
                      type="button"
                      className="mark-btn"
                      disabled={busy}
                      onClick={() => setConfirming(true)}
                    >
                      Delete
                    </button>
                  ) : null}
                </div>
              </div>
              {selected !== null && !creating ? (
                <>
                  <AgentSkills
                    key={`skills-${selected}`}
                    agentId={selected}
                    onDirty={setSkillsDirty}
                  />
                  <AgentMemory
                    key={`memory-${selected}`}
                    agentId={selected}
                    onDirty={setMemoryDirty}
                  />
                  <AgentChats
                    key={`chats-${selected}`}
                    agentId={selected}
                    onOpen={onOpenChat}
                    onDelete={onDeleteChat}
                  />
                </>
              ) : (
                <p className="editor-note">
                  Save the agent first to add private skills, memory notes, and
                  to see its past chats.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
      {confirming ? (
        <Confirm
          title="Delete this agent?"
          text="The agent, its private skills, its memory, and its closed chats are deleted. Chats still in the menu stay there and cannot send new messages."
          onCancel={() => setConfirming(false)}
          onConfirm={() => void remove()}
        />
      ) : null}
    </section>
  );
}
```

(Match `Confirm`'s real props from `RulesEditor.tsx`. The names above, `title`, `text`, `onCancel`, `onConfirm`, are a guess: open the file and use the real ones. Use `window.flow.invoke` the way the other editors do; some of them go through a small helper in `src/renderer/api.ts` or similar. If that helper exists, use it.)

**Depends on**: Steps 8, 9

---

**File**: `src/renderer/agents/AgentSkills.tsx` (new)

**Changes**:

- The private skills of one agent: a list of names, a form (name, description, body), Save, and Delete. Same shape as `SkillsEditor.tsx`.
- It reports unsaved changes to the parent through `onDirty`.

**Code Location**: new file.

**Example Implementation**:

```tsx
import { useEffect, useState } from "react";
import {
  SKILL_BODY_MAX,
  SKILL_DESCRIPTION_MAX,
  type PrivateSkill,
  type PrivateSkillSummary,
} from "../../shared/custom-agents.js";

type Props = {
  agentId: string;
  onDirty: (dirty: boolean) => void;
};

const NEW_SKILL: PrivateSkill = { name: "", description: "", body: "" };

export function AgentSkills({ agentId, onDirty }: Props) {
  const [skills, setSkills] = useState<PrivateSkillSummary[]>([]);
  const [draft, setDraft] = useState<PrivateSkill | null>(null);
  const [baseline, setBaseline] = useState<string>("");
  const [existing, setExisting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const dirty = draft !== null && JSON.stringify(draft) !== baseline;

  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);

  useEffect(() => () => onDirty(false), [onDirty]);

  async function load(): Promise<void> {
    const listed = await window.flow.invoke("flow:customAgents.skillList", {
      id: agentId,
    });
    if (listed.ok) setSkills(listed.value.skills);
    else setError(listed.error.message);
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId]);

  function adopt(skill: PrivateSkill | null, name: string | null): void {
    setDraft(skill);
    setBaseline(skill === null ? "" : JSON.stringify(skill));
    setExisting(name);
    setError(null);
  }

  function discard(): boolean {
    return dirty && !window.confirm("Discard your unsaved skill changes?");
  }

  async function openSkill(name: string): Promise<void> {
    if (discard()) return;
    const read = await window.flow.invoke("flow:customAgents.skillRead", {
      id: agentId,
      name,
    });
    if (!read.ok) {
      setError(read.error.message);
      return;
    }
    adopt(read.value, name);
  }

  async function save(): Promise<void> {
    if (draft === null) return;
    setBusy(true);
    setError(null);
    const result = await window.flow.invoke("flow:customAgents.skillWrite", {
      id: agentId,
      ...draft,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    await load();
    adopt(result.value, result.value.name);
  }

  async function remove(): Promise<void> {
    if (existing === null) return;
    if (!window.confirm(`Delete the skill "${existing}"?`)) return;
    const result = await window.flow.invoke("flow:customAgents.skillDelete", {
      id: agentId,
      name: existing,
    });
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    await load();
    adopt(null, null);
  }

  return (
    <div className="agent-skills">
      <h3>Private skills</h3>
      <p className="editor-note">
        Only this agent uses these. Add a skill for a job you repeat.
      </p>
      <div className="skill-chips">
        {skills.map((skill) => (
          <button
            key={skill.name}
            type="button"
            className="mark-btn"
            aria-current={skill.name === existing ? "true" : undefined}
            title={skill.description}
            onClick={() => void openSkill(skill.name)}
          >
            {skill.name}
          </button>
        ))}
        <button
          type="button"
          className="mark-btn"
          onClick={() => {
            if (!discard()) adopt({ ...NEW_SKILL }, null);
          }}
        >
          New skill
        </button>
      </div>
      {draft === null ? null : (
        <div className="editor-form">
          <label>
            Name
            <input
              value={draft.name}
              disabled={existing !== null}
              maxLength={64}
              placeholder="lowercase-with-hyphens"
              onChange={(event) =>
                setDraft({ ...draft, name: event.target.value })
              }
            />
          </label>
          <label>
            When to use it
            <input
              value={draft.description}
              maxLength={SKILL_DESCRIPTION_MAX}
              onChange={(event) =>
                setDraft({ ...draft, description: event.target.value })
              }
            />
          </label>
          <label>
            Steps
            <textarea
              className="editor-body"
              value={draft.body}
              maxLength={SKILL_BODY_MAX}
              onChange={(event) =>
                setDraft({ ...draft, body: event.target.value })
              }
            />
          </label>
          {error !== null ? (
            <p className="editor-note" role="alert">
              {error}
            </p>
          ) : null}
          <div className="side-actions">
            <button
              type="button"
              className="mark-btn"
              disabled={busy || !dirty}
              onClick={() => void save()}
            >
              Save skill
            </button>
            {existing !== null ? (
              <button
                type="button"
                className="mark-btn"
                disabled={busy}
                onClick={() => void remove()}
              >
                Delete skill
              </button>
            ) : null}
          </div>
        </div>
      )}
      {draft === null && error !== null ? (
        <p className="editor-note" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
```

(`onDirty` must be a stable function: `setSkillsDirty` from `useState` is stable. The `eslint-disable` line is only needed if the project lints hooks; remove it if there is no such rule. Check `package.json`: today the project has no lint script, so delete the comment.)

**Depends on**: Step 8

---

**File**: `src/renderer/agents/AgentMemory.tsx` (new)

**Changes**:

- The notes file of one agent: a text area, **Save**, **Reload**, and **Clear**. **Reload** is for reading what the agent wrote during a chat.
- It reports unsaved changes to the parent through `onDirty`, and clears that report when it unmounts (same contract as `AgentSkills`).
- **Clear** only empties the text area. Nothing is lost until you press **Save**.

**Code Location**: new file.

**Example Implementation**:

```tsx
import { useEffect, useState } from "react";
import { AGENT_MEMORY_MAX } from "../../shared/custom-agents.js";

type Props = {
  agentId: string;
  onDirty: (dirty: boolean) => void;
};

export function AgentMemory({ agentId, onDirty }: Props) {
  const [text, setText] = useState("");
  const [saved, setSaved] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const dirty = loaded && text !== saved;

  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);

  useEffect(() => () => onDirty(false), [onDirty]);

  async function load(): Promise<void> {
    setBusy(true);
    setError(null);
    const read = await window.flow.invoke("flow:customAgents.memoryRead", {
      id: agentId,
    });
    setBusy(false);
    if (!read.ok) {
      setError(read.error.message);
      return;
    }
    setText(read.value.text);
    setSaved(read.value.text);
    setLoaded(true);
    setStatus(null);
  }

  useEffect(() => {
    void load();
  }, [agentId]);

  function reload(): void {
    if (dirty && !window.confirm("Discard your unsaved memory changes?"))
      return;
    void load();
  }

  async function save(): Promise<void> {
    setBusy(true);
    setError(null);
    const result = await window.flow.invoke("flow:customAgents.memoryWrite", {
      id: agentId,
      text,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    setText(result.value.text);
    setSaved(result.value.text);
    setStatus("Saved. The agent reads it from its next message.");
  }

  return (
    <div className="agent-memory">
      <h3>Memory</h3>
      <p className="editor-note">
        Notes this agent keeps between chats. It reads them first and adds what
        later chats should know. Every chat of this agent shares them. You can
        edit them here.
      </p>
      <textarea
        className="editor-body"
        aria-label="Memory notes"
        value={text}
        disabled={!loaded}
        maxLength={AGENT_MEMORY_MAX}
        placeholder="Empty. The agent adds notes here as it learns."
        onChange={(event) => setText(event.target.value)}
      />
      {error !== null ? (
        <p className="editor-note" role="alert">
          {error}
        </p>
      ) : null}
      {status !== null ? (
        <p className="editor-note" role="status">
          {status}
        </p>
      ) : null}
      <div className="side-actions">
        <button
          type="button"
          className="mark-btn"
          disabled={busy || !dirty}
          onClick={() => void save()}
        >
          Save memory
        </button>
        <button
          type="button"
          className="mark-btn"
          disabled={busy}
          onClick={reload}
        >
          Reload
        </button>
        <button
          type="button"
          className="mark-btn"
          disabled={busy || text === ""}
          onClick={() => setText("")}
        >
          Clear
        </button>
      </div>
    </div>
  );
}
```

(The effect that calls `load()` has `agentId` as its only dependency on purpose: the parent gives this component `key={`memory-${selected}`}`, so it is created again for each agent. Do not add an eslint-disable comment: the project has no hooks lint rule, see the note after `AgentSkills`.)

**Depends on**: Step 8

---

**File**: `src/renderer/agents/AgentChats.tsx` (new)

**Changes**:

- The **Past chats** list of one agent: label, date of the last message, message count, and the first thing the user asked. Chats still in the left menu are marked.
- **Open** reopens a chat (it returns to the left menu and opens). **Delete** is shown for closed chats only, and asks first.
- A failure shows as a line under the list. The list reloads after a delete.

**Code Location**: new file.

**Example Implementation**:

```tsx
import { useEffect, useState } from "react";
import type { AgentChatSummary } from "../../shared/custom-agents.js";

type Props = {
  agentId: string;
  /** Brings a closed chat back and opens it. Resolves to an error text, or null. */
  onOpen: (name: string) => Promise<string | null>;
  /** Deletes a closed chat for good. Resolves to an error text, or null. */
  onDelete: (name: string) => Promise<string | null>;
};

function when(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      });
}

export function AgentChats({ agentId, onOpen, onDelete }: Props) {
  const [chats, setChats] = useState<AgentChatSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function load(): Promise<void> {
    const listed = await window.flow.invoke("flow:customAgents.chats", {
      id: agentId,
    });
    if (listed.ok) {
      setChats(listed.value.chats);
      setError(null);
    } else {
      setError(listed.error.message);
    }
  }

  useEffect(() => {
    void load();
  }, [agentId]);

  async function open(chat: AgentChatSummary): Promise<void> {
    setBusy(true);
    setError(null);
    const message = await onOpen(chat.name);
    setBusy(false);
    if (message !== null) setError(message);
  }

  async function remove(chat: AgentChatSummary): Promise<void> {
    if (
      !window.confirm(
        `Delete "${chat.label}" for good? The conversation cannot be brought back.`,
      )
    )
      return;
    setBusy(true);
    setError(null);
    const message = await onDelete(chat.name);
    if (message !== null) {
      setBusy(false);
      setError(message);
      return;
    }
    await load();
    setBusy(false);
  }

  return (
    <div className="agent-chats">
      <h3>Past chats</h3>
      <p className="editor-note">
        Every chat of this agent in the current workspace folder. A chat you
        close in the left menu is kept here.
      </p>
      {chats === null && error === null ? (
        <p className="editor-note">Loading...</p>
      ) : null}
      {chats !== null && chats.length === 0 ? (
        <p className="editor-note">No chats yet. Press Start to begin one.</p>
      ) : null}
      <ul className="chat-history">
        {(chats ?? []).map((chat) => (
          <li key={chat.name}>
            <div className="chat-history-main">
              <strong>{chat.label}</strong>
              <small>
                {when(chat.lastAt ?? chat.startedAt)} · {chat.messageCount}{" "}
                {chat.messageCount === 1 ? "message" : "messages"}
                {chat.closed ? "" : " · In the menu"}
              </small>
              <span className="chat-history-first">
                {chat.firstMessage === ""
                  ? "No messages yet"
                  : chat.firstMessage}
              </span>
            </div>
            <div className="side-actions">
              <button
                type="button"
                className="mark-btn"
                disabled={busy}
                onClick={() => void open(chat)}
              >
                Open
              </button>
              {chat.closed ? (
                <button
                  type="button"
                  className="mark-btn"
                  disabled={busy}
                  onClick={() => void remove(chat)}
                >
                  Delete
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {error !== null ? (
        <p className="editor-note" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
```

(A chat that is running cannot be closed, so a chat in the menu can only be deleted after it is closed. This is why Delete is hidden for chats that are "In the menu". The list shows at most 25 chats, newest first, because the main process reads each chat file to build it.)

**Depends on**: Step 8

---

**File**: `src/renderer/styles.css`

**Changes**:

- Small additions for the checklist, the private skills block, the memory block, and the Past chats list. Reuse the existing variables.

**Code Location**: after the `.editor-body` rule (around line 634).

**Example Implementation**:

```css
.pick-group h3,
.agent-skills h3,
.agent-memory h3,
.agent-chats h3 {
  margin: 10px 0 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--muted);
}

.pick-group label.check small {
  color: var(--muted);
}

.agent-skills,
.agent-memory,
.agent-chats {
  margin-top: 24px;
  padding-top: 16px;
  border-top: 1px solid var(--line);
}

.agent-skills .skill-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 8px 0;
}

.agent-memory textarea {
  width: 100%;
  min-height: 140px;
}

.chat-history {
  list-style: none;
  margin: 8px 0 0;
  padding: 0;
}

.chat-history li {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 0;
  border-top: 1px solid var(--line);
}

.chat-history-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.chat-history-main small {
  color: var(--muted);
}

.chat-history-first {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
```

(Use the real variable names from the top of `styles.css`. If `--muted` or `--line` does not exist, use the ones the neighbouring `.editor-note` and `.editor` rules use.)

**Depends on**: none

### ✅ Step 12: Sidebar, chat header, and screen wiring

Landed: Sidebar Agents button (after Projects) and Close chat confirm via `onCloseAgentChat`. Chat header Agents button uses `btn mark-btn`; New worktree is hidden for an agent chat; the empty state keeps "Messages start here." and switches the folder sentence. `RepoPanes` passes `agentChat={isAgentChatId(repoName)}`. `AppScreen` renders `CustomAgents`, adds `customAgentsOpen: "Back to agents"` to `BACK_LABEL` and `customAgentsOpen` to `PANE_KEYS`, and a `customAgents` screen case. `modelsScreenFor` treats `customAgents` like the other panes (it is an `if`, not a switch).

**File**: `src/renderer/sidebar/RepoSidebar.tsx`

**Changes**:

- Add an **Agents** button at the top of the sidebar (next to the other pane buttons), highlighted when the pane is open.
- On an agent row the trash button means **Close chat**, not Remove. The confirm says the conversation is kept under Past chats in Agents, and it calls `onCloseAgentChat`. Other rows keep their Remove text and `onRemove`.

**Code Location**: the props type, the destructured props, the trash button of a row, and the confirm dialog (`confirming`).

**Example Implementation**:

```tsx
type RepoSidebarProps = {
  // existing props
  customAgentsActive: boolean;
  onCustomAgents: () => void;
  /** Hides an agent chat's row and keeps the conversation. */
  onCloseAgentChat: (name: string) => void;
};
```

```tsx
// next to the Jira / ClickUp / Pull requests buttons
<button
  type="button"
  className="btn mark-btn"
  aria-current={customAgentsActive ? "page" : undefined}
  onClick={onCustomAgents}
>
  Agents
</button>
```

```tsx
// the trash button of a row: replace the title and aria-label
title={row.agent ? `Close ${row.label}` : `Remove ${row.label}`}
aria-label={row.agent ? `Close ${row.label}` : `Remove ${row.label}`}
```

```tsx
// the confirm dialog: replace the title, the text, and the button
<h2 id="remove-title">{confirming.agent ? "Close chat" : "Remove chat"}</h2>
<p>
  {confirming.agent
    ? `This takes ${confirming.label} off the list. The conversation is kept: open Agents and pick the agent to find it under Past chats.`
    : confirming.worktree
      ? `This deletes the checkout for ${confirming.label} when it has no uncommitted changes. The branch stays. A checkout with uncommitted changes is kept.`
      : `This clears the conversation for ${confirming.label} and takes it off the list. The next message starts a new agent.`}
</p>
```

```tsx
// the confirm button
<button
  type="button"
  className={confirming.agent ? "btn" : "btn danger"}
  disabled={confirmBlocked}
  onClick={() => {
    const name = confirming.name;
    setConfirmName(null);
    if (confirming.agent) onCloseAgentChat(name);
    else onRemove(name);
  }}
>
  {confirming.agent ? "Close chat" : "Remove chat"}
</button>
```

(Keep the rest of the dialog and the row markup as they are. The existing `blocked` and `confirmBlocked` values already disable the button while the chat runs or waits, which matches the manager's refusal to close a running chat. `onRemove` stays the prop that clears a repo or removes a worktree. `confirming.agent` needs the `agent` field of `SidebarRow` from Step 9.)

**Depends on**: Steps 9, 10

---

**File**: `src/renderer/chat/Chat.tsx`

**Changes**:

- New props `agentChat: boolean` and `onCustomAgents: () => void`.
- Hide **New worktree** for an agent chat. Worktrees are repo-only.
- Add an **Agents** button in the header next to the other pane buttons.
- The empty state says "The agent works in your workspace folder." for an agent chat.

**Code Location**: the props type, the header buttons (where "New worktree" is), and the empty-state text ("The agent works in this repo.").

**Example Implementation**:

```tsx
type ChatProps = {
  // existing props
  agentChat: boolean;
  onCustomAgents: () => void;
};
```

```tsx
{agentChat ? null : (
  // the existing "New worktree" button, unchanged
)}
<button type="button" className="mark-btn" onClick={onCustomAgents}>
  Agents
</button>
```

```tsx
{
  agentChat
    ? "The agent works in your workspace folder."
    : "The agent works in this repo.";
}
```

**Depends on**: Step 9

---

**File**: `src/renderer/app/RepoPanes.tsx`

**Changes**:

- Pass `agentChat={isAgentChatId(repo)}` and `onCustomAgents` through to `Chat`.

**Code Location**: where `<Chat ... />` is rendered.

**Example Implementation**:

```tsx
import { isAgentChatId } from "../../shared/custom-agents.js";

<Chat
  // existing props
  agentChat={isAgentChatId(repo)}
  onCustomAgents={() => dispatch({ type: "open-custom-agents" })}
/>;
```

(Use the real prop and dispatch names `RepoPanes.tsx` already uses to open the ClickUp pane; mirror that.)

**Depends on**: Step 12 (`Chat.tsx`)

---

**File**: `src/renderer/app/AppScreen.tsx`

**Changes**:

- Render `CustomAgents` for the new screen.
- Add `customAgentsOpen` to the back label table and the pane list.
- Give the sidebar its new props.

**Code Location**: imports, `BACK_LABEL` (or whatever table the file uses for the back label), the pane list, the switch that picks the side pane, the `<RepoSidebar />` call.

**Example Implementation**:

```tsx
import { CustomAgents } from "../agents/CustomAgents.js";

const customAgentsPane = (
  <CustomAgents
    onBack={() => dispatch({ type: "close-custom-agents" })}
    onStart={chat.startCustomAgent}
    onOpenChat={chat.reopenAgentChat}
    onDeleteChat={chat.deleteAgentChat}
  />
);

// in the side pane switch
case "customAgents":
  return customAgentsPane;
```

```tsx
<RepoSidebar
  // existing props
  customAgentsActive={state.customAgentsOpen}
  onCustomAgents={() => dispatch({ type: "open-custom-agents" })}
  onCloseAgentChat={(name) => void chat.closeAgentChat(name)}
/>
```

**Depends on**: Steps 10, 11, 12

---

**File**: `src/renderer/App.tsx`

**Changes**:

- `modelsScreenFor` (the function that decides which screens need a loaded models list) lists the screens that show the chat. The new `customAgents` screen needs no models from this loader (it loads its own list for the model picker, Step 11), so add it to the same branch as the other pane screens.

**Code Location**: `modelsScreenFor`.

**Example Implementation**:

```tsx
// add "customAgents" to the list of screens treated like the other panes
screen === "instructions" ||
  screen === "jira" ||
  /* existing panes */ screen === "customAgents";
```

(`modelsScreenFor` may be an exhaustive `switch` over `Screen`. If so, TypeScript flags the missing case; add it next to the other panes.)

**Depends on**: Step 9

### ✅ Step 13: Checks

Landed: `scripts/custom-agents-check.ts` (34 tests) and `npm run check:agents`. The send fakes emit `done` so a second send on the same chat is accepted. `NO_DIRTY.seenDirty` in `session-manager.ts` returns `0` so typecheck passes and an agent chat is not marked dirty.

Review fixes: checks for close-while-running, `run_repo` refusing a worktree id / `agc_` id / unknown repo, `whenSettled` on stop and dispose, two concurrent `run_repo` calls, a caller stopped while the callee runs, `ask_agent` at 7 busy chats, and `flow:cursor.openFile` / `flow:markdown.open` for an `agc_` id. A refused `ask_agent` now expects the `chat.opened` reload. Sending to a closed chat expects `conflict`.

**File**: `scripts/custom-agents-check.ts` (new)

**Changes**:

- One script that covers the contract, the store, the prompt, the session manager with fake agents, and the sidebar state. No Electron and no SDK, like `repos-check.ts`.
- It also covers the history and memory work: closing and reopening a chat, the Past chats summaries, deleting a chat, deleting an agent, numbering after a delete, the memory file in the store and in the prompt, and `deleteChat` in the settings store.
- The checks that use `listChats`, `buildAgentPrompt`, and `writeChat` already use the new signatures (`listChats(folder, "open")`, `memoryFile`, and chat messages with an `at` field, which the real `MessageSchema` requires).
- `run_repo` is covered without the SDK: the tool is present only when a callback is passed, and `runRepoChat` sends into a repo chat, returns the reply, clips a long reply, and refuses a name that is not a workspace repo.
- `ask_agent` is covered the same way: the tool is present only when a callback is passed. `runAgentChat` opens a new chat on every call, leaves it in the menu, tells the window with `chat.opened`, names the caller in the message, refuses an unknown agent (listing the names), and drops the chat record when the send is refused. The call chain is checked with scripted fake agents: a loop back to a waiting agent is refused, a chain more than four chats deep is refused, a chain through `run_repo` is followed, and a repo chat gets `ask_agent` without `run_repo`.

**Code Location**: new file.

**Example Test Cases**:

```ts
// Checks custom agents: contract, store, prompt, session manager, and sidebar state. No Electron and no SDK.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/custom-agents-check.ts
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { AgentService } from "../src/main/chat/agent-service.ts";
import { buildAgentPrompt } from "../src/main/chat/agent-prompt.ts";
import { customTools, type Delegates } from "../src/main/chat/custom-tools.ts";
import { SessionError } from "../src/main/chat/chat-session.ts";
import { buildPrompt } from "../src/main/chat/prompt.ts";
import { createSessionManager } from "../src/main/chat/session-manager.ts";
import {
  AgentStoreError,
  createCustomAgentStore,
} from "../src/main/store/agent-store.ts";
import {
  createSettingsStore,
  type SecretBox,
} from "../src/main/store/settings-store.ts";
import { createWorktreeStore } from "../src/main/store/worktree-store.ts";
import {
  AGENT_MEMORY_MAX,
  AgentNameSchema,
  isAgentChatId,
} from "../src/shared/custom-agents.ts";
import {
  COMMANDS,
  EventSchema,
  RepoNameSchema,
  type FlowEvent,
} from "../src/shared/ipc.ts";
import type { AskUser } from "../src/shared/questions.ts";

const secrets: SecretBox = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(plain),
  decryptString: (encrypted) => encrypted.toString(),
};

type Sandbox = { root: string; data: string; userSkills: string };

function sandbox(): Sandbox {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "flowfe-agents-")));
  for (const repo of ["api", "web"])
    mkdirSync(path.join(root, repo, ".git"), { recursive: true });
  const data = path.join(root, "data");
  const userSkills = path.join(root, "user-skills");
  mkdirSync(userSkills, { recursive: true });
  return { root, data, userSkills };
}

function writeSkill(dir: string, name: string, description: string): void {
  mkdirSync(path.join(dir, name), { recursive: true });
  writeFileSync(
    path.join(dir, name, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${description}\n---\n\nSteps for ${name}.\n`,
  );
}

test("agent chat ids and names", () => {
  assert.equal(isAgentChatId("agc_1a2b3c4d"), true);
  assert.equal(isAgentChatId("agt_1a2b3c4d"), false);
  assert.equal(isAgentChatId("agc_1A2B3C4D"), false);
  assert.equal(RepoNameSchema.safeParse("agc_1a2b3c4d").success, true);
  assert.equal(AgentNameSchema.safeParse("   ").success, false);
  assert.equal(AgentNameSchema.safeParse("a\u0007b").success, false);
  assert.equal(AgentNameSchema.parse("  Triage  "), "Triage");
  assert.equal(
    EventSchema.safeParse({ type: "chat.opened", repo: "agc_1a2b3c4d" })
      .success,
    true,
  );
  assert.equal(
    EventSchema.safeParse({ type: "chat.opened", repo: "../x" }).success,
    false,
  );
});

test("the start command takes only an agent id", () => {
  const input = COMMANDS["flow:customAgents.start"].input;
  assert.equal(input.safeParse({ id: "agt_1a2b3c4d" }).success, true);
  assert.equal(input.safeParse({ id: "../x" }).success, false);
  assert.equal(
    input.safeParse({ id: "agt_1a2b3c4d", extra: 1 }).success,
    false,
  );
});

test("the chat and memory commands check their input", () => {
  for (const channel of [
    "flow:customAgents.closeChat",
    "flow:customAgents.reopenChat",
    "flow:customAgents.deleteChat",
  ] as const) {
    const input = COMMANDS[channel].input;
    assert.equal(input.safeParse({ repo: "agc_1a2b3c4d" }).success, true);
    assert.equal(input.safeParse({ repo: "../x" }).success, false);
    assert.equal(
      input.safeParse({ repo: "agc_1a2b3c4d", extra: 1 }).success,
      false,
    );
  }
  assert.equal(
    COMMANDS["flow:customAgents.chats"].input.safeParse({ id: "agt_1a2b3c4d" })
      .success,
    true,
  );
  assert.equal(
    COMMANDS["flow:customAgents.chats"].input.safeParse({ id: "agc_1a2b3c4d" })
      .success,
    false,
  );
  const write = COMMANDS["flow:customAgents.memoryWrite"].input;
  assert.equal(
    write.safeParse({ id: "agt_1a2b3c4d", text: "notes" }).success,
    true,
  );
  assert.equal(
    write.safeParse({
      id: "agt_1a2b3c4d",
      text: "x".repeat(AGENT_MEMORY_MAX + 1),
    }).success,
    false,
  );
  assert.equal(write.safeParse({ id: "../x", text: "notes" }).success, false);
});

test("agents are saved, renamed, and kept unique by name", () => {
  const box = sandbox();
  try {
    const store = createCustomAgentStore({
      userDataDir: box.data,
      userSkillsDir: box.userSkills,
    });
    const first = store.save({
      name: "Triage",
      prompt: "Find the cause.",
      picks: [],
    });
    assert.match(first.id, /^agt_[0-9a-f]{8}$/);
    assert.throws(
      () => store.save({ name: "triage", prompt: "", picks: [] }),
      (error) => error instanceof AgentStoreError && error.code === "conflict",
    );
    const renamed = store.save({
      id: first.id,
      name: "Triage 2",
      prompt: "x",
      picks: [],
    });
    assert.equal(store.list().length, 1);
    assert.equal(store.read(first.id).name, renamed.name);
    assert.throws(
      () =>
        store.save({
          id: "agt_00000000",
          name: "Other",
          prompt: "",
          picks: [],
        }),
      (error) => error instanceof AgentStoreError && error.code === "not_found",
    );
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("duplicate picks are kept once", () => {
  const box = sandbox();
  try {
    const store = createCustomAgentStore({
      userDataDir: box.data,
      userSkillsDir: box.userSkills,
    });
    const pick = { source: "user" as const, name: "review" };
    const saved = store.save({ name: "A", prompt: "", picks: [pick, pick] });
    assert.deepEqual(saved.picks, [pick]);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("an agent keeps its model, and saving without one clears it", () => {
  const box = sandbox();
  try {
    const store = createCustomAgentStore({
      userDataDir: box.data,
      userSkillsDir: box.userSkills,
    });
    const saved = store.save({
      name: "A",
      prompt: "",
      model: "gpt-x",
      picks: [],
    });
    assert.equal(store.read(saved.id).model, "gpt-x");
    const cleared = store.save({
      id: saved.id,
      name: "A",
      prompt: "",
      picks: [],
    });
    assert.equal("model" in cleared, false);
    assert.equal(store.read(saved.id).model, undefined);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a corrupt agents file is set aside and treated as empty", () => {
  const box = sandbox();
  try {
    mkdirSync(box.data, { recursive: true });
    writeFileSync(path.join(box.data, "custom-agents.json"), "{not json");
    const store = createCustomAgentStore({
      userDataDir: box.data,
      userSkillsDir: box.userSkills,
    });
    assert.deepEqual(store.list(), []);
    assert.ok(readdirSync(box.data).some((file) => file.endsWith(".corrupt")));
    store.save({ name: "After", prompt: "", picks: [] });
    assert.equal(store.list().length, 1);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("private skills are written, listed, read, and deleted, and bad names are refused", () => {
  const box = sandbox();
  try {
    const store = createCustomAgentStore({
      userDataDir: box.data,
      userSkillsDir: box.userSkills,
    });
    const agent = store.save({ name: "A", prompt: "", picks: [] });
    store.writeSkill(agent.id, {
      name: "triage-flow",
      description: "Use for triage",
      body: "1. Look.",
    });
    assert.deepEqual(store.listSkills(agent.id), [
      { name: "triage-flow", description: "Use for triage" },
    ]);
    assert.equal(
      store.readSkill(agent.id, "triage-flow").body.trim(),
      "1. Look.",
    );
    assert.throws(
      () =>
        store.writeSkill(agent.id, {
          name: "../evil",
          description: "x",
          body: "",
        }),
      (error) =>
        error instanceof AgentStoreError && error.code === "invalid_input",
    );
    assert.throws(
      () =>
        store.writeSkill(agent.id, {
          name: "empty",
          description: "  ",
          body: "",
        }),
      (error) =>
        error instanceof AgentStoreError && error.code === "invalid_input",
    );
    store.deleteSkill(agent.id, "triage-flow");
    assert.deepEqual(store.listSkills(agent.id), []);
    store.writeSkill(agent.id, { name: "gone", description: "x", body: "" });
    store.remove(agent.id);
    assert.throws(
      () => store.listSkills(agent.id),
      (error) => error instanceof AgentStoreError && error.code === "not_found",
    );
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("skills resolve from the agent, the project, and the user, and a missing pick is skipped", () => {
  const box = sandbox();
  try {
    writeSkill(
      path.join(box.root, ".cursor", "skills"),
      "proj-skill",
      "From the project",
    );
    writeSkill(box.userSkills, "my-skill", "From the user");
    const store = createCustomAgentStore({
      userDataDir: box.data,
      userSkillsDir: box.userSkills,
    });
    const agent = store.save({
      name: "A",
      prompt: "",
      picks: [
        { source: "project", name: "proj-skill" },
        { source: "user", name: "my-skill" },
        { source: "user", name: "deleted-skill" },
      ],
    });
    store.writeSkill(agent.id, {
      name: "own",
      description: "Own skill",
      body: "x",
    });
    const skills = store.resolveSkills(agent, box.root);
    assert.deepEqual(
      skills.map((skill) => [skill.source, skill.name]),
      [
        ["agent", "own"],
        ["project", "proj-skill"],
        ["user", "my-skill"],
      ],
    );
    assert.ok(skills.every((skill) => path.isAbsolute(skill.file)));
    assert.deepEqual(
      store
        .skillChoices(box.root)
        .map((choice) => [choice.source, choice.name]),
      [
        ["project", "proj-skill"],
        ["user", "my-skill"],
      ],
    );
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("chats are numbered per agent and folder, and follow a rename", () => {
  const box = sandbox();
  try {
    const store = createCustomAgentStore({
      userDataDir: box.data,
      userSkillsDir: box.userSkills,
    });
    const agent = store.save({ name: "Triage", prompt: "", picks: [] });
    const one = store.addChat(agent.id, box.root);
    const two = store.addChat(agent.id, box.root);
    const elsewhere = store.addChat(agent.id, path.join(box.root, "other"));
    assert.deepEqual([one.n, two.n, elsewhere.n], [1, 2, 1]);
    assert.deepEqual(
      [store.chatLabel(one), store.chatLabel(two)],
      ["Triage", "Triage 2"],
    );
    assert.equal(store.listChats(box.root, "open").length, 2);
    store.save({ id: agent.id, name: "Triager", prompt: "", picks: [] });
    assert.equal(store.chatLabel(two), "Triager 2");
    store.remove(agent.id);
    assert.equal(store.chatLabel(two), "Triage 2");
    store.removeChat(one.id);
    assert.equal(store.getChat(one.id), null);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("closed chats are listed apart, reopened, and numbered without gaps after a delete", () => {
  const box = sandbox();
  try {
    const store = createCustomAgentStore({
      userDataDir: box.data,
      userSkillsDir: box.userSkills,
    });
    const agent = store.save({ name: "Triage", prompt: "", picks: [] });
    const one = store.addChat(agent.id, box.root);
    const two = store.addChat(agent.id, box.root);
    assert.equal(one.archived, false);
    assert.ok(!Number.isNaN(Date.parse(one.startedAt)));
    store.setChatClosed(one.id, true);
    assert.deepEqual(
      store.listChats(box.root, "open").map((record) => record.id),
      [two.id],
    );
    assert.deepEqual(
      store.listChats(box.root, "closed").map((record) => record.id),
      [one.id],
    );
    assert.equal(store.listChats(box.root, "all").length, 2);
    assert.equal(store.chatsOf(agent.id).length, 2);
    store.setChatClosed(one.id, false);
    assert.equal(store.listChats(box.root, "closed").length, 0);
    assert.throws(
      () => store.setChatClosed("agc_00000000", true),
      (error) => error instanceof AgentStoreError && error.code === "not_found",
    );
    // Deleting chat 1 must not make the next chat reuse the number 2.
    store.removeChat(one.id);
    assert.equal(store.addChat(agent.id, box.root).n, 3);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the memory file is created empty, saved, size limited, and deleted with the agent", () => {
  const box = sandbox();
  try {
    const store = createCustomAgentStore({
      userDataDir: box.data,
      userSkillsDir: box.userSkills,
    });
    const agent = store.save({ name: "Triage", prompt: "", picks: [] });
    assert.equal(store.readMemory(agent.id), "");
    const file = store.ensureMemory(agent.id);
    assert.ok(path.isAbsolute(file));
    assert.equal(readFileSync(file, "utf8"), "");
    store.writeMemory(agent.id, "- retry e2e-web once");
    assert.equal(store.ensureMemory(agent.id), file);
    assert.equal(store.readMemory(agent.id), "- retry e2e-web once");
    assert.throws(
      () => store.writeMemory(agent.id, "x".repeat(AGENT_MEMORY_MAX + 1)),
      (error) =>
        error instanceof AgentStoreError && error.code === "invalid_input",
    );
    assert.equal(store.readMemory(agent.id), "- retry e2e-web once");
    store.remove(agent.id);
    assert.equal(existsSync(file), false);
    assert.throws(
      () => store.readMemory(agent.id),
      (error) => error instanceof AgentStoreError && error.code === "not_found",
    );
    assert.throws(
      () => store.ensureMemory("../evil"),
      (error) => error instanceof AgentStoreError && error.code === "not_found",
    );
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the settings store keeps an agent chat apart from the default chat and refuses bad ids", () => {
  const box = sandbox();
  try {
    const store = createSettingsStore({ userDataDir: box.data, secrets });
    const chat = store.readChat(box.root);
    const hello = {
      id: "m1",
      role: "user" as const,
      text: "hi",
      at: "2026-12-16T10:00:00.000Z",
    };
    store.writeChat(box.root, { ...chat, messages: [hello] }, "agc_1a2b3c4d");
    assert.equal(store.readChat(box.root).messages.length, 0);
    assert.equal(store.readChat(box.root, "agc_1a2b3c4d").messages.length, 1);
    assert.equal(store.hasChatHistory(box.root, "agc_1a2b3c4d"), true);
    assert.equal(store.hasChatHistory(box.root, "agc_ffffffff"), false);
    assert.throws(() => store.writeChat(box.root, chat, "../x"));
    assert.equal(store.readChat(box.root, "../x").messages.length, 0);
    store.deleteChat(box.root, "agc_1a2b3c4d");
    assert.equal(store.hasChatHistory(box.root, "agc_1a2b3c4d"), false);
    store.deleteChat(box.root, "agc_1a2b3c4d"); // already gone: no error
    assert.throws(() => store.deleteChat(box.root, "../x"));
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the agent prompt has the role, skills, shared rules, and the user's text last", () => {
  const text = buildAgentPrompt({
    agentName: "Triage",
    prompt: "Find the cause.",
    skills: [
      {
        source: "agent",
        name: "flow",
        description: "Use  for\ntriage",
        file: "/data/flow/SKILL.md",
      },
    ],
    memoryFile: "/data/agent-memory/agt_1a2b3c4d.md",
    workspaceRoot: "/work",
    text: "look at the failing job",
    seed: [{ role: "user", text: "earlier" }],
  });
  assert.match(text, /Memory for this agent/);
  assert.match(text, /call run_repo/);
  assert.match(text, /call ask_agent/);
  assert.match(text, /File: \/data\/agent-memory\/agt_1a2b3c4d\.md/);
  assert.ok(text.indexOf("Memory for this agent") < text.indexOf("earlier"));
  assert.match(text, /You are the custom agent "Triage"/);
  assert.match(text, /Find the cause\./);
  assert.match(
    text,
    /- flow \(this agent's own skill\): Use for triage\n {2}File: \/data\/flow\/SKILL\.md/,
  );
  assert.ok(text.indexOf("earlier") < text.indexOf("look at the failing job"));
  assert.ok(text.endsWith("look at the failing job"));
  assert.ok(!text.includes("IMPLEMENT"));
  assert.doesNotMatch(
    buildAgentPrompt({
      agentName: "A",
      prompt: "",
      skills: [],
      memoryFile: "/m.md",
      workspaceRoot: "/w",
      text: "x",
      seed: null,
    }),
    /Skills for this agent/,
  );
});

test("the normal chat prompt still ends with the user's text", () => {
  assert.ok(buildPrompt("hello", null).endsWith("hello"));
});

function fakeAgents(prompts: string[]): (ask: AskUser) => AgentService {
  return () => ({
    prepare() {},
    async listModels() {
      return [];
    },
    async ensure() {
      return { agentId: "agent-1", restored: false };
    },
    async beginSend(input) {
      prompts.push(input.prompt);
    },
    async cancel() {},
    async dispose() {},
  });
}

function managerFor(box: Sandbox, prompts: string[]) {
  const store = createSettingsStore({ userDataDir: box.data, secrets });
  store.save({ folder: box.root, model: "composer-2" });
  store.setKey("test-key");
  const customAgents = createCustomAgentStore({
    userDataDir: box.data,
    userSkillsDir: box.userSkills,
  });
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: box.data }),
    files: { seenDirty: () => false, clearDirty: () => {} } as never,
    emit: () => {},
    listModels: async () => [],
    createAgents: fakeAgents(prompts),
    customAgents,
  });
  return { manager, customAgents, store };
}

test("Start adds a row named after the agent, and a second start is numbered", () => {
  const box = sandbox();
  try {
    const { manager, customAgents } = managerFor(box, []);
    const agent = customAgents.save({ name: "Triage", prompt: "p", picks: [] });
    const first = manager.startAgent(agent.id);
    const second = manager.startAgent(agent.id);
    assert.deepEqual([first.label, second.label], ["Triage", "Triage 2"]);
    const rows = manager.repos();
    assert.deepEqual(
      rows.filter((row) => row.agent === true).map((row) => row.label),
      ["Triage", "Triage 2"],
    );
    assert.deepEqual(
      rows.filter((row) => row.agent !== true).map((row) => row.name),
      ["api", "web"],
    );
    assert.equal(manager.repoPath(first.name), box.root);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a message to an agent chat carries the agent's prompt and skills, and edits apply next time", async () => {
  const box = sandbox();
  const prompts: string[] = [];
  const { manager, customAgents } = managerFor(box, prompts);
  try {
    const agent = customAgents.save({
      name: "Triage",
      prompt: "Find the cause.",
      picks: [],
    });
    const { name } = manager.startAgent(agent.id);
    await manager.send(name, "first");
    assert.match(prompts[0] ?? "", /Find the cause\./);
    assert.ok((prompts[0] ?? "").endsWith("first"));
    const memory = path.join(box.data, "agent-memory", `${agent.id}.md`);
    assert.ok((prompts[0] ?? "").includes(memory));
    assert.equal(existsSync(memory), true);
    customAgents.save({
      id: agent.id,
      name: "Triage",
      prompt: "Now be brief.",
      picks: [],
    });
    await manager.send(name, "second");
    assert.match(prompts[1] ?? "", /Now be brief\./);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("an agent chat uses the agent's model when it is listed, and the app model otherwise", async () => {
  const box = sandbox();
  const used: string[] = [];
  const store = createSettingsStore({ userDataDir: box.data, secrets });
  store.save({ folder: box.root, model: "composer-2" });
  store.setKey("test-key");
  const customAgents = createCustomAgentStore({
    userDataDir: box.data,
    userSkillsDir: box.userSkills,
  });
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: box.data }),
    files: { seenDirty: () => false, clearDirty: () => {} } as never,
    emit: () => {},
    listModels: async () => [],
    createAgents: () => ({
      prepare() {},
      async listModels() {
        return [{ id: "gpt-x", label: "GPT X" }];
      },
      async ensure() {
        return { agentId: "agent-1", restored: false };
      },
      async beginSend(input) {
        used.push(input.modelId);
      },
      async cancel() {},
      async dispose() {},
    }),
    customAgents,
  });
  try {
    const listed = customAgents.save({
      name: "Listed",
      prompt: "",
      model: "gpt-x",
      picks: [],
    });
    const gone = customAgents.save({
      name: "Gone",
      prompt: "",
      model: "old-model",
      picks: [],
    });
    const plain = customAgents.save({ name: "Plain", prompt: "", picks: [] });
    for (const agent of [listed, gone, plain]) {
      await manager.send(manager.startAgent(agent.id).name, "hi");
    }
    assert.deepEqual(used, ["gpt-x", "composer-2", "composer-2"]);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("sending to a deleted agent fails and writes nothing, and the row stays with its old name", async () => {
  const box = sandbox();
  const prompts: string[] = [];
  const { manager, customAgents } = managerFor(box, prompts);
  try {
    const agent = customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const { name } = manager.startAgent(agent.id);
    customAgents.remove(agent.id);
    await assert.rejects(
      manager.send(name, "hello"),
      (error) => error instanceof SessionError && error.code === "not_found",
    );
    assert.equal(prompts.length, 0);
    assert.equal(manager.history(name).messages.length, 0);
    assert.equal(
      manager.repos().find((row) => row.name === name)?.label,
      "Triage",
    );
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("agent chats from another workspace folder are hidden and refused", () => {
  const box = sandbox();
  try {
    const { manager, customAgents, store } = managerFor(box, []);
    const agent = customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const { name } = manager.startAgent(agent.id);
    const other = realpathSync(
      mkdtempSync(path.join(tmpdir(), "flowfe-agents-other-")),
    );
    try {
      mkdirSync(path.join(other, "api", ".git"), { recursive: true });
      store.save({ folder: other });
      assert.equal(
        manager.repos().some((row) => row.agent === true),
        false,
      );
      assert.throws(
        () => manager.repoPath(name),
        (error) => error instanceof SessionError && error.code === "not_found",
      );
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

function say(
  store: ReturnType<typeof createSettingsStore>,
  root: string,
  chatId: string,
  texts: string[],
): void {
  const messages = texts.map((text, index) => ({
    id: `m${index}`,
    role: index % 2 === 0 ? ("user" as const) : ("agent" as const),
    text,
    // Far in the future, so these chats sort before a chat that was only just started.
    at: `2099-12-1${index}T10:00:00.000Z`,
    ...(index % 2 === 0 ? {} : { status: "done" as const }),
  }));
  store.writeChat(
    root,
    { agentId: null, messages: messages as never, contextTokens: null },
    chatId,
  );
}

test("Close chat hides the row and keeps the conversation, and Open brings it back", async () => {
  const box = sandbox();
  try {
    const { manager, customAgents, store } = managerFor(box, []);
    const agent = customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const { name } = manager.startAgent(agent.id);
    say(store, box.root, name, ["look at the failing job", "It is the cache."]);
    await manager.closeAgentChat(name);
    assert.equal(
      manager.repos().some((row) => row.name === name),
      false,
    );
    assert.equal(customAgents.list().length, 1);
    assert.equal(store.hasChatHistory(box.root, name), true);
    assert.equal(manager.history(name).messages.length, 2);
    const reopened = manager.reopenAgentChat(name);
    assert.deepEqual(reopened, { name, label: "Triage" });
    const row = manager.repos().find((item) => item.name === name);
    assert.equal(row?.agent, true);
    assert.equal(row?.hasHistory, true);
    assert.equal(manager.history(name).messages.length, 2);
    await assert.rejects(
      manager.closeAgentChat("api"),
      (error) =>
        error instanceof SessionError && error.code === "invalid_input",
    );
    await assert.rejects(
      manager.closeAgentChat("agc_00000000"),
      (error) => error instanceof SessionError && error.code === "not_found",
    );
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the Past chats list has one summary per chat, newest first, for this agent only", () => {
  const box = sandbox();
  try {
    const { manager, customAgents, store } = managerFor(box, []);
    const triage = customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const other = customAgents.save({ name: "Other", prompt: "", picks: [] });
    const first = manager.startAgent(triage.id);
    const second = manager.startAgent(triage.id);
    manager.startAgent(other.id);
    say(store, box.root, first.name, [
      "  look at\n the failing   job ",
      "It is the cache.",
      "thanks",
    ]);
    const listed = manager.agentChats(triage.id);
    assert.equal(listed.length, 2);
    const withMessages = listed.find((chat) => chat.name === first.name);
    assert.equal(withMessages?.messageCount, 3);
    assert.equal(withMessages?.firstMessage, "look at the failing job");
    assert.equal(withMessages?.closed, false);
    assert.equal(withMessages?.lastAt, "2099-12-12T10:00:00.000Z");
    const empty = listed.find((chat) => chat.name === second.name);
    assert.equal(empty?.messageCount, 0);
    assert.equal(empty?.firstMessage, "");
    assert.equal(empty?.lastAt, null);
    assert.equal(empty?.label, "Triage 2");
    assert.equal(listed[0]?.name, first.name);
    assert.throws(
      () => manager.agentChats("agt_00000000"),
      (error) => error instanceof AgentStoreError && error.code === "not_found",
    );
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("Delete removes a closed chat for good and refuses a chat that is still in the menu", async () => {
  const box = sandbox();
  try {
    const { manager, customAgents, store } = managerFor(box, []);
    const agent = customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const { name } = manager.startAgent(agent.id);
    say(store, box.root, name, ["hello", "hi"]);
    assert.throws(
      () => manager.deleteAgentChat(name),
      (error) => error instanceof SessionError && error.code === "conflict",
    );
    await manager.closeAgentChat(name);
    manager.deleteAgentChat(name);
    assert.equal(customAgents.getChat(name), null);
    assert.equal(store.hasChatHistory(box.root, name), false);
    assert.equal(manager.agentChats(agent.id).length, 0);
    assert.equal(customAgents.list().length, 1);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("deleting an agent deletes its closed chats and its memory, and keeps chats in the menu", async () => {
  const box = sandbox();
  try {
    const { manager, customAgents, store } = managerFor(box, []);
    const agent = customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const closed = manager.startAgent(agent.id);
    const open = manager.startAgent(agent.id);
    say(store, box.root, closed.name, ["a", "b"]);
    say(store, box.root, open.name, ["c", "d"]);
    const memory = customAgents.ensureMemory(agent.id);
    await manager.closeAgentChat(closed.name);
    manager.deleteAgent(agent.id);
    assert.equal(customAgents.list().length, 0);
    assert.equal(existsSync(memory), false);
    assert.equal(customAgents.getChat(closed.name), null);
    assert.equal(store.hasChatHistory(box.root, closed.name), false);
    assert.equal(
      manager.repos().some((row) => row.name === open.name),
      true,
    );
    assert.equal(store.hasChatHistory(box.root, open.name), true);
    // The chat that stayed has no agent to come back to, so closing it deletes it.
    await manager.closeAgentChat(open.name);
    assert.equal(customAgents.getChat(open.name), null);
    assert.equal(store.hasChatHistory(box.root, open.name), false);
    assert.throws(
      () => manager.deleteAgent(agent.id),
      (error) => error instanceof AgentStoreError && error.code === "not_found",
    );
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});
```

````ts
test("run_repo and ask_agent are added only when their callback is given, and they trim the arguments", async () => {
  const ask = () => Promise.resolve("");
  const runSide = () => Promise.resolve("");
  const plain = customTools(ask, runSide);
  assert.equal("run_repo" in plain, false);
  assert.equal("ask_agent" in plain, false);
  assert.deepEqual(Object.keys(plain).sort(), ["ask_user_question", "run_architect", "run_review"]);

  let seenRepo: { repo: string; prompt: string } | null = null;
  const repoTools = customTools(ask, runSide, {
    runRepo: async (repo, prompt) => {
      seenRepo = { repo, prompt };
      return "report";
    },
  });
  assert.equal("ask_agent" in repoTools, false);
  const repoTool = repoTools["run_repo"];
  assert.ok(repoTool !== undefined);
  assert.equal(await repoTool.execute({ repo: " api ", prompt: " look " }, {}), "report");
  assert.deepEqual(seenRepo, { repo: "api", prompt: "look" });
  assert.equal(typeof (await repoTool.execute({ repo: "", prompt: "x" }, {})), "object");

  let seenAgent: { agent: string; prompt: string } | null = null;
  const agentTools = customTools(ask, runSide, {
    runAgent: async (agent, prompt) => {
      seenAgent = { agent, prompt };
      if (agent === "Gone") throw new Error("No agent is named \"Gone\". Agents: Triage.");
      return "answer";
    },
  });
  assert.equal("run_repo" in agentTools, false);
  const agentTool = agentTools["ask_agent"];
  assert.ok(agentTool !== undefined);
  assert.equal(await agentTool.execute({ agent: " Triage ", prompt: " find it " }, {}), "answer");
  assert.deepEqual(seenAgent, { agent: "Triage", prompt: "find it" });
  assert.equal(typeof (await agentTool.execute({ agent: "Triage", prompt: "  " }, {})), "object");
  // A refusal becomes a tool error that carries the message, so the agent can correct the name.
  const refused = await agentTool.execute({ agent: "Gone", prompt: "x" }, {});
  assert.deepEqual(refused, { content: [{ type: "text", text: 'No agent is named "Gone". Agents: Triage.' }], isError: true });
});

function finishingAgents(reply: string): (ask: AskUser) => AgentService {
  return () => ({
    prepare() {},
    async listModels() {
      return [];
    },
    async ensure() {
      return { agentId: "agent-1", restored: false };
    },
    async beginSend(input) {
      input.onEvent({ type: "delta", text: reply });
      input.onEvent({ type: "done", stopReason: "end" });
    },
    async cancel() {},
    async dispose() {},
  });
}

test("runRepoChat sends into that repo's chat and returns its reply", async () => {
  const box = sandbox();
  const store = createSettingsStore({ userDataDir: box.data, secrets });
  store.save({ folder: box.root, model: "composer-2" });
  store.setKey("test-key");
  const customAgents = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: box.data }),
    files: { seenDirty: () => false, clearDirty: () => {} } as never,
    emit: () => {},
    listModels: async () => [],
    createAgents: finishingAgents("the cause is the cache"),
    customAgents,
  });
  try {
    const reply = await manager.runRepoChat("api", "look at the failing job");
    assert.equal(reply, "the cause is the cache");
    const sent = manager.history("api").messages.find((message) => message.role === "user");
    assert.equal(sent?.role === "user" ? sent.text : "", "look at the failing job");
    await assert.rejects(
      () => manager.runRepoChat("nope", "x"),
      (error) => error instanceof SessionError && error.code === "not_found",
    );
    await assert.rejects(
      () => manager.runRepoChat("agc_1a2b3c4d", "x"),
      (error) => error instanceof SessionError && error.code === "not_found",
    );
    await assert.rejects(
      () => manager.runRepoChat("api", "   "),
      (error) => error instanceof SessionError && error.code === "invalid_input",
    );
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a long repo reply is clipped in the tool result and kept whole in the chat", async () => {
  const box = sandbox();
  const reply = "x".repeat(20_001);
  const store = createSettingsStore({ userDataDir: box.data, secrets });
  store.save({ folder: box.root, model: "composer-2" });
  store.setKey("test-key");
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: box.data }),
    files: { seenDirty: () => false, clearDirty: () => {} } as never,
    emit: () => {},
    listModels: async () => [],
    createAgents: finishingAgents(reply),
    customAgents: createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills }),
  });
  try {
    const result = await manager.runRepoChat("web", "go");
    assert.equal(result.startsWith("x".repeat(20_000)), true);
    assert.match(result, /The repo chat has the rest/);
    const full = manager.history("web").messages.find((message) => message.role === "agent");
    assert.equal(full?.role === "agent" ? full.text.length : 0, 20_001);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

// A fake agent whose reply comes from a script. The script gets the whole prompt and the callbacks
// the session manager passed in, so it can call run_repo and ask_agent the way a real agent would.
// A refusal (a thrown SessionError) is turned into the reply text "ERR <message>", so a check can read it.
type Script = (prompt: string, delegates: Delegates) => Promise<string>;

function scriptedAgents(script: Script): (ask: AskUser, delegates?: Delegates) => AgentService {
  return (_ask, delegates = {}) => ({
    prepare() {},
    async listModels() {
      return [];
    },
    async ensure() {
      return { agentId: "agent-1", restored: false };
    },
    async beginSend(input) {
      void script(input.prompt, delegates).then(
        (text) => {
          input.onEvent({ type: "delta", text });
          input.onEvent({ type: "done", stopReason: "end" });
        },
        (error) => {
          input.onEvent({ type: "delta", text: `ERR ${error instanceof Error ? error.message : String(error)}` });
          input.onEvent({ type: "done", stopReason: "end" });
        },
      );
    },
    async cancel() {},
    async dispose() {},
  });
}

function askManager(box: Sandbox, createAgents: (ask: AskUser, delegates?: Delegates) => AgentService, events: FlowEvent[]) {
  const store = createSettingsStore({ userDataDir: box.data, secrets });
  store.save({ folder: box.root, model: "composer-2" });
  store.setKey("test-key");
  const customAgents = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
  const manager = createSessionManager({
    store,
    worktrees: createWorktreeStore({ userDataDir: box.data }),
    files: { seenDirty: () => false, clearDirty: () => {} } as never,
    emit: (event) => events.push(event),
    listModels: async () => [],
    createAgents,
    customAgents,
  });
  return { manager, customAgents, store };
}

test("ask_agent opens a new chat of the agent on every call and leaves it open", async () => {
  const box = sandbox();
  const events: FlowEvent[] = [];
  const { manager, customAgents, store } = askManager(box, scriptedAgents(async () => "the cause is the cache"), events);
  try {
    const agent = customAgents.save({ name: "Triage", prompt: "Find the cause.", picks: [] });
    const first = await manager.runAgentChat("api", "triage", "look at the failing job");
    assert.equal(first, "the cause is the cache");
    const second = await manager.runAgentChat("web", "Triage", "and this one");
    assert.equal(second, "the cause is the cache");

    // Two calls, two chats. Neither was closed: both rows are in the menu.
    const chats = customAgents.listChats(box.root, "open").filter((record) => record.agentId === agent.id);
    assert.equal(chats.length, 2);
    assert.equal(customAgents.listChats(box.root, "closed").length, 0);
    const rows = manager.repos().filter((row) => row.agent === true);
    assert.deepEqual(rows.map((row) => row.label), ["Triage", "Triage 2"]);

    // The window is told about each new row, once per call.
    const opened = events.filter((event) => event.type === "chat.opened").map((event) => event.repo);
    assert.deepEqual(opened, chats.map((record) => record.id));

    // The agent knows who asks. The text of the caller follows.
    const sent = manager.history(chats[0]!.id).messages.find((message) => message.role === "user");
    assert.match(sent?.role === "user" ? sent.text : "", /^Message from the api repo agent\./);
    assert.match(sent?.role === "user" ? sent.text : "", /look at the failing job$/);

    // The user can still close one and bring it back from Past chats.
    await manager.closeAgentChat(chats[0]!.id);
    assert.equal(manager.agentChats(agent.id).filter((chat) => chat.closed).length, 1);
    assert.equal(store.hasChatHistory(box.root, chats[0]!.id), true);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("ask_agent refuses an unknown agent, an empty message, and a refused send, and leaves no row", async () => {
  const box = sandbox();
  const events: FlowEvent[] = [];
  const { manager, customAgents } = askManager(box, scriptedAgents(async () => "ok"), events);
  try {
    customAgents.save({ name: "Triage", prompt: "", picks: [] });
    customAgents.save({ name: "Docs", prompt: "", picks: [] });
    await assert.rejects(
      () => manager.runAgentChat("api", "Nope", "x"),
      (error) =>
        error instanceof SessionError &&
        error.code === "not_found" &&
        /No agent is named "Nope"\. Agents: Triage, Docs\./.test(error.message),
    );
    await assert.rejects(
      () => manager.runAgentChat("api", "Triage", "   "),
      (error) => error instanceof SessionError && error.code === "invalid_input",
    );
    assert.equal(customAgents.listChats(box.root, "all").length, 0);
    assert.equal(events.some((event) => event.type === "chat.opened"), false);

    // The workspace is shutting down: send refuses, and the record made for the call is dropped again.
    await manager.shutdown();
    await assert.rejects(
      () => manager.runAgentChat("api", "Triage", "x"),
      (error) => error instanceof SessionError && error.code === "not_ready",
    );
    assert.equal(customAgents.listChats(box.root, "all").length, 0);
    assert.equal(events.some((event) => event.type === "chat.opened"), false);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("ask_agent refuses a call that loops back to an agent that is waiting", async () => {
  const box = sandbox();
  const { manager, customAgents } = askManager(
    box,
    scriptedAgents(async (prompt, delegates) => {
      if (prompt.includes("GO_B")) return `got: ${await delegates.runAgent!("B", "GO_A")}`;
      if (prompt.includes("GO_A")) return `got: ${await delegates.runAgent!("A", "GO_B")}`;
      return "leaf";
    }),
    [],
  );
  try {
    customAgents.save({ name: "A", prompt: "", picks: [] });
    customAgents.save({ name: "B", prompt: "", picks: [] });
    // api asks A. A asks B. B asks A, but A is waiting on B, so B's call is refused. B reports that. A reports B.
    const reply = await manager.runAgentChat("api", "A", "GO_B");
    assert.equal(reply, "got: ERR A is already waiting on this call chain.");
    assert.equal(customAgents.listChats(box.root, "open").length, 2);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("ask_agent refuses a call chain that is more than four chats deep", async () => {
  const box = sandbox();
  const names = ["A", "B", "C", "D", "E"];
  const { manager, customAgents } = askManager(
    box,
    scriptedAgents(async (prompt, delegates) => {
      const step = Number(/GO_(\d)/.exec(prompt)?.[1] ?? "9");
      const next = names[step];
      if (next === undefined) return "leaf";
      return `got: ${await delegates.runAgent!(next, `GO_${step + 1}`)}`;
    }),
    [],
  );
  try {
    for (const name of names) customAgents.save({ name, prompt: "", picks: [] });
    // api (1) -> A (2) -> B (3) -> C (4). C asks D: the chain is already four chats long.
    const reply = await manager.runAgentChat("api", "A", "GO_1");
    assert.equal(reply, "got: got: ERR Agents are nested too deep.");
    assert.equal(customAgents.listChats(box.root, "open").length, 3);
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a repo chat gets ask_agent only, and a custom agent chat gets ask_agent and run_repo", async () => {
  const box = sandbox();
  const seen: Delegates[] = [];
  const { manager, customAgents } = askManager(
    box,
    scriptedAgents(async (_prompt, delegates) => {
      seen.push(delegates);
      return "ok";
    }),
    [],
  );
  try {
    customAgents.save({ name: "Triage", prompt: "", picks: [] });
    await manager.runRepoChat("api", "hello");
    await manager.runAgentChat("api", "Triage", "hello");
    const [repoChat, agentChat] = seen;
    assert.ok(repoChat !== undefined && agentChat !== undefined);
    assert.equal(typeof repoChat.runAgent, "function");
    assert.equal(repoChat.runRepo, undefined);
    assert.equal(typeof agentChat.runAgent, "function");
    assert.equal(typeof agentChat.runRepo, "function");
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the call chain goes through a run_repo call, so a repo cannot ask an agent that is already waiting", async () => {
  const box = sandbox();
  const { manager, customAgents } = askManager(
    box,
    scriptedAgents(async (prompt, delegates) => {
      // api asks Triage. Triage runs the web repo (run_repo). web asks Triage again, which is already waiting.
      if (prompt.includes("GO_START")) return `got: ${await delegates.runAgent!("Triage", "GO_WEB")}`;
      if (prompt.includes("GO_WEB")) return `got: ${await delegates.runRepo!("web", "GO_ASK")}`;
      if (prompt.includes("GO_ASK")) return `got: ${await delegates.runAgent!("Triage", "again")}`;
      return "leaf";
    }),
    [],
  );
  try {
    customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const reply = await manager.runRepoChat("api", "GO_START");
    assert.equal(reply, "got: got: ERR Triage is already waiting on this call chain.");
  } finally {
    await manager.shutdown();
    rmSync(box.root, { recursive: true, force: true });
  }
});

```ts
// Sidebar state: add to the same file. Build the AppState the same way scripts/sidebar-check.ts does
// (its `app()` and `repo()` helpers), then:
test("agent rows are pinned in the sidebar and are not repos", () => {
  // rows: web (idle, no history), Triage (agent: true, idle, no history)
  // sidebarRows(state).map((row) => [row.name, row.agent]) deepEquals [["agc_1a2b3c4d", true]]
  // workspaceRepos(state.repos).map((row) => row.name) deepEquals ["web"]
  // sidebarVisible(state) is true even when only the agent row is shown
  // reducer(state, { type: "open-custom-agents" }) has screenOf(...) === "customAgents"
  // and every other pane flag is false; "close-custom-agents" returns the chat screen
});
````

(For the last test, copy the helper functions from `scripts/sidebar-check.ts` into this file instead of importing them: the existing check scripts do not import each other. Fill in the assertions exactly as the comments say. The `files` stub is cast with `as never` only because this check needs no other member; if `session-manager` exports the files type, use it and drop the cast. The fake `store.save({ folder, model })` and `store.setKey` calls follow `scripts/repos-check.ts`: use the same calls it uses to make the store ready, which may have different field names.)

---

**File**: `package.json`

**Changes**:

- Add the npm script, next to the other `check:*` scripts.

**Code Location**: `scripts`.

**Example Implementation**:

```json
"check:agents": "node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/custom-agents-check.ts"
```

(If `package.json` has an aggregate `check` script that lists every check, add `npm run check:agents` there too.)

**Depends on**: Steps 1 to 9

### ✅ Step 14: Update documentation

Landed: D-26 in `docs/decisions.md` (heading level `###`, matching the other decisions), the custom-agent commands, `agent` on `flow:repos.list`, `agc_xxxxxxxx`, and `chat.opened` in `docs/ipc-contract.md`, plus `docs/architecture.md`, `docs/ai-service.md`, `README.md`, and `docs/README.md`. `docs/session-and-questions.md` gained the `agc_` id and the `run_repo` / `ask_agent` sentences because it already listed chat ids and chat tools.

**File**: `docs/decisions.md`, `docs/ipc-contract.md`, `docs/architecture.md`, `docs/ai-service.md`, `README.md`, `docs/README.md`

**Changes**:

- Write the edits below.

**Code Location**: see each edit.

**Example Implementation**:

`docs/decisions.md` (append after D-24; D-25 is reserved for the ClickUp PM plan, so this is D-26)

```markdown
## D-26: Custom workspace agents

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
- `ask_agent` is a tool on every chat. It opens a new chat of a custom agent, as Start does, sends a message into it, waits until that run finishes, and returns the reply. The chat is not closed when the call ends. The call is refused when the agent is already waiting on the call chain, and when the chain is four chats deep.
```

`docs/ipc-contract.md`

```markdown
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
```

Also in `docs/ipc-contract.md`: add `agent` (optional boolean, true for an agent chat) to the row shape of `flow:repos.list`, and add `agc_xxxxxxxx` to the sentence that says which names a `repo` field can hold ("the repo name, or a worktree id `wt_xxxxxxxx`" becomes "the repo name, a worktree id `wt_xxxxxxxx`, or an agent chat id `agc_xxxxxxxx`"). `run_repo` and `ask_agent` are not channels. Add one sentence under the custom-agent commands: "A custom agent chat can also call the `run_repo` tool. That tool uses `flow:chat.send` on the named repo. Every chat can call `ask_agent`, which opens a new agent chat and sends into it. Neither is a new command." Add the event `chat.opened` (`repo` is the id of an agent chat that `ask_agent` just made) to the events list: the window reloads `flow:repos.list` when it arrives.

`docs/architecture.md`

```markdown
- Add `store/agent-store.ts` to the main-process module list: "Custom agents: definitions, chat records, private skills, and the skill files a chat lists."
- Add `chat/agent-prompt.ts` next to `prompt.ts`: "Text put in front of each message of an agent chat."
- Data ownership table: add `custom-agents.json`, `custom-agent-chats.json` (one record per chat, with `archived` for closed chats), `agent-skills/<agentId>/<skill>/SKILL.md`, and `agent-memory/<agentId>.md` under the app data folder, owned by the main process. Say that the Cursor agent also writes the memory file.
- Renderer section: add `agents/CustomAgents.tsx`, `agents/AgentSkills.tsx`, `agents/AgentMemory.tsx`, and `agents/AgentChats.tsx`, and say that an agent chat is a row with `agent: true`, not a repo. A closed chat has no row.
- In the diagram that shows `Session --> Settings` and `Session --> Files`, add `Session --> AgentStore["agent-store: agents, chat rows, skills"]`.
- Where the chat tools are described, say a custom agent chat also has `run_repo`, which sends into one repo's chat and waits. A repo chat does not have it. Every chat has `ask_agent`, which opens a new custom agent chat and waits. The `createAgents` hook takes a second argument, `delegates`, that carries both callbacks, and `index.ts` passes it to `createAgentService`.
```

`docs/ai-service.md` (new section "Custom agents")

```markdown
## Custom agents

An agent chat uses the same local SDK agent as a normal chat, with `cwd` set to the workspace folder. Mango does not use the SDK `systemPrompt` option. Instead `buildAgentPrompt` puts the agent's role, prompt, and skill list in front of each message. The skill list names each SKILL.md file by absolute path; the agent reads a file when it needs it. Private skills are files in the app data folder, so the agent must be able to read absolute paths there (see D-26).

The prompt is built on every send. Editing an agent changes the next message of every open chat. A deleted agent makes `send` fail with `not_found` before anything is written.

Each agent has a notes file, `agent-memory/<agentId>.md` in the app data folder. `buildAgentPrompt` adds its absolute path and three rules: read it first, add short notes for later chats when you finish, and never write secrets in it. The file is created empty on every send when it is missing, so the first read does not fail. The prompt carries only the path, not the notes, so a long memory does not grow the prompt. All chats of one agent share the file, and the last write wins. Like private skills, the file is outside the workspace, so it depends on the same open question: the Cursor agent must be able to read and write an absolute path in the app data folder (see D-26).

A closed chat is not a different kind of chat. It is a chat record with `archived: true`. Opening it clears the flag, and the next message resumes the same chat file the way a restart does.

A custom agent chat has one more tool, `run_repo`. A normal chat does not. The tool takes a repo folder name and a message. The main process checks the name against `listRepos` of the workspace folder, then uses the same `send` as New chat. The tool waits until that run settles and returns the reply, clipped at 20 000 characters. The full reply stays in the repo chat. The repo agent runs with that repo as its working folder and with the normal chat prompt, not the custom agent's prompt. `ask_user`, `run_review`, and `run_architect` are unchanged.

Every chat, repo chats included, has one more tool, `ask_agent`. It takes the name of a custom agent and a message. The main process opens a new chat of that agent in the workspace folder, the same as pressing Start, and sends the message with a first line that says who is asking. The tool waits until that run settles and returns the reply, clipped at 20 000 characters. The new chat keeps running as a normal chat: the row stays in the left menu after the call, and the user closes it when they are done. Mango does not close it. The main process remembers which chat is waiting on which, refuses a call to an agent that is already waiting on the chain, and refuses a chain longer than four chats. The window learns about the new row from the `chat.opened` event.
```

`README.md`

```markdown
- Add a paragraph under the feature list: "Agents: create named agents with their own prompt and skills on the Agents screen. Start one and it opens a new chat in the left menu that works in your whole workspace folder. Closing a chat keeps it under Past chats, where you can open or delete it. Each agent also has a memory: a notes file that all its chats read and add to, which you can edit on the same screen. An agent can send work to one repo's chat and wait for the reply."
- Add `npm run check:agents` to the Checks list, described as "agents, private skills, prompts, and agent chats".
```

`docs/README.md`: add the custom agents section of `ai-service.md` and decision D-26 to the index lines, and `check:agents` to the list of commands if that file lists them.

**Not affected**

- `docs/session-and-questions.md`: the chat state machine, the question flow, and the busy cap work as before. A question raised by a repo chat that `run_repo` started uses that same flow. An agent chat is another chat with another id. (Open the file first. If it lists the id spaces a chat can have, add `agc_` there. If it lists the chat tools, add `run_repo` for custom agent chats and `ask_agent` for every chat. A question raised in a chat that `ask_agent` opened uses the same flow, and the chat that asked keeps waiting until it is answered.)
- `docs/phase0-spike.md`: history of an earlier spike, not changed by this feature.

**Depends on**: Steps 1 to 13

## UI/UX Considerations

- **Entry points.** An **Agents** button in the sidebar and an **Agents** button in the chat header. Both open the same screen. The screen reuses `.editor`, `.thread-head`, `.back`, `.shell`, `.col`, `.side-actions`, `.mark-btn`, `.repo-item`, `.editor-note`, `.editor-form` from the Instructions screens, so it looks like part of the app.
- **Start.** One button on a saved agent. After Start, the Agents screen closes and the new chat opens. The row in the left menu is named after the agent (`Name 2` for the second chat).
- **Empty states.** "No agents yet. Press New agent." in the list. "Pick an agent, or create a new one." in the form. "No project or personal skills found." in the skill list. "Save the agent first to add private skills, memory notes, and to see its past chats." for an unsaved agent.
- **Errors** show as a line with `role="alert"` under the form: name in use, name empty, agent deleted, disk error. Success shows a `role="status"` line.
- **Unsaved changes.** A `window.confirm` before switching agents, pressing **New agent**, or leaving. Start is disabled while there are unsaved changes, so you never start an agent with a prompt you did not save.
- **Chat header.** An agent chat hides **New worktree** and shows "The agent works in your workspace folder."
- **Close chat.** The trash button of an agent row says "Close" (tooltip, label, dialog title, and button). The text says the conversation is kept under Past chats. It is not red, because nothing is lost.
- **Past chats.** On a saved agent, under the private skills and the memory: one row per chat with its label, date, message count, and first message, newest first. **Open** on every row, **Delete** only on closed chats (with a confirm). A chat that is still in the left menu is marked "In the menu". Empty state: "No chats yet. Press Start to begin one."
- **Memory.** A text area under the private skills, with **Save memory**, **Reload**, and **Clear**. **Clear** only empties the text area until you press Save. The empty text area shows "Empty. The agent adds notes here as it learns."
- **A chat that another agent opened.** When an agent calls `ask_agent`, a new row appears in the left menu while you are looking at something else, and the screen stays where it is. The row shows the agent's name and runs. It looks like any other agent chat. It stays after the call ends. You read it, talk to it, or close it. The first message in it starts with "Message from the Triage agent." so you can see who asked.
- **Keyboard and focus.** Buttons are real `<button>` elements and checkboxes are inside `<label>`s. The selected agent row has `aria-current`. The existing `Confirm` dialog handles Escape and focus.

## Edge Cases

- **Agent deleted while a chat is open.** `send` fails with "That agent was deleted" and writes nothing; the row stays with the old name; history still opens (Steps 5, 6, 7).
- **Agent edited while a chat is streaming.** The running message is not changed. The next message uses the new prompt (Steps 3, 7).
- **Duplicate agent name** (any letter case). Refused with `conflict` and a clear message (Step 5).
- **Name with control characters, an empty name, or a very long name.** Refused by `AgentNameSchema` and the store (Step 1).
- **Two chats of one agent.** Different `agc_` ids and chat files, numbered `Name`, `Name 2` (Steps 4, 5).
- **Agent chat on the root vs the default chat on the same root.** Separate chat files through the `chatId` (Step 4).
- **Private skill or picked skill missing on disk.** Skipped in the prompt. The Agents screen shows missing picks so they can be removed (Steps 5, 11).
- **Skill name with path characters** (`../x`). Refused by `SKILL_NAME` in the schema and again in the store (Steps 1, 5).
- **Corrupt `custom-agents.json` or `custom-agent-chats.json`.** Moved to `*.corrupt` and treated as empty (Step 5).
- **Workspace folder changes.** Agent chat rows of the old folder are hidden, and `resolve` refuses their ids. They return with the old folder (Step 7).
- **Workspace folder missing.** `startAgent` fails with `not_ready`; `repos()` returns no rows as today (Step 7).
- **More than 7 busy chats.** The existing cap applies to agent chats (Step 7).
- **Close chat while the agent is running.** Refused with `conflict` ("Wait for the current message to finish"). The sidebar also disables the button while the chat runs or waits (Step 7, Step 12).
- **Closing the chat you are looking at.** The app opens the only workspace repo, or the home screen when there are several, as it does after removing a worktree (Step 10).
- **Open a closed chat when its row would exceed the busy cap.** The cap counts running chats only. Reopening adds no running chat, so it is allowed (Step 7).
- **Delete a chat that is still in the menu.** Refused with `conflict`: "Close the chat before you delete it". The Past chats list does not show the button for it (Steps 7, 11).
- **Closed chat of an agent that was deleted.** Deleting the agent deletes its closed chats. A chat still in the menu stays until it is closed, and Close chat on it deletes it, because no screen could list it any more (Step 7).
- **Past chats from another workspace folder.** Not listed, and `agentChats` only reads records of the current folder. They come back with the folder (Step 7).
- **More than 25 chats for one agent.** The list shows the 25 newest. Older ones stay on disk until you delete them (Open question 4: the limit is 25).
- **The agent's saved model is gone from the models list.** The chat uses the global model (Step 6). The Agents form shows "This model is no longer available. The app model is used." and keeps the saved id until you pick another or choose "Use the app model".
- **The models list cannot be loaded.** Chats use the global model. The form's model picker shows only "Use the app model" and the saved id.
- **A chat whose file is gone or corrupt.** `readChat` returns the empty chat (a corrupt file is moved aside by the store), so the summary shows 0 messages and the chat opens empty (Step 4).
- **Chat numbers after a delete.** A new chat is numbered one more than the highest number of the agent in that folder, so two rows never share a label (Step 5).
- **Memory file missing, empty, or very long.** Missing: `ensureMemory` creates it empty on every send. Empty: the prompt still names it. Longer than 50 000 characters (the agent wrote it): the Agents screen shows it in full, and Save is refused until you shorten it (Steps 5, 8, 11).
- **Memory edited in the app while a chat runs.** The agent reads the file on its next message. If the agent writes at the same moment, the last write wins. **Reload** shows what is on disk (Step 11).
- **Two chats of one agent write the memory at the same time.** The last write wins. Accepted (Pros / Cons).
- **The agent cannot write the memory file** (see Open question 1). Nothing breaks: the chat carries on and the notes just stay as they were. Notes can still be typed in by hand on the Agents screen.
- **Secrets in the memory.** The prompt tells the agent never to store them, but this is guidance. The file is in the app data folder with mode 0600 (`writeAtomic`) and is shown in plain text on the Agents screen.
- **Agent deleted.** Its memory file is deleted with it (Step 5).
- **`run_repo` with a name that is not a workspace repo** (unknown, a worktree id, an `agc_` id, a path). Refused with `not_found` before anything is sent. `workspaceRepo` only accepts `listRepos` names (Step 7).
- **`run_repo` while that repo chat is already running, or while 7 chats are running.** Refused with `conflict` by the existing `send`. The parent counts as one of the seven while it waits (Step 7).
- **Empty prompt, or a prompt over 50 000 characters.** Refused with `invalid_input`. 50 000 is the limit of `flow:chat.send` (Step 7).
- **The repo chat asks the user a question.** `run_repo` keeps waiting. The question shows in that repo's chat. The custom agent continues when the user answers and the repo agent finishes (Step 6).
- **The user stops the repo chat.** The tool returns the text so far and says the chat was stopped (Step 7).
- **The user stops the custom agent while a repo chat is running.** The repo chat keeps running. Stopping the parent does not call `stop` on the repo (Step 7).
- **A second `run_repo` on the same repo.** It continues that repo's existing conversation. It does not open a second row (Step 7).
- **The repo agent tries to call `run_repo`.** The tool is not in its tool map, because `sessionFor` passes `runRepo` only for an `agc_` chat (Step 7). It does have `ask_agent`.
- **`ask_agent` with an unknown name.** Refused with `not_found`. The message lists the agent names, so the caller can correct itself. The match ignores letter case and surrounding spaces (Step 7).
- **`ask_agent` with an empty message, or one over 50 000 characters.** Refused with `invalid_input`, before any chat is made (Step 7).
- **An agent asks itself, or asks one that is waiting on it** (A asks B, B asks A, or A→B→C→A, also through `run_repo`). Refused with `conflict`: "A is already waiting on this call chain." The chain is the caller, then whoever is waiting on it, and so on. `calledBy` is filled for `ask_agent` and for `run_repo` and cleared in a `finally` (Step 7).
- **A chain of more than four chats.** Refused with `conflict`: "Agents are nested too deep." (Step 7).
- **`ask_agent` while 7 chats are running.** `send` refuses with the busy-cap message. `runAgentChat` then deletes the chat record it just made, so no empty row stays, and returns the refusal to the caller as a tool error (Step 7).
- **Two callers ask the same agent at the same time.** Each call opens its own chat, so both run. Two rows appear (`Triage`, `Triage 2`). They share the agent's memory file, and the last write wins (Pros / Cons).
- **The agent that was asked is deleted while its chat runs.** The chat keeps what it started with. Its next message fails with "That agent was deleted", like any other chat of a deleted agent. The caller already has its reply or its error.
- **The caller is stopped while the chat it opened runs.** The tool call ends with "The agent was stopped". The opened chat keeps running. The user can stop it from its row (Step 7).
- **The called agent asks the user a question.** The question shows in the opened chat's row, and the caller waits. If the user never answers, the caller waits until it is stopped. Accepted, as for `run_repo` (Step 6).
- **The window is on a different screen when a chat is opened.** `chat.opened` only reloads the list. It does not change the view and does not mark the chat as unseen until it finishes (Steps 9, 10).
- **The caller is a chat of a worktree.** The message says "a worktree agent", because a worktree id (`wt_xxxxxxxx`) is not a name (Step 7).
- **Many chats left in the menu.** Each `ask_agent` call leaves one row until the user closes it. Accepted (Pros / Cons).
- **Rules changed on disk.** Agent chats never show the "rules changed" notice (Step 7, the `NO_DIRTY` stub). Accepted trade-off.
- **Open file links in an agent chat.** `flow:cursor.openFile` and `flow:markdown.open` resolve the folder through `manager.repoPath` (Step 8).
- **Agent chat when `customAgents` is not passed** (older scripts). `repos()` adds no rows, and `resolve` of an `agc_` id fails with `not_found` (Step 7).
- **Renderer-supplied ids and names.** Every input is checked with Zod in `flow:customAgents.*`, and the settings store re-checks `chatId` before building a file name (Steps 1, 4, 8).
- **More than 30 private skills or 30 picks.** Refused (Steps 1, 5).

## Testing Checklist

- [ ] `npm run typecheck` passes (main, scripts, and renderer).
- [ ] `npm run check:agents` passes (new).
- [ ] The existing checks still pass: run every `npm run check:*` the project has. In particular `check:sidebar`, `check:repos`, `check:worktree`, and the checks that open panes (Jira, ClickUp, GitHub), because `RepoListItem`, `SidebarRow`, the pane flags, and `createRepoSession` changed.
- [ ] Main path, by hand with `npm run dev`: create an agent with a prompt, tick one project skill and one of your skills, add a private skill, Save, Start. A row with the agent's name appears and opens. Send a message that asks "which skills do you have?". The answer lists the skills.
- [ ] Press Start again: the second row is `Name 2`. Both can run at once.
- [ ] Edit the prompt, then send in the open chat. The agent follows the new prompt.
- [ ] Close a chat that has history (trash button, **Close chat**). The row disappears. Open Agents, pick the agent: the chat is in **Past chats** with the right date, count, and first message. Press **Open**: the row is back, the history is complete, and the next message works.
- [ ] Close a chat, restart the app, then open it from Past chats. The history is there and the next message works (restore path).
- [ ] Try to close a chat while it runs: the trash button is disabled (and the manager refuses with "Wait for the current message to finish").
- [ ] **Delete** on a closed chat asks first, removes it from the list, and removes its file from `chats/` in the app data folder. A chat that is still in the menu has no Delete button.
- [ ] Start the same agent three times, close and delete the second chat, and start a fourth: the labels are `Name`, `Name 3`, `Name 4` and no two rows share a label.
- [ ] Memory: ask the agent to remember a rule ("always answer in one sentence"). After the answer press **Reload** in Memory: the note is there. Start a second chat of the same agent and ask for the rule: it follows it. Edit the text by hand, press Save, and check the next message sees the change.
- [ ] Memory with a failure: make the data folder read-only for the file (`chmod 444 agent-memory/<id>.md`), send a message that asks the agent to remember something. The chat does not break, and the screen still shows the old text.
- [ ] `run_repo`: tell a custom agent "ask the api repo what files it has". The `api` row starts and shows the message. When it finishes, the custom agent quotes the reply. Send again: the `api` chat continues the same conversation, and there is still one `api` row.
- [ ] While `api` is running, ask the custom agent to call `run_repo` on `api` again. The tool returns the busy message and the custom agent continues.
- [ ] Stop the custom agent while `api` is still running. The `api` row keeps running.
- [ ] `ask_agent` from a custom agent: make agents "Triage" and "Docs". Tell Triage "ask the Docs agent what the README says about setup". A `Docs` row appears in the left menu without you opening anything, runs, and the message in it starts with `Message from the "Triage" agent.` When it finishes, Triage quotes the reply. The `Docs` row is still in the menu.
- [ ] Ask Triage the same thing again: a second row `Docs 2` appears. The first `Docs` row is unchanged. Close both rows and find them under Past chats of Docs.
- [ ] `ask_agent` from a repo chat: open the `api` repo chat and send "ask the Triage agent to look at the failing job". A `Triage` row appears and runs, and `api` gets the reply.
- [ ] Ask Triage to call itself, or tell Docs to ask Triage while Triage waits on Docs. The tool result says the agent is already waiting, and the chats carry on.
- [ ] Ask for an agent name that does not exist. The tool result lists the real names.
- [ ] Have the called agent ask you a question. The question shows in its row. Answer it, and the caller continues.
- [ ] Stop the caller while the `Docs` row is still running. The `Docs` row keeps running until you stop it.
- [ ] Start seven chats at once, then call `ask_agent`. The tool returns the busy message, and no empty row is left in the menu.
- [ ] Delete an agent that has one closed chat, one chat in the menu, and a memory file: the closed chat and the memory file are gone, the chat in the menu stays and shows "That agent was deleted" when you send. Close it: it is gone too.
- [ ] Delete the agent. Send in its chat: "That agent was deleted". The history still shows. **Close chat** on its row deletes it.
- [ ] Change the workspace folder in Settings: the agent rows disappear. Change it back: they return.
- [ ] Restart the app with an agent chat that has history: the row and the history are still there, and the next message works (restore path).
- [ ] Private skills path (Open Question 1): ask the agent to read and follow its private skill. It must read the file in the app data folder without a permission error.
- [ ] A skill that needs a question for the user: the question panel works in an agent chat.
- [ ] `New worktree` is hidden in an agent chat. Opening a file link in an agent chat opens the file.
- [ ] Corrupt `custom-agents.json` by hand: the app starts, the Agents list is empty, and a `.corrupt` file is left in the data folder.
- [ ] Docs: every command in `COMMANDS` that starts with `flow:customAgents.` appears in `docs/ipc-contract.md`.
- [ ] No `busy` error code is used anywhere in the new code: `grep -rn '"busy"' src` finds nothing new (`ErrorCodeSchema` has `conflict`).

## Files to Modify

- ✅ `src/shared/custom-agents.ts` (new) — Step 1 (also the memory limit and `AgentChatSummarySchema`)
- ✅ `src/shared/ipc.ts` — Step 1 (`agent?`, the `chat.opened` event). Step 8 (commands, including chats and memory).
- ✅ `src/main/instructions/rules-skills-service.ts` — Step 2
- ✅ `src/main/chat/prompt.ts` — Step 3
- ✅ `src/main/chat/agent-prompt.ts` (new) — Step 3 (the memory block, the `run_repo` and `ask_agent` sentences)
- ✅ `src/main/store/settings-store.ts` — Step 4 (`chatId`, `deleteChat`)
- ✅ `src/main/store/agent-store.ts` (new) — Step 5 (chat records with `archived`, memory files)
- ✅ `src/main/chat/chat-session.ts` — Step 6 (`whenSettled`)
- ✅ `src/main/chat/custom-tools.ts` — Step 7 (`run_repo`, `ask_agent`, `Delegates`)
- ✅ `src/main/chat/agent-service.ts` — Step 7 (optional `delegates`)
- ✅ `src/main/chat/session-manager.ts` — Step 7 (close, reopen, delete, Past chats, `deleteAgent`, `runRepoChat`, `runAgentChat`, the call chain)
- ✅ `src/main/ipc.ts` — Step 8
- ✅ `src/main/index.ts` — Step 8 (also passes `delegates` into `createAgentService`)
- ✅ `src/renderer/state.ts` — Step 9 (also ignores `chat.opened`). `OpenedEvent` and the `routeEvent` early return for `chat.opened` already landed in Step 1.
- ✅ `src/renderer/app/use-chat.ts` — Step 10
- ✅ `src/renderer/app/use-session.ts` — Step 10 (reload the list on `chat.opened`). `refreshRepos` still returns `void`.
- ✅ `src/renderer/agents/CustomAgents.tsx` (new) — Step 11
- ✅ `src/renderer/agents/AgentSkills.tsx` (new) — Step 11
- ✅ `src/renderer/agents/AgentMemory.tsx` (new) — Step 11
- ✅ `src/renderer/agents/AgentChats.tsx` (new) — Step 11
- ✅ `src/renderer/styles.css` — Step 11
- ✅ `src/renderer/sidebar/RepoSidebar.tsx` — Step 12
- ✅ `src/renderer/chat/Chat.tsx` — Step 12
- ✅ `src/renderer/app/RepoPanes.tsx` — Step 12
- ✅ `src/renderer/app/AppScreen.tsx` — Step 12
- ✅ `src/renderer/App.tsx` — Step 12
- ✅ `scripts/custom-agents-check.ts` (new) — Step 13
- ✅ `package.json` — Step 13
- ✅ `docs/decisions.md` — Step 14
- ✅ `docs/ipc-contract.md` — Step 14
- ✅ `docs/architecture.md` — Step 14
- ✅ `docs/ai-service.md` — Step 14
- ✅ `README.md` — Step 14
- ✅ `docs/README.md` — Step 14

## Implementation Order

1. Steps 1, 2, 3 and 11's CSS part: no dependencies on each other. Run `npm run typecheck`.
2. Step 4 (needs 1; includes `deleteChat`), then Step 5 (needs 1, 2, 3; includes chat records with `archived` and the memory files).
3. Step 6 (needs 3, 4), then Step 7 (needs 1, 3, 4, 5, 6; includes close, reopen, delete, Past chats, and `deleteAgent`). Run `npm run typecheck`.
4. Step 8 (needs 1, 5, 7). Run `npm run typecheck`.
5. Step 9 (needs 1), which can be done in parallel with 4 to 8.
6. Step 10 (needs 8, 9), then Steps 11 and 12 (need 8, 9, 10). Before the memory and private skills screens are built, run the manual check for Open question 1. Run `npm run typecheck`.
7. Step 13: the check script can be started after Step 7 and finished after Step 9. Run `npm run check:agents` and the other checks.
8. Step 14: documentation, always last.

## Documentation Update

See Step 14 above. It covers `docs/decisions.md` (D-26), `docs/ipc-contract.md`, `docs/architecture.md`, `docs/ai-service.md`, `README.md`, and `docs/README.md`, and explains why `docs/session-and-questions.md` and `docs/phase0-spike.md` do not change.

## Open Questions

1. **Can the Cursor agent read private skill files, and read and write the memory file, in the app data folder?** Private skills live in `~/Library/Application Support/<app>/agent-skills/...` and the memory in `.../agent-memory/<agentId>.md`, both outside the workspace. The prompt gives their absolute paths. The existing `IMPLEMENT_PLAN` prompt already sends the agent to files outside the repo (`~/.cursor/skills`), which suggests that reading outside `cwd` works. Writing outside `cwd` is a different permission, and nothing in this repo has tried it. Verify both first, in the manual checks in the Testing Checklist, before building the private skills and Memory screens. If reading fails, inline the private skill body in `buildAgentPrompt` instead of a file path (Step 3). If only writing fails, the memory still works as a file the user edits by hand; to let the agent save notes anyway, the next step would be a `remember` custom tool next to `ask_user` in `agent-service.ts`, which is out of scope here. (owner: you)
   **Answer: build everything as planned. The user verifies read and write by hand afterward, and the fallbacks above apply if it fails.**
2. **Should agent chats show the "rules changed" notice?** The plan says no, because the marker is shared with the default chat on the same root (D-26). If you want it, `rules-skills-service` needs a marker per chat id, which is a bigger change. (owner: you)
   **Answer: no notice, as planned.**
3. **Is the per-agent model needed soon?** (owner: you)
   **Answer: yes, now.** An agent has an optional `model`. Empty means the global model. A saved model that is not in the models list falls back to the global model, and the form shows a note. Applied in Steps 1, 5, 6, 7, 8, 11, 13 and 14.
4. **Is a limit of 50 listed chats per agent enough, and should old closed chats be deleted automatically?** **Answer: the limit is 25.** The Past chats list shows the 25 newest chats of an agent in the current folder, because the main process reads each chat file to build the summaries. Older chats stay on disk until you delete them, and they cannot be reached from the screen. If that is not acceptable, add paging to `flow:customAgents.chats` or store the summary fields (`lastAt`, `messageCount`, `firstMessage`) in the chat record so the list needs no file reads. (owner: you)
5. **Should `ask_agent` close the chat it opened when the call ends?** The plan says no. The row stays in the menu, so the user can read what the agent did and keep talking to it. The cost is one row per call until the user closes it. If the menu fills up in practice, the change is small: after `whenSettled`, call `disposeIdleSession` and `setChatClosed(id, true)` in the `finally` of `runAgentChat`. The chat then moves to Past chats. (owner: you)
   **Answer: no, keep the chat open, as planned.**
6. **Should closing a chat ask for a confirm?** The plan reuses the sidebar's existing confirm dialog for consistency with Remove. Close is not destructive, so the dialog could be dropped and the trash button could close the chat at once. (owner: you)
   **Answer: keep the confirm dialog, as planned.**
