import { randomBytes } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import { isAgentChatId } from "../../../shared/custom-agents.js";
import { isBuilderId } from "../../../shared/instruction-draft.js";
import { isWorktreeId } from "../../../shared/ipc.js";
import type { GroupLayout } from "../prompts/prompt.js";
import { errorText, SessionError } from "../session/session-error.js";
import { WorktreeError } from "../../git/worktrees.js";
import type { CustomAgentStore } from "../../store/agent-store.js";
import type { RepoRecord } from "../../store/settings-store.js";
import { isGroup, type BuilderRecord, type GroupRecord, type Resolved } from "./types.js";
import type { ManagerState } from "./context.js";

export type ResolveApi = {
  chosenFolder(): string;
  workspaceRepo(name: string): RepoRecord;
  requireAgents(): CustomAgentStore;
  workspaceRoot(): string;
  agentChatPath(name: string): string;
  scannedParent(
    scanned: readonly RepoRecord[],
    name: string,
    repoPath: string,
  ): RepoRecord | undefined;
  groupParents(
    record: GroupRecord,
    scanned: readonly RepoRecord[],
  ): RepoRecord[] | undefined;
  groupFoldersExist(record: GroupRecord): boolean;
  groupLabel(parents: readonly RepoRecord[], branch: string): string;
  layoutOf(record: GroupRecord): GroupLayout;
  inPlaceLabel(parents: readonly RepoRecord[]): string;
  forRepo(label: string, error: unknown): SessionError;
  builderRecord(name: string): BuilderRecord;
  resolve(name: string): Resolved;
  chatCheckouts(name: string): { name: string; path: string }[];
  parentOf(name: string): RepoRecord;
  repoLabel(repo: RepoRecord): string;
  worktreeLabel(parent: RepoRecord, branch: string, many: boolean): string;
  freshId(): string;
  isDirectory(folder: string): boolean;
  asSession(error: unknown): SessionError;
};

export function createResolve(state: ManagerState): ResolveApi {
  const { options, store, worktrees, builders } = state;

  function chosenFolder(): string {
    const current = store.view();
    if (current.folder === null)
      throw new SessionError("not_ready", "Choose a folder first", false);
    if (current.folderMissing)
      throw new SessionError("not_ready", "That folder is missing.", false);
    return current.folder;
  }

  function workspaceRepo(name: string): RepoRecord {
    const found = store
      .listRepos(chosenFolder())
      .find((repo) => repo.name === name);
    if (found === undefined)
      throw new SessionError("not_found", "Unknown repo", false);
    return found;
  }

  function requireAgents(): CustomAgentStore {
    if (options.customAgents === undefined) {
      throw new SessionError(
        "not_found",
        "Custom agents are not available",
        false,
      );
    }
    return options.customAgents;
  }

  function workspaceRoot(): string {
    const current = store.view();
    if (current.folder === null || current.folderMissing) {
      throw new SessionError(
        "not_ready",
        "Choose a workspace folder first",
        false,
      );
    }
    return realpathSync(current.folder);
  }

  function agentChatPath(name: string): string {
    const record = requireAgents().getChat(name);
    const root = workspaceRoot();
    if (record === null || record.folder !== root) {
      throw new SessionError("not_found", "That chat is gone", false);
    }
    return root;
  }

  function scannedParent(
    scanned: readonly RepoRecord[],
    name: string,
    repoPath: string,
  ): RepoRecord | undefined {
    return scanned.find((repo) => repo.name === name && repo.path === repoPath);
  }

  /** Every member's parent repo, or undefined when one of them is not in the current workspace. */
  function groupParents(
    record: GroupRecord,
    scanned: readonly RepoRecord[],
  ): RepoRecord[] | undefined {
    const parents: RepoRecord[] = [];
    for (const member of record.members) {
      const parent = scannedParent(
        scanned,
        member.parentName,
        member.parentPath,
      );
      if (parent === undefined) return undefined;
      parents.push(parent);
    }
    return parents;
  }

  function groupFoldersExist(record: GroupRecord): boolean {
    return (
      isDirectory(record.path) &&
      record.members.every((member) => isDirectory(member.path))
    );
  }

  function groupLabel(parents: readonly RepoRecord[], branch: string): string {
    const text = `${parents.map(repoLabel).join(" + ")} · ${branch}`;
    return text.length <= 300 ? text : `${text.slice(0, 299)}…`;
  }

  function layoutOf(record: GroupRecord): GroupLayout {
    return {
      folder: record.path,
      branch: record.branch,
      ...(record.inPlace === true ? { inPlace: true as const } : {}),
      members: record.members.map((member) => ({
        name: member.parentName,
        dir: member.path,
        base: member.base ?? "",
      })),
    };
  }

  function inPlaceLabel(parents: readonly RepoRecord[]): string {
    const text = parents.map(repoLabel).join(" + ");
    return text.length <= 300 ? text : `${text.slice(0, 299)}…`;
  }

  /** `asSession`, with the repo in front so the dialog says which one failed. */
  function forRepo(label: string, error: unknown): SessionError {
    const failure = asSession(error);
    return new SessionError(
      failure.code,
      `${label}: ${failure.message}`,
      false,
    );
  }

  /** The builder's record, or `not_found` when the workspace folder changed or it was discarded.
   * Moved from builders.ts (D-34): `resolve()` needs it, and it reads only `builders` and
   * `workspaceRoot()`, which this module already owns. */
  function builderRecord(name: string): BuilderRecord {
    const record = builders.get(name);
    if (record === undefined || record.root !== workspaceRoot()) {
      throw new SessionError("not_found", "That builder is closed", false);
    }
    return record;
  }

  function resolve(name: string): Resolved {
    if (isBuilderId(name))
      return { name, path: builderRecord(name).repoPath };
    if (isAgentChatId(name)) return { name, path: agentChatPath(name) };
    const scanned = store
      .listRepos(chosenFolder())
      .find((repo) => repo.name === name);
    if (scanned !== undefined) return scanned;
    if (!isWorktreeId(name))
      throw new SessionError("not_found", "Unknown repo", false);
    const record = worktrees.get(name);
    if (record === null)
      throw new SessionError("not_found", "Unknown repo", false);
    const workspace = store.listRepos(chosenFolder());
    if (isGroup(record)) {
      if (groupParents(record, workspace) === undefined)
        throw new SessionError("not_found", "Unknown repo", false);
      if (!groupFoldersExist(record)) {
        worktrees.remove(name);
        throw new SessionError("not_found", "That worktree is missing.", false);
      }
      return { name: record.id, path: record.path, group: layoutOf(record) };
    }
    const parent = scannedParent(
      workspace,
      record.parentName,
      record.parentPath,
    );
    if (parent === undefined)
      throw new SessionError("not_found", "Unknown repo", false);
    if (!isDirectory(record.path)) {
      worktrees.remove(name);
      throw new SessionError("not_found", "That worktree is missing.", false);
    }
    return { name: record.id, path: record.path };
  }

  function chatCheckouts(name: string): { name: string; path: string }[] {
    if (!isWorktreeId(name)) return [];
    const record = worktrees.get(name);
    if (record === null || record.inPlace === true) return [];
    return [{ name: record.id, path: record.path }];
  }

  function parentOf(name: string): RepoRecord {
    if (!isWorktreeId(name)) return workspaceRepo(name);
    const record = worktrees.get(name);
    if (record === null)
      throw new SessionError("not_found", "Unknown repo", false);
    if (isGroup(record)) {
      throw new SessionError(
        "invalid_input",
        "This chat covers several repos. Open one repo chat to use its branches.",
        false,
      );
    }
    return workspaceRepo(record.parentName);
  }

  function repoLabel(repo: RepoRecord): string {
    return repo.name === "." ? path.basename(repo.path) : repo.name;
  }

  function worktreeLabel(
    parent: RepoRecord,
    branch: string,
    many: boolean,
  ): string {
    if (!many) return branch;
    return `${repoLabel(parent)} · ${branch}`;
  }

  function freshId(): string {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const id = `wt_${randomBytes(4).toString("hex")}`;
      if (worktrees.get(id) === null) return id;
    }
    throw new SessionError(
      "io_error",
      "Could not choose a worktree id.",
      false,
    );
  }

  function isDirectory(folder: string): boolean {
    try {
      return statSync(folder).isDirectory();
    } catch {
      return false;
    }
  }

  function asSession(error: unknown): SessionError {
    if (error instanceof SessionError) return error;
    if (error instanceof WorktreeError)
      return new SessionError(error.code, error.message, false);
    return new SessionError("io_error", errorText(error), false);
  }

  return {
    chosenFolder,
    workspaceRepo,
    requireAgents,
    workspaceRoot,
    agentChatPath,
    scannedParent,
    groupParents,
    groupFoldersExist,
    groupLabel,
    layoutOf,
    inPlaceLabel,
    forRepo,
    builderRecord,
    resolve,
    chatCheckouts,
    parentOf,
    repoLabel,
    worktreeLabel,
    freshId,
    isDirectory,
    asSession,
  };
}
