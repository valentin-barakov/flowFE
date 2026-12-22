// Which chats may run at once: busy counts, and the repo-path claims that stop two chats from editing one checkout.
import { isAgentChatId } from "../../../shared/custom-agents.js";
import { isBuilderId } from "../../../shared/instruction-draft.js";
import { inUseMessage, isWorktreeId } from "../../../shared/ipc.js";
import { SessionError } from "../session/session-error.js";
import type { ManagerState } from "./context.js";
import type { RepoListApi } from "./repo-list.js";
import type { ResolveApi } from "./resolve.js";

export type LocksApi = {
  anyBusy(): boolean;
  busyCount(): number;
  claimsOf(name: string): string[];
  lockedBy(name: string, claims: readonly string[]): string | null;
  refuseIfMembersLocked(
    memberNames: readonly string[],
    memberPaths: readonly string[],
  ): void;
  firstLockedMember(name: string, claims: readonly string[]): string | null;
};

export function createLocks(
  state: ManagerState,
  deps: { resolve: ResolveApi; repoList: RepoListApi },
): LocksApi {
  const { worktrees, sessions, reserved } = state;
  const { resolve, repoList } = deps;

  function anyBusy(): boolean {
    return busyCount() > 0;
  }

  function busyCount(): number {
    let count = 0;
    for (const session of sessions.values()) {
      if (session.isBusy()) count += 1;
    }
    return count;
  }

  function claimsOf(name: string): string[] {
    if (isWorktreeId(name)) {
      const record = worktrees.get(name);
      if (
        record !== null &&
        record.inPlace === true &&
        record.members !== undefined
      ) {
        return record.members.map((member) => member.parentPath);
      }
      return [];
    }
    if (isAgentChatId(name) || isBuilderId(name)) return [];
    try {
      return [resolve.workspaceRepo(name).path];
    } catch {
      return [];
    }
  }

  function overlaps(
    left: readonly string[],
    right: readonly string[],
  ): boolean {
    return left.some((path) => right.includes(path));
  }

  /** The label of another busy or reserved chat whose claims intersect `claims`, or null. */
  function lockedBy(name: string, claims: readonly string[]): string | null {
    if (claims.length === 0) return null;
    for (const [other, session] of sessions) {
      if (other === name) continue;
      if (!session.isBusy()) continue;
      if (overlaps(claims, claimsOf(other))) return repoList.labelOf(other);
    }
    for (const [other, held] of reserved) {
      if (other === name) continue;
      if (overlaps(claims, held)) return repoList.labelOf(other);
    }
    return null;
  }

  function refuseIfMembersLocked(
    memberNames: readonly string[],
    memberPaths: readonly string[],
  ): void {
    for (let index = 0; index < memberPaths.length; index += 1) {
      const path = memberPaths[index];
      const memberName = memberNames[index];
      if (path === undefined || memberName === undefined) continue;
      const holder = lockedBy("", [path]);
      if (holder !== null)
        throw new SessionError(
          "conflict",
          inUseMessage(memberName, holder),
          false,
        );
    }
  }

  function firstLockedMember(
    name: string,
    claims: readonly string[],
  ): string | null {
    const record = isWorktreeId(name) ? worktrees.get(name) : null;
    if (record?.members === undefined) return null;
    for (const member of record.members) {
      if (lockedBy(name, [member.parentPath]) !== null)
        return member.parentName;
    }
    return claims.length === 0 ? null : (record.members[0]?.parentName ?? null);
  }

  return {
    anyBusy,
    busyCount,
    claimsOf,
    lockedBy,
    refuseIfMembersLocked,
    firstLockedMember,
  };
}
