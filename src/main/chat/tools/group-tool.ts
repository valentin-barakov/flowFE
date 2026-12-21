// run_group: starts one chat on several repos and waits for its reply.
import { toolError, toolFailure } from "./errors.js";
import type { CustomTool, Json, RunGroup } from "./types.js";

const GROUP_TOOL_DESCRIPTION =
  "Start one chat on several repos at once and wait until its agent finishes. " +
  "Without branch, the chat edits the current checkouts. " +
  "With branch, it makes a worktree group as today: Mango makes a git worktree of each repo on a new branch, cut from that repo's latest default branch, so the user's own checkouts are not touched. " +
  "Pass repos: two to eight folder names of repos in this workspace, the same names New chat accepts after @. " +
  "Pass prompt: the whole task. The group agent does not see this conversation, so put everything it needs in the message. " +
  "The result starts with the group id, such as wt_1a2b3c4d, then the group agent's reply. Each call makes a new group. It stays in the left menu until it is removed.";

const GROUP_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    repos: {
      type: "array",
      items: { type: "string" },
      description: "Folder names of two to eight repos, such as api and web.",
    },
    branch: {
      type: "string",
      description: "Optional. A new branch name. When set, the work runs in a worktree group.",
    },
    prompt: {
      type: "string",
      description: "The whole task for the group agent.",
    },
  },
  required: ["repos", "prompt"],
};

export function groupTool(runGroup: RunGroup): CustomTool {
  return {
    description: GROUP_TOOL_DESCRIPTION,
    inputSchema: GROUP_INPUT_SCHEMA,
    execute: async (args) => {
      // The SDK does not apply inputSchema, so every field is checked here.
      const repos = Array.isArray(args.repos)
        ? args.repos.map((item) =>
            typeof item === "string" ? item.trim() : "",
          )
        : [];
      const branch = typeof args.branch === "string" ? args.branch.trim() : "";
      const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
      if (repos.length === 0 || repos.some((repo) => repo === "") || prompt === "") {
        return toolError("Pass repos (the folder names) and prompt.");
      }
      try {
        return await runGroup(repos, branch === "" ? null : branch, prompt);
      } catch (error) {
        return toolFailure(
          error,
          "The group chat was stopped",
          "The group chat failed",
        );
      }
    },
  };
}
