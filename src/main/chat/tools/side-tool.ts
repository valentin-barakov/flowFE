// run_review and run_architect: a second agent that runs one prompt and returns its report.
import { AgentCallError, Cancelled } from "../agent/errors.js";
import type { SideRole } from "../../../shared/ipc.js";
import { delegateTool } from "./delegate-tool.js";
import { toolError } from "./errors.js";
import type { CustomTool, Json, RunSideAgent } from "./types.js";

const SIDE_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    prompt: {
      type: "string",
      description:
        "The filled role prompt. The tool result is that agent's whole reply.",
    },
  },
  required: ["prompt"],
};

export function sideTool(
  role: SideRole,
  runSide: RunSideAgent,
  sideModel: string,
): CustomTool {
  const name = role === "review" ? "reviewer" : "architect";
  return delegateTool({
    description:
      `Run the ${name} as its own agent on ${sideModel} and wait. ` +
      "Pass prompt: the filled template for that role. The result is the agent's report. " +
      "Do not launch a subagent for this role with the Task or Agent tool.",
    schema: SIDE_INPUT_SCHEMA,
    keys: ["prompt"],
    missing: "Pass prompt: the filled template as one string.",
    run: ({ prompt = "" }) => runSide(role, prompt),
    fail(error) {
      if (error instanceof Cancelled)
        return toolError(`The ${name} was stopped`);
      if (error instanceof AgentCallError) return toolError(error.message);
      return toolError(`The ${name} failed`);
    },
  });
}
