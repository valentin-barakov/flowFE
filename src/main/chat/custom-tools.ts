// The chat agent's custom tools. The SDK exposes this map as the MCP server custom-user-tools.
// No @cursor/sdk import. Add a tool by putting another entry in customTools.
import type { ZodError } from "zod";
import type { SideRole } from "../../shared/ipc.js";
import { InstructionDraftSchema, type InstructionDraft } from "../../shared/instruction-draft.js";
import { parseToolQuestion, QuestionRejected, type AskUser } from "../../shared/questions.js";
import { AgentCallError, Cancelled } from "./agent-errors.js";

/** The model the reviewer and the architect run on. The side agent uses this same id. */
export const SONNET_MODEL = "claude-sonnet-5-5";

type Json = string | number | boolean | null | { [key: string]: Json } | Json[];

type ToolError = { content: [{ type: "text"; text: string }]; isError: true };

type CustomTool = {
  description: string;
  inputSchema: { [key: string]: Json };
  execute: (
    args: { [key: string]: Json },
    context: { toolCallId?: string },
  ) => Promise<ToolError | string>;
};

export type RunSideAgent = (role: SideRole, prompt: string) => Promise<string>;
export type RunRepo = (repo: string, prompt: string, branch?: string) => Promise<string>;
export type RunGroup = (repos: string[], branch: string | null, prompt: string) => Promise<string>;
export type RemoveWorktree = (worktree: string) => Promise<string>;
export type RemoveGroup = (group: string) => Promise<string>;
export type ClearRepoChat = (repo: string) => Promise<string>;
export type RunAgent = (agent: string, prompt: string) => Promise<string>;
export type Propose = (draft: InstructionDraft) => void;
/**
 * What a chat may delegate to. A missing member means the chat does not get that tool.
 * `propose` makes it a builder chat: it gets only the question tool and `propose_instruction`.
 */
export type Delegates = {
  runRepo?: RunRepo;
  runGroup?: RunGroup;
  removeWorktree?: RemoveWorktree;
  removeGroup?: RemoveGroup;
  clearRepo?: ClearRepoChat;
  runAgent?: RunAgent;
  propose?: Propose;
};

const ASK_TOOL_DESCRIPTION =
  "Ask the user to choose and wait for their answer. Use this for any decision that needs the user. " +
  "Pass questions: each has id, prompt, options (id and label), and allow_multiple when several options may be chosen. " +
  "An optional title is shown above the form. " +
  'The result is JSON. A skip is {"skipped":true}. An answer is an object keyed by question id, each value {"selected":[option ids],"other"?:string}.';

const ASK_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    title: { type: "string", description: "Short heading above the questions." },
    questions: {
      type: "array",
      description: "One or more questions shown together on one form.",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          prompt: { type: "string" },
          allow_multiple: { type: "boolean", description: "When true the user may pick more than one option." },
          options: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              properties: { id: { type: "string" }, label: { type: "string" } },
              required: ["id", "label"],
            },
          },
        },
        required: ["id", "prompt", "options"],
      },
    },
  },
  required: ["questions"],
};

const SIDE_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    prompt: { type: "string", description: "The filled role prompt. The tool result is that agent's whole reply." },
  },
  required: ["prompt"],
};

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

const GROUP_TOOL_DESCRIPTION =
  "Start one chat on several repos at once and wait until its agent finishes. " +
  "Without branch, the chat edits the current checkouts. " +
  "With branch, it makes a worktree group as today: Mango makes a git worktree of each repo on a new branch, cut from that repo's latest default branch, so the user's own checkouts are not touched. " +
  "Pass repos: two to eight folder names of repos in this workspace, the same names New chat accepts after @. " +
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
      description: "Optional. A new branch name. When set, the work runs in a worktree group.",
    },
    prompt: {
      type: "string",
      description: "The whole task for the group agent.",
    },
  },
  required: ["repos", "prompt"],
};

const REMOVE_WORKTREE_TOOL_DESCRIPTION =
  "Remove a single worktree chat that run_repo made with a branch: its checkout and its row. " +
  "Pass worktree: the worktree id from the run_repo result, such as wt_1a2b3c4d. " +
  "It is refused while the chat is running and while the checkout has uncommitted changes, and then nothing is removed. " +
  "The branch and its commits stay. Remove a worktree only when the user or your instructions say to clean up.";

const REMOVE_WORKTREE_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    worktree: {
      type: "string",
      description: "The worktree id from the run_repo result.",
    },
  },
  required: ["worktree"],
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

const PROPOSE_TOOL_DESCRIPTION =
  "Show the user a draft skill or rule in the preview next to this chat. Nothing is saved: the user reads the preview and clicks Save, or tells you what to change. " +
  "Pass kind (skill or rule), name (lowercase letters, numbers, hyphens), description (what it does and when to use it), and body (markdown, no front matter). " +
  "For a rule also pass alwaysApply (true or false) and globs (a glob pattern, or empty). Never pass alwaysApply true together with globs. " +
  "Call it again with the whole draft to replace the preview.";

const PROPOSE_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    kind: { type: "string", enum: ["skill", "rule"] },
    name: { type: "string", description: "Lowercase letters, numbers, and hyphens. At most 64 characters." },
    description: { type: "string", description: "What it does and when to use it." },
    body: { type: "string", description: "The markdown body, without front matter." },
    alwaysApply: { type: "boolean", description: "Rule only. True when the rule applies to every request." },
    globs: { type: "string", description: "Rule only. A glob such as src/renderer/**/*.tsx. Empty when there is none." },
  },
  required: ["kind", "name", "description", "body"],
};

export function customTools(
  ask: AskUser,
  runSide: RunSideAgent,
  delegates: Delegates = {},
): Record<string, CustomTool> {
  // A builder chat only asks and proposes. It gets no side agent, because the architect can edit files.
  if (delegates.propose !== undefined) {
    return { ask_user_question: questionTool(ask), propose_instruction: proposeTool(delegates.propose) };
  }
  return {
    ask_user_question: questionTool(ask),
    run_review: sideTool("review", runSide),
    run_architect: sideTool("architect", runSide),
    ...(delegates.runRepo === undefined ? {} : { run_repo: repoTool(delegates.runRepo) }),
    ...(delegates.runGroup === undefined ? {} : { run_group: groupTool(delegates.runGroup) }),
    ...(delegates.removeWorktree === undefined ? {} : { remove_worktree: removeWorktreeTool(delegates.removeWorktree) }),
    ...(delegates.removeGroup === undefined ? {} : { remove_group: removeGroupTool(delegates.removeGroup) }),
    ...(delegates.clearRepo === undefined ? {} : { clear_repo_chat: clearRepoTool(delegates.clearRepo) }),
    ...(delegates.runAgent === undefined ? {} : { ask_agent: agentTool(delegates.runAgent) }),
  };
}

function proposeTool(propose: Propose): CustomTool {
  return {
    description: PROPOSE_TOOL_DESCRIPTION,
    inputSchema: PROPOSE_INPUT_SCHEMA,
    execute: async (args) => {
      // A skill has no rule fields. A rule that leaves them out means "not always, no globs".
      const candidate =
        args.kind === "rule"
          ? { ...args, alwaysApply: args.alwaysApply === true, globs: typeof args.globs === "string" ? args.globs : "" }
          : args;
      const parsed = InstructionDraftSchema.safeParse(candidate);
      if (!parsed.success) return toolError(issueText(parsed.error));
      propose(parsed.data);
      return "Draft shown. Ask the user to review the preview and click Save, or tell you what to change.";
    },
  };
}

function issueText(error: ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join(".") || "draft"}: ${issue.message}`)
    .join("; ")
    .slice(0, 400);
}

function sideTool(role: SideRole, runSide: RunSideAgent): CustomTool {
  const name = role === "review" ? "reviewer" : "architect";
  return delegateTool({
    description:
      `Run the ${name} as its own agent on ${SONNET_MODEL} and wait. ` +
      "Pass prompt: the filled template for that role. The result is the agent's report. " +
      "Do not launch a Task for this role.",
    schema: SIDE_INPUT_SCHEMA,
    keys: ["prompt"],
    missing: "Pass prompt: the filled template as one string.",
    run: ({ prompt = "" }) => runSide(role, prompt),
    fail(error) {
      if (error instanceof Cancelled) return toolError(`The ${name} was stopped`);
      if (error instanceof AgentCallError) return toolError(error.message);
      return toolError(`The ${name} failed`);
    },
  });
}

function questionTool(ask: AskUser): CustomTool {
  return {
    description: ASK_TOOL_DESCRIPTION,
    inputSchema: ASK_INPUT_SCHEMA,
    execute: async (args, context) => {
      const parsed = parseToolQuestion(args);
      if (!parsed.ok) return toolError(parsed.message);
      const toolCallId = context.toolCallId;
      try {
        return await ask({
          questions: parsed.value.questions,
          ...(parsed.value.title ? { title: parsed.value.title } : {}),
          ...(toolCallId ? { toolCallId } : {}),
        });
      } catch (error) {
        if (error instanceof QuestionRejected) return toolError(error.message);
        const message = error instanceof Error && error.message.trim() !== "" ? error.message : "The question failed";
        return toolError(message.slice(0, 400));
      }
    },
  };
}

function agentTool(runAgent: RunAgent): CustomTool {
  return delegateTool({
    description: AGENT_TOOL_DESCRIPTION,
    schema: AGENT_INPUT_SCHEMA,
    keys: ["agent", "prompt"],
    missing: "Pass agent and prompt.",
    run: ({ agent = "", prompt = "" }) => runAgent(agent, prompt),
    fail: (error) => toolFailure(error, "The agent was stopped", "The agent failed"),
  });
}

function repoTool(runRepo: RunRepo): CustomTool {
  return {
    description:
      "Send a message to one repo and wait until that agent finishes. " +
      "Pass repo: the folder name of a repo in this workspace, the same name New chat accepts after @. " +
      "Pass prompt: the message that chat receives. " +
      "Without branch, this continues that repo's existing chat, on its current checkout. " +
      "Pass branch when this task must not touch the user's checkout, or when another task is already using that repo: Mango makes or reuses a git worktree on that new branch, cut from the default branch. " +
      "The result is that agent's reply.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        repo: { type: "string", description: "Folder name of the repo, such as api." },
        prompt: { type: "string", description: "The message to send to that repo's chat." },
        branch: { type: "string", description: "Optional. A new branch name. When set, the work runs in a worktree." },
      },
      required: ["repo", "prompt"],
    },
    execute: async (args) => {
      const repo = typeof args.repo === "string" ? args.repo.trim() : "";
      const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
      const branch = typeof args.branch === "string" ? args.branch.trim() : "";
      if (repo === "" || prompt === "") return toolError("Pass repo and prompt.");
      try {
        return await runRepo(repo, prompt, branch === "" ? undefined : branch);
      } catch (error) {
        return toolFailure(error, "The repo chat was stopped", "The repo chat failed");
      }
    },
  };
}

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
      if (repos.length === 0 || repos.some((repo) => repo === "") || prompt === "") {
        return toolError("Pass repos (the folder names) and prompt.");
      }
      try {
        return await runGroup(repos, branch === "" ? null : branch, prompt);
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

function removeWorktreeTool(removeWorktree: RemoveWorktree): CustomTool {
  return delegateTool({
    description: REMOVE_WORKTREE_TOOL_DESCRIPTION,
    schema: REMOVE_WORKTREE_INPUT_SCHEMA,
    keys: ["worktree"],
    missing: "Pass worktree: the worktree id from the run_repo result.",
    run: ({ worktree = "" }) => removeWorktree(worktree),
    fail: (error) =>
      toolFailure(
        error,
        "The remove was stopped",
        "The worktree could not be removed",
      ),
  });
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

function delegateTool(options: {
  description: string;
  schema: { [key: string]: Json };
  keys: readonly string[];
  missing: string;
  run: (values: { [key: string]: string }) => Promise<string>;
  fail: (error: unknown) => ToolError;
}): CustomTool {
  return {
    description: options.description,
    inputSchema: options.schema,
    execute: async (args) => {
      const values: { [key: string]: string } = {};
      for (const key of options.keys) {
        const value = typeof args[key] === "string" ? args[key].trim() : "";
        if (value === "") return toolError(options.missing);
        values[key] = value;
      }
      try {
        return await options.run(values);
      } catch (error) {
        return options.fail(error);
      }
    },
  };
}

function toolFailure(error: unknown, stopped: string, failed: string): ToolError {
  if (error instanceof Cancelled) return toolError(stopped);
  const message = error instanceof Error && error.message.trim() !== "" ? error.message : failed;
  return toolError(message.slice(0, 400));
}

function toolError(text: string): ToolError {
  return { content: [{ type: "text", text }], isError: true };
}
