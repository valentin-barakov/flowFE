// A tool that takes a few required strings, runs one async function, and reports failures as text.
import { toolError } from "./errors.js";
import type { CustomTool, Json, ToolError } from "./types.js";

export function delegateTool(options: {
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
