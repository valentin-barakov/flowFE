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
  type PromptSkill,
  type SkillChoice,
  type SkillPick,
} from "../../shared/custom-agents.js";
import { INSTRUCTION_TREES, type InstructionTool } from "../../shared/instruction-draft.js";
import type { ProviderId } from "../../shared/providers.js";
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
    /** Omit the key for "follow the Setup agent". */
    provider?: ProviderId;
    picks: SkillPick[];
  }): CustomAgent;
  remove(id: string): void;
  skillChoices(projectRoot: string, tools?: readonly InstructionTool[]): SkillChoice[];
  /** The skills in the user's own folders, with their files. The first tool wins a shared name. */
  userSkills(tools?: readonly InstructionTool[]): PromptSkill[];
  listSkills(agentId: string): PrivateSkillSummary[];
  readSkill(agentId: string, name: string): PrivateSkill;
  writeSkill(agentId: string, skill: PrivateSkill): PrivateSkill;
  deleteSkill(agentId: string, name: string): void;
  resolveSkills(agent: CustomAgent, projectRoot: string, tools?: readonly InstructionTool[]): PromptSkill[];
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

const CURSOR_ONLY: readonly InstructionTool[] = ["cursor"];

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
  /** Defaults to ~/.claude/skills. A check passes a temp folder. */
  claudeSkillsDir?: string;
}): CustomAgentStore {
  const agentsFile = path.join(options.userDataDir, "custom-agents.json");
  const chatsFile = path.join(options.userDataDir, "custom-agent-chats.json");
  const skillsRoot = path.join(options.userDataDir, "agent-skills");
  const memoryRoot = path.join(options.userDataDir, "agent-memory");
  const userDirs: Record<InstructionTool, string> = {
    cursor: options.userSkillsDir ?? path.join(os.homedir(), ".cursor", "skills"),
    claude: options.claudeSkillsDir ?? path.join(os.homedir(), ".claude", "skills"),
  };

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

  function skillDirs(
    source: SkillPick["source"],
    projectRoot: string,
    tools: readonly InstructionTool[],
  ): string[] {
    return tools.map((tool) =>
      source === "user"
        ? userDirs[tool]
        : path.join(projectRoot, INSTRUCTION_TREES[tool].dir, "skills"),
    );
  }

  /** Every skill of these folders, once. The first folder that has a name wins it. */
  function skillsIn(dirs: readonly string[]): { name: string; description: string; file: string }[] {
    const found = new Map<string, { name: string; description: string; file: string }>();
    for (const dir of dirs) {
      for (const name of namesIn(dir)) {
        if (found.has(name)) continue;
        const file = path.join(dir, name, "SKILL.md");
        const description = describe(name, file);
        if (description !== null) found.set(name, { name, description, file });
      }
    }
    return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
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
          ...(input.provider !== undefined ? { provider: input.provider } : {}),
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
        ...(input.provider !== undefined ? { provider: input.provider } : {}),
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

    skillChoices(projectRoot, tools = CURSOR_ONLY) {
      return (["project", "user"] as const).flatMap((source) =>
        skillsIn(skillDirs(source, projectRoot, tools)).map(
          ({ name, description }): SkillChoice => ({ source, name, description }),
        ),
      );
    },

    userSkills(tools = CURSOR_ONLY) {
      return skillsIn(tools.map((tool) => userDirs[tool])).map((skill) => ({
        source: "user" as const,
        ...skill,
      }));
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

    resolveSkills(agent, projectRoot, tools = CURSOR_ONLY) {
      const found: PromptSkill[] = [];
      for (const name of namesIn(skillsDirOf(agent.id))) {
        const file = skillFile(agent.id, name);
        const description = describe(name, file);
        if (description !== null)
          found.push({ source: "agent", name, description, file });
      }
      for (const pick of agent.picks) {
        for (const dir of skillDirs(pick.source, projectRoot, tools)) {
          const file = path.join(dir, pick.name, "SKILL.md");
          const description = describe(pick.name, file);
          if (description === null) continue;
          found.push({ source: pick.source, name: pick.name, description, file });
          break;
        }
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
