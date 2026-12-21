// remove_worktree, remove_group, clear_repo_chat: the clean-up tools of a custom agent chat.
import { delegateTool } from "./delegate-tool.js";
import { toolFailure } from "./errors.js";
import type {
  ClearRepoChat,
  CustomTool,
  Json,
  RemoveGroup,
  RemoveWorktree,
} from "./types.js";

const REMOVE_WORKTREE_TOOL_DESCRIPTION =
  "Remove a single worktree chat that run_repo made with a branch: its checkout and its row. " +
  "Pass worktree: the worktree id from the run_repo result, such as wt_1a2b3c4d. " +
  "It is refused while the chat is running and while the checkout has uncommitted changes, and then nothing is removed. " +
  "The branch and its commits stay. Remove a worktree only when the user or your instructions say to clean up.";

const REMOVE_WORKTREE_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    worktree: {
      type: "string",
      description: "The worktree id from the run_repo result.",
    },
  },
  required: ["worktree"],
};

const REMOVE_GROUP_TOOL_DESCRIPTION =
  "Remove a group chat that run_group made: its worktree copies and its row. " +
  "Pass group: the group id from the run_group result, such as wt_1a2b3c4d. " +
  "It is refused while the group agent is running and while any repo copy has uncommitted changes, and then nothing is removed. " +
  "The branches and their commits stay in each repo, and the repos themselves are untouched. " +
  "Remove a group only when the user or your instructions say to clean up. Otherwise leave it for the user to review.";

const REMOVE_GROUP_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    group: {
      type: "string",
      description: "The group id from the run_group result.",
    },
  },
  required: ["group"],
};

const CLEAR_REPO_TOOL_DESCRIPTION =
  "Erase one repo chat's whole conversation and take its row off the left menu, so the next run_repo starts fresh. " +
  "Pass repo: the folder name of a repo that an agent chat sent work to with run_repo. " +
  "This deletes every message in that chat, including messages the user wrote. The repo, its files, and its branches are not touched. " +
  "It is refused while that chat is running. Use it only when the user or your instructions say to.";

const CLEAR_REPO_INPUT_SCHEMA: { [key: string]: Json } = {
  type: "object",
  additionalProperties: false,
  properties: {
    repo: {
      type: "string",
      description: "Folder name of the repo, such as api.",
    },
  },
  required: ["repo"],
};

export function removeWorktreeTool(removeWorktree: RemoveWorktree): CustomTool {
  return delegateTool({
    description: REMOVE_WORKTREE_TOOL_DESCRIPTION,
    schema: REMOVE_WORKTREE_INPUT_SCHEMA,
    keys: ["worktree"],
    missing: "Pass worktree: the worktree id from the run_repo result.",
    run: ({ worktree = "" }) => removeWorktree(worktree),
    fail: (error) =>
      toolFailure(
        error,
        "The remove was stopped",
        "The worktree could not be removed",
      ),
  });
}

export function removeGroupTool(removeGroup: RemoveGroup): CustomTool {
  return delegateTool({
    description: REMOVE_GROUP_TOOL_DESCRIPTION,
    schema: REMOVE_GROUP_INPUT_SCHEMA,
    keys: ["group"],
    missing: "Pass group: the group id from the run_group result.",
    run: ({ group = "" }) => removeGroup(group),
    fail: (error) =>
      toolFailure(
        error,
        "The remove was stopped",
        "The group could not be removed",
      ),
  });
}

export function clearRepoTool(clearRepo: ClearRepoChat): CustomTool {
  return delegateTool({
    description: CLEAR_REPO_TOOL_DESCRIPTION,
    schema: CLEAR_REPO_INPUT_SCHEMA,
    keys: ["repo"],
    missing: "Pass repo: the folder name of the repo.",
    run: ({ repo = "" }) => clearRepo(repo),
    fail: (error) =>
      toolFailure(
        error,
        "The clear was stopped",
        "The repo chat could not be cleared",
      ),
  });
}
