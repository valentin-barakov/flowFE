// The state one chat session shares between its modules, and the helpers every module needs.
// The old closure kept these as `let` variables. Putting them in `live` lets the modules be separate files.
import { statSync } from "node:fs";
import type { ChatStateName, FlowEvent } from "../../../shared/ipc.js";
import { PROVIDERS } from "../../../shared/providers.js";
import type { ChatFile } from "../../store/settings-store.js";
import type {
  EventWithoutRepo,
  Pending,
  RepoSessionOptions,
  RunRecord,
} from "./session-types.js";

export type SessionLive = {
  state: ChatStateName;
  run: RunRecord | null;
  pending: Pending | null;
  sideText: string;
  sideOffsets: Map<string, number>;
  sideRunId: string | null;
  lastRunningTool: { runId: string; toolCallId: string; name: string } | null;
  shuttingDown: boolean;
  generation: number;
};

export type SessionCore = {
  readonly options: RepoSessionOptions;
  readonly repoName: string;
  readonly repoPath: string;
  readonly live: SessionLive;
  readChat(): ChatFile;
  writeChat(chat: ChatFile): void;
  emit(event: EventWithoutRepo): void;
  emitState(): void;
  /** The folder is a directory. An available provider also needs a key and a model. */
  setupDone(): boolean;
  /** An idle chat is "ready" or "needsSetup", depending on whether setup is complete. A busy chat stays as it is. */
  refreshIdle(): void;
  repoGone(): boolean;
};

export function createSessionCore(options: RepoSessionOptions): SessionCore {
  const { repoName, repoPath, store } = options;
  const chatId = options.agent?.chatId;
  const setupDone = (): boolean => {
    const view = store.view();
    if (view.folder === null || view.folderMissing) return false;
    // Setup cannot add an adapter. A chat on a provider that is not in this build stays ready and answers with that message.
    if (!PROVIDERS[options.provider].available) return true;
    return view.keys[options.provider] && view.models[options.provider] !== null;
  };
  const live: SessionLive = {
    state: setupDone() ? "ready" : "needsSetup",
    run: null,
    pending: null,
    sideText: "",
    sideOffsets: new Map(),
    sideRunId: null,
    lastRunningTool: null,
    shuttingDown: false,
    generation: 0,
  };

  // Arrow functions only, no `this`, so a module can write `const { emit, emitState } = core`.
  const core: SessionCore = {
    options,
    repoName,
    repoPath,
    live,
    readChat: () => store.readChat(repoPath, chatId),
    writeChat: (chat) => {
      store.writeChat(repoPath, chat, chatId);
    },
    emit: (event) => {
      options.emit({ ...event, repo: repoName } as FlowEvent);
    },
    emitState: () => {
      core.emit({
        type: "chat.state",
        runId: live.run?.id ?? "session",
        state: live.state,
      });
    },
    setupDone,
    refreshIdle: () => {
      if (
        live.state === "streaming" ||
        live.state === "stopping" ||
        live.state === "awaitingAnswer"
      )
        return;
      live.state = setupDone() ? "ready" : "needsSetup";
    },
    repoGone: () => {
      try {
        return !statSync(repoPath).isDirectory();
      } catch {
        return true;
      }
    },
  };
  return core;
}
