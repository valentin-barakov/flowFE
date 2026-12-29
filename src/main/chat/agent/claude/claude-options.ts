// Every option of one Claude Code run, built in one place.
import type { CanUseTool, Options } from "@anthropic-ai/claude-agent-sdk";
import type { AgentMode } from "../../../../shared/ipc.js";
import { toMcpServer } from "./claude-tools.js";
import { claudeBinaryPath } from "./claude-binary.js";
import { claudeEnv, LOGIN_SETTINGS } from "./claude-env.js";
import { FLOW_SERVER } from "./claude-tool-names.js";
import type { CustomTool } from "../../tools/types.js";

/**
 * Every built-in tool a builder chat has. It only reads. `tools` does not touch MCP servers, so the question and
 * propose tools of the flow server still work.
 */
export const BUILDER_TOOLS = ["Read", "Grep", "Glob", "WebFetch", "WebSearch"];

/** Turned on by name. They only read, so approving them in advance is safe in plan mode too. */
export const SEARCH_TOOLS = ["Grep", "Glob"];

/** Built-in tools that Mango replaces, or that need a process that lives longer than one send. */
export const ALWAYS_DENIED = [
  // ask_user_question is the question tool the window renders.
  "AskUserQuestion",
  // The user picks the mode in the header.
  "EnterPlanMode",
  // These run in the background or later. The process ends with the send, so their work would be lost.
  "Monitor",
  "Workflow",
  "CronCreate",
  "ScheduleWakeup",
  // It moves the session to another folder. Mango has its own worktrees.
  "EnterWorktree",
];

/**
 * What plan mode always asks the gate about. An allow rule in the user's or the repo's settings would approve these
 * before the gate sees them, and an ask rule wins over it. `mcp__*` is every tool of every MCP server, Mango's own
 * included: the gate allows those by name. Edit and Write are not here: Claude Code asks about them in plan mode in
 * spite of an allow rule. Nor is Skill: the gate refuses it, so no skill would load in plan mode.
 */
export const PLAN_ASK = ["Bash", "PowerShell", "mcp__*", "Artifact", "RemoteTrigger"];

export const TOOL_HINT =
  "Mango adds tools on the MCP server flow, so their full names start with mcp__flow__ (for example mcp__flow__ask_user_question). " +
  "When a note says to call ask_user_question, run_review, run_architect, run_repo, run_group, remove_worktree, remove_group, clear_repo_chat, ask_agent or propose_instruction, call the tool with that name on that server. " +
  "The built-in AskUserQuestion tool is turned off.";

export type ClaudeSession = { kind: "new"; id: string } | { kind: "resume"; id: string };

export type ClaudeRun = {
  modelId: string;
  cwd: string;
  dirs: readonly string[];
  mode: AgentMode;
  session: ClaudeSession;
  abort: AbortController;
  tools: Record<string, CustomTool>;
  /** A builder chat: of the built-in tools, only BUILDER_TOOLS. */
  builder: boolean;
  /** Used in plan mode only. */
  canUseTool: CanUseTool;
  onStderr?: (text: string) => void;
};

export function claudeOptions(run: ClaudeRun): Options {
  const binary = claudeBinaryPath();
  return {
    model: run.modelId,
    cwd: run.cwd,
    ...(run.dirs.length === 0 ? {} : { additionalDirectories: [...run.dirs] }),
    abortController: run.abort,
    env: claudeEnv(),
    // Same sources as the Cursor agent: the project's files, then the user's. Never omit this option: omitted means
    // every source, including `local`, and project and user settings can run hooks (see Open Questions).
    settingSources: ["project", "user"],
    settingsDelivery: "initialize",
    systemPrompt: { type: "preset", preset: "claude_code", append: TOOL_HINT },
    includePartialMessages: true,
    ...modeOptions(run),
    disallowedTools: ALWAYS_DENIED,
    // A builder chat gets a short list. Any other chat gets every built-in tool, and Grep and Glob on top: on a Mac
    // Claude Code leaves those two out unless they are named here, and a Cursor chat shows them as their own rows.
    ...(run.builder ? { tools: BUILDER_TOOLS } : { allowedTools: SEARCH_TOOLS }),
    mcpServers: { [FLOW_SERVER]: toMcpServer(FLOW_SERVER, run.tools) },
    ...(binary === undefined ? {} : { pathToClaudeCodeExecutable: binary }),
    ...(run.session.kind === "resume" ? { resume: run.session.id } : { sessionId: run.session.id }),
    ...(run.onStderr === undefined ? {} : { stderr: run.onStderr }),
  };
}

function modeOptions(run: ClaudeRun): Partial<Options> {
  if (run.mode !== "plan") {
    // No canUseTool here. What bypassPermissions does not approve (a removal of a critical path, an ask rule in the
    // user's settings) is then denied by Claude Code. A callback that allows everything would approve it.
    return { permissionMode: "bypassPermissions", allowDangerouslySkipPermissions: true, settings: LOGIN_SETTINGS };
  }
  return {
    permissionMode: "plan",
    // No planModeInstructions: with the default workflow ExitPlanMode carries the plan. With our own text it came empty (spike S4).
    canUseTool: run.canUseTool,
    // On by default: a classifier would then approve shell commands in plan mode and the gate would never see them.
    settings: { ...LOGIN_SETTINGS, useAutoModeDuringPlan: false, permissions: { ask: PLAN_ASK } },
  };
}

export function sameDirs(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((dir, index) => dir === b[index]);
}
