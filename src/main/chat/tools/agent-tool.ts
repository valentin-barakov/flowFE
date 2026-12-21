// ask_agent: opens a new chat of a custom agent, sends one message, and waits for its reply.
import { delegateTool } from "./delegate-tool.js";
import { toolFailure } from "./errors.js";
import type { CustomTool, Json, RunAgent } from "./types.js";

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

export function agentTool(runAgent: RunAgent): CustomTool {
  return delegateTool({
    description: AGENT_TOOL_DESCRIPTION,
    schema: AGENT_INPUT_SCHEMA,
    keys: ["agent", "prompt"],
    missing: "Pass agent and prompt.",
    run: ({ agent = "", prompt = "" }) => runAgent(agent, prompt),
    fail: (error) =>
      toolFailure(error, "The agent was stopped", "The agent failed"),
  });
}
