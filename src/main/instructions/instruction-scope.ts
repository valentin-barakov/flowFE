// Which folder a rules or skills command uses, and which chats a workspace write refreshes.
import type { InstructionScope } from "../../shared/instruction-draft.js";
import type { SessionManager } from "../chat/session-manager.js";
import type { RulesSkills } from "./rules-skills-service.js";

/** The folder a rules or skills command works in: the repo, or the workspace folder every repo shares. */
export function instructionRoot(
  manager: Pick<SessionManager, "workspace" | "repoPath">,
  repo: string,
  scope: InstructionScope | undefined,
): string {
  return scope === "workspace" ? manager.workspace().root : manager.repoPath(repo);
}

/** A workspace file reaches every repo chat. Mark each repo and worktree so its next message starts a new agent. */
export function markWorkspaceDirty(
  manager: Pick<SessionManager, "repos" | "repoPath">,
  files: Pick<RulesSkills, "markDirty">,
  scope: InstructionScope | undefined,
): void {
  if (scope !== "workspace") return;
  const folders: string[] = [];
  for (const row of manager.repos()) {
    if (row.agent === true) continue;
    try {
      folders.push(manager.repoPath(row.name));
    } catch {
      // A repo that vanished has no chat to refresh.
    }
  }
  files.markDirty(folders);
}
