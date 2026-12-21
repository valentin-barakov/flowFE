// The state every manager module shares, and the table of functions they call across modules.
import type { RepoSession } from "../session/session-types.js";
import { createMemoryAgentRepoStore } from "../../store/agent-repo-store.js";
import type { Bound } from "./api.js";
import type { BuilderRecord, ManagerOptions } from "./types.js";

export type ManagerContext = {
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
  /** Functions of other modules. Filled once by session-manager.ts, so a factory must not call it while it is being built. */
  readonly fn: Bound;
};

/**
 * What one module sees: the shared state, and only the functions of other modules it calls.
 * dependency-cruiser cannot see a call through `fn`, so the key list is what keeps "who calls whom" true.
 */
export type Ctx<K extends keyof Bound> = Omit<ManagerContext, "fn"> & {
  readonly fn: Pick<Bound, K>;
};

export function createContext(options: ManagerOptions): ManagerContext {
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
    // The one cast: the table starts empty and session-manager.ts fills every key before the manager is returned.
    fn: {} as Bound,
  };
}
