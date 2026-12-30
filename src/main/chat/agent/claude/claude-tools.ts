// Exposes the neutral custom tools to Claude Code as one in-process MCP server.
import { createSdkMcpServer, tool, type McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { CustomTool, Json } from "../../tools/types.js";

/**
 * A question or a delegated chat can wait for minutes. The SDK has no short limit of its own, but MCP_TOOL_TIMEOUT in
 * the user's shell or settings would set one. This value wins over it.
 */
const CALL_TIMEOUT_MS = 24 * 60 * 60 * 1000;

export function toMcpServer(name: string, tools: Record<string, CustomTool>): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name,
    version: "1.0.0",
    timeout: CALL_TIMEOUT_MS,
    // Without this, tool search hides the schemas and the model has to look for ask_user_question before it can call it.
    alwaysLoad: true,
    tools: Object.entries(tools).map(([toolName, custom]) =>
      tool(toolName, custom.description, shapeOf(custom.inputSchema), async (args) => {
        const result = await custom.execute(args as { [key: string]: Json }, {});
        return typeof result === "string" ? { content: [{ type: "text" as const, text: result }] } : result;
      }),
    ),
  });
}

/** The raw Zod shape `tool()` wants, from the JSON Schema a CustomTool carries. */
export function shapeOf(schema: { [key: string]: Json }): Record<string, z.ZodType> {
  const properties = isRecord(schema.properties) ? schema.properties : {};
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((item): item is string => typeof item === "string") : []);
  const shape: Record<string, z.ZodType> = {};
  for (const [key, value] of Object.entries(properties)) {
    const field = fieldOf(value);
    shape[key] = required.has(key) ? field : field.optional();
  }
  return shape;
}

// z.fromJSONSchema is marked experimental in Zod 4. A property it cannot read becomes `unknown`:
// every tool validates its own arguments in `execute`, so the model still gets the exact error text.
function fieldOf(schema: Json): z.ZodType {
  try {
    return z.fromJSONSchema(schema as Parameters<typeof z.fromJSONSchema>[0]);
  } catch {
    return z.unknown();
  }
}

function isRecord(value: Json | undefined): value is { [key: string]: Json } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
