// Cleanup scan and bulk cleanup: a worktree with no changes and no commits ahead of its base.
import { commitsAhead, hasChanges } from "../../git/worktrees.js";
import type { WorktreeRecord } from "../../store/worktree-store.js";
import type { ManagerState } from "./context.js";
import type { RepoListApi } from "./repo-list.js";
import type { ResolveApi } from "./resolve.js";
import type { WorktreeOpsApi } from "./worktree-ops.js";

export type CleanupApi = {
  cleanupScan(): Promise<{
    candidates: { id: string; label: string; hasHistory: boolean }[];
  }>;
  isUnchanged(record: WorktreeRecord): Promise<boolean>;
  cleanup(
    ids: string[],
  ): Promise<{ removed: string[]; kept: { id: string; reason: string }[] }>;
};

export function createCleanupOps(
  state: ManagerState,
  deps: { resolve: ResolveApi; repoList: RepoListApi; worktreeOps: WorktreeOpsApi },
): CleanupApi {
  const { worktrees, sessions } = state;
  const { resolve, repoList, worktreeOps } = deps;

  async function cleanupScan(): Promise<{
    candidates: { id: string; label: string; hasHistory: boolean }[];
  }> {
    const listed = repoList.repos();
    const candidates: { id: string; label: string; hasHistory: boolean }[] = [];
    for (const record of worktrees.list()) {
      if (record.inPlace === true) continue;
      const row = listed.find((item) => item.name === record.id);
      if (row === undefined) continue;
      if (sessions.get(record.id)?.isBusy()) continue;
      try {
        if (!(await isUnchanged(record))) continue;
      } catch {
        continue;
      }
      candidates.push({
        id: record.id,
        label: row.label,
        hasHistory: row.hasHistory,
      });
    }
    return { candidates };
  }

  async function isUnchanged(record: WorktreeRecord): Promise<boolean> {
    if (record.members !== undefined) {
      for (const member of record.members) {
        if (!resolve.isDirectory(member.path)) return false;
        if (await hasChanges(member.path)) return false;
        if (member.base === undefined) return false;
        if ((await commitsAhead(member.path, `origin/${member.base}`)) !== 0)
          return false;
      }
      return true;
    }
    if (!resolve.isDirectory(record.path)) return false;
    if (await hasChanges(record.path)) return false;
    if (record.base === undefined) return false;
    return (await commitsAhead(record.path, `origin/${record.base}`)) === 0;
  }

  async function cleanup(
    ids: string[],
  ): Promise<{ removed: string[]; kept: { id: string; reason: string }[] }> {
    const removed: string[] = [];
    const kept: { id: string; reason: string }[] = [];
    for (const id of ids) {
      const record = worktrees.get(id);
      if (record === null || record.inPlace === true) {
        kept.push({
          id,
          reason: "That chat is not a worktree that can be cleaned up.",
        });
        continue;
      }
      try {
        if (sessions.get(id)?.isBusy()) {
          kept.push({ id, reason: "Wait for the current message to finish" });
          continue;
        }
        if (!(await isUnchanged(record))) {
          kept.push({
            id,
            reason: "This worktree has uncommitted changes or new commits.",
          });
          continue;
        }
        await worktreeOps.removeWorktree(id);
        removed.push(id);
      } catch (error) {
        kept.push({ id, reason: resolve.asSession(error).message });
      }
    }
    return { removed, kept };
  }

  return { cleanupScan, isUnchanged, cleanup };
}
