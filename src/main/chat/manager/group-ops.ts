// Multi-repo chats: a worktree group cut from a new branch, or an in-place group on the current checkouts.
import { mkdirSync, realpathSync, rmdirSync } from "node:fs";
import path from "node:path";
import {
  BranchNameSchema,
  BUSY_CAP_MESSAGE,
  GROUP_MAX_REPOS,
  GROUP_MIN_REPOS,
  MAX_BUSY_REPOS,
} from "../../../shared/ipc.js";
import { SessionError } from "../session/session-error.js";
import {
  createFromDefault,
  deleteBranch,
  deleteCheckout,
  hasChanges,
  preflightFromDefault,
} from "../../git/worktrees.js";
import type { RepoRecord } from "../../store/settings-store.js";
import type { WorktreeRecord } from "../../store/worktree-store.js";
import { EMPTY_CHAT, type GroupRecord } from "./types.js";
import type { ManagerState } from "./context.js";
import type { LiveSessionsApi } from "./live-sessions.js";
import type { LocksApi } from "./locks.js";
import type { ResolveApi } from "./resolve.js";

export type GroupOpsApi = {
  addWorktreeGroup(
    names: string[],
    branch: string,
    fromAgent?: boolean,
  ): Promise<{ name: string; label: string }>;
  addInPlaceGroup(
    names: string[],
    fromAgent?: boolean,
  ): Promise<{ name: string; label: string }>;
  undoGroup(
    made: readonly { parent: RepoRecord; dest: string }[],
    branch: string,
    groupDir: string,
  ): Promise<void>;
  removeGroup(record: GroupRecord): Promise<void>;
  removeInPlace(record: GroupRecord): Promise<void>;
};

export function createGroupOps(
  state: ManagerState,
  deps: { resolve: ResolveApi; locks: LocksApi; live: LiveSessionsApi },
): GroupOpsApi {
  const { store, worktrees, sessions, flags } = state;
  const { resolve, locks, live } = deps;

  async function addWorktreeGroup(
    names: string[],
    branch: string,
    fromAgent = false,
  ): Promise<{ name: string; label: string }> {
    if (flags.shuttingDown)
      throw new SessionError("not_ready", "The app is closing", false);
    if (
      names.length < GROUP_MIN_REPOS ||
      new Set(names).size !== names.length
    ) {
      throw new SessionError(
        "invalid_input",
        "Pick two or more different repos.",
        false,
      );
    }
    if (names.length > GROUP_MAX_REPOS) {
      throw new SessionError(
        "invalid_input",
        `Pick at most ${GROUP_MAX_REPOS} repos.`,
        false,
      );
    }
    const parsedBranch = BranchNameSchema.safeParse(branch);
    if (!parsedBranch.success)
      throw new SessionError("invalid_input", "Bad branch", false);
    branch = parsedBranch.data;
    const scanned = store.listRepos(resolve.chosenFolder());
    const parents = names.map((name) => {
      const found = scanned.find((repo) => repo.name === name);
      if (found === undefined || found.name === ".")
        throw new SessionError("not_found", "Unknown repo", false);
      return found;
    });
    const first = parents[0];
    if (first === undefined)
      throw new SessionError(
        "invalid_input",
        "Pick two or more different repos.",
        false,
      );

    // Nothing is created until every repo passes.
    const plans = await Promise.all(
      parents.map(async (parent) => {
        try {
          return {
            parent,
            ...(await preflightFromDefault({ repoPath: parent.path, branch })),
          };
        } catch (error) {
          throw resolve.forRepo(resolve.repoLabel(parent), error);
        }
      }),
    );

    const id = resolve.freshId();
    const groupDir = path.join(worktrees.dir(), id);
    try {
      mkdirSync(groupDir, { recursive: true });
    } catch (error) {
      throw resolve.asSession(error);
    }

    const made: { parent: RepoRecord; dest: string }[] = [];
    const outcomes = await Promise.allSettled(
      plans.map(async (plan) => {
        const dest = path.join(groupDir, plan.parent.name);
        await createFromDefault({
          repoPath: plan.parent.path,
          branch,
          base: plan.base,
          dest,
        });
        made.push({ parent: plan.parent, dest });
      }),
    );
    const bad = outcomes.findIndex((outcome) => outcome.status === "rejected");
    if (bad !== -1) {
      const plan = plans[bad];
      const outcome = outcomes[bad];
      if (
        plan !== undefined &&
        outcome !== undefined &&
        outcome.status === "rejected"
      ) {
        await undoGroup(made, branch, groupDir);
        throw resolve.forRepo(resolve.repoLabel(plan.parent), outcome.reason);
      }
    }

    let real: string;
    try {
      real = realpathSync(groupDir);
    } catch (error) {
      await undoGroup(made, branch, groupDir);
      throw resolve.asSession(error);
    }
    const record: WorktreeRecord = {
      id,
      parentName: first.name,
      parentPath: first.path,
      branch,
      path: real,
      members: plans.map((plan) => ({
        parentName: plan.parent.name,
        parentPath: plan.parent.path,
        base: plan.base,
        path: path.join(real, plan.parent.name),
      })),
      ...(fromAgent ? { fromAgent: true as const } : {}),
    };
    try {
      worktrees.add(record);
    } catch (error) {
      await undoGroup(made, branch, groupDir);
      throw resolve.asSession(error);
    }
    return { name: id, label: resolve.groupLabel(parents, branch) };
  }

  async function addInPlaceGroup(
    names: string[],
    fromAgent = false,
  ): Promise<{ name: string; label: string }> {
    if (flags.shuttingDown)
      throw new SessionError("not_ready", "The app is closing", false);
    if (
      names.length < GROUP_MIN_REPOS ||
      new Set(names).size !== names.length
    ) {
      throw new SessionError(
        "invalid_input",
        "Pick two or more different repos.",
        false,
      );
    }
    if (names.length > GROUP_MAX_REPOS) {
      throw new SessionError(
        "invalid_input",
        `Pick at most ${GROUP_MAX_REPOS} repos.`,
        false,
      );
    }
    const scanned = store.listRepos(resolve.chosenFolder());
    const parents = names.map((name) => {
      const found = scanned.find((repo) => repo.name === name);
      if (found === undefined || found.name === ".")
        throw new SessionError("not_found", "Unknown repo", false);
      return found;
    });
    const first = parents[0];
    if (first === undefined)
      throw new SessionError(
        "invalid_input",
        "Pick two or more different repos.",
        false,
      );
    locks.refuseIfMembersLocked(
      parents.map((parent) => parent.name),
      parents.map((parent) => parent.path),
    );
    if (locks.busyCount() >= MAX_BUSY_REPOS)
      throw new SessionError("conflict", BUSY_CAP_MESSAGE, false);
    const id = resolve.freshId();
    const groupDir = path.join(worktrees.dir(), id);
    try {
      mkdirSync(groupDir, { recursive: true });
    } catch (error) {
      throw resolve.asSession(error);
    }
    let real: string;
    try {
      real = realpathSync(groupDir);
    } catch (error) {
      try {
        rmdirSync(groupDir);
      } catch {
        // already gone
      }
      throw resolve.asSession(error);
    }
    const record: WorktreeRecord = {
      id,
      parentName: first.name,
      parentPath: first.path,
      branch: "",
      path: real,
      inPlace: true,
      members: parents.map((parent) => ({
        parentName: parent.name,
        parentPath: parent.path,
        path: parent.path,
      })),
      ...(fromAgent ? { fromAgent: true as const } : {}),
    };
    try {
      worktrees.add(record);
    } catch (error) {
      try {
        rmdirSync(real);
      } catch {
        // leftover empty folder is harmless
      }
      throw resolve.asSession(error);
    }
    return { name: id, label: resolve.inPlaceLabel(parents) };
  }

  /** Removes the copies this call made, then their branches, then the group folder if it is empty. Best effort. */
  async function undoGroup(
    made: readonly { parent: RepoRecord; dest: string }[],
    branch: string,
    groupDir: string,
  ): Promise<void> {
    for (const item of made) {
      await deleteCheckout(
        item.parent.path,
        item.dest,
        undefined,
        worktrees.dir(),
      ).catch(() => undefined);
      // Only a branch this call created: `made` lists nothing else.
      await deleteBranch(item.parent.path, branch).catch(() => undefined);
    }
    try {
      rmdirSync(groupDir);
    } catch {
      // Not empty or already gone. Never delete recursively.
    }
  }

  async function removeGroup(record: GroupRecord): Promise<void> {
    if (record.inPlace === true) {
      await removeInPlace(record);
      return;
    }
    const scanned = store.listRepos(resolve.chosenFolder());
    const parents = resolve.groupParents(record, scanned);
    if (parents === undefined)
      throw new SessionError("not_found", "Unknown repo", false);
    const session = sessions.get(record.id);
    if (session?.isBusy())
      throw new SessionError(
        "conflict",
        "Wait for the current message to finish",
        false,
      );

    // Look at every copy first, so a refused remove changes nothing.
    const dirty: string[] = [];
    for (const member of record.members) {
      if (!resolve.isDirectory(member.path)) continue;
      try {
        if (await hasChanges(member.path)) dirty.push(member.parentName);
      } catch (error) {
        throw resolve.forRepo(member.parentName, error);
      }
    }
    if (dirty.length > 0) {
      const verb = dirty.length === 1 ? "has" : "have";
      throw new SessionError(
        "conflict",
        `${dirty.join(", ")} ${verb} uncommitted changes. Commit or discard them, then remove the group.`,
        false,
      );
    }

    // A send during the dirty scan must not be disposed and have its checkouts deleted under it.
    if (sessions.get(record.id)?.isBusy())
      throw new SessionError(
        "conflict",
        "Wait for the current message to finish",
        false,
      );
    await live.disposeSession(record.id);

    const copies = record.members.map((member, index) => {
      const parent = parents[index];
      if (parent === undefined)
        throw new SessionError("not_found", "Unknown repo", false);
      return { member, parent };
    });
    let remaining = [...record.members];
    for (const [index, { member, parent }] of copies.entries()) {
      if (resolve.isDirectory(member.path)) {
        try {
          await deleteCheckout(
            parent.path,
            member.path,
            undefined,
            worktrees.dir(),
          );
        } catch (error) {
          // Git failed part way. Keep the copies that are still there, so the next Remove can finish.
          if (remaining.length < record.members.length)
            worktrees.replace({ ...record, members: remaining });
          throw resolve.forRepo(member.parentName, error);
        }
      }
      remaining = record.members.slice(index + 1);
    }
    try {
      rmdirSync(record.path);
    } catch {
      // A file left in the group folder keeps it. Never delete recursively.
    }
    worktrees.remove(record.id);
    try {
      store.writeChat(record.path, EMPTY_CHAT);
    } catch {
      // The checkouts are gone. A leftover chat file is unused because the id is gone.
    }
  }

  async function removeInPlace(record: GroupRecord): Promise<void> {
    const scanned = store.listRepos(resolve.chosenFolder());
    if (resolve.groupParents(record, scanned) === undefined)
      throw new SessionError("not_found", "Unknown repo", false);
    const session = sessions.get(record.id);
    if (session?.isBusy())
      throw new SessionError(
        "conflict",
        "Wait for the current message to finish",
        false,
      );
    await live.disposeSession(record.id);
    try {
      rmdirSync(record.path);
    } catch {
      // A file left in the container keeps it. Never delete recursively. Never touch the real checkouts.
    }
    worktrees.remove(record.id);
    try {
      store.writeChat(record.path, EMPTY_CHAT);
    } catch {
      // The container may already be gone. A leftover chat file is unused because the id is gone.
    }
  }

  return {
    addWorktreeGroup,
    addInPlaceGroup,
    undoGroup,
    removeGroup,
    removeInPlace,
  };
}
