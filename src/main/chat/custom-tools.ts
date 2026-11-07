// The chat agent's custom tools. The SDK exposes this map as the MCP server custom-user-tools.
// No @cursor/sdk import. Add a tool by putting another entry in customTools.
import type { SideRole } from "../../shared/ipc.js";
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

export function customTools(ask: AskUser, runSide: RunSideAgent): Record<string, CustomTool> {
  return {
    ask_user_question: questionTool(ask),
    run_review: sideTool("review", runSide),
    run_architect: sideTool("architect", runSide),
  };
}

function sideTool(role: SideRole, runSide: RunSideAgent): CustomTool {
  const name = role === "review" ? "reviewer" : "architect";
  return {
    description:
      `Run the ${name} as its own agent on ${SONNET_MODEL} and wait. ` +
      "Pass prompt: the filled template for that role. The result is the agent's report. " +
      "Do not launch a Task for this role.",
    inputSchema: SIDE_INPUT_SCHEMA,
    execute: async (args) => {
      const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
      if (prompt === "") return toolError("Pass prompt: the filled template as one string.");
      try {
        return await runSide(role, prompt);
      } catch (error) {
        if (error instanceof Cancelled) return toolError(`The ${name} was stopped`);
        if (error instanceof AgentCallError) return toolError(error.message);
        return toolError(`The ${name} failed`);
      }
    },
  };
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

function toolError(text: string): ToolError {
  return { content: [{ type: "text", text }], isError: true };
}
