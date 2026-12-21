// run_repo: sends one message to a repo's chat and waits for the reply.
import { toolError, toolFailure } from "./errors.js";
import type { CustomTool, RunRepo } from "./types.js";

export function repoTool(runRepo: RunRepo): CustomTool {
  return {
    description:
      "Send a message to one repo and wait until that agent finishes. " +
      "Pass repo: the folder name of a repo in this workspace, the same name New chat accepts after @. " +
      "Pass prompt: the message that chat receives. " +
      "Without branch, this continues that repo's existing chat, on its current checkout. " +
      "Pass branch when this task must not touch the user's checkout, or when another task is already using that repo: Mango makes or reuses a git worktree on that new branch, cut from the default branch. " +
      "The result is that agent's reply.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        repo: {
          type: "string",
          description: "Folder name of the repo, such as api.",
        },
        prompt: {
          type: "string",
          description: "The message to send to that repo's chat.",
        },
        branch: {
          type: "string",
          description:
            "Optional. A new branch name. When set, the work runs in a worktree.",
        },
      },
      required: ["repo", "prompt"],
    },
    execute: async (args) => {
      const repo = typeof args.repo === "string" ? args.repo.trim() : "";
      const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
      const branch = typeof args.branch === "string" ? args.branch.trim() : "";
      if (repo === "" || prompt === "")
        return toolError("Pass repo and prompt.");
      try {
        return await runRepo(repo, prompt, branch === "" ? undefined : branch);
      } catch (error) {
        return toolFailure(
          error,
          "The repo chat was stopped",
          "The repo chat failed",
        );
      }
    },
  };
}
