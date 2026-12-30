// Zod contracts for the window and the main process. No I/O.
import { z } from "zod";
import { isRepoFullName, MAX_SELECTED_PROJECTS, MAX_SELECTED_REPOS, PROJECT_ID } from "./github.js";
import { MARKDOWN_PATH_MAX } from "./local-markdown.js";
import { CLICKUP_PAGE, CLICKUP_TASK_ID, CLICKUP_TOKEN, CLICKUP_WORKSPACE_ID } from "./clickup.js";
import { ISSUE_KEY, JIRA_EMAIL } from "./jira.js";
import { AnswersSchema, PendingQuestionSchema, QuestionSchema } from "./questions.js";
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
  SKILL_NAME,
  SkillChoiceSchema,
  SkillNameSchema,
  SkillPickSchema,
} from "./custom-agents.js";
import {
  BUILDER_ID,
  INSTRUCTION_BODY_MAX,
  INSTRUCTION_DESCRIPTION_MAX,
  INSTRUCTION_GLOBS_MAX,
  InstructionDraftSchema,
  InstructionKindSchema,
  InstructionScopeSchema,
  InstructionToolSchema,
} from "./instruction-draft.js";
import { ImplementConfigSchema, ImplementStateSchema, TicketContextSchema } from "./implement.js";
import { ProviderIdSchema } from "./providers.js";
import { SkillMenuItemSchema } from "./skill-command.js";

export const ErrorCodeSchema = z.enum([
  "not_allowed",
  "invalid_input",
  "not_ready",
  "not_found",
  "conflict",
  "auth",
  "agent_error",
  "io_error",
]);

export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export type Failure = {
  code: ErrorCode;
  message: string;
  retryable: boolean;
};

export type Result<T> = { ok: true; value: T } | { ok: false; error: Failure };

export const ThemeSchema = z.enum(["system", "light", "dark"]);
export type Theme = z.infer<typeof ThemeSchema>;

export const AgentModeSchema = z.enum(["agent", "plan"]);
export type AgentMode = z.infer<typeof AgentModeSchema>;

export const PLAN_TEXT_MAX = 200_000;

/** Shared by `flow:chat.send` and by `run_repo` / `run_group` / `ask_agent`. */
export const DELEGATE_PROMPT_MAX = 50_000;

export const ChatStateSchema = z.enum(["needsSetup", "ready", "streaming", "stopping", "awaitingAnswer"]);
export type ChatStateName = z.infer<typeof ChatStateSchema>;

export const MAX_BUSY_REPOS = 7;

export const BUSY_CAP_MESSAGE = "Seven agents are already running. Stop one before starting another.";

export function busyRepoMessage(repoName: string): string {
  return repoName === "." ? "A message is already running" : `${repoName} already has a running agent. Open it or stop it first.`;
}

export function inUseMessage(repoName: string, holder: string): string {
  const repo = repoName === "." ? "This repo" : repoName;
  return `${repo} is in use by ${holder}. Wait for it to finish or stop it.`;
}

/** A direct child directory name, or "." when the workspace folder is the only repo. `flow:markdown.read` also takes "." for the workspace folder when it holds several repos. */
export const RepoNameSchema = z
  .string()
  .min(1)
  .max(255)
  .refine(
    (name) => name === "." || (name !== ".." && !name.includes("/") && !name.includes("\\") && !name.includes("\0")),
    "Unknown repo",
  );

/** `wt_` plus 8 lowercase hex characters. Also a valid `RepoNameSchema` value. */
export const WORKTREE_ID = /^wt_[0-9a-f]{8}$/;

export function isWorktreeId(name: string): boolean {
  return WORKTREE_ID.test(name);
}

/** A group chat covers this many repos, at least and at most. */
export const GROUP_MIN_REPOS = 2;
export const GROUP_MAX_REPOS = 8;

export const BranchNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(250)
  .refine((name) => !name.includes("\0") && !name.startsWith("-"), "Bad branch");

const BranchListSchema = z.object({
  head: z.string().min(1).nullable(),
  branches: z.array(z.object({ name: z.string().min(1), checkedOut: z.boolean() })),
});

export const RepoListItemSchema = z.object({
  name: RepoNameSchema,
  /** What the left menu and the chat header show. */
  label: z.string().min(1).max(300),
  /** True when this row is a git worktree chat, not a workspace folder. A group chat is a worktree row too. */
  worktree: z.boolean(),
  /** Workspace repo name this worktree was cut from. Null for a workspace repo and for a group chat. */
  parent: z.string().min(1).max(255).nullable(),
  /** Present only on a group chat: the repos it covers, in the order they were mentioned. */
  members: z.array(RepoNameSchema).min(1).max(GROUP_MAX_REPOS).optional(),
  /** True for an in-place multi-repo chat. Absent means false. */
  inPlace: z.literal(true).optional(),
  /** True for a chat of a custom agent. Absent means false. */
  agent: z.boolean().optional(),
  /** The model saved on the chat's custom agent. Absent for other chats, and when the agent uses the app model. */
  agentModel: z.string().min(1).max(200).optional(),
  /** The provider saved on the chat's custom agent. Absent for other chats, and when the agent follows the Setup agent. */
  agentProvider: ProviderIdSchema.optional(),
  /** The provider the chat is pinned to. Absent until its first message, and after a reset. */
  provider: ProviderIdSchema.optional(),
  /** The model picked for this chat. Absent means the default. */
  model: AgentModelSchema.optional(),
  state: ChatStateSchema,
  pendingQuestion: z.boolean(),
  hasHistory: z.boolean(),
});
export type RepoListItem = z.infer<typeof RepoListItemSchema>;

export const SettingsSchema = z.object({
  /** Workspace folder. Repos are its child git directories, or this folder when it is the only repo. */
  folder: z.string().nullable(),
  /** The active provider's model. A new chat uses it. */
  model: z.string().nullable(),
  mode: AgentModeSchema,
  theme: ThemeSchema,
  /** The active provider's key is saved. */
  keySet: z.boolean(),
  /** The provider a new chat is pinned to at its first message. */
  provider: ProviderIdSchema,
  keys: z.object({ cursor: z.boolean(), claude: z.boolean() }),
  models: z.object({ cursor: z.string().nullable(), claude: z.string().nullable() }),
  /** The stored folder path is set, and that path is not a directory now. */
  folderMissing: z.boolean(),
  /** The active provider has a key and a model, and the folder is a directory. */
  setupComplete: z.boolean(),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const SubagentSchema = z.object({
  description: z.string().max(200).optional(),
  model: z.string().max(120).optional(),
  activity: z.string().max(160).optional(),
});
export type Subagent = z.infer<typeof SubagentSchema>;

export const MessageSchema = z.discriminatedUnion("role", [
  z.object({
    id: z.string().min(1),
    role: z.literal("user"),
    text: z.string(),
    at: z.string().min(1),
  }),
  z.object({
    id: z.string().min(1),
    role: z.literal("agent"),
    text: z.string(),
    at: z.string().min(1),
    status: z.enum(["done", "stopped", "interrupted", "error"]),
  }),
  z.object({
    id: z.string().min(1),
    role: z.literal("tool"),
    name: z.string().min(1),
    summary: z.string(),
    status: z.enum(["ok", "error"]),
    at: z.string().min(1),
    plan: z.string().max(PLAN_TEXT_MAX).optional(),
    truncated: z.boolean().optional(),
    /** Set when this call launched a subagent. Absent for every other tool. */
    subagent: SubagentSchema.optional(),
    /** Characters of agent text that existed when this call first appeared. Absent in old chats. */
    offset: z.number().int().min(0).optional(),
  }),
  z.object({
    id: z.string().min(1),
    role: z.literal("question"),
    questionId: z.string().min(1),
    title: z.string().min(1).max(200).optional(),
    questions: z.array(QuestionSchema).min(1).max(8),
    answers: AnswersSchema.nullable(),
    skipped: z.boolean(),
    at: z.string().min(1),
    /** Characters of agent text that existed when the question was asked. Absent in old chats. */
    offset: z.number().int().min(0).optional(),
  }),
]);
export type Message = z.infer<typeof MessageSchema>;

/** One path segment, 1–64 characters. The file service uses the same pattern. */
export const INSTRUCTION_NAME = SKILL_NAME;

const NameSchema = z
  .string()
  .regex(INSTRUCTION_NAME, "Use a lowercase name: letters, numbers, and hyphens")
  .max(64);

export const RuleSummarySchema = z.object({
  name: NameSchema,
  description: z.string(),
  alwaysApply: z.boolean(),
});
export type RuleSummary = z.infer<typeof RuleSummarySchema>;

const BuilderNameSchema = z.string().regex(BUILDER_ID, "Unknown builder");
/** Omitted means the repo. */
const ScopeField = InstructionScopeSchema.optional();
/** Omitted means Cursor. */
const ToolField = InstructionToolSchema.optional();

export const RuleSchema = z.object({
  name: NameSchema,
  description: z.string().max(INSTRUCTION_DESCRIPTION_MAX),
  alwaysApply: z.boolean(),
  globs: z.string().max(INSTRUCTION_GLOBS_MAX),
  body: z.string().max(INSTRUCTION_BODY_MAX),
});
export type Rule = z.infer<typeof RuleSchema>;

/** When a rule applies. A save sends what the form showed when it opened the rule. */
export const RuleScopeSchema = RuleSchema.pick({ alwaysApply: true, globs: true }).strict();
export type RuleScope = z.infer<typeof RuleScopeSchema>;

export const SkillSummarySchema = z.object({
  name: NameSchema,
  description: z.string(),
});
export type SkillSummary = z.infer<typeof SkillSummarySchema>;

export const SkillSchema = z.object({
  name: NameSchema,
  description: z.string().max(INSTRUCTION_DESCRIPTION_MAX),
  body: z.string().max(INSTRUCTION_BODY_MAX),
});
export type Skill = z.infer<typeof SkillSchema>;

export const IssueKeySchema = z.string().regex(ISSUE_KEY, "Unknown issue key");

export const JiraEmailSchema = z
  .string()
  .trim()
  .min(3)
  .max(200)
  .regex(JIRA_EMAIL, "Enter the Atlassian account email");

/** What the window may know. It never gets the token. `site` is the stored https origin. */
export const JiraStatusSchema = z.object({
  email: z.string().nullable(),
  site: z.string().nullable(),
  tokenSet: z.boolean(),
});
export type JiraStatus = z.infer<typeof JiraStatusSchema>;

export const JiraIssueSchema = z.object({
  key: IssueKeySchema,
  summary: z.string(),
  status: z.string(),
  /** Jira status category name, such as "To Do" or "In Progress". Empty when Jira omits it. */
  statusCategory: z.string(),
  type: z.string(),
  project: z.string(),
  updated: z.string(),
});
export type JiraIssue = z.infer<typeof JiraIssueSchema>;

export const JiraIssuesResultSchema = z.object({
  issues: z.array(JiraIssueSchema),
  nextPageToken: z.string().min(1).max(2_000).optional(),
});
export type JiraIssuesResult = z.infer<typeof JiraIssuesResultSchema>;

export const ClickupTaskIdSchema = z.string().regex(CLICKUP_TASK_ID, "Unknown task id");
export const ClickupWorkspaceIdSchema = z.string().regex(CLICKUP_WORKSPACE_ID, "Unknown workspace");
export const ClickupPageSchema = z.string().regex(CLICKUP_PAGE, "Unknown page");
export const ClickupTokenSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .regex(CLICKUP_TOKEN, "Paste a ClickUp personal API token. It starts with pk_");

/** What the window may know. It never gets the token. `workspaceId` is null until one is chosen. */
export const ClickupStatusSchema = z.object({
  tokenSet: z.boolean(),
  userName: z.string().nullable(),
  workspaces: z.array(z.object({ id: ClickupWorkspaceIdSchema, name: z.string() })),
  workspaceId: ClickupWorkspaceIdSchema.nullable(),
});
export type ClickupStatus = z.infer<typeof ClickupStatusSchema>;

export const ClickupTaskSchema = z.object({
  id: ClickupTaskIdSchema,
  name: z.string(),
  status: z.string(),
  /** "To Do" for status type `open`, "In Progress" for any other type, empty when ClickUp omits it. */
  statusCategory: z.string(),
  /** The list the task is in. Empty when ClickUp omits it. */
  list: z.string(),
  /** ISO time of the last update. Empty when ClickUp omits it. */
  updated: z.string(),
});
export type ClickupTask = z.infer<typeof ClickupTaskSchema>;

export const ClickupTasksResultSchema = z.object({
  tasks: z.array(ClickupTaskSchema),
  /** The next page number as a string. Absent on the last page. */
  nextPage: ClickupPageSchema.optional(),
});
export type ClickupTasksResult = z.infer<typeof ClickupTasksResultSchema>;

export const RepoFullNameSchema = z.string().refine(isRepoFullName, "Unknown repository");
export const ProjectIdSchema = z.string().max(200).regex(PROJECT_ID, "Unknown project");
export const GithubTokenSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .regex(/^[\x21-\x7e]+$/, "That does not look like a token");
export const GithubTokenKindSchema = z.enum(["repos", "projects"]);
export const GithubItemKindSchema = z.enum(["issue", "pr"]);

export const GithubProjectRefSchema = z.object({
  id: ProjectIdSchema,
  title: z.string().max(200),
});
export type GithubProjectRef = z.infer<typeof GithubProjectRefSchema>;

/** What the window may know. It never gets a token. `selected` is what Setup saved. */
export const GithubStatusSchema = z.object({
  repos: z.object({
    tokenSet: z.boolean(),
    login: z.string().nullable(),
    selected: z.array(RepoFullNameSchema),
  }),
  projects: z.object({
    tokenSet: z.boolean(),
    login: z.string().nullable(),
    selected: z.array(GithubProjectRefSchema),
  }),
  /** The folder picked for saved PR reviews. Null means `pr-reviews` next to each repo. */
  reviewsDir: z.string().nullable(),
});
export type GithubStatus = z.infer<typeof GithubStatusSchema>;

export const GithubRepoSchema = z.object({
  fullName: RepoFullNameSchema,
  private: z.boolean(),
  archived: z.boolean(),
});
export type GithubRepo = z.infer<typeof GithubRepoSchema>;

export const GithubReposResultSchema = z.object({
  repos: z.array(GithubRepoSchema),
  /** True when the token can see more repos than the 10 pages Mango reads. */
  truncated: z.boolean(),
});
export type GithubReposResult = z.infer<typeof GithubReposResultSchema>;

export const GithubPrSchema = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  author: z.string(),
  headRefName: z.string(),
  baseRefName: z.string(),
  isDraft: z.boolean(),
  updatedAt: z.string(),
  review: z.enum(["approved", "changes", "required"]).nullable(),
  /** True when the signed-in user's latest review on this pull request is an approval. */
  approvedByYou: z.boolean(),
  ci: z.enum(["passing", "failing", "pending"]).nullable(),
  /** True when `<reviews folder>/<repo>/gh/<number>.md` is saved. */
  hasReview: z.boolean(),
  /** The `## Verdict` word in that file. Null when the file is missing or has no Yes or No. */
  verdict: z.enum(["yes", "no"]).nullable(),
});
export type GithubPr = z.infer<typeof GithubPrSchema>;

export const GithubPrsResultSchema = z.object({
  prs: z.array(GithubPrSchema),
  /** Open pull requests in the repo. More than `prs.length` when GitHub has more than one page. */
  total: z.number().int().min(0),
  /** The workspace repo name (`.` or a child folder) whose origin is this repo. Null when the workspace has no such checkout. */
  checkout: RepoNameSchema.nullable(),
});
export type GithubPrsResult = z.infer<typeof GithubPrsResultSchema>;

export const GithubProjectsResultSchema = z.object({
  projects: z.array(GithubProjectRefSchema),
});
export type GithubProjectsResult = z.infer<typeof GithubProjectsResultSchema>;

export const GithubItemSchema = z.object({
  id: z.string().min(1).max(200),
  kind: z.enum(["issue", "pr", "draft"]),
  /** Null for a draft item. */
  repo: RepoFullNameSchema.nullable(),
  /** Null for a draft item. */
  number: z.number().int().positive().nullable(),
  title: z.string(),
  /** The project's Status value. Empty when the item has none. */
  status: z.string(),
});
export type GithubItem = z.infer<typeof GithubItemSchema>;

export const GithubItemsResultSchema = z.object({
  items: z.array(GithubItemSchema),
  nextCursor: z.string().min(1).max(2_000).optional(),
});
export type GithubItemsResult = z.infer<typeof GithubItemsResultSchema>;

const None = z.object({}).strict();

const ProviderInput = z.object({ provider: ProviderIdSchema.optional() }).strict();

const SendResultSchema = z.object({
  runId: z.string().min(1),
  userMessageId: z.string().min(1),
  agentMessageId: z.string().min(1),
  restored: z.boolean(),
  /** The agent that answered. The first message pins the chat to it. */
  provider: ProviderIdSchema,
});

export type { Answers, PendingQuestion, Question } from "./questions.js";

const MarkdownPathSchema = z
  .string()
  .min(1)
  .max(MARKDOWN_PATH_MAX)
  .refine((value) => !value.includes("\0"), "Bad path");

export const COMMANDS = {
  "flow:settings.get": { input: None, output: SettingsSchema },
  "flow:settings.save": {
    input: z
      .object({
        folder: z.string().min(1).optional(),
        model: z.string().min(1).optional(),
        mode: AgentModeSchema.optional(),
        theme: ThemeSchema.optional(),
        provider: ProviderIdSchema.optional(),
        /** The provider `model` belongs to. Absent means the provider this save ends on. */
        modelProvider: ProviderIdSchema.optional(),
      })
      .strict(),
    output: SettingsSchema,
  },
  "flow:key.set": { input: z.object({ key: z.string().trim().min(1).max(500), provider: ProviderIdSchema.optional() }).strict(), output: None },
  "flow:key.clear": { input: ProviderInput, output: None },
  "flow:folder.pick": { input: None, output: z.object({ folder: z.string().nullable() }) },
  "flow:models.list": {
    input: ProviderInput,
    output: z.object({ models: z.array(z.object({ id: z.string().min(1), label: z.string().min(1) })) }),
  },
  "flow:repos.list": {
    input: None,
    output: z.object({ repos: z.array(RepoListItemSchema) }),
  },
  "flow:worktree.branches": {
    input: z.object({ repo: RepoNameSchema }).strict(),
    output: BranchListSchema,
  },
  "flow:worktree.add": {
    input: z
      .object({
        repo: RepoNameSchema,
        branch: BranchNameSchema,
        create: z.boolean(),
        /** Omitted or "head": cut from the main checkout's HEAD. "default": fetch origin and cut from the default branch. */
        base: z.enum(["head", "default"]).optional(),
        /** When true, return an existing single worktree for this repo and branch instead of failing with conflict. */
        reuse: z.boolean().optional(),
      })
      .strict(),
    output: z.object({ name: RepoNameSchema, label: z.string().min(1).max(300) }),
  },
  "flow:worktree.addGroup": {
    input: z
      .object({
        repos: z
          .array(RepoNameSchema)
          .min(GROUP_MIN_REPOS)
          .max(GROUP_MAX_REPOS)
          .refine((names) => new Set(names).size === names.length && !names.includes("."), "Pick each repo once"),
        branch: BranchNameSchema,
      })
      .strict(),
    output: z.object({ name: RepoNameSchema, label: z.string().min(1).max(300) }),
  },
  "flow:worktree.addInPlace": {
    input: z
      .object({
        repos: z
          .array(RepoNameSchema)
          .min(GROUP_MIN_REPOS)
          .max(GROUP_MAX_REPOS)
          .refine((names) => new Set(names).size === names.length && !names.includes("."), "Pick each repo once"),
      })
      .strict(),
    output: z.object({ name: RepoNameSchema, label: z.string().min(1).max(300) }),
  },
  "flow:worktree.remove": {
    input: z.object({ repo: RepoNameSchema }).strict(),
    output: None,
  },
  "flow:worktree.cleanupScan": {
    input: None,
    output: z.object({
      candidates: z.array(
        z.object({
          id: RepoNameSchema,
          label: z.string().min(1).max(300),
          hasHistory: z.boolean(),
        }),
      ),
    }),
  },
  "flow:worktree.cleanup": {
    input: z.object({ ids: z.array(RepoNameSchema).max(50) }).strict(),
    output: z.object({
      removed: z.array(RepoNameSchema),
      kept: z.array(z.object({ id: RepoNameSchema, reason: z.string().min(1).max(300) })),
    }),
  },
  "flow:chat.send": {
    input: z
      .object({
        repo: RepoNameSchema,
        text: z.string().trim().min(1).max(DELEGATE_PROMPT_MAX),
        /** The agent for a chat that has none yet. Absent means the custom agent's, else the Setup agent. */
        provider: ProviderIdSchema.optional(),
        /** The chat's own model from this message on. Null goes back to the default. Absent keeps what the chat has. */
        model: AgentModelSchema.nullable().optional(),
      })
      .strict(),
    output: SendResultSchema,
  },
  "flow:chat.stop": { input: z.object({ repo: RepoNameSchema }).strict(), output: None },
  "flow:chat.history": {
    input: z.object({ repo: RepoNameSchema }).strict(),
    output: z.object({
      messages: z.array(MessageSchema),
      contextTokens: z.number().int().nonnegative().nullable(),
      /** The window the last run reported. Null means the default one. */
      contextWindow: z.number().int().positive().nullable(),
    }),
  },
  "flow:chat.reset": { input: z.object({ repo: RepoNameSchema }).strict(), output: None },
  "flow:chat.state": {
    input: z.object({ repo: RepoNameSchema }).strict(),
    output: z.object({
      state: ChatStateSchema,
      runId: z.string().min(1).optional(),
      instructionsPending: z.boolean(),
      pendingQuestion: PendingQuestionSchema.optional(),
    }),
  },
  "flow:question.answer": {
    input: z
      .object({ repo: RepoNameSchema, questionId: z.string().min(1).max(80), answers: AnswersSchema })
      .strict(),
    output: None,
  },
  "flow:question.skip": {
    input: z.object({ repo: RepoNameSchema, questionId: z.string().min(1).max(80) }).strict(),
    output: None,
  },
  "flow:rules.list": { input: z.object({ repo: RepoNameSchema, scope: ScopeField, tool: ToolField }).strict(), output: z.array(RuleSummarySchema) },
  "flow:rules.read": {
    input: z.object({ repo: RepoNameSchema, scope: ScopeField, tool: ToolField, name: NameSchema }).strict(),
    output: RuleSchema,
  },
  "flow:rules.write": {
    input: RuleSchema.extend({
      repo: RepoNameSchema,
      scope: ScopeField,
      tool: ToolField,
      /** Edit with AI: keep extra front-matter lines already on the saved file. A Claude file always keeps them. */
      preserveFrontMatter: z.boolean().optional(),
      /** The rule as the form opened it. A file whose Always apply or Globs say otherwise by now is left as it is. */
      opened: RuleScopeSchema.optional(),
      /** The "Also save to" write. The file keeps what the other tool cannot say, and `opened` is that other rule. */
      copy: z.boolean().optional(),
    }).strict(),
    output: RuleSchema,
  },
  "flow:rules.copyCheck": {
    /** `was` is the rule as the form opened it, or as the builder last saved it. */
    input: RuleSchema.extend({ repo: RepoNameSchema, scope: ScopeField, tool: ToolField, was: RuleSchema.optional() }).strict(),
    output: z.object({ replaces: z.boolean() }),
  },
  "flow:rules.delete": {
    input: z.object({ repo: RepoNameSchema, scope: ScopeField, tool: ToolField, name: NameSchema }).strict(),
    output: None,
  },
  "flow:skills.list": { input: z.object({ repo: RepoNameSchema, scope: ScopeField, tool: ToolField }).strict(), output: z.array(SkillSummarySchema) },
  "flow:skills.read": {
    input: z.object({ repo: RepoNameSchema, scope: ScopeField, tool: ToolField, name: NameSchema }).strict(),
    output: SkillSchema,
  },
  "flow:skills.write": {
    input: SkillSchema.extend({
      repo: RepoNameSchema,
      scope: ScopeField,
      tool: ToolField,
      /** Keep extra front-matter lines already on the saved file. A Claude file always keeps them. */
      preserveFrontMatter: z.boolean().optional(),
    }).strict(),
    output: SkillSchema,
  },
  "flow:skills.copyCheck": {
    input: SkillSchema.extend({ repo: RepoNameSchema, scope: ScopeField, tool: ToolField, was: SkillSchema.optional() }).strict(),
    output: z.object({ replaces: z.boolean() }),
  },
  "flow:skills.delete": {
    input: z.object({ repo: RepoNameSchema, scope: ScopeField, tool: ToolField, name: NameSchema }).strict(),
    output: None,
  },
  "flow:skills.menu": {
    input: z
      .object({
        chats: z.array(RepoNameSchema).max(GROUP_MAX_REPOS),
        /** The agent the window shows for the chat. Absent means the Setup agent. */
        provider: ProviderIdSchema.optional(),
      })
      .strict(),
    output: z.object({ skills: z.array(SkillMenuItemSchema) }),
  },
  "flow:builder.start": {
    input: z
      .object({
        repo: RepoNameSchema,
        kind: InstructionKindSchema,
        edit: z.object({ name: NameSchema, scope: InstructionScopeSchema }).strict().optional(),
        tool: ToolField,
      })
      .strict(),
    output: z.object({ name: BuilderNameSchema }),
  },
  "flow:builder.discard": { input: z.object({ name: BuilderNameSchema }).strict(), output: None },
  "flow:builder.model": {
    input: z.object({ name: BuilderNameSchema, model: z.string().min(1).max(200) }).strict(),
    output: None,
  },
  "flow:agentsmd.read": { input: z.object({ repo: RepoNameSchema, tool: ToolField }).strict(), output: z.object({ body: z.string() }) },
  "flow:agentsmd.write": {
    input: z.object({ repo: RepoNameSchema, tool: ToolField, body: z.string().max(200_000) }).strict(),
    output: z.object({ body: z.string() }),
  },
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
        provider: ProviderIdSchema.optional(),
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
    /** The agent the choices are for. Absent means the Cursor folders only (the Implement settings). */
    input: z.object({ provider: ProviderIdSchema.optional() }).strict(),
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
  "flow:implement.get": { input: None, output: ImplementStateSchema },
  "flow:implement.save": { input: ImplementConfigSchema, output: ImplementStateSchema },
  "flow:jira.status": { input: None, output: JiraStatusSchema },
  "flow:jira.save": {
    input: z
      .object({
        email: JiraEmailSchema,
        site: z.string().trim().min(1).max(200),
        token: z.string().trim().min(1).max(500).optional(),
      })
      .strict(),
    output: JiraStatusSchema,
  },
  "flow:jira.clear": { input: None, output: JiraStatusSchema },
  "flow:jira.issues": {
    input: z.object({ pageToken: z.string().min(1).max(2_000).optional() }).strict(),
    output: JiraIssuesResultSchema,
  },
  "flow:jira.open": {
    input: z.object({ key: IssueKeySchema }).strict(),
    output: None,
  },
  "flow:jira.ticket": {
    input: z.object({ key: IssueKeySchema }).strict(),
    output: TicketContextSchema,
  },
  "flow:clickup.status": { input: None, output: ClickupStatusSchema },
  "flow:clickup.saveToken": {
    input: z.object({ token: ClickupTokenSchema }).strict(),
    output: ClickupStatusSchema,
  },
  "flow:clickup.clear": { input: None, output: ClickupStatusSchema },
  "flow:clickup.selectWorkspace": {
    input: z.object({ id: ClickupWorkspaceIdSchema }).strict(),
    output: ClickupStatusSchema,
  },
  "flow:clickup.tasks": {
    input: z.object({ page: ClickupPageSchema.optional() }).strict(),
    output: ClickupTasksResultSchema,
  },
  "flow:clickup.open": {
    input: z.object({ id: ClickupTaskIdSchema }).strict(),
    output: None,
  },
  "flow:clickup.ticket": {
    input: z.object({ id: ClickupTaskIdSchema }).strict(),
    output: TicketContextSchema,
  },
  "flow:github.status": { input: None, output: GithubStatusSchema },
  "flow:github.saveRepoToken": {
    input: z.object({ token: GithubTokenSchema }).strict(),
    output: GithubStatusSchema,
  },
  "flow:github.clearRepoToken": { input: None, output: GithubStatusSchema },
  "flow:github.saveProjectToken": {
    input: z.object({ token: GithubTokenSchema }).strict(),
    output: GithubStatusSchema,
  },
  "flow:github.clearProjectToken": { input: None, output: GithubStatusSchema },
  "flow:github.repos": { input: None, output: GithubReposResultSchema },
  "flow:github.selectRepos": {
    input: z.object({ repos: z.array(RepoFullNameSchema).max(MAX_SELECTED_REPOS) }).strict(),
    output: GithubStatusSchema,
  },
  "flow:github.prs": {
    input: z.object({ repo: RepoFullNameSchema }).strict(),
    output: GithubPrsResultSchema,
  },
  "flow:github.projects": { input: None, output: GithubProjectsResultSchema },
  "flow:github.selectProjects": {
    input: z.object({ projects: z.array(GithubProjectRefSchema).max(MAX_SELECTED_PROJECTS) }).strict(),
    output: GithubStatusSchema,
  },
  "flow:github.projectItems": {
    input: z
      .object({
        projectId: ProjectIdSchema,
        cursor: z.string().min(1).max(2_000).optional(),
      })
      .strict(),
    output: GithubItemsResultSchema,
  },
  "flow:github.open": {
    input: z
      .object({
        repo: RepoFullNameSchema,
        kind: GithubItemKindSchema,
        number: z.number().int().min(1).max(999_999_999),
      })
      .strict(),
    output: None,
  },
  "flow:github.ticket": {
    input: z
      .object({
        repo: RepoFullNameSchema,
        kind: GithubItemKindSchema,
        number: z.number().int().min(1).max(999_999_999),
      })
      .strict(),
    output: TicketContextSchema,
  },
  "flow:github.openReview": {
    input: z
      .object({
        repo: RepoFullNameSchema,
        number: z.number().int().min(1).max(999_999_999),
      })
      .strict(),
    output: None,
  },
  "flow:github.reviewReady": {
    input: z
      .object({
        repo: RepoFullNameSchema,
        number: z.number().int().min(1).max(999_999_999),
      })
      .strict(),
    output: z.object({
      ready: z.boolean(),
      /** The `## Verdict` word when the file is saved. Null when it is missing or has no Yes or No. */
      verdict: z.enum(["yes", "no"]).nullable(),
    }),
  },
  "flow:github.openTokenPage": {
    input: z.object({ kind: GithubTokenKindSchema }).strict(),
    output: None,
  },
  "flow:github.pickReviewsDir": { input: None, output: GithubStatusSchema },
  "flow:github.resetReviewsDir": { input: None, output: GithubStatusSchema },
  "flow:cursor.open": {
    input: z.object({ repo: RepoNameSchema, target: z.enum(["agent", "editor"]) }).strict(),
    output: None,
  },
  "flow:cursor.openFile": {
    input: z
      .object({
        repo: RepoNameSchema,
        path: MarkdownPathSchema,
        line: z.number().int().min(1).max(9_999_999).optional(),
        col: z.number().int().min(1).max(9_999_999).optional(),
      })
      .strict(),
    output: None,
  },
  "flow:markdown.open": {
    input: z.object({ repo: RepoNameSchema, path: MarkdownPathSchema }).strict(),
    output: None,
  },
  "flow:markdown.read": {
    input: z
      .object({ repo: RepoNameSchema, path: MarkdownPathSchema, from: MarkdownPathSchema.optional() })
      .strict(),
    output: z.object({ text: z.string(), relativePath: z.string().min(1) }),
  },
} as const;

export type CommandChannel = keyof typeof COMMANDS;
export type InputOf<C extends CommandChannel> = z.infer<(typeof COMMANDS)[C]["input"]>;
export type OutputOf<C extends CommandChannel> = z.infer<(typeof COMMANDS)[C]["output"]>;

export const EVENT_CHANNEL = "flow:event";

const RunId = z.string().min(1);

export const SideRoleSchema = z.enum(["review", "architect"]);
export type SideRole = z.infer<typeof SideRoleSchema>;

export const EventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("chat.state"), repo: RepoNameSchema, runId: RunId, state: ChatStateSchema }),
  z.object({
    type: z.literal("chat.delta"),
    repo: RepoNameSchema,
    runId: RunId,
    messageId: z.string().min(1),
    text: z.string(),
  }),
  z.object({
    type: z.literal("chat.tool"),
    repo: RepoNameSchema,
    runId: RunId,
    toolCallId: z.string().min(1),
    name: z.string().min(1),
    status: z.enum(["running", "ok", "error"]),
    summary: z.string(),
    plan: z.string().max(PLAN_TEXT_MAX).optional(),
    truncated: z.boolean().optional(),
    subagent: SubagentSchema.optional(),
    offset: z.number().int().min(0).optional(),
  }),
  z.object({
    type: z.literal("chat.done"),
    repo: RepoNameSchema,
    runId: RunId,
    messageId: z.string().min(1),
    stopReason: z.enum(["end", "stopped"]),
  }),
  z.object({
    type: z.literal("chat.error"),
    repo: RepoNameSchema,
    runId: RunId,
    code: ErrorCodeSchema,
    message: z.string(),
    retryable: z.boolean(),
  }),
  z.object({
    type: z.literal("question.asked"),
    repo: RepoNameSchema,
    runId: RunId,
    questionId: z.string().min(1),
    title: z.string().min(1).max(200).optional(),
    questions: z.array(QuestionSchema).min(1).max(8),
    offset: z.number().int().min(0).optional(),
  }),
  z.object({
    type: z.literal("question.closed"),
    repo: RepoNameSchema,
    runId: RunId,
    questionId: z.string().min(1),
    reason: z.enum(["answered", "skipped", "cancelled"]),
  }),
  z.object({
    type: z.literal("chat.context"),
    repo: RepoNameSchema,
    runId: RunId,
    inputTokens: z.number().int().nonnegative().nullable(),
    /** Absent means unchanged. */
    contextWindow: z.number().int().positive().optional(),
  }),
  z.object({
    type: z.literal("side.started"),
    repo: RepoNameSchema,
    runId: RunId,
    role: SideRoleSchema,
  }),
  z.object({
    type: z.literal("side.delta"),
    repo: RepoNameSchema,
    runId: RunId,
    text: z.string(),
  }),
  z.object({
    type: z.literal("side.tool"),
    repo: RepoNameSchema,
    runId: RunId,
    toolCallId: z.string().min(1),
    name: z.string().min(1),
    status: z.enum(["running", "ok", "error"]),
    summary: z.string(),
    plan: z.string().max(PLAN_TEXT_MAX).optional(),
    truncated: z.boolean().optional(),
    subagent: SubagentSchema.optional(),
    offset: z.number().int().min(0).optional(),
  }),
  z.object({
    type: z.literal("side.ended"),
    repo: RepoNameSchema,
    runId: RunId,
    reason: z.enum(["end", "stopped", "error"]),
    message: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal("builder.draft"),
    /** The builder chat id (bld_xxxxxxxx). The editor shows the draft in its preview card. */
    repo: RepoNameSchema,
    draft: InstructionDraftSchema,
  }),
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
]);

export type FlowEvent = z.infer<typeof EventSchema>;

export function isCommandChannel(value: string): value is CommandChannel {
  return Object.prototype.hasOwnProperty.call(COMMANDS, value);
}

export function failure(code: ErrorCode, message: string, retryable: boolean): Result<never> {
  return { ok: false, error: { code, message, retryable } };
}
