// What a tool is, and what a chat may delegate to. No SDK import.
import type { SideRole } from "../../../shared/ipc.js";
import type { InstructionDraft } from "../../../shared/instruction-draft.js";

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json }
  | Json[];

export type ToolError = {
  content: [{ type: "text"; text: string }];
  isError: true;
};

export type CustomTool = {
  description: string;
  inputSchema: { [key: string]: Json };
  execute: (
    args: { [key: string]: Json },
    context: { toolCallId?: string },
  ) => Promise<ToolError | string>;
};

export type RunSideAgent = (role: SideRole, prompt: string) => Promise<string>;
export type RunRepo = (
  repo: string,
  prompt: string,
  branch?: string,
) => Promise<string>;
export type RunGroup = (
  repos: string[],
  branch: string | null,
  prompt: string,
) => Promise<string>;
export type RemoveWorktree = (worktree: string) => Promise<string>;
export type RemoveGroup = (group: string) => Promise<string>;
export type ClearRepoChat = (repo: string) => Promise<string>;
export type RunAgent = (agent: string, prompt: string) => Promise<string>;
export type Propose = (draft: InstructionDraft) => void;

/**
 * What a chat may delegate to. A missing member means the chat does not get that tool.
 * `propose` makes it a builder chat: it gets only the question tool and `propose_instruction`.
 */
export type Delegates = {
  runRepo?: RunRepo;
  runGroup?: RunGroup;
  removeWorktree?: RemoveWorktree;
  removeGroup?: RemoveGroup;
  clearRepo?: ClearRepoChat;
  runAgent?: RunAgent;
  propose?: Propose;
};
