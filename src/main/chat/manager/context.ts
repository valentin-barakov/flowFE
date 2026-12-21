// The state every manager module shares: options, the live maps, and the shutdown flag. No function table.
import type { RepoSession } from "../session/session-types.js";
import { createMemoryAgentRepoStore } from "../../store/agent-repo-store.js";
import type { BuilderRecord, ManagerOptions } from "./types.js";

export type ManagerState = {
  readonly options: ManagerOptions;
  readonly store: ManagerOptions["store"];
  readonly worktrees: ManagerOptions["worktrees"];
  readonly agentRepos: NonNullable<ManagerOptions["agentRepos"]>;
  readonly files: ManagerOptions["files"];
  readonly emit: ManagerOptions["emit"];
  readonly sessions: Map<string, RepoSession>;
  readonly builders: Map<string, BuilderRecord>;
  /** Worktree ids whose Remove is in flight, so a second click cannot run beside the first. */
  readonly removing: Set<string>;
  /** Callee -> the caller that is waiting on it, for as long as that call lasts. */
  readonly calledBy: Map<string, string>;
  /** Chat name -> real checkout paths this send has reserved until session.send returns. */
  readonly reserved: Map<string, string[]>;
  /** The old `let shuttingDown`. An object field, so every module sees the change. */
  readonly flags: { shuttingDown: boolean };
};

export function createState(options: ManagerOptions): ManagerState {
  return {
    options,
    store: options.store,
    worktrees: options.worktrees,
    agentRepos: options.agentRepos ?? createMemoryAgentRepoStore(),
    files: options.files,
    emit: options.emit,
    sessions: new Map(),
    builders: new Map(),
    removing: new Set(),
    calledBy: new Map(),
    reserved: new Map(),
    flags: { shuttingDown: false },
  };
}
