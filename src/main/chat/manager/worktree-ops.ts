// A single worktree chat's lifecycle: branches, add (cut or reuse), and remove.
import { mkdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { isWorktreeId } from "../../../shared/ipc.js";
import { SessionError } from "../session/session-error.js";
import {
  createCheckout,
  createFromDefaultOrHead,
  deleteCheckout,
  listLocalBranches,
} from "../../git/worktrees.js";
import type { WorktreeRecord } from "../../store/worktree-store.js";
import { EMPTY_CHAT, isGroup } from "./types.js";
import type { ManagerState } from "./context.js";
import type { GroupOpsApi } from "./group-ops.js";
import type { LiveSessionsApi } from "./live-sessions.js";
import type { ResolveApi } from "./resolve.js";

export type WorktreeOpsApi = {
  branches(name: string): Promise<{
    head: string | null;
    branches: { name: string; checkedOut: boolean }[];
  }>;
  addWorktree(
    name: string,
    branch: string,
    create: boolean,
    options?: {
      base?: "head" | "default";
      reuse?: boolean;
      fromAgent?: boolean;
    },
  ): Promise<{ name: string; label: string }>;
  removeWorktree(name: string): Promise<void>;
};

export function createWorktreeOps(
  state: ManagerState,
  deps: { resolve: ResolveApi; live: LiveSessionsApi; groups: GroupOpsApi },
): WorktreeOpsApi {
  const { store, worktrees, sessions, removing, flags } = state;
  const { resolve, live, groups } = deps;

  async function branches(name: string): Promise<{
    head: string | null;
    branches: { name: string; checkedOut: boolean }[];
  }> {
    const parent = resolve.parentOf(name);
    try {
      return await listLocalBranches(parent.path);
    } catch (error) {
      throw resolve.asSession(error);
    }
  }

  async function addWorktree(
    name: string,
    branch: string,
    create: boolean,
    options: {
      base?: "head" | "default";
      reuse?: boolean;
      fromAgent?: boolean;
    } = {},
  ): Promise<{ name: string; label: string }> {
    if (flags.shuttingDown)
      throw new SessionError("not_ready", "The app is closing", false);
    const parent = resolve.parentOf(name);
    const scanned = store.listRepos(resolve.chosenFolder());
    if (options.reuse === true) {
      const existing = worktrees
        .list()
        .find(
          (record) =>
            record.members === undefined &&
            record.parentPath === parent.path &&
            record.branch === branch &&
            (options.fromAgent !== true || record.fromAgent === true),
        );
      if (existing !== undefined && resolve.isDirectory(existing.path)) {
        return {
          name: existing.id,
          label: resolve.worktreeLabel(parent, branch, scanned.length > 1),
        };
      }
      if (existing !== undefined) worktrees.remove(existing.id);
    }
    const id = resolve.freshId();
    const dest = path.join(worktrees.dir(), id);
    mkdirSync(path.dirname(dest), { recursive: true });
    let cutFrom: string | null = null;
    try {
      if (options.base === "default" && create) {
        cutFrom = await createFromDefaultOrHead({
          repoPath: parent.path,
          branch,
          dest,
        });
      } else {
        await createCheckout({ repoPath: parent.path, branch, create, dest });
      }
    } catch (error) {
      throw resolve.asSession(error);
    }
    let real: string;
    try {
      real = realpathSync(dest);
    } catch (error) {
      await deleteCheckout(parent.path, dest, undefined, worktrees.dir()).catch(
        () => undefined,
      );
      throw resolve.asSession(error);
    }
    const record: WorktreeRecord = {
      id,
      parentName: parent.name,
      parentPath: parent.path,
      branch,
      path: real,
      ...(cutFrom === null ? {} : { base: cutFrom }),
      ...(options.fromAgent === true ? { fromAgent: true as const } : {}),
    };
    try {
      worktrees.add(record);
    } catch (error) {
      await deleteCheckout(parent.path, real, undefined, worktrees.dir()).catch(
        () => undefined,
      );
      throw resolve.asSession(error);
    }
    return {
      name: id,
      label: resolve.worktreeLabel(parent, branch, scanned.length > 1),
    };
  }

  async function removeWorktree(name: string): Promise<void> {
    if (!isWorktreeId(name))
      throw new SessionError(
        "not_found",
        "That chat is not a worktree.",
        false,
      );
    const record = worktrees.get(name);
    if (record === null)
      throw new SessionError("not_found", "Unknown repo", false);
    if (removing.has(name))
      throw new SessionError(
        "conflict",
        "That worktree is already being removed.",
        false,
      );
    removing.add(name);
    try {
      if (isGroup(record)) {
        await groups.removeGroup(record);
        return;
      }
      const parent = resolve.scannedParent(
        store.listRepos(resolve.chosenFolder()),
        record.parentName,
        record.parentPath,
      );
      if (parent === undefined)
        throw new SessionError("not_found", "Unknown repo", false);
      const session = sessions.get(name);
      if (session?.isBusy())
        throw new SessionError(
          "conflict",
          "Wait for the current message to finish",
          false,
        );
      await live.disposeSession(name);
      try {
        await deleteCheckout(
          parent.path,
          record.path,
          undefined,
          worktrees.dir(),
        );
      } catch (error) {
        throw resolve.asSession(error);
      }
      worktrees.remove(name);
      try {
        store.writeChat(record.path, EMPTY_CHAT);
      } catch {
        // The checkout is gone. A leftover chat file is unused because the id is gone.
      }
    } finally {
      removing.delete(name);
    }
  }

  return { branches, addWorktree, removeWorktree };
}
