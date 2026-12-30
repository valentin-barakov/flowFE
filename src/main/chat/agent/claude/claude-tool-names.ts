// Claude Code names its built-in tools in CamelCase and Mango's own tools mcp__flow__<name>.
// The window and tool-summary.ts know the lowercase names the Cursor SDK uses, so each Claude tool is renamed once, here.
// A tool event's `name` is the name the window knows (agent/types.ts). normalizeToolName is the one
// spelling for comparing names, so the flow tools go through it too.
import { normalizeToolName } from "../../../../shared/tool-name.js";

/** The MCP server that carries ask_user_question, run_review, run_repo and the other custom tools. */
export const FLOW_SERVER = "flow";
export const FLOW_PREFIX = `mcp__${FLOW_SERVER}__`;

const BUILT_IN: Record<string, string> = {
  Bash: "shell",
  Read: "read",
  Edit: "edit",
  MultiEdit: "edit",
  Write: "write",
  NotebookEdit: "edit",
  Grep: "grep",
  Glob: "glob",
  LS: "ls",
  Agent: "task",
  Task: "task",
  WebFetch: "web_fetch",
  WebSearch: "web_search",
  TodoWrite: "todos",
  // The task-list tools that replace TodoWrite. They are not subagents, so they are not `task`.
  TaskCreate: "todos",
  TaskGet: "todos",
  TaskList: "todos",
  TaskUpdate: "todos",
  ExitPlanMode: "create_plan",
};

export function mangoToolName(name: string): string {
  if (name.startsWith(FLOW_PREFIX)) return normalizeToolName(name.slice(FLOW_PREFIX.length));
  const mapped = BUILT_IN[name];
  if (mapped !== undefined) return mapped;
  return name.trim() === "" ? "tool" : name;
}
