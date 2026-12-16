# Custom workspace agents

## How it works

A custom agent is a saved recipe: a name, a prompt, and a set of skills. You build it once on a new **Agents** screen. When you need it, you press **Start** and Mango opens a new chat that runs that agent. The chat appears in the left menu under the agent's name.

Every agent works in the workspace folder you chose in Settings, not in one repo. It can see all the repos under that folder. The agent's prompt and skills are added to every message you send, so it behaves the way you described it.

An agent has two kinds of skills. Private skills belong to that agent only. You write them in Mango and they live in the app's data folder. You can also tick existing skills: project skills (from `.cursor/skills` in the workspace folder) and your own skills (from `~/.cursor/skills`).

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
- Deleted: the chats stay in the menu with the name they had. Sending a message shows "That agent was deleted". The chat history is still readable. **Remove** takes the row away.
- A picked skill that no longer exists on disk is skipped, and the chat carries on.

### Flow: the workspace folder changes

Chats of an agent belong to the folder they were started in. After you pick another folder in Settings, those rows are hidden. They come back if you pick the old folder again. The agent definitions themselves are not tied to a folder.

## Overview

Add custom agents to Mango.

- An **Agents** screen to create, edit, and delete agent definitions: name, prompt, picked skills, and private skills.
- **Start** opens a new chat for an agent. Each start is a new chat row in the left menu. The row shows the agent's name.
- The chat's working folder is the workspace folder from Settings. The agent sees every repo under it.
- The agent's prompt and skill list are put in front of each message sent to the Cursor agent. The SDK `systemPrompt` option is not used (it needs account enablement and is not saved on resume).
- Chats of an agent reuse the existing chat machinery: same events, same message box, same questions, same tool lines, same history file format.

**Out of scope:**

- Per-agent model choice (the global model from Settings is used).
- A per-agent working folder (it is always the Settings folder).
- Agent tools beyond what a normal chat has (`ask_user`, `run_review`, `run_architect`, the Jira / ClickUp / GitHub tools stay as they are).
- Import and export of agents, and sharing between machines.
- Dirty-rules tracking and the "Rules changed, start a new chat" notice for agent chats (see Pros / Cons).
- Worktrees for agent chats.
- Scheduling or unattended runs.

**Implements / relates to:** the high-level plan `custom_workspace_agents_05b1a328.plan.md`. Records a new decision as D-26 in `docs/decisions.md` (D-25 is reserved for the ClickUp PM plan).

## Pros / Cons

**Pros**

- Reuses the per-repo chat path (`createRepoSession`, the chat file, events, questions). A new kind of chat is one new id space (`agc_xxxxxxxx`), not a new subsystem.
- The agent definition is separate from its chats. Editing an agent changes all its chats from the next message, with nothing to migrate.
- The prompt is built on every send, so it also works after a reload, a restore, and a resumed SDK agent.
- Skills are passed by file path. Skill text is not copied into the prompt, so the prompt stays short and the Cursor agent reads a skill only when it needs it.
- `window.flow` stays the only bridge. All new inputs are checked with Zod. Nothing from the renderer is used as a file path without a name check.
- New fields are optional (`agent?` on `RepoListItem`, `customAgents?` on `createSessionManager`), so existing scripts and call sites keep compiling.

**Cons**

- Skills are guidance, not a lock. The prompt tells the agent to use the listed skills. The agent can still use other tools (and other project skills, because `settingSources` stays `["project", "user"]`).
- Agent chats do not set the "rules changed" marker. Rules files are tracked per workspace root in `rules-skills-service`, and an agent chat on the root would share the marker with the default chat. The agent chats get a stub that never reports dirty. Accepted.
- Only one SDK agent file per chat. The chat file is keyed by `agc_` id, so an agent chat and a default chat on the same folder never share history. This needs an optional `chatId` in the settings store.
- Chat rows are stored in a second file (`custom-agent-chats.json`). A crash between writing the chat record and the first message leaves an empty row. The user can Remove it.
- Private skills live under the app's data folder, outside the workspace. The Cursor agent must be able to read an absolute path there. See Open Questions.
- All agent chats count toward `MAX_BUSY_REPOS = 7` like other chats.

**Rejected:** using the SDK `systemPrompt` option. It needs account enablement and is not saved when the agent is resumed. Prepending the prompt on each send works for every account and survives restore.

## Pseudocode

```text
Define: AGENT_CHAT_ID = "agc_" + 8 hex   (a chat of an agent; also a RepoName)
        AGENT_ID      = "agt_" + 8 hex   (a saved agent definition)

STORE (main/store/agent-store.ts)
  custom-agents.json       -> [{ id, name, prompt, picks[{source,name}] }]
  custom-agent-chats.json  -> [{ id, agentId, agentName, folder, n }]
  agent-skills/<agentId>/<skillName>/SKILL.md   (private skills)

  save(input):  reject duplicate name (case-insensitive)
                create or replace the definition, dedupe picks, write atomically
  remove(id):   drop the definition, delete agent-skills/<id>; chat records stay
  addChat(agentId, folder):
                n = 1 + count of records for (agentId, folder)
                label = name, or "name n" when n > 1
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
    prompt = buildAgentPrompt({ agent, skills, userText, seed })
    -> SDK send (same as a normal chat)
  chat file = chats/<hash(folder)>.<id>.json   (never the default chat's file)

SIDEBAR
  repos() = workspace rows + worktree rows + agent rows (agent: true)
  agent rows: pinned, never filtered as "idle", not counted as repos
  Remove on an agent row -> reset history, delete record, close row
```

## Current State Analysis

**✅ Exists**

- ✅ `src/main/chat/chat-session.ts`: `createRepoSession({repoName, repoPath, store, agents, files, emit})` holds the per-chat state machine. It calls `store.readChat(repoPath)` and `store.writeChat(repoPath, ...)` eight times each, `files.seenDirty` / `files.clearDirty`, and `buildPrompt(text, seed)` once per send.
- ✅ `src/main/chat/session-manager.ts`: `resolve(name)`, `sessionFor(name)`, `rowFor`, `repos()` (workspace rows, then worktree rows), non-live `history/state/reset`, `asSession`, `workspace()`, `repoPath(name)`, and `MAX_BUSY_REPOS`.
- ✅ `src/main/chat/prompt.ts`: `PROJECT_WINS`, `ASK_USER`, `IMPLEMENT_PLAN`, `PR_REVIEW`, `SIDE_AGENT`, `selectSeed`, `buildPrompt`, `SeedMessage`.
- ✅ `src/main/chat/agent-service.ts`: local agent with `cwd`, `settingSources: ["project", "user"]`, and `customTools`. It is not changed by this plan.
- ✅ `src/main/store/settings-store.ts`: `chatPath(repoPath)`, `readChat`, `writeChat`, `hasChatHistory`, `listRepos`, `view`.
- ✅ `src/main/store/worktree-store.ts`: the Zod-array-file pattern (quarantine corrupt files, `writeAtomic`).
- ✅ `src/main/store/atomic-write.ts`: `writeAtomic(file, data)`.
- ✅ `src/main/instructions/rules-skills-service.ts`: `parseSkill`, `renderSkill` (both private), `listSkills(repoPath)`, `FilesError`.
- ✅ `src/shared/ipc.ts`: `RepoNameSchema`, `WORKTREE_ID`, `RepoListItemSchema`, `COMMANDS`, `None`, `isCommandChannel`.
- ✅ `src/main/ipc.ts`: `registerIpc`, the `run()` switch with `assertNever`, `flow:cursor.openFile` and `flow:markdown.open` that look up `workspace.repos`.
- ✅ `src/renderer/state.ts`: panes (`instructionsOpen`, `jiraOpen`, `clickupOpen`, `githubPrsOpen`, `githubProjectsOpen`), `PaneKey`, `NO_PANE`, `paneOpen`, `closePane`, `sidebarRows`, `sidebarVisible`, `shouldLeaveAfterReset`, `screenOf`, `workspaceRepos`.
- ✅ `src/renderer/instructions/Instructions.tsx`, `SkillsEditor.tsx`, `RulesEditor.tsx` (exports `Confirm`): the layout and form pattern for the new screen.
- ✅ `scripts/sidebar-check.ts`, `scripts/repos-check.ts`, `scripts/worktree-check.ts`: how to build a session manager with fake agents and a temp workspace.

**❌ Missing**

- ❌ Shared contract for agents (`src/shared/custom-agents.ts`), the `agent?` flag on `RepoListItem`, and the `flow:customAgents.*` commands. Step 1 and Step 8.
- ❌ Public `parseSkill` / `renderSkill`. Step 2.
- ❌ An agent prompt builder. Step 3.
- ❌ A chat id in `settings-store` chat paths. Step 4.
- ❌ The agent store (definitions, chat records, private skills, skill resolution). Step 5.
- ❌ A binding in `createRepoSession` and agent chats in `createSessionManager`. Steps 6 and 7.
- ❌ Renderer state, hooks, the Agents screen, sidebar and header entries. Steps 9 to 12.
- ❌ A check script and an npm script. Step 13.
- ❌ Docs and decision D-26. Step 14.

## Implementation Steps

### Step 1: Shared contract

**File**: `src/shared/custom-agents.ts` (new)

**Changes**:
- Add ids, limits, and Zod schemas for agents, picks, and private skills.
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
  .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), "Use plain text in the name");

export const SkillSourceSchema = z.enum(["project", "user"]);
export type SkillSource = z.infer<typeof SkillSourceSchema>;

export const SkillPickSchema = z
  .object({ source: SkillSourceSchema, name: SkillNameSchema })
  .strict();
export type SkillPick = z.infer<typeof SkillPickSchema>;

export const CustomAgentSchema = z
  .object({
    id: AgentIdSchema,
    name: AgentNameSchema,
    prompt: z.string().max(AGENT_PROMPT_MAX),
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

**Depends on**: none

### Step 2: Make the skill parser and writer public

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

### Step 3: Agent prompt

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
- Start with the role and the agent's prompt. Then the skill list with file paths. Then the same shared rules a normal chat gets: `PROJECT_WINS` and `ASK_USER`. `IMPLEMENT_PLAN` and `PR_REVIEW` are not added; they belong to the Mango default workflows.
- Add the seed (earlier messages) when the chat is fresh or restored.

**Code Location**: new file.

**Example Implementation**:

```ts
// The text put in front of each message of a custom agent chat. Built on every send,
// so edits to the agent apply from the next message.
import { ASK_USER, PROJECT_WINS, seedLines, type SeedMessage } from "./prompt.js";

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

export function buildAgentPrompt(input: AgentPromptInput): string {
  const lines: string[] = [
    `You are the custom agent "${input.agentName}".`,
    `You work in the workspace folder ${input.workspaceRoot}. It can hold several repos. Look at the repo you need before you change anything.`,
    "",
  ];
  const instructions = input.prompt.trim();
  if (instructions !== "") lines.push("Your instructions:", instructions, "");
  lines.push(...skillBlock(input.skills));
  lines.push(PROJECT_WINS, "", ASK_USER, "");
  lines.push(...seedLines(input.seed));
  lines.push(input.text);
  return lines.join("\n");
}
```

(`PROJECT_WINS` and `ASK_USER` are the existing exported constants. If any of them is not exported today, add `export` to it in `prompt.ts`; the file currently exports them for the other prompts. The seed block and user text come last so the user's message is the end of the prompt, as in `buildPrompt`.)

**Depends on**: Step 3 (`prompt.ts` change first)

### Step 4: Settings store: chat id

**File**: `src/main/store/settings-store.ts`

**Changes**:
- Give `chatPath`, `readChat`, `writeChat`, and `hasChatHistory` an optional `chatId`. Without it the path is `chats/<folderId>.json` as today. With an `agc_` id it is `chats/<folderId>.<chatId>.json`. An agent chat on the workspace root and the default chat on the same root never share a file.
- An id that is not an agent chat id is rejected: reads return the empty chat, writes throw. This keeps a renderer-supplied string out of a file name.

**Code Location**: `chatPath`, and the four chat functions in the store object and its type.

**Example Implementation**:

```ts
import { AGENT_CHAT_ID } from "../../shared/custom-agents.js";

// in the SettingsStore type
readChat(repoPath: string, chatId?: string): ChatFile;
writeChat(repoPath: string, chat: ChatFile, chatId?: string): void;
hasChatHistory(repoPath: string, chatId?: string): boolean;
```

```ts
function chatPath(repoPath: string, chatId?: string): string {
  const folderId = createHash("sha256").update(realpathSync(repoPath)).digest("hex");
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
```

(Use the file's real names: if the existing code uses a different helper than `emptyChat()` for the empty chat, use that one. Keep every other line of the three functions as is. The existing `hasChatHistory` may check the message count; keep that check and only change how the path is built.)

**Depends on**: Step 1

### Step 5: Agent store

**File**: `src/main/store/agent-store.ts` (new)

**Changes**:
- Persist agent definitions and agent chat records, and manage private skills.
- Errors use one class, `AgentStoreError`, with a code the IPC layer maps.
- A corrupt JSON file is renamed to `*.corrupt` and treated as empty (same as `worktree-store.ts`).
- `resolveSkills` returns the files the prompt will list.

**Code Location**: new file.

**Example Implementation**:

```ts
// userData/custom-agents.json        the agents
// userData/custom-agent-chats.json   their chats (one record per row in the left menu)
// userData/agent-skills/<agentId>/<name>/SKILL.md   each agent's own skills
// Every write goes through writeAtomic.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, type Dirent } from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import {
  AGENT_CHAT_ID,
  AGENT_ID,
  AGENT_MAX_SKILLS,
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
import { parseSkill, renderSkill } from "../instructions/rules-skills-service.js";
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
  save(input: { id?: string; name: string; prompt: string; picks: SkillPick[] }): CustomAgent;
  remove(id: string): void;
  skillChoices(projectRoot: string): SkillChoice[];
  listSkills(agentId: string): PrivateSkillSummary[];
  readSkill(agentId: string, name: string): PrivateSkill;
  writeSkill(agentId: string, skill: PrivateSkill): PrivateSkill;
  deleteSkill(agentId: string, name: string): void;
  resolveSkills(agent: CustomAgent, projectRoot: string): PromptSkill[];
  addChat(agentId: string, folder: string): AgentChatRecord;
  getChat(id: string): AgentChatRecord | null;
  listChats(folder: string): AgentChatRecord[];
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
    .filter((entry) => (entry.isDirectory() || entry.isSymbolicLink()) && SKILL_NAME.test(entry.name))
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
  const userSkillsDir = options.userSkillsDir ?? path.join(os.homedir(), ".cursor", "skills");

  function writeJson(file: string, value: unknown): void {
    try {
      writeAtomic(file, JSON.stringify(value, null, 2));
    } catch {
      throw new AgentStoreError("io_error", "Could not save. Check the disk and try again.");
    }
  }

  const list = (): CustomAgent[] => readList(agentsFile, z.array(CustomAgentSchema));
  const chats = (): AgentChatRecord[] => readList(chatsFile, z.array(ChatRecordSchema));

  function read(id: string): CustomAgent {
    const found = AGENT_ID.test(id) ? list().find((agent) => agent.id === id) : undefined;
    if (found === undefined) throw new AgentStoreError("not_found", "That agent was deleted");
    return found;
  }

  function skillsDirOf(agentId: string): string {
    if (!AGENT_ID.test(agentId)) throw new AgentStoreError("invalid_input", "Unknown agent");
    return path.join(skillsRoot, agentId);
  }

  function skillFile(agentId: string, name: string): string {
    if (!SKILL_NAME.test(name)) throw new AgentStoreError("invalid_input", "Use a lowercase skill name");
    return path.join(skillsDirOf(agentId), name, "SKILL.md");
  }

  function readSkill(agentId: string, name: string): PrivateSkill {
    read(agentId);
    try {
      const skill = parseSkill(name, readFileSync(skillFile(agentId, name), "utf8"));
      return { name: skill.name, description: skill.description, body: skill.body };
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
      const clash = agents.find((agent) => agent.id !== input.id && agent.name.toLowerCase() === wanted);
      if (clash !== undefined) {
        throw new AgentStoreError("conflict", "Another agent already has that name");
      }
      const picks = dedupe(input.picks);
      if (input.id !== undefined) {
        const index = agents.findIndex((agent) => agent.id === input.id);
        if (index === -1) throw new AgentStoreError("not_found", "That agent was deleted");
        const saved: CustomAgent = { id: input.id, name: input.name, prompt: input.prompt, picks };
        agents[index] = saved;
        writeJson(agentsFile, agents);
        return saved;
      }
      const saved: CustomAgent = {
        id: freshId("agt", new Set(agents.map((agent) => agent.id))),
        name: input.name,
        prompt: input.prompt,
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
      writeJson(agentsFile, agents.filter((agent) => agent.id !== id));
      rmSync(skillsDirOf(id), { recursive: true, force: true });
    },

    skillChoices(projectRoot) {
      const from = (source: SkillChoice["source"], dir: string): SkillChoice[] =>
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
      if (!existsSync(file) && namesIn(skillsDirOf(agentId)).length >= AGENT_MAX_SKILLS) {
        throw new AgentStoreError("conflict", `An agent can have at most ${AGENT_MAX_SKILLS} skills`);
      }
      const description = skill.description.trim();
      if (description === "") throw new AgentStoreError("invalid_input", "Describe when to use the skill");
      try {
        writeAtomic(file, renderSkill({ name: skill.name, description, body: skill.body }));
      } catch {
        throw new AgentStoreError("io_error", "Could not save the skill. Try again.");
      }
      return readSkill(agentId, skill.name);
    },

    deleteSkill(agentId, name) {
      read(agentId);
      const dir = path.dirname(skillFile(agentId, name));
      if (!existsSync(dir)) throw new AgentStoreError("not_found", "That skill is missing");
      rmSync(dir, { recursive: true, force: true });
    },

    resolveSkills(agent, projectRoot) {
      const found: PromptSkill[] = [];
      for (const name of namesIn(skillsDirOf(agent.id))) {
        const file = skillFile(agent.id, name);
        const description = describe(name, file);
        if (description !== null) found.push({ source: "agent", name, description, file });
      }
      for (const pick of agent.picks) {
        const base = pick.source === "project" ? path.join(projectRoot, ".cursor", "skills") : userSkillsDir;
        const file = path.join(base, pick.name, "SKILL.md");
        const description = describe(pick.name, file);
        if (description !== null) found.push({ source: pick.source, name: pick.name, description, file });
      }
      return found;
    },

    addChat(agentId, folder) {
      const agent = read(agentId);
      const all = chats();
      const n = all.filter((record) => record.agentId === agentId && record.folder === folder).length + 1;
      const record: AgentChatRecord = {
        id: freshId("agc", new Set(all.map((item) => item.id))),
        agentId,
        agentName: agent.name,
        folder,
        n,
      };
      writeJson(chatsFile, [...all, record]);
      return record;
    },

    getChat(id) {
      return chats().find((record) => record.id === id) ?? null;
    },

    listChats(folder) {
      return chats().filter((record) => record.folder === folder);
    },

    removeChat(id) {
      writeJson(chatsFile, chats().filter((record) => record.id !== id));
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

**Data Flow**: the definition is written by `save` and read by `read` on every send and by the Agents screen. A chat record is written by `addChat` on Start and read by the session manager on every `resolve`. The label is derived from the current agent name, with the saved name as a fallback.

**Depends on**: Steps 1, 2, 3

### Step 6: Chat session: agent binding

**File**: `src/main/chat/chat-session.ts`

**Changes**:
- Add an optional `agent` binding to `createRepoSession`: `{ chatId, prompt(text, seed) }`.
- Every `store.readChat(repoPath)` and `store.writeChat(repoPath, chat)` call passes `agent?.chatId` as the third argument. Without a binding it is `undefined` and nothing changes.
- When a binding exists, the prompt comes from `agent.prompt(text, seed)`. Otherwise `buildPrompt` as today.
- `prompt()` can throw a `SessionError("not_found", ...)` (agent deleted). The send path must call it before it writes anything, so a failed send leaves the chat file as it was.

**Code Location**: the options type and top of `createRepoSession`, each `readChat` / `writeChat` call (about lines 124, 133, 174, 181, 211, 271, 320, 464, 495, 517, 527), and the `buildPrompt(...)` call in the send path (about line 215).

**Example Implementation**:

```ts
export type AgentBinding = {
  /** The `agc_` id. It names the chat file. */
  chatId: string;
  /** Builds the full prompt. Throws SessionError("not_found") when the agent was deleted. */
  prompt(text: string, seed: readonly SeedMessage[] | null): string;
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
const writeChat = (chat: ChatFile) => options.store.writeChat(options.repoPath, chat, chatId);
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

**Depends on**: Steps 3, 4

### Step 7: Session manager

**File**: `src/main/chat/session-manager.ts`

**Changes**:
- Add the optional `customAgents` store to the options.
- `resolve(name)` understands `agc_` ids: the record must exist and its folder must equal the current workspace folder, and the chat path is that folder.
- `sessionFor` passes an agent binding and a stub `files` (never dirty) for agent chats.
- `repos()` appends one row per agent chat in the current folder.
- Non-live `history`, `state`, and `reset` use the chat id for the chat file.
- New `startAgent(agentId)` and `removeAgentChat(name)`.

**Code Location**: imports, options type, helpers near `resolve`, `sessionFor`, `repos`, `history/state/reset`, the returned object, and the `SessionManager` type.

**Example Implementation**:

```ts
import { isAgentChatId } from "../../shared/custom-agents.js";
import { buildAgentPrompt } from "./agent-prompt.js";
import type { AgentBinding } from "./chat-session.js";
import { AgentStoreError, type CustomAgentStore } from "../store/agent-store.js";
```

```ts
// SessionManager type, new members
startAgent(agentId: string): { name: string; label: string };
removeAgentChat(name: string): void;
```

```ts
// options type
customAgents?: CustomAgentStore;
```

```ts
// Agent chats never report dirty rules: the marker is per workspace root and is shared with the default chat.
const NO_DIRTY: FilesService = {
  seenDirty: () => false,
  clearDirty: () => {},
  // add a no-op for every other member of the service type that the session calls
};

function requireAgents(): CustomAgentStore {
  if (options.customAgents === undefined) throw new SessionError("not_found", "Custom agents are not available", false);
  return options.customAgents;
}

function workspaceRoot(): string {
  const current = options.store.view();
  if (current.folder === null || current.folderMissing) {
    throw new SessionError("not_ready", "Choose a workspace folder first", false);
  }
  return realpathSync(current.folder);
}

function agentChatPath(name: string): string {
  const record = requireAgents().getChat(name);
  const root = workspaceRoot();
  if (record === null || record.folder !== root) throw new SessionError("not_found", "That chat is gone", false);
  return root;
}

function agentBinding(name: string, root: string): AgentBinding {
  const agents = requireAgents();
  return {
    chatId: name,
    prompt(text, seed) {
      const record = agents.getChat(name);
      if (record === null) throw new SessionError("not_found", "That chat is gone", false);
      let agent;
      try {
        agent = agents.read(record.agentId);
      } catch (error) {
        if (error instanceof AgentStoreError) throw new SessionError("not_found", error.message, false);
        throw error;
      }
      return buildAgentPrompt({
        agentName: agent.name,
        prompt: agent.prompt,
        skills: agents.resolveSkills(agent, root),
        workspaceRoot: root,
        text,
        seed,
      });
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
const session = createRepoSession({
  repoName: repo.name,
  repoPath: repo.path,
  store: options.store,
  agents: options.createAgents(ask),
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
  for (const record of customAgents.listChats(root)) {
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

removeAgentChat(name) {
  if (!isAgentChatId(name)) throw new SessionError("invalid_input", "That is not an agent chat", false);
  const agents = requireAgents();
  const record = agents.getChat(name);
  if (record === null) return;
  const live = sessions.get(name);
  if (live !== undefined && live.state().state !== "ready") {
    throw new SessionError("busy", "Stop the agent before you remove the chat", false);
  }
  options.store.writeChat(workspaceRoot(), emptyChat(), name);
  agents.removeChat(name);
  sessions.delete(name);
},
```

(For "stop the agent": use the same busy check `removeWorktree` uses today, and remove the chat file the same way it removes a worktree chat file, and use the same live-session disposal call. Mirror `removeWorktree`; do not invent a second path. If the store has a `deleteChat`, call that instead of writing an empty chat.)

Also `asSession(name)` already routes through `resolve`, so `send`, `cancel`, `answer`, `ask`, and `state` need no change. The busy cap check counts `sessions` entries by name and covers agent chats.

**Depends on**: Steps 1, 3, 4, 5, 6

### Step 8: IPC commands and handlers

**File**: `src/shared/ipc.ts`

**Changes**:
- Add the `flow:customAgents.*` commands.
- Keep the same `.strict()` style as the other commands.

**Code Location**: the imports at the top, and inside `COMMANDS` after the instructions commands.

**Example Implementation**:

```ts
import {
  AGENT_MAX_PICKS,
  AGENT_PROMPT_MAX,
  AgentIdSchema,
  AgentNameSchema,
  CustomAgentSchema,
  CustomAgentSummarySchema,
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
  "flow:customAgents.removeChat": {
    input: z.object({ repo: RepoNameSchema }).strict(),
    output: None,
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
    picks: body.picks,
  });
case "flow:customAgents.delete":
  customAgents.remove(body.id);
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
case "flow:customAgents.removeChat":
  manager.removeAgentChat(body.repo);
  return {};
```

`skillChoices` needs the workspace root. `manager.workspace()` is the existing accessor. Use the root path it exposes (the realpath of the folder). If it exposes `folder: string | null`, return `{ skills: [] }` when it is `null` and pass the string otherwise. Do not use a dummy path.

For the two lookups:

```ts
// flow:cursor.openFile and flow:markdown.open
const root = isAgentChatId(body.repo)
  ? manager.repoPath(body.repo)
  : workspace.repos.find((entry) => entry.name === body.repo)?.path;
if (root === undefined) throw new SessionError("not_found", "Unknown repo", false);
```

(Replace only the lookup. Keep the rest of the two handlers, including their path checks that keep a file inside `root`. Use the real error type those handlers throw today for an unknown repo.)

**Depends on**: Steps 1, 5, 7

---

**File**: `src/main/index.ts`

**Changes**:
- Build the agent store next to the other stores. Pass it to `createSessionManager` and `registerIpc`.

**Code Location**: where `worktreeStore` and the manager are created.

**Example Implementation**:

```ts
import { createCustomAgentStore } from "./store/agent-store.js";

const customAgents = createCustomAgentStore({ userDataDir: app.getPath("userData") });

const manager = createSessionManager({
  store,
  worktrees,
  files,
  emit,
  listModels,
  createAgents,
  customAgents,
});

registerIpc(host, manager, files, jira, clickup, github, customAgents);
```

(Use the variable names `index.ts` already uses for the user data directory and the other services. The line that registers IPC may use another order; only add the new argument last.)

**Depends on**: Steps 5, 7, 8

### Step 9: Renderer state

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
// shouldLeaveAfterReset: treat an agent chat like a worktree chat: after Remove stay in the app.
// (Return false when the reset chat's row has agent === true. Mirror the worktree branch.)
```

(Do not change `shownStatus` literal rows at ~line 262 beyond adding `agent` if that object is built as a full `SidebarRow`: it needs `agent: false` because `agent` is required on `SidebarRow`.)

**Data Flow**: `customAgentsOpen` is written by the open / close actions, read by `screenOf` and `paneOpen`, and decides which screen and which back label `AppScreen` shows. Agent rows come from `flow:repos.list`, are stored in `state.repos`, and are shown by `sidebarRows`.

**Depends on**: Step 1 (`agent?` on `RepoListItem`)

### Step 10: Renderer hooks

**File**: `src/renderer/app/use-chat.ts`

**Changes**:
- `startCustomAgent(id)`: call `flow:customAgents.start`, refresh the repo list, open the new chat. Returns an error text or `null`.
- `removeAgentChat(name)`: call `flow:customAgents.removeChat`, refresh, go to the first workspace repo.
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

const removeAgentChat = useCallback(
  async (name: string): Promise<void> => {
    const removed = await window.flow.invoke("flow:customAgents.removeChat", { repo: name });
    if (!removed.ok) {
      dispatch({ type: "banner", banner: { kind: "error", text: removed.error.message } });
      return;
    }
    const rows = await refreshRepos();
    const next = workspaceRepos(rows)[0];
    if (next !== undefined) await openChat(next.name);
  },
  [dispatch, openChat, refreshRepos],
);
```

(Use the real action name and banner shape from this hook. `refreshRepos` and `openChat` come from `use-session.ts`; if `refreshRepos` returns `void` today, read the rows from state after the call, as `removeWorktree` does now, or change it to return the rows; either is a small edit in `use-session.ts` and must not change its existing callers.)

Return `startCustomAgent` and `removeAgentChat` from the hook, next to `removeWorktree`.

**Depends on**: Steps 8, 9

### Step 11: The Agents screen

**File**: `src/renderer/agents/CustomAgents.tsx` (new)

**Changes**:
- A two-column screen in the style of `Instructions.tsx`: the agent list on the left, the form on the right, a **Start** button.
- The form has name, prompt, and a checklist of existing skills (project and yours). Picks that no longer exist are shown as "missing" so the user can untick them.
- A saved agent also shows the private skills editor (Step below). A new, unsaved agent shows a one-line note instead.
- Unsaved changes ask before they are dropped.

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
import { AgentSkills } from "./AgentSkills.js";

type Draft = { name: string; prompt: string; picks: SkillPick[] };

const EMPTY: Draft = { name: "", prompt: "", picks: [] };

type Props = {
  onBack: () => void;
  /** Resolves to an error text, or null when the new chat is open. */
  onStart: (id: string) => Promise<string | null>;
};

function toDraft(agent: CustomAgent): Draft {
  return { name: agent.name, prompt: agent.prompt, picks: agent.picks };
}

function same(a: SkillPick, b: { source: string; name: string }): boolean {
  return a.source === b.source && a.name === b.name;
}

export function CustomAgents({ onBack, onStart }: Props) {
  const [agents, setAgents] = useState<CustomAgentSummary[]>([]);
  const [choices, setChoices] = useState<SkillChoice[]>([]);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [baseline, setBaseline] = useState<string>(JSON.stringify(EMPTY));
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [skillsDirty, setSkillsDirty] = useState(false);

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
      const [listed, picked] = await Promise.all([
        window.flow.invoke("flow:customAgents.list", {}),
        window.flow.invoke("flow:customAgents.skillChoices", {}),
      ]);
      if (cancelled) return;
      if (listed.ok) setAgents(listed.value.agents);
      else setError(listed.error.message);
      if (picked.ok) setChoices(picked.value.skills);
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
    setSkillsDirty(false);
  }

  /** True when the user chose to keep editing. */
  function keepEditing(): boolean {
    return (dirty || skillsDirty) && !window.confirm("Discard your unsaved changes?");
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
    const result = await window.flow.invoke("flow:customAgents.delete", { id: selected });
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

  const missing = draft.picks.filter((pick) => !choices.some((choice) => same(pick, choice)));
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
          <span className="meta">Each agent works in your whole workspace folder</span>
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
                aria-current={agent.id === selected && !creating ? "true" : undefined}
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
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  />
                </label>
                <label>
                  Prompt
                  <textarea
                    className="editor-body"
                    value={draft.prompt}
                    maxLength={AGENT_PROMPT_MAX}
                    placeholder="What this agent is for and how it should work"
                    onChange={(event) => setDraft({ ...draft, prompt: event.target.value })}
                  />
                </label>
                <div className="pick-group">
                  <h3>Existing skills</h3>
                  {choices.length === 0 && missing.length === 0 ? (
                    <p className="editor-note">No project or personal skills found.</p>
                  ) : null}
                  {groups.map((group) => {
                    const list = choices.filter((choice) => choice.source === group.source);
                    return list.length === 0 ? null : (
                      <div key={group.source}>
                        <h3>{group.title}</h3>
                        {list.map((choice) => (
                          <label key={`${choice.source}:${choice.name}`} className="check" title={choice.description}>
                            <input
                              type="checkbox"
                              checked={draft.picks.some((pick) => same(pick, choice))}
                              onChange={() => toggle(choice)}
                            />
                            {choice.name}
                          </label>
                        ))}
                      </div>
                    );
                  })}
                  {missing.map((pick) => (
                    <label key={`${pick.source}:${pick.name}`} className="check">
                      <input
                        type="checkbox"
                        checked
                        onChange={() => setDraft({ ...draft, picks: draft.picks.filter((item) => !same(item, pick)) })}
                      />
                      {pick.name} <small>(missing, untick to remove)</small>
                    </label>
                  ))}
                </div>
                {error !== null ? <p className="editor-note" role="alert">{error}</p> : null}
                {status !== null ? <p className="editor-note" role="status">{status}</p> : null}
                <div className="side-actions">
                  <button type="button" className="mark-btn" disabled={busy || !dirty} onClick={() => void save()}>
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
                    <button type="button" className="mark-btn" disabled={busy} onClick={() => setConfirming(true)}>
                      Delete
                    </button>
                  ) : null}
                </div>
              </div>
              {selected !== null && !creating ? (
                <AgentSkills key={selected} agentId={selected} onDirty={setSkillsDirty} />
              ) : (
                <p className="editor-note">Save the agent first to add private skills.</p>
              )}
            </div>
          )}
        </div>
      </div>
      {confirming ? (
        <Confirm
          title="Delete this agent?"
          text="The agent and its private skills are deleted. Chats already started stay in the menu and cannot send new messages."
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
    const listed = await window.flow.invoke("flow:customAgents.skillList", { id: agentId });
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
    const read = await window.flow.invoke("flow:customAgents.skillRead", { id: agentId, name });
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
    const result = await window.flow.invoke("flow:customAgents.skillWrite", { id: agentId, ...draft });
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
    const result = await window.flow.invoke("flow:customAgents.skillDelete", { id: agentId, name: existing });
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
      <p className="editor-note">Only this agent uses these. Add a skill for a job you repeat.</p>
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
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
          </label>
          <label>
            When to use it
            <input
              value={draft.description}
              maxLength={SKILL_DESCRIPTION_MAX}
              onChange={(event) => setDraft({ ...draft, description: event.target.value })}
            />
          </label>
          <label>
            Steps
            <textarea
              className="editor-body"
              value={draft.body}
              maxLength={SKILL_BODY_MAX}
              onChange={(event) => setDraft({ ...draft, body: event.target.value })}
            />
          </label>
          {error !== null ? <p className="editor-note" role="alert">{error}</p> : null}
          <div className="side-actions">
            <button type="button" className="mark-btn" disabled={busy || !dirty} onClick={() => void save()}>
              Save skill
            </button>
            {existing !== null ? (
              <button type="button" className="mark-btn" disabled={busy} onClick={() => void remove()}>
                Delete skill
              </button>
            ) : null}
          </div>
        </div>
      )}
      {draft === null && error !== null ? <p className="editor-note" role="alert">{error}</p> : null}
    </div>
  );
}
```

(`onDirty` must be a stable function: `setSkillsDirty` from `useState` is stable. The `eslint-disable` line is only needed if the project lints hooks; remove it if there is no such rule. Check `package.json`: today the project has no lint script, so delete the comment.)

**Depends on**: Step 8

---

**File**: `src/renderer/styles.css`

**Changes**:
- Small additions for the checklist and the private skills block. Reuse the existing variables.

**Code Location**: after the `.editor-body` rule (around line 634).

**Example Implementation**:

```css
.pick-group h3,
.agent-skills h3 {
  margin: 10px 0 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--muted);
}

.pick-group label.check small {
  color: var(--muted);
}

.agent-skills {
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
```

(Use the real variable names from the top of `styles.css`. If `--muted` or `--line` does not exist, use the ones the neighbouring `.editor-note` and `.editor` rules use.)

**Depends on**: none

### Step 12: Sidebar, chat header, and screen wiring

**File**: `src/renderer/sidebar/RepoSidebar.tsx`

**Changes**:
- Add an **Agents** button at the top of the sidebar (next to the other pane buttons), highlighted when the pane is open.
- Agent rows show a different confirm text on Remove, and call `onRemoveAgentChat` instead of the worktree path.

**Code Location**: the props type, the row list, and the Remove confirm.

**Example Implementation**:

```tsx
type Props = {
  // existing props
  customAgentsActive: boolean;
  onCustomAgents: () => void;
  onRemoveAgentChat: (name: string) => void;
};
```

```tsx
<button
  type="button"
  className="repo-item"
  aria-current={customAgentsActive ? "true" : undefined}
  onClick={onCustomAgents}
>
  Agents
</button>
```

```tsx
function removeText(row: SidebarRow): string {
  if (row.agent) {
    return `This clears the conversation in ${row.label} and takes it off the list. The agent stays in Agents.`;
  }
  // keep the existing worktree text here
}
```

```tsx
// where Remove is confirmed
if (row.agent) onRemoveAgentChat(row.name);
else onRemoveWorktree(row.name);
```

(Place the button where the other global buttons of the sidebar are, using their markup and classes. Use the sidebar's own existing confirm component for Remove and only change the text and the callback.)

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
{agentChat ? "The agent works in your workspace folder." : "The agent works in this repo."}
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
/>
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
  onRemoveAgentChat={(name) => void chat.removeAgentChat(name)}
/>
```

**Depends on**: Steps 10, 11, 12

---

**File**: `src/renderer/App.tsx`

**Changes**:
- `modelsScreenFor` (the function that decides which screens need a loaded models list) lists the screens that show the chat. The new `customAgents` screen needs no models, so add it to the same branch as the other pane screens.

**Code Location**: `modelsScreenFor`.

**Example Implementation**:

```tsx
// add "customAgents" to the list of screens treated like the other panes
screen === "instructions" || screen === "jira" || /* existing panes */ screen === "customAgents"
```

(`modelsScreenFor` may be an exhaustive `switch` over `Screen`. If so, TypeScript flags the missing case; add it next to the other panes.)

**Depends on**: Step 9

### Step 13: Checks

**File**: `scripts/custom-agents-check.ts` (new)

**Changes**:
- One script that covers the contract, the store, the prompt, the session manager with fake agents, and the sidebar state. No Electron and no SDK, like `repos-check.ts`.

**Code Location**: new file.

**Example Test Cases**:

```ts
// Checks custom agents: contract, store, prompt, session manager, and sidebar state. No Electron and no SDK.
//   node --disable-warning=ExperimentalWarning --experimental-strip-types --import ./scripts/repos-check-resolve.mjs scripts/custom-agents-check.ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { AgentService } from "../src/main/chat/agent-service.ts";
import { buildAgentPrompt } from "../src/main/chat/agent-prompt.ts";
import { SessionError } from "../src/main/chat/chat-session.ts";
import { buildPrompt } from "../src/main/chat/prompt.ts";
import { createSessionManager } from "../src/main/chat/session-manager.ts";
import { AgentStoreError, createCustomAgentStore } from "../src/main/store/agent-store.ts";
import { createSettingsStore, type SecretBox } from "../src/main/store/settings-store.ts";
import { createWorktreeStore } from "../src/main/store/worktree-store.ts";
import { AgentNameSchema, isAgentChatId } from "../src/shared/custom-agents.ts";
import { COMMANDS, RepoNameSchema } from "../src/shared/ipc.ts";
import type { AskUser } from "../src/shared/questions.ts";

const secrets: SecretBox = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from(plain),
  decryptString: (encrypted) => encrypted.toString(),
};

type Sandbox = { root: string; data: string; userSkills: string };

function sandbox(): Sandbox {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "flowfe-agents-")));
  for (const repo of ["api", "web"]) mkdirSync(path.join(root, repo, ".git"), { recursive: true });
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
});

test("the start command takes only an agent id", () => {
  const input = COMMANDS["flow:customAgents.start"].input;
  assert.equal(input.safeParse({ id: "agt_1a2b3c4d" }).success, true);
  assert.equal(input.safeParse({ id: "../x" }).success, false);
  assert.equal(input.safeParse({ id: "agt_1a2b3c4d", extra: 1 }).success, false);
});

test("agents are saved, renamed, and kept unique by name", () => {
  const box = sandbox();
  try {
    const store = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
    const first = store.save({ name: "Triage", prompt: "Find the cause.", picks: [] });
    assert.match(first.id, /^agt_[0-9a-f]{8}$/);
    assert.throws(
      () => store.save({ name: "triage", prompt: "", picks: [] }),
      (error) => error instanceof AgentStoreError && error.code === "conflict",
    );
    const renamed = store.save({ id: first.id, name: "Triage 2", prompt: "x", picks: [] });
    assert.equal(store.list().length, 1);
    assert.equal(store.read(first.id).name, renamed.name);
    assert.throws(
      () => store.save({ id: "agt_00000000", name: "Other", prompt: "", picks: [] }),
      (error) => error instanceof AgentStoreError && error.code === "not_found",
    );
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("duplicate picks are kept once", () => {
  const box = sandbox();
  try {
    const store = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
    const pick = { source: "user" as const, name: "review" };
    const saved = store.save({ name: "A", prompt: "", picks: [pick, pick] });
    assert.deepEqual(saved.picks, [pick]);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("a corrupt agents file is set aside and treated as empty", () => {
  const box = sandbox();
  try {
    mkdirSync(box.data, { recursive: true });
    writeFileSync(path.join(box.data, "custom-agents.json"), "{not json");
    const store = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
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
    const store = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
    const agent = store.save({ name: "A", prompt: "", picks: [] });
    store.writeSkill(agent.id, { name: "triage-flow", description: "Use for triage", body: "1. Look." });
    assert.deepEqual(store.listSkills(agent.id), [{ name: "triage-flow", description: "Use for triage" }]);
    assert.equal(store.readSkill(agent.id, "triage-flow").body.trim(), "1. Look.");
    assert.throws(
      () => store.writeSkill(agent.id, { name: "../evil", description: "x", body: "" }),
      (error) => error instanceof AgentStoreError && error.code === "invalid_input",
    );
    assert.throws(
      () => store.writeSkill(agent.id, { name: "empty", description: "  ", body: "" }),
      (error) => error instanceof AgentStoreError && error.code === "invalid_input",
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
    writeSkill(path.join(box.root, ".cursor", "skills"), "proj-skill", "From the project");
    writeSkill(box.userSkills, "my-skill", "From the user");
    const store = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
    const agent = store.save({
      name: "A",
      prompt: "",
      picks: [
        { source: "project", name: "proj-skill" },
        { source: "user", name: "my-skill" },
        { source: "user", name: "deleted-skill" },
      ],
    });
    store.writeSkill(agent.id, { name: "own", description: "Own skill", body: "x" });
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
      store.skillChoices(box.root).map((choice) => [choice.source, choice.name]),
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
    const store = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
    const agent = store.save({ name: "Triage", prompt: "", picks: [] });
    const one = store.addChat(agent.id, box.root);
    const two = store.addChat(agent.id, box.root);
    const elsewhere = store.addChat(agent.id, path.join(box.root, "other"));
    assert.deepEqual([one.n, two.n, elsewhere.n], [1, 2, 1]);
    assert.deepEqual([store.chatLabel(one), store.chatLabel(two)], ["Triage", "Triage 2"]);
    assert.equal(store.listChats(box.root).length, 2);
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

test("the settings store keeps an agent chat apart from the default chat and refuses bad ids", () => {
  const box = sandbox();
  try {
    const store = createSettingsStore({ userDataDir: box.data, secrets });
    const chat = store.readChat(box.root);
    store.writeChat(box.root, { ...chat, messages: [{ id: "m1", role: "user", text: "hi" }] }, "agc_1a2b3c4d");
    assert.equal(store.readChat(box.root).messages.length, 0);
    assert.equal(store.readChat(box.root, "agc_1a2b3c4d").messages.length, 1);
    assert.equal(store.hasChatHistory(box.root, "agc_1a2b3c4d"), true);
    assert.equal(store.hasChatHistory(box.root, "agc_ffffffff"), false);
    assert.throws(() => store.writeChat(box.root, chat, "../x"));
    assert.equal(store.readChat(box.root, "../x").messages.length, 0);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});

test("the agent prompt has the role, skills, shared rules, and the user's text last", () => {
  const text = buildAgentPrompt({
    agentName: "Triage",
    prompt: "Find the cause.",
    skills: [{ source: "agent", name: "flow", description: "Use  for\ntriage", file: "/data/flow/SKILL.md" }],
    workspaceRoot: "/work",
    text: "look at the failing job",
    seed: [{ role: "user", text: "earlier" }],
  });
  assert.match(text, /You are the custom agent "Triage"/);
  assert.match(text, /Find the cause\./);
  assert.match(text, /- flow \(this agent's own skill\): Use for triage\n {2}File: \/data\/flow\/SKILL\.md/);
  assert.ok(text.indexOf("earlier") < text.indexOf("look at the failing job"));
  assert.ok(text.endsWith("look at the failing job"));
  assert.ok(!text.includes("IMPLEMENT"));
  assert.doesNotMatch(
    buildAgentPrompt({ agentName: "A", prompt: "", skills: [], workspaceRoot: "/w", text: "x", seed: null }),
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
  const customAgents = createCustomAgentStore({ userDataDir: box.data, userSkillsDir: box.userSkills });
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
    assert.deepEqual(rows.filter((row) => row.agent === true).map((row) => row.label), ["Triage", "Triage 2"]);
    assert.deepEqual(rows.filter((row) => row.agent !== true).map((row) => row.name), ["api", "web"]);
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
    const agent = customAgents.save({ name: "Triage", prompt: "Find the cause.", picks: [] });
    const { name } = manager.startAgent(agent.id);
    await manager.send(name, "first");
    assert.match(prompts[0] ?? "", /Find the cause\./);
    assert.ok((prompts[0] ?? "").endsWith("first"));
    customAgents.save({ id: agent.id, name: "Triage", prompt: "Now be brief.", picks: [] });
    await manager.send(name, "second");
    assert.match(prompts[1] ?? "", /Now be brief\./);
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
    assert.equal(manager.repos().find((row) => row.name === name)?.label, "Triage");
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
    const other = realpathSync(mkdtempSync(path.join(tmpdir(), "flowfe-agents-other-")));
    try {
      mkdirSync(path.join(other, "api", ".git"), { recursive: true });
      store.save({ folder: other });
      assert.equal(manager.repos().some((row) => row.agent === true), false);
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

test("Remove clears the history, drops the row, and keeps the agent", () => {
  const box = sandbox();
  try {
    const { manager, customAgents } = managerFor(box, []);
    const agent = customAgents.save({ name: "Triage", prompt: "", picks: [] });
    const { name } = manager.startAgent(agent.id);
    manager.removeAgentChat(name);
    assert.equal(manager.repos().some((row) => row.name === name), false);
    assert.equal(customAgents.list().length, 1);
    assert.throws(() => manager.removeAgentChat("api"), SessionError);
  } finally {
    rmSync(box.root, { recursive: true, force: true });
  }
});
```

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
```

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

### Step 14: Update documentation

**File**: `docs/decisions.md`, `docs/ipc-contract.md`, `docs/architecture.md`, `docs/ai-service.md`, `README.md`, `docs/README.md`

**Changes**:
- Write the edits below.

**Code Location**: see each edit.

**Example Implementation**:

`docs/decisions.md` (append after D-24; D-25 is reserved for the ClickUp PM plan, so this is D-26)

```markdown
## D-26: Custom workspace agents

**Decision.** A custom agent is a saved definition (name, prompt, picked skills, private skills). Each Start makes a new chat with an `agc_xxxxxxxx` id. The chat's working folder is the workspace folder from Settings, so the agent sees every repo under it.

**Why.** Reuses the per-repo chat path instead of building a second chat system. The agent's prompt and skill list are put in front of each message, so edits apply from the next message and it works after a restore.

**Consequences.**
- The SDK `systemPrompt` option is not used. It needs account enablement and is not saved on resume.
- Skills are guidance by file path, not a restriction. `settingSources` stays `["project", "user"]`.
- Agent chats do not track "rules changed". The marker is per workspace root and the default chat uses it.
- Agent chats count toward `MAX_BUSY_REPOS`.
- Agent definitions, chat records, and private skills live in the app data folder, not in the workspace.
```

`docs/ipc-contract.md`

```markdown
| `flow:customAgents.list` | none | `{ agents: [{ id, name }] }` | none |
| `flow:customAgents.read` | `{ id }` | the agent: `{ id, name, prompt, picks }` | `not_found` |
| `flow:customAgents.save` | `{ id?, name, prompt, picks }` | the saved agent | `invalid_input`, `not_found`, `conflict` (name in use), `io_error` |
| `flow:customAgents.delete` | `{ id }` | `{}` | `not_found`, `io_error` |
| `flow:customAgents.skillChoices` | none | `{ skills: [{ source: "project" or "user", name, description }] }` | none |
| `flow:customAgents.skillList` | `{ id }` | `{ skills: [{ name, description }] }` | `not_found` |
| `flow:customAgents.skillRead` | `{ id, name }` | `{ name, description, body }` | `not_found`, `invalid_input` |
| `flow:customAgents.skillWrite` | `{ id, name, description, body }` | the saved skill | `invalid_input`, `not_found`, `conflict` (more than 30 skills), `io_error` |
| `flow:customAgents.skillDelete` | `{ id, name }` | `{}` | `not_found`, `invalid_input` |
| `flow:customAgents.start` | `{ id }` | `{ name, label }` (the new chat's id and row label) | `not_found`, `not_ready` |
| `flow:customAgents.removeChat` | `{ repo }` | `{}` | `invalid_input`, `busy` |
```

Also in `docs/ipc-contract.md`: add `agent` (optional boolean, true for an agent chat) to the row shape of `flow:repos.list`, and add `agc_xxxxxxxx` to the sentence that says which names a `repo` field can hold ("the repo name, or a worktree id `wt_xxxxxxxx`" becomes "the repo name, a worktree id `wt_xxxxxxxx`, or an agent chat id `agc_xxxxxxxx`").

`docs/architecture.md`

```markdown
- Add `store/agent-store.ts` to the main-process module list: "Custom agents: definitions, chat records, private skills, and the skill files a chat lists."
- Add `chat/agent-prompt.ts` next to `prompt.ts`: "Text put in front of each message of an agent chat."
- Data ownership table: add `custom-agents.json`, `custom-agent-chats.json`, and `agent-skills/<agentId>/<skill>/SKILL.md` under the app data folder, owned by the main process.
- Renderer section: add `agents/CustomAgents.tsx` and `agents/AgentSkills.tsx`, and say that an agent chat is a row with `agent: true`, not a repo.
- In the diagram that shows `Session --> Settings` and `Session --> Files`, add `Session --> AgentStore["agent-store: agents, chat rows, skills"]`.
```

`docs/ai-service.md` (new section "Custom agents")

```markdown
## Custom agents

An agent chat uses the same local SDK agent as a normal chat, with `cwd` set to the workspace folder. Mango does not use the SDK `systemPrompt` option. Instead `buildAgentPrompt` puts the agent's role, prompt, and skill list in front of each message. The skill list names each SKILL.md file by absolute path; the agent reads a file when it needs it. Private skills are files in the app data folder, so the agent must be able to read absolute paths there (see D-26).

The prompt is built on every send. Editing an agent changes the next message of every open chat. A deleted agent makes `send` fail with `not_found` before anything is written.
```

`README.md`

```markdown
- Add a paragraph under the feature list: "Agents: create named agents with their own prompt and skills on the Agents screen. Start one and it opens a new chat in the left menu that works in your whole workspace folder."
- Add `npm run check:agents` to the Checks list, described as "agents, private skills, prompts, and agent chats".
```

`docs/README.md`: add the custom agents section of `ai-service.md` and decision D-26 to the index lines, and `check:agents` to the list of commands if that file lists them.

**Not affected**

- `docs/session-and-questions.md`: the chat state machine, the question flow, and the busy cap work as before; an agent chat is another chat with another id. (Open the file first. If it lists the id spaces a chat can have, add `agc_` there.)
- `docs/phase0-spike.md`: history of an earlier spike, not changed by this feature.

**Depends on**: Steps 1 to 13

## UI/UX Considerations

- **Entry points.** An **Agents** button in the sidebar and an **Agents** button in the chat header. Both open the same screen. The screen reuses `.editor`, `.thread-head`, `.back`, `.shell`, `.col`, `.side-actions`, `.mark-btn`, `.repo-item`, `.editor-note`, `.editor-form` from the Instructions screens, so it looks like part of the app.
- **Start.** One button on a saved agent. After Start, the Agents screen closes and the new chat opens. The row in the left menu is named after the agent (`Name 2` for the second chat).
- **Empty states.** "No agents yet. Press New agent." in the list. "Pick an agent, or create a new one." in the form. "No project or personal skills found." in the skill list. "Save the agent first to add private skills." for an unsaved agent.
- **Errors** show as a line with `role="alert"` under the form: name in use, name empty, agent deleted, disk error. Success shows a `role="status"` line.
- **Unsaved changes.** A `window.confirm` before switching agents, pressing **New agent**, or leaving. Start is disabled while there are unsaved changes, so you never start an agent with a prompt you did not save.
- **Chat header.** An agent chat hides **New worktree** and shows "The agent works in your workspace folder."
- **Remove.** An agent row offers the same Remove as a worktree row. The confirm text says the agent stays in Agents.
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
- **Remove while the agent is running.** Refused with `busy` (Step 7).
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
- [ ] Delete the agent. Send in its chat: "That agent was deleted". The history still shows. Remove clears the row.
- [ ] Change the workspace folder in Settings: the agent rows disappear. Change it back: they return.
- [ ] Restart the app with an agent chat that has history: the row and the history are still there, and the next message works (restore path).
- [ ] Private skills path (Open Question 1): ask the agent to read and follow its private skill. It must read the file in the app data folder without a permission error.
- [ ] A skill that needs a question for the user: the question panel works in an agent chat.
- [ ] `New worktree` is hidden in an agent chat. Opening a file link in an agent chat opens the file.
- [ ] Corrupt `custom-agents.json` by hand: the app starts, the Agents list is empty, and a `.corrupt` file is left in the data folder.
- [ ] Docs: every command in `COMMANDS` that starts with `flow:customAgents.` appears in `docs/ipc-contract.md`.

## Files to Modify

- `src/shared/custom-agents.ts` (new) — Step 1
- `src/shared/ipc.ts` — Steps 1 (`agent?`), 8 (commands)
- `src/main/instructions/rules-skills-service.ts` — Step 2
- `src/main/chat/prompt.ts` — Step 3
- `src/main/chat/agent-prompt.ts` (new) — Step 3
- `src/main/store/settings-store.ts` — Step 4
- `src/main/store/agent-store.ts` (new) — Step 5
- `src/main/chat/chat-session.ts` — Step 6
- `src/main/chat/session-manager.ts` — Step 7
- `src/main/ipc.ts` — Step 8
- `src/main/index.ts` — Step 8
- `src/renderer/state.ts` — Step 9
- `src/renderer/app/use-chat.ts` — Step 10
- `src/renderer/app/use-session.ts` — Step 10, only if `refreshRepos` must return the rows
- `src/renderer/agents/CustomAgents.tsx` (new) — Step 11
- `src/renderer/agents/AgentSkills.tsx` (new) — Step 11
- `src/renderer/styles.css` — Step 11
- `src/renderer/sidebar/RepoSidebar.tsx` — Step 12
- `src/renderer/chat/Chat.tsx` — Step 12
- `src/renderer/app/RepoPanes.tsx` — Step 12
- `src/renderer/app/AppScreen.tsx` — Step 12
- `src/renderer/App.tsx` — Step 12
- `scripts/custom-agents-check.ts` (new) — Step 13
- `package.json` — Step 13
- `docs/decisions.md` — Step 14
- `docs/ipc-contract.md` — Step 14
- `docs/architecture.md` — Step 14
- `docs/ai-service.md` — Step 14
- `README.md` — Step 14
- `docs/README.md` — Step 14

## Implementation Order

1. Steps 1, 2, 3 and 11's CSS part: no dependencies on each other. Run `npm run typecheck`.
2. Step 4 (needs 1), then Step 5 (needs 1, 2, 3).
3. Step 6 (needs 3, 4), then Step 7 (needs 1, 3, 4, 5, 6). Run `npm run typecheck`.
4. Step 8 (needs 1, 5, 7). Run `npm run typecheck`.
5. Step 9 (needs 1), which can be done in parallel with 4 to 8.
6. Step 10 (needs 8, 9), then Steps 11 and 12 (need 8, 9, 10). Run `npm run typecheck`.
7. Step 13: the check script can be started after Step 7 and finished after Step 9. Run `npm run check:agents` and the other checks.
8. Step 14: documentation, always last.

## Documentation Update

See Step 14 above. It covers `docs/decisions.md` (D-26), `docs/ipc-contract.md`, `docs/architecture.md`, `docs/ai-service.md`, `README.md`, and `docs/README.md`, and explains why `docs/session-and-questions.md` and `docs/phase0-spike.md` do not change.

## Open Questions

1. **Can the Cursor agent read private skill files in the app data folder?** Private skills live in `~/Library/Application Support/<app>/agent-skills/...`, outside the workspace. The prompt gives their absolute paths. The existing `IMPLEMENT_PLAN` prompt already sends the agent to files outside the repo (`~/.cursor/skills`), which suggests that reading outside `cwd` works, but this has not been tried with the app data folder. If it fails, the change is small and local: inline the private skill body in `buildAgentPrompt` instead of a file path (Step 3) and drop the file path for source `agent`. Verify this first, in the manual check in the Testing Checklist, before building the private skills screen. (owner: you)
2. **Should agent chats show the "rules changed" notice?** The plan says no, because the marker is shared with the default chat on the same root (D-26). If you want it, `rules-skills-service` needs a marker per chat id, which is a bigger change. (owner: you)
3. **Is the per-agent model needed soon?** Out of scope here. The global model from Settings is used. Adding a `model` field to the definition later does not change the shape of anything in this plan. (owner: you)
