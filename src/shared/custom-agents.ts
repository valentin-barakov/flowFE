// Contracts for custom agents. No I/O. Main, preload, and renderer all import this file.
import { z } from "zod";
import { ProviderIdSchema } from "./providers.js";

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

/** Skill and instruction file names. `ipc.ts` re-exports this as `INSTRUCTION_NAME`. */
export const SKILL_NAME = /^[a-z0-9][a-z0-9-_]{0,63}$/;

/** A skill named in an agent prompt: where it came from, and the absolute path of its SKILL.md. */
export type PromptSkill = {
  source: "agent" | "project" | "user";
  name: string;
  description: string;
  file: string;
};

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
    /**
     * Optional. Absent means the agent follows the Setup agent. Omit the key instead of passing `undefined`.
     * A value this build does not know reads as absent: one odd agent must not set the whole file aside
     * (`readList` in the agent store quarantines the file when any entry fails the schema).
     */
    provider: ProviderIdSchema.optional().catch(undefined),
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
