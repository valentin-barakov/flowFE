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
export type RunRepo = (repo: string, prompt: string) => Promise<string>;
export type RunAgent = (agent: string, prompt: string) => Promise<string>;
export type Propose = (draft: InstructionDraft) => void;
/**
 * What a chat may delegate to. A missing member means the chat does not get that tool.
 * `propose` makes it a builder chat: it gets only the question tool and `propose_instruction`.
 */
export type Delegates = { runRepo?: RunRepo; runAgent?: RunAgent; propose?: Propose };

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
  return delegateTool({
    description: REPO_TOOL_DESCRIPTION,
    schema: REPO_INPUT_SCHEMA,
    keys: ["repo", "prompt"],
    missing: "Pass repo and prompt.",
    run: ({ repo = "", prompt = "" }) => runRepo(repo, prompt),
    fail: (error) => toolFailure(error, "The repo chat was stopped", "The repo chat failed"),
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
