// The chat agent's custom tools. A provider exposes this map to its SDK as one MCP server.
// No SDK import. Add a tool by putting another entry here and a file next to it.
import {
  PROVIDER_CAPABILITIES,
  type ProviderCapabilities,
} from "../../../shared/providers.js";
import type { AskUser } from "../../../shared/questions.js";
import { agentTool } from "./agent-tool.js";
import { groupTool } from "./group-tool.js";
import { proposeTool } from "./propose-tool.js";
import { questionTool } from "./question-tool.js";
import { repoTool } from "./repo-tool.js";
import { sideTool } from "./side-tool.js";
import type { CustomTool, Delegates, RunSideAgent } from "./types.js";
import {
  clearRepoTool,
  removeGroupTool,
  removeWorktreeTool,
} from "./worktree-tools.js";

export function customTools(
  ask: AskUser,
  runSide: RunSideAgent,
  delegates: Delegates = {},
  sideModel: string,
  capabilities: ProviderCapabilities = PROVIDER_CAPABILITIES.cursor,
): Record<string, CustomTool> {
  // A builder chat only asks and proposes. It gets no side agent, because the architect can edit files.
  if (delegates.propose !== undefined) {
    return {
      ask_user_question: questionTool(ask),
      propose_instruction: proposeTool(delegates.propose),
    };
  }
  return {
    ask_user_question: questionTool(ask),
    ...(capabilities.sideAgent
      ? {
          run_review: sideTool("review", runSide, sideModel),
          run_architect: sideTool("architect", runSide, sideModel),
        }
      : {}),
    ...(delegates.runRepo === undefined
      ? {}
      : { run_repo: repoTool(delegates.runRepo) }),
    ...(delegates.runGroup === undefined
      ? {}
      : { run_group: groupTool(delegates.runGroup) }),
    ...(delegates.removeWorktree === undefined
      ? {}
      : { remove_worktree: removeWorktreeTool(delegates.removeWorktree) }),
    ...(delegates.removeGroup === undefined
      ? {}
      : { remove_group: removeGroupTool(delegates.removeGroup) }),
    ...(delegates.clearRepo === undefined
      ? {}
      : { clear_repo_chat: clearRepoTool(delegates.clearRepo) }),
    ...(delegates.runAgent === undefined
      ? {}
      : { ask_agent: agentTool(delegates.runAgent) }),
  };
}
