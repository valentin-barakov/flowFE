// The answer to every permission question Claude Code asks in plan mode: read-only tools, Mango's own tools, and shell
// commands that only read run, ExitPlanMode becomes the plan card, the rest is refused. Agent mode does not use it
// (claude-options.ts).
import type { CanUseTool } from "@anthropic-ai/claude-agent-sdk";
import { PLAN_TEXT_MAX } from "../../../../shared/ipc.js";
import type { AgentStreamEvent } from "../types.js";
import { isReadOnlyCommand, type RunFolders } from "./claude-read-only.js";
import { FLOW_PREFIX } from "./claude-tool-names.js";

/**
 * `Skill` is left out on purpose. Claude Code asks about a skill only when the skill brings its own allowed tools or
 * hooks, and those could then run commands in plan mode.
 */
const READ_ONLY = new Set([
  "Read",
  "Grep",
  "Glob",
  "LS",
  "NotebookRead",
  "WebFetch",
  "WebSearch",
  "ToolSearch",
  "TodoWrite",
  "TaskCreate",
  "TaskGet",
  "TaskList",
  "TaskUpdate",
  "Agent",
  "Task",
]);

export const PLAN_STOPPED = "The plan is shown to the user. Stop now and wait for their reply.";

/** Says what does run, so the model does not retry a pipeline or a search. */
const PLAN_SHELL =
  "Plan mode: the shell runs only one plain reading command at a time, such as ls, cat, or git status, with no pipes, redirects, chaining, or globs. " +
  "cd is refused too. git -C <folder> status works when <folder> is a folder this chat works in, itself and not one inside it, in quotes if its path has a space. " +
  "Use the Read, Grep, and Glob tools for the rest. Write the plan, then call ExitPlanMode.";

/** A Bash call plan mode lets through. In the background or outside the sandbox is more than reading. */
function onlyReads(input: Record<string, unknown>, folders: RunFolders | undefined): boolean {
  return !input.run_in_background && !input.dangerouslyDisableSandbox && typeof input.command === "string" && isReadOnlyCommand(input.command, folders);
}

export type PermissionGate = {
  canUseTool: CanUseTool;
  /** The plan card was sent, so the run is finished even though the tool call was refused. */
  planShown(): boolean;
};

export function createPermissionGate(options: {
  onEvent: (event: AgentStreamEvent) => void;
  /** The text of the last message the main agent wrote that had text. The plan when ExitPlanMode carries none. */
  lastMessage: () => string;
  /** Everything the main agent has written in this run. The plan when neither of the above has text. */
  runText: () => string;
  /** The run's folders, which `git -C` may name. Without them the gate refuses `-C`. */
  folders?: RunFolders;
}): PermissionGate {
  let shown = false;

  const canUseTool: CanUseTool = async (toolName, input, context) => {
    if (toolName === "ExitPlanMode") {
      // The 0.3.358 types give ExitPlanMode no `plan` field, but it carried one in spike S4 (run on 0.3.353). The other
      // two are a fallback: the last message with text, then everything the agent wrote in this run.
      const fromInput = typeof input.plan === "string" ? input.plan.trim() : "";
      const fromMessage = options.lastMessage().trim();
      const text = fromInput !== "" ? fromInput : fromMessage !== "" ? fromMessage : options.runText().trim();
      const over = text.length > PLAN_TEXT_MAX;
      shown = true;
      options.onEvent({
        type: "tool",
        toolCallId: context.toolUseID,
        name: "create_plan",
        status: "ok",
        summary: "Plan",
        ...(text === "" ? {} : { plan: over ? text.slice(0, PLAN_TEXT_MAX) : text }),
        ...(over ? { truncated: true } : {}),
      });
      return { behavior: "deny", message: PLAN_STOPPED, interrupt: true };
    }
    if (READ_ONLY.has(toolName) || toolName.startsWith(FLOW_PREFIX) || (toolName === "Bash" && onlyReads(input, options.folders))) {
      return { behavior: "allow", updatedInput: input };
    }
    if (toolName === "Bash") return { behavior: "deny", message: PLAN_SHELL };
    return { behavior: "deny", message: "Plan mode: do not change files or run commands that can change something. Write the plan, then call ExitPlanMode." };
  };

  return { canUseTool, planShown: () => shown };
}
